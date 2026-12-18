"""Read a bounded excerpt from a PDF supplied on stdin. Emit UTF-8 JSON on stdout."""
from io import BytesIO
import json
import re
import sys


# A missing character map can turn glyph numbers into control codes and
# unrelated scripts. Never reject a table just because it has few Han characters.
_BROKEN = re.compile(r"[\x00-\x08\x0b\x0e-\x1f\x7f-\x9f\ufffd]|\(cid:\d+\)")
_SCRIPTS = re.compile(r"[\u0370-\u1fff]")


def garbled(text):
    for page in text.split("\f"):
        size = len("".join(page.split()))
        invalid = len(_BROKEN.findall(page))
        if invalid >= 3 and invalid * 100 >= size:
            return True
        unusual = _SCRIPTS.findall(page)
        if len(unusual) >= 8 and len(unusual) * 5 >= size and len({ord(c) >> 8 for c in unusual}) >= 4:
            return True
    return False


def _layout(page):
    for mode in ("layout", "plain"):
        try:
            text = page.extract_text(extraction_mode=mode)
        except (ValueError, TypeError, IndexError, KeyError, ZeroDivisionError):
            continue
        if text.strip():
            return text
    return ""


def _recover(document, pages, indices):
    # PDFium includes predefined CJK character maps, e.g. Adobe-GB1 when
    # Identity-H fonts omit ToUnicode. Open it once per PDF, only when needed.
    import pypdfium2 as pdfium
    with pdfium.PdfDocument(document) as pdf:
        for index in indices:
            page = pdf[index]
            try:
                text = page.get_textpage().get_text_bounded().replace("\r\n", "\n")
            finally:
                page.close()
            if garbled(text) or (not text.strip() and pages[index].strip()):
                raise ValueError("PDF 正文无法可靠解码")
            pages[index] = text


def extract(document):
    # Keep the web server and stock API independent of the PDF libraries.
    from pypdf import PdfReader
    reader = PdfReader(BytesIO(document))
    total = len(reader.pages)
    pages = [_layout(reader.pages[i]) for i in range(min(8, total))]
    retry = [i for i, text in enumerate(pages) if not text.strip() or garbled(text)]
    if retry:
        _recover(document, pages, retry)
    return dict(pages=total, read=len(pages), text="\f".join(pages),
                pdfium_pages=[i + 1 for i in retry])


if __name__ == "__main__":
    if sys.platform.startswith("linux"):
        import resource
        budget = 512 * 1024 * 1024
        soft, hard = resource.getrlimit(resource.RLIMIT_AS)
        cap = min(budget, hard) if hard != resource.RLIM_INFINITY else budget
        resource.setrlimit(resource.RLIMIT_AS, (cap, hard))
    payload = extract(sys.stdin.buffer.read())
    sys.stdout.buffer.write(json.dumps(payload, ensure_ascii=False).encode("utf-8"))

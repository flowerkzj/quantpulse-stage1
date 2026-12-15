"""Read a bounded excerpt from a PDF supplied on stdin. Emit UTF-8 JSON on stdout."""
from io import BytesIO
import json
import sys

from pypdf import PdfReader


def extract(document):
    reader = PdfReader(BytesIO(document))
    total = len(reader.pages)
    pages = []
    for index in range(min(8, total)):
        page = reader.pages[index]
        try:
            text = page.extract_text(extraction_mode="layout")
        except (ValueError, TypeError, IndexError, KeyError, ZeroDivisionError):
            text = ""
        if not text.strip():
            text = page.extract_text()
        pages.append(text)
    return dict(pages=total, read=len(pages), text="\f".join(pages))


if __name__ == "__main__":
    if sys.platform.startswith("linux"):
        import resource
        budget = 512 * 1024 * 1024
        soft, hard = resource.getrlimit(resource.RLIMIT_AS)
        cap = min(budget, hard) if hard != resource.RLIM_INFINITY else budget
        resource.setrlimit(resource.RLIMIT_AS, (cap, hard))
    payload = extract(sys.stdin.buffer.read())
    sys.stdout.buffer.write(json.dumps(payload, ensure_ascii=False).encode("utf-8"))

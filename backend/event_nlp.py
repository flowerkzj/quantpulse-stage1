"""句级规则和财报表格抽取。只有白名单中的明确事件产生方向分。"""
import re
from unicodedata import normalize


def sign(x):
    return (x > 0) - (x < 0)


def _clean(value):
    return " ".join(normalize("NFKC", value).replace("−", "-").split())


def _feature(kind, score, explanation, evidence, rule, metrics=None):
    label = "不可用" if score is None else ("偏正" if score > 0 else "偏负" if score < 0 else "中性")
    return dict(kind=kind, score=score, label=label, reason=explanation,
                evidence=evidence[:220], rule=rule, metrics=metrics or {})


def _two_periods(kind, measure, now, ytd, evidence, metrics):
    # 两个百分比口径可能相反，不能把年初至今的增速当作本月增速。
    score = 100 * (2 * sign(now) + sign(ytd)) / 3
    note = f"{measure}同比 {now:+.2f}%，年内累计同比 {ytd:+.2f}%"
    if now * ytd < 0:
        note += "，两个期间方向相反"
    return _feature(kind, score, note + "。", evidence, "periods",
                    dict(metrics, currentYoY=round(now, 4), ytdYoY=round(ytd, 4)))


def _sales(lines):
    # 仅在双组列头及合计行可核验时解析。前五列是产量，后五列才是销量。
    header = "".join(lines).replace(" ", "")
    cols = "本月去年同期本年累计去年累计累计同比"
    if "单位:辆" not in header or "产量销量" not in header or cols * 2 not in header:
        return
    for line in lines:
        match = re.fullmatch(r"合\s*计\s+(.+)", line)
        if not match:
            continue
        cells = match[1].replace(",", "").split()
        if len(cells) != 10 or not all(re.fullmatch(r"[+-]?\d+(?:\.\d+)?%", cells[i]) for i in (4, 9)):
            continue
        if not all(cells[i].isdigit() for i in (0, 1, 2, 3, 5, 6, 7, 8)):
            continue
        current, prior, year, prior_year = map(int, cells[5:9])
        ytd = float(cells[9][:-1])
        if prior and prior_year and abs((year / prior_year - 1) * 100 - ytd) <= 0.011:
            return _two_periods("产销快报", "当月销量", (current / prior - 1) * 100, ytd, line,
                                dict(current=current, prior=prior, year=year, priorYear=prior_year))


def _quarter(lines):
    if not re.search("本报告期.*上年同期.*年初至报告期末", "".join(lines[:45]).replace(" ", "")):
        return
    for i, line in enumerate(lines[:55]):
        compact = line.replace(" ", "")
        if not re.match(r"归属于上市公司股东的净(?:利润)?", compact):
            continue
        if "净利润" not in compact and (i + 1 >= len(lines) or not lines[i+1].startswith("利润")):
            continue
        percentages = re.findall(r"([+-]?\d+(?:\.\d+)?)%", line)
        if len(percentages) == 2:
            return _two_periods("季度业绩", "当季归母净利润", *map(float, percentages), line, {})


# 先匹配否定、终止和用途，再匹配一般回购、持股变动。常规披露不强行赋予方向。
_TITLE = (
    (r"终止.*(?:回购|增持)|不(?:再)?(?:实施|进行).{0,4}(?:回购|增持|分红)|取消.*(?:回购|增持)",
     "计划变更", 0, "相关计划已中止或不实施，不计作正向事件。"),
    (r"不减持|未减持|终止.*减持|未实施.*减持|无减持", "减持说明", 0, "未确认实际减持，不计作负向事件。"),
    (r"回购注销.*限制性股票|限制性股票.*回购注销|员工持股|股权激励|股票期权",
     "股权激励", 0, "涉及激励或解锁安排，单凭公告不能确定实际买卖方向。"),
    (r"分配方案|权益分派|分红|派息", "利润分配", 0, "分配安排需结合实际派息条款，除权除息也会影响未复权价格。"),
    (r"(?:計提|计提).*(?:减值|损失|減值|損失)", "减值计提", -100, "计提减值会影响当期损益，按负向事件编码。"),
    (r"被立案|收到.*(?:立案告知|行政处罚决定)|业绩预亏|预计亏损|业绩预减", "风险披露", -100,
     "标题明确披露监管或经营压力。"),
    (r"中标通知书|项目中标|签订重大合同|扭亏为盈|业绩预增", "经营进展", 100,
     "标题包含中标、合同落地或业绩改善事件，实际兑现仍需后续披露。"),
    (r"减持计划|减持股份|股份减持", "股东减持", -100, "减持相关披露按供给压力编码，计划不代表已全部成交。"),
    (r"增持股份|增持计划|股份增持|首次回购|回购股份.*(?:进展|结果)", "增持回购", 100,
     "增持或股份回购相关披露按正向意向编码，实际规模以原件为准。"),
    (r"投资者.*(?:关系|活动)|调研记录", "投资者交流", 0, "记录问答内容，不用管理层表态推断已实现的经营结果。"),
    (r"变动月报|變動月報|翌日披露|证券变动", "股份变动", 0, "例行股份变动披露，未据此推断买卖方向。"),
    (r"董事会|监事会|股东会|聘任|公司秘书", "公司治理", 0, "治理事项按中性处理。"),
)
_BODY = (
    (r"(?:每\s*10\s*股|每\s*股).{0,14}?派(?:发|送)?(?:现金|人民币|红利|息).{0,18}?\d", "现金分红", 100,
     "正文列出具体现金分派，记作股东回报事件，不将派息等同于价格上涨。"),
    (r"(?:归母净利润|归属于上市公司股东的净利润).{0,12}?同比(?:增长|上升|增加)\s*\d", "盈利改善", 100,
     "正文给出归母净利润同比增长的数值。"),
    (r"(?:归母净利润|归属于上市公司股东的净利润).{0,12}?同比(?:下降|减少|下滑)\s*\d", "盈利下降", -100,
     "正文给出归母净利润同比下降的数值。"),
)


def extract_event(item):
    title = _clean(item["title"])
    if item.get("text_unavailable") or not item.get("cleaned", "").strip():
        return _feature("仅原件", None, "未提取到可靠正文，不参与计分。", "", "missing")
    lines = [_clean(s) for s in item["cleaned"].splitlines() if s.strip()]
    if "产销快报" in title:
        return _sales(lines) or _feature("产销快报", 0, "未核实销量列或同比口径，不赋方向。", title, "unverified")
    if re.search(r"季(?:度)?报告", title):
        result = _quarter(lines)
        if result:
            return result
    match = next((r for r in _TITLE if re.search(r[0], title)), None)
    if not match or match[1] == "利润分配":
        for line in lines:
            for clause in re.split("[。；;]", line):
                if re.search(r"不派|不分配|不进行|不实施|尚未|未能|并非|没有|假设|如若|上年度|去年|预计|不超过", clause):
                    continue
                for pat, kind, score, reason in _BODY:
                    hit = re.search(pat, clause)
                    if hit and (kind != "现金分红" or (match and match[1] == "利润分配")):
                        return _feature(kind, score, reason, clause[max(0,hit.start()-32):hit.end()+48], "clause")
    if match:
        _, kind, score, reason = match
        proof = title
        if kind == "减值计提":
            proof = next((s for s in lines if re.search(r"合计计提\s*[\d,]+", s)), title)
        if re.search(r"取消|终止|未实施|未增持|未达|不涉及|澄清|更正|修订|未中标|未签订|不计提|未计提", title) and score:
            return _feature(kind, 0, "含变更、否定或澄清表述，保守记为中性。", title, "qualifier")
        return _feature(kind, score, reason, proof, "title")
    return _feature("常规披露", 0, "未匹配有明确方向的规则，按中性处理。", title, "other")

"""Render a QuantPulse analysis JSON export as a self-contained A4 research note."""
import argparse
import json
from math import floor, ceil
from pathlib import Path
import re
from urllib.parse import urlencode

from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

W, H = A4
L, R = 40, W - 40
INK, BLUE, MUTED, FAINT, LINE = "#132640", "#1853BD", "#50647D", "#EEF4FF", "#D5DFED"
RED, GREEN, OCHRE = "#BA3948", "#087C68", "#A16813"


def number(n, unit="", digits=2, signed=True):
    if n is None:
        return "-"
    return ("+" if n > 0 and signed else "") + f"{n:.{digits}f}" + unit


def tone(n):
    return RED if (n or 0) > 0 else GREEN if (n or 0) < 0 else INK


def clock(iso):
    return iso[:19].replace("T", " ")


def short(date):
    return date[5:].replace("-", "/")


def fit(text, size, width, font="body"):
    """Wrap at Chinese character or Latin token boundaries."""
    lines, pending = [], ""
    for token in re.findall(r"[A-Za-z0-9+.,%/-]+|.", text.replace("−", "-")):
        if pending and pdfmetrics.stringWidth(pending + token, font, size) > width:
            lines.append(pending.rstrip())
            pending = ""
        pending += token
    return lines + [pending]


class Note:
    def __init__(self, data, output, author):
        self.d = data
        self.author = author
        self.q = data["stock"]
        self.ref = (data.get("benchmark") or {}).get("name", "基准")
        self.s = data["summary"]
        self.groups = list(reversed(data["events"]))
        self.focus = next((g for g in self.groups if g["key"] == data["focus"]), None)
        self.c = Canvas(str(output), pagesize=A4, pageCompression=1)
        self.c.setTitle(self.q["name"] + " | 公告与行情综合分析")
        self.c.setAuthor(author or "QuantPulse")
        self.c.setSubject("自然语言处理 · 课程大作业第四阶段")
        self.pageno = 0

    def text(self, x, y, text, size=10, col=INK, bold=False, align="left", width=None):
        font = "bold" if bold else "body"
        text = str(text).replace("−", "-")
        if width:
            while len(text) and pdfmetrics.stringWidth(text, font, size) > width:
                text = text.removesuffix("…")[:-1] + "…"
                if text == "…":
                    break
        c = self.c
        c.setFont(font, size)
        c.setFillColor(HexColor(col))
        {"left": c.drawString, "right": c.drawRightString, "center": c.drawCentredString}[align](x, H-y, text)

    def link(self, x, y, text, url, size=9):
        self.text(x, y, text, size, BLUE, True)
        if url.startswith("https://"):
            self.c.linkURL(url, (x, H-y-3, x+pdfmetrics.stringWidth(text,"bold",size), H-y+size+2),
                           relative=0, thickness=0)

    def line(self, x1, y1, x2, y2, color=LINE, weight=0.6):
        self.c.setLineWidth(weight)
        self.c.setStrokeColor(HexColor(color))
        self.c.line(x1, H-y1, x2, H-y2)

    def rect(self, x, y, w, h, color):
        self.c.setFillColor(HexColor(color))
        self.c.rect(x, H-y-h, w, h, fill=1, stroke=0)

    def para(self, y, text, size=10, gap=17, x=L, width=R-L, color=INK, maxrows=None):
        lines = fit(text, size, width)
        for j, line in enumerate(lines[:maxrows]):
            if maxrows and j == maxrows - 1 and len(lines) > maxrows:
                line = line[:-1]+"…"
            self.text(x, y, line, size, color)
            y += gap
        return y

    def page(self, heading):
        if self.pageno:
            self.c.showPage()
        self.pageno += 1
        self.rect(L, 29, 4, 14, BLUE)
        self.text(L+12, 41, "QuantPulse", 12.5, BLUE, True)
        self.text(L+103, 40, "自然语言处理   /   课程大作业   /   阶段四", 8.6, MUTED)
        self.text(R, 40, self.q["name"]+"   "+self.q["symbol"], 9, INK, True, "right", 145)
        self.line(L, 54, R, 54)
        self.text(L, 89, heading, 22, INK, True, width=R-L)
        self.line(L, 793, R, 793)
        self.text(L, 812, self.author or "QuantPulse", 8.4, MUTED)
        self.text(R, 812, "系统生成于 "+clock(self.d["generated"])+"（北京时间）    /    "+str(self.pageno).zfill(2),
                  8.4, MUTED, False, "right")

    def heading(self, y, label):
        self.text(L, y, label, 12.3, INK, True)

    def plot(self, y, height):
        points = self.d["timeline"]
        base = next((d for d in points if d["benchmark"]), points[0])
        curves = [[100*(d[k]/base[k]-1) if d[k] and base[k] and d["date"] >= base["date"] else None
                   for d in points] for k in ("close", "benchmark")]
        values = [v for curve in curves for v in curve if v is not None]
        lo, hi = min(values+[0]), max(values+[0])
        step = max(1, ceil((hi-lo)/4))
        lo, hi = floor(lo/step)*step, max(ceil(hi/step)*step, floor(lo/step)*step+step)
        x = lambda i: L+35+(R-L-43)*i/max(1,len(points)-1)
        at = lambda v: y+height-height*(v-lo)/(hi-lo)
        for j in range(lo, hi+1, step):
            self.line(x(0),at(j),R-7,at(j), LINE if j else "#9DAFC4", .5 if j else .9)
            self.text(L+28,at(j)+3,f"{j}%",8,MUTED,False,"right")
        for i in sorted({round((len(points)-1)*k/6) for k in range(7)}):
            self.text(x(i),y+height+15,short(points[i]["date"]),8,MUTED,False,"center")
        self.c.saveState()
        for curve, color in zip(curves, (BLUE,OCHRE)):
            if color == OCHRE:
                self.c.setDash(4,2)
            for i, v in enumerate(curve[1:], 1):
                if v is not None and curve[i-1] is not None:
                    self.line(x(i-1),at(curve[i-1]),x(i),at(v),color,1.6 if color == BLUE else 1.1)
        self.c.restoreState()
        groups = {g["date"]:g for g in self.groups}
        last_x = -50
        for i,d in enumerate(points):
            if d["date"] not in groups or curves[0][i] is None:
                continue
            row = groups[d["date"]]
            yy = at(curves[0][i])
            # Stack adjacent labels on opposite sides of the price line.
            dy = 15 if x(i)-last_x < 15 else -15
            last_x = x(i)
            col = BLUE if row is self.focus else INK
            self.line(x(i),yy,x(i),yy+dy,col,.8)
            self.c.setFillColor(HexColor(col))
            self.c.circle(x(i),H-yy,2.6,stroke=0,fill=1)
            self.c.circle(x(i),H-yy-dy,6.5,stroke=0,fill=1)
            self.text(x(i),yy+dy+2.7,row["key"],7.6,"#FFFFFF",True,"center")

    def overview(self):
        d,s = self.d,self.s
        self.page(self.q["name"]+"  /  场内外综合分析")
        self.text(L,110, f"行情截至 {d['asOf']} 收盘    |    {s['readable']} / {s['total']} 份公告可读    |    "
                  f"{s['valid']} 个有效观察日    |    基准为{self.ref}",9.6,MUTED)
        self.rect(L,126,R-L,61,FAINT)
        for i,(name,val) in enumerate([("综合均分 F",s["score"]),("公告文本 S",s["text"]),
                                       ("同期盘面 M",s["market"]),("方向背离",None)]):
            xx=L+15+(R-L)*i/4
            if i:
                self.line(xx-15,139,xx-15,174,"#C9D6EB")
            self.text(xx,146,name,9,MUTED)
            self.text(xx,173,number(val) if i<3 else f"{s['opposite']} / {s['valid']}",
                      17.5, BLUE if i==0 else INK,True)
        self.para(210,d["lead"]+d["explanation"],10.1,16.2,maxrows=4)
        self.heading(286,"披露后的市场表现")
        self.line(335,282,350,282,BLUE,1.6)
        self.text(355,285,self.q["name"],8.7,INK,width=77)
        self.c.saveState()
        self.c.setDash(4,2)
        self.line(450,282,465,282,OCHRE,1.3)
        self.c.restoreState()
        self.text(471,285,self.ref,8.7)
        self.plot(315,127)
        self.para(478,"图 1   从区间首个共同收盘日计算累计涨跌。字母标记观察日 T，与表中各行对应。",8.5,13,color=MUTED)
        self.heading(512,"事件日对照")
        head=["组别","观察日 T","主要事件","文本 S","盘面 M","综合 F","T 日涨跌","三日涨跌","相对表现"]
        pos=[47,77,126,264,314,364,422,480,548]
        self.rect(L,525,R-L,22,INK)
        for i,name in enumerate(head):
            self.text(pos[i],540,name,8.3,"#FFFFFF",True,"left" if i<3 else "right")
        y=547
        for g in self.groups:
            w=g["window"] or {}
            if g is self.focus:
                self.rect(L,y,R-L,23,FAINT)
            self.text(pos[0]+4,y+15,g["key"],9,BLUE,True)
            self.text(pos[1],y+15,short(g["date"]),8.8)
            self.text(pos[2],y+15,g["docs"][0]["kind"]+(f"等{len(g['docs'])}项" if len(g["docs"])>1 else ""),8.8,width=86)
            for j,v in enumerate([g["text"],g["market"],g["score"],g["bar"]["pct"],w.get("pct"),w.get("excess")]):
                self.text(pos[j+3],y+15,number(v,"%" if j in (3,4) else ""),8.6,tone(v),j==2,"right")
            y+=23
            self.line(L,y,R,y)
        y=self.para(y+16,"相对表现的单位为百分点。三日窗口从 T 前一交易日收盘至 T 后第二个交易日收盘。缺失项以短横线标示。",
                    8.4,13,color=MUTED)
        if y < 697 and self.focus:
            row=self.focus
            self.heading(y+20,"观察日 "+row["key"]+" 的解读")
            self.para(y+41,row["insight"],9.5,15,maxrows=3)
        if d["warnings"]:
            self.para(775," ".join(d["warnings"]),8.2,10,color=OCHRE,maxrows=2)

    def logic(self):
        self.page("从公告原文到综合分")
        self.text(L,111,"规则型中文 NLP   /   交易日对齐   /   同期信号融合   /   三日窗口复核",9.6,MUTED)
        y = 140
        for i, (title, desc) in enumerate(self.d["method"], 1):
            self.text(L,y,str(i).zfill(2),10,BLUE,True)
            self.text(L+24,y,title,10.8,INK,True)
            y=self.para(y+16,desc,9.35,14.2,x=L+24,width=R-L-24,color=MUTED)+11
        self.line(L,y-4,R,y-4)
        y+=18
        g=self.focus
        if g:
            b,w=g["bar"],g["window"]
            self.heading(y,f"代入实例   /   {g['key']} 组     {g['date']}")
            y+=22
            doc=next((q for q in g["docs"] if q["metrics"]),g["docs"][0])
            metrics=doc["metrics"]
            if metrics.get("current") is not None:
                body=(f"{doc['published']} 披露的《{doc['title']}》中，销量为右侧五列。本月同比 = "
                      f"({metrics['current']:,} ÷ {metrics['prior']:,} - 1) × 100% = {number(metrics['currentYoY'],'%')}。"
                      f"累计同比 = ({metrics['year']:,} ÷ {metrics['priorYear']:,} - 1) × 100% = {number(metrics['ytdYoY'],'%')}。")
            else:
                body=f"{doc['published']} 披露的《{doc['title']}》。"+doc["reason"]
            y=self.para(y,body,9.5,15,maxrows=3)+3
            scores=[d["score"] for d in g["docs"] if d["score"] is not None]
            terms="，".join(d["kind"]+" "+number(d["score"])+" 分" for d in g["docs"]
                           if d["score"] is not None and not (metrics and d is doc))
            if metrics:
                direct=lambda x:"+1" if x>0 else "-1" if x<0 else "0"
                terms=(f"{doc['kind']}得分 = 100 × (2 × ({direct(metrics['currentYoY'])}) + "
                       f"({direct(metrics['ytdYoY'])})) ÷ 3 = {number(doc['score'])}")+("，"+terms if terms else "")
            y=self.para(y,terms+"。",9.5,15,maxrows=3)
            expression=" + ".join("("+number(v)+")" for v in scores)
            y=self.para(y,f"同一观察日的文本均分 S = [{expression}] ÷ {len(scores)} = {number(g['text'])}。",9.5,15)+3
            votes=[1 if x>0 else -1 if x<0 else 0 for x in (b["pct"],b["close"]-b["ma20"],b["macd"])]
            y=self.para(y,f"T 日涨跌 {number(b['pct'],'%')}，收盘 {b['close']:.2f} 元，MA20 为 {b['ma20']:.4f} 元，"
                        f"MACD 柱 {b['macd']:+.5f}，量比 {number(b['volumeRatio'],'',3,False)} 倍。",9.5,15)
            y=self.para(y,f"盘面分 M = 100 × [({votes[0]:+d}) + ({votes[1]:+d}) + ({votes[2]:+d})] ÷ 3 = {number(g['market'])}。",9.5,15)+2
            self.rect(L,y,R-L,31,FAINT)
            self.text(L+11,y+20,"F = (S + M) ÷ 2 = "+number(g["score"])+" 分    /    "+g["relation"],11,BLUE,True)
            self.text(R-10,y+20,"计算保留原精度，展示值已四舍五入",8.5,MUTED,False,"right")
            y+=51
            if w:
                result=f"从 {w['start']} 到 {w['end']}，个股由 {w['startClose']:.2f} 元变为 {w['endClose']:.2f} 元，累计 {number(w['pct'],'%')}。"
                if w["excess"] is not None:
                    result+=(f"{self.ref}由 {w['indexStart']:,.3f} 点变为 {w['indexEnd']:,.3f} 点，累计 {number(w['benchmark'],'%')}。"
                             f"相对表现为 {number(w['excess'])} 个百分点。")
                    if w["pct"] < 0 < w["excess"]:
                        result+="个股与指数均下跌，个股跌幅更小。"
                y=self.para(y,result,9.5,15)
            scores=[row["score"] for row in self.groups if row["score"] is not None]
            y=self.para(y+6, f"全部 {len(scores)} 个有效观察日的综合分合计 {number(sum(scores))}，"
                        f"等权平均得到 {number(self.s['score'])} 分。",9.5,15)
        else:
            y=self.para(y,self.d["lead"])
        self.heading(max(708,y+10),"解释边界")
        self.para(max(728,y+30),self.d["limits"],9.3,14.6,color=MUTED)

    def evidence(self):
        self.page("公告证据与数据来源")
        self.text(L,110,"按披露日期倒序列出。右侧链接可打开巨潮资讯原始 PDF，页数表示已解析页数与总页数。",9.4,MUTED)
        entries=[(d,g["key"]) for g in reversed(self.groups) for d in g["docs"]]
        entries.extend((d,"待定") for d in self.d["pending"])
        y=127
        for doc,key in sorted(entries,key=lambda x:x[0]["published"],reverse=True):
            self.line(L,y,R,y)
            self.text(L,y+16,doc["published"]+"    /    "+key+" 组    /    "+doc["kind"]+"    "+number(doc["score"]),
                      8.8,BLUE,True)
            pages=f"{doc['read']} / {doc['pages']} 页" if doc["read"] else "仅原件"
            self.text(R-75,y+16,pages,8.2,MUTED,False,"right")
            self.link(R-61,y+16,"原公告 PDF",doc["url"],8.4)
            self.text(L,y+34,doc["title"],9.8,INK,True,width=R-L)
            detail=doc.get("status",doc["reason"])
            if doc["rule"]=="periods" and doc["kind"]=="季度业绩":
                detail=doc["reason"]+" 数值取自归母净利润行。"
            if doc["kind"]=="减值计提" and doc["evidence"]!=doc["title"]:
                detail=doc["evidence"].rstrip(",，")+"。"+doc["reason"]
            self.text(L,y+50,detail,8.9,MUTED,width=R-L)
            y+=64
        self.line(L,y,R,y)
        self.heading(668,"数据记录")
        q,ann=self.q,self.d["notices"]
        y=self.para(689,ann["source"]+"。公告批次采集于 "+clock(ann["collected_at"])+"。每份公告保留原件链接、提取证据和单篇得分。",9.3,15,color=MUTED)
        for entry in [q,self.d["benchmark"]]:
            if not entry:
                continue
            self.text(L,y+5,f"{entry['name']}   /   {entry['symbol']}   /   {entry['source']}   /   获取于 {clock(entry['fetchedAt'])}",
                      9.3,INK)
            code,exchange=entry["symbol"].split(".")
            if entry["source"]=="新浪财经":
                params=urlencode(dict(symbol=exchange.lower()+code,scale=240,ma="no",datalen=500))
                self.link(R-63,y+5,"日线数据源","https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?"+params,8.5)
            elif entry["source"]=="腾讯证券":
                self.link(R-63,y+5,"日线数据源","https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param="+exchange.lower()+code+",day,,,500,",8.5)
            y+=18
        self.para(765,"报告固定本次采集结果，随附 JSON 可离线复核。在线数据源会滚动更新，后续查询可能出现不同的公告和行情窗口。",
                  8.6,13,color=MUTED)

    def write(self):
        self.overview()
        self.logic()
        self.evidence()
        self.c.save()


def main():
    parser = argparse.ArgumentParser(description="将综合研判页导出的 JSON 转为三页课程报告")
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--author", default="")
    parser.add_argument("--font",default="C:/Windows/Fonts/msyh.ttc")
    parser.add_argument("--bold",default="C:/Windows/Fonts/msyhbd.ttc")
    args = parser.parse_args()
    for name,path in [("body",args.font),("bold",args.bold)]:
        pdfmetrics.registerFont(TTFont(name,path,subfontIndex=0))
    data = json.loads(args.snapshot.read_text(encoding="utf-8-sig"))
    args.output.parent.mkdir(parents=True,exist_ok=True)
    Note(data,args.output,args.author).write()


if __name__ == "__main__":
    main()

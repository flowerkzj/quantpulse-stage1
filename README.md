# QuantPulse · 金融标的时序分析系统

北京邮电大学《自然语言处理》课程作业二 · 邹俊华

输入 A 股代码、股票简称或标题关键词，QuantPulse 会从[巨潮资讯网](https://www.cninfo.com.cn/)获取上市公司公告，提取 PDF 正文，清洗、去重后存入 SQLite。选择一份公告即可对照原文与清洗结果、打开原始 PDF 或导出 JSON。

![贵州茅台公告原文、清洗后文本和重复采集统计](screenshots/02-600519-dedup.jpg)

## 项目阶段

| 版本 | 主要功能 | 入口 |
| --- | --- | --- |
| 阶段二 · v2.0 | 真实公告采集、文本清洗与持久化 | [前端](frontend/index.html) · [采集后端](backend/notices.py) · [运行截图](screenshots/) |
| 阶段一 · v1.0 | 股票代码查询与模拟行情展示 | [原始代码](https://github.com/flowerkzj/quantpulse-stage1/tree/v1.0) · [报告](https://github.com/flowerkzj/quantpulse-stage1/blob/v1.0/main.pdf) · [LaTeX 源码](https://github.com/flowerkzj/quantpulse-stage1/blob/v1.0/main.tex) |

当前主分支使用 Python 服务提供公告采集和静态页面。导航栏中的“模拟行情”保留阶段一的演示功能，模拟数据不参与公告采集。

## 运行效果

在课程服务器上输入 `600519`，页面展示贵州茅台最近 8 份公告。选择[贵州茅台 2026 年中期权益分派实施公告](https://static.cninfo.com.cn/finalpage/2026-12-12/1225720858.PDF)，可对照 4 页 PDF 的提取原文与清洗结果。该样本由 2,371 个字符精简到 1,887 个字符，合并 28 处断行。截图记录了 2026 年 12 月 14 日的实际采集结果，之后查询会随公告更新。

| 实际操作 | 获取公告 | 新增入库 | 重复跳过 |
| --- | ---: | ---: | ---: |
| [首次采集贵州茅台](screenshots/01-600519-initial.jpg) | 8 | 8 | 0 |
| [点击“重新采集”](screenshots/02-600519-dedup.jpg) | 8 | 0 | 8 |
| 输入标题关键词“回购” | 8 | 8 | 0 |

## 启动与访问

使用 Python 3.10 或以上版本。在项目根目录安装 PDF 解析依赖并启动标准库 HTTP 服务。

```bash
python -m pip install "pypdf>=6.6,<7"
python backend/stdlib_server.py --host 127.0.0.1 --port 8080
```

打开 [http://127.0.0.1:8080/](http://127.0.0.1:8080/)，输入 `600519`、`宁德时代` 或 `回购` 即可体验。安装依赖与首次采集需要联网。

- **Windows**　也可运行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\start_local.ps1`，启动器会在当前项目创建独立虚拟环境。
- **Linux 课程服务器**　使用 `bash deploy_linux.sh 13017` 后台启动，使用 `bash stop_linux.sh` 停止。若课程网络要求 SSH 转发，使用自己的账号建立本地转发后再访问对应端口。

可选 FastAPI 入口与标准库入口共用采集逻辑和数据库。安装 `python -m pip install -r backend/requirements.txt` 后，运行 `python -m uvicorn backend.main:app --host 127.0.0.1 --port 8080`，选择其中一种入口即可。

## 采集、清洗与存储

1. **检索**　`GET /api/announcements?q=600519` 接收股票代码、股票简称或标题关键词。代码支持 `600519.SH`、`SH600519` 等形式。程序从巨潮证券目录匹配代码或简称，其他文字走公告标题检索。每批最多获取 8 份 A 股公告。页面的分类标签按标题中的关键词生成。
2. **提取**　后端根据公告目录给出的路径下载原始 PDF，用 pypdf 提取含排版空白的文字，保存为 `raw`。单份 PDF 上限为 12 MiB，最多读取前 8 页。长文在页面标明已读取页数与总页数。纯图片扫描件未做 OCR，无法提取足够文字的文件会跳过并提示。
3. **清洗**　保留原文另存 `cleaned`。清除控制字符、独立页码和空行，压缩连续空白，规范全角字母、数字和项目符号，按行尾标点和标题特征合并疑似中文断行。跨列排版和表格可能影响提取结果，数字与版式以原始 PDF 为准。
4. **去重**　先按证券代码和公告编号复用记录。对所有页均已提取的公告，再按同一股票的清洗文本 SHA-256 去重。长文节选仅按编号去重，避免因封面相似误判。SQLite 的唯一索引与写事务防止并发重复入库。
5. **持久化**　首次查询会创建 `data/cninfo.sqlite3`。`notices` 保存证券、标题、公告日期、来源、原始链接、原文、清洗文本、页数、字符统计和采集时间。`notice_keys` 维护公告编号与文本记录的映射，`batches` 保存每个查询最近一次采集的记录与统计。
6. **刷新**　相同查询在 10 分钟内默认读取缓存，页面显示原批次时间和统计。“重新采集”通过 `refresh=1` 跳过查询缓存，重读目录并只下载未入库的文件。上游临时失败时标明历史记录，首次查询无历史数据时显示错误。

## 代码入口

| 文件 | 用途 |
| --- | --- |
| `frontend/index.html`、`notices.js`、`notices.css` | 检索、排序、原文对照、复制与 JSON 导出 |
| `backend/notices.py` | 巨潮目录与文件请求、清洗、去重、SQLite 读写 |
| `backend/pdf_reader.py` | 在独立子进程提取 PDF 版式文本 |
| `backend/stdlib_server.py`、`backend/main.py` | 标准库 HTTP 服务和可选 FastAPI 服务 |
| `frontend/market.html`、`app.js`、`styles.css` | 阶段一模拟行情页面 |

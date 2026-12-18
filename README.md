# QuantPulse · A 股行情与公告看板

北京邮电大学《自然语言处理》课程作业二 · 阶段三 v3.2.1 · 邹俊华

输入股票代码或简称，查看真实的 A 股**不复权日线**。Python 后端计算技术指标，前端用 [Apache ECharts](https://echarts.apache.org/handbook/zh/basics/download/) 将 K 线、成交量和 MACD 对齐到同一交易日。点击「公司公告」可查看这只股票在[巨潮资讯网](https://www.cninfo.com.cn/)发布的公告原文和清洗结果。

![课程服务器上的贵州茅台行情看板，显示 60 个交易日的 K 线、均线、成交量、MACD 和区间对比](screenshots/03-market-dashboard.jpg)

[查看浅色模式下的宁德时代 120 日收盘线](screenshots/04-close-light.jpg)

## 看板操作

点击左上角 QuantPulse 或当前的「行情看板」只会回到页面顶部，保留当前股票、缩放范围和指标。直接打开首页时，优先恢复本浏览器最近成功查看的股票，其次取自选列表第一只。没有可用记录时使用示例股票贵州茅台。带 `?symbol=600036` 等参数的链接优先打开指定股票。

从「公司公告」返回时，按股票查询可回到对应公司。按标题关键词检索多家公司时，返回链接保留进入检索前的股票。

右上角的太阳和月亮按钮可切换深浅色。浏览器会记住选择，公告页也会使用相同的配色。顶部横线展示当天的最低价和最高价，圆点标记收盘价。图表下方分别显示交易日期和服务器获取行情的北京时间。

1. 输入 `600519`、`300750.SZ`、`SH600519` 或完整股票简称后按 Enter。也可按 `/` 定位搜索框，输入拼音首字母后从候选列表中选择。点击星标可保存自选股，列表仅存在当前浏览器。
2. 选择近 20、60、120 或 250 个交易日。在「日 K」和「收盘线」之间切换时，当前日期区间和指标选择保持不变。滚轮缩放，拖动平移，双击复位。悬停可查看开高低收和当日指标，也可以聚焦图表后用左右方向键逐日查看。
3. 默认显示均线和 MACD，点击 BOLL 可叠加布林带。K 线红涨绿跌，以开盘和收盘价比较。顶部涨跌幅按前一交易日收盘价计算。
4. 「区间对比」将可见首日收盘价设为基准，蓝色实线表示个股累计涨跌幅，虚线表示所选指数。点击上证指数、深证成指或创业板指即可切换虚线，鼠标悬停可查看当天的对比数值。缺少对应交易日期时曲线断开，首日或末日缺失时区间数值显示短横线。
5. 电脑端点击「收起侧栏」可加宽图表并保留搜索和报价。点击「放大图表」进入全屏图表，按 Esc 退出。手机上自选股和区间对比位于主图下方。导出按钮下载当前可见区间的 CSV，含价格、成交量和指标。

## 公告采集与清洗

输入股票代码、简称或标题关键词，最多展示 8 条公告，每份 PDF 提取前 8 页。左栏保留版式文本，右栏精简空白并合并段内断行。繁体中文按原文保留，表格数字和下一页的文字分行显示。点击「查看原公告」可核对完整 PDF。

后端用 pypdf 逐页提取文字，遇到空白或疑似乱码时，用 PDFium 再读该页。部分 H 股公告的字体缺少 Unicode 映射，PDFium 可以通过内置的中文字符映射恢复正文。查询时会重读旧缓存中疑似乱码的记录，成功后保留原记录编号。纯图片扫描件暂不支持 OCR。无法提取正文时，列表标记「仅原件」并保留 PDF 链接，空白文本不计入新增入库。点击「重新采集」会重试。

## 启动与部署

在项目根目录使用 Python 3.10 或更高版本。行情看板只依赖 Python 标准库。公告页的 PDF 正文提取需要 pypdf 和 pypdfium2。

```bash
python -m pip install "pypdf>=6.6,<7" "pypdfium2>=5.13,<6"
python backend/stdlib_server.py --host 127.0.0.1 --port 8080
```

打开[本地看板](http://127.0.0.1:8080/)。首次查询需要后端能够访问数据源。Windows 用户也可运行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\start_local.ps1`。可选 FastAPI 入口与上述服务共用行情、指标和存储逻辑，安装 `backend/requirements.txt` 后运行 `python -m uvicorn backend.main:app --host 127.0.0.1 --port 8080`。

**课程服务器**使用独立目录运行 `bash deploy_linux.sh 13018`。访问 `/api/health` 可核对服务版本为 `3.2.1`。仅开放 SSH 的网络需先转发端口，替换下方示例中的 SSH 端口、用户名和主机名。

```bash
ssh -N -p <SSH端口> -L 127.0.0.1:13018:127.0.0.1:13018 <用户名>@<课程服务器>
```

保持连接，打开[经 SSH 转发的阶段三看板](http://127.0.0.1:13018/)。关闭连接只会断开当前电脑的转发。服务端可在部署目录运行 `bash stop_linux.sh` 停止服务。

## 行情与指标

[行情服务](backend/quotes.py)优先请求[新浪财经](https://finance.sina.com.cn/)日线，失败时切换至[腾讯证券](https://gu.qq.com/)。后端检查价格关系、日期和成交量，按日期去重并升序排列。接口以股为单位，腾讯返回的手数乘以 100 折算为近似股数。页面按手或万手显示。

每次最多获取 500 条日线，[指标模块](backend/indicators.py)先按完整历史计算，再截取所需区间。窗口不足时对应均线和布林带留空。未收盘的日线可能变动或延迟，不复权价格会受除权除息影响。

| 图形 | 计算方式 |
| --- | --- |
| MA | 最近 5、10、20、60 个交易日收盘价的算术平均值 |
| BOLL | 中轨为 MA20，上下轨分别加减最近 20 日收盘价的两倍总体标准差 |
| MACD | DIF = EMA12 − EMA26，DEA = EMA9(DIF)，柱值为 2 × (DIF − DEA)。价格 EMA 从首个收盘价开始递推 |
| 成交量 | 叠加 5 日和 10 日均量线。金色菱形表示当日成交量至少为此前 5 个交易日平均成交量的两倍 |

行情保存在 `data/quotes.sqlite3`，默认缓存 5 分钟。「重新获取行情」可跳过缓存。两个来源都不可用时，页面明确标注历史缓存及抓取时间。没有历史记录时返回错误。阶段一模拟数据只供独立的 `/api/demo/` 接口使用。

## 接口与验证

| GET 路径 | 用途 |
| --- | --- |
| `/api/stock?symbol=600519&days=250` | 获取日线与技术指标。支持 1 至 500 条，`refresh=1` 可强制刷新 |
| `/api/stock?symbol=sh000001&kind=index&days=300&compact=1` | 获取指数的日期与收盘价序列，区分上证指数和个股 `000001.SZ` |
| `/api/stocks?q=gzmt` | 按代码、简称或拼音查找股票 |
| `/api/announcements?q=600519` | 获取公告原文、清洗结果和去重统计 |

在根目录运行 `python -m unittest discover -s tests -v`。13 项离线测试覆盖行情指标、数据源和缓存，以及缺少文字映射的 PDF、分页清洗、异常缓存修复、原件链接保留与失败重试。课程服务器另以贵州茅台、宁德时代、五粮液、平安银行、比亚迪各 500 条日线复核指标，并确认截取近 20 日后指标和完整序列的最后 20 条一致。

可选的前端测试使用 Node.js 运行 `node --test tests/navigation.test.js tests/comparison.test.js`，覆盖首页优先顺序、当前页点击、公告页返回、区间涨跌幅基准和交易日缺失。日常使用无需安装 Node.js。

前端入口为 [index.html](frontend/index.html)，[board.js](frontend/board.js) 处理搜索、自选和对比，[charts.js](frontend/charts.js) 负责图表联动。随项目提供 ECharts 5.6.0 的浏览器文件、[许可证](frontend/vendor/echarts-LICENSE.txt)和[声明](frontend/vendor/echarts-NOTICE.txt)，浏览器无需联网加载图表库。数字使用随前端提供的 Inter 字体，详见 [SIL 开放字体许可证](frontend/vendor/inter-LICENSE.txt)。

## 历史阶段

- [阶段三 v3.0](https://github.com/flowerkzj/quantpulse-stage1/tree/v3.0) 保留初版日 K 看板和技术指标。
- [阶段二 v2.0](https://github.com/flowerkzj/quantpulse-stage1/tree/v2.0) 保留真实公告采集、清洗、去重和存储。[首次采集截图](screenshots/01-600519-initial.jpg)与[重复采集截图](screenshots/02-600519-dedup.jpg)记录同一批公告的入库情况。
- [阶段一 v1.0](https://github.com/flowerkzj/quantpulse-stage1/tree/v1.0) 保留模拟行情、[一页报告](https://github.com/flowerkzj/quantpulse-stage1/blob/v1.0/main.pdf)和 [LaTeX 源文件](https://github.com/flowerkzj/quantpulse-stage1/blob/v1.0/main.tex)。

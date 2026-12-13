# QuantPulse · 金融标的时序分析终端（大作业阶段一）

> 北京邮电大学《自然语言处理》课程大作业 —— **面向金融标的的时序建模方法（阶段一）**  
> 姓名：邹俊华 ｜ 学号：2024213016 ｜ 指导教师：李润楠

本项目利用 Vibe Coding 快速搭建了一套前后端完全分离的暗黑金融风（Dark FinTech）Web 应用，完整跑通 **“前端输入股票代码 $\rightarrow$ 后端接收校验并返回时序与舆情数据 $\rightarrow$ 前端交互式可视化展示”** 的全链路，并原生支持 **Vercel 零配置一键云端部署** 与 **Python FastAPI 标准微服务运行**。

---

## 1. 项目目录结构

```text
作业2_金融标的时序分析系统/
├── frontend/                 # 暗黑金融风前端单页应用（零构建原生 HTML5/CSS3/Canvas）
│   ├── index.html            # 16:9 宽屏金融终端主页面
│   ├── styles.css            # Dark FinTech 样式主题与暗黑滚动条定制
│   └── app.js                # 异步 REST 请求、高分屏 K 线/折线图渲染、实时 API 透视器
├── api/                      # Vercel Node.js Serverless 后端（云端部署零配置自动生效）
│   ├── health.js             # GET /api/health
│   ├── stocks.js             # GET /api/stocks
│   └── stock.js              # GET /api/stock?symbol=AAPL&days=30
├── backend/                  # Linux 课程服务器 & FastAPI 后端
│   ├── main.py               # FastAPI 路由 + 静态前端单端口托管（含 Pydantic 与 CORS）
│   ├── stdlib_server.py      # 零依赖 Python3 标准库兜底后端（无需 pip install 也能跑）
│   └── requirements.txt      # fastapi / uvicorn / pydantic
├── deploy_linux.sh           # 北邮课程服务器 (bupt.ibyteai.com) 一键后台部署脚本
├── stop_linux.sh             # 课程服务器停止后台服务脚本
├── vercel.json               # Vercel 路由、静态发布目录与 /api/* CORS 响应头配置
├── start_local.ps1           # Windows 零依赖本地全栈一键启动器（无需安装 Node/Python）
├── main.tex                  # 官方模板一页纸学术论文范式报告 LaTeX 源码
├── main.pdf                  # XeLaTeX 编译成品一页纸报告
└── README.md                 # 项目说明与免费部署指南
```

---

## 2. REST API 接口契约

| 接口路径 | 方法 | 说明 | 返回示例 |
| :--- | :---: | :--- | :--- |
| `/api/health` | `GET` | 后端健康探针与运行时标识 | `{"status":"ok","service":"QuantPulse..."}` |
| `/api/stocks` | `GET` | 返回 8 只热门美股/A 股标的目录 | `{"count":8,"stocks":[...]}` |
| `/api/stock?symbol=AAPL&days=30` | `GET` | 返回指定股票代码的 OHLCV 时序、MA5/MA20、RSI14、年化波动率及 3 条 NLP 舆情快讯；非法代码返回 HTTP `400` | `{"meta":{...},"summary":{...},"series":[...],"news":[...]}` |

> 前端支持通过 URL 参数自定义后端地址或初始标的，例如：  
> `http://127.0.0.1:8080/?symbol=600519.SH&days=60&chart=line`  
> 或连接独立运行的 FastAPI 后端：`index.html?api=http://127.0.0.1:8000`

---

## 3. 本地运行方式

### 方式 A：Windows 零依赖一键启动（推荐，无需安装 Python / Node.js）

在项目根目录打开 PowerShell，执行：

```powershell
powershell -ExecutionPolicy Bypass -File .\start_local.ps1
```

服务会自动启动于 `http://127.0.0.1:8080/` 并自动打开浏览器，同时提供前端页面与完整的 `/api/*` REST 接口。按 `Ctrl + C` 停止服务。

### 方式 B：使用 Python FastAPI 启动后端

```bash
pip install -r backend/requirements.txt
uvicorn backend.main:app --reload --port 8000
```

随后在浏览器打开 `frontend/index.html?api=http://127.0.0.1:8000`（或使用静态服务器托管 `frontend/`）即可与 FastAPI 后端通信；访问 `http://127.0.0.1:8000/docs` 可查看自动生成的 OpenAPI/Swagger 接口文档。

---

## 4. 部署到北邮课程服务器 `bupt.ibyteai.com`（VS Code Remote-SSH 推荐）

1. 在 **VS Code** 中通过 Remote-SSH 连接到 `bupt.ibyteai.com`（当前 IP `10.122.239.20`），打开你的个人主目录（如 `/home/你的用户名/`）。
2. 直接把本机文件夹 `作业2_金融标的时序分析系统` 拖拽到 VS Code 左侧文件树里（建议重命名为纯英文文件夹 `quantpulse`）。
3. 在 VS Code 底部打开远程终端（`` Ctrl + ` ``），进入目录并执行一键部署命令（默认使用专属端口 `13016`，避免与同学撞端口）：

```bash
cd ~/quantpulse
bash deploy_linux.sh 13016
```

- 脚本会自动优先启用 **FastAPI + Uvicorn**；若环境未装 FastAPI，则无缝切换为 **零依赖 Python3 标准库 REST 服务**（无需 `pip install`），并用 `nohup` 常驻后台且自动自测 `/api/health` 与 `/api/stock`。
- 启动成功后，在校园网浏览器打开：`http://bupt.ibyteai.com:13016/`（如端口被占用，改个数字重跑，例如 `bash deploy_linux.sh 18016`）。
- 如需停止服务：`bash stop_linux.sh`。

---

## 5. 备用方案：3 分钟免费部署到 GitHub + Vercel（公网 HTTPS）

本作业要求交付 **代码仓库链接** + **部署后的在线访问链接**。按以下 3 步操作即可免费上线：

### 第 1 步：上传代码至 GitHub（获取代码仓库链接）
1. 打开 [GitHub](https://github.com/) 并登录，点击右上角 **`+` $\rightarrow$ `New repository`**。
2. 仓库名填写如 `quantpulse-stage1`，可见性选 **`Public`**，点击 **`Create repository`**。
3. 在新建仓库页面点击 **`uploading an existing file`**，将本目录下的以下文件和文件夹直接拖入上传并点击 **`Commit changes`**：
   - `frontend/`（包含 `index.html`、`styles.css`、`app.js`）
   - `api/`（包含 `health.js`、`stocks.js`、`stock.js`）
   - `backend/`（包含 `main.py`、`requirements.txt`）
   - `vercel.json`、`README.md`
4. 上传完成后，浏览器地址栏的 URL（例如 `https://github.com/你的用户名/quantpulse-stage1`）即为你的 **项目代码仓库链接**。

### 第 2 步：一键导入 Vercel 部署（获取在线访问链接）
1. 打开 [Vercel](https://vercel.com/) 并使用 GitHub 账号登录。
2. 点击 **`Add New...` $\rightarrow$ `Project`**，在列表中找到刚刚创建的 `quantpulse-stage1`，点击 **`Import`**。
3. 无需修改任何构建参数（根目录的 `vercel.json` 已自动配置前端静态目录 `frontend` 与 `/api/*` Serverless 函数），直接点击 **`Deploy`**。
4. 等待约 20~40 秒部署完成后，Vercel 会分配一个免费的 HTTPS 公网域名（例如 `https://quantpulse-stage1.vercel.app`），打开后输入 `AAPL` 或 `600519.SH` 确认前端页面与 `/api/stock` 均返回 `200 OK` 即大功告成！

### 第 3 步：回填报告中的真实链接
将你的 GitHub 仓库链接与 Vercel 在线访问链接替换到 `main.tex` 中的交付物速览栏（第 52 行），重新用 XeLaTeX 编译生成最终的 `main.pdf` 提交即可。

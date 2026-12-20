#!/usr/bin/env bash
set -euo pipefail

# QuantPulse 阶段四 · Linux 课程服务器部署脚本
# 用法: bash deploy_linux.sh [端口号]   （阶段四默认端口 13019）

PORT="${1:-13019}"
umask 077
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PID_FILE="$ROOT_DIR/quantpulse.pid"
LOG_FILE="$ROOT_DIR/quantpulse.log"

cd "$ROOT_DIR"

# 1. 选择 Python 解释器
PY_BIN=""
if command -v python3 >/dev/null 2>&1; then
  PY_BIN="$(command -v python3)"
elif command -v python >/dev/null 2>&1; then
  PY_BIN="$(command -v python)"
else
  echo "❌ 未检测到 Python3，请先激活你的 conda 环境（例如 conda activate base）后重试。"
  exit 1
fi

echo ">>> 使用解释器: $PY_BIN"
echo ">>> 启动端口: $PORT"

# 2. 在项目内安装 PDF 阅读依赖，不改动共享环境。
export PYTHONPATH="$ROOT_DIR/.deps${PYTHONPATH:+:$PYTHONPATH}"
if ! "$PY_BIN" -c 'from pypdf import PdfReader' >/dev/null 2>&1; then
  "$PY_BIN" -m pip install --disable-pip-version-check --only-binary=:all: --target "$ROOT_DIR/.deps" 'pypdf>=6.6,<7'
fi
if ! "$PY_BIN" -c 'import pypdfium2' >/dev/null 2>&1; then
  "$PY_BIN" -m pip install --disable-pip-version-check --only-binary=:all: --target "$ROOT_DIR/.deps" 'pypdfium2>=5.13,<6'
fi
"$PY_BIN" -c 'from pypdf import PdfReader; import pypdfium2'
if [ -f "$PID_FILE" ]; then
  bash "$ROOT_DIR/stop_linux.sh"
  sleep 1
fi

# 3. 默认使用标准库。如已安装可选依赖，指定 ENGINE=fastapi 切换入口。
if [ "${ENGINE:-stdlib}" = "fastapi" ]; then
  ENGINE="FastAPI + Uvicorn"
  nohup "$PY_BIN" -m uvicorn backend.main:app --host 0.0.0.0 --port "$PORT" >"$LOG_FILE" 2>&1 &
else
  ENGINE="Python3 Stdlib REST Server + pypdf + PDFium"
  nohup "$PY_BIN" "$ROOT_DIR/backend/stdlib_server.py" --host 0.0.0.0 --port "$PORT" >"$LOG_FILE" 2>&1 &
fi

NEW_PID=$!
echo "$NEW_PID" > "$PID_FILE"
echo ">>> 后端引擎: $ENGINE (后台 PID=$NEW_PID)"

# 4. 等待启动并自动做本地全链路健康校验
sleep 2
if ! kill -0 "$NEW_PID" 2>/dev/null; then
  echo "❌ 启动失败（可能是端口 $PORT 已被其他同学占用）。请换一个端口重试，例如: bash deploy_linux.sh 18016"
  echo "--- 错误日志 ---"
  cat "$LOG_FILE"
  exit 1
fi

if command -v curl >/dev/null 2>&1; then
  HEALTH="$(curl -sS --max-time 3 "http://127.0.0.1:$PORT/api/health" || true)"
  echo ">>> 本地健康检查: $HEALTH"
fi

echo ""
echo "=============================================================="
echo " ✅ QuantPulse 已在课程服务器后台常驻运行！"
echo " SSH 端口转发后打开 http://127.0.0.1:$PORT/"
echo " 行情接口 http://127.0.0.1:$PORT/api/stock?symbol=600519"
echo " 📄 查看实时日志 : tail -f $LOG_FILE"
echo " 🛑 停止后台服务 : bash $ROOT_DIR/stop_linux.sh"
echo "=============================================================="

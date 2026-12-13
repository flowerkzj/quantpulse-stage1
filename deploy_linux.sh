#!/usr/bin/env bash
set -euo pipefail

# QuantPulse 一键部署脚本（适用于北邮课程服务器 bupt.ibyteai.com）
# 用法: bash deploy_linux.sh [端口号]   （默认端口 13016，对应学号 2024213016）

PORT="${1:-13016}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PID_FILE="$ROOT_DIR/quantpulse.pid"
LOG_FILE="$ROOT_DIR/quantpulse.log"

cd "$ROOT_DIR"

# 1. 若已有旧实例在运行，先优雅停止
if [ -f "$PID_FILE" ]; then
  OLD_PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then
    echo ">>> 停止旧服务进程 (PID=$OLD_PID)..."
    kill "$OLD_PID" || true
    sleep 1
  fi
  rm -f "$PID_FILE"
fi

# 2. 选择 Python 解释器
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

# 3. 优先使用 FastAPI + Uvicorn，若环境未安装则无缝降级为零依赖 Python3 标准库后端
if "$PY_BIN" -c "import fastapi, uvicorn" >/dev/null 2>&1; then
  ENGINE="FastAPI + Uvicorn"
  nohup "$PY_BIN" -m uvicorn backend.main:app --host 0.0.0.0 --port "$PORT" >"$LOG_FILE" 2>&1 &
else
  ENGINE="Python3 Stdlib REST Server (零依赖模式)"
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
  STOCK_CODE="$(curl -sS -o /dev/null -w "%{http_code}" --max-time 3 "http://127.0.0.1:$PORT/api/stock?symbol=AAPL&days=30" || true)"
  echo ">>> 本地健康检查: $HEALTH"
  echo ">>> 股票接口校验: HTTP $STOCK_CODE"
fi

echo ""
echo "=============================================================="
echo " ✅ QuantPulse 已在课程服务器后台常驻运行！"
echo " 🌐 在线访问链接 : http://bupt.ibyteai.com:$PORT/"
echo " 🔌 接口自测链接 : http://bupt.ibyteai.com:$PORT/api/stock?symbol=AAPL&days=30"
echo " 📄 查看实时日志 : tail -f $LOG_FILE"
echo " 🛑 停止后台服务 : bash $ROOT_DIR/stop_linux.sh"
echo "=============================================================="

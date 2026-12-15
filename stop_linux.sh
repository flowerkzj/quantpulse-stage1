#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
PID_FILE="$ROOT_DIR/quantpulse.pid"

if [ ! -f "$PID_FILE" ]; then
  echo "未找到运行中的 quantpulse.pid，服务可能已停止。"
  exit 0
fi

PID="$(cat "$PID_FILE" 2>/dev/null || true)"
if [[ "$PID" =~ ^[1-9][0-9]*$ ]] && kill -0 "$PID" 2>/dev/null; then
  if [ "$(readlink "/proc/$PID/cwd")" != "$ROOT_DIR" ] ||
     ! grep -azEq '(^|/)backend/stdlib_server\.py$|^backend\.main:app$' "/proc/$PID/cmdline"; then
    echo "进程与本项目不符，未停止。"
    exit 1
  fi
  kill "$PID"
  echo "✅ 已停止 QuantPulse 服务 (PID=$PID)。"
else
  echo "进程 (PID=${PID:-N/A}) 已不存在，清理残留 pid 文件。"
fi
rm -f "$PID_FILE"

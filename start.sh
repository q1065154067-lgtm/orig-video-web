#!/usr/bin/env bash
set -e
PORT=3820 OPS_HUB_DATA_DIR=/tmp/ops-hub-data node /app/ops-hub/server.mjs &
exec uvicorn app:app --host 0.0.0.0 --port "${PORT:-7860}"

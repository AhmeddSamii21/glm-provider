#!/usr/bin/env bash
# mini-service-supervisor.sh — keeps one mini-service alive for the whole
# sandbox session: if the service process ever exits (crash / OOM / bad hot
# reload), it is restarted within 3 seconds. Runs until the sandbox recycles.
# Usage: mini-service-supervisor.sh <service_dir>   (logs go to stdout)
set -u

SERVICE_DIR="${1:?usage: mini-service-supervisor.sh <service_dir>}"
NAME="$(basename "$SERVICE_DIR")"

cd "$SERVICE_DIR" || exit 1

echo "[$NAME] supervisor started at $(date '+%Y-%m-%d %H:%M:%S') (auto-restart every exit, 3s delay)"
while true; do
        bun run dev
        echo "[$NAME] service exited (code $?) at $(date '+%Y-%m-%d %H:%M:%S') — restarting in 3s"
        sleep 3
done

#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ -z "${RELAYER_PRIVATE_KEY:-}" ]]; then
  echo "RELAYER_PRIVATE_KEY is required to run against Ganache Desktop (host RPC 7545)."
  echo "Example:"
  echo "  RELAYER_PRIVATE_KEY=0x... ./scripts/start-ganache-desktop.sh"
  exit 1
fi

cd "$PROJECT_DIR"

docker compose down --remove-orphans

docker compose -f docker-compose.ganache-desktop.yml up --build


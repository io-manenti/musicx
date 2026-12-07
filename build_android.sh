#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

echo "Starting Android build via Docker..."
docker compose -f docker-compose.build.yml build
docker compose -f docker-compose.build.yml run --rm android-builder

echo "Build process finished!"

LATEST_APK="$(ls -t musicx_*.apk 2>/dev/null | head -n 1 || true)"
if [ -n "${LATEST_APK}" ]; then
  echo "APK gerado: $(pwd)/${LATEST_APK}"
else
  echo "Nenhum arquivo musicx_*.apk encontrado na raiz do projeto."
fi

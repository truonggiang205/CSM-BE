#!/usr/bin/env bash
# Cập nhật CSM trên VPS: lấy code mới nhất của nhánh main, kéo image mới, khởi động lại container.
# GitHub Actions (workflow deploy.yml) gọi script này qua SSH; chạy tay cũng được:
#   bash ~/csm/CSM-BE/scripts/deploy/deploy.sh            # cập nhật toàn bộ
#   bash ~/csm/CSM-BE/scripts/deploy/deploy.sh frontend   # chỉ cập nhật FE
set -euo pipefail
cd "$(dirname "$0")/../.."

BRANCH="${DEPLOY_BRANCH:-main}"
COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.prod.yml)

if [ ! -f .env ]; then
  echo "❌ Chưa có file .env. Chạy: bash scripts/deploy/make-env.sh"; exit 1
fi

echo "==> Lấy code mới nhất ($BRANCH)"
git fetch --quiet origin "$BRANCH"
git checkout --quiet "$BRANCH"
git reset --quiet --hard "origin/$BRANCH"   # .env không bị ảnh hưởng (đã gitignore)

echo "==> Kéo image mới từ GitHub Container Registry"
"${COMPOSE[@]}" pull --quiet "$@"

echo "==> Khởi động lại container"
"${COMPOSE[@]}" up -d --remove-orphans "$@"

echo "==> Dọn image cũ"
docker image prune -f >/dev/null

"${COMPOSE[@]}" ps --format 'table {{.Name}}\t{{.Status}}'
echo "✅ Deploy xong lúc $(date '+%H:%M %d/%m/%Y')"

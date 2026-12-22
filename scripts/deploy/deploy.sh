#!/usr/bin/env bash
# Cập nhật CSM trên VPS: lấy code mới nhất của nhánh main, kéo image mới, khởi động lại container.
# GitHub Actions (workflow deploy.yml) gọi script này qua SSH; chạy tay cũng được:
#   bash ~/csm/CSM-BE/scripts/deploy/deploy.sh            # cập nhật toàn bộ
#   bash ~/csm/CSM-BE/scripts/deploy/deploy.sh frontend   # chỉ cập nhật FE
set -euo pipefail
cd "$(dirname "$0")/../.."

# CD của CSM-BE và CSM-FE có thể SSH vào cùng lúc: khoá để hai lần deploy chạy lần lượt,
# tránh lỗi "removal of container ... is already in progress".
exec 9>/tmp/csm-deploy.lock
if ! flock -n 9; then
  echo "==> Đang có lần deploy khác chạy, chờ nó xong..."
  flock 9
fi

BRANCH="${DEPLOY_BRANCH:-main}"
COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.prod.yml)

if [ ! -f .env ]; then
  echo "❌ Chưa có file .env. Chạy: bash scripts/deploy/make-env.sh"; exit 1
fi

echo "==> Lấy code mới nhất ($BRANCH)"
git fetch --quiet origin "$BRANCH"
git checkout --quiet "$BRANCH"
git reset --quiet --hard "origin/$BRANCH"   # .env không bị ảnh hưởng (đã gitignore)

# Sao lưu trước khi cập nhật toàn bộ, vì image mới có thể chạy migration
if [ "$#" -eq 0 ] && docker ps --format '{{.Names}}' | grep -qx csm-mysql; then
  echo "==> Sao lưu database"
  bash scripts/deploy/backup-db.sh
fi

echo "==> Kéo image mới từ GitHub Container Registry"
"${COMPOSE[@]}" pull --quiet "$@"

echo "==> Khởi động lại container"
if [ "$#" -gt 0 ]; then
  # Chỉ cập nhật service được chỉ định (vd frontend), không tạo lại các service nó phụ thuộc
  "${COMPOSE[@]}" up -d --no-deps "$@"
else
  "${COMPOSE[@]}" up -d --remove-orphans
fi

echo "==> Dọn image cũ"
docker image prune -f >/dev/null

"${COMPOSE[@]}" ps --format 'table {{.Name}}\t{{.Status}}'
echo "✅ Deploy xong lúc $(date '+%H:%M %d/%m/%Y')"

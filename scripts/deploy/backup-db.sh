#!/usr/bin/env bash
# Sao lưu toàn bộ database CSM trên VPS ra ~/csm/backup, giữ các bản trong 7 ngày gần nhất.
#   Chạy tay:     bash ~/csm/CSM-BE/scripts/deploy/backup-db.sh
#   Hằng đêm 2h:  bash ~/csm/CSM-BE/scripts/deploy/backup-db.sh --install-cron
#   Khôi phục:    gunzip -c <file>.sql.gz | docker exec -i csm-mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot'
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-$HOME/csm/backup}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-7}"
SCRIPT="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"

if [ "${1:-}" = "--install-cron" ]; then
  LINE="0 2 * * * bash $SCRIPT >> $BACKUP_DIR/backup.log 2>&1"
  mkdir -p "$BACKUP_DIR"
  { crontab -l 2>/dev/null | grep -vF "$SCRIPT" || true; echo "$LINE"; } | crontab -
  echo "✅ Đã đặt lịch sao lưu lúc 2h hằng đêm (giờ của VPS)"
  exit 0
fi

umask 077
mkdir -p "$BACKUP_DIR"
FILE="$BACKUP_DIR/auto-$(date '+%Y%m%d-%H%M%S').sql.gz"

# Mật khẩu root lấy từ biến môi trường có sẵn trong container, không hiện trên dòng lệnh
docker exec csm-mysql sh -c '
  export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"
  DBS=$(mysql -uroot -N -e "SHOW DATABASES LIKE \"csm\\_%\"")
  exec mysqldump -uroot --single-transaction --quick --routines --databases $DBS
' | gzip > "$FILE.tmp"
mv "$FILE.tmp" "$FILE"

find "$BACKUP_DIR" -name 'auto-*.sql.gz' -mtime +"$KEEP_DAYS" -delete
find "$BACKUP_DIR" -name 'auto-*.tmp' -mmin +60 -delete
echo "✅ Đã sao lưu: $FILE ($(du -h "$FILE" | cut -f1))"

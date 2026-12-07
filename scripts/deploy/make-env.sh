#!/usr/bin/env bash
# Tạo file .env production từ .env.production.example: điền tên miền + sinh mật khẩu/khoá ngẫu nhiên.
# Dùng:  bash scripts/deploy/make-env.sh                 (tự lấy IP công khai -> <IP>.sslip.io)
#        bash scripts/deploy/make-env.sh csm.tenban.com  (tên miền riêng)
set -euo pipefail
cd "$(dirname "$0")/../.."

if [ -f .env ]; then
  echo "ℹ️  Đã có file .env, không ghi đè. Muốn tạo lại thì xoá/đổi tên .env trước."
  exit 0
fi

DOMAIN="${1:-}"
if [ -z "$DOMAIN" ]; then
  IP="$(curl -fsS4 https://api.ipify.org || curl -fsS4 https://ifconfig.me)"
  DOMAIN="${IP}.sslip.io"
fi

rnd() { openssl rand -hex "${1:-32}"; }
pw() { echo "$1@$(openssl rand -hex 4)"; }

MYSQL_PW="$(rnd 16)"
cp .env.production.example .env
sed -i \
  -e "s/<IP-VPS>.sslip.io/${DOMAIN}/g" \
  -e "s/CHANGE_ME_MYSQL_PASSWORD/${MYSQL_PW}/g" \
  -e "s/CHANGE_ME_RABBITMQ_PASSWORD/$(rnd 16)/" \
  -e "s/CHANGE_ME_JWT_SECRET\"/$(rnd)\"/" \
  -e "s/CHANGE_ME_JWT_REFRESH_SECRET/$(rnd)/" \
  -e "s/CHANGE_ME_INTERNAL_SECRET/$(rnd)/" \
  -e "s/CHANGE_ME_PAYMENT_SIMULATION_SECRET/$(rnd)/" \
  -e "s/CHANGE_ME_SEED_PASSWORD/$(pw CsmDemo)/" \
  -e "s/CHANGE_ME_ADMIN_PASSWORD/$(pw Admin)/" \
  -e "s/CHANGE_ME_MANAGER_PASSWORD/$(pw Manager)/" \
  -e "s/CHANGE_ME_STAFF_PASSWORD/$(pw Staff)/" \
  -e "s/CHANGE_ME_CUSTOMER_PASSWORD/$(pw Customer)/" \
  .env
chmod 600 .env

echo "✅ Đã tạo .env cho tên miền: https://${DOMAIN}"
echo "   Mật khẩu tài khoản demo (ghi lại để đăng nhập sau khi seed):"
grep -E '^SEED_(ADMIN|MANAGER|STAFF|CUSTOMER)_PASSWORD' .env | sed 's/^/     /'
echo "   Nhớ điền SMTP_USER / SMTP_PASS (Gmail App Password) nếu muốn gửi email OTP thật: nano .env"

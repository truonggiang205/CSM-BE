#!/usr/bin/env bash
# Cài đặt VPS Ubuntu 22.04/24.04 (x86 hoặc ARM, kể cả Oracle Cloud) lần đầu cho CSM (chạy 1 lần, quyền sudo):
#   - Docker Engine + Docker Compose plugin
#   - Node.js 22 (chỉ để chạy script seed dữ liệu demo)
#   - 2GB swap (VPS RAM nhỏ đỡ bị tràn bộ nhớ)
#   - Tường lửa UFW: chỉ mở SSH, 80, 443
# Dùng:  curl -fsSL https://raw.githubusercontent.com/truonggiang205/CSM-BE/main/scripts/deploy/setup-vps.sh | sudo bash
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Hãy chạy bằng sudo: sudo bash $0"; exit 1
fi
TARGET_USER="${SUDO_USER:-$(logname 2>/dev/null || echo root)}"

echo "==> Cập nhật hệ thống"
apt-get update -y
DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates curl git ufw openssl

if ! command -v docker >/dev/null 2>&1; then
  echo "==> Cài Docker"
  curl -fsSL https://get.docker.com | sh
fi
usermod -aG docker "$TARGET_USER" || true
systemctl enable --now docker

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 20 ]; then
  echo "==> Cài Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

if [ ! -f /swapfile ] && [ "$(swapon --show | wc -l)" -eq 0 ]; then
  echo "==> Tạo 2GB swap"
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

if [ -f /etc/iptables/rules.v4 ] && grep -q -- "-j REJECT" /etc/iptables/rules.v4; then
  # Máy Ubuntu của Oracle Cloud dùng sẵn iptables (chặn mọi cổng trừ 22) + netfilter-persistent.
  # Không bật UFW chồng lên, chỉ thêm luật mở 80/443 trước luật REJECT rồi lưu lại.
  echo "==> Phát hiện iptables kiểu Oracle Cloud: mở 80, 443"
  for rule in "-p tcp --dport 80" "-p tcp --dport 443" "-p udp --dport 443"; do
    # shellcheck disable=SC2086
    iptables -C INPUT $rule -j ACCEPT 2>/dev/null || iptables -I INPUT 1 $rule -j ACCEPT
  done
  netfilter-persistent save
else
  echo "==> Tường lửa UFW: mở SSH, 80, 443"
  ufw allow OpenSSH
  ufw allow 80/tcp
  ufw allow 443/tcp
  ufw allow 443/udp
  ufw --force enable
fi

echo "==> Giới hạn dung lượng log Docker"
mkdir -p /etc/docker
if [ ! -f /etc/docker/daemon.json ]; then
  echo '{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "3" } }' > /etc/docker/daemon.json
  systemctl restart docker
fi

docker --version
docker compose version
node -v
echo "✅ Xong! Đăng xuất SSH rồi đăng nhập lại để user '$TARGET_USER' dùng được lệnh docker không cần sudo."

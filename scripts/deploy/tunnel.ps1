# ==============================================================================
# CSM - Chạy toàn bộ hệ thống trên máy cá nhân và mở link HTTPS công khai qua Cloudflare Tunnel
#
#   .\scripts\deploy\tunnel.ps1            # build code mới + chạy + mở tunnel (lần đầu / sau khi git pull)
#   .\scripts\deploy\tunnel.ps1 -NoBuild   # chạy nhanh, không build lại
#   .\scripts\deploy\tunnel.ps1 -Url       # chỉ in lại link công khai đang chạy
#   .\scripts\deploy\tunnel.ps1 -Stop      # tắt tunnel (web vẫn chạy ở http://localhost:3000)
#
# Yêu cầu: Docker Desktop đang chạy, file .env trong CSM-BE, repo CSM-FE nằm cạnh CSM-BE.
# Hướng dẫn: docs/huong-dan-cloudflare-tunnel.md
# ==============================================================================
param(
  [switch]$NoBuild,
  [switch]$Url,
  [switch]$Stop
)

$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Set-Location (Join-Path $PSScriptRoot '..\..')
$files = @('-f', 'docker-compose.yml', '-f', 'docker-compose.tunnel.yml')

function Get-TunnelUrl {
  $logs = docker logs csm-cloudflared 2>&1 | Out-String
  $m = [regex]::Matches($logs, 'https://[a-z0-9-]+\.trycloudflare\.com')
  if ($m.Count -gt 0) { return $m[$m.Count - 1].Value }
  return $null
}

if ($Stop) {
  docker compose @files stop cloudflared
  Write-Host 'Đã tắt Cloudflare Tunnel. Web vẫn chạy ở http://localhost:3000' -ForegroundColor Yellow
  exit 0
}

if ($Url) {
  $u = Get-TunnelUrl
  if ($u) { Write-Host "Link công khai: $u" -ForegroundColor Green } else { Write-Host 'Tunnel chưa chạy.' -ForegroundColor Red }
  exit 0
}

if (-not (Test-Path '.env')) {
  Write-Host 'Chưa có file .env. Chạy: npm run env:init' -ForegroundColor Red
  exit 1
}
if (-not (Test-Path '..\CSM-FE\Dockerfile')) {
  Write-Host 'Không thấy repo CSM-FE nằm cạnh CSM-BE (vd E:\TLCN\CSM-FE).' -ForegroundColor Red
  exit 1
}

Write-Host '==> Khởi động MySQL, RabbitMQ, 8 service, frontend và Cloudflare Tunnel...' -ForegroundColor Cyan
if ($NoBuild) {
  docker compose @files up -d
} else {
  docker compose @files up -d --build
}
if ($LASTEXITCODE -ne 0) {
  Write-Host 'docker compose bị lỗi, xem thông báo ở trên (Docker Desktop đã bật chưa?).' -ForegroundColor Red
  exit 1
}

Write-Host '==> Đang lấy link công khai từ Cloudflare...' -ForegroundColor Cyan
$tunnel = $null
for ($i = 0; $i -lt 60 -and -not $tunnel; $i++) {
  Start-Sleep -Seconds 2
  $tunnel = Get-TunnelUrl
}
if (-not $tunnel) {
  Write-Host 'Chưa lấy được link sau 2 phút. Xem log: docker logs csm-cloudflared' -ForegroundColor Red
  exit 1
}

# Trang thanh toán mô phỏng MoMo/VNPay phải chuyển hướng về đúng link công khai
$env:TUNNEL_URL = $tunnel
docker compose @files up -d payment-service | Out-Null
Remove-Item Env:\TUNNEL_URL

try { Set-Clipboard -Value $tunnel } catch { }

Write-Host ''
Write-Host '============================================================' -ForegroundColor Green
Write-Host "  Link demo công khai (đã copy vào clipboard):" -ForegroundColor Green
Write-Host "  $tunnel" -ForegroundColor Green
Write-Host '  Trên máy này vẫn mở được: http://localhost:3000' -ForegroundColor Green
Write-Host '============================================================' -ForegroundColor Green
Write-Host 'Lần đầu mở link có thể mất 10-30 giây. Tắt máy / tắt Docker là link ngừng hoạt động.'
Write-Host 'Mỗi lần tunnel khởi động lại, link sẽ ĐỔI: chạy lại script này để lấy link mới.'

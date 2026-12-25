# Hướng dẫn deploy CSM lên VPS (Docker Compose + Caddy HTTPS + GitHub Actions CD) 🚀

Tài liệu này hướng dẫn từng bước đưa toàn bộ hệ thống CSM (8 service NestJS + MySQL + RabbitMQ + Frontend React) lên **một VPS Linux**, có **HTTPS miễn phí** và **tự động deploy** mỗi khi merge vào nhánh `main`.

> ⏱️ Làm lần đầu khoảng 45–60 phút. Những lần sau chỉ cần merge `dev → main` / `UI → main`, GitHub Actions sẽ tự deploy.

---

## 0. Bức tranh tổng thể

```
 Trình duyệt ──HTTPS──▶ Caddy (:80/:443, tự xin chứng chỉ Let's Encrypt)
                          ├── /api/*, /uploads/*  ──▶ api-gateway:8000 ──▶ auth / product / inventory /
                          │                                                order / payment / notification / discount
                          └── mọi đường dẫn khác  ──▶ frontend:80 (nginx phục vụ React build)
                                                     MySQL 8 + RabbitMQ chỉ chạy nội bộ trong mạng Docker

 GitHub: merge vào main ──▶ Actions build 9 Docker image ──▶ đẩy lên ghcr.io ──▶ SSH vào VPS ──▶ deploy.sh
```

- **Một tên miền duy nhất** cho cả web và API ⇒ không bị lỗi CORS, FE build một lần dùng được ở mọi tên miền.
- **VPS không phải build** (build Node 8 service trên VPS 2–4GB rất chậm, dễ tràn RAM). GitHub Actions build sẵn image, VPS chỉ việc kéo về.
- **Chưa có tên miền?** Dùng [sslip.io](https://sslip.io): `203.0.113.10.sslip.io` tự trỏ về IP `203.0.113.10`, Caddy vẫn xin được HTTPS thật. Không cần đăng ký gì.

Các file liên quan trong repo:

| File | Vai trò |
|---|---|
| `docker-compose.prod.yml` | Ghi đè `docker-compose.yml` cho VPS: dùng image GHCR, thêm Caddy, đóng cổng nội bộ, MySQL gọn RAM |
| `infrastructure/caddy/Caddyfile` | Reverse proxy + HTTPS tự động |
| `.env.production.example` | Mẫu biến môi trường production |
| `scripts/deploy/setup-vps.sh` | Cài Docker, Node 22, swap 2GB, tường lửa (chạy 1 lần) |
| `scripts/deploy/make-env.sh` | Tạo `.env` và tự sinh mật khẩu/khoá ngẫu nhiên |
| `scripts/deploy/deploy.sh` | Kéo code + image mới, khởi động lại (Actions gọi qua SSH) |
| `.github/workflows/deploy.yml` (BE) và `.github/workflows/deploy.yml` (FE) | Pipeline CD |

---

## 1. Chuẩn bị VPS 🖥️

**Cấu hình tối thiểu**

- Hệ điều hành **Ubuntu 22.04 hoặc 24.04**, kiến trúc **x86_64 (amd64)** (image chỉ build cho x86).
- **2 vCPU, 4GB RAM** là thoải mái. 2GB RAM vẫn chạy được nhờ 2GB swap mà script tạo sẵn, chỉ là khởi động chậm hơn.
- Ổ đĩa ≥ 25GB.
- Có **IP public**.

**Gợi ý nơi thuê** (giá/ưu đãi thay đổi theo thời điểm, nên kiểm tra lại trên trang chính thức):

- **Nhóm đang dùng: [BKNS Cheap VPS](https://www.bkns.vn/cloud-server/vps-gia-re.html), gói MMO4** (2 core, 4GB RAM, 40GB SSD, 150.000đ/tháng chưa VAT), thuê theo tháng, thanh toán MoMo. Khi đặt chọn hệ điều hành **Ubuntu 22 x64**.
- Nhà cung cấp VPS Việt Nam khác (AZDIGI, Vietnix, Tino…) cũng được, miễn là Ubuntu x86_64 và ≥ 4GB RAM.

Khi tạo VPS:

1. Chọn Ubuntu 24.04 (hoặc 22.04).
2. Đăng nhập bằng **SSH key** (khuyên dùng) hoặc mật khẩu root.
3. Nếu nhà cung cấp có **Firewall / Security Group** riêng (AWS, GCP…; VPS BKNS không có nên bỏ qua), mở cổng **22, 80, 443** (TCP) và **443 UDP**. Không mở 80/443 thì Caddy không xin được HTTPS.
4. Ghi lại **IP public**, ví dụ `203.0.113.10`.

### Tạo SSH key trên máy Windows (nếu chưa có)

Mở PowerShell:

```powershell
ssh-keygen -t ed25519 -C "csm-ca-nhan"
# Enter liên tục để dùng đường dẫn mặc định C:\Users\<ten>\.ssh\id_ed25519
type $env:USERPROFILE\.ssh\id_ed25519.pub   # dán nội dung này vào ô "SSH key" khi tạo VPS
```

Thử đăng nhập:

```powershell
ssh root@203.0.113.10        # hoặc ssh ubuntu@... tuỳ nhà cung cấp
```

---

## 2. Cho GitHub build image lần đầu 📦

Pipeline build image (x86) chạy khi code vào nhánh `main`.

1. Merge PR deploy này vào `dev` (BE) và `UI` (FE), test như thường lệ.
2. Release `dev → main` (BE) và `UI → main` (FE) bằng merge commit như mọi lần.
3. Vào tab **Actions** của từng repo, workflow **"CD Backend…"** / **"CD Frontend…"** sẽ chạy. Lần đầu mất khoảng 10–15 phút. Job **Deploy lên VPS** sẽ ghi *"Chưa cấu hình secret VPS_HOST nên bỏ qua"*. Đúng như mong đợi ✅.
   - Muốn chạy lại bất kỳ lúc nào: tab Actions → chọn workflow → **Run workflow** → nhánh `main`.
4. **Đặt các image thành Public** (chỉ làm 1 lần) để VPS kéo về không cần đăng nhập:
   - Vào `https://github.com/truonggiang205?tab=packages`, sẽ thấy 9 package: `csm-api-gateway`, `csm-auth-service`, `csm-product-service`, `csm-inventory-service`, `csm-order-service`, `csm-payment-service`, `csm-notification-service`, `csm-discount-service`, `csm-frontend`.
   - Với từng package: bấm vào → **Package settings** (cột phải) → kéo xuống **Danger Zone** → **Change visibility** → **Public** → gõ tên package để xác nhận.
   - Hai repo đã public nên image public cũng không lộ gì thêm. File `.env` (mật khẩu) không nằm trong image.

---

## 3. Cài đặt VPS lần đầu 🔧

SSH vào VPS rồi chạy:

```bash
curl -fsSL https://raw.githubusercontent.com/truonggiang205/CSM-BE/main/scripts/deploy/setup-vps.sh | sudo bash
```

Script sẽ cài Docker + Docker Compose, Node.js 22 (để chạy seed), tạo 2GB swap, bật tường lửa UFW chỉ mở 22/80/443 và giới hạn dung lượng log Docker.

👉 Sau khi xong, **thoát SSH (`exit`) rồi đăng nhập lại** để dùng được lệnh `docker` không cần `sudo`.

> Nếu đăng nhập bằng `root`, nên tạo user thường để chạy app:
> ```bash
> adduser csm && usermod -aG sudo,docker csm
> mkdir -p /home/csm/.ssh && cp ~/.ssh/authorized_keys /home/csm/.ssh/ && chown -R csm:csm /home/csm/.ssh
> ```
> Từ đây đăng nhập bằng `ssh csm@<IP>`. (Dùng thẳng `root` cũng chạy được, chỉ kém an toàn hơn.)

---

## 4. Lấy code và tạo file `.env` 📝

```bash
mkdir -p ~/csm && cd ~/csm
git clone https://github.com/truonggiang205/CSM-BE.git
cd CSM-BE

# Chưa có tên miền: tự lấy IP public -> <IP>.sslip.io
bash scripts/deploy/make-env.sh
# Có tên miền riêng (đã trỏ bản ghi A về IP VPS):
# bash scripts/deploy/make-env.sh csm.tenmien.com
```

Script in ra **mật khẩu các tài khoản demo** (admin, manager, staff, customer). 📌 Ghi lại ngay để đăng nhập sau này. Xem lại bất kỳ lúc nào bằng `grep SEED_ .env`.

Mở `.env` để chỉnh thêm nếu cần:

```bash
nano .env      # Ctrl+O, Enter để lưu; Ctrl+X để thoát
```

- **Email OTP**: ở production hệ thống **không** hiện mã OTP ra màn hình. Muốn khách tự đăng ký được thì:
  - điền `SMTP_USER="ban@gmail.com"`, `SMTP_PASS="<App Password 16 ký tự>"`, `SMTP_FROM="CSM <ban@gmail.com>"` (App Password tạo ở *Tài khoản Google → Bảo mật → Mật khẩu ứng dụng*), **hoặc**
  - tạm đặt `REGISTER_REQUIRE_EMAIL_OTP="false"`.
- **Email đơn hàng**: khách nhận email mỗi khi đơn đổi trạng thái, dùng chung `SMTP_*` ở trên. Tắt riêng bằng `ORDER_EMAIL_ENABLED="false"`. Tài khoản demo `@csm.vn` không được gửi email (`ORDER_EMAIL_SKIP_DOMAINS`), muốn thử thì đăng ký bằng email thật.
- **Thanh toán**: ZaloPay dùng chế độ mô phỏng (`PAYMENT_SIMULATION="true"`). **Ví MoMo** đi qua **cổng MoMo sandbox** khi điền 3 biến `MOMO_*` (xem `docs/huong-dan-momo-sandbox.md`). Phương thức **Thẻ ATM / VNPay** đi qua **cổng VNPay sandbox thật** khi điền `VNPAY_TMN_CODE` và `VNPAY_HASH_SECRET` (xem `docs/huong-dan-vnpay-sandbox.md`); để trống thì cũng quay về mô phỏng.
- **Không** đặt lại các mật khẩu mẫu trong README cho VPS: repo công khai nên ai cũng biết. Muốn dễ nhớ thì tự đặt mật khẩu khác ở `SEED_*_PASSWORD` rồi chạy lại seed.

---

## 5. Khởi động lần đầu ▶️

```bash
cd ~/csm/CSM-BE
bash scripts/deploy/deploy.sh
```

Lệnh này kéo 9 image + MySQL + RabbitMQ + Caddy rồi khởi động. Các service tự chạy migration tạo bảng. Đợi khoảng 1–2 phút rồi kiểm tra:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml ps
```

Tất cả phải ở trạng thái `Up … (healthy)` (riêng `csm-caddy`, `csm-frontend` chỉ hiện `Up`).

Mở trình duyệt: **`https://<IP>.sslip.io`** 🎉 (lần đầu Caddy cần ~10–30 giây để xin chứng chỉ).

Kiểm tra nhanh API: `curl https://<IP>.sslip.io/api/v1/health`

---

## 6. Nạp dữ liệu demo (seed) 🌱

Seed chạy **sau khi** các service đã chạy (thứ tự ngược lại sẽ lỗi migration):

```bash
cd ~/csm/CSM-BE
npm ci --no-audit --no-fund      # lần đầu ~3-5 phút
npm run seed                     # tài khoản, chi nhánh, danh mục, sản phẩm, ảnh, tồn kho, flash sale, combo
# Tuỳ chọn: thêm ~87 đơn hàng mẫu cho Dashboard có số liệu
node scripts/seed-87-records.js
```

Đăng nhập thử `admin@csm.vn` với mật khẩu `SEED_ADMIN_PASSWORD` trong `.env`. ✅

---

## 7. Bật tự động deploy (CD) qua GitHub Actions 🤖

### 7.1. Tạo khoá SSH riêng cho GitHub Actions (trên VPS)

```bash
ssh-keygen -t ed25519 -f ~/.ssh/github_deploy -N "" -C "github-actions-deploy"
cat ~/.ssh/github_deploy.pub >> ~/.ssh/authorized_keys
cat ~/.ssh/github_deploy          # copy TOÀN BỘ, gồm cả dòng BEGIN/END
```

### 7.2. Thêm secret vào **cả hai repo** CSM-BE và CSM-FE

Repo → **Settings → Secrets and variables → Actions**:

Tab **Secrets** → *New repository secret*:

| Tên | Giá trị |
|---|---|
| `VPS_HOST` | IP VPS, ví dụ `203.0.113.10` |
| `VPS_USER` | user SSH, ví dụ `csm` (hoặc `root`) |
| `VPS_SSH_KEY` | nội dung file `~/.ssh/github_deploy` vừa copy |
| `VPS_PORT` | *(tuỳ chọn)* chỉ cần nếu SSH không dùng cổng 22 |

Tab **Variables** → *New repository variable*:

| Tên | Giá trị |
|---|---|
| `SITE_URL` | `https://<IP>.sslip.io` (để workflow tự kiểm tra web sau deploy) |

### 7.3. Chạy thử

Tab **Actions** → **CD Backend (Docker image + deploy VPS)** → **Run workflow** (nhánh `main`). Cả 3 phần *Build image*, *Deploy lên VPS*, *Kiểm tra web* đều xanh là xong 🟢. Làm tương tự ở CSM-FE.

Từ giờ quy trình là:

```
feature branch ──PR──▶ dev / UI (CI + build thử image) ──release──▶ main ──▶ tự build + deploy lên VPS
```

📸 **Minh chứng cho mục "Pipeline CI/CD + lịch sử chạy + link deploy"**: chụp tab Actions (danh sách các lần chạy), một lần chạy chi tiết có 3 job xanh, trang *Environments → production* (GitHub tự ghi lịch sử deploy kèm link web), và trang web đang chạy.

---

## 8. Vận hành hằng ngày 🛠️

Đặt alias cho gọn (thêm vào `~/.bashrc`):

```bash
echo 'alias dc="docker compose -f ~/csm/CSM-BE/docker-compose.yml -f ~/csm/CSM-BE/docker-compose.prod.yml --project-directory ~/csm/CSM-BE"' >> ~/.bashrc && source ~/.bashrc
```

| Việc | Lệnh |
|---|---|
| Xem trạng thái | `dc ps` |
| Xem log 1 service | `dc logs -f --tail=100 order-service` |
| Khởi động lại 1 service | `dc restart auth-service` |
| Deploy tay (giống Actions) | `bash ~/csm/CSM-BE/scripts/deploy/deploy.sh` |
| Về đúng 1 phiên bản cũ | đặt `IMAGE_TAG="<mã commit đầy đủ 40 ký tự>"` trong `.env` rồi `dc up -d` |
| Xem RAM | `free -h` và `docker stats --no-stream` |
| Sao lưu DB | `bash scripts/deploy/backup-db.sh` (giữ 7 ngày trong `~/csm/backup`; `deploy.sh` tự chạy trước mỗi lần cập nhật toàn bộ) |
| Đặt lịch sao lưu 2h đêm | `bash scripts/deploy/backup-db.sh --install-cron` |
| Khôi phục DB | `gunzip -c ~/csm/backup/<file>.sql.gz \| docker exec -i csm-mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot'` |
| Quay về bản trước | Đặt `IMAGE_TAG="<sha commit cũ>"` trong `.env`, rồi `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d`. Nếu bản mới đã chạy migration thì khôi phục DB trước. |
| Xem RabbitMQ UI | trên máy mình: `ssh -L 15672:127.0.0.1:15672 csm@<IP>` rồi mở `http://localhost:15672` |

Sửa `.env` xong thì chạy `dc up -d` để container nhận giá trị mới.

---

## 9. Gặp lỗi thì xem đâu 🆘

| Hiện tượng | Nguyên nhân hay gặp | Cách xử lý |
|---|---|---|
| Trình duyệt báo không kết nối được / chứng chỉ lỗi | Cổng 80/443 chưa mở ở firewall của nhà cung cấp | Mở 80, 443 trong Security Group; xem `dc logs caddy` |
| `docker compose pull` báo `denied` / `unauthorized` | Package GHCR còn Private | Làm lại bước 2.4 (đặt Public) |
| `pull` báo `manifest unknown` | Workflow chưa chạy trên `main` | Tab Actions → Run workflow |
| Lỗi `!reset` / `!override` | Docker Compose cũ | `docker compose version` phải ≥ 2.24; chạy lại `setup-vps.sh` |
| Service `unhealthy`, log báo thiếu biến / `CHANGE_ME` | `.env` chưa đủ | `nano .env`, sửa rồi `dc up -d` |
| Đăng nhập báo lỗi 403 “Không tìm thấy quyền hạn” | Sửa `INTERNAL_SECRET` mà chưa restart hết | `dc up -d --force-recreate` |
| Trang trắng hoặc 502 | `frontend`/`api-gateway` chưa chạy xong | `dc ps`, `dc logs -f api-gateway` |
| Đăng ký không nhận được OTP | Chưa cấu hình SMTP | Bước 4 (Gmail App Password) |
| VPS treo, container bị kill (`OOMKilled`) | Thiếu RAM | Kiểm tra swap `free -h`; nâng VPS lên 4GB |
| Job *Deploy lên VPS* lỗi `ssh: handshake failed` | Sai `VPS_SSH_KEY`/`VPS_USER` | Dán lại toàn bộ private key, kể cả dòng BEGIN/END |

---

## 10. Có tên miền riêng sau này? 🌐

1. Tạo bản ghi **A**: `csm.tenmien.com → <IP VPS>`.
2. Trên VPS sửa `.env`: `SITE_DOMAIN`, `PUBLIC_GATEWAY_URL`, `FRONTEND_URL`, `STORE_WEBSITE_URL`, `CORS_ORIGINS` thành tên miền mới.
3. `dc up -d` → Caddy tự xin chứng chỉ mới.
4. Đổi biến `SITE_URL` trong GitHub (cả hai repo).

> Ảnh sản phẩm lưu đường dẫn tương đối `/uploads/...` nên đổi tên miền không ảnh hưởng ảnh.

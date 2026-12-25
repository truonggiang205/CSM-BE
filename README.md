# 🏪 CSM-BE: Backend hệ thống quản lý chuỗi cửa hàng tiện lợi

> **CSM (Convenience Store Management)** là đồ án môn Tiểu luận chuyên ngành của **Nhóm 04**.
> Hệ thống mô phỏng một chuỗi cửa hàng tiện lợi tại TP.HCM theo mô hình **O2O (Online to Offline)**: khách đặt hàng trên web, hệ thống gợi ý chi nhánh gần nhất và hiện tồn kho từng chi nhánh, nhân viên chi nhánh xác nhận, đóng gói và giao.

Repo này chứa **backend** viết theo kiến trúc **microservices** bằng NestJS. Giao diện web nằm ở repo **[CSM-FE](https://github.com/truonggiang205/CSM-FE)**.

[![CI Backend](https://github.com/truonggiang205/CSM-BE/actions/workflows/ci.yml/badge.svg)](https://github.com/truonggiang205/CSM-BE/actions/workflows/ci.yml)

---

## 📑 Mục lục

1. [Tính năng chính](#-1-tính-năng-chính)
2. [Kiến trúc hệ thống](#️-2-kiến-trúc-hệ-thống)
3. [Công nghệ sử dụng](#-3-công-nghệ-sử-dụng)
4. [Cài đặt và chạy](#-4-cài-đặt-và-chạy)
5. [Tài khoản demo](#-5-tài-khoản-demo)
6. [Tài liệu API](#-6-tài-liệu-api)
7. [Kiểm thử, lint và CI](#-7-kiểm-thử-lint-và-ci)
8. [Cấu trúc thư mục](#-8-cấu-trúc-thư-mục)
9. [Biến môi trường](#-9-biến-môi-trường)
10. [Hạn chế đã biết](#️-10-hạn-chế-đã-biết)
11. [Tài liệu liên quan](#-11-tài-liệu-liên-quan)

---

## ✨ 1. Tính năng chính

### Khách hàng
- Đăng ký tài khoản có **xác thực email bằng mã OTP 6 số**, đăng nhập, quên mật khẩu qua OTP, cập nhật hồ sơ và ảnh đại diện.
- Xem danh mục và chi tiết sản phẩm, tìm kiếm, lọc, lưu sản phẩm yêu thích (wishlist).
- **Chọn chi nhánh gần nhất** theo toạ độ GPS (công thức Haversine) và xem tồn kho của từng chi nhánh.
- Đặt hàng với các phương thức **COD, ATM/VNPay** (cổng VNPay sandbox), **MoMo** (cổng MoMo sandbox), **ZaloPay** (mô phỏng).
- Áp **voucher**, mua **Flash Sale (Giờ Vàng)**, mua **combo**, vòng quay may mắn.
- Theo dõi đơn hàng của mình, huỷ đơn chưa thanh toán, đánh giá đơn đã nhận.

### Nhân viên, quản lý chi nhánh, quản trị viên
- Phân quyền **RBAC** với 4 vai trò: `ADMIN`, `BRANCH_MANAGER`, `STAFF`, `CUSTOMER`. Quản lý và nhân viên bị khoá vào chi nhánh của mình.
- Xử lý đơn theo máy trạng thái: đơn online `PENDING → PAID → DELIVERING → SHIPPED`, đơn COD `CONFIRMED → DELIVERING → SHIPPED` (thu tiền khi giao xong), hoặc `CANCELLED`, bắt buộc **ảnh minh chứng** khi đóng gói và khi giao.
- Quản lý tồn kho đa chi nhánh, nhập kho, cảnh báo sắp hết hàng, **sổ biến động kho** (nhập, giữ chỗ, trừ, hoàn).
- **Tiền và hàng về công ty:** chỉ công ty (`ADMIN`) nhập hàng cho chi nhánh; tiền online vào thẳng công ty; tiền COD chi nhánh thu được theo dõi tới khi admin xác nhận đã nhận (phiếu nộp tiền), quản lý chi nhánh chỉ xem.
- Quản lý sản phẩm, danh mục, chi nhánh, người dùng (khoá/mở khoá tài khoản).
- Quản lý khuyến mãi: voucher (toàn đơn, theo sản phẩm, theo nhóm sản phẩm, theo khung giờ trong ngày), Flash Sale và combo có **suất theo từng chi nhánh**.
- Tuỳ biến trang chủ (banner, popup, thanh thông báo, khu "CSM chọn", bố cục trang chủ) và cài đặt cửa hàng (phí ship, mốc freeship, hotline, phương thức thanh toán).
- Dashboard vận hành và biểu đồ doanh thu.

### Điểm kỹ thuật nổi bật
- 🔁 **Saga Orchestration** trong `order-service`: giữ kho → giữ lượt voucher/Flash Sale/combo → tạo đơn, tự động **bù trừ (compensation)** khi một bước lỗi.
- 🔒 **Khoá bi quan (`pessimistic_write`)** và **idempotency** khi giữ/trừ/hoàn kho và khi giữ lượt khuyến mãi, chống bán vượt tồn khi nhiều người mua cùng lúc.
- 📨 **Kiến trúc hướng sự kiện với RabbitMQ:** `order-service` phát sự kiện `order.created` / `order.status_changed` theo mẫu **Transactional Outbox** (lưu sự kiện cùng transaction với đơn, broker sập không mất sự kiện); `notification-service` tiêu thụ qua queue durable, có **retry + Dead Letter Queue** và **chống xử lý trùng** (idempotent theo `messageId`).
- ⏱️ Tự huỷ đơn online chưa thanh toán sau `ORDER_PAYMENT_TIMEOUT_MINUTES` phút và trả hàng về kho.
- 🛡️ API Gateway xác thực JWT tập trung, gắn header định danh nội bộ (`x-user-id`, `x-user-role`, `x-branch-id`) và **chặn giả mạo header** từ client. Refresh token có thể thu hồi, khoá đăng nhập 5 phút sau 5 lần sai mật khẩu.
- 💳 **Sổ giao dịch thanh toán** (`csm_payment`): tiền nhận được ghi sổ trước rồi mới cập nhật đơn, tự đối soát mỗi phút; đơn huỷ sau khi trả tiền được đánh dấu cần hoàn tiền.
- 🔂 Đặt hàng có **`Idempotency-Key`**: bấm nhiều lần hoặc mạng gửi lại vẫn chỉ tạo một đơn.
- 🚦 API Gateway **giới hạn tần suất**, gắn header bảo mật, chặn API nội bộ và vô hiệu token của tài khoản bị khoá trong khoảng 10 giây.
- ✅ Các service **dừng ngay khi khởi động (fail-fast)** nếu thiếu biến môi trường bắt buộc hoặc secret ngắn hơn 32 ký tự.

### Vòng đời đơn hàng

```mermaid
stateDiagram-v2
    [*] --> PENDING: đặt hàng trả online (giữ kho)
    [*] --> CONFIRMED: đặt hàng COD (trừ kho)
    PENDING --> PAID: cổng báo đã trả tiền (trừ kho)
    PENDING --> CANCELLED: khách huỷ hoặc quá hạn (nhả kho)
    CONFIRMED --> DELIVERING: đơn COD, có ảnh đóng gói
    CONFIRMED --> CANCELLED: huỷ (trả kho)
    PAID --> DELIVERING: có ảnh đóng gói
    PAID --> CANCELLED: shop huỷ (trả kho, đánh dấu hoàn tiền)
    DELIVERING --> SHIPPED: có ảnh giao hàng (COD thu đủ tiền)
    DELIVERING --> CANCELLED: giao không thành (trả kho)
    SHIPPED --> [*]
    CANCELLED --> [*]
```

---

## 🏗️ 2. Kiến trúc hệ thống

```
          [ Khách hàng / Nhân viên / Quản trị viên ]
                           │
                           ▼
              [ Frontend CSM-FE (cổng 3000) ]
                           │  REST /api/v1
                           ▼
 [ API Gateway (8000): định tuyến, xác thực JWT, chống giả mạo header, Swagger ]
   ├── auth-service         (3001) ── csm_auth       Tài khoản, JWT, OTP email, RBAC
   ├── product-service      (3002) ── csm_product    Sản phẩm, danh mục, wishlist, storefront
   ├── inventory-service    (3003) ── csm_inventory  Chi nhánh, tồn kho, sổ kho, Saga kho
   ├── order-service        (3004) ── csm_order      Đặt hàng (Saga), trạng thái đơn, đánh giá, cài đặt
   ├── payment-service      (3005)                   VNPay, MoMo sandbox và trang mô phỏng
   ├── notification-service (3006) ── csm_notification  Thông báo trong ứng dụng, đăng ký nhận tin
   └── discount-service     (3007) ── csm_discount   Voucher, Flash Sale, combo, vòng quay
                           │
                           ▼
              [ MySQL 8 (3306), mỗi service một schema ]

 Sự kiện bất đồng bộ (RabbitMQ, cổng 5672):
   order-service ──(outbox_events)──► exchange "csm.events" (topic)
                                         └─ order.* ──► queue notification.order-events ──► notification-service
                                                          ├─ lỗi tạm thời ─► .retry (chờ 10s rồi quay lại, tối đa 5 lần)
                                                          └─ lỗi vĩnh viễn / quá số lần ─► .dlq
```

| Service | Cổng | Database | Vai trò |
| :--- | :---: | :--- | :--- |
| `api-gateway` | 8000 | (không có) | Cổng duy nhất mở ra ngoài: reverse proxy, xác thực JWT, Swagger UI, phục vụ file ảnh upload. |
| `auth-service` | 3001 | `csm_auth` | Đăng ký (OTP email), đăng nhập, refresh/logout, quên mật khẩu, hồ sơ, avatar, quản lý người dùng. |
| `product-service` | 3002 | `csm_product` | Sản phẩm, danh mục, ảnh, wishlist; storefront (banner, thông báo, section, bố cục trang chủ). |
| `inventory-service` | 3003 | `csm_inventory` | Chi nhánh (tìm gần nhất), tồn kho, nhập kho, `reserve-stock` / `confirm-deduct` / `release-stock` / `return-stock`. |
| `order-service` | 3004 | `csm_order` | Điều phối Saga đặt hàng, máy trạng thái đơn, ảnh minh chứng, thống kê, đánh giá, cài đặt cửa hàng. |
| `payment-service` | 3005 | (không có) | Mô phỏng thanh toán online bằng token JWT ký số hạn 10 phút, có idempotency. |
| `notification-service` | 3006 | `csm_notification` | Consumer RabbitMQ: nhận sự kiện đơn hàng, lưu thông báo cho khách (xem, đánh dấu đã đọc), gửi email cập nhật đơn hàng; lưu email đăng ký nhận tin. |
| `discount-service` | 3007 | `csm_discount` | Voucher, Flash Sale, combo, vòng quay; `claim` / `release` lượt dùng trong Saga. |

Mỗi service sở hữu schema riêng và tự chạy **TypeORM migration** khi khởi động (`DB_SYNC=false`).

### Giao tiếp giữa các service

| Kiểu | Dùng cho | Lý do |
| :--- | :--- | :--- |
| **HTTP đồng bộ** (kèm `INTERNAL_SECRET`) | Saga đặt hàng: giữ/trừ/hoàn kho, giữ/hoàn voucher, Flash Sale, combo, lấy link thanh toán, callback thanh toán | Bước sau cần **kết quả ngay** để quyết định đi tiếp hay bù trừ (rollback). |
| **RabbitMQ bất đồng bộ** | Sự kiện đơn hàng → thông báo cho khách | Không cần chờ; notification chậm hoặc tạm tắt thì đặt hàng vẫn chạy, sự kiện chờ trong queue. |

**Đảm bảo khi gửi sự kiện:**
1. `order-service` ghi đơn hàng và dòng `outbox_events` trong **cùng một transaction**, relay đẩy sang RabbitMQ bằng **confirm channel**, message `persistent`. Broker xác nhận mới đánh dấu `SENT`; RabbitMQ sập thì sự kiện nằm chờ trong DB và tự gửi khi kết nối lại (`GET /orders/health` hiện số sự kiện còn chờ).
2. `notification-service` **ack thủ công** sau khi đã lưu MySQL (at-least-once). Lỗi tạm thời → queue `.retry` (message hết hạn sau `RABBITMQ_RETRY_DELAY_MS`) rồi quay lại, tối đa `RABBITMQ_MAX_RETRIES` lần; JSON hỏng / thiếu dữ liệu / quá số lần → `.dlq` để kiểm tra tay.
3. Cột `notifications.event_id` **UNIQUE** (= `messageId`), nên một sự kiện nhận lại nhiều lần chỉ tạo **một** thông báo và **một** email. Email gửi ngầm từ chính bảng `notifications` (cột `email_*`), SMTP lỗi thì tự thử lại mà không chặn queue.
4. Cả hai service kết nối lại tự động (backoff mũ) khi mất kết nối broker.

**Service discovery:** các service tìm nhau bằng **DNS nội bộ của Docker Compose** (tên service trên mạng `csm-network`, ví dụ `http://order-service:3004`, `amqp://…@rabbitmq:5672`), cấu hình qua biến `*_SERVICE_URL`. Ở quy mô một máy chủ của đồ án, cách này đủ dùng nên không thêm Consul/Eureka.

---

## 🧰 3. Công nghệ sử dụng

| Nhóm | Công nghệ |
| :--- | :--- |
| Ngôn ngữ, framework | TypeScript 5, Node.js 22, **NestJS 10** |
| Cơ sở dữ liệu | **MySQL 8**, TypeORM 0.3 (migration), mysql2 |
| Message broker | **RabbitMQ 4** (amqplib, tự kết nối lại), Transactional Outbox, retry + DLQ |
| Bảo mật | JWT (`@nestjs/jwt`), bcryptjs, class-validator |
| Email | Nodemailer (SMTP, ví dụ Gmail App Password) |
| Tài liệu API | Swagger / OpenAPI 3 (`@nestjs/swagger`) |
| Hạ tầng | **Docker, Docker Compose**, npm workspaces (monorepo) |
| Kiểm thử | Jest + ts-jest, script E2E Node.js, k6 (benchmark) |
| Chất lượng mã | ESLint (typescript-eslint), Gitleaks |
| CI | GitHub Actions |

---

## 🚀 4. Cài đặt và chạy

### 4.1. Yêu cầu
- **Node.js 22** và npm.
- **Docker Desktop** (có Docker Compose v2).
- Git. Nên clone **CSM-BE và CSM-FE cạnh nhau, đúng tên thư mục**, vì `docker-compose.yml` build frontend từ `../CSM-FE`:

```bash
git clone https://github.com/truonggiang205/CSM-BE.git
git clone https://github.com/truonggiang205/CSM-FE.git
cd CSM-BE
npm install
```

### 4.2. Tạo file `.env`

```bash
# Cách 1 (khuyến nghị): tạo .env từ .env.example và sinh secret ngẫu nhiên
npm run env:init

# Cách 2: tự sao chép rồi điền các giá trị CHANGE_ME_*
cp .env.example .env            # PowerShell: Copy-Item .env.example .env

# Kiểm tra cấu hình (không in giá trị secret)
npm run env:check
```

> 🔐 **Không commit `.env` / `.env.cloud`**, không dán nội dung `.env` lên chat hay issue. Repo có Gitleaks quét secret trong CI.

### 4.3. Cách 1: Chạy toàn bộ bằng Docker Compose (khuyến nghị khi demo)

```bash
docker compose up -d --build     # MySQL + RabbitMQ + 8 service backend + frontend
docker compose ps                # chờ tất cả chuyển sang "healthy"
```

> 🐇 Trang quản trị RabbitMQ: http://localhost:15672 (tài khoản `RABBITMQ_USER` / `RABBITMQ_PASSWORD` trong `.env`). Cổng 5672/15672 chỉ mở ở `127.0.0.1`; trên VPS dùng SSH tunnel `ssh -L 15672:localhost:15672 <vps>` để xem. RabbitMQ được giới hạn ~256MB RAM (`infrastructure/docker/rabbitmq/rabbitmq.conf`), lúc rảnh dùng khoảng 90–150MB.
>
> 💡 Máy yếu hoặc Windows: đặt `COMPOSE_PARALLEL_LIMIT=1` trước khi build để Docker build lần lượt từng service (PowerShell: `$env:COMPOSE_PARALLEL_LIMIT=1`).

> 🚀 **Deploy lên VPS (HTTPS + tự động deploy khi merge vào `main`)**: xem [docs/huong-dan-deploy-vps.md](docs/huong-dan-deploy-vps.md).

### 4.4. Cách 2: Chạy chế độ dev (sửa code thấy ngay)

```bash
docker compose up -d mysql rabbitmq        # chỉ chạy MySQL + RabbitMQ bằng Docker
npm run start:all                          # gateway, auth, product, inventory, order, payment, notification
cd apps/discount-service && npm run start:dev   # discount-service chạy ở cửa sổ khác
```

Frontend chạy riêng trong repo CSM-FE bằng `npm run dev`. Khi chạy ngoài Docker, các `*_DB_URL` trong `.env` phải trỏ tới `localhost:3306` và `RABBITMQ_URL` trỏ tới `localhost:5672`. Để trống `RABBITMQ_URL` thì vẫn chạy được: sự kiện đơn hàng nằm chờ ở bảng `outbox_events`, khách chưa nhận thông báo cho tới khi có RabbitMQ.

### 4.5. Nạp dữ liệu mẫu (seed)

```bash
npm run seed      # chạy từ máy host, sau khi MySQL và các service đã lên
```

Seed tạo tài khoản demo, chi nhánh, danh mục, sản phẩm và tồn kho ban đầu. Seed **idempotent**: chạy lại chỉ cập nhật mật khẩu, vai trò, chi nhánh của tài khoản demo và gỡ khoá đăng nhập tạm thời nếu có. Dữ liệu nằm trong volume Docker nên giữ nguyên qua các lần `up --build`; chỉ cần seed lại khi DB trống (lần đầu, hoặc sau `docker compose down -v`).

**Bộ dữ liệu demo đầy đủ** (đơn hàng, đánh giá, voucher, combo, Giờ Vàng, giao dịch thanh toán, thông báo) nạp thẳng vào MySQL, không cần service đang chạy:

| Lệnh | Việc làm |
|---|---|
| `npm run seed:small` / `seed:full` / `seed:large` | Nạp khoảng 24 / 360 / 1.950 đơn cùng dữ liệu liên quan. Chạy lại không tạo trùng, không ghi đè sản phẩm đã sửa. Thêm `-- --sync-catalog` để lấy lại tên, giá, ảnh theo catalog. |
| `npm run seed:verify` | Kiểm tra bảng, cột, tổng tiền đơn, sổ kho, quan hệ giữa các database. |
| `npm run seed:verify-images` | Tải thử từng ảnh sản phẩm (cần Internet). |
| `npm run seed:clean-anomalies` | **Chỉ liệt kê** sản phẩm, đơn hàng có giá bất thường. Thêm `-- --yes` để xoá. |
| `npm run migration` | Chạy migration của cả 7 database. |

- Đây là dữ liệu minh hoạ: khách hàng, đơn và đánh giá đều do script sinh ra, email dùng tên miền `example.com`. Không dùng số liệu này làm kết quả khảo sát hay thực nghiệm.
- Trên máy chủ (`NODE_ENV=production` hoặc database ở máy khác), các lệnh nạp và xoá tự dừng. Sao lưu bằng `scripts/deploy/backup-db.sh` rồi mới thêm `-- --allow-production`.
- Tên, giá và ảnh trong `mm-verified-products.json` tham khảo từ trang MM Mega Market ngày 22/12/2026. Ảnh tải trực tiếp từ trang gốc và thuộc về chủ sở hữu, chỉ dùng cho demo học tập.
- Đơn `PENDING` sẽ tự huỷ sau 15 phút khi `order-service` chạy, đúng quy tắc hết hạn thanh toán.

> ⚠️ Không chạy seed bên trong container `api-gateway` (image không có thư mục `scripts/` và `.env`).

### 4.6. Mở ứng dụng

| Địa chỉ | Nội dung |
| :--- | :--- |
| http://localhost:3000 | Website (CSM-FE) |
| http://localhost:8000/api/v1 | API Gateway |
| http://localhost:8000/docs | Swagger UI |

### 4.7. Gửi email thật: OTP và cập nhật đơn hàng (không bắt buộc)
Để trống các biến `SMTP_*` thì hệ thống **không gửi email**: mã OTP được in ra log `auth-service`, và khi `NODE_ENV` khác `production` thì API trả kèm mã (`devCode`) để demo. Khi có `SMTP_*`, khách còn nhận **email mỗi khi đơn hàng đổi trạng thái** (sản phẩm, tổng tiền, địa chỉ giao có sẵn trong email), không cần mở website; tài khoản demo `@csm.vn` được bỏ qua. Muốn gửi qua Gmail, bật xác minh 2 bước, tạo **App Password** rồi điền vào `.env`:

```env
SMTP_HOST="smtp.gmail.com"
SMTP_PORT=587
SMTP_USER="email_cua_ban@gmail.com"
SMTP_PASS="<App Password 16 ký tự, bỏ dấu cách>"
```

---

## 👤 5. Tài khoản demo

Sau khi chạy `npm run seed` với giá trị mặc định trong `.env.example`:

| Email | Mật khẩu | Vai trò | Phạm vi |
| :--- | :--- | :--- | :--- |
| `admin@csm.vn` | `Admin@123456` | **ADMIN** | Toàn chuỗi |
| `manager.q1@csm.vn` | `Manager@123456` | **BRANCH_MANAGER** | Chi nhánh Quận 1 (`br-01`) |
| `manager.q2@csm.vn` | `Manager@123456` | **BRANCH_MANAGER** | Chi nhánh Quận 7 (`br-02`) |
| `staff.q1@csm.vn` | `Staff@123456` | **STAFF** | Nhân viên chi nhánh Quận 1 (`br-01`) |
| `staff.q2@csm.vn` | `Staff@123456` | **STAFF** | Nhân viên chi nhánh Quận 7 (`br-02`) |
| `customer@csm.vn` | `Customer@123456` | **CUSTOMER** | Khách hàng |

> Mật khẩu lấy từ `SEED_ADMIN_PASSWORD`, `SEED_MANAGER_PASSWORD`, `SEED_STAFF_PASSWORD`, `SEED_CUSTOMER_PASSWORD` trong `.env`; biến nào bỏ trống thì vai trò đó dùng `SEED_PASSWORD`. Đây là mật khẩu **chỉ dành cho demo local**.

Ma trận quyền chi tiết của từng vai trò: [docs/phan-quyen-vai-tro.md](docs/phan-quyen-vai-tro.md).

---

## 📚 6. Tài liệu API

- **Swagger UI:** http://localhost:8000/docs (bật khi `NODE_ENV` khác `production` hoặc `ENABLE_SWAGGER=true`).
- **OpenAPI JSON:** http://localhost:8000/docs-json
- **Danh sách endpoint và quyền truy cập:** [docs/api-endpoints.md](docs/api-endpoints.md)

Mọi request từ frontend đi qua tiền tố `/api/v1`, ví dụ `POST /api/v1/auth/login`, `GET /api/v1/products`, `GET /api/v1/branches/nearest`, `POST /api/v1/orders`.

---

## 🧪 7. Kiểm thử, lint và CI

```bash
npm test                         # Jest unit test (các file *.spec.ts trong apps/ và libs/)
npx jest --coverage              # kèm báo cáo độ phủ
npm run lint:eslint              # ESLint toàn bộ apps/ và libs/
npm run build --workspaces --if-present   # build tất cả service
```

**Test tích hợp với MySQL thật** (cần một MySQL 8 đang chạy, tự tạo và xoá database tạm):

```bash
TEST_MYSQL_URL="mysql://root:<mật khẩu>@127.0.0.1:3306" npm run test:integration
```

Bộ này kiểm tra điều mà repository giả không chứng minh được: 60 đơn cùng mua món còn 20, gửi lặp một yêu cầu, trả tiền và huỷ cùng lúc, thứ tự khoá, quay thưởng đồng thời, và migration trên database trống.

Unit test bao phủ máy trạng thái đơn hàng, Saga và bù trừ, khoá bi quan khi giữ kho, idempotency, phân quyền, voucher/combo/Flash Sale, OTP email, cài đặt cửa hàng và kiểm tra biến môi trường.

**Kiểm thử tích hợp và hiệu năng** (cần hệ thống đang chạy):

```bash
node scripts/test-e2e.js --cleanup      # kịch bản E2E qua API Gateway, tự dọn dữ liệu test
node scripts/benchmark/benchmark.js     # đo đọc/ghi 10/50/100 người dùng đồng thời
```

Kết quả benchmark được ghi vào [docs/benchmark-results.md](docs/benchmark-results.md). Có thể chạy k6 bằng Docker:

```bash
docker run --rm -i --network csm-be_csm-network grafana/k6 run - < scripts/benchmark/k6-read.js
```

> Một số test trong `discount.spec.ts` gọi tới inventory-service thật, nên có thể lỗi khi các service đang chạy trên máy. Trên CI chúng chạy bình thường.

**CI (GitHub Actions)**: workflow [`.github/workflows/ci.yml`](.github/workflows/ci.yml) chạy khi push hoặc mở PR vào `main` và `dev`:
1. **ESLint**, **Jest kèm coverage**, **build toàn bộ service**; báo cáo được lưu thành artifact `backend-reports`.
2. **Test tích hợp** với MySQL 8 thật.
3. **`npm audit`** thư viện chạy production, báo lỗi từ mức high.
4. **Gitleaks** quét secret trên toàn bộ lịch sử commit.

**Quy trình nhánh:** mọi thay đổi tạo PR vào `dev` và được kiểm thử ở đó trước, sau đó mới release `dev → main`.

---

## 📁 8. Cấu trúc thư mục

```
CSM-BE/
├── apps/                         # Mỗi thư mục là một microservice NestJS (npm workspace)
│   ├── api-gateway/              # proxy.controller.ts, swagger.ts
│   ├── auth-service/             # auth.controller/service, entities, migrations, seed.ts
│   ├── product-service/          # product.controller, storefront/, entities, migrations
│   ├── inventory-service/        # inventory + branch controller, Saga kho, migrations
│   ├── order-service/            # order.controller (Saga), messaging/ (outbox), settings/, migrations
│   ├── payment-service/          # payment.controller (VNPay sandbox, mô phỏng), sổ giao dịch, migrations
│   ├── notification-service/     # consumer RabbitMQ (messaging/), thông báo + newsletter, migrations
│   └── discount-service/         # voucher, flash sale, combo, spin wheel, migrations
├── libs/
│   ├── config/                   # Kiểm tra biến môi trường, header định danh từ gateway, cấu hình RabbitMQ
│   └── database/                 # Migration dùng chung
├── infrastructure/docker/        # mysql/init.sql tạo các schema csm_*, rabbitmq/rabbitmq.conf (giới hạn RAM)
├── scripts/                      # env-init/env-check, seed, test E2E, benchmark, k6
├── docs/                         # Tài liệu API, phân quyền, coding convention, benchmark, kịch bản demo
├── docker-compose.yml            # MySQL + RabbitMQ + 8 service + frontend
├── .env.example                  # Mẫu biến môi trường local
├── .env.cloud.example            # Mẫu biến môi trường khi dùng MySQL cloud (SSL)
├── jest.config.js
└── eslint.config.js
```

Mỗi service theo cùng một bố cục: `main.ts`, `app.module.ts`, `*.controller.ts`, `*.service.ts`, `dto/`, `entities/`, `migrations/`, `guards/` và các file test `*.spec.ts` đặt cạnh mã nguồn.

---

## 🔑 9. Biến môi trường

Danh sách đầy đủ kèm chú thích nằm trong [`.env.example`](.env.example). Các nhóm chính:

| Nhóm | Biến |
| :--- | :--- |
| Chung | `NODE_ENV`, `PORT`, `AUTH_PORT` … `DISCOUNT_PORT`, `UPLOAD_DIR` |
| MySQL | `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_ROOT_PASSWORD`, `AUTH_DB_URL`, `PRODUCT_DB_URL`, `INVENTORY_DB_URL`, `ORDER_DB_URL`, `DISCOUNT_DB_URL`, `NOTIFICATION_DB_URL`, `PAYMENT_DB_URL` |
| RabbitMQ | `RABBITMQ_USER`, `RABBITMQ_PASSWORD`, `RABBITMQ_URL`, `RABBITMQ_PORT`, `RABBITMQ_MANAGEMENT_PORT`, `RABBITMQ_PREFETCH`, `RABBITMQ_RETRY_DELAY_MS`, `RABBITMQ_MAX_RETRIES`, `OUTBOX_RELAY_INTERVAL_MS` |
| Bảo mật (≥ 32 ký tự) | `JWT_SECRET`, `JWT_REFRESH_SECRET`, `INTERNAL_SECRET`, `PAYMENT_SIMULATION_SECRET` |
| URL | `*_SERVICE_URL`, `PUBLIC_GATEWAY_URL`, `API_GATEWAY_URL`, `FRONTEND_URL`, `CORS_ORIGINS`, `RATE_LIMIT_*` |
| Đơn hàng | `ORDER_PAYMENT_TIMEOUT_MINUTES`, `ORDER_EXPIRY_JOB` |
| Email OTP, email đơn hàng | `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `STORE_WEBSITE_URL`, `REGISTER_REQUIRE_EMAIL_OTP`, `ORDER_EMAIL_ENABLED`, `ORDER_EMAIL_SKIP_DOMAINS` |
| Seed / test | `SEED_PASSWORD`, `SEED_*_PASSWORD`, `TEST_API_URL`, `TEST_CLEANUP` |
| Cờ chỉ dùng khi dev/test | `DB_SYNC`, `ENABLE_SWAGGER`, `PAYMENT_SIMULATION`, `ENABLE_TEST_DELAY` (mặc định `false`) |

**Đổi secret:** sinh chuỗi mới bằng `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`, cập nhật `.env`, rồi `docker compose up -d --force-recreate`. Đổi `JWT_SECRET` làm mọi phiên đăng nhập cũ hết hiệu lực.

**Lưu ý volume MySQL:** `MYSQL_ROOT_PASSWORD` và `init.sql` chỉ có tác dụng ở lần đầu tạo volume `mysql_data`. Riêng database `csm_notification` (mới thêm) được `notification-service` tự tạo nếu chưa có, nên volume cũ vẫn chạy bình thường. Tương tự, `RABBITMQ_USER` / `RABBITMQ_PASSWORD` chỉ áp dụng lúc tạo volume `rabbitmq_data` lần đầu. Với dữ liệu demo, cách nhanh nhất để làm lại từ đầu là `docker compose down -v && docker compose up -d --build` rồi `npm run seed`.

---

## ⚠️ 10. Hạn chế đã biết

- **Chưa nhận tiền thật:** VNPay và MoMo chạy ở môi trường sandbox, cần điền mã merchant (xem hướng dẫn [VNPay](docs/huong-dan-vnpay-sandbox.md), [MoMo](docs/huong-dan-momo-sandbox.md)); chưa cấu hình thì dùng trang mô phỏng. ZaloPay luôn là mô phỏng. Hoàn tiền do quản lý chuyển tay rồi bấm xác nhận, chưa gọi API hoàn tiền của cổng.
- **Bản NestJS 10:** còn một số cảnh báo `npm audit` mức trung bình chỉ hết khi nâng phiên bản lớn của NestJS và TypeORM.
- **Thông báo mới ở trong ứng dụng:** sự kiện đơn hàng đã đi qua RabbitMQ và được lưu MySQL, nhưng chưa gửi email/SMS/push cho từng trạng thái đơn (email hiện chỉ dùng cho OTP).
- **RabbitMQ chạy một node:** đủ cho một máy chủ của đồ án; chưa dựng cụm (cluster / quorum queue) để chịu lỗi khi cả máy chủ hỏng.
- **Saga đặt hàng vẫn dùng HTTP đồng bộ** (có chủ đích, xem mục 2). Service discovery dựa vào DNS của Docker Compose, chưa có registry riêng (Consul/Eureka) cho triển khai nhiều máy.

---

## 📎 11. Tài liệu liên quan

- [docs/api-endpoints.md](docs/api-endpoints.md): danh sách endpoint và phân quyền
- [docs/phan-quyen-vai-tro.md](docs/phan-quyen-vai-tro.md): ma trận quyền theo vai trò
- [docs/CODING_CONVENTION.md](docs/CODING_CONVENTION.md): quy ước viết mã
- [docs/benchmark-results.md](docs/benchmark-results.md): kết quả đo hiệu năng
- [docs/kich-ban-demo-5-phut.md](docs/kich-ban-demo-5-phut.md): kịch bản demo
- Frontend: [CSM-FE](https://github.com/truonggiang205/CSM-FE)

---

<p align="center">Đồ án Tiểu luận chuyên ngành · Nhóm 04 · 2026</p>

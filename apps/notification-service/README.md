# CSM Notification Service 🔔

Nhận **sự kiện đơn hàng qua RabbitMQ**, lưu **thông báo trong ứng dụng** và gửi **email cập nhật đơn hàng** cho khách, lưu danh sách **email đăng ký nhận tin** vào MySQL (`csm_notification`). Khởi động lại không mất dữ liệu.

## Luồng sự kiện

```
order-service ── ghi outbox_events cùng transaction với đơn ──► relay (confirm channel)
   ──► exchange csm.events (topic, durable) ── order.* ──► queue notification.order-events (durable)
         ├─ xử lý xong ──────────────► ack
         ├─ lỗi tạm thời ────────────► notification.order-events.retry (hết hạn) ──► quay lại queue chính
         └─ lỗi vĩnh viễn / quá N lần ► notification.order-events.dlq
```

| Sự kiện (routing key) | Thông báo tạo ra |
| :--- | :--- |
| `order.created` | Đặt hàng thành công (COD: đã tiếp nhận; online: nhắc thanh toán) |
| `order.status_changed` → `CONFIRMED` / `PAID` / `DELIVERING` / `SHIPPED` / `CANCELLED` | Đã xác nhận / Đã nhận thanh toán / Đang giao / Giao thành công / Đã huỷ (nhắc hoàn tiền nếu đơn đã trả tiền) |

- **Idempotent:** `notifications.event_id` là UNIQUE (= `messageId`), nhận trùng chỉ tạo 1 thông báo.
- **Ack thủ công** sau khi đã ghi MySQL; bản sao sang retry/DLQ chờ broker xác nhận rồi mới ack bản gốc.
- **Tự kết nối lại** RabbitMQ (backoff mũ). Thiếu `RABBITMQ_URL` thì service vẫn chạy API nhưng không nhận sự kiện.

## Email cập nhật đơn hàng

```
INSERT notifications (email_status = PENDING) ──► OrderEmailService (chạy ngầm)
   ├─ GET auth-service  /auth/internal/users/:id/contact   (email, tên khách)
   ├─ GET order-service /orders/:id, /settings             (sản phẩm, tổng tiền, địa chỉ, hotline)
   └─ SMTP ──► SENT | thử lại sau 1, 5, 15, 60, 180 phút ──► FAILED | SKIPPED
```

- Tiêu đề và nội dung lấy nguyên từ thông báo trên web, nên hai kênh luôn khớp nhau.
- Email chứa đủ thông tin đơn, khách không cần đăng nhập website để theo dõi.
- `SKIPPED`: tên miền trong `ORDER_EMAIL_SKIP_DOMAINS` (tài khoản demo), tài khoản / đơn đã xoá, hoặc thông báo quá 24 giờ.
- Chưa có `SMTP_*` thì không xếp hàng email; bật SMTP sau này cũng không gửi bù đơn cũ.

## API (đi qua API Gateway `/api/v1`)

| Method | Đường dẫn | Quyền | Mô tả |
| :--- | :--- | :--- | :--- |
| GET | `/notifications/health` | công khai | Trạng thái service và kết nối RabbitMQ |
| GET | `/notifications/my?limit=20&unread=true` | đăng nhập | Thông báo của chính mình (mới nhất trước) + `unread` |
| GET | `/notifications/my/unread-count` | đăng nhập | Số thông báo chưa đọc |
| PATCH | `/notifications/my/read-all` | đăng nhập | Đánh dấu tất cả đã đọc |
| PATCH | `/notifications/:id/read` | đăng nhập (chủ thông báo) | Đánh dấu một thông báo đã đọc |
| POST | `/notifications/newsletter/subscribe` | công khai | Đăng ký nhận tin `{ email }` |
| GET | `/notifications/newsletter/subscribers` | ADMIN | Danh sách email đăng ký |

## Biến môi trường

`NOTIFICATION_DB_URL`, `RABBITMQ_URL`, `RABBITMQ_PREFETCH` (10), `RABBITMQ_RETRY_DELAY_MS` (10000), `RABBITMQ_MAX_RETRIES` (5), `INTERNAL_SECRET`, `AUTH_SERVICE_URL`, `ORDER_SERVICE_URL`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `STORE_WEBSITE_URL`, `ORDER_EMAIL_ENABLED` (true), `ORDER_EMAIL_SKIP_DOMAINS` (csm.vn,example.com,example.net,example.org).

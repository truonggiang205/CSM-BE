# Hướng dẫn bật cổng thanh toán VNPay sandbox 💳

Phương thức **"Thẻ ATM nội địa / VNPay"** của CSM gọi **cổng VNPay thật ở môi trường sandbox** (không trừ tiền thật).
MoMo có hướng dẫn riêng ở [huong-dan-momo-sandbox.md](huong-dan-momo-sandbox.md); ZaloPay vẫn dùng trang mô phỏng.

## 1. Đăng ký tài khoản merchant test (miễn phí)

1. Vào <https://sandbox.vnpayment.vn/devreg/> và điền thông tin (email, tên website = link demo, ví dụ `https://<IP>.sslip.io`).
2. VNPay gửi email gồm **vnp_TmnCode** (mã website, 8 ký tự) và **vnp_HashSecret** (chuỗi bí mật ký giao dịch), kèm tài khoản đăng nhập trang quản trị merchant sandbox.

> ⚠️ `vnp_HashSecret` là khóa bí mật: không dán vào chat, báo cáo, ảnh chụp hay commit lên Git.

## 2. Cấu hình `.env`

```bash
cd ~/csm/CSM-BE
nano .env
```

Thêm (hoặc sửa) các dòng:

```env
VNPAY_TMN_CODE="<mã trong email>"
VNPAY_HASH_SECRET="<chuỗi bí mật trong email>"
VNPAY_PAY_URL="https://sandbox.vnpayment.vn/paymentv2/vpcpay.html"
```

`PUBLIC_GATEWAY_URL` phải là địa chỉ công khai (ví dụ `https://<IP>.sslip.io`) vì VNPay chuyển khách về
`<PUBLIC_GATEWAY_URL>/api/v1/payments/vnpay/return`.

Khởi động lại payment-service:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d payment-service
```

Trong trang **Cài đặt** của admin, bật phương thức **Thẻ ATM** nếu đang tắt.

## 3. Khai báo IPN URL (khuyến nghị)

Đăng nhập trang quản trị merchant sandbox VNPay, khai báo **IPN URL**:

```
https://<IP>.sslip.io/api/v1/payments/vnpay/ipn
```

IPN là kênh máy chủ VNPay báo kết quả trực tiếp cho CSM, nên đơn vẫn được ghi nhận dù khách tắt trình duyệt trước khi quay về.
Nếu chưa khai báo IPN, Return URL vẫn ghi nhận thanh toán khi khách quay lại cửa hàng (đủ cho demo).

## 4. Thẻ test để thanh toán thử

| Trường | Giá trị |
|---|---|
| Ngân hàng | NCB |
| Số thẻ | 9704198526191432198 |
| Tên chủ thẻ | NGUYEN VAN A |
| Ngày phát hành | 07/15 |
| Mật khẩu OTP | 123456 |

(Theo tài liệu sandbox của VNPay; nếu VNPay đổi thẻ test, xem mục "Thẻ test" trong email đăng ký hoặc trang tài liệu của VNPay.)

## 5. Luồng xử lý trong hệ thống

1. Khách đặt đơn, chọn **Thẻ ATM / VNPay** → order-service tạo đơn `PENDING` (giữ kho) và gọi payment-service.
2. payment-service lấy **số tiền từ đơn hàng** (không tin số tiền client gửi), tạo `vnp_TxnRef = <orderId>-<hậu tố thời gian>`,
   ký HMAC-SHA512 toàn bộ tham số `vnp_*` (đã sắp xếp) và trả URL `sandbox.vnpayment.vn`.
3. Khách nhập thẻ test trên trang VNPay.
4. VNPay gọi **IPN** và chuyển trình duyệt về **Return URL**. Cả hai đều:
   - ký lại tham số và so khớp `vnp_SecureHash` (sai → từ chối, mã 97);
   - đối chiếu `vnp_Amount` với tổng tiền đơn ×100 (sai → mã 04);
   - chỉ khi `vnp_ResponseCode = 00` và `vnp_TransactionStatus = 00` mới chuyển `PENDING → CONFIRMED → PAID`
     (saga trừ kho chạy ở bước CONFIRMED). Gọi lại nhiều lần không trừ kho lần 2 (idempotent, mã 02).
5. Khách được đưa về `/orders/<orderId>?payment=success|failed|invalid|error` và thấy thông báo tương ứng.
   Giao dịch hủy hoặc lỗi thì đơn vẫn `PENDING`, khách có thể bấm **Thanh toán lại** (mỗi lần một `vnp_TxnRef` mới) trước khi đơn tự hủy sau `ORDER_PAYMENT_TIMEOUT_MINUTES` phút.

## 6. Giới hạn còn lại

- Đây là môi trường **sandbox**: không có tiền thật; muốn chạy thật cần ký hợp đồng merchant với VNPay và đổi `VNPAY_PAY_URL`, mã, khóa.
- Chưa hỗ trợ hoàn tiền (refund) qua API VNPay; đơn đã thanh toán bị hủy phải hoàn tiền thủ công.
- Nếu khách thanh toán xong **sau khi** đơn đã tự hủy do quá hạn, hệ thống trả IPN mã 02 và không ghi nhận; cần hoàn tiền thủ công.
- ZaloPay vẫn là mô phỏng.

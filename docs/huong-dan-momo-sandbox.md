# Hướng dẫn bật cổng thanh toán MoMo sandbox 💗

Phương thức **"Ví MoMo"** của CSM gọi **cổng MoMo thật ở môi trường thử nghiệm** (`test-payment.momo.vn`, không trừ tiền thật).
Chưa điền mã MoMo thì phương thức này tự dùng trang mô phỏng của CSM. ZaloPay luôn là mô phỏng.

## 1. Lấy bộ mã thử nghiệm

MoMo dùng 3 giá trị: `partnerCode`, `accessKey`, `secretKey`.

- **Cách nhanh:** dùng bộ mã thử dùng chung mà MoMo công bố trong [code mẫu chính thức](https://github.com/momo-wallet/payment/blob/master/nodejs/MoMo.js) (các dòng `partnerCode`, `accessKey`, `secretkey`).
- **Mã riêng:** đăng ký tài khoản doanh nghiệp theo [quy trình tích hợp của MoMo](https://developers.momo.vn/v3/docs/payment/onboarding/integration-process/).

> ⚠️ Mã riêng là bí mật: không dán vào chat, báo cáo, ảnh chụp hay commit lên Git.

## 2. Cấu hình `.env`

```bash
cd ~/csm/CSM-BE
nano .env
```

Thêm (hoặc sửa) các dòng:

```env
MOMO_PARTNER_CODE="<partnerCode>"
MOMO_ACCESS_KEY="<accessKey>"
MOMO_SECRET_KEY="<secretKey>"
```

Hai biến không bắt buộc:

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `MOMO_REQUEST_TYPE` | `payWithMethod` | Khách chọn ví MoMo hoặc thẻ trên trang MoMo. Đặt `captureWallet` nếu chỉ nhận ví MoMo. |
| `MOMO_CREATE_URL` | `https://test-payment.momo.vn/v2/gateway/api/create` | Địa chỉ tạo giao dịch của MoMo. |

`PUBLIC_GATEWAY_URL` phải là địa chỉ công khai (ví dụ `https://<IP>.sslip.io`). MoMo dùng địa chỉ này để đưa khách quay về và để báo kết quả.
Không cần khai báo IPN trên trang MoMo vì CSM gửi kèm địa chỉ IPN trong từng giao dịch.

Gọi thử MoMo bằng các mã vừa điền (thấy `"resultCode":0` là dùng được):

```bash
bash scripts/check-momo.sh
```

Khởi động lại payment-service:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d payment-service
```

Trong trang **Cài đặt** của admin, bật phương thức **Ví MoMo** nếu đang tắt.

## 3. Trả tiền thử

Đặt một đơn từ 10.000đ trở lên, chọn **Ví điện tử MoMo**, rồi trả trên trang của MoMo bằng một trong hai cách.
Dữ liệu thử lấy từ [trang hướng dẫn thử của MoMo](https://developers.momo.vn/v3/docs/payment/onboarding/test-instructions/).

**Thẻ ATM thử (không cần cài app):** tên `NGUYEN VAN A`, ngày `03/07`, có bước nhập OTP.

| Số thẻ | Kết quả |
|---|---|
| 9704 0000 0000 0018 | Thành công |
| 9704 0000 0000 0026 | Thẻ bị khoá |
| 9704 0000 0000 0034 | Không đủ tiền |
| 9704 0000 0000 0042 | Thẻ quá hạn mức |

**App MoMo Test:** gỡ app MoMo thật, cài app MoMo Test từ trang trên, tạo ví bằng số điện thoại 10 số bất kỳ (OTP và mật khẩu thử là `000000`), nạp tiền thử rồi quét mã QR.

## 4. Kiểm tra kết quả

- Khách quay về trang đơn hàng, thấy "Thanh toán MoMo thành công" và đơn ở trạng thái **Đã thanh toán**.
- Quản lý mở chi tiết đơn, mục giao dịch thanh toán có dòng **MoMo** kèm mã giao dịch của MoMo.
- Xem log: `docker compose -f docker-compose.yml -f docker-compose.prod.yml logs payment-service | grep MoMo`

| Hiện tượng | Nguyên nhân thường gặp |
|---|---|
| Chọn MoMo mà vẫn ra trang mô phỏng | Thiếu một trong 3 mã, chưa khởi động lại payment-service, hoặc MoMo từ chối. Log có dòng `Không tạo được giao dịch MoMo` thì đọc mã lỗi trong dòng đó. |
| Mã 11 hoặc 13 | Sai mã hoặc chữ ký, kiểm tra lại `accessKey` và `secretKey`. |
| `HTTP 403, mã không có` | Máy chủ MoMo chặn địa chỉ mạng của máy đang chạy. Chạy `bash scripts/check-momo.sh` trên chính máy đó để kiểm tra. |
| Quay về báo "sai chữ ký" | `.env` đã đổi mã sau khi tạo giao dịch, đặt đơn mới để thử lại. |

Ý nghĩa đầy đủ: [bảng mã kết quả của MoMo](https://developers.momo.vn/v3/docs/payment/api/result-handling/resultcode/).

## 5. Luồng xử lý trong hệ thống

1. Khách đặt đơn, chọn **Ví MoMo** → order-service tạo đơn `PENDING` (giữ kho) và gọi payment-service.
2. payment-service lấy **số tiền từ đơn hàng**, tạo mã `<orderId>-<hậu tố thời gian>`, ký HMAC-SHA256 rồi gọi MoMo để nhận trang thanh toán.
3. Khách trả tiền trên trang MoMo.
4. MoMo gọi **IPN** (`POST /api/v1/payments/momo/ipn`) và chuyển trình duyệt về `GET /api/v1/payments/momo/return`. Cả hai đều:
   - ký lại tham số và so khớp `signature`;
   - đối chiếu số tiền với tổng tiền đơn;
   - ghi sổ giao dịch trước, rồi mới chuyển đơn sang `PAID`. Báo nhiều lần chỉ ghi nhận một lần.
5. Khách được đưa về `/orders/<orderId>?payment=<kết quả>&gateway=momo`. Giao dịch lỗi hoặc bị huỷ thì đơn vẫn `PENDING`, khách bấm **Thanh toán lại** được cho tới khi đơn tự huỷ.

**Khi MoMo lỗi:** nếu `PAYMENT_SIMULATION="true"`, payment-service tự đưa khách sang trang mô phỏng để vẫn demo được. Khách không tự chọn được trang này khi MoMo đang chạy. Nếu `PAYMENT_SIMULATION="false"`, đơn giữ `PENDING` và khách thử lại sau.

## 6. Giới hạn còn lại

- Đây là môi trường **thử nghiệm**. Muốn nhận tiền thật cần hợp đồng với MoMo và bộ mã riêng.
- Mỗi giao dịch từ 1.000đ đến 50.000.000đ; trả bằng thẻ ATM từ 10.000đ.
- Chưa gọi API hoàn tiền của MoMo; quản lý hoàn tay rồi bấm xác nhận.
- Khách trả tiền sau khi đơn đã tự huỷ thì giao dịch được ghi là **Cần hoàn tiền**.
- Chạy trên `localhost` thì MoMo không gọi được IPN, đơn chỉ cập nhật khi khách quay lại từ trang MoMo.

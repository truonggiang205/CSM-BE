# Danh Sách Endpoint Toàn Hệ Thống CSM-BE (API Endpoints & Access Control)

Tài liệu này tổng hợp toàn bộ các API Endpoints công khai qua **API Gateway (Port 8000)** và các service nội bộ của hệ thống chuỗi cửa hàng tiện lợi CSM.
Quyền truy cập được xác định chính xác theo mã nguồn thực tế của từng Controller và Guard (`RolesGuard`, `JwtAuthGuard`, `AuthGuard`).

---

## 1. Authentication Service (`/api/v1/auth`, Port 3001)

| Method | Đường dẫn API | Quyền truy cập (RBAC) | Tham số / Body chính | Mã HTTP phản hồi | Mô tả nghiệp vụ & Ghi chú bảo mật |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `GET` | `/api/v1/auth/health` | **Public** (Không cần token) | Không | `200` | Kiểm tra tình trạng hoạt động (Healthcheck) của Auth Service |
| `POST` | `/api/v1/auth/register/send-otp` | **Public** (Không cần token) | Body: `email` | `200`, `409`, `429`, `503` | Gửi mã OTP 6 số (hiệu lực 10 phút) để xác thực email trước khi đăng ký; gửi lại sau 60 giây. Chưa cấu hình `SMTP_*` thì trả kèm `devCode` (môi trường không phải production). |
| `POST` | `/api/v1/auth/register` | **Public** (Không cần token) | Body: `email`, `password`, `fullName`, `otp` | `201`, `400`, `409` | Đăng ký tài khoản khách hàng mới. Bắt buộc `otp` đúng (sai 5 lần thì huỷ mã), trừ khi `REGISTER_REQUIRE_EMAIL_OTP=false`.<br>**Bảo mật:** Luôn ép cứng `role: CUSTOMER` và `branch_id: null`, triệt tiêu hoàn toàn privilege escalation. Mật khẩu hash bằng `bcryptjs` ($2b$, salt rounds = 10). |
| `POST` | `/api/v1/auth/login` | **Public** (Không cần token) | Body: `email`, `password` | `200`, `400`, `401`, `429` | Đăng nhập hệ thống. Trả về Access Token (15m) và Refresh Token (7d, lưu phiên trong bảng `refresh_tokens`). Sai mật khẩu 5 lần liên tiếp thì tạm khoá 5 phút (`429`). Hỗ trợ tương thích ngược với hash `$2b$` native trước đây. |
| `POST` | `/api/v1/auth/refresh` | **Public** (Không cần token) | Body: `refreshToken` | `200`, `401` | Cấp access token mới (đọc lại role/chi nhánh hiện tại), giữ nguyên refresh token của phiên.<br>**Bảo mật:** Bắt buộc claim `type === 'refresh'`, từ chối Access Token; phiên (`jti`) phải còn trong DB và chưa bị thu hồi. |
| `POST` | `/api/v1/auth/logout` | **Public** (Không cần token) | Body: `refreshToken` | `200` | Đăng xuất: thu hồi refresh token của phiên hiện tại. Luôn trả `200`. |
| `POST` | `/api/v1/auth/forgot-password` | **Public** (Không cần token) | Body: `email` | `200`, `400`, `503` | Gửi mã OTP 6 số (hiệu lực 10 phút) qua email. Luôn trả cùng một thông báo để không lộ email đã đăng ký; mỗi email chỉ gửi lại sau 60 giây. Chưa cấu hình `SMTP_*`: mã in ra log, môi trường không phải production trả kèm `devCode`. |
| `POST` | `/api/v1/auth/reset-password` | **Public** (Không cần token) | Body: `email`, `code`, `newPassword` | `200`, `400` | Đặt lại mật khẩu bằng OTP. Sai mã 5 lần thì mã bị huỷ. Thành công thì mở khoá đăng nhập và đăng xuất mọi thiết bị. |
| `GET` | `/api/v1/auth/profile` | **Authenticated** (Tất cả role) | Header: `Authorization: Bearer <access_token>` | `200`, `401`, `404` | Lấy thông tin tài khoản người dùng đang đăng nhập dựa trên JWT `sub`. |

---

## 2. Product Service (`/api/v1/products`, `/api/v1/categories`, Port 3002)

| Method | Đường dẫn API | Quyền truy cập (RBAC) | Tham số / Body chính | Mã HTTP phản hồi | Mô tả nghiệp vụ & Ghi chú bảo mật |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `GET` | `/api/v1/product/health` | **Public** | Không | `200` | Healthcheck Product Service |
| `GET` | `/api/v1/categories` | **Public** | Không | `200` | Lấy toàn bộ danh sách danh mục sản phẩm |
| `POST` | `/api/v1/categories` | **ADMIN** (`RolesGuard`) | Body: `name`, `description` | `201`, `401`, `403` | Tạo danh mục sản phẩm mới (chỉ Quản trị viên hệ thống) |
| `PUT` | `/api/v1/categories/:id` | **ADMIN** (`RolesGuard`) | Path: `id`<br>Body: `name`, `description` | `200`, `401`, `403` | Cập nhật thông tin danh mục sản phẩm |
| `DELETE` | `/api/v1/categories/:id` | **ADMIN** (`RolesGuard`) | Path: `id` | `200`, `401`, `403` | Xóa danh mục sản phẩm |
| `GET` | `/api/v1/products` | **Public** | Không | `200` | Lấy toàn bộ danh sách sản phẩm kèm danh mục (Catalog) |
| `GET` | `/api/v1/products/:id` | **Public** | Path: `id` | `200`, `404` | Xem chi tiết sản phẩm theo ID |
| `POST` | `/api/v1/products` | **ADMIN** (`RolesGuard`) | Body: `sku`, `name`, `description`, `base_price`, `category_id`, `image_url` | `201`, `401`, `403`, `404` | Thêm sản phẩm mới vào danh mục hàng hoá |
| `PUT` | `/api/v1/products/:id` | **ADMIN** (`RolesGuard`) | Path: `id`<br>Body: thông tin cập nhật | `200`, `401`, `403`, `404` | Cập nhật thông tin hoặc giá bán gốc của sản phẩm |
| `DELETE` | `/api/v1/products/:id` | **ADMIN** (`RolesGuard`) | Path: `id` | `200`, `401`, `403` | Xoá sản phẩm khỏi hệ thống |


### 2.1 Tùy chỉnh trang chủ (`/api/v1/storefront`)

`branchId` để trống hoặc `global` là cấu hình toàn chuỗi (chỉ **ADMIN**). **BRANCH_MANAGER** luôn bị gán chi nhánh lấy từ token (`x-branch-id`), không sửa được nội dung toàn chuỗi hay chi nhánh khác.

| Method | Đường dẫn API | Quyền truy cập (RBAC) | Tham số / Body chính | Mã HTTP phản hồi | Mô tả nghiệp vụ & Ghi chú bảo mật |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `GET` | `/api/v1/storefront/home` | **Public** | Query: `branchId` | `200` | Nội dung giao diện cho khách: `banners` (slider trang chủ), `placements` (`PRODUCTS_TOP`, `CART`, `POPUP` tối đa 1), `announcements` (thanh thông báo), `sections` (3 khối sản phẩm), `layout` (thứ tự/bật tắt 10 khối, `null` = mặc định), `greeting` (banner chào theo 4 khung giờ, `null` = mặc định). Nội dung chi nhánh đứng trước/ghi đè toàn chuỗi |
| `POST` | `/api/v1/storefront/banners/:id/click` | **Public** | Path: `id` | `200`, `404` | Tăng `click_count` của banner (đo hiệu quả) |
| `GET` | `/api/v1/storefront/banners` | **ADMIN, BRANCH_MANAGER** | Query: `branchId`, `placement` | `200`, `401`, `403` | Danh sách banner của một phạm vi, kể cả đang tắt |
| `POST` | `/api/v1/storefront/banners` | **ADMIN, BRANCH_MANAGER** | Body: `placement` (`HOME_HERO` mặc định, `PRODUCTS_TOP`, `CART`, `POPUP`), `title`, `image_url`, `highlight`, `badge`, `description`, `link_url`, `cta_text`, `is_active`, `start_at`, `end_at`, `branch_id` | `201`, `400`, `403` | Tạo banner |
| `PUT` | `/api/v1/storefront/banners/reorder` | **ADMIN, BRANCH_MANAGER** | Body: `ids[]` | `200`, `400`, `403`, `404` | Sắp xếp lại banner cùng phạm vi và cùng vị trí |
| `PUT` | `/api/v1/storefront/banners/:id` | **ADMIN, BRANCH_MANAGER** | Body: các trường cần sửa | `200`, `403`, `404` | Cập nhật banner |
| `DELETE` | `/api/v1/storefront/banners/:id` | **ADMIN, BRANCH_MANAGER** | Path: `id` | `200`, `403`, `404` | Xóa banner |
| `POST` | `/api/v1/storefront/images` | **ADMIN, BRANCH_MANAGER** | Multipart: `image` (JPG/PNG/WEBP ≤ 2MB) | `201`, `400` | Tải ảnh banner, trả về `image_url` |
| `GET` | `/api/v1/storefront/sections` | **ADMIN, BRANCH_MANAGER** | Query: `branchId` | `200`, `403` | Cấu hình 3 khối của một phạm vi |
| `PUT` | `/api/v1/storefront/sections/:type` | **ADMIN, BRANCH_MANAGER** | Body: `title`, `subtitle`, `is_active`, `start_at`, `end_at`, `branch_id`, `items[{product_id, note}]` (≤ 20) | `200`, `400`, `403`, `404` | Tạo/cập nhật khối, thay toàn bộ danh sách sản phẩm theo thứ tự gửi lên |
| `DELETE` | `/api/v1/storefront/sections/:type` | **ADMIN, BRANCH_MANAGER** | Query: `branchId` | `200`, `403`, `404` | Xóa cấu hình khối, trang chủ quay về khối toàn chuỗi hoặc mặc định |
| `GET` | `/api/v1/storefront/announcements` | **ADMIN, BRANCH_MANAGER** | Query: `branchId` | `200`, `403` | Danh sách thanh thông báo của một phạm vi |
| `POST` | `/api/v1/storefront/announcements` | **ADMIN, BRANCH_MANAGER** | Body: `message`, `link_url`, `link_text`, `tone` (`primary`, `accent`, `danger`, `info`, `dark`), `is_active`, `start_at`, `end_at`, `branch_id` | `201`, `400`, `403` | Tạo thông báo |
| `PUT` | `/api/v1/storefront/announcements/:id` | **ADMIN, BRANCH_MANAGER** | Body: các trường cần sửa | `200`, `403`, `404` | Cập nhật thông báo |
| `DELETE` | `/api/v1/storefront/announcements/:id` | **ADMIN, BRANCH_MANAGER** | Path: `id` | `200`, `403`, `404` | Xóa thông báo |
| `GET` | `/api/v1/storefront/layout` | **ADMIN, BRANCH_MANAGER** | Query: `branchId` | `200`, `403` | Bố cục riêng của phạm vi (`blocks: null` nếu chưa cấu hình) |
| `PUT` | `/api/v1/storefront/layout` | **ADMIN, BRANCH_MANAGER** | Body: `branch_id`, `blocks[{key, visible}]` | `200`, `400`, `403` | Lưu thứ tự và bật/tắt các khối trang chủ |
| `DELETE` | `/api/v1/storefront/layout` | **ADMIN, BRANCH_MANAGER** | Query: `branchId` | `200`, `403`, `404` | Xóa bố cục riêng, quay về bố cục toàn chuỗi/mặc định |
| `GET` | `/api/v1/storefront/greeting` | **ADMIN, BRANCH_MANAGER** | Query: `branchId` | `200`, `403` | Banner chào của phạm vi (`slots: null` nếu chưa cấu hình; `inherited_slots` là bản toàn chuỗi chi nhánh đang dùng) |
| `PUT` | `/api/v1/storefront/greeting` | **ADMIN, BRANCH_MANAGER** | Body: `branch_id`, `slots[{key, badge, title, subtitle, cta_text, cta_link, items[{product_id, tag}]}]` (`key`: `MORNING`, `NOON`, `AFTERNOON`, `NIGHT`; ≤ 4 sản phẩm mỗi khung) | `200`, `400`, `403`, `404` | Lưu nội dung và sản phẩm của banner chào; trường trống dùng nội dung mặc định |
| `DELETE` | `/api/v1/storefront/greeting` | **ADMIN, BRANCH_MANAGER** | Query: `branchId` | `200`, `403`, `404` | Xóa cấu hình riêng, quay về bản toàn chuỗi/mặc định |

---

## 3. Branch & Inventory Service (`/api/v1/branches`, `/api/v1/inventory`, Port 3003)

### 3.1 Quản lý Chi nhánh (Branches)

| Method | Đường dẫn API | Quyền truy cập (RBAC) | Tham số / Body chính | Mã HTTP phản hồi | Mô tả nghiệp vụ & Ghi chú bảo mật |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `GET` | `/api/v1/branches` | **Public** | Không | `200` | Lấy danh sách chi nhánh đang hoạt động (`is_active = true`) |
| `GET` | `/api/v1/branches/nearest` | **Public** | Query: `lat` (latitude), `lng` (longitude) | `200`, `400`, `404` | Tìm chi nhánh gần nhất dựa trên toạ độ GPS của khách hàng sử dụng **Công thức Haversine** đường cong Trái Đất (km). Trả về khoảng cách `distance_km`. |
| `GET` | `/api/v1/branches/:id` | **Public** | Path: `id` | `200`, `404` | Xem chi tiết chi nhánh theo ID |
| `POST` | `/api/v1/branches` | **ADMIN** (`RolesGuard`) | Body: `name`, `address`, `phone`, `latitude`, `longitude` | `201`, `401`, `403` | Tạo chi nhánh cửa hàng mới |
| `PUT` | `/api/v1/branches/:id` | **ADMIN** (`RolesGuard`) | Path: `id`<br>Body: thông tin cập nhật | `200`, `401`, `403`, `404` | Cập nhật thông tin hoặc toạ độ chi nhánh |
| `DELETE` | `/api/v1/branches/:id` | **ADMIN** (`RolesGuard`) | Path: `id` | `200`, `401`, `403`, `409` | **Xoá mềm chi nhánh** (`is_active = false`).<br>**Bảo vệ xung đột (409):** Từ chối nếu chi nhánh còn hàng tồn kho > 0 hoặc còn đơn chưa giao xong (`PENDING`, `CONFIRMED`, `PAID`, `DELIVERING`). Không hỏi được Order Service thì trả `503`. |

### 3.2 Quản lý Tồn kho & Saga Điều phối (Inventory)

| Method | Đường dẫn API | Quyền truy cập (RBAC) | Tham số / Body chính | Mã HTTP phản hồi | Mô tả nghiệp vụ & Ghi chú bảo mật |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `GET` | `/api/v1/inventory/health` | **Public** | Không | `200` | Healthcheck Inventory Service |
| `GET` | `/api/v1/inventory/product/:id` | **Public** | Path: `id` (product_id) | `200` | Tra cứu tồn kho của 1 sản phẩm tại tất cả các chi nhánh: `quantity`, `reserved_quantity`, `available`. |
| `GET` | `/api/v1/inventory/branch/:branchId` | **Public** | Path: `branchId` | `200` | Tra cứu toàn bộ mặt hàng tồn kho tại 1 chi nhánh cụ thể |
| `GET` | `/api/v1/inventory/transactions` | **ADMIN**, **BRANCH_MANAGER** | Query: `referenceId`, `stockId`, `limit` (mặc định 500, tối đa 2000) | `200`, `401`, `403` | Xem lịch sử biến động sổ kho (`IN`, `OUT`, `RESERVE`, `CANCEL_RESERVE`) |
| `POST` | `/api/v1/inventory/add-stock` | **ADMIN** | Body: `branchId`, `productId`, `quantity`, `referenceId` | `201`, `400`, `401`, `403` | Nhập kho chi nhánh. Sử dụng `pessimistic_write` lock và ghi bản ghi `StockTransaction (IN)`. |
| `POST` | `/api/v1/inventory/reserve-stock` | **Chỉ nội bộ** (`x-internal-secret`, Gateway trả 403) | Body: `branchId`, `items`, `referenceId` | `200`, `400`, `403`, `409` | **SAGA Bước 1 - Giữ chỗ kho:** Khóa bi quan `pessimistic_write`, kiểm tra `available >= quantity`, tăng `reserved_quantity`. **Idempotent:** Bỏ qua nếu `referenceId` đã giữ kho trước đó. |
| `POST` | `/api/v1/inventory/confirm-deduct` | **Chỉ nội bộ** (`x-internal-secret`, Gateway trả 403) | Body: `branchId`, `items`, `referenceId` | `200`, `400`, `403`, `409` | **SAGA Bước 2 - Trừ kho chính thức:** Giảm đồng thời cả `quantity` và `reserved_quantity`, ghi bản ghi `OUT`. **Idempotent:** Giữ nguyên trạng thái nếu đã trừ. |
| `POST` | `/api/v1/inventory/release-stock` | **Chỉ nội bộ** (`x-internal-secret`, Gateway trả 403) | Body: `branchId`, `items`, `referenceId` | `200`, `400`, `403`, `409` | **SAGA Bước 3 - Hoàn kho (Rollback):** Giảm `reserved_quantity`, hoàn trả số lượng có sẵn khi đơn hàng bị huỷ hoặc lỗi thanh toán. **Idempotent.** |
| `POST` | `/api/v1/inventory/return-stock` | **Chỉ nội bộ** (`x-internal-secret`, Gateway trả 403) | Body: `branchId`, `items`, `referenceId` | `200`, `400`, `403` | Trả hàng về kho khi huỷ đơn đã trừ kho (`CONFIRMED` trở đi). **Idempotent.** |
| `GET` | `/api/v1/inventory/open-reservations` | **Chỉ nội bộ** (`x-internal-secret`, Gateway trả 403) | Query: `olderThanMinutes` | `200`, `403` | Lượt giữ hàng còn treo; order-service dùng để dọn khi tiến trình đặt hàng dừng giữa chừng. |

---

## 4. Order Service (`/api/v1/orders`, Port 3004)

| Method | Đường dẫn API | Quyền truy cập (RBAC) | Tham số / Body chính | Mã HTTP phản hồi | Mô tả nghiệp vụ & Ghi chú bảo mật |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `GET` | `/api/v1/orders/health` | **Public** | Không | `200` | Healthcheck Order Service |
| `POST` | `/api/v1/orders` | **CUSTOMER**, **ADMIN**, **BRANCH_MANAGER** (`JwtAuthGuard`) | Body: `branchId`, `items` `[{productId, quantity}]`, `shippingAddress`, `recipientName`, `recipientPhone`, `note`, `paymentMethod` (`COD`, `MOMO`, `ZALOPAY`, `ATM`), `expectedTotal` (nên có)<br>Header (nên có): `Idempotency-Key` | `201`, `400`, `401`, `404`, `409` | **Tạo đơn hàng mới (Saga Orchestration):**<br>1. Kiểm tra chi nhánh hợp lệ.<br>2. Xác minh giá gốc từ Product Service.<br>3. Kích hoạt Saga `reserve-stock`.<br>4. Lưu đơn PENDING. Rollback `release-stock` nếu DB lỗi.<br>5. COD: trừ kho và chuyển `CONFIRMED`. Online: tạo URL thanh toán an toàn.<br>Gửi lại cùng `Idempotency-Key` thì trả về đơn đã tạo, không tạo đơn thứ hai.<br>Các dòng trùng món được gộp lại. Từ chối chi nhánh đã đóng và combo có món ngừng bán.<br>Có gửi `expectedTotal` mà tổng tiền thật đã khác: trả `409` kèm `code: PRICE_CHANGED` và `totalAmount` mới, không tạo đơn.<br>Đơn online 0đ chuyển thẳng `PAID`, không mở cổng thanh toán. |
| `GET` | `/api/v1/orders/my` | **CUSTOMER** (`JwtAuthGuard`) | Query: `page`, `limit`, `status` | `200`, `401` | Khách hàng tra cứu lịch sử mua hàng của chính mình. Định dạng phân trang chuẩn: `{ items, total, page, limit, totalPages }`. |
| `GET` | `/api/v1/orders/my/:id` | **Authenticated** (`JwtAuthGuard`) | Path: `id` | `200`, `401`, `404` | Chi tiết đơn cho trang "Đơn hàng của tôi": **chỉ chủ đơn** xem được, kể cả ADMIN / quản lý / nhân viên cũng nhận 404 (họ xem đơn qua `GET /orders/:id` trong khu quản trị). |
| `GET` | `/api/v1/orders` | **ADMIN**, **BRANCH_MANAGER**, **STAFF** (`JwtAuthGuard`) | Query: `page`, `limit`, `status`, `branchId`, `search`, `fromDate`, `toDate` | `200`, `400`, `401`, `403` | **Quản trị đơn hàng đa tiêu chí:**<br>- **CUSTOMER bị chặn 403 Forbidden.**<br>- **Khoá chi nhánh:** `BRANCH_MANAGER` và `STAFF` bị ép chặt chỉ xem đơn thuộc chi nhánh được phân công. `ADMIN` xem toàn bộ hệ thống.<br>- Lọc khoảng ngày `fromDate` <= `toDate`, validate lỗi 400 nếu sai định dạng. |
| `GET` | `/api/v1/orders/stats` | **ADMIN**, **BRANCH_MANAGER**, **STAFF** | Cùng bộ lọc với `GET /orders` | `200`, `401`, `403` | Số đơn theo từng trạng thái và số đơn chưa thanh toán. |
| `GET` | `/api/v1/orders/stats/daily` | **ADMIN**, **BRANCH_MANAGER**, **STAFF** | Query: `fromDate`, `toDate`, `branchId` | `200`, `401`, `403` | Số đơn, số đơn đã thu tiền, doanh thu theo ngày (giờ Việt Nam) cho biểu đồ Tổng quan. |
| `GET` | `/api/v1/orders/cash/summary` | **ADMIN**, **BRANCH_MANAGER** (chi nhánh mình) | Query: `branchId` | `200`, `401`, `403` | Tiền theo chi nhánh: online đã về công ty, COD đã nộp, COD còn giữ tại chi nhánh. |
| `GET` | `/api/v1/orders/cash/holding` | **ADMIN**, **BRANCH_MANAGER** (chi nhánh mình) | Query: `branchId` (bắt buộc với ADMIN) | `200`, `400`, `401`, `403` | Các đơn COD đã giao nhưng chưa nộp tiền về công ty (tối đa 500 đơn cũ nhất). |
| `GET` | `/api/v1/orders/cash/remittances` | **ADMIN**, **BRANCH_MANAGER** (chi nhánh mình) | Query: `branchId`, `page`, `limit` | `200`, `401`, `403` | Lịch sử phiếu nộp tiền. |
| `POST` | `/api/v1/orders/cash/remittances` | **ADMIN** | Body: `branchId`, `orderIds` (1-500), `note` | `201`, `400`, `401`, `403`, `409` | Công ty xác nhận đã nhận tiền COD. Số tiền do server cộng từ đơn. Có đơn đã nộp hoặc không hợp lệ thì trả 409 và không tạo phiếu. |
| `GET` | `/api/v1/orders/reviews/public/products` | **Public** | Không | `200` | Điểm trung bình và số đánh giá của từng sản phẩm đã có đánh giá. |
| `GET` | `/api/v1/orders/reviews/public/products/:productId` | **Public** | Query: `page`, `limit`, `rating` (1-5) | `200`, `400` | Đánh giá đang hiện của một sản phẩm, kèm điểm trung bình và số lượng theo từng mức sao. Tên khách được viết tắt, không trả mã khách và mã đơn. |
| `GET` | `/api/v1/orders/reviews/my` | **Authenticated** (`JwtAuthGuard`) | Không | `200`, `401` | Các đánh giá sản phẩm của người đang đăng nhập. |
| `GET` | `/api/v1/orders/reviews/my/:productId` | **Authenticated** (`JwtAuthGuard`) | Path: `productId` | `200`, `401` | `{ canReview, review }`: có được đánh giá sản phẩm này không và đánh giá đã viết. |
| `PUT` | `/api/v1/orders/reviews/my/:productId` | **Authenticated** (`JwtAuthGuard`) | Body: `rating` (1-5), `comment` (tối đa 1000 ký tự) | `200`, `400`, `401`, `403` | Viết hoặc sửa đánh giá. Chỉ nhận khi khách có đơn `SHIPPED` chứa sản phẩm (mua lẻ hoặc trong combo). Mỗi khách một đánh giá cho mỗi sản phẩm. |
| `GET` | `/api/v1/orders/reviews/admin` | **ADMIN** | Query: `type` (`PRODUCT`, `ORDER`), `status` (`VISIBLE`, `HIDDEN`, `UNREPLIED`), `rating`, `search`, `page`, `limit` | `200`, `400`, `401`, `403` | Danh sách đánh giá sản phẩm hoặc đánh giá đơn hàng để kiểm duyệt. |
| `PATCH` | `/api/v1/orders/reviews/admin/:type/:id` | **ADMIN** | Body: `isHidden`, `reply` (chuỗi rỗng = xoá câu trả lời) | `200`, `400`, `401`, `403`, `404` | Ẩn, hiện lại hoặc trả lời đánh giá. |
| `GET` | `/api/v1/orders/:id` | **Authenticated** (`JwtAuthGuard`) | Path: `id` | `200`, `401`, `403`, `404` | Xem chi tiết đơn hàng.<br>- `CUSTOMER`: Chỉ xem được đơn của chính mình (403 nếu xem đơn người khác).<br>- `BRANCH_MANAGER`: Chỉ xem đơn thuộc chi nhánh của mình (403 nếu đơn chi nhánh khác).<br>- `ADMIN`: Xem được toàn bộ đơn. |
| `PATCH` | `/api/v1/orders/:id/status` | **Authenticated** (`JwtAuthGuard`) | Path: `id`<br>Body: `status` (`CONFIRMED`, `PAID`, `DELIVERING`, `SHIPPED`, `CANCELLED`) | `200`, `400`, `401`, `403`, `404`, `409`, `503` | **Cập nhật vòng đời đơn (State Machine & Saga):**<br>- `CUSTOMER`: Chỉ được huỷ đơn của mình khi còn `PENDING`; đơn cửa hàng đã nhận thì liên hệ cửa hàng.<br>- Bắt buộc tuân thủ State Machine: `PENDING` -> `CONFIRMED`/`CANCELLED`; `CONFIRMED` (đơn COD) -> `DELIVERING`/`CANCELLED`; `PAID` (đơn online) -> `DELIVERING`/`CANCELLED`; `DELIVERING` -> `SHIPPED`/`CANCELLED` (giao hụt dùng `POST /orders/:id/delivery-failure`); `SHIPPED` và `CANCELLED` là trạng thái kết thúc (Terminal).<br>- Đơn COD thu tiền khi giao xong: chuyển `SHIPPED` là xác nhận đã thu đủ tiền và ghi `paid_at`.<br>- Chuyển sang `CONFIRMED`/`PAID` tự động gọi Saga `confirm-deduct`. Huỷ đơn `PENDING` gọi `release-stock`, huỷ đơn đã trừ kho gọi `return-stock`.<br>- Trả tiền và huỷ cùng lúc: chỉ một thao tác thành công, thao tác kia nhận 409.<br>- Mỗi lần chuyển trạng thái ghi mốc giờ `confirmed_at`, `paid_at`, `delivering_at`, `shipped_at`, `cancelled_at` để khách xem tiến trình đơn. |
| `POST` | `/api/v1/orders/:id/proof` | **Authenticated** (`ADMIN`, `BRANCH_MANAGER`/`STAFF` cùng chi nhánh) | Path: `id`<br>Body (multipart): `stage` (`PACKING` khi đơn online `PAID` hoặc đơn COD `CONFIRMED`, `DELIVERY` khi đơn `DELIVERING`), `images` (1-3 ảnh JPG/PNG/WEBP, mỗi ảnh ≤ 2MB) | `201`, `400`, `401`, `403`, `404` | **Ảnh minh chứng giao hàng:** lưu `packing_proof_urls` / `delivery_proof_urls` (thay ảnh cũ của bước đó). Bắt buộc có ảnh đóng gói trước khi chuyển `DELIVERING` và ảnh giao hàng trước `DELIVERING → SHIPPED`. |
| `POST` | `/api/v1/orders/:id/delivery-failure` | **Authenticated** (`ADMIN`, `BRANCH_MANAGER`/`STAFF` cùng chi nhánh) | Path: `id`<br>Body: `reason` (`UNREACHABLE`, `REFUSED`, `WRONG_ADDRESS`, `RESCHEDULED`, `OTHER`), `note` (≤ 200 ký tự, bắt buộc khi `OTHER`) | `201`, `400`, `401`, `403`, `404`, `409` | **Giao không thành công:** đơn `DELIVERING` quay về `CONFIRMED` (COD) hoặc `PAID` (đã có tiền) để giao lại hoặc huỷ. Tăng `delivery_failed_count`, lưu `delivery_failure_reason` cho khách xem (`note` chỉ có trong lịch sử), xoá ảnh của lượt giao này khỏi đơn (vẫn còn trong lịch sử). Hàng chỉ nhập lại kho khi huỷ đơn. |
| `GET` | `/api/v1/orders/:id/activities` | **Authenticated** (`ADMIN`, `BRANCH_MANAGER`/`STAFF` cùng chi nhánh) | Path: `id` | `200`, `401`, `403`, `404` | **Lịch sử xử lý đơn:** ai đổi trạng thái, ai tải ảnh, ai báo giao không thành công và lý do. `actor_role = SYSTEM` là cổng thanh toán hoặc job tự động. |
| `GET` | `/api/v1/settings` | **Public** | Không | `200` | Cấu hình cửa hàng: tên, hotline, email, trụ sở, giờ mở cửa, `baseShippingFee`, `freeShippingThreshold`, `paymentTimeoutMinutes`, bật/tắt `COD` / `MOMO` / `ZALOPAY` / `ATM`. Chưa lưu thì trả mặc định (15.000đ, freeship từ 150.000đ, 15 phút). |
| `PUT` | `/api/v1/settings` | **ADMIN** (`JwtAuthGuard`) | Body: toàn bộ trường ở trên (camelCase) | `200`, `400`, `401`, `403` | Lưu trang Cài đặt. Phí ship / mốc freeship áp dụng ngay khi tính đơn mới; phương thức tắt sẽ bị chặn khi đặt hàng; thời gian chờ dùng cho job tự huỷ đơn online chưa thanh toán. |

---

## 5. Payment Service (`/api/v1/payments`, Port 3005 - VNPay và MoMo sandbox, ZaloPay mô phỏng)

| Method | Đường dẫn API | Quyền truy cập (RBAC) | Tham số / Body chính | Mã HTTP phản hồi | Mô tả nghiệp vụ & Ghi chú bảo mật |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `GET` | `/api/v1/payments/health` | **Public** | Không | `200` | Healthcheck Payment Service |
| `POST` | `/api/v1/payments/create` | **Chủ đơn hàng**, **ADMIN**, hoặc **Nội bộ** (`x-internal-secret`) | Body: `orderId`, `amount`, `method` (`MOMO`, `ATM`) | `201`, `400`, `401`, `403`, `404` | Tạo URL thanh toán: cổng VNPay (`ATM`) hoặc MoMo (`MOMO`) khi đã cấu hình, còn lại là trang mô phỏng kèm JWT token có thời hạn 10 phút. Bắt buộc kiểm tra quyền sở hữu đơn hàng. Phương thức lấy từ đơn, không theo `method` khách gửi. Từ chối đơn COD và đơn không còn `PENDING` với HTTP 400. |
| `GET` | `/api/v1/payments/simulate-success/:orderId` | **Public** (Trình duyệt redirect) | Path: `orderId`<br>Query: `token` (JWT) | `200`, `401`, `404` | Trang HTML giao diện mô phỏng cổng thanh toán (MoMo/VNPAY).<br>**Bảo mật:** Phương thức GET **TUYỆT ĐỐI KHÔNG** thay đổi trạng thái đơn hàng hay trừ tồn kho. Escape HTML toàn diện chống XSS. |
| `POST` | `/api/v1/payments/simulate-confirm` | **Xác thực qua JWT Token** | Body: `orderId`, `token` (hoặc Query `token`) | `200`, `400`, `401`, `404` | **Kích hoạt thanh toán thành công:** Kiểm tra JWT token, chuyển trạng thái đơn `PENDING` -> `CONFIRMED` (trừ kho) -> `PAID`.<br>**Idempotent:** Nếu gọi lặp lại khi đơn đã `PAID` hoặc `CONFIRMED`, trả về kết quả thành công ngay mà không trừ kho lần 2. |
| `GET` | `/api/v1/payments/vnpay/return` | **Public** (VNPay chuyển trình duyệt về) | Query: tham số VNPay kèm `vnp_SecureHash` | `302` | Kiểm tra chữ ký rồi chuyển về trang đơn hàng với `?payment=success`, `failed` hoặc `refund`. |
| `GET` | `/api/v1/payments/vnpay/ipn` | **Public** (máy chủ VNPay gọi) | Query: tham số VNPay kèm `vnp_SecureHash` | `200` | Kiểm tra chữ ký, số tiền, ghi sổ giao dịch rồi cập nhật đơn. **Idempotent.** |
| `GET` | `/api/v1/payments/momo/return` | **Public** (MoMo chuyển trình duyệt về) | Query: kết quả MoMo kèm `signature` | `200` | Kiểm tra chữ ký, số tiền, ghi sổ rồi chuyển về trang đơn hàng với `?payment=success`, `pending`, `failed`, `refund`, `invalid` hoặc `error`, kèm `gateway=momo`. |
| `POST` | `/api/v1/payments/momo/ipn` | **Public** (máy chủ MoMo gọi) | Body: kết quả MoMo kèm `signature` | `204`, `400`, `404`, `503` | Kiểm tra chữ ký, số tiền, ghi sổ giao dịch rồi cập nhật đơn. **Idempotent.** |
| `GET` | `/api/v1/payments/transactions` | **ADMIN**, **BRANCH_MANAGER**, **STAFF** | Query: `orderId`, `status` | `200`, `401`, `403` | Sổ giao dịch thanh toán; quản lý và nhân viên chỉ thấy chi nhánh mình. |
| `GET` | `/api/v1/payments/my/:orderId/refund` | **Chủ đơn hàng** | Path: `orderId` | `200`, `401`, `404` | Khách xem tiền của đơn đã huỷ đang chờ hoàn hay đã hoàn: `{ status, amount, refundedAt }`. |
| `POST` | `/api/v1/payments/transactions/:id/refunded` | **ADMIN**, **BRANCH_MANAGER** | Path: `id` | `200`, `401`, `403`, `404`, `409` | Xác nhận đã hoàn tiền cho giao dịch `REFUND_REQUIRED`. |
| `POST` | `/api/v1/payments/refund-required` | **Chỉ nội bộ** (Gateway trả 403) | Body: `orderId` | `200`, `403` | order-service báo huỷ đơn đã trả tiền online. |

---

## 6. Notification Service (`/api/v1/notifications`, Port 3006 - consumer RabbitMQ)

Sự kiện đơn hàng **không** đi qua HTTP: `order-service` publish `order.created` / `order.status_changed` lên exchange `csm.events` (RabbitMQ), notification-service tiêu thụ ở queue `notification.order-events` và lưu thông báo vào `csm_notification`, đồng thời gửi email cập nhật đơn cho khách (khi đã cấu hình `SMTP_*`).

| Method | Đường dẫn API | Quyền truy cập | Tham số / Body chính | Mã HTTP phản hồi | Mô tả nghiệp vụ & Ghi chú bảo mật |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `GET` | `/api/v1/notifications/health` | **Public** | Không | `200` | Healthcheck Notification Service |
| `GET` | `/api/v1/notifications/my` | **Đăng nhập** | Query: `limit` (≤ 50, mặc định 20), `unread=true` | `200`, `401` | Thông báo của chính người đang đăng nhập (lọc theo `x-user-id` gateway gắn từ JWT), mới nhất trước, kèm `unread`. |
| `GET` | `/api/v1/notifications/my/unread-count` | **Đăng nhập** | Không | `200`, `401` | Số thông báo chưa đọc (cho chuông thông báo). |
| `PATCH` | `/api/v1/notifications/my/read-all` | **Đăng nhập** | Không | `200`, `401` | Đánh dấu tất cả thông báo của mình đã đọc. |
| `PATCH` | `/api/v1/notifications/:id/read` | **Đăng nhập** (chủ thông báo) | Path: `id` | `200`, `401`, `404` | Đánh dấu một thông báo đã đọc; thông báo của người khác trả `404`. |
| `POST` | `/api/v1/notifications/newsletter/subscribe` | **Public** | Body: `email` | `201`, `400` | Đăng ký nhận tin, lưu MySQL (UNIQUE email), đăng ký lại báo `alreadySubscribed: true`. |
| `GET` | `/api/v1/notifications/newsletter/subscribers` | **ADMIN** | Không | `200`, `403` | Danh sách email đăng ký nhận tin. |

# Ma trận phân quyền theo vai trò

Hệ thống CSM có 4 vai trò: **ADMIN** (quản trị toàn chuỗi), **BRANCH_MANAGER** (quản lý một chi nhánh), **STAFF** (nhân viên bán hàng của một chi nhánh) và **CUSTOMER** (khách hàng).

Quản lý và nhân viên luôn bị khoá vào chi nhánh `branch_id` ghi trong tài khoản. Tài khoản quản lý hoặc nhân viên chưa được gán chi nhánh sẽ không xem hay xử lý được đơn nào.

## Bảng quyền

| Chức năng | ADMIN | BRANCH_MANAGER | STAFF | CUSTOMER |
| :--- | :---: | :---: | :---: | :---: |
| Dashboard vận hành (đơn cần xử lý, cảnh báo kho) | Toàn chuỗi | Chi nhánh mình | Chi nhánh mình | ✗ |
| Biểu đồ doanh thu theo kỳ (7 ngày, 30 ngày, theo năm) | ✓ | ✓ | ✗ | ✗ |
| Xem danh sách và chi tiết đơn | Toàn chuỗi | Chi nhánh mình | Chi nhánh mình | Đơn của mình |
| Duyệt đơn COD `PENDING → CONFIRMED` (đơn online do cổng thanh toán tự xác nhận) | ✓ | ✓ | ✓ | ✗ |
| Tải ảnh minh chứng đóng gói / giao hàng (`POST /orders/:id/proof`) | ✓ | ✓ | ✓ | ✗ |
| Bắt đầu giao `CONFIRMED → DELIVERING` (COD) hoặc `PAID → DELIVERING` (online), bắt buộc có ảnh đóng gói | ✓ | ✓ | ✓ | ✗ |
| Xác nhận đã giao `DELIVERING → SHIPPED` (bắt buộc có ảnh giao hàng; đơn COD: đồng thời xác nhận đã thu tiền) | ✓ | ✓ | ✓ | ✗ |
| Báo giao không thành công `DELIVERING → CONFIRMED` (COD) hoặc `PAID` (đã có tiền), kèm lý do | ✓ | ✓ | ✓ | ✗ |
| Xem lịch sử xử lý đơn (`GET /orders/:id/activities`) | ✓ | Chi nhánh mình | Chi nhánh mình | ✗ |
| Huỷ đơn chưa thanh toán (`PENDING`, `CONFIRMED`) | ✓ | ✓ | ✓ | Đơn của mình |
| Huỷ đơn đã thanh toán `PAID → CANCELLED` (hoàn tiền) | ✓ | ✓ | ✗ | ✗ |
| Xem tồn kho, lịch sử xuất nhập kho | Mọi chi nhánh | Chi nhánh mình (chỉ xem) | Chi nhánh mình (chỉ xem) | ✗ |
| Nhập kho (`POST /inventory/add-stock`) | ✓ | ✗ (chỉ xem) | ✗ | ✗ |
| Xem dòng tiền về công ty (`GET /orders/cash/*`) | Mọi chi nhánh | Chi nhánh mình (chỉ xem) | ✗ | ✗ |
| Xác nhận đã nhận tiền COD chi nhánh nộp (`POST /orders/cash/remittances`) | ✓ | ✗ | ✗ | ✗ |
| Giao diện trang chủ (banner, thông báo, khu sản phẩm) | ✓ | Chi nhánh mình | ✗ | ✗ |
| Đánh dấu sản phẩm nổi bật | ✓ | ✓ | ✗ | ✗ |
| Thêm, sửa, ẩn sản phẩm và danh mục | ✓ | ✗ | ✗ | ✗ |
| Ẩn, hiện và trả lời đánh giá | ✓ | ✗ | ✗ | ✗ |
| Voucher, Giờ Vàng, Combo | ✓ | ✗ | ✗ | ✗ |
| Quản lý chi nhánh | ✓ | ✗ | ✗ | ✗ |
| Danh sách người dùng (`GET /auth/users`) | ✓ | ✓ | ✗ | ✗ |
| Danh sách email nhận tin (`GET /notifications/newsletter/subscribers`) | ✓ | ✗ | ✗ | ✗ |
| Cài đặt cửa hàng (`PUT /settings`) | ✓ | ✗ | ✗ | ✗ |
| Hồ sơ cá nhân, ảnh đại diện, đổi mật khẩu | ✓ | ✓ | ✓ | ✓ |

## Lý do nghiệp vụ cho vai trò nhân viên

- Nhân viên đứng quầy cần xử lý trọn vòng đời đơn của chi nhánh: duyệt đơn, thu tiền khi giao COD, giao hàng và huỷ đơn khi khách đổi ý hoặc hết hàng.
- Huỷ đơn **đã thanh toán** phát sinh hoàn tiền cho khách, nên cần quản lý chi nhánh chịu trách nhiệm.
- Nhân viên cần tra tồn kho để tư vấn khách, nhưng **nhập kho** làm thay đổi số liệu tài sản nên do công ty (admin) thực hiện.
- Báo cáo doanh thu theo kỳ và danh sách tài khoản (email, số điện thoại) là thông tin quản trị, nhân viên không cần.

## Quy trình tiền và hàng về công ty

- **Hàng:** công ty (`ADMIN`) nhập hàng cho từng chi nhánh. Quản lý và nhân viên chỉ xem tồn kho, cảnh báo sắp hết và lịch sử xuất nhập.
- **Tiền online** (ATM, MoMo, ZaloPay): khách trả thẳng vào tài khoản công ty.
- **Tiền COD:** chi nhánh thu của khách khi giao xong, số tiền được tính là *đang giữ tại chi nhánh*. Khi chi nhánh nộp tiền, admin đối chiếu từng đơn rồi xác nhận đã nhận, hệ thống tạo **phiếu nộp tiền**. Quản lý chi nhánh chỉ xem số tiền và phiếu của chi nhánh mình.
- Số tiền trên phiếu do server cộng từ các đơn được chọn. Mỗi đơn chỉ nằm trong một phiếu, kể cả khi hai admin bấm xác nhận cùng lúc.

## Nơi kiểm tra quyền

- **BE (nguồn quyết định):** `order.controller.ts` (`updateOrderStatus`, `getAllOrders`, `getOrderById`), `inventory-service` `RolesGuard`, `auth.service.ts` (`getUsers`), `store-settings.controller.ts`, `cash.controller.ts`, `discount.controller.ts`, `storefront.controller.ts`, `notification.controller.ts`.
- **Danh tính người dùng:** API Gateway xác thực JWT rồi gắn `x-user-id`, `x-user-role`, `x-branch-id` kèm `x-gateway-auth` (= `INTERNAL_SECRET`). Mỗi service con chạy middleware `trustGatewayIdentityHeaders()` (`libs/config`): request không đến từ Gateway hay service nội bộ sẽ bị xoá các header này, nên gọi thẳng vào cổng 3002–3007 không giả được quyền ADMIN.
- **FE (ẩn menu, chặn route, ẩn nút):** `src/routes/index.tsx`, `src/layouts/AdminLayout.tsx`, `DashboardPage.tsx`, `InventoryPage.tsx`, `OrderDetailDrawer.tsx`.

## Tài khoản demo

| Email | Mật khẩu | Vai trò | Chi nhánh |
| :--- | :--- | :--- | :--- |
| `staff.q1@csm.vn` | `Staff@123456` | STAFF | `br-01` |
| `staff.q2@csm.vn` | `Staff@123456` | STAFF | `br-02` (tạo bởi `scripts/seed-data.ts`) |

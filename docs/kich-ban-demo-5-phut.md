# KỊCH BẢN DEMO TIẾN ĐỘ ĐỒ ÁN CSM (THỜI LƯỢNG 5 - 7 PHÚT)

- **Đối tượng báo cáo:** GVHD ThS. Nguyễn Hữu Trung
- **Nhóm thực hiện:** Nhom04 (Hà Trường Giang, Nguyễn Khánh)
- **Mục tiêu:** Trực quan hoá luồng vận hành thực tế từ góc nhìn Khách hàng (O2O Shopping, Đa chi nhánh, Thanh toán mô phỏng & Saga) đến góc nhìn Quản trị viên / Quản lý chi nhánh (RBAC, Khoá chi nhánh, Quản trị kho hàng & State Machine).
- **Quy tắc bảo mật:** Không in mật khẩu dạng văn bản thô ra log. Mật khẩu demo đọc an toàn từ biến môi trường `SEED_PASSWORD`.

---

## 1. TỔNG QUAN HỆ THỐNG & TÀI KHOẢN DEMO

- **Giao diện Khách hàng & Quản trị (Frontend):** `http://localhost:3000`
- **Cổng kết nối trung tâm (API Gateway):** `http://localhost:8000/api/v1`
- **Tài liệu đặc tả API (Swagger UI):** `http://localhost:8000/docs`
- **Mật khẩu:** đọc từ các biến `SEED_*_PASSWORD` trong `.env` của máy demo, không ghi vào tài liệu.

### Danh sách tài khoản thực nghiệm chuẩn:
| STT | Email | Vai trò (Role) | Chi nhánh phụ trách | Mục đích demo |
| :---: | :--- | :--- | :---: | :--- |
| 1 | `customer1@csm.vn` | `CUSTOMER` | Không | Mua hàng, thanh toán COD, huỷ đơn online chờ thanh toán |
| 2 | `customer2@csm.vn` | `CUSTOMER` | Không | Mua hàng thanh toán MOMO trực tuyến mô phỏng |
| 3 | `manager.q1@csm.vn` | `BRANCH_MANAGER` | `br-01` (Bến Nghé - Q1) | Demo phân quyền khoá đơn hàng theo chi nhánh Q1 |
| 4 | `manager.q2@csm.vn` | `BRANCH_MANAGER` | `br-02` (Phú Mỹ Hưng - Q7) | Đối chiếu phân quyền độc lập với chi nhánh Q1 |
| 5 | `admin@csm.vn` | `ADMIN` | Toàn hệ thống | Quản trị toàn quyền, xem toàn bộ chi nhánh và kho |

---

## 2. SƠ ĐỒ LUỒNG DEMO 8 BƯỚC

```mermaid
sequenceDiagram
    autonumber
    actor User as Khách Hàng / Giảng Viên
    participant FE as Frontend (Port 3000)
    participant GW as API Gateway (Port 8000)
    participant Core as Backend Microservices
    
    Note over User,Core: PHẦN 1: TRẢI NGHIỆM KHÁCH HÀNG (O2O SHOPPING & SAGA)
    User->>FE: 1. Xem Trang chủ & Chọn chi nhánh br-01 (Bến Nghé - Q1)
    User->>FE: 2. Xem 26 SP & Test hết hàng tại chi nhánh br-02
    User->>FE: 3. Mua hàng COD -> Saga giữ kho rồi trừ kho
    FE->>GW: POST /orders (COD: CONFIRMED, đã trừ kho)
    User->>FE: 4. Mua hàng MOMO -> Xác nhận mô phỏng -> Đổi sang PAID
    FE->>GW: POST /payments/simulate-success (Status: PAID)
    User->>FE: 5. Vào /orders -> Tự huỷ đơn online chờ thanh toán -> Saga nhả hàng đang giữ (release-stock)
    FE->>GW: PATCH /orders/:id/status (CANCELLED)

    Note over User,Core: PHẦN 2: QUẢN TRỊ & PHÂN QUYỀN (RBAC & INVENTORY)
    User->>FE: 6. Đăng nhập Quản lý Q1 (manager.q1@csm.vn)
    FE->>GW: GET /orders (Backend tự ép WHERE branch_id = 'br-01')
    User->>FE: 7. Vào /admin/inventory -> Xem tồn kho thật & Nhập thêm hàng (Restock)
    User->>FE: 8. Đăng nhập Admin (admin@csm.vn) -> Xem bức tranh toàn chuỗi
```

---

## 3. KỊCH BẢN CHI TIẾT 8 BƯỚC THỰC HIỆN

### Chuẩn bị trước khi bấm máy:
1. Mở cửa sổ **Trình duyệt thường (Tab 1)**: `http://localhost:3000` (để thao tác vai trò Khách hàng).
2. Mở cửa sổ **Trình duyệt ẩn danh (Tab 2)**: `http://localhost:3000/login` (để thao tác vai trò Quản lý chi nhánh).

---

### BƯỚC 1: GIỚI THIỆU TRANG CHỦ & KIẾN TRÚC O2O ĐA CHI NHÁNH
* **Thời lượng:** ~ 45 giây.
* **URL:** `http://localhost:3000/`
* **Thao tác:** 
  1. Bấm vào nút **"Chọn chi nhánh mua hàng"** trên Header.
  2. Chọn chi nhánh **"CSM Bến Nghé - Quận 1"** (`br-01`).
* **Lời nói với thầy:** 
  > *"Hệ thống CSM áp dụng mô hình O2O (Online-to-Offline) cho chuỗi cửa hàng tiện lợi. Mỗi cửa hàng vật lý có toạ độ GPS thực tế ở TP.HCM. Tồn kho và xử lý đơn hàng sẽ gắn chặt với chi nhánh mà khách hàng lựa chọn."*
* **Kết quả mong đợi:** Header hiển thị tên chi nhánh đã chọn: `CSM Bến Nghé - Quận 1`.

---

### BƯỚC 2: XEM 26 SẢN PHẨM & DEMO KHÁC BIỆT TỒN KHO THEO CHI NHÁNH
* **Thời lượng:** ~ 1 phút.
* **URL:** `http://localhost:3000/products`
* **Thao tác:**
  1. Cuộn trang giới thiệu: Toàn bộ **26 sản phẩm** thuộc 5 danh mục (Đồ uống, Bánh kẹo & Snack, Mì & Thức ăn nhanh, Sữa, Đồ dùng cá nhân) hiển thị đầy đủ với hình ảnh nhận diện danh mục, giá bán chuẩn VNĐ.
  2. **Thao tác điểm nhấn:** Đổi chi nhánh sang **"CSM Phú Mỹ Hưng - Quận 7" (`br-02`)**:
     * Tìm món **"Cơm Nắm Onigiri Cá Hồi Mayonnaise"**: Hệ thống hiển thị huy hiệu **"Hết hàng" (0 tồn)**, nút Thêm giỏ bị khóa.
     * Đổi lại chi nhánh **"CSM Bến Nghé - Quận 1" (`br-01`)**: Món này lập tức **còn hàng (50 cái)** và đặt mua bình thường.
* **Lời nói với thầy:** 
  > *"Cùng một mã sản phẩm (Master Product), nhưng số lượng tồn kho được quản lý độc lập tại từng database/microservice kho của chi nhánh đó."*

---

### BƯỚC 3: ĐẶT ĐƠN COD & KÍCH HOẠT SAGA GIỮ HÀNG (`reserve-stock`)
* **Thời lượng:** ~ 45 giây.
* **URL:** `http://localhost:3000/checkout`
* **Tài khoản sử dụng:** `customer1@csm.vn` (mật khẩu trong `.env`)
* **Thao tác:**
  1. Chọn món **"Trà Sữa Trân Châu CSM"** (chi nhánh Q1 hiện chỉ có đúng 2 cái) -> Bấm **Thêm vào giỏ**.
  2. Vào giỏ hàng [http://localhost:3000/cart](http://localhost:3000/cart) -> Bấm **Tiến hành thanh toán**.
  3. Chọn phương thức **"Thanh toán khi nhận hàng (COD)"** -> Bấm nút **"Đặt hàng ngay"**.
* **Lời nói với thầy:** 
  > *"Khi bấm Đặt hàng, Order Service gọi sang Inventory Service thực hiện Bước 1 của Saga là `reserve-stock` (giữ hàng tạm thời bằng khoá bi quan pessimistic_write lock). Đơn COD không phải chờ cổng thanh toán nên được xác nhận và trừ kho luôn, trạng thái `CONFIRMED`. Đơn online thì ở `PENDING` cho tới khi trả tiền."*
* **Kết quả mong đợi:** Đơn hàng tạo thành công, chuyển hướng đến trang xem chi tiết đơn với mã đơn dạng `#...` và trạng thái **Đã xác nhận** (`CONFIRMED`), kèm tên, số điện thoại, địa chỉ người nhận.

---

### BƯỚC 4: ĐẶT ĐƠN MOMO & THANH TOÁN MÔ PHỎNG TRỰC TUYẾN
* **Thời lượng:** ~ 45 giây.
* **URL:** `http://localhost:3000/checkout`
* **Thao tác:**
  1. Chọn sản phẩm bất kỳ -> Vào trang thanh toán.
  2. Chọn phương thức **"MOMO"** -> Bấm **Đặt hàng ngay**.
  3. Hệ thống tự động chuyển hướng sang giao diện **Mô phỏng Cổng thanh toán CSM** (đã điền mã MoMo thì sang trang của MoMo, trả bằng thẻ thử trong [hướng dẫn MoMo](huong-dan-momo-sandbox.md)).
  4. Bấm nút **"Xác nhận thanh toán mô phỏng"**.
* **Lời nói với thầy:** 
  > *"Cổng thanh toán sinh JWT token có hạn 10 phút mã hoá kèm orderId. Khi khách bấm xác nhận, hệ thống gọi API `simulate-success` chuyển đơn hàng sang `PAID` và tự động kích hoạt Bước 2 của Saga: `confirm-deduct` để trừ hàng thực tế khỏi kho."*
* **Kết quả mong đợi:** Sau 1.5 giây, trang tự động chuyển hướng về chi tiết đơn hàng với trạng thái `PAID` màu xanh lá.

---

### BƯỚC 5: LỊCH SỬ ĐƠN & KHÁCH TỰ HUỶ ĐƠN CHỜ THANH TOÁN (SAGA BÙ TRỪ)
* **Thời lượng:** ~ 45 giây.
* **URL:** `http://localhost:3000/orders`
* **Thao tác:**
  1. Vào danh sách đơn hàng cá nhân: thấy đầy đủ các đơn đã đặt.
  2. Đặt thêm một đơn **MOMO** nhưng không bấm xác nhận ở trang mô phỏng, quay lại `/orders` và mở đơn đó (trạng thái **Chờ thanh toán**).
  3. Bấm **"Huỷ đơn hàng này"** -> **"Đồng ý huỷ đơn"**.
* **Lời nói với thầy:** 
  > *"Theo thiết kế State Machine, khách tự huỷ được đơn đang chờ thanh toán (`PENDING`). Khi khách huỷ, hệ thống chạy giao dịch bù trừ `release-stock` để nhả hàng đang giữ. Đơn COD shop đã nhận (`CONFIRMED`) thì giao diện không cho khách tự huỷ; khi nhân viên huỷ, `return-stock` trả hàng về kho."*
* **Kết quả mong đợi:** Trạng thái đơn chuyển sang `CANCELLED`. Nút huỷ đơn biến mất (trạng thái kết thúc).

---

### BƯỚC 6: ĐĂNG NHẬP QUẢN LÝ Q1 -> KIỂM TRA KHOÁ CHI NHÁNH
*(Chuyển sang cửa sổ Trình duyệt ẩn danh Tab 2)*
* **Thời lượng:** ~ 1 phút.
* **URL:** `http://localhost:3000/admin/orders`
* **Tài khoản sử dụng:** `manager.q1@csm.vn` (mật khẩu trong `.env`)
* **Thao tác:**
  1. Đăng nhập thành công với vai trò Quản lý chi nhánh Bến Nghé Q1.
  2. Xem danh sách đơn hàng quản trị:
* **Chỉ cho thầy thấy:** 
  * Cột chi nhánh: **100% các đơn hiển thị đều có mã `br-01`**. Hoàn toàn không nhìn thấy bất kỳ đơn hàng nào của chi nhánh `br-02` (Q7).
  * Thử giao 1 đơn COD: chụp ảnh đóng gói để bắt đầu giao (`DELIVERING`), giao xong thu tiền rồi chụp ảnh và xác nhận đã giao (`SHIPPED`).
* **Lời nói với thầy:** 
  > *"Tại API Gateway và Order Controller, hệ thống tự động trích xuất `branch_id` từ JWT Claims của Quản lý và ép cứng câu truy vấn `WHERE branch_id = :userBranch`. Client không thể can thiệp URL để xem trộm đơn của chi nhánh khác."*

---

### BƯỚC 7: QUẢN TRỊ KHO (`/admin/inventory`) & NHẬP THÊM HÀNG
* **Thời lượng:** ~ 45 giây.
* **URL:** `http://localhost:3000/admin/inventory`
* **Thao tác:**
  1. Chỉ cho thầy thấy bảng tồn kho:
     * Hiển thị **100% tên sản phẩm thật** ("Trà Sữa Trân Châu CSM", "Cà Phê Sữa Đá Sài Gòn", ...), không có mã lỗi hay placeholder thô.
     * Hiển thị rõ: Số lượng tồn kho, Số lượng đang giữ (`reserved`), và Số lượng có thể bán (`available`).
  2. Quản lý chi nhánh chỉ xem được tồn kho. Đăng nhập **Admin** (công ty), bấm **"Nhập kho"** tại 1 sản phẩm -> Nhập thêm 20 cái -> Bấm Lưu.
* **Kết quả mong đợi:** Tồn kho tăng ngay lập tức và ghi nhận giao dịch nhập kho loại `IN` trong database.

---

### BƯỚC 8: TỔNG KẾT VỚI THẦY
* **Thời lượng:** ~ 30 giây.
* **Lời kết:**
  > *"Dạ thưa thầy, nhóm đã hoàn thành toàn diện:
  > 1. Kiến trúc Microservices gồm 8 dịch vụ độc lập kết nối qua API Gateway.
  > 2. Quản lý nhất quán dữ liệu phân tán bằng Saga Pattern (giữ kho, trừ kho, hoàn kho bù trừ).
  > 3. Phân quyền chặt chẽ theo chi nhánh vật lý và State Machine nghiêm ngặt cho vòng đời đơn hàng.
  > 4. Có unit test, test tích hợp chạy với MySQL thật và test giao diện tự động; kết quả mới nhất xem ở tab Actions trên GitHub."*

---

## 4. BẢNG PHƯƠNG ÁN DỰ PHÒNG NẾU GẶP SỰ CỐ KHI DEMO

| Sự cố phát sinh | Nguyên nhân có thể | Phương án xử lý ngay |
| :--- | :--- | :--- |
| Trình duyệt không tải được trang sản phẩm | Do cache trình duyệt cũ | Nhấn `Ctrl + F5` để xoá cache nạp lại bundle mới nhất. |
| Đăng nhập báo sai mật khẩu | Nhập nhầm ký tự hoa thường | Xem lại `SEED_*_PASSWORD` trong `.env`, chạy lại `npm run seed` nếu vừa đổi. |
| Đặt hàng báo lỗi không đủ tồn kho | Do đã mua hết sạch món đó | Chọn món khác hoặc đăng nhập Admin vào `/admin/inventory` bấm nút Nhập kho 50 cái. |
| Muốn reset làm mới dữ liệu demo ngay | Do đã tạo quá nhiều đơn thử nghiệm | Mở PowerShell chạy lệnh: `npm run seed:demo -- --reset -y && npm run seed:demo`. |

---

## 5. BỘ CÂU HỎI THƯỜNG GẶP CỦA GIẢNG VIÊN VÀ CÂU TRẢ LỜI CHUẨN XÁC

### Câu 1: Tại sao nhóm dùng Saga Pattern mà không dùng Distributed Transaction (2PC)?
* **Trả lời:** Giao thức 2PC (Two-Phase Commit) yêu cầu giữ khoá tài nguyên (Lock) xuyên suốt mạng phân tán, gây tắc nghẽn và giảm hiệu năng nghiêm trọng khi nhiều người cùng đặt hàng. Nhóm áp dụng mô hình **Saga kiểu Orchestration: order-service điều phối các bước qua REST**:
  - Bước 1: Giữ kho tạm thời (`reserve-stock`).
  - Bước 2: Lưu đơn `PENDING` cùng sự kiện trong một transaction, tạo link thanh toán nếu trả online.
  - Bước 3: Xác nhận trừ kho thật (`confirm-deduct`) hoặc kích hoạt giao dịch bù trừ hoàn kho (`release-stock`) nếu có lỗi/huỷ đơn.
* **File minh chứng:** [`apps/order-service/src/order.controller.ts`](../apps/order-service/src/order.controller.ts).

### Câu 2: Làm sao giải quyết vấn đề Race Condition khi 2 người cùng đặt 1 sản phẩm cuối cùng?
* **Trả lời:** Tại Inventory Service, nhóm sử dụng khoá bi quan cấp cơ sở dữ liệu: `lock: { mode: 'pessimistic_write' }` bên trong Database Transaction (`QueryRunner`). Transaction nào đến trước sẽ giữ kho và giảm tồn khả dụng, transaction thứ hai chờ khoá rồi nhận lỗi không đủ tồn kho. Test tích hợp `test/integration/inventory.int-spec.ts` cho 60 đơn cùng mua món còn 20 trên MySQL thật: đúng 20 đơn thành công.
* **File minh chứng:** [`apps/inventory-service/src/inventory.controller.ts`](../apps/inventory-service/src/inventory.controller.ts).

### Câu 3: Làm thế nào đảm bảo Quản lý chi nhánh không xem hoặc sửa được đơn của chi nhánh khác?
* **Trả lời:** Nhóm kiểm soát 2 lớp:
  1. Lớp xác thực tại API Gateway: Giải mã JWT token để lấy `role` và `branch_id`.
  2. Lớp nghiệp vụ tại Order Service: Nếu `role === 'BRANCH_MANAGER'`, câu lệnh TypeORM QueryBuilder tự động ép cứng điều kiện `qb.andWhere('order.branch_id = :userBranch', { userBranch: userBranchId })`, bỏ qua bất kỳ tham số lọc nào mà client truyền lên.
* **File minh chứng:** [`apps/order-service/src/order.controller.ts`](../apps/order-service/src/order.controller.ts).

### Câu 4: Cổng thanh toán mô phỏng được bảo mật như thế nào?
* **Trả lời:** Không thể can thiệp đổi trạng thái tuỳ tiện vì:
  1. Cờ mô phỏng `PAYMENT_SIMULATION` chỉ đọc từ biến môi trường máy chủ.
  2. Đường dẫn thanh toán chứa JWT token được ký bởi `PAYMENT_SIMULATION_SECRET`, mã hoá kèm `orderId` và chỉ có hiệu lực 10 phút.
  3. API `POST /payments/simulate-success` kiểm tra chữ ký token và xác thực token phải khớp chính xác với `orderId` trước khi chuyển trạng thái đơn.
* **File minh chứng:** [`apps/payment-service/src/payment.controller.ts`](../apps/payment-service/src/payment.controller.ts).

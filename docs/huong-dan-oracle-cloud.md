# Tạo VPS miễn phí trên Oracle Cloud (Always Free) cho CSM ☁️

Hướng dẫn này giúp bạn có một máy chủ **ARM Ampere A1 (2 OCPU, 12GB RAM, Ubuntu 24.04)** miễn phí vĩnh viễn trên Oracle Cloud. Có máy rồi thì làm tiếp từ **mục 2** của [huong-dan-deploy-vps.md](huong-dan-deploy-vps.md).

> ⏱️ Khoảng 20–30 phút. Image CSM trên GHCR đã build cho cả x86 (amd64) và ARM (arm64), nên chạy thẳng trên máy Ampere được.

---

## Bước 1. Đăng ký tài khoản 📝

1. Vào https://www.oracle.com/cloud/free/ → bấm **Start for free**.
2. Điền **Country/Territory: Vietnam**, họ tên, email → **Verify my email** → mở email, bấm link xác nhận.
3. Đặt mật khẩu, đặt **Cloud Account Name** (tên viết liền không dấu, ví dụ `csmtlcn`, ghi lại vì lúc đăng nhập cần).
4. Chọn **Home Region**. ⚠️ **Không đổi được về sau**, và máy free chỉ tạo được ở vùng này.
   - **Singapore** cho ping nhanh nhất từ Việt Nam, nhưng hay hết máy ARM.
   - Nếu muốn dễ tạo máy hơn, chọn **Japan Central (Osaka)**, **Japan East (Tokyo)** hoặc **South Korea Central (Seoul)**.
5. Điền địa chỉ, số điện thoại.
6. **Xác minh thẻ**: nhập thẻ Visa/Mastercard (thẻ ghi nợ quốc tế cũng được). Oracle giữ tạm khoảng 1 USD rồi hoàn lại, **không trừ tiền** khi bạn chỉ dùng tài nguyên Always Free.
7. Đồng ý điều khoản → **Start my free trial**. Đợi vài phút tới khi nhận email *"Your account is ready"*.

Đăng nhập: https://cloud.oracle.com → nhập Cloud Account Name → email + mật khẩu.

---

## Bước 2. Chuẩn bị SSH key trên máy Windows 🔑

Mở **PowerShell**:

```powershell
ssh-keygen -t ed25519 -C "csm-oracle"
# Enter 3 lần (đường dẫn mặc định, không đặt passphrase)
type $env:USERPROFILE\.ssh\id_ed25519.pub
```

Copy dòng bắt đầu bằng `ssh-ed25519 ...`. Dòng này dùng ở bước 3.

---

## Bước 3. Tạo máy ảo 🖥️

1. Menu ☰ (góc trái) → **Compute** → **Instances** → **Create instance**.
2. **Name**: `csm-server`.
3. **Placement**: để mặc định (AD-1). Nếu sau này báo hết máy thì quay lại đổi sang AD-2/AD-3.
4. **Image and shape** → bấm **Edit**:
   - **Change image** → chọn **Ubuntu** → **Canonical Ubuntu 24.04** (không chọn bản *Minimal*) → **Select image**.
   - **Change shape** → **Virtual machine** → **Ampere** → tick **VM.Standard.A1.Flex** → kéo **Number of OCPUs = 2**, **Amount of memory = 12 GB** → **Select shape**.
   - Phải thấy nhãn **"Always Free-eligible"** bên cạnh. Không thấy nhãn này là chọn sai loại máy.
5. **Networking**: để mặc định *Create new virtual cloud network* + *Create new public subnet*, và đảm bảo **Assign a public IPv4 address** đang bật.
6. **Add SSH keys** → chọn **Paste public keys** → dán dòng `ssh-ed25519 ...` ở bước 2.
7. **Boot volume**: tick *Specify a custom boot volume size* → **50 GB** (free tới 200GB tổng).
8. Bấm **Create**. Đợi trạng thái chuyển sang **Running** (1–2 phút).
9. Ở trang chi tiết máy, copy **Public IP address**, ví dụ `140.238.10.20`. Username mặc định là **`ubuntu`**.

### 😵 Gặp lỗi "Out of capacity for shape VM.Standard.A1.Flex"

Lỗi này rất hay gặp, không phải do bạn làm sai. Thử theo thứ tự:

1. Đổi **Availability Domain** (AD-1 → AD-2 → AD-3) rồi Create lại.
2. Giảm xuống **1 OCPU / 6 GB**. CSM vẫn chạy được, sau này có thể nâng lại khi máy đã tạo.
3. Thử lại vào lúc khác (sáng sớm hoặc đêm khuya thường dễ tạo hơn).
4. Nâng tài khoản lên **Pay As You Go** (xem Bước 6). Tài khoản trả phí được ưu tiên cấp máy hơn và vẫn **0 đồng** nếu chỉ dùng trong hạn mức Always Free.

---

## Bước 4. Mở cổng 80 và 443 🚪

Oracle chặn mọi cổng trừ 22. Phải mở ở **2 nơi**: Security List (trên web) và tường lửa trong máy. Phần trong máy thì script `setup-vps.sh` tự làm.

Trên web:

1. Trang chi tiết máy → mục **Primary VNIC** → bấm link **Subnet** (tên dạng `subnet-2026…`).
2. Tab **Security** (hoặc mục **Security Lists**) → bấm **Default Security List for vcn-…**.
3. Tab **Security rules** → **Add Ingress Rules**:
   - **Source CIDR**: `0.0.0.0/0`
   - **IP Protocol**: `TCP`
   - **Destination Port Range**: `80,443`
   - **Add Ingress Rules**.
4. (Tuỳ chọn, cho HTTP/3) thêm 1 rule nữa: `0.0.0.0/0`, **UDP**, cổng `443`.

---

## Bước 5. SSH vào máy và làm tiếp hướng dẫn deploy 🚀

```powershell
ssh ubuntu@140.238.10.20
```

Lần đầu gõ `yes` để tin máy. Vào được là xong phần Oracle 🎉

Giờ làm tiếp **từ mục 2** của [huong-dan-deploy-vps.md](huong-dan-deploy-vps.md), có vài điểm riêng cho Oracle:

- User `ubuntu` đã có quyền sudo, **bỏ qua** phần tạo user `csm`.
- `setup-vps.sh` tự nhận ra tường lửa iptables của Oracle và mở 80/443 (không bật UFW).
- Ở mục 7.2, secret `VPS_USER` = `ubuntu`.
- Tên miền: `make-env.sh` tự tạo dạng `140.238.10.20.sslip.io`.

Kiểm tra máy là ARM: `uname -m` phải ra `aarch64`.

---

## Bước 6. Tránh bị Oracle thu hồi máy (nên làm) 🛡️

Oracle có thể **thu hồi máy Always Free đang để rảnh**, tức là suốt 7 ngày mà CPU, mạng và RAM đều dùng dưới 20%. CSM lúc không ai vào thường rảnh như vậy. Cách chắc ăn nhất:

1. Menu ☰ → **Billing & Cost Management** → **Upgrade and Manage Payment** → **Upgrade to Pay As You Go**.
2. Máy Always Free vẫn **miễn phí** sau khi nâng cấp. Chỉ tốn tiền nếu bạn tự tạo thêm thứ vượt hạn mức free.
3. Để yên tâm, tạo **cảnh báo ngân sách**: ☰ → **Billing & Cost Management** → **Budgets** → **Create Budget**, số tiền `1` USD, gửi cảnh báo về email. Có phát sinh tiền là bạn biết ngay.

Nếu không muốn nâng cấp: chọn 2 OCPU / 12GB (không chọn 24GB) để mức dùng RAM cao hơn ngưỡng 20%.

---

## Câu hỏi hay gặp ❓

| Hỏi | Đáp |
|---|---|
| Có bị trừ tiền không? | Không, nếu chỉ dùng tài nguyên có nhãn *Always Free-eligible*. Sau 30 ngày dùng thử, tài khoản tự về chế độ free, máy vẫn chạy. |
| Đổi IP được không? | IP công khai đi theo máy, **xoá máy là mất IP**. Đừng xoá máy sau khi đã gửi link cho thầy. |
| SSH báo `Permission denied (publickey)` | Sai user (phải là `ubuntu`) hoặc dán nhầm key. Có thể thêm key mới ở mục *Console connection* của máy. |
| Mở web không vào được | Kiểm tra lại Bước 4 (Security List) và `sudo iptables -L INPUT -n` phải có dòng ACCEPT cho 80, 443. |

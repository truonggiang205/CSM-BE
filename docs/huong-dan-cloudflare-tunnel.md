# Demo CSM bằng link HTTPS công khai miễn phí (Cloudflare Tunnel) 🌐

Cách này **không cần VPS, không cần thẻ, không cần tài khoản Cloudflare, không cần mở port modem**. Toàn bộ hệ thống chạy bằng Docker ngay trên máy của bạn, còn Cloudflare cấp cho bạn một link dạng:

```
https://ten-ngau-nhien-abc.trycloudflare.com
```

Ai có link đều mở được web: thầy cô, bạn bè, điện thoại 4G…

> ⚠️ Máy bạn **phải đang bật và Docker đang chạy** thì link mới vào được. Mỗi lần tunnel khởi động lại thì **link sẽ đổi**. Cách này hợp để demo, bảo vệ và chụp minh chứng. Muốn có link chạy 24/7 thì xem [huong-dan-deploy-vps.md](huong-dan-deploy-vps.md).

---

## 0. Hoạt động thế nào? 🤔

```
Người xem ──HTTPS──▶ Cloudflare ──đường hầm mã hoá──▶ cloudflared (container trên máy bạn)
                                                          └─▶ frontend (nginx :80)
                                                                ├── /api/*, /uploads/* ─▶ api-gateway ─▶ 7 service + MySQL + RabbitMQ
                                                                └── còn lại ─▶ React build
```

- Container `cloudflared` **chủ động kết nối ra** Cloudflare, nên không cần mở port hay biết IP nhà mạng.
- Frontend được build với `VITE_API_URL=/api/v1`, và nginx của FE chuyển `/api` + `/uploads` sang gateway. Vì vậy chỉ cần **một link duy nhất** là chạy đủ web, API và ảnh, không bị lỗi CORS.

File liên quan: `docker-compose.tunnel.yml`, `scripts/deploy/tunnel.ps1` (CSM-BE) và `nginx.conf` (CSM-FE).

---

## 1. Chuẩn bị (làm 1 lần) ✅

Bạn đang chạy được CSM bằng Docker theo `khoi-dong-CSM.txt` là đủ điều kiện:

- **Docker Desktop** đã cài và đang chạy (biểu tượng cá voi ở khay hệ thống có màu xanh).
- Hai repo nằm cạnh nhau: `E:\TLCN\CSM-BE` (nhánh `dev`) và `E:\TLCN\CSM-FE` (nhánh `UI`).
- `E:\TLCN\CSM-BE\.env` đã có (nếu chưa thì chạy `npm run env:init`).

Lấy code mới nhất:

```powershell
cd E:\TLCN\CSM-FE ; git checkout UI ; git pull
cd E:\TLCN\CSM-BE ; git checkout dev ; git pull
```

Nếu PowerShell chặn chạy script (lỗi *running scripts is disabled*), chạy 1 lần lệnh sau:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

---

## 2. Bật web + lấy link công khai ▶️

```powershell
cd E:\TLCN\CSM-BE
.\scripts\deploy\tunnel.ps1
```

Lần đầu script build lại toàn bộ, mất khoảng 5–10 phút. Xong sẽ hiện:

```
============================================================
  Link demo công khai (đã copy vào clipboard):
  https://ten-ngau-nhien-abc.trycloudflare.com
  Trên máy này vẫn mở được: http://localhost:3000
============================================================
```

🎉 Dán link vào trình duyệt, hoặc gửi qua Zalo để mở bằng điện thoại thử. Lần đầu mở có thể mất 10–30 giây.

**Dữ liệu demo:** nếu DB còn trống (lần đầu, hoặc sau `docker compose down -v`) thì chạy seed:

```powershell
npm run seed
```

Tài khoản demo vẫn như cũ (`admin@csm.vn` / mật khẩu `SEED_ADMIN_PASSWORD` trong `.env`).

---

## 3. Các lệnh hay dùng 🛠️

| Việc | Lệnh (trong `E:\TLCN\CSM-BE`) |
|---|---|
| Bật lại nhanh, không build | `.\scripts\deploy\tunnel.ps1 -NoBuild` |
| Xem lại link đang chạy | `.\scripts\deploy\tunnel.ps1 -Url` |
| Tắt link công khai (web vẫn chạy ở localhost) | `.\scripts\deploy\tunnel.ps1 -Stop` |
| Tắt hết | `docker compose -f docker-compose.yml -f docker-compose.tunnel.yml down` (**không** thêm `-v` để giữ dữ liệu) |
| Xem trạng thái | `docker compose -f docker-compose.yml -f docker-compose.tunnel.yml ps` |
| Xem log tunnel | `docker logs csm-cloudflared` |

Có code mới (sau khi `git pull`) thì chạy lại `.\scripts\deploy\tunnel.ps1` (có build).

---

## 4. Checklist trước buổi demo / bảo vệ 📋

1. Cắm sạc, tắt chế độ **Sleep** của Windows (*Settings → System → Power → Screen and sleep → Never*).
2. Mở Docker Desktop, đợi màu xanh.
3. Chạy `.\scripts\deploy\tunnel.ps1 -NoBuild`, lấy link mới.
4. Mở thử link bằng **điện thoại 4G** (để chắc người ngoài vào được), đăng nhập admin, đặt thử 1 đơn.
5. Gửi link cho thầy cô hoặc dán vào slide.

---

## 5. Minh chứng cho mục "Pipeline CI/CD + lịch sử chạy + link deploy" 📸

- **CI**: tab *Actions* của CSM-BE / CSM-FE, workflow **CI Backend / CI Frontend** (ESLint, test, build, Gitleaks) chạy ở mỗi PR và push.
- **CD**: workflow **CD Backend / CD Frontend** build Docker image cho cả x86 và ARM ở mỗi PR. Khi merge vào `main`, workflow đẩy image lên GitHub Container Registry (tab *Packages*).
- **Deploy**: chụp màn hình script `tunnel.ps1` in ra link + trang web mở bằng link `trycloudflare.com` (nên chụp cả trên điện thoại).

---

## 6. Gặp lỗi thì sao? 🆘

| Hiện tượng | Cách xử lý |
|---|---|
| `error during connect` / `docker: command not found` | Docker Desktop chưa bật. Mở Docker Desktop, đợi xanh rồi chạy lại. |
| Script báo *Chưa lấy được link sau 2 phút* | Xem `docker logs csm-cloudflared`. Thường do mạng chặn Cloudflare (wifi trường/công ty); đổi sang mạng nhà hoặc phát 4G. |
| Link mở ra lỗi **502 / 1033** | Web chưa khởi động xong (chờ 1–2 phút), hoặc tunnel đã khởi động lại nên link cũ hết hạn: chạy `.\scripts\deploy\tunnel.ps1 -Url` lấy link mới. |
| Trang web trắng, ảnh không hiện | FE còn bản build cũ: chạy `.\scripts\deploy\tunnel.ps1` (có build). |
| Bấm thanh toán MoMo/VNPay bị dẫn về `localhost` | Bạn đã chạy `docker compose up` thường sau khi bật tunnel: chạy lại script để cập nhật link. |
| Đăng ký không thấy mã OTP | `.env` để `NODE_ENV="development"` và `SMTP_*` trống thì mã hiện ngay trên trang; điền SMTP Gmail nếu muốn gửi email thật. |

---

## 7. Muốn link cố định không đổi? (tuỳ chọn)

Quick Tunnel luôn cho link ngẫu nhiên. Muốn link cố định như `csm.tenmien.com` thì cần **một tên miền** đưa vào Cloudflare (tài khoản Cloudflare miễn phí, tên miền thì phải mua, loại rẻ khoảng vài chục nghìn/năm). Khi đó tạo *Named Tunnel* trong Cloudflare Zero Trust và thay lệnh của container `cloudflared` bằng `tunnel run --token <TOKEN>`. Để demo thì link ngẫu nhiên là đủ.

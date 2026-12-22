import { INestApplication } from '@nestjs/common';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';

const minutes = (n: number) => n * 60_000;

function limitFromEnv(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/**
 * Header bảo mật và giới hạn tần suất theo địa chỉ IP.
 * Mức mặc định đủ rộng cho nhiều khách dùng chung một mạng (cửa hàng, lớp học); đổi bằng biến RATE_LIMIT_*.
 */
export function setupSecurity(app: INestApplication) {
  const server = app.getHttpAdapter().getInstance();
  server.disable('x-powered-by');
  // Gateway đứng sau proxy trong mạng nội bộ (Caddy hoặc nginx): lấy IP khách từ X-Forwarded-For do proxy đó ghi
  server.set('trust proxy', 'loopback, linklocal, uniquelocal');

  app.use(
    helmet({
      // CSP của giao diện nằm ở nginx (CSM-FE); trang mô phỏng thanh toán và Swagger dùng script nội tuyến
      contentSecurityPolicy: false,
      // Ảnh /uploads được giao diện ở cổng khác tải khi chạy local
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  if (process.env.RATE_LIMIT_ENABLED === 'false') return;

  const limiter = (windowMs: number, limit: number, message: string) =>
    rateLimit({
      windowMs,
      limit,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      message: { statusCode: 429, message },
    });

  // Gửi email OTP: tránh bị lợi dụng để gửi thư hàng loạt
  app.use(
    ['/api/v1/auth/register/send-otp', '/api/v1/auth/forgot-password'],
    limiter(minutes(10), limitFromEnv('RATE_LIMIT_OTP', 20), 'Bạn yêu cầu mã quá nhiều lần, vui lòng thử lại sau 10 phút'),
  );
  // Đăng nhập và nhập mã: chống dò mật khẩu trên nhiều tài khoản (mỗi tài khoản đã có khoá tạm riêng)
  app.use(
    ['/api/v1/auth/login', '/api/v1/auth/reset-password', '/api/v1/auth/register'],
    limiter(minutes(1), limitFromEnv('RATE_LIMIT_AUTH', 30), 'Bạn thao tác quá nhanh, vui lòng thử lại sau 1 phút'),
  );
  app.use(
    '/api/v1',
    limiter(minutes(1), limitFromEnv('RATE_LIMIT_GLOBAL', 1000), 'Quá nhiều yêu cầu, vui lòng thử lại sau 1 phút'),
  );
}

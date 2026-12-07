import { NestFactory } from '@nestjs/core';
import * as mysql from 'mysql2/promise';
import { AppModule } from './app.module';
import { trustGatewayIdentityHeaders } from '@csm/config';

/**
 * Tự tạo database csm_notification nếu chưa có: volume MySQL cũ (tạo trước khi có init.sql mới)
 * vẫn chạy được mà không phải tạo tay.
 */
async function ensureDatabase() {
  const dbUrl = process.env.NOTIFICATION_DB_URL;
  if (!dbUrl) return; // AppModule sẽ fail-fast và báo tên biến NOTIFICATION_DB_URL
  try {
    const parsed = new URL(dbUrl);
    const dbName = parsed.pathname.replace(/^\//, '') || 'csm_notification';
    if (!/^[A-Za-z0-9_]+$/.test(dbName)) return;
    const connection = await mysql.createConnection({
      host: parsed.hostname || 'localhost',
      port: parseInt(parsed.port || '3306', 10),
      user: decodeURIComponent(parsed.username || 'root'),
      password: decodeURIComponent(parsed.password || ''),
      ssl: dbUrl.includes('ssl-mode=REQUIRED') ? { rejectUnauthorized: false } : undefined,
    });
    await connection.query(
      `CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
    await connection.end();
  } catch (err: any) {
    console.warn('⚠️ Không tự tạo được database cho notification-service:', err?.message || err);
  }
}

async function bootstrap() {
  await ensureDatabase();
  const app = await NestFactory.create(AppModule);
  // Chỉ tin header danh tính x-user-* khi request đến từ API Gateway / service nội bộ
  app.use(trustGatewayIdentityHeaders());
  app.enableShutdownHooks();
  const PORT = process.env.NOTIFICATION_PORT || process.env.PORT || 3006;
  await app.listen(PORT);
  console.log(`Notification Service is running on: http://localhost:${PORT}`);
}
bootstrap();

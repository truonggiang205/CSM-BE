import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ensureDatabase, trustGatewayIdentityHeaders } from '@csm/config';

async function bootstrap() {
  await ensureDatabase(process.env.PAYMENT_DB_URL);
  const app = await NestFactory.create(AppModule);
  // Chỉ tin header danh tính x-user-* khi request đến từ API Gateway / service nội bộ
  app.use(trustGatewayIdentityHeaders());
  app.enableShutdownHooks();
  const port = process.env.PAYMENT_PORT || 3005;
  await app.listen(port);
  console.log(`Payment Service is running on: http://localhost:${port}`);
}
bootstrap();

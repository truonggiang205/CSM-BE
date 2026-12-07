import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { trustGatewayIdentityHeaders } from '@csm/config';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // Chỉ tin header danh tính x-user-* khi request đến từ API Gateway / service nội bộ
  app.use(trustGatewayIdentityHeaders());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  // Đóng kết nối RabbitMQ gọn gàng khi container dừng
  app.enableShutdownHooks();
  const PORT = process.env.ORDER_PORT || 3004;
  await app.listen(PORT);
  console.log(`🛒 Order Service đang chạy tại port: ${PORT}`);
}
bootstrap();

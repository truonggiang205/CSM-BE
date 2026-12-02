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
  const PORT = process.env.INVENTORY_PORT || 3003;
  await app.listen(PORT);
  console.log(`📊 Inventory Service đang chạy tại port: ${PORT}`);
}
bootstrap();


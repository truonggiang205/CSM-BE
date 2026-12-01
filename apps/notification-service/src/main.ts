import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { trustGatewayIdentityHeaders } from '@csm/config';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // Chỉ tin header danh tính x-user-* khi request đến từ API Gateway / service nội bộ
  app.use(trustGatewayIdentityHeaders());
  const PORT = process.env.NOTIFICATION_PORT || process.env.PORT || 3006;
  await app.listen(PORT);
  console.log(`Notification Service is running on: http://localhost:${PORT}`);
}
bootstrap();

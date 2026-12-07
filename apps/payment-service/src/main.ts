import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { trustGatewayIdentityHeaders } from '@csm/config';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // Chỉ tin header danh tính x-user-* khi request đến từ API Gateway / service nội bộ
  app.use(trustGatewayIdentityHeaders());
  const port = process.env.PAYMENT_PORT || 3005;
  await app.listen(port);
  console.log(`Payment Service is running on: http://localhost:${port}`);
}
bootstrap();

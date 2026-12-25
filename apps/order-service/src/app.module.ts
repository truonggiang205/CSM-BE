import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { createEnvValidator } from '@csm/config';
import { OrderController } from './order.controller';
import { ProofFileController } from './proof-file.controller';
import { Order } from './entities/order.entity';
import { OrderItem } from './entities/order-item.entity';
import { OrderActivity } from './entities/order-activity.entity';
import { OrderReview } from './entities/order-review.entity';
import { ProductReview } from './entities/product-review.entity';
import { ReviewController } from './reviews/review.controller';
import { ReviewService } from './reviews/review.service';
import { JwtModule } from '@nestjs/jwt';
import { StoreSetting } from './entities/store-setting.entity';
import { StoreSettingsService } from './settings/store-settings.service';
import { StoreSettingsController } from './settings/store-settings.controller';
import { OutboxEvent } from './entities/outbox-event.entity';
import { CashRemittance } from './entities/cash-remittance.entity';
import { CashController } from './cash/cash.controller';
import { CashService } from './cash/cash.service';
import { OrderEventsService } from './messaging/order-events.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../../.env', '.env'],
      validate: createEnvValidator({
        serviceName: 'order-service',
        requiredDbUrl: 'ORDER_DB_URL',
        requiredSecrets: ['JWT_SECRET', 'INTERNAL_SECRET'],
      }),
    }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        type: 'mysql',
        url: configService.getOrThrow<string>('ORDER_DB_URL'),
        entities: [Order, OrderItem, OrderActivity, OrderReview, ProductReview, StoreSetting, OutboxEvent, CashRemittance],
        synchronize:
          configService.get<string>('NODE_ENV') === 'development' ||
          configService.get<string>('DB_SYNC') === 'true',
        migrations: [__dirname + '/migrations/*{.ts,.js}'],
        migrationsRun: configService.get<string>('DB_SYNC') === 'false',
        ssl: configService.get<string>('ORDER_DB_URL')?.includes('ssl-mode=REQUIRED')
          ? { rejectUnauthorized: false }
          : false,
      }),

      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([Order, OrderItem, OrderActivity, OrderReview, ProductReview, StoreSetting, OutboxEvent, CashRemittance]),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        secret: configService.getOrThrow<string>('JWT_SECRET'),
      }),
      inject: [ConfigService],
    }),
  ],
  controllers: [CashController, ReviewController, OrderController, StoreSettingsController, ProofFileController],
  providers: [StoreSettingsService, OrderEventsService, CashService, ReviewService],
})
export class AppModule {}

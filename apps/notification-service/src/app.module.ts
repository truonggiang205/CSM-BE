import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { createEnvValidator } from '@csm/config';
import { NotificationController } from './notification.controller';
import { NotificationService } from './notification.service';
import { OrderEventsConsumer } from './messaging/order-events.consumer';
import { OrderEmailService } from './email/order-email.service';
import { Notification } from './entities/notification.entity';
import { NewsletterSubscriber } from './entities/newsletter-subscriber.entity';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../../.env', '.env'],
      validate: createEnvValidator({
        serviceName: 'notification-service',
        requiredDbUrl: 'NOTIFICATION_DB_URL',
      }),
    }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        type: 'mysql',
        url: configService.getOrThrow<string>('NOTIFICATION_DB_URL'),
        entities: [Notification, NewsletterSubscriber],
        // Bảng được tạo bằng migration, không dùng synchronize (trừ khi bật DB_SYNC=true khi dev)
        synchronize: configService.get<string>('DB_SYNC') === 'true',
        migrations: [__dirname + '/migrations/*{.ts,.js}'],
        migrationsRun: configService.get<string>('DB_SYNC') !== 'true',
        ssl: configService.get<string>('NOTIFICATION_DB_URL')?.includes('ssl-mode=REQUIRED')
          ? { rejectUnauthorized: false }
          : false,
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([Notification, NewsletterSubscriber]),
  ],
  controllers: [NotificationController],
  providers: [OrderEmailService, NotificationService, OrderEventsConsumer],
})
export class AppModule {}

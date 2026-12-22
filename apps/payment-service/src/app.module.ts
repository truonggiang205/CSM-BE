import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { createEnvValidator } from '@csm/config';
import { Payment } from './entities/payment.entity';
import { PaymentLedgerService } from './payment-ledger.service';
import { PaymentController } from './payment.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../../.env', '.env'],
      validate: createEnvValidator({
        serviceName: 'payment-service',
        requiredDbUrl: 'PAYMENT_DB_URL',
        requiredSecrets: ['JWT_SECRET', 'INTERNAL_SECRET'],
        conditionalSecrets: [
          {
            key: 'PAYMENT_SIMULATION_SECRET',
            reason: 'PAYMENT_SIMULATION=true',
            when: (cfg) => cfg.PAYMENT_SIMULATION === 'true',
          },
        ],
      }),
    }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        type: 'mysql',
        url: configService.getOrThrow<string>('PAYMENT_DB_URL'),
        entities: [Payment],
        // Bảng được tạo bằng migration, không dùng synchronize (trừ khi bật DB_SYNC=true khi dev)
        synchronize: configService.get<string>('DB_SYNC') === 'true',
        migrations: [__dirname + '/migrations/*{.ts,.js}'],
        migrationsRun: configService.get<string>('DB_SYNC') !== 'true',
        ssl: configService.get<string>('PAYMENT_DB_URL')?.includes('ssl-mode=REQUIRED')
          ? { rejectUnauthorized: false }
          : false,
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([Payment]),
  ],
  controllers: [PaymentController],
  providers: [PaymentLedgerService],
})
export class AppModule {}

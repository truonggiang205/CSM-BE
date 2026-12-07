import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, LessThan, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import {
  EVENTS_EXCHANGE,
  EVENT_TYPES,
  assertEventsExchange,
  connectRabbit,
  getRabbitConfig,
} from '@csm/config';
import { Order, OrderStatus } from '../entities/order.entity';
import { OutboxEvent, OutboxStatus } from '../entities/outbox-event.entity';

export type OrderEventType = (typeof EVENT_TYPES)[keyof typeof EVENT_TYPES];

/** Dữ liệu sự kiện đơn hàng gửi cho các service khác (chỉ thông tin cần thiết, không có dữ liệu thanh toán) */
export function buildOrderEventPayload(order: Order, extra: { oldStatus?: OrderStatus | null } = {}) {
  return {
    orderId: order.id,
    userId: order.user_id,
    branchId: order.branch_id,
    status: order.status,
    oldStatus: extra.oldStatus ?? null,
    totalAmount: Number(order.total_amount) || 0,
    paymentMethod: order.payment_method || 'COD',
    occurredAt: new Date().toISOString(),
  };
}

function toPositiveInt(value: unknown, fallback: number) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

const SENT_RETENTION_DAYS = 7;
const BATCH_SIZE = 50;

/**
 * Phát sự kiện đơn hàng theo mẫu Transactional Outbox:
 *  1. Ghi sự kiện vào bảng `outbox_events` cùng transaction với thay đổi đơn hàng.
 *  2. Relay đọc các dòng PENDING theo thứ tự và publish sang exchange `csm.events` (confirm channel,
 *     message persistent). Chỉ khi broker xác nhận (ack) mới đánh dấu SENT.
 *  3. RabbitMQ chưa sẵn sàng / mất kết nối -> sự kiện vẫn nằm trong DB, relay gửi lại khi kết nối lại.
 * Có thể gửi trùng (crash giữa lúc broker ack và lúc đánh dấu SENT) -> consumer chống trùng bằng messageId.
 */
@Injectable()
export class OrderEventsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('OrderEvents');
  private connection: any = null;
  private channel: any = null;
  private relayTimer?: NodeJS.Timeout;
  private flushing = false;
  private flushAgain = false;
  private lastCleanupAt = 0;

  constructor(
    @InjectRepository(OutboxEvent)
    private readonly outboxRepository: Repository<OutboxEvent>,
    private readonly dataSource: DataSource,
  ) {}

  async onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    const config = getRabbitConfig();
    if (!config.url) {
      this.logger.warn(
        'Chưa cấu hình RABBITMQ_URL: sự kiện đơn hàng vẫn được lưu vào outbox_events và sẽ gửi khi có RabbitMQ',
      );
      return;
    }
    this.connection = await connectRabbit({
      url: config.url,
      name: 'order-service',
      logger: this.logger,
      setup: async (model) => {
        const channel = await model.createConfirmChannel();
        channel.on('error', (err: any) => this.logger.warn(`Channel lỗi: ${err?.message || err}`));
        channel.on('close', () => {
          if (this.channel === channel) this.channel = null;
        });
        await assertEventsExchange(channel);
        this.channel = channel;
        // Vừa (re)connect: đẩy ngay các sự kiện còn tồn trong outbox
        this.triggerFlush();
      },
    });

    const intervalMs = toPositiveInt(process.env.OUTBOX_RELAY_INTERVAL_MS, 5000);
    this.relayTimer = setInterval(() => this.triggerFlush(), intervalMs);
    this.relayTimer.unref?.();
  }

  async onModuleDestroy() {
    if (this.relayTimer) clearInterval(this.relayTimer);
    try {
      await this.connection?.close();
    } catch {
      // đang tắt service, bỏ qua
    }
  }

  isConnected() {
    return Boolean(this.channel);
  }

  async countPending() {
    return this.outboxRepository.count({ where: { status: OutboxStatus.PENDING } });
  }

  private buildEvent(eventType: OrderEventType, order: Order, payload: Record<string, any>) {
    return this.outboxRepository.create({
      id: randomUUID(),
      event_type: eventType,
      aggregate_id: order.id,
      payload,
      status: OutboxStatus.PENDING,
      attempts: 0,
    });
  }

  /** Lưu đơn hàng + sự kiện trong CÙNG một transaction (hoặc cả hai, hoặc không gì cả) */
  async saveOrderWithEvent(order: Order, eventType: OrderEventType, extra: { oldStatus?: OrderStatus | null } = {}) {
    const saved = await this.dataSource.transaction(async (manager) => {
      const savedOrder = await manager.save(Order, order);
      await manager.save(OutboxEvent, this.buildEvent(eventType, savedOrder, buildOrderEventPayload(savedOrder, extra)));
      return savedOrder;
    });
    this.triggerFlush();
    return saved;
  }

  /** Ghi sự kiện cho đơn đã lưu sẵn (vd. đơn vừa tạo xong Saga). Lỗi chỉ ghi log, không làm hỏng luồng chính. */
  async recordOrderEvent(order: Order, eventType: OrderEventType) {
    try {
      await this.outboxRepository.save(this.buildEvent(eventType, order, buildOrderEventPayload(order)));
      this.triggerFlush();
    } catch (err: any) {
      this.logger.error(`Không ghi được sự kiện ${eventType} cho đơn ${order.id}: ${err?.message || err}`);
    }
  }

  /** Gộp các lần gọi dồn dập thành một vòng flush, không chạy song song */
  triggerFlush() {
    if (this.flushing) {
      this.flushAgain = true;
      return;
    }
    this.flushOutbox().catch((err) => this.logger.warn(`Relay outbox lỗi: ${err?.message || err}`));
  }

  /** Đẩy các sự kiện PENDING sang RabbitMQ theo đúng thứ tự tạo. Trả về số sự kiện đã gửi. */
  async flushOutbox(): Promise<number> {
    if (this.flushing) return 0;
    this.flushing = true;
    let sent = 0;
    try {
      do {
        this.flushAgain = false;
        const channel = this.channel;
        if (!channel) break;
        const batch = await this.outboxRepository.find({
          where: { status: OutboxStatus.PENDING },
          order: { created_at: 'ASC' },
          take: BATCH_SIZE,
        });
        for (const event of batch) {
          try {
            await this.publish(channel, event);
          } catch (err: any) {
            // Dừng cả lượt để giữ thứ tự sự kiện; lượt sau thử lại
            await this.outboxRepository.update(event.id, {
              attempts: (event.attempts || 0) + 1,
              last_error: String(err?.message || err).slice(0, 500),
            });
            this.flushAgain = false;
            return sent;
          }
          await this.outboxRepository.update(event.id, {
            status: OutboxStatus.SENT,
            sent_at: new Date(),
            attempts: (event.attempts || 0) + 1,
            last_error: null,
          });
          sent++;
        }
        if (batch.length === BATCH_SIZE) this.flushAgain = true;
      } while (this.flushAgain);
      await this.cleanupSentEvents();
      return sent;
    } finally {
      this.flushing = false;
    }
  }

  private publish(channel: any, event: OutboxEvent): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        channel.publish(
          EVENTS_EXCHANGE,
          event.event_type,
          Buffer.from(JSON.stringify(event.payload)),
          {
            persistent: true,
            messageId: event.id,
            type: event.event_type,
            contentType: 'application/json',
            timestamp: Math.floor(new Date(event.created_at || Date.now()).getTime() / 1000),
            appId: 'order-service',
          },
          (err: any) => (err ? reject(err) : resolve()),
        );
      } catch (err) {
        reject(err);
      }
    });
  }

  /** Dọn sự kiện đã gửi quá 7 ngày cho bảng outbox gọn nhẹ (tối đa 1 lần / giờ) */
  private async cleanupSentEvents() {
    const now = Date.now();
    if (now - this.lastCleanupAt < 60 * 60 * 1000) return;
    this.lastCleanupAt = now;
    const cutoff = new Date(now - SENT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    await this.outboxRepository.delete({ status: OutboxStatus.SENT, sent_at: LessThan(cutoff) });
  }
}

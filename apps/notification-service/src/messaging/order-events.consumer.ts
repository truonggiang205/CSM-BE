import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createHash } from 'crypto';
import {
  NOTIFICATION_DLQ,
  NOTIFICATION_QUEUE,
  NOTIFICATION_RETRY_QUEUE,
  RETRY_COUNT_HEADER,
  assertNotificationTopology,
  connectRabbit,
  getRabbitConfig,
} from '@csm/config';
import { NotificationService, PermanentEventError } from '../notification.service';

/** Kết quả xử lý một message, để log / test */
export type ConsumeOutcome = 'ack' | 'retry' | 'dead-letter';

/**
 * Consumer RabbitMQ của notification-service: nhận sự kiện `order.*` từ exchange `csm.events`.
 *  - ack thủ công, chỉ ack sau khi đã lưu thông báo vào MySQL (at-least-once).
 *  - Lỗi tạm thời (DB chập chờn...) -> chuyển sang queue retry (message hết hạn sau RABBITMQ_RETRY_DELAY_MS
 *    thì quay lại queue chính), tối đa N lần.
 *  - Lỗi vĩnh viễn (JSON hỏng, thiếu dữ liệu) hoặc quá số lần retry -> chuyển sang DLQ.
 *  - Idempotent nhờ cột notifications.event_id UNIQUE (= messageId của sự kiện).
 */
@Injectable()
export class OrderEventsConsumer implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('OrderEventsConsumer');
  private readonly config = getRabbitConfig();
  private connection: any = null;
  private channel: any = null;

  constructor(private readonly notificationService: NotificationService) {}

  async onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    if (!this.config.url) {
      this.logger.warn('Chưa cấu hình RABBITMQ_URL: notification-service không nhận được sự kiện đơn hàng');
      return;
    }
    this.connection = await connectRabbit({
      url: this.config.url,
      name: 'notification-service',
      logger: this.logger,
      setup: async (model) => {
        const channel = await model.createConfirmChannel();
        channel.on('error', (err: any) => this.logger.warn(`Channel lỗi: ${err?.message || err}`));
        channel.on('close', () => {
          if (this.channel === channel) this.channel = null;
        });
        await assertNotificationTopology(channel);
        await channel.prefetch(this.config.prefetch);
        await channel.consume(NOTIFICATION_QUEUE, (msg: any) => {
          if (!msg) return; // consumer bị broker huỷ, recovery sẽ đăng ký lại
          this.handleMessage(channel, msg).catch((err) =>
            this.logger.error(`Không xử lý được message: ${err?.message || err}`),
          );
        });
        this.channel = channel;
        this.logger.log(`Đang lắng nghe queue ${NOTIFICATION_QUEUE} (prefetch ${this.config.prefetch})`);
      },
    });
  }

  async onModuleDestroy() {
    try {
      await this.connection?.close();
    } catch {
      // đang tắt service, bỏ qua
    }
  }

  isConnected() {
    return Boolean(this.channel);
  }

  async handleMessage(channel: any, msg: any): Promise<ConsumeOutcome> {
    const props = msg.properties || {};
    const headers = props.headers || {};
    const retryCount = Number(headers[RETRY_COUNT_HEADER]) || 0;
    const eventType: string = props.type || msg.fields?.routingKey || 'unknown';
    // Không có messageId (message gửi tay từ UI quản trị...) -> lấy hash nội dung làm khoá chống trùng
    const eventId: string =
      props.messageId || `sha1:${createHash('sha1').update(msg.content).digest('hex').slice(0, 59)}`;

    let payload: any;
    try {
      payload = JSON.parse(msg.content.toString('utf8'));
    } catch {
      return this.deadLetter(channel, msg, 'Nội dung không phải JSON hợp lệ');
    }

    try {
      await this.notificationService.handleOrderEvent(eventId, eventType, payload);
      channel.ack(msg);
      return 'ack';
    } catch (err: any) {
      const reason = String(err?.message || err).slice(0, 200);
      if (err instanceof PermanentEventError) {
        return this.deadLetter(channel, msg, reason);
      }
      if (retryCount + 1 > this.config.maxRetries) {
        return this.deadLetter(channel, msg, `Quá ${this.config.maxRetries} lần thử lại: ${reason}`);
      }
      await this.republish(
        channel,
        NOTIFICATION_RETRY_QUEUE,
        msg,
        { [RETRY_COUNT_HEADER]: retryCount + 1, 'x-csm-last-error': reason },
        // Chờ RABBITMQ_RETRY_DELAY_MS rồi broker tự trả message về queue chính
        String(this.config.retryDelayMs),
      );
      channel.ack(msg);
      this.logger.warn(
        `Sự kiện ${eventId} lỗi (${reason}), thử lại lần ${retryCount + 1}/${this.config.maxRetries} sau ${this.config.retryDelayMs}ms`,
      );
      return 'retry';
    }
  }

  private async deadLetter(channel: any, msg: any, reason: string): Promise<ConsumeOutcome> {
    await this.republish(channel, NOTIFICATION_DLQ, msg, { 'x-csm-dead-reason': reason });
    channel.ack(msg);
    this.logger.error(`Chuyển message ${msg.properties?.messageId || ''} vào ${NOTIFICATION_DLQ}: ${reason}`);
    return 'dead-letter';
  }

  /** Gửi bản sao message sang queue khác và CHỜ broker xác nhận rồi mới ack bản gốc (không mất message) */
  private republish(
    channel: any,
    queue: string,
    msg: any,
    extraHeaders: Record<string, unknown>,
    expiration?: string,
  ) {
    const props = msg.properties || {};
    return new Promise<void>((resolve, reject) => {
      channel.sendToQueue(
        queue,
        msg.content,
        {
          persistent: true,
          messageId: props.messageId,
          type: props.type || msg.fields?.routingKey,
          contentType: props.contentType || 'application/json',
          timestamp: props.timestamp,
          appId: props.appId,
          headers: { ...(props.headers || {}), ...extraHeaders },
          ...(expiration ? { expiration } : {}),
        },
        (err: any) => (err ? reject(err) : resolve()),
      );
    });
  }
}

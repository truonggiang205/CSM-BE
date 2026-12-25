import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { EVENT_TYPES } from '@csm/config';
import { EmailStatus, Notification } from './entities/notification.entity';
import { NewsletterSubscriber } from './entities/newsletter-subscriber.entity';
import { OrderEmailService } from './email/order-email.service';

/** Lỗi không thể xử lý dù thử lại bao nhiêu lần (dữ liệu sai) -> đưa thẳng vào DLQ */
export class PermanentEventError extends Error {}

export interface OrderEventPayload {
  orderId: string;
  userId: string;
  branchId?: string;
  status: string;
  oldStatus?: string | null;
  totalAmount?: number;
  paymentMethod?: string;
  paidAt?: string | null;
  /** Lý do lần giao không thành công vừa báo */
  deliveryFailureReason?: string | null;
  occurredAt?: string;
}

export type HandleResult = 'created' | 'duplicate' | 'skipped';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isDuplicateKeyError(err: any) {
  return err?.code === 'ER_DUP_ENTRY' || err?.driverError?.code === 'ER_DUP_ENTRY';
}

export function formatVnd(amount: unknown) {
  const n = Number(amount) || 0;
  return `${new Intl.NumberFormat('vi-VN').format(Math.round(n))}đ`;
}

export function orderCode(orderId: string) {
  return `#${String(orderId).slice(0, 8).toUpperCase()}`;
}

/**
 * Chuyển sự kiện đơn hàng thành nội dung thông báo cho khách.
 * Trả về null với sự kiện không cần báo (vd. đơn quay về PENDING).
 */
export function buildOrderNotification(eventType: string, payload: OrderEventPayload) {
  const code = orderCode(payload.orderId);
  const total = formatVnd(payload.totalAmount);
  const isCod = (payload.paymentMethod || 'COD').toUpperCase() === 'COD';
  const link = `/orders/${payload.orderId}`;

  if (eventType === EVENT_TYPES.ORDER_CREATED) {
    return {
      type: 'ORDER_CREATED',
      title: 'Đặt hàng thành công',
      message: isCod
        ? `Đơn ${code} (${total}) đã được cửa hàng tiếp nhận. Bạn thanh toán khi nhận hàng nhé.`
        : payload.paidAt
          ? `Đơn ${code} (${total}) đã được cửa hàng tiếp nhận. Đơn này bạn không cần thanh toán thêm.`
          : `Đơn ${code} (${total}) đã được tạo. Bạn hoàn tất thanh toán để cửa hàng chuẩn bị hàng nhé.`,
      link,
    };
  }

  if (eventType !== EVENT_TYPES.ORDER_STATUS_CHANGED) return null;

  // Giao hụt: đơn quay về chờ giao, không phải vừa được xác nhận hay vừa trả tiền
  if (payload.oldStatus === 'DELIVERING' && (payload.status === 'CONFIRMED' || payload.status === 'PAID')) {
    return {
      type: 'ORDER_DELIVERY_FAILED',
      title: 'Giao hàng chưa thành công',
      message: `Đơn ${code} chưa giao được${payload.deliveryFailureReason ? ` (${payload.deliveryFailureReason})` : ''}. Cửa hàng sẽ liên hệ với bạn để hẹn giao lại.`,
      link,
    };
  }

  switch (payload.status) {
    case 'CONFIRMED':
      return {
        type: 'ORDER_CONFIRMED',
        title: 'Đơn hàng đã được xác nhận',
        message: `Cửa hàng đã xác nhận đơn ${code} và đang chuẩn bị hàng.`,
        link,
      };
    case 'PAID':
      return {
        type: 'ORDER_PAID',
        title: 'Đã nhận thanh toán',
        message: `Đơn ${code} đã được ghi nhận thanh toán ${total}.`,
        link,
      };
    case 'DELIVERING':
      return {
        type: 'ORDER_DELIVERING',
        title: 'Đơn hàng đang được giao',
        message:
          isCod && !payload.paidAt
            ? `Đơn ${code} đang trên đường giao đến bạn. Bạn chuẩn bị ${total} để thanh toán khi nhận hàng nhé.`
            : `Đơn ${code} đang trên đường giao đến bạn.`,
        link,
      };
    case 'SHIPPED':
      return {
        type: 'ORDER_SHIPPED',
        title: 'Giao hàng thành công',
        message: `Đơn ${code} đã giao xong. Cảm ơn bạn đã mua sắm, nhớ để lại đánh giá nhé!`,
        link,
      };
    case 'CANCELLED': {
      // Đơn COD đang giao chưa thu tiền và đơn 0đ thì không có gì để hoàn
      const wasPaid =
        payload.totalAmount !== 0 &&
        (payload.oldStatus === 'PAID' || (payload.oldStatus === 'DELIVERING' && (!isCod || Boolean(payload.paidAt))));
      return {
        type: 'ORDER_CANCELLED',
        title: 'Đơn hàng đã bị huỷ',
        message: wasPaid
          ? `Đơn ${code} đã bị huỷ. Cửa hàng sẽ liên hệ để hoàn tiền ${total} cho bạn.`
          : `Đơn ${code} đã bị huỷ.`,
        link,
      };
    }
    default:
      return null;
  }
}

@Injectable()
export class NotificationService {
  private readonly logger = new Logger('NotificationService');

  constructor(
    @InjectRepository(Notification)
    private readonly notificationRepository: Repository<Notification>,
    @InjectRepository(NewsletterSubscriber)
    private readonly subscriberRepository: Repository<NewsletterSubscriber>,
    @Optional() private readonly orderEmail?: OrderEmailService,
  ) {}

  // ===================== SỰ KIỆN ĐƠN HÀNG (từ RabbitMQ) =====================

  /**
   * Xử lý một sự kiện đơn hàng, IDEMPOTENT theo eventId:
   * cùng sự kiện nhận lại lần 2 (do retry / gửi trùng) không tạo thêm thông báo.
   */
  async handleOrderEvent(eventId: string, eventType: string, payload: OrderEventPayload): Promise<HandleResult> {
    if (!payload || typeof payload !== 'object' || !payload.orderId || !payload.userId) {
      throw new PermanentEventError('Sự kiện thiếu orderId hoặc userId');
    }

    const content = buildOrderNotification(eventType, payload);
    if (!content) return 'skipped';

    // Dùng thời điểm sự kiện xảy ra (không phải lúc xử lý) để thứ tự thông báo đúng cả khi xử lý song song / thử lại
    const occurredAt = payload.occurredAt ? new Date(payload.occurredAt) : null;
    const createdAt = occurredAt && Number.isFinite(occurredAt.getTime()) ? occurredAt : new Date();

    const sendEmail = Boolean(this.orderEmail?.isEnabled());

    try {
      await this.notificationRepository.insert({
        id: randomUUID(),
        created_at: createdAt,
        event_id: eventId,
        user_id: String(payload.userId),
        order_id: String(payload.orderId),
        type: content.type,
        title: content.title,
        message: content.message,
        link: content.link,
        is_read: false,
        // Xếp hàng gửi email trong cùng lệnh INSERT: có thông báo thì chắc chắn có email chờ gửi, không gửi trùng
        ...(sendEmail ? { email_status: EmailStatus.PENDING, email_next_at: new Date() } : {}),
      });
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        this.logger.log(`Bỏ qua sự kiện trùng ${eventId} (${eventType})`);
        return 'duplicate';
      }
      throw err;
    }
    this.logger.log(`Đã tạo thông báo ${content.type} cho user ${payload.userId}, đơn ${payload.orderId}`);
    // Gửi ngầm: SMTP chậm hoặc lỗi không làm nghẽn queue sự kiện
    if (sendEmail) this.orderEmail?.trigger();
    return 'created';
  }

  // ===================== THÔNG BÁO CỦA NGƯỜI DÙNG =====================

  async listForUser(userId: string, options: { limit?: number; unreadOnly?: boolean } = {}) {
    const limit = Math.min(Math.max(Number(options.limit) || 20, 1), 50);
    const where: Record<string, unknown> = { user_id: userId };
    if (options.unreadOnly) where.is_read = false;
    const [items, unread] = await Promise.all([
      this.notificationRepository.find({ where, order: { created_at: 'DESC' }, take: limit }),
      this.countUnread(userId),
    ]);
    return { items, unread };
  }

  countUnread(userId: string) {
    return this.notificationRepository.count({ where: { user_id: userId, is_read: false } });
  }

  async markRead(id: string, userId: string) {
    const notification = await this.notificationRepository.findOne({ where: { id, user_id: userId } });
    if (!notification) throw new NotFoundException('Không tìm thấy thông báo');
    if (!notification.is_read) {
      notification.is_read = true;
      notification.read_at = new Date();
      await this.notificationRepository.save(notification);
    }
    return notification;
  }

  async markAllRead(userId: string) {
    const result = await this.notificationRepository.update(
      { user_id: userId, is_read: false },
      { is_read: true, read_at: new Date() },
    );
    return { updated: result.affected ?? 0 };
  }

  // ===================== ĐĂNG KÝ NHẬN TIN =====================

  async subscribeNewsletter(email: string) {
    const normalized = (email || '').trim().toLowerCase();
    if (!normalized || normalized.length > 255 || !EMAIL_REGEX.test(normalized)) {
      throw new BadRequestException('Địa chỉ email không hợp lệ');
    }

    let alreadySubscribed = false;
    try {
      await this.subscriberRepository.insert({ email: normalized });
    } catch (err) {
      if (!isDuplicateKeyError(err)) throw err;
      alreadySubscribed = true;
    }
    return { alreadySubscribed, email: normalized };
  }

  async listNewsletterSubscribers() {
    const rows = await this.subscriberRepository.find({ order: { created_at: 'DESC', id: 'DESC' } });
    return { total: rows.length, emails: rows.map((r) => r.email) };
  }
}

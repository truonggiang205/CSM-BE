import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThanOrEqual, Repository } from 'typeorm';
import * as nodemailer from 'nodemailer';
import { EmailStatus, Notification } from '../entities/notification.entity';
import { OrderDetail, StoreContact, buildOrderEmail } from './order-email-template';

const POLL_INTERVAL_MS = 30_000;
const BATCH_SIZE = 20;
/** Thời gian chờ sau lần gửi thứ 1, 2, 3...; hết danh sách mà vẫn lỗi thì đánh dấu FAILED */
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 3 * 60 * 60_000];
const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
/** Quá hạn này thì tin về đơn không còn ích gì (vd. SMTP hỏng cả ngày rồi mới sửa) */
const MAX_AGE_MS = 24 * 60 * 60_000;
const HTTP_TIMEOUT_MS = 5_000;
/** Tên miền của tài khoản demo / test, không có hộp thư thật: gửi tới sẽ bị trả lại hoặc nhầm người */
const DEFAULT_SKIP_DOMAINS = 'csm.vn,example.com,example.net,example.org';

const DEFAULT_STORE_CONTACT: StoreContact = {
  storeName: 'CSM Convenience Store',
  hotline: '1900 8888',
  supportEmail: 'cskh@csm.vn',
  headquarters: '123 Lê Lợi, Bến Nghé, Quận 1, TP. Hồ Chí Minh',
  openingHours: 'Mở cửa 24/7 cả năm',
};

/** Không gửi được và thử lại cũng vô ích (tài khoản hoặc đơn đã xoá...) */
class SkipEmailError extends Error {}

interface UserContact {
  email: string;
  fullName?: string | null;
}

function serviceUrl(name: string, fallback: string) {
  return (process.env[name] || fallback).replace(/\/+$/, '');
}

/** Website để gắn nút "Xem đơn hàng": bỏ qua localhost vì khách không mở được */
function websiteUrl(): string | null {
  const explicit = process.env.STORE_WEBSITE_URL?.trim();
  if (explicit) return explicit;
  const fe = process.env.FRONTEND_URL?.trim();
  return fe && !/\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(fe) ? fe : null;
}

/**
 * Gửi email cập nhật đơn hàng cho khách, dùng chính bảng `notifications` làm hàng đợi (cột email_*).
 *  - Mỗi thông báo một email. Sự kiện nhận trùng không tạo thông báo mới nên cũng không gửi email lần hai.
 *  - Lỗi tạm thời (SMTP, auth-service, order-service) thì thử lại với khoảng chờ tăng dần; khởi động lại không mất.
 *  - Chưa cấu hình SMTP_* hoặc ORDER_EMAIL_ENABLED=false: không xếp hàng, khách vẫn có thông báo trên web.
 */
@Injectable()
export class OrderEmailService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('OrderEmailService');
  private transporter: nodemailer.Transporter | null = null;
  private timer?: NodeJS.Timeout;
  private running = false;
  private runAgain = false;

  constructor(
    @InjectRepository(Notification)
    private readonly notificationRepository: Repository<Notification>,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    if (!this.isEnabled()) {
      this.logger.warn('Email đơn hàng đang tắt (chưa cấu hình SMTP_* hoặc ORDER_EMAIL_ENABLED=false)');
      return;
    }
    this.timer = setInterval(() => this.trigger(), POLL_INTERVAL_MS);
    this.timer.unref?.();
    this.trigger();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.transporter?.close();
  }

  isEnabled(): boolean {
    return (
      process.env.ORDER_EMAIL_ENABLED !== 'false' &&
      Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS)
    );
  }

  /** Gộp các lần gọi dồn dập thành một vòng gửi, không chạy song song */
  trigger() {
    if (this.running) {
      this.runAgain = true;
      return;
    }
    this.processQueue().catch((err) => this.logger.warn(`Vòng gửi email lỗi: ${err?.message || err}`));
  }

  /** Gửi các email đã tới hạn, theo thứ tự thời gian. Trả về số email đã gửi. */
  async processQueue(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let sent = 0;
    try {
      do {
        this.runAgain = false;
        const batch = await this.notificationRepository.find({
          select: {
            id: true,
            user_id: true,
            order_id: true,
            type: true,
            title: true,
            message: true,
            created_at: true,
            email_attempts: true,
          },
          where: { email_status: EmailStatus.PENDING, email_next_at: LessThanOrEqual(new Date()) },
          order: { created_at: 'ASC' },
          take: BATCH_SIZE,
        });
        for (const notification of batch) {
          if (await this.process(notification)) sent++;
        }
        if (batch.length === BATCH_SIZE) this.runAgain = true;
      } while (this.runAgain);
      return sent;
    } finally {
      this.running = false;
    }
  }

  private async process(notification: Notification): Promise<boolean> {
    const previousAttempts = notification.email_attempts || 0;
    const attempt = previousAttempts + 1;
    const retryDelay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length) - 1];

    // Giữ chỗ trước khi gửi: tiến trình khác không lấy cùng email, và service chết giữa chừng thì lần sau vẫn thử lại
    const claim = await this.notificationRepository.update(
      { id: notification.id, email_status: EmailStatus.PENDING, email_attempts: previousAttempts },
      { email_attempts: attempt, email_next_at: new Date(Date.now() + retryDelay) },
    );
    if (!claim.affected) return false;

    try {
      if (Date.now() - new Date(notification.created_at).getTime() > MAX_AGE_MS) {
        throw new SkipEmailError('Thông báo đã quá 24 giờ');
      }
      await this.send(notification);
    } catch (err: any) {
      const reason = String(err?.message || err).slice(0, 255);
      if (err instanceof SkipEmailError) {
        await this.finish(notification.id, EmailStatus.SKIPPED, reason);
      } else if (err?.code === 'EENVELOPE' || attempt >= MAX_ATTEMPTS) {
        // EENVELOPE: máy chủ từ chối địa chỉ nhận, thử lại cũng không được
        await this.finish(notification.id, EmailStatus.FAILED, reason);
        this.logger.error(`Không gửi được email ${notification.type} đơn ${notification.order_id}: ${reason}`);
      } else {
        await this.notificationRepository.update(notification.id, { email_error: reason });
        this.logger.warn(
          `Email ${notification.type} đơn ${notification.order_id} lỗi lần ${attempt}/${MAX_ATTEMPTS}: ${reason}`,
        );
      }
      return false;
    }
    await this.finish(notification.id, EmailStatus.SENT, null);
    this.logger.log(`Đã gửi email ${notification.type} đơn ${notification.order_id}`);
    return true;
  }

  private async finish(id: string, status: EmailStatus, error: string | null) {
    await this.notificationRepository.update(id, {
      email_status: status,
      email_error: error,
      ...(status === EmailStatus.SENT ? { email_sent_at: new Date() } : {}),
    });
  }

  private async send(notification: Notification) {
    const contact = await this.fetchInternal<UserContact>(
      `${serviceUrl('AUTH_SERVICE_URL', 'http://localhost:3001')}/auth/internal/users/${encodeURIComponent(notification.user_id)}/contact`,
    );
    const domain = contact.email.split('@').pop()?.toLowerCase() || '';
    const skipDomains = (process.env.ORDER_EMAIL_SKIP_DOMAINS || DEFAULT_SKIP_DOMAINS)
      .split(',')
      .map((d) => d.trim().toLowerCase());
    if (skipDomains.includes(domain)) throw new SkipEmailError(`Tài khoản demo (@${domain})`);

    const orderServiceUrl = serviceUrl('ORDER_SERVICE_URL', 'http://localhost:3004');
    const [order, store] = await Promise.all([
      this.fetchInternal<OrderDetail>(`${orderServiceUrl}/orders/${encodeURIComponent(notification.order_id || '')}`),
      this.fetchStoreContact(orderServiceUrl),
    ]);

    const mail = buildOrderEmail({
      type: notification.type,
      title: notification.title,
      message: notification.message,
      order,
      recipientName: contact.fullName,
      recipientEmail: contact.email,
      store,
      websiteUrl: websiteUrl(),
    });
    await this.getTransporter().sendMail({
      from: process.env.SMTP_FROM || `CSM Store <${process.env.SMTP_USER}>`,
      to: contact.email,
      ...mail,
    });
  }

  private async fetchInternal<T>(url: string): Promise<T> {
    const res = await fetch(url, {
      headers: { 'x-internal-secret': process.env.INTERNAL_SECRET || '' },
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    if (res.status === 404) throw new SkipEmailError('Tài khoản hoặc đơn hàng không còn tồn tại');
    if (!res.ok) throw new Error(`${new URL(url).pathname} trả về ${res.status}`);
    return (await res.json()) as T;
  }

  /** Hotline, địa chỉ... từ trang Cài đặt. Lỗi thì dùng mặc định, không chặn việc gửi email. */
  private async fetchStoreContact(orderServiceUrl: string): Promise<StoreContact> {
    const contact = { ...DEFAULT_STORE_CONTACT };
    try {
      const res = await fetch(`${orderServiceUrl}/settings`, { signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
      const data: any = res.ok ? await res.json() : null;
      for (const key of Object.keys(contact) as Array<keyof StoreContact>) {
        if (typeof data?.[key] === 'string' && data[key].trim()) contact[key] = data[key].trim();
      }
    } catch {
      // giữ giá trị mặc định
    }
    return contact;
  }

  private getTransporter(): nodemailer.Transporter {
    if (!this.transporter) {
      const port = Number(process.env.SMTP_PORT || 587);
      this.transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port,
        secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      });
    }
    return this.transporter;
  }
}

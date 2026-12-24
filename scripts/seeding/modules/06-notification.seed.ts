import { EmailStatus, Notification } from '../../../apps/notification-service/src/entities/notification.entity';
import { NewsletterSubscriber } from '../../../apps/notification-service/src/entities/newsletter-subscriber.entity';
import { OrderStatus } from '../../../apps/order-service/src/entities/order.entity';
import { seedUuid } from '../config';
import {
  chunkArray,
  generateDistributedPastDate,
  generateRealisticEmail,
  generateVietnameseName,
} from '../generators';
import { SeedContext } from '../types';

function mapOrderStatusToNotif(status: OrderStatus, orderId: string) {
  const shortCode = `#${orderId.slice(0, 8).toUpperCase()}`;
  switch (status) {
    case OrderStatus.PENDING:
      return {
        type: 'ORDER_CREATED',
        title: 'Đặt hàng thành công',
        message: `Đơn ${shortCode} đã được tạo. Vui lòng hoàn tất thanh toán để cửa hàng chuẩn bị hàng.`,
      };
    case OrderStatus.CONFIRMED:
      return {
        type: 'ORDER_CONFIRMED',
        title: 'Đơn hàng đã được xác nhận',
        message: `Cửa hàng đã xác nhận đơn ${shortCode} và đang đóng gói sản phẩm.`,
      };
    case OrderStatus.PAID:
      return {
        type: 'ORDER_PAID',
        title: 'Đã nhận thanh toán',
        message: `Đơn ${shortCode} đã được ghi nhận thanh toán thành công.`,
      };
    case OrderStatus.DELIVERING:
      return {
        type: 'ORDER_DELIVERING',
        title: 'Đơn hàng đang được giao',
        message: `Đơn ${shortCode} đang trên đường giao đến địa chỉ của bạn.`,
      };
    case OrderStatus.SHIPPED:
      return {
        type: 'ORDER_SHIPPED',
        title: 'Giao hàng thành công',
        message: `Đơn ${shortCode} đã giao xong. Cảm ơn bạn đã mua sắm tại CSM, nhớ để lại đánh giá nhé!`,
      };
    case OrderStatus.CANCELLED:
    default:
      return {
        type: 'ORDER_CANCELLED',
        title: 'Đơn hàng đã bị huỷ',
        message: `Đơn ${shortCode} đã bị huỷ. Nếu đã thanh toán, cửa hàng sẽ hoàn tiền cho bạn.`,
      };
  }
}

export async function seedNotificationModule(ctx: SeedContext): Promise<void> {
  const { profile, rng } = ctx;

  await ctx.ds.notification.transaction(async (em) => {
    const notifRepo = em.getRepository(Notification);
    const subRepo = em.getRepository(NewsletterSubscriber);

    // 1. Notifications (~85% gắn đơn hàng, ~15% thông báo khuyến mãi không gắn đơn event_id/order_id/link=NULL)
    const existingNotifIds = new Set((await notifRepo.find({ select: ['id'] })).map((n) => n.id));
    const notifsToInsert: Array<Partial<Notification>> = [];

    const orderNotifTarget = Math.min(Math.floor(profile.notificationCount * 0.85), ctx.allSeededOrders.length);
    for (let i = 0; i < orderNotifTarget; i++) {
      const ord = ctx.allSeededOrders[i];
      const id = seedUuid(`notif:ord:${ord.id}`);
      if (existingNotifIds.has(id)) continue;

      const meta = mapOrderStatusToNotif(ord.status, ord.id);
      const isRead = i % 5 < 3; // ~60% đã đọc, ~40% chưa đọc
      const createdAt = ord.created_at || generateDistributedPastDate(rng);
      // Lịch sử gửi email mẫu. Không tạo PENDING để notification-service không gửi email cho đơn mẫu
      const emailFailed = i % 8 === 7;
      notifsToInsert.push({
        id,
        event_id: seedUuid(`outbox:${ord.id}`),
        user_id: ord.user_id,
        type: meta.type,
        title: meta.title,
        message: meta.message,
        order_id: ord.id,
        link: `/orders/${ord.id}`,
        is_read: isRead,
        read_at: isRead ? new Date(createdAt.getTime() + 1800_000) : null,
        email_status: emailFailed ? EmailStatus.FAILED : EmailStatus.SENT,
        email_attempts: emailFailed ? 6 : 1,
        email_next_at: new Date(createdAt.getTime() + 60_000),
        email_sent_at: emailFailed ? null : new Date(createdAt.getTime() + 2_000),
        email_error: emailFailed ? 'Máy chủ email không phản hồi' : null,
        created_at: createdAt,
      });
    }

    const promoTarget = Math.max(2, profile.notificationCount - orderNotifTarget);
    for (let i = 0; i < promoTarget; i++) {
      const id = seedUuid(`notif:promo:${i}`);
      if (existingNotifIds.has(id)) continue;
      const cust = ctx.customers[i % ctx.customers.length];
      const isRead = i % 2 === 0;
      const createdAt = generateDistributedPastDate(rng);
      notifsToInsert.push({
        id,
        event_id: null,
        user_id: cust.id,
        type: 'PROMOTION',
        title: `Ưu đãi Giờ Vàng CSM #${i + 1}`,
        message: 'Săn deal giảm đến 30% đồ uống, cơm nắm và snack chỉ có trong khung giờ hôm nay!',
        order_id: null,
        link: i % 3 === 0 ? null : '/#flash-sale',
        is_read: isRead,
        read_at: isRead ? new Date(createdAt.getTime() + 3600_000) : null,
        created_at: createdAt,
      });
    }

    for (const chunk of chunkArray(notifsToInsert, 100)) {
      await notifRepo.createQueryBuilder().insert().into(Notification).values(chunk).orIgnore().execute();
    }
    ctx.reports.push({
      database: 'csm_notification',
      table: 'notifications',
      created: notifsToInsert.length,
      skipped: Math.max(0, profile.notificationCount - notifsToInsert.length),
      total: await notifRepo.count(),
      notes: 'Đủ 6 loại sự kiện đơn hàng + PROMOTION, ~60% đã đọc / ~40% chưa đọc, đủ trường NULL',
    });

    // 2. NewsletterSubscribers
    const existingSubEmails = new Set((await subRepo.find({ select: ['email'] })).map((s) => s.email));
    const subsToInsert: Array<Partial<NewsletterSubscriber>> = [];
    for (let i = 0; i < profile.newsletterCount; i++) {
      const email =
        i < ctx.customers.length
          ? ctx.customers[i].email
          : generateRealisticEmail(generateVietnameseName(rng), 5000 + i, rng);
      if (existingSubEmails.has(email)) continue;
      existingSubEmails.add(email);
      subsToInsert.push({
        email,
        created_at: generateDistributedPastDate(rng),
      });
    }
    for (const chunk of chunkArray(subsToInsert, 50)) {
      await subRepo.createQueryBuilder().insert().into(NewsletterSubscriber).values(chunk).orIgnore().execute();
    }
    ctx.reports.push({
      database: 'csm_notification',
      table: 'newsletter_subscribers',
      created: subsToInsert.length,
      skipped: Math.max(0, profile.newsletterCount - subsToInsert.length),
      total: await subRepo.count(),
      notes: `${profile.newsletterCount} email đăng ký nhận tin thực tế, UNIQUE(email)`,
    });
  });
}

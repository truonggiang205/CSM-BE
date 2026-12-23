import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { NotificationService } from './notification.service';
import { OrderEmailService } from './email/order-email.service';
import { OrderEventsConsumer } from './messaging/order-events.consumer';

/**
 * Notification Service:
 *  - Nhận sự kiện đơn hàng qua RabbitMQ (xem OrderEventsConsumer), lưu thông báo vào MySQL (csm_notification).
 *  - Gửi email cập nhật đơn cho khách từ các thông báo vừa lưu (xem OrderEmailService).
 *  - API cho người dùng xem / đánh dấu đã đọc thông báo của chính mình (x-user-id do API Gateway gắn từ JWT).
 *  - Đăng ký nhận tin (newsletter) lưu DB, khởi động lại không mất.
 */
@Controller('notifications')
export class NotificationController {
  constructor(
    private readonly notificationService: NotificationService,
    @Optional() private readonly consumer?: OrderEventsConsumer,
    @Optional() private readonly orderEmail?: OrderEmailService,
  ) {}

  private requireUser(userId?: string) {
    if (!userId) {
      throw new UnauthorizedException('Cần đăng nhập để xem thông báo');
    }
    return String(userId);
  }

  @Get('health')
  getHealth() {
    return {
      status: 'ok',
      service: 'notification-service',
      mode: 'rabbitmq',
      rabbitmq: this.consumer?.isConnected() ? 'connected' : 'disconnected',
      orderEmail: this.orderEmail?.isEnabled() ? 'enabled' : 'disabled',
    };
  }

  @Post('newsletter/subscribe')
  async subscribeNewsletter(@Body('email') email: string) {
    const { alreadySubscribed, email: normalized } = await this.notificationService.subscribeNewsletter(email);
    return {
      success: true,
      alreadySubscribed,
      email: normalized,
      message: alreadySubscribed
        ? 'Email này đã đăng ký nhận tin trước đó!'
        : 'Đăng ký nhận ưu đãi thành công!',
    };
  }

  // Danh sách email đăng ký là dữ liệu cá nhân của khách -> chỉ ADMIN được xem (gateway gắn x-user-role từ JWT)
  @Get('newsletter/subscribers')
  getNewsletterSubscribers(@Headers('x-user-role') role?: string) {
    if (role !== 'ADMIN') {
      throw new ForbiddenException('Chỉ quản trị viên được xem danh sách email đăng ký nhận tin');
    }
    return this.notificationService.listNewsletterSubscribers();
  }

  /** Thông báo của người đang đăng nhập (mới nhất trước) kèm số chưa đọc */
  @Get('my')
  getMyNotifications(
    @Headers('x-user-id') userId?: string,
    @Query('limit') limit?: string,
    @Query('unread') unread?: string,
  ) {
    return this.notificationService.listForUser(this.requireUser(userId), {
      limit: Number(limit) || undefined,
      unreadOnly: unread === 'true' || unread === '1',
    });
  }

  @Get('my/unread-count')
  async getMyUnreadCount(@Headers('x-user-id') userId?: string) {
    return { unread: await this.notificationService.countUnread(this.requireUser(userId)) };
  }

  @Patch('my/read-all')
  markAllRead(@Headers('x-user-id') userId?: string) {
    return this.notificationService.markAllRead(this.requireUser(userId));
  }

  @Patch(':id/read')
  markRead(@Param('id') id: string, @Headers('x-user-id') userId?: string) {
    return this.notificationService.markRead(id, this.requireUser(userId));
  }
}

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { EVENT_TYPES } from '@csm/config';
import {
  NotificationService,
  PermanentEventError,
  buildOrderNotification,
  formatVnd,
  orderCode,
} from './notification.service';

const dupError = () => Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });

const basePayload = {
  orderId: 'a1b2c3d4-0000-4000-8000-000000000001',
  userId: 'user-01',
  branchId: 'br-01',
  status: 'CONFIRMED',
  oldStatus: null,
  totalAmount: 125000,
  paymentMethod: 'COD',
};

describe('Notification Service - nội dung thông báo từ sự kiện đơn hàng', () => {
  it('định dạng mã đơn và số tiền theo kiểu Việt Nam', () => {
    expect(orderCode(basePayload.orderId)).toBe('#A1B2C3D4');
    expect(formatVnd(125000)).toBe('125.000đ');
  });

  it('order.created COD báo đã tiếp nhận, online nhắc thanh toán', () => {
    const cod = buildOrderNotification(EVENT_TYPES.ORDER_CREATED, basePayload);
    expect(cod?.type).toBe('ORDER_CREATED');
    expect(cod?.message).toContain('thanh toán khi nhận hàng');
    expect(cod?.link).toBe(`/orders/${basePayload.orderId}`);

    const online = buildOrderNotification(EVENT_TYPES.ORDER_CREATED, {
      ...basePayload,
      status: 'PENDING',
      paymentMethod: 'MOMO',
    });
    expect(online?.message).toContain('hoàn tất thanh toán');
  });

  it.each([
    ['CONFIRMED', 'ORDER_CONFIRMED'],
    ['PAID', 'ORDER_PAID'],
    ['DELIVERING', 'ORDER_DELIVERING'],
    ['SHIPPED', 'ORDER_SHIPPED'],
    ['CANCELLED', 'ORDER_CANCELLED'],
  ])('order.status_changed sang %s tạo thông báo %s', (status, type) => {
    const n = buildOrderNotification(EVENT_TYPES.ORDER_STATUS_CHANGED, { ...basePayload, status });
    expect(n?.type).toBe(type);
    expect(n?.title).toBeTruthy();
  });

  it.each(['CONFIRMED', 'PAID'])('giao hụt quay về %s thì báo chưa giao được, không báo đã xác nhận hay đã trả tiền', (status) => {
    const n = buildOrderNotification(EVENT_TYPES.ORDER_STATUS_CHANGED, {
      ...basePayload,
      status,
      oldStatus: 'DELIVERING',
      deliveryFailureReason: 'Khách hẹn giao lại sau',
    });
    expect(n?.type).toBe('ORDER_DELIVERY_FAILED');
    expect(n?.message).toContain('(Khách hẹn giao lại sau)');
  });

  it('huỷ đơn đã thanh toán thì nhắc hoàn tiền, huỷ đơn chưa trả tiền thì không', () => {
    const paid = buildOrderNotification(EVENT_TYPES.ORDER_STATUS_CHANGED, {
      ...basePayload,
      status: 'CANCELLED',
      oldStatus: 'PAID',
    });
    expect(paid?.message).toContain('hoàn tiền');
    const unpaid = buildOrderNotification(EVENT_TYPES.ORDER_STATUS_CHANGED, {
      ...basePayload,
      status: 'CANCELLED',
      oldStatus: 'PENDING',
    });
    expect(unpaid?.message).not.toContain('hoàn tiền');
  });

  it.each([
    ['COD chưa thu tiền', { paymentMethod: 'COD', paidAt: null }, false],
    ['COD đã thu tiền theo luồng cũ', { paymentMethod: 'COD', paidAt: '2026-12-20T03:00:00.000Z' }, true],
    ['MOMO', { paymentMethod: 'MOMO' }, true],
  ])('huỷ đơn đang giao, %s -> nhắc hoàn tiền: đúng theo việc đã có tiền hay chưa', (_label, extra, refund) => {
    const n = buildOrderNotification(EVENT_TYPES.ORDER_STATUS_CHANGED, {
      ...basePayload,
      ...extra,
      status: 'CANCELLED',
      oldStatus: 'DELIVERING',
    });
    expect(n?.message.includes('hoàn tiền')).toBe(refund);
  });

  it('đơn COD bắt đầu giao thì nhắc khách chuẩn bị tiền, đơn online thì không', () => {
    const base = { ...basePayload, status: 'DELIVERING' };
    expect(buildOrderNotification(EVENT_TYPES.ORDER_STATUS_CHANGED, { ...base, paymentMethod: 'COD' })?.message).toContain('khi nhận hàng');
    expect(buildOrderNotification(EVENT_TYPES.ORDER_STATUS_CHANGED, { ...base, paymentMethod: 'MOMO' })?.message).not.toContain('khi nhận hàng');
  });

  it('bỏ qua sự kiện lạ hoặc trạng thái không cần báo', () => {
    expect(buildOrderNotification('order.unknown', basePayload)).toBeNull();
    expect(buildOrderNotification(EVENT_TYPES.ORDER_STATUS_CHANGED, { ...basePayload, status: 'PENDING' })).toBeNull();
  });
});

describe('Notification Service - lưu MySQL, idempotent, newsletter', () => {
  let notificationRepo: any;
  let subscriberRepo: any;
  let service: NotificationService;

  beforeEach(() => {
    notificationRepo = {
      insert: jest.fn().mockResolvedValue({}),
      find: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      findOne: jest.fn(),
      save: jest.fn().mockImplementation((n) => Promise.resolve(n)),
      update: jest.fn().mockResolvedValue({ affected: 3 }),
    };
    subscriberRepo = {
      insert: jest.fn().mockResolvedValue({}),
      find: jest.fn().mockResolvedValue([]),
    };
    service = new NotificationService(notificationRepo, subscriberRepo);
  });

  it('lưu thông báo kèm event_id của sự kiện', async () => {
    const result = await service.handleOrderEvent('evt-1', EVENT_TYPES.ORDER_STATUS_CHANGED, {
      ...basePayload,
      status: 'SHIPPED',
    });
    expect(result).toBe('created');
    expect(notificationRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        event_id: 'evt-1',
        user_id: 'user-01',
        order_id: basePayload.orderId,
        type: 'ORDER_SHIPPED',
        is_read: false,
      }),
    );
  });

  it('thời gian thông báo lấy theo lúc sự kiện xảy ra (giữ đúng thứ tự khi xử lý song song)', async () => {
    await service.handleOrderEvent('evt-9', EVENT_TYPES.ORDER_CREATED, {
      ...basePayload,
      occurredAt: '2026-12-07T01:02:03.456Z',
    } as any);
    expect(notificationRepo.insert.mock.calls[0][0].created_at.toISOString()).toBe('2026-12-07T01:02:03.456Z');
  });

  it('nhận lại cùng sự kiện (trùng event_id) thì không tạo thêm thông báo', async () => {
    notificationRepo.insert.mockRejectedValueOnce(dupError());
    await expect(service.handleOrderEvent('evt-1', EVENT_TYPES.ORDER_CREATED, basePayload)).resolves.toBe('duplicate');
  });

  it('lỗi DB khác được ném ra để consumer thử lại', async () => {
    notificationRepo.insert.mockRejectedValueOnce(new Error('ECONNRESET'));
    await expect(service.handleOrderEvent('evt-2', EVENT_TYPES.ORDER_CREATED, basePayload)).rejects.toThrow(
      'ECONNRESET',
    );
  });

  it('sự kiện thiếu userId là lỗi vĩnh viễn (đưa vào DLQ)', async () => {
    await expect(
      service.handleOrderEvent('evt-3', EVENT_TYPES.ORDER_CREATED, { ...basePayload, userId: '' }),
    ).rejects.toBeInstanceOf(PermanentEventError);
  });

  it('sự kiện không cần báo thì bỏ qua, không ghi DB', async () => {
    await expect(
      service.handleOrderEvent('evt-4', EVENT_TYPES.ORDER_STATUS_CHANGED, { ...basePayload, status: 'PENDING' }),
    ).resolves.toBe('skipped');
    expect(notificationRepo.insert).not.toHaveBeenCalled();
  });

  it('chỉ lấy thông báo của đúng người dùng, giới hạn tối đa 50', async () => {
    notificationRepo.count.mockResolvedValue(2);
    const res = await service.listForUser('user-01', { limit: 999, unreadOnly: true });
    expect(notificationRepo.find).toHaveBeenCalledWith(
      expect.objectContaining({ where: { user_id: 'user-01', is_read: false }, take: 50 }),
    );
    expect(res.unread).toBe(2);
  });

  it('không đánh dấu được thông báo của người khác', async () => {
    notificationRepo.findOne.mockResolvedValue(null);
    await expect(service.markRead('n-1', 'user-02')).rejects.toBeInstanceOf(NotFoundException);
    expect(notificationRepo.findOne).toHaveBeenCalledWith({ where: { id: 'n-1', user_id: 'user-02' } });
  });

  it('đánh dấu đã đọc một và tất cả thông báo', async () => {
    notificationRepo.findOne.mockResolvedValue({ id: 'n-1', user_id: 'user-01', is_read: false });
    const n = await service.markRead('n-1', 'user-01');
    expect(n.is_read).toBe(true);
    expect(n.read_at).toBeInstanceOf(Date);
    await expect(service.markAllRead('user-01')).resolves.toEqual({ updated: 3 });
  });

  it('đăng ký nhận tin: chuẩn hoá email, lưu DB, lần 2 báo đã đăng ký', async () => {
    await expect(service.subscribeNewsletter('  Khach@Example.COM ')).resolves.toEqual({
      alreadySubscribed: false,
      email: 'khach@example.com',
    });
    expect(subscriberRepo.insert).toHaveBeenCalledWith({ email: 'khach@example.com' });

    subscriberRepo.insert.mockRejectedValueOnce(dupError());
    await expect(service.subscribeNewsletter('khach@example.com')).resolves.toEqual({
      alreadySubscribed: true,
      email: 'khach@example.com',
    });
  });

  it('từ chối email không hợp lệ', async () => {
    await expect(service.subscribeNewsletter('khong-phai-email')).rejects.toBeInstanceOf(BadRequestException);
    expect(subscriberRepo.insert).not.toHaveBeenCalled();
  });

  it('danh sách email đọc từ DB', async () => {
    subscriberRepo.find.mockResolvedValue([{ email: 'a@x.vn' }, { email: 'b@x.vn' }]);
    await expect(service.listNewsletterSubscribers()).resolves.toEqual({ total: 2, emails: ['a@x.vn', 'b@x.vn'] });
  });
});

import { EVENT_TYPES } from '@csm/config';
import * as nodemailer from 'nodemailer';
import { OrderDetail, buildOrderEmail, paymentStateLabel } from './email/order-email-template';
import { OrderEmailService } from './email/order-email.service';
import { EmailStatus } from './entities/notification.entity';
import { NotificationService } from './notification.service';

jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));

const order: OrderDetail = {
  id: 'a1b2c3d4-0000-4000-8000-000000000001',
  status: 'CONFIRMED',
  payment_method: 'COD',
  subtotal_amount: '120000.00',
  discount_amount: '10000.00',
  total_amount: '125000.00',
  voucher_code: 'GIAM10K',
  recipient_name: 'Nguyễn Văn A',
  recipient_phone: '0900000000',
  shipping_address: '1 Võ Văn Ngân, Thủ Đức',
  created_at: '2026-12-23T10:00:00.000Z',
  items: [
    { product_name_snapshot: 'Mì <b>Hảo Hảo</b>', price_snapshot: '5000', quantity: 4 },
    {
      product_name_snapshot: 'Combo sáng',
      price_snapshot: '100000',
      quantity: 1,
      combo_items_snapshot: [{ productName: 'Sữa tươi', quantity: 2 }],
    },
  ],
};
const store = {
  storeName: 'CSM Convenience Store',
  hotline: '1900 8888',
  supportEmail: 'cskh@csm.vn',
  headquarters: 'Quận 1',
  openingHours: '24/7',
};
const input = {
  type: 'ORDER_CREATED',
  title: 'Đặt hàng thành công',
  message: 'Đơn #A1B2C3D4 đã được tiếp nhận.',
  order,
  recipientName: 'An <script>',
  recipientEmail: 'khach@gmail.com',
  store,
};

describe('Mẫu email đơn hàng', () => {
  it('có đủ sản phẩm, phí giao, giảm giá, tổng tiền, địa chỉ để khách không cần mở website', () => {
    const { subject, text } = buildOrderEmail(input);
    expect(subject).toBe('[CSM Store] Đặt hàng thành công - Đơn #A1B2C3D4');
    for (const part of [
      'x 4: 20.000đ',
      'Combo sáng x 1: 100.000đ (2 x Sữa tươi)',
      'Tạm tính: 120.000đ',
      'Phí giao hàng: 15.000đ',
      'Giảm giá (GIAM10K): -10.000đ',
      'Tổng cộng: 125.000đ',
      'Giao tới: 1 Võ Văn Ngân, Thủ Đức',
      'Người nhận: Nguyễn Văn A - 0900000000',
    ]) {
      expect(text).toContain(part);
    }
    expect(text).toMatch(/Đặt lúc: .*17:00/); // giờ Việt Nam
  });

  it('chống chèn HTML từ tên khách và tên sản phẩm', () => {
    const { html } = buildOrderEmail(input);
    expect(html).not.toContain('An <script>');
    expect(html).not.toContain('<b>Hảo Hảo</b>');
  });

  it('chỉ có nút xem đơn khi có địa chỉ website', () => {
    expect(buildOrderEmail(input).html).not.toContain('Xem đơn hàng');
    expect(buildOrderEmail({ ...input, websiteUrl: 'https://csm.test/' }).html).toContain(
      `href="https://csm.test/orders/${order.id}"`,
    );
  });

  it.each([
    ['COD vừa đặt', 'ORDER_CREATED', { payment_method: 'COD' }, 'Chưa thu, trả khi nhận hàng'],
    ['COD đang giao, thu tiền khi giao', 'ORDER_DELIVERING', { payment_method: 'COD', paid_at: null }, 'Chưa thu, trả khi nhận hàng'],
    ['COD đang giao, đã thu trước', 'ORDER_DELIVERING', { payment_method: 'COD', paid_at: '2026-12-23' }, 'Đã thanh toán'],
    ['COD đã giao', 'ORDER_SHIPPED', { payment_method: 'COD' }, 'Đã thanh toán'],
    ['MoMo vừa đặt', 'ORDER_CREATED', { payment_method: 'MOMO' }, 'Chờ thanh toán'],
    ['MoMo đang giao', 'ORDER_DELIVERING', { payment_method: 'MOMO' }, 'Đã thanh toán'],
    ['đơn huỷ', 'ORDER_CANCELLED', { payment_method: 'MOMO' }, null],
  ])('tình trạng thanh toán: %s', (_label, type, extra, expected) => {
    expect(paymentStateLabel(type, { ...order, ...extra })).toBe(expected);
  });
});

describe('OrderEmailService - hàng đợi gửi email', () => {
  const env = process.env;
  let repo: any;
  let sendMail: jest.Mock;
  let fetchMock: jest.Mock;
  let contact: any;
  let service: OrderEmailService;
  const row = (over = {}) => ({
    id: 'n-1',
    user_id: 'u-1',
    order_id: order.id,
    type: 'ORDER_SHIPPED',
    title: 'Giao hàng thành công',
    message: 'Đơn đã giao xong.',
    created_at: new Date(),
    email_attempts: 0,
    ...over,
  });
  const lastUpdate = () => repo.update.mock.calls.at(-1)[1];

  beforeEach(() => {
    process.env = { ...env, SMTP_HOST: 'smtp.test', SMTP_USER: 'shop@test', SMTP_PASS: 'x', INTERNAL_SECRET: 's' };
    delete process.env.ORDER_EMAIL_ENABLED;
    delete process.env.ORDER_EMAIL_SKIP_DOMAINS;
    contact = { status: 200, body: { email: 'khach@gmail.com', fullName: 'An' } };
    sendMail = jest.fn().mockResolvedValue({});
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail, close: jest.fn() });
    fetchMock = jest.fn(async (url: string) => {
      const res = url.includes('/contact')
        ? contact
        : { status: 200, body: url.endsWith('/settings') ? store : order };
      return { ok: res.status < 400, status: res.status, json: async () => res.body };
    });
    global.fetch = fetchMock as any;
    repo = { find: jest.fn().mockResolvedValue([row()]), update: jest.fn().mockResolvedValue({ affected: 1 }) };
    service = new OrderEmailService(repo);
  });
  afterEach(() => {
    process.env = env;
  });

  it('gửi tới email của khách rồi đánh dấu SENT', async () => {
    await expect(service.processQueue()).resolves.toBe(1);
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'khach@gmail.com', subject: expect.stringContaining('Giao hàng thành công') }),
    );
    expect(fetchMock.mock.calls[0][1].headers['x-internal-secret']).toBe('s');
    expect(lastUpdate()).toMatchObject({ email_status: EmailStatus.SENT, email_error: null });
  });

  it('tiến trình khác đã giữ email thì không gửi nữa', async () => {
    repo.update.mockResolvedValue({ affected: 0 });
    await expect(service.processQueue()).resolves.toBe(0);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('SMTP lỗi tạm thời: giữ PENDING, hẹn thử lại; hết lượt thì FAILED', async () => {
    sendMail.mockRejectedValue(new Error('timeout'));
    await service.processQueue();
    const claim = repo.update.mock.calls[0][1];
    expect(claim.email_attempts).toBe(1);
    expect(claim.email_next_at.getTime()).toBeGreaterThan(Date.now() + 50_000);
    expect(lastUpdate()).toEqual({ email_error: 'timeout' });

    repo.find.mockResolvedValue([row({ email_attempts: 5 })]);
    await service.processQueue();
    expect(lastUpdate()).toMatchObject({ email_status: EmailStatus.FAILED });
  });

  it('địa chỉ nhận bị từ chối thì FAILED ngay', async () => {
    sendMail.mockRejectedValue(Object.assign(new Error('no such user'), { code: 'EENVELOPE' }));
    await service.processQueue();
    expect(lastUpdate()).toMatchObject({ email_status: EmailStatus.FAILED });
  });

  it.each([
    ['tài khoản demo', () => (contact.body.email = 'customer1@csm.vn')],
    ['tài khoản đã xoá', () => (contact.status = 404)],
    ['thông báo quá 24 giờ', () => repo.find.mockResolvedValue([row({ created_at: new Date(Date.now() - 25 * 3600_000) })])],
  ])('%s thì SKIPPED, không gửi', async (_label, arrange) => {
    arrange();
    await service.processQueue();
    expect(sendMail).not.toHaveBeenCalled();
    expect(lastUpdate()).toMatchObject({ email_status: EmailStatus.SKIPPED });
  });

  it('chỉ xếp hàng email khi đã cấu hình SMTP và chưa bị tắt', async () => {
    const insert = jest.fn().mockResolvedValue({});
    const notifications = new NotificationService({ insert } as any, {} as any, service);
    jest.spyOn(service, 'trigger').mockImplementation(() => undefined);
    const payload = { orderId: order.id, userId: 'u-1', status: 'SHIPPED' };

    await notifications.handleOrderEvent('e-1', EVENT_TYPES.ORDER_STATUS_CHANGED, payload);
    expect(insert.mock.calls[0][0].email_status).toBe(EmailStatus.PENDING);
    expect(service.trigger).toHaveBeenCalledTimes(1);

    process.env.ORDER_EMAIL_ENABLED = 'false';
    await notifications.handleOrderEvent('e-2', EVENT_TYPES.ORDER_STATUS_CHANGED, payload);
    expect(insert.mock.calls[1][0].email_status).toBeUndefined();
    expect(service.trigger).toHaveBeenCalledTimes(1);
  });
});

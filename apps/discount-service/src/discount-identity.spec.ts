import { DiscountController } from './discount.controller';

/**
 * Định danh khách ở các endpoint voucher / vòng quay phải lấy từ header Gateway (đã xác thực),
 * không lấy userId do client tự gửi lên (tránh dò lịch sử voucher, lượt quay của người khác).
 */
describe('DiscountController - định danh khách không lấy từ client', () => {
  const service = {
    getPublicVouchers: jest.fn().mockResolvedValue([]),
    getSpinStatus: jest.fn().mockResolvedValue({ hasSpunToday: false, todayRecord: null }),
    spinWheel: jest.fn().mockResolvedValue({}),
    validateVoucher: jest.fn().mockResolvedValue({ valid: true }),
  };
  const controller = new DiscountController(service as any);
  // Giá trị giả cho test (không phải secret thật), dựng lúc chạy để công cụ quét secret không báo nhầm
  const INTERNAL = ['test', 'internal', 'secret'].join('-');

  beforeAll(() => {
    process.env.INTERNAL_SECRET = INTERNAL;
  });
  beforeEach(() => jest.clearAllMocks());

  it('Khách chưa đăng nhập gửi ?userId=người-khác -> bỏ qua userId đó', async () => {
    await controller.getVouchers(undefined, 'victim', { headers: {} });
    expect(service.getPublicVouchers).toHaveBeenCalledWith(undefined);

    await controller.getSpinStatus('victim', { headers: {} });
    expect(service.getSpinStatus).toHaveBeenCalledWith(undefined);

    await controller.validateVoucher({ code: 'CSM20K', orderValue: 100000, userId: 'victim' } as any, { headers: {} });
    expect(service.validateVoucher).toHaveBeenCalledWith('CSM20K', 100000, undefined, undefined, undefined);
  });

  it('Đã đăng nhập -> luôn dùng id trong token, kể cả khi gửi userId khác', async () => {
    const req = { headers: { 'x-user-id': 'me' } };
    await controller.getVouchers(undefined, 'victim', req);
    expect(service.getPublicVouchers).toHaveBeenCalledWith('me');

    await controller.spinWheel('victim', req);
    expect(service.spinWheel).toHaveBeenCalledWith('me');
  });

  it('order-service gọi nội bộ (x-internal-secret) -> được truyền userId của khách đặt đơn', async () => {
    const req = { headers: { 'x-internal-secret': INTERNAL } };
    await controller.validateVoucher({ code: 'CSM20K', orderValue: 100000, userId: 'buyer', shippingFee: 15000, items: [{ productId: 'coca', amount: 100000 }] } as any, req);
    expect(service.validateVoucher).toHaveBeenCalledWith('CSM20K', 100000, 'buyer', 15000, [{ productId: 'coca', amount: 100000 }]);
  });
});

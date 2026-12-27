import { HttpStatus } from '@nestjs/common';
import axios from 'axios';
import { OrderController } from './order.controller';
import { OrderStatus } from './entities/order.entity';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

/** Các chốt chặn lúc đặt hàng: giá đã đổi, dòng trùng món, chi nhánh đóng, đơn 0đ */
describe('Chốt chặn khi tạo đơn', () => {
  let controller: OrderController;
  let orders: { create: jest.Mock; save: jest.Mock; findOne: jest.Mock };
  let branch: Record<string, unknown>;
  let discountAmount: number;

  const req = { user: { id: 'usr-1', role: 'CUSTOMER' }, headers: {} };
  const dto = (extra: object = {}): any => ({
    branchId: 'br-01',
    items: [{ productId: 'p1', quantity: 1 }],
    shippingAddress: '1 Võ Văn Ngân',
    paymentMethod: 'COD',
    ...extra,
  });
  const postsTo = (path: string) => mockedAxios.post.mock.calls.filter(([url]) => String(url).endsWith(path));

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SECRET = 'unit-test-internal-secret-min-32-chars!!';
    branch = { id: 'br-01', name: 'CSM Thủ Đức', is_active: true };
    discountAmount = 0;
    orders = { create: jest.fn((o) => ({ ...o })), save: jest.fn(async (o) => o), findOne: jest.fn() };
    controller = new OrderController(orders as any, { create: jest.fn((o) => o) } as any);
    mockedAxios.get.mockImplementation(async (url: string) =>
      url.includes('/branches/')
        ? { data: branch }
        : { data: { id: 'p1', name: 'Milo', base_price: 200_000, is_active: true } },
    );
    mockedAxios.post.mockImplementation(async (url: string) =>
      url.endsWith('/vouchers/validate-cart')
        ? {
            data: {
              applied: [{ code: 'FREE100', kind: 'ORDER', discountAmount }],
              rejected: [],
              discountAmount,
            },
          }
        : { data: { success: true, paymentUrl: 'https://pay.example' } },
    );
  });

  it('tổng tiền khách thấy khác tổng thật -> 409 kèm tổng mới, trả lại hàng đã giữ, không lưu đơn', async () => {
    const err = await controller.createOrder(req, dto({ expectedTotal: 186_000 })).catch((e) => e);
    expect(err.getStatus()).toBe(HttpStatus.CONFLICT);
    expect(err.getResponse()).toMatchObject({ code: 'PRICE_CHANGED', totalAmount: 200_000 });
    expect(postsTo('/inventory/release-stock')).toHaveLength(1);
    expect(postsTo('/flash-sales/release')).toHaveLength(1);
    expect(orders.save).not.toHaveBeenCalled();
  });

  it('tổng tiền khớp, hoặc client cũ không gửi tổng -> đặt được', async () => {
    await expect(controller.createOrder(req, dto({ expectedTotal: 200_000 }))).resolves.toMatchObject({ success: true });
    await expect(controller.createOrder(req, dto())).resolves.toMatchObject({ success: true });
  });

  it('một món tách thành 5 dòng -> gộp thành một dòng trước khi xin suất Giờ Vàng', async () => {
    mockedAxios.post.mockImplementation(async (url: string) =>
      url.endsWith('/flash-sales/claim')
        ? { data: { allocations: [{ productId: 'p1', saleQuantity: 1, salePrice: 100_000 }] } }
        : { data: { success: true } },
    );
    await controller.createOrder(req, dto({ items: Array.from({ length: 5 }, () => ({ productId: 'p1', quantity: 1 })) }));
    expect(postsTo('/flash-sales/claim')[0][1]).toMatchObject({ items: [{ productId: 'p1', quantity: 5 }] });
    expect(orders.save.mock.calls[0][0].items.map((i: any) => [i.price_snapshot, i.quantity])).toEqual([
      [100_000, 1],
      [200_000, 4],
    ]);
  });

  it('gộp lại vượt mức tối đa mỗi món -> 400', async () => {
    const items = [{ productId: 'p1', quantity: 9999 }, { productId: 'p1', quantity: 1 }];
    await expect(controller.createOrder(req, dto({ items }))).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
  });

  it('chi nhánh đã đóng -> 400, chưa giữ gì', async () => {
    branch.is_active = false;
    await expect(controller.createOrder(req, dto())).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
    expect(mockedAxios.post).not.toHaveBeenCalled();
  });

  it('đơn online 0đ -> coi như đã thanh toán, trừ kho luôn, không mở cổng thanh toán', async () => {
    discountAmount = 200_000;
    const res = await controller.createOrder(req, dto({ paymentMethod: 'MOMO', voucherCode: 'FREE100', expectedTotal: 0 }));
    expect(res).toMatchObject({ status: OrderStatus.PAID, paymentUrl: '' });
    expect(orders.save.mock.calls[0][0].paid_at).toBeInstanceOf(Date);
    expect(postsTo('/inventory/confirm-deduct')).toHaveLength(1);
    expect(postsTo('/payments/create')).toHaveLength(0);
  });

  it('chỉ đánh giá được đơn đã giao', async () => {
    const reviews = { findOne: jest.fn(), create: jest.fn((r) => r), save: jest.fn(async (r) => r) };
    controller = new OrderController(orders as any, {} as any, reviews as any);
    const review = (status: OrderStatus) => {
      orders.findOne.mockResolvedValue({ id: 'o1', user_id: 'usr-1', status, payment_method: 'MOMO', items: [] });
      return controller.createOrderReview('o1', req, { rating: 5, comment: 'Ngon' });
    };
    await expect(review(OrderStatus.PAID)).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
    await expect(review(OrderStatus.SHIPPED)).resolves.toBeDefined();
  });
});

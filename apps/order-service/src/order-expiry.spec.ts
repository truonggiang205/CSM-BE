import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import axios from 'axios';
import { OrderController, getPaymentTimeoutMinutes } from './order.controller';
import { Order, OrderStatus } from './entities/order.entity';
import { OrderItem } from './entities/order-item.entity';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

/**
 * Saga timeout: đơn thanh toán online (MoMo / VNPay) để PENDING quá hạn thì hệ thống
 * tự huỷ và trả hàng đang giữ về kho, không để tồn kho bị "giam" mãi.
 */
describe('Tự huỷ đơn online quá hạn thanh toán', () => {
  let controller: OrderController;
  let orderRepository: any;
  const orders = new Map<string, any>();

  const addOrder = (id: string, overrides: Partial<Order> = {}) =>
    orders.set(id, {
      id,
      user_id: 'usr-001',
      branch_id: 'br-01',
      status: OrderStatus.PENDING,
      payment_method: 'MOMO',
      voucher_code: null,
      items: [{ product_id: 'prod-001', quantity: 2, item_type: 'PRODUCT' }],
      ...overrides,
    });

  beforeEach(async () => {
    process.env.INTERNAL_SECRET = 'unit-test-internal-secret-min-32-chars!!';
    delete process.env.ORDER_PAYMENT_TIMEOUT_MINUTES;
    orders.clear();
    orderRepository = {
      find: jest.fn(),
      findOne: jest.fn().mockImplementation(({ where }) => Promise.resolve(orders.get(where.id) ?? null)),
      save: jest.fn().mockImplementation((o) => Promise.resolve(o)),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [OrderController],
      providers: [
        { provide: getRepositoryToken(Order), useValue: orderRepository },
        { provide: getRepositoryToken(OrderItem), useValue: {} },
        { provide: JwtService, useValue: { verify: jest.fn() } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(OrderController);
    jest.clearAllMocks();
    mockedAxios.post.mockResolvedValue({ data: { success: true }, status: 200 } as any);
  });

  it('Mặc định chờ thanh toán 15 phút, đổi được qua ORDER_PAYMENT_TIMEOUT_MINUTES', () => {
    expect(getPaymentTimeoutMinutes()).toBe(15);
    process.env.ORDER_PAYMENT_TIMEOUT_MINUTES = '30';
    expect(getPaymentTimeoutMinutes()).toBe(30);
    process.env.ORDER_PAYMENT_TIMEOUT_MINUTES = 'abc';
    expect(getPaymentTimeoutMinutes()).toBe(15);
  });

  it('Chỉ tìm đơn PENDING, không phải COD, tạo trước mốc hết hạn', async () => {
    orderRepository.find.mockResolvedValue([]);
    const now = new Date('2026-11-30T10:00:00Z');

    await controller.expireUnpaidOrders(now);

    const { where } = orderRepository.find.mock.calls[0][0];
    expect(where.status).toBe(OrderStatus.PENDING);
    expect(where.payment_method._type).toBe('not');
    expect(where.payment_method._value).toBe('COD');
    expect(where.created_at._type).toBe('lessThan');
    expect(where.created_at._value.toISOString()).toBe('2026-11-30T09:45:00.000Z');
  });

  it('Đơn quá hạn bị huỷ và gọi release-stock trả hàng đang giữ về kho', async () => {
    addOrder('ord-exp-1');
    orderRepository.find.mockResolvedValue([{ id: 'ord-exp-1' }]);

    const cancelled = await controller.expireUnpaidOrders();

    expect(cancelled).toEqual(['ord-exp-1']);
    expect(orders.get('ord-exp-1').status).toBe(OrderStatus.CANCELLED);
    const release = mockedAxios.post.mock.calls.find(([url]) => String(url).includes('/inventory/release-stock'));
    expect(release).toBeDefined();
    expect(release![1]).toEqual({
      branchId: 'br-01',
      referenceId: 'ord-exp-1',
      items: [{ productId: 'prod-001', quantity: 2 }],
    });
    // Không gọi return-stock vì đơn PENDING chưa trừ kho chính thức
    expect(mockedAxios.post.mock.calls.some(([url]) => String(url).includes('/inventory/return-stock'))).toBe(false);
  });

  it('Đơn quá hạn có voucher -> hoàn lượt dùng voucher', async () => {
    addOrder('ord-exp-2', { voucher_code: 'CSM20K' } as any);
    orderRepository.find.mockResolvedValue([{ id: 'ord-exp-2' }]);

    await controller.expireUnpaidOrders();

    const release = mockedAxios.post.mock.calls.find(([url]) => String(url).includes('/vouchers/release'));
    expect(release![1]).toEqual({ code: 'CSM20K', userId: 'usr-001', orderId: 'ord-exp-2' });
  });

  it('Đơn vừa được thanh toán (đã PAID) lúc quét -> bỏ qua, không huỷ, các đơn khác vẫn xử lý', async () => {
    addOrder('ord-paid', { status: OrderStatus.PAID });
    addOrder('ord-exp-3');
    orderRepository.find.mockResolvedValue([{ id: 'ord-paid' }, { id: 'ord-exp-3' }]);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    const cancelled = await controller.expireUnpaidOrders();

    expect(cancelled).toEqual(['ord-exp-3']);
    expect(orders.get('ord-paid').status).toBe(OrderStatus.PAID);
  });
});

import axios from 'axios';
import { DataSource } from 'typeorm';
import { OrderController } from '../../apps/order-service/src/order.controller';
import { Order, OrderStatus } from '../../apps/order-service/src/entities/order.entity';
import { OrderItem } from '../../apps/order-service/src/entities/order-item.entity';
import { OrderReview } from '../../apps/order-service/src/entities/order-review.entity';
import { OutboxEvent } from '../../apps/order-service/src/entities/outbox-event.entity';
import { StoreSetting } from '../../apps/order-service/src/entities/store-setting.entity';
import { OrderEventsService } from '../../apps/order-service/src/messaging/order-events.service';
import { createTestDatabase } from './test-database';

describe('Đơn hàng trên MySQL thật', () => {
  let dataSource: DataSource;
  let drop: () => Promise<void>;
  let events: OrderEventsService;

  beforeAll(async () => {
    ({ dataSource, drop } = await createTestDatabase('order', [Order, OrderItem, OrderReview, StoreSetting, OutboxEvent]));
    events = new OrderEventsService(dataSource.getRepository(OutboxEvent), dataSource);
  });

  afterAll(() => drop?.());

  const newOrder = (extra: Partial<Order> = {}) =>
    dataSource.getRepository(Order).create({
      user_id: 'u1',
      branch_id: 'b1',
      total_amount: 10000,
      status: OrderStatus.PENDING,
      shipping_address: '1 Võ Văn Ngân, Thủ Đức',
      recipient_name: 'Khách Thử',
      recipient_phone: '0900000000',
      ...extra,
    } as Partial<Order>) as Order;

  it('lưu đủ thông tin giao hàng và sự kiện trong cùng một transaction', async () => {
    const saved = await events.createOrder(newOrder());
    const read = await dataSource.getRepository(Order).findOneByOrFail({ id: saved.id });
    expect(read).toMatchObject({ shipping_address: '1 Võ Văn Ngân, Thủ Đức', recipient_name: 'Khách Thử', recipient_phone: '0900000000' });
    expect(await dataSource.getRepository(OutboxEvent).countBy({ aggregate_id: saved.id })).toBe(1);
  });

  it('bấm đặt hàng 10 lần cùng lúc với một mã chống trùng chỉ tạo một đơn và một sự kiện', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () => events.createOrder(newOrder({ idempotency_key: 'checkout-key-1' } as Partial<Order>))),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const orders = await dataSource.getRepository(Order).findBy({ idempotency_key: 'checkout-key-1' } as any);
    expect(orders).toHaveLength(1);
    expect(await dataSource.getRepository(OutboxEvent).countBy({ aggregate_id: orders[0].id })).toBe(1);
  });

  it('trả tiền và huỷ cùng lúc: chỉ một chuyển trạng thái thành công', async () => {
    for (let i = 0; i < 10; i++) {
      const order = await events.createOrder(newOrder());
      const results = await Promise.all([
        events.transitionOrder(order, OrderStatus.PENDING, { status: OrderStatus.PAID }),
        events.transitionOrder(order, OrderStatus.PENDING, { status: OrderStatus.CANCELLED }),
      ]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await dataSource.getRepository(OutboxEvent).countBy({ aggregate_id: order.id })).toBe(2);
    }
  });

  it('huỷ đơn lúc service khác tạm ngưng: ghi lại bước còn thiếu, job làm nốt đúng các bước đó', async () => {
    const controller = new OrderController(
      dataSource.getRepository(Order), dataSource.getRepository(OrderItem), undefined, undefined, events,
    );
    const post = jest.spyOn(axios, 'post');
    const pending = async (id: string) =>
      (await dataSource.getRepository(Order).findOneOrFail({ where: { id }, select: ['id', 'pending_compensations'] })).pending_compensations;
    const stepsCalled = () => post.mock.calls.map(([url]) => String(url).split('/').pop()).sort();

    const order = newOrder({ status: OrderStatus.PAID, payment_method: 'ATM', voucher_code: 'CSM20K' });
    order.items = [
      { product_id: 'p1', product_name_snapshot: 'Milo', price_snapshot: 10000, quantity: 1, item_type: 'PRODUCT' } as OrderItem,
    ];
    const saved = await events.createOrder(order);

    post.mockImplementation((url: string) =>
      /return-stock|refund-required/.test(url) ? Promise.reject(new Error('ECONNREFUSED')) : Promise.resolve({ data: {} }),
    );
    const cancelled = await controller.updateOrderStatus(
      saved.id, { status: OrderStatus.CANCELLED }, { user: { id: 'admin', role: 'ADMIN' }, headers: {} },
    );
    expect(cancelled.status).toBe(OrderStatus.CANCELLED);
    expect(cancelled).not.toHaveProperty('pending_compensations');
    expect(await pending(saved.id)).toEqual(['STOCK', 'REFUND']);

    // Chưa đủ một phút thì nhường cho lệnh huỷ; service vẫn ngưng thì giữ nguyên danh sách
    post.mockClear();
    expect(await controller.resumeCompensations(new Date())).toEqual([]);
    expect(post).not.toHaveBeenCalled();
    const later = new Date(Date.now() + 5 * 60_000);
    expect(await controller.resumeCompensations(later)).toEqual([]);
    expect(await pending(saved.id)).toEqual(['STOCK', 'REFUND']);

    post.mockReset().mockResolvedValue({ data: {} });
    expect(await controller.resumeCompensations(later)).toEqual([saved.id]);
    expect(stepsCalled()).toEqual(['refund-required', 'return-stock']);
    expect(await pending(saved.id)).toEqual([]);

    post.mockClear();
    expect(await controller.resumeCompensations(later)).toEqual([]);
    expect(post).not.toHaveBeenCalled();
    post.mockRestore();
  });
});

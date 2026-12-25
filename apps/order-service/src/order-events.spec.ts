import { HttpStatus } from '@nestjs/common';
import { EVENTS_EXCHANGE, EVENT_TYPES } from '@csm/config';
import { OrderEventsService, buildOrderEventPayload } from './messaging/order-events.service';
import { Order, OrderStatus } from './entities/order.entity';
import { OutboxEvent, OutboxStatus } from './entities/outbox-event.entity';
import { OrderController } from './order.controller';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'order-evt-01',
    user_id: 'user-01',
    branch_id: 'br-01',
    total_amount: 99000 as any,
    payment_method: 'COD',
    status: OrderStatus.CONFIRMED,
    items: [],
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  } as Order;
}

function makeOutboxRepo(rows: OutboxEvent[] = []) {
  return {
    rows,
    create: jest.fn((data) => data),
    save: jest.fn((data) => Promise.resolve(data)),
    find: jest.fn(() => Promise.resolve(rows.filter((r) => r.status === OutboxStatus.PENDING))),
    update: jest.fn((id, patch) => {
      const row = rows.find((r) => r.id === id);
      if (row) Object.assign(row, patch);
      return Promise.resolve({ affected: row ? 1 : 0 });
    }),
    count: jest.fn(() => Promise.resolve(rows.filter((r) => r.status === OutboxStatus.PENDING).length)),
    delete: jest.fn(() => Promise.resolve({ affected: 0 })),
  };
}

function pendingEvent(id: string, type: string = EVENT_TYPES.ORDER_STATUS_CHANGED): OutboxEvent {
  return {
    id,
    event_type: type,
    aggregate_id: 'order-evt-01',
    payload: { orderId: 'order-evt-01', status: 'PAID' },
    status: OutboxStatus.PENDING,
    attempts: 0,
    created_at: new Date(),
  } as OutboxEvent;
}

describe('Order events - Transactional Outbox + relay RabbitMQ', () => {
  it('payload sự kiện chỉ chứa thông tin cần thiết của đơn', () => {
    const payload = buildOrderEventPayload(makeOrder({ status: OrderStatus.PAID }), {
      oldStatus: OrderStatus.CONFIRMED,
    });
    expect(payload).toEqual(
      expect.objectContaining({
        orderId: 'order-evt-01',
        userId: 'user-01',
        status: OrderStatus.PAID,
        oldStatus: OrderStatus.CONFIRMED,
        totalAmount: 99000,
        paymentMethod: 'COD',
      }),
    );
  });

  function makeService(affected = 1) {
    const manager = {
      save: jest.fn((_target, entity) => Promise.resolve(entity)),
      update: jest.fn().mockResolvedValue({ affected }),
    };
    const dataSource = { transaction: jest.fn((fn) => fn(manager)) };
    return { manager, dataSource, service: new OrderEventsService(makeOutboxRepo() as any, dataSource as any) };
  }

  it('đơn mới và sự kiện order.created nằm trong CÙNG một transaction, sự kiện chờ Saga xong mới gửi', async () => {
    const { manager, dataSource, service } = makeService();
    await service.createOrder(makeOrder());

    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(manager.save.mock.calls[0][0]).toBe(Order);
    const [target, event] = manager.save.mock.calls[1];
    expect(target).toBe(OutboxEvent);
    expect(event).toEqual(
      expect.objectContaining({
        event_type: EVENT_TYPES.ORDER_CREATED,
        aggregate_id: 'order-evt-01',
        status: OutboxStatus.PENDING,
      }),
    );
    expect(event.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(event.available_at.getTime()).toBeGreaterThan(Date.now() + 30_000);
  });

  it('chuyển trạng thái chỉ ghi khi đơn còn ở trạng thái cũ, kèm sự kiện cùng transaction', async () => {
    const { manager, dataSource, service } = makeService();
    const ok = await service.transitionOrder(makeOrder(), OrderStatus.CONFIRMED, { status: OrderStatus.PAID });

    expect(ok).toBe(true);
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(manager.update).toHaveBeenCalledWith(
      Order,
      { id: 'order-evt-01', status: OrderStatus.CONFIRMED },
      { status: OrderStatus.PAID },
    );
    expect(manager.save.mock.calls[0][1].payload).toEqual(
      expect.objectContaining({ status: OrderStatus.PAID, oldStatus: OrderStatus.CONFIRMED }),
    );
  });

  it('đơn đã bị đổi trạng thái ở nơi khác thì trả về false và không ghi sự kiện', async () => {
    const { manager, service } = makeService(0);
    await expect(
      service.transitionOrder(makeOrder(), OrderStatus.CONFIRMED, { status: OrderStatus.PAID }),
    ).resolves.toBe(false);
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('transaction lỗi thì không có gì được lưu (lỗi ném ra cho controller)', async () => {
    const dataSource = { transaction: jest.fn(() => Promise.reject(new Error('deadlock'))) };
    const service = new OrderEventsService(makeOutboxRepo() as any, dataSource as any);
    await expect(service.createOrder(makeOrder())).rejects.toThrow('deadlock');
  });

  it('chưa kết nối RabbitMQ thì sự kiện nằm lại trong outbox', async () => {
    const repo = makeOutboxRepo([pendingEvent('e1')]);
    const service = new OrderEventsService(repo as any, {} as any);
    await expect(service.flushOutbox()).resolves.toBe(0);
    expect(repo.rows[0].status).toBe(OutboxStatus.PENDING);
    await expect(service.countPending()).resolves.toBe(1);
  });

  it('relay publish đúng thứ tự, message persistent có messageId, broker ack mới đánh dấu SENT', async () => {
    const repo = makeOutboxRepo([pendingEvent('e1', EVENT_TYPES.ORDER_CREATED), pendingEvent('e2')]);
    const service = new OrderEventsService(repo as any, {} as any);
    const channel = {
      publish: jest.fn((_ex, _rk, _content, _opts, cb) => cb()),
    };
    (service as any).channel = channel;

    await expect(service.flushOutbox()).resolves.toBe(2);
    expect(channel.publish.mock.calls.map((c) => c[1])).toEqual([
      EVENT_TYPES.ORDER_CREATED,
      EVENT_TYPES.ORDER_STATUS_CHANGED,
    ]);
    const [exchange, , content, options] = channel.publish.mock.calls[0];
    expect(exchange).toBe(EVENTS_EXCHANGE);
    expect(JSON.parse(content.toString())).toEqual(expect.objectContaining({ orderId: 'order-evt-01' }));
    expect(options).toEqual(expect.objectContaining({ persistent: true, messageId: 'e1' }));
    expect(repo.rows.every((r) => r.status === OutboxStatus.SENT)).toBe(true);
    expect(repo.rows[0].sent_at).toBeInstanceOf(Date);
  });

  it('broker từ chối thì giữ PENDING, tăng số lần thử và dừng lượt để giữ thứ tự', async () => {
    const repo = makeOutboxRepo([pendingEvent('e1'), pendingEvent('e2')]);
    const service = new OrderEventsService(repo as any, {} as any);
    const channel = { publish: jest.fn((_ex, _rk, _c, _o, cb) => cb(new Error('nack'))) };
    (service as any).channel = channel;

    await expect(service.flushOutbox()).resolves.toBe(0);
    expect(channel.publish).toHaveBeenCalledTimes(1);
    expect(repo.rows[0]).toEqual(
      expect.objectContaining({ status: OutboxStatus.PENDING, attempts: 1, last_error: 'nack' }),
    );
    expect(repo.rows[1].attempts).toBe(0);
  });

  it('mở sự kiện order.created lỗi chỉ log, không làm hỏng đặt hàng', async () => {
    const repo = makeOutboxRepo();
    repo.update.mockRejectedValueOnce(new Error('DB lỗi'));
    const service = new OrderEventsService(repo as any, {} as any);
    await expect(service.publishCreated('order-evt-01')).resolves.toBeUndefined();
  });
});

describe('OrderController dùng outbox khi đổi trạng thái', () => {
  it('đổi trạng thái thì ghi có điều kiện theo trạng thái cũ', async () => {
    const order = makeOrder({ status: OrderStatus.CONFIRMED, payment_method: 'MOMO' });
    const orderRepository = {
      findOne: jest.fn().mockResolvedValue({ ...order }),
      save: jest.fn(),
    };
    const orderEvents = {
      transitionOrder: jest.fn().mockResolvedValue(true),
    };
    const controller = new OrderController(
      orderRepository as any,
      {} as any,
      undefined,
      undefined,
      orderEvents as any,
    );
    const internalReq = { headers: { 'x-internal-secret': (process.env.INTERNAL_SECRET = 'x'.repeat(40)) } };

    const result: any = await controller.updateOrderStatus(order.id, { status: OrderStatus.PAID } as any, internalReq);

    expect(result.status).toBe(OrderStatus.PAID);
    expect(orderRepository.save).not.toHaveBeenCalled();
    expect(orderEvents.transitionOrder).toHaveBeenCalledWith(
      expect.objectContaining({ id: order.id }),
      OrderStatus.CONFIRMED,
      expect.objectContaining({ status: OrderStatus.PAID, paid_at: expect.any(Date) }),
      expect.objectContaining({ from_status: OrderStatus.CONFIRMED, to_status: OrderStatus.PAID, actor_role: 'SYSTEM' }),
    );
  });

  it('health báo trạng thái RabbitMQ và số sự kiện còn chờ', async () => {
    const orderEvents = { isConnected: () => false, countPending: () => Promise.resolve(4) };
    const controller = new OrderController({} as any, {} as any, undefined, undefined, orderEvents as any);
    await expect(controller.getHealth()).resolves.toEqual({
      status: 'ok',
      service: 'order-service',
      messaging: { rabbitmq: 'disconnected', pendingEvents: 4 },
    });
    expect(HttpStatus.OK).toBe(200);
  });
});

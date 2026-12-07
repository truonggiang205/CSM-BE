import {
  EVENT_TYPES,
  NOTIFICATION_DLQ,
  NOTIFICATION_RETRY_QUEUE,
  RETRY_COUNT_HEADER,
} from '@csm/config';
import { OrderEventsConsumer } from './messaging/order-events.consumer';
import { PermanentEventError } from './notification.service';

function makeChannel() {
  return {
    ack: jest.fn(),
    sendToQueue: jest.fn((_q: string, _c: Buffer, _o: any, cb: (err?: any) => void) => cb()),
  };
}

function makeMessage(content: string, headers: Record<string, unknown> = {}) {
  return {
    content: Buffer.from(content),
    fields: { routingKey: EVENT_TYPES.ORDER_STATUS_CHANGED },
    properties: {
      messageId: 'evt-100',
      type: EVENT_TYPES.ORDER_STATUS_CHANGED,
      contentType: 'application/json',
      headers,
    },
  };
}

const payload = JSON.stringify({ orderId: 'o-1', userId: 'u-1', status: 'PAID', totalAmount: 50000 });

describe('Notification consumer RabbitMQ (ack / retry / DLQ)', () => {
  const env = { ...process.env };
  let service: { handleOrderEvent: jest.Mock };
  let consumer: OrderEventsConsumer;

  beforeEach(() => {
    process.env.RABBITMQ_MAX_RETRIES = '3';
    process.env.RABBITMQ_RETRY_DELAY_MS = '2000';
    service = { handleOrderEvent: jest.fn().mockResolvedValue('created') };
    consumer = new OrderEventsConsumer(service as any);
  });

  afterAll(() => {
    process.env = env;
  });

  it('xử lý thành công thì ack, truyền đúng messageId làm khoá chống trùng', async () => {
    const ch = makeChannel();
    const msg = makeMessage(payload);
    await expect(consumer.handleMessage(ch, msg)).resolves.toBe('ack');
    expect(service.handleOrderEvent).toHaveBeenCalledWith(
      'evt-100',
      EVENT_TYPES.ORDER_STATUS_CHANGED,
      expect.objectContaining({ orderId: 'o-1', status: 'PAID' }),
    );
    expect(ch.ack).toHaveBeenCalledWith(msg);
    expect(ch.sendToQueue).not.toHaveBeenCalled();
  });

  it('lỗi tạm thời thì gửi sang queue retry với số lần thử tăng dần rồi mới ack', async () => {
    service.handleOrderEvent.mockRejectedValueOnce(new Error('DB tạm mất kết nối'));
    const ch = makeChannel();
    const msg = makeMessage(payload, { [RETRY_COUNT_HEADER]: 1 });
    await expect(consumer.handleMessage(ch, msg)).resolves.toBe('retry');
    const [queue, , options] = ch.sendToQueue.mock.calls[0];
    expect(queue).toBe(NOTIFICATION_RETRY_QUEUE);
    expect(options.persistent).toBe(true);
    expect(options.messageId).toBe('evt-100');
    expect(options.headers[RETRY_COUNT_HEADER]).toBe(2);
    // Thời gian chờ đặt theo từng message (RABBITMQ_RETRY_DELAY_MS = 2000)
    expect(options.expiration).toBe('2000');
    expect(ch.ack).toHaveBeenCalledWith(msg);
  });

  it('quá số lần thử lại thì chuyển vào DLQ', async () => {
    service.handleOrderEvent.mockRejectedValueOnce(new Error('vẫn lỗi'));
    const ch = makeChannel();
    await expect(consumer.handleMessage(ch, makeMessage(payload, { [RETRY_COUNT_HEADER]: 3 }))).resolves.toBe(
      'dead-letter',
    );
    expect(ch.sendToQueue.mock.calls[0][0]).toBe(NOTIFICATION_DLQ);
    expect(ch.sendToQueue.mock.calls[0][2].headers['x-csm-dead-reason']).toContain('Quá 3 lần');
    expect(ch.sendToQueue.mock.calls[0][2].expiration).toBeUndefined();
  });

  it('lỗi vĩnh viễn (thiếu dữ liệu) vào thẳng DLQ, không retry', async () => {
    service.handleOrderEvent.mockRejectedValueOnce(new PermanentEventError('thiếu userId'));
    const ch = makeChannel();
    await expect(consumer.handleMessage(ch, makeMessage(payload))).resolves.toBe('dead-letter');
    expect(ch.sendToQueue.mock.calls[0][0]).toBe(NOTIFICATION_DLQ);
  });

  it('nội dung không phải JSON vào DLQ, không gọi xử lý', async () => {
    const ch = makeChannel();
    await expect(consumer.handleMessage(ch, makeMessage('{hỏng'))).resolves.toBe('dead-letter');
    expect(service.handleOrderEvent).not.toHaveBeenCalled();
    expect(ch.ack).toHaveBeenCalled();
  });

  it('broker không xác nhận bản sao thì KHÔNG ack bản gốc (message không bị mất)', async () => {
    service.handleOrderEvent.mockRejectedValueOnce(new Error('lỗi tạm'));
    const ch = makeChannel();
    ch.sendToQueue.mockImplementationOnce((_q, _c, _o, cb) => cb(new Error('nack')));
    await expect(consumer.handleMessage(ch, makeMessage(payload))).rejects.toThrow('nack');
    expect(ch.ack).not.toHaveBeenCalled();
  });

  it('message không có messageId thì dùng hash nội dung làm khoá chống trùng', async () => {
    const ch = makeChannel();
    const msg = makeMessage(payload);
    delete (msg.properties as any).messageId;
    await consumer.handleMessage(ch, msg);
    const again = makeMessage(payload);
    delete (again.properties as any).messageId;
    await consumer.handleMessage(ch, again);
    const [id1] = service.handleOrderEvent.mock.calls[0];
    const [id2] = service.handleOrderEvent.mock.calls[1];
    expect(id1).toMatch(/^sha1:/);
    expect(id1).toBe(id2);
  });
});

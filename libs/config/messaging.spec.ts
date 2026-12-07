import {
  EVENTS_EXCHANGE,
  NOTIFICATION_DLQ,
  NOTIFICATION_QUEUE,
  NOTIFICATION_RETRY_QUEUE,
  assertNotificationTopology,
  getRabbitConfig,
  maskAmqpUrl,
} from './index';

describe('Cấu hình RabbitMQ dùng chung', () => {
  it('đọc cấu hình từ env, giá trị sai thì dùng mặc định', () => {
    expect(getRabbitConfig({})).toEqual({ url: '', prefetch: 10, retryDelayMs: 10000, maxRetries: 5 });
    expect(
      getRabbitConfig({
        RABBITMQ_URL: ' amqp://u:p@rabbitmq:5672 ',
        RABBITMQ_PREFETCH: '3',
        RABBITMQ_RETRY_DELAY_MS: 'abc',
        RABBITMQ_MAX_RETRIES: '-1',
      }),
    ).toEqual({ url: 'amqp://u:p@rabbitmq:5672', prefetch: 3, retryDelayMs: 10000, maxRetries: 5 });
  });

  it('không in mật khẩu ra log', () => {
    expect(maskAmqpUrl('amqp://csm:sieu-bi-mat@rabbitmq:5672')).not.toContain('sieu-bi-mat'); // gitleaks:allow
    expect(maskAmqpUrl('khong phai url')).toBe('amqp://***');
  });

  it('khai báo topology durable: exchange topic, queue chính, retry (hết hạn thì quay lại queue chính), DLQ', async () => {
    const channel = {
      assertExchange: jest.fn().mockResolvedValue({}),
      assertQueue: jest.fn().mockResolvedValue({}),
      bindQueue: jest.fn().mockResolvedValue({}),
    };
    await assertNotificationTopology(channel);

    expect(channel.assertExchange).toHaveBeenCalledWith(EVENTS_EXCHANGE, 'topic', { durable: true });
    const queues = Object.fromEntries(channel.assertQueue.mock.calls.map(([name, opts]) => [name, opts]));
    expect(queues[NOTIFICATION_QUEUE]).toEqual({ durable: true });
    expect(queues[NOTIFICATION_DLQ]).toEqual({ durable: true });
    expect(queues[NOTIFICATION_RETRY_QUEUE]).toEqual({
      durable: true,
      // Không đặt x-message-ttl ở queue: đổi thời gian chờ không làm lỗi PRECONDITION_FAILED
      arguments: {
        'x-dead-letter-exchange': '',
        'x-dead-letter-routing-key': NOTIFICATION_QUEUE,
      },
    });
    expect(channel.bindQueue).toHaveBeenCalledWith(NOTIFICATION_QUEUE, EVENTS_EXCHANGE, 'order.*');
  });
});

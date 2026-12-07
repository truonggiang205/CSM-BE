/**
 * Cấu hình RabbitMQ dùng chung cho các service (hướng sự kiện, bất đồng bộ).
 *
 * Topology:
 *   exchange `csm.events` (topic, durable)
 *     ├─ routing key `order.*` ──> queue `notification.order-events` (durable)
 *     │     lỗi xử lý  ──> queue `notification.order-events.retry` (hết hạn từng message) ──> quay lại queue chính
 *     │     quá số lần ──> queue `notification.order-events.dlq` (giữ lại để xem / xử lý tay)
 *
 * Lưu ý: chỉ dùng cho sự kiện KHÔNG cần chờ kết quả (thông báo, thống kê...).
 * Saga đặt hàng (trừ kho, thanh toán, rollback) vẫn gọi HTTP đồng bộ vì cần kết quả ngay.
 */

const EVENTS_EXCHANGE = 'csm.events';

const EVENT_TYPES = {
  ORDER_CREATED: 'order.created',
  ORDER_STATUS_CHANGED: 'order.status_changed',
};

const NOTIFICATION_QUEUE = 'notification.order-events';
const NOTIFICATION_RETRY_QUEUE = `${NOTIFICATION_QUEUE}.retry`;
const NOTIFICATION_DLQ = `${NOTIFICATION_QUEUE}.dlq`;

/** Header đếm số lần đã thử lại một message */
const RETRY_COUNT_HEADER = 'x-csm-retry-count';

function toPositiveInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** Đọc cấu hình RabbitMQ từ biến môi trường. url rỗng = tắt messaging (vd. chạy unit test). */
function getRabbitConfig(env = process.env) {
  return {
    url: (env.RABBITMQ_URL || '').trim(),
    prefetch: toPositiveInt(env.RABBITMQ_PREFETCH, 10),
    retryDelayMs: toPositiveInt(env.RABBITMQ_RETRY_DELAY_MS, 10_000),
    maxRetries: toPositiveInt(env.RABBITMQ_MAX_RETRIES, 5),
  };
}

/** Ẩn mật khẩu khi in URL ra log */
function maskAmqpUrl(url) {
  try {
    const u = new URL(url);
    if (u.password) u.password = '***';
    return u.toString();
  } catch {
    return 'amqp://***';
  }
}

/**
 * Kết nối RabbitMQ có tự kết nối lại (amqplib recovery, backoff mũ).
 * `setup(model)` được gọi sau MỖI lần (re)connect để khai báo lại topology / channel / consumer.
 * Không chờ kết nối đầu tiên: service vẫn khởi động được khi broker chưa sẵn sàng.
 */
async function connectRabbit({ url, name, setup, logger = console }) {
  // Nạp lười: service không dùng messaging thì không cần amqplib
  const amqp = require('amqplib');
  const connection = await amqp.connect(url, {
    clientProperties: { connection_name: name },
    heartbeat: 30,
    recovery: {
      waitForConnect: false,
      initialDelay: 500,
      maxDelay: 15_000,
      factor: 2,
      jitter: 0.2,
      maxRetries: Infinity,
      setup,
    },
  });
  connection.on('connect', () => logger.log(`[${name}] Đã kết nối RabbitMQ ${maskAmqpUrl(url)}`));
  connection.on('disconnect', (err) =>
    logger.warn(`[${name}] Mất kết nối RabbitMQ: ${err?.message || err}. Đang thử kết nối lại...`),
  );
  connection.on('connect-failed', (err) =>
    logger.warn(`[${name}] Chưa kết nối được RabbitMQ: ${err?.message || err}`),
  );
  connection.on('error', (err) => logger.warn(`[${name}] Lỗi RabbitMQ: ${err?.message || err}`));
  connection.on('handler-error', (err, event) =>
    logger.error(`[${name}] Lỗi trong listener ${event}: ${err?.message || err}`),
  );
  return connection;
}

/** Khai báo exchange sự kiện chung (idempotent, gọi nhiều lần không sao) */
async function assertEventsExchange(channel) {
  await channel.assertExchange(EVENTS_EXCHANGE, 'topic', { durable: true });
}

/**
 * Khai báo queue chính + retry + DLQ của notification-service.
 * Queue retry KHÔNG đặt x-message-ttl (đổi RABBITMQ_RETRY_DELAY_MS về sau sẽ làm assertQueue lỗi
 * PRECONDITION_FAILED). Thời gian chờ đặt theo từng message bằng `expiration` lúc chuyển sang retry.
 */
async function assertNotificationTopology(channel) {
  await assertEventsExchange(channel);
  await channel.assertQueue(NOTIFICATION_DLQ, { durable: true });
  // Queue retry không có consumer: message nằm chờ hết hạn rồi bị dead-letter quay về queue chính
  await channel.assertQueue(NOTIFICATION_RETRY_QUEUE, {
    durable: true,
    arguments: {
      'x-dead-letter-exchange': '',
      'x-dead-letter-routing-key': NOTIFICATION_QUEUE,
    },
  });
  await channel.assertQueue(NOTIFICATION_QUEUE, { durable: true });
  await channel.bindQueue(NOTIFICATION_QUEUE, EVENTS_EXCHANGE, 'order.*');
}

module.exports = {
  EVENTS_EXCHANGE,
  EVENT_TYPES,
  NOTIFICATION_QUEUE,
  NOTIFICATION_RETRY_QUEUE,
  NOTIFICATION_DLQ,
  RETRY_COUNT_HEADER,
  getRabbitConfig,
  maskAmqpUrl,
  connectRabbit,
  assertEventsExchange,
  assertNotificationTopology,
};

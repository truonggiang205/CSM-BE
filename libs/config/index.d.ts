export interface ConditionalSecretRule {
  key: string;
  reason: string;
  when: (config: Record<string, any>) => boolean;
}

export interface EnvValidatorOptions {
  serviceName: string;
  requiredDbUrl?: string;
  requiredSecrets?: string[];
  conditionalSecrets?: ConditionalSecretRule[];
}

export declare const MIN_SECRET_LENGTH: number;

export declare function createEnvValidator(
  options: EnvValidatorOptions,
): (config: Record<string, any>) => Record<string, any>;

export declare function requireEnv(name: string): string;

export declare const GATEWAY_AUTH_HEADER: string;

/** Middleware Express: chỉ tin header x-user-* khi đến từ API Gateway hoặc service nội bộ */
export declare function trustGatewayIdentityHeaders(): (req: any, res: any, next: () => void) => void;

// ===== RabbitMQ (libs/config/messaging.js) =====
export declare const EVENTS_EXCHANGE: string;
export declare const EVENT_TYPES: {
  ORDER_CREATED: 'order.created';
  ORDER_STATUS_CHANGED: 'order.status_changed';
};
export declare const NOTIFICATION_QUEUE: string;
export declare const NOTIFICATION_RETRY_QUEUE: string;
export declare const NOTIFICATION_DLQ: string;
export declare const RETRY_COUNT_HEADER: string;

export interface RabbitConfig {
  /** Rỗng = tắt messaging */
  url: string;
  prefetch: number;
  retryDelayMs: number;
  maxRetries: number;
}

export declare function getRabbitConfig(env?: Record<string, string | undefined>): RabbitConfig;
export declare function maskAmqpUrl(url: string): string;

export interface ConnectRabbitOptions {
  url: string;
  name: string;
  /** Gọi sau mỗi lần (re)connect để khai báo lại channel / topology / consumer */
  setup: (model: any) => Promise<void>;
  logger?: Pick<Console, 'log' | 'warn' | 'error'>;
}

export declare function connectRabbit(options: ConnectRabbitOptions): Promise<any>;
export declare function assertEventsExchange(channel: any): Promise<void>;
export declare function assertNotificationTopology(channel: any): Promise<void>;

/** Tạo database trong chuỗi kết nối nếu chưa có (chạy trước khi khởi tạo TypeORM) */
export function ensureDatabase(dbUrl?: string): Promise<void>;

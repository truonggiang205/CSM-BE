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

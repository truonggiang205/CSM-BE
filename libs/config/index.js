const { isIn, isNotEmpty, isString, minLength } = require('class-validator');

const VALID_NODE_ENVS = ['development', 'test', 'production'];
const MIN_SECRET_LENGTH = 32;

/**
 * Tạo hàm validate cấu hình môi trường cho ConfigModule.forRoot({ validate }).
 * Chỉ báo TÊN biến bị thiếu hoặc không hợp lệ, tuyệt đối không in giá trị.
 */
function createEnvValidator(options) {
  const {
    serviceName,
    requiredDbUrl,
    requiredSecrets = [],
    conditionalSecrets = [],
  } = options;

  return function validateEnv(config) {
    const errors = [];

    const nodeEnv = config.NODE_ENV;
    if (nodeEnv !== undefined && nodeEnv !== '' && !isIn(nodeEnv, VALID_NODE_ENVS)) {
      errors.push(`NODE_ENV (giá trị hợp lệ: ${VALID_NODE_ENVS.join(', ')})`);
    }

    if (requiredDbUrl) {
      const dbVal = config[requiredDbUrl];
      if (!isString(dbVal) || !isNotEmpty(dbVal.trim()) || !dbVal.startsWith('mysql://')) {
        errors.push(`${requiredDbUrl} (bắt buộc, định dạng mysql://...)`);
      }
    }

    for (const secretKey of requiredSecrets) {
      const val = config[secretKey];
      if (!isString(val) || !isNotEmpty(val.trim())) {
        errors.push(`${secretKey} (bắt buộc, thiếu giá trị)`);
      } else if (val.startsWith('CHANGE_ME_')) {
        errors.push(`${secretKey} (vẫn đang dùng giá trị giữ chỗ CHANGE_ME_*)`);
      } else if (!minLength(val, MIN_SECRET_LENGTH)) {
        errors.push(`${secretKey} (tối thiểu ${MIN_SECRET_LENGTH} ký tự)`);
      }
    }

    for (const rule of conditionalSecrets) {
      if (rule.when(config)) {
        const val = config[rule.key];
        if (!isString(val) || !isNotEmpty(val.trim())) {
          errors.push(`${rule.key} (bắt buộc khi ${rule.reason})`);
        } else if (val.startsWith('CHANGE_ME_')) {
          errors.push(`${rule.key} (vẫn đang dùng giá trị giữ chỗ CHANGE_ME_*)`);
        } else if (!minLength(val, MIN_SECRET_LENGTH)) {
          errors.push(`${rule.key} (tối thiểu ${MIN_SECRET_LENGTH} ký tự)`);
        }
      }
    }

    if (errors.length > 0) {
      throw new Error(
        `[ConfigValidationError] [${serviceName}] Cấu hình môi trường không hợp lệ:\n - ${errors.join('\n - ')}`
      );
    }

    return config;
  };
}

/**
 * Đọc biến môi trường bắt buộc tại runtime; ném lỗi nêu tên biến nếu thiếu.
 */
function requireEnv(name) {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`[ConfigError] Thiếu biến môi trường bắt buộc: ${name}`);
  }
  return value;
}

const IDENTITY_HEADERS = ['x-user-id', 'x-user-email', 'x-user-role', 'x-branch-id'];
const GATEWAY_AUTH_HEADER = 'x-gateway-auth';

/**
 * Middleware cho các microservice phía sau API Gateway.
 * Header danh tính (x-user-id, x-user-role, ...) chỉ được tin khi request đến từ Gateway
 * (kèm x-gateway-auth) hoặc từ service nội bộ (kèm x-internal-secret) đúng INTERNAL_SECRET.
 * Mọi request khác (ví dụ gọi thẳng vào cổng 3002/3004) bị xoá các header này để không giả mạo được quyền ADMIN.
 */
function trustGatewayIdentityHeaders() {
  return function (req, _res, next) {
    const secret = process.env.INTERNAL_SECRET;
    const headers = req.headers || {};
    const trusted =
      Boolean(secret) && (headers[GATEWAY_AUTH_HEADER] === secret || headers['x-internal-secret'] === secret);
    if (!trusted) {
      for (const h of IDENTITY_HEADERS) delete headers[h];
    }
    delete headers[GATEWAY_AUTH_HEADER];
    next();
  };
}

/**
 * Tự tạo database của service nếu chưa có: volume MySQL cũ (tạo trước khi init.sql thêm schema mới)
 * vẫn chạy được mà không phải tạo tay. Lỗi chỉ cảnh báo, TypeORM sẽ báo lỗi kết nối cụ thể sau đó.
 */
async function ensureDatabase(dbUrl) {
  if (!dbUrl) return; // AppModule sẽ dừng và báo tên biến còn thiếu
  try {
    const parsed = new URL(dbUrl);
    const dbName = parsed.pathname.replace(/^\//, '');
    if (!/^[A-Za-z0-9_]+$/.test(dbName)) return;
    const mysql = require('mysql2/promise');
    const connection = await mysql.createConnection({
      host: parsed.hostname || 'localhost',
      port: parseInt(parsed.port || '3306', 10),
      user: decodeURIComponent(parsed.username || 'root'),
      password: decodeURIComponent(parsed.password || ''),
      ssl: dbUrl.includes('ssl-mode=REQUIRED') ? { rejectUnauthorized: false } : undefined,
    });
    await connection.query(
      `CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
    await connection.end();
  } catch (err) {
    console.warn('⚠️ Không tự tạo được database:', err?.message || err);
  }
}

const messaging = require('./messaging');

module.exports = {
  ...messaging,
  createEnvValidator,
  ensureDatabase,
  requireEnv,
  trustGatewayIdentityHeaders,
  GATEWAY_AUTH_HEADER,
  MIN_SECRET_LENGTH,
};

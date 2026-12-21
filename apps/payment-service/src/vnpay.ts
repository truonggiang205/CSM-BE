import * as crypto from 'crypto';

/**
 * Tích hợp cổng VNPay (môi trường sandbox) theo tài liệu "VNPAY Payment Gateway - API 2.1.0".
 * - Tạo URL thanh toán: các tham số vnp_* sắp xếp theo tên, nối dạng key=value&..., ký HMAC-SHA512 bằng vnp_HashSecret.
 * - Return URL / IPN: VNPay gửi lại các tham số vnp_* kèm vnp_SecureHash, phải ký lại và so khớp trước khi tin kết quả.
 */

export const VNPAY_SANDBOX_URL = 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html';

export interface VnpayConfig {
  tmnCode: string;
  hashSecret: string;
  payUrl: string;
}

/** Đọc cấu hình VNPay từ env; trả null nếu chưa cấu hình (khi đó hệ thống dùng chế độ mô phỏng). */
export function getVnpayConfig(env: NodeJS.ProcessEnv = process.env): VnpayConfig | null {
  const tmnCode = (env.VNPAY_TMN_CODE || '').trim();
  const hashSecret = (env.VNPAY_HASH_SECRET || '').trim();
  if (!tmnCode || !hashSecret) return null;
  return {
    tmnCode,
    hashSecret,
    payUrl: (env.VNPAY_PAY_URL || VNPAY_SANDBOX_URL).trim(),
  };
}

/** Chuỗi dữ liệu cần ký: sắp xếp theo khóa, mã hóa giá trị kiểu application/x-www-form-urlencoded (khoảng trắng = '+'). */
export function buildSignData(params: Record<string, string | number | undefined | null>): string {
  return Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== null)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k])).replace(/%20/g, '+')}`)
    .join('&');
}

export function signVnpay(signData: string, hashSecret: string): string {
  return crypto.createHmac('sha512', hashSecret).update(Buffer.from(signData, 'utf-8')).digest('hex');
}

/** Định dạng yyyyMMddHHmmss theo giờ Việt Nam (GMT+7) như VNPay yêu cầu. */
export function formatVnpayDate(date: Date): string {
  const d = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return (
    d.getUTCFullYear() +
    p(d.getUTCMonth() + 1) +
    p(d.getUTCDate()) +
    p(d.getUTCHours()) +
    p(d.getUTCMinutes()) +
    p(d.getUTCSeconds())
  );
}

/**
 * Mã giao dịch gửi VNPay phải duy nhất trong ngày, nên mỗi lần thanh toán (kể cả thanh toán lại)
 * gắn thêm hậu tố thời gian: <orderId>-<HHmmss + 3 số ms>.
 */
export function buildTxnRef(orderId: string, now: Date = new Date()): string {
  const suffix = formatVnpayDate(now).slice(8) + String(now.getMilliseconds()).padStart(3, '0');
  return `${orderId}-${suffix}`;
}

/** Lấy lại orderId từ vnp_TxnRef (bỏ hậu tố sau dấu '-' cuối cùng). */
export function parseOrderIdFromTxnRef(txnRef: string | undefined): string | null {
  if (!txnRef) return null;
  const idx = txnRef.lastIndexOf('-');
  if (idx <= 0) return null;
  return txnRef.slice(0, idx);
}

/** Chuẩn hóa IP khách (VNPay bắt buộc vnp_IpAddr). */
export function normalizeClientIp(raw: string | string[] | undefined): string {
  const first = (Array.isArray(raw) ? raw[0] : raw || '').split(',')[0].trim();
  if (!first || first === '::1') return '127.0.0.1';
  return first.replace(/^::ffff:/, '');
}

export interface BuildPaymentUrlInput {
  orderId: string;
  amount: number; // VND
  ipAddr: string;
  returnUrl: string;
  expireMinutes?: number;
  now?: Date;
  locale?: 'vn' | 'en';
}

export function buildVnpayPaymentUrl(cfg: VnpayConfig, input: BuildPaymentUrlInput): { url: string; txnRef: string } {
  const now = input.now || new Date();
  const txnRef = buildTxnRef(input.orderId, now);
  const expire = new Date(now.getTime() + (input.expireMinutes ?? 15) * 60 * 1000);

  const params: Record<string, string | number> = {
    vnp_Version: '2.1.0',
    vnp_Command: 'pay',
    vnp_TmnCode: cfg.tmnCode,
    vnp_Locale: input.locale || 'vn',
    vnp_CurrCode: 'VND',
    vnp_TxnRef: txnRef,
    // Nội dung không dấu, không ký tự đặc biệt theo khuyến nghị của VNPay
    vnp_OrderInfo: `Thanh toan don hang ${input.orderId}`,
    vnp_OrderType: 'other',
    vnp_Amount: Math.round(input.amount) * 100,
    vnp_ReturnUrl: input.returnUrl,
    vnp_IpAddr: input.ipAddr,
    vnp_CreateDate: formatVnpayDate(now),
    vnp_ExpireDate: formatVnpayDate(expire),
  };

  const signData = buildSignData(params);
  const secureHash = signVnpay(signData, cfg.hashSecret);
  return { url: `${cfg.payUrl}?${signData}&vnp_SecureHash=${secureHash}`, txnRef };
}

/** Kiểm tra chữ ký các tham số VNPay gửi về (Return URL hoặc IPN). */
export function verifyVnpayParams(query: Record<string, unknown>, hashSecret: string): boolean {
  const received = String(query?.vnp_SecureHash || '');
  if (!received) return false;

  const params: Record<string, string> = {};
  for (const key of Object.keys(query)) {
    if (!key.startsWith('vnp_') || key === 'vnp_SecureHash' || key === 'vnp_SecureHashType') continue;
    const value = query[key];
    params[key] = Array.isArray(value) ? String(value[0]) : String(value);
  }

  const expected = signVnpay(buildSignData(params), hashSecret);
  const a = Buffer.from(expected, 'utf-8');
  const b = Buffer.from(received.toLowerCase(), 'utf-8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Giao dịch thành công khi cả mã phản hồi và trạng thái giao dịch đều là '00'. */
export function isVnpaySuccess(query: Record<string, unknown>): boolean {
  return query?.vnp_ResponseCode === '00' && (query?.vnp_TransactionStatus ?? '00') === '00';
}

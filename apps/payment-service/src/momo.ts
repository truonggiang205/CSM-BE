import * as crypto from 'crypto';
import axios from 'axios';
import { buildTxnRef } from './txn-ref';

/**
 * Tích hợp cổng MoMo (môi trường sandbox) theo tài liệu "MoMo Payment API v2" (developers.momo.vn).
 * - Tạo giao dịch: gọi POST /v2/gateway/api/create, ký HMAC-SHA256 bằng secretKey, nhận về payUrl.
 * - Redirect URL / IPN: MoMo gửi lại kết quả kèm signature, phải ký lại và so khớp trước khi tin kết quả.
 */

export const MOMO_SANDBOX_URL = 'https://test-payment.momo.vn/v2/gateway/api/create';
/** payWithMethod: khách tự chọn ví MoMo hoặc thẻ ngay trên trang của MoMo; captureWallet: chỉ ví MoMo */
export const MOMO_DEFAULT_REQUEST_TYPE = 'payWithMethod';
/** Giới hạn số tiền một giao dịch theo tài liệu MoMo (VND) */
export const MOMO_MIN_AMOUNT = 1_000;
export const MOMO_MAX_AMOUNT = 50_000_000;
const MOMO_TIMEOUT_MS = 15_000;

/** 9000: đã giữ tiền; giao dịch một bước (autoCapture) thì MoMo coi là thành công */
const SUCCESS_CODES = [0, 9000];
/** Khách chưa trả xong, MoMo sẽ báo kết quả cuối cùng qua IPN */
const PENDING_CODES = [1000, 7000, 7002];

export interface MomoConfig {
  partnerCode: string;
  accessKey: string;
  secretKey: string;
  createUrl: string;
  requestType: string;
}

/** Đọc cấu hình MoMo từ env; trả null nếu chưa cấu hình (khi đó hệ thống dùng chế độ mô phỏng). */
export function getMomoConfig(env: NodeJS.ProcessEnv = process.env): MomoConfig | null {
  const partnerCode = (env.MOMO_PARTNER_CODE || '').trim();
  const accessKey = (env.MOMO_ACCESS_KEY || '').trim();
  const secretKey = (env.MOMO_SECRET_KEY || '').trim();
  if (!partnerCode || !accessKey || !secretKey) return null;
  return {
    partnerCode,
    accessKey,
    secretKey,
    createUrl: (env.MOMO_CREATE_URL || MOMO_SANDBOX_URL).trim(),
    requestType: (env.MOMO_REQUEST_TYPE || MOMO_DEFAULT_REQUEST_TYPE).trim(),
  };
}

const CREATE_SIGNED_FIELDS = [
  'accessKey', 'amount', 'extraData', 'ipnUrl', 'orderId', 'orderInfo', 'partnerCode', 'redirectUrl', 'requestId', 'requestType',
];
const RESULT_SIGNED_FIELDS = [
  'accessKey', 'amount', 'extraData', 'message', 'orderId', 'orderInfo', 'orderType', 'partnerCode', 'payType', 'requestId',
  'responseTime', 'resultCode', 'transId',
];

function signFields(fields: string[], values: Record<string, unknown>, secretKey: string): string {
  const raw = fields.map((k) => `${k}=${values[k] ?? ''}`).join('&');
  return crypto.createHmac('sha256', secretKey).update(raw, 'utf-8').digest('hex');
}

export function signMomoCreate(values: Record<string, unknown>, cfg: MomoConfig): string {
  return signFields(CREATE_SIGNED_FIELDS, { ...values, accessKey: cfg.accessKey }, cfg.secretKey);
}

/** Chữ ký kết quả MoMo gửi về, dùng chung cho Redirect URL và IPN */
export function signMomoResult(values: Record<string, unknown>, cfg: MomoConfig): string {
  return signFields(RESULT_SIGNED_FIELDS, { ...values, accessKey: cfg.accessKey }, cfg.secretKey);
}

export function verifyMomoResult(result: Record<string, unknown> | undefined, cfg: MomoConfig): boolean {
  const received = result?.signature;
  if (!result || typeof received !== 'string' || !received || result.partnerCode !== cfg.partnerCode) return false;
  const a = Buffer.from(signMomoResult(result, cfg), 'utf-8');
  const b = Buffer.from(received.toLowerCase(), 'utf-8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export type MomoOutcome = 'success' | 'pending' | 'failed';

export function getMomoOutcome(resultCode: unknown): MomoOutcome {
  // Number('') và Number(null) là 0, tức mã thành công, nên thiếu mã phải coi là thất bại
  const code = /^\d+$/.test(String(resultCode ?? '')) ? Number(resultCode) : NaN;
  if (SUCCESS_CODES.includes(code)) return 'success';
  return PENDING_CODES.includes(code) ? 'pending' : 'failed';
}

export interface CreateMomoPaymentInput {
  orderId: string;
  amount: number; // VND
  redirectUrl: string;
  ipnUrl: string;
  now?: Date;
}

/** Tạo giao dịch bên MoMo và trả về trang thanh toán. Ném lỗi khi MoMo không phản hồi hoặc từ chối. */
export async function createMomoPayment(
  cfg: MomoConfig,
  input: CreateMomoPaymentInput,
): Promise<{ payUrl: string; txnRef: string }> {
  // Mỗi lần thanh toán (kể cả thanh toán lại) cần một orderId mới bên MoMo
  const txnRef = buildTxnRef(input.orderId, input.now);
  const body = {
    partnerCode: cfg.partnerCode,
    requestId: txnRef,
    amount: Math.round(input.amount),
    orderId: txnRef,
    orderInfo: `Thanh toan don hang ${input.orderId}`,
    redirectUrl: input.redirectUrl,
    ipnUrl: input.ipnUrl,
    requestType: cfg.requestType,
    extraData: '',
    autoCapture: true,
    lang: 'vi',
  };
  const { data, status } = await axios.post(
    cfg.createUrl,
    { ...body, signature: signMomoCreate(body, cfg) },
    // Đọc cả phản hồi 4xx vì MoMo ghi mã lỗi trong nội dung
    { timeout: MOMO_TIMEOUT_MS, validateStatus: () => true },
  );
  if (data?.resultCode !== 0 || !data?.payUrl) {
    throw new Error(`MoMo từ chối tạo giao dịch (HTTP ${status}, mã ${data?.resultCode ?? 'không có'}): ${data?.message ?? ''}`);
  }
  return { payUrl: String(data.payUrl), txnRef };
}

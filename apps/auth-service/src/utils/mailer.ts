import * as nodemailer from 'nodemailer';
import { buildOtpEmail, OtpPurpose, StoreContact } from './otp-email-template';

/** Đã cấu hình SMTP để gửi email thật chưa (SMTP_HOST + SMTP_USER + SMTP_PASS) */
export function isMailConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

let transporter: nodemailer.Transporter | null = null;

function getTransporter(): nodemailer.Transporter {
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT || 587);
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  return transporter;
}

export type { OtpPurpose } from './otp-email-template';

/** Thông tin liên hệ mặc định, trùng giá trị mặc định của trang Cài đặt (order-service). */
export const DEFAULT_STORE_CONTACT: StoreContact = {
  storeName: 'CSM Convenience Store',
  hotline: '1900 8888',
  supportEmail: 'cskh@csm.vn',
  headquarters: '123 Lê Lợi, Bến Nghé, Quận 1, TP. Hồ Chí Minh',
  openingHours: 'Mở cửa 24/7 cả năm',
};

const STORE_CONTACT_CACHE_MS = 5 * 60_000;
let contactCache: { value: StoreContact; at: number } | null = null;

/** Website hiện ở chân email: STORE_WEBSITE_URL, hoặc FRONTEND_URL nếu không phải localhost */
function websiteUrl(): string | null {
  const explicit = process.env.STORE_WEBSITE_URL?.trim();
  if (explicit) return explicit;
  const fe = process.env.FRONTEND_URL?.trim();
  if (fe && !/\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(fe)) return fe;
  return null;
}

/**
 * Lấy hotline, email hỗ trợ, địa chỉ... từ trang Cài đặt (GET /settings của order-service),
 * để chân email luôn khớp với website. Lỗi mạng hoặc quá 1,5 giây thì dùng giá trị mặc định,
 * không bao giờ làm hỏng việc gửi OTP. Kết quả được nhớ 5 phút.
 */
export async function getStoreContact(): Promise<StoreContact> {
  if (contactCache && Date.now() - contactCache.at < STORE_CONTACT_CACHE_MS) return contactCache.value;
  let value: StoreContact = { ...DEFAULT_STORE_CONTACT };
  try {
    const base = (process.env.ORDER_SERVICE_URL || 'http://localhost:3004').replace(/\/+$/, '');
    const res = await fetch(`${base}/settings`, { signal: AbortSignal.timeout(1500) });
    if (res.ok) {
      const data: any = await res.json();
      const pick = (k: keyof StoreContact) =>
        typeof data?.[k] === 'string' && data[k].trim() ? data[k].trim() : (DEFAULT_STORE_CONTACT[k] as string);
      value = {
        storeName: pick('storeName'),
        hotline: pick('hotline'),
        supportEmail: pick('supportEmail'),
        headquarters: pick('headquarters'),
        openingHours: pick('openingHours'),
      };
    }
  } catch {
    // giữ giá trị mặc định
  }
  value.websiteUrl = websiteUrl();
  contactCache = { value, at: Date.now() };
  return value;
}

/** Chỉ dùng trong test */
export function resetStoreContactCache(): void {
  contactCache = null;
}

/** Gửi mã OTP qua email (mẫu HTML thương hiệu CSM Store + bản text thuần). Trả về false nếu chưa cấu hình SMTP. */
export async function sendOtpEmail(
  to: string,
  code: string,
  minutes: number,
  purpose: OtpPurpose,
  recipientName?: string | null,
): Promise<boolean> {
  if (!isMailConfigured()) return false;
  const store = await getStoreContact();
  const mail = buildOtpEmail({ code, minutes, purpose, recipientName, recipientEmail: to, store });
  const from = process.env.SMTP_FROM || `CSM Store <${process.env.SMTP_USER}>`;
  await getTransporter().sendMail({ from, to, subject: mail.subject, text: mail.text, html: mail.html });
  return true;
}

/** @deprecated dùng sendOtpEmail(..., 'reset-password') */
export function sendResetCodeEmail(to: string, code: string, minutes: number): Promise<boolean> {
  return sendOtpEmail(to, code, minutes, 'reset-password');
}

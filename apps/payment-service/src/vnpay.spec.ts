import * as crypto from 'crypto';
import {
  buildSignData,
  buildTxnRef,
  buildVnpayPaymentUrl,
  formatVnpayDate,
  getVnpayConfig,
  isVnpaySuccess,
  normalizeClientIp,
  parseOrderIdFromTxnRef,
  signVnpay,
  verifyVnpayParams,
} from './vnpay';

const CFG = { tmnCode: 'TESTCODE', hashSecret: 'TESTSECRETKEY1234567890', payUrl: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html' };
const ORDER_ID = '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b';

/** Ký giống hệt mẫu Node.js chính thức của VNPay (sortObject + qs.stringify encode:false). */
function officialSign(params: Record<string, string>, secret: string) {
  const sorted: Record<string, string> = {};
  Object.keys(params).map(encodeURIComponent).sort().forEach((k) => {
    sorted[k] = encodeURIComponent(params[k]).replace(/%20/g, '+');
  });
  const signData = Object.keys(sorted).map((k) => `${k}=${sorted[k]}`).join('&');
  return crypto.createHmac('sha512', secret).update(Buffer.from(signData, 'utf-8')).digest('hex');
}

describe('VNPay helper (vnpay.ts)', () => {
  it('getVnpayConfig trả null khi thiếu TMN code hoặc hash secret', () => {
    expect(getVnpayConfig({} as NodeJS.ProcessEnv)).toBeNull();
    expect(getVnpayConfig({ VNPAY_TMN_CODE: 'A' } as NodeJS.ProcessEnv)).toBeNull();
    expect(getVnpayConfig({ VNPAY_TMN_CODE: 'A', VNPAY_HASH_SECRET: 'B' } as NodeJS.ProcessEnv)).toEqual({
      tmnCode: 'A',
      hashSecret: 'B',
      payUrl: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
    });
  });

  it('formatVnpayDate đổi sang giờ Việt Nam (GMT+7) dạng yyyyMMddHHmmss', () => {
    expect(formatVnpayDate(new Date('2026-12-21T17:05:09Z'))).toBe('20261222000509');
  });

  it('buildSignData sắp xếp khóa và mã hóa khoảng trắng thành +', () => {
    expect(buildSignData({ b: 'x y', a: '1', c: 'a/b' })).toBe('a=1&b=x+y&c=a%2Fb');
  });

  it('TxnRef duy nhất mỗi lần và tách lại được orderId (UUID có dấu -)', () => {
    const t1 = buildTxnRef(ORDER_ID, new Date('2026-12-21T03:00:00.001Z'));
    const t2 = buildTxnRef(ORDER_ID, new Date('2026-12-21T03:00:00.002Z'));
    expect(t1).not.toBe(t2);
    expect(parseOrderIdFromTxnRef(t1)).toBe(ORDER_ID);
    expect(parseOrderIdFromTxnRef('khongcodaugach')).toBeNull();
    expect(parseOrderIdFromTxnRef(undefined)).toBeNull();
  });

  it('normalizeClientIp lấy IP đầu tiên của x-forwarded-for và đổi ::1 thành 127.0.0.1', () => {
    expect(normalizeClientIp('1.2.3.4, 10.0.0.1')).toBe('1.2.3.4');
    expect(normalizeClientIp('::1')).toBe('127.0.0.1');
    expect(normalizeClientIp('::ffff:5.6.7.8')).toBe('5.6.7.8');
    expect(normalizeClientIp(undefined)).toBe('127.0.0.1');
  });

  it('URL thanh toán có đủ tham số bắt buộc, số tiền x100 và chữ ký khớp mẫu chính thức của VNPay', () => {
    const now = new Date('2026-12-21T03:00:00Z');
    const { url, txnRef } = buildVnpayPaymentUrl(CFG, {
      orderId: ORDER_ID,
      amount: 125000,
      ipAddr: '1.2.3.4',
      returnUrl: 'https://demo.example/api/v1/payments/vnpay/return',
      expireMinutes: 15,
      now,
    });
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe(CFG.payUrl);
    const q = Object.fromEntries(u.searchParams.entries());
    expect(q.vnp_Version).toBe('2.1.0');
    expect(q.vnp_Command).toBe('pay');
    expect(q.vnp_TmnCode).toBe('TESTCODE');
    expect(q.vnp_Amount).toBe('12500000');
    expect(q.vnp_CurrCode).toBe('VND');
    expect(q.vnp_TxnRef).toBe(txnRef);
    expect(q.vnp_CreateDate).toBe('20261221100000');
    expect(q.vnp_ExpireDate).toBe('20261221101500');
    expect(q.vnp_OrderInfo).toBe(`Thanh toan don hang ${ORDER_ID}`);

    const { vnp_SecureHash, ...rest } = q;
    expect(vnp_SecureHash).toBe(officialSign(rest, CFG.hashSecret));
    // Chính URL vừa tạo cũng phải qua được bước kiểm tra chữ ký
    expect(verifyVnpayParams(q, CFG.hashSecret)).toBe(true);
  });

  it('verifyVnpayParams từ chối khi bị sửa số tiền, sai khóa hoặc thiếu chữ ký', () => {
    const params: Record<string, string> = {
      vnp_Amount: '12500000',
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
      vnp_TxnRef: `${ORDER_ID}-100000001`,
      vnp_OrderInfo: 'Thanh toan don hang',
      vnp_BankCode: 'NCB',
    };
    const hash = signVnpay(buildSignData(params), CFG.hashSecret);
    expect(verifyVnpayParams({ ...params, vnp_SecureHash: hash, vnp_SecureHashType: 'HmacSHA512' }, CFG.hashSecret)).toBe(true);
    expect(verifyVnpayParams({ ...params, vnp_SecureHash: hash.toUpperCase() }, CFG.hashSecret)).toBe(true);
    expect(verifyVnpayParams({ ...params, vnp_Amount: '100', vnp_SecureHash: hash }, CFG.hashSecret)).toBe(false);
    expect(verifyVnpayParams({ ...params, vnp_SecureHash: hash }, 'KHOA_SAI')).toBe(false);
    expect(verifyVnpayParams(params, CFG.hashSecret)).toBe(false);
  });

  it('isVnpaySuccess chỉ đúng khi ResponseCode và TransactionStatus đều là 00', () => {
    expect(isVnpaySuccess({ vnp_ResponseCode: '00', vnp_TransactionStatus: '00' })).toBe(true);
    expect(isVnpaySuccess({ vnp_ResponseCode: '24', vnp_TransactionStatus: '02' })).toBe(false);
    expect(isVnpaySuccess({ vnp_ResponseCode: '00', vnp_TransactionStatus: '02' })).toBe(false);
  });
});

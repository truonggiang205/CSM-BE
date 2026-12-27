import { Test, TestingModule } from '@nestjs/testing';
import axios from 'axios';
import * as jwt from 'jsonwebtoken';
import { ledgerProviders } from './testing/fake-payment-repository';
import { PaymentController } from './payment.controller';
import { MOMO_SANDBOX_URL, MomoConfig, getMomoConfig, getMomoOutcome, signMomoCreate, signMomoResult, verifyMomoResult } from './momo';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

const ORDER_ID = '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b';
const TXN_REF = `${ORDER_ID}-100000001`;
const CONFIG: MomoConfig = {
  partnerCode: 'TESTPARTNER',
  accessKey: 'a'.repeat(12),
  secretKey: 'k'.repeat(32),
  createUrl: MOMO_SANDBOX_URL,
  requestType: 'payWithMethod',
};
const MOMO_ENV = ['MOMO_PARTNER_CODE', 'MOMO_ACCESS_KEY', 'MOMO_SECRET_KEY', 'MOMO_CREATE_URL', 'MOMO_REQUEST_TYPE'];

function momoResult(overrides: Record<string, unknown> = {}): Record<string, any> {
  const values: Record<string, unknown> = {
    partnerCode: CONFIG.partnerCode,
    orderId: TXN_REF,
    requestId: TXN_REF,
    amount: 125000,
    orderInfo: `Thanh toan don hang ${ORDER_ID}`,
    orderType: 'momo_wallet',
    transId: 4088878653,
    resultCode: 0,
    message: 'Thành công.',
    payType: 'napas',
    responseTime: 1798175185000,
    extraData: '',
    ...overrides,
  };
  return { ...values, signature: signMomoResult(values, CONFIG) };
}

/** Redirect URL nhận tham số dạng chuỗi */
const asQuery = (values: Record<string, any>) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)]));

function mockRes() {
  const res: any = { html: '' };
  res.status = jest.fn().mockReturnValue(res);
  res.type = jest.fn().mockReturnValue(res);
  res.send = jest.fn().mockImplementation((h) => {
    res.html = h;
    return res;
  });
  return res;
}

describe('Cổng MoMo sandbox', () => {
  let controller: PaymentController;
  let payments: any[];
  const internal: any = { headers: { 'x-internal-secret': 'test-internal-secret' } };
  const pendingOrder = { id: ORDER_ID, user_id: 'u1', total_amount: '125000.00', payment_method: 'MOMO', status: 'PENDING' };
  const create = (req: any = internal) => controller.createPayment({ orderId: ORDER_ID, amount: 1, method: 'MOMO' }, req);

  beforeEach(async () => {
    process.env.PAYMENT_SIMULATION = 'true';
    process.env.PAYMENT_SIMULATION_SECRET = 'csm-payment-simulation-secret-key-2026';
    process.env.PUBLIC_GATEWAY_URL = 'https://demo.example';
    process.env.FRONTEND_URL = 'https://demo.example';
    process.env.INTERNAL_SECRET = 'test-internal-secret';
    process.env.JWT_SECRET = 'jwt-secret';
    MOMO_ENV.forEach((k) => delete process.env[k]);
    process.env.MOMO_PARTNER_CODE = CONFIG.partnerCode;
    process.env.MOMO_ACCESS_KEY = CONFIG.accessKey;
    process.env.MOMO_SECRET_KEY = CONFIG.secretKey;

    const module: TestingModule = await Test.createTestingModule({
      controllers: [PaymentController],
      providers: ledgerProviders((payments = [])),
    }).compile();
    controller = module.get(PaymentController);
    jest.resetAllMocks();
    mockedAxios.get.mockResolvedValue({ data: pendingOrder });
    mockedAxios.patch.mockResolvedValue({ data: {} });
  });

  afterAll(() => MOMO_ENV.forEach((k) => delete process.env[k]));

  describe('Chữ ký và mã kết quả', () => {
    it('Ký đúng chuỗi theo code mẫu của MoMo, không phụ thuộc thứ tự tham số', () => {
      const crypto = jest.requireActual('crypto');
      const raw =
        `accessKey=${CONFIG.accessKey}&amount=50000&extraData=&ipnUrl=https://a/ipn&orderId=o1&orderInfo=pay with MoMo` +
        `&partnerCode=${CONFIG.partnerCode}&redirectUrl=https://a/return&requestId=r1&requestType=captureWallet`;
      const expected = crypto.createHmac('sha256', CONFIG.secretKey).update(raw).digest('hex');
      expect(
        signMomoCreate(
          {
            requestType: 'captureWallet', requestId: 'r1', redirectUrl: 'https://a/return', partnerCode: CONFIG.partnerCode,
            orderInfo: 'pay with MoMo', orderId: 'o1', ipnUrl: 'https://a/ipn', extraData: '', amount: 50000,
          },
          CONFIG,
        ),
      ).toBe(expected);
    });

    it('Từ chối kết quả bị sửa, thiếu chữ ký hoặc khác partnerCode', () => {
      expect(verifyMomoResult(momoResult(), CONFIG)).toBe(true);
      expect(verifyMomoResult({ ...momoResult(), amount: 1 }, CONFIG)).toBe(false);
      expect(verifyMomoResult({ ...momoResult(), signature: '' }, CONFIG)).toBe(false);
      expect(verifyMomoResult(momoResult({ partnerCode: 'KHAC' }), CONFIG)).toBe(false);
      expect(verifyMomoResult(undefined, CONFIG)).toBe(false);
    });

    it('Phân loại resultCode; thiếu mã không được coi là thành công', () => {
      expect([0, '0', 9000].map(getMomoOutcome)).toEqual(['success', 'success', 'success']);
      expect([1000, 7000, '7002'].map(getMomoOutcome)).toEqual(['pending', 'pending', 'pending']);
      expect([1006, 1001, '', null, undefined, 'abc'].map(getMomoOutcome)).toEqual(Array(6).fill('failed'));
    });

    it('Thiếu một trong ba mã thì coi như chưa cấu hình', () => {
      delete process.env.MOMO_ACCESS_KEY;
      expect(getMomoConfig()).toBeNull();
    });
  });

  describe('POST /payments/create với phương thức MOMO', () => {
    it('Gọi MoMo với số tiền lấy từ đơn và trả payUrl', async () => {
      mockedAxios.post.mockResolvedValue({ data: { resultCode: 0, payUrl: 'https://test-payment.momo.vn/pay/abc' } });
      const result: any = await create();

      expect(result).toMatchObject({ provider: 'MOMO', paymentUrl: 'https://test-payment.momo.vn/pay/abc' });
      const [url, body] = mockedAxios.post.mock.calls[0] as [string, any];
      expect(url).toBe(MOMO_SANDBOX_URL);
      expect(body).toMatchObject({
        amount: 125000,
        requestType: 'payWithMethod',
        redirectUrl: 'https://demo.example/api/v1/payments/momo/return',
        ipnUrl: 'https://demo.example/api/v1/payments/momo/ipn',
      });
      expect(body.orderId.startsWith(`${ORDER_ID}-`)).toBe(true);
      expect(body.signature).toBe(signMomoCreate(body, CONFIG));
      expect(payments[0]).toMatchObject({ provider: 'MOMO', status: 'CREATED', txn_ref: body.orderId, amount: 125000 });
    });

    it('Từ chối đơn không còn PENDING và số tiền ngoài giới hạn, không gọi MoMo', async () => {
      mockedAxios.get.mockResolvedValue({ data: { ...pendingOrder, status: 'PAID' } });
      await expect(create()).rejects.toMatchObject({ status: 400 });
      mockedAxios.get.mockResolvedValue({ data: { ...pendingOrder, total_amount: '500' } });
      await expect(create()).rejects.toMatchObject({ status: 400 });
      expect(mockedAxios.post).not.toHaveBeenCalled();
    });

    it('MoMo lỗi: bật mô phỏng thì trả được bằng trang mô phỏng, tắt mô phỏng thì báo 502', async () => {
      mockedAxios.post.mockResolvedValue({ data: { resultCode: 13, message: 'Merchant authentication failed' } });
      const result: any = await create();
      expect(result.paymentUrl).toContain('/payments/simulate-success/');
      await expect(controller.simulateSuccessPost({ orderId: ORDER_ID, token: result.token }, '')).resolves.toMatchObject({ status: 'PAID' });

      process.env.PAYMENT_SIMULATION = 'false';
      await expect(create()).rejects.toMatchObject({ status: 502 });
    });

    it('MoMo đang chạy: token mô phỏng thường không xác nhận được đơn MoMo', async () => {
      const token = jwt.sign({ orderId: ORDER_ID }, process.env.PAYMENT_SIMULATION_SECRET!);
      await expect(controller.simulateSuccessPost({ orderId: ORDER_ID, token }, '')).rejects.toMatchObject({ status: 400 });
      expect(payments).toHaveLength(0);
    });

    it('Khách gửi method khác với đơn: vẫn theo phương thức của đơn, không nhận được link mô phỏng', async () => {
      mockedAxios.post.mockResolvedValue({ status: 200, data: { resultCode: 0, payUrl: 'https://test-payment.momo.vn/pay' } });
      const owner: any = { headers: { 'x-user-id': 'u1', 'x-user-role': 'CUSTOMER' } };
      const result: any = await controller.createPayment({ orderId: ORDER_ID, amount: 1, method: 'ZALOPAY' }, owner);
      expect(result.provider).toBe('MOMO');
      expect(result.token).toBeUndefined();
    });

    it('Đơn quá thời gian chờ thanh toán ở trang Cài đặt thì không mở được cổng', async () => {
      const respond = (minutes: number) =>
        mockedAxios.get.mockImplementation((url: string) =>
          Promise.resolve({
            data: url.endsWith('/settings')
              ? { paymentTimeoutMinutes: 30 }
              : { ...pendingOrder, created_at: new Date(Date.now() - minutes * 60_000).toISOString() },
          }),
        );
      mockedAxios.post.mockResolvedValue({ status: 200, data: { resultCode: 0, payUrl: 'https://test-payment.momo.vn/pay' } });
      respond(20);
      expect(await create()).toMatchObject({ provider: 'MOMO' });
      respond(31);
      await expect(create()).rejects.toThrow('quá hạn');
    });

    it('Chưa cấu hình MoMo thì dùng trang mô phỏng', async () => {
      delete process.env.MOMO_SECRET_KEY;
      expect((await create()).paymentUrl).toContain('/payments/simulate-success/');
      expect(mockedAxios.post).not.toHaveBeenCalled();
    });
  });

  describe('GET /payments/momo/return', () => {
    const open = async (query: Record<string, any>) => {
      const res = mockRes();
      await controller.momoReturn(asQuery(query), res);
      return res.html as string;
    };

    it('Thành công: ghi sổ, chuyển đơn sang PAID', async () => {
      expect(await open(momoResult())).toContain(`/orders/${ORDER_ID}?payment=success&amp;gateway=momo`);
      expect(mockedAxios.patch.mock.calls[0][1]).toEqual({ status: 'PAID' });
      expect(payments[0]).toMatchObject({ status: 'COMPLETED', provider_transaction_no: '4088878653' });
      expect(payments[0].raw_response).not.toHaveProperty('signature');
    });

    it.each([
      ['sai chữ ký', { ...momoResult(), amount: 1 }, 'invalid'],
      ['khách huỷ', momoResult({ resultCode: 1006 }), 'failed'],
      ['đang xử lý', momoResult({ resultCode: 7002 }), 'pending'],
      ['sai số tiền', momoResult({ amount: 1000 }), 'error'],
    ])('%s: không đổi đơn', async (_name, query, expected) => {
      expect(await open(query)).toContain(`payment=${expected}`);
      expect(mockedAxios.patch).not.toHaveBeenCalled();
    });

    it('Đơn đã huỷ: ghi nhận phải hoàn tiền', async () => {
      mockedAxios.get.mockResolvedValue({ data: { ...pendingOrder, status: 'CANCELLED' } });
      expect(await open(momoResult())).toContain('payment=refund');
      expect(payments[0].status).toBe('REFUND_REQUIRED');
    });

    it('Đã ghi sổ nhưng order-service lỗi: báo error, giữ RECEIVED cho job đối soát', async () => {
      mockedAxios.patch.mockRejectedValue(new Error('ECONNREFUSED'));
      expect(await open(momoResult())).toContain('payment=error');
      expect(payments[0].status).toBe('RECEIVED');
    });
  });

  describe('POST /payments/momo/ipn', () => {
    it('IPN và Return URL cùng báo thành công: chỉ ghi nhận một lần', async () => {
      await controller.momoIpn(momoResult());
      await controller.momoIpn(momoResult());
      await controller.momoReturn(asQuery(momoResult()), mockRes());
      expect(mockedAxios.patch).toHaveBeenCalledTimes(1);
      expect(payments).toHaveLength(1);
      expect(payments[0].status).toBe('COMPLETED');
    });

    it('400 khi sai chữ ký, sai số tiền; 503 khi order-service lỗi', async () => {
      await expect(controller.momoIpn({ ...momoResult(), resultCode: 1 })).rejects.toMatchObject({ status: 400 });
      await expect(controller.momoIpn(momoResult({ amount: 1000 }))).rejects.toMatchObject({ status: 400 });
      mockedAxios.patch.mockRejectedValue(new Error('ECONNREFUSED'));
      await expect(controller.momoIpn(momoResult())).rejects.toMatchObject({ status: 503 });
    });

    it('Thất bại thì đánh dấu FAILED, đang xử lý thì giữ CREATED', async () => {
      await controller.momoIpn(momoResult({ resultCode: 7000 }));
      expect(payments[0].status).toBe('CREATED');
      await controller.momoIpn(momoResult({ resultCode: 1001 }));
      expect(payments[0]).toMatchObject({ status: 'FAILED', response_code: '1001' });
      expect(mockedAxios.patch).not.toHaveBeenCalled();
    });
  });
});

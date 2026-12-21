import { Test, TestingModule } from '@nestjs/testing';
import { HttpException } from '@nestjs/common';
import axios from 'axios';
import { PaymentController } from './payment.controller';
import { buildSignData, signVnpay } from './vnpay';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

const ORDER_ID = '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b';
const SECRET = 'TESTSECRETKEY1234567890';

function signed(params: Record<string, string>) {
  return { ...params, vnp_SecureHash: signVnpay(buildSignData(params), SECRET) };
}

function vnpReturn(overrides: Record<string, string> = {}) {
  return signed({
    vnp_Amount: '12500000',
    vnp_BankCode: 'NCB',
    vnp_ResponseCode: '00',
    vnp_TransactionStatus: '00',
    vnp_TransactionNo: '14790000',
    vnp_TmnCode: 'TESTCODE',
    vnp_TxnRef: `${ORDER_ID}-100000001`,
    ...overrides,
  });
}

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

describe('PaymentController - cổng VNPay sandbox', () => {
  let controller: PaymentController;

  beforeEach(async () => {
    process.env.PAYMENT_SIMULATION = 'true';
    process.env.PAYMENT_SIMULATION_SECRET = 'csm-payment-simulation-secret-key-2026';
    process.env.PUBLIC_GATEWAY_URL = 'https://demo.example';
    process.env.FRONTEND_URL = 'https://demo.example';
    process.env.INTERNAL_SECRET = 'test-internal-secret';
    process.env.JWT_SECRET = 'jwt-secret';
    process.env.VNPAY_TMN_CODE = 'TESTCODE';
    process.env.VNPAY_HASH_SECRET = SECRET;
    delete process.env.VNPAY_PAY_URL;

    const module: TestingModule = await Test.createTestingModule({ controllers: [PaymentController] }).compile();
    controller = module.get(PaymentController);
    jest.resetAllMocks();
  });

  afterAll(() => {
    delete process.env.VNPAY_TMN_CODE;
    delete process.env.VNPAY_HASH_SECRET;
  });

  const pendingOrder = { id: ORDER_ID, user_id: 'u1', total_amount: '125000.00', payment_method: 'ATM', status: 'PENDING' };

  describe('POST /payments/create với phương thức ATM', () => {
    it('Trả URL sandbox VNPay có chữ ký, số tiền lấy từ đơn (bỏ qua số tiền client gửi)', async () => {
      mockedAxios.get.mockResolvedValue({ data: pendingOrder });
      const req: any = { headers: { 'x-internal-secret': 'test-internal-secret', 'x-forwarded-for': '1.2.3.4' } };

      const result: any = await controller.createPayment({ orderId: ORDER_ID, amount: 1, method: 'ATM' }, req);

      expect(result.provider).toBe('VNPAY');
      const u = new URL(result.paymentUrl);
      expect(u.host).toBe('sandbox.vnpayment.vn');
      expect(u.searchParams.get('vnp_Amount')).toBe('12500000');
      expect(u.searchParams.get('vnp_IpAddr')).toBe('1.2.3.4');
      expect(u.searchParams.get('vnp_ReturnUrl')).toBe('https://demo.example/api/v1/payments/vnpay/return');
      expect(u.searchParams.get('vnp_SecureHash')).toMatch(/^[0-9a-f]{128}$/);
    });

    it('Từ chối 400 khi đơn không còn PENDING', async () => {
      mockedAxios.get.mockResolvedValue({ data: { ...pendingOrder, status: 'PAID' } });
      const req: any = { headers: { 'x-internal-secret': 'test-internal-secret' } };
      await expect(controller.createPayment({ orderId: ORDER_ID, amount: 0, method: 'ATM' }, req)).rejects.toThrow(HttpException);
    });

    it('MOMO vẫn dùng luồng mô phỏng như cũ', async () => {
      const req: any = { headers: { 'x-internal-secret': 'test-internal-secret' } };
      const result: any = await controller.createPayment({ orderId: ORDER_ID, amount: 125000, method: 'MOMO' }, req);
      expect(result.paymentUrl).toContain('/api/v1/payments/simulate-success/');
    });

    it('Khi chưa cấu hình VNPay thì ATM quay về mô phỏng', async () => {
      delete process.env.VNPAY_HASH_SECRET;
      const req: any = { headers: { 'x-internal-secret': 'test-internal-secret' } };
      const result: any = await controller.createPayment({ orderId: ORDER_ID, amount: 125000, method: 'ATM' }, req);
      expect(result.paymentUrl).toContain('/api/v1/payments/simulate-success/');
    });
  });

  describe('GET /payments/vnpay/return', () => {
    it('Chữ ký hợp lệ + mã 00: chuyển đơn PENDING -> CONFIRMED -> PAID rồi về trang đơn với payment=success', async () => {
      mockedAxios.get.mockResolvedValue({ data: pendingOrder });
      mockedAxios.patch.mockResolvedValue({ data: { ...pendingOrder, status: 'PAID' } });
      const res = mockRes();

      await controller.vnpayReturn(vnpReturn(), res);

      expect(mockedAxios.patch).toHaveBeenCalledTimes(2);
      expect(mockedAxios.patch.mock.calls[0][1]).toEqual({ status: 'CONFIRMED' });
      expect(mockedAxios.patch.mock.calls[1][1]).toEqual({ status: 'PAID' });
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.html).toContain(`https://demo.example/orders/${ORDER_ID}?payment=success`);
    });

    it('Chữ ký sai: không đổi trạng thái, payment=invalid', async () => {
      const res = mockRes();
      await controller.vnpayReturn({ ...vnpReturn(), vnp_Amount: '100' }, res);
      expect(mockedAxios.patch).not.toHaveBeenCalled();
      expect(res.html).toContain('payment=invalid');
    });

    it('Khách hủy giao dịch (mã 24): không đổi trạng thái, payment=failed', async () => {
      const res = mockRes();
      await controller.vnpayReturn(vnpReturn({ vnp_ResponseCode: '24', vnp_TransactionStatus: '02' }), res);
      expect(mockedAxios.patch).not.toHaveBeenCalled();
      expect(res.html).toContain('payment=failed');
    });

    it('Số tiền không khớp đơn hàng: không đổi trạng thái, payment=error', async () => {
      mockedAxios.get.mockResolvedValue({ data: { ...pendingOrder, total_amount: '999000' } });
      const res = mockRes();
      await controller.vnpayReturn(vnpReturn(), res);
      expect(mockedAxios.patch).not.toHaveBeenCalled();
      expect(res.html).toContain('payment=error');
    });
  });

  describe('GET /payments/vnpay/ipn', () => {
    it('97 khi sai chữ ký', async () => {
      expect(await controller.vnpayIpn({ ...vnpReturn(), vnp_SecureHash: 'abc' })).toEqual({ RspCode: '97', Message: 'Invalid signature' });
    });

    it('01 khi không tìm thấy đơn', async () => {
      mockedAxios.get.mockRejectedValue(new Error('404'));
      expect((await controller.vnpayIpn(vnpReturn())).RspCode).toBe('01');
    });

    it('04 khi sai số tiền', async () => {
      mockedAxios.get.mockResolvedValue({ data: { ...pendingOrder, total_amount: '1000' } });
      expect((await controller.vnpayIpn(vnpReturn())).RspCode).toBe('04');
    });

    it('02 khi đơn đã thanh toán (IPN gửi lại nhiều lần không ghi nhận 2 lần)', async () => {
      mockedAxios.get.mockResolvedValue({ data: { ...pendingOrder, status: 'PAID' } });
      expect((await controller.vnpayIpn(vnpReturn())).RspCode).toBe('02');
      expect(mockedAxios.patch).not.toHaveBeenCalled();
    });

    it('00 và chuyển đơn sang PAID khi thanh toán thành công', async () => {
      mockedAxios.get.mockResolvedValue({ data: pendingOrder });
      mockedAxios.patch.mockResolvedValue({ data: { ...pendingOrder, status: 'PAID' } });
      expect(await controller.vnpayIpn(vnpReturn())).toEqual({ RspCode: '00', Message: 'Confirm Success' });
      expect(mockedAxios.patch).toHaveBeenCalledTimes(2);
    });

    it('00 nhưng không đổi trạng thái khi giao dịch thất bại', async () => {
      mockedAxios.get.mockResolvedValue({ data: pendingOrder });
      expect((await controller.vnpayIpn(vnpReturn({ vnp_ResponseCode: '24', vnp_TransactionStatus: '02' }))).RspCode).toBe('00');
      expect(mockedAxios.patch).not.toHaveBeenCalled();
    });
  });
});

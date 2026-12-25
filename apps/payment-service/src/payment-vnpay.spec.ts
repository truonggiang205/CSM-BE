import { Test, TestingModule } from '@nestjs/testing';
import { HttpException } from '@nestjs/common';
import axios from 'axios';
import * as jwt from 'jsonwebtoken';
import { PaymentLedgerService } from './payment-ledger.service';
import { ledgerProviders } from './testing/fake-payment-repository';
import { PaymentController } from './payment.controller';
import { buildSignData, signVnpay } from './vnpay';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

const ORDER_ID = '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b';
const SECRET = 'k'.repeat(32);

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
  let ledger: PaymentLedgerService;
  let payments: any[];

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

    const module: TestingModule = await Test.createTestingModule({
      controllers: [PaymentController],
      providers: ledgerProviders((payments = [])),
    }).compile();
    controller = module.get(PaymentController);
    ledger = module.get(PaymentLedgerService);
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

    it('Khách gửi method=MOMO cho đơn ATM -> vẫn phải trả qua VNPay, không nhận được link mô phỏng', async () => {
      mockedAxios.get.mockResolvedValue({ data: pendingOrder });
      const req: any = { headers: { 'x-user-id': 'u1', 'x-user-role': 'CUSTOMER' } };
      const result: any = await controller.createPayment({ orderId: ORDER_ID, amount: 1, method: 'MOMO' }, req);
      expect(result.provider).toBe('VNPAY');
      expect(result.token).toBeUndefined();
    });

    it('Đơn ATM không xác nhận được bằng trang mô phỏng khi đã bật VNPay', async () => {
      mockedAxios.get.mockResolvedValue({ data: pendingOrder });
      const token = jwt.sign({ orderId: ORDER_ID }, process.env.PAYMENT_SIMULATION_SECRET!);
      await expect(controller.simulateSuccessPost({ orderId: ORDER_ID, token }, '')).rejects.toMatchObject({ status: 400 });
      expect(payments).toHaveLength(0);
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
    it('Chữ ký hợp lệ + mã 00: chuyển đơn PENDING -> PAID rồi về trang đơn với payment=success', async () => {
      mockedAxios.get.mockResolvedValue({ data: pendingOrder });
      mockedAxios.patch.mockResolvedValue({ data: { ...pendingOrder, status: 'PAID' } });
      const res = mockRes();

      await controller.vnpayReturn(vnpReturn(), res);

      expect(mockedAxios.patch).toHaveBeenCalledTimes(1);
      expect(mockedAxios.patch.mock.calls[0][1]).toEqual({ status: 'PAID' });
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

    it('02 khi giao dịch đã ghi nhận (IPN gửi lại nhiều lần không ghi nhận 2 lần)', async () => {
      mockedAxios.get.mockResolvedValue({ data: pendingOrder });
      mockedAxios.patch.mockResolvedValue({ data: {} });
      expect((await controller.vnpayIpn(vnpReturn())).RspCode).toBe('00');
      expect((await controller.vnpayIpn(vnpReturn())).RspCode).toBe('02');
      expect(mockedAxios.patch).toHaveBeenCalledTimes(1);
      expect(payments).toHaveLength(1);
    });

    it('Khách trả tiền cho đơn đã huỷ: ghi sổ REFUND_REQUIRED, không đổi đơn', async () => {
      mockedAxios.get.mockResolvedValue({ data: { ...pendingOrder, status: 'CANCELLED' } });
      expect((await controller.vnpayIpn(vnpReturn())).RspCode).toBe('00');
      expect(payments[0]).toMatchObject({ status: 'REFUND_REQUIRED', provider_transaction_no: '14790000' });
      expect(mockedAxios.patch).not.toHaveBeenCalled();
    });

    it('Đơn bị huỷ đúng lúc ghi nhận (409): chuyển sang REFUND_REQUIRED', async () => {
      mockedAxios.get
        .mockResolvedValueOnce({ data: pendingOrder })
        .mockResolvedValueOnce({ data: pendingOrder })
        .mockResolvedValueOnce({ data: { ...pendingOrder, status: 'CANCELLED' } });
      mockedAxios.patch.mockRejectedValueOnce({ response: { status: 409 } });
      expect((await controller.vnpayIpn(vnpReturn())).RspCode).toBe('00');
      expect(payments[0].status).toBe('REFUND_REQUIRED');
    });

    it('Order-service lỗi: trả 99, giữ RECEIVED, job đối soát hoàn tất sau', async () => {
      mockedAxios.get.mockResolvedValue({ data: pendingOrder });
      mockedAxios.patch.mockRejectedValueOnce(new Error('ECONNREFUSED')).mockResolvedValueOnce({ data: {} });
      expect((await controller.vnpayIpn(vnpReturn())).RspCode).toBe('99');
      expect(payments[0].status).toBe('RECEIVED');

      await expect(ledger.reconcile(new Date(Date.now() + 60_000))).resolves.toBe(1);
      expect(payments[0].status).toBe('COMPLETED');
    });

    it('Hai giao dịch cùng trả một đơn: giao dịch thứ hai phải hoàn tiền', async () => {
      mockedAxios.get.mockResolvedValue({ data: pendingOrder });
      mockedAxios.patch.mockResolvedValue({ data: {} });
      await controller.vnpayIpn(vnpReturn());
      mockedAxios.get.mockResolvedValue({ data: { ...pendingOrder, status: 'PAID' } });
      await controller.vnpayIpn(vnpReturn({ vnp_TxnRef: `${ORDER_ID}-100000002`, vnp_TransactionNo: '14790001' }));
      expect(payments.map((p) => p.status)).toEqual(['COMPLETED', 'REFUND_REQUIRED']);
    });

    it('00 và chuyển đơn sang PAID khi thanh toán thành công', async () => {
      mockedAxios.get.mockResolvedValue({ data: pendingOrder });
      mockedAxios.patch.mockResolvedValue({ data: { ...pendingOrder, status: 'PAID' } });
      expect(await controller.vnpayIpn(vnpReturn())).toEqual({ RspCode: '00', Message: 'Confirm Success' });
      expect(mockedAxios.patch).toHaveBeenCalledTimes(1);
      expect(payments[0]).toMatchObject({ status: 'COMPLETED', provider_transaction_no: '14790000', amount: 125000 });
      expect(payments[0].raw_response).not.toHaveProperty('vnp_SecureHash');
    });

    it('00 nhưng không đổi trạng thái khi giao dịch thất bại', async () => {
      mockedAxios.get.mockResolvedValue({ data: pendingOrder });
      expect((await controller.vnpayIpn(vnpReturn({ vnp_ResponseCode: '24', vnp_TransactionStatus: '02' }))).RspCode).toBe('00');
      expect(mockedAxios.patch).not.toHaveBeenCalled();
    });
  });

  describe('Sổ giao dịch cho nhân sự', () => {
    const req = (role: string, branch = '') => ({ headers: { 'x-user-role': role, 'x-branch-id': branch, 'x-user-email': 'a@csm.vn' } }) as any;

    beforeEach(() => {
      payments.push({ id: 'p1', order_id: ORDER_ID, branch_id: 'br-01', status: 'REFUND_REQUIRED' });
    });

    it('Khách không xem được; quản lý chỉ thấy chi nhánh mình', async () => {
      await expect(controller.getTransactions(req('CUSTOMER'))).rejects.toMatchObject({ status: 403 });
      await expect(controller.getTransactions(req('BRANCH_MANAGER'))).rejects.toMatchObject({ status: 403 });
      await expect(controller.getTransactions(req('BRANCH_MANAGER', 'br-02'))).resolves.toHaveLength(0);
      await expect(controller.getTransactions(req('BRANCH_MANAGER', 'br-01'))).resolves.toHaveLength(1);
      await expect(controller.getTransactions(req('ADMIN'))).resolves.toHaveLength(1);
    });

    it('Xác nhận hoàn tiền: nhân viên và quản lý chi nhánh khác bị chặn, xác nhận hai lần trả 409', async () => {
      await expect(controller.confirmRefund('p1', req('STAFF', 'br-01'))).rejects.toMatchObject({ status: 403 });
      await expect(controller.confirmRefund('p1', req('BRANCH_MANAGER', 'br-02'))).rejects.toMatchObject({ status: 404 });
      await expect(controller.confirmRefund('p1', req('BRANCH_MANAGER', 'br-01'))).resolves.toMatchObject({ success: true });
      expect(payments[0]).toMatchObject({ status: 'REFUNDED', refunded_by: 'a@csm.vn' });
      await expect(controller.confirmRefund('p1', req('ADMIN'))).rejects.toMatchObject({ status: 409 });
    });

    it('refund-required chỉ nhận gọi nội bộ', async () => {
      await expect(controller.requireRefund(req('ADMIN'), { orderId: ORDER_ID })).rejects.toMatchObject({ status: 403 });
    });
  });

  it('Link VNPay hết hạn cùng lúc đơn bị tự huỷ; đơn quá hạn không tạo được link', async () => {
    const internal: any = { headers: { 'x-internal-secret': 'test-internal-secret' } };
    const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
    const respond = (createdAt: string) =>
      mockedAxios.get.mockImplementation((url: string) =>
        Promise.resolve({ data: url.endsWith('/settings') ? { paymentTimeoutMinutes: 30 } : { ...pendingOrder, created_at: createdAt } }),
      );
    const parse = (v: string) =>
      Date.UTC(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8), +v.slice(8, 10), +v.slice(10, 12), +v.slice(12, 14));

    respond(minutesAgo(10.5));
    const result: any = await controller.createPayment({ orderId: ORDER_ID, amount: 0, method: 'ATM' }, internal);
    const q = new URL(result.paymentUrl).searchParams;
    expect((parse(q.get('vnp_ExpireDate')!) - parse(q.get('vnp_CreateDate')!)) / 60_000).toBe(19);

    respond(minutesAgo(31));
    await expect(controller.createPayment({ orderId: ORDER_ID, amount: 0, method: 'ATM' }, internal)).rejects.toThrow('quá hạn');
  });

  describe('GET /payments/my/:orderId/refund', () => {
    const cancelled = { ...pendingOrder, status: 'CANCELLED' };
    const owner: any = { headers: { 'x-user-id': 'u1', 'x-user-role': 'CUSTOMER' } };

    it('chủ đơn thấy số tiền đang chờ hoàn, rồi thấy đã hoàn', async () => {
      mockedAxios.get.mockResolvedValue({ data: cancelled });
      expect(await controller.getMyRefund(ORDER_ID, owner)).toEqual({ status: null, amount: 0, refundedAt: null });

      const payment = await ledger.ensure(cancelled, 'VNPAY', `${ORDER_ID}-1`);
      await ledger.recordReceived(payment, { responseCode: '00' });
      expect(await controller.getMyRefund(ORDER_ID, owner)).toMatchObject({ status: 'REFUND_REQUIRED', amount: 125000 });

      await ledger.confirmRefund(payment.id, 'mgr@csm.vn');
      expect(await controller.getMyRefund(ORDER_ID, owner)).toMatchObject({ status: 'REFUNDED', amount: 125000 });
    });

    it('người khác nhận 404', async () => {
      mockedAxios.get.mockResolvedValue({ data: cancelled });
      const other: any = { headers: { 'x-user-id': 'u2', 'x-user-role': 'CUSTOMER' } };
      await expect(controller.getMyRefund(ORDER_ID, other)).rejects.toMatchObject({ status: 404 });
    });
  });
});

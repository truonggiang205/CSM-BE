import { Test, TestingModule } from '@nestjs/testing';
import axios from 'axios';
import { PaymentLedgerService } from './payment-ledger.service';
import { ledgerProviders } from './testing/fake-payment-repository';
import { PaymentController } from './payment.controller';
import { MOMO_SANDBOX_URL, MomoConfig, signMomoResult } from './momo';
import { buildTxnRef, parseOrderIdFromTxnRef } from './txn-ref';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

const ORDER_ID = '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b';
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
    orderId: `${ORDER_ID}-100000001`,
    requestId: `${ORDER_ID}-100000001`,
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

it('Mã giao dịch khác nhau mỗi lần và tách lại được orderId (UUID có dấu -)', () => {
  const a = buildTxnRef(ORDER_ID, new Date('2026-12-22T03:00:00.001Z'));
  const b = buildTxnRef(ORDER_ID, new Date('2026-12-22T03:00:00.002Z'));
  expect(a).toBe(`${ORDER_ID}-100000001`);
  expect(a).not.toBe(b);
  expect(parseOrderIdFromTxnRef(b)).toBe(ORDER_ID);
  expect(parseOrderIdFromTxnRef('khongcogach')).toBeNull();
  expect(parseOrderIdFromTxnRef(undefined)).toBeNull();
});

describe('Sổ giao dịch thanh toán', () => {
  let controller: PaymentController;
  let ledger: PaymentLedgerService;
  let payments: any[];
  const pendingOrder = { id: ORDER_ID, user_id: 'u1', total_amount: '125000.00', payment_method: 'MOMO', status: 'PENDING' };

  beforeEach(async () => {
    process.env.PAYMENT_SIMULATION = 'false';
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
    ledger = module.get(PaymentLedgerService);
    jest.resetAllMocks();
  });

  afterAll(() => MOMO_ENV.forEach((k) => delete process.env[k]));

  describe('Tiền về khi đơn đã đổi trạng thái', () => {
    it('Đơn bị huỷ đúng lúc ghi nhận (409): chuyển sang REFUND_REQUIRED', async () => {
      mockedAxios.get
        .mockResolvedValueOnce({ data: pendingOrder })
        .mockResolvedValueOnce({ data: pendingOrder })
        .mockResolvedValueOnce({ data: { ...pendingOrder, status: 'CANCELLED' } });
      mockedAxios.patch.mockRejectedValueOnce({ response: { status: 409 } });
      await controller.momoIpn(momoResult());
      expect(payments[0].status).toBe('REFUND_REQUIRED');
    });

    it('Order-service lỗi: trả 503, giữ RECEIVED, job đối soát hoàn tất sau', async () => {
      mockedAxios.get.mockResolvedValue({ data: pendingOrder });
      mockedAxios.patch.mockRejectedValueOnce(new Error('ECONNREFUSED')).mockResolvedValueOnce({ data: {} });
      await expect(controller.momoIpn(momoResult())).rejects.toMatchObject({ status: 503 });
      expect(payments[0].status).toBe('RECEIVED');

      await expect(ledger.reconcile(new Date(Date.now() + 60_000))).resolves.toBe(1);
      expect(payments[0].status).toBe('COMPLETED');
    });

    it('Hai giao dịch cùng trả một đơn: giao dịch thứ hai phải hoàn tiền', async () => {
      mockedAxios.get.mockResolvedValue({ data: pendingOrder });
      mockedAxios.patch.mockResolvedValue({ data: {} });
      await controller.momoIpn(momoResult());
      mockedAxios.get.mockResolvedValue({ data: { ...pendingOrder, status: 'PAID' } });
      await controller.momoIpn(momoResult({ orderId: `${ORDER_ID}-100000002`, transId: 4088878654 }));
      expect(payments.map((p) => p.status)).toEqual(['COMPLETED', 'REFUND_REQUIRED']);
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

  describe('GET /payments/my/:orderId/refund', () => {
    const cancelled = { ...pendingOrder, status: 'CANCELLED' };
    const owner: any = { headers: { 'x-user-id': 'u1', 'x-user-role': 'CUSTOMER' } };

    it('chủ đơn thấy số tiền đang chờ hoàn, rồi thấy đã hoàn', async () => {
      mockedAxios.get.mockResolvedValue({ data: cancelled });
      expect(await controller.getMyRefund(ORDER_ID, owner)).toEqual({ status: null, amount: 0, refundedAt: null });

      const payment = await ledger.ensure(cancelled, 'MOMO', `${ORDER_ID}-1`);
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

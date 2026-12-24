import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CashController } from './cash.controller';

describe('CashController: công ty nhận tiền, quản lý chi nhánh chỉ xem', () => {
  const cash = {
    getSummary: jest.fn(),
    getHoldingOrders: jest.fn(),
    getRemittances: jest.fn(),
    createRemittance: jest.fn(),
  };
  const controller = new CashController(cash as any);
  const as = (role: string, branch_id?: string) => ({ user: { id: 'u1', email: 'u1@csm.vn', role, branch_id } });

  beforeEach(() => jest.clearAllMocks());

  it('ADMIN xem mọi chi nhánh hoặc lọc theo một chi nhánh', () => {
    controller.getSummary(as('ADMIN'), {});
    controller.getSummary(as('ADMIN'), { branchId: 'br-02' });
    expect(cash.getSummary.mock.calls).toEqual([[undefined], ['br-02']]);
  });

  it('BRANCH_MANAGER luôn bị ép về chi nhánh mình dù gửi branchId khác', () => {
    const req = as('BRANCH_MANAGER', 'br-01');
    controller.getSummary(req, { branchId: 'br-02' });
    controller.getHolding(req, { branchId: 'br-02' });
    controller.getRemittances(req, { branchId: 'br-02' });
    expect(cash.getSummary).toHaveBeenCalledWith('br-01');
    expect(cash.getHoldingOrders).toHaveBeenCalledWith('br-01');
    expect(cash.getRemittances).toHaveBeenCalledWith('br-01', undefined, undefined);
  });

  it('BRANCH_MANAGER chưa gán chi nhánh, STAFF và CUSTOMER bị từ chối xem', () => {
    for (const req of [as('BRANCH_MANAGER'), as('STAFF', 'br-01'), as('CUSTOMER')]) {
      expect(() => controller.getSummary(req, {})).toThrow(ForbiddenException);
    }
  });

  it('ADMIN xem đơn chưa nộp phải chọn chi nhánh', () => {
    expect(() => controller.getHolding(as('ADMIN'), {})).toThrow(BadRequestException);
  });

  it('chỉ ADMIN được xác nhận đã nhận tiền', () => {
    const body = { branchId: 'br-01', orderIds: ['o1'] };
    for (const role of ['BRANCH_MANAGER', 'STAFF', 'CUSTOMER', 'SYSTEM']) {
      expect(() => controller.createRemittance(as(role, 'br-01'), body)).toThrow(ForbiddenException);
    }
    expect(cash.createRemittance).not.toHaveBeenCalled();
    controller.createRemittance(as('ADMIN'), body);
    expect(cash.createRemittance).toHaveBeenCalledWith(body, 'u1@csm.vn');
  });
});

import { Reflector } from '@nestjs/core';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { InventoryController } from './inventory.controller';
import { InternalOnlyGuard } from './guards/internal-only.guard';
import { RolesGuard } from './guards/roles.guard';

describe('RolesGuard Test (Tu choi dung role & phan quyen chi nhanh)', () => {
  let guard: RolesGuard;
  let reflector: Reflector;

  beforeEach(() => {
    reflector = new Reflector();
    guard = new RolesGuard(reflector);
  });

  function createMockExecutionContext(headers: Record<string, string>, body: any = {}, params: any = {}): ExecutionContext {
    return {
      switchToHttp: () => ({
        getRequest: () => ({
          headers,
          body,
          params,
          user: null,
        }),
      }),
      getHandler: () => ({}),
      getClass: () => ({}),
    } as any;
  }

  it('1. Endpoint khong yeu cau role -> Cho phep truy cap (true)', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(null);
    const context = createMockExecutionContext({});
    expect(guard.canActivate(context)).toBe(true);
  });

  it('2. Khong co header role hoac user -> Tu choi 403 Forbidden', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['ADMIN']);
    const context = createMockExecutionContext({});
    expect(() => guard.canActivate(context)).toThrow(
      new ForbiddenException('Không tìm thấy quyền hạn người dùng'),
    );
  });

  it('3. User co role CUSTOMER goi endpoint yeu cau [ADMIN, BRANCH_MANAGER] -> Tu choi 403 Forbidden', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['ADMIN', 'BRANCH_MANAGER']);
    const context = createMockExecutionContext({ 'x-user-role': 'CUSTOMER' });
    expect(() => guard.canActivate(context)).toThrow(
      new ForbiddenException('Quyền truy cập bị từ chối: Yêu cầu vai trò [ADMIN, BRANCH_MANAGER]'),
    );
  });

  it('4. User co role ADMIN goi endpoint yeu cau [ADMIN] -> Cho phep truy cap (true)', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['ADMIN']);
    const context = createMockExecutionContext({ 'x-user-role': 'ADMIN' });
    expect(guard.canActivate(context)).toBe(true);
  });

  it('5. BRANCH_MANAGER thao tac sai chi nhanh -> Tu choi 403 Forbidden', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['BRANCH_MANAGER']);
    const context = createMockExecutionContext(
      { 'x-user-role': 'BRANCH_MANAGER', 'x-branch-id': 'br-01' },
      { branchId: 'br-02' }, // Body muốn tác động lên chi nhánh br-02
    );
    expect(() => guard.canActivate(context)).toThrow(
      new ForbiddenException('Quản lý chi nhánh chỉ được phép thao tác trên đúng chi nhánh được phân công'),
    );
  });

  it('6. BRANCH_MANAGER thao tac dung chi nhanh -> Cho phep truy cap (true)', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['BRANCH_MANAGER']);
    const context = createMockExecutionContext(
      { 'x-user-role': 'BRANCH_MANAGER', 'x-branch-id': 'br-01' },
      { branchId: 'br-01' }, // Trùng khớp br-01
    );
    expect(guard.canActivate(context)).toBe(true);
  });

  it('7. BRANCH_MANAGER chua duoc gan chi nhanh -> Tu choi 403 Forbidden', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['BRANCH_MANAGER']);
    const context = createMockExecutionContext({ 'x-user-role': 'BRANCH_MANAGER' }, { branchId: 'br-01' });
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });
});

describe('Nhap hang vao kho (add-stock): chi cong ty', () => {
  const guard = new RolesGuard(new Reflector());
  const contextFor = (role: string) =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({ headers: { 'x-user-role': role, 'x-branch-id': 'br-01' }, body: { branchId: 'br-01' }, params: {} }),
      }),
      getHandler: () => InventoryController.prototype.addStock,
      getClass: () => InventoryController,
    }) as any;

  it('ADMIN duoc nhap hang', () => {
    expect(guard.canActivate(contextFor('ADMIN'))).toBe(true);
  });

  it.each(['BRANCH_MANAGER', 'STAFF', 'CUSTOMER'])('%s bi tu choi, ke ca chi nhanh cua minh', (role) => {
    expect(() => guard.canActivate(contextFor(role))).toThrow(ForbiddenException);
  });
});

describe('Endpoint kho noi bo (InternalOnlyGuard)', () => {
  const guard = new InternalOnlyGuard();
  const contextWith = (headers: Record<string, string>) =>
    ({ switchToHttp: () => ({ getRequest: () => ({ headers }) }) }) as any;

  beforeEach(() => {
    process.env.INTERNAL_SECRET = 'unit-test-internal-secret-min-32-chars!!';
  });

  it.each(['CUSTOMER', 'STAFF', 'BRANCH_MANAGER', 'ADMIN'])('%s khong co khoa noi bo -> 403', (role) => {
    expect(() => guard.canActivate(contextWith({ 'x-user-role': role }))).toThrow(ForbiddenException);
  });

  it('Sai khoa noi bo -> 403, dung khoa -> cho phep', () => {
    expect(() => guard.canActivate(contextWith({ 'x-internal-secret': 'sai' }))).toThrow(ForbiddenException);
    expect(guard.canActivate(contextWith({ 'x-internal-secret': process.env.INTERNAL_SECRET! }))).toBe(true);
  });

  it.each(['reserveStock', 'confirmDeductStock', 'releaseStock', 'returnStock', 'getOpenReservations'] as const)(
    '%s da gan InternalOnlyGuard',
    (method) => {
      const guards = Reflect.getMetadata('__guards__', InventoryController.prototype[method]) || [];
      expect(guards).toContain(InternalOnlyGuard);
    },
  );
});

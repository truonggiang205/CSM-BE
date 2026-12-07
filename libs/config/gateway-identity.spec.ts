import { trustGatewayIdentityHeaders } from './index';

describe('trustGatewayIdentityHeaders (chống giả mạo header danh tính khi gọi thẳng service con)', () => {
  const SECRET = 'internal-secret-for-unit-test-min-32-chars';
  const run = (headers: Record<string, any>) => {
    const req: any = { headers: { ...headers } };
    const next = jest.fn();
    trustGatewayIdentityHeaders()(req, {}, next);
    expect(next).toHaveBeenCalled();
    return req.headers;
  };
  const identity = { 'x-user-id': 'u1', 'x-user-role': 'ADMIN', 'x-user-email': 'a@b.c', 'x-branch-id': 'br-01' };

  beforeEach(() => {
    process.env.INTERNAL_SECRET = SECRET;
  });

  it('Gọi thẳng service con kèm x-user-role: ADMIN -> header bị xoá', () => {
    const h = run(identity);
    expect(h['x-user-id']).toBeUndefined();
    expect(h['x-user-role']).toBeUndefined();
    expect(h['x-branch-id']).toBeUndefined();
  });

  it('Sai x-gateway-auth -> header bị xoá', () => {
    const h = run({ ...identity, 'x-gateway-auth': 'wrong' });
    expect(h['x-user-role']).toBeUndefined();
  });

  it('Request từ API Gateway (đúng x-gateway-auth) -> giữ header, bỏ x-gateway-auth', () => {
    const h = run({ ...identity, 'x-gateway-auth': SECRET });
    expect(h['x-user-role']).toBe('ADMIN');
    expect(h['x-gateway-auth']).toBeUndefined();
  });

  it('Gọi nội bộ giữa các service (đúng x-internal-secret) -> giữ header', () => {
    const h = run({ ...identity, 'x-internal-secret': SECRET });
    expect(h['x-user-id']).toBe('u1');
  });

  it('Thiếu INTERNAL_SECRET -> không tin header nào', () => {
    delete process.env.INTERNAL_SECRET;
    const h = run({ ...identity, 'x-gateway-auth': '' });
    expect(h['x-user-role']).toBeUndefined();
  });
});

import { isIdentityAwareEndpoint, isInternalOnlyPath, isPublicEndpoint } from './proxy.controller';

describe('API Gateway chặn endpoint nội bộ', () => {
  it.each([
    'inventory/reserve-stock',
    'inventory/confirm-deduct',
    'inventory/release-stock',
    'inventory/return-stock',
    'inventory/open-reservations',
    'inventory/Reserve-Stock',
    'inventory//release-stock',
    'inventory/%72eserve-stock',
    'discounts/vouchers/claim',
    'flash-sales/release',
    'combos/rollback-purchase',
    'auth/internal/users/u-1/contact',
    'auth/%69nternal/users/u-1/contact',
  ])('chặn %s', (path) => expect(isInternalOnlyPath(path)).toBe(true));

  it.each(['inventory/add-stock', 'inventory/branch/br-01', 'orders', 'discounts/vouchers/validate', 'combos/abc%'])(
    'cho qua %s',
    (path) => expect(isInternalOnlyPath(path)).toBe(false),
  );
});

describe('API Gateway cho khách chưa đăng nhập xem trang Ưu đãi', () => {
  it.each(['today-deals', 'discounts/today-deals', 'flash-sales', 'combos'])('GET %s không cần đăng nhập', (path) =>
    expect(isPublicEndpoint('GET', path)).toBe(true),
  );

  it('chỉ mở phương thức GET', () => expect(isPublicEndpoint('POST', 'discounts/today-deals')).toBe(false));
});

describe('API Gateway với token hết hạn ở đường dẫn công khai', () => {
  it.each(['/api/v1/vouchers', '/api/v1/discounts/vouchers/validate', '/api/v1/spin-wheel/status', '/api/v1/flash-sales/current/quota'])(
    '%s phụ thuộc người gọi nên phải báo 401 để làm mới phiên',
    (path) => expect(isIdentityAwareEndpoint(path)).toBe(true),
  );

  it('danh sách đầy đủ của admin (?all=true) cũng vậy, còn danh mục công khai thì vẫn xem được', () => {
    expect(isIdentityAwareEndpoint('/api/v1/combos', { all: 'true' })).toBe(true);
    expect(isIdentityAwareEndpoint('/api/v1/combos')).toBe(false);
    expect(isIdentityAwareEndpoint('/api/v1/products')).toBe(false);
  });
});

describe('API Gateway cho cổng thanh toán gọi lại không cần JWT', () => {
  it.each([
    ['GET', 'payments/vnpay/return'],
    ['GET', 'payments/momo/return'],
    ['POST', 'payments/momo/ipn'],
  ])('%s %s', (method, path) => expect(isPublicEndpoint(method, `/api/v1/${path}`)).toBe(true));

  it('không mở phương thức khác hay sổ giao dịch', () => {
    expect(isPublicEndpoint('POST', '/api/v1/payments/momo/return')).toBe(false);
    expect(isPublicEndpoint('GET', '/api/v1/payments/momo/ipn')).toBe(false);
    expect(isPublicEndpoint('GET', '/api/v1/payments/transactions')).toBe(false);
  });
});

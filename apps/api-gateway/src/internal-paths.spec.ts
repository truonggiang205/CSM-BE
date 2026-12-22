import { isInternalOnlyPath } from './proxy.controller';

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
  ])('chặn %s', (path) => expect(isInternalOnlyPath(path)).toBe(true));

  it.each(['inventory/add-stock', 'inventory/branch/br-01', 'orders', 'discounts/vouchers/validate', 'combos/abc%'])(
    'cho qua %s',
    (path) => expect(isInternalOnlyPath(path)).toBe(false),
  );
});

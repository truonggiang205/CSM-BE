import { Voucher, VoucherScope } from './entities/voucher.entity';
import { getEligibleAmount, hasUsableDailyWindow, isWithinDailyWindow } from './voucher-conditions';

const vn = (time: string, day = '2026-12-24') => new Date(`${day}T${time}+07:00`);

describe('Khung giờ áp dụng mỗi ngày (giờ Việt Nam)', () => {
  const afternoon = { daily_start_time: '14:00', daily_end_time: '16:00' };
  const overnight = { daily_start_time: '22:00', daily_end_time: '02:00' };

  it.each([
    ['13:59:59', false],
    ['14:00:00', true],
    ['15:59:59', true],
    ['16:00:00', false],
  ])('14:00 – 16:00, lúc %s -> %s', (time, expected) => {
    expect(isWithinDailyWindow(afternoon, vn(time))).toBe(expected);
  });

  it.each([
    ['21:59:59', false],
    ['22:00:00', true],
    ['00:30:00', true],
    ['01:59:59', true],
    ['02:00:00', false],
    ['12:00:00', false],
  ])('qua đêm 22:00 – 02:00, lúc %s -> %s', (time, expected) => {
    expect(isWithinDailyWindow(overnight, vn(time))).toBe(expected);
  });

  it('không đặt khung giờ thì áp dụng cả ngày', () => {
    expect(isWithinDailyWindow({ daily_start_time: null, daily_end_time: null }, vn('03:00:00'))).toBe(true);
  });

  it('phát hiện khung giờ không bao giờ rơi vào thời hạn hiệu lực', () => {
    expect(hasUsableDailyWindow(afternoon, vn('08:00:00'), vn('10:00:00'))).toBe(false);
    expect(hasUsableDailyWindow(afternoon, vn('08:00:00'), vn('14:00:00'))).toBe(false);
    expect(hasUsableDailyWindow(afternoon, vn('08:00:00'), vn('14:01:00'))).toBe(true);
    expect(hasUsableDailyWindow(afternoon, vn('15:00:00'), vn('15:30:00'))).toBe(true);
    expect(hasUsableDailyWindow(afternoon, vn('17:00:00'), vn('15:00:00', '2026-12-25'))).toBe(true);
    expect(hasUsableDailyWindow(overnight, vn('00:30:00'), vn('01:00:00'))).toBe(true);
  });
});

describe('Phần tiền được tính giảm giá', () => {
  const items = [
    { productId: 'coca', categoryId: 'drink', amount: 30000 },
    { productId: 'pepsi', categoryId: 'drink', amount: 20000 },
    { productId: 'banh-mi', categoryId: 'food', amount: 25000 },
  ];
  const voucher = (scope: VoucherScope, ...ids: string[]) =>
    ({ scope, scope_targets: ids.map((id) => ({ id, name: id })) }) as Voucher;

  it('toàn đơn, theo sản phẩm và theo nhóm sản phẩm', () => {
    expect(getEligibleAmount(voucher(VoucherScope.ALL), 100000, items)).toBe(100000);
    expect(getEligibleAmount({} as Voucher, 100000, items)).toBe(100000);
    expect(getEligibleAmount(voucher(VoucherScope.PRODUCT, 'coca', 'banh-mi'), 100000, items)).toBe(55000);
    expect(getEligibleAmount(voucher(VoucherScope.CATEGORY, 'drink'), 100000, items)).toBe(50000);
    expect(getEligibleAmount(voucher(VoucherScope.CATEGORY, 'milk'), 100000, items)).toBe(0);
  });
});

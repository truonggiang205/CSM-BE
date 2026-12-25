import { Voucher, VoucherScope } from './entities/voucher.entity';
import { hasUsableDailyWindow, isWithinDailyWindow } from './voucher-conditions';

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

import { BadRequestException } from '@nestjs/common';
import { Voucher, VoucherScope } from './entities/voucher.entity';

/** Một món lẻ trong giỏ, dùng để tính phần tiền được voucher giảm. Combo không nằm trong danh sách này. */
export interface VoucherOrderItem {
  productId: string;
  categoryId?: string | null;
  /** Thành tiền của dòng = đơn giá thực trả × số lượng */
  amount: number;
}

const DAY_MINUTES = 24 * 60;
const VN_OFFSET_MINUTES = 7 * 60;

const toMinutes = (time: string): number => {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
};

/** Số phút tính từ mốc epoch theo giờ Việt Nam, không phụ thuộc múi giờ của máy chủ */
const vnEpochMinutes = (date: Date): number => date.getTime() / 60_000 + VN_OFFSET_MINUTES;

type DailyWindow = Pick<Voucher, 'daily_start_time' | 'daily_end_time'>;

const windowOf = (v: DailyWindow) => {
  if (!v.daily_start_time || !v.daily_end_time) return null;
  const start = toMinutes(v.daily_start_time);
  const end = toMinutes(v.daily_end_time);
  // Giờ kết thúc nhỏ hơn giờ bắt đầu nghĩa là khung giờ qua đêm (vd. 22:00 – 02:00)
  return { start, length: (end - start + DAY_MINUTES) % DAY_MINUTES };
};

/** Đang trong khung giờ áp dụng mỗi ngày: tính cả phút bắt đầu, không tính phút kết thúc */
export function isWithinDailyWindow(v: DailyWindow, now: Date = new Date()): boolean {
  const window = windowOf(v);
  if (!window) return true;
  const minuteOfDay = vnEpochMinutes(now) % DAY_MINUTES;
  return (minuteOfDay - window.start + DAY_MINUTES) % DAY_MINUTES < window.length;
}

/** Trong thời hạn hiệu lực có ít nhất một lúc rơi vào khung giờ hay không */
export function hasUsableDailyWindow(v: DailyWindow, startDate: Date, endDate: Date): boolean {
  if (isWithinDailyWindow(v, startDate)) return true;
  const window = windowOf(v)!;
  const startMinute = vnEpochMinutes(startDate);
  const untilWindow = (window.start - (startMinute % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  return startMinute + untilWindow < vnEpochMinutes(endDate);
}

export function assertWithinDailyWindow(v: Voucher, now: Date = new Date()): void {
  if (!isWithinDailyWindow(v, now)) {
    throw new BadRequestException(
      `Mã giảm giá '${v.code}' chỉ áp dụng từ ${v.daily_start_time} đến ${v.daily_end_time} mỗi ngày.`,
    );
  }
}

/**
 * Phần tiền trong đơn được tính giảm giá.
 * Voucher toàn đơn: cả đơn. Voucher theo sản phẩm / nhóm: chỉ các món lẻ thuộc phạm vi, không gồm combo.
 */
export function getEligibleAmount(v: Voucher, orderValue: number, items: VoucherOrderItem[]): number {
  if (!v.scope || v.scope === VoucherScope.ALL) return orderValue;
  const targetIds = new Set((v.scope_targets || []).map((t) => t.id));
  const eligible = items.reduce((sum, item) => {
    const key = v.scope === VoucherScope.PRODUCT ? item.productId : item.categoryId;
    return key && targetIds.has(String(key)) ? sum + Number(item.amount) : sum;
  }, 0);
  return Math.min(eligible, orderValue);
}

export function assertHasEligibleItems(v: Voucher, eligibleAmount: number): void {
  if (!v.scope || v.scope === VoucherScope.ALL || eligibleAmount > 0) return;
  const names = (v.scope_targets || []).map((t) => t.name);
  const shown = names.slice(0, 3).join(', ') + (names.length > 3 ? ` và ${names.length - 3} mục khác` : '');
  throw new BadRequestException(
    v.scope === VoucherScope.PRODUCT
      ? `Mã giảm giá '${v.code}' chỉ áp dụng cho sản phẩm: ${shown}. Giỏ hàng chưa có sản phẩm này.`
      : `Mã giảm giá '${v.code}' chỉ áp dụng cho nhóm sản phẩm: ${shown}. Giỏ hàng chưa có sản phẩm thuộc nhóm này.`,
  );
}

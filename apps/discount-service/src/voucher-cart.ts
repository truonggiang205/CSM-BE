import { BadRequestException } from '@nestjs/common';
import { DiscountType, Voucher, VoucherScope } from './entities/voucher.entity';
import { VoucherOrderItem, assertHasEligibleItems, isEligibleItem } from './voucher-conditions';

/** Loại voucher quyết định mã nào dùng chung được với mã nào trong một đơn */
export enum VoucherKind {
  ITEM = 'ITEM', // Theo sản phẩm / nhóm sản phẩm
  ORDER = 'ORDER', // Toàn đơn
  FREESHIP = 'FREESHIP', // Phí giao hàng
}

/** Số mã tối đa mỗi loại trong một đơn (tổng cộng 4 mã) */
export const VOUCHER_LIMITS: Record<VoucherKind, number> = {
  [VoucherKind.ITEM]: 2,
  [VoucherKind.ORDER]: 1,
  [VoucherKind.FREESHIP]: 1,
};

/** Thứ tự tính: giảm theo món trước, mã toàn đơn tính trên phần tiền hàng còn lại, freeship tính trên phí giao hàng */
const KIND_ORDER = [VoucherKind.ITEM, VoucherKind.ORDER, VoucherKind.FREESHIP];

const LIMIT_MESSAGES: Record<VoucherKind, string> = {
  [VoucherKind.ITEM]: `Mỗi đơn dùng tối đa ${VOUCHER_LIMITS.ITEM} mã theo mặt hàng.`,
  [VoucherKind.ORDER]: `Mỗi đơn chỉ dùng ${VOUCHER_LIMITS.ORDER} mã giảm toàn đơn.`,
  [VoucherKind.FREESHIP]: `Mỗi đơn chỉ dùng ${VOUCHER_LIMITS.FREESHIP} mã freeship.`,
};

const fmt = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

export function getVoucherKind(v: Pick<Voucher, 'is_freeship' | 'scope'>): VoucherKind {
  if (v.is_freeship) return VoucherKind.FREESHIP;
  return !v.scope || v.scope === VoucherScope.ALL ? VoucherKind.ORDER : VoucherKind.ITEM;
}

export interface CartVoucherResult {
  voucher: Voucher;
  kind: VoucherKind;
  discountAmount: number;
}

export interface RejectedVoucher {
  code: string;
  error: Error;
}

function computeDiscount(v: Voucher, base: number): number {
  let discount = Number(v.discount_value);
  if (!v.is_freeship && v.discount_type === DiscountType.PERCENTAGE) {
    // Tiền Việt không có số lẻ: làm tròn xuống đồng
    discount = Math.floor((base * discount) / 100);
    if (v.max_discount_amount) discount = Math.min(discount, Number(v.max_discount_amount));
  }
  return Math.min(discount, base);
}

function assertMinOrder(v: Voucher, amount: number, kind: VoucherKind) {
  const min = Number(v.min_order_value);
  if (amount >= min) return;
  throw new BadRequestException(
    kind === VoucherKind.ITEM
      ? `Các món được áp dụng mã '${v.code}' chưa đạt giá trị tối thiểu ${fmt(min)}.`
      : `Đơn hàng chưa đạt giá trị tối thiểu ${fmt(min)} để sử dụng mã này.`,
  );
}

/**
 * Tính một giỏ hàng dùng nhiều voucher cùng lúc. Các voucher truyền vào đã qua kiểm tra hạn, lượt dùng, chủ sở hữu.
 * - Mỗi món chỉ được giảm bởi một mã theo mặt hàng
 * - Mức mua tối thiểu tính trước khi giảm: mã theo mặt hàng xét tiền của các món phù hợp, mã khác xét cả đơn
 * - Tiền giảm không vượt quá tiền hàng / phí giao hàng
 */
export function applyVouchersToCart(
  vouchers: Voucher[],
  cart: { orderValue: number; shippingFee: number; items: VoucherOrderItem[] },
): { applied: CartVoucherResult[]; rejected: RejectedVoucher[] } {
  const applied: CartVoucherResult[] = [];
  const rejected: RejectedVoucher[] = [];
  const used: Record<VoucherKind, number> = { ITEM: 0, ORDER: 0, FREESHIP: 0 };
  /** Món đã được giảm (theo vị trí trong giỏ) -> mã đang giảm món đó */
  const coveredBy = new Map<number, string>();
  let remainingGoods = cart.orderValue;

  const applyOne = (v: Voucher, kind: VoucherKind): number => {
    if (used[kind] >= VOUCHER_LIMITS[kind]) throw new BadRequestException(LIMIT_MESSAGES[kind]);

    const isScoped = v.scope && v.scope !== VoucherScope.ALL;
    const matched = isScoped ? cart.items.flatMap((item, i) => (isEligibleItem(v, item) ? [i] : [])) : [];
    const matchedAmount = Math.min(
      matched.reduce((sum, i) => sum + Number(cart.items[i].amount), 0),
      cart.orderValue,
    );
    assertHasEligibleItems(v, matchedAmount);
    assertMinOrder(v, kind === VoucherKind.ITEM ? matchedAmount : cart.orderValue, kind);

    if (kind === VoucherKind.FREESHIP) {
      if (cart.shippingFee <= 0) {
        throw new BadRequestException(
          `Đơn hàng đã được miễn phí giao hàng nên không cần dùng mã giảm giá '${v.code}'.`,
        );
      }
      return computeDiscount(v, cart.shippingFee);
    }

    if (kind === VoucherKind.ITEM) {
      const conflict = matched.map((i) => coveredBy.get(i)).find(Boolean);
      if (conflict) {
        throw new BadRequestException(
          `Mã '${v.code}' trùng món với mã '${conflict}'. Mỗi món chỉ được giảm bởi một mã theo mặt hàng.`,
        );
      }
      matched.forEach((i) => coveredBy.set(i, v.code));
    } else if (cart.orderValue > 0 && remainingGoods <= 0) {
      throw new BadRequestException(`Tiền hàng đã được giảm hết nên không cần dùng thêm mã '${v.code}'.`);
    }
    const discount = Math.min(
      computeDiscount(v, kind === VoucherKind.ITEM ? matchedAmount : remainingGoods),
      remainingGoods,
    );
    remainingGoods -= discount;
    return discount;
  };

  for (const kind of KIND_ORDER) {
    for (const voucher of vouchers.filter((v) => getVoucherKind(v) === kind)) {
      try {
        const discountAmount = applyOne(voucher, kind);
        if (discountAmount <= 0) throw new BadRequestException(`Mã '${voucher.code}' không giảm được cho đơn hàng này.`);
        used[kind] += 1;
        applied.push({ voucher, kind, discountAmount });
      } catch (error: any) {
        rejected.push({ code: voucher.code, error });
      }
    }
  }
  return { applied, rejected };
}

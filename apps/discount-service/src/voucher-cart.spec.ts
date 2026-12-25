import { DiscountType, Voucher, VoucherScope } from './entities/voucher.entity';
import { applyVouchersToCart } from './voucher-cart';

const voucher = (code: string, extra: Partial<Voucher> = {}) =>
  ({
    code,
    discount_type: DiscountType.FIXED_AMOUNT,
    discount_value: 10000,
    min_order_value: 0,
    is_freeship: false,
    scope: VoucherScope.ALL,
    scope_targets: null,
    ...extra,
  }) as Voucher;
const forCategory = (code: string, id: string, extra: Partial<Voucher> = {}) =>
  voucher(code, { scope: VoucherScope.CATEGORY, scope_targets: [{ id, name: id }], ...extra });
const forProduct = (code: string, id: string, extra: Partial<Voucher> = {}) =>
  voucher(code, { scope: VoucherScope.PRODUCT, scope_targets: [{ id, name: id }], ...extra });
const percent = (value: number, max = 1_000_000) => ({
  discount_type: DiscountType.PERCENTAGE,
  discount_value: value,
  max_discount_amount: max,
});
const freeship = (code: string, extra: Partial<Voucher> = {}) =>
  voucher(code, { is_freeship: true, discount_value: 30000, ...extra });

describe('Dùng nhiều voucher cho một đơn', () => {
  const cart = {
    orderValue: 200000,
    shippingFee: 15000,
    items: [
      { productId: 'coca', categoryId: 'drink', amount: 40000 },
      { productId: 'pepsi', categoryId: 'drink', amount: 20000 },
      { productId: 'oreo', categoryId: 'snack', amount: 50000 },
      { productId: 'mi-ly', categoryId: 'noodle', amount: 30000 },
      // 60.000đ còn lại là combo, không nằm trong danh sách món lẻ
    ],
  };
  const run = (vouchers: Voucher[], over: Partial<typeof cart> = {}) => {
    const { applied, rejected } = applyVouchersToCart(vouchers, { ...cart, ...over });
    return {
      applied: applied.map((a) => [a.voucher.code, a.discountAmount]),
      rejected: rejected.map((r) => [r.code, r.error.message]),
    };
  };

  it('dùng đủ 4 mã: giảm theo món trước, mã toàn đơn tính trên phần còn lại, freeship không quá phí giao', () => {
    const res = run([
      freeship('SHIP'),
      voucher('ALL10', percent(10)),
      forCategory('DRINK10', 'drink', percent(10)),
      forCategory('SNACK', 'snack'),
    ]);
    expect(res).toEqual({
      applied: [
        ['DRINK10', 6000],
        ['SNACK', 10000],
        ['ALL10', 18400], // 10% của 200.000 - 16.000
        ['SHIP', 15000],
      ],
      rejected: [],
    });
  });

  it('quá số mã cho phép của từng loại thì mã chọn sau bị từ chối', () => {
    const res = run([
      forCategory('DRINK', 'drink'),
      forCategory('SNACK', 'snack'),
      forCategory('NOODLE', 'noodle'),
      voucher('ALL1'),
      voucher('ALL2'),
      freeship('SHIP1'),
      freeship('SHIP2'),
    ]);
    expect(res.applied.map(([code]) => code)).toEqual(['DRINK', 'SNACK', 'ALL1', 'SHIP1']);
    expect(res.rejected).toEqual([
      ['NOODLE', expect.stringContaining('tối đa 2 mã theo mặt hàng')],
      ['ALL2', expect.stringContaining('chỉ dùng 1 mã giảm toàn đơn')],
      ['SHIP2', expect.stringContaining('chỉ dùng 1 mã freeship')],
    ]);
  });

  it('một món không được giảm bởi hai mã theo mặt hàng', () => {
    const res = run([forCategory('DRINK', 'drink'), forProduct('COCA', 'coca'), forProduct('OREO', 'oreo')]);
    expect(res.applied.map(([code]) => code)).toEqual(['DRINK', 'OREO']);
    expect(res.rejected).toEqual([['COCA', expect.stringContaining("trùng món với mã 'DRINK'")]]);
  });

  it('mức mua tối thiểu tính trước khi giảm: mã mặt hàng xét các món phù hợp, mã khác xét cả đơn', () => {
    const res = run([
      forCategory('DRINK60', 'drink', { min_order_value: 60000 }),
      forCategory('SNACK60', 'snack', { min_order_value: 60000 }),
      voucher('ALL200', { min_order_value: 200000 }),
      freeship('SHIP201', { min_order_value: 201000 }),
    ]);
    expect(res.applied.map(([code]) => code)).toEqual(['DRINK60', 'ALL200']);
    expect(res.rejected.map(([code]) => code)).toEqual(['SNACK60', 'SHIP201']);
  });

  it('tổng giảm tiền hàng không vượt tiền hàng, và không trừ lượt mã không còn gì để giảm', () => {
    const items = [{ productId: 'coca', categoryId: 'drink', amount: 40000 }];
    const small = { orderValue: 40000, items };
    expect(run([forCategory('DRINK', 'drink', { discount_value: 35000 }), voucher('ALL')], small).applied).toEqual([
      ['DRINK', 35000],
      ['ALL', 5000],
    ]);
    const res = run([forCategory('DRINK', 'drink', { discount_value: 90000 }), voucher('ALL')], small);
    expect(res.applied).toEqual([['DRINK', 40000]]);
    expect(res.rejected).toEqual([['ALL', expect.stringContaining('đã được giảm hết')]]);
  });

  it('đơn đã miễn phí giao hàng thì không nhận mã freeship, mã khác vẫn dùng được', () => {
    const res = run([freeship('SHIP'), voucher('ALL')], { shippingFee: 0 });
    expect(res.applied).toEqual([['ALL', 10000]]);
    expect(res.rejected).toEqual([['SHIP', expect.stringContaining('đã được miễn phí giao hàng')]]);
  });
});

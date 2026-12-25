import { DataSource } from 'typeorm';
import { DiscountService } from '../../apps/discount-service/src/discount.service';
import { Voucher, DiscountType, VoucherScope } from '../../apps/discount-service/src/entities/voucher.entity';
import { VoucherUsage } from '../../apps/discount-service/src/entities/voucher-usage.entity';
import { FlashSaleCampaign } from '../../apps/discount-service/src/entities/flash-sale-campaign.entity';
import { FlashSaleItem } from '../../apps/discount-service/src/entities/flash-sale-item.entity';
import { FlashSalePurchase } from '../../apps/discount-service/src/entities/flash-sale-purchase.entity';
import { Combo } from '../../apps/discount-service/src/entities/combo.entity';
import { ComboItem } from '../../apps/discount-service/src/entities/combo-item.entity';
import { SpinHistory } from '../../apps/discount-service/src/entities/spin-history.entity';
import { createTestDatabase } from './test-database';

const outcome = async (p: Promise<any>) => p.then(() => 'ok', (e) => e.getStatus?.() ?? e.message);

describe('Khuyến mãi trên MySQL thật', () => {
  let dataSource: DataSource;
  let drop: () => Promise<void>;
  let service: DiscountService;

  beforeAll(async () => {
    ({ dataSource, drop } = await createTestDatabase('discount', [
      Voucher, VoucherUsage, FlashSaleCampaign, FlashSaleItem, FlashSalePurchase, Combo, ComboItem, SpinHistory,
    ]));
    service = new DiscountService(
      dataSource.getRepository(Voucher),
      dataSource.getRepository(VoucherUsage),
      dataSource,
      dataSource.getRepository(FlashSaleCampaign),
      dataSource.getRepository(FlashSaleItem),
      dataSource.getRepository(Combo),
      dataSource.getRepository(ComboItem),
      dataSource.getRepository(SpinHistory),
    );
  });

  afterAll(() => drop?.());

  it('một khách quay 10 lần cùng lúc chỉ được tính một lượt, các lượt còn lại nhận 409', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => outcome(service.spinWheel('spin-user'))));
    expect(results.filter((r) => r === 'ok')).toHaveLength(1);
    expect(results.filter((r) => r === 409)).toHaveLength(9);
    expect(await dataSource.getRepository(SpinHistory).countBy({ user_id: 'spin-user' })).toBe(1);
  });

  it('voucher còn 5 lượt, 20 khách dùng cùng lúc thì đúng 5 khách dùng được', async () => {
    await dataSource.getRepository(Voucher).save({
      code: 'LIMIT5',
      discount_type: DiscountType.FIXED_AMOUNT,
      discount_value: 1000,
      usage_limit: 5,
      start_date: new Date(Date.now() - 86_400_000),
      end_date: new Date(Date.now() + 86_400_000),
    });
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => outcome(service.claimVoucher('LIMIT5', `u${i}`, `o${i}`))));
    expect(results.filter((r) => r === 'ok')).toHaveLength(5);
    expect((await dataSource.getRepository(Voucher).findOneByOrFail({ code: 'LIMIT5' })).used_count).toBe(5);
  });

  it('admin sửa và bật/tắt voucher trong lúc khách đặt đơn thì số lượt dùng vẫn đúng', async () => {
    const vouchers = dataSource.getRepository(Voucher);
    const { id } = await vouchers.save({
      code: 'BUSY',
      discount_type: DiscountType.FIXED_AMOUNT,
      discount_value: 1000,
      usage_limit: 1000,
      start_date: new Date(Date.now() - 86_400_000),
      end_date: new Date(Date.now() + 86_400_000),
    });
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) => [
        outcome(service.claimVoucher('BUSY', `u${i}`, `busy-${i}`)),
        outcome(service.updateVoucher(id, { description: `Lần ${i}` })).then(() => 'admin'),
        ...(i % 4 === 0 ? [outcome(service.toggleVoucher(id)).then(() => 'admin')] : []),
      ]).flat(),
    );
    const claimed = results.filter((r) => r === 'ok').length;
    expect(claimed).toBeGreaterThan(0);
    expect((await vouchers.findOneByOrFail({ id })).used_count).toBe(claimed);
  });

  it('voucher theo nhóm sản phẩm và khung giờ lưu đủ điều kiện, đọc lại tính đúng phần được giảm', async () => {
    await service.createVoucher({
      code: 'DOUONG10',
      discount_type: DiscountType.PERCENTAGE,
      discount_value: 10,
      max_discount_amount: 20000,
      // Cột datetime làm tròn tới giây, lùi 30 giây để mã chắc chắn đã có hiệu lực
      start_date: new Date(Date.now() - 30_000).toISOString(),
      end_date: new Date(Date.now() + 2 * 86_400_000).toISOString(),
      scope: VoucherScope.CATEGORY,
      scope_targets: [{ id: 'cat-drink', name: 'Đồ uống' }],
      daily_start_time: '00:00',
      daily_end_time: '23:59',
    });
    const saved = await dataSource.getRepository(Voucher).findOneByOrFail({ code: 'DOUONG10' });
    expect(saved).toMatchObject({
      scope: 'CATEGORY',
      scope_targets: [{ id: 'cat-drink', name: 'Đồ uống' }],
      daily_start_time: '00:00',
      daily_end_time: '23:59',
    });

    // Bỏ khung giờ để kết quả không phụ thuộc lúc chạy test
    await service.updateVoucher(saved.id, { daily_start_time: null, daily_end_time: null });
    const res = await service.validateVoucher('DOUONG10', 100_000, 'u1', 0, [
      { productId: 'coca', categoryId: 'cat-drink', amount: 30_000 },
      { productId: 'banh-mi', categoryId: 'cat-food', amount: 70_000 },
    ]);
    expect(res.discountAmount).toBe(3_000);
  });
});

import { DataSource } from 'typeorm';
import { DiscountService } from '../../apps/discount-service/src/discount.service';
import { Voucher, DiscountType, VoucherScope } from '../../apps/discount-service/src/entities/voucher.entity';
import { VoucherUsage } from '../../apps/discount-service/src/entities/voucher-usage.entity';
import { FlashSaleCampaign } from '../../apps/discount-service/src/entities/flash-sale-campaign.entity';
import { FlashSaleDiscountType, FlashSaleItem } from '../../apps/discount-service/src/entities/flash-sale-item.entity';
import { FlashSalePurchase } from '../../apps/discount-service/src/entities/flash-sale-purchase.entity';
import { Combo } from '../../apps/discount-service/src/entities/combo.entity';
import { ComboPurchase } from '../../apps/discount-service/src/entities/combo-purchase.entity';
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
      Voucher, VoucherUsage, FlashSaleCampaign, FlashSaleItem, FlashSalePurchase, Combo, ComboItem, ComboPurchase, SpinHistory,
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

  it('nhiều mã cho một đơn: giữ tất cả hoặc không giữ mã nào, đặt cùng lúc không khoá chéo, huỷ thì hoàn đủ', async () => {
    const vouchers = dataSource.getRepository(Voucher);
    const make = (code: string, extra: Partial<Voucher> = {}) =>
      vouchers.save({
        code,
        discount_type: DiscountType.FIXED_AMOUNT,
        discount_value: 1000,
        usage_limit: 100,
        max_usage_per_user: 1,
        start_date: new Date(Date.now() - 86_400_000),
        end_date: new Date(Date.now() + 86_400_000),
        ...extra,
      });
    await Promise.all([make('MULTI_A'), make('MULTI_B', { usage_limit: 10 }), make('MULTI_C'), make('MULTI_D')]);
    const usedOf = async (...codes: string[]) =>
      Promise.all(codes.map(async (code) => (await vouchers.findOneByOrFail({ code })).used_count));

    // 30 đơn cùng lúc gửi mã theo thứ tự ngược nhau, MULTI_B chỉ còn 10 lượt; 20 đơn khác dùng mã khác
    const orders = Array.from({ length: 30 }, (_, i) => ({
      codes: i % 2 ? ['MULTI_A', 'MULTI_B'] : ['MULTI_B', 'MULTI_A'],
      userId: `m${i}`,
      orderId: `multi-${i}`,
    }));
    const others = Array.from({ length: 20 }, (_, i) => outcome(service.claimVouchers([i % 2 ? 'MULTI_C' : 'MULTI_D'], `n${i}`, `other-${i}`)));
    const results = await Promise.all(orders.map((o) => outcome(service.claimVouchers(o.codes, o.userId, o.orderId))));
    expect(results.filter((r) => r === 'ok')).toHaveLength(10);
    expect(results.filter((r) => r === 400)).toHaveLength(20);
    expect(await Promise.all(others)).toEqual(Array(20).fill('ok'));
    expect(await usedOf('MULTI_A', 'MULTI_B', 'MULTI_C', 'MULTI_D')).toEqual([10, 10, 10, 10]);

    const won = orders[results.indexOf('ok')];
    await service.claimVouchers(won.codes, won.userId, won.orderId); // gọi lại không trừ thêm lượt
    expect(await usedOf('MULTI_A', 'MULTI_B')).toEqual([10, 10]);
    await service.releaseVouchers(won.codes, won.userId, won.orderId);
    await service.releaseVouchers(won.codes, won.userId, won.orderId);
    expect(await usedOf('MULTI_A', 'MULTI_B')).toEqual([9, 9]);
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

  it('40 lượt đặt và 40 lượt huỷ combo cùng lúc vẫn đếm đúng số suất, huỷ lặp lại không trả hai lần', async () => {
    const combos = dataSource.getRepository(Combo);
    const combo = await combos.save(combos.create({ name: 'Combo thử', combo_price: 20_000, original_price: 25_000, sold_count: 0 }));
    const line = [{ comboId: combo.id, quantity: 1 }];
    const sold = async () => (await combos.findOneByOrFail({ id: combo.id })).sold_count;

    for (let i = 0; i < 40; i++) await service.claimComboPurchases(line, `old-${i}`);
    await Promise.all([
      ...Array.from({ length: 40 }, (_, i) => service.claimComboPurchases(line, `new-${i}`)),
      ...Array.from({ length: 40 }, (_, i) => service.rollbackComboPurchases(line, `old-${i}`)),
    ]);
    expect(await sold()).toBe(40);

    await service.rollbackComboPurchases(line, 'old-0');
    await service.rollbackComboPurchases([], 'chua-tung-giu');
    expect(await sold()).toBe(40);

    // Đơn đặt trước khi có bảng combo_purchases: trả theo danh sách combo, và cũng chỉ một lần
    await service.rollbackComboPurchases(line, 'truoc-nang-cap');
    await service.rollbackComboPurchases(line, 'truoc-nang-cap');
    expect(await sold()).toBe(39);
  });

  it('sửa ca Giờ Vàng đang chạy: khách đã hết lượt không mua thêm được, huỷ đơn cũ vẫn trả suất', async () => {
    const day = (offset: number) => new Date(Date.now() + 7 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
    const input = (product_id: string, max_per_user: number) => ({
      product_id, product_name: product_id, original_price: 20_000, sale_price: 10_000,
      discount_type: FlashSaleDiscountType.PERCENT, discount_value: 50, quantity_limit: 10, max_per_user,
    });
    jest.spyOn(service as any, 'fetchTotalAvailableStock').mockResolvedValue(null);
    const campaigns = dataSource.getRepository(FlashSaleCampaign);
    const campaign = await campaigns.save(campaigns.create({
      name: 'Ca đang chạy', start_date: day(-1), end_date: day(1), apply_date: day(-1), start_time: '00:00', end_time: '23:59',
      items: [input('milo', 1), input('pocky', 1)].map((i) => dataSource.getRepository(FlashSaleItem).create(i)),
    }));
    const claim = async (orderId: string, productId: string) =>
      (await service.claimFlashSaleForOrder(orderId, 'khach', [{ productId, quantity: 1 }])).allocations.length;
    const soldOf = async (productId: string) =>
      (await dataSource.getRepository(FlashSaleItem).findOneByOrFail({ campaign_id: campaign.id, product_id: productId })).sold_count;

    expect(await claim('fs-1', 'milo')).toBe(1);
    const before = await dataSource.getRepository(FlashSaleItem).findOneByOrFail({ campaign_id: campaign.id, product_id: 'milo' });

    // Gỡ pocky, thêm oreo, đổi tên ca
    const updated = await service.updateFlashSale(campaign.id, { name: 'Ca đã sửa', items: [input('milo', 1), input('oreo', 1)] } as any);
    expect(updated.items.map((i) => i.product_id).sort()).toEqual(['milo', 'oreo']);
    expect(updated.items.find((i) => i.product_id === 'milo')).toMatchObject({ id: before.id, sold_count: 1 });

    expect(await claim('fs-2', 'milo')).toBe(0);
    expect((await service.getFlashSaleQuota('khach')).items.find((i) => i.productId === 'milo')).toMatchObject({ userBought: 1, userRemaining: 0 });

    await service.releaseFlashSaleForOrder('fs-1');
    expect(await soldOf('milo')).toBe(0);
    expect(await claim('fs-3', 'milo')).toBe(1);

    // Gỡ món rồi thêm lại cũng không được mua thêm
    await service.updateFlashSale(campaign.id, { items: [input('oreo', 1)] } as any);
    await service.updateFlashSale(campaign.id, { items: [input('oreo', 1), input('milo', 1)] } as any);
    expect(await claim('fs-4', 'milo')).toBe(0);
  });
});

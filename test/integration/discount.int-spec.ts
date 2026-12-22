import { DataSource } from 'typeorm';
import { DiscountService } from '../../apps/discount-service/src/discount.service';
import { Voucher, DiscountType } from '../../apps/discount-service/src/entities/voucher.entity';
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
});

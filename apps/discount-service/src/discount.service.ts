import {
  HttpException,
  Injectable,
  OnModuleInit,
  BadRequestException,
  NotFoundException,
  ConflictException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull, LessThanOrEqual, MoreThanOrEqual, DataSource, EntityManager } from 'typeorm';
import axios from 'axios';
import { randomBytes, randomInt } from 'crypto';
import { Voucher, DiscountType, VoucherScope, VoucherScopeTarget } from './entities/voucher.entity';
import {
  VoucherOrderItem,
  assertWithinDailyWindow,
  hasUsableDailyWindow,
} from './voucher-conditions';
import { RejectedVoucher, VOUCHER_LIMITS, VoucherKind, applyVouchersToCart, getVoucherKind } from './voucher-cart';
import { VoucherUsage, UsageStatus } from './entities/voucher-usage.entity';
import { CreateVoucherDto } from './dto/create-voucher.dto';
import { UpdateVoucherDto } from './dto/update-voucher.dto';
import { FlashSaleCampaign } from './entities/flash-sale-campaign.entity';
import { FlashSaleItem, FlashSaleDiscountType } from './entities/flash-sale-item.entity';
import { CreateFlashSaleDto, CreateFlashSaleItemDto } from './dto/create-flash-sale.dto';
import { UpdateFlashSaleDto } from './dto/update-flash-sale.dto';
import { Combo } from './entities/combo.entity';
import { ComboItem } from './entities/combo-item.entity';
import { CreateComboDto } from './dto/create-combo.dto';
import { UpdateComboDto } from './dto/update-combo.dto';
import { SpinHistory } from './entities/spin-history.entity';
import { FlashSalePurchase, FlashSalePurchaseStatus } from './entities/flash-sale-purchase.entity';
import { ComboPurchase, ComboPurchaseStatus } from './entities/combo-purchase.entity';

/** Mã trúng Vòng Quay dùng được trong bao nhiêu ngày */
const SPIN_VOUCHER_VALID_DAYS = 30;
/** Mức giảm tối đa của giải "Giảm 15% Nước", để đơn lớn không được giảm không giới hạn */
const SPIN_PERCENT_MAX_DISCOUNT = 20_000;
/** Giải Freeship: trả hết phí giao hàng, tối đa mức này (validateVoucher tự giới hạn theo phí ship của đơn) */
const SPIN_FREESHIP_MAX = 30_000;
const DRINK_CATEGORY_PATTERN = /đồ uống|thức uống|nước (ngọt|khoáng|giải khát|uống|suối|ép)|giải khát|(^|\s)trà(\s|$)|cà phê/i;

/** Mã có chủ: chỉ tài khoản được cấp mới dùng được */
function assertVoucherOwner(voucher: Voucher, userId?: string) {
  if (voucher.owner_user_id && voucher.owner_user_id !== userId?.trim()) {
    throw new BadRequestException(`Mã giảm giá '${voucher.code}' không thuộc tài khoản của bạn.`);
  }
}

/** Cộng dồn số suất theo từng combo, xếp theo mã để mọi đơn khoá combo cùng một thứ tự (tránh deadlock) */
function sumComboQuantities(combos: Array<{ comboId: string; quantity: number }> | undefined): Array<[string, number]> {
  const merged = new Map<string, number>();
  for (const c of combos || []) {
    if (!c?.comboId) continue;
    merged.set(String(c.comboId), (merged.get(String(c.comboId)) || 0) + Math.max(1, Number(c.quantity) || 1));
  }
  return Array.from(merged.entries()).sort(([a], [b]) => a.localeCompare(b));
}

@Injectable()
export class DiscountService implements OnModuleInit {
  private readonly logger = new Logger(DiscountService.name);

  constructor(
    @InjectRepository(Voucher)
    private readonly voucherRepo: Repository<Voucher>,
    @InjectRepository(VoucherUsage)
    private readonly usageRepo: Repository<VoucherUsage>,
    private readonly dataSource: DataSource,
    @InjectRepository(FlashSaleCampaign)
    private readonly campaignRepo: Repository<FlashSaleCampaign>,
    @InjectRepository(FlashSaleItem)
    private readonly itemRepo: Repository<FlashSaleItem>,
    @InjectRepository(Combo)
    private readonly comboRepo: Repository<Combo>,
    @InjectRepository(ComboItem)
    private readonly comboItemRepo: Repository<ComboItem>,
    @InjectRepository(SpinHistory)
    private readonly spinHistoryRepo: Repository<SpinHistory>,
  ) {}

  async onModuleInit() {
    // Dữ liệu khuyến mãi mẫu chỉ để chạy thử; trên VPS tắt để không tự tạo lại sau khi dọn dữ liệu
    if (process.env.SEED_SAMPLE_PROMOTIONS === 'false') return;
    try {
      const count = await this.voucherRepo.count();
      if (count === 0) {
        const now = new Date();
        const nextYear = new Date();
        nextYear.setFullYear(now.getFullYear() + 1);

        await this.voucherRepo.save([
          {
            code: 'CSM20K',
            description: 'Giảm 20.000đ cho đơn hàng từ 100.000đ',
            discount_type: DiscountType.FIXED_AMOUNT,
            discount_value: 20000,
            min_order_value: 100000,
            usage_limit: 1000,
            max_usage_per_user: 1,
            used_count: 0,
            start_date: now,
            end_date: nextYear,
            is_active: true,
          },
          {
            code: 'CSM10PCT',
            description: 'Giảm 10% (tối đa 50.000đ) cho đơn hàng từ 150.000đ',
            discount_type: DiscountType.PERCENTAGE,
            discount_value: 10,
            max_discount_amount: 50000,
            min_order_value: 150000,
            usage_limit: 500,
            max_usage_per_user: 1,
            used_count: 0,
            start_date: now,
            end_date: nextYear,
            is_active: true,
          },
          {
            code: 'CSMFREESHIP',
            description: 'Hỗ trợ 15.000đ phí vận chuyển cho đơn từ 50.000đ',
            discount_type: DiscountType.FIXED_AMOUNT,
            discount_value: 15000,
            min_order_value: 50000,
            usage_limit: 2000,
            max_usage_per_user: 1,
            is_freeship: true,
            used_count: 0,
            start_date: now,
            end_date: nextYear,
            is_active: true,
          },
        ]);
      }

      const campaignCount = await this.campaignRepo.count();
      if (campaignCount === 0) {
        const todayStr = this.toVnDateStr();
        const campaign = this.campaignRepo.create({
          name: 'Giờ Vàng Giảm Giá CSM - Hôm Nay',
          apply_date: todayStr,
          start_date: todayStr,
          end_date: todayStr,
          start_time: '06:00:00',
          end_time: '23:59:59',
          is_active: true,
          items: [
            this.itemRepo.create({
              product_id: 'p2',
              product_name: 'Bánh mì kẹp thịt nguội',
              original_price: 25000,
              sale_price: 19000,
              discount_percentage: 24,
              discount_type: FlashSaleDiscountType.PERCENT,
              discount_value: 24,
              quantity_limit: 100,
              sold_count: 0,
              max_per_user: 2,
            }),
            this.itemRepo.create({
              product_id: 'p5',
              product_name: 'Cà phê sữa đá pha sẵn',
              original_price: 18000,
              sale_price: 14000,
              discount_percentage: 22,
              discount_type: FlashSaleDiscountType.PERCENT,
              discount_value: 22,
              quantity_limit: 80,
              sold_count: 0,
              max_per_user: 2,
            }),
            this.itemRepo.create({
              product_id: 'p4',
              product_name: 'Mì ly Modern chua cay',
              original_price: 9000,
              sale_price: 7000,
              discount_percentage: 22,
              discount_type: FlashSaleDiscountType.PERCENT,
              discount_value: 22,
              quantity_limit: 150,
              sold_count: 0,
              max_per_user: 3,
            }),
            this.itemRepo.create({
              product_id: 'p3',
              product_name: "Snack khoai tây O'Star",
              original_price: 12000,
              sale_price: 9000,
              discount_percentage: 25,
              discount_type: FlashSaleDiscountType.PERCENT,
              discount_value: 25,
              quantity_limit: 120,
              sold_count: 0,
              max_per_user: 2,
            }),
          ],
        });
        await this.campaignRepo.save(campaign);
      }

      await this.seedAndSyncCombosAndGifts();
    } catch (err: any) {
      this.logger.error(`Không tạo được dữ liệu khuyến mãi mẫu: ${err?.message || err}`);
    }
  }

  private async fetchRealProducts(): Promise<
    Array<{ id: string; name: string; base_price: number; image_url?: string }>
  > {
    try {
      const baseUrl = process.env.PRODUCT_SERVICE_URL || 'http://localhost:3002';
      const res = await axios.get(`${baseUrl}/products`, {
        params: { page: 1, limit: 100 },
        timeout: 3000,
      });
      const raw = res.data;
      const list = Array.isArray(raw)
        ? raw
        : Array.isArray(raw?.items)
          ? raw.items
          : Array.isArray(raw?.data)
            ? raw.data
            : [];
      return list
        .filter((p: any) => p && p.id)
        .map((p: any) => ({
          id: String(p.id),
          name: String(p.name || 'Sản phẩm'),
          base_price: Number(p.base_price) || 0,
          image_url: p.image_url || undefined,
        }));
    } catch {
      return [];
    }
  }

  private pickProductByKeyword(
    products: Array<{ id: string; name: string; base_price: number; image_url?: string }>,
    keywords: string[],
    fallbackIdx: number,
  ) {
    for (const kw of keywords) {
      const found = products.find((p) => p.name.toLowerCase().includes(kw));
      if (found) return found;
    }
    return products[fallbackIdx % products.length];
  }

  private async seedAndSyncCombosAndGifts() {
    const realProducts = await this.fetchRealProducts();
    if (realProducts.length < 2) return;

    const pWater = this.pickProductByKeyword(realProducts, ['nước khoáng', 'lavie', 'nước'], 0);
    const pBread = this.pickProductByKeyword(realProducts, ['bánh mì', 'sandwich', 'bánh'], 1);
    const pSnack = this.pickProductByKeyword(realProducts, ['snack', 'khoai tây', 'bắp'], 2);
    const pNoodle = this.pickProductByKeyword(realProducts, ['mì ly', 'mì', 'xúc xích'], 3);
    const pCoffee = this.pickProductByKeyword(realProducts, ['cà phê', 'trà sữa', 'trà'], 4);

    const legacyMap: Record<string, typeof pWater> = {
      p1: pWater,
      p2: pBread,
      p3: pSnack,
      p4: pNoodle,
      p5: pCoffee,
    };

    const comboCount = await this.comboRepo.count();
    if (comboCount === 0) {
      const now = new Date();
      const nextYear = new Date();
      nextYear.setFullYear(now.getFullYear() + 1);

      const orig1 = pBread.base_price + pCoffee.base_price + pSnack.base_price;
      const orig2 = pNoodle.base_price + pWater.base_price + pSnack.base_price;
      const orig3 = pNoodle.base_price * 2 + pCoffee.base_price;

      await this.comboRepo.save([
        this.comboRepo.create({
          name: 'Combo Bữa Sáng Năng Lượng',
          description: `${pBread.name} kèm ${pCoffee.name} và ${pSnack.name}`,
          original_price: orig1,
          combo_price: Math.max(1000, Math.round((orig1 * 0.78) / 1000) * 1000),
          start_date: now,
          end_date: nextYear,
          is_active: true,
          items: [
            this.comboItemRepo.create({
              product_id: pBread.id,
              product_name: pBread.name,
              product_image: pBread.image_url || null,
              original_price: pBread.base_price,
              quantity: 1,
            }),
            this.comboItemRepo.create({
              product_id: pCoffee.id,
              product_name: pCoffee.name,
              product_image: pCoffee.image_url || null,
              original_price: pCoffee.base_price,
              quantity: 1,
            }),
            this.comboItemRepo.create({
              product_id: pSnack.id,
              product_name: pSnack.name,
              product_image: pSnack.image_url || null,
              original_price: pSnack.base_price,
              quantity: 1,
            }),
          ],
        }),
        this.comboRepo.create({
          name: 'Combo Bữa Trưa Tiện Lợi',
          description: `${pNoodle.name}, ${pWater.name} và ${pSnack.name}`,
          original_price: orig2,
          combo_price: Math.max(1000, Math.round((orig2 * 0.78) / 1000) * 1000),
          start_date: now,
          end_date: nextYear,
          is_active: true,
          items: [
            this.comboItemRepo.create({
              product_id: pNoodle.id,
              product_name: pNoodle.name,
              product_image: pNoodle.image_url || null,
              original_price: pNoodle.base_price,
              quantity: 1,
            }),
            this.comboItemRepo.create({
              product_id: pWater.id,
              product_name: pWater.name,
              product_image: pWater.image_url || null,
              original_price: pWater.base_price,
              quantity: 1,
            }),
            this.comboItemRepo.create({
              product_id: pSnack.id,
              product_name: pSnack.name,
              product_image: pSnack.image_url || null,
              original_price: pSnack.base_price,
              quantity: 1,
            }),
          ],
        }),
        this.comboRepo.create({
          name: 'Combo Cú Đêm No Nê',
          description: `2 ${pNoodle.name} kèm ${pCoffee.name} tỉnh táo xuyên đêm`,
          original_price: orig3,
          combo_price: Math.max(1000, Math.round((orig3 * 0.75) / 1000) * 1000),
          start_date: now,
          end_date: nextYear,
          is_active: true,
          items: [
            this.comboItemRepo.create({
              product_id: pNoodle.id,
              product_name: pNoodle.name,
              product_image: pNoodle.image_url || null,
              original_price: pNoodle.base_price,
              quantity: 2,
            }),
            this.comboItemRepo.create({
              product_id: pCoffee.id,
              product_name: pCoffee.name,
              product_image: pCoffee.image_url || null,
              original_price: pCoffee.base_price,
              quantity: 1,
            }),
          ],
        }),
      ]);
    } else {
      // Tự động sửa các combo_items cũ đang dùng ID giả p1..p5 sang UUID thật
      const allComboItems = await this.comboItemRepo.find();
      for (const ci of allComboItems) {
        const mapped = legacyMap[ci.product_id];
        if (mapped) {
          ci.product_id = mapped.id;
          ci.product_name = mapped.name;
          ci.product_image = mapped.image_url || ci.product_image || null;
          ci.original_price = mapped.base_price;
          await this.comboItemRepo.save(ci);
        }
      }
    }
  }

  async getPublicVouchers(userId?: string) {
    const now = new Date();
    const allVouchers = await this.voucherRepo.find({
      where: {
        is_active: true,
        start_date: LessThanOrEqual(now),
        end_date: MoreThanOrEqual(now),
      },
      order: { created_at: 'DESC' },
    });
    // Mã trúng thưởng chỉ hiện với chủ nhân
    const vouchers = allVouchers.filter((v) => !v.owner_user_id || v.owner_user_id === userId);

    if (!userId) {
      return vouchers.filter((v) => v.used_count < v.usage_limit);
    }

    const userUsages = await this.usageRepo.find({
      where: { user_id: userId, status: UsageStatus.USED },
    });

    const userUsageCountMap = new Map<string, number>();
    for (const u of userUsages) {
      const current = userUsageCountMap.get(u.voucher_id) || 0;
      userUsageCountMap.set(u.voucher_id, current + 1);
    }

    return vouchers.filter((v) => {
      if (v.used_count >= v.usage_limit) return false;
      const userUsed = userUsageCountMap.get(v.id) || 0;
      if (userUsed >= v.max_usage_per_user) return false;
      return true;
    });
  }

  /** Danh sách voucher dùng chung cho trang quản trị (không gồm mã trúng thưởng cấp riêng từng khách) */
  async getAllVouchers() {
    return this.voucherRepo.find({
      where: { owner_user_id: IsNull() },
      order: { created_at: 'DESC' },
    });
  }

  async getVoucherUsages(voucherId: string) {
    return this.usageRepo.find({
      where: { voucher_id: voucherId },
      order: { created_at: 'DESC' },
    });
  }

  /** Kiểm tra một mã đứng riêng: có lỗi thì báo lỗi ngay thay vì trả về danh sách mã bị từ chối */
  async validateVoucher(
    code: string,
    orderValue: number,
    userId?: string,
    shippingFee: number = 0,
    items: VoucherOrderItem[] = [],
  ) {
    const { applied, rejected } = await this.evaluateVouchers([code], orderValue, userId, shippingFee, items);
    if (rejected.length > 0) throw rejected[0].error;
    const { voucher, discountAmount } = applied[0];

    return {
      valid: true,
      isValid: true,
      code: voucher.code,
      isFreeship: voucher.is_freeship,
      discountAmount,
      finalAmount: Math.max(0, orderValue - (voucher.is_freeship ? 0 : discountAmount)),
      voucher: {
        id: voucher.id,
        code: voucher.code,
        description: voucher.description,
        discount_type: voucher.discount_type,
        discount_value: Number(voucher.discount_value),
        is_freeship: voucher.is_freeship,
        scope: voucher.scope || VoucherScope.ALL,
        scope_targets: voucher.scope_targets || null,
        daily_start_time: voucher.daily_start_time || null,
        daily_end_time: voucher.daily_end_time || null,
      },
    };
  }

  /**
   * Tính nhiều mã cho cùng một giỏ. Mã không dùng được nằm trong `rejected` kèm lý do, các mã còn lại vẫn được tính,
   * để trang đặt hàng báo đúng mã lỗi. order-service chỉ nhận đơn khi `rejected` rỗng.
   */
  async validateVoucherCart(
    codes: string[],
    orderValue: number,
    userId?: string,
    shippingFee: number = 0,
    items: VoucherOrderItem[] = [],
  ) {
    const { applied, rejected } = await this.evaluateVouchers(codes, orderValue, userId, shippingFee, items);
    const sumOf = (isFreeship: boolean) =>
      applied
        .filter((a) => (a.kind === VoucherKind.FREESHIP) === isFreeship)
        .reduce((sum, a) => sum + a.discountAmount, 0);
    const goodsDiscount = sumOf(false);
    const shippingDiscount = sumOf(true);

    return {
      applied: applied.map(({ voucher, kind, discountAmount }) => ({
        code: voucher.code,
        kind,
        description: voucher.description,
        discountAmount,
      })),
      rejected: rejected.map(({ code, error }) => ({ code, message: error.message })),
      goodsDiscount,
      shippingDiscount,
      discountAmount: goodsDiscount + shippingDiscount,
      finalAmount: orderValue + Number(shippingFee) - goodsDiscount - shippingDiscount,
      limits: VOUCHER_LIMITS,
    };
  }

  private async evaluateVouchers(
    codes: string[],
    orderValue: number,
    userId: string | undefined,
    shippingFee: number,
    items: VoucherOrderItem[],
  ) {
    const unusable: RejectedVoucher[] = [];
    const usable: Voucher[] = [];
    for (const code of this.normalizeCodes(codes)) {
      try {
        usable.push(await this.loadUsableVoucher(code, userId));
      } catch (error: any) {
        // Lỗi hệ thống (mất kết nối DB...) không phải là mã không hợp lệ
        if (!(error instanceof HttpException)) throw error;
        unusable.push({ code, error });
      }
    }
    const needsCategories = usable.some((v) => v.scope === VoucherScope.CATEGORY);
    const { applied, rejected } = applyVouchersToCart(usable, {
      orderValue,
      shippingFee: Number(shippingFee) || 0,
      items: needsCategories ? await this.withCategories(items) : items,
    });
    return { applied, rejected: [...unusable, ...rejected] };
  }

  /** Viết hoa, bỏ mã trống và mã lặp */
  private normalizeCodes(codes: string[]): string[] {
    return [...new Set(codes.map((c) => c.trim().toUpperCase()).filter(Boolean))];
  }

  /** Các điều kiện không phụ thuộc giỏ hàng: tồn tại, đúng chủ, đang bật, trong hạn, trong khung giờ, còn lượt */
  private async loadUsableVoucher(code: string, userId?: string): Promise<Voucher> {
    const voucher = await this.voucherRepo.findOne({ where: { code } });
    if (!voucher) {
      throw new NotFoundException(`Mã giảm giá '${code}' không tồn tại.`);
    }

    assertVoucherOwner(voucher, userId);

    if (!voucher.is_active) {
      throw new BadRequestException(`Mã giảm giá '${code}' hiện đang tạm khóa.`);
    }

    const now = new Date();
    if (now < voucher.start_date) {
      throw new BadRequestException(`Mã giảm giá '${code}' chưa tới ngày áp dụng.`);
    }
    if (now > voucher.end_date) {
      throw new BadRequestException(`Mã giảm giá '${code}' đã hết hạn.`);
    }
    assertWithinDailyWindow(voucher, now);

    if (voucher.used_count >= voucher.usage_limit) {
      throw new BadRequestException(`Mã giảm giá '${code}' đã hết lượt sử dụng.`);
    }

    if (userId) {
      const userUsageCount = await this.usageRepo.count({
        where: { voucher_id: voucher.id, user_id: userId, status: UsageStatus.USED },
      });
      if (userUsageCount >= voucher.max_usage_per_user) {
        throw new BadRequestException(
          `Bạn đã sử dụng hết lượt cho phép (${voucher.max_usage_per_user} lần) của mã '${code}'.`,
        );
      }
    }
    return voucher;
  }

  /** Voucher theo nhóm: bổ sung nhóm sản phẩm cho các món mà bên gọi chưa gửi kèm */
  private async withCategories(items: VoucherOrderItem[]): Promise<VoucherOrderItem[]> {
    const baseUrl = process.env.PRODUCT_SERVICE_URL || 'http://localhost:3002';
    return Promise.all(
      items.map(async (item) => {
        if (item.categoryId !== undefined) return item;
        try {
          const res = await axios.get(`${baseUrl}/products/${encodeURIComponent(item.productId)}`, { timeout: 3000 });
          return { ...item, categoryId: res.data?.category?.id ?? null };
        } catch (err: any) {
          if (err?.response?.status === 404) return { ...item, categoryId: null };
          throw new ServiceUnavailableException('Chưa kiểm tra được nhóm sản phẩm trong giỏ, vui lòng thử lại.');
        }
      }),
    );
  }

  // Tăng lượt sử dụng khi chốt đơn thành công và ghi nhật ký người dùng (Giao dịch an toàn & Chống Race Condition)
  async claimVoucher(code: string, userId?: string, orderId?: string) {
    return (await this.claimVouchers([code], userId, orderId))[0];
  }

  /** Giữ mọi mã của một đơn trong cùng giao dịch: một mã lỗi thì không mã nào bị trừ lượt */
  async claimVouchers(codes: string[], userId?: string, orderId?: string): Promise<Voucher[]> {
    // READ COMMITTED: mỗi lần đọc thấy dữ liệu mới nhất, và không khoá khoảng trống trên voucher_usages
    // khiến hai đơn dùng hai mã khác nhau chờ lẫn nhau. Dòng voucher bị khoá mới là chốt chặn đua lượt.
    return this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const claimed: Voucher[] = [];
      // Khoá theo cùng một thứ tự để hai đơn dùng chung mã không khoá chéo nhau
      for (const code of this.normalizeCodes(codes).sort()) {
        claimed.push(await this.claimOne(manager, code, userId, orderId));
      }
      return claimed;
    });
  }

  private async claimOne(manager: EntityManager, normalizedCode: string, userId?: string, orderId?: string) {
    // 1. Khóa dòng voucher (SELECT FOR UPDATE) ngay từ đầu để serialize giao dịch và chống MVCC phantom snapshot
    const voucher = await manager
      .createQueryBuilder(Voucher, 'v')
      .setLock('pessimistic_write')
      .where('v.code = :code', { code: normalizedCode })
      .getOne();

    if (!voucher) {
      throw new NotFoundException('Voucher không tồn tại');
    }

    // 2. Kiểm tra tính Idempotent: Nếu orderId này đã claim chính mã này rồi thì trả về kết quả thành công, không trừ lần 2
    if (orderId) {
      const existingUsage = await manager.findOne(VoucherUsage, {
        where: { voucher_id: voucher.id, order_id: orderId.trim(), status: UsageStatus.USED },
      });
      if (existingUsage) {
        return voucher;
      }
    }

    assertVoucherOwner(voucher, userId);

    if (!voucher.is_active) {
      throw new BadRequestException('Voucher hiện đang bị tạm dừng');
    }

    const now = new Date();
    if (now < new Date(voucher.start_date) || now > new Date(voucher.end_date)) {
      throw new BadRequestException('Voucher đã hết hạn hoặc chưa đến ngày áp dụng');
    }
    assertWithinDailyWindow(voucher, now);

    // 3. Kiểm tra tổng lượt dùng toàn hệ thống
    if (voucher.usage_limit && voucher.used_count >= voucher.usage_limit) {
      throw new BadRequestException('Voucher đã hết số lượt sử dụng trên hệ thống');
    }

    // 4. Kiểm tra giới hạn dùng của User dưới khoá giao dịch (dùng locking current read chống phantom snapshot)
    if (userId && userId.trim() !== '' && userId !== 'anonymous') {
      const maxPerUser = voucher.max_usage_per_user || 1;
      const userUsages = await manager
        .createQueryBuilder(VoucherUsage, 'u')
        .setLock('pessimistic_write')
        .where('u.voucher_id = :voucherId AND u.user_id = :userId AND u.status = :status', {
          voucherId: voucher.id,
          userId: userId.trim(),
          status: UsageStatus.USED,
        })
        .getMany();

      if (userUsages.length >= maxPerUser) {
        throw new BadRequestException('Bạn đã dùng hết số lượt cho phép của voucher này');
      }
    }

    // 5. Tăng số lượt dùng nguyên tử
    voucher.used_count += 1;
    await manager.save(voucher);

    // 6. Ghi nhận nhật ký sử dụng của User
    if (userId && orderId) {
      const usage = manager.create(VoucherUsage, {
        voucher_id: voucher.id,
        user_id: userId.trim(),
        order_id: orderId.trim(),
        status: UsageStatus.USED,
      });
      await manager.save(usage);
    }

    return voucher;
  }

  // HOÀN LẠI MÃ CHO NGƯỜI DÙNG KHI HUỶ ĐƠN HOẶC ROLLBACK SAGA (IDEMPOTENT)
  async releaseVoucher(code: string, userId?: string, orderId?: string) {
    return (await this.releaseVouchers([code], userId, orderId))[0];
  }

  /** Hoàn mọi mã của một đơn trong cùng giao dịch */
  async releaseVouchers(codes: string[], userId?: string, orderId?: string) {
    return this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const results: Array<{ success: boolean; message: string }> = [];
      for (const code of this.normalizeCodes(codes).sort()) {
        results.push(await this.releaseOne(manager, code, userId, orderId));
      }
      return results;
    });
  }

  private async releaseOne(manager: EntityManager, normalizedCode: string, userId?: string, orderId?: string) {
    // 1. Khoá dòng voucher để cập nhật chính xác
    const voucher = await manager
      .createQueryBuilder(Voucher, 'v')
      .setLock('pessimistic_write')
      .where('v.code = :code', { code: normalizedCode })
      .getOne();

    if (!voucher) {
      return { success: false, message: 'Voucher không tồn tại' };
    }

    // 2. Kiểm tra tính Idempotent: Chỉ giảm used_count nếu tìm thấy lượt dùng USED thật sự
    if (orderId) {
      const whereClause: any = {
        voucher_id: voucher.id,
        order_id: orderId.trim(),
        status: UsageStatus.USED,
      };
      if (userId && userId.trim() !== '') {
        whereClause.user_id = userId.trim();
      }

      const usage = await manager.findOne(VoucherUsage, {
        where: whereClause,
      });

      if (!usage) {
        return {
          success: true,
          message: 'Đơn hàng này chưa dùng hoặc đã được hoàn lại voucher trước đó (Idempotent)',
        };
      }

      usage.status = UsageStatus.REFUNDED;
      await manager.save(usage);

      if (voucher.used_count > 0) {
        voucher.used_count -= 1;
        await manager.save(voucher);
      }

      return {
        success: true,
        message: `Đã mở lại mã giảm giá '${normalizedCode}' cho tài khoản thành công.`,
      };
    }

    // Fallback nếu không có userId / orderId
    if (voucher.used_count > 0) {
      voucher.used_count -= 1;
      await manager.save(voucher);
    }

    return {
      success: true,
      message: `Đã hoàn lại lượt dùng mã giảm giá '${normalizedCode}'.`,
    };
  }

  /**
   * Quy tắc nghiệp vụ của voucher (dùng chung cho tạo mới và chỉnh sửa), khớp với form FE:
   * - Mã 3–20 ký tự, chỉ chữ in hoa, số, '-' hoặc '_'
   * - Tiền mặt: mức giảm ≥ 1.000đ và không lớn hơn đơn tối thiểu
   * - Phần trăm: 1–100% và phải có mức giảm tối đa ≥ 1.000đ
   * - Đơn tối thiểu = 0đ hoặc ≥ 1.000đ
   * - Mã freeship: mức giảm là số tiền phí giao hàng, không dùng kiểu phần trăm, không giới hạn mặt hàng
   * - Lượt dùng mỗi khách ≤ tổng lượt dùng
   */
  private assertVoucherRules(v: {
    code: string;
    discount_type: DiscountType;
    discount_value: number;
    min_order_value?: number | null;
    max_discount_amount?: number | null;
    usage_limit?: number | null;
    max_usage_per_user?: number | null;
    is_freeship?: boolean | null;
    scope?: VoucherScope | null;
  }) {
    const fmt = (n: number) => `${new Intl.NumberFormat('vi-VN').format(n)}đ`;
    if (!/^[A-Z0-9_-]{3,20}$/.test(v.code)) {
      throw new BadRequestException('Mã voucher phải từ 3 đến 20 ký tự, chỉ gồm chữ in hoa không dấu, số, "-" hoặc "_".');
    }
    if (v.is_freeship && v.discount_type === DiscountType.PERCENTAGE) {
      throw new BadRequestException('Mã freeship phải giảm theo số tiền, không dùng kiểu phần trăm.');
    }
    if (v.is_freeship && v.scope && v.scope !== VoucherScope.ALL) {
      throw new BadRequestException('Mã freeship giảm phí giao hàng của cả đơn, không chọn riêng sản phẩm hay nhóm sản phẩm.');
    }
    const value = Number(v.discount_value);
    const minOrder = Number(v.min_order_value || 0);
    if (minOrder !== 0 && minOrder < 1000) {
      throw new BadRequestException('Đơn tối thiểu phải bằng 0đ hoặc từ 1.000đ trở lên.');
    }
    if (v.discount_type === DiscountType.FIXED_AMOUNT) {
      if (value < 1000) {
        throw new BadRequestException('Mức giảm tiền mặt phải từ 1.000đ trở lên.');
      }
      if (minOrder > 0 && value > minOrder) {
        throw new BadRequestException(
          `Mức giảm (${fmt(value)}) không được lớn hơn đơn tối thiểu (${fmt(minOrder)}).`,
        );
      }
    } else {
      if (value < 1 || value > 100) {
        throw new BadRequestException('Phần trăm giảm giá phải từ 1% đến 100%.');
      }
      if (!v.max_discount_amount || Number(v.max_discount_amount) < 1000) {
        throw new BadRequestException('Voucher giảm theo % phải có mức giảm tối đa từ 1.000đ trở lên.');
      }
    }
    if (v.usage_limit && v.max_usage_per_user && Number(v.max_usage_per_user) > Number(v.usage_limit)) {
      throw new BadRequestException('Lượt dùng mỗi khách không được lớn hơn tổng lượt dùng.');
    }
  }

  /**
   * Chuẩn hoá và kiểm tra phạm vi sản phẩm, khung giờ trong ngày:
   * - Theo sản phẩm / nhóm sản phẩm thì phải chọn ít nhất một mục; toàn đơn thì bỏ danh sách
   * - Khung giờ phải có đủ hai đầu, khác nhau, và rơi vào thời hạn hiệu lực ít nhất một lần
   */
  private normalizeVoucherConditions(
    v: Pick<Voucher, 'scope' | 'scope_targets' | 'daily_start_time' | 'daily_end_time'>,
    startDate: Date,
    endDate: Date,
  ) {
    const scope = v.scope || VoucherScope.ALL;
    const targets = [...new Map((v.scope_targets || []).map((t) => [t.id, { id: t.id, name: t.name }])).values()];
    if (scope !== VoucherScope.ALL && targets.length === 0) {
      throw new BadRequestException(
        scope === VoucherScope.PRODUCT
          ? 'Vui lòng chọn ít nhất 1 sản phẩm áp dụng voucher.'
          : 'Vui lòng chọn ít nhất 1 nhóm sản phẩm áp dụng voucher.',
      );
    }

    const window = { daily_start_time: v.daily_start_time || null, daily_end_time: v.daily_end_time || null };
    if (Boolean(window.daily_start_time) !== Boolean(window.daily_end_time)) {
      throw new BadRequestException('Khung giờ trong ngày phải có cả giờ bắt đầu và giờ kết thúc.');
    }
    if (window.daily_start_time && window.daily_start_time === window.daily_end_time) {
      throw new BadRequestException('Giờ kết thúc trong ngày phải khác giờ bắt đầu.');
    }
    if (!hasUsableDailyWindow(window, startDate, endDate)) {
      throw new BadRequestException(
        `Khung giờ ${window.daily_start_time} – ${window.daily_end_time} không nằm trong thời hạn hiệu lực của voucher.`,
      );
    }
    return { scope, scope_targets: scope === VoucherScope.ALL ? null : targets, ...window };
  }

  async createVoucher(dto: CreateVoucherDto) {
    const code = dto.code.trim().toUpperCase();
    const existing = await this.voucherRepo.findOne({ where: { code } });
    if (existing) {
      throw new ConflictException(`Mã voucher '${code}' đã tồn tại trong hệ thống.`);
    }

    this.assertVoucherRules({ ...dto, code });

    const startDate = new Date(dto.start_date);
    const endDate = new Date(dto.end_date);
    // Cho phép lệch 1 phút để bù độ trễ giữa lúc bấm tạo và lúc server nhận.
    if (startDate.getTime() < Date.now() - 60_000) {
      throw new BadRequestException('Thời gian bắt đầu không được ở quá khứ.');
    }
    if (endDate <= startDate) {
      throw new BadRequestException('Thời gian kết thúc phải sau thời gian bắt đầu.');
    }

    const voucher = this.voucherRepo.create({
      ...dto,
      ...this.normalizeVoucherConditions(dto, startDate, endDate),
      code,
      max_usage_per_user: dto.max_usage_per_user || 1,
      start_date: startDate,
      end_date: endDate,
    });
    return this.voucherRepo.save(voucher);
  }

  /**
   * Trạng thái hiển thị của voucher — cùng quy tắc với FE (promoStatus):
   * chưa tới giờ → UPCOMING, quá giờ → ENDED, hết lượt → SOLD_OUT,
   * còn lại ACTIVE / PAUSED theo cờ is_active.
   */
  getVoucherStatus(voucher: Voucher, nowMs: number = Date.now()) {
    const start = new Date(voucher.start_date).getTime();
    const end = new Date(voucher.end_date).getTime();
    if (nowMs < start) return 'UPCOMING';
    if (nowMs > end) return 'ENDED';
    if (voucher.usage_limit && voucher.used_count >= voucher.usage_limit) return 'SOLD_OUT';
    return voucher.is_active ? 'ACTIVE' : 'PAUSED';
  }

  async toggleVoucher(id: string) {
    const voucher = await this.voucherRepo.findOne({ where: { id } });
    if (!voucher) throw new NotFoundException('Không tìm thấy voucher');
    const status = this.getVoucherStatus(voucher);
    if (status === 'ENDED') {
      throw new BadRequestException('Voucher đã kết thúc, không thể bật/tắt. Hãy chỉnh lại thời gian nếu muốn dùng tiếp.');
    }
    if (status === 'UPCOMING') {
      throw new BadRequestException('Voucher chưa đến thời gian bắt đầu, hệ thống sẽ tự áp dụng khi tới giờ.');
    }
    if (status === 'SOLD_OUT') {
      throw new BadRequestException('Voucher đã hết lượt dùng, không thể bật lại. Hãy tăng tổng lượt dùng trước.');
    }
    voucher.is_active = !voucher.is_active;
    // Chỉ ghi cờ bật/tắt: ghi cả dòng sẽ đè số lượt dùng vừa tăng khi khách đặt đơn cùng lúc
    await this.voucherRepo.update(id, { is_active: voucher.is_active });
    return voucher;
  }

  async updateVoucher(id: string, dto: UpdateVoucherDto) {
    const voucher = await this.voucherRepo.findOne({ where: { id } });
    if (!voucher) throw new NotFoundException('Không tìm thấy voucher');

    const used = Number(voucher.used_count) || 0;
    const nextCode = dto.code !== undefined ? dto.code.trim().toUpperCase() : voucher.code;

    if (used > 0) {
      // Đã có đơn dùng mã → không cho đổi những trường làm sai lệch đơn cũ.
      const changedLocked =
        nextCode !== voucher.code ||
        (dto.discount_type !== undefined && dto.discount_type !== voucher.discount_type) ||
        (dto.discount_value !== undefined && Number(dto.discount_value) !== Number(voucher.discount_value));
      if (changedLocked) {
        throw new BadRequestException(
          `Voucher đã được dùng ${used} lượt nên không thể đổi mã, kiểu giảm hoặc mức giảm.`,
        );
      }
    }

    if (nextCode !== voucher.code) {
      const dup = await this.voucherRepo.findOne({ where: { code: nextCode } });
      if (dup && dup.id !== voucher.id) {
        throw new ConflictException(`Mã voucher '${nextCode}' đã tồn tại trong hệ thống.`);
      }
    }

    const merged = {
      ...voucher,
      ...Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined)),
      code: nextCode,
      start_date: dto.start_date ? new Date(dto.start_date) : voucher.start_date,
      end_date: dto.end_date ? new Date(dto.end_date) : voucher.end_date,
    } as Voucher;

    if (used === 0 || nextCode !== voucher.code) {
      this.assertVoucherRules(merged);
    } else {
      // Voucher đã dùng: mã giữ nguyên (có thể là mã cũ không theo chuẩn mới), chỉ kiểm tra phần còn lại.
      this.assertVoucherRules({ ...merged, code: 'LEGACY' });
    }
    if (dto.start_date && new Date(dto.start_date).getTime() !== new Date(voucher.start_date).getTime()
      && new Date(dto.start_date).getTime() < Date.now() - 60_000) {
      throw new BadRequestException('Thời gian bắt đầu không được ở quá khứ.');
    }
    if (new Date(merged.end_date).getTime() <= new Date(merged.start_date).getTime()) {
      throw new BadRequestException('Thời gian kết thúc phải sau thời gian bắt đầu.');
    }
    if (dto.end_date && new Date(merged.end_date).getTime() <= Date.now()) {
      throw new BadRequestException('Thời gian kết thúc không được ở quá khứ.');
    }
    if (merged.usage_limit !== undefined && merged.usage_limit !== null && Number(merged.usage_limit) < used) {
      throw new BadRequestException(`Tổng lượt dùng không được nhỏ hơn số lượt đã dùng (${used}).`);
    }

    Object.assign(
      merged,
      this.normalizeVoucherConditions(merged, new Date(merged.start_date), new Date(merged.end_date)),
    );
    // Bỏ số lượt dùng và cờ bật/tắt khỏi lần ghi này để không đè lượt khách vừa dùng trong lúc admin sửa
    const saved = await this.voucherRepo.save({ ...merged, used_count: undefined, is_active: undefined });
    return { ...merged, ...saved, used_count: voucher.used_count, is_active: voucher.is_active };
  }

  async deleteVoucher(id: string) {
    const voucher = await this.voucherRepo.findOne({ where: { id } });
    if (!voucher) throw new NotFoundException('Không tìm thấy voucher');
    const activeUsages = await this.usageRepo.count({
      where: { voucher_id: id, status: UsageStatus.USED },
    });
    if (activeUsages > 0) {
      throw new BadRequestException(
        `Voucher đang gắn với ${activeUsages} đơn hàng nên không thể xoá (để còn hoàn mã khi huỷ đơn). Hãy tạm ngưng voucher thay vì xoá.`,
      );
    }
    await this.voucherRepo.delete(id);
    return { success: true, message: `Đã xoá voucher '${voucher.code}'.` };
  }

  private normalizeApplyDate(applyDate?: string | null): string | null {
    if (!applyDate) return null;
    const trimmed = String(applyDate).trim();
    return trimmed ? trimmed.slice(0, 10) : null;
  }

  private toVnDateStr(date: Date = new Date()): string {
    return new Date(date.getTime() + 7 * 60 * 60 * 1000).toISOString().split('T')[0];
  }

  private normalizeTimeStr(timeStr: string): string {
    const trimmed = String(timeStr || '00:00:00').trim();
    return trimmed.length === 5 ? `${trimmed}:00` : trimmed;
  }

  private getCampaignDateTimeBounds(
    c: {
      start_date?: string | null;
      end_date?: string | null;
      apply_date?: string | null;
      start_time: string;
      end_time: string;
    },
    fallbackDateStr?: string,
  ) {
    const todayStr = fallbackDateStr || this.toVnDateStr();
    const startDate =
      this.normalizeApplyDate(c.start_date) ||
      this.normalizeApplyDate(c.apply_date) ||
      todayStr;
    const endDate =
      this.normalizeApplyDate(c.end_date) ||
      this.normalizeApplyDate(c.apply_date) ||
      startDate;
    const startTime = this.normalizeTimeStr(c.start_time);
    const endTime = this.normalizeTimeStr(c.end_time);
    const startDateTime = `${startDate}T${startTime}+07:00`;
    const endDateTime = `${endDate}T${endTime}+07:00`;
    const startMs = new Date(startDateTime).getTime();
    const endMs = new Date(endDateTime).getTime();
    return {
      startDate,
      endDate,
      startTime,
      endTime,
      startDateTime,
      endDateTime,
      startMs,
      endMs,
    };
  }

  private async validateNoOverlappingCampaign(
    startTime: string,
    endTime: string,
    startDate?: string | null,
    endDate?: string | null,
    excludeCampaignId?: string,
  ) {
    const b1 = this.getCampaignDateTimeBounds({
      start_date: startDate,
      end_date: endDate,
      apply_date: startDate,
      start_time: startTime,
      end_time: endTime,
    });

    if (b1.endMs <= b1.startMs) {
      throw new BadRequestException(
        'Thời điểm kết thúc (ngày & giờ kết thúc) phải lớn hơn thời điểm bắt đầu.',
      );
    }

    const allCampaigns = await this.campaignRepo.find({
      where: { is_active: true },
    });

    for (const c of allCampaigns) {
      if (excludeCampaignId && c.id === excludeCampaignId) continue;

      const b2 = this.getCampaignDateTimeBounds(c);
      const isOverlap = b1.startMs < b2.endMs && b2.startMs < b1.endMs;

      if (isOverlap) {
        throw new ConflictException(
          `Khung giờ ${this.formatVnDateTime(b1.startMs)} → ${this.formatVnDateTime(b1.endMs)} bị trùng với ca Giờ Vàng "${c.name}" (${this.formatVnDateTime(b2.startMs)} → ${this.formatVnDateTime(b2.endMs)}).`,
        );
      }
    }
  }

  /**
   * Chuẩn hoá giá của một món Flash Sale.
   * - discount_type = PERCENT: sale_price = giá gốc × (1 − %/100)
   * - discount_type = FIXED_AMOUNT: sale_price = giá gốc − số tiền giảm
   * - Không gửi discount_type (dữ liệu cũ): dùng sale_price gửi lên, coi như giảm theo %.
   * Giá sale luôn phải > 0 và < giá gốc.
   */
  private buildFlashSaleItemPricing(i: CreateFlashSaleItemDto) {
    const originalPrice = Math.round(Number(i.original_price) || 0);
    const name = i.product_name || i.product_id;
    if (originalPrice <= 0) {
      throw new BadRequestException(`Giá gốc của "${name}" phải lớn hơn 0.`);
    }

    let discountType = i.discount_type;
    let discountValue = Number(i.discount_value);
    let salePrice: number;

    if (discountType === FlashSaleDiscountType.FIXED_AMOUNT) {
      discountValue = Math.round(discountValue || 0);
      salePrice = originalPrice - discountValue;
    } else if (discountType === FlashSaleDiscountType.PERCENT) {
      discountValue = Math.round(discountValue || 0);
      if (discountValue <= 0 || discountValue >= 100) {
        throw new BadRequestException(`Mức giảm % của "${name}" phải nằm trong khoảng 1 đến 99.`);
      }
      salePrice = Math.round(originalPrice * (1 - discountValue / 100));
    } else {
      salePrice = Math.round(Number(i.sale_price) || 0);
      discountType = FlashSaleDiscountType.PERCENT;
      discountValue = Math.max(0, Math.round(((originalPrice - salePrice) / originalPrice) * 100));
    }

    if (salePrice <= 0 || salePrice >= originalPrice) {
      throw new BadRequestException(
        `Giá sale của "${name}" phải lớn hơn 0đ và nhỏ hơn giá gốc ${originalPrice.toLocaleString('vi-VN')}đ.`,
      );
    }

    return {
      product_id: i.product_id,
      product_name: i.product_name,
      product_image: i.product_image,
      original_price: originalPrice,
      sale_price: salePrice,
      discount_percentage: Math.round(((originalPrice - salePrice) / originalPrice) * 100),
      discount_type: discountType,
      discount_value: discountValue,
      quantity_limit: Number(i.quantity_limit),
      max_per_user: Number(i.max_per_user),
    };
  }

  /** Tổng tồn kho còn bán được của sản phẩm trên tất cả chi nhánh (null nếu không gọi được Inventory). */
  private async fetchTotalAvailableStock(productId: string): Promise<number | null> {
    try {
      const baseUrl = process.env.INVENTORY_SERVICE_URL || 'http://localhost:3003';
      const res = await axios.get(`${baseUrl}/inventory/product/${encodeURIComponent(productId)}`, {
        timeout: 3000,
      });
      const rows: any[] = Array.isArray(res.data) ? res.data : [];
      return rows.reduce((sum, r) => {
        const available =
          r?.available !== undefined
            ? Number(r.available)
            : Number(r?.quantity || 0) - Number(r?.reserved_quantity || 0);
        return sum + Math.max(0, Number.isFinite(available) ? available : 0);
      }, 0);
    } catch {
      return null;
    }
  }

  private formatVnDateTime(ms: number): string {
    const d = new Date(ms + 7 * 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} - ${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  }

  /**
   * Kiểm tra số suất của từng món: số nguyên dương, tối đa/khách không vượt số suất,
   * không trùng sản phẩm, số suất còn mở bán không vượt tồn kho khả dụng.
   */
  private async validateFlashSaleItems(
    items: CreateFlashSaleItemDto[],
    soldByProduct: Map<string, number> = new Map(),
  ) {
    const seen = new Set<string>();
    for (const i of items) {
      const name = i.product_name || i.product_id;
      const pid = String(i.product_id);
      if (seen.has(pid)) {
        throw new BadRequestException(`Món "${name}" bị thêm trùng trong cùng một ca Giờ Vàng.`);
      }
      seen.add(pid);

      const quantity = Number(i.quantity_limit);
      const maxPerUser = Number(i.max_per_user);
      if (!Number.isInteger(quantity) || quantity < 1) {
        throw new BadRequestException(`Số suất mở bán của "${name}" phải là số nguyên lớn hơn 0.`);
      }
      if (!Number.isInteger(maxPerUser) || maxPerUser < 1) {
        throw new BadRequestException(`Số suất tối đa / khách của "${name}" phải là số nguyên lớn hơn 0.`);
      }
      if (maxPerUser > quantity) {
        throw new BadRequestException(
          `Tối đa / khách của "${name}" (${maxPerUser}) không được lớn hơn số suất mở bán (${quantity}).`,
        );
      }
      const sold = soldByProduct.get(pid) || 0;
      if (quantity < sold) {
        throw new BadRequestException(`Số suất mở bán của "${name}" không được nhỏ hơn số suất đã bán (${sold}).`);
      }
      const stock = await this.fetchTotalAvailableStock(pid);
      if (stock !== null && quantity - sold > stock) {
        throw new BadRequestException(
          `Số suất còn mở bán của "${name}" (${quantity - sold}) vượt quá tồn kho khả dụng (${stock}).`,
        );
      }
    }
  }

  async createFlashSale(dto: CreateFlashSaleDto) {
    const todayStr = this.toVnDateStr();
    const startDate =
      this.normalizeApplyDate(dto.start_date) ||
      this.normalizeApplyDate(dto.apply_date) ||
      todayStr;
    const endDate =
      this.normalizeApplyDate(dto.end_date) ||
      this.normalizeApplyDate(dto.apply_date) ||
      startDate;

    const bounds = this.getCampaignDateTimeBounds({
      start_date: startDate,
      end_date: endDate,
      start_time: dto.start_time,
      end_time: dto.end_time,
    });
    if (bounds.endMs <= bounds.startMs) {
      throw new BadRequestException(
        'Thời điểm kết thúc (ngày & giờ kết thúc) phải lớn hơn thời điểm bắt đầu.',
      );
    }
    const nowMs = Date.now();
    if (bounds.startMs < nowMs - 60_000) {
      throw new BadRequestException(
        `Thời gian bắt đầu (${this.formatVnDateTime(bounds.startMs)}) không được ở quá khứ.`,
      );
    }

    await this.validateFlashSaleItems(dto.items || []);

    if (dto.is_active !== false) {
      await this.validateNoOverlappingCampaign(
        dto.start_time,
        dto.end_time,
        startDate,
        endDate,
      );
    }

    const campaign = this.campaignRepo.create({
      name: dto.name,
      apply_date: startDate,
      start_date: startDate,
      end_date: endDate,
      start_time: dto.start_time,
      end_time: dto.end_time,
      is_active: dto.is_active !== undefined ? dto.is_active : true,
      banner_url: dto.banner_url,
      items: (dto.items || []).map((i) =>
        this.itemRepo.create({ ...this.buildFlashSaleItemPricing(i), sold_count: 0 }),
      ),
    });

    return this.campaignRepo.save(campaign);
  }

  async getAllFlashSales() {
    return this.campaignRepo.find({
      relations: ['items'],
      order: { created_at: 'DESC' },
    });
  }

  async getFlashSaleById(id: string) {
    const campaign = await this.campaignRepo.findOne({
      where: { id },
      relations: ['items'],
    });
    if (!campaign) throw new NotFoundException('Không tìm thấy chiến dịch Giờ Vàng');
    return campaign;
  }

  async updateFlashSale(id: string, dto: UpdateFlashSaleDto) {
    const campaign = await this.campaignRepo.findOne({
      where: { id },
      relations: ['items'],
    });
    if (!campaign) throw new NotFoundException('Không tìm thấy chiến dịch Giờ Vàng');

    const targetStart = dto.start_time !== undefined ? dto.start_time : campaign.start_time;
    const targetEnd = dto.end_time !== undefined ? dto.end_time : campaign.end_time;
    const targetStartDate =
      dto.start_date !== undefined
        ? this.normalizeApplyDate(dto.start_date)
        : dto.apply_date !== undefined
          ? this.normalizeApplyDate(dto.apply_date)
          : this.normalizeApplyDate(campaign.start_date) || this.normalizeApplyDate(campaign.apply_date);
    const targetEndDate =
      dto.end_date !== undefined
        ? this.normalizeApplyDate(dto.end_date)
        : dto.apply_date !== undefined
          ? this.normalizeApplyDate(dto.apply_date)
          : this.normalizeApplyDate(campaign.end_date) || targetStartDate;
    const targetActive = dto.is_active !== undefined ? dto.is_active : campaign.is_active;

    const bounds = this.getCampaignDateTimeBounds({
      start_date: targetStartDate,
      end_date: targetEndDate,
      start_time: targetStart,
      end_time: targetEnd,
    });
    if (bounds.endMs <= bounds.startMs) {
      throw new BadRequestException(
        'Thời điểm kết thúc (ngày & giờ kết thúc) phải lớn hơn thời điểm bắt đầu.',
      );
    }

    const nowMs = Date.now();
    const oldBounds = this.getCampaignDateTimeBounds(campaign);
    if (bounds.startMs !== oldBounds.startMs && bounds.startMs < nowMs - 60_000) {
      throw new BadRequestException(
        `Thời gian bắt đầu (${this.formatVnDateTime(bounds.startMs)}) không được ở quá khứ.`,
      );
    }
    if (bounds.endMs !== oldBounds.endMs && bounds.endMs <= nowMs) {
      throw new BadRequestException(
        `Thời gian kết thúc (${this.formatVnDateTime(bounds.endMs)}) đã ở quá khứ.`,
      );
    }

    if (dto.items && Array.isArray(dto.items)) {
      const soldMap = new Map<string, number>();
      for (const old of campaign.items || []) {
        soldMap.set(String(old.product_id), Number(old.sold_count) || 0);
      }
      await this.validateFlashSaleItems(dto.items, soldMap);
    }

    if (targetActive) {
      await this.validateNoOverlappingCampaign(
        targetStart,
        targetEnd,
        targetStartDate,
        targetEndDate,
        id,
      );
    }

    if (dto.name !== undefined) campaign.name = dto.name;
    if (dto.start_date !== undefined || dto.apply_date !== undefined) {
      campaign.start_date = targetStartDate;
      campaign.apply_date = targetStartDate;
    }
    if (dto.end_date !== undefined || dto.apply_date !== undefined) {
      campaign.end_date = targetEndDate;
    }
    if (dto.start_time !== undefined) campaign.start_time = dto.start_time;
    if (dto.end_time !== undefined) campaign.end_time = dto.end_time;
    if (dto.is_active !== undefined) campaign.is_active = dto.is_active;
    if (dto.banner_url !== undefined) campaign.banner_url = dto.banner_url;

    return this.dataSource.transaction(async (manager) => {
      if (dto.items && Array.isArray(dto.items)) {
        campaign.items = await this.syncFlashSaleItems(manager, id, dto.items);
      } else {
        // Không gửi món thì không ghi lại món: sold_count đọc lúc đầu có thể đã cũ
        delete (campaign as Partial<FlashSaleCampaign>).items;
      }
      await manager.save(FlashSaleCampaign, campaign);
      return manager.findOneOrFail(FlashSaleCampaign, { where: { id }, relations: ['items'] });
    });
  }

  /**
   * Cập nhật món của ca tại chỗ, giữ nguyên id: lịch sử mua (flash_sale_purchases) trỏ theo id món, tạo lại món
   * thì khách được mua thêm từ đầu và huỷ đơn cũ không trả được suất. Khoá dòng để không ghi đè suất vừa bán.
   */
  private async syncFlashSaleItems(
    manager: EntityManager,
    campaignId: string,
    inputs: NonNullable<UpdateFlashSaleDto['items']>,
  ): Promise<FlashSaleItem[]> {
    const current = await manager
      .createQueryBuilder(FlashSaleItem, 'i')
      .setLock('pessimistic_write')
      .where('i.campaign_id = :campaignId', { campaignId })
      .orderBy('i.id', 'ASC')
      .getMany();
    const currentByProduct = new Map(current.map((item) => [String(item.product_id), item]));

    const items = inputs.map((input) => {
      const pricing = this.buildFlashSaleItemPricing(input);
      const existing = currentByProduct.get(String(input.product_id));
      if (!existing) return this.itemRepo.create({ ...pricing, campaign_id: campaignId, sold_count: 0 });
      currentByProduct.delete(String(input.product_id));
      if (Number(pricing.quantity_limit) < Number(existing.sold_count)) {
        throw new BadRequestException(
          `Số suất mở bán của "${existing.product_name}" không được nhỏ hơn số suất đã bán (${existing.sold_count}).`,
        );
      }
      return Object.assign(existing, pricing);
    });

    const removed = Array.from(currentByProduct.values());
    if (removed.length > 0) await manager.remove(FlashSaleItem, removed);
    return manager.save(FlashSaleItem, items);
  }

  async toggleFlashSale(id: string) {
    const campaign = await this.campaignRepo.findOne({ where: { id } });
    if (!campaign) throw new NotFoundException('Chiến dịch không tồn tại');

    // Công tắc chỉ dùng được trong khung giờ diễn ra: ca sắp diễn ra tự bật khi tới giờ,
    // ca đã kết thúc không thể bật lại (tránh trạng thái "Tạm ngưng" cho ca đã qua).
    const bounds = this.getCampaignDateTimeBounds(campaign);
    const nowMs = Date.now();
    if (nowMs > bounds.endMs) {
      throw new BadRequestException(
        `Ca "${campaign.name}" đã kết thúc lúc ${this.formatVnDateTime(bounds.endMs)}, không thể bật / tắt.`,
      );
    }
    if (nowMs < bounds.startMs) {
      throw new BadRequestException(
        `Ca "${campaign.name}" chưa đến giờ bắt đầu (${this.formatVnDateTime(bounds.startMs)}). Ca sẽ tự bật khi tới giờ; muốn tạm hoãn hãy sửa ca.`,
      );
    }

    const nextActive = !campaign.is_active;
    if (nextActive) {
      await this.validateNoOverlappingCampaign(
        campaign.start_time,
        campaign.end_time,
        campaign.start_date || campaign.apply_date,
        campaign.end_date || campaign.apply_date,
        id,
      );
    }

    campaign.is_active = nextActive;
    return this.campaignRepo.save(campaign);
  }

  async deleteFlashSale(id: string) {
    const campaign = await this.campaignRepo.findOne({ where: { id } });
    if (!campaign) throw new NotFoundException('Chiến dịch không tồn tại');
    await this.campaignRepo.remove(campaign);
    return { success: true, message: 'Đã xoá chiến dịch thành công' };
  }

  async getActiveOrUpcomingFlashSale() {
    const campaigns = await this.campaignRepo.find({
      where: { is_active: true },
      relations: ['items'],
      order: { start_time: 'ASC' },
    });

    if (campaigns.length === 0) {
      return { status: 'NONE', campaign: null, items: [] };
    }

    const nowMs = Date.now();
    const todayStr = this.toVnDateStr(new Date(nowMs));

    const campaignsWithBounds = campaigns
      .map((c) => ({
        campaign: c,
        bounds: this.getCampaignDateTimeBounds(c, todayStr),
      }))
      .sort((a, b) => a.bounds.startMs - b.bounds.startMs);

    const activeEntry = campaignsWithBounds.find(
      ({ bounds }) => nowMs >= bounds.startMs && nowMs <= bounds.endMs,
    );

    if (activeEntry) {
      const { campaign: activeCampaign, bounds } = activeEntry;
      return {
        status: 'ACTIVE',
        campaign: activeCampaign,
        startTime: activeCampaign.start_time,
        endTime: activeCampaign.end_time,
        targetTime: activeCampaign.end_time,
        startDateTime: bounds.startDateTime,
        endDateTime: bounds.endDateTime,
        targetDateTime: bounds.endDateTime,
        items: activeCampaign.items || [],
      };
    }

    const upcomingEntry = campaignsWithBounds.find(
      ({ bounds }) => nowMs < bounds.startMs,
    );

    if (upcomingEntry) {
      const { campaign: upcomingCampaign, bounds } = upcomingEntry;
      return {
        status: 'UPCOMING',
        campaign: upcomingCampaign,
        startTime: upcomingCampaign.start_time,
        endTime: upcomingCampaign.end_time,
        targetTime: upcomingCampaign.start_time,
        startDateTime: bounds.startDateTime,
        endDateTime: bounds.endDateTime,
        targetDateTime: bounds.startDateTime,
        items: upcomingCampaign.items || [],
      };
    }

    return { status: 'NONE', campaign: null, items: [] };
  }

  async getTodayDeals() {
    const flashSale = await this.getActiveOrUpcomingFlashSale();
    const vouchers = await this.getPublicVouchers();

    const currentCampaign = flashSale.campaign;
    const deals = [];

    // Trả cả ca SẮP DIỄN RA để trang Ưu đãi hiển thị trước món & giờ mở bán (đồng bộ với trang chủ)
    if ((flashSale.status === 'ACTIVE' || flashSale.status === 'UPCOMING') && currentCampaign) {
      for (const item of currentCampaign.items || []) {
        deals.push({
          id: item.id,
          product_id: item.product_id,
          product_name: item.product_name,
          original_price: Number(item.original_price),
          sale_price: Number(item.sale_price),
          discount_percentage: Number(item.discount_percentage) || 0,
          discount_type: item.discount_type || FlashSaleDiscountType.PERCENT,
          discount_value: Number(item.discount_value) || 0,
          quantity_limit: Number(item.quantity_limit) || 50,
          sold_count: Math.min(Number(item.quantity_limit) || 0, Number(item.sold_count) || 0),
          max_per_user: Number(item.max_per_user) || 2,
          campaign_id: currentCampaign.id,
          campaign_name: currentCampaign.name,
          start_time: currentCampaign.start_time,
          end_time: currentCampaign.end_time,
          start_date_time: flashSale.startDateTime,
          end_date_time: flashSale.endDateTime,
          status: flashSale.status,
        });
      }
    }

    return {
      flashSale,
      vouchers,
      deals,
    };
  }

  /**
   * Số suất Giờ Vàng còn lại của ca đang diễn ra, và số suất khách này còn được mua.
   * FE dùng để giới hạn nút tăng số lượng trong giỏ hàng.
   */
  async getFlashSaleQuota(userId?: string) {
    const current = await this.getActiveOrUpcomingFlashSale();
    if (current.status !== 'ACTIVE' || !current.campaign) {
      return { status: current.status, campaignId: current.campaign?.id || null, items: [] };
    }
    const items = current.items || [];
    const boughtByProduct = new Map<string, number>();
    if (userId) {
      const rows = await this.dataSource.getRepository(FlashSalePurchase).find({
        where: { user_id: String(userId), campaign_id: current.campaign.id, status: FlashSalePurchaseStatus.RESERVED },
      });
      for (const r of rows) {
        boughtByProduct.set(r.product_id, (boughtByProduct.get(r.product_id) || 0) + Number(r.quantity));
      }
    }
    return {
      status: current.status,
      campaignId: current.campaign.id,
      items: items.map((it) => {
        const remaining = Math.max(0, Number(it.quantity_limit) - Number(it.sold_count || 0));
        const bought = boughtByProduct.get(String(it.product_id)) || 0;
        const userRemaining = Math.max(0, Number(it.max_per_user) - bought);
        return {
          productId: String(it.product_id),
          salePrice: Number(it.sale_price),
          originalPrice: Number(it.original_price),
          quantityLimit: Number(it.quantity_limit),
          soldCount: Math.min(Number(it.quantity_limit), Number(it.sold_count || 0)),
          remaining,
          maxPerUser: Number(it.max_per_user),
          userBought: bought,
          /** Số suất giá sale khách còn mua được = min(suất còn lại của ca, suất còn lại của khách). */
          userRemaining: Math.min(remaining, userRemaining),
        };
      }),
    };
  }

  /**
   * Cấp suất Giờ Vàng cho một đơn hàng (gọi nội bộ từ order-service, chống race condition).
   *
   * Khoá dòng flash_sale_items (SELECT ... FOR UPDATE) trong một transaction nên nhiều khách đặt
   * cùng lúc sẽ được xử lý tuần tự: tổng suất cấp ra không bao giờ vượt quantity_limit.
   * Mỗi sản phẩm: số suất giá sale = min(số lượng đặt, suất còn lại của ca, suất còn lại của khách);
   * phần dư (nếu có) order-service tính theo giá gốc.
   * Idempotent theo orderId: gọi lại trả về đúng phân bổ đã cấp.
   */
  async claimFlashSaleForOrder(
    orderId: string,
    userId: string,
    items: Array<{ productId: string; quantity: number }>,
  ) {
    if (!orderId) throw new BadRequestException('Thiếu orderId khi cấp suất Giờ Vàng');
    const purchaseRepo = this.dataSource.getRepository(FlashSalePurchase);
    const existing = await purchaseRepo.find({ where: { order_id: String(orderId) } });
    if (existing.length > 0) {
      return {
        orderId,
        allocations: existing
          .filter((p) => p.status === FlashSalePurchaseStatus.RESERVED)
          .map((p) => ({ productId: p.product_id, saleQuantity: p.quantity, salePrice: Number(p.sale_price) })),
      };
    }

    const current = await this.getActiveOrUpcomingFlashSale();
    if (current.status !== 'ACTIVE' || !current.campaign || !(current.items || []).length) {
      return { orderId, allocations: [] };
    }
    const campaignId = current.campaign.id;
    const itemByProduct = new Map((current.items || []).map((it) => [String(it.product_id), it]));

    const requested = new Map<string, number>();
    for (const r of items || []) {
      const qty = Math.max(0, Math.floor(Number(r.quantity) || 0));
      if (!r.productId || qty <= 0) continue;
      requested.set(String(r.productId), (requested.get(String(r.productId)) || 0) + qty);
    }
    const targets = Array.from(requested.entries()).filter(([pid]) => itemByProduct.has(pid));
    if (targets.length === 0) return { orderId, allocations: [] };

    return this.dataSource.transaction(async (manager) => {
      const allocations: Array<{ productId: string; saleQuantity: number; salePrice: number }> = [];
      // Khoá theo thứ tự id cố định để tránh deadlock khi hai đơn cùng chứa nhiều món
      const ordered = targets
        .map(([pid, qty]) => ({ pid, qty, itemId: itemByProduct.get(pid)!.id }))
        .sort((a, b) => a.itemId.localeCompare(b.itemId));

      for (const t of ordered) {
        const item = await manager
          .createQueryBuilder(FlashSaleItem, 'i')
          .setLock('pessimistic_write')
          .where('i.id = :id', { id: t.itemId })
          .getOne();
        if (!item) continue;

        const remaining = Math.max(0, Number(item.quantity_limit) - Number(item.sold_count || 0));
        let userRemaining = Number(item.max_per_user);
        if (userId && userId !== 'anonymous') {
          const raw = await manager
            .createQueryBuilder(FlashSalePurchase, 'p')
            .setLock('pessimistic_write')
            .select('COALESCE(SUM(p.quantity), 0)', 'total')
            // Tính theo món trong ca chứ không theo id dòng: món bị gỡ rồi thêm lại vẫn giữ giới hạn mỗi khách
            .where('p.user_id = :userId AND p.campaign_id = :campaignId AND p.product_id = :productId AND p.status = :status', {
              userId: String(userId),
              campaignId,
              productId: t.pid,
              status: FlashSalePurchaseStatus.RESERVED,
            })
            .getRawOne();
          userRemaining = Math.max(0, Number(item.max_per_user) - (Number(raw?.total) || 0));
        }

        const saleQuantity = Math.min(t.qty, remaining, userRemaining);
        if (saleQuantity <= 0) continue;

        await manager.update(FlashSaleItem, item.id, { sold_count: Number(item.sold_count || 0) + saleQuantity });
        await manager.save(
          FlashSalePurchase,
          manager.create(FlashSalePurchase, {
            order_id: String(orderId),
            user_id: String(userId || 'anonymous'),
            campaign_id: campaignId,
            flash_sale_item_id: item.id,
            product_id: t.pid,
            quantity: saleQuantity,
            sale_price: Number(item.sale_price),
            status: FlashSalePurchaseStatus.RESERVED,
          }),
        );
        allocations.push({ productId: t.pid, saleQuantity, salePrice: Number(item.sale_price) });
      }
      return { orderId, allocations };
    });
  }

  /** Trả lại suất Giờ Vàng của một đơn (huỷ đơn / rollback saga). Idempotent, hoàn đúng ca kể cả ca đã kết thúc. */
  async releaseFlashSaleForOrder(orderId: string) {
    if (!orderId) return { success: true, released: 0 };
    return this.dataSource.transaction(async (manager) => {
      const rows = await manager
        .createQueryBuilder(FlashSalePurchase, 'p')
        .setLock('pessimistic_write')
        .where('p.order_id = :orderId AND p.status = :status', {
          orderId: String(orderId),
          status: FlashSalePurchaseStatus.RESERVED,
        })
        .getMany();
      let released = 0;
      for (const row of rows) {
        const item = await manager
          .createQueryBuilder(FlashSaleItem, 'i')
          .setLock('pessimistic_write')
          .where('i.id = :id', { id: row.flash_sale_item_id })
          .getOne();
        if (item) {
          await manager.update(FlashSaleItem, item.id, {
            sold_count: Math.max(0, Number(item.sold_count || 0) - Number(row.quantity)),
          });
        }
        row.status = FlashSalePurchaseStatus.RELEASED;
        await manager.save(FlashSalePurchase, row);
        released += Number(row.quantity);
      }
      return { success: true, released };
    });
  }

  async recordFlashSalePurchases(items: Array<{ productId: string; quantity: number }>) {
    const current = await this.getActiveOrUpcomingFlashSale();
    if (current.status !== 'ACTIVE' || !current.campaign || !current.items || current.items.length === 0) {
      return { success: true, updated: 0 };
    }

    let updatedCount = 0;
    for (const p of items) {
      const match = current.items.find((item) => String(item.product_id) === String(p.productId));
      if (match) {
        match.sold_count = (match.sold_count || 0) + Number(p.quantity || 1);
        await this.itemRepo.save(match);
        updatedCount++;
      }
    }

    return { success: true, updated: updatedCount };
  }

  async rollbackFlashSalePurchases(items: Array<{ productId: string; quantity: number }>) {
    const current = await this.getActiveOrUpcomingFlashSale();
    if (!current.campaign || !current.items || current.items.length === 0) {
      return { success: true, rolledBack: 0 };
    }

    let rolledBackCount = 0;
    for (const p of items) {
      const match = current.items.find((item) => String(item.product_id) === String(p.productId));
      if (match) {
        match.sold_count = Math.max(0, (match.sold_count || 0) - Number(p.quantity || 1));
        await this.itemRepo.save(match);
        rolledBackCount++;
      }
    }

    return { success: true, rolledBack: rolledBackCount };
  }

  // ==================== COMBO & BUNDLE DEALS ====================

  private hasLegacyProductIds(combos: Combo[]): boolean {
    return combos.some((c) =>
      (c.items || []).some((i) => /^p[1-5]$/.test(String(i.product_id)))
    );
  }

  async getAllCombos(): Promise<Combo[]> {
    let combos = await this.comboRepo.find({
      relations: ['items'],
      order: { created_at: 'DESC' },
    });
    if (combos.length === 0 || this.hasLegacyProductIds(combos)) {
      await this.seedAndSyncCombosAndGifts();
      combos = await this.comboRepo.find({
        relations: ['items'],
        order: { created_at: 'DESC' },
      });
    }
    return combos;
  }

  /**
   * Combo đang trong thời gian chạy cho khách. Combo đã hết suất VẪN được trả về (gắn is_sold_out = true,
   * xếp cuối) để storefront hiện nhãn "Đã hết suất" thay vì lặng lẽ biến mất (FE #94).
   * Việc chặn mua vẫn do claimComboPurchases đảm nhận.
   */
  async getPublicCombos(): Promise<Array<Combo & { is_sold_out: boolean; remaining_quantity: number | null }>> {
    const now = new Date();
    let combos = await this.comboRepo.find({
      where: { is_active: true },
      relations: ['items'],
      order: { created_at: 'DESC' },
    });
    if (combos.length === 0 || this.hasLegacyProductIds(combos)) {
      await this.seedAndSyncCombosAndGifts();
      combos = await this.comboRepo.find({
        where: { is_active: true },
        relations: ['items'],
        order: { created_at: 'DESC' },
      });
    }

    const running = combos.filter((combo) => {
      if (combo.start_date && new Date(combo.start_date) > now) return false;
      if (combo.end_date && new Date(combo.end_date) < now) return false;
      return Array.isArray(combo.items) && combo.items.length > 0;
    });

    const withQuota = running.map((combo) => {
      const hasLimit = combo.max_quantity !== null && combo.max_quantity !== undefined;
      const remaining = hasLimit
        ? Math.max(0, Number(combo.max_quantity) - Number(combo.sold_count || 0))
        : null;
      return Object.assign(combo, {
        is_sold_out: remaining !== null && remaining <= 0,
        remaining_quantity: remaining,
      });
    });

    // Còn suất lên trước, hết suất xuống cuối (giữ thứ tự mới nhất trong từng nhóm)
    return [...withQuota.filter((c) => !c.is_sold_out), ...withQuota.filter((c) => c.is_sold_out)];
  }

  async getComboById(id: string): Promise<Combo> {
    const combo = await this.comboRepo.findOne({
      where: { id },
      relations: ['items'],
    });
    if (!combo) {
      throw new NotFoundException(`Không tìm thấy Combo với ID ${id}`);
    }
    return combo;
  }

  /**
   * Kiểm tra dữ liệu combo (khớp với form FE). Chỉ kiểm tra các trường có trong `dto`.
   * - Tên 3-100 ký tự, mô tả ≤ 255 ký tự
   * - Giá bán là số nguyên từ 1.000đ (không được bỏ trống / 0đ)
   * - URL ảnh dạng http(s)://... hoặc /uploads/...
   * - Số lượng mỗi món 1-99, không trùng món
   */
  private assertComboFields(dto: Partial<CreateComboDto>, isCreate: boolean) {
    if (isCreate || dto.name !== undefined) {
      const name = (dto.name || '').trim();
      if (name.length < 3 || name.length > 100) {
        throw new BadRequestException('Tên Combo phải từ 3 đến 100 ký tự');
      }
    }
    if (dto.description && dto.description.length > 255) {
      throw new BadRequestException('Mô tả Combo tối đa 255 ký tự');
    }
    if (isCreate || dto.combo_price !== undefined) {
      const price = Number(dto.combo_price);
      if (dto.combo_price === null || dto.combo_price === undefined || !Number.isFinite(price)) {
        throw new BadRequestException('Vui lòng nhập giá bán Combo');
      }
      if (!Number.isInteger(price) || price < 1000) {
        throw new BadRequestException('Giá bán Combo phải là số nguyên từ 1.000đ trở lên');
      }
      if (price > 100_000_000) {
        throw new BadRequestException('Giá bán Combo không vượt quá 100.000.000đ');
      }
    }
    const url = dto.image_url?.trim();
    if (url && !/^https?:\/\/[^\s]+\.[^\s]+$/i.test(url) && !url.startsWith('/uploads/')) {
      throw new BadRequestException('URL ảnh Combo không hợp lệ (cần dạng http:// hoặc https://)');
    }
    if (dto.items) {
      const ids = dto.items.map((i) => i.product_id);
      if (new Set(ids).size !== ids.length) {
        throw new BadRequestException('Mỗi sản phẩm chỉ được thêm một lần vào combo');
      }
      if (dto.items.some((i) => !Number.isInteger(Number(i.quantity)) || Number(i.quantity) < 1 || Number(i.quantity) > 99)) {
        throw new BadRequestException('Số lượng mỗi món trong combo phải từ 1 đến 99');
      }
    }
  }

  /** Tồn kho còn bán được của sản phẩm theo từng chi nhánh (null nếu không gọi được Inventory). */
  private async fetchBranchStock(productId: string): Promise<Map<string, number> | null> {
    try {
      const baseUrl = process.env.INVENTORY_SERVICE_URL || 'http://localhost:3003';
      const res = await axios.get(`${baseUrl}/inventory/product/${encodeURIComponent(productId)}`, {
        timeout: 3000,
      });
      const rows: any[] = Array.isArray(res.data) ? res.data : [];
      const map = new Map<string, number>();
      for (const r of rows) {
        if (!r?.branch_id) continue;
        const available =
          r?.available !== undefined
            ? Number(r.available)
            : Number(r?.quantity || 0) - Number(r?.reserved_quantity || 0);
        map.set(String(r.branch_id), Math.max(0, Number.isFinite(available) ? available : 0));
      }
      return map;
    } catch {
      return null;
    }
  }

  /**
   * Kiểm tra tồn kho cho combo (issue FE #90).
   * Một đơn combo chỉ lấy hàng ở MỘT chi nhánh, nên số combo chi nhánh đó ghép được
   * = min(tồn món / số lượng món trong combo). Số suất toàn chuỗi là trần khuyến mãi,
   * phần còn mở bán (max_quantity − sold_count) không được vượt tổng số combo các chi nhánh ghép được.
   * Không gọi được Inventory thì bỏ qua (không chặn admin), lúc khách đặt hàng inventory-service vẫn giữ hàng chặt chẽ.
   */
  private async assertComboItemsInStock(
    items: { product_id: string; product_name?: string | null; quantity: number }[],
    maxQuantity?: number | null,
    soldCount = 0,
  ) {
    const stocks = await Promise.all(items.map((i) => this.fetchBranchStock(i.product_id)));
    if (stocks.some((s) => s === null)) return;

    items.forEach((item, idx) => {
      const label = item.product_name || item.product_id;
      const best = Math.max(0, ...Array.from(stocks[idx]!.values()));
      if (best <= 0) {
        throw new BadRequestException(`Sản phẩm "${label}" đã hết hàng ở tất cả chi nhánh, không thể thêm vào combo`);
      }
      if (Number(item.quantity) > best) {
        throw new BadRequestException(
          `Sản phẩm "${label}" chỉ còn tối đa ${best} tại một chi nhánh, không đủ ${item.quantity} cho mỗi suất combo`,
        );
      }
    });

    const branchIds = new Set<string>();
    stocks.forEach((s) => s!.forEach((_, bid) => branchIds.add(bid)));
    let totalCapacity = 0;
    branchIds.forEach((bid) => {
      const perBranch = Math.min(
        ...items.map((item, idx) => Math.floor((stocks[idx]!.get(bid) ?? 0) / Math.max(1, Number(item.quantity) || 1))),
      );
      totalCapacity += Math.max(0, perBranch);
    });

    if (totalCapacity <= 0) {
      throw new BadRequestException(
        'Không có chi nhánh nào còn đủ tất cả món để ghép 1 suất combo (các món đang nằm ở những chi nhánh khác nhau)',
      );
    }
    if (maxQuantity !== null && maxQuantity !== undefined) {
      const remaining = Number(maxQuantity) - Number(soldCount || 0);
      if (remaining > totalCapacity) {
        throw new BadRequestException(
          `Số suất còn mở bán (${remaining}) vượt quá số combo các chi nhánh ghép được từ tồn kho (${totalCapacity})`,
        );
      }
    }
  }

  async createCombo(dto: CreateComboDto): Promise<Combo> {
    this.assertComboFields(dto, true);
    if (dto.start_date && new Date(dto.start_date).getTime() < Date.now() - 60_000) {
      throw new BadRequestException('Ngày bắt đầu không được ở quá khứ');
    }
    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException('Combo phải có ít nhất 1 sản phẩm thành phần');
    }

    const totalItemQty = dto.items.reduce((sum, i) => sum + Number(i.quantity || 1), 0);
    if (totalItemQty < 2) {
      throw new BadRequestException('Combo phải có tổng số lượng từ 2 sản phẩm trở lên');
    }

    if (dto.start_date && dto.end_date && new Date(dto.end_date) <= new Date(dto.start_date)) {
      throw new BadRequestException('Ngày kết thúc phải sau ngày bắt đầu');
    }

    const calculatedOriginal = dto.items.reduce(
      (sum, item) => sum + (Number(item.original_price) || 0) * (Number(item.quantity) || 1),
      0,
    );
    const originalPrice =
      dto.original_price !== undefined && dto.original_price > 0
        ? Number(dto.original_price)
        : calculatedOriginal;

    if (!(Number(dto.combo_price) > 0)) {
      throw new BadRequestException('Giá bán Combo phải lớn hơn 0đ');
    }
    if (originalPrice > 0 && Number(dto.combo_price) > originalPrice) {
      throw new BadRequestException('Giá bán Combo không được lớn hơn tổng giá gốc');
    }

    await this.assertComboItemsInStock(dto.items, dto.max_quantity ?? null, 0);

    const combo = this.comboRepo.create({
      name: dto.name.trim(),
      description: dto.description?.trim() || null,
      combo_price: Number(dto.combo_price),
      original_price: originalPrice,
      image_url: dto.image_url?.trim() || null,
      start_date: dto.start_date ? new Date(dto.start_date) : null,
      end_date: dto.end_date ? new Date(dto.end_date) : null,
      max_quantity: dto.max_quantity ?? null,
      is_active: dto.is_active !== undefined ? dto.is_active : true,
      items: dto.items.map((item) =>
        this.comboItemRepo.create({
          product_id: item.product_id,
          product_name: item.product_name || null,
          product_image: item.product_image || null,
          original_price: Number(item.original_price) || 0,
          quantity: Number(item.quantity) || 1,
        }),
      ),
    });

    return this.comboRepo.save(combo);
  }

  async updateCombo(id: string, dto: UpdateComboDto): Promise<Combo> {
    const combo = await this.getComboById(id);
    this.assertComboFields(dto, false);

    if (dto.name !== undefined) combo.name = dto.name.trim();
    if (dto.description !== undefined) combo.description = dto.description?.trim() || null;
    if (dto.image_url !== undefined) combo.image_url = dto.image_url?.trim() || null;
    if (dto.start_date !== undefined) {
      combo.start_date = dto.start_date ? new Date(dto.start_date) : null;
    }
    if (dto.end_date !== undefined) {
      combo.end_date = dto.end_date ? new Date(dto.end_date) : null;
    }
    if (combo.start_date && combo.end_date && combo.end_date <= combo.start_date) {
      throw new BadRequestException('Ngày kết thúc phải sau ngày bắt đầu');
    }
    const prevMax = combo.max_quantity;
    if (dto.max_quantity !== undefined) combo.max_quantity = dto.max_quantity ?? null;
    if (dto.is_active !== undefined) combo.is_active = dto.is_active;

    if (dto.items !== undefined) {
      // Kiểm tra trước khi xoá thành phần cũ để không làm mất dữ liệu khi request không hợp lệ
      const totalItemQty = dto.items.reduce((sum, i) => sum + Number(i.quantity || 1), 0);
      if (dto.items.length === 0 || totalItemQty < 2) {
        throw new BadRequestException('Combo phải có tổng số lượng từ 2 sản phẩm trở lên');
      }
      const nextOriginal =
        dto.original_price !== undefined && dto.original_price > 0
          ? Number(dto.original_price)
          : dto.items.reduce(
              (sum, item) => sum + (Number(item.original_price) || 0) * (Number(item.quantity) || 1),
              0,
            );
      const nextComboPrice = dto.combo_price !== undefined ? Number(dto.combo_price) : Number(combo.combo_price);
      if (nextOriginal > 0 && nextComboPrice > nextOriginal) {
        throw new BadRequestException('Giá bán Combo không được lớn hơn tổng giá gốc');
      }
      await this.assertComboItemsInStock(dto.items, combo.max_quantity, Number(combo.sold_count || 0));

      await this.comboItemRepo.delete({ combo_id: combo.id });
      combo.items = dto.items.map((item) =>
        this.comboItemRepo.create({
          combo_id: combo.id,
          product_id: item.product_id,
          product_name: item.product_name || null,
          product_image: item.product_image || null,
          original_price: Number(item.original_price) || 0,
          quantity: Number(item.quantity) || 1,
        }),
      );
      const calculatedOriginal = dto.items.reduce(
        (sum, item) => sum + (Number(item.original_price) || 0) * (Number(item.quantity) || 1),
        0,
      );
      combo.original_price =
        dto.original_price !== undefined && dto.original_price > 0
          ? Number(dto.original_price)
          : calculatedOriginal;
    } else {
      // Chỉ tăng số suất (không đổi món): vẫn phải nằm trong số combo các chi nhánh ghép được
      const raised =
        combo.max_quantity !== null &&
        combo.max_quantity !== undefined &&
        (prevMax === null || prevMax === undefined || Number(combo.max_quantity) > Number(prevMax));
      if (raised && (combo.items || []).length > 0) {
        await this.assertComboItemsInStock(combo.items, combo.max_quantity, Number(combo.sold_count || 0));
      }
      if (dto.original_price !== undefined) {
        combo.original_price = Number(dto.original_price);
      }
    }

    if (dto.combo_price !== undefined) {
      if (!(Number(dto.combo_price) > 0)) {
        throw new BadRequestException('Giá bán Combo phải lớn hơn 0đ');
      }
      combo.combo_price = Number(dto.combo_price);
    }

    if (Number(combo.original_price) > 0 && Number(combo.combo_price) > Number(combo.original_price)) {
      throw new BadRequestException('Giá bán Combo không được lớn hơn tổng giá gốc');
    }

    return this.comboRepo.save(combo);
  }

  async toggleCombo(id: string): Promise<Combo> {
    const combo = await this.getComboById(id);
    combo.is_active = !combo.is_active;
    return this.comboRepo.save(combo);
  }

  async deleteCombo(id: string): Promise<{ success: boolean; message: string }> {
    const combo = await this.getComboById(id);
    await this.comboRepo.remove(combo);
    return { success: true, message: 'Đã xóa Combo thành công' };
  }

  /**
   * Giữ suất combo khi đặt hàng (FE#25): khoá dòng combo (pessimistic_write) rồi mới kiểm tra
   * và tăng sold_count trong CÙNG một transaction, nên hai khách đặt cùng lúc suất cuối
   * thì chỉ một người giữ được. Tất cả hoặc không: một combo hết suất thì không giữ combo nào.
   * Huỷ đơn / rollback dùng rollbackComboPurchases.
   */
  async claimComboPurchases(combos: Array<{ comboId: string; quantity: number }>, orderId?: string) {
    const requested = sumComboQuantities(combos);
    if (requested.length === 0) return { success: true, claimed: [] };

    return this.dataSource.transaction(async (manager) => {
      const now = new Date();
      const claimed: Array<{ comboId: string; quantity: number; soldCount: number }> = [];
      for (const [id, qty] of requested) {
        const combo = await manager
          .getRepository(Combo)
          .createQueryBuilder('c')
          .setLock('pessimistic_write')
          .where('c.id = :id', { id })
          .getOne();
        if (!combo) throw new NotFoundException(`Không tìm thấy Combo với ID ${id}`);
        if (!combo.is_active) throw new BadRequestException(`Combo "${combo.name}" hiện đang tạm ngưng`);
        if (combo.start_date && new Date(combo.start_date) > now) {
          throw new BadRequestException(`Combo "${combo.name}" chưa đến thời gian mở bán`);
        }
        if (combo.end_date && new Date(combo.end_date) < now) {
          throw new BadRequestException(`Combo "${combo.name}" đã hết hạn áp dụng`);
        }
        const sold = Number(combo.sold_count) || 0;
        if (combo.max_quantity !== null && combo.max_quantity !== undefined) {
          const remaining = Number(combo.max_quantity) - sold;
          if (qty > remaining) {
            throw new ConflictException(
              remaining > 0
                ? `Combo "${combo.name}" chỉ còn ${remaining} suất, không đủ ${qty} suất bạn đặt`
                : `Combo "${combo.name}" vừa hết suất ưu đãi`,
            );
          }
        }
        combo.sold_count = sold + qty;
        // Ghi bằng UPDATE: save() so với bản đọc lúc đầu transaction (đã cũ) nên có thể bỏ qua thay đổi
        await manager.update(Combo, id, { sold_count: combo.sold_count });
        if (orderId) {
          await manager.getRepository(ComboPurchase).insert({ order_id: orderId, combo_id: id, quantity: qty });
        }
        claimed.push({ comboId: id, quantity: qty, soldCount: combo.sold_count });
      }
      return { success: true, claimed };
    });
  }

  async recordComboPurchases(combos: Array<{ comboId: string; quantity: number }>) {
    let updatedCount = 0;
    for (const entry of combos) {
      const combo = await this.comboRepo.findOne({ where: { id: entry.comboId } });
      if (!combo) continue;
      const qty = Math.max(1, Number(entry.quantity) || 1);
      combo.sold_count = (Number(combo.sold_count) || 0) + qty;
      await this.comboRepo.save(combo);
      updatedCount++;
    }
    return { success: true, updated: updatedCount };
  }

  /**
   * Trả suất combo của một đơn. Khoá dòng combo như lúc giữ suất nên không ghi đè lượt đặt đang chạy song song.
   * Có orderId thì chỉ trả đúng phần đơn đó đang giữ và chỉ một lần. `combos` dùng cho đơn đặt trước khi có
   * bảng combo_purchases.
   */
  async rollbackComboPurchases(combos: Array<{ comboId: string; quantity: number }>, orderId?: string) {
    return this.dataSource.transaction(async (manager) => {
      const held = orderId ? await manager.getRepository(ComboPurchase).find({ where: { order_id: orderId } }) : [];
      const toRelease = sumComboQuantities(
        held.length > 0 ? held.map((p) => ({ comboId: p.combo_id, quantity: p.quantity })) : combos,
      );

      let rolledBack = 0;
      for (const [id, qty] of toRelease) {
        const combo = await manager
          .getRepository(Combo)
          .createQueryBuilder('c')
          .setLock('pessimistic_write')
          .where('c.id = :id', { id })
          .getOne();

        if (held.length > 0) {
          const released = await manager
            .getRepository(ComboPurchase)
            .update(
              { order_id: orderId, combo_id: id, status: ComboPurchaseStatus.RESERVED },
              { status: ComboPurchaseStatus.RELEASED },
            );
          if (!released.affected) continue;
        } else if (orderId) {
          // Khoá duy nhất (order_id, combo_id) chặn hai lệnh trả suất chạy cùng lúc
          await manager
            .getRepository(ComboPurchase)
            .insert({ order_id: orderId, combo_id: id, quantity: qty, status: ComboPurchaseStatus.RELEASED });
        }

        if (!combo) continue;
        await manager.update(Combo, id, { sold_count: Math.max(0, (Number(combo.sold_count) || 0) - qty) });
        rolledBack++;
      }
      return { success: true, rolledBack };
    });
  }

  // ==================== SPIN WHEEL API ====================

  private getSpinPrizes() {
    return [
      { id: 'prize-10k', label: 'Voucher 10K', weight: 25, isWinning: true, code: 'CSM10K' },
      { id: 'prize-topping', label: 'Free Topping', weight: 25, isWinning: true, code: 'TOPPINGFREE' },
      { id: 'prize-drink15', label: 'Giảm 15% Nước', weight: 20, isWinning: true, code: 'DRINK15' },
      { id: 'prize-freeship', label: 'Freeship Đơn', weight: 15, isWinning: true, code: 'FREESHIP99' },
      { id: 'prize-luck', label: 'Chúc May Mắn', weight: 10, isWinning: false, code: null },
      { id: 'prize-20k', label: 'Voucher 20K', weight: 5, isWinning: true, code: 'CSM20KSPECIAL' },
    ];
  }

  /** Các nhóm nước uống cho giải "Giảm 15% Nước"; không lấy được danh sách nhóm thì mã áp cho cả đơn như trước */
  private async fetchDrinkCategories(): Promise<VoucherScopeTarget[]> {
    const baseUrl = process.env.PRODUCT_SERVICE_URL || 'http://localhost:3002';
    try {
      const res = await axios.get(`${baseUrl}/categories`, { timeout: 3000 });
      const categories: Array<{ id: string; name: string }> = Array.isArray(res.data) ? res.data : [];
      return categories.filter((c) => DRINK_CATEGORY_PATTERN.test(c.name)).map((c) => ({ id: c.id, name: c.name }));
    } catch (err: any) {
      this.logger.warn(`Không lấy được nhóm nước uống cho giải Vòng Quay: ${err?.message}`);
      return [];
    }
  }

  async getSpinStatus(userId?: string) {
    if (!userId) {
      return { hasSpunToday: false, todayRecord: null };
    }
    const today = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const existing = await this.spinHistoryRepo.findOne({
      where: { user_id: String(userId), spin_date: today },
    });
    return { hasSpunToday: !!existing, todayRecord: existing || null };
  }

  async spinWheel(userId?: string) {
    if (!userId) {
      throw new BadRequestException('Vui lòng đăng nhập để tham gia Vòng Quay May Mắn');
    }
    const today = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const existing = await this.spinHistoryRepo.findOne({
      where: { user_id: String(userId), spin_date: today },
    });
    if (existing) {
      throw new ConflictException('Bạn đã hết lượt quay hôm nay. Hãy quay lại vào ngày mai!');
    }

    const prizes = this.getSpinPrizes();
    const totalWeight = prizes.reduce((s, p) => s + p.weight, 0);
    let rand = randomInt(totalWeight);
    let chosenIdx = 0;
    for (let i = 0; i < prizes.length; i++) {
      if (rand < prizes[i].weight) {
        chosenIdx = i;
        break;
      }
      rand -= prizes[i].weight;
    }
    const chosen = prizes[chosenIdx];
    // Mỗi lượt trúng có mã riêng, dùng một lần, chỉ tài khoản trúng dùng được
    const voucherCode = chosen.isWinning ? `${chosen.code}-${randomBytes(4).toString('hex').toUpperCase()}` : null;

    const drinkTargets = chosen.code === 'DRINK15' ? await this.fetchDrinkCategories() : [];

    let record: SpinHistory;
    try {
      record = await this.dataSource.transaction(async (manager) => {
        // Ghi lượt quay trước: khoá duy nhất (user_id, spin_date) chặn hai lượt quay cùng lúc
        const saved = await manager.save(
          manager.create(SpinHistory, {
            user_id: String(userId),
            spin_date: today,
            prize_id: chosen.id,
            prize_label: chosen.label,
            voucher_code: voucherCode,
          }),
        );
        if (voucherCode) {
          const now = new Date();
          await manager.save(
            manager.create(Voucher, {
              code: voucherCode,
              description: `Phần thưởng Vòng Quay May Mắn: ${chosen.label}`,
              discount_type: chosen.code === 'DRINK15' ? DiscountType.PERCENTAGE : DiscountType.FIXED_AMOUNT,
              discount_value:
                { CSM20KSPECIAL: 20000, DRINK15: 15, FREESHIP99: SPIN_FREESHIP_MAX }[chosen.code as string] ?? 10000,
              max_discount_amount: chosen.code === 'DRINK15' ? SPIN_PERCENT_MAX_DISCOUNT : undefined,
              // Mã theo nhóm nước: mức tối thiểu chỉ xét tiền nước nên không đặt
              min_order_value: drinkTargets.length > 0 ? 0 : 50000,
              scope: drinkTargets.length > 0 ? VoucherScope.CATEGORY : VoucherScope.ALL,
              scope_targets: drinkTargets.length > 0 ? drinkTargets : null,
              usage_limit: 1,
              max_usage_per_user: 1,
              is_freeship: chosen.code === 'FREESHIP99',
              start_date: now,
              end_date: new Date(now.getTime() + SPIN_VOUCHER_VALID_DAYS * 86_400_000),
              is_active: true,
              owner_user_id: String(userId),
            }),
          );
        }
        return saved;
      });
    } catch (err: any) {
      if (err?.code === 'ER_DUP_ENTRY' || err?.driverError?.code === 'ER_DUP_ENTRY') {
        throw new ConflictException('Bạn đã hết lượt quay hôm nay. Hãy quay lại vào ngày mai!');
      }
      throw err;
    }

    return {
      prizeIndex: chosenIdx,
      prizeId: chosen.id,
      prizeLabel: chosen.label,
      voucherCode,
      record,
    };
  }
}

import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { StoreSetting } from '../entities/store-setting.entity';
import { StoreSettingsView, UpdateStoreSettingsDto } from './store-settings.dto';

const SETTINGS_ID = 'default';

function envTimeoutMinutes(): number {
  const v = Number(process.env.ORDER_PAYMENT_TIMEOUT_MINUTES);
  return Number.isFinite(v) && v > 0 ? v : 15;
}

/** Giá trị mặc định khi DB chưa có cấu hình (cũng là giá trị cũ từng viết cứng trong code). */
export function defaultStoreSettings(): StoreSettingsView {
  return {
    storeName: 'CSM Convenience Store',
    hotline: '1900 8888',
    supportEmail: 'cskh@csm.vn',
    headquarters: '123 Lê Lợi, Bến Nghé, Quận 1, TP. Hồ Chí Minh',
    openingHours: 'Mở cửa 24/7 cả năm',
    baseShippingFee: 15000,
    freeShippingThreshold: 150000,
    paymentTimeoutMinutes: envTimeoutMinutes(),
    enableCod: true,
    enableMomo: true,
    enableZalopay: true,
    enableAtm: true,
    updatedAt: null,
  };
}

/** Tính phí ship theo cấu hình: đơn đạt mốc thì miễn phí. */
export function computeShippingFee(subtotal: number, s: Pick<StoreSettingsView, 'baseShippingFee' | 'freeShippingThreshold'>): number {
  return subtotal >= s.freeShippingThreshold ? 0 : s.baseShippingFee;
}

/** Phương thức thanh toán có đang được bật không (không phân biệt hoa thường). */
export function isPaymentMethodEnabled(method: string | undefined | null, s: StoreSettingsView): boolean {
  const m = (method || 'COD').toUpperCase();
  switch (m) {
    case 'COD':
      return s.enableCod;
    case 'MOMO':
      return s.enableMomo;
    case 'ZALOPAY':
      return s.enableZalopay;
    case 'ATM':
    case 'VNPAY':
      return s.enableAtm;
    default:
      return false;
  }
}

@Injectable()
export class StoreSettingsService {
  private cache: StoreSettingsView | null = null;
  private cacheAt = 0;
  private static readonly CACHE_MS = 30_000;

  constructor(
    @InjectRepository(StoreSetting)
    private readonly repo: Repository<StoreSetting>,
  ) {}

  private toView(row: StoreSetting): StoreSettingsView {
    return {
      storeName: row.store_name,
      hotline: row.hotline,
      supportEmail: row.support_email,
      headquarters: row.headquarters,
      openingHours: row.opening_hours,
      baseShippingFee: Number(row.base_shipping_fee),
      freeShippingThreshold: Number(row.free_shipping_threshold),
      paymentTimeoutMinutes: Number(row.payment_timeout_minutes),
      enableCod: Boolean(row.enable_cod),
      enableMomo: Boolean(row.enable_momo),
      enableZalopay: Boolean(row.enable_zalopay),
      enableAtm: Boolean(row.enable_atm),
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
    };
  }

  /** Đọc cấu hình (cache 30 giây). Lỗi DB thì trả mặc định để không chặn luồng đặt hàng. */
  async get(): Promise<StoreSettingsView> {
    if (this.cache && Date.now() - this.cacheAt < StoreSettingsService.CACHE_MS) return this.cache;
    try {
      const row = await this.repo.findOne({ where: { id: SETTINGS_ID } });
      this.cache = row ? this.toView(row) : defaultStoreSettings();
      this.cacheAt = Date.now();
      return this.cache;
    } catch (err: any) {
      console.error('[OrderService] Không đọc được store_settings, dùng mặc định:', err?.message || err);
      return defaultStoreSettings();
    }
  }

  async update(dto: UpdateStoreSettingsDto, updatedBy: string | null): Promise<StoreSettingsView> {
    if (!dto.enableCod && !dto.enableMomo && !dto.enableZalopay && !dto.enableAtm) {
      throw new HttpException('Phải bật ít nhất một phương thức thanh toán', HttpStatus.BAD_REQUEST);
    }
    const row = this.repo.create({
      id: SETTINGS_ID,
      store_name: dto.storeName.trim(),
      hotline: dto.hotline.trim(),
      support_email: dto.supportEmail.trim(),
      headquarters: dto.headquarters.trim(),
      opening_hours: dto.openingHours.trim(),
      base_shipping_fee: dto.baseShippingFee,
      free_shipping_threshold: dto.freeShippingThreshold,
      payment_timeout_minutes: dto.paymentTimeoutMinutes,
      enable_cod: dto.enableCod,
      enable_momo: dto.enableMomo,
      enable_zalopay: dto.enableZalopay,
      enable_atm: dto.enableAtm,
      updated_by: updatedBy,
    });
    const saved = await this.repo.save(row);
    this.cache = this.toView(saved);
    this.cacheAt = Date.now();
    return this.cache;
  }
}

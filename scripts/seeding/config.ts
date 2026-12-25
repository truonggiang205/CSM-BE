import * as crypto from 'crypto';
import * as path from 'path';
import * as dotenv from 'dotenv';
import { DataSource } from 'typeorm';

// Auth entities
import { User } from '../../apps/auth-service/src/entities/user.entity';
import { RefreshToken } from '../../apps/auth-service/src/entities/refresh-token.entity';
import { EmailVerification } from '../../apps/auth-service/src/entities/email-verification.entity';

// Product entities
import { Category } from '../../apps/product-service/src/entities/category.entity';
import { Product } from '../../apps/product-service/src/entities/product.entity';
import { Banner } from '../../apps/product-service/src/entities/banner.entity';
import { Announcement } from '../../apps/product-service/src/entities/announcement.entity';
import { HomeLayout } from '../../apps/product-service/src/entities/home-layout.entity';
import { HomeSection } from '../../apps/product-service/src/entities/home-section.entity';
import { HomeSectionItem } from '../../apps/product-service/src/entities/home-section-item.entity';
import { WishlistItem } from '../../apps/product-service/src/entities/wishlist.entity';

// Inventory entities
import { Branch } from '../../apps/inventory-service/src/entities/branch.entity';
import { Stock } from '../../apps/inventory-service/src/entities/stock.entity';
import { StockTransaction } from '../../apps/inventory-service/src/entities/stock-transaction.entity';

// Order entities
import { CashRemittance } from '../../apps/order-service/src/entities/cash-remittance.entity';
import { Order } from '../../apps/order-service/src/entities/order.entity';
import { OrderItem } from '../../apps/order-service/src/entities/order-item.entity';
import { OrderReview } from '../../apps/order-service/src/entities/order-review.entity';
import { ProductReview } from '../../apps/order-service/src/entities/product-review.entity';
import { OutboxEvent } from '../../apps/order-service/src/entities/outbox-event.entity';
import { StoreSetting } from '../../apps/order-service/src/entities/store-setting.entity';

// Discount entities
import { Voucher } from '../../apps/discount-service/src/entities/voucher.entity';
import { VoucherUsage } from '../../apps/discount-service/src/entities/voucher-usage.entity';
import { FlashSaleCampaign } from '../../apps/discount-service/src/entities/flash-sale-campaign.entity';
import { FlashSaleItem } from '../../apps/discount-service/src/entities/flash-sale-item.entity';
import { FlashSalePurchase } from '../../apps/discount-service/src/entities/flash-sale-purchase.entity';
import { ComboPurchase } from '../../apps/discount-service/src/entities/combo-purchase.entity';
import { Combo } from '../../apps/discount-service/src/entities/combo.entity';
import { ComboItem } from '../../apps/discount-service/src/entities/combo-item.entity';
import { SpinHistory } from '../../apps/discount-service/src/entities/spin-history.entity';

// Notification entities
import { Notification } from '../../apps/notification-service/src/entities/notification.entity';
import { NewsletterSubscriber } from '../../apps/notification-service/src/entities/newsletter-subscriber.entity';

// Payment entities
import { Payment } from '../../apps/payment-service/src/entities/payment.entity';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

/**
 * Sinh UUID v5 ổn định (deterministic) từ khóa logic để đảm bảo chạy lại seed
 * nhiều lần luôn khớp cùng một ID và không bao giờ tạo dữ liệu trùng lặp.
 */
export function seedUuid(key: string): string {
  const hash = crypto.createHash('sha1').update(`csm-seed-v1:${key}`).digest();
  hash[6] = (hash[6] & 0x0f) | 0x50; // version 5
  hash[8] = (hash[8] & 0x3f) | 0x80; // variant RFC 4122
  const hex = hash.toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}

export function daysFromNow(days: number, hoursOffset = 0): Date {
  return new Date(Date.now() + days * 86_400_000 + hoursOffset * 3_600_000);
}

export function formatDateYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val) {
    throw new Error(`Thiếu biến môi trường bắt buộc: ${name}. Vui lòng kiểm tra file CSM-BE/.env`);
  }
  return val;
}

/**
 * Chặn chạy nhầm trên máy chủ thật: NODE_ENV=production hoặc database ở máy khác
 * thì phải thêm cờ --allow-production.
 */
export function assertSafeTarget(action: string): void {
  if (process.argv.includes('--allow-production')) return;
  const { hostname } = new URL(requireEnv('PRODUCT_DB_URL'));
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  if (process.env.NODE_ENV === 'production' || !isLocal) {
    throw new Error(
      `Đã dừng ${action}: NODE_ENV=${process.env.NODE_ENV || '(trống)'}, database ở ${hostname}. ` +
        'Hãy sao lưu trước, rồi thêm "-- --allow-production" nếu chắc chắn muốn chạy ở đây.',
    );
  }
}

function buildMySqlDataSource(urlEnv: string, entities: any[], migrationsGlob?: string): DataSource {
  const url = requireEnv(urlEnv);
  const hasSsl = url.includes('ssl-mode=REQUIRED');
  return new DataSource({
    type: 'mysql',
    url,
    entities,
    migrations: migrationsGlob ? [migrationsGlob] : [],
    synchronize: false,
    logging: false,
    ssl: hasSsl ? { rejectUnauthorized: false } : false,
  });
}

export interface AllDataSources {
  auth: DataSource;
  product: DataSource;
  inventory: DataSource;
  order: DataSource;
  discount: DataSource;
  notification: DataSource;
  payment: DataSource;
}

const migrationsPath = (serviceDir: string) =>
  path.resolve(__dirname, `../../apps/${serviceDir}/src/migrations/*{.ts,.js}`);

export function createAllDataSources(): AllDataSources {
  return {
    auth: buildMySqlDataSource(
      'AUTH_DB_URL',
      [User, RefreshToken, EmailVerification],
      migrationsPath('auth-service'),
    ),
    product: buildMySqlDataSource(
      'PRODUCT_DB_URL',
      [
        Category,
        Product,
        Banner,
        Announcement,
        HomeLayout,
        HomeSection,
        HomeSectionItem,
        WishlistItem,
      ],
      migrationsPath('product-service'),
    ),
    inventory: buildMySqlDataSource(
      'INVENTORY_DB_URL',
      [Branch, Stock, StockTransaction],
      migrationsPath('inventory-service'),
    ),
    order: buildMySqlDataSource(
      'ORDER_DB_URL',
      [Order, OrderItem, OrderReview, ProductReview, OutboxEvent, StoreSetting, CashRemittance],
      migrationsPath('order-service'),
    ),
    discount: buildMySqlDataSource(
      'DISCOUNT_DB_URL',
      [
        Voucher,
        VoucherUsage,
        FlashSaleCampaign,
        FlashSaleItem,
        FlashSalePurchase,
        ComboPurchase,
        Combo,
        ComboItem,
        SpinHistory,
      ],
      migrationsPath('discount-service'),
    ),
    notification: buildMySqlDataSource(
      'NOTIFICATION_DB_URL',
      [Notification, NewsletterSubscriber],
      migrationsPath('notification-service'),
    ),
    payment: buildMySqlDataSource('PAYMENT_DB_URL', [Payment], migrationsPath('payment-service')),
  };
}

/** Nguồn ảnh thực tế ổn định từ Unsplash cho sản phẩm, banner, combo, avatar và minh chứng giao hàng */
export const MEDIA = {
  avatars: {
    admin: 'https://images.unsplash.com/photo-1560250097-0b93528c311a?auto=format&fit=crop&w=256&q=80',
    manager1: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=256&q=80',
    manager2: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=256&q=80',
    staff1: 'https://images.unsplash.com/photo-1580489944761-15a19d654956?auto=format&fit=crop&w=256&q=80',
    staff2: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=256&q=80',
    customer1: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=256&q=80',
    customer2: 'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?auto=format&fit=crop&w=256&q=80',
    customer3: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=256&q=80',
  },
  banners: {
    hero1: 'https://images.unsplash.com/photo-1604719312566-8912e9227c6a?auto=format&fit=crop&w=1400&q=80',
    hero2: 'https://images.unsplash.com/photo-1556742049-0cfed4f6a45d?auto=format&fit=crop&w=1400&q=80',
    hero3: 'https://images.unsplash.com/photo-1509042239860-f550ce710b93?auto=format&fit=crop&w=1400&q=80',
    productsTop: 'https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=1400&q=80',
    cart: 'https://images.unsplash.com/photo-1583258292688-d0213dc5a3a8?auto=format&fit=crop&w=1200&q=80',
    popup: 'https://images.unsplash.com/photo-1513104890138-7c749659a591?auto=format&fit=crop&w=900&q=80',
    flashSale: 'https://images.unsplash.com/photo-1607082348824-0a96f2a4b9da?auto=format&fit=crop&w=1200&q=80',
  },
  proofs: {
    packing1: 'https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?auto=format&fit=crop&w=800&q=80',
    packing2: 'https://images.unsplash.com/photo-1566576912321-d58ddd7a6088?auto=format&fit=crop&w=800&q=80',
    delivery1: 'https://images.unsplash.com/photo-1616401784845-180882ba9ba8?auto=format&fit=crop&w=800&q=80',
    delivery2: 'https://images.unsplash.com/photo-1580674285054-bed31e145f59?auto=format&fit=crop&w=800&q=80',
  },
  combos: {
    morning: 'https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?auto=format&fit=crop&w=800&q=80',
    lunch: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80',
    snack: 'https://images.unsplash.com/photo-1621939514649-280e2ee25f60?auto=format&fit=crop&w=800&q=80',
    family: 'https://images.unsplash.com/photo-1543168256-418811576931?auto=format&fit=crop&w=800&q=80',
  },
};

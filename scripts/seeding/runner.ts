import 'reflect-metadata';
import { assertSafeTarget, createAllDataSources } from './config';
import { resolveSeedProfile } from './generators';
import { createSeedContext } from './types';
import { seedAuthModule } from './modules/01-auth.seed';
import { seedProductModule } from './modules/02-product.seed';
import { seedInventoryModule } from './modules/03-inventory.seed';
import { seedDiscountModule } from './modules/04-discount.seed';
import { seedOrderModule } from './modules/05-order.seed';
import { seedNotificationModule } from './modules/06-notification.seed';

async function runComprehensiveSeed() {
  assertSafeTarget('nạp dữ liệu demo');
  const startedAt = Date.now();
  const profile = resolveSeedProfile();

  console.log('======================================================================');
  console.log(`🚀 CSM COMPREHENSIVE DATA SEEDING | PROFILE: ${profile.name.toUpperCase()}`);
  console.log('   7 Databases | 30 Tables | Bulk-Insert Idempotent | Realistic Volume');
  console.log('======================================================================\n');

  const ds = createAllDataSources();
  const entries = Object.entries(ds) as Array<[keyof typeof ds, (typeof ds)[keyof typeof ds]]>;

  try {
    console.log('🔌 Đang kết nối và đồng bộ migration cho 7 cơ sở dữ liệu MySQL...');
    for (const [name, dataSource] of entries) {
      await dataSource.initialize();
      const ran = await dataSource.runMigrations();
      const migMsg = ran.length > 0 ? ` (+${ran.length} migration)` : ' (schema đã đồng bộ)';
      console.log(`   ✅ Đã kết nối: ${name}${migMsg}`);
    }

    const ctx = createSeedContext(ds, profile);

    console.log('\n📦 [1/6] Seeding Auth (users, refresh_tokens, email_verifications)...');
    await seedAuthModule(ctx);

    console.log('📦 [2/6] Seeding Product (categories, products, banners, announcements, home_layouts, home_sections, home_section_items, wishlist_items)...');
    await seedProductModule(ctx);

    console.log('📦 [3/6] Seeding Inventory (branches, stocks, stock_transactions)...');
    await seedInventoryModule(ctx);

    console.log('📦 [4/6] Seeding Discount (vouchers, combos, combo_items, flash_sale_campaigns, flash_sale_items, spin_history)...');
    await seedDiscountModule(ctx);

    console.log('📦 [5/6] Seeding Order + Cross-DB links (store_settings, orders, order_items, order_activities, order_reviews, outbox_events, voucher_usages, flash_sale_purchases, combo_purchases, stock_transactions, payments)...');
    await seedOrderModule(ctx);

    console.log('📦 [6/6] Seeding Notification (notifications, newsletter_subscribers)...');
    await seedNotificationModule(ctx);

    console.log('\n======================================================================');
    console.log(`📊 TỔNG KẾT SEEDING (${ctx.reports.length} BẢNG — PROFILE ${profile.name.toUpperCase()})`);
    console.log('======================================================================');
    console.table(
      ctx.reports.map((r) => ({
        Database: r.database,
        Table: r.table,
        Created: r.created,
        Skipped: r.skipped,
        TotalInDB: r.total,
      })),
    );

    const totalCreated = ctx.reports.reduce((acc, r) => acc + r.created, 0);
    const totalSkipped = ctx.reports.reduce((acc, r) => acc + r.skipped, 0);
    const totalRecords = ctx.reports.reduce((acc, r) => acc + r.total, 0);
    const elapsed = ((Date.now() - startedAt) / 1000).toFixed(2);
    console.log(
      `\n✅ Hoàn tất sau ${elapsed}s | Tổng bản ghi hiện có trong DB: ${totalRecords} | Tạo mới: ${totalCreated} | Bỏ qua (Idempotent): ${totalSkipped}`,
    );
  } catch (err) {
    console.error('\n❌ Lỗi trong quá trình seed dữ liệu:', err);
    process.exitCode = 1;
  } finally {
    for (const [, dataSource] of entries) {
      if (dataSource.isInitialized) {
        await dataSource.destroy();
      }
    }
  }
}

runComprehensiveSeed().catch((err) => {
  console.error(`❌ ${err.message}`);
  process.exit(1);
});

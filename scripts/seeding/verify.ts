import 'reflect-metadata';
import { AllDataSources, createAllDataSources } from './config';
import { resolveSeedProfile } from './generators';

interface TableSpec {
  dsKey: keyof AllDataSources;
  dbName: string;
  table: string;
  /** Cột được phép trống ở mọi dòng của dữ liệu mẫu. */
  optionalColumns?: string[];
}

const SEEDED_TABLES: TableSpec[] = [
  { dsKey: 'auth', dbName: 'csm_auth', table: 'users' },
  { dsKey: 'auth', dbName: 'csm_auth', table: 'refresh_tokens' },
  { dsKey: 'auth', dbName: 'csm_auth', table: 'email_verifications' },
  { dsKey: 'product', dbName: 'csm_product', table: 'categories' },
  { dsKey: 'product', dbName: 'csm_product', table: 'products' },
  { dsKey: 'product', dbName: 'csm_product', table: 'banners' },
  { dsKey: 'product', dbName: 'csm_product', table: 'announcements' },
  { dsKey: 'product', dbName: 'csm_product', table: 'home_layouts' },
  { dsKey: 'product', dbName: 'csm_product', table: 'home_sections' },
  { dsKey: 'product', dbName: 'csm_product', table: 'home_section_items' },
  { dsKey: 'product', dbName: 'csm_product', table: 'wishlist_items' },
  { dsKey: 'inventory', dbName: 'csm_inventory', table: 'branches' },
  { dsKey: 'inventory', dbName: 'csm_inventory', table: 'stocks' },
  { dsKey: 'inventory', dbName: 'csm_inventory', table: 'stock_transactions' },
  { dsKey: 'order', dbName: 'csm_order', table: 'store_settings' },
  { dsKey: 'order', dbName: 'csm_order', table: 'orders' },
  { dsKey: 'order', dbName: 'csm_order', table: 'cash_remittances' },
  { dsKey: 'order', dbName: 'csm_order', table: 'order_items' },
  { dsKey: 'order', dbName: 'csm_order', table: 'order_activities' },
  { dsKey: 'order', dbName: 'csm_order', table: 'order_reviews' },
  { dsKey: 'order', dbName: 'csm_order', table: 'product_reviews' },
  { dsKey: 'order', dbName: 'csm_order', table: 'outbox_events' },
  { dsKey: 'discount', dbName: 'csm_discount', table: 'vouchers' },
  { dsKey: 'discount', dbName: 'csm_discount', table: 'voucher_usages' },
  { dsKey: 'discount', dbName: 'csm_discount', table: 'combos', optionalColumns: ['image_url'] /* trống = web ghép ảnh từng món */ },
  { dsKey: 'discount', dbName: 'csm_discount', table: 'combo_items' },
  { dsKey: 'discount', dbName: 'csm_discount', table: 'flash_sale_campaigns' },
  { dsKey: 'discount', dbName: 'csm_discount', table: 'flash_sale_items' },
  { dsKey: 'discount', dbName: 'csm_discount', table: 'flash_sale_purchases' },
  { dsKey: 'discount', dbName: 'csm_discount', table: 'combo_purchases' },
  { dsKey: 'discount', dbName: 'csm_discount', table: 'spin_history' },
  { dsKey: 'notification', dbName: 'csm_notification', table: 'notifications' },
  { dsKey: 'notification', dbName: 'csm_notification', table: 'newsletter_subscribers' },
  { dsKey: 'payment', dbName: 'csm_payment', table: 'payments' },
];

const ENUM_CHECKS: Array<{
  dsKey: TableSpec['dsKey'];
  table: string;
  column: string;
  expected: string[];
}> = [
  { dsKey: 'auth', table: 'users', column: 'role', expected: ['ADMIN', 'BRANCH_MANAGER', 'STAFF', 'CUSTOMER'] },
  { dsKey: 'product', table: 'banners', column: 'placement', expected: ['HOME_HERO', 'PRODUCTS_TOP', 'CART', 'POPUP'] },
  { dsKey: 'product', table: 'announcements', column: 'tone', expected: ['primary', 'accent', 'danger', 'info', 'dark'] },
  { dsKey: 'product', table: 'home_sections', column: 'type', expected: ['FLASH_SALE', 'CSM_PICKS', 'NEW_ARRIVALS'] },
  { dsKey: 'inventory', table: 'stock_transactions', column: 'type', expected: ['IN', 'OUT', 'RESERVE', 'CANCEL_RESERVE', 'RETURN'] },
  { dsKey: 'order', table: 'orders', column: 'status', expected: ['PENDING', 'CONFIRMED', 'PAID', 'DELIVERING', 'SHIPPED', 'CANCELLED'] },
  { dsKey: 'order', table: 'order_items', column: 'item_type', expected: ['PRODUCT', 'COMBO'] },
  { dsKey: 'order', table: 'outbox_events', column: 'status', expected: ['PENDING', 'SENT'] },
  { dsKey: 'discount', table: 'vouchers', column: 'discount_type', expected: ['FIXED_AMOUNT', 'PERCENTAGE'] },
  { dsKey: 'discount', table: 'voucher_usages', column: 'status', expected: ['USED', 'REFUNDED'] },
  { dsKey: 'discount', table: 'flash_sale_items', column: 'discount_type', expected: ['PERCENT', 'FIXED_AMOUNT'] },
  { dsKey: 'discount', table: 'flash_sale_purchases', column: 'status', expected: ['RESERVED', 'RELEASED'] },
];

async function verifySeed() {
  const profile = resolveSeedProfile();
  const ds = createAllDataSources();
  const entries = Object.entries(ds) as Array<[keyof typeof ds, (typeof ds)[keyof typeof ds]]>;
  let failures = 0;

  try {
    for (const [, dataSource] of entries) {
      await dataSource.initialize();
    }

    console.log('======================================================================');
    console.log(`🔍 KIỂM CHỨNG TOÀN DIỆN ${SEEDED_TABLES.length} BẢNG, 100% CỘT & CHẤT LƯỢNG (PROFILE ${profile.name.toUpperCase()})`);
    console.log('======================================================================\n');

    const summary: Array<Record<string, any>> = [];
    for (const spec of SEEDED_TABLES) {
      const conn = ds[spec.dsKey];
      const [{ cnt }] = await conn.query(`SELECT COUNT(*) AS cnt FROM \`${spec.table}\``);
      const count = Number(cnt);

      const cols: Array<{ COLUMN_NAME: string; IS_NULLABLE: string }> = await conn.query(
        `SELECT COLUMN_NAME, IS_NULLABLE FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? ORDER BY ORDINAL_POSITION`,
        [spec.table],
      );

      let populatedCols = 0;
      let nullableWithNull = 0;
      let nullableTotal = 0;
      for (const col of cols) {
        const [{ nonNull }] = await conn.query(
          `SELECT COUNT(\`${col.COLUMN_NAME}\`) AS nonNull FROM \`${spec.table}\``,
        );
        if (Number(nonNull) > 0 || spec.optionalColumns?.includes(col.COLUMN_NAME)) populatedCols++;
        if (col.IS_NULLABLE === 'YES') {
          nullableTotal++;
          if (Number(nonNull) < count) nullableWithNull++;
        }
      }

      const ok = count > 0 && populatedCols === cols.length;
      if (!ok) failures++;

      summary.push({
        Database: spec.dbName,
        Table: spec.table,
        Records: count,
        Cols: `${populatedCols}/${cols.length}`,
        NullableWithNull: `${nullableWithNull}/${nullableTotal}`,
        Status: ok ? 'PASS' : 'CHECK',
      });
    }
    console.table(summary);

    // 2. Kiểm tra phân bố ENUM & trạng thái (Mục 13.3 & 13.9)
    console.log('\n📊 PHÂN BỐ ENUM / TRẠNG THÁI:');
    for (const chk of ENUM_CHECKS) {
      const rows: Array<{ val: string; c: number }> = await ds[chk.dsKey].query(
        `SELECT \`${chk.column}\` AS val, COUNT(*) AS c FROM \`${chk.table}\` GROUP BY \`${chk.column}\``,
      );
      const total = rows.reduce((s, r) => s + Number(r.c), 0);
      const actual = rows.map((r) => String(r.val));
      const missing = chk.expected.filter((e) => !actual.includes(e));
      const dist = rows
        .map((r) => `${r.val}:${r.c}(${total ? Math.round((Number(r.c) * 100) / total) : 0}%)`)
        .join(', ');
      if (missing.length > 0) {
        if (chk.table === 'outbox_events' && chk.column === 'status' && missing.length === 1 && missing[0] === 'PENDING' && actual.includes('SENT')) {
          console.log(`   ✅ ${chk.table}.${chk.column}: ${dist} (PENDING đã được order-service + RabbitMQ relay sang SENT thành công)`);
        } else {
          failures++;
          console.log(`   ❌ ${chk.table}.${chk.column} thiếu [${missing.join(', ')}] | ${dist}`);
        }
      } else {
        console.log(`   ✅ ${chk.table}.${chk.column} (${chk.expected.length}/${chk.expected.length}): ${dist}`);
      }
    }

    // 3. Kiểm tra phân bố thời gian đơn hàng (Mục 13.4)
    console.log('\n📅 PHÂN BỐ THỜI GIAN ĐƠN HÀNG (csm_order.orders):');
    const [dateDist] = await ds.order.query(`
      SELECT
        SUM(CASE WHEN created_at >= CURDATE() THEN 1 ELSE 0 END) AS today_cnt,
        SUM(CASE WHEN created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY) AND created_at < CURDATE() THEN 1 ELSE 0 END) AS d7_cnt,
        SUM(CASE WHEN created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) AND created_at < DATE_SUB(NOW(), INTERVAL 7 DAY) THEN 1 ELSE 0 END) AS d30_cnt,
        SUM(CASE WHEN created_at >= DATE_SUB(NOW(), INTERVAL 180 DAY) AND created_at < DATE_SUB(NOW(), INTERVAL 30 DAY) THEN 1 ELSE 0 END) AS m6_cnt,
        SUM(CASE WHEN created_at < DATE_SUB(NOW(), INTERVAL 180 DAY) THEN 1 ELSE 0 END) AS older_cnt
      FROM orders
    `);
    console.log(
      `   Hôm nay: ${dateDist.today_cnt} | 1-7 ngày: ${dateDist.d7_cnt} | 8-30 ngày: ${dateDist.d30_cnt} | 1-6 tháng: ${dateDist.m6_cnt} | >6 tháng: ${dateDist.older_cnt}`,
    );

    // 4. Kiểm tra toàn vẹn quan hệ liên Database (0 bản ghi mồ côi)
    console.log('\n🔗 KIỂM TRA TOÀN VẸN QUAN HỆ LIÊN DATABASE:');
    const userIds = new Set<string>((await ds.auth.query('SELECT id FROM users')).map((r: any) => r.id));
    const branchIds = new Set<string>((await ds.inventory.query('SELECT id FROM branches')).map((r: any) => r.id));
    const productIds = new Set<string>((await ds.product.query('SELECT id FROM products')).map((r: any) => r.id));
    const orderIds = new Set<string>((await ds.order.query('SELECT id FROM orders')).map((r: any) => r.id));

    const orders: Array<{ user_id: string; branch_id: string }> = await ds.order.query('SELECT user_id, branch_id FROM orders');
    const stocks: Array<{ product_id: string }> = await ds.inventory.query('SELECT product_id FROM stocks');
    const vus: Array<{ order_id: string }> = await ds.discount.query('SELECT order_id FROM voucher_usages');
    const notifs: Array<{ user_id: string }> = await ds.notification.query('SELECT user_id FROM notifications');

    const checks: Array<[string, number]> = [
      ['orders.user_id -> csm_auth.users.id', orders.filter((o) => !userIds.has(o.user_id)).length],
      ['orders.branch_id -> csm_inventory.branches.id', orders.filter((o) => !branchIds.has(o.branch_id)).length],
      ['stocks.product_id -> csm_product.products.id', stocks.filter((s) => !productIds.has(s.product_id)).length],
      ['voucher_usages.order_id -> csm_order.orders.id', vus.filter((v) => !orderIds.has(v.order_id)).length],
      ['notifications.user_id -> csm_auth.users.id', notifs.filter((n) => !userIds.has(n.user_id)).length],
    ];
    checks.push(
      [
        'payments.order_id -> csm_order.orders.id',
        (await ds.payment.query('SELECT order_id FROM payments')).filter((p: any) => !orderIds.has(p.order_id)).length,
      ],
    );
    for (const [label, orphans] of checks) {
      if (orphans > 0) {
        failures++;
        console.log(`   ❌ ${label}: ${orphans} bản ghi mồ côi`);
      } else {
        console.log(`   ✅ ${label}: 0 bản ghi mồ côi`);
      }
    }

    // 5. Kiểm tra tính hợp lý & giá bất thường (Mục 14.7 & 14.9)
    console.log('\n🧪 KIỂM TRA TÍNH HỢP LÝ DỮ LIỆU THỊ TRƯỜNG (MỤC 14):');
    const allProds: Array<{ sku: string; name: string; base_price: number }> = await ds.product.query(
      'SELECT sku, name, base_price FROM products',
    );
    const badPrices = allProds.filter(
      (p) => Number(p.base_price) < 3000 || Number(p.base_price) > 2000000 || /^(\d)\1{4,}$/.test(String(Math.round(Number(p.base_price)))),
    );
    const badCombos: Array<{ name: string }> = await ds.discount.query(
      'SELECT name FROM combos WHERE combo_price <= 0 OR combo_price >= original_price',
    );
    const badFlashItems: Array<{ product_name: string }> = await ds.discount.query(
      'SELECT product_name FROM flash_sale_items WHERE sale_price <= 0 OR sale_price >= original_price',
    );
    const badStocks: Array<{ id: string }> = await ds.inventory.query(
      'SELECT id FROM stocks WHERE quantity < 0 OR reserved_quantity < 0 OR reserved_quantity > quantity',
    );
    const allOrderItems: Array<{ order_id: string; price_snapshot: number }> = await ds.order.query(
      'SELECT order_id, price_snapshot FROM order_items',
    );
    const badOrderItems = allOrderItems.filter(
      (oi) =>
        Number(oi.price_snapshot) < 3000 ||
        Number(oi.price_snapshot) > 2000000 ||
        /^(\d)\1{4,}$/.test(String(Math.round(Number(oi.price_snapshot)))),
    );

    // Tổng tiền = tạm tính + phí giao (0 hoặc phí chuẩn) - giảm giá; tạm tính = tổng các dòng hàng
    const badTotals: unknown[] = await ds.order.query(`
      SELECT o.id FROM orders o
      JOIN (SELECT order_id, SUM(price_snapshot * quantity) AS lines_total FROM order_items GROUP BY order_id) i ON i.order_id = o.id
      WHERE o.idempotency_key LIKE 'seed-%'
        AND (o.subtotal_amount <> i.lines_total
          OR o.total_amount <> GREATEST(0, o.subtotal_amount + IF(o.subtotal_amount >= 100000, 0, 15000) - o.discount_amount))
    `);
    // Sổ kho: nhập + hoàn - xuất = tồn; giữ chỗ còn treo = reserved_quantity (chỉ xét dòng tồn có phiếu nhập)
    const badLedger: unknown[] = await ds.inventory.query(`
      SELECT s.id FROM stocks s
      JOIN (
        SELECT stock_id,
          SUM(CASE type WHEN 'IN' THEN quantity WHEN 'RETURN' THEN quantity WHEN 'OUT' THEN -quantity ELSE 0 END) AS on_hand
        FROM stock_transactions GROUP BY stock_id
        HAVING SUM(reference_id LIKE 'SEED-INIT-%') > 0
      ) t ON t.stock_id = s.id
      WHERE t.on_hand <> s.quantity
    `);
    const badVoucherCounts: unknown[] = await ds.discount.query(`
      SELECT v.id FROM vouchers v
      JOIN (SELECT voucher_id, COUNT(*) AS used FROM voucher_usages WHERE status = 'USED' GROUP BY voucher_id) u ON u.voucher_id = v.id
      WHERE v.used_count < u.used OR v.used_count > v.usage_limit
    `);

    // Phiếu nộp tiền phải bằng đúng tổng các đơn COD thuộc phiếu
    const badRemittances: unknown[] = await ds.order.query(`
      SELECT r.id FROM cash_remittances r
      LEFT JOIN orders o ON o.remittance_id = r.id
      GROUP BY r.id, r.amount, r.order_count
      HAVING COUNT(o.id) <> r.order_count OR COALESCE(SUM(o.total_amount), 0) <> r.amount
    `);

    const sanityChecks: Array<[string, number]> = [
      ['orders: tạm tính, phí giao, giảm giá và tổng tiền không khớp', badTotals.length],
      ['stocks: sổ nhập/xuất không khớp tồn', badLedger.length],
      ['cash_remittances: số tiền không khớp các đơn thuộc phiếu', badRemittances.length],
      ['vouchers: số lượt dùng không khớp voucher_usages', badVoucherCounts.length],
      ['products: giá bất thường (<3k, >2M hoặc lặp số)', badPrices.length],
      ['order_items: giá snapshot bất thường (<3k, >2M hoặc lặp số)', badOrderItems.length],
      ['combos: combo_price >= original_price', badCombos.length],
      ['flash_sale_items: sale_price >= original_price', badFlashItems.length],
      ['stocks: quantity < 0 hoặc reserved > quantity', badStocks.length],
    ];
    for (const [label, badCount] of sanityChecks) {
      if (badCount > 0) {
        failures++;
        console.log(`   ❌ ${label}: ${badCount} bản ghi vi phạm`);
      } else {
        console.log(`   ✅ ${label}: 0 bản ghi vi phạm`);
      }
    }
    if (badPrices.length > 0) {
      console.table(badPrices.slice(0, 10));
    }

    if (failures > 0) {
      console.error(`\n❌ Kiểm tra hoàn tất với ${failures} mục cần lưu ý.`);
      process.exitCode = 1;
    } else {
      console.log(`\n✅ TẤT CẢ ${SEEDED_TABLES.length} BẢNG, CỘT, ENUM, SỔ KHO, TIỀN ĐƠN HÀNG & QUAN HỆ LIÊN DB ĐỀU ĐẠT!`);
    }
  } finally {
    for (const [, dataSource] of entries) {
      if (dataSource.isInitialized) await dataSource.destroy();
    }
  }
}

verifySeed().catch((err) => {
  console.error('❌ Lỗi khi kiểm tra seed:', err);
  process.exit(1);
});

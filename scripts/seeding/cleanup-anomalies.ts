import 'reflect-metadata';
import { createAllDataSources } from './config';

/**
 * Dọn dẹp an toàn các bản ghi test rác (giá < 3.000đ, > 2.000.000đ hoặc số lặp bất thường như 11111)
 * và các bản ghi tồn kho mồ côi (stocks.product_id không còn tồn tại trong csm_product.products).
 */
async function cleanupAnomalies() {
  const ds = createAllDataSources();
  await ds.product.initialize();
  await ds.inventory.initialize();
  await ds.order.initialize();
  await ds.discount.initialize();
  await ds.notification.initialize();

  try {
    // 1. Tìm sản phẩm test rác giá bất thường HOẶC sản phẩm ghép chuỗi cũ (SKU-XXX-0100..0499)
    const allProds: Array<{ id: string; sku: string; name: string; base_price: number }> =
      await ds.product.query('SELECT id, sku, name, base_price FROM products');

    const badProds = allProds.filter(
      (p) =>
        Number(p.base_price) < 3000 ||
        Number(p.base_price) > 2000000 ||
        /^(\d)\1{4,}$/.test(String(Math.round(Number(p.base_price)))) ||
        /^SKU-[A-Z]{3}-\d{4}$/.test(p.sku),
    );

    if (badProds.length > 0) {
      const badIds = badProds.map((p) => p.id);
      console.log(`🧹 Tìm thấy ${badProds.length} sản phẩm rác/giả lập cũ cần dọn...`);

      const placeholders = badIds.map(() => '?').join(',');
      await ds.product.query(`DELETE FROM wishlist_items WHERE product_id IN (${placeholders})`, badIds);
      await ds.product.query(`DELETE FROM home_section_items WHERE product_id IN (${placeholders})`, badIds);
      await ds.discount.query(`DELETE FROM combo_items WHERE product_id IN (${placeholders})`, badIds);
      await ds.discount.query(`DELETE FROM flash_sale_items WHERE product_id IN (${placeholders})`, badIds);

      const relatedStocks: Array<{ id: string }> = await ds.inventory.query(
        `SELECT id FROM stocks WHERE product_id IN (${placeholders})`,
        badIds,
      );
      if (relatedStocks.length > 0) {
        const sIds = relatedStocks.map((s) => s.id);
        const sPh = sIds.map(() => '?').join(',');
        await ds.inventory.query(`DELETE FROM stock_transactions WHERE stock_id IN (${sPh})`, sIds);
        await ds.inventory.query(`DELETE FROM stocks WHERE id IN (${sPh})`, sIds);
      }

      await ds.product.query(`DELETE FROM products WHERE id IN (${placeholders})`, badIds);
      // Xóa luôn danh mục cũ không còn sản phẩm nào
      await ds.product.query(
        'DELETE FROM categories WHERE id NOT IN (SELECT DISTINCT category_id FROM products WHERE category_id IS NOT NULL)',
      );
      console.log(`✅ Đã xóa ${badProds.length} sản phẩm rác/giả lập cũ và ${relatedStocks.length} dòng tồn kho liên quan.`);
    } else {
      console.log('✅ Không có sản phẩm rác/giả lập cũ nào cần dọn.');
    }

    // 2. Dọn bản ghi tồn kho mồ côi (product_id không tồn tại trong csm_product.products)
    const validProductIds = new Set<string>(
      (await ds.product.query('SELECT id FROM products')).map((r: any) => r.id),
    );
    const allStocks: Array<{ id: string; product_id: string }> =
      await ds.inventory.query('SELECT id, product_id FROM stocks');
    const orphanStocks = allStocks.filter((s) => !validProductIds.has(s.product_id));

    if (orphanStocks.length > 0) {
      const oIds = orphanStocks.map((s) => s.id);
      const oPh = oIds.map(() => '?').join(',');
      await ds.inventory.query(`DELETE FROM stock_transactions WHERE stock_id IN (${oPh})`, oIds);
      await ds.inventory.query(`DELETE FROM stocks WHERE id IN (${oPh})`, oIds);
      console.log(`✅ Đã xóa ${orphanStocks.length} dòng tồn kho mồ côi.`);
    } else {
      console.log('✅ Không có dòng tồn kho mồ côi nào.');
    }
    // 3. Dọn các đơn hàng chứa order_items có giá bất thường (<3k, >2M hoặc số lặp như 11.111.111đ)
    const allOrderItems: Array<{ order_id: string; product_name_snapshot: string; price_snapshot: number }> =
      await ds.order.query('SELECT order_id, product_name_snapshot, price_snapshot FROM order_items');
    const badOrderIdSet = new Set<string>();
    for (const oi of allOrderItems) {
      const p = Number(oi.price_snapshot);
      if (p < 3000 || p > 2000000 || /^(\d)\1{4,}$/.test(String(Math.round(p)))) {
        badOrderIdSet.add(oi.order_id);
      }
    }
    const badOrderIds = Array.from(badOrderIdSet);
    if (badOrderIds.length > 0) {
      const oPh = badOrderIds.map(() => '?').join(',');
      await ds.notification.query(`DELETE FROM notifications WHERE order_id IN (${oPh})`, badOrderIds);
      await ds.discount.query(`DELETE FROM voucher_usages WHERE order_id IN (${oPh})`, badOrderIds);
      await ds.discount.query(`DELETE FROM flash_sale_purchases WHERE order_id IN (${oPh})`, badOrderIds);
      await ds.inventory.query(`DELETE FROM stock_transactions WHERE reference_id IN (${oPh})`, badOrderIds);
      await ds.order.query(`DELETE FROM order_reviews WHERE order_id IN (${oPh})`, badOrderIds);
      await ds.order.query(`DELETE FROM outbox_events WHERE aggregate_id IN (${oPh})`, badOrderIds);
      await ds.order.query(`DELETE FROM order_items WHERE order_id IN (${oPh})`, badOrderIds);
      await ds.order.query(`DELETE FROM orders WHERE id IN (${oPh})`, badOrderIds);
      console.log(`✅ Đã xóa ${badOrderIds.length} đơn hàng chứa sản phẩm giá bất thường (và dữ liệu liên quan).`);
    } else {
      console.log('✅ Không có đơn hàng nào chứa sản phẩm giá bất thường.');
    }
  } finally {
    if (ds.product.isInitialized) await ds.product.destroy();
    if (ds.inventory.isInitialized) await ds.inventory.destroy();
    if (ds.order.isInitialized) await ds.order.destroy();
    if (ds.discount.isInitialized) await ds.discount.destroy();
    if (ds.notification.isInitialized) await ds.notification.destroy();
  }
}

cleanupAnomalies().catch((err) => {
  console.error('❌ Lỗi khi dọn dữ liệu bất thường:', err);
  process.exit(1);
});

import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { createAllDataSources } from './config';

interface ManifestEntry {
  sku: string;
  productName: string;
  imageUrl: string | null;
  source: string;
  exactMatch: boolean;
  status: 'Verified' | 'InHouseMenu' | 'IMAGE_NOT_FOUND';
  verifiedAt: string;
}

async function verifyProductImages() {
  const manifestPath = path.resolve(__dirname, 'catalog/image-manifest.json');
  const manifest: ManifestEntry[] = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const mmPath = path.resolve(__dirname, 'catalog/mm-verified-products.json');
  if (fs.existsSync(mmPath)) {
    const mmProds: Array<{ sku: string; name: string; image_url: string; referenceSource: string; verifiedDate: string }> =
      JSON.parse(fs.readFileSync(mmPath, 'utf8'));
    for (const mp of mmProds) {
      manifest.push({
        sku: mp.sku,
        productName: mp.name,
        imageUrl: mp.image_url,
        source: mp.referenceSource,
        exactMatch: true,
        status: 'Verified',
        verifiedAt: mp.verifiedDate,
      });
    }
  }
  const manifestBySku = new Map(manifest.map((m) => [m.sku, m]));

  const ds = createAllDataSources();
  await ds.product.initialize();

  let failures = 0;

  try {
    const products: Array<{ id: string; sku: string; name: string; image_url: string | null }> =
      await ds.product.query('SELECT id, sku, name, image_url FROM products ORDER BY sku');

    console.log('======================================================================');
    console.log('🖼️  KIỂM TRA HÌNH ẢNH SẢN PHẨM TỰ ĐỘNG (MỤC 15.6 & 15.7)');
    console.log('======================================================================\n');

    const urlUsage = new Map<string, string[]>();
    const reportRows: Array<Record<string, any>> = [];

    let verifiedCount = 0;
    let inHouseCount = 0;
    let notFoundCount = 0;
    let httpOkCount = 0;
    let httpFailCount = 0;

    for (const p of products) {
      const m = manifestBySku.get(p.sku);
      const url = p.image_url?.trim() || null;

      if (!url) {
        notFoundCount++;
        reportRows.push({
          SKU: p.sku,
          Product: p.name.slice(0, 38),
          Status: 'IMAGE_NOT_FOUND',
          HTTP: '-',
          ContentType: '-',
          SizeKB: '-',
        });
        continue;
      }

      if (!urlUsage.has(url)) urlUsage.set(url, []);
      urlUsage.get(url)!.push(p.sku);

      let httpStatus = 'ERR';
      let contentType = '-';
      let sizeKb = '-';
      let isValid = false;

      try {
        const res = await fetch(url, {
          method: 'GET',
          headers: { 'User-Agent': 'CSM-ImageVerifier/1.0' },
          signal: AbortSignal.timeout(10000),
        });
        httpStatus = String(res.status);
        contentType = (res.headers.get('content-type') || '').split(';')[0];
        const buf = await res.arrayBuffer();
        sizeKb = (buf.byteLength / 1024).toFixed(1);
        isValid = res.status === 200 && contentType.startsWith('image/') && buf.byteLength > 1000;
      } catch (e: any) {
        httpStatus = 'TIMEOUT/ERR';
      }

      if (isValid) {
        httpOkCount++;
        if (m?.status === 'Verified') verifiedCount++;
        else if (m?.status === 'InHouseMenu') inHouseCount++;
      } else {
        httpFailCount++;
        failures++;
      }

      reportRows.push({
        SKU: p.sku,
        Product: p.name.slice(0, 38),
        Status: m?.status || 'UNLISTED',
        HTTP: httpStatus,
        ContentType: contentType,
        SizeKB: sizeKb,
      });
    }

    console.table(reportRows);

    // Kiểm tra trùng lặp URL giữa nhiều sản phẩm
    const duplicates = Array.from(urlUsage.entries()).filter(([, skus]) => skus.length > 1);
    if (duplicates.length > 0) {
      failures++;
      console.log('\n❌ PHÁT HIỆN ẢNH BỊ DÙNG CHUNG GIỮA NHIỀU SẢN PHẨM:');
      for (const [u, skus] of duplicates) {
        console.log(`   - ${skus.join(', ')} dùng chung: ${u}`);
      }
    } else {
      console.log('\n✅ Không có URL ảnh nào bị dùng chung giữa nhiều sản phẩm.');
    }

    console.log('\n📊 THỐNG KÊ HÌNH ẢNH SẢN PHẨM:');
    console.log(`   - Tổng sản phẩm trong DB: ${products.length}`);
    console.log(`   - Verified (bao bì thật có barcode): ${verifiedCount}`);
    console.log(`   - InHouseMenu (món nội bộ CSM): ${inHouseCount}`);
    console.log(`   - IMAGE_NOT_FOUND (để NULL, không dùng ảnh giả): ${notFoundCount}`);
    console.log(`   - Kiểm tra kỹ thuật (HTTP 200 + image/* + >1KB): ${httpOkCount} PASS / ${httpFailCount} FAIL`);

    if (failures > 0) {
      console.error(`\n❌ Kiểm tra hình ảnh có ${failures} lỗi cần xử lý.`);
      process.exitCode = 1;
    } else {
      console.log('\n✅ TẤT CẢ ẢNH ĐANG GÁN TRONG DB ĐỀU HỢP LỆ, KHÔNG LỖI TẢI, KHÔNG TRÙNG LẶP!');
    }
  } finally {
    if (ds.product.isInitialized) await ds.product.destroy();
  }
}

verifyProductImages().catch((err) => {
  console.error('❌ Lỗi khi kiểm tra hình ảnh:', err);
  process.exit(1);
});

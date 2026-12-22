import { CuratedCategory, CuratedProduct } from './catalog/products.catalog';

export interface SanityIssue {
  severity: 'ERROR' | 'WARNING';
  entity: string;
  key: string;
  message: string;
}

const REPEATED_DIGIT_PRICE_RE = /^(\d)\1{4,}$/;

/**
 * Kiểm tra tính hợp lý của catalog sản phẩm trước khi seed (Mục 14.7):
 * - Giá bán nằm trong khoảng hợp lý của ngành hàng
 * - Không có giá trị bất thường kiểu 111111, 999999 hoặc <= 0
 * - Thương hiệu, danh mục, quy cách khớp và nhất quán
 * - Không trùng SKU
 */
export function validateProductCatalog(
  categories: CuratedCategory[],
  products: CuratedProduct[],
): SanityIssue[] {
  const issues: SanityIssue[] = [];
  const catMap = new Map(categories.map((c) => [c.name, c]));
  const seenSkus = new Set<string>();

  for (const p of products) {
    if (seenSkus.has(p.sku)) {
      issues.push({ severity: 'ERROR', entity: 'Product', key: p.sku, message: `Trùng SKU: ${p.sku}` });
    }
    seenSkus.add(p.sku);

    const cat = catMap.get(p.categoryName);
    if (!cat) {
      issues.push({
        severity: 'ERROR',
        entity: 'Product',
        key: p.sku,
        message: `Danh mục "${p.categoryName}" không tồn tại trong danh sách danh mục.`,
      });
    } else {
      const [minP, maxP] = cat.priceBoundsVnd;
      if (p.base_price < minP || p.base_price > maxP) {
        issues.push({
          severity: 'ERROR',
          entity: 'Product',
          key: p.sku,
          message: `Giá ${p.base_price.toLocaleString('vi-VN')}đ nằm ngoài khoảng hợp lý [${minP.toLocaleString('vi-VN')}đ – ${maxP.toLocaleString('vi-VN')}đ] của danh mục "${cat.name}".`,
        });
      }
    }

    if (p.base_price <= 0 || REPEATED_DIGIT_PRICE_RE.test(String(Math.round(p.base_price)))) {
      issues.push({
        severity: 'ERROR',
        entity: 'Product',
        key: p.sku,
        message: `Giá bán bất thường: ${p.base_price}`,
      });
    }

    if (p.details?.brand && p.details.brand !== p.brand) {
      issues.push({
        severity: 'ERROR',
        entity: 'Product',
        key: p.sku,
        message: `Mâu thuẫn thương hiệu giữa product.brand ("${p.brand}") và details.brand ("${p.details.brand}").`,
      });
    }

    if (p.image_url && !/^https?:\/\/.+/.test(p.image_url)) {
      issues.push({
        severity: 'WARNING',
        entity: 'Product',
        key: p.sku,
        message: `URL ảnh không bắt đầu bằng http(s): ${p.image_url}`,
      });
    }
  }

  return issues;
}

/**
 * Kiểm tra tính hợp lý của khuyến mãi (Flash Sale / Combo) trước khi insert
 */
export function validateDiscountPrice(
  entity: 'Combo' | 'FlashSaleItem',
  key: string,
  originalPrice: number,
  discountedPrice: number,
  maxDiscountPct = 65,
): SanityIssue | null {
  if (originalPrice <= 0 || discountedPrice <= 0 || discountedPrice >= originalPrice) {
    return {
      severity: 'ERROR',
      entity,
      key,
      message: `Giá khuyến mãi (${discountedPrice}) phải nhỏ hơn giá gốc (${originalPrice}) và > 0.`,
    };
  }
  const pct = Math.round(((originalPrice - discountedPrice) / originalPrice) * 100);
  if (pct < 3 || pct > maxDiscountPct) {
    return {
      severity: 'WARNING',
      entity,
      key,
      message: `Tỷ lệ giảm giá (${pct}%) nằm ngoài ngưỡng hợp lý [3% – ${maxDiscountPct}%].`,
    };
  }
  return null;
}

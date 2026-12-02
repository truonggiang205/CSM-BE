import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Thông tin chi tiết hiển thị ở trang sản phẩm (tab Mô tả / Dinh dưỡng / Bảo quản).
 * Mọi trường đều không bắt buộc: trường nào bỏ trống thì trang khách không hiện mục đó.
 * Các trường dạng danh sách (thành phần, bảo quản, sử dụng, lưu ý) nhập mỗi ý một dòng.
 */
export class ProductDetailsDto {
  @IsOptional() @IsString() @MaxLength(100, { message: 'Xuất xứ tối đa 100 ký tự' })
  origin?: string;

  @IsOptional() @IsString() @MaxLength(100, { message: 'Thương hiệu tối đa 100 ký tự' })
  brand?: string;

  @IsOptional() @IsString() @MaxLength(200, { message: 'Nhà sản xuất tối đa 200 ký tự' })
  manufacturer?: string;

  @IsOptional() @IsString() @MaxLength(200, { message: 'Chứng nhận tối đa 200 ký tự' })
  certification?: string;

  @IsOptional() @IsString() @MaxLength(1000, { message: 'Thành phần tối đa 1.000 ký tự' })
  ingredients?: string;

  @IsOptional() @IsString() @MaxLength(1000, { message: 'Hướng dẫn bảo quản tối đa 1.000 ký tự' })
  storage?: string;

  @IsOptional() @IsString() @MaxLength(1000, { message: 'Hướng dẫn sử dụng tối đa 1.000 ký tự' })
  usage?: string;

  @IsOptional() @IsString() @MaxLength(1000, { message: 'Lưu ý tối đa 1.000 ký tự' })
  warnings?: string;

  @IsOptional() @IsString() @MaxLength(50, { message: 'Khẩu phần tối đa 50 ký tự' })
  servingSize?: string;

  @IsOptional() @IsString() @MaxLength(30) calories?: string;
  @IsOptional() @IsString() @MaxLength(30) protein?: string;
  @IsOptional() @IsString() @MaxLength(30) carbs?: string;
  @IsOptional() @IsString() @MaxLength(30) fat?: string;
  @IsOptional() @IsString() @MaxLength(30) sodium?: string;
  @IsOptional() @IsString() @MaxLength(30) sugar?: string;
}

export type ProductDetails = Partial<Record<keyof ProductDetailsDto, string>>;

const DETAIL_KEYS: (keyof ProductDetailsDto)[] = [
  'origin', 'brand', 'manufacturer', 'certification', 'ingredients', 'storage', 'usage', 'warnings',
  'servingSize', 'calories', 'protein', 'carbs', 'fat', 'sodium', 'sugar',
];

/** Chỉ giữ các khoá hợp lệ, cắt khoảng trắng, bỏ trường rỗng; không còn gì thì trả null. */
export function normalizeProductDetails(input: unknown): ProductDetails | null {
  if (!input || typeof input !== 'object') return null;
  const out: ProductDetails = {};
  for (const k of DETAIL_KEYS) {
    const v = (input as Record<string, unknown>)[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.trim();
  }
  return Object.keys(out).length ? out : null;
}

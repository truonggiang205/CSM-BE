import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsNotEmpty, IsNumber, IsOptional, IsString, MaxLength, Min, ValidateNested } from 'class-validator';

/** Món lẻ trong giỏ (không gồm combo), để tính voucher theo sản phẩm / nhóm sản phẩm. */
export class ValidateVoucherItemDto {
  @IsString()
  @IsNotEmpty()
  productId: string;

  /** Bỏ trống thì discount-service tự hỏi product-service */
  @IsString()
  @IsOptional()
  categoryId?: string | null;

  @IsNumber()
  @Min(0, { message: 'Thành tiền của món phải lớn hơn hoặc bằng 0' })
  amount: number;
}

class VoucherCartDto {
  @IsNumber()
  @Min(0, { message: 'Giá trị đơn hàng phải lớn hơn hoặc bằng 0' })
  orderValue: number;

  @IsString()
  @IsOptional()
  userId?: string;

  @IsNumber()
  @Min(0, { message: 'Phí vận chuyển phải lớn hơn hoặc bằng 0' })
  @IsOptional()
  shippingFee?: number;

  @IsArray()
  @ArrayMaxSize(200, { message: 'Giỏ hàng tối đa 200 dòng' })
  @ValidateNested({ each: true })
  @Type(() => ValidateVoucherItemDto)
  @IsOptional()
  items?: ValidateVoucherItemDto[];
}


export class ValidateVoucherDto extends VoucherCartDto {
  @IsString()
  @IsNotEmpty({ message: 'Mã voucher không được để trống' })
  code: string;
}

/** Kiểm tra nhiều mã cho cùng một giỏ hàng */
export class ValidateVoucherCartDto extends VoucherCartDto {
  @IsArray()
  @ArrayMaxSize(10, { message: 'Mỗi lần kiểm tra tối đa 10 mã' })
  @IsString({ each: true })
  @MaxLength(50, { each: true, message: 'Mã voucher tối đa 50 ký tự' })
  codes: string[];
}

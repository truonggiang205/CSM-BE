import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsNotEmpty, IsNumber, IsOptional, IsString, Min, ValidateNested } from 'class-validator';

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

export class ValidateVoucherDto {
  @IsString()
  @IsNotEmpty({ message: 'Mã voucher không được để trống' })
  code: string;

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

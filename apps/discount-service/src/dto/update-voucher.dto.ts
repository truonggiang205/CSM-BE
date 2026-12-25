import { IsNotEmpty, IsString, IsEnum, IsNumber, Min, Max, MaxLength, IsOptional, IsDateString, IsBoolean, IsInt } from 'class-validator';
import { DiscountType } from '../entities/voucher.entity';
import { OptionalNotNull } from './create-voucher.dto';
import { VoucherConditionsDto } from './voucher-conditions.dto';

/** Chỉnh sửa voucher: mọi trường đều không bắt buộc, chỉ gửi trường cần đổi. Giới hạn giống lúc tạo. */
export class UpdateVoucherDto extends VoucherConditionsDto {
  @OptionalNotNull()
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập mã voucher' })
  @MaxLength(50, { message: 'Mã voucher tối đa 50 ký tự' })
  code?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255, { message: 'Mô tả tối đa 255 ký tự' })
  description?: string | null;

  @OptionalNotNull()
  @IsEnum(DiscountType)
  discount_type?: DiscountType;

  @OptionalNotNull()
  @IsNumber({}, { message: 'Mức giảm phải là số' })
  @Min(1, { message: 'Mức giảm phải lớn hơn 0' })
  @Max(99_999_999, { message: 'Mức giảm không vượt quá 99.999.999đ' })
  discount_value?: number;

  @IsNumber({}, { message: 'Đơn tối thiểu phải là số' })
  @Min(0, { message: 'Đơn tối thiểu không được âm' })
  @Max(99_999_999, { message: 'Đơn tối thiểu không vượt quá 99.999.999đ' })
  @OptionalNotNull()
  min_order_value?: number;

  @IsNumber({}, { message: 'Giảm tối đa phải là số' })
  @Min(0, { message: 'Giảm tối đa không được âm' })
  @Max(99_999_999, { message: 'Giảm tối đa không vượt quá 99.999.999đ' })
  @IsOptional()
  max_discount_amount?: number | null;

  @IsInt({ message: 'Tổng lượt dùng phải là số nguyên' })
  @Min(1, { message: 'Tổng lượt dùng phải từ 1 trở lên' })
  @Max(1_000_000, { message: 'Tổng lượt dùng tối đa 1.000.000' })
  @OptionalNotNull()
  usage_limit?: number;

  @IsInt({ message: 'Lượt dùng mỗi khách phải là số nguyên' })
  @Min(1, { message: 'Lượt dùng mỗi khách phải từ 1 trở lên' })
  @Max(100, { message: 'Lượt dùng mỗi khách tối đa 100' })
  @OptionalNotNull()
  max_usage_per_user?: number;

  @OptionalNotNull()
  @IsBoolean()
  is_freeship?: boolean;

  @OptionalNotNull()
  @IsDateString()
  start_date?: string;

  @OptionalNotNull()
  @IsDateString()
  end_date?: string;
}

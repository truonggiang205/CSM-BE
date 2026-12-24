import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { VoucherScope } from '../entities/voucher.entity';

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export class VoucherScopeTargetDto {
  @IsString()
  @IsNotEmpty({ message: 'Thiếu mã sản phẩm hoặc nhóm sản phẩm' })
  @MaxLength(100)
  id: string;

  @IsString()
  @IsNotEmpty({ message: 'Thiếu tên sản phẩm hoặc nhóm sản phẩm' })
  @MaxLength(255)
  name: string;
}

/** Phạm vi sản phẩm và khung giờ trong ngày, dùng chung cho tạo và sửa voucher. */
export class VoucherConditionsDto {
  @IsEnum(VoucherScope, { message: 'Phạm vi áp dụng phải là ALL, PRODUCT hoặc CATEGORY' })
  @IsOptional()
  scope?: VoucherScope;

  @IsArray({ message: 'Danh sách áp dụng phải là mảng' })
  @ArrayMaxSize(100, { message: 'Mỗi voucher áp dụng tối đa 100 sản phẩm hoặc nhóm sản phẩm' })
  @ValidateNested({ each: true })
  @Type(() => VoucherScopeTargetDto)
  @IsOptional()
  scope_targets?: VoucherScopeTargetDto[] | null;

  /** HH:mm theo giờ Việt Nam; null = áp dụng cả ngày */
  @Matches(TIME_PATTERN, { message: 'Giờ bắt đầu trong ngày phải có dạng HH:mm' })
  @IsOptional()
  daily_start_time?: string | null;

  /** HH:mm theo giờ Việt Nam; nhỏ hơn giờ bắt đầu nghĩa là khung giờ qua đêm */
  @Matches(TIME_PATTERN, { message: 'Giờ kết thúc trong ngày phải có dạng HH:mm' })
  @IsOptional()
  daily_end_time?: string | null;
}

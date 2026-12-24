import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

/** Số đơn tối đa trong một phiếu nộp tiền */
export const MAX_ORDERS_PER_REMITTANCE = 500;

export class CashBranchQueryDto {
  @IsOptional()
  @IsString()
  branchId?: string;
}

export class RemittanceQueryDto extends CashBranchQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class CreateRemittanceDto {
  @IsString()
  @IsNotEmpty({ message: 'Thiếu chi nhánh nộp tiền' })
  branchId: string;

  @IsArray()
  @ArrayNotEmpty({ message: 'Chọn ít nhất một đơn để xác nhận nhận tiền' })
  @ArrayMaxSize(MAX_ORDERS_PER_REMITTANCE, { message: `Mỗi phiếu tối đa ${MAX_ORDERS_PER_REMITTANCE} đơn` })
  @IsString({ each: true })
  orderIds: string[];

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Ghi chú tối đa 500 ký tự' })
  note?: string;
}

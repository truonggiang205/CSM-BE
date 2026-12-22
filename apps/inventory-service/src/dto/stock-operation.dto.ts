import { IsString, IsNotEmpty, IsInt, Min, Max, ArrayNotEmpty, IsOptional, IsArray, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

/** Chặn số lượng vô lý (nhập nhầm) và tràn cột INT */
const MAX_STOCK_QUANTITY = 1_000_000;

export class AddStockDto {
  @IsString()
  @IsNotEmpty()
  branchId: string;

  @IsString()
  @IsNotEmpty()
  productId: string;

  @IsInt({ message: 'Số lượng phải là số nguyên' })
  @Min(1)
  @Max(MAX_STOCK_QUANTITY)
  quantity: number;

  @IsOptional()
  @IsString()
  referenceId?: string;
}

export class StockItemDto {
  @IsString()
  @IsNotEmpty()
  productId: string;

  @IsInt({ message: 'Số lượng phải là số nguyên' })
  @Min(1)
  @Max(MAX_STOCK_QUANTITY)
  quantity: number;
}

export class ReserveStockDto {
  @IsString()
  @IsNotEmpty()
  branchId: string;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => StockItemDto)
  items: StockItemDto[];

  @IsNotEmpty({ message: 'Thiếu referenceId (mã đơn hàng)' })
  @IsString()
  referenceId: string;
}

export class ConfirmDeductStockDto {
  @IsString()
  @IsNotEmpty()
  branchId: string;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => StockItemDto)
  items: StockItemDto[];

  @IsNotEmpty({ message: 'Thiếu referenceId (mã đơn hàng)' })
  @IsString()
  referenceId: string;
}

export class ReleaseStockDto {
  @IsString()
  @IsNotEmpty()
  branchId: string;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => StockItemDto)
  items: StockItemDto[];

  @IsNotEmpty({ message: 'Thiếu referenceId (mã đơn hàng)' })
  @IsString()
  referenceId: string;
}

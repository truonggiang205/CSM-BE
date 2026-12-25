import { ArrayMaxSize, IsNotEmpty, IsString, IsArray, ValidateNested, IsNumber, IsInt, Min, Max, IsOptional, IsEnum, Length, MaxLength, Matches } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { OrderStatus } from '../entities/order.entity';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Tối đa mỗi dòng hàng trong một đơn */
export const MAX_LINE_QUANTITY = 9999;

export class CreateOrderItemDto {
  @IsNotEmpty({ message: 'productId không được để trống' })
  @IsString()
  productId: string;

  @IsInt({ message: 'Số lượng phải là số nguyên' })
  @Min(1, { message: 'Số lượng sản phẩm tối thiểu là 1' })
  @Max(MAX_LINE_QUANTITY, { message: `Mỗi sản phẩm đặt tối đa ${MAX_LINE_QUANTITY}` })
  quantity: number;

  @IsOptional()
  @IsNumber()
  price?: number;

  @IsOptional()
  @IsString()
  productName?: string;
}

export class CreateOrderComboDto {
  @IsNotEmpty({ message: 'comboId không được để trống' })
  @IsString()
  comboId: string;

  @IsInt({ message: 'Số lượng phải là số nguyên' })
  @Min(1, { message: 'Số lượng combo tối thiểu là 1' })
  @Max(MAX_LINE_QUANTITY, { message: `Mỗi combo đặt tối đa ${MAX_LINE_QUANTITY}` })
  quantity: number;
}

export class CreateOrderDto {
  @IsNotEmpty({ message: 'branchId không được để trống' })
  @IsString()
  branchId: string;

  @IsOptional()
  @IsArray({ message: 'items phải là mảng sản phẩm' })
  @ValidateNested({ each: true })
  @Type(() => CreateOrderItemDto)
  items?: CreateOrderItemDto[];

  @IsOptional()
  @IsArray({ message: 'combos phải là mảng combo' })
  @ValidateNested({ each: true })
  @Type(() => CreateOrderComboDto)
  combos?: CreateOrderComboDto[];

  @Transform(trim)
  @IsNotEmpty({ message: 'Địa chỉ giao hàng không được để trống' })
  @IsString()
  @MaxLength(500, { message: 'Địa chỉ giao hàng tối đa 500 ký tự' })
  shippingAddress: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 100, { message: 'Tên người nhận từ 2 đến 100 ký tự' })
  recipientName?: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/[\s.-]/g, '') : value))
  @Matches(/^(0|\+84)\d{9}$/, { message: 'Số điện thoại người nhận không hợp lệ' })
  recipientPhone?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500, { message: 'Ghi chú tối đa 500 ký tự' })
  note?: string;

  @IsNotEmpty({ message: 'Phương thức thanh toán không được để trống' })
  @IsString()
  paymentMethod: string;

  @IsOptional()
  @IsString()
  voucherCode?: string;

  /** Nhiều mã cho một đơn; có trường này thì bỏ qua voucherCode */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(4, { message: 'Mỗi đơn dùng tối đa 4 mã giảm giá' })
  @IsString({ each: true })
  @MaxLength(50, { each: true, message: 'Mã giảm giá tối đa 50 ký tự' })
  voucherCodes?: string[];

  /** Tổng tiền khách đang nhìn thấy. Có gửi thì server từ chối (409) khi tổng thật đã khác. */
  @IsOptional()
  @IsNumber({}, { message: 'Tổng tiền dự kiến không hợp lệ' })
  @Min(0, { message: 'Tổng tiền dự kiến không hợp lệ' })
  expectedTotal?: number;
}

export class UpdateOrderStatusDto {
  @IsNotEmpty({ message: 'status không được để trống' })
  @IsEnum(OrderStatus, { message: 'Trạng thái đơn hàng không hợp lệ' })
  status: OrderStatus;
}

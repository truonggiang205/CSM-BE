import { IsBoolean, IsEmail, IsInt, IsNotEmpty, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

/** Dữ liệu admin gửi lên khi lưu trang Cài đặt (camelCase như FE). */
export class UpdateStoreSettingsDto {
  @IsString()
  @IsNotEmpty({ message: 'Tên chuỗi cửa hàng không được để trống' })
  @MaxLength(150, { message: 'Tên chuỗi cửa hàng tối đa 150 ký tự' })
  storeName: string;

  @IsString()
  @Matches(/^[0-9 +().-]{6,30}$/, { message: 'Số tổng đài chỉ gồm chữ số, khoảng trắng và + ( ) . -' })
  hotline: string;

  @IsEmail({}, { message: 'Email hỗ trợ không hợp lệ' })
  @MaxLength(150)
  supportEmail: string;

  @IsString()
  @IsNotEmpty({ message: 'Địa chỉ trụ sở không được để trống' })
  @MaxLength(255, { message: 'Địa chỉ trụ sở tối đa 255 ký tự' })
  headquarters: string;

  @IsString()
  @IsNotEmpty({ message: 'Khung giờ hoạt động không được để trống' })
  @MaxLength(100, { message: 'Khung giờ hoạt động tối đa 100 ký tự' })
  openingHours: string;

  @IsInt({ message: 'Phí ship phải là số nguyên' })
  @Min(0, { message: 'Phí ship không được âm' })
  @Max(1_000_000, { message: 'Phí ship tối đa 1.000.000đ' })
  baseShippingFee: number;

  @IsInt({ message: 'Mốc miễn phí ship phải là số nguyên' })
  @Min(0, { message: 'Mốc miễn phí ship không được âm' })
  @Max(100_000_000, { message: 'Mốc miễn phí ship quá lớn' })
  freeShippingThreshold: number;

  @IsInt({ message: 'Thời gian chờ thanh toán phải là số nguyên' })
  @Min(5, { message: 'Thời gian chờ thanh toán tối thiểu 5 phút' })
  @Max(1440, { message: 'Thời gian chờ thanh toán tối đa 1440 phút (1 ngày)' })
  paymentTimeoutMinutes: number;

  @IsBoolean()
  enableCod: boolean;

  @IsBoolean()
  enableMomo: boolean;

  @IsBoolean()
  enableZalopay: boolean;

  @IsBoolean()
  enableAtm: boolean;
}

export type StoreSettingsView = UpdateStoreSettingsDto & { updatedAt: string | null };

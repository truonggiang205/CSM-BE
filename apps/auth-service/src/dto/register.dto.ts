import { IsEmail, IsNotEmpty, IsString, MinLength, MaxLength, IsOptional, Matches } from 'class-validator';

export class RegisterDto {
  @IsEmail({}, { message: 'Email không hợp lệ' })
  @IsNotEmpty({ message: 'Email không được để trống' })
  email: string;

  @IsString()
  @MinLength(6, { message: 'Mật khẩu phải có ít nhất 6 ký tự' })
  // bcrypt chỉ dùng 72 byte đầu: chặn mật khẩu dài hơn để không bị "cắt đuôi" ngầm
  @MaxLength(72, { message: 'Mật khẩu tối đa 72 ký tự' })
  password: string;

  @IsOptional()
  @IsString()
  fullName?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  branch_id?: string;

  @IsOptional()
  @IsString()
  role?: string;

  /** Mã OTP 6 số gửi tới email (bắt buộc khi REGISTER_REQUIRE_EMAIL_OTP khác "false") */
  @IsOptional()
  @IsString()
  @Matches(/^\d{6}$/, { message: 'Mã xác thực email gồm 6 chữ số' })
  otp?: string;
}

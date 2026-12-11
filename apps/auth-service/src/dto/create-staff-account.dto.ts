import { IsEmail, IsIn, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/** Vai trò được phép tạo qua trang quản lý người dùng (không tạo thêm ADMIN, khách tự đăng ký) */
export const STAFF_ACCOUNT_ROLES = ['STAFF', 'BRANCH_MANAGER'] as const;

export class CreateStaffAccountDto {
  @IsEmail({}, { message: 'Email không hợp lệ' })
  @IsNotEmpty({ message: 'Email không được để trống' })
  email: string;

  @IsString()
  @MinLength(6, { message: 'Mật khẩu phải có ít nhất 6 ký tự' })
  @MaxLength(72, { message: 'Mật khẩu tối đa 72 ký tự' })
  password: string;

  @IsIn(STAFF_ACCOUNT_ROLES as unknown as string[], {
    message: 'Vai trò chỉ được là STAFF (nhân viên) hoặc BRANCH_MANAGER (quản lý chi nhánh)',
  })
  role: string;

  /** Quản lý chi nhánh bỏ trống được: hệ thống tự gán chi nhánh của họ */
  @IsOptional()
  @IsString()
  branch_id?: string;

  @IsOptional()
  @IsString()
  fullName?: string;

  @IsOptional()
  @IsString()
  phone?: string;
}

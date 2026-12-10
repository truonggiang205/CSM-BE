import { IsIn, IsOptional, IsString } from 'class-validator';

/** Vai trò có thể đổi cho một tài khoản (đưa về CUSTOMER = thu hồi quyền nhân sự) */
export const ASSIGNABLE_ROLES = ['CUSTOMER', 'STAFF', 'BRANCH_MANAGER'] as const;

export class UpdateUserRoleDto {
  @IsIn(ASSIGNABLE_ROLES as unknown as string[], {
    message: 'Vai trò chỉ được là CUSTOMER, STAFF hoặc BRANCH_MANAGER',
  })
  role: string;

  /** Bắt buộc với STAFF / BRANCH_MANAGER (quản lý chi nhánh bỏ trống: lấy chi nhánh của họ) */
  @IsOptional()
  @IsString()
  branch_id?: string;
}

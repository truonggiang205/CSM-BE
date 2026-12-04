import { IsBoolean } from 'class-validator';

export class UpdateUserLockDto {
  @IsBoolean({ message: 'Trạng thái khoá (is_locked) phải là giá trị boolean' })
  is_locked: boolean;
}

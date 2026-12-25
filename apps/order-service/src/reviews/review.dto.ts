import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

class PageQueryDto {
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

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number;
}

export class PublicReviewQueryDto extends PageQueryDto {}

export const REVIEW_TYPES = ['PRODUCT', 'ORDER'] as const;
export type ReviewType = (typeof REVIEW_TYPES)[number];

export class AdminReviewQueryDto extends PageQueryDto {
  @IsOptional()
  @IsIn(REVIEW_TYPES, { message: 'Loại đánh giá chỉ nhận PRODUCT hoặc ORDER' })
  type?: ReviewType;

  @IsOptional()
  @IsIn(['VISIBLE', 'HIDDEN', 'UNREPLIED'], { message: 'Trạng thái đánh giá không hợp lệ' })
  status?: 'VISIBLE' | 'HIDDEN' | 'UNREPLIED';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class SaveProductReviewDto {
  @IsInt({ message: 'Số sao phải là số nguyên từ 1 đến 5' })
  @Min(1, { message: 'Số sao phải từ 1 đến 5' })
  @Max(5, { message: 'Số sao phải từ 1 đến 5' })
  rating: number;

  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập nội dung đánh giá' })
  @MaxLength(1000, { message: 'Nội dung đánh giá tối đa 1000 ký tự' })
  comment: string;
}

export class ModerateReviewDto {
  @IsOptional()
  @IsBoolean({ message: 'isHidden phải là true hoặc false' })
  isHidden?: boolean;

  /** Chuỗi rỗng = xoá câu trả lời */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000, { message: 'Câu trả lời tối đa 1000 ký tự' })
  reply?: string;
}

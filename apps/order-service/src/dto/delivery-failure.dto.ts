import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export enum DeliveryFailureReason {
  UNREACHABLE = 'UNREACHABLE',
  REFUSED = 'REFUSED',
  WRONG_ADDRESS = 'WRONG_ADDRESS',
  RESCHEDULED = 'RESCHEDULED',
  OTHER = 'OTHER',
}

export const DELIVERY_FAILURE_LABEL: Record<DeliveryFailureReason, string> = {
  [DeliveryFailureReason.UNREACHABLE]: 'Không liên lạc được với khách',
  [DeliveryFailureReason.REFUSED]: 'Khách từ chối nhận hàng',
  [DeliveryFailureReason.WRONG_ADDRESS]: 'Địa chỉ sai hoặc không tìm thấy',
  [DeliveryFailureReason.RESCHEDULED]: 'Khách hẹn giao lại sau',
  [DeliveryFailureReason.OTHER]: 'Lý do khác',
};

export class DeliveryFailureDto {
  @IsEnum(DeliveryFailureReason, { message: 'Vui lòng chọn lý do giao không thành công' })
  reason: DeliveryFailureReason;

  @IsOptional()
  @IsString({ message: 'Ghi chú không hợp lệ' })
  @MaxLength(200, { message: 'Ghi chú tối đa 200 ký tự' })
  note?: string;
}

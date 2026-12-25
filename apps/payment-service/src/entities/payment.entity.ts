import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export enum PaymentStatus {
  /** Đã tạo link, chờ khách trả tiền */
  CREATED = 'CREATED',
  /** Cổng báo giao dịch không thành công */
  FAILED = 'FAILED',
  /** Cổng báo đã nhận tiền nhưng đơn hàng chưa cập nhật xong (job đối soát sẽ thử lại) */
  RECEIVED = 'RECEIVED',
  /** Đã nhận tiền và đơn đã chuyển sang PAID */
  COMPLETED = 'COMPLETED',
  /** Đã nhận tiền nhưng đơn đã huỷ hoặc đã được trả bằng giao dịch khác: phải hoàn tiền cho khách */
  REFUND_REQUIRED = 'REFUND_REQUIRED',
  /** Nhân sự đã xác nhận hoàn tiền xong */
  REFUNDED = 'REFUNDED',
}

/** Sổ giao dịch thanh toán trực tuyến: mỗi lần khách mở cổng thanh toán là một dòng */
@Entity('payments')
@Index('IDX_payments_order', ['order_id'])
@Index('IDX_payments_status', ['status'])
export class Payment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  order_id: string;

  @Column({ type: 'varchar', length: 100, default: '' })
  branch_id: string;

  /** VNPAY, MOMO hoặc SIMULATION */
  @Column({ type: 'varchar', length: 20 })
  provider: string;

  /** Mã tham chiếu gửi sang cổng (vnp_TxnRef, orderId của MoMo) */
  @Column({ type: 'varchar', length: 100, unique: true })
  txn_ref: string;

  @Column({ type: 'decimal', precision: 12, scale: 2 })
  amount: number;

  @Column({ type: 'varchar', length: 20, default: PaymentStatus.CREATED })
  status: PaymentStatus;

  /** Mã giao dịch phía cổng (vnp_TransactionNo, transId), dùng để đối soát và hoàn tiền */
  @Column({ type: 'varchar', length: 64, nullable: true })
  provider_transaction_no?: string | null;

  @Column({ type: 'varchar', length: 10, nullable: true })
  response_code?: string | null;

  /** Dữ liệu cổng gửi về, đã bỏ chữ ký */
  @Column({ type: 'json', nullable: true })
  raw_response?: Record<string, unknown> | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  note?: string | null;

  @Column({ type: 'datetime', nullable: true })
  received_at?: Date | null;

  @Column({ type: 'datetime', nullable: true })
  refunded_at?: Date | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  refunded_by?: string | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}

import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, OneToMany, Index } from 'typeorm';
import { OrderItem } from './order-item.entity';

export enum OrderStatus {
  PENDING = 'PENDING',
  CONFIRMED = 'CONFIRMED',
  PAID = 'PAID',
  DELIVERING = 'DELIVERING',
  SHIPPED = 'SHIPPED',
  CANCELLED = 'CANCELLED',
}

export interface AppliedVoucher {
  code: string;
  /** ITEM: theo mặt hàng, ORDER: toàn đơn, FREESHIP: phí giao hàng */
  kind: 'ITEM' | 'ORDER' | 'FREESHIP';
  discountAmount: number;
}

/** Phần phải trả lại khi huỷ đơn: hàng về kho, tiền, lượt voucher, suất Giờ Vàng, suất combo */
export type CompensationStep = 'STOCK' | 'REFUND' | 'VOUCHER' | 'FLASH_SALE' | 'COMBO';

@Entity('orders')
@Index(['user_id'])
@Index(['branch_id'])
@Index(['status'])
@Index(['created_at'])
@Index('IDX_orders_remittance', ['remittance_id'])
@Index('UQ_orders_user_idempotency', ['user_id', 'idempotency_key'], { unique: true })
export class Order {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  user_id: string; // Ref to auth-service

  @Column()
  branch_id: string; // Ref to branch in inventory-service

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  total_amount: number;

  @Column({ type: 'varchar', length: 50, default: 'COD' })
  payment_method: string;

  @Column({ type: 'enum', enum: OrderStatus, default: OrderStatus.PENDING })
  status: OrderStatus;

  @OneToMany(() => OrderItem, (item) => item.order, { cascade: true })
  items: OrderItem[];

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  subtotal_amount?: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
  discount_amount?: number;

  /** Các mã đã dùng, nối bằng ", " */
  @Column({ type: 'varchar', length: 255, nullable: true })
  voucher_code?: string | null;

  /** Từng mã đã dùng kèm số tiền giảm; null = không dùng mã, hoặc đơn tạo khi mỗi đơn chỉ có một mã */
  @Column({ type: 'json', nullable: true })
  applied_vouchers?: AppliedVoucher[] | null;

  // Thông tin giao hàng khách nhập lúc đặt (đơn tạo trước khi có các cột này để trống)
  @Column({ type: 'varchar', length: 100, nullable: true })
  recipient_name?: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  recipient_phone?: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  shipping_address?: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note?: string | null;

  /** Mã một lần đặt hàng do client sinh; gửi lại cùng mã thì nhận lại đơn cũ, không tạo đơn mới */
  @Column({ type: 'varchar', length: 64, nullable: true, select: false })
  idempotency_key?: string | null;

  // Mốc thời gian từng bước, để khách xem tiến trình đơn (null = chưa tới bước đó)
  @Column({ type: 'datetime', nullable: true })
  confirmed_at?: Date | null;

  @Column({ type: 'datetime', nullable: true })
  paid_at?: Date | null;

  @Column({ type: 'datetime', nullable: true })
  delivering_at?: Date | null;

  @Column({ type: 'datetime', nullable: true })
  shipped_at?: Date | null;

  @Column({ type: 'datetime', nullable: true })
  cancelled_at?: Date | null;

  // Ảnh minh chứng (đường dẫn /uploads/proof-*): đóng gói đủ hàng trước khi giao, và lúc giao xong
  @Column({ type: 'json', nullable: true })
  packing_proof_urls?: string[] | null;

  @Column({ type: 'json', nullable: true })
  delivery_proof_urls?: string[] | null;

  /** Số lần giao không thành công. Đơn quay về chờ giao nên trạng thái không cho biết đã giao hụt */
  @Column({ type: 'int', default: 0 })
  delivery_failed_count?: number;

  /** Lý do lần giao hụt gần nhất cho khách xem, xoá khi bắt đầu giao lại (ghi chú và các lần trước nằm trong order_activities) */
  @Column({ type: 'varchar', length: 255, nullable: true })
  delivery_failure_reason?: string | null;

  /** Phiếu nộp tiền COD về công ty (null = chưa nộp, hoặc đơn online tiền đã vào thẳng công ty) */
  @Column({ type: 'varchar', length: 36, nullable: true })
  remittance_id?: string | null;

  /** Các bước hoàn trả chưa xong của đơn đã huỷ, job làm nốt (rỗng = đã xong, null = đơn không phát sinh) */
  @Column({ type: 'json', nullable: true, select: false })
  pending_compensations?: CompensationStep[] | null;
}

import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { OrderStatus } from './order.entity';

export enum OrderActivityAction {
  STATUS_CHANGED = 'STATUS_CHANGED',
  PROOF_UPLOADED = 'PROOF_UPLOADED',
  DELIVERY_FAILED = 'DELIVERY_FAILED',
}

/** Nhật ký xử lý đơn: ai đổi trạng thái, ai tải ảnh minh chứng, ai báo giao không thành công. Chỉ thêm, không sửa. */
@Entity('order_activities')
@Index('IDX_order_activities_order_created', ['order_id', 'created_at'])
export class OrderActivity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  order_id: string;

  @Column({ type: 'varchar', length: 30 })
  action: OrderActivityAction;

  @Column({ type: 'varchar', length: 20, nullable: true })
  from_status?: OrderStatus | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  to_status?: OrderStatus | null;

  /** null = hệ thống (cổng thanh toán báo về, job tự huỷ đơn quá hạn) */
  @Column({ type: 'varchar', length: 100, nullable: true })
  actor_id?: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  actor_email?: string | null;

  @Column({ type: 'varchar', length: 30 })
  actor_role: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  reason?: string | null;

  /** Ảnh của lần tải lên này, giữ lại cả khi đơn được giao lại và chụp ảnh mới */
  @Column({ type: 'json', nullable: true })
  photo_urls?: string[] | null;

  @CreateDateColumn({ type: 'datetime', precision: 3, default: () => 'CURRENT_TIMESTAMP(3)' })
  created_at: Date;
}

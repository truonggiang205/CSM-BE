import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

export enum OutboxStatus {
  PENDING = 'PENDING',
  SENT = 'SENT',
}

/**
 * Transactional Outbox: sự kiện được ghi vào bảng này CÙNG transaction với thay đổi đơn hàng,
 * rồi job relay mới đẩy sang RabbitMQ. Broker có sập thì sự kiện vẫn nằm trong DB, không bị mất.
 */
@Entity('outbox_events')
@Index('IDX_outbox_events_status_created', ['status', 'created_at'])
export class OutboxEvent {
  /** Cũng là messageId gửi sang RabbitMQ -> consumer dựa vào đây để chống xử lý trùng */
  @PrimaryColumn({ type: 'varchar', length: 36 })
  id: string;

  @Column({ type: 'varchar', length: 64 })
  event_type: string;

  @Column({ type: 'varchar', length: 36, nullable: true })
  aggregate_id?: string | null;

  @Column({ type: 'json' })
  payload: Record<string, any>;

  @Column({ type: 'varchar', length: 16, default: OutboxStatus.PENDING })
  status: OutboxStatus;

  @Column({ type: 'int', default: 0 })
  attempts: number;

  @Column({ type: 'varchar', length: 500, nullable: true })
  last_error?: string | null;

  @CreateDateColumn({ type: 'datetime', precision: 3, default: () => 'CURRENT_TIMESTAMP(3)' })
  created_at: Date;

  /** Chỉ gửi từ thời điểm này trở đi (null = gửi ngay). Sự kiện tạo đơn chờ Saga đặt hàng chạy xong. */
  @Column({ type: 'datetime', precision: 3, nullable: true })
  available_at?: Date | null;

  @Column({ type: 'datetime', nullable: true })
  sent_at?: Date | null;
}

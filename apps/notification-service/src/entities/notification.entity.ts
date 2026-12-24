import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

/** Trạng thái gửi email của thông báo; NULL = thông báo này không gửi email */
export enum EmailStatus {
  PENDING = 'PENDING',
  SENT = 'SENT',
  /** Lỗi vĩnh viễn hoặc đã thử lại quá số lần */
  FAILED = 'FAILED',
  /** Không cần gửi: tài khoản demo, không còn tài khoản, thông báo quá cũ */
  SKIPPED = 'SKIPPED',
}

/** Thông báo trong ứng dụng (chuông thông báo) của từng người dùng */
@Entity('notifications')
@Index('IDX_notifications_user_created', ['user_id', 'created_at'])
@Index('IDX_notifications_user_read', ['user_id', 'is_read'])
@Index('IDX_notifications_email_queue', ['email_status', 'email_next_at'])
export class Notification {
  @PrimaryColumn({ type: 'varchar', length: 36 })
  id: string;

  /** messageId của sự kiện RabbitMQ -> UNIQUE để cùng một sự kiện gửi trùng chỉ tạo 1 thông báo */
  @Index('UQ_notifications_event_id', { unique: true })
  @Column({ type: 'varchar', length: 64, nullable: true })
  event_id?: string | null;

  @Column({ type: 'varchar', length: 64 })
  user_id: string;

  @Column({ type: 'varchar', length: 40 })
  type: string;

  @Column({ type: 'varchar', length: 150 })
  title: string;

  @Column({ type: 'varchar', length: 500 })
  message: string;

  @Column({ type: 'varchar', length: 36, nullable: true })
  order_id?: string | null;

  /** Đường dẫn trên frontend khi bấm vào thông báo, vd. /orders/<id> */
  @Column({ type: 'varchar', length: 255, nullable: true })
  link?: string | null;

  @Column({ type: 'boolean', default: false })
  is_read: boolean;

  @Column({ type: 'datetime', nullable: true })
  read_at?: Date | null;

  @CreateDateColumn({ type: 'datetime', precision: 3, default: () => 'CURRENT_TIMESTAMP(3)' })
  created_at: Date;

  // --- Gửi email (select: false để API /notifications/my không trả các cột nội bộ này cho khách) ---
  @Column({ type: 'varchar', length: 10, nullable: true, select: false })
  email_status?: EmailStatus | null;

  @Column({ type: 'int', default: 0, select: false })
  email_attempts?: number;

  /** Chỉ gửi khi đã tới thời điểm này (dùng để giãn cách các lần thử lại) */
  @Column({ type: 'datetime', precision: 3, nullable: true, select: false })
  email_next_at?: Date | null;

  @Column({ type: 'datetime', precision: 3, nullable: true, select: false })
  email_sent_at?: Date | null;

  @Column({ type: 'varchar', length: 255, nullable: true, select: false })
  email_error?: string | null;
}

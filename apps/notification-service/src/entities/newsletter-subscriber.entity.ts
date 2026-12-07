import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Email đăng ký nhận tin khuyến mãi (trước đây chỉ giữ trong RAM, khởi động lại là mất) */
@Entity('newsletter_subscribers')
export class NewsletterSubscriber {
  @PrimaryGeneratedColumn()
  id: number;

  @Index('UQ_newsletter_subscribers_email', { unique: true })
  @Column({ type: 'varchar', length: 255 })
  email: string;

  @CreateDateColumn({ type: 'datetime' })
  created_at: Date;
}

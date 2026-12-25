import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm';

@Entity('order_reviews')
@Index(['order_id'], { unique: true })
export class OrderReview {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  order_id: string;

  @Column({ type: 'varchar', length: 100 })
  user_id: string;

  @Column({ type: 'varchar', length: 150 })
  customer_name: string;

  @Column({ type: 'int', default: 5 })
  rating: number;

  @Column({ type: 'text' })
  comment: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  purchased_item?: string | null;

  @Column({ type: 'boolean', default: false })
  is_hidden: boolean;

  @Column({ type: 'text', nullable: true })
  admin_reply?: string | null;

  @Column({ type: 'datetime', nullable: true })
  replied_at?: Date | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  replied_by?: string | null;

  @CreateDateColumn()
  created_at: Date;
}

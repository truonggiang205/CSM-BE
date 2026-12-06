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

@Entity('orders')
@Index(['user_id'])
@Index(['branch_id'])
@Index(['status'])
@Index(['created_at'])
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

  @Column({ type: 'varchar', length: 50, nullable: true })
  voucher_code?: string | null;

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
}

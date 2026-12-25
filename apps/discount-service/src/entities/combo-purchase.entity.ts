import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export enum ComboPurchaseStatus {
  /** Đơn đang giữ suất, đã tính vào sold_count */
  RESERVED = 'RESERVED',
  /** Đơn bị huỷ hoặc đặt không thành công, suất đã trả lại */
  RELEASED = 'RELEASED',
}

/** Suất combo từng đơn đã giữ, để trả đúng số suất và chỉ trả một lần dù order-service gọi lại */
@Entity('combo_purchases')
@Index('UQ_combo_purchases_order_combo', ['order_id', 'combo_id'], { unique: true })
export class ComboPurchase {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 64 })
  order_id: string;

  @Column({ type: 'varchar', length: 36 })
  combo_id: string;

  @Column({ type: 'int' })
  quantity: number;

  @Column({ type: 'varchar', length: 16, default: ComboPurchaseStatus.RESERVED })
  status: ComboPurchaseStatus;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}

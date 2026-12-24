import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Phiếu nộp tiền: công ty xác nhận đã nhận tiền COD mà một chi nhánh thu của khách.
 * Các đơn thuộc phiếu trỏ về đây qua orders.remittance_id.
 */
@Entity('cash_remittances')
@Index('IDX_cash_remittances_branch_created', ['branch_id', 'created_at'])
export class CashRemittance {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 255 })
  branch_id: string;

  @Column({ type: 'decimal', precision: 14, scale: 2 })
  amount: number;

  @Column({ type: 'int' })
  order_count: number;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note?: string | null;

  /** Email (hoặc mã) admin đã xác nhận nhận tiền */
  @Column({ type: 'varchar', length: 150 })
  received_by: string;

  @CreateDateColumn()
  created_at: Date;
}

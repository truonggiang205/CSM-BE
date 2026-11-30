import { Entity, PrimaryColumn, Column, UpdateDateColumn } from 'typeorm';

/**
 * Cấu hình chung của chuỗi cửa hàng (một dòng duy nhất, id = 'default').
 * Order-service giữ bảng này vì phí giao hàng, phương thức thanh toán và
 * thời gian chờ thanh toán đều là quy tắc của luồng đặt hàng.
 */
@Entity('store_settings')
export class StoreSetting {
  @PrimaryColumn({ type: 'varchar', length: 20 })
  id: string;

  @Column({ type: 'varchar', length: 150 })
  store_name: string;

  @Column({ type: 'varchar', length: 30 })
  hotline: string;

  @Column({ type: 'varchar', length: 150 })
  support_email: string;

  @Column({ type: 'varchar', length: 255 })
  headquarters: string;

  @Column({ type: 'varchar', length: 100 })
  opening_hours: string;

  @Column({ type: 'int' })
  base_shipping_fee: number;

  @Column({ type: 'int' })
  free_shipping_threshold: number;

  @Column({ type: 'int' })
  payment_timeout_minutes: number;

  @Column({ type: 'boolean', default: true })
  enable_cod: boolean;

  @Column({ type: 'boolean', default: true })
  enable_momo: boolean;

  @Column({ type: 'boolean', default: true })
  enable_zalopay: boolean;

  @Column({ type: 'boolean', default: true })
  enable_atm: boolean;

  @UpdateDateColumn()
  updated_at: Date;

  @Column({ type: 'varchar', length: 100, nullable: true })
  updated_by: string | null;
}

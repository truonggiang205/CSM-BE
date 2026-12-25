import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** Đánh giá của khách cho từng sản phẩm đã nhận. Mỗi khách một đánh giá cho mỗi sản phẩm, sửa lại được. */
@Entity('product_reviews')
@Index('UQ_product_reviews_user_product', ['user_id', 'product_id'], { unique: true })
@Index('IDX_product_reviews_product', ['product_id', 'is_hidden', 'created_at'])
export class ProductReview {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  product_id: string;

  @Column({ type: 'varchar', length: 255 })
  product_name: string;

  @Column({ type: 'varchar', length: 100 })
  user_id: string;

  /** Đơn đã giao chứng minh khách có mua sản phẩm */
  @Column({ type: 'varchar', length: 100 })
  order_id: string;

  @Column({ type: 'varchar', length: 150 })
  customer_name: string;

  @Column({ type: 'int' })
  rating: number;

  @Column({ type: 'text' })
  comment: string;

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

  @UpdateDateColumn()
  updated_at: Date;
}

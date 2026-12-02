import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, ManyToOne, JoinColumn, Index } from 'typeorm';
import { Category } from './category.entity';

@Entity('products')
@Index(['name'])
@Index(['base_price'])
@Index(['created_at'])
export class Product {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true })
  sku: string;

  @Column()
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  @Column({ type: 'decimal', precision: 10, scale: 2 })
  base_price: number;

  @Column({ nullable: true })
  image_url: string;

  @Column({ type: 'boolean', default: false })
  is_featured?: boolean;

  /** Đang bán (true) / Tạm ngưng (false). Sản phẩm tạm ngưng không hiện ở cửa hàng và không đặt được. */
  @Column({ type: 'boolean', default: true })
  is_active: boolean;

  @Column({ type: 'varchar', length: 500, nullable: true })
  curator_note?: string | null;

  /** Thông tin chi tiết cho trang sản phẩm (xuất xứ, thành phần, dinh dưỡng, bảo quản...). */
  @Column({ type: 'json', nullable: true })
  details?: Record<string, string> | null;

  @ManyToOne(() => Category, (category) => category.products)
  @JoinColumn({ name: 'category_id' })
  category: Category;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}

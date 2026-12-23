import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

export enum DiscountType {
  FIXED_AMOUNT = 'FIXED_AMOUNT', // Giảm tiền trực tiếp (VD: giảm 20.000₫)
  PERCENTAGE = 'PERCENTAGE',     // Giảm theo % (VD: giảm 10%)
}

/** Phạm vi áp dụng của voucher */
export enum VoucherScope {
  ALL = 'ALL',           // Toàn đơn hàng
  PRODUCT = 'PRODUCT',   // Chỉ các sản phẩm được chọn
  CATEGORY = 'CATEGORY', // Chỉ các nhóm sản phẩm (danh mục) được chọn
}

export interface VoucherScopeTarget {
  id: string;
  name: string; // Tên lúc tạo voucher, chỉ để hiển thị
}

@Entity('vouchers')
@Index(['is_active', 'start_date', 'end_date'])
export class Voucher {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true, length: 50 })
  code: string; // VD: CSM20K, WELCOME

  @Column({ length: 255, nullable: true })
  description: string;

  @Column({ type: 'enum', enum: DiscountType, default: DiscountType.FIXED_AMOUNT })
  discount_type: DiscountType;

  @Column({ type: 'decimal', precision: 10, scale: 2 })
  discount_value: number; // 20000 nếu là FIXED_AMOUNT, hoặc 10 (tức 10%) nếu là PERCENTAGE

  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
  min_order_value: number; // Đơn tối thiểu để áp dụng

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  max_discount_amount: number; // Mức giảm tối đa (khi dùng theo %)

  @Column({ type: 'int', default: 100 })
  usage_limit: number; // Lượt dùng tối đa

  @Column({ type: 'int', default: 1 })
  max_usage_per_user: number; // Giới hạn lượt dùng trên từng tài khoản (mặc định: 1)

  @Column({ type: 'int', default: 0 })
  used_count: number; // Số lượt đã dùng

  @Column({ type: 'datetime' })
  start_date: Date;

  @Column({ type: 'datetime' })
  end_date: Date;

  @Column({ default: false })
  is_freeship: boolean; // Đánh dấu mã giảm giá vận chuyển (Freeship)

  @Column({ default: true })
  is_active: boolean;

  /** Mã trúng thưởng Vòng Quay chỉ chủ nhân dùng được; null = mã dùng chung */
  @Index()
  @Column({ type: 'varchar', length: 100, nullable: true })
  owner_user_id?: string | null;

  @Column({ type: 'varchar', length: 20, default: VoucherScope.ALL })
  scope?: VoucherScope;

  /** Sản phẩm hoặc nhóm sản phẩm được áp dụng (theo scope); null khi scope = ALL */
  @Column({ type: 'json', nullable: true })
  scope_targets?: VoucherScopeTarget[] | null;

  /** Khung giờ áp dụng mỗi ngày (HH:mm, giờ Việt Nam); null = cả ngày */
  @Column({ type: 'varchar', length: 5, nullable: true })
  daily_start_time?: string | null;

  @Column({ type: 'varchar', length: 5, nullable: true })
  daily_end_time?: string | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
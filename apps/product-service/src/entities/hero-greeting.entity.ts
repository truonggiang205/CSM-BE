import { Entity, PrimaryGeneratedColumn, Column, UpdateDateColumn, Index } from 'typeorm';

/** 4 khung giờ của banner chào đầu trang chủ: 6-10h, 10-14h, 14-18h, 18-6h. */
export const GREETING_SLOT_KEYS = ['MORNING', 'NOON', 'AFTERNOON', 'NIGHT'] as const;
export type GreetingSlotKey = (typeof GREETING_SLOT_KEYS)[number];

/** Số thẻ sản phẩm quanh vòng tròn trên banner chào. */
export const GREETING_MAX_ITEMS = 4;

export interface GreetingItem {
  product_id: string;
  tag: string | null;
}

/** Trường null / danh sách rỗng nghĩa là dùng nội dung mặc định của khung giờ đó. */
export interface GreetingSlot {
  key: GreetingSlotKey;
  badge: string | null;
  title: string | null;
  subtitle: string | null;
  cta_text: string | null;
  cta_link: string | null;
  items: GreetingItem[];
}

/** Banner chào theo khung giờ của một phạm vi (branch_id = NULL là toàn chuỗi). */
@Entity('hero_greetings')
@Index(['branch_id'])
export class HeroGreeting {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36, nullable: true })
  branch_id: string | null;

  @Column({ type: 'simple-json' })
  slots: GreetingSlot[];

  @Column({ type: 'varchar', length: 36, nullable: true })
  updated_by: string | null;

  @UpdateDateColumn()
  updated_at: Date;
}

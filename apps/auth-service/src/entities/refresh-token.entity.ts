import { Entity, PrimaryColumn, Column, CreateDateColumn, Index, ManyToOne, JoinColumn } from 'typeorm';
import { User } from './user.entity';

/**
 * Phiên đăng nhập (mỗi refresh token một dòng, id = claim `jti`).
 * Cho phép thu hồi refresh token khi đăng xuất, đổi mật khẩu hoặc đặt lại mật khẩu.
 */
@Entity('refresh_tokens')
export class RefreshToken {
  @PrimaryColumn({ type: 'varchar', length: 36 })
  id: string;

  @Index('IDX_refresh_tokens_user_id')
  @Column({ type: 'varchar', length: 36 })
  user_id: string;

  // Khoá ngoại do migration 007 tạo (có dọn phiên mồ côi và đồng bộ collation trước), không để synchronize tự tạo
  @ManyToOne(() => User, { onDelete: 'CASCADE', createForeignKeyConstraints: false })
  @JoinColumn({ name: 'user_id' })
  user?: User;

  @Column({ type: 'datetime' })
  expires_at: Date;

  @Column({ type: 'datetime', nullable: true })
  revoked_at: Date | null;

  @CreateDateColumn()
  created_at: Date;
}

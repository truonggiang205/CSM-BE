import { Entity, PrimaryColumn, Column, CreateDateColumn, Index } from 'typeorm';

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

  @Column({ type: 'datetime' })
  expires_at: Date;

  @Column({ type: 'datetime', nullable: true })
  revoked_at: Date | null;

  @CreateDateColumn()
  created_at: Date;
}

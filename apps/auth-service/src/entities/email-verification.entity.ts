import { Entity, PrimaryColumn, Column, CreateDateColumn } from 'typeorm';

/** Mã OTP xác thực email khi đăng ký (mỗi email một dòng, xoá sau khi đăng ký thành công) */
@Entity('email_verifications')
export class EmailVerification {
  @PrimaryColumn({ type: 'varchar', length: 255 })
  email: string;

  /** Bản băm bcrypt của mã 6 số */
  @Column({ type: 'varchar', length: 255 })
  code_hash: string;

  @Column({ type: 'datetime' })
  expires_at: Date;

  @Column({ type: 'datetime' })
  sent_at: Date;

  @Column({ type: 'int', default: 0 })
  attempts: number;

  @CreateDateColumn()
  created_at: Date;
}

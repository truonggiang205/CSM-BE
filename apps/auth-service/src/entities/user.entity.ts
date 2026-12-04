import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn } from 'typeorm';

export enum UserRole {
  CUSTOMER = 'CUSTOMER',
  STAFF = 'STAFF',
  BRANCH_MANAGER = 'BRANCH_MANAGER',
  ADMIN = 'ADMIN',
}

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true })
  email: string;

  @Column()
  password_hash: string;

  @Column({ type: 'enum', enum: UserRole, default: UserRole.CUSTOMER })
  role: UserRole;

  @Column({ nullable: true })
  branch_id: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  full_name: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  phone: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  avatar_url: string | null;

  /** Tài khoản bị quản trị viên khoá thủ công */
  @Column({ type: 'boolean', default: false })
  is_locked: boolean;

  /** Số lần đăng nhập sai liên tiếp (đặt lại khi đăng nhập đúng) */
  @Column({ type: 'int', default: 0 })
  failed_login_attempts: number;

  /** Tạm khoá đăng nhập tới thời điểm này sau khi sai quá nhiều lần */
  @Column({ type: 'datetime', nullable: true })
  locked_until: Date | null;

  /** Mã OTP đặt lại mật khẩu (chỉ lưu bản băm bcrypt) */
  @Column({ type: 'varchar', length: 255, nullable: true })
  reset_code_hash: string | null;

  @Column({ type: 'datetime', nullable: true })
  reset_code_expires_at: Date | null;

  @Column({ type: 'datetime', nullable: true })
  reset_code_sent_at: Date | null;

  /** Số lần nhập sai mã OTP của mã hiện tại */
  @Column({ type: 'int', default: 0 })
  reset_code_attempts: number;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}

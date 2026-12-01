import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * - Bảng refresh_tokens: lưu phiên đăng nhập để thu hồi khi đăng xuất / đổi mật khẩu.
 * - Cột chống dò mật khẩu (failed_login_attempts, locked_until).
 * - Cột OTP quên mật khẩu (reset_code_*).
 * An toàn khi chạy lại (seed dùng synchronize có thể đã tạo trước một phần).
 */
export class AuthSessionsAndPasswordReset1710000000004 implements MigrationInterface {
  name = 'AuthSessionsAndPasswordReset1710000000004';

  private readonly userColumns: Array<[string, string]> = [
    ['failed_login_attempts', 'int NOT NULL DEFAULT 0'],
    ['locked_until', 'datetime NULL'],
    ['reset_code_hash', 'varchar(255) NULL'],
    ['reset_code_expires_at', 'datetime NULL'],
    ['reset_code_sent_at', 'datetime NULL'],
    ['reset_code_attempts', 'int NOT NULL DEFAULT 0'],
  ];

  private async hasColumn(queryRunner: QueryRunner, column: string): Promise<boolean> {
    const rows = await queryRunner.query(
      `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = ?`,
      [column],
    );
    return Number(rows?.[0]?.cnt ?? 0) > 0;
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const [name, def] of this.userColumns) {
      if (!(await this.hasColumn(queryRunner, name))) {
        await queryRunner.query(`ALTER TABLE \`users\` ADD \`${name}\` ${def}`);
      }
    }
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`refresh_tokens\` (
        \`id\` varchar(36) NOT NULL,
        \`user_id\` varchar(36) NOT NULL,
        \`expires_at\` datetime NOT NULL,
        \`revoked_at\` datetime NULL,
        \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`),
        INDEX \`IDX_refresh_tokens_user_id\` (\`user_id\`)
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS \`refresh_tokens\``);
    for (const [name] of [...this.userColumns].reverse()) {
      if (await this.hasColumn(queryRunner, name)) {
        await queryRunner.query(`ALTER TABLE \`users\` DROP COLUMN \`${name}\``);
      }
    }
  }
}

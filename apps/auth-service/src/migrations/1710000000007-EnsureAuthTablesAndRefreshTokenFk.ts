import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Đảm bảo bảng refresh_tokens và email_verifications tồn tại, refresh_tokens cùng collation
 * với bảng users, và bổ sung khoá ngoại
 * refresh_tokens.user_id -> users.id (ON DELETE CASCADE).
 * An toàn khi chạy lại trên schema đã có sẵn dữ liệu.
 */
export class EnsureAuthTablesAndRefreshTokenFk1710000000007 implements MigrationInterface {
  name = 'EnsureAuthTablesAndRefreshTokenFk1710000000007';

  private async hasForeignKey(queryRunner: QueryRunner, constraintName: string): Promise<boolean> {
    const rows = await queryRunner.query(
      `SELECT COUNT(*) AS cnt
       FROM information_schema.TABLE_CONSTRAINTS
       WHERE CONSTRAINT_SCHEMA = DATABASE()
         AND TABLE_NAME = 'refresh_tokens'
         AND CONSTRAINT_TYPE = 'FOREIGN KEY'
         AND CONSTRAINT_NAME = ?`,
      [constraintName],
    );
    return Number(rows?.[0]?.cnt ?? 0) > 0;
  }

  private async columnCollation(queryRunner: QueryRunner, table: string, column: string): Promise<string | null> {
    const rows = await queryRunner.query(
      `SELECT COLLATION_NAME AS collation FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [table, column],
    );
    return rows?.[0]?.collation ?? null;
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`refresh_tokens\` (
        \`id\` varchar(36) NOT NULL,
        \`user_id\` varchar(36) NOT NULL,
        \`expires_at\` datetime NOT NULL,
        \`revoked_at\` datetime NULL,
        \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`),
        INDEX \`IDX_refresh_tokens_user_id\` (\`user_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`email_verifications\` (
        \`email\` varchar(255) NOT NULL,
        \`code_hash\` varchar(255) NOT NULL,
        \`expires_at\` datetime NOT NULL,
        \`sent_at\` datetime NOT NULL,
        \`attempts\` int NOT NULL DEFAULT 0,
        \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`email\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // Khoá ngoại đòi hai cột cùng collation. Bảng users có thể do migration hoặc synchronize tạo,
    // nên lấy theo collation thật của users.id thay vì ghi cứng.
    const usersCollation = await this.columnCollation(queryRunner, 'users', 'id');
    const tokensCollation = await this.columnCollation(queryRunner, 'refresh_tokens', 'user_id');
    if (usersCollation && usersCollation !== tokensCollation) {
      const charset = usersCollation.split('_')[0];
      await queryRunner.query(
        `ALTER TABLE \`refresh_tokens\` CONVERT TO CHARACTER SET ${charset} COLLATE ${usersCollation}`,
      );
    }

    if (!(await this.hasForeignKey(queryRunner, 'FK_refresh_tokens_user_id'))) {
      // Xoá bản ghi refresh_tokens mồ côi (nếu có) để tránh lỗi ràng buộc khoá ngoại
      await queryRunner.query(`
        DELETE rt FROM \`refresh_tokens\` rt
        LEFT JOIN \`users\` u ON u.\`id\` = rt.\`user_id\`
        WHERE u.\`id\` IS NULL
      `);

      await queryRunner.query(`
        ALTER TABLE \`refresh_tokens\`
        ADD CONSTRAINT \`FK_refresh_tokens_user_id\`
        FOREIGN KEY (\`user_id\`) REFERENCES \`users\`(\`id\`)
        ON DELETE CASCADE ON UPDATE CASCADE
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await this.hasForeignKey(queryRunner, 'FK_refresh_tokens_user_id')) {
      await queryRunner.query(
        `ALTER TABLE \`refresh_tokens\` DROP FOREIGN KEY \`FK_refresh_tokens_user_id\``,
      );
    }
  }
}

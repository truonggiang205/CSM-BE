import { MigrationInterface, QueryRunner } from 'typeorm';

/** Bảng mã OTP xác thực email khi đăng ký (an toàn khi chạy lại). */
export class CreateEmailVerifications1710000000005 implements MigrationInterface {
  name = 'CreateEmailVerifications1710000000005';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`email_verifications\` (
        \`email\` varchar(255) NOT NULL,
        \`code_hash\` varchar(255) NOT NULL,
        \`expires_at\` datetime NOT NULL,
        \`sent_at\` datetime NOT NULL,
        \`attempts\` int NOT NULL DEFAULT 0,
        \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`email\`)
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS \`email_verifications\``);
  }
}

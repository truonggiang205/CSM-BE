import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Trạng thái gửi email của từng thông báo. Lưu ngay trên dòng thông báo để "tạo thông báo" và "xếp hàng gửi email"
 * là một lệnh INSERT duy nhất. Thông báo có sẵn để email_status = NULL (không gửi email bù).
 */
export class AddNotificationEmailDelivery1710000000002 implements MigrationInterface {
  name = 'AddNotificationEmailDelivery1710000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`notifications\`
        ADD COLUMN \`email_status\` varchar(10) NULL,
        ADD COLUMN \`email_attempts\` int NOT NULL DEFAULT 0,
        ADD COLUMN \`email_next_at\` datetime(3) NULL,
        ADD COLUMN \`email_sent_at\` datetime(3) NULL,
        ADD COLUMN \`email_error\` varchar(255) NULL,
        ADD INDEX \`IDX_notifications_email_queue\` (\`email_status\`, \`email_next_at\`)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`notifications\`
        DROP INDEX \`IDX_notifications_email_queue\`,
        DROP COLUMN \`email_error\`,
        DROP COLUMN \`email_sent_at\`,
        DROP COLUMN \`email_next_at\`,
        DROP COLUMN \`email_attempts\`,
        DROP COLUMN \`email_status\`
    `);
  }
}

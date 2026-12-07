import { MigrationInterface, QueryRunner } from 'typeorm';

/** Bảng thông báo trong ứng dụng + danh sách email đăng ký nhận tin (database csm_notification) */
export class CreateNotificationTables1710000000001 implements MigrationInterface {
  name = 'CreateNotificationTables1710000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`notifications\` (
        \`id\` varchar(36) NOT NULL,
        \`event_id\` varchar(64) NULL,
        \`user_id\` varchar(64) NOT NULL,
        \`type\` varchar(40) NOT NULL,
        \`title\` varchar(150) NOT NULL,
        \`message\` varchar(500) NOT NULL,
        \`order_id\` varchar(36) NULL,
        \`link\` varchar(255) NULL,
        \`is_read\` tinyint(1) NOT NULL DEFAULT 0,
        \`read_at\` datetime NULL,
        \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        UNIQUE INDEX \`UQ_notifications_event_id\` (\`event_id\`),
        INDEX \`IDX_notifications_user_created\` (\`user_id\`, \`created_at\`),
        INDEX \`IDX_notifications_user_read\` (\`user_id\`, \`is_read\`),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`newsletter_subscribers\` (
        \`id\` int NOT NULL AUTO_INCREMENT,
        \`email\` varchar(255) NOT NULL,
        \`created_at\` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE INDEX \`UQ_newsletter_subscribers_email\` (\`email\`),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS `newsletter_subscribers`');
    await queryRunner.query('DROP TABLE IF EXISTS `notifications`');
  }
}

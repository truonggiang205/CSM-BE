import { MigrationInterface, QueryRunner } from 'typeorm';

/** Nhật ký xử lý đơn (ai làm bước nào) và thông tin lần giao không thành công gần nhất. */
export class CreateOrderActivities1710000000040 implements MigrationInterface {
  name = 'CreateOrderActivities1710000000040';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`order_activities\` (
        \`id\` varchar(36) NOT NULL,
        \`order_id\` varchar(36) NOT NULL,
        \`action\` varchar(30) NOT NULL,
        \`from_status\` varchar(20) NULL,
        \`to_status\` varchar(20) NULL,
        \`actor_id\` varchar(100) NULL,
        \`actor_email\` varchar(255) NULL,
        \`actor_role\` varchar(30) NOT NULL,
        \`reason\` varchar(255) NULL,
        \`photo_urls\` json NULL,
        \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        INDEX \`IDX_order_activities_order_created\` (\`order_id\`, \`created_at\`),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB
    `);
    if (!(await queryRunner.hasColumn('orders', 'delivery_failed_count'))) {
      await queryRunner.query('ALTER TABLE `orders` ADD `delivery_failed_count` int NOT NULL DEFAULT 0');
    }
    if (!(await queryRunner.hasColumn('orders', 'delivery_failure_reason'))) {
      await queryRunner.query('ALTER TABLE `orders` ADD `delivery_failure_reason` varchar(255) NULL');
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `orders` DROP COLUMN `delivery_failure_reason`');
    await queryRunner.query('ALTER TABLE `orders` DROP COLUMN `delivery_failed_count`');
    await queryRunner.query('DROP TABLE IF EXISTS `order_activities`');
  }
}

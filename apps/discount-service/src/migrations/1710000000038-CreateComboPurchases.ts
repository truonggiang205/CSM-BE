import { MigrationInterface, QueryRunner } from 'typeorm';

/** Suất combo theo từng đơn. Đơn đặt trước đây chưa có dòng nào, dòng RELEASED được tạo khi đơn đó bị huỷ. */
export class CreateComboPurchases1710000000038 implements MigrationInterface {
  name = 'CreateComboPurchases1710000000038';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`combo_purchases\` (
        \`id\` varchar(36) NOT NULL,
        \`order_id\` varchar(64) NOT NULL,
        \`combo_id\` varchar(36) NOT NULL,
        \`quantity\` int NOT NULL,
        \`status\` varchar(16) NOT NULL DEFAULT 'RESERVED',
        \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`),
        UNIQUE INDEX \`UQ_combo_purchases_order_combo\` (\`order_id\`, \`combo_id\`)
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS `combo_purchases`');
  }
}

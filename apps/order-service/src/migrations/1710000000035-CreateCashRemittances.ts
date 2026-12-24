import { MigrationInterface, QueryRunner, TableIndex } from 'typeorm';

/**
 * Tiền COD chi nhánh thu phải nộp về công ty: bảng phiếu nộp tiền và cột orders.remittance_id
 * (null = tiền của đơn vẫn đang ở chi nhánh). Kiểm tra trước khi thêm để chạy an toàn trên DB đã synchronize.
 */
export class CreateCashRemittances1710000000035 implements MigrationInterface {
  name = 'CreateCashRemittances1710000000035';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`cash_remittances\` (
        \`id\` varchar(36) NOT NULL,
        \`branch_id\` varchar(255) NOT NULL,
        \`amount\` decimal(14,2) NOT NULL,
        \`order_count\` int NOT NULL,
        \`note\` varchar(500) NULL,
        \`received_by\` varchar(150) NOT NULL,
        \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        INDEX \`IDX_cash_remittances_branch_created\` (\`branch_id\`, \`created_at\`),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB
    `);
    if (!(await queryRunner.hasColumn('orders', 'remittance_id'))) {
      await queryRunner.query('ALTER TABLE `orders` ADD COLUMN `remittance_id` varchar(36) NULL DEFAULT NULL');
    }
    const orders = await queryRunner.getTable('orders');
    if (!orders?.indices.some((i) => i.name === 'IDX_orders_remittance')) {
      await queryRunner.createIndex('orders', new TableIndex({ name: 'IDX_orders_remittance', columnNames: ['remittance_id'] }));
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasColumn('orders', 'remittance_id')) {
      await queryRunner.query('ALTER TABLE `orders` DROP COLUMN `remittance_id`');
    }
    await queryRunner.query('DROP TABLE IF EXISTS `cash_remittances`');
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddDiscountColumnsToOrders1710000000007 implements MigrationInterface {
  name = 'AddDiscountColumnsToOrders1710000000007';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasColumn('orders', 'subtotal_amount'))) {
      await queryRunner.query(`ALTER TABLE \`orders\` ADD COLUMN \`subtotal_amount\` decimal(12,2) NOT NULL DEFAULT 0`);
    }
    if (!(await queryRunner.hasColumn('orders', 'discount_amount'))) {
      await queryRunner.query(`ALTER TABLE \`orders\` ADD COLUMN \`discount_amount\` decimal(10,2) NOT NULL DEFAULT 0`);
    }
    if (!(await queryRunner.hasColumn('orders', 'voucher_code'))) {
      await queryRunner.query(`ALTER TABLE \`orders\` ADD COLUMN \`voucher_code\` varchar(50) NULL DEFAULT NULL`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const col of ['voucher_code', 'discount_amount', 'subtotal_amount']) {
      if (await queryRunner.hasColumn('orders', col)) {
        await queryRunner.query(`ALTER TABLE \`orders\` DROP COLUMN \`${col}\``);
      }
    }
  }
}

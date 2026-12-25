import { MigrationInterface, QueryRunner } from 'typeorm';

/** Một đơn dùng được nhiều voucher: lưu từng mã kèm số tiền giảm, nới voucher_code để chứa nhiều mã */
export class AddAppliedVouchersToOrders1710000000037 implements MigrationInterface {
  name = 'AddAppliedVouchersToOrders1710000000037';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `orders` MODIFY COLUMN `voucher_code` varchar(255) NULL DEFAULT NULL');
    if (!(await queryRunner.hasColumn('orders', 'applied_vouchers'))) {
      await queryRunner.query('ALTER TABLE `orders` ADD COLUMN `applied_vouchers` json NULL');
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasColumn('orders', 'applied_vouchers')) {
      await queryRunner.query('ALTER TABLE `orders` DROP COLUMN `applied_vouchers`');
    }
    await queryRunner.query('ALTER TABLE `orders` MODIFY COLUMN `voucher_code` varchar(50) NULL DEFAULT NULL');
  }
}

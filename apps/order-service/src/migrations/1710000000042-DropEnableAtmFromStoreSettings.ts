import { MigrationInterface, QueryRunner } from 'typeorm';

/** Bỏ phương thức Thẻ ATM / VNPay: khách trả bằng thẻ ngay trên trang MoMo */
export class DropEnableAtmFromStoreSettings1710000000042 implements MigrationInterface {
  name = 'DropEnableAtmFromStoreSettings1710000000042';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasColumn('store_settings', 'enable_atm')) {
      await queryRunner.query('ALTER TABLE `store_settings` DROP COLUMN `enable_atm`');
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `store_settings` ADD `enable_atm` tinyint NOT NULL DEFAULT 1');
  }
}

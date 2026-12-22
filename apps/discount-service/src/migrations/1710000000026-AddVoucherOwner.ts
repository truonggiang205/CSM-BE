import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Mã trúng thưởng Vòng Quay gắn với tài khoản trúng.
 * Các mã thưởng dùng chung cũ (ai biết mã cũng dùng được) bị tắt, không xoá để giữ lịch sử đơn hàng.
 */
export class AddVoucherOwner1710000000026 implements MigrationInterface {
  name = 'AddVoucherOwner1710000000026';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasColumn('vouchers', 'owner_user_id'))) {
      await queryRunner.query('ALTER TABLE `vouchers` ADD `owner_user_id` varchar(100) NULL');
      await queryRunner.query('CREATE INDEX `IDX_vouchers_owner_user_id` ON `vouchers` (`owner_user_id`)');
    }
    await queryRunner.query(
      "UPDATE `vouchers` SET `is_active` = 0 WHERE `owner_user_id` IS NULL AND `description` LIKE 'Phần thưởng Vòng Quay May Mắn:%'",
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX `IDX_vouchers_owner_user_id` ON `vouchers`');
    await queryRunner.query('ALTER TABLE `vouchers` DROP COLUMN `owner_user_id`');
  }
}

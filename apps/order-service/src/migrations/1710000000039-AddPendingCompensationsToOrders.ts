import { MigrationInterface, QueryRunner } from 'typeorm';

/** Các bước hoàn trả chưa xong của đơn đã huỷ. Đơn huỷ trước đây để NULL nên job không đụng tới. */
export class AddPendingCompensationsToOrders1710000000039 implements MigrationInterface {
  name = 'AddPendingCompensationsToOrders1710000000039';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasColumn('orders', 'pending_compensations'))) {
      await queryRunner.query('ALTER TABLE `orders` ADD `pending_compensations` json NULL');
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `orders` DROP COLUMN `pending_compensations`');
  }
}

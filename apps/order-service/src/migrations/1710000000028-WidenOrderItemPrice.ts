import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * order_items.price_snapshot: nới cùng cỡ với products.base_price để sản phẩm giá 100.000.000đ đặt được đơn.
 */
export class WidenOrderItemPrice1710000000028 implements MigrationInterface {
  name = 'WidenOrderItemPrice1710000000028';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `order_items` MODIFY COLUMN `price_snapshot` decimal(12,2) NOT NULL');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `order_items` MODIFY COLUMN `price_snapshot` decimal(10,2) NOT NULL');
  }
}

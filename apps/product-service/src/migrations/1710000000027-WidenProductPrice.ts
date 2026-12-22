import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * products.base_price: decimal(10,2) chỉ chứa tối đa 99.999.999,99 trong khi form và DTO cho phép giá đúng 100.000.000đ,
 * nên tạo sản phẩm ở giá trần bị MySQL từ chối và trả lỗi 500.
 */
export class WidenProductPrice1710000000027 implements MigrationInterface {
  name = 'WidenProductPrice1710000000027';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `products` MODIFY COLUMN `base_price` decimal(12,2) NOT NULL');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `products` MODIFY COLUMN `base_price` decimal(10,2) NOT NULL');
  }
}

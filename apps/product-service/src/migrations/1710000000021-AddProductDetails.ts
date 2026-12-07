import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * products.details: thông tin chi tiết riêng của từng sản phẩm (xuất xứ, thương hiệu,
 * thành phần, dinh dưỡng, bảo quản...). Trước đây trang chi tiết hiện cùng một bộ dữ liệu mẫu
 * cho mọi sản phẩm. Kiểm tra cột trước khi thêm để chạy an toàn trên DB đã synchronize.
 */
export class AddProductDetails1710000000021 implements MigrationInterface {
  name = 'AddProductDetails1710000000021';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasColumn('products', 'details'))) {
      await queryRunner.query('ALTER TABLE `products` ADD COLUMN `details` json NULL');
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasColumn('products', 'details')) {
      await queryRunner.query('ALTER TABLE `products` DROP COLUMN `details`');
    }
  }
}

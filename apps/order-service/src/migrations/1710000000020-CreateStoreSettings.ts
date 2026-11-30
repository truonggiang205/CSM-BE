import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Bảng cấu hình chung của chuỗi cửa hàng (trang Cài đặt của admin).
 * Dùng IF NOT EXISTS để chạy an toàn trên DB đã synchronize.
 * Không seed dòng nào: khi chưa có cấu hình, service trả giá trị mặc định.
 */
export class CreateStoreSettings1710000000020 implements MigrationInterface {
  name = 'CreateStoreSettings1710000000020';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`store_settings\` (
        \`id\` varchar(20) NOT NULL,
        \`store_name\` varchar(150) NOT NULL,
        \`hotline\` varchar(30) NOT NULL,
        \`support_email\` varchar(150) NOT NULL,
        \`headquarters\` varchar(255) NOT NULL,
        \`opening_hours\` varchar(100) NOT NULL,
        \`base_shipping_fee\` int NOT NULL,
        \`free_shipping_threshold\` int NOT NULL,
        \`payment_timeout_minutes\` int NOT NULL,
        \`enable_cod\` tinyint NOT NULL DEFAULT 1,
        \`enable_momo\` tinyint NOT NULL DEFAULT 1,
        \`enable_zalopay\` tinyint NOT NULL DEFAULT 1,
        \`enable_atm\` tinyint NOT NULL DEFAULT 1,
        \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        \`updated_by\` varchar(100) NULL,
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS `store_settings`');
  }
}

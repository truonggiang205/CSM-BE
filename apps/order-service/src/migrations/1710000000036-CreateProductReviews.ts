import { MigrationInterface, QueryRunner } from 'typeorm';

const MODERATION_COLUMNS: Array<[string, string]> = [
  ['is_hidden', 'tinyint NOT NULL DEFAULT 0'],
  ['admin_reply', 'text NULL'],
  ['replied_at', 'datetime NULL'],
  ['replied_by', 'varchar(150) NULL'],
];

/**
 * - product_reviews: đánh giá theo từng sản phẩm (mỗi khách một đánh giá cho mỗi sản phẩm)
 * - order_reviews: thêm cột để admin ẩn / trả lời, giữ nguyên các đánh giá đã có
 * Kiểm tra trước khi thêm để chạy an toàn trên DB đã synchronize.
 */
export class CreateProductReviews1710000000036 implements MigrationInterface {
  name = 'CreateProductReviews1710000000036';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`product_reviews\` (
        \`id\` varchar(36) NOT NULL,
        \`product_id\` varchar(100) NOT NULL,
        \`product_name\` varchar(255) NOT NULL,
        \`user_id\` varchar(100) NOT NULL,
        \`order_id\` varchar(100) NOT NULL,
        \`customer_name\` varchar(150) NOT NULL,
        \`rating\` int NOT NULL,
        \`comment\` text NOT NULL,
        \`is_hidden\` tinyint NOT NULL DEFAULT 0,
        \`admin_reply\` text NULL,
        \`replied_at\` datetime NULL,
        \`replied_by\` varchar(150) NULL,
        \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        UNIQUE INDEX \`UQ_product_reviews_user_product\` (\`user_id\`, \`product_id\`),
        INDEX \`IDX_product_reviews_product\` (\`product_id\`, \`is_hidden\`, \`created_at\`),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB
    `);
    for (const [name, definition] of MODERATION_COLUMNS) {
      if (!(await queryRunner.hasColumn('order_reviews', name))) {
        await queryRunner.query(`ALTER TABLE \`order_reviews\` ADD COLUMN \`${name}\` ${definition}`);
      }
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const [name] of MODERATION_COLUMNS) {
      if (await queryRunner.hasColumn('order_reviews', name)) {
        await queryRunner.query(`ALTER TABLE \`order_reviews\` DROP COLUMN \`${name}\``);
      }
    }
    await queryRunner.query('DROP TABLE IF EXISTS `product_reviews`');
  }
}

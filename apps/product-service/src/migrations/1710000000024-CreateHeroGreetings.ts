import { MigrationInterface, QueryRunner } from 'typeorm';

/** Banner chào theo khung giờ ở đầu trang chủ do Admin/Quản lý tự chỉnh. */
export class CreateHeroGreetings1710000000024 implements MigrationInterface {
  name = 'CreateHeroGreetings1710000000024';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`hero_greetings\` (
        \`id\` varchar(36) NOT NULL,
        \`branch_id\` varchar(36) NULL,
        \`slots\` text NOT NULL,
        \`updated_by\` varchar(36) NULL,
        \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`),
        INDEX \`IDX_hero_greetings_branch\` (\`branch_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS `hero_greetings`');
  }
}

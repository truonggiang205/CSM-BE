import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserIsLocked1710000000006 implements MigrationInterface {
  name = 'AddUserIsLocked1710000000006';

  private async hasColumn(queryRunner: QueryRunner, column: string): Promise<boolean> {
    const rows = await queryRunner.query(
      `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = ?`,
      [column],
    );
    return Number(rows?.[0]?.cnt ?? 0) > 0;
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await this.hasColumn(queryRunner, 'is_locked'))) {
      await queryRunner.query('ALTER TABLE `users` ADD `is_locked` tinyint(1) NOT NULL DEFAULT 0');
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await this.hasColumn(queryRunner, 'is_locked')) {
      await queryRunner.query('ALTER TABLE `users` DROP COLUMN `is_locked`');
    }
  }
}

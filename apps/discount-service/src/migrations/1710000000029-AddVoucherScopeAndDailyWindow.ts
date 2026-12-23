import { MigrationInterface, QueryRunner } from 'typeorm';

/** Voucher theo sản phẩm, theo nhóm sản phẩm và theo khung giờ trong ngày. Voucher cũ giữ nguyên: toàn đơn, cả ngày. */
export class AddVoucherScopeAndDailyWindow1710000000029 implements MigrationInterface {
  name = 'AddVoucherScopeAndDailyWindow1710000000029';

  private readonly columns: Array<[string, string]> = [
    ['scope', "varchar(20) NOT NULL DEFAULT 'ALL'"],
    ['scope_targets', 'json NULL'],
    ['daily_start_time', 'varchar(5) NULL'],
    ['daily_end_time', 'varchar(5) NULL'],
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const [name, definition] of this.columns) {
      if (!(await queryRunner.hasColumn('vouchers', name))) {
        await queryRunner.query(`ALTER TABLE \`vouchers\` ADD \`${name}\` ${definition}`);
      }
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const [name] of [...this.columns].reverse()) {
      await queryRunner.query(`ALTER TABLE \`vouchers\` DROP COLUMN \`${name}\``);
    }
  }
}

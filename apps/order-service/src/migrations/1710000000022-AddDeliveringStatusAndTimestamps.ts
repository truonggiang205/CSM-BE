import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Thêm trạng thái "Đang giao" (DELIVERING) và mốc thời gian từng bước của đơn hàng,
 * để khách xem được tiến trình: Đã đặt -> Shop đã nhận -> Đang giao -> Đã giao.
 * Kiểm tra cột trước khi thêm để chạy an toàn trên DB đã synchronize.
 */
export class AddDeliveringStatusAndTimestamps1710000000022 implements MigrationInterface {
  name = 'AddDeliveringStatusAndTimestamps1710000000022';

  private readonly timestampColumns = ['confirmed_at', 'paid_at', 'delivering_at', 'shipped_at', 'cancelled_at'];

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`orders\`
        MODIFY \`status\` enum('PENDING','CONFIRMED','PAID','DELIVERING','SHIPPED','CANCELLED') NOT NULL DEFAULT 'PENDING'
    `);

    for (const column of this.timestampColumns) {
      if (!(await queryRunner.hasColumn('orders', column))) {
        await queryRunner.query(`ALTER TABLE \`orders\` ADD COLUMN \`${column}\` datetime NULL DEFAULT NULL`);
      }
    }

    // Đơn cũ: lấy tạm updated_at làm mốc của trạng thái hiện tại để tiến trình không bị trống
    await queryRunner.query(`UPDATE \`orders\` SET \`confirmed_at\` = \`created_at\` WHERE \`status\` <> 'PENDING' AND \`status\` <> 'CANCELLED' AND \`confirmed_at\` IS NULL`);
    await queryRunner.query(`UPDATE \`orders\` SET \`paid_at\` = \`updated_at\` WHERE \`status\` IN ('PAID','SHIPPED') AND \`paid_at\` IS NULL`);
    await queryRunner.query(`UPDATE \`orders\` SET \`shipped_at\` = \`updated_at\` WHERE \`status\` = 'SHIPPED' AND \`shipped_at\` IS NULL`);
    await queryRunner.query(`UPDATE \`orders\` SET \`cancelled_at\` = \`updated_at\` WHERE \`status\` = 'CANCELLED' AND \`cancelled_at\` IS NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`UPDATE \`orders\` SET \`status\` = 'PAID' WHERE \`status\` = 'DELIVERING'`);
    await queryRunner.query(`
      ALTER TABLE \`orders\`
        MODIFY \`status\` enum('PENDING','CONFIRMED','PAID','SHIPPED','CANCELLED') NOT NULL DEFAULT 'PENDING'
    `);
    for (const column of this.timestampColumns) {
      if (await queryRunner.hasColumn('orders', column)) {
        await queryRunner.query(`ALTER TABLE \`orders\` DROP COLUMN \`${column}\``);
      }
    }
  }
}

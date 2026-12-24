import { MigrationInterface, QueryRunner, TableColumn, TableIndex } from 'typeorm';

/**
 * - Thông tin người nhận của đơn: tên, số điện thoại, địa chỉ, ghi chú (đơn cũ để trống).
 * - idempotency_key: khách gửi lại cùng một lần đặt hàng thì không tạo đơn thứ hai.
 * - outbox_events.available_at: sự kiện tạo đơn được ghi cùng giao dịch với đơn nhưng chỉ gửi khi Saga xong.
 */
export class AddDeliveryInfoAndIdempotency1710000000025 implements MigrationInterface {
  name = 'AddDeliveryInfoAndIdempotency1710000000025';

  private readonly orderColumns = [
    new TableColumn({ name: 'recipient_name', type: 'varchar', length: '100', isNullable: true }),
    new TableColumn({ name: 'recipient_phone', type: 'varchar', length: '20', isNullable: true }),
    new TableColumn({ name: 'shipping_address', type: 'varchar', length: '500', isNullable: true }),
    new TableColumn({ name: 'note', type: 'varchar', length: '500', isNullable: true }),
    new TableColumn({ name: 'idempotency_key', type: 'varchar', length: '64', isNullable: true }),
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const column of this.orderColumns) {
      if (!(await queryRunner.hasColumn('orders', column.name))) await queryRunner.addColumn('orders', column);
    }
    const orders = await queryRunner.getTable('orders');
    if (!orders?.indices.some((i) => i.name === 'UQ_orders_user_idempotency')) {
      await queryRunner.createIndex(
        'orders',
        new TableIndex({ name: 'UQ_orders_user_idempotency', columnNames: ['user_id', 'idempotency_key'], isUnique: true }),
      );
    }
    if (!(await queryRunner.hasColumn('outbox_events', 'available_at'))) {
      await queryRunner.addColumn(
        'outbox_events',
        new TableColumn({ name: 'available_at', type: 'datetime', precision: 3, isNullable: true }),
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropColumn('outbox_events', 'available_at');
    await queryRunner.dropIndex('orders', 'UQ_orders_user_idempotency');
    for (const column of this.orderColumns) await queryRunner.dropColumn('orders', column.name);
  }
}

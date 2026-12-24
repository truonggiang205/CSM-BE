import { MigrationInterface, QueryRunner, Table } from 'typeorm';

export class CreatePayments1710000000001 implements MigrationInterface {
  name = 'CreatePayments1710000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.createTable(
      new Table({
        name: 'payments',
        columns: [
          { name: 'id', type: 'varchar', length: '36', isPrimary: true },
          { name: 'order_id', type: 'varchar', length: '36' },
          { name: 'branch_id', type: 'varchar', length: '100', default: "''" },
          { name: 'provider', type: 'varchar', length: '20' },
          { name: 'txn_ref', type: 'varchar', length: '100', isUnique: true },
          { name: 'amount', type: 'decimal', precision: 12, scale: 2 },
          { name: 'status', type: 'varchar', length: '20', default: "'CREATED'" },
          { name: 'provider_transaction_no', type: 'varchar', length: '64', isNullable: true },
          { name: 'response_code', type: 'varchar', length: '10', isNullable: true },
          { name: 'raw_response', type: 'json', isNullable: true },
          { name: 'note', type: 'varchar', length: '255', isNullable: true },
          { name: 'received_at', type: 'datetime', isNullable: true },
          { name: 'refunded_at', type: 'datetime', isNullable: true },
          { name: 'refunded_by', type: 'varchar', length: '100', isNullable: true },
          { name: 'created_at', type: 'datetime', precision: 6, default: 'CURRENT_TIMESTAMP(6)' },
          {
            name: 'updated_at',
            type: 'datetime',
            precision: 6,
            default: 'CURRENT_TIMESTAMP(6)',
            onUpdate: 'CURRENT_TIMESTAMP(6)',
          },
        ],
        indices: [
          { name: 'IDX_payments_order', columnNames: ['order_id'] },
          { name: 'IDX_payments_status', columnNames: ['status'] },
        ],
      }),
      true,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable('payments', true);
  }
}

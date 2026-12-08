import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateOutboxEvents1710000000023 implements MigrationInterface {
  name = 'CreateOutboxEvents1710000000023';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`outbox_events\` (
        \`id\` varchar(36) NOT NULL,
        \`event_type\` varchar(64) NOT NULL,
        \`aggregate_id\` varchar(36) NULL,
        \`payload\` json NOT NULL,
        \`status\` varchar(16) NOT NULL DEFAULT 'PENDING',
        \`attempts\` int NOT NULL DEFAULT 0,
        \`last_error\` varchar(500) NULL,
        \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`sent_at\` datetime NULL,
        INDEX \`IDX_outbox_events_status_created\` (\`status\`, \`created_at\`),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS `outbox_events`');
  }
}

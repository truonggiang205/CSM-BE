import * as path from 'path';
import * as mysql from 'mysql2/promise';
import { DataSource } from 'typeorm';

function serverUrl(): string {
  const url = process.env.TEST_MYSQL_URL;
  if (!url) {
    throw new Error('Thiếu TEST_MYSQL_URL, ví dụ mysql://root:<mật khẩu>@127.0.0.1:3306');
  }
  return url.replace(/\/+$/, '');
}

/** Tạo database tạm, chạy đúng các migration của service như khi deploy lần đầu. */
export async function createTestDatabase(service: string, entities: any[]) {
  const name = `csm_it_${service}_${process.pid}_${Date.now()}`.replace(/-/g, '_');
  const admin = await mysql.createConnection(serverUrl());
  await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);

  const dataSource = new DataSource({
    type: 'mysql',
    url: `${serverUrl()}/${name}`,
    entities,
    migrations: [path.resolve(__dirname, `../../apps/${service}-service/src/migrations/*.ts`)],
    migrationsRun: true,
    synchronize: false,
    extra: { connectionLimit: 30 },
  });

  const drop = async () => {
    if (dataSource.isInitialized) await dataSource.destroy();
    await admin.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await admin.end();
  };

  try {
    await dataSource.initialize();
  } catch (err) {
    await drop();
    throw err;
  }
  return { dataSource, drop };
}

/** Các cột entity khai báo mà bảng do migration tạo ra không có (dạng bảng.cột). */
export async function missingColumns(dataSource: DataSource): Promise<string[]> {
  const rows: Array<{ t: string; c: string }> = await dataSource.query(
    'SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()',
  );
  const existing = new Set(rows.map((r) => `${r.t}.${r.c}`));
  return dataSource.entityMetadatas
    .flatMap((meta) => meta.columns.map((col) => `${meta.tableName}.${col.databaseName}`))
    .filter((name) => !existing.has(name));
}

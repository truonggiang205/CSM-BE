import { spawnSync } from 'child_process';
import * as path from 'path';
import * as mysql from 'mysql2/promise';

const ROOT = path.resolve(__dirname, '../..');
const SERVICES = ['auth', 'product', 'inventory', 'order', 'discount', 'notification', 'payment'];

describe('Bộ dữ liệu demo nạp được trên MySQL trống và chạy lại không tạo trùng', () => {
  const serverUrl = (process.env.TEST_MYSQL_URL || '').replace(/\/+$/, '');
  const suffix = `${process.pid}_${Date.now()}`;
  const dbName = (service: string) => `csm_it_seed_${service}_${suffix}`;
  let admin: mysql.Connection;

  const run = (script: string, args: string[] = [], extraEnv: NodeJS.ProcessEnv = {}) => {
    const dbUrls = Object.fromEntries(
      SERVICES.map((s) => [`${s.toUpperCase()}_DB_URL`, `${serverUrl}/${dbName(s)}`]),
    );
    const result = spawnSync(
      process.execPath,
      ['-r', 'ts-node/register/transpile-only', `scripts/seeding/${script}.ts`, ...args],
      {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, NODE_ENV: 'test', SEED_PASSWORD: 'Only-For-Test-1', ...dbUrls, ...extraEnv },
      },
    );
    return { status: result.status, output: `${result.stdout}\n${result.stderr}` };
  };

  beforeAll(async () => {
    admin = await mysql.createConnection(serverUrl);
    for (const s of SERVICES) {
      await admin.query(`CREATE DATABASE \`${dbName(s)}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    }
  });

  afterAll(async () => {
    for (const s of SERVICES) await admin.query(`DROP DATABASE IF EXISTS \`${dbName(s)}\``);
    await admin.end();
  });

  it('dừng lại khi NODE_ENV=production mà không có cờ --allow-production', () => {
    const { status, output } = run('runner', ['--profile=small'], { NODE_ENV: 'production' });
    expect(status).toBe(1);
    expect(output).toContain('--allow-production');
  });

  it('nạp hai lần, lần sau không tạo thêm gì, và qua hết các kiểm tra', () => {
    const first = run('runner', ['--profile=small']);
    expect(first.output).toContain('Hoàn tất');
    expect(first.status).toBe(0);

    const second = run('runner', ['--profile=small']);
    expect(second.output).toContain('Tạo mới: 0 ');

    const verify = run('verify', ['--profile=small']);
    expect(verify.output).not.toContain('❌');
    expect(verify.status).toBe(0);
  });

  it('dọn dữ liệu bất thường mặc định chỉ xem trước, có --yes mới xoá', async () => {
    const products = `\`${dbName('product')}\`.products`;
    const categories = `\`${dbName('product')}\`.categories`;
    await admin.query(`INSERT INTO ${categories} (id, name) VALUES ('empty-cat', 'Danh mục cửa hàng tạo sẵn')`);
    await admin.query(`INSERT INTO ${products} (id, sku, name, base_price) VALUES ('bad-1', 'BAD-1', 'Hàng thử', 11111)`);
    const count = async (table: string, id: string) => {
      const [rows] = await admin.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS n FROM ${table} WHERE id = ?`, [id]);
      return Number(rows[0].n);
    };

    expect(run('cleanup-anomalies').status).toBe(0);
    expect(await count(products, 'bad-1')).toBe(1);

    expect(run('cleanup-anomalies', ['--yes']).status).toBe(0);
    expect(await count(products, 'bad-1')).toBe(0);
    expect(await count(categories, 'empty-cat')).toBe(1);
  });
});

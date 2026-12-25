import * as path from 'path';
import { CleanSeedComboContent1710000000041 } from '../../apps/discount-service/src/migrations/1710000000041-CleanSeedComboContent';
import { createTestDatabase, missingColumns } from './test-database';

const SERVICES = ['auth', 'product', 'inventory', 'order', 'payment', 'notification', 'discount'];

describe('Migration chạy được trên MySQL trống và đủ bảng, cột cho entity', () => {
  it.each(SERVICES)('%s-service', async (service) => {
    const entities = [
      path.resolve(__dirname, `../../apps/${service}-service/src/entities/*.entity.ts`),
    ];
    const { dataSource, drop } = await createTestDatabase(service, entities);
    try {
      expect(dataSource.entityMetadatas.length).toBeGreaterThan(0);
      expect(await missingColumns(dataSource)).toEqual([]);
    } finally {
      await drop();
    }
  });
});

describe('Migration dọn nội dung combo mẫu', () => {
  it('bỏ ảnh minh hoạ chung và mô tả tự sinh, giữ nguyên combo admin tự soạn', async () => {
    const { dataSource, drop } = await createTestDatabase('discount', [
      path.resolve(__dirname, '../../apps/discount-service/src/entities/*.entity.ts'),
    ]);
    const stock = 'https://images.unsplash.com/photo-1621939514649-280e2ee25f60?auto=format&fit=crop&w=800&q=80';
    const auto = 'Gồm 1x Bánh Quy + 2x Nước Suối. Tiết kiệm hơn so với mua lẻ.';
    const rows: Array<[string, string, string, string | null]> = [
      ['c1', 'Combo Ăn Vặt Cày Phim', auto, stock],
      ['c2', 'Combo Ăn Vặt Cày Phim 2', auto, stock],
      ['c3', 'Combo của admin', 'Gồm 2 bánh và 1 nước, tặng ly.', '/uploads/combos/a.jpg'],
      ['c4', 'Combo admin đổi tên', auto, null],
    ];
    try {
      for (const row of rows) {
        await dataSource.query(
          'INSERT INTO combos (id, name, description, image_url, combo_price, original_price) VALUES (?, ?, ?, ?, 8000, 10000)',
          row,
        );
      }
      const runner = dataSource.createQueryRunner();
      await new CleanSeedComboContent1710000000041().up(runner);
      await runner.release();

      const after = await dataSource.query('SELECT id, description, image_url FROM combos ORDER BY id');
      const phim = 'Bánh kẹo và nước uống cho buổi xem phim cùng bạn bè.';
      expect(after).toEqual([
        { id: 'c1', description: phim, image_url: null },
        { id: 'c2', description: phim, image_url: null },
        { id: 'c3', description: rows[2][2], image_url: rows[2][3] },
        { id: 'c4', description: null, image_url: null },
      ]);
    } finally {
      await drop();
    }
  });
});

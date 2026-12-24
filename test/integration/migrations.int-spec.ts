import * as path from 'path';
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

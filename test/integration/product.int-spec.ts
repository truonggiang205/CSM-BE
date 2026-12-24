import { DataSource } from 'typeorm';
import { Category } from '../../apps/product-service/src/entities/category.entity';
import { Product } from '../../apps/product-service/src/entities/product.entity';
import { createTestDatabase } from './test-database';

describe('Sản phẩm trên MySQL thật', () => {
  let dataSource: DataSource;
  let drop: () => Promise<void>;

  beforeAll(async () => {
    ({ dataSource, drop } = await createTestDatabase('product', [Product, Category]));
  });

  afterAll(() => drop?.());

  it('lưu được sản phẩm ở giá trần 100.000.000đ mà form cho phép', async () => {
    const repo = dataSource.getRepository(Product);
    const saved = await repo.save(repo.create({ sku: 'SP-GIA-TRAN', name: 'Sản phẩm giá trần', base_price: 100_000_000 }));
    expect(Number((await repo.findOneByOrFail({ id: saved.id })).base_price)).toBe(100_000_000);
  });
});

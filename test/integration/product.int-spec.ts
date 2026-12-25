import { DataSource } from 'typeorm';
import { Category } from '../../apps/product-service/src/entities/category.entity';
import { Product } from '../../apps/product-service/src/entities/product.entity';
import { WishlistItem } from '../../apps/product-service/src/entities/wishlist.entity';
import { ProductController } from '../../apps/product-service/src/product.controller';
import { createTestDatabase } from './test-database';

describe('Sản phẩm trên MySQL thật', () => {
  let dataSource: DataSource;
  let drop: () => Promise<void>;

  beforeAll(async () => {
    ({ dataSource, drop } = await createTestDatabase('product', [Product, Category, WishlistItem]));
  });

  afterAll(() => drop?.());

  it('lưu được sản phẩm ở giá trần 100.000.000đ mà form cho phép', async () => {
    const repo = dataSource.getRepository(Product);
    const saved = await repo.save(repo.create({ sku: 'SP-GIA-TRAN', name: 'Sản phẩm giá trần', base_price: 100_000_000 }));
    expect(Number((await repo.findOneByOrFail({ id: saved.id })).base_price)).toBe(100_000_000);
  });

  it('yêu thích: đặt trạng thái nhiều lần cùng lúc vẫn một dòng, mỗi khách một danh sách', async () => {
    const repo = dataSource.getRepository(Product);
    const { id } = await repo.save(repo.create({ sku: 'SP-YEU-THICH', name: 'Trà sữa', base_price: 20000 }));
    const controller = new ProductController(repo, dataSource.getRepository(Category), dataSource.getRepository(WishlistItem));
    const as = (user: string) => ({ headers: { 'x-user-id': user } });

    await Promise.all(Array.from({ length: 8 }, () => controller.toggleWishlist(id, as('u1'), { wishlisted: true })));
    expect(await controller.getMyWishlist(as('u1'))).toEqual([id]);
    expect(await controller.getMyWishlist(as('u2'))).toEqual([]);

    await controller.toggleWishlist(id, as('u1'), { wishlisted: false });
    await controller.toggleWishlist(id, as('u1'), { wishlisted: false });
    expect(await controller.getMyWishlist(as('u1'))).toEqual([]);

    // Bản web cũ không gửi trạng thái: vẫn đảo như trước
    expect(await controller.toggleWishlist(id, as('u1'))).toMatchObject({ wishlisted: true });
    expect(await controller.toggleWishlist(id, as('u1'))).toMatchObject({ wishlisted: false });
    await expect(controller.toggleWishlist('khong-co', as('u1'), { wishlisted: true })).rejects.toMatchObject({ status: 404 });
  });
});

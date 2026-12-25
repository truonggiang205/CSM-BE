import { DataSource } from 'typeorm';
import { Order, OrderStatus } from '../../apps/order-service/src/entities/order.entity';
import { OrderItem } from '../../apps/order-service/src/entities/order-item.entity';
import { OrderReview } from '../../apps/order-service/src/entities/order-review.entity';
import { ProductReview } from '../../apps/order-service/src/entities/product-review.entity';
import { ReviewService } from '../../apps/order-service/src/reviews/review.service';
import { CreateProductReviews1710000000036 } from '../../apps/order-service/src/migrations/1710000000036-CreateProductReviews';
import { createTestDatabase } from './test-database';

describe('Đánh giá sản phẩm trên MySQL thật', () => {
  let dataSource: DataSource;
  let drop: () => Promise<void>;
  let reviews: ReviewService;

  beforeAll(async () => {
    ({ dataSource, drop } = await createTestDatabase('order', [Order, OrderItem, OrderReview, ProductReview]));
    reviews = new ReviewService(dataSource);
  });
  afterAll(() => drop?.());
  beforeEach(async () => {
    for (const table of ['orders', 'product_reviews', 'order_reviews']) await dataSource.query(`DELETE FROM ${table}`);
  });

  const buy = (user_id: string, status: OrderStatus, item: Partial<OrderItem>) => {
    const repo = dataSource.getRepository(Order);
    return repo.save(
      repo.create({
        user_id,
        branch_id: 'br-01',
        status,
        recipient_name: 'Nguyễn Văn An',
        items: [{ product_name_snapshot: 'Trà sữa', price_snapshot: 10000, quantity: 1, item_type: 'PRODUCT', ...item }] as OrderItem[],
      }),
    );
  };

  it('chỉ khách có đơn đã giao chứa sản phẩm mới đánh giá được, kể cả món trong combo', async () => {
    await buy('u1', OrderStatus.SHIPPED, { product_id: 'p1' });
    await buy('u2', OrderStatus.DELIVERING, { product_id: 'p1' });
    await buy('u3', OrderStatus.SHIPPED, {
      product_id: 'c1',
      item_type: 'COMBO',
      combo_items_snapshot: [{ productId: 'p1', productName: 'Trà sữa trân châu', quantity: 1 }],
    });

    const body = { rating: 5, comment: 'Ngon' };
    expect(await reviews.saveProductReview({ id: 'u1' }, 'p1', body)).toMatchObject({ product_name: 'Trà sữa' });
    expect(await reviews.saveProductReview({ id: 'u3' }, 'p1', body)).toMatchObject({ product_name: 'Trà sữa trân châu' });
    for (const [user, product] of [['u2', 'p1'], ['u4', 'p1'], ['u1', 'p2'], ['u3', 'c1'], ['u3', 'p2']]) {
      expect(await reviews.getMyProductReview(user, product)).toEqual({ canReview: false, review: null });
      await expect(reviews.saveProductReview({ id: user }, product, body)).rejects.toMatchObject({ status: 403 });
    }
  });

  it('gửi nhiều lần cùng lúc hoặc sửa lại vẫn chỉ có một đánh giá', async () => {
    await buy('u1', OrderStatus.SHIPPED, { product_id: 'p1' });
    await Promise.all(Array.from({ length: 8 }, () => reviews.saveProductReview({ id: 'u1' }, 'p1', { rating: 5, comment: 'Ngon' })));
    await reviews.saveProductReview({ id: 'u1' }, 'p1', { rating: 2, comment: 'Lần này dở' });
    expect(await reviews.getMyReviews('u1')).toMatchObject([{ rating: 2, comment: 'Lần này dở' }]);
    expect(await reviews.getRatings()).toEqual([{ productId: 'p1', average: 2, count: 1 }]);
  });

  it('đánh giá bị ẩn không tính điểm, không lộ thông tin khách và giữ trạng thái khi khách sửa', async () => {
    for (const [user, rating] of [['u1', 5], ['u2', 4], ['u3', 1]] as const) {
      await buy(user, OrderStatus.SHIPPED, { product_id: 'p1' });
      await reviews.saveProductReview({ id: user }, 'p1', { rating, comment: `Nhận xét ${user}` });
    }
    const [bad] = await reviews.getMyReviews('u3');
    await reviews.moderate('PRODUCT', bad.id, { isHidden: true, reply: 'Xin lỗi bạn' }, 'admin@csm.vn');
    await reviews.saveProductReview({ id: 'u3' }, 'p1', { rating: 1, comment: 'Sửa lại' });

    const page = await reviews.getProductReviews('p1', {});
    expect(page).toMatchObject({ average: 4.5, count: 2, total: 2, distribution: { 1: 0, 4: 1, 5: 1 } });
    expect(page.items[0].customer_name).toBe('Nguyễn Văn A.');
    expect(Object.keys(page.items[0])).not.toEqual(expect.arrayContaining(['user_id']));
    expect(Object.keys(page.items[0])).not.toEqual(expect.arrayContaining(['order_id']));
    expect(await reviews.getProductReviews('p1', { rating: 5 })).toMatchObject({ count: 2, total: 1 });
    expect(await reviews.listForAdmin({ status: 'HIDDEN' })).toMatchObject({
      total: 1,
      items: [{ comment: 'Sửa lại', admin_reply: 'Xin lỗi bạn', replied_by: 'admin@csm.vn' }],
    });
    expect((await reviews.listForAdmin({ status: 'UNREPLIED', search: 'Nhận xét u1' })).total).toBe(1);
    expect(await reviews.moderate('PRODUCT', bad.id, { reply: '' }, 'admin')).toMatchObject({ admin_reply: null, replied_at: null });
  });

  it('nâng cấp DB cũ giữ nguyên đánh giá đơn hàng đã có và để chúng hiển thị', async () => {
    const runner = dataSource.createQueryRunner();
    const migration = new CreateProductReviews1710000000036();
    await migration.down(runner);
    await runner.query(
      "INSERT INTO order_reviews (id, order_id, user_id, customer_name, rating, comment) VALUES ('r1', 'o1', 'u1', 'An', 4, 'Giao nhanh')",
    );
    await migration.up(runner);
    await migration.up(runner);
    await runner.release();
    expect(await reviews.listForAdmin({ type: 'ORDER' })).toMatchObject({
      total: 1,
      items: [{ id: 'r1', rating: 4, comment: 'Giao nhanh', is_hidden: false, admin_reply: null }],
    });
  });
});

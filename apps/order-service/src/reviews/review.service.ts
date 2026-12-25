import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { OrderItem } from '../entities/order-item.entity';
import { OrderReview } from '../entities/order-review.entity';
import { OrderStatus } from '../entities/order.entity';
import { ProductReview } from '../entities/product-review.entity';
import { AdminReviewQueryDto, ModerateReviewDto, PublicReviewQueryDto, ReviewType, SaveProductReviewDto } from './review.dto';

const roundRating = (value: unknown) => Math.round(Number(value) * 10) / 10;

/** Tên hiện công khai: giữ họ và tên đệm, viết tắt tên ("Nguyễn Văn A."); tên một chữ chỉ lộ 2 ký tự đầu */
export function toPublicName(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return `${(words[0] || 'KH').slice(0, 2)}***`;
  const last = words[words.length - 1];
  return `${words.slice(0, -1).join(' ')} ${last[0].toUpperCase()}.`;
}

@Injectable()
export class ReviewService {
  constructor(private readonly dataSource: DataSource) {}

  private get productReviews(): Repository<ProductReview> {
    return this.dataSource.getRepository(ProductReview);
  }

  /** Điểm trung bình và số đánh giá của mọi sản phẩm đã có đánh giá, để hiện sao trên thẻ sản phẩm. */
  async getRatings() {
    const rows = await this.productReviews
      .createQueryBuilder('r')
      .select('r.product_id', 'productId')
      .addSelect('AVG(r.rating)', 'average')
      .addSelect('COUNT(*)', 'count')
      .where('r.is_hidden = false')
      .groupBy('r.product_id')
      .getRawMany();
    return rows.map((r) => ({ productId: r.productId, average: roundRating(r.average), count: Number(r.count) }));
  }

  /** Số liệu tổng tính trên mọi đánh giá đang hiện; bộ lọc số sao chỉ áp dụng cho danh sách. */
  async getProductReviews(productId: string, { page = 1, limit = 5, rating }: PublicReviewQueryDto) {
    const stats: Array<{ rating: number; count: string }> = await this.productReviews
      .createQueryBuilder('r')
      .select('r.rating', 'rating')
      .addSelect('COUNT(*)', 'count')
      .where('r.product_id = :productId AND r.is_hidden = false', { productId })
      .groupBy('r.rating')
      .getRawMany();
    const distribution: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const s of stats) distribution[s.rating] = Number(s.count);
    const count = Object.values(distribution).reduce((a, b) => a + b, 0);
    const sum = Object.entries(distribution).reduce((a, [star, n]) => a + Number(star) * n, 0);

    const [items, total] = await this.productReviews.findAndCount({
      where: { product_id: productId, is_hidden: false, ...(rating ? { rating } : {}) },
      order: { created_at: 'DESC', id: 'ASC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return {
      average: count ? roundRating(sum / count) : 0,
      count,
      distribution,
      // Trang công khai: không trả mã khách, mã đơn hay tên đầy đủ
      items: items.map((r) => ({
        id: r.id,
        customer_name: toPublicName(r.customer_name),
        rating: r.rating,
        comment: r.comment,
        admin_reply: r.admin_reply ?? null,
        replied_at: r.replied_at ?? null,
        created_at: r.created_at,
      })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  getMyReviews(userId: string) {
    return this.productReviews.find({ where: { user_id: userId }, order: { created_at: 'DESC' } });
  }

  /** Khách có được đánh giá sản phẩm này không, và đánh giá đã viết (nếu có). */
  async getMyProductReview(userId: string, productId: string) {
    const review = await this.productReviews.findOneBy({ user_id: userId, product_id: productId });
    return { canReview: Boolean(review) || Boolean(await this.findPurchase(userId, productId)), review };
  }

  /** Đơn đã giao gần nhất của khách có sản phẩm này, mua lẻ hoặc nằm trong combo. */
  private async findPurchase(userId: string, productId: string) {
    const items = await this.dataSource
      .getRepository(OrderItem)
      .createQueryBuilder('item')
      .innerJoinAndSelect('item.order', 'o')
      .where('o.user_id = :userId AND o.status = :status', { userId, status: OrderStatus.SHIPPED })
      .andWhere("(item.item_type = 'COMBO' OR item.product_id = :productId)", { productId })
      .orderBy('o.created_at', 'DESC')
      .getMany();
    for (const item of items) {
      const name =
        item.item_type === 'COMBO'
          ? item.combo_items_snapshot?.find((c) => c.productId === productId)?.productName
          : item.product_name_snapshot;
      if (name) return { order: item.order, productName: name };
    }
    return null;
  }

  /** Viết đánh giá, hoặc sửa đánh giá đã viết. Bản sửa giữ nguyên trạng thái ẩn và câu trả lời của cửa hàng. */
  async saveProductReview(user: { id: string; email?: string }, productId: string, dto: SaveProductReviewDto) {
    const userId = String(user.id);
    const key = { user_id: userId, product_id: productId };
    const content = { rating: dto.rating, comment: dto.comment };

    if (!(await this.productReviews.existsBy(key))) {
      const purchase = await this.findPurchase(userId, productId);
      if (!purchase) throw new ForbiddenException('Bạn chỉ đánh giá được sản phẩm trong đơn đã giao của mình');
      try {
        return await this.productReviews.save(
          this.productReviews.create({
            ...key,
            ...content,
            order_id: purchase.order.id,
            product_name: purchase.productName,
            customer_name: purchase.order.recipient_name?.trim() || user.email?.split('@')[0] || 'Khách hàng CSM',
          }),
        );
      } catch (err: any) {
        // Bấm gửi hai lần cùng lúc: lần đến sau thành sửa đánh giá vừa tạo
        if (err?.code !== 'ER_DUP_ENTRY') throw err;
      }
    }
    await this.productReviews.update(key, content);
    return this.productReviews.findOneByOrFail(key);
  }

  private repositoryFor(type: ReviewType): Repository<any> {
    return this.dataSource.getRepository(type === 'ORDER' ? OrderReview : ProductReview);
  }

  async listForAdmin({ type = 'PRODUCT', status, rating, search, page = 1, limit = 10 }: AdminReviewQueryDto) {
    const qb = this.repositoryFor(type).createQueryBuilder('r').where('1 = 1');
    if (status === 'VISIBLE') qb.andWhere('r.is_hidden = false');
    if (status === 'HIDDEN') qb.andWhere('r.is_hidden = true');
    if (status === 'UNREPLIED') qb.andWhere('r.admin_reply IS NULL AND r.is_hidden = false');
    if (rating) qb.andWhere('r.rating = :rating', { rating });
    if (search?.trim()) {
      const subject = type === 'ORDER' ? 'r.purchased_item' : 'r.product_name';
      qb.andWhere(`(${subject} LIKE :q OR r.customer_name LIKE :q OR r.comment LIKE :q)`, { q: `%${search.trim()}%` });
    }
    const [items, total] = await qb
      .orderBy('r.created_at', 'DESC')
      .addOrderBy('r.id', 'ASC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    return { items, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async moderate(type: ReviewType, id: string, dto: ModerateReviewDto, adminName: string) {
    const repo = this.repositoryFor(type);
    const review = await repo.findOneBy({ id });
    if (!review) throw new NotFoundException('Không tìm thấy đánh giá');
    if (dto.isHidden !== undefined) review.is_hidden = dto.isHidden;
    if (dto.reply !== undefined) {
      review.admin_reply = dto.reply || null;
      review.replied_at = dto.reply ? new Date() : null;
      review.replied_by = dto.reply ? adminName : null;
    }
    return repo.save(review);
  }
}

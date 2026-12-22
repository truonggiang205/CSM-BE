import { Order, OrderStatus } from '../../../apps/order-service/src/entities/order.entity';
import { OrderItem } from '../../../apps/order-service/src/entities/order-item.entity';
import { OrderReview } from '../../../apps/order-service/src/entities/order-review.entity';
import { OutboxEvent, OutboxStatus } from '../../../apps/order-service/src/entities/outbox-event.entity';
import { StoreSetting } from '../../../apps/order-service/src/entities/store-setting.entity';
import { VoucherUsage, UsageStatus } from '../../../apps/discount-service/src/entities/voucher-usage.entity';
import { FlashSalePurchase, FlashSalePurchaseStatus } from '../../../apps/discount-service/src/entities/flash-sale-purchase.entity';
import { StockTransaction, TransactionType } from '../../../apps/inventory-service/src/entities/stock-transaction.entity';
import { MEDIA, seedUuid } from '../config';
import {
  chunkArray,
  generateDistributedPastDate,
  pickOne,
  pickWeighted,
  randInt,
  REVIEW_COMMENTS_BY_RATING,
} from '../generators';
import { SeedContext } from '../types';

export async function seedOrderModule(ctx: SeedContext): Promise<void> {
  const { profile, rng } = ctx;
  const admin = ctx.usersByEmail.get('admin@csm.vn')!;
  const activeVouchers = Array.from(ctx.vouchersByCode.values()).filter((v) => v.is_active);
  const todayCampaign = ctx.campaignsByName.get('Giờ Vàng Siêu Hời Hôm Nay');
  const todayFsItems = Array.from(ctx.flashSaleItemsByKey.entries())
    .filter(([k]) => todayCampaign && k.startsWith(`${todayCampaign.name}::`))
    .map(([, v]) => v);

  const paymentMethods = ['COD', 'MOMO', 'ZALOPAY', 'ATM'] as const;

  // Chuẩn bị dữ liệu đồng bộ sang csm_discount & csm_inventory sau khi insert orders
  const voucherUsagesDraft: Array<Partial<VoucherUsage>> = [];
  const flashSalePurchasesDraft: Array<Partial<FlashSalePurchase>> = [];
  const orderStockTxDraft: Array<Partial<StockTransaction>> = [];

  await ctx.ds.order.transaction(async (em) => {
    const settingRepo = em.getRepository(StoreSetting);
    const orderRepo = em.getRepository(Order);
    const itemRepo = em.getRepository(OrderItem);
    const reviewRepo = em.getRepository(OrderReview);
    const outboxRepo = em.getRepository(OutboxEvent);

    // 1. StoreSetting (singleton id = 'default')
    let settingCreated = 0;
    let settingSkipped = 0;
    if (!(await settingRepo.findOne({ where: { id: 'default' } }))) {
      await settingRepo.save(
        settingRepo.create({
          id: 'default',
          store_name: 'Chuỗi Cửa Hàng Tiện Lợi CSM',
          hotline: '1900 6868',
          support_email: 'hotro@csm.vn',
          headquarters: '01 Võ Văn Ngân, Phường Linh Chiểu, TP. Thủ Đức, TP.HCM',
          opening_hours: 'Mở cửa 24/7 (Tất cả các ngày trong tuần)',
          base_shipping_fee: 15000,
          free_shipping_threshold: 100000,
          payment_timeout_minutes: 15,
          enable_cod: true,
          enable_momo: true,
          enable_zalopay: true,
          enable_atm: true,
          updated_by: admin.email,
        }),
      );
      settingCreated++;
    } else {
      settingSkipped++;
    }
    ctx.reports.push({
      database: 'csm_order',
      table: 'store_settings',
      created: settingCreated,
      skipped: settingSkipped,
      total: await settingRepo.count(),
      notes: 'Cấu hình hệ thống chuẩn toàn chuỗi (id="default")',
    });

    // 2. Sinh Orders + OrderItems + OutboxEvents với phân bố trạng thái thực tế:
    //    SHIPPED ~62%, PAID ~12%, CONFIRMED ~10%, DELIVERING ~6%, PENDING ~4%, CANCELLED ~6%
    const existingOrderIds = new Set((await orderRepo.find({ select: ['id'] })).map((o) => o.id));
    const ordersToInsert: Array<Partial<Order>> = [];
    const itemsToInsert: Array<Partial<OrderItem>> = [];
    const outboxToInsert: Array<Partial<OutboxEvent>> = [];
    const shippedForReview: Array<{ orderId: string; userId: string; userName: string; firstItemName: string; createdAt: Date }> = [];

    // Đảm bảo 6 đơn đầu tiên chắc chắn phủ đủ 6 OrderStatus & các trạng thái biên
    const forcedStatuses: OrderStatus[] = [
      OrderStatus.PENDING,
      OrderStatus.CONFIRMED,
      OrderStatus.PAID,
      OrderStatus.DELIVERING,
      OrderStatus.SHIPPED,
      OrderStatus.CANCELLED,
    ];

    for (let i = 0; i < profile.orderCount; i++) {
      const orderId = seedUuid(`order:v2:${i}`);
      if (existingOrderIds.has(orderId)) continue;

      const customer = ctx.customers[i % ctx.customers.length];
      const branchId = ctx.activeBranchIds[i % ctx.activeBranchIds.length];
      const status: OrderStatus =
        i < forcedStatuses.length
          ? forcedStatuses[i]
          : pickWeighted(rng, [
              { value: OrderStatus.SHIPPED, weight: 62 },
              { value: OrderStatus.PAID, weight: 12 },
              { value: OrderStatus.CONFIRMED, weight: 10 },
              { value: OrderStatus.DELIVERING, weight: 6 },
              { value: OrderStatus.CANCELLED, weight: 6 },
              { value: OrderStatus.PENDING, weight: 4 },
            ]);

      // Ràng buộc nghiệp vụ thanh toán hợp lệ:
      // - PENDING chỉ dùng thanh toán online (MOMO/ZALOPAY/ATM)
      // - CONFIRMED ưu tiên COD
      let paymentMethod: (typeof paymentMethods)[number] = pickWeighted(rng, [
        { value: 'COD', weight: 48 },
        { value: 'MOMO', weight: 24 },
        { value: 'ZALOPAY', weight: 16 },
        { value: 'ATM', weight: 12 },
      ]);
      if (status === OrderStatus.PENDING && paymentMethod === 'COD') paymentMethod = 'MOMO';
      if (status === OrderStatus.PAID && paymentMethod === 'COD') paymentMethod = 'ZALOPAY';

      const createdAt = i < 12 ? new Date(Date.now() - randInt(rng, 1, 6) * 3_600_000) : generateDistributedPastDate(rng);

      // Sinh 1–5 dòng sản phẩm / combo trong mỗi đơn
      const lineCount = pickWeighted(rng, [
        { value: 1, weight: 20 },
        { value: 2, weight: 32 },
        { value: 3, weight: 28 },
        { value: 4, weight: 14 },
        { value: 5, weight: 6 },
      ]);

      let subtotal = 0;
      let firstProductId = '';
      let firstProductQty = 1;
      let firstItemName = '';

      const useCombo = ctx.activeCombos.length > 0 && (i === 4 || i % 8 === 0);
      if (useCombo) {
        const combo = ctx.activeCombos[i % ctx.activeCombos.length];
        const qty = randInt(rng, 1, 2);
        const price = Number(combo.combo_price);
        subtotal += price * qty;
        firstItemName = combo.name;
        const snapshot = (combo.items || []).map((ci) => ({
          productId: ci.product_id,
          productName: ci.product_name || 'Sản phẩm combo',
          quantity: ci.quantity,
        }));
        if (snapshot[0]) {
          firstProductId = snapshot[0].productId;
          firstProductQty = snapshot[0].quantity * qty;
        }
        itemsToInsert.push({
          id: seedUuid(`order-item:${orderId}:combo`),
          order: { id: orderId } as Order,
          product_id: combo.id,
          product_name_snapshot: combo.name,
          price_snapshot: price,
          quantity: qty,
          item_type: 'COMBO',
          combo_id: combo.id,
          combo_items_snapshot: snapshot,
          created_at: createdAt,
        });
      }

      const prodLines = useCombo ? Math.max(0, lineCount - 1) : lineCount;
      for (let k = 0; k < prodLines; k++) {
        const prod = ctx.activeProducts[(i * 7 + k * 13) % ctx.activeProducts.length];
        const qty = randInt(rng, 1, 4);
        const unitPrice = Number(prod.base_price);
        subtotal += unitPrice * qty;
        if (!firstProductId) {
          firstProductId = prod.id;
          firstProductQty = qty;
        }
        if (!firstItemName) firstItemName = prod.name;

        itemsToInsert.push({
          id: seedUuid(`order-item:${orderId}:p:${k}`),
          order: { id: orderId } as Order,
          product_id: prod.id,
          product_name_snapshot: prod.name,
          price_snapshot: unitPrice,
          quantity: qty,
          item_type: 'PRODUCT',
          combo_id: null,
          combo_items_snapshot: null,
          created_at: createdAt,
        });
      }

      // Áp dụng voucher cho ~28% đơn hàng (đảm bảo cả USED và REFUNDED)
      let voucherCode: string | null = null;
      let discountAmount = 0;
      if (activeVouchers.length > 0 && (i === 5 || i % 4 === 1)) {
        const v = activeVouchers[i % activeVouchers.length];
        if (subtotal >= Number(v.min_order_value)) {
          voucherCode = v.code;
          discountAmount =
            v.discount_type === 'PERCENTAGE'
              ? Math.min(Number(v.max_discount_amount || 30000), Math.round((subtotal * Number(v.discount_value)) / 100))
              : Math.min(subtotal, Number(v.discount_value));
          voucherUsagesDraft.push({
            id: seedUuid(`vu:${orderId}:${v.id}`),
            voucher_id: v.id,
            user_id: customer.id,
            order_id: orderId,
            status: status === OrderStatus.CANCELLED ? UsageStatus.REFUNDED : UsageStatus.USED,
            created_at: createdAt,
          });
        }
      }

      // Ghi nhận flash_sale_purchases cho ~10% đơn hàng (đủ cả RESERVED và RELEASED)
      if (todayCampaign && todayFsItems.length > 0 && (i === 4 || i === 5 || i % 11 === 0)) {
        const fsItem = todayFsItems[i % todayFsItems.length];
        flashSalePurchasesDraft.push({
          id: seedUuid(`fsp:${orderId}:${fsItem.id}`),
          order_id: orderId,
          user_id: customer.id,
          campaign_id: todayCampaign.id,
          flash_sale_item_id: fsItem.id,
          product_id: fsItem.product_id,
          quantity: randInt(rng, 1, 2),
          sale_price: Number(fsItem.sale_price),
          status: status === OrderStatus.CANCELLED ? FlashSalePurchaseStatus.RELEASED : FlashSalePurchaseStatus.RESERVED,
          created_at: createdAt,
        });
      }

      // Ghi nhận stock_transaction tương ứng trạng thái đơn hàng (phủ đủ OUT, RESERVE, CANCEL_RESERVE, RETURN)
      if (firstProductId) {
        const stock = ctx.stocksByKey.get(`${firstProductId}::${branchId}`);
        if (stock) {
          let txType: TransactionType | null = null;
          if (status === OrderStatus.PENDING) txType = TransactionType.RESERVE;
          else if (status === OrderStatus.CONFIRMED || status === OrderStatus.PAID || status === OrderStatus.SHIPPED)
            txType = TransactionType.OUT;
          else if (status === OrderStatus.CANCELLED)
            txType = i % 2 === 0 ? TransactionType.CANCEL_RESERVE : TransactionType.RETURN;

          if (txType) {
            orderStockTxDraft.push({
              id: seedUuid(`tx:ord:${orderId}:${txType}`),
              stock_id: stock.id,
              type: txType,
              quantity: firstProductQty,
              reference_id: orderId,
              created_at: createdAt,
            });
          }
        }
      }

      const totalAmount = Math.max(0, subtotal - discountAmount);
      const confirmedAt = [OrderStatus.CONFIRMED, OrderStatus.PAID, OrderStatus.DELIVERING, OrderStatus.SHIPPED].includes(status)
        ? new Date(createdAt.getTime() + 5 * 60_000)
        : null;
      const paidAt =
        [OrderStatus.PAID, OrderStatus.DELIVERING, OrderStatus.SHIPPED].includes(status) && paymentMethod !== 'COD'
          ? new Date(createdAt.getTime() + 7 * 60_000)
          : null;
      const deliveringAt = [OrderStatus.DELIVERING, OrderStatus.SHIPPED].includes(status)
        ? new Date(createdAt.getTime() + 18 * 60_000)
        : null;
      const shippedAt = status === OrderStatus.SHIPPED ? new Date(createdAt.getTime() + 36 * 60_000) : null;
      const cancelledAt = status === OrderStatus.CANCELLED ? new Date(createdAt.getTime() + 12 * 60_000) : null;

      ordersToInsert.push({
        id: orderId,
        user_id: customer.id,
        branch_id: branchId,
        subtotal_amount: subtotal,
        discount_amount: discountAmount,
        total_amount: totalAmount,
        payment_method: paymentMethod,
        status,
        voucher_code: voucherCode,
        confirmed_at: confirmedAt,
        paid_at: paidAt,
        delivering_at: deliveringAt,
        shipped_at: shippedAt,
        cancelled_at: cancelledAt,
        packing_proof_urls:
          status === OrderStatus.DELIVERING || status === OrderStatus.SHIPPED
            ? [i % 2 === 0 ? MEDIA.proofs.packing1 : MEDIA.proofs.packing2]
            : null,
        delivery_proof_urls:
          status === OrderStatus.SHIPPED
            ? [i % 2 === 0 ? MEDIA.proofs.delivery1 : MEDIA.proofs.delivery2]
            : null,
        created_at: createdAt,
      });

      if (status === OrderStatus.SHIPPED) {
        shippedForReview.push({
          orderId,
          userId: customer.id,
          userName: customer.full_name || customer.email,
          firstItemName,
          createdAt,
        });
      }

      // OutboxEvent (~94% SENT, ~6% PENDING có retry & last_error)
      const isPendingOutbox = status === OrderStatus.PENDING || i % 20 === 0;
      outboxToInsert.push({
        id: seedUuid(`outbox:${orderId}`),
        event_type: status === OrderStatus.PENDING ? 'order.created' : 'order.status_changed',
        aggregate_id: orderId,
        payload: {
          orderId,
          userId: customer.id,
          branchId,
          status,
          totalAmount,
          paymentMethod,
          occurredAt: createdAt.toISOString(),
        },
        status: isPendingOutbox ? OutboxStatus.PENDING : OutboxStatus.SENT,
        attempts: isPendingOutbox ? randInt(rng, 0, 3) : 1,
        last_error: isPendingOutbox ? 'Transient AMQP connection reset (simulated seed)' : null,
        sent_at: isPendingOutbox ? null : new Date(createdAt.getTime() + 1500),
        created_at: createdAt,
      });
    }

    // Thêm sự kiện hệ thống có aggregate_id = NULL & sự kiện lịch sử từng lỗi trước khi gửi thành công (phủ 9/9 cột)
    const sysEvents = [
      { id: seedUuid('outbox:system:0'), attempts: 1, last_error: null },
      { id: seedUuid('outbox:system:retry-sample'), attempts: 2, last_error: 'Recovered after transient AMQP timeout (historical)' },
    ];
    for (let s = 0; s < sysEvents.length; s++) {
      const se = sysEvents[s];
      if (!(await outboxRepo.findOne({ where: { id: se.id } }))) {
        outboxToInsert.push({
          id: se.id,
          event_type: 'system.daily_summary',
          aggregate_id: null,
          payload: { source: 'seed', batch: s },
          status: OutboxStatus.SENT,
          attempts: se.attempts,
          last_error: se.last_error,
          sent_at: new Date(),
        });
      }
    }

    for (const chunk of chunkArray(ordersToInsert, 60)) {
      await orderRepo.createQueryBuilder().insert().into(Order).values(chunk).orIgnore().execute();
    }
    for (const chunk of chunkArray(itemsToInsert, 100)) {
      await itemRepo.createQueryBuilder().insert().into(OrderItem).values(chunk).orIgnore().execute();
    }
    for (const chunk of chunkArray(outboxToInsert, 100)) {
      await outboxRepo.createQueryBuilder().insert().into(OutboxEvent).values(chunk).orIgnore().execute();
    }

    // 3. OrderReviews trên các đơn SHIPPED (phân bố điểm thực tế: 5★ 55%, 4★ 25%, 3★ 12%, 2★ 5%, 1★ 3%)
    const existingReviewOrderIds = new Set((await reviewRepo.find({ select: ['order_id'] })).map((r) => r.order_id));
    const reviewsToInsert: Array<Partial<OrderReview>> = [];
    for (let i = 0; i < Math.min(profile.reviewCount, shippedForReview.length); i++) {
      const target = shippedForReview[i];
      if (existingReviewOrderIds.has(target.orderId)) continue;
      const rating = pickWeighted(rng, [
        { value: 5, weight: 55 },
        { value: 4, weight: 25 },
        { value: 3, weight: 12 },
        { value: 2, weight: 5 },
        { value: 1, weight: 3 },
      ]);
      reviewsToInsert.push({
        id: seedUuid(`review:${target.orderId}`),
        order_id: target.orderId,
        user_id: target.userId,
        customer_name: target.userName,
        rating,
        comment: pickOne(rng, REVIEW_COMMENTS_BY_RATING[rating]),
        purchased_item: i % 6 === 0 ? null : target.firstItemName,
        created_at: new Date(target.createdAt.getTime() + 2 * 3_600_000),
      });
    }
    for (const chunk of chunkArray(reviewsToInsert, 80)) {
      await reviewRepo.createQueryBuilder().insert().into(OrderReview).values(chunk).orIgnore().execute();
    }

    ctx.allSeededOrders = await orderRepo.find({ order: { created_at: 'DESC' } });

    ctx.reports.push({
      database: 'csm_order',
      table: 'orders',
      created: ordersToInsert.length,
      skipped: profile.orderCount - ordersToInsert.length,
      total: ctx.allSeededOrders.length,
      notes: 'Phân bố thực tế 62% SHIPPED, 12% PAID, 10% CONFIRMED, 6% DELIVERING, 6% CANCELLED, 4% PENDING',
    });
    ctx.reports.push({
      database: 'csm_order',
      table: 'order_items',
      created: itemsToInsert.length,
      skipped: 0,
      total: await itemRepo.count(),
      notes: '1–5 dòng/đơn, đủ cả PRODUCT và COMBO (có combo_items_snapshot)',
    });
    ctx.reports.push({
      database: 'csm_order',
      table: 'order_reviews',
      created: reviewsToInsert.length,
      skipped: 0,
      total: await reviewRepo.count(),
      notes: 'Đánh giá 1–5 sao theo phân bố thực tế, có cả purchased_item và NULL',
    });
    ctx.reports.push({
      database: 'csm_order',
      table: 'outbox_events',
      created: outboxToInsert.length,
      skipped: 0,
      total: await outboxRepo.count(),
      notes: 'Đủ SENT (~94%) & PENDING (~6%, có retry/last_error) + aggregate_id=NULL',
    });
  });

  // 4. Đồng bộ voucher_usages & flash_sale_purchases sang csm_discount
  await ctx.ds.discount.transaction(async (em) => {
    const vuRepo = em.getRepository(VoucherUsage);
    const fspRepo = em.getRepository(FlashSalePurchase);

    for (const chunk of chunkArray(voucherUsagesDraft, 100)) {
      await vuRepo.createQueryBuilder().insert().into(VoucherUsage).values(chunk).orIgnore().execute();
    }
    for (const chunk of chunkArray(flashSalePurchasesDraft, 100)) {
      await fspRepo.createQueryBuilder().insert().into(FlashSalePurchase).values(chunk).orIgnore().execute();
    }

    ctx.reports.push({
      database: 'csm_discount',
      table: 'voucher_usages',
      created: voucherUsagesDraft.length,
      skipped: 0,
      total: await vuRepo.count(),
      notes: 'Đủ USED và REFUNDED khớp 100% với orders',
    });
    ctx.reports.push({
      database: 'csm_discount',
      table: 'flash_sale_purchases',
      created: flashSalePurchasesDraft.length,
      skipped: 0,
      total: await fspRepo.count(),
      notes: 'Đủ RESERVED và RELEASED khớp 100% với orders',
    });
  });

  // 5. Đồng bộ stock_transactions theo đơn hàng sang csm_inventory
  await ctx.ds.inventory.transaction(async (em) => {
    const txRepo = em.getRepository(StockTransaction);
    for (const chunk of chunkArray(orderStockTxDraft, 100)) {
      await txRepo.createQueryBuilder().insert().into(StockTransaction).values(chunk).orIgnore().execute();
    }
    const txReport = ctx.reports.find((r) => r.table === 'stock_transactions');
    if (txReport) {
      txReport.created += orderStockTxDraft.length;
      txReport.total = await txRepo.count();
      txReport.notes = 'Đủ 5 TransactionType: IN, OUT, RESERVE, CANCEL_RESERVE, RETURN (có cả reference_id=NULL)';
    }
  });
}

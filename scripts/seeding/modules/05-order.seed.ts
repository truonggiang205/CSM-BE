import { CashRemittance } from '../../../apps/order-service/src/entities/cash-remittance.entity';
import { AppliedVoucher, Order, OrderStatus } from '../../../apps/order-service/src/entities/order.entity';
import { OrderItem } from '../../../apps/order-service/src/entities/order-item.entity';
import { OrderActivity, OrderActivityAction } from '../../../apps/order-service/src/entities/order-activity.entity';
import { OrderReview } from '../../../apps/order-service/src/entities/order-review.entity';
import { ProductReview } from '../../../apps/order-service/src/entities/product-review.entity';
import { OutboxEvent, OutboxStatus } from '../../../apps/order-service/src/entities/outbox-event.entity';
import { StoreSetting } from '../../../apps/order-service/src/entities/store-setting.entity';
import { VoucherUsage, UsageStatus } from '../../../apps/discount-service/src/entities/voucher-usage.entity';
import { FlashSalePurchase, FlashSalePurchaseStatus } from '../../../apps/discount-service/src/entities/flash-sale-purchase.entity';
import { ComboPurchase, ComboPurchaseStatus } from '../../../apps/discount-service/src/entities/combo-purchase.entity';
import { StockTransaction, TransactionType } from '../../../apps/inventory-service/src/entities/stock-transaction.entity';
import { Payment, PaymentStatus } from '../../../apps/payment-service/src/entities/payment.entity';
import { Voucher, VoucherScope } from '../../../apps/discount-service/src/entities/voucher.entity';
import { MEDIA, seedUuid } from '../config';
import {
  chunkArray,
  DELIVERY_ADDRESSES,
  DELIVERY_NOTES,
  generateDistributedPastDate,
  pickOne,
  pickWeighted,
  randInt,
  createRng,
  PRODUCT_REVIEW_COMMENTS_BY_RATING,
  REVIEW_COMMENTS_BY_RATING,
} from '../generators';
import { SeedContext } from '../types';
import { initialStockTransaction } from './03-inventory.seed';

const BASE_SHIPPING_FEE = 15000;
const FREE_SHIPPING_THRESHOLD = 100000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Đơn đã xong nằm rải rác nhiều tháng; đơn đang xử lý phải mới, không có đơn "đang giao" từ nửa năm trước */
function pickCreatedAt(rng: () => number, status: OrderStatus, forceToday: boolean): Date {
  const now = Date.now();
  if (status === OrderStatus.PENDING) return new Date(now - randInt(rng, 1, 10) * MINUTE);
  if (forceToday) {
    const startOfToday = new Date().setHours(0, 0, 0, 0);
    return new Date(Math.max(startOfToday, now - randInt(rng, 1, 6) * HOUR));
  }
  if (status === OrderStatus.DELIVERING) return new Date(now - randInt(rng, 25, 90) * MINUTE);
  if (status === OrderStatus.CONFIRMED || status === OrderStatus.PAID) {
    return new Date(now - randInt(rng, 10, 24 * 60) * MINUTE);
  }
  return generateDistributedPastDate(rng);
}

/** Tính tiền giảm giống discount-service (voucher freeship chỉ giảm tối đa bằng phí giao hàng) */
function computeDiscount(voucher: Voucher, subtotal: number, shippingFee: number): number {
  const value = Number(voucher.discount_value);
  if (voucher.is_freeship) return Math.min(value, shippingFee);
  if (voucher.discount_type === 'FIXED_AMOUNT') return Math.min(value, subtotal);
  const percent = Math.floor((subtotal * value) / 100);
  return Math.min(percent, Number(voucher.max_discount_amount) || percent, subtotal);
}

export async function seedOrderModule(ctx: SeedContext): Promise<void> {
  const { profile, rng } = ctx;
  const admin = ctx.usersByEmail.get('admin@csm.vn')!;
  const activeVouchers = Array.from(ctx.vouchersByCode.values()).filter(
    // Mã theo mặt hàng cần tính trên từng món, đơn mẫu chỉ dùng mã toàn đơn và freeship
    (v) => v.is_active && !v.owner_user_id && (!v.scope || v.scope === VoucherScope.ALL),
  );
  const todayCampaign = ctx.campaignsByName.get('Giờ Vàng Siêu Hời Hôm Nay');
  const todayFsItems = Array.from(ctx.flashSaleItemsByKey.entries())
    .filter(([k]) => todayCampaign && k.startsWith(`${todayCampaign.name}::`))
    .map(([, v]) => v);

  const paymentMethods = ['COD', 'MOMO', 'ZALOPAY', 'ATM'] as const;

  // Chuẩn bị dữ liệu đồng bộ sang csm_discount & csm_inventory sau khi insert orders
  const voucherUsagesDraft: Array<Partial<VoucherUsage>> = [];
  const flashSalePurchasesDraft: Array<Partial<FlashSalePurchase>> = [];
  const comboPurchasesDraft: Array<Partial<ComboPurchase>> = [];
  const orderStockTxDraft: Array<Partial<StockTransaction>> = [];
  const paymentsDraft: Array<Partial<Payment>> = [];
  /** Phần chênh cần bù để sổ kho khớp tồn: đã xuất (nhập thêm từng ấy), đang giữ chỗ, và tồn bù cho đơn giữ chỗ */
  const stockDeltas = new Map<string, { netOut: number; reserved: number; topUp: number }>();
  const voucherUses = new Map<string, number>();

  await ctx.ds.order.transaction(async (em) => {
    const settingRepo = em.getRepository(StoreSetting);
    const orderRepo = em.getRepository(Order);
    const itemRepo = em.getRepository(OrderItem);
    const reviewRepo = em.getRepository(OrderReview);
    const productReviewRepo = em.getRepository(ProductReview);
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
          base_shipping_fee: BASE_SHIPPING_FEE,
          free_shipping_threshold: FREE_SHIPPING_THRESHOLD,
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
    const activitiesToInsert: Array<Partial<OrderActivity>> = [];
    const outboxToInsert: Array<Partial<OutboxEvent>> = [];
    const shippedForReview: Array<{ orderId: string; userId: string; userName: string; firstItemName: string; createdAt: Date }> = [];

    // Đảm bảo các đơn đầu tiên chắc chắn phủ đủ 6 OrderStatus
    const forcedStatuses: OrderStatus[] = [
      OrderStatus.PENDING,
      OrderStatus.CONFIRMED,
      OrderStatus.PAID,
      OrderStatus.DELIVERING,
      OrderStatus.SHIPPED,
      OrderStatus.CANCELLED,
      // 3 đơn online bị huỷ: cần hoàn tiền, chưa trả tiền, đã hoàn tiền
      OrderStatus.CANCELLED,
      OrderStatus.CANCELLED,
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
      // - CONFIRMED chỉ dùng COD
      let paymentMethod: (typeof paymentMethods)[number] = pickWeighted(rng, [
        { value: 'COD', weight: 48 },
        { value: 'MOMO', weight: 24 },
        { value: 'ZALOPAY', weight: 16 },
        { value: 'ATM', weight: 12 },
      ]);
      if (status === OrderStatus.PENDING && paymentMethod === 'COD') paymentMethod = 'MOMO';
      if (status === OrderStatus.PAID && paymentMethod === 'COD') paymentMethod = 'ZALOPAY';
      if (i >= 6 && i < forcedStatuses.length && paymentMethod === 'COD') paymentMethod = 'MOMO';
      if (status === OrderStatus.CONFIRMED) paymentMethod = 'COD'; // đơn online đi thẳng PENDING -> PAID

      const createdAt = pickCreatedAt(rng, status, i < 12);
      const isToday = createdAt.getTime() >= new Date().setHours(0, 0, 0, 0);

      // Sinh 1–5 dòng sản phẩm / combo trong mỗi đơn
      const lineCount = pickWeighted(rng, [
        { value: 1, weight: 20 },
        { value: 2, weight: 32 },
        { value: 3, weight: 28 },
        { value: 4, weight: 14 },
        { value: 5, weight: 6 },
      ]);

      let subtotal = 0;
      let firstItemName = '';
      const stockNeeds = new Map<string, number>(); // product_id -> số lượng, đã tách combo thành từng món
      const need = (productId: string, quantity: number) =>
        stockNeeds.set(productId, (stockNeeds.get(productId) || 0) + quantity);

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
        for (const part of snapshot) need(part.productId, part.quantity * qty);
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
        comboPurchasesDraft.push({
          id: seedUuid(`combo-purchase:${orderId}`),
          order_id: orderId,
          combo_id: combo.id,
          quantity: qty,
          status: status === OrderStatus.CANCELLED ? ComboPurchaseStatus.RELEASED : ComboPurchaseStatus.RESERVED,
          created_at: createdAt,
        });
      }

      // Suất Giờ Vàng chỉ gắn với đơn đặt hôm nay (chiến dịch bắt đầu hôm nay); bảo đảm có cả RESERVED và RELEASED
      const fsItem =
        todayCampaign && todayFsItems.length > 0 && isToday && (i === 4 || i === 5 || i % 3 === 0)
          ? todayFsItems[i % todayFsItems.length]
          : null;
      if (fsItem) {
        const price = Number(fsItem.sale_price);
        subtotal += price;
        need(fsItem.product_id, 1);
        firstItemName = firstItemName || fsItem.product_name;
        itemsToInsert.push({
          id: seedUuid(`order-item:${orderId}:flash`),
          order: { id: orderId } as Order,
          product_id: fsItem.product_id,
          product_name_snapshot: fsItem.product_name,
          price_snapshot: price,
          quantity: 1,
          item_type: 'PRODUCT',
          combo_id: null,
          combo_items_snapshot: null,
          created_at: createdAt,
        });
        flashSalePurchasesDraft.push({
          id: seedUuid(`fsp:${orderId}:${fsItem.id}`),
          order_id: orderId,
          user_id: customer.id,
          campaign_id: todayCampaign!.id,
          flash_sale_item_id: fsItem.id,
          product_id: fsItem.product_id,
          quantity: 1,
          sale_price: price,
          status: status === OrderStatus.CANCELLED ? FlashSalePurchaseStatus.RELEASED : FlashSalePurchaseStatus.RESERVED,
          created_at: createdAt,
        });
      }

      const prodLines = useCombo ? Math.max(0, lineCount - 1) : lineCount;
      for (let k = 0; k < prodLines; k++) {
        const prod = ctx.activeProducts[(i * 7 + k * 13) % ctx.activeProducts.length];
        if (prod.id === fsItem?.product_id) continue;
        const unitPrice = Number(prod.base_price);
        const qty = unitPrice >= 100000 ? 1 : randInt(rng, 1, 4);
        subtotal += unitPrice * qty;
        need(prod.id, qty);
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

      const shippingFee = subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : BASE_SHIPPING_FEE;

      // Áp dụng voucher cho khoảng 1/4 số đơn, chỉ mã còn hiệu lực lúc đặt và còn lượt của khách đó
      let appliedVoucher: AppliedVoucher | null = null;
      let discountAmount = 0;
      if (i === 5 || i % 4 === 1) {
        const usable = activeVouchers.filter(
          (v) =>
            new Date(v.start_date) <= createdAt &&
            createdAt <= new Date(v.end_date) &&
            v.used_count < v.usage_limit &&
            subtotal >= Number(v.min_order_value) &&
            (voucherUses.get(`${v.id}::${customer.id}`) || 0) < v.max_usage_per_user &&
            computeDiscount(v, subtotal, shippingFee) > 0,
        );
        if (usable.length > 0) {
          const v = usable[i % usable.length];
          discountAmount = computeDiscount(v, subtotal, shippingFee);
          appliedVoucher = { code: v.code, kind: v.is_freeship ? 'FREESHIP' : 'ORDER', discountAmount };
          const useKey = `${v.id}::${customer.id}`;
          voucherUses.set(useKey, (voucherUses.get(useKey) || 0) + 1);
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

      const isOnline = paymentMethod !== 'COD';
      // Một nửa đơn online bị huỷ là đã trả tiền rồi mới huỷ, nên có giao dịch cần hoàn / đã hoàn tiền
      const cancelledAfterPaid = status === OrderStatus.CANCELLED && isOnline && i % 2 === 0;

      // Sổ kho theo đúng luồng thật: giữ chỗ -> xuất kho khi xác nhận/trả tiền -> huỷ thì bỏ giữ chỗ hoặc hoàn kho
      for (const [productId, quantity] of stockNeeds) {
        const stock = ctx.stocksByKey.get(`${productId}::${branchId}`);
        if (!stock) continue;
        const deducted = status !== OrderStatus.PENDING && (status !== OrderStatus.CANCELLED || !isOnline || cancelledAfterPaid);
        const flow: Array<[TransactionType, number]> = [[TransactionType.RESERVE, 0]];
        if (deducted) flow.push([TransactionType.OUT, 5 * MINUTE]);
        if (status === OrderStatus.CANCELLED) {
          flow.push([deducted ? TransactionType.RETURN : TransactionType.CANCEL_RESERVE, 12 * MINUTE]);
        }
        for (const [type, delay] of flow) {
          orderStockTxDraft.push({
            id: seedUuid(`tx:ord:${orderId}:${stock.id}:${type}`),
            stock_id: stock.id,
            type,
            quantity,
            reference_id: orderId,
            created_at: new Date(createdAt.getTime() + delay),
          });
        }
        const delta = stockDeltas.get(stock.id) || { netOut: 0, reserved: 0, topUp: 0 };
        if (status === OrderStatus.PENDING) {
          delta.reserved += quantity;
          const available = Number(stock.quantity) + delta.topUp - Number(stock.reserved_quantity) - delta.reserved;
          if (available < 0) delta.topUp -= available;
        } else if (status !== OrderStatus.CANCELLED) {
          delta.netOut += quantity;
        }
        stockDeltas.set(stock.id, delta);
      }

      const totalAmount = Math.max(0, subtotal + shippingFee - discountAmount);
      const confirmedAt = [OrderStatus.CONFIRMED, OrderStatus.PAID, OrderStatus.DELIVERING, OrderStatus.SHIPPED].includes(status)
        ? new Date(createdAt.getTime() + 5 * 60_000)
        : null;
      const paidAt =
        isOnline && (cancelledAfterPaid || [OrderStatus.PAID, OrderStatus.DELIVERING, OrderStatus.SHIPPED].includes(status))
          ? new Date(createdAt.getTime() + 7 * 60_000)
          : !isOnline && status === OrderStatus.SHIPPED
            ? new Date(createdAt.getTime() + 36 * 60_000) // COD thu tiền lúc giao xong
            : null;
      const deliveringAt = [OrderStatus.DELIVERING, OrderStatus.SHIPPED].includes(status)
        ? new Date(createdAt.getTime() + 18 * 60_000)
        : null;
      const shippedAt = status === OrderStatus.SHIPPED ? new Date(createdAt.getTime() + 36 * 60_000) : null;
      const cancelledAt = status === OrderStatus.CANCELLED ? new Date(createdAt.getTime() + 12 * 60_000) : null;

      if (isOnline) {
        const refunded = cancelledAfterPaid && i % 4 === 0;
        paymentsDraft.push({
          id: seedUuid(`payment:${orderId}`),
          order_id: orderId,
          branch_id: branchId,
          provider: 'SIMULATION',
          txn_ref: `SEED-${orderId}`,
          amount: totalAmount,
          status: refunded
            ? PaymentStatus.REFUNDED
            : cancelledAfterPaid
              ? PaymentStatus.REFUND_REQUIRED
              : paidAt
                ? PaymentStatus.COMPLETED
                : status === OrderStatus.CANCELLED
                  ? PaymentStatus.FAILED
                  : PaymentStatus.CREATED,
          provider_transaction_no: paidAt ? `SEED${orderId.slice(0, 8).toUpperCase()}` : null,
          response_code: paidAt ? '00' : status === OrderStatus.CANCELLED ? '24' : null,
          raw_response: paidAt ? { source: 'seed', paymentMethod } : null,
          note: cancelledAfterPaid ? 'Khách huỷ đơn sau khi đã thanh toán (dữ liệu demo)' : null,
          received_at: paidAt,
          refunded_at: refunded ? new Date(cancelledAt!.getTime() + 2 * HOUR) : null,
          refunded_by: refunded ? admin.id : null,
          created_at: createdAt,
        });
      }

      const packingPhotos = [i % 2 === 0 ? MEDIA.proofs.packing1 : MEDIA.proofs.packing2];
      const deliveryPhotos = [i % 2 === 0 ? MEDIA.proofs.delivery1 : MEDIA.proofs.delivery2];
      // Một đơn COD đã giao hụt một lần, đang chờ giao lại
      const failedReason = i === 1 ? 'Không liên lạc được với khách' : null;

      // Nhật ký: bước đóng gói và giao do nhân viên chi nhánh làm, bước nhận tiền online do cổng thanh toán báo về
      const staff = Array.from(ctx.usersByEmail.values()).find((u) => u.role === 'STAFF' && u.branch_id === branchId);
      const log = (key: string, at: Date, entry: Partial<OrderActivity>, bySystem = false) =>
        activitiesToInsert.push({
          id: seedUuid(`activity:${orderId}:${key}`),
          order_id: orderId,
          actor_id: bySystem ? null : (staff ?? admin).id,
          actor_email: bySystem ? null : (staff ?? admin).email,
          actor_role: bySystem ? 'SYSTEM' : (staff ?? admin).role,
          created_at: at,
          ...entry,
        });
      const readyStatus = isOnline ? OrderStatus.PAID : OrderStatus.CONFIRMED;
      if (isOnline && paidAt) {
        log('paid', paidAt, { action: OrderActivityAction.STATUS_CHANGED, from_status: OrderStatus.PENDING, to_status: OrderStatus.PAID }, true);
      }
      const startedAt = deliveringAt ?? (failedReason ? new Date(createdAt.getTime() + 6 * MINUTE) : null);
      if (startedAt) {
        log('packing', new Date(startedAt.getTime() - 2000), { action: OrderActivityAction.PROOF_UPLOADED, to_status: readyStatus, photo_urls: packingPhotos });
        log('delivering', startedAt, { action: OrderActivityAction.STATUS_CHANGED, from_status: readyStatus, to_status: OrderStatus.DELIVERING });
      }
      if (failedReason) {
        log('failed', new Date(createdAt.getTime() + 9 * MINUTE), {
          action: OrderActivityAction.DELIVERY_FAILED,
          from_status: OrderStatus.DELIVERING,
          to_status: readyStatus,
          reason: `${failedReason}: gọi 3 lần không nghe máy`,
        });
      }
      if (shippedAt) {
        log('delivery', new Date(shippedAt.getTime() - 2000), { action: OrderActivityAction.PROOF_UPLOADED, to_status: OrderStatus.DELIVERING, photo_urls: deliveryPhotos });
        log('shipped', shippedAt, { action: OrderActivityAction.STATUS_CHANGED, from_status: OrderStatus.DELIVERING, to_status: OrderStatus.SHIPPED });
      }

      ordersToInsert.push({
        id: orderId,
        user_id: customer.id,
        branch_id: branchId,
        subtotal_amount: subtotal,
        discount_amount: discountAmount,
        total_amount: totalAmount,
        payment_method: paymentMethod,
        status,
        voucher_code: appliedVoucher?.code ?? null,
        applied_vouchers: appliedVoucher ? [appliedVoucher] : null,
        recipient_name: customer.full_name || 'Khách CSM',
        recipient_phone: customer.phone || '0900000000',
        shipping_address: DELIVERY_ADDRESSES[i % DELIVERY_ADDRESSES.length],
        note: i % 3 === 0 ? DELIVERY_NOTES[i % DELIVERY_NOTES.length] : null,
        idempotency_key: `seed-${orderId}`,
        confirmed_at: confirmedAt,
        paid_at: paidAt,
        delivering_at: deliveringAt,
        shipped_at: shippedAt,
        cancelled_at: cancelledAt,
        pending_compensations: status === OrderStatus.CANCELLED ? [] : null,
        packing_proof_urls:
          status === OrderStatus.DELIVERING || status === OrderStatus.SHIPPED
            ? packingPhotos
            : null,
        delivery_proof_urls:
          status === OrderStatus.SHIPPED
            ? deliveryPhotos
            : null,
        delivery_failed_count: failedReason ? 1 : 0,
        delivery_failure_reason: failedReason,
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

      // Chỉ đơn vừa đặt mới còn sự kiện chờ gửi. Đơn cũ để PENDING thì order-service sẽ đẩy lại thông báo của nhiều tháng trước.
      const isPendingOutbox = status === OrderStatus.PENDING;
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
        attempts: isPendingOutbox ? 0 : 1,
        last_error: null,
        available_at: isPendingOutbox ? createdAt : null,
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

    // Tiền COD của các đơn giao xong trước hôm nay đã nộp về công ty, mỗi chi nhánh một phiếu;
    // đơn giao hôm nay còn giữ ở chi nhánh để demo bước công ty xác nhận nhận tiền
    const startOfToday = new Date().setHours(0, 0, 0, 0);
    const codByBranch = new Map<string, Array<Partial<Order>>>();
    for (const order of ordersToInsert) {
      if (order.payment_method !== 'COD' || !order.shipped_at || order.shipped_at.getTime() >= startOfToday) continue;
      codByBranch.set(order.branch_id!, [...(codByBranch.get(order.branch_id!) || []), order]);
    }
    const remittances = Array.from(codByBranch, ([branchId, orders]) => {
      const id = seedUuid(`remittance:${orders[0].id}`);
      orders.forEach((order) => (order.remittance_id = id));
      return {
        id,
        branch_id: branchId,
        amount: orders.reduce((sum, order) => sum + Number(order.total_amount), 0),
        order_count: orders.length,
        note: 'Nộp tiền COD các ngày trước (dữ liệu demo)',
        received_by: admin.email,
        created_at: new Date(startOfToday),
      };
    });
    if (remittances.length > 0) {
      await em.createQueryBuilder().insert().into(CashRemittance).values(remittances).orIgnore().execute();
    }
    ctx.reports.push({
      database: 'csm_order',
      table: 'cash_remittances',
      created: remittances.length,
      skipped: 0,
      total: await em.getRepository(CashRemittance).count(),
      notes: 'COD giao trước hôm nay đã nộp về công ty',
    });

    for (const chunk of chunkArray(ordersToInsert, 60)) {
      await orderRepo.createQueryBuilder().insert().into(Order).values(chunk).orIgnore().execute();
    }
    for (const chunk of chunkArray(itemsToInsert, 100)) {
      await itemRepo.createQueryBuilder().insert().into(OrderItem).values(chunk).orIgnore().execute();
    }
    for (const chunk of chunkArray(outboxToInsert, 100)) {
      await outboxRepo.createQueryBuilder().insert().into(OutboxEvent).values(chunk).orIgnore().execute();
    }

    for (const chunk of chunkArray(activitiesToInsert, 100)) {
      await em.createQueryBuilder().insert().into(OrderActivity).values(chunk).orIgnore().execute();
    }
    ctx.reports.push({
      database: 'csm_order',
      table: 'order_activities',
      created: activitiesToInsert.length,
      skipped: 0,
      total: await em.getRepository(OrderActivity).count(),
      notes: 'Ai đóng gói, ai giao, ai báo giao không thành công',
    });

    /** Cửa hàng trả lời đánh giá đầu tiên và các đánh giá thấp; đánh giá còn lại để admin thử trả lời */
    const storeReply = (replied: boolean, at: Date) => ({
      admin_reply: replied ? 'CSM cảm ơn bạn đã góp ý, cửa hàng đã ghi nhận để phục vụ tốt hơn.' : null,
      replied_at: replied ? at : null,
      replied_by: replied ? admin.email : null,
    });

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
      const createdAt = new Date(Math.min(Date.now(), target.createdAt.getTime() + 2 * HOUR));
      reviewsToInsert.push({
        id: seedUuid(`review:${target.orderId}`),
        order_id: target.orderId,
        user_id: target.userId,
        customer_name: target.userName,
        rating,
        comment: pickOne(rng, REVIEW_COMMENTS_BY_RATING[rating]),
        purchased_item: i % 6 === 0 ? null : target.firstItemName,
        ...storeReply(i === 0 || rating <= 2, createdAt),
        created_at: createdAt,
      });
    }
    for (const chunk of chunkArray(reviewsToInsert, 80)) {
      await reviewRepo.createQueryBuilder().insert().into(OrderReview).values(chunk).orIgnore().execute();
    }

    // 4. ProductReviews: món lẻ đầu tiên của các đơn SHIPPED, mỗi khách một đánh giá cho mỗi sản phẩm.
    // Bộ sinh ngẫu nhiên riêng để không làm đổi dữ liệu của các bước sau.
    const productRng = createRng(20260112);
    const firstProductByOrder = new Map<string, Partial<OrderItem>>();
    for (const item of itemsToInsert) {
      const orderId = (item.order as Order).id;
      if (item.item_type !== 'COMBO' && !firstProductByOrder.has(orderId)) firstProductByOrder.set(orderId, item);
    }
    const reviewedPairs = new Set<string>();
    const productReviewsToInsert: Array<Partial<ProductReview>> = [];
    for (const target of shippedForReview) {
      const item = firstProductByOrder.get(target.orderId);
      const pair = `${target.userId}:${item?.product_id}`;
      if (!item || reviewedPairs.has(pair) || productReviewsToInsert.length >= profile.reviewCount) continue;
      reviewedPairs.add(pair);
      const rating = pickWeighted(productRng, [
        { value: 5, weight: 50 },
        { value: 4, weight: 28 },
        { value: 3, weight: 13 },
        { value: 2, weight: 6 },
        { value: 1, weight: 3 },
      ]);
      const createdAt = new Date(Math.min(Date.now(), target.createdAt.getTime() + 24 * HOUR));
      productReviewsToInsert.push({
        id: seedUuid(`product-review:${pair}`),
        product_id: item.product_id,
        product_name: item.product_name_snapshot,
        user_id: target.userId,
        order_id: target.orderId,
        customer_name: target.userName,
        rating,
        comment: pickOne(productRng, PRODUCT_REVIEW_COMMENTS_BY_RATING[rating]),
        ...storeReply(productReviewsToInsert.length === 0 || rating <= 2, createdAt),
        created_at: createdAt,
      });
    }
    for (const chunk of chunkArray(productReviewsToInsert, 80)) {
      await productReviewRepo.createQueryBuilder().insert().into(ProductReview).values(chunk).orIgnore().execute();
    }
    ctx.reports.push({
      database: 'csm_order',
      table: 'product_reviews',
      created: productReviewsToInsert.length,
      skipped: 0,
      total: await productReviewRepo.count(),
      notes: 'Đánh giá theo sản phẩm của khách đã nhận hàng, đánh giá thấp có câu trả lời của cửa hàng',
    });

    const seededIds = new Set(Array.from({ length: profile.orderCount }, (_, i) => seedUuid(`order:v2:${i}`)));
    const allOrders = await orderRepo.find({ order: { created_at: 'DESC' } });
    ctx.allSeededOrders = allOrders.filter((o) => seededIds.has(o.id));

    ctx.reports.push({
      database: 'csm_order',
      table: 'orders',
      created: ordersToInsert.length,
      skipped: profile.orderCount - ordersToInsert.length,
      total: allOrders.length,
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
      notes: 'SENT; chỉ đơn vừa đặt còn PENDING + sự kiện hệ thống aggregate_id=NULL',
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

    for (const chunk of chunkArray(comboPurchasesDraft, 100)) {
      await em.createQueryBuilder().insert().into(ComboPurchase).values(chunk).orIgnore().execute();
    }

    // used_count không được nhỏ hơn số lượt dùng thật trong voucher_usages
    if (voucherUsagesDraft.length > 0) {
      await em.query(
        `UPDATE vouchers v
         JOIN (SELECT voucher_id, COUNT(*) AS used FROM voucher_usages WHERE status = 'USED' GROUP BY voucher_id) u
           ON u.voucher_id = v.id
         SET v.used_count = GREATEST(v.used_count, u.used)`,
      );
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
    ctx.reports.push({
      database: 'csm_discount',
      table: 'combo_purchases',
      created: comboPurchasesDraft.length,
      skipped: 0,
      total: await em.getRepository(ComboPurchase).count(),
      notes: 'Khớp các dòng COMBO trong order_items',
    });
  });

  // 5. Đồng bộ stock_transactions theo đơn hàng sang csm_inventory
  await ctx.ds.inventory.transaction(async (em) => {
    const txRepo = em.getRepository(StockTransaction);
    for (const chunk of chunkArray(orderStockTxDraft, 100)) {
      await txRepo.createQueryBuilder().insert().into(StockTransaction).values(chunk).orIgnore().execute();
    }
    // Bù sổ kho: phần đã bán phải từng được nhập, phần đang giữ chỗ phải hiện ở reserved_quantity
    for (const [stockId, { netOut, reserved, topUp }] of stockDeltas) {
      if (netOut + topUp > 0) {
        const received = initialStockTransaction(stockId, netOut + topUp);
        await em.query(
          `INSERT INTO stock_transactions (id, stock_id, type, quantity, reference_id, created_at) VALUES (?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE quantity = quantity + ?`,
          [received.id, stockId, received.type, received.quantity, received.reference_id, received.created_at, received.quantity],
        );
      }
      if (reserved + topUp > 0) {
        await em.query('UPDATE stocks SET quantity = quantity + ?, reserved_quantity = reserved_quantity + ? WHERE id = ?', [
          topUp,
          reserved,
          stockId,
        ]);
      }
    }

    const txReport = ctx.reports.find((r) => r.table === 'stock_transactions');
    if (txReport) {
      txReport.created += orderStockTxDraft.length;
      txReport.total = await txRepo.count();
      txReport.notes = 'Đủ 5 TransactionType: IN, OUT, RESERVE, CANCEL_RESERVE, RETURN (có cả reference_id=NULL)';
    }
  });

  // 6. Sổ giao dịch thanh toán của các đơn online
  await ctx.ds.payment.transaction(async (em) => {
    const paymentRepo = em.getRepository(Payment);
    for (const chunk of chunkArray(paymentsDraft, 100)) {
      await paymentRepo.createQueryBuilder().insert().into(Payment).values(chunk).orIgnore().execute();
    }
    ctx.reports.push({
      database: 'csm_payment',
      table: 'payments',
      created: paymentsDraft.length,
      skipped: 0,
      total: await paymentRepo.count(),
      notes: 'Mỗi đơn online một giao dịch: chờ trả, thành công, thất bại, cần hoàn và đã hoàn tiền',
    });
  });
}

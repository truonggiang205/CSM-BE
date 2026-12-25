import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  HttpException,
  HttpStatus,
  UseGuards,
  UseFilters,
  UseInterceptors,
  UploadedFiles,
  Req,
  Optional,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, LessThan, Not, In } from 'typeorm';
import { randomUUID } from 'crypto';
import axios from 'axios';
import { EVENT_TYPES, requireEnv } from '@csm/config';
import { OrderActivityDraft, OrderEventsService } from './messaging/order-events.service';
import { AppliedVoucher, CompensationStep, Order, OrderStatus } from './entities/order.entity';
import { OrderItem } from './entities/order-item.entity';
import { OrderActivityAction } from './entities/order-activity.entity';
import { OrderReview } from './entities/order-review.entity';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { MulterExceptionFilter } from './filters/multer-exception.filter';
import { callInventory, fetchOpenReservations, undoStock, withRetry } from './utils/inventory-client';
import { MAX_PROOF_FILES, MAX_PROOF_SIZE, saveProofImages } from './utils/proof-storage';
import {
  StoreSettingsService,
  computeShippingFee,
  defaultStoreSettings,
  isPaymentMethodEnabled,
} from './settings/store-settings.service';

import { CreateOrderDto, MAX_LINE_QUANTITY, UpdateOrderStatusDto } from './dto/create-order.dto';
import { DELIVERY_FAILURE_LABEL, DeliveryFailureDto, DeliveryFailureReason } from './dto/delivery-failure.dto';
import { QueryOrderDto, QueryMyOrderDto } from './dto/query-order.dto';

const INVENTORY_SERVICE_URL = process.env.INVENTORY_SERVICE_URL || 'http://localhost:3003';
/** Hàng giữ lâu hơn mức này mà không có đơn tương ứng thì coi là phần sót lại của lần đặt hàng dở dang */
const ORPHAN_RESERVATION_MINUTES = 5;
/** Lâu hơn thời gian lệnh huỷ tự thử lại, để job không chạy chồng lên lệnh huỷ đang làm dở */
const COMPENSATION_RETRY_AFTER_MS = 60_000;
const PRODUCT_SERVICE_URL = process.env.PRODUCT_SERVICE_URL || 'http://localhost:3002';
const AUTH_SERVICE_URL = process.env.AUTH_SERVICE_URL || 'http://localhost:3001';
const PAYMENT_SERVICE_URL = process.env.PAYMENT_SERVICE_URL || 'http://localhost:3005';
const DISCOUNT_SERVICE_URL = process.env.DISCOUNT_SERVICE_URL || 'http://localhost:3007';

/** Số phút tối đa chờ khách thanh toán online trước khi hệ thống tự huỷ đơn và trả hàng đang giữ về kho. */
export function getPaymentTimeoutMinutes(): number {
  const v = Number(process.env.ORDER_PAYMENT_TIMEOUT_MINUTES);
  return Number.isFinite(v) && v > 0 ? v : 15;
}

function getExpiryCheckIntervalMs(): number {
  const v = Number(process.env.ORDER_EXPIRY_CHECK_INTERVAL_MS);
  return Number.isFinite(v) && v >= 5000 ? v : 60_000;
}

/** Điều kiện SQL "chưa thanh toán": online chờ cổng (PENDING) hoặc COD chưa giao xong nên chưa thu tiền. */
const COD_ORDER_SQL = "UPPER(COALESCE(order.payment_method, 'COD')) = 'COD'";
const UNPAID_ORDER_SQL =
  `(order.status = 'PENDING' OR (${COD_ORDER_SQL} AND (order.status = 'CONFIRMED' OR (order.status = 'DELIVERING' AND order.paid_at IS NULL))))`;
/** Đơn đã có tiền. Khớp với isOrderPaid(): COD đang giao chỉ tính khi đã ghi nhận thu tiền (đơn theo luồng cũ) */
const PAID_ORDER_SQL =
  `(order.status IN ('PAID', 'SHIPPED') OR (order.status = 'DELIVERING' AND (NOT ${COD_ORDER_SQL} OR order.paid_at IS NOT NULL)))`;

function isCodOrder(order: Pick<Order, 'payment_method'>): boolean {
  return (order.payment_method || 'COD').toUpperCase() === 'COD';
}

/** Đơn đã có tiền: online trả qua cổng, COD thu khi giao xong (hoặc đã thu trước theo luồng cũ) */
function isOrderPaid(order: Pick<Order, 'status' | 'payment_method' | 'paid_at'>): boolean {
  if (order.status === OrderStatus.PAID || order.status === OrderStatus.SHIPPED) return true;
  return order.status === OrderStatus.DELIVERING && (!isCodOrder(order) || Boolean(order.paid_at));
}

/** Người thực hiện để ghi nhật ký; gọi nội bộ (cổng thanh toán, job tự huỷ) thì ghi là hệ thống */
function activityActor(req: any): Pick<OrderActivityDraft, 'actor_id' | 'actor_email' | 'actor_role'> {
  const user = req?.user;
  if (!user?.role || user.role === 'SYSTEM') return { actor_id: null, actor_email: null, actor_role: 'SYSTEM' };
  return { actor_id: String(user.id || user.sub || '') || null, actor_email: user.email || null, actor_role: user.role };
}

/** Đơn chưa kết thúc: còn chờ thanh toán, chuẩn bị hoặc đang giao */
const ACTIVE_ORDER_STATUSES = [OrderStatus.PENDING, OrderStatus.CONFIRMED, OrderStatus.PAID, OrderStatus.DELIVERING];

/** Gộp các dòng trùng mã. Giới hạn mua mỗi khách tính theo món, để lẻ thành nhiều dòng thì bị tính sai. */
function mergeLines<T extends { quantity: number }>(lines: T[] | undefined, idOf: (line: T) => string): T[] {
  const merged = new Map<string, T>();
  for (const line of lines || []) {
    const id = String(idOf(line));
    const quantity = (merged.get(id)?.quantity || 0) + (Number(line.quantity) || 1);
    if (quantity > MAX_LINE_QUANTITY) {
      throw new HttpException(`Mỗi sản phẩm hoặc combo đặt tối đa ${MAX_LINE_QUANTITY}`, HttpStatus.BAD_REQUEST);
    }
    merged.set(id, { ...line, quantity });
  }
  return Array.from(merged.values());
}

function formatVnd(amount: number): string {
  return `${new Intl.NumberFormat('vi-VN').format(Math.round(amount))}đ`;
}

/** Số lượng từng sản phẩm thực tế ra khỏi kho: món lẻ + các món nằm trong combo */
function aggregateInventoryItems(orderItems: OrderItem[] | undefined) {
  const qtyMap = new Map<string, number>();
  const add = (productId: string, quantity: number) => qtyMap.set(productId, (qtyMap.get(productId) || 0) + quantity);
  for (const item of orderItems || []) {
    if (item.item_type === 'COMBO' && Array.isArray(item.combo_items_snapshot)) {
      for (const ci of item.combo_items_snapshot) {
        add(ci.productId, (Number(ci.quantity) || 1) * (Number(item.quantity) || 1));
      }
    } else {
      add(item.product_id, Number(item.quantity) || 1);
    }
  }
  return Array.from(qtyMap.entries()).map(([productId, quantity]) => ({ productId, quantity }));
}

/** Những phần phải trả lại khi huỷ đơn. Đơn PENDING mới giữ hàng, kho đã nhả trước khi đổi trạng thái. */
function requiredCompensations(order: Order, oldStatus: OrderStatus): CompensationStep[] {
  const items = order.items || [];
  const steps: CompensationStep[] = [];
  if (oldStatus !== OrderStatus.PENDING) steps.push('STOCK');
  const paidOnline = !isCodOrder(order) && (oldStatus === OrderStatus.PAID || oldStatus === OrderStatus.DELIVERING);
  if (paidOnline && Number(order.total_amount) !== 0) steps.push('REFUND');
  if (order.voucher_code) steps.push('VOUCHER');
  if (items.some((item) => item.item_type !== 'COMBO')) steps.push('FLASH_SALE');
  if (items.some((item) => item.item_type === 'COMBO' && item.combo_id)) steps.push('COMBO');
  return steps;
}

/** Đọc danh sách trạng thái cách nhau dấu phẩy, ví dụ CONFIRMED,PAID */
function parseStatuses(raw: string): OrderStatus[] {
  const valid = Object.values(OrderStatus);
  const list = raw
    .split(',')
    .map((x) => x.trim().toUpperCase() as OrderStatus)
    .filter((x) => valid.includes(x));
  if (list.length === 0) {
    throw new HttpException('Trạng thái đơn hàng không hợp lệ', HttpStatus.BAD_REQUEST);
  }
  return list;
}

@Controller('orders')
export class OrderController implements OnModuleInit, OnModuleDestroy {
  private expiryTimer?: NodeJS.Timeout;
  private expiryRunning = false;
  private compensationRunning = false;

  constructor(
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
    @InjectRepository(OrderItem)
    private readonly orderItemRepository: Repository<OrderItem>,
    @Optional()
    @InjectRepository(OrderReview)
    private readonly orderReviewRepository?: Repository<OrderReview>,
    @Optional()
    private readonly storeSettings?: StoreSettingsService,
    @Optional()
    private readonly orderEvents?: OrderEventsService,
  ) {}

  /** Cấu hình cửa hàng hiện hành (không có service, vd. unit test cũ, thì dùng mặc định). */
  private async getSettings() {
    return this.storeSettings ? this.storeSettings.get() : defaultStoreSettings();
  }

  onModuleInit() {
    // Không chạy job nền khi chạy unit test (jest đặt NODE_ENV=test)
    if (process.env.NODE_ENV === 'test' || process.env.ORDER_EXPIRY_JOB === 'off') return;
    this.expiryTimer = setInterval(() => {
      this.expireUnpaidOrders().catch((e) =>
        console.error('[OrderService] Job tự huỷ đơn quá hạn thanh toán lỗi:', e?.message || e),
      );
      this.reconcileReservations().catch((e) =>
        console.error('[OrderService] Job đối soát hàng giữ lỗi:', e?.message || e),
      );
      this.resumeCompensations().catch((e) =>
        console.error('[OrderService] Job làm nốt phần hoàn trả của đơn đã huỷ lỗi:', e?.message || e),
      );
    }, getExpiryCheckIntervalMs());
    this.expiryTimer.unref?.();
    console.log('[OrderService] Bật job tự huỷ đơn thanh toán online quá hạn (thời gian chờ lấy từ trang Cài đặt)');
  }

  onModuleDestroy() {
    if (this.expiryTimer) clearInterval(this.expiryTimer);
  }

  /**
   * SAGA TIMEOUT: tìm các đơn thanh toán online (MoMo / VNPay / thẻ ATM) vẫn PENDING quá hạn
   * và huỷ chúng qua đúng luồng huỷ đơn thường (release-stock, hoàn voucher, suất Giờ Vàng, combo).
   * Trả về danh sách mã đơn đã huỷ.
   */
  async expireUnpaidOrders(now: Date = new Date()): Promise<string[]> {
    if (this.expiryRunning) return [];
    this.expiryRunning = true;
    try {
      const timeoutMinutes = this.storeSettings
        ? (await this.storeSettings.get()).paymentTimeoutMinutes
        : getPaymentTimeoutMinutes();
      const cutoff = new Date(now.getTime() - timeoutMinutes * 60_000);
      const expired = await this.orderRepository.find({
        where: {
          status: OrderStatus.PENDING,
          // Đơn COD được xác nhận ngay khi đặt; chỉ đơn thanh toán online mới nằm ở PENDING chờ cổng thanh toán
          payment_method: Not('COD'),
          created_at: LessThan(cutoff),
        },
        select: ['id'],
        take: 100,
      });

      const internalReq = { headers: { 'x-internal-secret': process.env.INTERNAL_SECRET || '' } };
      const cancelled: string[] = [];
      for (const { id } of expired) {
        try {
          // Kiểm tra lại ngay trước khi huỷ: đơn có thể vừa được thanh toán (PAID) sau lần quét
          const fresh = await this.orderRepository.findOne({ where: { id } });
          if (!fresh || fresh.status !== OrderStatus.PENDING) continue;
          await this.updateOrderStatus(id, { status: OrderStatus.CANCELLED } as UpdateOrderStatusDto, internalReq);
          cancelled.push(id);
          console.log(`[OrderService] Tự huỷ đơn ${id}: quá ${timeoutMinutes} phút chưa thanh toán`);
        } catch (err: any) {
          // Đơn có thể vừa được thanh toán / huỷ ở nơi khác -> bỏ qua, lần quét sau sẽ thử lại nếu vẫn PENDING
          console.warn(`[OrderService] Không tự huỷ được đơn ${id}:`, err?.message || err);
        }
      }
      return cancelled;
    } finally {
      this.expiryRunning = false;
    }
  }

  /**
   * ĐỐI SOÁT SAGA: service dừng giữa chừng có thể để lại hàng đang giữ. So từng lượt giữ còn treo với đơn hàng:
   *  - không có đơn, hoặc đơn đã huỷ -> nhả hàng về kho
   *  - đơn đã xác nhận / thanh toán nhưng chưa trừ kho -> trừ kho nốt
   *  - đơn đang chờ thanh toán -> để nguyên, job tự huỷ quá hạn lo phần này
   */
  async reconcileReservations(): Promise<{ released: string[]; deducted: string[] }> {
    const result = { released: [] as string[], deducted: [] as string[] };
    const reservations = await fetchOpenReservations(ORPHAN_RESERVATION_MINUTES);
    if (reservations.length === 0) return result;

    const orders = await this.orderRepository.find({
      where: { id: In(reservations.map((x) => x.referenceId)) },
      select: ['id', 'status'],
    });
    const statusById = new Map(orders.map((o) => [o.id, o.status]));

    for (const { referenceId, branchId, items } of reservations) {
      const status = statusById.get(referenceId);
      if (status === OrderStatus.PENDING) continue;
      const shouldRelease = !status || status === OrderStatus.CANCELLED;
      try {
        await callInventory(shouldRelease ? 'release-stock' : 'confirm-deduct', branchId, referenceId, items);
        (shouldRelease ? result.released : result.deducted).push(referenceId);
        console.warn(`[OrderService] Đối soát kho: ${shouldRelease ? 'nhả hàng' : 'trừ kho'} cho mã ${referenceId}`);
      } catch (err: any) {
        console.warn(`[OrderService] Đối soát kho cho mã ${referenceId} chưa được:`, err?.message || err);
      }
    }
    return result;
  }

  /**
   * Chạy các bước hoàn trả của một đơn đã huỷ, trả về những bước chưa xong.
   * Mọi bước đều idempotent theo mã đơn ở service nhận nên gọi lại không hoàn hai lần.
   */
  private async runCompensations(order: Order, steps: CompensationStep[]): Promise<CompensationStep[]> {
    const options = { headers: { 'x-internal-secret': process.env.INTERNAL_SECRET || '' }, timeout: 5000 };
    const actions: Record<CompensationStep, () => Promise<unknown>> = {
      STOCK: () => callInventory('return-stock', order.branch_id, order.id, aggregateInventoryItems(order.items)),
      REFUND: () => axios.post(`${PAYMENT_SERVICE_URL}/payments/refund-required`, { orderId: order.id }, options),
      VOUCHER: () =>
        axios.post(
          `${DISCOUNT_SERVICE_URL}/discounts/vouchers/release`,
          {
            // Đơn cũ chỉ có một mã nằm ở voucher_code
            codes: order.applied_vouchers?.map((v) => v.code) ?? [order.voucher_code],
            userId: order.user_id,
            orderId: order.id,
          },
          options,
        ),
      // Trả đúng số suất đơn này đã giữ, về đúng ca kể cả ca đã kết thúc -> khách được mua lại
      FLASH_SALE: () => axios.post(`${DISCOUNT_SERVICE_URL}/flash-sales/release`, { orderId: order.id }, options),
      COMBO: () =>
        axios.post(
          `${DISCOUNT_SERVICE_URL}/combos/rollback-purchase`,
          {
            orderId: order.id,
            combos: (order.items || [])
              .filter((item) => item.item_type === 'COMBO' && item.combo_id)
              .map((item) => ({ comboId: item.combo_id, quantity: item.quantity })),
          },
          options,
        ),
    };

    const results = await Promise.all(
      steps.map(async (step) => {
        try {
          await withRetry(actions[step]);
          return null;
        } catch (err: any) {
          console.error(`[OrderService] Bước hoàn trả ${step} của đơn ${order.id} chưa xong:`, err?.message || err);
          return step;
        }
      }),
    );
    return results.filter((step): step is CompensationStep => step !== null);
  }

  /** Làm nốt các bước hoàn trả còn thiếu của đơn đã huỷ (service đích tạm ngưng, hoặc order-service dừng giữa chừng) */
  async resumeCompensations(now: Date = new Date()): Promise<string[]> {
    if (this.compensationRunning) return [];
    this.compensationRunning = true;
    try {
      const orders = await this.orderRepository
        .createQueryBuilder('order')
        .addSelect('order.pending_compensations')
        .leftJoinAndSelect('order.items', 'items')
        .where('order.status = :status', { status: OrderStatus.CANCELLED })
        .andWhere('order.cancelled_at < :before', { before: new Date(now.getTime() - COMPENSATION_RETRY_AFTER_MS) })
        .andWhere('JSON_LENGTH(order.pending_compensations) > 0')
        .orderBy('order.cancelled_at', 'DESC')
        .take(50)
        .getMany();

      const finished: string[] = [];
      for (const order of orders) {
        const remaining = await this.runCompensations(order, order.pending_compensations || []);
        await this.orderRepository.update({ id: order.id }, { pending_compensations: remaining });
        if (remaining.length > 0) continue;
        finished.push(order.id);
        console.log(`[OrderService] Đã làm nốt phần hoàn trả của đơn ${order.id}`);
      }
      return finished;
    } finally {
      this.compensationRunning = false;
    }
  }

  @Get('health')
  async getHealth() {
    // Healthcheck không phụ thuộc RabbitMQ: broker tạm sập thì đơn vẫn đặt được, sự kiện chờ trong outbox
    const messaging = this.orderEvents
      ? {
          rabbitmq: this.orderEvents.isConnected() ? 'connected' : 'disconnected',
          pendingEvents: await this.orderEvents.countPending().catch(() => null),
        }
      : undefined;
    return { status: 'ok', service: 'order-service', messaging };
  }

  @UseGuards(JwtAuthGuard)

  @Post()
  async createOrder(@Req() req: any, @Body() dto: CreateOrderDto) {
    const { branchId, shippingAddress, recipientName, recipientPhone, note, paymentMethod, voucherCode, voucherCodes } = dto;
    const userId = req.user?.id || req.headers['x-user-id'] || 'anonymous';
    const orderId = randomUUID();

    // Khách bấm đặt hai lần hoặc trình duyệt gửi lại do mạng chậm: trả về đơn đã tạo, không tạo đơn mới
    const idempotencyKey = this.readIdempotencyKey(req);
    if (idempotencyKey) {
      const existing = await this.findOrderByIdempotencyKey(String(userId), idempotencyKey);
      if (existing) return this.buildCreateResponse(existing, req, true);
    }

    const items = mergeLines(dto.items, (i) => i.productId);
    const combos = mergeLines(dto.combos, (c) => c.comboId);
    if (items.length === 0 && combos.length === 0) {
      throw new HttpException('Đơn hàng phải có ít nhất 1 sản phẩm hoặc combo', HttpStatus.BAD_REQUEST);
    }

    // --- BƯỚC 0.0: PHƯƠNG THỨC THANH TOÁN PHẢI ĐANG ĐƯỢC BẬT Ở TRANG CÀI ĐẶT ---
    const settings = await this.getSettings();
    if (!isPaymentMethodEnabled(paymentMethod, settings)) {
      throw new HttpException(
        'Phương thức thanh toán này đang tạm ngưng, vui lòng chọn phương thức khác',
        HttpStatus.BAD_REQUEST,
      );
    }

    // --- BƯỚC 0.1: XÁC THỰC CHI NHÁNH TỒN TẠI VÀ ĐANG HOẠT ĐỘNG (INVENTORY SERVICE) ---
    let branch: any;
    try {
      branch = (await axios.get(`${INVENTORY_SERVICE_URL}/branches/${branchId}`)).data;
      if (!branch?.id) throw new Error('Branch not found');
    } catch {
      throw new HttpException(
        `Chi nhánh với ID '${branchId}' không tồn tại trong hệ thống`,
        HttpStatus.BAD_REQUEST,
      );
    }
    if (branch.is_active === false) {
      throw new HttpException(
        `Chi nhánh "${branch.name || branchId}" đang tạm đóng, vui lòng chọn chi nhánh khác`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const internalHeaders = { 'x-internal-secret': process.env.INTERNAL_SECRET || '' };

    // --- BƯỚC 0.2: GIỮ SUẤT GIỜ VÀNG (DISCOUNT SERVICE KHOÁ DÒNG, CHỐNG BÁN VƯỢT SUẤT KHI ĐẶT ĐỒNG THỜI) ---
    // Mỗi sản phẩm: số suất giá sale = min(số lượng đặt, suất còn lại của ca, suất còn lại của khách);
    // phần vượt quá tính theo giá gốc.
    const flashAllocationMap = new Map<string, { saleQuantity: number; salePrice: number }>();
    let flashClaimed = false;
    // Suất combo giữ ở BƯỚC 0.6 — trả lại cùng lúc với suất Giờ Vàng khi đơn thất bại
    let comboClaimed = false;
    const releaseFlashSale = async () => {
      if (comboClaimed) {
        comboClaimed = false;
        try {
          await axios.post(
            `${DISCOUNT_SERVICE_URL}/combos/rollback-purchase`,
            { orderId },
            { headers: internalHeaders, timeout: 5000 },
          );
        } catch (e: any) {
          console.error('[OrderService] Hoàn suất combo thất bại:', e?.message);
        }
      }
      if (!flashClaimed) return;
      try {
        await axios.post(
          `${DISCOUNT_SERVICE_URL}/flash-sales/release`,
          { orderId },
          { headers: internalHeaders, timeout: 5000 },
        );
      } catch (e: any) {
        console.error('[OrderService] Hoàn suất Giờ Vàng thất bại:', e?.message);
      }
    };
    const regularRequest = items.map((i) => ({ productId: String(i.productId), quantity: i.quantity }));
    if (regularRequest.length > 0) {
      try {
        const claimRes = await axios.post(
          `${DISCOUNT_SERVICE_URL}/flash-sales/claim`,
          { orderId, userId: String(userId), items: regularRequest },
          { headers: internalHeaders, timeout: 5000 },
        );
        flashClaimed = true;
        for (const a of claimRes.data?.allocations || []) {
          if (a?.productId && Number(a.saleQuantity) > 0 && Number(a.salePrice) > 0) {
            flashAllocationMap.set(String(a.productId), {
              saleQuantity: Number(a.saleQuantity),
              salePrice: Number(a.salePrice),
            });
          }
        }
      } catch (e: any) {
        // Không giữ được suất (discount-service lỗi): vẫn cho đặt nhưng tính giá gốc, không bán lố suất sale.
        // Không có phản hồi thì suất có thể đã được giữ, nếu đơn thất bại vẫn phải trả lại
        flashClaimed = !e?.response;
        console.error('[OrderService] Không giữ được suất Giờ Vàng, tính giá gốc:', e?.message);
      }
    }

    let verifiedRegularItems: Array<{
      productId: string;
      productName: string;
      price: number;
      quantity: number;
      categoryId?: string | null;
      itemType: 'PRODUCT' | 'COMBO';
      comboId: string | null;
      comboItemsSnapshot: Array<{ productId: string; productName: string; quantity: number }> | null;
    }>;
    let verifiedCombos: typeof verifiedRegularItems;
    try {
    verifiedRegularItems = (await Promise.all(
      items.map(async (item) => {
        let product: any;
        try {
          const pRes = await axios.get(`${PRODUCT_SERVICE_URL}/products/${item.productId}`);
          product = pRes.data;
          if (!product || !product.id) {
            throw new Error('Not found');
          }
        } catch {
          throw new HttpException(
            `Sản phẩm ID ${item.productId} không tồn tại trong hệ thống`,
            HttpStatus.NOT_FOUND,
          );
        }

        if (product.is_active === false) {
          throw new HttpException(
            `Sản phẩm "${product.name}" đang tạm ngưng bán, vui lòng bỏ khỏi giỏ hàng`,
            HttpStatus.BAD_REQUEST,
          );
        }

        const basePrice = Number(product.base_price) || 0;
        const qty = Number(item.quantity) || 1;
        const allocation = flashAllocationMap.get(product.id.toString());
        const lines: typeof verifiedRegularItems = [];
        const line = (price: number, quantity: number, name: string) => ({
          productId: product.id.toString(),
          productName: name,
          price,
          quantity,
          categoryId: product.category?.id ?? null,
          itemType: 'PRODUCT' as const,
          comboId: null as string | null,
          comboItemsSnapshot: null as Array<{ productId: string; productName: string; quantity: number }> | null,
        });

        if (allocation && allocation.salePrice < basePrice) {
          const saleQty = Math.min(qty, allocation.saleQuantity);
          lines.push(line(allocation.salePrice, saleQty, product.name));
          if (qty > saleQty) lines.push(line(basePrice, qty - saleQty, product.name));
        } else {
          lines.push(line(basePrice, qty, product.name));
        }
        return lines;
      }),
    )).flat();

    verifiedCombos = await Promise.all(
      combos.map(async (comboReq) => {
        let comboData: any;
        try {
          const cRes = await axios.get(`${DISCOUNT_SERVICE_URL}/combos/${comboReq.comboId}`);
          comboData = cRes.data;
        } catch {
          throw new HttpException(
            `Combo ID ${comboReq.comboId} không tồn tại trong hệ thống`,
            HttpStatus.NOT_FOUND,
          );
        }

        if (!comboData || !comboData.is_active) {
          throw new HttpException(
            `Combo "${comboData?.name || comboReq.comboId}" hiện đang tạm ngưng`,
            HttpStatus.BAD_REQUEST,
          );
        }

        const now = new Date();
        if (comboData.start_date && new Date(comboData.start_date) > now) {
          throw new HttpException(
            `Combo "${comboData.name}" chưa đến thời gian mở bán`,
            HttpStatus.BAD_REQUEST,
          );
        }
        if (comboData.end_date && new Date(comboData.end_date) < now) {
          throw new HttpException(
            `Combo "${comboData.name}" đã hết hạn áp dụng`,
            HttpStatus.BAD_REQUEST,
          );
        }

        const comboQty = Math.max(1, Number(comboReq.quantity) || 1);
        if (
          comboData.max_quantity !== null &&
          comboData.max_quantity !== undefined &&
          Number(comboData.sold_count || 0) + comboQty > Number(comboData.max_quantity)
        ) {
          throw new HttpException(
            `Combo "${comboData.name}" không đủ suất ưu đãi còn lại`,
            HttpStatus.BAD_REQUEST,
          );
        }

        const comboItemsSnapshot = Array.isArray(comboData.items)
          ? comboData.items.map((ci: any) => ({
              productId: String(ci.product_id),
              productName: ci.product_name || ci.product_id,
              quantity: Math.max(1, Number(ci.quantity) || 1),
            }))
          : [];
        await this.assertComboItemsOnSale(comboData.name, comboItemsSnapshot);

        return {
          productId: String(comboData.id),
          productName: comboData.name,
          price: Number(comboData.combo_price) || 0,
          quantity: comboQty,
          itemType: 'COMBO' as const,
          comboId: String(comboData.id),
          comboItemsSnapshot,
        };
      }),
    );
    } catch (verifyErr) {
      await releaseFlashSale();
      throw verifyErr;
    }

    // --- BƯỚC 0.6: GIỮ SUẤT COMBO (KHOÁ DÒNG Ở DISCOUNT SERVICE, CHỐNG HAI KHÁCH CÙNG LẤY SUẤT CUỐI) ---
    if (verifiedCombos.length > 0) {
      const comboRequest = verifiedCombos.map((c) => ({ comboId: String(c.comboId), quantity: c.quantity }));
      try {
        await axios.post(
          `${DISCOUNT_SERVICE_URL}/combos/claim`,
          { orderId, combos: comboRequest },
          { headers: internalHeaders, timeout: 5000 },
        );
        comboClaimed = true;
      } catch (e: any) {
        // Không có phản hồi: suất combo có thể đã được giữ nên vẫn phải trả lại
        comboClaimed = !e?.response;
        await releaseFlashSale();
        throw new HttpException(
          e?.response?.data?.message || 'Không giữ được suất combo, vui lòng thử lại',
          e?.response?.status === 409 ? HttpStatus.CONFLICT : HttpStatus.BAD_REQUEST,
        );
      }
    }

    const verifiedItems = [...verifiedRegularItems, ...verifiedCombos];

    // Tổng hợp số lượng từng sản phẩm thực tế cần trừ kho (từ sản phẩm lẻ + các món trong combo)
    const inventoryQtyMap = new Map<string, number>();
    for (const item of verifiedRegularItems) {
      inventoryQtyMap.set(item.productId, (inventoryQtyMap.get(item.productId) || 0) + item.quantity);
    }
    for (const combo of verifiedCombos) {
      for (const ci of combo.comboItemsSnapshot || []) {
        const addQty = ci.quantity * combo.quantity;
        inventoryQtyMap.set(ci.productId, (inventoryQtyMap.get(ci.productId) || 0) + addQty);
      }
    }
    const aggregatedInventoryItems = Array.from(inventoryQtyMap.entries()).map(([productId, quantity]) => ({
      productId,
      quantity,
    }));

    let savedOrder: Order | undefined;
    let appliedVouchers: AppliedVoucher[] = [];
    let voucherClaimAttempted = false;

    // SAGA BÙ TRỪ dùng chung cho mọi bước thất bại sau khi đã giữ hàng: xoá đơn, trả kho, voucher và suất khuyến mãi
    const compensate = async () => {
      if (savedOrder) {
        try {
          await this.deleteUnfinishedOrder(savedOrder.id);
        } catch (delErr: any) {
          console.error('[OrderService] Lỗi khi xoá đơn hàng rollback:', delErr.message);
        }
      }
      try {
        await undoStock(branchId, orderId, aggregatedInventoryItems);
      } catch (relErr: any) {
        // Job đối soát (reconcileReservations) sẽ nhả phần hàng này sau
        console.error('[CRITICAL] Rollback tồn kho thất bại, chờ job đối soát xử lý:', relErr?.message);
      }
      // Luôn gọi release idempotent: claim có thể đã thành công ở discount-service dù phản hồi quá thời gian
      if (voucherClaimAttempted && savedOrder) {
        try {
          await axios.post(
            `${DISCOUNT_SERVICE_URL}/discounts/vouchers/release`,
            { codes: appliedVouchers.map((v) => v.code), userId: userId.toString(), orderId: savedOrder.id },
            { headers: internalHeaders, timeout: 5000 },
          );
        } catch (relErr: any) {
          console.error('[OrderService] Lỗi giải phóng voucher trong rollback:', relErr.message);
        }
      }
      await releaseFlashSale();
    };

    // --- BƯỚC 1: SAGA - GIỮ HÀNG TỒN KHO TẠM THỜI (RESERVE STOCK) ---
    try {
      const reserveRes = await callInventory('reserve-stock', branchId, orderId, aggregatedInventoryItems);
      if (!reserveRes.data.success) {
        throw new HttpException('Không thể giữ hàng trong kho', HttpStatus.BAD_REQUEST);
      }
    } catch (err: any) {
      // Không có phản hồi (quá thời gian, mất mạng): kho có thể đã giữ hàng nên phải nhả
      if (err.response) await releaseFlashSale();
      else await compensate();
      throw new HttpException(
        err.response?.data?.message || 'Giữ tồn kho thất bại hoặc Inventory Service không phản hồi',
        HttpStatus.BAD_REQUEST,
      );
    }

    // --- BƯỚC 1.5: XÁC THỰC CÁC VOUCHER KHÁCH CHỌN TỪ DISCOUNT SERVICE ---
    const subtotal = verifiedItems.reduce((sum, i) => sum + i.price * i.quantity, 0);
    const shippingFee = computeShippingFee(subtotal, settings);
    let discountAmount = 0;
    const requestedCodes = (voucherCodes ?? [voucherCode ?? '']).filter((c) => c.trim() !== '');

    if (requestedCodes.length > 0) {
      try {
        const { data } = await axios.post(
          `${DISCOUNT_SERVICE_URL}/discounts/vouchers/validate-cart`,
          {
            codes: requestedCodes,
            orderValue: subtotal,
            userId: userId.toString(),
            shippingFee: shippingFee,
            // Voucher theo sản phẩm / nhóm sản phẩm chỉ tính trên món lẻ, combo đã có giá ưu đãi riêng
            items: verifiedRegularItems.map((i) => ({
              productId: i.productId,
              categoryId: i.categoryId,
              amount: i.price * i.quantity,
            })),
          },
          { headers: { 'x-internal-secret': process.env.INTERNAL_SECRET || '' }, timeout: 5000 },
        );
        // Một mã không dùng được thì không tạo đơn, để khách không trả nhiều hơn số tiền đã thấy
        if (data.rejected.length > 0) {
          throw new HttpException(data.rejected[0].message, HttpStatus.BAD_REQUEST);
        }
        discountAmount = Number(data.discountAmount);
        appliedVouchers = data.applied.map(({ code, kind, discountAmount: amount }: AppliedVoucher) => ({
          code,
          kind,
          discountAmount: amount,
        }));
      } catch (discErr: any) {
        await compensate();
        if (discErr instanceof HttpException) throw discErr;
        throw new HttpException(
          discErr.response?.data?.message || 'Chưa kiểm tra được mã giảm giá, vui lòng thử lại',
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    const totalAmount = Math.max(0, subtotal + shippingFee - discountAmount);

    // Giá, phí ship hoặc suất ưu đãi đã đổi so với số tiền khách đang nhìn thấy: báo lại chứ không tự lập đơn giá khác
    if (dto.expectedTotal !== undefined && Math.abs(totalAmount - dto.expectedTotal) >= 1) {
      await compensate();
      throw new HttpException(
        {
          statusCode: HttpStatus.CONFLICT,
          code: 'PRICE_CHANGED',
          message: `Tổng tiền đơn hàng đã đổi từ ${formatVnd(dto.expectedTotal)} thành ${formatVnd(totalAmount)}. Vui lòng kiểm tra lại rồi đặt hàng.`,
          totalAmount,
        },
        HttpStatus.CONFLICT,
      );
    }

    // --- BƯỚC 2: TẠO ĐƠN HÀNG VÀ LƯU DATABASE (GIÁ CHUẨN TỪ SERVER) ---
    try {
      const isCod = !paymentMethod || paymentMethod.toUpperCase() === 'COD';
      // Đơn online 0đ (voucher giảm hết) không có gì để trả qua cổng nên coi như đã thanh toán
      const initialStatus = isCod ? OrderStatus.CONFIRMED : totalAmount > 0 ? OrderStatus.PENDING : OrderStatus.PAID;
      const placedAt = new Date();

      const order = this.orderRepository.create({
        id: orderId,
        user_id: userId.toString(),
        branch_id: branchId.toString(),
        subtotal_amount: subtotal,
        discount_amount: discountAmount,
        voucher_code: appliedVouchers.map((v) => v.code).join(', ') || null,
        applied_vouchers: appliedVouchers.length > 0 ? appliedVouchers : null,
        recipient_name: recipientName || null,
        recipient_phone: recipientPhone || null,
        shipping_address: shippingAddress,
        note: note || null,
        idempotency_key: idempotencyKey,
        total_amount: totalAmount,
        payment_method: paymentMethod || 'COD',
        status: initialStatus,
        confirmed_at: initialStatus === OrderStatus.PENDING ? null : placedAt,
        paid_at: initialStatus === OrderStatus.PAID ? placedAt : null,
      });

      order.items = verifiedItems.map(item => this.orderItemRepository.create({
        product_id: item.productId,
        product_name_snapshot: item.productName,
        price_snapshot: item.price,
        quantity: item.quantity,
        item_type: item.itemType,
        combo_id: item.comboId,
        combo_items_snapshot: item.comboItemsSnapshot,
      }));

      // Đơn và sự kiện order.created nằm trong cùng transaction (Transactional Outbox)
      savedOrder = this.orderEvents ? await this.orderEvents.createOrder(order) : await this.orderRepository.save(order);
      console.log(`[OrderService] Đã lưu đơn hàng (${initialStatus}) vào Database: ${savedOrder.id}`);

      if (appliedVouchers.length > 0) {
        voucherClaimAttempted = true;
        try {
          await axios.post(
            `${DISCOUNT_SERVICE_URL}/discounts/vouchers/claim`,
            { codes: appliedVouchers.map((v) => v.code), userId: userId.toString(), orderId: savedOrder.id },
            { headers: internalHeaders, timeout: 5000 },
          );
        } catch (claimErr: any) {
          console.error('[OrderService] Không cập nhật được used_count của voucher:', claimErr.response?.data || claimErr.message);
          throw new HttpException(
            claimErr.response?.data?.message || 'Voucher đã hết lượt sử dụng hoặc timeout trong lúc đặt hàng',
            HttpStatus.BAD_REQUEST,
          );
        }
      }

      // Đơn COD và đơn 0đ: trừ kho chính thức SAU khi voucher đã claim thành công. Nếu trừ kho lỗi thì rollback toàn bộ,
      // không được để đơn đã xác nhận trong khi kho chưa trừ và hàng bị giữ mãi.
      if (initialStatus !== OrderStatus.PENDING) {
        try {
          await callInventory('confirm-deduct', branchId, orderId, aggregatedInventoryItems);
        } catch (confirmErr: any) {
          console.error('[OrderService] Confirm deduct kho thất bại, rollback đơn:', confirmErr?.message);
          throw new HttpException(
            'Hệ thống kho đang bận, chưa thể xác nhận đơn. Vui lòng thử đặt lại sau ít phút.',
            HttpStatus.SERVICE_UNAVAILABLE,
          );
        }
      }
    } catch (err: any) {
      await compensate();
      if (err instanceof HttpException) throw err;

      // Hai request cùng mã đặt hàng chạy song song: request kia đã lưu đơn trước
      if (idempotencyKey && (err?.code === 'ER_DUP_ENTRY' || err?.errno === 1062)) {
        const existing = await this.findOrderByIdempotencyKey(String(userId), idempotencyKey);
        if (existing) return this.buildCreateResponse(existing, req, true);
      }
      console.error('[OrderService] Lưu đơn thất bại, đã bù trừ:', err?.message || err);
      throw new HttpException('Lỗi hệ thống khi tạo đơn hàng. Đã hoàn lại tồn kho.', HttpStatus.INTERNAL_SERVER_ERROR);
    }

    // --- BƯỚC 3: Saga xong, cho gửi sự kiện order.created qua RabbitMQ (bất đồng bộ) ---
    await this.orderEvents?.publishCreated(savedOrder.id);

    // --- BƯỚC 4: LẤY LINK THANH TOÁN NẾU LÀ CỔNG ONLINE ---
    return this.buildCreateResponse(savedOrder, req, false);
  }

  /** Combo vẫn đang bật nhưng một món bên trong đã ngừng bán thì không nhận đơn */
  private async assertComboItemsOnSale(
    comboName: string,
    comboItems: Array<{ productId: string; productName: string }>,
  ): Promise<void> {
    await Promise.all(
      comboItems.map(async ({ productId, productName }) => {
        let product: any = null;
        try {
          product = (await axios.get(`${PRODUCT_SERVICE_URL}/products/${productId}`)).data;
        } catch (err: any) {
          if (err?.response?.status !== HttpStatus.NOT_FOUND) {
            throw new HttpException(
              `Chưa kiểm tra được các món trong combo "${comboName}", vui lòng thử lại`,
              HttpStatus.SERVICE_UNAVAILABLE,
            );
          }
        }
        if (!product || product.is_active === false) {
          throw new HttpException(
            `Combo "${comboName}" có món "${product?.name || productName}" đang tạm ngưng bán, vui lòng bỏ khỏi giỏ hàng`,
            HttpStatus.BAD_REQUEST,
          );
        }
      }),
    );
  }

  private readIdempotencyKey(req: any): string | null {
    const raw = req.headers?.['idempotency-key'];
    if (!raw) return null;
    if (typeof raw !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(raw)) {
      throw new HttpException('Idempotency-Key không hợp lệ', HttpStatus.BAD_REQUEST);
    }
    return raw;
  }

  private findOrderByIdempotencyKey(userId: string, key: string) {
    return this.orderRepository.findOne({ where: { user_id: userId, idempotency_key: key } });
  }

  private async deleteUnfinishedOrder(orderId: string) {
    if (this.orderEvents) return this.orderEvents.deleteOrder(orderId);
    // Xoá order_items trước để tránh lỗi khoá ngoại
    await this.orderItemRepository.createQueryBuilder().delete().where('order_id = :orderId', { orderId }).execute();
    await this.orderRepository.delete(orderId);
  }

  private async buildCreateResponse(order: Order, req: any, duplicated: boolean) {
    const isOnline = ['MOMO', 'ZALOPAY', 'ATM'].includes(order.payment_method);
    return {
      success: true,
      message: duplicated ? 'Đơn hàng này đã được đặt trước đó' : 'Đặt hàng thành công!',
      orderId: order.id,
      paymentUrl: isOnline && order.status === OrderStatus.PENDING ? await this.requestPaymentUrl(order, req) : '',
      status: order.status,
    };
  }

  /** Lỗi cổng thanh toán không làm hỏng đơn: khách vẫn thanh toán lại được từ trang chi tiết đơn */
  private async requestPaymentUrl(order: Order, req: any): Promise<string> {
    try {
      const paymentRes = await axios.post(
        `${PAYMENT_SERVICE_URL}/payments/create`,
        { orderId: order.id, amount: Number(order.total_amount), method: order.payment_method },
        {
          headers: {
            'x-internal-secret': requireEnv('INTERNAL_SECRET'),
            // Chuyển tiếp IP khách để cổng VNPay ghi nhận vnp_IpAddr
            ...(req.headers?.['x-forwarded-for'] ? { 'x-forwarded-for': String(req.headers['x-forwarded-for']) } : {}),
          },
          // Dài hơn thời gian payment-service chờ MoMo tạo giao dịch (15 giây)
          timeout: 20_000,
        },
      );
      return paymentRes.data.paymentUrl || '';
    } catch (paymentErr: any) {
      console.error('[OrderService] Lấy link thanh toán thất bại:', paymentErr?.message);
      return '';
    }
  }

  // --- CẬP NHẬT TRẠNG THÁI ĐƠN HÀNG (SAGA CONFIRM HOẶC CANCEL) ---
  @UseGuards(JwtAuthGuard)
  @Patch(':id/status')
  async updateOrderStatus(
    @Param('id') id: string,
    @Body() body: UpdateOrderStatusDto,
    @Req() req: any,
  ) {
    const order = await this.orderRepository.findOne({
      where: { id },
      relations: ['items'],
    });

    if (!order) {
      throw new HttpException('Không tìm thấy đơn hàng', HttpStatus.NOT_FOUND);
    }

    const oldStatus = order.status;
    const newStatus = body.status;

    if (oldStatus === newStatus) {
      return order;
    }

    const isCod = isCodOrder(order);

    // 1. Kiểm tra quyền hạn người dùng trước (CUSTOMER chỉ được huỷ PENDING đơn của mình)
    const internalSecret = process.env.INTERNAL_SECRET;
    const isInternalCall = Boolean(internalSecret && req.headers['x-internal-secret'] === internalSecret);

    if (!isInternalCall) {
      const user = req.user;
      const userRole = user?.role;
      const userId = user?.id || user?.sub;
      const userBranchId = user?.branch_id;

      if (!userRole) {
        throw new HttpException('Không xác định được danh tính người dùng', HttpStatus.UNAUTHORIZED);
      }

      // Khách hàng (CUSTOMER): CHỈ được phép chuyển PENDING -> CANCELLED cho đơn hàng của chính mình
      if (userRole === 'CUSTOMER') {
        if (order.user_id !== userId) {
          throw new HttpException('Bạn không có quyền can thiệp vào đơn hàng của người khác', HttpStatus.FORBIDDEN);
        }
        if (newStatus !== OrderStatus.CANCELLED) {
          throw new HttpException('Khách hàng không có quyền chuyển sang trạng thái này', HttpStatus.FORBIDDEN);
        }
        if (oldStatus !== OrderStatus.PENDING) {
          throw new HttpException(
            'Cửa hàng đã nhận đơn nên bạn không thể tự huỷ, vui lòng liên hệ cửa hàng',
            HttpStatus.FORBIDDEN,
          );
        }
      } else if (userRole === 'BRANCH_MANAGER' || userRole === 'STAFF') {
        // Quản lý / nhân viên chỉ được thao tác trên đơn hàng thuộc đúng chi nhánh được phân công.
        // Tài khoản chưa gán chi nhánh thì không được xử lý đơn nào.
        if (!userBranchId) {
          throw new HttpException('Tài khoản chưa được phân công chi nhánh', HttpStatus.FORBIDDEN);
        }
        if (order.branch_id.toString() !== userBranchId.toString()) {
          throw new HttpException(
            userRole === 'STAFF'
              ? 'Nhân viên chỉ được cập nhật đơn hàng thuộc chi nhánh của mình'
              : 'Quản lý chi nhánh chỉ được cập nhật đơn hàng thuộc chi nhánh của mình',
            HttpStatus.FORBIDDEN,
          );
        }
        // Nhân viên không được huỷ đơn đã thanh toán (phát sinh hoàn tiền) hoặc đang giao -> cần quản lý hoặc admin
        if (
          userRole === 'STAFF' &&
          (oldStatus === OrderStatus.PAID || oldStatus === OrderStatus.DELIVERING) &&
          newStatus === OrderStatus.CANCELLED
        ) {
          throw new HttpException(
            isOrderPaid(order)
              ? 'Đơn đã thanh toán cần quản lý chi nhánh huỷ và hoàn tiền, nhân viên không được huỷ'
              : 'Đơn đang giao cần quản lý chi nhánh huỷ, nhân viên không được huỷ',
            HttpStatus.FORBIDDEN,
          );
        }
      } else if (userRole !== 'ADMIN') {
        throw new HttpException('Bạn không có quyền thực hiện thao tác này', HttpStatus.FORBIDDEN);
      }

      // Đơn thanh toán online đang chờ khách trả tiền: chỉ cổng thanh toán (gọi nội bộ) mới được xác nhận.
      // Nếu để người dùng xác nhận tay, đơn sẽ bị trừ kho khi chưa có tiền và callback sau đó không lên PAID được.
      if (
        !isCod &&
        oldStatus === OrderStatus.PENDING &&
        (newStatus === OrderStatus.CONFIRMED || newStatus === OrderStatus.PAID)
      ) {
        throw new HttpException(
          'Đơn thanh toán online đang chờ khách thanh toán, hệ thống sẽ tự xác nhận khi nhận được tiền',
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    // 2. Kiểm tra bảng chuyển trạng thái hợp lệ
    const VALID_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
      [OrderStatus.PENDING]: [OrderStatus.CONFIRMED, OrderStatus.CANCELLED],
      // Đơn COD giao trước, thu tiền lúc giao xong nên không qua PAID. Đơn online phải có tiền rồi mới giao.
      [OrderStatus.CONFIRMED]: [isCod ? OrderStatus.DELIVERING : OrderStatus.PAID, OrderStatus.CANCELLED],
      // Shop bắt đầu giao (DELIVERING) rồi mới xác nhận đã giao tới khách (SHIPPED)
      [OrderStatus.PAID]: [OrderStatus.DELIVERING, OrderStatus.CANCELLED],
      [OrderStatus.DELIVERING]: [OrderStatus.SHIPPED, OrderStatus.CANCELLED],
      [OrderStatus.SHIPPED]: [],
      [OrderStatus.CANCELLED]: [],
    };

    if (isCod && oldStatus === OrderStatus.CONFIRMED && newStatus === OrderStatus.PAID) {
      throw new HttpException(
        'Đơn COD thu tiền khi giao hàng, hãy xác nhận thu tiền ở bước đã giao',
        HttpStatus.BAD_REQUEST,
      );
    }

    if ((oldStatus === OrderStatus.PAID || oldStatus === OrderStatus.CONFIRMED) && newStatus === OrderStatus.SHIPPED) {
      throw new HttpException(
        'Cần chuyển đơn sang "Đang giao" trước khi xác nhận đã giao',
        HttpStatus.BAD_REQUEST,
      );
    }

    // Bắt buộc ảnh minh chứng: đóng gói đủ hàng trước khi giao, và ảnh lúc giao xong
    if (!isInternalCall) {
      if (newStatus === OrderStatus.DELIVERING && !(order.packing_proof_urls || []).length) {
        throw new HttpException(
          'Cần tải ảnh minh chứng đóng gói đủ hàng trước khi bắt đầu giao',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (newStatus === OrderStatus.SHIPPED && !(order.delivery_proof_urls || []).length) {
        throw new HttpException('Cần tải ảnh minh chứng đã giao hàng trước khi xác nhận đã giao', HttpStatus.BAD_REQUEST);
      }
    }

    // Cổng thanh toán báo đã nhận tiền: chuyển thẳng PENDING -> PAID trong một bước, không có khoảng hở
    // để khách huỷ xen giữa hai lần chuyển trạng thái
    const isGatewayPayment =
      isInternalCall &&
      oldStatus === OrderStatus.PENDING &&
      newStatus === OrderStatus.PAID &&
      !isCod;

    const allowedNextStatuses = VALID_TRANSITIONS[oldStatus] || [];
    if (!isGatewayPayment && !allowedNextStatuses.includes(newStatus)) {
      throw new HttpException(
        `Chuyển trạng thái không hợp lệ: Không thể chuyển từ ${oldStatus} sang ${newStatus}`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const inventoryItemsForOrder = aggregateInventoryItems(order.items);

    // 3. Đơn PENDING mới chỉ giữ hàng: kho quyết định bên nào thắng khi thanh toán và huỷ đến cùng lúc.
    // Dòng tồn kho bị khoá và mỗi đơn chỉ được trừ HOẶC nhả đúng một lần, bên đến sau nhận 409.
    if (oldStatus === OrderStatus.PENDING) {
      const isCancel = newStatus === OrderStatus.CANCELLED;
      try {
        await callInventory(isCancel ? 'release-stock' : 'confirm-deduct', order.branch_id, order.id, inventoryItemsForOrder);
      } catch (err: any) {
        if (err.response?.status === HttpStatus.CONFLICT) {
          throw new HttpException(
            isCancel
              ? 'Đơn hàng vừa được thanh toán nên không thể huỷ, vui lòng tải lại trang'
              : 'Đơn hàng vừa bị huỷ nên không thể xác nhận thanh toán',
            HttpStatus.CONFLICT,
          );
        }
        // Chưa đổi trạng thái đơn nên gọi lại an toàn (các bước kho đều idempotent)
        throw new HttpException(
          err.response?.data?.message ||
            (isCancel ? 'Hệ thống kho đang bận, vui lòng thử huỷ lại' : 'Không thể xác nhận trừ kho tại Inventory Service'),
          err.response ? HttpStatus.BAD_REQUEST : HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
    }

    // 4. Ghi trạng thái có điều kiện (WHERE status = trạng thái cũ) kèm sự kiện trong cùng transaction.
    // Chỉ request ghi được mới chạy các bước hoàn trả bên dưới, nên không bao giờ hoàn hai lần.
    const now = new Date();
    const timestampField: Partial<Record<OrderStatus, keyof Order>> = {
      [OrderStatus.CONFIRMED]: 'confirmed_at',
      [OrderStatus.PAID]: 'paid_at',
      [OrderStatus.DELIVERING]: 'delivering_at',
      [OrderStatus.SHIPPED]: 'shipped_at',
      [OrderStatus.CANCELLED]: 'cancelled_at',
    };
    const changes: Partial<Order> = { status: newStatus };
    const field = timestampField[newStatus];
    if (field) (changes as any)[field] = now;
    if (isGatewayPayment) changes.confirmed_at = now;
    if (newStatus === OrderStatus.DELIVERING) changes.delivery_failure_reason = null;
    // Đơn COD: nhân viên xác nhận đã giao cũng là xác nhận đã thu đủ tiền của khách
    if (isCod && newStatus === OrderStatus.SHIPPED && !order.paid_at) changes.paid_at = now;

    // Ghi phần phải hoàn trả cùng lúc với trạng thái huỷ: bước nào chưa xong thì job làm nốt
    const compensations = newStatus === OrderStatus.CANCELLED ? requiredCompensations(order, oldStatus) : [];
    const rowChanges: Partial<Order> =
      compensations.length > 0 ? { ...changes, pending_compensations: compensations } : changes;

    const claimed = this.orderEvents
      ? await this.orderEvents.transitionOrder(order, oldStatus, rowChanges, {
          ...activityActor(req),
          action: OrderActivityAction.STATUS_CHANGED,
          from_status: oldStatus,
          to_status: newStatus,
        })
      : Boolean((await this.orderRepository.update({ id: order.id, status: oldStatus }, rowChanges)).affected);
    if (!claimed) {
      const latest = await this.orderRepository.findOne({ where: { id }, relations: ['items'] });
      if (latest?.status === newStatus) return latest;
      throw new HttpException(
        'Đơn hàng vừa được cập nhật ở nơi khác, vui lòng tải lại trang',
        HttpStatus.CONFLICT,
      );
    }
    Object.assign(order, changes);

    if (compensations.length > 0) {
      const remaining = await this.runCompensations(order, compensations);
      try {
        await this.orderRepository.update({ id: order.id }, { pending_compensations: remaining });
      } catch (err: any) {
        // Đơn đã huỷ xong; danh sách cũ còn nguyên nên job chạy lại, các bước đều idempotent
        console.error(`[OrderService] Chưa ghi được kết quả hoàn trả của đơn ${order.id}:`, err?.message || err);
      }
    }

    return order;
  }

  @UseGuards(JwtAuthGuard)
  @Get('my')
  async getMyOrders(@Req() req: any, @Query() query: QueryMyOrderDto) {
    const userId = req.user?.id || req.user?.sub || req.headers['x-user-id'];
    if (!userId) {
      throw new HttpException('Không xác định được danh tính người dùng', HttpStatus.UNAUTHORIZED);
    }

    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(1000, Math.max(1, Number(query.limit) || 10));
    const skip = (page - 1) * limit;

    const where: any = { user_id: userId.toString() };
    if (query.status) {
      where.status = query.status;
    } else if (query.statuses) {
      where.status = In(parseStatuses(query.statuses));
    }

    const [items, total] = await this.orderRepository.findAndCount({
      where,
      relations: ['items'],
      order: { created_at: 'DESC' },
      skip,
      take: limit,
    });

    const totalPages = Math.ceil(total / limit);

    return {
      items,
      total,
      page,
      limit,
      totalPages,
    };
  }

  /**
   * Phạm vi + bộ lọc chung cho danh sách đơn quản trị và thống kê đơn:
   * quyền chi nhánh, branchId, tìm theo mã, khoảng ngày. Trạng thái do nơi gọi tự áp.
   */
  private buildAdminOrderQuery(req: any, query: QueryOrderDto) {
    const internalSecret = process.env.INTERNAL_SECRET;
    const isInternalCall = Boolean(internalSecret && req.headers?.['x-internal-secret'] === internalSecret);

    const user = req.user;
    const userRole = isInternalCall ? 'ADMIN' : user?.role;
    const userBranchId = user?.branch_id;

    if (userRole === 'CUSTOMER') {
      throw new HttpException('Khách hàng không có quyền truy cập danh sách đơn hàng quản trị', HttpStatus.FORBIDDEN);
    }

    const qb = this.orderRepository.createQueryBuilder('order');

    // Phân quyền chi nhánh
    if (userRole === 'BRANCH_MANAGER' || userRole === 'STAFF') {
      if (!userBranchId) {
        throw new HttpException('Nhân viên chưa được phân công chi nhánh quản lý', HttpStatus.FORBIDDEN);
      }
      // Luôn ép theo chi nhánh của mình, bỏ qua branchId client gửi
      qb.andWhere('order.branch_id = :userBranch', { userBranch: userBranchId.toString() });
    } else if (userRole === 'ADMIN' || userRole === 'SYSTEM') {
      // ADMIN xem được tất cả, nếu có lọc theo branchId thì áp dụng
      if (query.branchId) {
        qb.andWhere('order.branch_id = :filterBranch', { filterBranch: query.branchId.toString() });
      }
    } else {
      throw new HttpException('Bạn không có quyền truy cập danh sách đơn hàng', HttpStatus.FORBIDDEN);
    }

    // Tìm kiếm theo ID đơn hàng
    if (query.search && query.search.trim()) {
      qb.andWhere('order.id LIKE :search', { search: `%${query.search.trim()}%` });
    }

    // Lọc theo khoảng ngày tạo đơn
    if (query.fromDate) {
      const fromTimestamp = Date.parse(query.fromDate);
      if (isNaN(fromTimestamp)) {
        throw new HttpException('Khoảng ngày không hợp lệ: fromDate sai định dạng', HttpStatus.BAD_REQUEST);
      }
    }
    if (query.toDate) {
      const toTimestamp = Date.parse(query.toDate);
      if (isNaN(toTimestamp)) {
        throw new HttpException('Khoảng ngày không hợp lệ: toDate sai định dạng', HttpStatus.BAD_REQUEST);
      }
    }
    if (query.fromDate && query.toDate) {
      if (new Date(query.fromDate) > new Date(query.toDate)) {
        throw new HttpException('Khoảng ngày không hợp lệ: fromDate phải trước hoặc bằng toDate', HttpStatus.BAD_REQUEST);
      }
    }
    if (query.fromDate) {
      qb.andWhere('order.created_at >= :fromDate', { fromDate: new Date(query.fromDate) });
    }
    if (query.toDate) {
      qb.andWhere('order.created_at <= :toDate', { toDate: new Date(query.toDate) });
    }

    if (query.paymentMethod) {
      qb.andWhere('order.payment_method = :paymentMethod', { paymentMethod: query.paymentMethod.toUpperCase() });
    }

    return qb;
  }

  @UseGuards(JwtAuthGuard)
  @Get()
  async getAllOrders(@Req() req: any, @Query() query: QueryOrderDto) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(1000, Math.max(1, Number(query.limit) || 10));
    const skip = (page - 1) * limit;

    const qb = this.buildAdminOrderQuery(req, query).leftJoinAndSelect('order.items', 'items');

    // "Chưa thanh toán" = đơn online chờ cổng thanh toán (PENDING) + đơn COD chưa thu tiền (CONFIRMED, DELIVERING)
    if (query.paymentState === 'UNPAID') {
      qb.andWhere(UNPAID_ORDER_SQL);
    } else if (query.status) {
      // Lọc theo trạng thái
      qb.andWhere('order.status = :status', { status: query.status });
    } else if (query.statuses) {
      qb.andWhere('order.status IN (:...statuses)', { statuses: parseStatuses(query.statuses) });
    }

    qb.orderBy('order.created_at', 'DESC')
      .skip(skip)
      .take(limit);

    const [items, total] = await qb.getManyAndCount();
    const totalPages = Math.ceil(total / limit);

    return {
      items,
      total,
      page,
      limit,
      totalPages,
    };
  }

  /**
   * Đếm đơn theo từng trạng thái + số đơn chưa thanh toán (UNPAID), cùng phạm vi/bộ lọc với GET /orders.
   * Dùng cho các ô thống kê ở trang Đơn hàng và Tổng quan, không phải tải hết đơn về FE để đếm.
   */
  @UseGuards(JwtAuthGuard)
  @Get('stats')
  async getOrderStats(@Req() req: any, @Query() query: QueryOrderDto) {
    const rows: Array<{ status: string; cnt: string | number; unpaid: string | number | null }> =
      await this.buildAdminOrderQuery(req, query)
        .select('order.status', 'status')
        .addSelect('COUNT(*)', 'cnt')
        .addSelect(`SUM(CASE WHEN ${UNPAID_ORDER_SQL} THEN 1 ELSE 0 END)`, 'unpaid')
        .groupBy('order.status')
        .getRawMany();

    const counts: Record<string, number> = { ALL: 0, UNPAID: 0 };
    Object.values(OrderStatus).forEach((st) => (counts[st] = 0));
    for (const row of rows) {
      const n = Number(row.cnt) || 0;
      counts[row.status] = (counts[row.status] || 0) + n;
      counts.ALL += n;
      counts.UNPAID += Number(row.unpaid) || 0;
    }
    return counts;
  }

  /**
   * Số đơn, số đơn đã thu tiền và doanh thu theo từng ngày (giờ Việt Nam), cùng phạm vi chi nhánh với GET /orders.
   * Trang Tổng quan vẽ biểu đồ từ đây nên không bị thiếu khi chuỗi có nhiều hơn 1000 đơn.
   */
  @UseGuards(JwtAuthGuard)
  @Get('stats/daily')
  async getDailyStats(@Req() req: any, @Query() query: QueryOrderDto) {
    // created_at lưu theo múi giờ của tiến trình (container chạy UTC), dời sang UTC+7 trước khi gom ngày
    const vnShiftMinutes = 7 * 60 + new Date().getTimezoneOffset();
    const day = `DATE_FORMAT(DATE_ADD(order.created_at, INTERVAL ${vnShiftMinutes} MINUTE), '%Y-%m-%d')`;

    const rows: Array<{ day: string; orders: string; paidOrders: string; revenue: string }> =
      await this.buildAdminOrderQuery(req, query)
        .select(day, 'day')
        .addSelect('COUNT(*)', 'orders')
        .addSelect(`SUM(CASE WHEN ${PAID_ORDER_SQL} THEN 1 ELSE 0 END)`, 'paidOrders')
        .addSelect(`SUM(CASE WHEN ${PAID_ORDER_SQL} THEN order.total_amount ELSE 0 END)`, 'revenue')
        .groupBy(day)
        .orderBy(day, 'ASC')
        .getRawMany();

    return rows.map((r) => ({
      date: r.day,
      orders: Number(r.orders) || 0,
      paidOrders: Number(r.paidOrders) || 0,
      revenue: Number(r.revenue) || 0,
    }));
  }

  @Get('branch/:branchId/active-count')
  async getActiveOrdersCount(@Param('branchId') branchId: string) {
    const count = await this.orderRepository.count({
      where: { branch_id: branchId, status: In(ACTIVE_ORDER_STATUSES) },
    });
    return { branchId, count };
  }

  @Get('reviews/public')
  async getPublicReviews() {
    if (!this.orderReviewRepository) return [];
    return this.orderReviewRepository.find({
      where: { is_hidden: false },
      // Công khai nên không trả mã đơn và mã khách
      select: ['id', 'customer_name', 'rating', 'comment', 'purchased_item', 'admin_reply', 'created_at'],
      order: { created_at: 'DESC' },
      take: 6,
    });
  }

  // --- ẢNH MINH CHỨNG ĐÓNG GÓI / GIAO HÀNG ---
  // stage=PACKING: đơn online đã thanh toán hoặc đơn COD đã xác nhận, chụp hàng đã đóng gói đủ trước khi bắt đầu giao.
  // stage=DELIVERY: đơn đang "Đang giao", chụp lúc giao xong cho khách.
  // Mỗi lần tải lên sẽ thay toàn bộ ảnh của bước đó (tối đa 3 ảnh, mỗi ảnh ≤ 2MB).
  @UseGuards(JwtAuthGuard)
  @Post(':id/proof')
  @UseFilters(MulterExceptionFilter)
  @UseInterceptors(FilesInterceptor('images', MAX_PROOF_FILES, { limits: { fileSize: MAX_PROOF_SIZE } }))
  async uploadDeliveryProof(
    @Param('id') id: string,
    @Body('stage') stage: string,
    @UploadedFiles() files: Express.Multer.File[],
    @Req() req: any,
  ) {
    const order = await this.orderRepository.findOne({ where: { id }, relations: ['items'] });
    if (!order) {
      throw new HttpException('Không tìm thấy đơn hàng', HttpStatus.NOT_FOUND);
    }

    this.assertCanDeliver(order, req.user, 'Bạn không có quyền tải ảnh minh chứng');

    const normalizedStage = (stage || '').toUpperCase();
    let changes: Partial<Order>;
    let photoUrls: string[];
    if (normalizedStage === 'PACKING') {
      const readyToPack =
        order.status === OrderStatus.PAID || (order.status === OrderStatus.CONFIRMED && isCodOrder(order));
      if (!readyToPack) {
        throw new HttpException(
          'Chỉ tải ảnh đóng gói khi đơn COD đã xác nhận hoặc đơn online đã thanh toán, và chưa giao',
          HttpStatus.BAD_REQUEST,
        );
      }
      photoUrls = await saveProofImages(files);
      changes = { packing_proof_urls: photoUrls };
    } else if (normalizedStage === 'DELIVERY') {
      if (order.status !== OrderStatus.DELIVERING) {
        throw new HttpException('Chỉ tải ảnh giao hàng khi đơn đang giao', HttpStatus.BAD_REQUEST);
      }
      photoUrls = await saveProofImages(files);
      changes = { delivery_proof_urls: photoUrls };
    } else {
      throw new HttpException('stage phải là PACKING hoặc DELIVERY', HttpStatus.BAD_REQUEST);
    }

    // Chỉ ghi cột ảnh và chỉ khi đơn chưa đổi trạng thái: không ghi đè trạng thái do người khác vừa cập nhật
    const saved = this.orderEvents
      ? await this.orderEvents.saveProof(order, changes, {
          ...activityActor(req),
          action: OrderActivityAction.PROOF_UPLOADED,
          to_status: order.status,
          photo_urls: photoUrls,
        })
      : Boolean((await this.orderRepository.update({ id: order.id, status: order.status }, changes)).affected);
    if (!saved) {
      throw new HttpException('Đơn hàng vừa được cập nhật ở nơi khác, vui lòng tải lại trang', HttpStatus.CONFLICT);
    }
    return Object.assign(order, changes);
  }

  // --- GIAO KHÔNG THÀNH CÔNG ---
  // Nhân viên mang hàng về: đơn quay lại bước chờ giao (COD: CONFIRMED, đã có tiền: PAID) để giao lại hoặc huỷ.
  // Hàng vẫn tính là đã xuất kho, chỉ nhập lại khi huỷ đơn. Giao lại phải chụp ảnh đóng gói mới.
  @UseGuards(JwtAuthGuard)
  @Post(':id/delivery-failure')
  async reportDeliveryFailure(@Param('id') id: string, @Body() body: DeliveryFailureDto, @Req() req: any) {
    const order = await this.orderRepository.findOne({ where: { id }, relations: ['items'] });
    if (!order) {
      throw new HttpException('Không tìm thấy đơn hàng', HttpStatus.NOT_FOUND);
    }
    this.assertCanDeliver(order, req.user, 'Bạn không có quyền báo giao không thành công');
    if (order.status !== OrderStatus.DELIVERING) {
      throw new HttpException('Chỉ báo giao không thành công khi đơn đang giao', HttpStatus.BAD_REQUEST);
    }

    const note = body.note?.trim();
    const isOther = body.reason === DeliveryFailureReason.OTHER;
    if (isOther && !note) {
      throw new HttpException('Vui lòng ghi rõ lý do giao không thành công', HttpStatus.BAD_REQUEST);
    }
    // Khách thấy lý do trên đơn và trong thông báo, nên ghi chú riêng của nhân viên chỉ nằm trong lịch sử xử lý
    const label = DELIVERY_FAILURE_LABEL[body.reason];
    const reason = note ? `${label}: ${note}` : label;

    const nextStatus = isOrderPaid(order) ? OrderStatus.PAID : OrderStatus.CONFIRMED;
    const changes: Partial<Order> = {
      status: nextStatus,
      delivering_at: null,
      packing_proof_urls: null,
      delivery_proof_urls: null,
      delivery_failed_count: (Number(order.delivery_failed_count) || 0) + 1,
      delivery_failure_reason: isOther ? null : label,
    };
    const saved = this.orderEvents
      ? await this.orderEvents.transitionOrder(order, OrderStatus.DELIVERING, changes, {
          ...activityActor(req),
          action: OrderActivityAction.DELIVERY_FAILED,
          from_status: OrderStatus.DELIVERING,
          to_status: nextStatus,
          reason,
        })
      : Boolean((await this.orderRepository.update({ id: order.id, status: OrderStatus.DELIVERING }, changes)).affected);
    if (!saved) {
      throw new HttpException('Đơn hàng vừa được cập nhật ở nơi khác, vui lòng tải lại trang', HttpStatus.CONFLICT);
    }
    return Object.assign(order, changes);
  }

  /** Lịch sử xử lý đơn kèm tên người thực hiện, chỉ dành cho cửa hàng */
  @UseGuards(JwtAuthGuard)
  @Get(':id/activities')
  async getOrderActivities(@Param('id') id: string, @Req() req: any) {
    const order = await this.orderRepository.findOne({ where: { id } });
    if (!order) throw new HttpException('Không tìm thấy đơn hàng', HttpStatus.NOT_FOUND);
    if (req.user?.role === 'CUSTOMER') {
      throw new HttpException('Bạn không có quyền xem lịch sử xử lý đơn', HttpStatus.FORBIDDEN);
    }
    this.assertCanViewOrder(order, req);

    const activities = (await this.orderEvents?.listActivities(id)) ?? [];
    const actorIds = Array.from(new Set(activities.map((a) => a.actor_id).filter((x): x is string => Boolean(x))));
    const names = new Map(
      await Promise.all(actorIds.map(async (actorId) => [actorId, await this.fetchUserName(actorId)] as const)),
    );
    return activities.map((a) => ({ ...a, actor_name: a.actor_id ? names.get(a.actor_id) ?? null : null }));
  }

  /** Không lấy được tên (auth-service tạm ngưng, tài khoản đã xoá) thì giao diện hiện email đã lưu */
  private async fetchUserName(userId: string): Promise<string | null> {
    try {
      const res = await axios.get(`${AUTH_SERVICE_URL}/auth/internal/users/${encodeURIComponent(userId)}/contact`, {
        headers: { 'x-internal-secret': process.env.INTERNAL_SECRET || '' },
        timeout: 2000,
      });
      return res.data?.fullName || null;
    } catch {
      return null;
    }
  }

  /** Quyền thao tác giao hàng: ADMIN mọi đơn, quản lý và nhân viên chỉ đơn của chi nhánh mình */
  private assertCanDeliver(order: Order, user: any, deniedMessage: string) {
    if (user?.role === 'ADMIN') return;
    if (user?.role !== 'BRANCH_MANAGER' && user?.role !== 'STAFF') {
      throw new HttpException(deniedMessage, HttpStatus.FORBIDDEN);
    }
    if (!user.branch_id || order.branch_id.toString() !== user.branch_id.toString()) {
      throw new HttpException('Chỉ được cập nhật đơn hàng thuộc chi nhánh của mình', HttpStatus.FORBIDDEN);
    }
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id/review')
  async getOrderReview(@Param('id') id: string, @Req() req: any) {
    const order = await this.orderRepository.findOne({ where: { id } });
    if (!order) throw new HttpException('Không tìm thấy đơn hàng', HttpStatus.NOT_FOUND);
    // Đánh giá gắn với đơn nên dùng chung quyền xem đơn (khách chỉ xem đơn của mình, nhân viên theo chi nhánh)
    this.assertCanViewOrder(order, req);
    if (!this.orderReviewRepository) return null;
    return this.orderReviewRepository.findOne({ where: { order_id: id } });
  }

  @UseGuards(JwtAuthGuard)
  @Post(':id/review')
  async createOrderReview(
    @Param('id') id: string,
    @Req() req: any,
    @Body() body: { rating: number; comment: string; customerName?: string },
  ) {
    if (!this.orderReviewRepository) {
      throw new HttpException('Chức năng đánh giá chưa sẵn sàng', HttpStatus.SERVICE_UNAVAILABLE);
    }
    const order = await this.orderRepository.findOne({ where: { id }, relations: ['items'] });
    if (!order) {
      throw new HttpException('Không tìm thấy đơn hàng', HttpStatus.NOT_FOUND);
    }
    const userId = req.user?.id || req.user?.sub || req.headers['x-user-id'];
    if (order.user_id !== String(userId)) {
      throw new HttpException('Bạn không có quyền đánh giá đơn hàng này', HttpStatus.FORBIDDEN);
    }
    if (order.status !== OrderStatus.SHIPPED) {
      throw new HttpException('Chỉ có thể đánh giá đơn hàng đã giao', HttpStatus.BAD_REQUEST);
    }
    const existing = await this.orderReviewRepository.findOne({ where: { order_id: id } });
    if (existing) {
      throw new HttpException('Đơn hàng này đã được đánh giá', HttpStatus.CONFLICT);
    }

    const rating = Math.min(5, Math.max(1, Number(body.rating) || 5));
    const comment = (body.comment || '').trim();
    if (!comment) {
      throw new HttpException('Vui lòng nhập nội dung đánh giá', HttpStatus.BAD_REQUEST);
    }

    const firstItemName = order.items?.[0]?.product_name_snapshot || 'Đơn hàng CSM';
    const review = this.orderReviewRepository.create({
      order_id: id,
      user_id: String(userId),
      customer_name: body.customerName?.trim() || req.user?.email?.split('@')[0] || 'Khách hàng CSM',
      rating,
      comment,
      purchased_item: firstItemName,
    });
    return this.orderReviewRepository.save(review);
  }

  /**
   * Chi tiết đơn cho trang "Đơn hàng của tôi" phía khách: CHỈ chủ đơn xem được, kể cả khi đang
   * đăng nhập bằng ADMIN / quản lý / nhân viên (họ xem đơn qua khu quản trị: GET /orders/:id).
   * Trả 404 thay vì 403 để không lộ việc mã đơn đó có tồn tại.
   */
  @UseGuards(JwtAuthGuard)
  @Get('my/:id')
  async getMyOrderById(@Param('id') id: string, @Req() req: any) {
    const userId = req.user?.id || req.user?.sub;
    if (!userId || userId === 'internal-system') {
      throw new HttpException('Không xác định được danh tính người dùng', HttpStatus.UNAUTHORIZED);
    }
    const found = await this.orderRepository.findOne({ where: { id, user_id: String(userId) }, relations: ['items'] });
    if (!found) throw new HttpException('Không tìm thấy đơn hàng', HttpStatus.NOT_FOUND);
    return found;
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id')
  async getOrderById(@Param('id') id: string, @Req() req: any) {
    const found = await this.orderRepository.findOne({ where: { id }, relations: ['items'] });
    if (!found) throw new HttpException('Không tìm thấy đơn hàng', HttpStatus.NOT_FOUND);
    this.assertCanViewOrder(found, req);
    return found;
  }

  /** Quyền xem một đơn: khách chỉ đơn của mình, quản lý / nhân viên theo chi nhánh, ADMIN và gọi nội bộ xem tất cả. */
  private assertCanViewOrder(found: Order, req: any) {
    const internalSecret = process.env.INTERNAL_SECRET;
    const isInternalCall = Boolean(internalSecret && req.headers?.['x-internal-secret'] === internalSecret);
    if (isInternalCall) return;

    const user = req.user;
    const userRole = user?.role;
    const userId = user?.id || user?.sub;
    const userBranchId = user?.branch_id;

    if (userRole === 'CUSTOMER') {
      if (found.user_id !== userId) {
        throw new HttpException('Bạn không có quyền xem đơn hàng của người khác', HttpStatus.FORBIDDEN);
      }
    } else if (userRole === 'BRANCH_MANAGER' || userRole === 'STAFF') {
      if (!userBranchId || found.branch_id.toString() !== userBranchId.toString()) {
        throw new HttpException('Nhân viên chỉ được xem đơn hàng thuộc chi nhánh của mình', HttpStatus.FORBIDDEN);
      }
    } else if (userRole !== 'ADMIN' && userRole !== 'SYSTEM') {
      throw new HttpException('Bạn không có quyền xem đơn hàng này', HttpStatus.FORBIDDEN);
    }
  }
}

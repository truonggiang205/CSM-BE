import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThan, Not, Repository } from 'typeorm';
import axios from 'axios';
import { requireEnv } from '@csm/config';
import { Payment, PaymentStatus } from './entities/payment.entity';

const getOrderServiceUrl = () => process.env.ORDER_SERVICE_URL || 'http://localhost:3004';
const internalOptions = () => ({ headers: { 'x-internal-secret': requireEnv('INTERNAL_SECRET') }, timeout: 10_000 });

const PAID_ORDER_STATUSES = ['PAID', 'DELIVERING', 'SHIPPED'];
const RECONCILE_INTERVAL_MS = 60_000;

export interface ReceivedInfo {
  providerTransactionNo?: string | null;
  responseCode?: string | null;
  raw?: Record<string, unknown> | null;
}

/**
 * Sổ giao dịch thanh toán. Tiền được ghi nhận vào sổ TRƯỚC, sau đó mới cập nhật đơn hàng:
 *  - đơn chuyển được sang PAID -> COMPLETED
 *  - đơn đã huỷ hoặc đã trả bằng giao dịch khác -> REFUND_REQUIRED (phải hoàn tiền)
 *  - order-service tạm lỗi -> giữ RECEIVED, job đối soát thử lại mỗi phút
 */
@Injectable()
export class PaymentLedgerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('PaymentLedger');
  private timer?: NodeJS.Timeout;

  constructor(@InjectRepository(Payment) private readonly payments: Repository<Payment>) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      this.reconcile().catch((e) => this.logger.warn(`Đối soát thanh toán lỗi: ${e?.message || e}`));
    }, RECONCILE_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Lấy dòng giao dịch theo mã tham chiếu, chưa có thì tạo (an toàn khi hai request chạy cùng lúc) */
  async ensure(order: { id: string; branch_id?: string; total_amount: number | string }, provider: string, txnRef: string) {
    const existing = await this.payments.findOne({ where: { txn_ref: txnRef } });
    if (existing) return existing;
    try {
      return await this.payments.save(
        this.payments.create({
          order_id: order.id,
          branch_id: order.branch_id || '',
          provider,
          txn_ref: txnRef,
          amount: Number(order.total_amount) || 0,
          status: PaymentStatus.CREATED,
        }),
      );
    } catch (err: any) {
      const created = await this.payments.findOne({ where: { txn_ref: txnRef } });
      if (created) return created;
      throw err;
    }
  }

  async markFailed(payment: Payment, info: ReceivedInfo) {
    await this.payments.update(
      { id: payment.id, status: PaymentStatus.CREATED },
      { status: PaymentStatus.FAILED, response_code: info.responseCode ?? null, raw_response: (info.raw ?? null) as any },
    );
  }

  /** Ghi nhận đã nhận tiền rồi cập nhật đơn. Gọi lặp lại (Return URL và IPN) không ghi nhận hai lần. */
  async recordReceived(payment: Payment, info: ReceivedInfo): Promise<Payment> {
    await this.payments.update(
      { id: payment.id, status: In([PaymentStatus.CREATED, PaymentStatus.FAILED]) },
      {
        status: PaymentStatus.RECEIVED,
        provider_transaction_no: info.providerTransactionNo ?? null,
        response_code: info.responseCode ?? null,
        raw_response: (info.raw ?? null) as any,
        received_at: new Date(),
      },
    );
    return this.settle(await this.reload(payment.id));
  }

  private async reload(id: string): Promise<Payment> {
    const payment = await this.payments.findOne({ where: { id } });
    if (!payment) throw new Error(`Không tìm thấy giao dịch ${id}`);
    return payment;
  }

  private async setStatus(payment: Payment, status: PaymentStatus, note?: string): Promise<Payment> {
    await this.payments.update({ id: payment.id, status: PaymentStatus.RECEIVED }, { status, note: note ?? null });
    if (status === PaymentStatus.REFUND_REQUIRED) {
      this.logger.error(`Giao dịch ${payment.txn_ref} của đơn ${payment.order_id} cần hoàn tiền: ${note}`);
    }
    return this.reload(payment.id);
  }

  /** Cập nhật đơn cho giao dịch đã nhận tiền. Lỗi tạm thời thì ném ra, giao dịch vẫn ở RECEIVED để thử lại. */
  async settle(payment: Payment): Promise<Payment> {
    if (payment.status !== PaymentStatus.RECEIVED) return payment;

    const { data: order } = await axios.get(
      `${getOrderServiceUrl()}/orders/${encodeURIComponent(payment.order_id)}`,
      internalOptions(),
    );
    if (order.status === 'CANCELLED') {
      return this.setStatus(payment, PaymentStatus.REFUND_REQUIRED, 'Đơn hàng đã huỷ trước khi nhận được tiền');
    }
    if (PAID_ORDER_STATUSES.includes(order.status)) {
      const paidByOther = await this.payments.count({
        where: {
          order_id: payment.order_id,
          id: Not(payment.id),
          status: In([PaymentStatus.COMPLETED, PaymentStatus.REFUNDED]),
        },
      });
      return paidByOther > 0
        ? this.setStatus(payment, PaymentStatus.REFUND_REQUIRED, 'Đơn hàng đã được thanh toán bằng giao dịch khác')
        : this.setStatus(payment, PaymentStatus.COMPLETED);
    }

    try {
      await axios.patch(
        `${getOrderServiceUrl()}/orders/${encodeURIComponent(payment.order_id)}/status`,
        { status: 'PAID' },
        internalOptions(),
      );
    } catch (err: any) {
      // 409: đơn vừa bị huỷ (hoặc vừa được trả) đúng lúc này -> đọc lại đơn để quyết định
      if (err?.response?.status === 409) {
        const { data: latest } = await axios.get(
          `${getOrderServiceUrl()}/orders/${encodeURIComponent(payment.order_id)}`,
          internalOptions(),
        );
        if (latest.status === 'CANCELLED') {
          return this.setStatus(payment, PaymentStatus.REFUND_REQUIRED, 'Đơn hàng bị huỷ cùng lúc khách trả tiền');
        }
      }
      throw err;
    }
    return this.setStatus(payment, PaymentStatus.COMPLETED);
  }

  /** Thử lại các giao dịch đã nhận tiền nhưng đơn chưa cập nhật xong */
  async reconcile(now: Date = new Date()): Promise<number> {
    const pending = await this.payments.find({
      where: { status: PaymentStatus.RECEIVED, received_at: LessThan(new Date(now.getTime() - 15_000)) },
      order: { received_at: 'ASC' },
      take: 50,
    });
    let settled = 0;
    for (const payment of pending) {
      try {
        const result = await this.settle(payment);
        if (result.status !== PaymentStatus.RECEIVED) settled++;
      } catch (err: any) {
        this.logger.warn(`Giao dịch ${payment.txn_ref} chưa cập nhật được đơn: ${err?.message || err}`);
      }
    }
    return settled;
  }

  /** Đơn đã trả tiền bị huỷ: đánh dấu giao dịch cần hoàn tiền */
  async requireRefund(orderId: string, note: string): Promise<number> {
    const result = await this.payments.update(
      { order_id: orderId, status: PaymentStatus.COMPLETED },
      { status: PaymentStatus.REFUND_REQUIRED, note },
    );
    return result.affected || 0;
  }

  async confirmRefund(id: string, by: string, note?: string): Promise<boolean> {
    const result = await this.payments.update(
      { id, status: PaymentStatus.REFUND_REQUIRED },
      { status: PaymentStatus.REFUNDED, refunded_at: new Date(), refunded_by: by, ...(note ? { note } : {}) },
    );
    return Boolean(result.affected);
  }

  /** Tiền cần hoàn của một đơn. Còn giao dịch chưa hoàn thì tính là đang chờ, kể cả khi giao dịch khác đã hoàn. */
  async refundSummary(orderId: string) {
    const rows = await this.payments.find({
      where: { order_id: orderId, status: In([PaymentStatus.REFUND_REQUIRED, PaymentStatus.REFUNDED]) },
      order: { created_at: 'DESC' },
    });
    const waiting = rows.filter((p) => p.status === PaymentStatus.REFUND_REQUIRED);
    const shown = waiting.length > 0 ? waiting : rows;
    return {
      status: shown[0]?.status ?? null,
      amount: shown.reduce((sum, p) => sum + Number(p.amount), 0),
      refundedAt: waiting.length > 0 ? null : (rows[0]?.refunded_at ?? null),
    };
  }

  findById(id: string) {
    return this.payments.findOne({ where: { id } });
  }

  list(filter: { orderId?: string; status?: PaymentStatus; branchId?: string }) {
    return this.payments.find({
      where: {
        ...(filter.orderId ? { order_id: filter.orderId } : {}),
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.branchId ? { branch_id: filter.branchId } : {}),
      },
      select: [
        'id', 'order_id', 'branch_id', 'provider', 'txn_ref', 'amount', 'status', 'provider_transaction_no',
        'response_code', 'note', 'received_at', 'refunded_at', 'refunded_by', 'created_at',
      ],
      order: { created_at: 'DESC' },
      take: 200,
    });
  }
}

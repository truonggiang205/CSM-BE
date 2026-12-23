import { ConflictException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { CashRemittance } from '../entities/cash-remittance.entity';
import { Order } from '../entities/order.entity';
import { CreateRemittanceDto, MAX_ORDERS_PER_REMITTANCE } from './cash.dto';

const COD_SQL = "UPPER(COALESCE(o.payment_method, 'COD')) = 'COD'";
/** Tiền online khách trả thẳng vào tài khoản công ty qua cổng thanh toán */
const ONLINE_PAID_SQL = `(NOT ${COD_SQL} AND o.status IN ('PAID', 'DELIVERING', 'SHIPPED'))`;
/** Tiền COD tính khi đơn giao xong: SHIPPED là trạng thái kết thúc nên số tiền không đổi sau khi nộp */
const COD_COLLECTED_SQL = `(${COD_SQL} AND o.status = 'SHIPPED')`;
const HOLDING_SQL = `(${COD_COLLECTED_SQL} AND o.remittance_id IS NULL)`;
const REMITTED_SQL = `(${COD_COLLECTED_SQL} AND o.remittance_id IS NOT NULL)`;

export interface BranchCashSummary {
  branchId: string;
  onlineAmount: number;
  onlineOrders: number;
  holdingAmount: number;
  holdingOrders: number;
  remittedAmount: number;
  remittedOrders: number;
  /** Đơn COD giao xong sớm nhất mà tiền còn ở chi nhánh */
  oldestHoldingAt: Date | null;
}

@Injectable()
export class CashService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Tiền của từng chi nhánh: đã về công ty (online, COD đã nộp) và COD còn giữ tại chi nhánh. */
  async getSummary(branchId?: string): Promise<BranchCashSummary[]> {
    const qb = this.dataSource
      .getRepository(Order)
      .createQueryBuilder('o')
      .select('o.branch_id', 'branchId')
      .addSelect(`MIN(CASE WHEN ${HOLDING_SQL} THEN COALESCE(o.shipped_at, o.updated_at) END)`, 'oldestHoldingAt')
      .where(`(${ONLINE_PAID_SQL} OR ${COD_COLLECTED_SQL})`)
      .groupBy('o.branch_id')
      .orderBy('o.branch_id', 'ASC');
    for (const [name, condition] of [
      ['online', ONLINE_PAID_SQL],
      ['holding', HOLDING_SQL],
      ['remitted', REMITTED_SQL],
    ]) {
      qb.addSelect(`SUM(CASE WHEN ${condition} THEN o.total_amount ELSE 0 END)`, `${name}Amount`);
      qb.addSelect(`SUM(CASE WHEN ${condition} THEN 1 ELSE 0 END)`, `${name}Orders`);
    }
    if (branchId) qb.andWhere('o.branch_id = :branchId', { branchId });

    const rows = await qb.getRawMany();
    return rows.map((r) => ({
      branchId: r.branchId,
      onlineAmount: Number(r.onlineAmount) || 0,
      onlineOrders: Number(r.onlineOrders) || 0,
      holdingAmount: Number(r.holdingAmount) || 0,
      holdingOrders: Number(r.holdingOrders) || 0,
      remittedAmount: Number(r.remittedAmount) || 0,
      remittedOrders: Number(r.remittedOrders) || 0,
      oldestHoldingAt: r.oldestHoldingAt || null,
    }));
  }

  private holdingQuery(manager: EntityManager, branchId: string) {
    return manager
      .getRepository(Order)
      .createQueryBuilder('o')
      .where('o.branch_id = :branchId', { branchId })
      .andWhere(HOLDING_SQL);
  }

  /** Các đơn COD đã giao mà chi nhánh chưa nộp tiền, đơn cũ trước. */
  async getHoldingOrders(branchId: string) {
    const [orders, total] = await this.holdingQuery(this.dataSource.manager, branchId)
      .select(['o.id', 'o.total_amount', 'o.shipped_at', 'o.updated_at'])
      .orderBy('o.shipped_at', 'ASC')
      .addOrderBy('o.id', 'ASC')
      .take(MAX_ORDERS_PER_REMITTANCE)
      .getManyAndCount();
    return {
      total,
      items: orders.map((o) => ({
        id: o.id,
        amount: Number(o.total_amount) || 0,
        collectedAt: o.shipped_at || o.updated_at,
      })),
    };
  }

  async getRemittances(branchId: string | undefined, page = 1, limit = 10) {
    const [items, total] = await this.dataSource.getRepository(CashRemittance).findAndCount({
      where: branchId ? { branch_id: branchId } : {},
      order: { created_at: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return {
      items: items.map((r) => ({ ...r, amount: Number(r.amount) || 0 })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /**
   * Công ty xác nhận đã nhận tiền của các đơn được chọn. Số tiền do server cộng từ đơn, không nhận từ client.
   * UPDATE có điều kiện remittance_id IS NULL nên hai người bấm cùng lúc thì chỉ một phiếu được tạo.
   */
  async createRemittance(dto: CreateRemittanceDto, receivedBy: string) {
    const orderIds = [...new Set(dto.orderIds)];
    return this.dataSource.transaction(async (manager) => {
      const orders = await this.holdingQuery(manager, dto.branchId)
        .andWhere('o.id IN (:...orderIds)', { orderIds })
        .select(['o.id', 'o.total_amount'])
        .getMany();
      const changed = new ConflictException(
        'Có đơn đã được nộp tiền hoặc không còn hợp lệ. Hãy tải lại danh sách rồi xác nhận lại.',
      );
      if (orders.length !== orderIds.length) throw changed;

      const remittance = await manager.save(
        manager.create(CashRemittance, {
          branch_id: dto.branchId,
          amount: orders.reduce((sum, o) => sum + Number(o.total_amount), 0),
          order_count: orders.length,
          note: dto.note?.trim() || null,
          received_by: receivedBy,
        }),
      );
      const result = await manager
        .createQueryBuilder()
        .update(Order)
        .set({ remittance_id: remittance.id })
        .where('id IN (:...orderIds)', { orderIds })
        .andWhere('remittance_id IS NULL')
        .execute();
      if (result.affected !== orderIds.length) throw changed;
      return remittance;
    });
  }
}

import { DataSource } from 'typeorm';
import { CashService } from '../../apps/order-service/src/cash/cash.service';
import { CashRemittance } from '../../apps/order-service/src/entities/cash-remittance.entity';
import { Order, OrderStatus } from '../../apps/order-service/src/entities/order.entity';
import { OrderItem } from '../../apps/order-service/src/entities/order-item.entity';
import { createTestDatabase } from './test-database';

describe('Tiền COD nộp về công ty trên MySQL thật', () => {
  let dataSource: DataSource;
  let drop: () => Promise<void>;
  let cash: CashService;

  beforeAll(async () => {
    ({ dataSource, drop } = await createTestDatabase('order', [Order, OrderItem, CashRemittance]));
    cash = new CashService(dataSource);
  });
  afterAll(() => drop?.());
  beforeEach(async () => {
    await dataSource.query('DELETE FROM orders');
    await dataSource.query('DELETE FROM cash_remittances');
  });

  const addOrder = async (status: OrderStatus, payment_method: string, total_amount: number, branch_id = 'br-01') => {
    const repo = dataSource.getRepository(Order);
    const saved = await repo.save(
      repo.create({ user_id: 'u1', branch_id, status, payment_method, total_amount, shipped_at: new Date() }),
    );
    return saved.id;
  };

  it('chia đúng tiền online, COD đang giữ và COD đã nộp theo chi nhánh', async () => {
    const first = await addOrder(OrderStatus.SHIPPED, 'COD', 100000);
    await addOrder(OrderStatus.SHIPPED, 'COD', 50000);
    await addOrder(OrderStatus.DELIVERING, 'COD', 70000); // chưa giao xong
    await addOrder(OrderStatus.PAID, 'MOMO', 30000);
    await addOrder(OrderStatus.PENDING, 'MOMO', 20000); // chưa trả
    await addOrder(OrderStatus.CANCELLED, 'MOMO', 20000);
    await addOrder(OrderStatus.SHIPPED, 'COD', 9000, 'br-02');

    const receipt = await cash.createRemittance({ branchId: 'br-01', orderIds: [first], note: ' Ca sáng ' }, 'admin@csm.vn');
    expect(receipt).toMatchObject({ amount: 100000, order_count: 1, note: 'Ca sáng', received_by: 'admin@csm.vn' });

    const summary = await cash.getSummary();
    expect(summary.map((s) => s.branchId)).toEqual(['br-01', 'br-02']);
    expect(summary[0]).toMatchObject({
      onlineAmount: 30000,
      onlineOrders: 1,
      holdingAmount: 50000,
      holdingOrders: 1,
      remittedAmount: 100000,
      remittedOrders: 1,
    });
    expect(summary[0].oldestHoldingAt).toBeTruthy();
    expect(await cash.getSummary('br-02')).toHaveLength(1);
    expect(await cash.getHoldingOrders('br-01')).toMatchObject({ total: 1, items: [{ amount: 50000 }] });
    expect(await cash.getRemittances('br-01')).toMatchObject({ total: 1, items: [{ id: receipt.id, amount: 100000 }] });
    expect((await cash.getRemittances('br-02')).total).toBe(0);
  });

  it('từ chối cả phiếu khi có đơn chi nhánh khác, chưa giao xong hoặc trả online', async () => {
    const good = await addOrder(OrderStatus.SHIPPED, 'COD', 10000);
    const bad = [
      await addOrder(OrderStatus.SHIPPED, 'COD', 10000, 'br-02'),
      await addOrder(OrderStatus.DELIVERING, 'COD', 10000),
      await addOrder(OrderStatus.SHIPPED, 'MOMO', 10000),
    ];
    for (const id of bad) {
      await expect(cash.createRemittance({ branchId: 'br-01', orderIds: [good, id] }, 'admin')).rejects.toMatchObject({ status: 409 });
    }
    expect(await dataSource.getRepository(CashRemittance).count()).toBe(0);
    expect((await cash.getHoldingOrders('br-01')).total).toBe(1);
  });

  it('hai admin xác nhận cùng lúc chỉ tạo một phiếu', async () => {
    const ids = await Promise.all(Array.from({ length: 5 }, () => addOrder(OrderStatus.SHIPPED, 'COD', 10000)));
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => cash.createRemittance({ branchId: 'br-01', orderIds: ids }, 'admin')),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await dataSource.getRepository(CashRemittance).count()).toBe(1);
  });
});

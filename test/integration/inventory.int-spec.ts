import { DataSource } from 'typeorm';
import { InventoryController } from '../../apps/inventory-service/src/inventory.controller';
import { Branch } from '../../apps/inventory-service/src/entities/branch.entity';
import { Stock } from '../../apps/inventory-service/src/entities/stock.entity';
import { StockTransaction, TransactionType } from '../../apps/inventory-service/src/entities/stock-transaction.entity';
import { createTestDatabase } from './test-database';

const outcome = async (p: Promise<any>) => p.then(() => 'ok', (e) => e.getStatus?.() ?? e.message);

describe('Kho hàng trên MySQL thật', () => {
  let dataSource: DataSource;
  let drop: () => Promise<void>;
  let controller: InventoryController;
  let branchId: string;

  beforeAll(async () => {
    ({ dataSource, drop } = await createTestDatabase('inventory', [Branch, Stock, StockTransaction]));
    controller = new InventoryController(
      dataSource.getRepository(Stock),
      dataSource.getRepository(Branch),
      dataSource.getRepository(StockTransaction),
      dataSource,
    );
    branchId = (await dataSource.getRepository(Branch).save({ name: 'Chi nhánh test' })).id;
  });

  afterAll(() => drop?.());

  const addStock = (productId: string, quantity: number) =>
    dataSource.getRepository(Stock).save({ product_id: productId, branch_id: branchId, quantity });
  const stockOf = (productId: string) =>
    dataSource.getRepository(Stock).findOneByOrFail({ product_id: productId, branch_id: branchId });

  it('60 đơn cùng mua món còn 20 thì đúng 20 đơn giữ được hàng', async () => {
    await addStock('p-oversell', 20);
    const results = await Promise.all(
      Array.from({ length: 60 }, (_, i) =>
        outcome(controller.reserveStock({ branchId, referenceId: `os-${i}`, items: [{ productId: 'p-oversell', quantity: 1 }] })),
      ),
    );
    expect(results.filter((r) => r === 'ok')).toHaveLength(20);
    expect(results.filter((r) => r === 400)).toHaveLength(40);
    expect(await stockOf('p-oversell')).toMatchObject({ quantity: 20, reserved_quantity: 20 });
  });

  it('gửi lặp cùng một đơn 10 lần chỉ giữ và trừ kho một lần', async () => {
    await addStock('p-repeat', 10);
    const body = { branchId, referenceId: 'repeat-1', items: [{ productId: 'p-repeat', quantity: 3 }] };
    expect(await Promise.all(Array.from({ length: 10 }, () => outcome(controller.reserveStock(body))))).toEqual(Array(10).fill('ok'));
    expect(await stockOf('p-repeat')).toMatchObject({ quantity: 10, reserved_quantity: 3 });

    expect(await Promise.all(Array.from({ length: 10 }, () => outcome(controller.confirmDeductStock(body))))).toEqual(Array(10).fill('ok'));
    expect(await stockOf('p-repeat')).toMatchObject({ quantity: 7, reserved_quantity: 0 });
  });

  it('trả tiền và huỷ cùng lúc: chỉ một bên thắng, kho luôn khớp sổ', async () => {
    await addStock('p-race', 100);
    let expected = 100;
    for (let i = 0; i < 20; i++) {
      const body = { branchId, referenceId: `race-${i}`, items: [{ productId: 'p-race', quantity: 1 }] };
      await controller.reserveStock(body);
      const calls = [() => controller.confirmDeductStock(body), () => controller.releaseStock(body)];
      if (i % 2) calls.reverse();
      const results = await Promise.all(calls.map((c) => outcome(c())));
      expect(results.sort()).toEqual([409, 'ok']);

      const txs = await dataSource.getRepository(StockTransaction).findBy({ reference_id: `race-${i}` });
      const types = txs.map((t) => t.type).filter((t) => t !== TransactionType.RESERVE);
      expect(types).toHaveLength(1);
      if (types[0] === TransactionType.OUT) expected -= 1;
    }
    expect(await stockOf('p-race')).toMatchObject({ quantity: expected, reserved_quantity: 0 });
  });

  it('hai đơn có cùng món nhưng khác thứ tự không bị deadlock', async () => {
    await addStock('p-a', 100);
    await addStock('p-b', 100);
    const a = { productId: 'p-a', quantity: 1 };
    const b = { productId: 'p-b', quantity: 1 };
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        outcome(controller.reserveStock({ branchId, referenceId: `dl-${i}`, items: i % 2 ? [a, b] : [b, a] })),
      ),
    );
    expect(results).toEqual(Array(40).fill('ok'));
    expect(await stockOf('p-a')).toMatchObject({ reserved_quantity: 40 });
    expect(await stockOf('p-b')).toMatchObject({ reserved_quantity: 40 });
  });
});

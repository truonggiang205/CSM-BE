import { Branch } from '../../../apps/inventory-service/src/entities/branch.entity';
import { Stock } from '../../../apps/inventory-service/src/entities/stock.entity';
import { StockTransaction, TransactionType } from '../../../apps/inventory-service/src/entities/stock-transaction.entity';
import { daysFromNow, seedUuid } from '../config';
import { chunkArray, pickWeighted, randInt } from '../generators';
import { SeedContext } from '../types';

const ALL_BRANCH_DEFS = [
  {
    id: 'br-01',
    name: 'CSM Bến Nghé - Quận 1',
    address: '123 Lê Lợi, Phường Bến Nghé, Quận 1, TP.HCM',
    phone: '028.3822.0001',
    latitude: 10.77196,
    longitude: 106.70014,
    is_active: true,
  },
  {
    id: 'br-02',
    name: 'CSM Phú Mỹ Hưng - Quận 7',
    address: '456 Nguyễn Lương Bằng, Phường Tân Phú, Quận 7, TP.HCM',
    phone: '028.5413.0002',
    latitude: 10.7295,
    longitude: 106.7218,
    is_active: true,
  },
  {
    id: 'br-03',
    name: 'CSM Hàng Xanh - Bình Thạnh',
    address: '789 Điện Biên Phủ, Phường 25, Quận Bình Thạnh, TP.HCM',
    phone: '028.3512.0003',
    latitude: 10.8016,
    longitude: 106.7118,
    is_active: true,
  },
  {
    id: 'br-04',
    name: 'CSM Võ Văn Tần - Quận 3',
    address: '215 Võ Văn Tần, Phường 5, Quận 3, TP.HCM',
    phone: '028.3930.0004',
    latitude: 10.7745,
    longitude: 106.6881,
    is_active: true,
  },
  {
    id: 'br-05',
    name: 'CSM Cộng Hòa - Tân Bình',
    address: '364 Cộng Hòa, Phường 13, Quận Tân Bình, TP.HCM',
    phone: '028.3810.0005',
    latitude: 10.8019,
    longitude: 106.6472,
    is_active: true,
  },
];

const INACTIVE_BRANCH_DEF = {
  id: 'br-99',
  name: 'CSM Thủ Đức (Đang nâng cấp)',
  address: null as any,
  phone: null as any,
  latitude: null,
  longitude: null,
  is_active: false,
};

/** Phiếu nhập kho ban đầu của một dòng tồn; đặt trước mọi đơn hàng demo (đơn cũ nhất cách đây 300 ngày) */
export function initialStockTransaction(stockId: string, quantity: number): Partial<StockTransaction> {
  return {
    id: seedUuid(`tx:init:${stockId}`),
    stock_id: stockId,
    type: TransactionType.IN,
    quantity,
    reference_id: `SEED-INIT-${stockId.slice(0, 8)}`,
    created_at: daysFromNow(-320),
  };
}

export async function seedInventoryModule(ctx: SeedContext): Promise<void> {
  const { profile, rng } = ctx;
  const activeDefs = ALL_BRANCH_DEFS.slice(0, profile.branchesActive);
  const allDefs = [...activeDefs, INACTIVE_BRANCH_DEF];

  await ctx.ds.inventory.transaction(async (em) => {
    const branchRepo = em.getRepository(Branch);
    const stockRepo = em.getRepository(Stock);
    const txRepo = em.getRepository(StockTransaction);

    // 1. Branches
    let brCreated = 0;
    let brSkipped = 0;
    for (const def of allDefs) {
      let branch = await branchRepo.findOne({ where: { id: def.id } });
      if (!branch) {
        branch = await branchRepo.save(branchRepo.create(def));
        brCreated++;
      } else {
        brSkipped++;
      }
      ctx.branchesById.set(branch.id, branch);
      if (branch.is_active) ctx.activeBranchIds.push(branch.id);
    }
    ctx.reports.push({
      database: 'csm_inventory',
      table: 'branches',
      created: brCreated,
      skipped: brSkipped,
      total: await branchRepo.count(),
      notes: `${ctx.activeBranchIds.length} chi nhánh hoạt động (có GPS) + 1 chi nhánh is_active=false (NULL coords/phone/address)`,
    });

    // 2. Stocks cho toàn bộ sản phẩm trên tất cả chi nhánh hoạt động (bulk insert)
    const existingStocks = await stockRepo.find();
    const existingKeySet = new Set(existingStocks.map((s) => `${s.product_id}::${s.branch_id}`));
    const allProducts = Array.from(ctx.productsBySku.values());

    const stocksToInsert: Array<Partial<Stock>> = [];
    for (const prod of allProducts) {
      for (const branchId of ctx.activeBranchIds) {
        const key = `${prod.id}::${branchId}`;
        if (existingKeySet.has(key)) continue;

        // 82% dồi dào, 11% sắp hết (1-5), 7% hết hàng (0). Hàng giữ chỗ do module Order ghi theo đơn PENDING thật.
        const isCoreBr01 = branchId === 'br-01' && prod.sku.endsWith('-001');
        const state = isCoreBr01
          ? 'abundant'
          : pickWeighted(rng, [
              { value: 'abundant', weight: 82 },
              { value: 'low', weight: 11 },
              { value: 'out', weight: 7 },
            ]);

        let quantity = randInt(rng, 40, 260);
        if (state === 'low') {
          quantity = randInt(rng, 1, 5);
        } else if (state === 'out') {
          quantity = 0;
        }

        stocksToInsert.push({
          id: seedUuid(`stock:${prod.id}:${branchId}`),
          product_id: prod.id,
          branch_id: branchId,
          quantity,
          reserved_quantity: 0,
        });
      }
    }

    for (const chunk of chunkArray(stocksToInsert, 100)) {
      await stockRepo.createQueryBuilder().insert().into(Stock).values(chunk).orIgnore().execute();
    }

    const allStocks = await stockRepo.find();
    for (const s of allStocks) {
      ctx.stocksByKey.set(`${s.product_id}::${s.branch_id}`, s);
    }

    ctx.reports.push({
      database: 'csm_inventory',
      table: 'stocks',
      created: stocksToInsert.length,
      skipped: allProducts.length * ctx.activeBranchIds.length - stocksToInsert.length,
      total: allStocks.length,
      notes: 'Phân bố thực tế: ~82% dồi dào, ~11% sắp hết, ~7% hết hàng',
    });

    // 3. Giao dịch nhập kho ban đầu + vài lần xuất huỷ thủ công (reference_id = NULL).
    //    Sổ kho phải khớp: tổng IN + RETURN - OUT = tồn hiện tại, nên lượng nhập gồm cả phần đã xuất huỷ.
    const txToInsert: Array<Partial<StockTransaction>> = [];
    stocksToInsert.forEach((s, i) => {
      const discarded = i < 5 ? randInt(rng, 1, 3) : 0;
      const received = (s.quantity ?? 0) + discarded;
      if (received > 0) txToInsert.push(initialStockTransaction(s.id!, received));
      if (discarded > 0) {
        txToInsert.push({
          id: seedUuid(`tx:manual-null:${s.id}`),
          stock_id: s.id,
          type: TransactionType.OUT,
          quantity: discarded,
          reference_id: null as any,
        });
      }
    });

    for (const chunk of chunkArray(txToInsert, 100)) {
      await txRepo.createQueryBuilder().insert().into(StockTransaction).values(chunk).orIgnore().execute();
    }

    ctx.reports.push({
      database: 'csm_inventory',
      table: 'stock_transactions',
      created: txToInsert.length,
      skipped: 0,
      total: await txRepo.count(),
      notes: 'Nhập kho IN + xuất thủ công OUT (reference_id=NULL); RESERVE/CANCEL_RESERVE/RETURN bổ sung ở module Order',
    });
  });
}

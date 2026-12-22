import { AllDataSources } from './config';
import { createRng, SeedProfile } from './generators';
import { User } from '../../apps/auth-service/src/entities/user.entity';
import { Branch } from '../../apps/inventory-service/src/entities/branch.entity';
import { Category } from '../../apps/product-service/src/entities/category.entity';
import { Product } from '../../apps/product-service/src/entities/product.entity';
import { Stock } from '../../apps/inventory-service/src/entities/stock.entity';
import { Voucher } from '../../apps/discount-service/src/entities/voucher.entity';
import { Combo } from '../../apps/discount-service/src/entities/combo.entity';
import { FlashSaleCampaign } from '../../apps/discount-service/src/entities/flash-sale-campaign.entity';
import { FlashSaleItem } from '../../apps/discount-service/src/entities/flash-sale-item.entity';
import { Order } from '../../apps/order-service/src/entities/order.entity';

export interface TableSeedReport {
  database: string;
  table: string;
  created: number;
  skipped: number;
  total: number;
  notes?: string;
}

export interface SeedContext {
  ds: AllDataSources;
  profile: SeedProfile;
  rng: () => number;
  usersByEmail: Map<string, User>;
  customers: User[];
  staffUsers: User[];
  managerUsers: User[];
  branchesById: Map<string, Branch>;
  activeBranchIds: string[];
  categoriesByName: Map<string, Category>;
  productsBySku: Map<string, Product>;
  activeProducts: Product[];
  stocksByKey: Map<string, Stock>;
  vouchersByCode: Map<string, Voucher>;
  combosByName: Map<string, Combo>;
  activeCombos: Combo[];
  campaignsByName: Map<string, FlashSaleCampaign>;
  flashSaleItemsByKey: Map<string, FlashSaleItem>;
  ordersByKey: Map<string, Order>;
  allSeededOrders: Order[];
  reports: TableSeedReport[];
}

export function createSeedContext(ds: AllDataSources, profile: SeedProfile): SeedContext {
  return {
    ds,
    profile,
    rng: createRng(20260404),
    usersByEmail: new Map(),
    customers: [],
    staffUsers: [],
    managerUsers: [],
    branchesById: new Map(),
    activeBranchIds: [],
    categoriesByName: new Map(),
    productsBySku: new Map(),
    activeProducts: [],
    stocksByKey: new Map(),
    vouchersByCode: new Map(),
    combosByName: new Map(),
    activeCombos: [],
    campaignsByName: new Map(),
    flashSaleItemsByKey: new Map(),
    ordersByKey: new Map(),
    allSeededOrders: [],
    reports: [],
  };
}

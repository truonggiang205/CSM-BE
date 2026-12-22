import { getRepositoryToken } from '@nestjs/typeorm';
import { Payment } from '../entities/payment.entity';
import { PaymentLedgerService } from '../payment-ledger.service';

/** So một giá trị với điều kiện where của TypeORM (giá trị thường, In, Not, LessThan) */
function matches(value: any, condition: any): boolean {
  if (condition && typeof condition === 'object' && '_type' in condition) {
    if (condition._type === 'in') return condition._value.includes(value);
    if (condition._type === 'not') return value !== condition._value;
    if (condition._type === 'lessThan') return value < condition._value;
    throw new Error(`Repository giả chưa hỗ trợ điều kiện ${condition._type}`);
  }
  return value === condition;
}

/** Repository giả trong bộ nhớ cho unit test của payment-service */
export function ledgerProviders(rows: any[] = []) {
  const filter = (where: any) => rows.filter((r) => Object.keys(where).every((k) => matches(r[k], where[k])));
  const repository = {
    create: (data: any) => ({ ...data }),
    save: async (data: any) => {
      const row = { id: `pay-${rows.length + 1}`, created_at: new Date(), ...data };
      rows.push(row);
      return { ...row };
    },
    findOne: async ({ where }: any) => {
      const found = filter(where)[0];
      return found ? { ...found } : null;
    },
    find: async ({ where }: any) => filter(where).map((r) => ({ ...r })),
    count: async ({ where }: any) => filter(where).length,
    update: async (where: any, changes: any) => {
      const targets = filter(where);
      targets.forEach((r) => Object.assign(r, changes));
      return { affected: targets.length };
    },
  };
  return [PaymentLedgerService, { provide: getRepositoryToken(Payment), useValue: repository }];
}

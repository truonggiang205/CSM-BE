import { DataSource } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { User, UserRole } from './entities/user.entity';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
if (!process.env.AUTH_DB_URL) {
  dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
}
if (!process.env.AUTH_DB_URL) {
  dotenv.config({ path: path.resolve(process.cwd(), '.env') });
}

const seedPassword = process.env.SEED_PASSWORD;
if (!seedPassword) {
  console.error('❌ Thiếu biến môi trường bắt buộc: SEED_PASSWORD');
  process.exit(1);
}

const seedUsers = [
  {
    email: 'admin@csm.vn',
    full_name: 'Quản trị viên CSM',
    phone: '0900000001',
    password: process.env.SEED_ADMIN_PASSWORD || seedPassword,
    role: UserRole.ADMIN,
    branch_id: null,
  },
  {
    email: 'manager.q1@csm.vn',
    full_name: 'Quản lý Quận 1',
    phone: '0900000002',
    password: process.env.SEED_MANAGER_PASSWORD || seedPassword,
    role: UserRole.BRANCH_MANAGER,
    branch_id: 'br-01',
  },
  {
    email: 'staff.q1@csm.vn',
    full_name: 'Nhân viên Quận 1',
    phone: '0900000004',
    password: process.env.SEED_STAFF_PASSWORD || seedPassword,
    role: UserRole.STAFF,
    branch_id: 'br-01',
  },
  {
    email: 'customer@csm.vn',
    full_name: 'Khách hàng Demo',
    phone: '0900000003',
    password: process.env.SEED_CUSTOMER_PASSWORD || seedPassword,
    role: UserRole.CUSTOMER,
    branch_id: null,
  },
];

async function runSeed() {
  const dbUrl = process.env.AUTH_DB_URL;
  if (!dbUrl) {
    console.error('❌ Thiếu biến môi trường bắt buộc: AUTH_DB_URL');
    process.exit(1);
  }
  const hasSsl = dbUrl.includes('ssl-mode=REQUIRED');

  const dataSource = new DataSource({
    type: 'mysql',
    url: dbUrl,
    entities: [User],
    synchronize: true,
    ssl: hasSsl ? { rejectUnauthorized: false } : false,
  });

  await dataSource.initialize();
  console.log('Connected to Auth DB. Seeding users...');

  const userRepo = dataSource.getRepository(User);

  for (const item of seedUsers) {
    const existing = await userRepo.findOne({ where: { email: item.email } });
    const salt = await bcrypt.genSalt(10);
    const password_hash = await bcrypt.hash(item.password, salt);

    if (existing) {
      existing.password_hash = password_hash;
      existing.role = item.role;
      existing.branch_id = (item.branch_id || null) as any;
      existing.full_name = existing.full_name || item.full_name;
      existing.phone = existing.phone || item.phone;
      // Mở khoá tài khoản demo nếu trước đó bị khoá do nhập sai mật khẩu
      existing.failed_login_attempts = 0;
      existing.locked_until = null;
      await userRepo.save(existing);
      console.log(`Updated user: ${item.email} (${item.role})`);
    } else {
      const newUser = userRepo.create({
        email: item.email,
        password_hash,
        role: item.role,
        branch_id: (item.branch_id || null) as any,
        full_name: item.full_name,
        phone: item.phone,
      });
      await userRepo.save(newUser);
      console.log(`Created user: ${item.email} (${item.role})`);
    }
  }

  await dataSource.destroy();
  console.log('Seeding finished successfully.');
}

runSeed().catch((err) => {
  console.error('Seed error:', err);
  process.exit(1);
});

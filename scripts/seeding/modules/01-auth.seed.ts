import { randomBytes } from 'crypto';
import * as bcrypt from 'bcryptjs';
import { User, UserRole } from '../../../apps/auth-service/src/entities/user.entity';
import { RefreshToken } from '../../../apps/auth-service/src/entities/refresh-token.entity';
import { EmailVerification } from '../../../apps/auth-service/src/entities/email-verification.entity';
import { daysFromNow, MEDIA, requireEnv, seedUuid } from '../config';
import {
  chunkArray,
  createRng,
  generateDistributedPastDate,
  generateRealisticEmail,
  generateVietnameseName,
  generateVietnamesePhone,
  pickOne,
  randInt,
} from '../generators';
import { SeedContext } from '../types';

export async function seedAuthModule(ctx: SeedContext): Promise<void> {
  const { profile, rng } = ctx;
  const seedPassword = requireEnv('SEED_PASSWORD');
  const rolePasswords: Record<UserRole, string> = {
    [UserRole.ADMIN]: process.env.SEED_ADMIN_PASSWORD || seedPassword,
    [UserRole.BRANCH_MANAGER]: process.env.SEED_MANAGER_PASSWORD || seedPassword,
    [UserRole.STAFF]: process.env.SEED_STAFF_PASSWORD || seedPassword,
    [UserRole.CUSTOMER]: process.env.SEED_CUSTOMER_PASSWORD || seedPassword,
  };

  const salt = await bcrypt.genSalt(10);
  const roleHashes: Record<UserRole, string> = {
    [UserRole.ADMIN]: await bcrypt.hash(rolePasswords[UserRole.ADMIN], salt),
    [UserRole.BRANCH_MANAGER]: await bcrypt.hash(rolePasswords[UserRole.BRANCH_MANAGER], salt),
    [UserRole.STAFF]: await bcrypt.hash(rolePasswords[UserRole.STAFF], salt),
    [UserRole.CUSTOMER]: await bcrypt.hash(rolePasswords[UserRole.CUSTOMER], salt),
  };
  // Mã OTP ngẫu nhiên, không in ra: nếu dùng mã cố định thì ai đọc repo cũng đặt lại được mật khẩu tài khoản demo
  const unknownOtpHash = await bcrypt.hash(randomBytes(16).toString('hex'), salt);

  const avatarPool = Object.values(MEDIA.avatars);
  const branchIds = Array.from({ length: profile.branchesActive }, (_, i) => `br-0${i + 1}`);

  const userRows: Array<Partial<User> & { email: string; role: UserRole }> = [
    // --- Tài khoản chuẩn demo & quản trị ---
    {
      email: 'admin@csm.vn',
      role: UserRole.ADMIN,
      branch_id: null as any,
      full_name: 'Nguyễn Minh Khôi',
      phone: '0901000001',
      avatar_url: MEDIA.avatars.admin,
      is_locked: false,
      failed_login_attempts: 0,
      locked_until: null,
      reset_code_hash: null,
      reset_code_expires_at: null,
      reset_code_sent_at: null,
      reset_code_attempts: 0,
      created_at: daysFromNow(-240),
    },
    {
      email: 'admin.ops@csm.vn',
      role: UserRole.ADMIN,
      branch_id: null as any,
      full_name: 'Trần Hoàng Nam',
      phone: '0901000009',
      avatar_url: MEDIA.avatars.manager2,
      is_locked: false,
      failed_login_attempts: 0,
      locked_until: null,
      reset_code_hash: null,
      reset_code_expires_at: null,
      reset_code_sent_at: null,
      reset_code_attempts: 0,
      created_at: daysFromNow(-200),
    },
    {
      email: 'manager.q1@csm.vn',
      role: UserRole.BRANCH_MANAGER,
      branch_id: 'br-01',
      full_name: 'Trần Thảo Vy',
      phone: '0901000002',
      avatar_url: MEDIA.avatars.manager1,
      is_locked: false,
      failed_login_attempts: 0,
      locked_until: null,
      reset_code_hash: null,
      reset_code_expires_at: null,
      reset_code_sent_at: null,
      reset_code_attempts: 0,
      created_at: daysFromNow(-180),
    },
    {
      email: 'manager.q2@csm.vn',
      role: UserRole.BRANCH_MANAGER,
      branch_id: 'br-02',
      full_name: 'Lê Hoàng Phúc',
      phone: '0901000003',
      avatar_url: MEDIA.avatars.manager2,
      is_locked: false,
      failed_login_attempts: 0,
      locked_until: null,
      reset_code_hash: null,
      reset_code_expires_at: null,
      reset_code_sent_at: null,
      reset_code_attempts: 0,
      created_at: daysFromNow(-175),
    },
    {
      email: 'staff.q1@csm.vn',
      role: UserRole.STAFF,
      branch_id: 'br-01',
      full_name: 'Võ Ngọc Hân',
      phone: '0902000001',
      avatar_url: MEDIA.avatars.staff1,
      is_locked: false,
      failed_login_attempts: 0,
      locked_until: null,
      reset_code_hash: null,
      reset_code_expires_at: null,
      reset_code_sent_at: null,
      reset_code_attempts: 0,
      created_at: daysFromNow(-160),
    },
    {
      email: 'staff.q2@csm.vn',
      role: UserRole.STAFF,
      branch_id: 'br-02',
      full_name: 'Đặng Gia Bảo',
      phone: '0902000002',
      avatar_url: MEDIA.avatars.staff2,
      is_locked: false,
      failed_login_attempts: 0,
      locked_until: null,
      reset_code_hash: null,
      reset_code_expires_at: null,
      reset_code_sent_at: null,
      reset_code_attempts: 0,
      created_at: daysFromNow(-155),
    },
    {
      email: 'customer@csm.vn',
      role: UserRole.CUSTOMER,
      branch_id: null as any,
      full_name: 'Nguyễn Thị Thu Hà',
      phone: '0913111222',
      avatar_url: MEDIA.avatars.customer1,
      is_locked: false,
      failed_login_attempts: 0,
      locked_until: null,
      reset_code_hash: null,
      reset_code_expires_at: null,
      reset_code_sent_at: null,
      reset_code_attempts: 0,
      created_at: daysFromNow(-150),
    },
    {
      email: 'customer1@csm.vn',
      role: UserRole.CUSTOMER,
      branch_id: null as any,
      full_name: 'Huỳnh Quốc Khánh',
      phone: '0913222333',
      avatar_url: MEDIA.avatars.customer2,
      is_locked: false,
      failed_login_attempts: 0,
      locked_until: null,
      reset_code_hash: null,
      reset_code_expires_at: null,
      reset_code_sent_at: null,
      reset_code_attempts: 0,
      created_at: daysFromNow(-140),
    },
    {
      email: 'customer2@csm.vn',
      role: UserRole.CUSTOMER,
      branch_id: null as any,
      full_name: 'Đỗ Mỹ Linh',
      phone: '0913333444',
      avatar_url: MEDIA.avatars.customer3,
      is_locked: false,
      failed_login_attempts: 0,
      locked_until: null,
      reset_code_hash: null,
      reset_code_expires_at: null,
      reset_code_sent_at: null,
      reset_code_attempts: 0,
      created_at: daysFromNow(-130),
    },
    // --- Các trường hợp biên bắt buộc ---
    {
      email: 'minimal.profile@csm.vn',
      role: UserRole.CUSTOMER,
      branch_id: null as any,
      full_name: null,
      phone: null,
      avatar_url: null,
      is_locked: false,
      failed_login_attempts: 0,
      locked_until: null,
      reset_code_hash: null,
      reset_code_expires_at: null,
      reset_code_sent_at: null,
      reset_code_attempts: 0,
      created_at: daysFromNow(-90),
    },
    {
      email: 'locked.manual@csm.vn',
      role: UserRole.CUSTOMER,
      branch_id: null as any,
      full_name: 'Trương Văn Hùng',
      phone: '0909666777',
      avatar_url: null,
      is_locked: true,
      failed_login_attempts: 0,
      locked_until: null,
      reset_code_hash: null,
      reset_code_expires_at: null,
      reset_code_sent_at: null,
      reset_code_attempts: 0,
      created_at: daysFromNow(-85),
    },
    {
      email: 'locked.bruteforce@csm.vn',
      role: UserRole.CUSTOMER,
      branch_id: null as any,
      full_name: 'Ngô Minh Tâm',
      phone: '0908777888',
      avatar_url: null,
      is_locked: false,
      failed_login_attempts: 5,
      locked_until: daysFromNow(0, 2),
      reset_code_hash: null,
      reset_code_expires_at: null,
      reset_code_sent_at: null,
      reset_code_attempts: 0,
      created_at: daysFromNow(-70),
    },
    {
      email: 'reset.pending@csm.vn',
      role: UserRole.CUSTOMER,
      branch_id: null as any,
      full_name: 'Lê Phương Thảo',
      phone: '0978555666',
      avatar_url: MEDIA.avatars.customer1,
      is_locked: false,
      failed_login_attempts: 2,
      locked_until: null,
      reset_code_hash: unknownOtpHash,
      reset_code_expires_at: daysFromNow(0, 1),
      reset_code_sent_at: new Date(),
      reset_code_attempts: 1,
      created_at: daysFromNow(-60),
    },
  ];

  // Bổ sung Quản lý chi nhánh theo profile
  for (let i = 2; i < profile.managerCount; i++) {
    const fullName = generateVietnameseName(rng);
    userRows.push({
      email: generateRealisticEmail(fullName, 100 + i, rng, 'csm.vn'),
      role: UserRole.BRANCH_MANAGER,
      branch_id: branchIds[i % branchIds.length],
      full_name: fullName,
      phone: generateVietnamesePhone(rng),
      avatar_url: i % 3 === 0 ? null : pickOne(rng, avatarPool),
      is_locked: false,
      failed_login_attempts: 0,
      locked_until: null,
      reset_code_hash: null,
      reset_code_expires_at: null,
      reset_code_sent_at: null,
      reset_code_attempts: 0,
      created_at: generateDistributedPastDate(rng),
    });
  }

  // Bổ sung Nhân viên cửa hàng theo profile (15-30 nhân viên)
  for (let i = 2; i < profile.staffCount; i++) {
    const fullName = generateVietnameseName(rng);
    const isLocked = i === profile.staffCount - 1;
    userRows.push({
      email: generateRealisticEmail(fullName, 200 + i, rng, 'csm.vn'),
      role: UserRole.STAFF,
      branch_id: branchIds[i % branchIds.length],
      full_name: fullName,
      phone: generateVietnamesePhone(rng),
      avatar_url: i % 4 === 0 ? null : pickOne(rng, avatarPool),
      is_locked: isLocked,
      failed_login_attempts: i % 7 === 0 ? 1 : 0,
      locked_until: null,
      reset_code_hash: null,
      reset_code_expires_at: null,
      reset_code_sent_at: null,
      reset_code_attempts: 0,
      created_at: generateDistributedPastDate(rng),
    });
  }

  // Bổ sung Khách hàng thực tế theo profile (80-160 khách hàng)
  for (let i = 0; i < profile.customerCount - 7; i++) {
    const fullName = generateVietnameseName(rng);
    const hasMinimalProfile = i % 15 === 0;
    const isLocked = i % 25 === 1;
    const hasResetOtp = i % 30 === 2;
    userRows.push({
      email: generateRealisticEmail(fullName, 1000 + i, rng),
      role: UserRole.CUSTOMER,
      branch_id: null as any,
      full_name: hasMinimalProfile ? null : fullName,
      phone: hasMinimalProfile ? null : generateVietnamesePhone(rng),
      avatar_url: i % 3 === 0 ? pickOne(rng, avatarPool) : null,
      is_locked: isLocked,
      failed_login_attempts: i % 19 === 0 ? randInt(rng, 1, 3) : 0,
      locked_until: i % 40 === 3 ? daysFromNow(0, 1) : null,
      reset_code_hash: hasResetOtp ? unknownOtpHash : null,
      reset_code_expires_at: hasResetOtp ? daysFromNow(0, 1) : null,
      reset_code_sent_at: hasResetOtp ? new Date() : null,
      reset_code_attempts: hasResetOtp ? randInt(rng, 0, 2) : 0,
      created_at: generateDistributedPastDate(rng),
    });
  }

  await ctx.ds.auth.transaction(async (em) => {
    const userRepo = em.getRepository(User);
    const rtRepo = em.getRepository(RefreshToken);
    const evRepo = em.getRepository(EmailVerification);

    // 1. Bulk insert users (idempotent theo UNIQUE email)
    const existingUsers = await userRepo.find();
    const existingEmails = new Set(existingUsers.map((u) => u.email));
    const toInsertUsers = userRows
      .filter((r) => !existingEmails.has(r.email))
      .map((r) => ({
        id: seedUuid(`user:${r.email}`),
        email: r.email,
        password_hash: roleHashes[r.role],
        role: r.role,
        branch_id: r.branch_id,
        full_name: r.full_name,
        phone: r.phone,
        avatar_url: r.avatar_url,
        is_locked: Boolean(r.is_locked),
        failed_login_attempts: r.failed_login_attempts ?? 0,
        locked_until: r.locked_until ?? null,
        reset_code_hash: r.reset_code_hash ?? null,
        reset_code_expires_at: r.reset_code_expires_at ?? null,
        reset_code_sent_at: r.reset_code_sent_at ?? null,
        reset_code_attempts: r.reset_code_attempts ?? 0,
        created_at: r.created_at || new Date(),
      }));

    for (const chunk of chunkArray(toInsertUsers, 50)) {
      await userRepo.createQueryBuilder().insert().into(User).values(chunk).orIgnore().execute();
    }

    const allUsers = await userRepo.find();
    // Chỉ gắn đơn hàng, đánh giá, thông báo demo vào tài khoản demo, không đụng tới khách đã đăng ký thật
    const seededEmails = new Set(userRows.map((r) => r.email));
    const seededUsers = allUsers.filter((u) => seededEmails.has(u.email));
    for (const u of seededUsers) {
      ctx.usersByEmail.set(u.email, u);
      if (u.role === UserRole.CUSTOMER && !u.is_locked) ctx.customers.push(u);
      else if (u.role === UserRole.STAFF) ctx.staffUsers.push(u);
      else if (u.role === UserRole.BRANCH_MANAGER) ctx.managerUsers.push(u);
    }

    ctx.reports.push({
      database: 'csm_auth',
      table: 'users',
      created: toInsertUsers.length,
      skipped: userRows.length - toInsertUsers.length,
      total: allUsers.length,
      notes: `Profile ${profile.name}: ${ctx.customers.length} KH, ${ctx.staffUsers.length} NV, ${ctx.managerUsers.length} QL + Admin & edge cases`,
    });

    // 2. RefreshTokens (active ~60%, revoked ~25%, expired ~15%)
    const rtToInsert: Array<Partial<RefreshToken>> = [];
    const existingRtIds = new Set((await rtRepo.find({ select: ['id'] })).map((r) => r.id));
    for (let i = 0; i < profile.refreshTokenCount; i++) {
      const id = seedUuid(`rt:${i}`);
      if (existingRtIds.has(id)) continue;
      const u = seededUsers[i % seededUsers.length];
      const mode = i % 10;
      const isRevoked = mode >= 6 && mode <= 7;
      const isExpired = mode >= 8;
      rtToInsert.push({
        id,
        user_id: u.id,
        expires_at: isExpired ? daysFromNow(-randInt(rng, 1, 15)) : daysFromNow(randInt(rng, 2, 14)),
        revoked_at: isRevoked ? daysFromNow(-randInt(rng, 1, 5)) : null,
      });
    }
    for (const chunk of chunkArray(rtToInsert, 50)) {
      await rtRepo.createQueryBuilder().insert().into(RefreshToken).values(chunk).orIgnore().execute();
    }
    ctx.reports.push({
      database: 'csm_auth',
      table: 'refresh_tokens',
      created: rtToInsert.length,
      skipped: profile.refreshTokenCount - rtToInsert.length,
      total: await rtRepo.count(),
      notes: 'Đa dạng phiên đang hoạt động, đã thu hồi và hết hạn',
    });

    // 3. EmailVerifications (dùng RNG riêng độc lập để đảm bảo 100% idempotent)
    const evRng = createRng(20260404 + 103);
    const existingEvEmails = new Set((await evRepo.find({ select: ['email'] })).map((e) => e.email));
    const evToInsert: Array<Partial<EmailVerification>> = [];
    for (let i = 0; i < profile.emailVerificationCount; i++) {
      const name = generateVietnameseName(evRng);
      const email = generateRealisticEmail(name, 9000 + i, evRng);
      const expiredDays = randInt(evRng, 1, 5);
      if (existingEvEmails.has(email)) continue;
      const isExpired = i % 3 === 0;
      evToInsert.push({
        email,
        code_hash: unknownOtpHash,
        expires_at: isExpired ? daysFromNow(-expiredDays) : daysFromNow(0, 1),
        sent_at: isExpired ? daysFromNow(-expiredDays, -1) : new Date(Date.now() - i * 30_000),
        attempts: i % 4,
      });
    }
    for (const chunk of chunkArray(evToInsert, 50)) {
      await evRepo.createQueryBuilder().insert().into(EmailVerification).values(chunk).orIgnore().execute();
    }
    ctx.reports.push({
      database: 'csm_auth',
      table: 'email_verifications',
      created: evToInsert.length,
      skipped: profile.emailVerificationCount - evToInsert.length,
      total: await evRepo.count(),
      notes: 'OTP đang chờ, đã thử sai nhiều lần và đã hết hạn',
    });
  });
}

import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import {
  UnauthorizedException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AuthService } from './auth.service';
import { User, UserRole } from './entities/user.entity';
import { RefreshToken } from './entities/refresh-token.entity';
import { EmailVerification } from './entities/email-verification.entity';

describe('Auth Service Flow Test (Register / Login / Refresh)', () => {
  let authService: AuthService;
  let userRepository: any;
  let jwtService: any;
  let refreshTokenRepository: any;
  let emailVerificationRepository: any;
  const mockVerifications: EmailVerification[] = [];

  const mockSessions: RefreshToken[] = [];
  const matches = (row: any, where: any) =>
    Object.entries(where).every(([k, v]: [string, any]) => {
      if (v && typeof v === 'object' && v._type === 'isNull') return row[k] === null || row[k] === undefined;
      if (v && typeof v === 'object' && v._type === 'lessThan') return row[k] < v._value;
      return row[k] === v;
    });

  const mockUsers: Array<Partial<User> & { id: string; email: string; password_hash: string }> = [];

  beforeEach(async () => {
    mockUsers.length = 0;
    mockSessions.length = 0;
    mockVerifications.length = 0;
    delete process.env.SMTP_HOST;
    // Các test cũ đăng ký thẳng; nhóm test OTP đăng ký bật lại cờ này
    process.env.REGISTER_REQUIRE_EMAIL_OTP = 'false';
    emailVerificationRepository = {
      findOne: jest.fn().mockImplementation(
        async (q: any) => mockVerifications.find((r) => r.email === q.where.email) || null,
      ),
      save: jest.fn().mockImplementation(async (row: any) => {
        const i = mockVerifications.findIndex((r) => r.email === row.email);
        if (i >= 0) mockVerifications[i] = { ...mockVerifications[i], ...row };
        else mockVerifications.push({ created_at: new Date(), ...row });
        return row;
      }),
      delete: jest.fn().mockImplementation(async (where: any) => {
        const i = mockVerifications.findIndex((r) => r.email === where.email);
        if (i >= 0) mockVerifications.splice(i, 1);
      }),
    };
    process.env.JWT_SECRET = 'unit-test-jwt-secret-key-min-32-chars!!';
    process.env.JWT_REFRESH_SECRET = 'unit-test-refresh-secret-key-min-32-chars';

    userRepository = {
      findOne: jest.fn().mockImplementation(async (query: any) => {
        if (query.where?.email) {
          return mockUsers.find((u) => u.email === query.where.email) || null;
        }
        if (query.where?.id) {
          return mockUsers.find((u) => u.id === query.where.id) || null;
        }
        return null;
      }),
      create: jest.fn().mockImplementation((data: any) => ({
        id: 'usr-generated-' + Math.random(),
        created_at: new Date(),
        updated_at: new Date(),
        ...data,
      })),
      save: jest.fn().mockImplementation(async (user: any) => {
        const idx = mockUsers.findIndex((u) => u.id === user.id);
        if (idx >= 0) mockUsers[idx] = user;
        else mockUsers.push(user);
        return user;
      }),
      find: jest.fn().mockImplementation(async () => mockUsers),
    };

    refreshTokenRepository = {
      insert: jest.fn().mockImplementation(async (row: any) => {
        mockSessions.push({ created_at: new Date(), ...row });
      }),
      findOne: jest.fn().mockImplementation(
        async (query: any) => mockSessions.find((r) => matches(r, query.where)) || null,
      ),
      update: jest.fn().mockImplementation(async (where: any, patch: any) => {
        mockSessions.filter((r) => matches(r, where)).forEach((r) => Object.assign(r, patch));
      }),
      delete: jest.fn().mockImplementation(async (where: any) => {
        for (let i = mockSessions.length - 1; i >= 0; i--) {
          if (matches(mockSessions[i], where)) mockSessions.splice(i, 1);
        }
      }),
    };

    jwtService = {
      sign: jest.fn().mockImplementation((payload: any, options: any) => {
        return `mock-jwt-token-${payload.type}-${payload.sub}${payload.jti ? '|' + payload.jti : ''}`;
      }),
      verify: jest.fn().mockImplementation((token: string, options: any) => {
        if (token.includes('invalid')) {
          throw new Error('Invalid token');
        }
        if (token.includes('access')) {
          return { sub: 'usr-01', email: 'test@csm.vn', role: UserRole.CUSTOMER, type: 'access' };
        }
        const [, jti] = token.split('|');
        return { sub: 'usr-01', email: 'test@csm.vn', role: UserRole.CUSTOMER, type: 'refresh', jti: jti || 'jti-valid' };
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: getRepositoryToken(User),
          useValue: userRepository,
        },
        {
          provide: getRepositoryToken(RefreshToken),
          useValue: refreshTokenRepository,
        },
        {
          provide: getRepositoryToken(EmailVerification),
          useValue: emailVerificationRepository,
        },
        {
          provide: JwtService,
          useValue: jwtService,
        },
      ],
    }).compile();

    authService = module.get<AuthService>(AuthService);
  });

  describe('1. Đăng ký tài khoản (Register)', () => {
    it('Đăng ký hợp lệ -> Hash mật khẩu và LUÔN ÉP role = CUSTOMER', async () => {
      const res = await authService.register({
        email: 'customer.new@csm.vn',
        password: 'Password123!',
        fullName: 'Khách Hàng Mới',
        role: 'ADMIN', // Cố tình truyền role ADMIN để test chống privilege escalation
        branch_id: 'br-01',
      });

      expect(res.message).toBe('Đăng ký tài khoản thành công');
      expect(res.user.email).toBe('customer.new@csm.vn');
      expect(res.user.role).toBe(UserRole.CUSTOMER); // Bắt buộc là CUSTOMER
      expect(res.accessToken).toBeDefined();
      expect(res.refreshToken).toBeDefined();

      // Kiểm tra trong DB: mật khẩu đã được hash (không lưu plain text)
      const savedInDb = mockUsers.find((u) => u.email === 'customer.new@csm.vn');
      expect(savedInDb).toBeDefined();
      expect(savedInDb?.password_hash).not.toBe('Password123!');
      const isMatch = await bcrypt.compare('Password123!', savedInDb!.password_hash);
      expect(isMatch).toBe(true);
      // Họ tên được LƯU vào DB (trước đây bị bỏ mất)
      expect(savedInDb?.full_name).toBe('Khách Hàng Mới');
      expect((res.user as any).password_hash).toBeUndefined();
    });

    it('Đăng ký có SĐT -> Chuẩn hoá và lưu SĐT', async () => {
      const res = await authService.register({
        email: 'phone@csm.vn',
        password: 'Password123!',
        phone: '090 123 4567',
      });
      expect(res.user.phone).toBe('0901234567');
    });

    it.each(['12345', '09123456789', '00912345678', '+849123456789', '+840912345678'])(
      'Đăng ký với SĐT sai định dạng %s -> Ném BadRequestException (400)',
      async (phone) => {
        await expect(
          authService.register({ email: 'badphone@csm.vn', password: 'Password123!', phone }),
        ).rejects.toThrow(BadRequestException);
      },
    );

    it('Đăng ký với email trùng lặp -> Ném ConflictException (409)', async () => {
      await authService.register({ email: 'duplicate@csm.vn', password: 'Password123!' });
      await expect(
        authService.register({ email: 'duplicate@csm.vn', password: 'Password123!' }),
      ).rejects.toThrow(ConflictException);
    });

    it('Đăng ký mật khẩu dưới 6 ký tự -> Ném BadRequestException (400)', async () => {
      await expect(
        authService.register({ email: 'short@csm.vn', password: '123' }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('2. Đăng nhập (Login)', () => {
    beforeEach(async () => {
      const salt = await bcrypt.genSalt(10);
      const password_hash = await bcrypt.hash('CorrectPass123!', salt);
      mockUsers.push({
        id: 'usr-01',
        email: 'test@csm.vn',
        password_hash,
        role: UserRole.CUSTOMER,
        branch_id: null as any,
        created_at: new Date(),
        updated_at: new Date(),
      });
    });

    it('Đăng nhập đúng email & password -> Trả về Access Token và Refresh Token', async () => {
      const res = await authService.login({
        email: 'test@csm.vn',
        password: 'CorrectPass123!',
      });

      expect(res.message).toBe('Đăng nhập thành công');
      expect(res.user.email).toBe('test@csm.vn');
      expect(res.accessToken).toContain('mock-jwt-token-access');
      expect(res.refreshToken).toContain('mock-jwt-token-refresh');
    });

    it('Đăng nhập sai password -> Ném UnauthorizedException (401)', async () => {
      await expect(
        authService.login({ email: 'test@csm.vn', password: 'WrongPassword!' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('Tài khoản bị admin khoá: sai mật khẩu vẫn chỉ báo 401 (không lộ trạng thái khoá), đúng mật khẩu mới báo 403', async () => {
      mockUsers[mockUsers.length - 1].is_locked = true;
      await expect(
        authService.login({ email: 'test@csm.vn', password: 'WrongPassword!' }),
      ).rejects.toThrow(UnauthorizedException);
      await expect(
        authService.login({ email: 'test@csm.vn', password: 'CorrectPass123!' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('Đăng nhập email không tồn tại -> Ném UnauthorizedException (401)', async () => {
      await expect(
        authService.login({ email: 'notfound@csm.vn', password: 'CorrectPass123!' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('Đăng nhập thành công với tài khoản seed cũ sử dụng định dạng hash bcrypt $2b$', async () => {
      // Hash $2b$ được tạo bởi bcrypt native trước đây cho mật khẩu 'Admin@123456'
      mockUsers.push({
        id: 'usr-admin-seed',
        email: 'admin.legacy@csm.vn',
        password_hash: '$2b$10$6AuRHDRVqMnLUM8Xf.AvSevPH3APjkcvcCXkRka3JBE8gB07YA/CW',
        role: UserRole.ADMIN,
        branch_id: null as any,
        created_at: new Date(),
        updated_at: new Date(),
      });

      const res = await authService.login({
        email: 'admin.legacy@csm.vn',
        password: 'Admin@123456',
      });

      expect(res.message).toBe('Đăng nhập thành công');
      expect(res.user.email).toBe('admin.legacy@csm.vn');
      expect(res.user.role).toBe(UserRole.ADMIN);
      expect(res.accessToken).toBeDefined();
    });
  });

  describe('3. Làm mới token (Refresh Token)', () => {
    beforeEach(() => {
      mockUsers.push({
        id: 'usr-01',
        email: 'test@csm.vn',
        password_hash: 'hashed',
        role: UserRole.CUSTOMER,
        branch_id: null as any,
        created_at: new Date(),
        updated_at: new Date(),
      });
      mockSessions.push({
        id: 'jti-valid',
        user_id: 'usr-01',
        expires_at: new Date(Date.now() + 3600_000),
        revoked_at: null,
        created_at: new Date(),
      });
    });

    it('Refresh với Refresh Token hợp lệ -> Cấp access token mới, giữ refresh token của phiên', async () => {
      const res = await authService.refreshToken('valid-refresh-token');
      expect(res.accessToken).toContain('mock-jwt-token-access');
      expect(res.refreshToken).toBe('valid-refresh-token');
    });

    it('Refresh sau khi đăng xuất (phiên bị thu hồi) -> UnauthorizedException', async () => {
      await expect(authService.logout('valid-refresh-token')).resolves.toEqual({ message: 'Đăng xuất thành công' });
      await expect(authService.refreshToken('valid-refresh-token')).rejects.toThrow(
        new UnauthorizedException('Phiên đăng nhập đã kết thúc, vui lòng đăng nhập lại'),
      );
    });

    it('Refresh token không có trong DB (token cũ không có jti / phiên lạ) -> UnauthorizedException', async () => {
      await expect(authService.refreshToken('valid-refresh-token|jti-unknown')).rejects.toThrow(UnauthorizedException);
    });

    it('Đăng xuất không có token / token hỏng -> vẫn trả thành công', async () => {
      await expect(authService.logout()).resolves.toEqual({ message: 'Đăng xuất thành công' });
      await expect(authService.logout('invalid-token')).resolves.toEqual({ message: 'Đăng xuất thành công' });
    });

    it('Refresh với Access Token (type claim check) -> Từ chối bằng UnauthorizedException', async () => {
      await expect(
        authService.refreshToken('valid-access-token-wrong-type'),
      ).rejects.toThrow(new UnauthorizedException('Token không phải là refresh token (từ chối access token)'));
    });

    it('Refresh với token không hợp lệ / hết hạn -> Ném UnauthorizedException', async () => {
      await expect(
        authService.refreshToken('invalid-corrupted-token'),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('4. Hồ sơ cá nhân (Profile / Đổi mật khẩu)', () => {
    beforeEach(async () => {
      const password_hash = await bcrypt.hash('OldPass123!', 10);
      mockUsers.push({
        id: 'usr-01',
        email: 'test@csm.vn',
        password_hash,
        role: UserRole.CUSTOMER,
        branch_id: null as any,
        full_name: null,
        phone: null,
        created_at: new Date(),
        updated_at: new Date(),
      });
    });

    it('Lấy hồ sơ -> có fullName (mặc định lấy từ email) và không lộ password_hash', async () => {
      const profile = await authService.getProfile('usr-01');
      expect(profile.fullName).toBe('test');
      expect(profile.phone).toBeNull();
      expect((profile as any).password_hash).toBeUndefined();
    });

    it('Cập nhật họ tên + SĐT -> lưu lại và trả về hồ sơ mới', async () => {
      const res = await authService.updateProfile('usr-01', {
        fullName: '  Nguyễn   Văn A ',
        phone: '+84901234567',
      });
      expect(res.user.fullName).toBe('Nguyễn Văn A');
      expect(res.user.phone).toBe('+84901234567');
      expect(mockUsers[0].full_name).toBe('Nguyễn Văn A');
    });

    it('Cập nhật SĐT rỗng -> xoá SĐT', async () => {
      mockUsers[0].phone = '0901234567';
      const res = await authService.updateProfile('usr-01', { phone: '' });
      expect(res.user.phone).toBeNull();
    });

    it('Cập nhật họ tên quá ngắn hoặc SĐT sai -> BadRequestException', async () => {
      await expect(authService.updateProfile('usr-01', { fullName: ' a ' })).rejects.toThrow(BadRequestException);
      await expect(authService.updateProfile('usr-01', { phone: 'abc' })).rejects.toThrow(BadRequestException);
    });

    it('Đổi mật khẩu đúng mật khẩu cũ -> mật khẩu mới dùng để đăng nhập được', async () => {
      const res = await authService.changePassword('usr-01', {
        currentPassword: 'OldPass123!',
        newPassword: 'NewPass456!',
      });
      expect(res.message).toContain('Đổi mật khẩu thành công');
      expect(res.accessToken).toBeDefined();
      expect(res.refreshToken).toBeDefined();
      const login = await authService.login({ email: 'test@csm.vn', password: 'NewPass456!' });
      expect(login.accessToken).toBeDefined();
    });

    it('Đổi mật khẩu sai mật khẩu cũ / trùng mật khẩu cũ -> BadRequestException', async () => {
      await expect(
        authService.changePassword('usr-01', { currentPassword: 'Wrong!', newPassword: 'NewPass456!' }),
      ).rejects.toThrow(new BadRequestException('Mật khẩu hiện tại không chính xác'));
      await expect(
        authService.changePassword('usr-01', { currentPassword: 'OldPass123!', newPassword: 'OldPass123!' }),
      ).rejects.toThrow(new BadRequestException('Mật khẩu mới phải khác mật khẩu hiện tại'));
    });

    it('Khách hàng / nhân viên gọi danh sách người dùng -> ForbiddenException; Admin thì được', async () => {
      await expect(authService.getUsers(UserRole.CUSTOMER)).rejects.toThrow(ForbiddenException);
      await expect(authService.getUsers(UserRole.STAFF)).rejects.toThrow(ForbiddenException);
      await expect(authService.getUsers(UserRole.ADMIN)).resolves.toHaveLength(1);
    });
  });

  describe('4b. Bảo mật phiên, khoá đăng nhập sai, quên mật khẩu', () => {
    beforeEach(async () => {
      mockUsers.push({
        id: 'usr-01',
        email: 'test@csm.vn',
        password_hash: await bcrypt.hash('CorrectPass123!', 4),
        role: UserRole.CUSTOMER,
        branch_id: null as any,
        failed_login_attempts: 0,
        locked_until: null,
        reset_code_attempts: 0,
        created_at: new Date(),
        updated_at: new Date(),
      });
    });

    it('Đổi mật khẩu -> refresh token cũ bị thu hồi, phiên hiện tại nhận token mới dùng được', async () => {
      const oldLogin = await authService.login({ email: 'test@csm.vn', password: 'CorrectPass123!' });
      const res = await authService.changePassword('usr-01', {
        currentPassword: 'CorrectPass123!',
        newPassword: 'NewPass456!',
      });
      await expect(authService.refreshToken(oldLogin.refreshToken)).rejects.toThrow(UnauthorizedException);
      await expect(authService.refreshToken(res.refreshToken)).resolves.toHaveProperty('accessToken');
    });

    it('Sai mật khẩu 5 lần -> tạm khoá (429), kể cả nhập đúng khi đang khoá', async () => {
      for (let i = 0; i < 4; i++) {
        await expect(authService.login({ email: 'test@csm.vn', password: 'Wrong' + i })).rejects.toThrow(
          UnauthorizedException,
        );
      }
      const fifth = authService.login({ email: 'test@csm.vn', password: 'Wrong5' });
      await expect(fifth).rejects.toThrow(HttpException);
      await fifth.catch((e: HttpException) => expect(e.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS));
      await authService
        .login({ email: 'test@csm.vn', password: 'CorrectPass123!' })
        .then(() => fail('phải bị khoá'))
        .catch((e: HttpException) => expect(e.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS));
    });

    it('Đăng nhập đúng -> đặt lại bộ đếm sai', async () => {
      await expect(authService.login({ email: 'test@csm.vn', password: 'Wrong' })).rejects.toThrow();
      await authService.login({ email: 'test@csm.vn', password: 'CorrectPass123!' });
      expect(mockUsers[0].failed_login_attempts).toBe(0);
    });

    it('Quên mật khẩu: email lạ và email có thật trả cùng thông báo; chưa cấu hình SMTP thì trả devCode', async () => {
      const unknown = await authService.forgotPassword('nobody@csm.vn');
      const known = await authService.forgotPassword('TEST@csm.vn');
      expect(unknown.message).toBe(known.message);
      expect(unknown.devCode).toBeUndefined();
      expect(known.devCode).toMatch(/^\d{6}$/);
      // Gửi lại ngay trong 60 giây -> không tạo mã mới
      const again = await authService.forgotPassword('test@csm.vn');
      expect(again.devCode).toBeUndefined();
    });

    it('Đặt lại mật khẩu bằng OTP -> đăng nhập được bằng mật khẩu mới, các phiên cũ bị thu hồi', async () => {
      const oldLogin = await authService.login({ email: 'test@csm.vn', password: 'CorrectPass123!' });
      const { devCode } = await authService.forgotPassword('test@csm.vn');
      const wrong = devCode === '000000' ? '111111' : '000000';
      await expect(
        authService.resetPassword({ email: 'test@csm.vn', code: wrong, newPassword: 'Reset@123' }),
      ).rejects.toThrow(BadRequestException);
      await authService.resetPassword({ email: 'test@csm.vn', code: devCode!, newPassword: 'Reset@123' });
      await expect(authService.login({ email: 'test@csm.vn', password: 'Reset@123' })).resolves.toHaveProperty(
        'accessToken',
      );
      await expect(authService.refreshToken(oldLogin.refreshToken)).rejects.toThrow(UnauthorizedException);
      // Mã đã dùng thì không dùng lại được
      await expect(
        authService.resetPassword({ email: 'test@csm.vn', code: devCode!, newPassword: 'Other@123' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('Nhập sai OTP 5 lần -> mã bị huỷ, nhập đúng sau đó cũng không được', async () => {
      const { devCode } = await authService.forgotPassword('test@csm.vn');
      const wrong = devCode === '000000' ? '111111' : '000000';
      for (let i = 0; i < 5; i++) {
        await expect(
          authService.resetPassword({ email: 'test@csm.vn', code: wrong, newPassword: 'Reset@123' }),
        ).rejects.toThrow(BadRequestException);
      }
      await expect(
        authService.resetPassword({ email: 'test@csm.vn', code: devCode!, newPassword: 'Reset@123' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('Mật khẩu quá 72 byte -> BadRequest; đăng ký trùng email đồng thời (ER_DUP_ENTRY) -> 409', async () => {
      await expect(
        authService.register({ email: 'long@csm.vn', password: 'a'.repeat(73) }),
      ).rejects.toThrow(BadRequestException);
      userRepository.save.mockImplementationOnce(async () => {
        throw Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });
      });
      await expect(authService.register({ email: 'race@csm.vn', password: 'Password1' })).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('4c. Xác thực email bằng OTP khi đăng ký', () => {
    beforeEach(() => {
      process.env.REGISTER_REQUIRE_EMAIL_OTP = 'true';
    });

    it('Gửi OTP -> đăng ký đúng mã thành công, mã bị xoá sau khi dùng', async () => {
      const sent = await authService.sendRegisterOtp('New.User@csm.vn');
      expect(sent.required).toBe(true);
      expect(sent.devCode).toMatch(/^\d{6}$/);
      const res = await authService.register({
        email: 'new.user@csm.vn',
        password: 'Password1',
        fullName: 'Người Mới',
        otp: sent.devCode,
      });
      expect(res.user.email).toBe('new.user@csm.vn');
      expect(mockVerifications).toHaveLength(0);
    });

    it('Không có OTP / sai OTP -> BadRequest, chưa tạo tài khoản', async () => {
      const sent = await authService.sendRegisterOtp('otp@csm.vn');
      await expect(authService.register({ email: 'otp@csm.vn', password: 'Password1' })).rejects.toThrow(
        BadRequestException,
      );
      const wrong = sent.devCode === '000000' ? '111111' : '000000';
      await expect(
        authService.register({ email: 'otp@csm.vn', password: 'Password1', otp: wrong }),
      ).rejects.toThrow(BadRequestException);
      expect(mockUsers.find((u) => u.email === 'otp@csm.vn')).toBeUndefined();
    });

    it('Sai OTP 5 lần -> mã bị huỷ, nhập đúng sau đó cũng không được', async () => {
      const { devCode } = await authService.sendRegisterOtp('five@csm.vn');
      const wrong = devCode === '000000' ? '111111' : '000000';
      for (let i = 0; i < 5; i++) {
        await expect(
          authService.register({ email: 'five@csm.vn', password: 'Password1', otp: wrong }),
        ).rejects.toThrow(BadRequestException);
      }
      await expect(
        authService.register({ email: 'five@csm.vn', password: 'Password1', otp: devCode }),
      ).rejects.toThrow(BadRequestException);
    });

    it('Gửi lại trong 60 giây -> 429; email đã có tài khoản -> 409', async () => {
      await authService.sendRegisterOtp('again@csm.vn');
      await authService
        .sendRegisterOtp('again@csm.vn')
        .then(() => fail('phải chặn gửi lại'))
        .catch((e: HttpException) => expect(e.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS));
      mockUsers.push({ id: 'u-x', email: 'taken@csm.vn', password_hash: 'x' } as any);
      await expect(authService.sendRegisterOtp('taken@csm.vn')).rejects.toThrow(ConflictException);
    });

    it('Mã hết hạn -> BadRequest', async () => {
      const { devCode } = await authService.sendRegisterOtp('expired@csm.vn');
      mockVerifications[0].expires_at = new Date(Date.now() - 1000);
      await expect(
        authService.register({ email: 'expired@csm.vn', password: 'Password1', otp: devCode }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('4d. Tạo tài khoản nhân sự và phân quyền theo chi nhánh', () => {
    const admin = { id: 'adm-01', role: UserRole.ADMIN, branch_id: null };
    const managerQ1 = { id: 'mgr-01', role: UserRole.BRANCH_MANAGER, branch_id: 'br-01' };
    const staffQ1 = { id: 'stf-01', role: UserRole.STAFF, branch_id: 'br-01' };
    let branchCheck: jest.SpyInstance;

    const addUser = (id: string, role: UserRole, branch_id: string | null) =>
      mockUsers.push({
        id,
        email: `${id}@csm.vn`,
        password_hash: 'x',
        role,
        branch_id: branch_id as any,
        created_at: new Date(),
        updated_at: new Date(),
      });

    beforeEach(() => {
      addUser('adm-01', UserRole.ADMIN, null);
      addUser('mgr-01', UserRole.BRANCH_MANAGER, 'br-01');
      addUser('stf-01', UserRole.STAFF, 'br-01');
      addUser('stf-02', UserRole.STAFF, 'br-02');
      addUser('cus-01', UserRole.CUSTOMER, null);
      branchCheck = jest
        .spyOn(authService as any, 'assertBranch')
        .mockImplementation(async (id: any) => {
          if (id === 'br-99') throw new BadRequestException('Chi nhánh "br-99" không tồn tại');
        });
    });

    const newAccount = (extra: Record<string, any>) => ({
      email: 'NV.Moi@csm.vn',
      password: 'Staff@123',
      fullName: '  Nguyễn  Văn A ',
      ...extra,
    });

    it('ADMIN tạo quản lý cho chi nhánh bất kỳ -> lưu đúng vai trò, chi nhánh, đăng nhập được', async () => {
      const res = await authService.createStaffAccount(admin, newAccount({ role: 'BRANCH_MANAGER', branch_id: 'br-02' }));
      expect(res.user).toMatchObject({ email: 'nv.moi@csm.vn', role: 'BRANCH_MANAGER', branch_id: 'br-02' });
      expect(branchCheck).toHaveBeenCalledWith('br-02');
      await expect(authService.login({ email: 'nv.moi@csm.vn', password: 'Staff@123' })).resolves.toHaveProperty(
        'accessToken',
      );
    });

    it('ADMIN tạo nhân viên nhưng thiếu chi nhánh / chi nhánh không tồn tại -> BadRequest', async () => {
      await expect(authService.createStaffAccount(admin, newAccount({ role: 'STAFF' }))).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        authService.createStaffAccount(admin, newAccount({ role: 'STAFF', branch_id: 'br-99' })),
      ).rejects.toThrow(BadRequestException);
    });

    it('Không ai tạo được tài khoản ADMIN hay CUSTOMER qua API này', async () => {
      await expect(
        authService.createStaffAccount(admin, newAccount({ role: 'ADMIN', branch_id: 'br-01' })),
      ).rejects.toThrow(BadRequestException);
      await expect(
        authService.createStaffAccount(admin, newAccount({ role: 'CUSTOMER', branch_id: 'br-01' })),
      ).rejects.toThrow(BadRequestException);
    });

    it('Quản lý tạo nhân viên -> tự gán chi nhánh của quản lý', async () => {
      const res = await authService.createStaffAccount(managerQ1, newAccount({ role: 'STAFF' }));
      expect(res.user).toMatchObject({ role: 'STAFF', branch_id: 'br-01' });
    });

    it('Quản lý tạo quản lý khác hoặc nhân viên chi nhánh khác -> Forbidden', async () => {
      await expect(
        authService.createStaffAccount(managerQ1, newAccount({ role: 'BRANCH_MANAGER' })),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        authService.createStaffAccount(managerQ1, newAccount({ role: 'STAFF', branch_id: 'br-02' })),
      ).rejects.toThrow(ForbiddenException);
    });

    it('Nhân viên / khách hàng không được tạo tài khoản', async () => {
      await expect(authService.createStaffAccount(staffQ1, newAccount({ role: 'STAFF' }))).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        authService.createStaffAccount({ id: 'cus-01', role: UserRole.CUSTOMER }, newAccount({ role: 'STAFF' })),
      ).rejects.toThrow(ForbiddenException);
    });

    it('Email đã tồn tại -> Conflict', async () => {
      await expect(
        authService.createStaffAccount(admin, newAccount({ email: 'cus-01@csm.vn', role: 'STAFF', branch_id: 'br-01' })),
      ).rejects.toThrow(ConflictException);
    });

    it('ADMIN nâng khách hàng thành quản lý chi nhánh -> các phiên cũ của người đó bị thu hồi', async () => {
      const oldLogin = { refreshToken: '' };
      mockUsers.find((u) => u.id === 'cus-01')!.password_hash = await bcrypt.hash('Cus@123', 4);
      oldLogin.refreshToken = (await authService.login({ email: 'cus-01@csm.vn', password: 'Cus@123' })).refreshToken;
      const res = await authService.updateUserRole(admin, 'cus-01', { role: 'BRANCH_MANAGER', branch_id: 'br-02' });
      expect(res.user).toMatchObject({ role: 'BRANCH_MANAGER', branch_id: 'br-02' });
      expect(mockSessions.every((r) => r.revoked_at)).toBe(true);
    });

    it('ADMIN đưa nhân viên về khách hàng -> bỏ chi nhánh', async () => {
      const res = await authService.updateUserRole(admin, 'stf-02', { role: 'CUSTOMER', branch_id: 'br-02' });
      expect(res.user).toMatchObject({ role: 'CUSTOMER' });
      expect(res.user.branch_id ?? null).toBeNull();
    });

    it('Không đổi được vai trò của ADMIN hoặc của chính mình', async () => {
      addUser('adm-02', UserRole.ADMIN, null);
      await expect(authService.updateUserRole(admin, 'adm-02', { role: 'STAFF', branch_id: 'br-01' })).rejects.toThrow(
        ForbiddenException,
      );
      await expect(authService.updateUserRole(admin, 'adm-01', { role: 'STAFF', branch_id: 'br-01' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('Quản lý thu hồi quyền nhân viên chi nhánh mình được, chi nhánh khác / khách hàng thì không', async () => {
      await expect(authService.updateUserRole(managerQ1, 'stf-01', { role: 'CUSTOMER' })).resolves.toHaveProperty(
        'user.role',
        'CUSTOMER',
      );
      await expect(authService.updateUserRole(managerQ1, 'stf-02', { role: 'CUSTOMER' })).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        authService.updateUserRole(managerQ1, 'cus-01', { role: 'STAFF', branch_id: 'br-01' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('Quản lý không nâng nhân viên lên quản lý, nhân viên không phân quyền được', async () => {
      await expect(authService.updateUserRole(managerQ1, 'stf-01', { role: 'BRANCH_MANAGER' })).rejects.toThrow(
        ForbiddenException,
      );
      await expect(authService.updateUserRole(staffQ1, 'cus-01', { role: 'STAFF' })).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('5. Ảnh đại diện (Avatar)', () => {
    const PNG_BYTES = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(32, 0),
    ]);
    let uploadDir: string;

    const makeFile = (over: Partial<Express.Multer.File> = {}) =>
      ({
        originalname: 'me.png',
        mimetype: 'image/png',
        size: PNG_BYTES.length,
        buffer: PNG_BYTES,
        ...over,
      }) as Express.Multer.File;

    beforeEach(() => {
      uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'csm-avatar-'));
      process.env.UPLOAD_DIR = uploadDir;
      mockUsers.push({
        id: 'usr-01',
        email: 'test@csm.vn',
        password_hash: 'hashed',
        role: UserRole.CUSTOMER,
        avatar_url: null,
        created_at: new Date(),
        updated_at: new Date(),
      });
    });

    afterEach(() => {
      fs.rmSync(uploadDir, { recursive: true, force: true });
      delete process.env.UPLOAD_DIR;
    });

    it('Tải ảnh PNG hợp lệ -> lưu file avatar-*.png và trả avatarUrl', async () => {
      const res = await authService.updateAvatar('usr-01', makeFile());
      expect(res.user.avatarUrl).toMatch(/^\/uploads\/avatar-[0-9a-f-]+\.png$/);
      expect(fs.existsSync(path.join(uploadDir, path.basename(res.user.avatarUrl!)))).toBe(true);
    });

    it('Đổi ảnh lần 2 -> xoá file ảnh cũ', async () => {
      const first = await authService.updateAvatar('usr-01', makeFile());
      const second = await authService.updateAvatar('usr-01', makeFile());
      expect(second.user.avatarUrl).not.toBe(first.user.avatarUrl);
      expect(fs.existsSync(path.join(uploadDir, path.basename(first.user.avatarUrl!)))).toBe(false);
    });

    it('File giả đuôi .png (nội dung không phải ảnh) / sai MIME / không có file -> BadRequest', async () => {
      await expect(
        authService.updateAvatar('usr-01', makeFile({ buffer: Buffer.from('<script>alert(1)</script>') })),
      ).rejects.toThrow(BadRequestException);
      await expect(
        authService.updateAvatar('usr-01', makeFile({ originalname: 'x.gif', mimetype: 'image/gif' })),
      ).rejects.toThrow(BadRequestException);
      await expect(authService.updateAvatar('usr-01', undefined)).rejects.toThrow(BadRequestException);
      expect(fs.readdirSync(uploadDir)).toHaveLength(0);
    });

    it('Xoá ảnh đại diện -> avatarUrl null và file bị xoá', async () => {
      const up = await authService.updateAvatar('usr-01', makeFile());
      const res = await authService.removeAvatar('usr-01');
      expect(res.user.avatarUrl).toBeNull();
      expect(fs.existsSync(path.join(uploadDir, path.basename(up.user.avatarUrl!)))).toBe(false);
    });
  });
});

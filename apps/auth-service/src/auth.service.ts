import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, LessThan, Repository } from 'typeorm';
import { randomInt, randomUUID } from 'crypto';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { User, UserRole } from './entities/user.entity';
import { RefreshToken } from './entities/refresh-token.entity';
import { EmailVerification } from './entities/email-verification.entity';
import { saveAvatar, removeAvatarFile } from './utils/avatar-storage';
import { isMailConfigured, sendOtpEmail } from './utils/mailer';
import { assertBranchActive } from './utils/branch-lookup';

/** Người đang thao tác (lấy từ access token) */
export interface Requester {
  id: string;
  role?: UserRole;
  branch_id?: string | null;
}

export interface JwtPayload {
  sub: string;
  email: string;
  role: UserRole;
  branch_id?: string;
  type: 'access' | 'refresh';
}

/** Đăng nhập sai liên tiếp quá số lần này thì tạm khoá tài khoản */
export const MAX_LOGIN_ATTEMPTS = 5;
export const LOGIN_LOCK_MINUTES = 5;
/** OTP quên mật khẩu */
export const RESET_CODE_TTL_MINUTES = 10;
export const RESET_CODE_RESEND_SECONDS = 60;
export const MAX_RESET_CODE_ATTEMPTS = 5;
/** OTP xác thực email khi đăng ký */
export const REGISTER_OTP_TTL_MINUTES = 10;
export const REGISTER_OTP_RESEND_SECONDS = 60;
export const MAX_REGISTER_OTP_ATTEMPTS = 5;
const REFRESH_TOKEN_TTL_DAYS = 7;

/** Đăng ký bắt buộc xác thực email bằng OTP (tắt bằng REGISTER_REQUIRE_EMAIL_OTP=false, ví dụ khi chạy k6/script test) */
export function isRegisterOtpRequired(): boolean {
  return process.env.REGISTER_REQUIRE_EMAIL_OTP !== 'false';
}

function generateOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}
/** bcrypt chỉ dùng 72 byte đầu của mật khẩu */
const BCRYPT_MAX_BYTES = 72;
/** Hash giả để so sánh khi email không tồn tại (thời gian phản hồi như nhau, khó dò email) */
const DUMMY_HASH = bcrypt.hashSync('csm-dummy-password', 10);

const FORGOT_PASSWORD_MESSAGE =
  'Nếu email đã đăng ký tài khoản, mã xác nhận gồm 6 chữ số đã được gửi tới hộp thư. Mã có hiệu lực trong ' +
  RESET_CODE_TTL_MINUTES +
  ' phút.';
const INVALID_RESET_CODE_MESSAGE = 'Mã xác nhận không đúng hoặc đã hết hạn';

function assertPasswordBytes(password: string, label = 'Mật khẩu') {
  if (Buffer.byteLength(password, 'utf8') > BCRYPT_MAX_BYTES) {
    throw new BadRequestException(`${label} quá dài (tối đa ${BCRYPT_MAX_BYTES} byte, khoảng 72 ký tự không dấu)`);
  }
}

function isDuplicateEntryError(err: any): boolean {
  return err?.code === 'ER_DUP_ENTRY' || err?.driverError?.code === 'ER_DUP_ENTRY';
}

/** SĐT di động Việt Nam: 0 hoặc +84, theo sau là 9 chữ số không bắt đầu bằng 0 (trùng quy tắc ở trang thanh toán) */
const PHONE_REGEX = /^(\+84|0)[1-9]\d{8}$/;

/** Chuẩn hoá họ tên: bỏ khoảng trắng thừa; chuỗi rỗng => null */
function normalizeName(value?: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.replace(/\s+/g, ' ').trim();
  return v ? v.slice(0, 100) : null;
}

/** Chuẩn hoá SĐT: bỏ khoảng trắng/dấu chấm/gạch; chuỗi rỗng => null */
function normalizePhone(value?: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.replace(/[\s.\-()]/g, '');
  return v || null;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(RefreshToken)
    private readonly refreshTokenRepository: Repository<RefreshToken>,
    @InjectRepository(EmailVerification)
    private readonly emailVerificationRepository: Repository<EmailVerification>,
    private readonly jwtService: JwtService,
  ) {}

  async register(body: { email?: string; password?: string; fullName?: string; otp?: string; [key: string]: any }) {
    if (!body.email || typeof body.email !== 'string' || !body.email.includes('@')) {
      throw new BadRequestException('Email không hợp lệ');
    }
    if (!body.password || typeof body.password !== 'string' || body.password.length < 6) {
      throw new BadRequestException('Mật khẩu phải có độ dài ít nhất 6 ký tự');
    }
    assertPasswordBytes(body.password);

    const email = body.email.trim().toLowerCase();
    const existing = await this.userRepository.findOne({ where: { email } });
    if (existing) {
      throw new ConflictException('Email đã được sử dụng');
    }

    const full_name = normalizeName(body.fullName);
    const phone = normalizePhone(body.phone);
    if (phone && !PHONE_REGEX.test(phone)) {
      throw new BadRequestException('Số điện thoại không hợp lệ (bắt đầu bằng 0 hoặc +84, theo sau là 9 chữ số)');
    }

    // Xác thực email bằng mã OTP đã gửi (bước POST /auth/register/send-otp)
    const otpRequired = isRegisterOtpRequired();
    if (otpRequired) {
      await this.verifyRegisterOtp(email, body.otp);
    }

    const salt = await bcrypt.genSalt(10);
    const password_hash = await bcrypt.hash(body.password, salt);

    // BẢO MẬT: Đăng ký luôn luôn gán role là CUSTOMER và bỏ qua mọi role/branch_id do client truyền lên
    const user = this.userRepository.create({
      email,
      password_hash,
      role: UserRole.CUSTOMER,
      branch_id: undefined,
      full_name,
      phone,
    });

    let saved: User;
    try {
      saved = await this.userRepository.save(user);
    } catch (err) {
      // Hai yêu cầu đăng ký cùng email gửi đồng thời: ràng buộc UNIQUE chặn bản ghi thứ hai
      if (isDuplicateEntryError(err)) {
        throw new ConflictException('Email đã được sử dụng');
      }
      throw err;
    }
    if (otpRequired) {
      await this.emailVerificationRepository.delete({ email });
    }
    const tokens = await this.generateTokens(saved);

    return {
      message: 'Đăng ký tài khoản thành công',
      user: this.toPublicUser(saved),
      ...tokens,
    };
  }

  /** Bước 1 đăng ký: gửi mã OTP 6 số tới email để xác thực email là của người đăng ký */
  async sendRegisterOtp(rawEmail: string) {
    const email = (rawEmail || '').trim().toLowerCase();
    if (!email.includes('@')) {
      throw new BadRequestException('Email không hợp lệ');
    }
    const existing = await this.userRepository.findOne({ where: { email } });
    if (existing) {
      throw new ConflictException('Email đã được sử dụng');
    }

    const now = new Date();
    const current = await this.emailVerificationRepository.findOne({ where: { email } });
    if (current) {
      const waited = (now.getTime() - current.sent_at.getTime()) / 1000;
      if (waited < REGISTER_OTP_RESEND_SECONDS) {
        const left = Math.ceil(REGISTER_OTP_RESEND_SECONDS - waited);
        throw new HttpException(`Vui lòng chờ ${left} giây rồi gửi lại mã`, HttpStatus.TOO_MANY_REQUESTS);
      }
    }

    const code = generateOtp();
    await this.emailVerificationRepository.save({
      email,
      code_hash: await bcrypt.hash(code, 10),
      expires_at: new Date(now.getTime() + REGISTER_OTP_TTL_MINUTES * 60_000),
      sent_at: now,
      attempts: 0,
    });

    const result: { message: string; required: boolean; resendAfter: number; devCode?: string } = {
      message: `Đã gửi mã xác thực tới ${email}. Mã có hiệu lực trong ${REGISTER_OTP_TTL_MINUTES} phút.`,
      required: isRegisterOtpRequired(),
      resendAfter: REGISTER_OTP_RESEND_SECONDS,
    };

    if (isMailConfigured()) {
      try {
        await sendOtpEmail(email, code, REGISTER_OTP_TTL_MINUTES, 'register');
      } catch (err: any) {
        this.logger.error(`Gửi email OTP đăng ký thất bại tới ${email}: ${err?.message}`);
        await this.emailVerificationRepository.delete({ email });
        throw new ServiceUnavailableException('Không gửi được email lúc này, vui lòng kiểm tra lại email hoặc thử lại sau');
      }
    } else {
      this.logger.warn(`[DEV] Chưa cấu hình SMTP. Mã xác thực đăng ký của ${email}: ${code}`);
      if (process.env.NODE_ENV !== 'production') {
        result.devCode = code;
      }
    }
    return result;
  }

  private async verifyRegisterOtp(email: string, otp?: string) {
    if (!otp) {
      throw new BadRequestException('Vui lòng nhập mã xác thực đã gửi tới email');
    }
    const record = await this.emailVerificationRepository.findOne({ where: { email } });
    if (!record || record.expires_at < new Date()) {
      throw new BadRequestException('Mã xác thực không đúng hoặc đã hết hạn, vui lòng gửi lại mã');
    }
    if (record.attempts >= MAX_REGISTER_OTP_ATTEMPTS) {
      await this.emailVerificationRepository.delete({ email });
      throw new BadRequestException('Bạn đã nhập sai mã quá nhiều lần, vui lòng gửi lại mã mới');
    }
    if (!(await bcrypt.compare(otp, record.code_hash))) {
      record.attempts += 1;
      if (record.attempts >= MAX_REGISTER_OTP_ATTEMPTS) {
        await this.emailVerificationRepository.delete({ email });
        throw new BadRequestException('Bạn đã nhập sai mã quá nhiều lần, vui lòng gửi lại mã mới');
      }
      await this.emailVerificationRepository.save(record);
      throw new BadRequestException(
        `Mã xác thực không đúng (còn ${MAX_REGISTER_OTP_ATTEMPTS - record.attempts} lần thử)`,
      );
    }
  }

  async login(body: { email?: string; password?: string }) {
    if (!body.email || !body.password) {
      throw new BadRequestException('Vui lòng cung cấp đầy đủ email và mật khẩu');
    }

    const email = body.email.trim().toLowerCase();
    const user = await this.userRepository.findOne({ where: { email } });
    if (!user) {
      await bcrypt.compare(body.password, DUMMY_HASH);
      throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
    }

    const now = new Date();
    if (user.locked_until && user.locked_until > now) {
      throw this.lockedException(user.locked_until);
    }

    const isMatch = await bcrypt.compare(body.password, user.password_hash);
    if (!isMatch) {
      user.failed_login_attempts = (user.failed_login_attempts || 0) + 1;
      if (user.failed_login_attempts >= MAX_LOGIN_ATTEMPTS) {
        user.failed_login_attempts = 0;
        user.locked_until = new Date(now.getTime() + LOGIN_LOCK_MINUTES * 60_000);
        await this.userRepository.save(user);
        throw this.lockedException(user.locked_until);
      }
      await this.userRepository.save(user);
      const left = MAX_LOGIN_ATTEMPTS - user.failed_login_attempts;
      throw new UnauthorizedException(
        left <= 2
          ? `Email hoặc mật khẩu không chính xác (còn ${left} lần thử trước khi tài khoản bị tạm khoá ${LOGIN_LOCK_MINUTES} phút)`
          : 'Email hoặc mật khẩu không chính xác',
      );
    }

    // Chỉ báo "đã bị khoá" sau khi mật khẩu đúng, để người ngoài không dò được trạng thái khoá qua email
    if (user.is_locked) {
      throw new ForbiddenException('Tài khoản của bạn đã bị quản trị viên khoá. Vui lòng liên hệ hỗ trợ.');
    }

    if (user.failed_login_attempts || user.locked_until) {
      user.failed_login_attempts = 0;
      user.locked_until = null;
      await this.userRepository.save(user);
    }

    // Dọn các phiên đã hết hạn của người dùng
    await this.refreshTokenRepository.delete({ user_id: user.id, expires_at: LessThan(now) });

    const tokens = await this.generateTokens(user);

    return {
      message: 'Đăng nhập thành công',
      user: this.toPublicUser(user),
      ...tokens,
    };
  }

  async refreshToken(refreshToken: string) {
    if (!refreshToken) {
      throw new UnauthorizedException('Refresh token không được để trống');
    }

    const refreshSecret = process.env.JWT_REFRESH_SECRET;
    if (!refreshSecret) {
      throw new Error('[ConfigError] Thiếu biến môi trường bắt buộc: JWT_REFRESH_SECRET');
    }

    try {
      const payload = this.jwtService.verify(refreshToken, {
        secret: refreshSecret,
      });

      // BẢO MẬT: Bắt buộc claim type phải là 'refresh', từ chối access token
      if (payload.type !== 'refresh') {
        throw new UnauthorizedException('Token không phải là refresh token (từ chối access token)');
      }

      // Phiên phải còn trong DB và chưa bị thu hồi (đăng xuất / đổi mật khẩu / đặt lại mật khẩu)
      const session = payload.jti
        ? await this.refreshTokenRepository.findOne({ where: { id: payload.jti } })
        : null;
      if (!session || session.revoked_at || session.user_id !== payload.sub) {
        throw new UnauthorizedException('Phiên đăng nhập đã kết thúc, vui lòng đăng nhập lại');
      }

      const user = await this.userRepository.findOne({ where: { id: payload.sub } });
      if (!user) {
        throw new UnauthorizedException('Người dùng không tồn tại');
      }
      if (user.is_locked) {
        throw new UnauthorizedException('Tài khoản của bạn đã bị quản trị viên khoá');
      }

      // Cấp access token mới (đọc lại role/chi nhánh hiện tại), giữ nguyên refresh token của phiên
      return { accessToken: this.signAccessToken(user), refreshToken };
    } catch (err: any) {
      if (err instanceof UnauthorizedException) throw err;
      throw new UnauthorizedException('Refresh token không hợp lệ hoặc đã hết hạn');
    }
  }

  /** Thông tin công khai của người dùng (không bao giờ trả password_hash) */
  private toPublicUser(user: User) {
    return {
      id: user.id,
      email: user.email,
      role: user.role,
      branch_id: user.branch_id ?? null,
      fullName: user.full_name || user.email.split('@')[0],
      phone: user.phone ?? null,
      avatarUrl: user.avatar_url ?? null,
      is_locked: Boolean(user.is_locked),
      created_at: user.created_at,
      updated_at: user.updated_at,
    };
  }

  private async findUserOrThrow(userId: string): Promise<User> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('Không tìm thấy người dùng');
    }
    return user;
  }

  async getProfile(userId: string) {
    const user = await this.findUserOrThrow(userId);
    return this.toPublicUser(user);
  }

  async updateProfile(userId: string, body: { fullName?: string; phone?: string }) {
    const user = await this.findUserOrThrow(userId);

    if (body.fullName !== undefined) {
      const full_name = normalizeName(body.fullName);
      if (!full_name || full_name.length < 2) {
        throw new BadRequestException('Họ tên phải có ít nhất 2 ký tự');
      }
      user.full_name = full_name;
    }

    if (body.phone !== undefined) {
      const phone = normalizePhone(body.phone);
      if (phone && !PHONE_REGEX.test(phone)) {
        throw new BadRequestException('Số điện thoại không hợp lệ (bắt đầu bằng 0 hoặc +84, theo sau là 9 chữ số)');
      }
      user.phone = phone;
    }

    const saved = await this.userRepository.save(user);
    return {
      message: 'Cập nhật hồ sơ thành công',
      user: this.toPublicUser(saved),
    };
  }

  async updateAvatar(userId: string, file?: Express.Multer.File) {
    const user = await this.findUserOrThrow(userId);
    const newUrl = await saveAvatar(file);
    const oldUrl = user.avatar_url;
    user.avatar_url = newUrl;
    try {
      const saved = await this.userRepository.save(user);
      await removeAvatarFile(oldUrl);
      return { message: 'Cập nhật ảnh đại diện thành công', user: this.toPublicUser(saved) };
    } catch (err) {
      await removeAvatarFile(newUrl);
      throw err;
    }
  }

  async removeAvatar(userId: string) {
    const user = await this.findUserOrThrow(userId);
    const oldUrl = user.avatar_url;
    user.avatar_url = null;
    const saved = await this.userRepository.save(user);
    await removeAvatarFile(oldUrl);
    return { message: 'Đã xoá ảnh đại diện', user: this.toPublicUser(saved) };
  }

  async changePassword(userId: string, body: { currentPassword?: string; newPassword?: string }) {
    if (!body.currentPassword || !body.newPassword) {
      throw new BadRequestException('Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới');
    }
    if (body.newPassword.length < 6) {
      throw new BadRequestException('Mật khẩu mới phải có ít nhất 6 ký tự');
    }
    assertPasswordBytes(body.newPassword, 'Mật khẩu mới');

    const user = await this.findUserOrThrow(userId);
    const isMatch = await bcrypt.compare(body.currentPassword, user.password_hash);
    if (!isMatch) {
      throw new BadRequestException('Mật khẩu hiện tại không chính xác');
    }
    if (await bcrypt.compare(body.newPassword, user.password_hash)) {
      throw new BadRequestException('Mật khẩu mới phải khác mật khẩu hiện tại');
    }

    const salt = await bcrypt.genSalt(10);
    user.password_hash = await bcrypt.hash(body.newPassword, salt);
    await this.userRepository.save(user);

    // Đăng xuất mọi thiết bị khác; phiên hiện tại nhận cặp token mới
    await this.revokeAllSessions(user.id);
    const tokens = await this.generateTokens(user);
    return { message: 'Đổi mật khẩu thành công. Các thiết bị khác đã bị đăng xuất.', ...tokens };
  }

  /** Đăng xuất: thu hồi refresh token của phiên hiện tại. Không bao giờ báo lỗi. */
  async logout(refreshToken?: string) {
    if (refreshToken) {
      try {
        const payload = this.jwtService.verify(refreshToken, {
          secret: process.env.JWT_REFRESH_SECRET,
          ignoreExpiration: true,
        });
        if (payload?.type === 'refresh' && payload.jti) {
          await this.refreshTokenRepository.update(
            { id: payload.jti, revoked_at: IsNull() },
            { revoked_at: new Date() },
          );
        }
      } catch {
        // token sai chữ ký: không có gì để thu hồi
      }
    }
    return { message: 'Đăng xuất thành công' };
  }

  /** Quên mật khẩu: gửi OTP 6 số qua email. Luôn trả cùng một thông báo để không lộ email nào đã đăng ký. */
  async forgotPassword(rawEmail: string) {
    const email = (rawEmail || '').trim().toLowerCase();
    const user = await this.userRepository.findOne({ where: { email } });
    const result: { message: string; devCode?: string } = { message: FORGOT_PASSWORD_MESSAGE };
    if (!user) return result;

    const now = new Date();
    if (user.reset_code_sent_at && now.getTime() - user.reset_code_sent_at.getTime() < RESET_CODE_RESEND_SECONDS * 1000) {
      // Chống spam: chưa gửi lại trong 60 giây
      return result;
    }

    const code = generateOtp();
    user.reset_code_hash = await bcrypt.hash(code, 10);
    user.reset_code_expires_at = new Date(now.getTime() + RESET_CODE_TTL_MINUTES * 60_000);
    user.reset_code_sent_at = now;
    user.reset_code_attempts = 0;
    await this.userRepository.save(user);

    if (isMailConfigured()) {
      try {
        await sendOtpEmail(user.email, code, RESET_CODE_TTL_MINUTES, 'reset-password', user.full_name);
      } catch (err: any) {
        this.logger.error(`Gửi email OTP thất bại tới ${user.email}: ${err?.message}`);
        user.reset_code_sent_at = null;
        await this.userRepository.save(user);
        throw new ServiceUnavailableException('Không gửi được email lúc này, vui lòng thử lại sau');
      }
    } else {
      // Chưa cấu hình SMTP: in mã ra log; môi trường dev trả kèm mã để demo
      this.logger.warn(`[DEV] Chưa cấu hình SMTP. Mã đặt lại mật khẩu của ${user.email}: ${code}`);
      if (process.env.NODE_ENV !== 'production') {
        result.devCode = code;
      }
    }
    return result;
  }

  /** Đặt lại mật khẩu bằng OTP; thành công thì đăng xuất mọi thiết bị */
  async resetPassword(body: { email: string; code: string; newPassword: string }) {
    assertPasswordBytes(body.newPassword, 'Mật khẩu mới');
    const email = (body.email || '').trim().toLowerCase();
    const user = await this.userRepository.findOne({ where: { email } });
    if (!user || !user.reset_code_hash || !user.reset_code_expires_at || user.reset_code_expires_at < new Date()) {
      throw new BadRequestException(INVALID_RESET_CODE_MESSAGE);
    }
    if ((user.reset_code_attempts || 0) >= MAX_RESET_CODE_ATTEMPTS) {
      throw new BadRequestException('Bạn đã nhập sai mã quá nhiều lần, vui lòng yêu cầu mã mới');
    }

    const ok = await bcrypt.compare(body.code, user.reset_code_hash);
    if (!ok) {
      user.reset_code_attempts = (user.reset_code_attempts || 0) + 1;
      if (user.reset_code_attempts >= MAX_RESET_CODE_ATTEMPTS) {
        user.reset_code_hash = null;
        user.reset_code_expires_at = null;
      }
      await this.userRepository.save(user);
      throw new BadRequestException(INVALID_RESET_CODE_MESSAGE);
    }

    user.password_hash = await bcrypt.hash(body.newPassword, 10);
    user.reset_code_hash = null;
    user.reset_code_expires_at = null;
    user.reset_code_attempts = 0;
    user.failed_login_attempts = 0;
    user.locked_until = null;
    await this.userRepository.save(user);
    await this.revokeAllSessions(user.id);
    return { message: 'Đặt lại mật khẩu thành công, vui lòng đăng nhập bằng mật khẩu mới' };
  }

  private async revokeAllSessions(userId: string) {
    await this.refreshTokenRepository.update({ user_id: userId, revoked_at: IsNull() }, { revoked_at: new Date() });
  }

  private lockedException(until: Date) {
    // MySQL DATETIME làm tròn tới giây nên dùng round để không hiện "6 phút" ngay sau khi khoá 5 phút
    const minutes = Math.max(1, Math.round((until.getTime() - Date.now()) / 60_000));
    return new HttpException(
      `Tài khoản tạm khoá do nhập sai mật khẩu quá ${MAX_LOGIN_ATTEMPTS} lần. Vui lòng thử lại sau ${minutes} phút hoặc dùng "Quên mật khẩu".`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  private signAccessToken(user: User): string {
    const accessSecret = process.env.JWT_SECRET;
    if (!accessSecret) {
      throw new Error('[ConfigError] Thiếu biến môi trường bắt buộc: JWT_SECRET');
    }
    const accessPayload: JwtPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      branch_id: user.branch_id || undefined,
      type: 'access',
    };
    return this.jwtService.sign(accessPayload, { expiresIn: '15m', secret: accessSecret });
  }

  /** Tạo phiên mới: access token + refresh token (jti lưu DB để thu hồi được) */
  private async generateTokens(user: User) {
    const refreshSecret = process.env.JWT_REFRESH_SECRET;
    if (!refreshSecret) {
      throw new Error('[ConfigError] Thiếu biến môi trường bắt buộc: JWT_REFRESH_SECRET');
    }
    const accessToken = this.signAccessToken(user);

    const jti = randomUUID();
    await this.refreshTokenRepository.insert({
      id: jti,
      user_id: user.id,
      expires_at: new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 24 * 3600 * 1000),
      revoked_at: null,
    });
    const refreshToken = this.jwtService.sign(
      { sub: user.id, email: user.email, type: 'refresh', jti },
      { expiresIn: `${REFRESH_TOKEN_TTL_DAYS}d`, secret: refreshSecret },
    );

    return {
      accessToken,
      refreshToken,
    };
  }

  async getUsers(requesterRole: UserRole | undefined, role?: string) {
    // BẢO MẬT: khách hàng và nhân viên bán hàng không được xem danh sách tài khoản (email, SĐT) của hệ thống
    if (!requesterRole || requesterRole === UserRole.CUSTOMER || requesterRole === UserRole.STAFF) {
      throw new ForbiddenException('Bạn không có quyền xem danh sách người dùng');
    }
    const where = role ? { role: role as UserRole } : {};
    const users = await this.userRepository.find({
      where,
      select: [
        'id',
        'email',
        'role',
        'branch_id',
        'full_name',
        'phone',
        'avatar_url',
        'is_locked',
        'created_at',
        'updated_at',
      ],
      order: { created_at: 'DESC' },
    });
    return users.map((u) => this.toPublicUser(u));
  }

  async getLockedUserIds(): Promise<string[]> {
    const users = await this.userRepository.find({ where: { is_locked: true }, select: ['id'] });
    return users.map((u) => u.id);
  }

  /** Thông tin liên hệ tối thiểu của một tài khoản (chỉ dùng cho gọi nội bộ) */
  async getUserContact(userId: string) {
    const user = await this.userRepository.findOne({ where: { id: userId }, select: ['id', 'email', 'full_name'] });
    if (!user) throw new NotFoundException('Không tìm thấy tài khoản');
    return { id: user.id, email: user.email, fullName: user.full_name ?? null };
  }

  /** Khoá hoặc mở khoá tài khoản người dùng — chỉ dành cho ADMIN */
  async setUserLockStatus(
    requesterId: string,
    requesterRole: UserRole | undefined,
    targetUserId: string,
    isLocked: boolean,
  ) {
    if (requesterRole !== UserRole.ADMIN) {
      throw new ForbiddenException('Chỉ quản trị viên (ADMIN) mới có quyền khoá hoặc mở khoá tài khoản');
    }
    if (requesterId === targetUserId) {
      throw new BadRequestException('Không thể tự khoá tài khoản của chính bạn');
    }

    const target = await this.findUserOrThrow(targetUserId);
    if (target.role === UserRole.ADMIN) {
      throw new ForbiddenException('Không thể khoá tài khoản quản trị viên');
    }

    target.is_locked = Boolean(isLocked);
    if (!isLocked) {
      target.failed_login_attempts = 0;
      target.locked_until = null;
    }
    const saved = await this.userRepository.save(target);

    if (isLocked) {
      await this.revokeAllSessions(target.id);
    }

    return {
      message: isLocked ? 'Đã khoá tài khoản thành công' : 'Đã mở khoá tài khoản thành công',
      user: this.toPublicUser(saved),
    };
  }
  /** Tách riêng để unit test thay thế được (gọi sang inventory-service) */
  protected async assertBranch(branchId: string): Promise<void> {
    await assertBranchActive(branchId);
  }

  /**
   * Tạo tài khoản nhân sự:
   * - ADMIN: tạo BRANCH_MANAGER hoặc STAFF cho bất kỳ chi nhánh nào.
   * - BRANCH_MANAGER: chỉ tạo STAFF cho chi nhánh của chính mình.
   * - STAFF / CUSTOMER: không được tạo tài khoản.
   */
  async createStaffAccount(
    requester: Requester,
    body: { email?: string; password?: string; role?: string; branch_id?: string; fullName?: string; phone?: string },
  ) {
    const role = body.role as UserRole;
    if (role !== UserRole.STAFF && role !== UserRole.BRANCH_MANAGER) {
      throw new BadRequestException('Vai trò chỉ được là nhân viên (STAFF) hoặc quản lý chi nhánh (BRANCH_MANAGER)');
    }
    const branchId = this.resolveBranchForStaff(requester, role, body.branch_id);

    if (!body.email || typeof body.email !== 'string' || !body.email.includes('@')) {
      throw new BadRequestException('Email không hợp lệ');
    }
    if (!body.password || typeof body.password !== 'string' || body.password.length < 6) {
      throw new BadRequestException('Mật khẩu phải có độ dài ít nhất 6 ký tự');
    }
    assertPasswordBytes(body.password);
    const phone = normalizePhone(body.phone);
    if (phone && !PHONE_REGEX.test(phone)) {
      throw new BadRequestException('Số điện thoại không hợp lệ (bắt đầu bằng 0 hoặc +84, theo sau là 9 chữ số)');
    }

    const email = body.email.trim().toLowerCase();
    if (await this.userRepository.findOne({ where: { email } })) {
      throw new ConflictException('Email đã được sử dụng');
    }
    await this.assertBranch(branchId);

    const password_hash = await bcrypt.hash(body.password, await bcrypt.genSalt(10));
    const user = this.userRepository.create({
      email,
      password_hash,
      role,
      branch_id: branchId,
      full_name: normalizeName(body.fullName),
      phone,
    });
    let saved: User;
    try {
      saved = await this.userRepository.save(user);
    } catch (err) {
      if (isDuplicateEntryError(err)) {
        throw new ConflictException('Email đã được sử dụng');
      }
      throw err;
    }
    return {
      message: role === UserRole.BRANCH_MANAGER ? 'Đã tạo tài khoản quản lý chi nhánh' : 'Đã tạo tài khoản nhân viên',
      user: this.toPublicUser(saved),
    };
  }

  /**
   * Đổi vai trò / chi nhánh của một tài khoản:
   * - ADMIN: đổi bất kỳ tài khoản nào (trừ ADMIN và chính mình) thành CUSTOMER / STAFF / BRANCH_MANAGER ở bất kỳ chi nhánh nào.
   * - BRANCH_MANAGER: chỉ với nhân viên (STAFF) thuộc chi nhánh của mình, giữ là STAFF hoặc thu hồi về CUSTOMER.
   * Sau khi đổi, mọi phiên đăng nhập của người đó bị thu hồi để token mang quyền cũ không dùng tiếp được.
   */
  async updateUserRole(requester: Requester, targetUserId: string, body: { role?: string; branch_id?: string }) {
    if (requester.role !== UserRole.ADMIN && requester.role !== UserRole.BRANCH_MANAGER) {
      throw new ForbiddenException('Bạn không có quyền phân quyền tài khoản');
    }
    if (requester.id === targetUserId) {
      throw new BadRequestException('Không thể tự đổi vai trò của chính bạn');
    }
    const role = body.role as UserRole;
    if (![UserRole.CUSTOMER, UserRole.STAFF, UserRole.BRANCH_MANAGER].includes(role)) {
      throw new BadRequestException('Vai trò chỉ được là CUSTOMER, STAFF hoặc BRANCH_MANAGER');
    }

    const target = await this.findUserOrThrow(targetUserId);
    if (target.role === UserRole.ADMIN) {
      throw new ForbiddenException('Không thể đổi vai trò của quản trị viên');
    }
    if (requester.role === UserRole.BRANCH_MANAGER) {
      if (target.role !== UserRole.STAFF || !requester.branch_id || target.branch_id !== requester.branch_id) {
        throw new ForbiddenException('Quản lý chi nhánh chỉ được phân quyền cho nhân viên thuộc chi nhánh của mình');
      }
    }

    let branchId: string | null = null;
    if (role === UserRole.CUSTOMER) {
      if (requester.role === UserRole.BRANCH_MANAGER && body.branch_id) {
        throw new BadRequestException('Khách hàng không thuộc chi nhánh nào');
      }
    } else {
      branchId = this.resolveBranchForStaff(requester, role, body.branch_id);
      if (branchId !== target.branch_id) {
        await this.assertBranch(branchId);
      }
    }

    const changed = target.role !== role || (target.branch_id || null) !== branchId;
    target.role = role;
    target.branch_id = branchId as any;
    const saved = changed ? await this.userRepository.save(target) : target;
    if (changed) {
      await this.revokeAllSessions(target.id);
    }
    return {
      message: changed ? 'Đã cập nhật vai trò tài khoản' : 'Vai trò không thay đổi',
      user: this.toPublicUser(saved),
    };
  }

  /** Kiểm tra quyền gán vai trò nhân sự và trả về chi nhánh hợp lệ */
  private resolveBranchForStaff(requester: Requester, role: UserRole, rawBranchId?: string): string {
    const branchId = typeof rawBranchId === 'string' ? rawBranchId.trim() : '';
    if (requester.role === UserRole.ADMIN) {
      if (!branchId) {
        throw new BadRequestException('Vui lòng chọn chi nhánh cho nhân viên / quản lý');
      }
      return branchId;
    }
    if (requester.role === UserRole.BRANCH_MANAGER) {
      if (role !== UserRole.STAFF) {
        throw new ForbiddenException('Quản lý chi nhánh chỉ được tạo / gán vai trò nhân viên (STAFF)');
      }
      if (!requester.branch_id) {
        throw new ForbiddenException('Tài khoản quản lý chưa được gán chi nhánh');
      }
      if (branchId && branchId !== requester.branch_id) {
        throw new ForbiddenException('Quản lý chi nhánh chỉ được gán nhân viên vào chi nhánh của mình');
      }
      return requester.branch_id;
    }
    throw new ForbiddenException('Bạn không có quyền tạo hoặc phân quyền tài khoản');
  }
}

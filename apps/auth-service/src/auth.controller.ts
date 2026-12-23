import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Body,
  Req,
  Res,
  Param,
  Query,
  UseGuards,
  UseFilters,
  UseInterceptors,
  UploadedFile,
  NotFoundException,
  HttpCode,
  Headers,
  ForbiddenException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { requireEnv } from '@csm/config';
import type { Response } from 'express';
import * as fs from 'fs';
import { MAX_AVATAR_SIZE, resolveAvatarPath } from './utils/avatar-storage';
import { MulterExceptionFilter } from './filters/multer-exception.filter';
import { AuthService } from './auth.service';
import { AuthGuard } from './guards/auth.guard';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshDto } from './dto/refresh.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { LogoutDto } from './dto/logout.dto';
import { SendRegisterOtpDto } from './dto/send-register-otp.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { UpdateUserLockDto } from './dto/update-user-lock.dto';
import { CreateStaffAccountDto } from './dto/create-staff-account.dto';
import { UpdateUserRoleDto } from './dto/update-user-role.dto';

function requesterOf(req: any) {
  return { id: req.user.sub || req.user.id, role: req.user?.role, branch_id: req.user?.branch_id ?? null };
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Get('health')
  getHealth() {
    return { status: 'ok', service: 'auth-service' };
  }

  /** Nội bộ: API Gateway lấy danh sách tài khoản bị khoá để chặn access token còn hạn */
  @Get('locked-user-ids')
  getLockedUserIds(@Headers('x-internal-secret') secret?: string) {
    if (!secret || secret !== requireEnv('INTERNAL_SECRET')) {
      throw new ForbiddenException('Endpoint chỉ cho phép gọi nội bộ');
    }
    return this.authService.getLockedUserIds();
  }

  /** Nội bộ: notification-service lấy email + tên người nhận để gửi email cập nhật đơn hàng */
  @Get('internal/users/:id/contact')
  getUserContact(@Param('id') id: string, @Headers('x-internal-secret') secret?: string) {
    if (!secret || secret !== requireEnv('INTERNAL_SECRET')) {
      throw new ForbiddenException('Endpoint chỉ cho phép gọi nội bộ');
    }
    return this.authService.getUserContact(id);
  }

  /** Bước 1 đăng ký: gửi mã OTP xác thực email */
  @Post('register/send-otp')
  @HttpCode(200)
  sendRegisterOtp(@Body() body: SendRegisterOtpDto) {
    return this.authService.sendRegisterOtp(body.email);
  }

  /** Bước 2 đăng ký: tạo tài khoản kèm mã OTP (field "otp") */
  @Post('register')
  register(@Body() body: RegisterDto) {
    return this.authService.register(body);
  }

  @Post('login')
  login(@Body() body: LoginDto) {
    return this.authService.login(body);
  }

  @Post('refresh')
  refresh(@Body() body: RefreshDto) {
    return this.authService.refreshToken(body.refreshToken);
  }

  /** Đăng xuất: thu hồi refresh token của phiên này (không cần access token còn hạn) */
  @Post('logout')
  @HttpCode(200)
  logout(@Body() body: LogoutDto) {
    return this.authService.logout(body.refreshToken);
  }

  /** Quên mật khẩu: gửi mã OTP 6 số qua email */
  @Post('forgot-password')
  @HttpCode(200)
  forgotPassword(@Body() body: ForgotPasswordDto) {
    return this.authService.forgotPassword(body.email);
  }

  /** Đặt lại mật khẩu bằng mã OTP */
  @Post('reset-password')
  @HttpCode(200)
  resetPassword(@Body() body: ResetPasswordDto) {
    return this.authService.resetPassword(body);
  }

  @UseGuards(AuthGuard)
  @Get('profile')
  getProfile(@Req() req: any) {
    return this.authService.getProfile(req.user.sub || req.user.id);
  }

  @UseGuards(AuthGuard)
  @Patch('profile')
  updateProfile(@Req() req: any, @Body() body: UpdateProfileDto) {
    return this.authService.updateProfile(req.user.sub || req.user.id, body);
  }

  /** POST /auth/avatar (multipart, field "avatar") — tải/đổi ảnh đại diện */
  @UseGuards(AuthGuard)
  @Post('avatar')
  @UseFilters(MulterExceptionFilter)
  @UseInterceptors(FileInterceptor('avatar', { limits: { fileSize: MAX_AVATAR_SIZE } }))
  uploadAvatar(@Req() req: any, @UploadedFile() file?: Express.Multer.File) {
    return this.authService.updateAvatar(req.user.sub || req.user.id, file);
  }

  @UseGuards(AuthGuard)
  @Delete('avatar')
  removeAvatar(@Req() req: any) {
    return this.authService.removeAvatar(req.user.sub || req.user.id);
  }

  @UseGuards(AuthGuard)
  @Patch('change-password')
  changePassword(@Req() req: any, @Body() body: ChangePasswordDto) {
    return this.authService.changePassword(req.user.sub || req.user.id, body);
  }

  @UseGuards(AuthGuard)
  @Get('users')
  getUsers(@Req() req: any, @Query('role') role?: string) {
    return this.authService.getUsers(req.user?.role, role);
  }

  /** Tạo tài khoản nhân sự: ADMIN tạo quản lý/nhân viên mọi chi nhánh, quản lý tạo nhân viên chi nhánh mình */
  @UseGuards(AuthGuard)
  @Post('users')
  createStaffAccount(@Req() req: any, @Body() body: CreateStaffAccountDto) {
    return this.authService.createStaffAccount(requesterOf(req), body);
  }

  /** Đổi vai trò / chi nhánh: ADMIN với mọi tài khoản (trừ ADMIN), quản lý với nhân viên chi nhánh mình */
  @UseGuards(AuthGuard)
  @Patch('users/:id/role')
  updateUserRole(@Req() req: any, @Param('id') id: string, @Body() body: UpdateUserRoleDto) {
    return this.authService.updateUserRole(requesterOf(req), id, body);
  }

  /** Chỉ ADMIN mới có quyền khoá hoặc mở khoá tài khoản người dùng */
  @UseGuards(AuthGuard)
  @Patch('users/:id/lock')
  setUserLockStatus(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: UpdateUserLockDto,
  ) {
    return this.authService.setUserLockStatus(
      req.user.sub || req.user.id,
      req.user?.role,
      id,
      body.is_locked,
    );
  }
}

/**
 * Phục vụ ảnh đại diện khi chạy dev không có volume dùng chung
 * (api-gateway dự phòng gọi sang đây nếu không thấy file trên đĩa của nó).
 */
@Controller('uploads')
export class AvatarFileController {
  @Get(':filename')
  getAvatar(@Param('filename') filename: string, @Res() res: Response) {
    const target = resolveAvatarPath(filename);
    if (!target || !fs.existsSync(target)) {
      throw new NotFoundException('Không tìm thấy ảnh');
    }
    return res.sendFile(target);
  }
}

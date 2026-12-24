import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import axios from 'axios';

const REFRESH_INTERVAL_MS = 10_000;

/**
 * Danh sách tài khoản đang bị khoá, lấy từ auth-service mỗi 10 giây.
 * Access token còn hạn (tối đa 15 phút) của tài khoản bị khoá vì vậy mất hiệu lực gần như ngay lập tức.
 * Auth-service tạm lỗi thì giữ danh sách cũ, không chặn nhầm người dùng khác.
 */
@Injectable()
export class LockedUsersService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('LockedUsers');
  private lockedIds = new Set<string>();
  private timer?: NodeJS.Timeout;

  async onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    await this.refresh();
    this.timer = setInterval(() => void this.refresh(), REFRESH_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  isLocked(userId: string | undefined): boolean {
    return Boolean(userId) && this.lockedIds.has(String(userId));
  }

  async refresh() {
    try {
      const res = await axios.get(`${process.env.AUTH_SERVICE_URL || 'http://localhost:3001'}/auth/locked-user-ids`, {
        headers: { 'x-internal-secret': process.env.INTERNAL_SECRET || '' },
        timeout: 3000,
      });
      if (Array.isArray(res.data)) this.lockedIds = new Set(res.data.map(String));
    } catch (err: any) {
      this.logger.warn(`Chưa lấy được danh sách tài khoản bị khoá: ${err?.message || err}`);
    }
  }
}

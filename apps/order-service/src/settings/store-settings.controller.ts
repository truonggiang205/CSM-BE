import { Body, Controller, Get, HttpException, HttpStatus, Put, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { StoreSettingsService } from './store-settings.service';
import { UpdateStoreSettingsDto } from './store-settings.dto';

@Controller('settings')
export class StoreSettingsController {
  constructor(private readonly settings: StoreSettingsService) {}

  /** Công khai: FE cần phí ship, mốc freeship, phương thức thanh toán và thông tin liên hệ. */
  @Get()
  get() {
    return this.settings.get();
  }

  /** Chỉ ADMIN được đổi cấu hình hệ thống. */
  @UseGuards(JwtAuthGuard)
  @Put()
  async update(@Body() body: UpdateStoreSettingsDto, @Req() req: any) {
    if (req.user?.role !== 'ADMIN') {
      throw new HttpException('Chỉ quản trị viên được thay đổi cài đặt hệ thống', HttpStatus.FORBIDDEN);
    }
    return this.settings.update(body, req.user?.email || req.user?.id || null);
  }
}

import { BadRequestException, Body, Controller, ForbiddenException, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { CashBranchQueryDto, CreateRemittanceDto, RemittanceQueryDto } from './cash.dto';
import { CashService } from './cash.service';

/**
 * Tiền bán hàng về công ty. Admin (công ty) xem mọi chi nhánh và xác nhận đã nhận tiền;
 * quản lý chi nhánh chỉ xem số liệu của chi nhánh mình.
 */
@UseGuards(JwtAuthGuard)
@Controller('orders/cash')
export class CashController {
  constructor(private readonly cash: CashService) {}

  /** Chi nhánh được phép xem: admin theo bộ lọc (trống = tất cả), quản lý luôn là chi nhánh mình. */
  private viewScope(req: any, branchId?: string): string | undefined {
    const { role, branch_id: ownBranchId } = req.user || {};
    if (role === 'ADMIN') return branchId || undefined;
    if (role === 'BRANCH_MANAGER') {
      if (!ownBranchId) throw new ForbiddenException('Tài khoản chưa được phân công chi nhánh');
      return String(ownBranchId);
    }
    throw new ForbiddenException('Chỉ quản trị viên và quản lý chi nhánh được xem dòng tiền');
  }

  @Get('summary')
  getSummary(@Req() req: any, @Query() query: CashBranchQueryDto) {
    return this.cash.getSummary(this.viewScope(req, query.branchId));
  }

  @Get('holding')
  getHolding(@Req() req: any, @Query() query: CashBranchQueryDto) {
    const branchId = this.viewScope(req, query.branchId);
    if (!branchId) throw new BadRequestException('Thiếu chi nhánh cần xem');
    return this.cash.getHoldingOrders(branchId);
  }

  @Get('remittances')
  getRemittances(@Req() req: any, @Query() query: RemittanceQueryDto) {
    return this.cash.getRemittances(this.viewScope(req, query.branchId), query.page, query.limit);
  }

  @Post('remittances')
  createRemittance(@Req() req: any, @Body() body: CreateRemittanceDto) {
    if (req.user?.role !== 'ADMIN') {
      throw new ForbiddenException('Chỉ công ty (quản trị viên) được xác nhận đã nhận tiền');
    }
    return this.cash.createRemittance(body, req.user.email || String(req.user.id));
  }
}

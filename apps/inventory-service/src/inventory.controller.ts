import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UseGuards,
  Query,
  Headers,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, EntityManager, In } from 'typeorm';
import { Stock } from './entities/stock.entity';
import { Branch } from './entities/branch.entity';
import { StockTransaction, TransactionType } from './entities/stock-transaction.entity';
import { RolesGuard } from './guards/roles.guard';
import { InternalOnlyGuard } from './guards/internal-only.guard';
import { Roles } from './decorators/roles.decorator';
import {
  AddStockDto,
  ReserveStockDto,
  ConfirmDeductStockDto,
  ReleaseStockDto,
} from './dto/stock-operation.dto';

/** Luôn khoá các dòng tồn kho theo cùng một thứ tự để hai đơn mua chéo (A,B và B,A) không deadlock */
function sortByProduct<T extends { productId: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0));
}

@Controller('inventory')
@UseGuards(RolesGuard)
export class InventoryController {
  constructor(
    @InjectRepository(Stock)
    private readonly stockRepository: Repository<Stock>,
    @InjectRepository(Branch)
    private readonly branchRepository: Repository<Branch>,
    @InjectRepository(StockTransaction)
    private readonly stockTxRepository: Repository<StockTransaction>,
    private readonly dataSource: DataSource,
  ) {}

  /** Tìm bút toán kho của một đơn; gọi sau khi đã khoá dòng tồn kho */
  private findTx(manager: EntityManager, referenceId: string, stockId: string, type: TransactionType) {
    return manager.findOne(StockTransaction, {
      where: { reference_id: referenceId, stock_id: stockId, type },
    });
  }

  @Get('health')
  getHealth() {
    return { status: 'ok', service: 'inventory-service' };
  }

  /** Lịch sử nhập / xuất kho: chỉ nhân sự cửa hàng; quản lý và nhân viên chỉ thấy sổ kho chi nhánh mình. */
  @Roles('ADMIN', 'BRANCH_MANAGER', 'STAFF')
  @Get('transactions')
  async getTransactions(
    @Headers('x-user-role') role?: string,
    @Headers('x-branch-id') userBranchId?: string,
    @Query('referenceId') referenceId?: string,
    @Query('stockId') stockId?: string,
    @Query('limit') limitRaw?: string,
  ) {
    // Mặc định 500 giao dịch gần nhất, tối đa 2000, để sổ kho lớn không kéo hết vào bộ nhớ
    const limit = Math.min(2000, Math.max(1, Math.trunc(Number(limitRaw)) || 500));
    const where: any = {};
    if (referenceId) where.reference_id = referenceId;
    if (stockId) where.stock_id = stockId;

    if (role === 'BRANCH_MANAGER' || role === 'STAFF') {
      if (!userBranchId) {
        throw new ForbiddenException('Tài khoản chưa được phân công chi nhánh');
      }
      const branchStocks = await this.stockRepository.find({
        where: { branch_id: userBranchId },
        select: ['id'],
      });
      const allowedIds = branchStocks.map((s) => s.id);
      if (stockId) {
        if (!allowedIds.includes(stockId)) return [];
      } else {
        if (allowedIds.length === 0) return [];
        where.stock_id = In(allowedIds);
      }
    }

    const latest = await this.stockTxRepository.find({
      where,
      order: { created_at: 'DESC' },
      take: limit,
    });
    return latest.reverse();
  }

  /**
   * Các lượt giữ hàng còn treo (đã RESERVE, chưa trừ kho và chưa nhả) lâu hơn `olderThanMinutes`.
   * Order-service dùng để dọn hàng bị giữ khi tiến trình đặt hàng dừng giữa chừng.
   */
  @UseGuards(InternalOnlyGuard)
  @Get('open-reservations')
  async getOpenReservations(@Query('olderThanMinutes') olderThanMinutes?: string) {
    const minutes = Math.max(1, Number(olderThanMinutes) || 10);
    const rows = await this.stockTxRepository
      .createQueryBuilder('r')
      .innerJoin(Stock, 's', 's.id = r.stock_id')
      .select('r.reference_id', 'referenceId')
      .addSelect('s.branch_id', 'branchId')
      .addSelect('s.product_id', 'productId')
      .addSelect('r.quantity', 'quantity')
      .where('r.type = :reserve', { reserve: TransactionType.RESERVE })
      .andWhere('r.reference_id IS NOT NULL')
      .andWhere('r.created_at < DATE_SUB(NOW(), INTERVAL :minutes MINUTE)', { minutes })
      .andWhere(
        'NOT EXISTS (SELECT 1 FROM stock_transactions d WHERE d.reference_id = r.reference_id AND d.stock_id = r.stock_id AND d.type IN (:...done))',
        { done: [TransactionType.OUT, TransactionType.CANCEL_RESERVE] },
      )
      .orderBy('r.created_at', 'ASC')
      .limit(500)
      .getRawMany();

    const byOrder = new Map<string, { referenceId: string; branchId: string; items: Array<{ productId: string; quantity: number }> }>();
    for (const row of rows) {
      const entry = byOrder.get(row.referenceId) || { referenceId: row.referenceId, branchId: row.branchId, items: [] };
      entry.items.push({ productId: row.productId, quantity: Number(row.quantity) });
      byOrder.set(row.referenceId, entry);
    }
    return Array.from(byOrder.values());
  }

  @Get('branch/:branchId')
  async getInventoryByBranch(@Param('branchId') branchId: string) {
    return this.stockRepository.find({
      where: { branch_id: branchId },
    });
  }

  @Get('product/:productId')
  async getStockByProduct(@Param('productId') productId: string) {
    const branches = await this.branchRepository.find({ order: { name: 'ASC' } });
    const stocks = await this.stockRepository.find({
      where: { product_id: productId },
    });
    const stockMap = new Map(stocks.map((s) => [s.branch_id, s]));

    return branches.map((b) => {
      const s = stockMap.get(b.id);
      const quantity = s ? s.quantity : 0;
      const reserved_quantity = s ? s.reserved_quantity : 0;
      const available = Math.max(0, quantity - reserved_quantity);

      return {
        branch_id: b.id,
        branch_name: b.name,
        branch_address: b.address || '',
        quantity,
        reserved_quantity,
        available,
      };
    });
  }

  // Hàng do công ty (admin) nhập về cho chi nhánh; quản lý và nhân viên chi nhánh chỉ xem
  @Roles('ADMIN')
  @Post('add-stock')
  async addStock(@Body() body: AddStockDto) {
    const { branchId, productId, quantity, referenceId } = body;
    const queryRunner = this.dataSource.createQueryRunner();

    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      let stock = await queryRunner.manager.findOne(Stock, {
        where: { branch_id: branchId, product_id: productId },
        lock: { mode: 'pessimistic_write' },
      });

      if (stock) {
        stock.quantity += quantity;
      } else {
        stock = queryRunner.manager.create(Stock, {
          branch_id: branchId,
          product_id: productId,
          quantity,
          reserved_quantity: 0,
        });
      }

      const savedStock = await queryRunner.manager.save(stock);

      // Ghi log giao dịch nhập kho IN trong cùng Transaction
      const tx = queryRunner.manager.create(StockTransaction, {
        stock_id: savedStock.id,
        type: TransactionType.IN,
        quantity,
        reference_id: referenceId || undefined,
      });
      await queryRunner.manager.save(tx);

      await queryRunner.commitTransaction();
      return savedStock;
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  // 1. SAGA - Bước 1: Giữ hàng tạm thời (Reserve Stock) - Idempotent theo referenceId + stock_id
  @UseGuards(InternalOnlyGuard)
  @Post('reserve-stock')
  async reserveStock(@Body() body: ReserveStockDto) {
    const { branchId, items, referenceId } = body;

    const queryRunner = this.dataSource.createQueryRunner();

    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      let alreadyHandledCount = 0;

      for (const item of sortByProduct(items)) {
        // Sử dụng pessimistic_write để lock dòng record, chống race condition
        const stock = await queryRunner.manager.findOne(Stock, {
          where: { branch_id: branchId, product_id: item.productId },
          lock: { mode: 'pessimistic_write' },
        });

        if (!stock) {
          throw new BadRequestException(`Sản phẩm ID ${item.productId} không có trong kho tại chi nhánh ${branchId}!`);
        }

        // KIỂM TRA IDEMPOTENCY SAU KHI ĐÃ LOCK PESSIMISTIC_WRITE
        if (await this.findTx(queryRunner.manager, referenceId, stock.id, TransactionType.CANCEL_RESERVE)) {
          throw new ConflictException('Đơn hàng này đã được nhả hàng, không thể giữ lại');
        }
        if (await this.findTx(queryRunner.manager, referenceId, stock.id, TransactionType.RESERVE)) {
          alreadyHandledCount++;
          continue;
        }

        const available = stock.quantity - stock.reserved_quantity;
        if (available < item.quantity) {
          throw new BadRequestException(
            `Sản phẩm ID ${item.productId} không đủ số lượng có sẵn (Có sẵn: ${available}, Yêu cầu: ${item.quantity})`,
          );
        }

        // Tăng số lượng đang được giữ (giữ chỗ)
        stock.reserved_quantity += item.quantity;
        const savedStock = await queryRunner.manager.save(stock);

        // Ghi bản ghi StockTransaction RESERVE trong CÙNG DB transaction
        const tx = queryRunner.manager.create(StockTransaction, {
          stock_id: savedStock.id,
          type: TransactionType.RESERVE,
          quantity: item.quantity,
          reference_id: referenceId || undefined,
        });
        await queryRunner.manager.save(tx);
      }

      await queryRunner.commitTransaction();

      if (alreadyHandledCount === items.length && items.length > 0) {
        return {
          success: true,
          message: 'Đơn hàng đã được giữ tồn kho trước đó (Idempotent)',
          idempotent: true,
        };
      }

      return { success: true, message: 'Đã giữ hàng (reserve) thành công', idempotent: false };
    } catch (err: any) {
      await queryRunner.rollbackTransaction();
      // Bắt lỗi trùng khóa unique index (ER_DUP_ENTRY / 1062) khi xảy ra race condition đồng thời
      if (err.code === 'ER_DUP_ENTRY' || err.errno === 1062 || err.message?.includes('Duplicate entry')) {
        return {
          success: true,
          message: 'Đơn hàng đã được giữ tồn kho trước đó (Idempotent race detected)',
          idempotent: true,
        };
      }
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  // 2. SAGA - Bước 2: Xác nhận thanh toán thành công, trừ kho chính thức (Confirm Deduct) - Idempotent
  @UseGuards(InternalOnlyGuard)
  @Post('confirm-deduct')
  async confirmDeductStock(@Body() body: ConfirmDeductStockDto) {
    const { branchId, items, referenceId } = body;
    const queryRunner = this.dataSource.createQueryRunner();

    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      let alreadyHandledCount = 0;

      for (const item of sortByProduct(items)) {
        const stock = await queryRunner.manager.findOne(Stock, {
          where: { branch_id: branchId, product_id: item.productId },
          lock: { mode: 'pessimistic_write' },
        });

        if (!stock) {
          throw new BadRequestException(`Sản phẩm ID ${item.productId} không có trong kho`);
        }

        // KIỂM TRA IDEMPOTENCY SAU KHI ĐÃ LOCK PESSIMISTIC_WRITE
        if (await this.findTx(queryRunner.manager, referenceId, stock.id, TransactionType.OUT)) {
          alreadyHandledCount++;
          continue;
        }
        // Đơn đã nhả hàng (khách huỷ hoặc quá hạn) thì không được trừ: phần đang giữ là của đơn khác
        if (await this.findTx(queryRunner.manager, referenceId, stock.id, TransactionType.CANCEL_RESERVE)) {
          throw new ConflictException('Đơn hàng đã được huỷ giữ hàng, không thể trừ kho');
        }
        const reserveTx = await this.findTx(queryRunner.manager, referenceId, stock.id, TransactionType.RESERVE);
        if (!reserveTx || stock.reserved_quantity < reserveTx.quantity) {
          throw new BadRequestException(`Số lượng đang giữ (reserved) không đủ để trừ cho sản phẩm ID ${item.productId}`);
        }

        // Giảm cả tồn kho thực tế và tồn kho đang giữ, đúng bằng số đơn này đã giữ
        const quantity = reserveTx.quantity;
        stock.quantity -= quantity;
        stock.reserved_quantity -= quantity;
        const savedStock = await queryRunner.manager.save(stock);

        // Ghi bản ghi StockTransaction OUT trong CÙNG DB transaction
        const tx = queryRunner.manager.create(StockTransaction, {
          stock_id: savedStock.id,
          type: TransactionType.OUT,
          quantity,
          reference_id: referenceId || undefined,
        });
        await queryRunner.manager.save(tx);
      }

      await queryRunner.commitTransaction();

      if (alreadyHandledCount === items.length && items.length > 0) {
        return {
          success: true,
          message: 'Đơn hàng đã được xác nhận trừ kho trước đó (Idempotent)',
          idempotent: true,
        };
      }

      return { success: true, message: 'Đã trừ tồn kho chính thức thành công', idempotent: false };
    } catch (err: any) {
      await queryRunner.rollbackTransaction();
      if (err.code === 'ER_DUP_ENTRY' || err.errno === 1062 || err.message?.includes('Duplicate entry')) {
        return {
          success: true,
          message: 'Đơn hàng đã được xác nhận trừ kho trước đó (Idempotent race detected)',
          idempotent: true,
        };
      }
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  // 3. SAGA - Rollback: Hủy giữ hàng (Release Stock) - Idempotent
  @UseGuards(InternalOnlyGuard)
  @Post('release-stock')
  async releaseStock(@Body() body: ReleaseStockDto) {
    const { branchId, items, referenceId } = body;

    const queryRunner = this.dataSource.createQueryRunner();

    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      let alreadyHandledCount = 0;

      for (const item of sortByProduct(items)) {
        const stock = await queryRunner.manager.findOne(Stock, {
          where: { branch_id: branchId, product_id: item.productId },
          lock: { mode: 'pessimistic_write' },
        });

        if (!stock) continue;

        // KIỂM TRA IDEMPOTENCY SAU KHI ĐÃ LOCK PESSIMISTIC_WRITE
        if (await this.findTx(queryRunner.manager, referenceId, stock.id, TransactionType.CANCEL_RESERVE)) {
          alreadyHandledCount++;
          continue;
        }
        // Đơn đã trừ kho chính thức (vừa thanh toán xong): không còn gì để nhả, phải dùng return-stock
        if (await this.findTx(queryRunner.manager, referenceId, stock.id, TransactionType.OUT)) {
          throw new ConflictException('Đơn hàng đã được trừ kho, không thể nhả hàng');
        }
        // Đơn chưa từng giữ món này thì không được đụng vào phần giữ của đơn khác
        const reserveTx = await this.findTx(queryRunner.manager, referenceId, stock.id, TransactionType.RESERVE);
        if (!reserveTx) continue;

        stock.reserved_quantity = Math.max(0, stock.reserved_quantity - reserveTx.quantity);
        const savedStock = await queryRunner.manager.save(stock);

        // Ghi bản ghi CANCEL_RESERVE trong CÙNG DB transaction
        await queryRunner.manager.save(
          queryRunner.manager.create(StockTransaction, {
            stock_id: savedStock.id,
            type: TransactionType.CANCEL_RESERVE,
            quantity: reserveTx.quantity,
            reference_id: referenceId,
          }),
        );
      }

      await queryRunner.commitTransaction();

      if (alreadyHandledCount === items.length && items.length > 0) {
        return {
          success: true,
          message: 'Đơn hàng đã được hoàn kho trước đó (Idempotent)',
          idempotent: true,
        };
      }

      return { success: true, message: 'Đã giải phóng (release) hàng giữ tạm thành công', idempotent: false };
    } catch (err: any) {
      await queryRunner.rollbackTransaction();
      if (err.code === 'ER_DUP_ENTRY' || err.errno === 1062 || err.message?.includes('Duplicate entry')) {
        return {
          success: true,
          message: 'Đơn hàng đã được hoàn kho trước đó (Idempotent race detected)',
          idempotent: true,
        };
      }
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  // 4. SAGA - Bù trừ sau khi đã trừ kho: Hoàn kho khi huỷ đơn CONFIRMED / PAID - Idempotent
  // Chỉ hoàn đúng phần đã thực sự trừ (có giao dịch OUT cùng referenceId) và chỉ cho gọi nội bộ.
  @UseGuards(InternalOnlyGuard)
  @Post('return-stock')
  async returnStock(@Body() body: ReleaseStockDto) {
    const { branchId, items, referenceId } = body;

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      let returnedCount = 0;
      let alreadyHandledCount = 0;

      for (const item of sortByProduct(items)) {
        const stock = await queryRunner.manager.findOne(Stock, {
          where: { branch_id: branchId, product_id: item.productId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!stock) continue;

        const existingReturn = await queryRunner.manager.findOne(StockTransaction, {
          where: { reference_id: referenceId, stock_id: stock.id, type: TransactionType.RETURN },
        });
        if (existingReturn) {
          alreadyHandledCount++;
          continue;
        }

        const outTx = await queryRunner.manager.findOne(StockTransaction, {
          where: { reference_id: referenceId, stock_id: stock.id, type: TransactionType.OUT },
        });
        if (!outTx) continue; // chưa từng trừ kho cho đơn này -> không có gì để hoàn

        const qty = Math.min(Number(item.quantity) || 0, outTx.quantity);
        if (qty <= 0) continue;

        stock.quantity += qty;
        const savedStock = await queryRunner.manager.save(stock);
        await queryRunner.manager.save(
          queryRunner.manager.create(StockTransaction, {
            stock_id: savedStock.id,
            type: TransactionType.RETURN,
            quantity: qty,
            reference_id: referenceId,
          }),
        );
        returnedCount++;
      }

      await queryRunner.commitTransaction();

      if (returnedCount === 0 && alreadyHandledCount > 0) {
        return { success: true, message: 'Đơn hàng đã được hoàn kho trước đó (Idempotent)', idempotent: true };
      }
      return { success: true, message: `Đã hoàn ${returnedCount} mặt hàng về kho`, idempotent: false };
    } catch (err: any) {
      await queryRunner.rollbackTransaction();
      if (err.code === 'ER_DUP_ENTRY' || err.errno === 1062 || err.message?.includes('Duplicate entry')) {
        return { success: true, message: 'Đơn hàng đã được hoàn kho trước đó (Idempotent race detected)', idempotent: true };
      }
      throw err;
    } finally {
      await queryRunner.release();
    }
  }
}

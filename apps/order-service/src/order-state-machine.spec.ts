import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { HttpException, HttpStatus } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import axios from 'axios';
import { OrderController } from './order.controller';
import { Order, OrderStatus } from './entities/order.entity';
import { OrderItem } from './entities/order-item.entity';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('Order Service State Machine Test (May trang thai don hang)', () => {
  let orderController: OrderController;
  let orderRepository: any;
  let orderItemRepository: any;

  let currentOrder: Order;

  beforeEach(async () => {
    currentOrder = {
      id: 'order-sm-01',
      user_id: 'usr-customer-01',
      branch_id: 'br-01',
      total_amount: 100000,
      payment_method: 'COD',
      status: OrderStatus.PENDING,
      created_at: new Date(),
      updated_at: new Date(),
      // Mặc định đã có ảnh minh chứng để test luồng chuyển trạng thái; test riêng bên dưới bỏ ảnh đi
      packing_proof_urls: ['/uploads/proof-pack.jpg'],
      delivery_proof_urls: ['/uploads/proof-done.jpg'],
      items: [
        {
          id: 'item-01',
          order: null as any,
          product_id: 'prod-01',
          product_name_snapshot: 'Trà Sữa',
          price_snapshot: 50000,
          quantity: 2,
          created_at: new Date(),
        },
      ],
    };

    orderRepository = {
      findOne: jest.fn().mockImplementation(() => Promise.resolve({ ...currentOrder })),
      save: jest.fn().mockImplementation((order) => {
        currentOrder = { ...order };
        return Promise.resolve(currentOrder);
      }),
    };

    orderItemRepository = {
      save: jest.fn(),
    };

    // Mock axios post cho inventory confirm-deduct / release-stock
    mockedAxios.post.mockResolvedValue({ data: { success: true } });

    const module: TestingModule = await Test.createTestingModule({
      controllers: [OrderController],
      providers: [
        {
          provide: getRepositoryToken(Order),
          useValue: orderRepository,
        },
        {
          provide: getRepositoryToken(OrderItem),
          useValue: orderItemRepository,
        },
        {
          provide: JwtService,
          useValue: { verify: jest.fn() },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    orderController = module.get<OrderController>(OrderController);
    jest.clearAllMocks();
  });

  describe('0. Đơn thanh toán online đang chờ khách trả tiền', () => {
    it.each(['ADMIN', 'BRANCH_MANAGER', 'STAFF'])(
      'PENDING -> CONFIRMED bởi %s với đơn MOMO -> Bị chặn 400, không trừ kho',
      async (role) => {
        currentOrder.payment_method = 'MOMO';
        const mockReq = { user: { id: 'u-01', role, branch_id: 'br-01' }, headers: {} };
        await expect(
          orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.CONFIRMED }, mockReq),
        ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
        expect(mockedAxios.post).not.toHaveBeenCalled();
      },
    );

    it('PENDING -> PAID bởi ADMIN với đơn ZALOPAY -> Bị chặn 400', async () => {
      currentOrder.payment_method = 'ZALOPAY';
      const mockReq = { user: { id: 'admin-01', role: 'ADMIN' }, headers: {} };
      await expect(
        orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.PAID }, mockReq),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
    });

    it('PENDING -> CANCELLED bởi STAFF với đơn MOMO -> Vẫn huỷ được', async () => {
      currentOrder.payment_method = 'MOMO';
      const mockReq = { user: { id: 'staff-01', role: 'STAFF', branch_id: 'br-01' }, headers: {} };
      const updated = await orderController.updateOrderStatus(
        'order-sm-01',
        { status: OrderStatus.CANCELLED },
        mockReq,
      );
      expect(updated.status).toBe(OrderStatus.CANCELLED);
    });

    it('PENDING -> CONFIRMED qua callback nội bộ (cổng thanh toán) với đơn MOMO -> Thành công', async () => {
      process.env.INTERNAL_SECRET = 'test-internal-secret';
      currentOrder.payment_method = 'MOMO';
      const internalReq = { headers: { 'x-internal-secret': 'test-internal-secret' } };
      const updated = await orderController.updateOrderStatus(
        'order-sm-01',
        { status: OrderStatus.CONFIRMED },
        internalReq,
      );
      expect(updated.status).toBe(OrderStatus.CONFIRMED);
      expect(mockedAxios.post).toHaveBeenCalledWith(
        expect.stringContaining('/inventory/confirm-deduct'),
        expect.anything(),
      );
    });
  });

  describe('1. Chuyển trạng thái hợp lệ (Valid Transitions)', () => {
    it('PENDING -> CONFIRMED bởi ADMIN -> Thành công và kích hoạt confirm-deduct', async () => {
      const mockReq = { user: { id: 'admin-01', role: 'ADMIN' }, headers: {} };
      const updated = await orderController.updateOrderStatus(
        'order-sm-01',
        { status: OrderStatus.CONFIRMED },
        mockReq,
      );

      expect(updated.status).toBe(OrderStatus.CONFIRMED);
      expect(mockedAxios.post).toHaveBeenCalledWith(
        expect.stringContaining('/inventory/confirm-deduct'),
        expect.anything(),
      );
    });

    it('PENDING -> CANCELLED bởi chính CUSTOMER -> Thành công và kích hoạt release-stock', async () => {
      const mockReq = { user: { id: 'usr-customer-01', role: 'CUSTOMER' }, headers: {} };
      const updated = await orderController.updateOrderStatus(
        'order-sm-01',
        { status: OrderStatus.CANCELLED },
        mockReq,
      );

      expect(updated.status).toBe(OrderStatus.CANCELLED);
      expect(mockedAxios.post).toHaveBeenCalledWith(
        expect.stringContaining('/inventory/release-stock'),
        expect.anything(),
      );
    });

    it('CONFIRMED -> PAID bởi ADMIN -> Thành công', async () => {
      currentOrder.status = OrderStatus.CONFIRMED;
      const mockReq = { user: { id: 'admin-01', role: 'ADMIN' }, headers: {} };
      const updated = await orderController.updateOrderStatus(
        'order-sm-01',
        { status: OrderStatus.PAID },
        mockReq,
      );

      expect(updated.status).toBe(OrderStatus.PAID);
    });

    it('PAID -> DELIVERING -> SHIPPED bởi ADMIN -> Thành công, ghi mốc giờ từng bước', async () => {
      currentOrder.status = OrderStatus.PAID;
      const mockReq = { user: { id: 'admin-01', role: 'ADMIN' }, headers: {} };
      const delivering = await orderController.updateOrderStatus(
        'order-sm-01',
        { status: OrderStatus.DELIVERING },
        mockReq,
      );
      expect(delivering.status).toBe(OrderStatus.DELIVERING);
      expect(delivering.delivering_at).toBeInstanceOf(Date);

      const updated = await orderController.updateOrderStatus(
        'order-sm-01',
        { status: OrderStatus.SHIPPED },
        mockReq,
      );

      expect(updated.status).toBe(OrderStatus.SHIPPED);
      expect(updated.shipped_at).toBeInstanceOf(Date);
    });

    it('PAID -> DELIVERING khi chưa có ảnh đóng gói -> Bị chặn 400', async () => {
      currentOrder.status = OrderStatus.PAID;
      currentOrder.packing_proof_urls = null;
      const mockReq = { user: { id: 'admin-01', role: 'ADMIN' }, headers: {} };
      await expect(
        orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.DELIVERING }, mockReq),
      ).rejects.toThrow('ảnh minh chứng đóng gói');
      expect(currentOrder.status).toBe(OrderStatus.PAID);
    });

    it('DELIVERING -> SHIPPED khi chưa có ảnh giao hàng -> Bị chặn 400', async () => {
      currentOrder.status = OrderStatus.DELIVERING;
      currentOrder.delivery_proof_urls = [];
      const mockReq = { user: { id: 'admin-01', role: 'ADMIN' }, headers: {} };
      await expect(
        orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.SHIPPED }, mockReq),
      ).rejects.toThrow('ảnh minh chứng đã giao hàng');
      expect(currentOrder.status).toBe(OrderStatus.DELIVERING);
    });

    it('PAID -> SHIPPED khi chưa chuyển "Đang giao" -> Bị chặn 400', async () => {
      currentOrder.status = OrderStatus.PAID;
      const mockReq = { user: { id: 'admin-01', role: 'ADMIN' }, headers: {} };
      await expect(
        orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.SHIPPED }, mockReq),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
      expect(currentOrder.status).toBe(OrderStatus.PAID);
    });

    it('CONFIRMED -> DELIVERING khi chưa thu tiền -> Bị chặn 400', async () => {
      currentOrder.status = OrderStatus.CONFIRMED;
      const mockReq = { user: { id: 'admin-01', role: 'ADMIN' }, headers: {} };
      await expect(
        orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.DELIVERING }, mockReq),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
    });
  });

  describe('2. Chuyển trạng thái bất hợp lệ bị từ chối 400 (Invalid Transitions)', () => {
    it('PENDING -> PAID trực tiếp (bỏ qua CONFIRMED) -> Ném 400 Bad Request', async () => {
      const mockReq = { user: { id: 'admin-01', role: 'ADMIN' }, headers: {} };
      await expect(
        orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.PAID }, mockReq),
      ).rejects.toThrow(HttpException);

      try {
        await orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.PAID }, mockReq);
      } catch (err: any) {
        expect(err.getStatus()).toBe(HttpStatus.BAD_REQUEST);
        expect(err.message).toContain('Không thể chuyển từ PENDING sang PAID');
      }
    });


    it('PENDING -> SHIPPED trực tiếp -> Ném 400 Bad Request', async () => {
      const mockReq = { user: { id: 'admin-01', role: 'ADMIN' }, headers: {} };
      await expect(
        orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.SHIPPED }, mockReq),
      ).rejects.toThrow(HttpException);
    });

    it('CANCELLED -> bất kỳ trạng thái nào -> Ném 400 Bad Request', async () => {
      currentOrder.status = OrderStatus.CANCELLED;
      const mockReq = { user: { id: 'admin-01', role: 'ADMIN' }, headers: {} };
      await expect(
        orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.PENDING }, mockReq),
      ).rejects.toThrow(HttpException);
    });
  });

  describe('3. Ràng buộc phân quyền theo vai trò (Role-based state constraints)', () => {
    it('CUSTOMER cố tình tự duyệt đơn PENDING -> CONFIRMED -> Bị từ chối 403 Forbidden', async () => {
      const mockReq = { user: { id: 'usr-customer-01', role: 'CUSTOMER' }, headers: {} };
      await expect(
        orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.CONFIRMED }, mockReq),
      ).rejects.toThrow(
        new HttpException('Khách hàng không có quyền chuyển sang trạng thái này', HttpStatus.FORBIDDEN),
      );
    });

    it('CUSTOMER cố tình huỷ đơn của khách hàng khác -> Bị từ chối 403 Forbidden', async () => {
      const mockReq = { user: { id: 'usr-other-customer', role: 'CUSTOMER' }, headers: {} };
      await expect(
        orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.CANCELLED }, mockReq),
      ).rejects.toThrow(
        new HttpException('Bạn không có quyền can thiệp vào đơn hàng của người khác', HttpStatus.FORBIDDEN),
      );
    });

    it('CUSTOMER huỷ đơn COD đã CONFIRMED (chưa giao) -> Cho phép', async () => {
      currentOrder.status = OrderStatus.CONFIRMED;
      const mockReq = { user: { id: 'usr-customer-01', role: 'CUSTOMER' }, headers: {} };
      const res = await orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.CANCELLED }, mockReq);
      expect(res.status).toBe(OrderStatus.CANCELLED);
      // Kho đã bị trừ khi CONFIRMED -> phải hoàn kho (không phải release-stock)
      expect(mockedAxios.post).toHaveBeenCalledWith(
        expect.stringContaining('/inventory/return-stock'),
        expect.objectContaining({ referenceId: 'order-sm-01' }),
        expect.anything(),
      );
      expect(mockedAxios.post).not.toHaveBeenCalledWith(
        expect.stringContaining('/inventory/release-stock'),
        expect.anything(),
      );
    });

    it('CUSTOMER cố huỷ đơn khi đã SHIPPED -> Bị từ chối 403 Forbidden', async () => {
      currentOrder.status = OrderStatus.SHIPPED;
      const mockReq = { user: { id: 'usr-customer-01', role: 'CUSTOMER' }, headers: {} };
      await expect(
        orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.CANCELLED }, mockReq),
      ).rejects.toThrow(
        new HttpException('Khách hàng chỉ có quyền huỷ đơn hàng khi đơn chưa được giao', HttpStatus.FORBIDDEN),
      );
    });

    it('BRANCH_MANAGER cập nhật đơn khác chi nhánh phụ trách -> Bị từ chối 403 Forbidden', async () => {
      const mockReq = { user: { id: 'mgr-02', role: 'BRANCH_MANAGER', branch_id: 'br-02' }, headers: {} };
      // Đơn hàng thuộc br-01, manager phụ trách br-02
      await expect(
        orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.CONFIRMED }, mockReq),
      ).rejects.toThrow(
        new HttpException('Quản lý chi nhánh chỉ được cập nhật đơn hàng thuộc chi nhánh của mình', HttpStatus.FORBIDDEN),
      );
    });

    it('BRANCH_MANAGER chưa được gán chi nhánh -> Bị từ chối 403 Forbidden', async () => {
      const mockReq = { user: { id: 'mgr-x', role: 'BRANCH_MANAGER' }, headers: {} };
      await expect(
        orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.CONFIRMED }, mockReq),
      ).rejects.toThrow(new HttpException('Tài khoản chưa được phân công chi nhánh', HttpStatus.FORBIDDEN));
    });
  });

  describe('4. Nghiệp vụ nhân viên bán hàng (STAFF)', () => {
    const staffReq = { user: { id: 'staff-01', role: 'STAFF', branch_id: 'br-01' }, headers: {} };

    it('STAFF duyệt đơn PENDING -> CONFIRMED tại chi nhánh mình -> Thành công', async () => {
      const updated = await orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.CONFIRMED }, staffReq);
      expect(updated.status).toBe(OrderStatus.CONFIRMED);
    });

    it('STAFF thu tiền COD CONFIRMED -> PAID -> DELIVERING -> SHIPPED -> Thành công', async () => {
      currentOrder.status = OrderStatus.CONFIRMED;
      const paid = await orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.PAID }, staffReq);
      expect(paid.status).toBe(OrderStatus.PAID);
      const delivering = await orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.DELIVERING }, staffReq);
      expect(delivering.status).toBe(OrderStatus.DELIVERING);
      const shipped = await orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.SHIPPED }, staffReq);
      expect(shipped.status).toBe(OrderStatus.SHIPPED);
    });

    it('STAFF giao thẳng đơn COD CONFIRMED -> SHIPPED khi chưa thu tiền -> Bị chặn 400', async () => {
      currentOrder.status = OrderStatus.CONFIRMED;
      await expect(
        orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.SHIPPED }, staffReq),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
      expect(currentOrder.status).toBe(OrderStatus.CONFIRMED);
    });

    it('STAFF huỷ đơn đang giao (DELIVERING) -> Bị chặn 403', async () => {
      currentOrder.status = OrderStatus.DELIVERING;
      await expect(
        orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.CANCELLED }, staffReq),
      ).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
    });

    it('STAFF huỷ đơn PENDING / CONFIRMED (chưa thanh toán) -> Cho phép', async () => {
      const cancelled = await orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.CANCELLED }, staffReq);
      expect(cancelled.status).toBe(OrderStatus.CANCELLED);

      currentOrder.status = OrderStatus.CONFIRMED;
      const cancelled2 = await orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.CANCELLED }, staffReq);
      expect(cancelled2.status).toBe(OrderStatus.CANCELLED);
    });

    it('STAFF huỷ đơn đã PAID -> Bị từ chối 403, cần quản lý xử lý hoàn tiền', async () => {
      currentOrder.status = OrderStatus.PAID;
      await expect(
        orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.CANCELLED }, staffReq),
      ).rejects.toThrow(
        new HttpException(
          'Đơn đã thanh toán cần quản lý chi nhánh huỷ và hoàn tiền, nhân viên không được huỷ',
          HttpStatus.FORBIDDEN,
        ),
      );
      expect(orderRepository.save).not.toHaveBeenCalled();
    });

    it('BRANCH_MANAGER vẫn được huỷ đơn đã PAID của chi nhánh mình', async () => {
      currentOrder.status = OrderStatus.PAID;
      const mgrReq = { user: { id: 'mgr-01', role: 'BRANCH_MANAGER', branch_id: 'br-01' }, headers: {} };
      const updated = await orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.CANCELLED }, mgrReq);
      expect(updated.status).toBe(OrderStatus.CANCELLED);
    });

    it('STAFF cập nhật đơn của chi nhánh khác -> Bị từ chối 403 Forbidden', async () => {
      const otherReq = { user: { id: 'staff-02', role: 'STAFF', branch_id: 'br-02' }, headers: {} };
      await expect(
        orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.CONFIRMED }, otherReq),
      ).rejects.toThrow(
        new HttpException('Nhân viên chỉ được cập nhật đơn hàng thuộc chi nhánh của mình', HttpStatus.FORBIDDEN),
      );
      expect(orderRepository.save).not.toHaveBeenCalled();
    });

    it('STAFF chưa được gán chi nhánh -> Bị từ chối 403 Forbidden', async () => {
      const noBranchReq = { user: { id: 'staff-x', role: 'STAFF' }, headers: {} };
      await expect(
        orderController.updateOrderStatus('order-sm-01', { status: OrderStatus.CONFIRMED }, noBranchReq),
      ).rejects.toThrow(new HttpException('Tài khoản chưa được phân công chi nhánh', HttpStatus.FORBIDDEN));
    });
  });
});

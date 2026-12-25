import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { HttpException, HttpStatus } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OrderController } from './order.controller';
import { Order, OrderStatus } from './entities/order.entity';
import { OrderItem } from './entities/order-item.entity';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

describe('Order Service Query Tests (CSM-29: GET /orders/my, GET /orders, GET /orders/:id)', () => {
  let orderController: OrderController;
  let orderRepository: any;

  const sampleOrders: Partial<Order>[] = [
    {
      id: 'order-001',
      user_id: 'usr-customer-01',
      branch_id: 'br-01',
      total_amount: 150000,
      payment_method: 'COD',
      status: OrderStatus.PENDING,
      created_at: new Date('2026-10-10T10:00:00Z'),
      items: [],
    },
    {
      id: 'order-002',
      user_id: 'usr-customer-01',
      branch_id: 'br-02',
      total_amount: 200000,
      payment_method: 'MOMO',
      status: OrderStatus.CONFIRMED,
      created_at: new Date('2026-10-11T10:00:00Z'),
      items: [],
    },
    {
      id: 'order-004',
      user_id: 'usr-customer-02',
      branch_id: 'br-01',
      total_amount: 90000,
      payment_method: 'COD',
      status: OrderStatus.CONFIRMED,
      created_at: new Date('2026-10-13T10:00:00Z'),
      items: [],
    },
    {
      id: 'order-003',
      user_id: 'usr-customer-02',
      branch_id: 'br-01',
      total_amount: 300000,
      payment_method: 'MOMO',
      status: OrderStatus.PAID,
      created_at: new Date('2026-10-12T10:00:00Z'),
      items: [],
    },
  ];

  let qbState: any;

  beforeEach(async () => {
    qbState = {
      whereClauses: [],
      params: {},
      skipVal: 0,
      takeVal: 10,
    };

    const mockQueryBuilder = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockImplementation((clause: string, params: any) => {
        qbState.whereClauses.push(clause);
        Object.assign(qbState.params, params);
        return mockQueryBuilder;
      }),
      orderBy: jest.fn().mockReturnThis(),
      select: jest.fn().mockImplementation((sel: string) => {
        qbState.selects = [sel];
        return mockQueryBuilder;
      }),
      addSelect: jest.fn().mockImplementation((sel: string) => {
        qbState.selects.push(sel);
        return mockQueryBuilder;
      }),
      groupBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockImplementation(() => {
        let filtered = [...sampleOrders];
        if (qbState.params.userBranch) {
          filtered = filtered.filter((o) => o.branch_id === qbState.params.userBranch);
        }
        if (qbState.params.filterBranch) {
          filtered = filtered.filter((o) => o.branch_id === qbState.params.filterBranch);
        }
        const isUnpaid = (o: Partial<Order>) =>
          o.status === OrderStatus.PENDING || (o.status === OrderStatus.CONFIRMED && o.payment_method === 'COD');
        const groups = new Map<string, { status: string; cnt: number; unpaid: number }>();
        filtered.forEach((o) => {
          const g = groups.get(o.status as string) || { status: o.status as string, cnt: 0, unpaid: 0 };
          g.cnt++;
          if (isUnpaid(o)) g.unpaid++;
          groups.set(o.status as string, g);
        });
        return Promise.resolve([...groups.values()].map((g) => ({ ...g, cnt: String(g.cnt), unpaid: String(g.unpaid) })));
      }),
      skip: jest.fn().mockImplementation((val: number) => {
        qbState.skipVal = val;
        return mockQueryBuilder;
      }),
      take: jest.fn().mockImplementation((val: number) => {
        qbState.takeVal = val;
        return mockQueryBuilder;
      }),
      getManyAndCount: jest.fn().mockImplementation(() => {
        let filtered = [...sampleOrders];
        if (qbState.params.userBranch) {
          filtered = filtered.filter((o) => o.branch_id === qbState.params.userBranch);
        }
        if (qbState.params.filterBranch) {
          filtered = filtered.filter((o) => o.branch_id === qbState.params.filterBranch);
        }
        if (qbState.params.status) {
          filtered = filtered.filter((o) => o.status === qbState.params.status);
        }
        if (qbState.params.search) {
          const s = qbState.params.search.replace(/%/g, '');
          filtered = filtered.filter((o) => o.id?.includes(s));
        }
        return Promise.resolve([filtered.slice(qbState.skipVal, qbState.skipVal + qbState.takeVal), filtered.length]);
      }),
    };

    orderRepository = {
      findAndCount: jest.fn().mockImplementation((options) => {
        let filtered = [...sampleOrders];
        if (options?.where?.user_id) {
          filtered = filtered.filter((o) => o.user_id === options.where.user_id);
        }
        const statusFilter = options?.where?.status;
        if (statusFilter) {
          // Hỗ trợ cả In([...]) của TypeORM (FindOperator có _value là mảng)
          const allowed = Array.isArray(statusFilter?._value) ? statusFilter._value : [statusFilter];
          filtered = filtered.filter((o) => allowed.includes(o.status));
        }
        const skip = options?.skip || 0;
        const take = options?.take || 10;
        return Promise.resolve([filtered.slice(skip, skip + take), filtered.length]);
      }),
      findOne: jest.fn().mockImplementation((options) => {
        const found = sampleOrders.find(
          (o) => o.id === options.where.id && (options.where.user_id === undefined || o.user_id === options.where.user_id),
        );
        return Promise.resolve(found ? { ...found } : null);
      }),
      createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [OrderController],
      providers: [
        {
          provide: getRepositoryToken(Order),
          useValue: orderRepository,
        },
        {
          provide: getRepositoryToken(OrderItem),
          useValue: {},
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

  describe('1. GET /orders/my (Khách hàng xem đơn của chính mình)', () => {
    it('Trả về đúng danh sách đơn của chính người dùng và cấu trúc { items, total, page, limit, totalPages }', async () => {
      const mockReq = { user: { id: 'usr-customer-01', role: 'CUSTOMER' }, headers: {} };
      const res = await orderController.getMyOrders(mockReq, { page: 1, limit: 10 });

      expect(res).toHaveProperty('items');
      expect(res).toHaveProperty('total', 2);
      expect(res).toHaveProperty('page', 1);
      expect(res).toHaveProperty('limit', 10);
      expect(res).toHaveProperty('totalPages', 1);
      expect(res.items.every((o: any) => o.user_id === 'usr-customer-01')).toBe(true);
    });

    it('Lọc theo trạng thái status trong đơn của chính mình', async () => {
      const mockReq = { user: { id: 'usr-customer-01', role: 'CUSTOMER' }, headers: {} };
      const res = await orderController.getMyOrders(mockReq, { status: OrderStatus.CONFIRMED });

      expect(res.total).toBe(1);
      expect(res.totalPages).toBe(1);
      expect(res.items[0].status).toBe(OrderStatus.CONFIRMED);
    });

    it('Lọc nhiều trạng thái một lúc qua statuses (vd. tab "Shop đã nhận")', async () => {
      const mockReq = { user: { id: 'usr-customer-01', role: 'CUSTOMER' }, headers: {} };
      const res = await orderController.getMyOrders(mockReq, { statuses: 'confirmed, PAID' });
      expect(res.items.length).toBeGreaterThan(0);
      expect(res.items.every((o: any) => [OrderStatus.CONFIRMED, OrderStatus.PAID].includes(o.status))).toBe(true);
    });

    it('statuses toàn giá trị lạ -> 400', async () => {
      const mockReq = { user: { id: 'usr-customer-01', role: 'CUSTOMER' }, headers: {} };
      await expect(orderController.getMyOrders(mockReq, { statuses: 'ABC' })).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
      });
    });
  });

  describe('2. GET /orders (Quản trị viên / Cửa hàng trưởng truy vấn đơn)', () => {
    it('CUSTOMER gọi GET /orders -> BỊ TỪ CHỐI 403 Forbidden', async () => {
      const mockReq = { user: { id: 'usr-customer-01', role: 'CUSTOMER' }, headers: {} };
      await expect(orderController.getAllOrders(mockReq, {})).rejects.toThrow(
        new HttpException('Khách hàng không có quyền truy cập danh sách đơn hàng quản trị', HttpStatus.FORBIDDEN),
      );
    });

    it('BRANCH_MANAGER gọi GET /orders -> Luôn bị ép theo chi nhánh của mình, bỏ qua branchId client gửi', async () => {
      const mockReq = {
        user: { id: 'mgr-01', role: 'BRANCH_MANAGER', branch_id: 'br-01' },
        headers: {},
      };
      // Client cố tình truyền branchId='br-02'
      const res = await orderController.getAllOrders(mockReq, { branchId: 'br-02' });

      expect(qbState.params.userBranch).toBe('br-01');
      expect(qbState.params.filterBranch).toBeUndefined();
      expect(res).toHaveProperty('totalPages', 1);
      expect(res.items.every((o: any) => o.branch_id === 'br-01')).toBe(true);
    });

    it('ADMIN gọi GET /orders -> Xem được tất cả hoặc lọc theo branchId mong muốn', async () => {
      const mockReq = { user: { id: 'admin-01', role: 'ADMIN' }, headers: {} };
      const resAll = await orderController.getAllOrders(mockReq, {});
      expect(resAll.total).toBe(4);
      expect(resAll.totalPages).toBe(1);

      const resFilter = await orderController.getAllOrders(mockReq, { branchId: 'br-02' });
      expect(qbState.params.filterBranch).toBe('br-02');
      expect(resFilter.total).toBe(1);
      expect(resFilter.totalPages).toBe(1);
      expect(resFilter.items[0].id).toBe('order-002');
    });

    it('Hỗ trợ tìm kiếm search theo mã đơn hàng', async () => {
      const mockReq = { user: { id: 'admin-01', role: 'ADMIN' }, headers: {} };
      const res = await orderController.getAllOrders(mockReq, { search: '003' });
      expect(res.total).toBe(1);
      expect(res.items[0].id).toBe('order-003');
    });
  });

  describe('2b. Đơn chưa thanh toán (FE #92): PENDING online + CONFIRMED COD', () => {
    const admin = { user: { id: 'admin-01', role: 'ADMIN' }, headers: {} };

    it('GET /orders?paymentState=UNPAID lọc bằng điều kiện gồm cả COD đã xác nhận, bỏ qua status', async () => {
      await orderController.getAllOrders(admin, { paymentState: 'UNPAID', status: OrderStatus.PAID } as any);
      const unpaidClause = qbState.whereClauses.find((c: string) => c.includes("order.status = 'PENDING'"));
      expect(unpaidClause).toContain("order.status = 'CONFIRMED'");
      expect(unpaidClause).toContain("'COD'");
      // COD đang giao chưa thu tiền cũng là chưa thanh toán
      expect(unpaidClause).toContain("order.status = 'DELIVERING' AND order.paid_at IS NULL");
      expect(qbState.params.status).toBeUndefined();
    });

    it('GET /orders/stats đếm theo trạng thái và UNPAID (đơn COD CONFIRMED được tính là chưa thanh toán)', async () => {
      const counts = await orderController.getOrderStats(admin, {});
      expect(counts.ALL).toBe(4);
      expect(counts.PENDING).toBe(1);
      expect(counts.CONFIRMED).toBe(2);
      expect(counts.PAID).toBe(1);
      expect(counts.DELIVERING).toBe(0);
      // order-001 (PENDING) + order-004 (COD CONFIRMED); order-002 MOMO CONFIRMED không tính
      expect(counts.UNPAID).toBe(2);
    });

    it('GET /orders/stats của cửa hàng trưởng chỉ đếm đơn chi nhánh mình', async () => {
      const mgr = { user: { id: 'mgr-01', role: 'BRANCH_MANAGER', branch_id: 'br-01' }, headers: {} };
      const counts = await orderController.getOrderStats(mgr, { branchId: 'br-02' });
      expect(qbState.params.userBranch).toBe('br-01');
      expect(counts.ALL).toBe(3);
      expect(counts.UNPAID).toBe(2);
    });

    it('CUSTOMER gọi GET /orders/stats -> 403', async () => {
      const cus = { user: { id: 'usr-customer-01', role: 'CUSTOMER' }, headers: {} };
      await expect(orderController.getOrderStats(cus, {})).rejects.toThrow(HttpException);
    });
  });

  describe('3. GET /orders/:id (Chi tiết đơn hàng & phân quyền truy cập)', () => {
    it('CUSTOMER xem đơn của người khác -> BỊ TỪ CHỐI 403 Forbidden', async () => {
      const mockReq = { user: { id: 'usr-customer-01', role: 'CUSTOMER' }, headers: {} };
      // order-003 thuộc về usr-customer-02
      await expect(orderController.getOrderById('order-003', mockReq)).rejects.toThrow(
        new HttpException('Bạn không có quyền xem đơn hàng của người khác', HttpStatus.FORBIDDEN),
      );
    });

    it('CUSTOMER xem đơn của chính mình -> Thành công', async () => {
      const mockReq = { user: { id: 'usr-customer-01', role: 'CUSTOMER' }, headers: {} };
      const found = await orderController.getOrderById('order-001', mockReq);
      expect(found.id).toBe('order-001');
      expect(found.user_id).toBe('usr-customer-01');
    });

    it('BRANCH_MANAGER xem đơn chi nhánh khác -> BỊ TỪ CHỐI 403 Forbidden', async () => {
      const mockReq = {
        user: { id: 'mgr-01', role: 'BRANCH_MANAGER', branch_id: 'br-01' },
        headers: {},
      };
      // order-002 thuộc về br-02
      await expect(orderController.getOrderById('order-002', mockReq)).rejects.toThrow(
        new HttpException('Nhân viên chỉ được xem đơn hàng thuộc chi nhánh của mình', HttpStatus.FORBIDDEN),
      );
    });

    it('STAFF xem đơn chi nhánh mình -> Thành công; chi nhánh khác / chưa gán chi nhánh -> 403', async () => {
      const staffReq = { user: { id: 'staff-02', role: 'STAFF', branch_id: 'br-02' }, headers: {} };
      const found = await orderController.getOrderById('order-002', staffReq);
      expect(found.id).toBe('order-002');

      const otherReq = { user: { id: 'staff-01', role: 'STAFF', branch_id: 'br-01' }, headers: {} };
      await expect(orderController.getOrderById('order-002', otherReq)).rejects.toThrow(
        new HttpException('Nhân viên chỉ được xem đơn hàng thuộc chi nhánh của mình', HttpStatus.FORBIDDEN),
      );

      const noBranchReq = { user: { id: 'staff-x', role: 'STAFF' }, headers: {} };
      await expect(orderController.getOrderById('order-002', noBranchReq)).rejects.toThrow(HttpException);
    });

    it('ADMIN xem đơn của bất kỳ chi nhánh/khách hàng nào -> Thành công', async () => {
      const mockReq = { user: { id: 'admin-01', role: 'ADMIN' }, headers: {} };
      const found = await orderController.getOrderById('order-002', mockReq);
      expect(found.id).toBe('order-002');
    });

    it('Cuộc gọi nội bộ với x-internal-secret -> Thành công', async () => {
      process.env.INTERNAL_SECRET = 'test-internal-secret';
      const mockReq = {
        user: { role: 'SYSTEM' },
        headers: { 'x-internal-secret': 'test-internal-secret' },
      };
      const found = await orderController.getOrderById('order-002', mockReq);
      expect(found.id).toBe('order-002');
    });
  });

  describe('4. GET /orders/my/:id (Trang "Đơn hàng của tôi" chỉ cho chủ đơn xem)', () => {
    it('Chủ đơn xem đơn của mình -> Thành công', async () => {
      const req = { user: { id: 'usr-customer-01', role: 'CUSTOMER' }, headers: {} };
      const found = await orderController.getMyOrderById('order-001', req);
      expect(found.id).toBe('order-001');
    });

    it('Khách khác mở đơn của người khác -> 404 (không lộ đơn có tồn tại)', async () => {
      const req = { user: { id: 'usr-customer-02', role: 'CUSTOMER' }, headers: {} };
      await expect(orderController.getMyOrderById('order-001', req)).rejects.toThrow(
        new HttpException('Không tìm thấy đơn hàng', HttpStatus.NOT_FOUND),
      );
    });

    it('ADMIN / quản lý / nhân viên mở trang đơn của khách -> 404 (phải xem qua khu quản trị)', async () => {
      for (const user of [
        { id: 'admin-01', role: 'ADMIN' },
        { id: 'mgr-01', role: 'BRANCH_MANAGER', branch_id: 'br-01' },
        { id: 'staff-01', role: 'STAFF', branch_id: 'br-01' },
      ]) {
        await expect(orderController.getMyOrderById('order-001', { user, headers: {} })).rejects.toThrow(
          new HttpException('Không tìm thấy đơn hàng', HttpStatus.NOT_FOUND),
        );
      }
    });
  });

  describe('5. GET /orders/:id/review (Đánh giá dùng chung quyền xem đơn)', () => {
    it('Khách xem đánh giá đơn người khác -> 403; chủ đơn -> Thành công', async () => {
      await expect(
        orderController.getOrderReview('order-003', { user: { id: 'usr-customer-01', role: 'CUSTOMER' }, headers: {} }),
      ).rejects.toThrow(new HttpException('Bạn không có quyền xem đơn hàng của người khác', HttpStatus.FORBIDDEN));

      // Không có repository đánh giá trong module test -> trả null nhưng KHÔNG bị chặn
      await expect(
        orderController.getOrderReview('order-003', { user: { id: 'usr-customer-02', role: 'CUSTOMER' }, headers: {} }),
      ).resolves.toBeNull();
    });
  });
});

import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { HttpException, HttpStatus } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import axios from 'axios';
import { OrderController } from './order.controller';
import { Order } from './entities/order.entity';
import { OrderItem } from './entities/order-item.entity';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

/** Kết quả discount-service trả về khi mọi mã đều dùng được */
const QUOTE = {
  applied: [
    { code: 'VOUCHER_SAGA_TEST', kind: 'ORDER', description: null, discountAmount: 10000 },
  ],
  rejected: [],
  discountAmount: 10000,
};

describe('Order Service Saga Rollback Test (Ep loi DB sau khi reserve-stock)', () => {
  let orderController: OrderController;
  let orderRepository: any;
  let orderItemRepository: any;

  beforeEach(async () => {
    process.env.INTERNAL_SECRET = 'unit-test-internal-secret-min-32-chars!!';
    orderRepository = {
      create: jest.fn().mockImplementation((dto) => ({ ...dto })),
      save: jest.fn(),
      findOne: jest.fn(),
    };

    orderItemRepository = {
      create: jest.fn().mockImplementation((dto) => ({ ...dto })),
      save: jest.fn(),
      createQueryBuilder: jest.fn().mockReturnValue({
        delete: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 1 }),
      }),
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

  it('Sau khi reserve-stock thanh cong, neu luu DB bi loi -> BAT BUOC phai goi release-stock bu tru va tra ve HTTP 500', async () => {
    const mockReq = {
      user: { id: 'usr-test-123', role: 'CUSTOMER' },
      headers: {},
    };

    const orderDto = {
      branchId: 'br-01',
      items: [{ productId: 'prod-001', quantity: 2 }],
      shippingAddress: '123 Le Loi, Quan 1, TP.HCM',
      paymentMethod: 'COD',
    };

    // 1. Mock xác thực chi nhánh thành công
    mockedAxios.get.mockImplementation((url: string) => {
      if (url.includes('/branches/')) {
        return Promise.resolve({
          data: { id: 'br-01', name: 'Chi nhánh Q1' },
          status: 200,
        } as any);
      }
      if (url.includes('/products/')) {
        return Promise.resolve({
          data: { id: 'prod-001', name: 'Trà Sữa Trân Châu', base_price: 35000 },
          status: 200,
        } as any);
      }
      return Promise.reject(new Error('Unknown GET URL'));
    });

    // 2. Mock reserve-stock THÀNH CÔNG (Inventory đã giữ 2 sản phẩm)
    let reserveStockCalledWith: any = null;
    let releaseStockCalledWith: any = null;

    mockedAxios.post.mockImplementation((url: string, body: any) => {
      if (url.includes('/inventory/reserve-stock')) {
        reserveStockCalledWith = body;
        return Promise.resolve({
          data: { success: true, message: 'Đã giữ hàng tạm thời thành công' },
          status: 200,
        } as any);
      }
      if (url.includes('/inventory/release-stock')) {
        releaseStockCalledWith = body;
        return Promise.resolve({
          data: { success: true, message: 'Đã giải phóng hàng giữ tạm thành công' },
          status: 200,
        } as any);
      }
      return Promise.resolve({ data: {}, status: 200 } as any);
    });

    // 3. ÉP LỖI DATABASE: Giả lập lưu đơn hàng vào DB thất bại (ví dụ: Disk full, DB crash, Unique Constraint Error)
    const dbSimulatedError = new Error('SIMULATED_DATABASE_FAILURE: Deadlock / Connection Lost');
    orderRepository.save.mockRejectedValueOnce(dbSimulatedError);

    // 4. Thực thi tạo đơn và kỳ vọng ném ra lỗi HTTP 500
    await expect(orderController.createOrder(mockReq, orderDto)).rejects.toThrow(
      new HttpException('Lỗi hệ thống khi tạo đơn hàng. Đã hoàn lại tồn kho.', HttpStatus.INTERNAL_SERVER_ERROR),
    );

    // 5. XÁC NHẬN SAGA BÙ TRỪ:
    // (a) reserve-stock đã được gọi thành công trước đó
    expect(reserveStockCalledWith).toBeDefined();
    expect(reserveStockCalledWith.branchId).toBe('br-01');
    expect(reserveStockCalledWith.items).toEqual([{ productId: 'prod-001', quantity: 2 }]);
    const targetOrderId = reserveStockCalledWith.referenceId;
    expect(targetOrderId).toBeTruthy();

    // (b) release-stock BẮT BUỘC ĐÃ ĐƯỢC GỌI để giải phóng đúng số lượng hàng và referenceId
    expect(releaseStockCalledWith).toBeDefined();
    expect(releaseStockCalledWith.branchId).toBe('br-01');
    expect(releaseStockCalledWith.referenceId).toBe(targetOrderId);
    expect(releaseStockCalledWith.items).toEqual([{ productId: 'prod-001', quantity: 2 }]);

    console.log('✅ XÁC NHẬN SAGA THÀNH CÔNG: Khi DB lỗi sau khi reserve, release-stock đã được gọi với:');
    console.log('   - branchId:', releaseStockCalledWith.branchId);
    console.log('   - referenceId:', releaseStockCalledWith.referenceId);
    console.log('   - items hoàn kho:', releaseStockCalledWith.items);
  });

  it('Khi claim voucher bị timeout / thất bại -> BAT BUOC phai xoa order, release-stock VA release voucher bu tru', async () => {
    const mockReq = {
      user: { id: 'usr-test-456', role: 'CUSTOMER' },
      headers: {},
    };

    const orderDto = {
      branchId: 'br-01',
      items: [{ productId: 'prod-001', quantity: 1 }],
      shippingAddress: '456 Nguyen Luong Bang, Quan 7, TP.HCM',
      paymentMethod: 'COD',
      voucherCode: 'VOUCHER_SAGA_TEST',
    };

    // 1. Mock xác thực chi nhánh, sản phẩm, và voucher hợp lệ
    mockedAxios.get.mockImplementation((url: string) => {
      if (url.includes('/branches/')) {
        return Promise.resolve({ data: { id: 'br-01', name: 'Chi nhánh Q1' }, status: 200 } as any);
      }
      if (url.includes('/products/')) {
        return Promise.resolve({ data: { id: 'prod-001', name: 'Trà Sữa Trân Châu', base_price: 50000 }, status: 200 } as any);
      }
      return Promise.reject(new Error('Unknown GET URL'));
    });

    let releaseStockCalled = false;
    let releaseVoucherCalled = false;
    let releasedVoucherCode = '';
    orderRepository.delete = jest.fn().mockResolvedValue({ affected: 1 });
    orderRepository.save = jest.fn().mockImplementation((order) => Promise.resolve({ ...order, id: 'ord-test-saga-001' }));

    mockedAxios.post.mockImplementation((url: string, body: any) => {
      if (url.includes('/inventory/reserve-stock')) {
        return Promise.resolve({ data: { success: true }, status: 200 } as any);
      }
      if (url.includes('/discounts/vouchers/validate-cart')) {
        return Promise.resolve({ data: QUOTE, status: 200 } as any);
      }
      if (url.includes('/discounts/vouchers/claim')) {
        // Giả lập claim bị timeout 5s hoặc lỗi mạng
        return Promise.reject(new Error('ECONNABORTED: timeout of 5000ms exceeded'));
      }
      if (url.includes('/inventory/release-stock')) {
        releaseStockCalled = true;
        return Promise.resolve({ data: { success: true }, status: 200 } as any);
      }
      if (url.includes('/discounts/vouchers/release')) {
        releaseVoucherCalled = true;
        releasedVoucherCode = body.codes.join();
        return Promise.resolve({ data: { success: true }, status: 200 } as any);
      }
      return Promise.resolve({ data: {}, status: 200 } as any);
    });

    // 2. Thực thi tạo đơn và kỳ vọng ném ra HTTP 400 Bad Request
    await expect(orderController.createOrder(mockReq, orderDto as any)).rejects.toThrow(
      HttpException,
    );

    // 3. XÁC NHẬN TOÀN BỘ SAGA BÙ TRỪ:
    // (a) Đơn hàng tạm trong DB bị xoá
    expect(orderRepository.delete).toHaveBeenCalledWith('ord-test-saga-001');
    // (b) Kho hàng được giải phóng
    expect(releaseStockCalled).toBe(true);
    // (c) Voucher được gọi bù trừ release để hoàn lại lượt dùng cho user
    expect(releaseVoucherCalled).toBe(true);
    expect(releasedVoucherCode).toBe('VOUCHER_SAGA_TEST');

    console.log('✅ XÁC NHẬN SAGA BÙ TRỪ TIMEOUT THÀNH CÔNG: Order đã xoá, kho đã hoàn, voucher đã release.');
  });
  it('Đơn COD: confirm-deduct lỗi -> BAT BUOC xoa order, release-stock, release voucher va tra 503', async () => {
    const mockReq = { user: { id: 'usr-cod-1', role: 'CUSTOMER' }, headers: {} };
    const orderDto = {
      branchId: 'br-01',
      items: [{ productId: 'prod-001', quantity: 2 }],
      shippingAddress: '1 Le Loi',
      paymentMethod: 'COD',
      voucherCode: 'VOUCHER_COD',
    };
    mockedAxios.get.mockImplementation((url: string) => {
      if (url.includes('/branches/')) return Promise.resolve({ data: { id: 'br-01' } } as any);
      if (url.includes('/products/'))
        return Promise.resolve({ data: { id: 'prod-001', name: 'Trà Sữa', base_price: 50000 } } as any);
      return Promise.reject(new Error('Unknown GET URL'));
    });
    const calls: string[] = [];
    mockedAxios.post.mockImplementation((url: string) => {
      const key = url.replace(/^https?:\/\/[^/]+/, '');
      calls.push(key);
      if (url.includes('/discounts/vouchers/validate-cart')) {
        return Promise.resolve({ data: QUOTE } as any);
      }
      if (url.includes('/inventory/confirm-deduct')) {
        return Promise.reject(new Error('connect ECONNREFUSED inventory-service'));
      }
      return Promise.resolve({ data: { success: true } } as any);
    });
    orderRepository.delete = jest.fn().mockResolvedValue({ affected: 1 });
    orderRepository.save = jest.fn().mockImplementation((o) => Promise.resolve({ ...o, id: 'ord-cod-001' }));

    await expect(orderController.createOrder(mockReq, orderDto as any)).rejects.toMatchObject({
      status: HttpStatus.SERVICE_UNAVAILABLE,
    });

    expect(orderRepository.delete).toHaveBeenCalledWith('ord-cod-001');
    expect(calls).toContain('/inventory/release-stock');
    expect(calls).toContain('/discounts/vouchers/release');
    // Voucher được claim trước, kho trừ sau (để rollback chỉ cần release-stock)
    expect(calls.indexOf('/discounts/vouchers/claim')).toBeLessThan(calls.indexOf('/inventory/confirm-deduct'));
  });

  it('Voucher: gửi từng món kèm nhóm sản phẩm và thành tiền để tính voucher theo sản phẩm / nhóm', async () => {
    const mockReq = { user: { id: 'usr-vch-1', role: 'CUSTOMER' }, headers: {} };
    const orderDto = {
      branchId: 'br-01',
      items: [{ productId: 'prod-001', quantity: 2 }],
      shippingAddress: '1 Le Loi',
      paymentMethod: 'COD',
      voucherCode: 'DOUONG10',
    };
    mockedAxios.get.mockImplementation((url: string) => {
      if (url.includes('/branches/')) return Promise.resolve({ data: { id: 'br-01' } } as any);
      if (url.includes('/products/'))
        return Promise.resolve({
          data: { id: 'prod-001', name: 'Trà Sữa', base_price: 50000, category: { id: 'cat-drink' } },
        } as any);
      return Promise.reject(new Error('Unknown GET URL'));
    });
    let validateBody: any;
    mockedAxios.post.mockImplementation((url: string, body: any) => {
      if (url.includes('/discounts/vouchers/validate-cart')) {
        validateBody = body;
        return Promise.reject({ response: { data: { message: 'Mã chỉ áp dụng từ 14:00 đến 16:00' } } });
      }
      return Promise.resolve({ data: { success: true } } as any);
    });

    await expect(orderController.createOrder(mockReq, orderDto as any)).rejects.toThrow('14:00 đến 16:00');
    expect(validateBody.items).toEqual([{ productId: 'prod-001', categoryId: 'cat-drink', amount: 100000 }]);
  });

  it('Nhiều voucher: lưu từng mã kèm số tiền giảm, giữ và hoàn đủ các mã; có mã lỗi thì không tạo đơn', async () => {
    const mockReq = { user: { id: 'usr-multi', role: 'CUSTOMER' }, headers: {} };
    const orderDto = {
      branchId: 'br-01',
      items: [{ productId: 'prod-001', quantity: 2 }],
      shippingAddress: '1 Le Loi',
      paymentMethod: 'COD',
      voucherCodes: ['DOUONG10', 'CSM10PCT'],
    };
    mockedAxios.get.mockImplementation((url: string) => {
      if (url.includes('/branches/')) return Promise.resolve({ data: { id: 'br-01' } } as any);
      if (url.includes('/products/'))
        return Promise.resolve({ data: { id: 'prod-001', name: 'Trà Sữa', base_price: 50000 } } as any);
      return Promise.reject(new Error('Unknown GET URL'));
    });
    const applied = [
      { code: 'DOUONG10', kind: 'ITEM', discountAmount: 10000 },
      { code: 'CSM10PCT', kind: 'ORDER', discountAmount: 9000 },
    ];
    let rejected: any[] = [];
    let failStock = false;
    const sent: Record<string, any> = {};
    mockedAxios.post.mockImplementation((url: string, body: any) => {
      const action = url.replace(/^.*\/discounts\/vouchers\/|^.*\/inventory\//, '');
      sent[action] = body;
      if (action === 'validate-cart') return Promise.resolve({ data: { applied, rejected, discountAmount: 19000 } } as any);
      if (action === 'confirm-deduct' && failStock) return Promise.reject(new Error('ECONNREFUSED'));
      return Promise.resolve({ data: { success: true } } as any);
    });
    orderRepository.create = jest.fn((o: any) => o);
    orderRepository.save = jest.fn().mockImplementation((o) => Promise.resolve(o));
    orderRepository.delete = jest.fn().mockResolvedValue({ affected: 1 });

    await orderController.createOrder(mockReq, orderDto as any);
    expect(sent['validate-cart'].codes).toEqual(['DOUONG10', 'CSM10PCT']);
    expect(orderRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ discount_amount: 19000, voucher_code: 'DOUONG10, CSM10PCT', applied_vouchers: applied }),
    );
    expect(sent.claim.codes).toEqual(['DOUONG10', 'CSM10PCT']);
    expect(sent.release).toBeUndefined();

    failStock = true;
    await expect(orderController.createOrder(mockReq, orderDto as any)).rejects.toMatchObject({ status: 503 });
    expect(sent.release.codes).toEqual(['DOUONG10', 'CSM10PCT']);

    rejected = [{ code: 'CSM10PCT', message: 'Mã đã hết lượt' }];
    (orderRepository.save as jest.Mock).mockClear();
    await expect(orderController.createOrder(mockReq, orderDto as any)).rejects.toThrow('Mã đã hết lượt');
    expect(orderRepository.save).not.toHaveBeenCalled();
  });

  it('Giờ Vàng: chỉ phần được cấp suất tính giá sale, phần vượt giới hạn tính giá gốc; lỗi giữ kho -> trả suất', async () => {
    const mockReq = { user: { id: 'usr-fs-1', role: 'CUSTOMER' }, headers: {} };
    const orderDto = {
      branchId: 'br-01',
      items: [{ productId: 'prod-fs', quantity: 5 }],
      shippingAddress: '1 Le Loi',
      paymentMethod: 'COD',
    };
    mockedAxios.get.mockImplementation((url: string) => {
      if (url.includes('/branches/')) return Promise.resolve({ data: { id: 'br-01' } } as any);
      if (url.includes('/products/'))
        return Promise.resolve({ data: { id: 'prod-fs', name: 'Mì ly', base_price: 10000 } } as any);
      return Promise.reject(new Error('Unknown GET URL'));
    });
    const calls: Record<string, any[]> = {};
    let failReserve = false;
    mockedAxios.post.mockImplementation((url: string, body: any) => {
      const key = url.replace(/^https?:\/\/[^/]+/, '');
      (calls[key] = calls[key] || []).push(body);
      if (url.includes('/flash-sales/claim')) {
        // Ca còn 2 suất cho khách này -> 2 món giá sale, 3 món giá gốc
        return Promise.resolve({ data: { allocations: [{ productId: 'prod-fs', saleQuantity: 2, salePrice: 7000 }] } } as any);
      }
      if (url.includes('/inventory/reserve-stock')) {
        return failReserve
          ? Promise.reject({ response: { data: { message: 'Hết hàng' } } })
          : Promise.resolve({ data: { success: true } } as any);
      }
      return Promise.resolve({ data: { success: true } } as any);
    });
    orderRepository.save = jest.fn().mockImplementation((o) => Promise.resolve({ ...o }));

    await orderController.createOrder(mockReq, orderDto as any);
    const saved = orderRepository.save.mock.calls[0][0];
    const lines = saved.items.map((i: any) => [i.price_snapshot, i.quantity]);
    expect(lines).toEqual([
      [7000, 2],
      [10000, 3],
    ]);
    expect(saved.subtotal_amount).toBe(7000 * 2 + 10000 * 3);
    // Kho vẫn giữ đủ 5 món (gộp theo sản phẩm)
    expect(calls['/inventory/reserve-stock'][0].items).toEqual([{ productId: 'prod-fs', quantity: 5 }]);

    failReserve = true;
    await expect(orderController.createOrder(mockReq, orderDto as any)).rejects.toThrow(HttpException);
    expect(calls['/flash-sales/release']?.length).toBe(1);
  });

  describe('Thông tin giao hàng, chống đặt trùng và đối soát kho', () => {
    const mockReq = { user: { id: 'usr-dl-1', role: 'CUSTOMER' }, headers: { 'idempotency-key': 'dat-hang-0001' } };
    const orderDto = {
      branchId: 'br-01',
      items: [{ productId: 'prod-001', quantity: 1 }],
      recipientName: 'Nguyễn Văn A',
      recipientPhone: '0901234567',
      shippingAddress: '99 Võ Văn Ngân, Thủ Đức',
      note: 'Gọi trước khi giao',
      paymentMethod: 'COD',
    };

    beforeEach(() => {
      mockedAxios.get.mockImplementation((url: string) =>
        url.includes('/branches/')
          ? Promise.resolve({ data: { id: 'br-01' } } as any)
          : Promise.resolve({ data: { id: 'prod-001', name: 'Trà', base_price: 10000 } } as any),
      );
      mockedAxios.post.mockResolvedValue({ data: { success: true } } as any);
      orderRepository.save = jest.fn().mockImplementation((o) => Promise.resolve({ ...o }));
      orderRepository.find = jest.fn();
      orderRepository.findOne.mockResolvedValue(null);
    });

    it('Lưu đủ người nhận, số điện thoại, địa chỉ và ghi chú vào đơn', async () => {
      await orderController.createOrder(mockReq, orderDto as any);
      expect(orderRepository.save.mock.calls[0][0]).toEqual(
        expect.objectContaining({
          recipient_name: 'Nguyễn Văn A',
          recipient_phone: '0901234567',
          shipping_address: '99 Võ Văn Ngân, Thủ Đức',
          note: 'Gọi trước khi giao',
          idempotency_key: 'dat-hang-0001',
        }),
      );
    });

    it('Gửi lại cùng Idempotency-Key -> trả đơn cũ, không giữ hàng lần hai', async () => {
      orderRepository.findOne.mockResolvedValue({ id: 'ord-cu', status: 'CONFIRMED', payment_method: 'COD' });
      const res = await orderController.createOrder(mockReq, orderDto as any);
      expect(res.orderId).toBe('ord-cu');
      expect(mockedAxios.post).not.toHaveBeenCalled();
      expect(orderRepository.save).not.toHaveBeenCalled();
    });

    it('Hai request cùng khoá chạy song song: bên lưu sau nhả hàng rồi trả về đơn của bên lưu trước', async () => {
      orderRepository.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'ord-truoc', status: 'CONFIRMED', payment_method: 'COD' });
      orderRepository.save.mockRejectedValueOnce(Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' }));
      const res = await orderController.createOrder(mockReq, orderDto as any);
      expect(res.orderId).toBe('ord-truoc');
      expect(mockedAxios.post.mock.calls.some(([url]) => String(url).includes('/inventory/release-stock'))).toBe(true);
    });

    it('Giữ hàng quá thời gian phản hồi -> vẫn gọi release-stock phòng khi kho đã giữ', async () => {
      const urls: string[] = [];
      mockedAxios.post.mockImplementation((url: string) => {
        urls.push(url);
        return url.includes('reserve-stock')
          ? Promise.reject(new Error('timeout'))
          : Promise.resolve({ data: { success: true } } as any);
      });
      await expect(orderController.createOrder(mockReq, orderDto as any)).rejects.toThrow(HttpException);
      expect(urls.some((u) => u.includes('/inventory/release-stock'))).toBe(true);
    });

    it('Đối soát: nhả hàng khi không có đơn hoặc đơn đã huỷ, trừ kho khi đơn đã xác nhận, bỏ qua đơn PENDING', async () => {
      const item = { branchId: 'br-01', items: [{ productId: 'prod-001', quantity: 1 }] };
      mockedAxios.get.mockResolvedValue({
        data: ['mat', 'huy', 'xacnhan', 'cho'].map((referenceId) => ({ referenceId, ...item })),
      } as any);
      orderRepository.find.mockResolvedValue([
        { id: 'huy', status: 'CANCELLED' },
        { id: 'xacnhan', status: 'CONFIRMED' },
        { id: 'cho', status: 'PENDING' },
      ]);
      await expect(orderController.reconcileReservations()).resolves.toEqual({
        released: ['mat', 'huy'],
        deducted: ['xacnhan'],
      });
      expect(mockedAxios.post).toHaveBeenCalledTimes(3);
    });
  });
});

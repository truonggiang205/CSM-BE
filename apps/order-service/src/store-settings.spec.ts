import { HttpException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import axios from 'axios';
import { ValidationPipe } from '@nestjs/common';
import { StoreSetting } from './entities/store-setting.entity';
import {
  StoreSettingsService,
  computeShippingFee,
  defaultStoreSettings,
  isPaymentMethodEnabled,
} from './settings/store-settings.service';
import { StoreSettingsController } from './settings/store-settings.controller';
import { UpdateStoreSettingsDto } from './settings/store-settings.dto';
import { OrderController } from './order.controller';
import { Order } from './entities/order.entity';
import { OrderItem } from './entities/order-item.entity';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

const validDto = (): UpdateStoreSettingsDto => ({
  storeName: 'CSM Demo',
  hotline: '1900 1234',
  supportEmail: 'hotro@csm.vn',
  headquarters: '1 Võ Văn Ngân, Thủ Đức',
  openingHours: '6:00 - 23:00',
  baseShippingFee: 20000,
  freeShippingThreshold: 200000,
  paymentTimeoutMinutes: 10,
  enableCod: true,
  enableMomo: false,
  enableZalopay: true,
});

describe('Cài đặt cửa hàng (store_settings)', () => {
  let service: StoreSettingsService;
  let controller: StoreSettingsController;
  let repo: any;
  let stored: any;

  beforeEach(async () => {
    stored = null;
    repo = {
      findOne: jest.fn().mockImplementation(() => Promise.resolve(stored)),
      create: jest.fn().mockImplementation((o) => o),
      save: jest.fn().mockImplementation((o) => {
        stored = { ...o, updated_at: new Date('2026-11-30T03:00:00Z') };
        return Promise.resolve(stored);
      }),
    };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [StoreSettingsController],
      providers: [
        StoreSettingsService,
        { provide: getRepositoryToken(StoreSetting), useValue: repo },
        { provide: JwtService, useValue: { verify: jest.fn() } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();
    service = module.get(StoreSettingsService);
    controller = module.get(StoreSettingsController);
  });

  it('Chưa lưu lần nào -> trả giá trị mặc định (15.000đ, freeship từ 150.000đ)', async () => {
    const s = await controller.get();
    expect(s).toMatchObject({ baseShippingFee: 15000, freeShippingThreshold: 150000, enableCod: true });
  });

  it('ADMIN lưu cấu hình -> đọc lại đúng giá trị mới', async () => {
    const saved = await controller.update(validDto(), { user: { role: 'ADMIN', email: 'admin@csm.vn' } });
    expect(saved).toMatchObject({ baseShippingFee: 20000, enableMomo: false, paymentTimeoutMinutes: 10 });
    expect(repo.save.mock.calls[0][0]).toMatchObject({ id: 'default', updated_by: 'admin@csm.vn' });
    expect(await controller.get()).toMatchObject({ storeName: 'CSM Demo', freeShippingThreshold: 200000 });
  });

  it.each(['BRANCH_MANAGER', 'STAFF', 'CUSTOMER'])('%s không được đổi cài đặt -> 403', async (role) => {
    await expect(controller.update(validDto(), { user: { role } })).rejects.toMatchObject({ status: 403 });
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('Tắt hết phương thức thanh toán -> 400', async () => {
    const dto = { ...validDto(), enableCod: false, enableMomo: false, enableZalopay: false };
    await expect(service.update(dto, 'admin')).rejects.toBeInstanceOf(HttpException);
  });

  it('DTO chặn phí âm, email sai, thời gian chờ < 5 phút', async () => {
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
    const bad = { ...validDto(), baseShippingFee: -1, supportEmail: 'abc', paymentTimeoutMinutes: 1 };
    await expect(
      pipe.transform(bad, { type: 'body', metatype: UpdateStoreSettingsDto }),
    ).rejects.toMatchObject({ response: { message: expect.arrayContaining(['Phí ship không được âm', 'Email hỗ trợ không hợp lệ', 'Thời gian chờ thanh toán tối thiểu 5 phút']) } });
  });

  it('computeShippingFee / isPaymentMethodEnabled', () => {
    const s = { ...defaultStoreSettings(), ...validDto() };
    expect(computeShippingFee(199999, s)).toBe(20000);
    expect(computeShippingFee(200000, s)).toBe(0);
    expect(isPaymentMethodEnabled('momo', s)).toBe(false);
    expect(isPaymentMethodEnabled(undefined, s)).toBe(true); // mặc định COD
    expect(isPaymentMethodEnabled('BITCOIN', s)).toBe(false);
    expect(isPaymentMethodEnabled('ATM', defaultStoreSettings())).toBe(false); // đã bỏ, thẻ trả trên trang MoMo
  });
});

describe('Đặt hàng dùng cấu hình cửa hàng', () => {
  it('Phương thức thanh toán đang tắt -> chặn đặt hàng trước khi giữ kho', async () => {
    const settings = { get: jest.fn().mockResolvedValue({ ...defaultStoreSettings(), enableMomo: false }) };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [OrderController],
      providers: [
        { provide: getRepositoryToken(Order), useValue: {} },
        { provide: getRepositoryToken(OrderItem), useValue: {} },
        { provide: StoreSettingsService, useValue: settings },
        { provide: JwtService, useValue: { verify: jest.fn() } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();
    const orderController = module.get(OrderController);
    mockedAxios.get.mockClear();
    mockedAxios.post.mockClear();

    await expect(
      orderController.createOrder(
        { user: { id: 'u1', role: 'CUSTOMER' }, headers: {} },
        { branchId: 'br-01', items: [{ productId: 'p1', quantity: 1 }], paymentMethod: 'MOMO' } as any,
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(mockedAxios.post).not.toHaveBeenCalled();
  });
});

import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { HttpStatus } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { OrderController } from './order.controller';
import { Order, OrderStatus } from './entities/order.entity';
import { OrderItem } from './entities/order-item.entity';
import { resolveProofPath } from './utils/proof-storage';

// Ảnh PNG 1x1 hợp lệ (đúng magic bytes)
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
const img = (name = 'pack.png', buffer = PNG, mimetype = 'image/png') =>
  ({ originalname: name, mimetype, size: buffer.length, buffer }) as Express.Multer.File;

describe('Ảnh minh chứng đóng gói / giao hàng (POST /orders/:id/proof)', () => {
  let controller: OrderController;
  let currentOrder: any;
  let uploadDir: string;

  beforeEach(async () => {
    uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'csm-proof-'));
    process.env.UPLOAD_DIR = uploadDir;
    currentOrder = { id: 'o-1', branch_id: 'br-01', status: OrderStatus.PAID, items: [] };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [OrderController],
      providers: [
        {
          provide: getRepositoryToken(Order),
          useValue: {
            findOne: jest.fn().mockImplementation(() => Promise.resolve({ ...currentOrder })),
            update: jest.fn().mockImplementation((where, changes) => {
              if (where.status !== currentOrder.status) return Promise.resolve({ affected: 0 });
              currentOrder = { ...currentOrder, ...changes };
              return Promise.resolve({ affected: 1 });
            }),
          },
        },
        { provide: getRepositoryToken(OrderItem), useValue: {} },
        { provide: JwtService, useValue: { verify: jest.fn() } },
      ],
    }).compile();
    controller = module.get(OrderController);
  });

  afterEach(() => {
    fs.rmSync(uploadDir, { recursive: true, force: true });
    delete process.env.UPLOAD_DIR;
  });

  const staff = { user: { id: 's-1', role: 'STAFF', branch_id: 'br-01' }, headers: {} };

  it('Nhân viên đúng chi nhánh tải ảnh đóng gói khi đơn PAID -> lưu file proof-* và URL vào đơn', async () => {
    const saved = await controller.uploadDeliveryProof('o-1', 'PACKING', [img(), img('b.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]), 'image/jpeg')], staff);
    expect(saved.packing_proof_urls).toHaveLength(2);
    for (const url of saved.packing_proof_urls!) {
      expect(url).toMatch(/^\/uploads\/proof-[0-9a-f-]+\.(png|jpg)$/);
      const filePath = resolveProofPath(path.basename(url));
      expect(filePath && fs.existsSync(filePath)).toBeTruthy();
    }
  });

  it('Đơn COD đã xác nhận được tải ảnh đóng gói, đơn online chưa thanh toán thì không', async () => {
    currentOrder.status = OrderStatus.CONFIRMED;
    currentOrder.payment_method = 'MOMO';
    await expect(controller.uploadDeliveryProof('o-1', 'PACKING', [img()], staff)).rejects.toMatchObject({
      status: HttpStatus.BAD_REQUEST,
    });
    currentOrder.payment_method = 'COD';
    const saved = await controller.uploadDeliveryProof('o-1', 'PACKING', [img()], staff);
    expect(saved.packing_proof_urls).toHaveLength(1);
  });

  it('Ảnh giao hàng chỉ nhận khi đơn đang giao', async () => {
    await expect(controller.uploadDeliveryProof('o-1', 'DELIVERY', [img()], staff)).rejects.toMatchObject({
      status: HttpStatus.BAD_REQUEST,
    });
    currentOrder.status = OrderStatus.DELIVERING;
    const saved = await controller.uploadDeliveryProof('o-1', 'delivery', [img()], staff);
    expect(saved.delivery_proof_urls).toHaveLength(1);
  });

  it('Nhân viên chi nhánh khác / khách hàng -> 403', async () => {
    const other = { user: { id: 's-2', role: 'STAFF', branch_id: 'br-02' }, headers: {} };
    await expect(controller.uploadDeliveryProof('o-1', 'PACKING', [img()], other)).rejects.toMatchObject({
      status: HttpStatus.FORBIDDEN,
    });
    const customer = { user: { id: 'c-1', role: 'CUSTOMER' }, headers: {} };
    await expect(controller.uploadDeliveryProof('o-1', 'PACKING', [img()], customer)).rejects.toMatchObject({
      status: HttpStatus.FORBIDDEN,
    });
  });

  it('Không có ảnh, file giả đuôi ảnh hoặc stage lạ -> 400, không ghi file nào', async () => {
    await expect(controller.uploadDeliveryProof('o-1', 'PACKING', [], staff)).rejects.toBeTruthy();
    await expect(
      controller.uploadDeliveryProof('o-1', 'PACKING', [img(), img('x.png', Buffer.from('not an image at all'))], staff),
    ).rejects.toBeTruthy();
    await expect(controller.uploadDeliveryProof('o-1', 'OTHER', [img()], staff)).rejects.toMatchObject({
      status: HttpStatus.BAD_REQUEST,
    });
    expect(fs.readdirSync(uploadDir)).toHaveLength(0);
  });

  it('resolveProofPath chặn path traversal và tên không phải proof-*', () => {
    expect(resolveProofPath('../etc/passwd')).toBeNull();
    expect(resolveProofPath('avatar-x.png')).toBeNull();
    expect(resolveProofPath('proof-../../x')).toBeNull();
  });
});

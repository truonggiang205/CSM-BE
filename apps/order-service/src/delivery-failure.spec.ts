import axios from 'axios';
import { HttpStatus } from '@nestjs/common';
import { validate } from 'class-validator';
import { DeliveryFailureDto, DeliveryFailureReason } from './dto/delivery-failure.dto';
import { Order, OrderStatus } from './entities/order.entity';
import { OrderController } from './order.controller';

const staff = { user: { id: 's-1', email: 'staff.q1@csm.vn', role: 'STAFF', branch_id: 'br-01' }, headers: {} };

function setup(order: Partial<Order>, transitioned = true) {
  const current = { id: 'o-1', branch_id: 'br-01', user_id: 'c-1', status: OrderStatus.DELIVERING, items: [], ...order };
  const events = {
    transitionOrder: jest.fn().mockResolvedValue(transitioned),
    listActivities: jest.fn().mockResolvedValue([]),
  };
  const repository = { findOne: jest.fn().mockImplementation(() => Promise.resolve({ ...current })) };
  const controller = new OrderController(repository as any, {} as any, undefined, undefined, events as any);
  return { controller, events };
}

describe('Giao không thành công (POST /orders/:id/delivery-failure)', () => {
  it('đơn COD quay về CONFIRMED, bỏ ảnh cũ; ghi chú của nhân viên chỉ nằm trong lịch sử', async () => {
    const { controller, events } = setup({ payment_method: 'COD', packing_proof_urls: ['/uploads/proof-1.jpg'], delivery_failed_count: 1 });
    const saved = await controller.reportDeliveryFailure('o-1', { reason: DeliveryFailureReason.UNREACHABLE, note: ' gọi 3 lần ' }, staff);

    expect(saved).toMatchObject({
      status: OrderStatus.CONFIRMED,
      delivering_at: null,
      packing_proof_urls: null,
      delivery_failed_count: 2,
      delivery_failure_reason: 'Không liên lạc được với khách',
    });
    expect(events.transitionOrder.mock.calls[0][3]).toMatchObject({
      action: 'DELIVERY_FAILED',
      actor_id: 's-1',
      actor_email: 'staff.q1@csm.vn',
      actor_role: 'STAFF',
      reason: 'Không liên lạc được với khách: gọi 3 lần',
    });
  });

  it('đơn online đã trả tiền quay về PAID', async () => {
    const { controller } = setup({ payment_method: 'MOMO' });
    const saved = await controller.reportDeliveryFailure('o-1', { reason: DeliveryFailureReason.REFUSED }, staff);
    expect(saved.status).toBe(OrderStatus.PAID);
  });

  it('chọn "Lý do khác" phải ghi rõ, lý do lạ bị từ chối', async () => {
    const { controller, events } = setup({});
    await expect(
      controller.reportDeliveryFailure('o-1', { reason: DeliveryFailureReason.OTHER, note: '  ' }, staff),
    ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
    expect(events.transitionOrder).not.toHaveBeenCalled();
    expect(await validate(Object.assign(new DeliveryFailureDto(), { reason: 'ABC' }))).toHaveLength(1);
  });

  it('chỉ nhận khi đơn đang giao; đơn vừa bị người khác đổi thì báo 409', async () => {
    const body = { reason: DeliveryFailureReason.REFUSED };
    await expect(setup({ status: OrderStatus.SHIPPED }).controller.reportDeliveryFailure('o-1', body, staff)).rejects.toMatchObject({
      status: HttpStatus.BAD_REQUEST,
    });
    await expect(setup({}, false).controller.reportDeliveryFailure('o-1', body, staff)).rejects.toMatchObject({
      status: HttpStatus.CONFLICT,
    });
  });

  it('khách và nhân viên chi nhánh khác không được báo', async () => {
    const { controller } = setup({});
    for (const user of [{ id: 'c-1', role: 'CUSTOMER' }, { id: 's-2', role: 'STAFF', branch_id: 'br-02' }]) {
      await expect(
        controller.reportDeliveryFailure('o-1', { reason: DeliveryFailureReason.REFUSED }, { user, headers: {} }),
      ).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
    }
  });
});

describe('Lịch sử xử lý đơn (GET /orders/:id/activities)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('khách không xem được, kể cả đơn của mình', async () => {
    const { controller } = setup({});
    await expect(
      controller.getOrderActivities('o-1', { user: { id: 'c-1', role: 'CUSTOMER' }, headers: {} }),
    ).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
  });

  it('kèm tên người làm; auth-service không trả lời thì vẫn trả lịch sử', async () => {
    const { controller, events } = setup({});
    events.listActivities.mockResolvedValue([
      { id: 'a-1', actor_id: 's-1', actor_email: 'staff.q1@csm.vn' },
      { id: 'a-2', actor_id: 's-9', actor_email: 'staff.q9@csm.vn' },
      { id: 'a-3', actor_id: null, actor_role: 'SYSTEM' },
    ]);
    jest.spyOn(axios, 'get').mockImplementation((url: string) =>
      url.includes('s-1/') ? Promise.resolve({ data: { fullName: 'Võ Ngọc Hân' } }) : Promise.reject(new Error('ECONNREFUSED')),
    );
    const rows = await controller.getOrderActivities('o-1', staff);
    expect(rows.map((r) => r.actor_name)).toEqual(['Võ Ngọc Hân', null, null]);
  });
});

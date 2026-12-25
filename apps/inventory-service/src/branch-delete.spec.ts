import axios from 'axios';
import { BranchController } from './branch.controller';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('Xoá chi nhánh', () => {
  const branches = { findOne: jest.fn(), save: jest.fn(async (b) => b) };
  const controller = new BranchController(branches as any, { find: jest.fn(async () => []) } as any);

  beforeEach(() => {
    jest.clearAllMocks();
    branches.findOne.mockResolvedValue({ id: 'br-01', name: 'CSM Thủ Đức', is_active: true });
  });

  it('còn đơn chưa giao xong -> 409', async () => {
    mockedAxios.get.mockResolvedValue({ data: { count: 2 } });
    await expect(controller.deleteBranch('br-01')).rejects.toMatchObject({ status: 409 });
    expect(branches.save).not.toHaveBeenCalled();
  });

  it('không hỏi được order-service -> 503, giữ nguyên chi nhánh', async () => {
    mockedAxios.get.mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(controller.deleteBranch('br-01')).rejects.toMatchObject({ status: 503 });
    expect(branches.save).not.toHaveBeenCalled();
  });

  it('hết đơn và hết hàng -> đóng chi nhánh', async () => {
    mockedAxios.get.mockResolvedValue({ data: { count: 0 } });
    await expect(controller.deleteBranch('br-01')).resolves.toMatchObject({ success: true });
    expect(branches.save).toHaveBeenCalledWith(expect.objectContaining({ is_active: false }));
  });
});

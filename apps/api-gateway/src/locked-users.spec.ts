import axios from 'axios';
import { LockedUsersService } from './locked-users.service';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('Gateway chặn token của tài khoản bị khoá', () => {
  it('cập nhật theo auth-service và giữ danh sách cũ khi auth-service lỗi', async () => {
    const service = new LockedUsersService();
    expect(service.isLocked('u1')).toBe(false);

    mockedAxios.get.mockResolvedValueOnce({ data: ['u1'] });
    await service.refresh();
    expect(service.isLocked('u1')).toBe(true);
    expect(service.isLocked('u2')).toBe(false);
    expect(service.isLocked(undefined)).toBe(false);

    mockedAxios.get.mockRejectedValueOnce(new Error('down'));
    await service.refresh();
    expect(service.isLocked('u1')).toBe(true);

    mockedAxios.get.mockResolvedValueOnce({ data: [] });
    await service.refresh();
    expect(service.isLocked('u1')).toBe(false);
  });
});

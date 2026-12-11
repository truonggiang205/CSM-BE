import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';

/**
 * Kiểm tra chi nhánh có tồn tại và đang hoạt động không (dữ liệu chi nhánh nằm ở inventory-service).
 * Dùng khi gán nhân viên / quản lý vào một chi nhánh.
 */
export async function assertBranchActive(branchId: string): Promise<void> {
  const base = (process.env.INVENTORY_SERVICE_URL || 'http://localhost:3003').replace(/\/+$/, '');
  let res: Response;
  try {
    res = await fetch(`${base}/branches/${encodeURIComponent(branchId)}`, { signal: AbortSignal.timeout(3000) });
  } catch {
    throw new ServiceUnavailableException('Không kiểm tra được chi nhánh (dịch vụ kho đang bận), vui lòng thử lại');
  }
  if (res.status === 404) {
    throw new BadRequestException(`Chi nhánh "${branchId}" không tồn tại`);
  }
  if (!res.ok) {
    throw new ServiceUnavailableException('Không kiểm tra được chi nhánh, vui lòng thử lại');
  }
  const data: any = await res.json().catch(() => null);
  if (!data || data.is_active === false) {
    throw new BadRequestException(`Chi nhánh "${branchId}" đã ngừng hoạt động`);
  }
}

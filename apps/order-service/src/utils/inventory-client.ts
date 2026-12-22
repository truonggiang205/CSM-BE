import axios from 'axios';

export interface InventoryItem {
  productId: string;
  quantity: number;
}

export interface OpenReservation {
  referenceId: string;
  branchId: string;
  items: InventoryItem[];
}

const inventoryUrl = () => process.env.INVENTORY_SERVICE_URL || 'http://localhost:3003';
const internalOptions = () => ({
  headers: { 'x-internal-secret': process.env.INTERNAL_SECRET || '' },
  timeout: 5000,
});

type StockAction = 'reserve-stock' | 'confirm-deduct' | 'release-stock' | 'return-stock';

/** Gọi API kho nội bộ. Mọi bước đều idempotent theo mã đơn (referenceId) nên gọi lại an toàn. */
export function callInventory(action: StockAction, branchId: string, orderId: string, items: InventoryItem[]) {
  return axios.post(
    `${inventoryUrl()}/inventory/${action}`,
    { branchId: String(branchId), referenceId: orderId, items },
    internalOptions(),
  );
}

export async function fetchOpenReservations(olderThanMinutes: number): Promise<OpenReservation[]> {
  const res = await axios.get(`${inventoryUrl()}/inventory/open-reservations`, {
    ...internalOptions(),
    params: { olderThanMinutes },
  });
  return Array.isArray(res.data) ? res.data : [];
}

/**
 * Bù trừ kho cho một đơn: nhả hàng đang giữ; nếu kho báo đơn đã bị trừ (409, vd. lệnh trừ kho chạy xong
 * nhưng phản hồi bị quá thời gian) thì hoàn hàng về kho.
 */
export async function undoStock(branchId: string, orderId: string, items: InventoryItem[]) {
  try {
    await callInventory('release-stock', branchId, orderId, items);
  } catch (err: any) {
    if (err?.response?.status !== 409) throw err;
    await callInventory('return-stock', branchId, orderId, items);
  }
}

/** Thử lại vài lần cho các bước không thể quay lui (đơn đã huỷ xong); chỉ dùng cho lệnh idempotent */
export async function withRetry<T>(fn: () => Promise<T>, attempts = 3, delayMs = 300): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= attempts) throw err;
      await new Promise((resolve) => setTimeout(resolve, delayMs * i));
    }
  }
}

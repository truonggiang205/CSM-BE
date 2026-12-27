/** HHmmss + 3 số mili giây theo giờ Việt Nam (GMT+7) */
function timeSuffix(date: Date): string {
  const d = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const p = (n: number, width = 2) => String(n).padStart(width, '0');
  return p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds()) + p(d.getUTCMilliseconds(), 3);
}

/**
 * Mã giao dịch gửi cổng thanh toán phải duy nhất, nên mỗi lần thanh toán (kể cả thanh toán lại)
 * gắn thêm hậu tố thời gian: <orderId>-<HHmmss + 3 số ms>.
 */
export function buildTxnRef(orderId: string, now: Date = new Date()): string {
  return `${orderId}-${timeSuffix(now)}`;
}

/** Lấy lại orderId từ mã giao dịch (bỏ hậu tố sau dấu '-' cuối cùng). */
export function parseOrderIdFromTxnRef(txnRef: string | undefined): string | null {
  if (!txnRef) return null;
  const idx = txnRef.lastIndexOf('-');
  if (idx <= 0) return null;
  return txnRef.slice(0, idx);
}

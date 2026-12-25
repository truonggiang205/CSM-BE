/**
 * Mẫu email cập nhật đơn hàng. Cùng phong cách với email OTP của auth-service (bố cục <table>, style inline
 * để Gmail / Outlook hiển thị đúng). Email chứa đủ thông tin đơn nên khách không cần mở website.
 */

/** Thông tin liên hệ ở chân email, lấy từ trang Cài đặt của Admin */
export interface StoreContact {
  storeName: string;
  hotline: string;
  supportEmail: string;
  headquarters: string;
  openingHours: string;
}

/** Phần dữ liệu đơn hàng (GET /orders/:id của order-service) mà email cần */
export interface OrderDetail {
  id: string;
  status: string;
  payment_method?: string | null;
  total_amount: number | string;
  subtotal_amount?: number | string | null;
  discount_amount?: number | string | null;
  voucher_code?: string | null;
  recipient_name?: string | null;
  recipient_phone?: string | null;
  shipping_address?: string | null;
  created_at?: string | null;
  paid_at?: string | null;
  items?: Array<{
    product_name_snapshot: string;
    price_snapshot: number | string;
    quantity: number;
    combo_items_snapshot?: Array<{ productName: string; quantity: number }> | null;
  }>;
}

export interface OrderEmailInput {
  /** Loại, tiêu đề, nội dung lấy nguyên từ thông báo trên web nên hai kênh luôn khớp nhau */
  type: string;
  title: string;
  message: string;
  order: OrderDetail;
  recipientName?: string | null;
  recipientEmail: string;
  store: StoreContact;
  websiteUrl?: string | null;
}

export interface EmailContent {
  subject: string;
  html: string;
  text: string;
}

const COLOR = {
  primary: '#4E9F76',
  primaryDark: '#387B5B',
  mint: '#EAF5EF',
  text: '#1F2D27',
  muted: '#4A5B53',
  subtle: '#6B7B73',
  border: '#DCEBE2',
  danger: '#B4483C',
  dangerSoft: '#FCEEEC',
};

const FONT = "'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

const ICON: Record<string, string> = {
  ORDER_CREATED: '&#128722;', // 🛒
  ORDER_CONFIRMED: '&#9989;', // ✅
  ORDER_PAID: '&#128179;', // 💳
  ORDER_DELIVERING: '&#128666;', // 🚚
  ORDER_SHIPPED: '&#127881;', // 🎉
  ORDER_CANCELLED: '&#10060;', // ❌
  ORDER_DELIVERY_FAILED: '&#128222;', // 📞
};

const PAYMENT_METHOD_LABEL: Record<string, string> = {
  COD: 'Tiền mặt khi nhận hàng (COD)',
  MOMO: 'Ví MoMo',
  ZALOPAY: 'Ví ZaloPay',
  ATM: 'Thẻ ATM / VNPay',
};

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeUrl(url?: string | null): string | null {
  const trimmed = (url || '').trim().replace(/\/+$/, '');
  return /^https?:\/\/[^\s"'<>]+$/i.test(trimmed) ? trimmed : null;
}

function money(value: unknown): string {
  return `${new Intl.NumberFormat('vi-VN').format(Math.round(Number(value) || 0))}đ`;
}

function dateTime(value?: string | null): string | null {
  const date = value ? new Date(value) : null;
  if (!date || !Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/**
 * Tình trạng thanh toán tại bước mà email thông báo. Đơn huỷ không ghi, vì phần hoàn tiền đã nằm trong nội dung.
 * Đơn COD coi là đã trả khi có paid_at hoặc đã giao xong, nên đúng dù thu tiền trước hay sau khi giao.
 */
export function paymentStateLabel(type: string, order: OrderDetail): string | null {
  if (type === 'ORDER_CANCELLED') return null;
  if (type === 'ORDER_PAID' || type === 'ORDER_SHIPPED') return 'Đã thanh toán';
  if (Number(order.total_amount) === 0) return 'Không cần thanh toán (0đ)';
  const isCod = (order.payment_method || 'COD').toUpperCase() === 'COD';
  if (isCod) return (type === 'ORDER_DELIVERING' || type === 'ORDER_DELIVERY_FAILED') && order.paid_at ? 'Đã thanh toán' : 'Chưa thu, trả khi nhận hàng';
  return type === 'ORDER_CREATED' ? 'Chờ thanh toán' : 'Đã thanh toán';
}

export function buildOrderEmail(input: OrderEmailInput): EmailContent {
  const { order, store } = input;
  const code = `#${String(order.id).slice(0, 8).toUpperCase()}`;
  const subject = `[CSM Store] ${input.title} - Đơn ${code}`;
  const name = input.recipientName?.trim();
  const greeting = name ? `Xin chào ${name},` : 'Xin chào bạn,';
  const website = safeUrl(input.websiteUrl);
  const orderUrl = website ? `${website}/orders/${encodeURIComponent(order.id)}` : null;
  const cancelled = input.type === 'ORDER_CANCELLED';
  const accent = cancelled ? COLOR.danger : COLOR.primary;

  const items = (order.items || []).map((item) => ({
    name: item.product_name_snapshot,
    quantity: Number(item.quantity) || 0,
    amount: money(Number(item.price_snapshot) * Number(item.quantity)),
    combo: (item.combo_items_snapshot || []).map((c) => `${c.quantity} x ${c.productName}`).join(', '),
  }));

  const total = Number(order.total_amount) || 0;
  const subtotal = Number(order.subtotal_amount) || 0;
  const discount = Number(order.discount_amount) || 0;
  // Đơn không lưu riêng phí giao hàng: tổng = tạm tính + phí giao - giảm giá
  const shippingFee = subtotal > 0 ? total - subtotal + discount : 0;
  const totals: Array<[string, string]> = [];
  if (subtotal > 0) totals.push(['Tạm tính', money(subtotal)]);
  if (shippingFee > 0) totals.push(['Phí giao hàng', money(shippingFee)]);
  if (discount > 0) totals.push([order.voucher_code ? `Giảm giá (${order.voucher_code})` : 'Giảm giá', `-${money(discount)}`]);

  const method = (order.payment_method || 'COD').toUpperCase();
  const info: Array<[string, string]> = [];
  const add = (label: string, value?: string | null) => value && info.push([label, value]);
  add('Mã đơn', code);
  add('Đặt lúc', dateTime(order.created_at));
  add('Thanh toán', PAYMENT_METHOD_LABEL[method] || method);
  add('Tình trạng', paymentStateLabel(input.type, order));
  add('Người nhận', [order.recipient_name, order.recipient_phone].filter(Boolean).join(' - '));
  add('Giao tới', order.shipping_address);

  const cell = `font-family:${FONT};font-size:14px;line-height:21px;`;
  const itemRows = items
    .map(
      (i) => `<tr>
        <td valign="top" style="padding:10px 0;border-bottom:1px solid ${COLOR.border};${cell}color:${COLOR.text};">${escapeHtml(i.name)} <span style="color:${COLOR.subtle};">x ${i.quantity}</span>${i.combo ? `<br><span style="font-size:12px;color:${COLOR.subtle};">${escapeHtml(i.combo)}</span>` : ''}</td>
        <td valign="top" align="right" style="padding:10px 0 10px 12px;border-bottom:1px solid ${COLOR.border};${cell}color:${COLOR.text};white-space:nowrap;">${i.amount}</td>
      </tr>`,
    )
    .join('');
  const totalRows = totals
    .map(
      ([label, value]) => `<tr>
        <td style="padding:6px 0 0 0;${cell}color:${COLOR.muted};">${escapeHtml(label)}</td>
        <td align="right" style="padding:6px 0 0 12px;${cell}color:${COLOR.muted};white-space:nowrap;">${value}</td>
      </tr>`,
    )
    .join('');
  const infoRows = info
    .map(
      ([label, value]) => `<tr>
        <td valign="top" width="100" style="width:100px;padding:4px 12px 4px 0;${cell}color:${COLOR.subtle};">${label}</td>
        <td valign="top" style="padding:4px 0;${cell}color:${COLOR.text};font-weight:600;">${escapeHtml(value)}</td>
      </tr>`,
    )
    .join('');
  const button = orderUrl
    ? `<tr><td align="center" class="px" style="padding:24px 40px 0 40px;">
        <table role="presentation" border="0" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="${COLOR.primaryDark}" style="border-radius:999px;">
          <a href="${orderUrl}" target="_blank" style="display:inline-block;padding:12px 28px;font-family:${FONT};font-size:14px;font-weight:700;color:#FFFFFF;text-decoration:none;">Xem đơn hàng</a>
        </td></tr></table>
      </td></tr>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(subject)}</title>
<style>
  body { margin:0 !important; padding:0 !important; }
  @media only screen and (max-width:620px) {
    .container { width:100% !important; }
    .px { padding-left:20px !important; padding-right:20px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background-color:${COLOR.mint};">
<div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:${COLOR.mint};opacity:0;">${escapeHtml(input.message)}</div>
<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" bgcolor="${COLOR.mint}">
<tr><td align="center" style="padding:28px 12px;">
<table role="presentation" class="container" width="600" border="0" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;">
  <tr><td align="center" style="padding:0 0 18px 0;font-family:${FONT};font-size:22px;font-weight:800;color:${COLOR.text};">&#127978; CSM <span style="color:${COLOR.primary};">Store</span></td></tr>
  <tr><td bgcolor="#FFFFFF" style="background-color:#FFFFFF;border:1px solid ${COLOR.border};border-radius:20px;overflow:hidden;">
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0">
      <tr><td height="6" bgcolor="${accent}" style="height:6px;font-size:0;line-height:0;border-radius:20px 20px 0 0;">&nbsp;</td></tr>
      <tr><td align="center" class="px" style="padding:28px 40px 0 40px;font-size:36px;line-height:44px;">${ICON[input.type] || '&#128230;'}</td></tr>
      <tr><td align="center" class="px" style="padding:8px 40px 0 40px;font-family:${FONT};font-size:24px;line-height:32px;font-weight:800;color:${COLOR.text};">${escapeHtml(input.title)}</td></tr>
      <tr><td class="px" style="padding:20px 40px 0 40px;font-family:${FONT};font-size:15px;line-height:24px;color:${COLOR.text};">
        <p style="margin:0 0 10px 0;font-weight:600;">${escapeHtml(greeting)}</p>
        <p style="margin:0;padding:12px 16px;background-color:${cancelled ? COLOR.dangerSoft : COLOR.mint};border-radius:12px;">${escapeHtml(input.message)}</p>
      </td></tr>
      <tr><td class="px" style="padding:20px 40px 0 40px;"><table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0">${infoRows}</table></td></tr>
      <tr><td class="px" style="padding:16px 40px 0 40px;">
        <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="border-top:1px solid ${COLOR.border};">
          ${itemRows}
          ${totalRows}
          <tr>
            <td style="padding:10px 0 0 0;font-family:${FONT};font-size:16px;font-weight:800;color:${COLOR.text};">Tổng cộng</td>
            <td align="right" style="padding:10px 0 0 12px;font-family:${FONT};font-size:18px;font-weight:800;color:${COLOR.primaryDark};white-space:nowrap;">${money(total)}</td>
          </tr>
        </table>
      </td></tr>
      ${button}
      <tr><td class="px" style="padding:24px 40px 30px 40px;font-family:${FONT};font-size:13px;line-height:20px;color:${COLOR.muted};">
        Cần hỗ trợ về đơn này, bạn gọi <a href="tel:${escapeHtml(store.hotline.replace(/[^0-9+]/g, ''))}" style="color:${COLOR.primaryDark};font-weight:700;text-decoration:none;">${escapeHtml(store.hotline)}</a> hoặc gửi thư tới <a href="mailto:${escapeHtml(store.supportEmail)}" style="color:${COLOR.primaryDark};">${escapeHtml(store.supportEmail)}</a> kèm mã đơn ${code}.
      </td></tr>
    </table>
  </td></tr>
  <tr><td align="center" class="px" style="padding:18px 28px 0 28px;font-family:${FONT};font-size:12px;line-height:18px;color:${COLOR.muted};">
    ${escapeHtml(store.storeName)} &middot; ${escapeHtml(store.headquarters)} &middot; ${escapeHtml(store.openingHours)}<br>
    Email tự động gửi tới ${escapeHtml(input.recipientEmail)} vì bạn có đơn hàng tại cửa hàng, vui lòng không trả lời.
  </td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  const text = [
    greeting,
    '',
    input.title.toUpperCase(),
    input.message,
    '',
    ...info.map(([label, value]) => `${label}: ${value}`),
    '',
    ...items.map((i) => `- ${i.name} x ${i.quantity}: ${i.amount}${i.combo ? ` (${i.combo})` : ''}`),
    ...totals.map(([label, value]) => `${label}: ${value}`),
    `Tổng cộng: ${money(total)}`,
    ...(orderUrl ? ['', `Xem đơn hàng: ${orderUrl}`] : []),
    '',
    `Hotline: ${store.hotline} (${store.openingHours}). Hỗ trợ: ${store.supportEmail}`,
    `${store.storeName}, ${store.headquarters}`,
  ].join('\n');

  return { subject, html, text };
}

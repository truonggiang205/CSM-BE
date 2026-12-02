/**
 * Mẫu email OTP của CSM Store (đăng ký tài khoản + đặt lại mật khẩu).
 *
 * Viết theo chuẩn email HTML để hiển thị đúng trên Gmail, Outlook, Apple Mail:
 * - Bố cục bằng <table>, style viết inline (Gmail bỏ phần lớn CSS trong <head>).
 * - Khối <style> chỉ dùng cho responsive trên điện thoại, thiếu nó email vẫn đọc tốt.
 * - Khối <!--[if mso]> cố định chiều rộng 600px cho Outlook trên Windows.
 * Tông màu "Pastel Convenience" giống giao diện web (tailwind.config.js của CSM-FE).
 */

export type OtpPurpose = 'register' | 'reset-password';

/** Thông tin liên hệ hiện ở chân email (lấy từ trang Cài đặt của Admin). */
export interface StoreContact {
  storeName: string;
  hotline: string;
  supportEmail: string;
  headquarters: string;
  openingHours: string;
  /** Địa chỉ website, bỏ trống thì không hiện nút/link */
  websiteUrl?: string | null;
}

export interface OtpEmailInput {
  code: string;
  minutes: number;
  purpose: OtpPurpose;
  /** Tên người nhận, không có thì chào "bạn" */
  recipientName?: string | null;
  /** Email người nhận, hiện trong đoạn "email này được gửi tới ..." */
  recipientEmail: string;
  store: StoreContact;
}

export interface OtpEmailContent {
  subject: string;
  html: string;
  text: string;
}

const COLOR = {
  primary: '#4E9F76',
  primaryDark: '#387B5B',
  primaryLight: '#6FB994',
  mint: '#EAF5EF',
  mintSoft: '#F5F8F6',
  peach: '#FFF2EB',
  peachDark: '#D97B48',
  text: '#1F2D27',
  muted: '#4A5B53',
  subtle: '#7A8A82',
  border: '#DCEBE2',
};

const FONT = "'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

const PURPOSE: Record<
  OtpPurpose,
  { subject: string; icon: string; title: string; intro: string; codeLabel: string; ignore: string }
> = {
  register: {
    subject: 'Mã xác thực đăng ký tài khoản',
    icon: '&#9993;&#65039;', // ✉️
    title: 'Xác thực email của bạn',
    intro:
      'Cảm ơn bạn đã chọn CSM Store! Chỉ còn một bước nữa thôi: nhập mã dưới đây vào trang đăng ký để kích hoạt tài khoản và bắt đầu mua sắm nhé.',
    codeLabel: 'MÃ XÁC THỰC CỦA BẠN',
    ignore: 'Nếu bạn không đăng ký tài khoản tại CSM Store, hãy bỏ qua email này. Sẽ không có tài khoản nào được tạo.',
  },
  'reset-password': {
    subject: 'Mã đặt lại mật khẩu',
    icon: '&#128274;', // 🔒
    title: 'Đặt lại mật khẩu',
    intro:
      'Chúng tôi vừa nhận được yêu cầu đặt lại mật khẩu cho tài khoản CSM Store của bạn. Nhập mã dưới đây để tạo mật khẩu mới.',
    codeLabel: 'MÃ ĐẶT LẠI MẬT KHẨU',
    ignore:
      'Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này. Mật khẩu hiện tại của bạn vẫn được giữ nguyên.',
  },
};

/** Chống chèn HTML từ dữ liệu cấu hình / tên người dùng */
export function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeUrl(url?: string | null): string | null {
  if (!url) return null;
  const trimmed = url.trim().replace(/\/+$/, '');
  return /^https?:\/\/[^\s"'<>]+$/i.test(trimmed) ? trimmed : null;
}

function telHref(phone: string): string {
  return 'tel:' + phone.replace(/[^0-9+]/g, '');
}

export function buildOtpEmail(input: OtpEmailInput): OtpEmailContent {
  const p = PURPOSE[input.purpose];
  const s = input.store;
  const code = escapeHtml(input.code);
  const name = input.recipientName?.trim();
  const greeting = name ? `Xin chào ${escapeHtml(name)},` : 'Xin chào bạn,';
  const storeName = escapeHtml(s.storeName);
  const hotline = escapeHtml(s.hotline);
  const supportEmail = escapeHtml(s.supportEmail);
  const headquarters = escapeHtml(s.headquarters);
  const openingHours = escapeHtml(s.openingHours);
  const website = safeUrl(s.websiteUrl);
  const year = new Date().getFullYear();
  const subject = `[CSM Store] ${p.subject}: ${input.code}`;
  const preheader = `${input.code} là ${p.codeLabel.toLowerCase()}. Mã có hiệu lực trong ${input.minutes} phút, đừng chia sẻ cho ai nhé.`;

  // Từng chữ số nằm trong một ô riêng, nhìn rõ và dễ đọc trên điện thoại
  const digitCells = input.code
    .split('')
    .map(
      (d) =>
        `<td class="otp-digit" align="center" valign="middle" width="46" height="58" style="width:46px;height:58px;background-color:#FFFFFF;border:2px solid ${COLOR.primaryLight};border-radius:12px;font-family:'Courier New',Consolas,monospace;font-size:30px;line-height:58px;font-weight:700;color:${COLOR.primaryDark};mso-line-height-rule:exactly;">${escapeHtml(d)}</td>` +
        `<td class="otp-gap" width="8" style="width:8px;font-size:0;line-height:0;">&nbsp;</td>`,
    )
    .join('')
    .replace(/<td class="otp-gap"[^>]*>&nbsp;<\/td>$/, '');

  const websiteButton = website
    ? `<tr><td align="center" style="padding:4px 40px 8px 40px;" class="px">
        <table role="presentation" border="0" cellpadding="0" cellspacing="0"><tr>
          <td align="center" bgcolor="${COLOR.primary}" style="border-radius:999px;">
            <a href="${website}" target="_blank" style="display:inline-block;padding:12px 28px;font-family:${FONT};font-size:14px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:999px;">Ghé CSM Store &rarr;</a>
          </td>
        </tr></table>
      </td></tr>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="vi" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(subject)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
  body { margin:0 !important; padding:0 !important; width:100% !important; }
  a { color:${COLOR.primaryDark}; }
  @media only screen and (max-width:620px) {
    .container { width:100% !important; }
    .px { padding-left:22px !important; padding-right:22px !important; }
    .title { font-size:22px !important; line-height:30px !important; }
    .otp-digit { width:38px !important; height:50px !important; font-size:24px !important; line-height:50px !important; }
    .otp-gap { width:5px !important; }
    .stack { display:block !important; width:100% !important; padding-left:0 !important; padding-right:0 !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background-color:${COLOR.mint};">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${COLOR.mint};opacity:0;">${escapeHtml(preheader)}&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>
<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" bgcolor="${COLOR.mint}" style="background-color:${COLOR.mint};">
<tr><td align="center" style="padding:28px 12px;">
<!--[if mso]><table role="presentation" width="600" border="0" cellpadding="0" cellspacing="0" align="center"><tr><td><![endif]-->
<table role="presentation" class="container" width="600" border="0" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;">

  <!-- Logo -->
  <tr><td align="center" style="padding:0 0 18px 0;">
    <table role="presentation" border="0" cellpadding="0" cellspacing="0"><tr>
      <td align="center" valign="middle" width="44" height="44" bgcolor="#FFFFFF" style="width:44px;height:44px;background-color:#FFFFFF;border:1px solid ${COLOR.border};border-radius:14px;font-size:22px;line-height:44px;">&#127978;</td>
      <td style="padding-left:10px;font-family:${FONT};font-size:22px;font-weight:800;color:${COLOR.text};letter-spacing:-0.3px;">CSM <span style="color:${COLOR.primary};">Store</span></td>
    </tr></table>
  </td></tr>

  <!-- Thẻ nội dung -->
  <tr><td bgcolor="#FFFFFF" style="background-color:#FFFFFF;border-radius:24px;border:1px solid ${COLOR.border};overflow:hidden;">
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0">

      <!-- Dải màu đầu thẻ -->
      <tr><td height="8" bgcolor="${COLOR.primary}" style="height:8px;font-size:0;line-height:0;background-color:${COLOR.primary};background-image:linear-gradient(90deg,${COLOR.primaryLight},${COLOR.primary} 55%,#F59E6C);border-radius:24px 24px 0 0;">&nbsp;</td></tr>

      <!-- Biểu tượng + tiêu đề -->
      <tr><td align="center" class="px" style="padding:36px 40px 8px 40px;">
        <table role="presentation" border="0" cellpadding="0" cellspacing="0"><tr>
          <td align="center" valign="middle" width="68" height="68" bgcolor="${COLOR.mint}" style="width:68px;height:68px;background-color:${COLOR.mint};border-radius:34px;font-size:32px;line-height:68px;">${p.icon}</td>
        </tr></table>
      </td></tr>
      <tr><td align="center" class="px title" style="padding:14px 40px 0 40px;font-family:${FONT};font-size:26px;line-height:34px;font-weight:800;color:${COLOR.text};">${p.title}</td></tr>

      <!-- Lời chào -->
      <tr><td class="px" style="padding:22px 40px 0 40px;font-family:${FONT};font-size:15px;line-height:24px;color:${COLOR.text};">
        <p style="margin:0 0 10px 0;font-weight:600;">${greeting}</p>
        <p style="margin:0;color:${COLOR.muted};">${p.intro}</p>
      </td></tr>

      <!-- Ô mã OTP -->
      <tr><td class="px" style="padding:26px 40px 0 40px;">
        <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" bgcolor="${COLOR.mint}" style="background-color:${COLOR.mint};border:2px dashed ${COLOR.primaryLight};border-radius:20px;">
          <tr><td align="center" style="padding:22px 12px 6px 12px;font-family:${FONT};font-size:12px;font-weight:700;letter-spacing:2px;color:${COLOR.primaryDark};">${p.codeLabel}</td></tr>
          <tr><td align="center" style="padding:8px 8px 4px 8px;">
            <table role="presentation" border="0" cellpadding="0" cellspacing="0"><tr>${digitCells}</tr></table>
          </td></tr>
          <tr><td align="center" style="padding:12px 12px 22px 12px;font-family:${FONT};font-size:13px;line-height:20px;color:${COLOR.muted};">
            &#9201;&#65039; Mã có hiệu lực trong <strong style="color:${COLOR.primaryDark};">${input.minutes} phút</strong> và chỉ dùng được một lần
          </td></tr>
        </table>
      </td></tr>

      <!-- Nhắc an toàn -->
      <tr><td class="px" style="padding:20px 40px 0 40px;">
        <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" bgcolor="${COLOR.peach}" style="background-color:${COLOR.peach};border-radius:14px;">
          <tr>
            <td valign="top" width="36" style="padding:14px 0 14px 16px;font-size:18px;line-height:22px;">&#128737;&#65039;</td>
            <td style="padding:14px 16px 14px 8px;font-family:${FONT};font-size:13px;line-height:20px;color:#7A4A2E;">
              <strong style="color:${COLOR.peachDark};">Giữ mã này cho riêng bạn.</strong> Nhân viên CSM Store sẽ <strong>không bao giờ</strong> hỏi mã OTP qua điện thoại, tin nhắn hay mạng xã hội.
            </td>
          </tr>
        </table>
      </td></tr>

      <!-- Bỏ qua nếu không phải bạn -->
      <tr><td class="px" style="padding:18px 40px 22px 40px;font-family:${FONT};font-size:13px;line-height:20px;color:${COLOR.subtle};">${p.ignore}</td></tr>

      ${websiteButton}

      <!-- Ký tên -->
      <tr><td class="px" style="padding:6px 40px 32px 40px;font-family:${FONT};font-size:14px;line-height:22px;color:${COLOR.muted};">
        Chúc bạn một ngày tiện lợi &#127807;<br>
        <strong style="color:${COLOR.text};">Đội ngũ ${storeName}</strong>
      </td></tr>
    </table>
  </td></tr>

  <!-- Chân email -->
  <tr><td class="px" style="padding:24px 28px 0 28px;">
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0">
      <tr>
        <td class="stack" valign="top" width="50%" style="padding:0 8px 12px 0;font-family:${FONT};font-size:13px;line-height:20px;color:${COLOR.muted};">
          <span style="font-weight:700;color:${COLOR.text};">&#128222; Hotline</span><br>
          <a href="${telHref(s.hotline)}" style="color:${COLOR.primaryDark};font-weight:700;text-decoration:none;font-size:15px;">${hotline}</a><br>
          <span style="color:${COLOR.subtle};">${openingHours}</span>
        </td>
        <td class="stack" valign="top" width="50%" style="padding:0 0 12px 8px;font-family:${FONT};font-size:13px;line-height:20px;color:${COLOR.muted};">
          <span style="font-weight:700;color:${COLOR.text};">&#9993;&#65039; Hỗ trợ khách hàng</span><br>
          <a href="mailto:${supportEmail}" style="color:${COLOR.primaryDark};text-decoration:none;">${supportEmail}</a>
        </td>
      </tr>
      <tr><td colspan="2" style="padding:0 0 12px 0;font-family:${FONT};font-size:13px;line-height:20px;color:${COLOR.muted};">
        <span style="font-weight:700;color:${COLOR.text};">&#128205; Trụ sở</span><br>${headquarters}
      </td></tr>
      <tr><td colspan="2" style="border-top:1px solid ${COLOR.border};padding:14px 0 28px 0;font-family:${FONT};font-size:12px;line-height:18px;color:${COLOR.subtle};" align="center">
        Email này được gửi tự động tới ${escapeHtml(input.recipientEmail)}, vui lòng không trả lời.<br>
        &copy; ${year} ${storeName}${website ? ` &middot; <a href="${website}" style="color:${COLOR.subtle};">${escapeHtml(website.replace(/^https?:\/\//, ''))}</a>` : ''}
      </td></tr>
    </table>
  </td></tr>

</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;

  const text = [
    `${s.storeName.toUpperCase()}`,
    '',
    `${p.title.toUpperCase()}`,
    '',
    name ? `Xin chào ${name},` : 'Xin chào bạn,',
    '',
    p.intro,
    '',
    `  ${p.codeLabel}:  ${input.code}`,
    '',
    `Mã có hiệu lực trong ${input.minutes} phút và chỉ dùng được một lần.`,
    'Giữ mã này cho riêng bạn. Nhân viên CSM Store sẽ không bao giờ hỏi mã OTP qua điện thoại, tin nhắn hay mạng xã hội.',
    '',
    p.ignore,
    '',
    'Chúc bạn một ngày tiện lợi!',
    `Đội ngũ ${s.storeName}`,
    '',
    '----------------------------------------',
    `Hotline: ${s.hotline} (${s.openingHours})`,
    `Hỗ trợ: ${s.supportEmail}`,
    `Trụ sở: ${s.headquarters}`,
    ...(website ? [`Website: ${website}`] : []),
    `Email này được gửi tự động tới ${input.recipientEmail}, vui lòng không trả lời.`,
  ].join('\n');

  return { subject, html, text };
}

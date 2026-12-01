import * as nodemailer from 'nodemailer';

/** Đã cấu hình SMTP để gửi email thật chưa (SMTP_HOST + SMTP_USER + SMTP_PASS) */
export function isMailConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

let transporter: nodemailer.Transporter | null = null;

function getTransporter(): nodemailer.Transporter {
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT || 587);
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  return transporter;
}

export type OtpPurpose = 'register' | 'reset-password';

const PURPOSE_TEXT: Record<OtpPurpose, { subject: string; intro: string; ignore: string }> = {
  register: {
    subject: 'Mã xác thực đăng ký tài khoản',
    intro: 'Cảm ơn bạn đã đăng ký tài khoản CSM Store. Mã xác thực email của bạn là:',
    ignore: 'Nếu bạn không đăng ký tài khoản, hãy bỏ qua email này.',
  },
  'reset-password': {
    subject: 'Mã đặt lại mật khẩu',
    intro: 'Mã đặt lại mật khẩu CSM Store của bạn là:',
    ignore: 'Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này.',
  },
};

/** Gửi mã OTP qua email. Trả về false nếu chưa cấu hình SMTP. */
export async function sendOtpEmail(to: string, code: string, minutes: number, purpose: OtpPurpose): Promise<boolean> {
  if (!isMailConfigured()) return false;
  const t = PURPOSE_TEXT[purpose];
  const from = process.env.SMTP_FROM || `CSM Store <${process.env.SMTP_USER}>`;
  await getTransporter().sendMail({
    from,
    to,
    subject: `[CSM Store] ${t.subject}: ${code}`,
    text: `Xin chào,\n\n${t.intro} ${code}\nMã có hiệu lực trong ${minutes} phút. ${t.ignore}\n\nCSM Store`,
    html:
      `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #e5e7eb;border-radius:16px">` +
      `<h2 style="color:#3a7d5c;margin-top:0">CSM Store</h2>` +
      `<p>Xin chào,</p><p>${t.intro}</p>` +
      `<p style="font-size:32px;font-weight:bold;letter-spacing:8px;margin:16px 0">${code}</p>` +
      `<p>Mã có hiệu lực trong ${minutes} phút. Không chia sẻ mã này cho bất kỳ ai.</p>` +
      `<p style="color:#6b7280;font-size:13px">${t.ignore}</p></div>`,
  });
  return true;
}

/** @deprecated dùng sendOtpEmail(..., 'reset-password') */
export function sendResetCodeEmail(to: string, code: string, minutes: number): Promise<boolean> {
  return sendOtpEmail(to, code, minutes, 'reset-password');
}

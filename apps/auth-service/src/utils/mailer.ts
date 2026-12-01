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

/** Gửi mã OTP đặt lại mật khẩu. Trả về false nếu chưa cấu hình SMTP. */
export async function sendResetCodeEmail(to: string, code: string, minutes: number): Promise<boolean> {
  if (!isMailConfigured()) return false;
  const from = process.env.SMTP_FROM || `CSM Store <${process.env.SMTP_USER}>`;
  await getTransporter().sendMail({
    from,
    to,
    subject: `[CSM Store] Mã đặt lại mật khẩu: ${code}`,
    text:
      `Xin chào,\n\nMã đặt lại mật khẩu CSM Store của bạn là: ${code}\n` +
      `Mã có hiệu lực trong ${minutes} phút. Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này.\n\nCSM Store`,
    html:
      `<p>Xin chào,</p><p>Mã đặt lại mật khẩu CSM Store của bạn là:</p>` +
      `<p style="font-size:28px;font-weight:bold;letter-spacing:6px">${code}</p>` +
      `<p>Mã có hiệu lực trong ${minutes} phút. Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này.</p>` +
      `<p>CSM Store</p>`,
  });
  return true;
}

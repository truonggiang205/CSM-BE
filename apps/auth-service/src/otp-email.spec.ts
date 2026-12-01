import { buildOtpEmail, StoreContact } from './utils/otp-email-template';
import { DEFAULT_STORE_CONTACT, getStoreContact, resetStoreContactCache } from './utils/mailer';

const store: StoreContact = {
  storeName: 'CSM Convenience Store',
  hotline: '1900 8888',
  supportEmail: 'cskh@csm.vn',
  headquarters: '123 Lê Lợi, Bến Nghé, Quận 1, TP. Hồ Chí Minh',
  openingHours: 'Mở cửa 24/7 cả năm',
};

describe('Mẫu email OTP', () => {
  it('email đăng ký có tiêu đề, từng chữ số OTP, thời hạn và chân email liên hệ', () => {
    const mail = buildOtpEmail({ code: '711855', minutes: 10, purpose: 'register', recipientEmail: 'a@b.vn', store });
    expect(mail.subject).toBe('[CSM Store] Mã xác thực đăng ký tài khoản: 711855');
    expect(mail.html).toContain('Xác thực email của bạn');
    expect(mail.html).toContain('Xin chào bạn,');
    for (const d of '711855') expect(mail.html).toContain(`>${d}</td>`);
    expect(mail.html).toContain('10 phút');
    expect(mail.html).toContain('href="tel:19008888"');
    expect(mail.html).toContain('mailto:cskh@csm.vn');
    expect(mail.html).toContain('123 Lê Lợi');
    // không có website thì không hiện nút
    expect(mail.html).not.toContain('Ghé CSM Store');
    expect(mail.text).toContain('711855');
    expect(mail.text).toContain('Hotline: 1900 8888');
    expect(mail.text).not.toMatch(/<[a-z]/i);
  });

  it('email quên mật khẩu chào theo tên và thoát ký tự HTML nguy hiểm', () => {
    const mail = buildOtpEmail({
      code: '123456',
      minutes: 15,
      purpose: 'reset-password',
      recipientName: '<script>alert(1)</script> Giang',
      recipientEmail: 'a@b.vn',
      store: { ...store, headquarters: '<b>HQ</b>', websiteUrl: 'https://csm.vn/' },
    });
    expect(mail.subject).toBe('[CSM Store] Mã đặt lại mật khẩu: 123456');
    expect(mail.html).toContain('Đặt lại mật khẩu');
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
    expect(mail.html).toContain('&lt;b&gt;HQ&lt;/b&gt;');
    expect(mail.html).toContain('href="https://csm.vn"');
    expect(mail.text).toContain('Website: https://csm.vn');
  });

  it('bỏ qua website không phải http(s)', () => {
    const mail = buildOtpEmail({
      code: '000000',
      minutes: 10,
      purpose: 'register',
      recipientEmail: 'a@b.vn',
      store: { ...store, websiteUrl: 'javascript:alert(1)' },
    });
    expect(mail.html).not.toContain('javascript:');
  });
});

describe('getStoreContact', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
    resetStoreContactCache();
    delete process.env.STORE_WEBSITE_URL;
    delete process.env.FRONTEND_URL;
  });

  it('lấy thông tin từ trang Cài đặt', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ...store, hotline: '028 1234 5678', supportEmail: '' }),
    }) as any;
    process.env.STORE_WEBSITE_URL = 'https://csm.vn';
    const c = await getStoreContact();
    expect(c.hotline).toBe('028 1234 5678');
    expect(c.supportEmail).toBe(DEFAULT_STORE_CONTACT.supportEmail);
    expect(c.websiteUrl).toBe('https://csm.vn');
  });

  it('order-service lỗi thì dùng mặc định, FRONTEND_URL localhost không hiện', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('ECONNREFUSED')) as any;
    process.env.FRONTEND_URL = 'http://localhost:3000';
    const c = await getStoreContact();
    expect(c.hotline).toBe(DEFAULT_STORE_CONTACT.hotline);
    expect(c.websiteUrl).toBeNull();
  });
});

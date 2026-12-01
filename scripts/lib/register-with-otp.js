/**
 * Đăng ký tài khoản qua API Gateway, tự xử lý bước OTP xác thực email.
 * - Server bật REGISTER_REQUIRE_EMAIL_OTP (mặc định): gọi /auth/register/send-otp, lấy devCode
 *   (chỉ có khi server chưa cấu hình SMTP và NODE_ENV khác production) rồi gửi kèm "otp".
 * - Server đã cấu hình SMTP thật: không có devCode -> đặt REGISTER_REQUIRE_EMAIL_OTP=false cho
 *   auth-service khi chạy script test.
 */
const axios = require('axios');

async function registerWithOtp(baseUrl, payload) {
  const sent = await axios.post(`${baseUrl}/auth/register/send-otp`, { email: payload.email });
  const body = { ...payload };
  if (sent.data?.required) {
    if (!sent.data.devCode) {
      throw new Error(
        'Server yêu cầu OTP email nhưng không trả devCode (đã cấu hình SMTP). ' +
          'Hãy chạy auth-service với REGISTER_REQUIRE_EMAIL_OTP=false khi chạy script test.',
      );
    }
    body.otp = sent.data.devCode;
  }
  return axios.post(`${baseUrl}/auth/register`, body);
}

module.exports = { registerWithOtp };

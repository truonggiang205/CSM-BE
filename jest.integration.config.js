// Test tích hợp chạy với MySQL thật: khoá dòng, khoá duy nhất và migration không thể kiểm chứng bằng repository giả.
// Chạy: TEST_MYSQL_URL="mysql://root:<mật khẩu>@127.0.0.1:3306" npm run test:integration
module.exports = {
  ...require('./jest.config'),
  testMatch: ['<rootDir>/test/integration/**/*.int-spec.ts'],
  testTimeout: 60000,
};

import { Controller, All, Get, Logger, Param, Req, Res, Next, HttpStatus } from '@nestjs/common';
import { Request, Response } from 'express';
import { LockedUsersService } from './locked-users.service';
import { JwtService } from '@nestjs/jwt';
import axios from 'axios';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

// Định tuyến cổng của các Microservices nội bộ
const SERVICE_MAP: Record<string, string> = {
  auth: process.env.AUTH_SERVICE_URL || 'http://localhost:3001',
  products: process.env.PRODUCT_SERVICE_URL || 'http://localhost:3002',
  categories: process.env.PRODUCT_SERVICE_URL || 'http://localhost:3002',
  branches: process.env.INVENTORY_SERVICE_URL || 'http://localhost:3003',
  inventory: process.env.INVENTORY_SERVICE_URL || 'http://localhost:3003',
  orders: process.env.ORDER_SERVICE_URL || 'http://localhost:3004',
  settings: process.env.ORDER_SERVICE_URL || 'http://localhost:3004',
  payments: process.env.PAYMENT_SERVICE_URL || 'http://localhost:3005',
  notifications: process.env.NOTIFICATION_SERVICE_URL || 'http://localhost:3006',
  uploads: process.env.PRODUCT_SERVICE_URL || 'http://localhost:3002',
  storefront: process.env.PRODUCT_SERVICE_URL || 'http://localhost:3002',
  vouchers: process.env.DISCOUNT_SERVICE_URL || 'http://localhost:3007',
  discounts: process.env.DISCOUNT_SERVICE_URL || 'http://localhost:3007',
  'flash-sales': process.env.DISCOUNT_SERVICE_URL || 'http://localhost:3007',
  'today-deals': process.env.DISCOUNT_SERVICE_URL || 'http://localhost:3007',
  combos: process.env.DISCOUNT_SERVICE_URL || 'http://localhost:3007',
  'spin-wheel': process.env.DISCOUNT_SERVICE_URL || 'http://localhost:3007',
};

/** Chờ service con tối đa 60 giây (dài hơn Saga đặt hàng) rồi trả lỗi thay vì treo kết nối */
const PROXY_TIMEOUT_MS = 60_000;

/**
 * Đường dẫn công khai nhưng kết quả phụ thuộc người gọi (mã riêng, lượt dùng mỗi khách, lượt quay, danh sách của admin).
 * Token hết hạn ở đây phải trả 401 để FE làm mới phiên, không được âm thầm coi là khách vãng lai.
 */
export function isIdentityAwareEndpoint(pathUrl: string, query: Record<string, unknown> = {}): boolean {
  const normPath = '/' + pathUrl.replace(/^\/?(api\/v1\/)?/, '').replace(/^discounts\//, '');
  return (
    query.all === 'true' ||
    normPath.startsWith('/vouchers') ||
    normPath.startsWith('/spin-wheel') ||
    normPath.startsWith('/flash-sales/current/quota')
  );
}

export function isPublicEndpoint(method: string, pathUrl: string): boolean {
  const normPath = '/' + pathUrl.replace(/^\/?(api\/v1\/)?/, '');
  const m = method.toUpperCase();

  if (normPath === '/health') {
    return true;
  }

  // Swagger Documentation routes
  if (normPath.startsWith('/docs') || normPath.startsWith('/swagger')) {
    return true;
  }

  // File uploads route is public
  if (normPath.startsWith('/uploads')) {
    return true;
  }
  
    // Voucher public validation & list
  if (normPath.startsWith('/vouchers/validate') || normPath.startsWith('/discounts/vouchers/validate')) {
    return true;
  }
  if (m === 'GET') {
    if (
      normPath === '/vouchers' ||
      normPath === '/discounts' ||
      normPath === '/discounts/vouchers' ||
      normPath.startsWith('/flash-sales') ||
      normPath.startsWith('/today-deals') ||
      normPath === '/discounts/today-deals' ||
      normPath.startsWith('/combos') ||
      normPath.startsWith('/spin-wheel')
    ) {
      return true;
    }
  }

  // 1. Auth public endpoints
  if (
    normPath.startsWith('/auth/register') ||
    normPath.startsWith('/auth/login') ||
    normPath.startsWith('/auth/refresh') ||
    normPath.startsWith('/auth/logout') ||
    normPath.startsWith('/auth/forgot-password') ||
    normPath.startsWith('/auth/reset-password')
  ) {
    return true;
  }

  // 2. Public GET catalog & inventory endpoints
  if (m === 'GET') {
    if (
      normPath.startsWith('/products') ||
      normPath.startsWith('/categories') ||
      normPath.startsWith('/branches') ||
      // Lịch sử nhập xuất kho là dữ liệu nội bộ (kèm mã đơn của khách) -> bắt buộc đăng nhập
      (normPath.startsWith('/inventory') && !normPath.startsWith('/inventory/transactions')) ||
      normPath.startsWith('/orders/reviews/public')
    ) {
      return true;
    }
  }

  // 2a. Cấu hình cửa hàng (phí ship, mốc freeship, phương thức thanh toán, liên hệ) cho khách
  if (m === 'GET' && (normPath === '/settings' || normPath === '/settings/')) {
    return true;
  }

  // 2b. Dữ liệu trang chủ (banner + sản phẩm nổi bật) cho khách
  if (m === 'GET' && normPath.startsWith('/storefront/home')) {
    return true;
  }
  // Ghi nhận lượt bấm banner (khách chưa đăng nhập vẫn được đếm)
  if (m === 'POST' && /^\/storefront\/banners\/[^/]+\/click\/?$/.test(normPath)) {
    return true;
  }

  // 3. Payment simulation & newsletter public endpoints
  if (normPath.startsWith('/payments/simulate-success') || normPath.startsWith('/notifications/newsletter/subscribe')) {
    return true;
  }

  // 4. VNPay gọi lại (Return URL từ trình duyệt khách, IPN từ máy chủ VNPay) - xác thực bằng chữ ký HMAC, không có JWT
  if (m === 'GET' && (normPath === '/payments/vnpay/return' || normPath === '/payments/vnpay/ipn')) {
    return true;
  }

  // 5. MoMo gọi lại (Redirect URL từ trình duyệt khách, IPN từ máy chủ MoMo) - xác thực bằng chữ ký HMAC, không có JWT
  if ((m === 'GET' && normPath === '/payments/momo/return') || (m === 'POST' && normPath === '/payments/momo/ipn')) {
    return true;
  }

  return false;
}

/** Endpoint chỉ dành cho service gọi nhau; service con vẫn tự kiểm tra x-internal-secret, đây là lớp chặn thứ hai */
const INTERNAL_ONLY_PATHS = [
  'vouchers/claim',
  'vouchers/release',
  'flash-sales/claim',
  'flash-sales/release',
  'combos/claim',
  'combos/record-purchase',
  'combos/rollback-purchase',
  'inventory/reserve-stock',
  'inventory/confirm-deduct',
  'inventory/release-stock',
  'inventory/return-stock',
  'inventory/open-reservations',
  'payments/refund-required',
  'auth/locked-user-ids',
  'auth/internal/',
];

/** So khớp không phân biệt hoa thường, bỏ gạch chéo thừa và ký tự mã hoá (Express cũng định tuyến như vậy) */
export function isInternalOnlyPath(path: string): boolean {
  let normalized = path;
  try {
    normalized = decodeURIComponent(path);
  } catch {
    // đường dẫn mã hoá sai: so khớp trên chuỗi gốc
  }
  normalized = normalized.toLowerCase().replace(/\/{2,}/g, '/');
  return INTERNAL_ONLY_PATHS.some((p) => normalized.includes(p));
}

@Controller()
export class ProxyController {
  private readonly logger = new Logger('Gateway');

  constructor(
    private readonly jwtService: JwtService,
    private readonly lockedUsers: LockedUsersService,
  ) {}

  @All('health')
  getHealth() {
    return { status: 'ok', service: 'api-gateway' };
  }

  @Get('uploads')
  getUploadsBase(@Res() res: Response) {
    return res.status(HttpStatus.BAD_REQUEST).json({
      statusCode: HttpStatus.BAD_REQUEST,
      message: 'Phát hiện path traversal không hợp lệ',
    });
  }

  @Get('uploads/:filename')
  async getUploadFile(@Param('filename') filename: string, @Res() res: Response) {
    return this.serveUploadFile(filename, res);
  }

  @Get('api/v1/uploads/:filename')
  async getUploadFileWithPrefix(@Param('filename') filename: string, @Res() res: Response) {
    return this.serveUploadFile(filename, res);
  }

  private async serveUploadFile(filename: string, res: Response) {
    // Chặn path traversal tuyệt đối
    if (
      !filename ||
      filename.includes('..') ||
      filename.includes('/') ||
      filename.includes('\\') ||
      filename.includes('%')
    ) {
      return res.status(HttpStatus.BAD_REQUEST).json({
        statusCode: HttpStatus.BAD_REQUEST,
        message: 'Phát hiện path traversal không hợp lệ',
      });
    }

    const safeFilename = path.basename(filename);
    if (filename !== safeFilename) {
      return res.status(HttpStatus.BAD_REQUEST).json({
        statusCode: HttpStatus.BAD_REQUEST,
        message: 'Phát hiện path traversal không hợp lệ',
      });
    }

    const uploadDir = path.resolve(process.env.UPLOAD_DIR || path.resolve(process.cwd(), 'uploads'));
    const safePath = path.resolve(uploadDir, safeFilename);

    if (!safePath.startsWith(uploadDir + path.sep)) {
      return res.status(HttpStatus.BAD_REQUEST).json({
        statusCode: HttpStatus.BAD_REQUEST,
        message: 'Phát hiện path traversal không hợp lệ',
      });
    }

    // 1. Phục vụ trực tiếp từ Docker volume dùng chung nếu tệp tồn tại
    if (fs.existsSync(safePath)) {
      return res.sendFile(safePath);
    }

    // 2. Dự phòng chuyển tiếp qua service sở hữu file nếu chưa có ở đĩa local
    //    (ảnh đại diện "avatar-*" do auth-service lưu, còn lại do product-service lưu)
    //    (ảnh minh chứng giao hàng "proof-*" do order-service lưu)
    const upstreams = safeFilename.startsWith('avatar-')
      ? [process.env.AUTH_SERVICE_URL || 'http://localhost:3001', process.env.PRODUCT_SERVICE_URL || 'http://localhost:3002']
      : safeFilename.startsWith('proof-')
      ? [process.env.ORDER_SERVICE_URL || 'http://localhost:3004']
      : [process.env.PRODUCT_SERVICE_URL || 'http://localhost:3002'];
    for (const baseUrl of upstreams) {
      try {
        const upstream = await axios.get(`${baseUrl}/uploads/${safeFilename}`, {
          responseType: 'stream',
          validateStatus: () => true,
        });

        if (upstream.status === 200) {
          const contentType = upstream.headers['content-type'];
          if (contentType) {
            res.setHeader('content-type', String(contentType));
          }
          return upstream.data.pipe(res);
        }
        upstream.data?.resume?.();
      } catch {
        // thử upstream kế tiếp
      }
    }

    return res.status(HttpStatus.NOT_FOUND).json({
      statusCode: HttpStatus.NOT_FOUND,
      message: 'Không tìm thấy hình ảnh',
    });
  }

  @All('*')
  async handleProxy(@Req() req: Request, @Res() res: Response, @Next() next: any) {
    const rawUrl = req.originalUrl || req.url || req.path || '';

    // Chặn path traversal nếu client gửi URL chứa uploads và .. hoặc %2e
    if (
      rawUrl.includes('/uploads') &&
      (rawUrl.includes('..') || rawUrl.toLowerCase().includes('%2e'))
    ) {
      return res.status(HttpStatus.BAD_REQUEST).json({
        statusCode: HttpStatus.BAD_REQUEST,
        message: 'Phát hiện path traversal không hợp lệ',
      });
    }

    const cleanPath = req.path.replace(/^\/?(api\/v1\/)?/, '');
    if (cleanPath.startsWith('docs') || cleanPath.startsWith('swagger') || req.path.includes('/docs')) {
      return next();
    }

    if (cleanPath.startsWith('uploads')) {
      const uploadFilename = cleanPath.replace(/^uploads\/?/, '');
      if (!uploadFilename) {
        return res.status(HttpStatus.BAD_REQUEST).json({
          statusCode: HttpStatus.BAD_REQUEST,
          message: 'Phát hiện path traversal không hợp lệ',
        });
      }
      return this.serveUploadFile(uploadFilename, res);
    }

    const pathParts = cleanPath.split('/');
    const targetKey = pathParts[0];
    const targetBaseUrl = SERVICE_MAP[targetKey];

    if (!targetBaseUrl) {
      return res.status(HttpStatus.NOT_FOUND).json({
        statusCode: HttpStatus.NOT_FOUND,
        message: `API Gateway: Service không tồn tại cho tiền tố '/${targetKey}'`,
      });
    }

    // Chặn tuyệt đối client gọi các endpoint nội bộ (voucher, suất khuyến mãi, tồn kho) qua Gateway
    if (isInternalOnlyPath(cleanPath)) {
      return res.status(HttpStatus.FORBIDDEN).json({
        statusCode: HttpStatus.FORBIDDEN,
        message: 'Cấm truy cập: Endpoint nội bộ chỉ được phép gọi giữa các microservices',
      });
    }

    const headers: Record<string, string | string[] | undefined> = {
      ...req.headers,
      host: new URL(targetBaseUrl).host,
    };

    // BẢO MẬT CHỐNG GIẢ MẠO: Xoá tuyệt đối mọi header x-user-* do client gửi lên (cả route công khai)
    delete headers['x-user-id'];
    delete headers['x-user-email'];
    delete headers['x-user-role'];
    delete headers['x-branch-id'];
    delete headers['x-internal-secret'];
    // Đánh dấu request đi qua Gateway để service con tin các header x-user-* bên dưới
    headers['x-gateway-auth'] = process.env.INTERNAL_SECRET;
    // Mã theo dõi: trả về cho client và chuyển xuống service để tra cùng một request trong log
    const requestId = randomUUID();
    headers['x-request-id'] = requestId;
    res.setHeader('x-request-id', requestId);

    const isPublic = isPublicEndpoint(req.method, req.path);
    const authHeader = req.headers.authorization;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      try {
        const payload = this.jwtService.verify(token, {
          secret: process.env.JWT_SECRET,
        });

        // Chỉ chấp nhận token loại access, từ chối refresh token dùng làm bearer auth
        if (payload.type && payload.type !== 'access') {
          throw new Error('Loại token không hợp lệ (không phải access token)');
        }

        if (this.lockedUsers.isLocked(payload.sub || payload.id)) {
          throw new Error('Tài khoản đã bị khoá');
        }

        // Chuyển tiếp định danh an toàn xuống các downstream microservices
        headers['x-user-id'] = payload.sub || payload.id;
        headers['x-user-email'] = payload.email || '';
        headers['x-user-role'] = payload.role || 'CUSTOMER';
        headers['x-branch-id'] = payload.branch_id || '';
      } catch (err: any) {
        if (!isPublic || isIdentityAwareEndpoint(req.path, req.query)) {
          return res.status(HttpStatus.UNAUTHORIZED).json({
            statusCode: HttpStatus.UNAUTHORIZED,
            message: 'Token xác thực không hợp lệ, không đúng loại hoặc đã hết hạn',
          });
        }
      }
    } else if (!isPublic) {
      return res.status(HttpStatus.UNAUTHORIZED).json({
        statusCode: HttpStatus.UNAUTHORIZED,
        message: 'Yêu cầu cần Access Token xác thực (Bearer Token)',
      });
    }

    const targetUrl = `${targetBaseUrl}/${cleanPath}`;

    // Kiểm tra xem request có phải multipart/form-data không
    const isMultipart = req.headers['content-type']?.includes('multipart/form-data');

    // Express đặt req.body = {} cả khi request không có thân. Nếu chuyển {} kèm content-length: 0 của client,
    // service đọc phần thừa thành một request hỏng và trả 400 dù đã xử lý xong
    const hasBody = Number(req.headers['content-length']) > 0 || req.headers['transfer-encoding'] !== undefined;
    if (!isMultipart) {
      delete headers['content-length']; // axios tự tính lại theo nội dung thực gửi
      delete headers['transfer-encoding'];
    }

    try {
      const response = await axios({
        method: req.method,
        url: targetUrl,
        data: isMultipart ? req : (hasBody && !['GET', 'HEAD'].includes(req.method.toUpperCase()) ? req.body : undefined),
        params: req.query,
        headers,
        timeout: PROXY_TIMEOUT_MS,
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
        validateStatus: () => true, // Không throw exception nếu status >= 400
      });

      if (response.status >= 500) {
        this.logger.error(`[${requestId}] ${req.method} /${cleanPath} -> ${response.status} từ ${targetKey}`);
      }

      const contentType = response.headers['content-type'];
      if (contentType) {
        res.setHeader('content-type', String(contentType));
      }
      return res.status(response.status).send(response.data);
    } catch (error: any) {
      this.logger.error(`[${requestId}] ${req.method} /${cleanPath}: không gọi được ${targetKey} (${targetBaseUrl}): ${error?.message}`);
      return res.status(HttpStatus.BAD_GATEWAY).json({
        statusCode: HttpStatus.BAD_GATEWAY,
        message: 'Dịch vụ tạm thời không phản hồi, vui lòng thử lại sau ít phút',
        requestId,
      });
    }
  }
}

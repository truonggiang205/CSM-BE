import { Controller, Post, Get, Body, Param, Query, Req, Res, HttpStatus, HttpException, HttpCode } from '@nestjs/common';
import { Request, Response } from 'express';
import axios from 'axios';
import * as jwt from 'jsonwebtoken';
import { requireEnv } from '@csm/config';
import { PaymentLedgerService } from './payment-ledger.service';
import { Payment, PaymentStatus } from './entities/payment.entity';
import {
  VnpayConfig,
  buildVnpayPaymentUrl,
  getVnpayConfig,
  isVnpaySuccess,
  normalizeClientIp,
  parseOrderIdFromTxnRef,
  verifyVnpayParams,
} from './vnpay';
import {
  MOMO_MAX_AMOUNT,
  MOMO_MIN_AMOUNT,
  MomoConfig,
  createMomoPayment,
  getMomoConfig,
  getMomoOutcome,
  verifyMomoResult,
} from './momo';

const getOrderServiceUrl = () => process.env.ORDER_SERVICE_URL || 'http://localhost:3004';
const getInternalSecret = () => requireEnv('INTERNAL_SECRET');
const getPublicGatewayUrl = () => (process.env.PUBLIC_GATEWAY_URL || 'http://localhost:8000').replace(/\/+$/, '');
const getFrontendUrl = () => (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');
const getPaymentSimulationSecret = () => requireEnv('PAYMENT_SIMULATION_SECRET');
const getJwtSecret = () => requireEnv('JWT_SECRET');
const getPaymentTimeoutMinutes = () => {
  const n = Number(process.env.ORDER_PAYMENT_TIMEOUT_MINUTES);
  return Number.isFinite(n) && n > 0 ? n : 15;
};
/** Phương thức đi qua cổng VNPay thật khi đã cấu hình; không được trả bằng trang mô phỏng */
const isVnpayMethod = (method: unknown) => ['ATM', 'VNPAY'].includes(String(method || '').toUpperCase());
/** Phương thức đi qua cổng MoMo thật khi đã cấu hình */
const isMomoMethod = (method: unknown) => String(method || '').toUpperCase() === 'MOMO';
const PAID_STATUSES = ['PAID', 'DELIVERING', 'SHIPPED'];

/** Trang HTML nhỏ chuyển hướng về frontend (dùng thay cho 302 vì API Gateway tự đi theo redirect của axios). */
export function renderRedirectHtml(targetUrl: string, message: string): string {
  const safeUrl = escapeHtml(targetUrl);
  const jsonUrl = JSON.stringify(targetUrl).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  return `<!DOCTYPE html><html lang="vi"><head><meta charset="UTF-8"><meta http-equiv="refresh" content="0;url=${safeUrl}"><title>Đang chuyển hướng...</title></head><body style="font-family:sans-serif;text-align:center;padding:40px;color:#22312A"><p>${escapeHtml(message)}</p><p><a href="${safeUrl}">Bấm vào đây nếu trình duyệt không tự chuyển</a></p><script>window.location.replace(${jsonUrl});</script></body></html>`;
}

// Helper escape chuỗi an toàn chống XSS trong HTML
export function escapeHtml(str: any): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Không lưu chữ ký vào sổ giao dịch */
function withoutSignature(query: Record<string, any>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(query).filter(([key]) => !key.startsWith('vnp_SecureHash') && key !== 'signature'));
}

@Controller('payments')
export class PaymentController {
  constructor(private readonly ledger: PaymentLedgerService) {}

  @Get('health')
  getHealth() {
    return { status: 'ok', service: 'payment-service' };
  }

  // Cờ PAYMENT_SIMULATION CHỈ đọc từ ConfigService / env server, tuyệt đối không cho phép bypass qua request
  private ensureSimulationEnabled() {
    const isEnabled = (process.env.PAYMENT_SIMULATION ?? 'false') === 'true';
    if (!isEnabled) {
      throw new HttpException('Chức năng mô phỏng thanh toán đã bị vô hiệu hóa', HttpStatus.NOT_FOUND);
    }
  }

  // Helper xác thực token JWT mô phỏng
  private verifySimulationToken(token: string | undefined, orderId: string) {
    if (!token) {
      throw new HttpException('Thiếu token xác thực thanh toán', HttpStatus.UNAUTHORIZED);
    }

    let decoded: any;
    try {
      decoded = jwt.verify(token, getPaymentSimulationSecret());
    } catch (err: any) {
      throw new HttpException('Token xác thực thanh toán không hợp lệ hoặc đã hết hạn', HttpStatus.UNAUTHORIZED);
    }

    if (!decoded || decoded.orderId !== orderId) {
      throw new HttpException('Token không khớp với đơn hàng', HttpStatus.FORBIDDEN);
    }

    return decoded;
  }

  @Post('create')
  async createPayment(
    @Body() body: { orderId: string; amount: number; method: string },
    @Req() req: Request,
  ): Promise<Record<string, any>> {
    if (!body || !body.orderId) {
      throw new HttpException('orderId không được để trống', HttpStatus.BAD_REQUEST);
    }

    // 1. Xác thực quyền tạo thanh toán: Cho phép gọi nội bộ (Order Service qua x-internal-secret) hoặc JWT từ chủ đơn / ADMIN
    const internalSecret = getInternalSecret();
    const isInternalCall = Boolean(internalSecret && req.headers['x-internal-secret'] === internalSecret);

    let method = String(body.method || '').toUpperCase();
    if (!isInternalCall) {
      let userId = req.headers['x-user-id'] as string;
      let userRole = req.headers['x-user-role'] as string;

      if (!userId && req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
        const token = req.headers.authorization.split(' ')[1];
        try {
          const payload: any = jwt.verify(token, getJwtSecret());
          userId = payload.sub || payload.id;
          userRole = payload.role;
        } catch (e) {
          throw new HttpException('Access Token không hợp lệ hoặc đã hết hạn', HttpStatus.UNAUTHORIZED);
        }
      }

      if (!userId) {
        throw new HttpException('Yêu cầu xác thực tài khoản (JWT)', HttpStatus.UNAUTHORIZED);
      }

      // Lấy thông tin đơn hàng để kiểm tra quyền sở hữu
      let order: any;
      try {
        const orderRes = await axios.get(`${getOrderServiceUrl()}/orders/${body.orderId}`, {
          headers: { 'x-internal-secret': internalSecret },
        });
        order = orderRes.data;
      } catch (err: any) {
        throw new HttpException(`Không tìm thấy đơn hàng ${body.orderId}`, HttpStatus.NOT_FOUND);
      }

      if (userRole === 'CUSTOMER' && order.user_id !== userId) {
        throw new HttpException('Bạn không có quyền tạo thanh toán cho đơn hàng của người khác', HttpStatus.FORBIDDEN);
      } else if (userRole !== 'ADMIN' && userRole !== 'SYSTEM' && order.user_id !== userId) {
        throw new HttpException('Bạn không có quyền tạo thanh toán cho đơn hàng này', HttpStatus.FORBIDDEN);
      }

      // Phương thức lấy từ đơn: tin giá trị client gửi thì đơn ATM trả được bằng trang mô phỏng MoMo
      method = String(order.payment_method || '').toUpperCase();
      this.assertPayable(order);
    }

    // Cổng VNPay thật (sandbox): dùng cho phương thức ATM / VNPAY khi đã cấu hình VNPAY_TMN_CODE + VNPAY_HASH_SECRET
    const vnpayConfig = getVnpayConfig();
    if (vnpayConfig && isVnpayMethod(method)) {
      return this.createVnpayPayment(vnpayConfig, body, req);
    }

    // Cổng MoMo thật (sandbox): dùng khi đã cấu hình MOMO_PARTNER_CODE + MOMO_ACCESS_KEY + MOMO_SECRET_KEY
    const momoConfig = getMomoConfig();
    if (momoConfig && isMomoMethod(method)) {
      return this.createMomoPayment(momoConfig, body);
    }

    console.log(`[PaymentService] Yêu cầu tạo thanh toán cho Order: ${body.orderId}, Method: ${method}`);
    return this.createSimulationLink(body.orderId);
  }

  /**
   * Link trang mô phỏng, token ký riêng và hết hạn sau 10 phút.
   * gatewayFallback: cổng thật đang lỗi. Dấu này nằm trong token do server ký nên khách không tự chọn được trang mô phỏng.
   */
  private createSimulationLink(orderId: string, gatewayFallback = false) {
    const simulationToken = jwt.sign(
      { orderId, ...(gatewayFallback ? { gatewayFallback: true } : {}) },
      getPaymentSimulationSecret(),
      { expiresIn: '10m' },
    );
    return {
      success: true,
      message: 'Đã tạo link thanh toán',
      paymentUrl: `${getPublicGatewayUrl()}/api/v1/payments/simulate-success/${orderId}?token=${simulationToken}`,
      token: simulationToken,
      simulationToken,
    };
  }

  // Endpoint hiển thị trang HTML xác nhận (GET từ trình duyệt redirect) - KHÔNG ĐỔI TRẠNG THÁI
  @Get('simulate-success/:orderId')
  async simulateSuccessGet(
    @Param('orderId') orderId: string,
    @Query('token') queryToken: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    this.ensureSimulationEnabled();

    // Xác thực token JWT
    this.verifySimulationToken(queryToken, orderId);

    // Lấy thông tin đơn hàng hiện tại từ Order Service qua đường nội bộ
    let order: any;
    try {
      const orderRes = await axios.get(`${getOrderServiceUrl()}/orders/${orderId}`, {
        headers: { 'x-internal-secret': getInternalSecret() },
      });
      order = orderRes.data;
    } catch (err: any) {
      throw new HttpException(`Không tìm thấy đơn hàng ${orderId}`, HttpStatus.NOT_FOUND);
    }

    if (!order) {
      throw new HttpException(`Không tìm thấy đơn hàng ${orderId}`, HttpStatus.NOT_FOUND);
    }

    // Escape toàn bộ các trường chèn vào HTML
    const safeOrderId = escapeHtml(orderId);
    const safeQueryToken = escapeHtml(queryToken || '');
    const orderAmount = escapeHtml(Number(order.total_amount || 0).toLocaleString('vi-VN'));
    const orderMethod = escapeHtml(order.payment_method || 'Trực tuyến');
    const safeStatus = escapeHtml(order.status);
    const isPaid = order.status === 'PAID';
    const isCancelled = order.status === 'CANCELLED';
    const frontendUrl = escapeHtml(getFrontendUrl());

    // Các biến an toàn dùng cho script client (chống script breakout bằng unicode escape)
    const jsonOrderId = JSON.stringify(orderId).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
    const jsonToken = JSON.stringify(queryToken || '').replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
    const jsonRedirectUrl = JSON.stringify(`${getFrontendUrl()}/orders/${encodeURIComponent(orderId)}`).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');

    const html = `
      <!DOCTYPE html>
      <html lang="vi">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Mô phỏng Cổng Thanh toán</title>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #F8FAF9; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px; box-sizing: border-box; }
          .card { background: #fff; padding: 36px; border-radius: 20px; border: 1px solid #E2EBE6; box-shadow: 0 4px 20px rgba(78, 159, 118, 0.08); text-align: center; max-width: 460px; width: 100%; }
          .icon { width: 64px; height: 64px; background: #EAF5EF; border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 16px; font-size: 28px; color: #4E9F76; }
          h2 { color: #22312A; margin: 0 0 8px; font-size: 22px; font-weight: 700; }
          p { color: #64756D; font-size: 14px; margin: 0 0 20px; line-height: 1.5; }
          .order-box { background: #F4F8F6; border: 1px solid #DFEBE4; border-radius: 12px; padding: 16px; margin-bottom: 24px; text-align: left; font-size: 13px; }
          .order-row { display: flex; justify-content: space-between; margin-bottom: 8px; color: #4D5E56; }
          .order-row:last-child { margin-bottom: 0; }
          .order-id { font-weight: bold; color: #2F6B4F; }
          .order-price { font-weight: 700; color: #278056; font-size: 15px; }
          .status-badge { display: inline-block; padding: 3px 8px; border-radius: 6px; font-size: 11px; font-weight: 600; background: #EAF5EF; color: #2E7D32; }
          .status-badge.cancelled { background: #FFEBEE; color: #C62828; }
          .btn { display: block; width: 100%; padding: 14px; background: #4E9F76; color: #fff; border: none; border-radius: 12px; font-weight: 700; font-size: 15px; cursor: pointer; transition: background 0.2s; box-sizing: border-box; text-decoration: none; }
          .btn:hover { background: #3E8561; }
          .btn:disabled { background: #B3C8BD; cursor: not-allowed; }
          .btn-secondary { background: #EEF3F0; color: #3A4C43; margin-top: 10px; }
          .btn-secondary:hover { background: #DFEBE4; }
          #statusMsg { margin-top: 16px; font-size: 13px; font-weight: 600; min-height: 20px; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="icon">💳</div>
          <h2>Mô phỏng Cổng Thanh toán</h2>
          <p>Xác nhận giao dịch thanh toán trực tuyến cho đơn hàng của bạn.</p>

          <div class="order-box">
            <div class="order-row">
              <span>Mã đơn hàng:</span>
              <span class="order-id">#${safeOrderId}</span>
            </div>
            <div class="order-row">
              <span>Phương thức:</span>
              <span><strong>${orderMethod}</strong></span>
            </div>
            <div class="order-row">
              <span>Số tiền:</span>
              <span class="order-price">${orderAmount} đ</span>
            </div>
            <div class="order-row">
              <span>Trạng thái:</span>
              <span class="status-badge ${isCancelled ? 'cancelled' : ''}">${safeStatus}</span>
            </div>
          </div>

          ${
            isPaid
              ? `
            <p style="color: #2E7D32; font-weight: 600;">✓ Đơn hàng này đã hoàn tất thanh toán trước đó.</p>
            <a href="${frontendUrl}/orders/${safeOrderId}" class="btn">Xem chi tiết đơn hàng</a>
          `
              : isCancelled
              ? `
            <p style="color: #C62828; font-weight: 600;">Đơn hàng đã bị hủy, không thể tiếp tục thanh toán.</p>
            <a href="${frontendUrl}/orders/${safeOrderId}" class="btn btn-secondary">Quay lại đơn hàng</a>
          `
              : `
            <button id="payBtn" onclick="confirmPayment()" class="btn">Xác nhận thanh toán mô phỏng</button>
            <a href="${frontendUrl}/orders/${safeOrderId}" class="btn btn-secondary">Hủy bỏ và quay lại</a>
            <div id="statusMsg"></div>
          `
          }
        </div>

        <script>
          async function confirmPayment() {
            const btn = document.getElementById('payBtn');
            const msg = document.getElementById('statusMsg');
            btn.disabled = true;
            btn.innerText = 'Đang xử lý giao dịch...';
            msg.innerHTML = '<span style="color:#64756D">Đang kết nối API Gateway...</span>';

            try {
              const res = await fetch('/api/v1/payments/simulate-success', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  orderId: ${jsonOrderId},
                  token: ${jsonToken}
                })
              });
              const data = await res.json();
              if (res.ok && data.success) {
                msg.innerHTML = '<span style="color:#2E7D32">✓ Thanh toán thành công! Đang chuyển hướng...</span>';
                setTimeout(() => {
                  window.location.href = ${jsonRedirectUrl};
                }, 1500);
              } else {
                btn.disabled = false;
                btn.innerText = 'Thử lại';
                msg.innerHTML = '<span style="color:#C62828">Lỗi: ' + (data.message || 'Thanh toán thất bại') + '</span>';
              }
            } catch (err) {
              btn.disabled = false;
              btn.innerText = 'Thử lại';
              msg.innerHTML = '<span style="color:#C62828">Không thể kết nối máy chủ thanh toán</span>';
            }
          }
        </script>
      </body>
      </html>
    `;

    return res.status(HttpStatus.OK).type('html').send(html);
  }

  // Endpoint xử lý mô phỏng thanh toán (POST)
  @Post('simulate-success')
  @HttpCode(HttpStatus.OK)
  async simulateSuccessPost(
    @Body() body: { orderId: string; token?: string },
    @Query('token') queryToken: string,
  ) {
    this.ensureSimulationEnabled();

    if (!body || !body.orderId) {
      throw new HttpException('orderId không được để trống', HttpStatus.BAD_REQUEST);
    }

    const token = body.token || queryToken;
    const { gatewayFallback } = this.verifySimulationToken(token, body.orderId);

    const result = await this.processPaymentSuccess(body.orderId, gatewayFallback === true);
    return {
      success: true,
      message: result.idempotent
        ? `Đơn hàng đã được xác nhận/thanh toán trước đó (${result.status})`
        : 'Mô phỏng thanh toán online thành công!',
      orderId: body.orderId,
      status: result.status,
      idempotent: Boolean(result.idempotent),
      details: result,
    };
  }

  /** Chỉ đơn online đang chờ thanh toán mới được mở cổng thanh toán */
  private assertPayable(order: any) {
    if (String(order.payment_method || '').toUpperCase() === 'COD') {
      throw new HttpException('Không thể thanh toán trực tuyến cho đơn hàng COD', HttpStatus.BAD_REQUEST);
    }
    if (order.status !== 'PENDING') {
      throw new HttpException(`Đơn hàng đang ở trạng thái ${order.status}, không thể thanh toán`, HttpStatus.BAD_REQUEST);
    }
  }

  private async fetchOrder(orderId: string): Promise<any | null> {
    try {
      const orderRes = await axios.get(`${getOrderServiceUrl()}/orders/${encodeURIComponent(orderId)}`, {
        headers: { 'x-internal-secret': getInternalSecret() },
      });
      return orderRes.data || null;
    } catch {
      return null;
    }
  }

  /**
   * Số phút còn lại trước khi order-service tự huỷ đơn. Dùng chung giá trị ở trang Cài đặt để link VNPay
   * không sống lâu hơn đơn hàng (khách sẽ không trả tiền cho đơn đã huỷ).
   */
  private async getRemainingMinutes(order: any): Promise<number> {
    let timeout = getPaymentTimeoutMinutes();
    try {
      const { data } = await axios.get(`${getOrderServiceUrl()}/settings`, { timeout: 5000 });
      if (Number(data?.paymentTimeoutMinutes) > 0) timeout = Number(data.paymentTimeoutMinutes);
    } catch {
      // không đọc được cài đặt thì dùng giá trị trong biến môi trường
    }
    const createdAt = new Date(order.created_at).getTime();
    const elapsed = Number.isFinite(createdAt) ? Math.max(0, (Date.now() - createdAt) / 60_000) : 0;
    return Math.floor(timeout - elapsed);
  }

  /** Đơn còn trả được qua cổng thật, kèm số tiền lấy từ đơn hàng (không tin số tiền client gửi) và số phút còn lại */
  private async loadPayableOrder(orderId: string) {
    const order = await this.fetchOrder(orderId);
    if (!order) {
      throw new HttpException(`Không tìm thấy đơn hàng ${orderId}`, HttpStatus.NOT_FOUND);
    }
    this.assertPayable(order);
    const amount = Math.round(Number(order.total_amount));
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new HttpException('Số tiền đơn hàng không hợp lệ', HttpStatus.BAD_REQUEST);
    }
    const expireMinutes = await this.getRemainingMinutes(order);
    if (expireMinutes < 1) {
      throw new HttpException('Đơn hàng đã quá hạn thanh toán, vui lòng đặt lại', HttpStatus.BAD_REQUEST);
    }
    return { order, amount, expireMinutes };
  }

  // Tạo URL thanh toán VNPay có chữ ký HMAC-SHA512
  private async createVnpayPayment(cfg: VnpayConfig, body: { orderId: string }, req: Request) {
    const { order, amount, expireMinutes } = await this.loadPayableOrder(body.orderId);

    const { url, txnRef } = buildVnpayPaymentUrl(cfg, {
      orderId: body.orderId,
      amount,
      ipAddr: normalizeClientIp((req.headers['x-forwarded-for'] as string) || req.ip),
      returnUrl: `${getPublicGatewayUrl()}/api/v1/payments/vnpay/return`,
      expireMinutes,
    });
    await this.ledger.ensure(order, 'VNPAY', txnRef);

    console.log(`[PaymentService] Tạo link VNPay cho Order ${body.orderId}, TxnRef ${txnRef}, số tiền ${amount}`);
    return {
      success: true,
      message: 'Đã tạo link thanh toán VNPay',
      provider: 'VNPAY',
      paymentUrl: url,
      txnRef,
    };
  }

  // Tạo giao dịch bên MoMo rồi trả trang thanh toán của MoMo
  private async createMomoPayment(cfg: MomoConfig, body: { orderId: string }) {
    const { order, amount } = await this.loadPayableOrder(body.orderId);
    if (amount < MOMO_MIN_AMOUNT || amount > MOMO_MAX_AMOUNT) {
      throw new HttpException('MoMo chỉ nhận thanh toán từ 1.000đ đến 50.000.000đ', HttpStatus.BAD_REQUEST);
    }

    let created: { payUrl: string; txnRef: string };
    try {
      created = await createMomoPayment(cfg, {
        orderId: body.orderId,
        amount,
        redirectUrl: `${getPublicGatewayUrl()}/api/v1/payments/momo/return`,
        ipnUrl: `${getPublicGatewayUrl()}/api/v1/payments/momo/ipn`,
      });
    } catch (err: any) {
      console.error(`[PaymentService] Không tạo được giao dịch MoMo cho đơn ${body.orderId}: ${err?.message}`);
      // Môi trường demo: MoMo lỗi thì vẫn trả thử được bằng trang mô phỏng
      if (process.env.PAYMENT_SIMULATION === 'true') return this.createSimulationLink(body.orderId, true);
      throw new HttpException('Cổng MoMo tạm thời không phản hồi, vui lòng thử lại sau', HttpStatus.BAD_GATEWAY);
    }
    await this.ledger.ensure(order, 'MOMO', created.txnRef);

    console.log(`[PaymentService] Tạo link MoMo cho Order ${body.orderId}, mã ${created.txnRef}, số tiền ${amount}`);
    return {
      success: true,
      message: 'Đã tạo link thanh toán MoMo',
      provider: 'MOMO',
      paymentUrl: created.payUrl,
      txnRef: created.txnRef,
    };
  }

  /** Ghi giao dịch VNPay thành công vào sổ rồi cập nhật đơn. Số tiền và chữ ký đã được kiểm tra trước đó. */
  private recordVnpay(order: any, query: Record<string, any>) {
    return this.ledger
      .ensure(order, 'VNPAY', String(query.vnp_TxnRef))
      .then((payment) =>
        this.ledger.recordReceived(payment, {
          providerTransactionNo: query.vnp_TransactionNo ? String(query.vnp_TransactionNo) : null,
          responseCode: String(query.vnp_ResponseCode),
          raw: withoutSignature(query),
        }),
      );
  }

  private isAmountMatched(order: any, vnpAmount: unknown) {
    return Math.round(Number(order.total_amount)) * 100 === Number(vnpAmount);
  }

  // Return URL: VNPay chuyển trình duyệt của khách về đây sau khi thanh toán
  @Get('vnpay/return')
  async vnpayReturn(@Query() query: Record<string, any>, @Res() res: Response) {
    const cfg = getVnpayConfig();
    const orderId = parseOrderIdFromTxnRef(query?.vnp_TxnRef);
    let result: 'success' | 'failed' | 'invalid' | 'error' | 'refund' = 'failed';

    if (!cfg || !orderId || !verifyVnpayParams(query, cfg.hashSecret)) {
      result = 'invalid';
    } else if (isVnpaySuccess(query)) {
      try {
        const order = await this.fetchOrder(orderId);
        if (!order || !this.isAmountMatched(order, query.vnp_Amount)) {
          throw new Error('Không tìm thấy đơn hoặc số tiền không khớp');
        }
        const payment = await this.recordVnpay(order, query);
        result = payment.status === PaymentStatus.COMPLETED ? 'success' : 'refund';
      } catch (err: any) {
        // Đã ghi sổ mà đơn chưa cập nhật kịp thì job đối soát xử lý tiếp; IPN cũng có thể đã ghi nhận trước
        const latest = await this.fetchOrder(orderId);
        result = latest && PAID_STATUSES.includes(latest.status) ? 'success' : 'error';
        console.error(`[PaymentService] VNPay return lỗi khi xác nhận đơn ${orderId}: ${err?.message}`);
      }
    }

    const target = orderId
      ? `${getFrontendUrl()}/orders/${encodeURIComponent(orderId)}?payment=${result}`
      : `${getFrontendUrl()}/orders?payment=${result}`;
    console.log(`[PaymentService] VNPay return TxnRef=${query?.vnp_TxnRef} code=${query?.vnp_ResponseCode} -> ${result}`);
    return res.status(HttpStatus.OK).type('html').send(renderRedirectHtml(target, 'Đang quay lại cửa hàng...'));
  }

  // IPN: VNPay gọi máy chủ-máy chủ để báo kết quả; phản hồi theo mã RspCode của VNPay
  @Get('vnpay/ipn')
  async vnpayIpn(@Query() query: Record<string, any>) {
    const cfg = getVnpayConfig();
    if (!cfg) return { RspCode: '99', Message: 'VNPay is not configured' };
    if (!verifyVnpayParams(query, cfg.hashSecret)) return { RspCode: '97', Message: 'Invalid signature' };

    const orderId = parseOrderIdFromTxnRef(query?.vnp_TxnRef);
    const order = orderId ? await this.fetchOrder(orderId) : null;
    if (!order) return { RspCode: '01', Message: 'Order not found' };
    if (!this.isAmountMatched(order, query.vnp_Amount)) return { RspCode: '04', Message: 'Invalid amount' };

    const responded = { RspCode: '00', Message: 'Confirm Success' };
    try {
      const payment = await this.ledger.ensure(order, 'VNPAY', String(query.vnp_TxnRef));
      if (!isVnpaySuccess(query)) {
        await this.ledger.markFailed(payment, { responseCode: String(query.vnp_ResponseCode), raw: withoutSignature(query) });
        return responded;
      }
      if (![PaymentStatus.CREATED, PaymentStatus.FAILED, PaymentStatus.RECEIVED].includes(payment.status)) {
        return { RspCode: '02', Message: 'Order already confirmed' };
      }
      const recorded = await this.recordVnpay(order, query);
      console.log(`[PaymentService] VNPay IPN: đơn ${orderId}, mã GD ${query.vnp_TransactionNo} -> ${recorded.status}`);
      return responded;
    } catch (err: any) {
      // Trả 99 để VNPay gửi lại; tiền đã ghi sổ (nếu kịp) thì job đối soát cũng tự xử lý
      console.error(`[PaymentService] VNPay IPN lỗi đơn ${orderId}: ${err?.message}`);
      return { RspCode: '99', Message: 'Unknown error' };
    }
  }

  /**
   * Ghi nhận kết quả MoMo (chữ ký đã được kiểm tra). Return URL và IPN dùng chung vì MoMo gửi cùng một bộ tham số.
   * Trả null khi không tìm thấy đơn hoặc số tiền không khớp.
   */
  private async recordMomo(result: Record<string, any>): Promise<Payment | null> {
    const txnRef = String(result.orderId);
    const order = await this.fetchOrder(parseOrderIdFromTxnRef(txnRef) || '');
    if (!order || Math.round(Number(order.total_amount)) !== Number(result.amount)) return null;

    const payment = await this.ledger.ensure(order, 'MOMO', txnRef);
    const outcome = getMomoOutcome(result.resultCode);
    const info = { responseCode: String(result.resultCode), raw: withoutSignature(result) };
    if (outcome === 'success') {
      return this.ledger.recordReceived(payment, {
        ...info,
        providerTransactionNo: result.transId ? String(result.transId) : null,
      });
    }
    if (outcome === 'failed') await this.ledger.markFailed(payment, info);
    return payment;
  }

  // Redirect URL: MoMo chuyển trình duyệt của khách về đây sau khi thanh toán
  @Get('momo/return')
  async momoReturn(@Query() query: Record<string, any>, @Res() res: Response) {
    const cfg = getMomoConfig();
    const orderId = parseOrderIdFromTxnRef(query?.orderId);
    let result: 'success' | 'pending' | 'failed' | 'invalid' | 'error' | 'refund';

    if (!cfg || !orderId || !verifyMomoResult(query, cfg)) {
      result = 'invalid';
    } else {
      result = getMomoOutcome(query.resultCode);
      try {
        const payment = await this.recordMomo(query);
        if (!payment) {
          if (result === 'success') result = 'error';
        } else if (payment.status === PaymentStatus.COMPLETED) {
          result = 'success';
        } else if (result === 'success') {
          result = 'refund';
        }
      } catch (err: any) {
        // Đã ghi sổ mà đơn chưa cập nhật kịp thì job đối soát xử lý tiếp; IPN cũng có thể đã ghi nhận trước
        console.error(`[PaymentService] MoMo return lỗi khi xác nhận đơn ${orderId}: ${err?.message}`);
        if (result === 'success') {
          const latest = await this.fetchOrder(orderId);
          result = latest && PAID_STATUSES.includes(latest.status) ? 'success' : 'error';
        }
      }
    }

    const target = `${getFrontendUrl()}/orders${orderId ? `/${encodeURIComponent(orderId)}` : ''}?payment=${result}&gateway=momo`;
    console.log(`[PaymentService] MoMo return mã ${query?.orderId} resultCode=${query?.resultCode} -> ${result}`);
    return res.status(HttpStatus.OK).type('html').send(renderRedirectHtml(target, 'Đang quay lại cửa hàng...'));
  }

  // IPN: máy chủ MoMo báo kết quả, yêu cầu phản hồi 204 trong 15 giây
  @Post('momo/ipn')
  @HttpCode(HttpStatus.NO_CONTENT)
  async momoIpn(@Body() body: Record<string, any>): Promise<void> {
    const cfg = getMomoConfig();
    if (!cfg) throw new HttpException('Chưa cấu hình MoMo', HttpStatus.NOT_FOUND);
    if (!verifyMomoResult(body, cfg)) throw new HttpException('Sai chữ ký', HttpStatus.BAD_REQUEST);

    let payment: Payment | null;
    try {
      payment = await this.recordMomo(body);
    } catch (err: any) {
      // Tiền đã ghi sổ (nếu kịp) thì job đối soát tự cập nhật đơn sau
      console.error(`[PaymentService] MoMo IPN lỗi, mã ${body.orderId}: ${err?.message}`);
      throw new HttpException('Chưa ghi nhận được giao dịch', HttpStatus.SERVICE_UNAVAILABLE);
    }
    if (!payment) throw new HttpException('Không tìm thấy đơn hàng hoặc số tiền không khớp', HttpStatus.BAD_REQUEST);
    console.log(`[PaymentService] MoMo IPN: mã ${body.orderId}, mã GD ${body.transId}, resultCode=${body.resultCode} -> ${getMomoOutcome(body.resultCode)}`);
  }

  // ----- Sổ giao dịch cho nhân sự cửa hàng -----

  /** Danh tính do API Gateway gắn; main.ts đã xoá các header này nếu request không đi qua Gateway */
  private getStaff(req: Request, roles: string[]) {
    const role = String(req.headers['x-user-role'] || '');
    const branchId = String(req.headers['x-branch-id'] || '');
    if (!roles.includes(role)) {
      throw new HttpException('Bạn không có quyền xem giao dịch thanh toán', HttpStatus.FORBIDDEN);
    }
    if (role !== 'ADMIN' && !branchId) {
      throw new HttpException('Tài khoản chưa được phân công chi nhánh', HttpStatus.FORBIDDEN);
    }
    return { branchId: role === 'ADMIN' ? undefined : branchId, email: String(req.headers['x-user-email'] || req.headers['x-user-id'] || '') };
  }

  @Get('transactions')
  async getTransactions(@Req() req: Request, @Query('orderId') orderId?: string, @Query('status') status?: string) {
    const { branchId } = this.getStaff(req, ['ADMIN', 'BRANCH_MANAGER', 'STAFF']);
    if (status && !(Object.values(PaymentStatus) as string[]).includes(status)) {
      throw new HttpException('Trạng thái giao dịch không hợp lệ', HttpStatus.BAD_REQUEST);
    }
    return this.ledger.list({ orderId, status: status as PaymentStatus | undefined, branchId });
  }

  /** Khách xem tiền của đơn đã huỷ đang chờ hoàn hay đã hoàn. Đơn của người khác trả 404. */
  @Get('my/:orderId/refund')
  async getMyRefund(@Param('orderId') orderId: string, @Req() req: Request) {
    const userId = String(req.headers['x-user-id'] || '');
    if (!userId) throw new HttpException('Yêu cầu xác thực tài khoản (JWT)', HttpStatus.UNAUTHORIZED);
    const order = await this.fetchOrder(orderId);
    if (!order || order.user_id !== userId) {
      throw new HttpException('Không tìm thấy đơn hàng', HttpStatus.NOT_FOUND);
    }
    return this.ledger.refundSummary(orderId);
  }

  /** Quản lý xác nhận đã hoàn tiền cho khách (việc chuyển tiền thực hiện trên cổng thanh toán hoặc ngân hàng) */
  @Post('transactions/:id/refunded')
  @HttpCode(HttpStatus.OK)
  async confirmRefund(@Param('id') id: string, @Req() req: Request, @Body() body?: { note?: string }) {
    const { branchId, email } = this.getStaff(req, ['ADMIN', 'BRANCH_MANAGER']);
    const payment = await this.ledger.findById(id);
    if (!payment || (branchId && payment.branch_id !== branchId)) {
      throw new HttpException('Không tìm thấy giao dịch', HttpStatus.NOT_FOUND);
    }
    const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 255) : undefined;
    if (!(await this.ledger.confirmRefund(id, email, note))) {
      throw new HttpException('Giao dịch này không ở trạng thái chờ hoàn tiền', HttpStatus.CONFLICT);
    }
    return { success: true, message: 'Đã ghi nhận hoàn tiền' };
  }

  /** Nội bộ: order-service báo một đơn đã trả tiền bị huỷ */
  @Post('refund-required')
  @HttpCode(HttpStatus.OK)
  async requireRefund(@Req() req: Request, @Body() body: { orderId: string }) {
    if (req.headers['x-internal-secret'] !== getInternalSecret()) {
      throw new HttpException('Endpoint chỉ cho phép gọi nội bộ', HttpStatus.FORBIDDEN);
    }
    const updated = await this.ledger.requireRefund(String(body?.orderId || ''), 'Đơn hàng bị huỷ sau khi đã thanh toán');
    return { success: true, updated };
  }

  private async processPaymentSuccess(orderId: string, gatewayFallback: boolean) {
    console.log(`[PaymentService] Đang xử lý thanh toán mô phỏng cho đơn hàng: ${orderId}`);

    // 1. Lấy thông tin đơn hàng hiện tại từ Order Service qua đường nội bộ
    let order: any;
    try {
      const orderRes = await axios.get(`${getOrderServiceUrl()}/orders/${orderId}`, {
        headers: { 'x-internal-secret': getInternalSecret() },
      });
      order = orderRes.data;
    } catch (err: any) {
      throw new HttpException(`Không tìm thấy đơn hàng ${orderId}: ${err.message}`, HttpStatus.NOT_FOUND);
    }

    if (!order) {
      throw new HttpException(`Không tìm thấy đơn hàng ${orderId}`, HttpStatus.NOT_FOUND);
    }

    // 2. Kiểm tra phương thức thanh toán: từ chối COD
    const paymentMethod = (order.payment_method || order.paymentMethod || '').toUpperCase();
    if (paymentMethod === 'COD') {
      throw new HttpException('Không thể thanh toán trực tuyến cho đơn hàng COD', HttpStatus.BAD_REQUEST);
    }

    if (getVnpayConfig() && isVnpayMethod(paymentMethod)) {
      throw new HttpException('Đơn hàng này phải thanh toán qua cổng VNPay', HttpStatus.BAD_REQUEST);
    }

    if (getMomoConfig() && isMomoMethod(paymentMethod) && !gatewayFallback) {
      throw new HttpException('Đơn hàng này phải thanh toán qua cổng MoMo', HttpStatus.BAD_REQUEST);
    }

    // 3. Kiểm tra trạng thái huỷ: từ chối 400
    if (order.status === 'CANCELLED') {
      throw new HttpException('Không thể thanh toán đơn hàng đã bị hủy', HttpStatus.BAD_REQUEST);
    }

    // 4. Kiểm tra tính Idempotent: Nếu đã PAID (hoặc đã giao) -> trả 200 ngay, không trừ kho lần 2
    if (order.status === 'PAID' || order.status === 'DELIVERING' || order.status === 'SHIPPED') {
      console.log(`[PaymentService] Đơn hàng ${orderId} đã ở trạng thái ${order.status}. Trả kết quả idempotent không thay đổi trạng thái.`);
      return {
        idempotent: true,
        status: order.status,
        order,
      };
    }

    // 5. Ghi nhận vào sổ giao dịch rồi chuyển đơn sang PAID trong một bước (order-service trừ kho nếu đang PENDING)
    if (order.status === 'PENDING' || order.status === 'CONFIRMED') {
      const payment = await this.ledger.ensure(order, 'SIMULATION', `SIM-${orderId}`);
      let settled: Payment;
      try {
        settled = await this.ledger.recordReceived(payment, { responseCode: '00' });
      } catch (err: any) {
        console.error(`[PaymentService] Đã ghi sổ nhưng chưa cập nhật được đơn ${orderId}: ${err?.message}`);
        throw new HttpException(
          'Đã nhận thanh toán, hệ thống đang cập nhật đơn hàng. Vui lòng kiểm tra lại sau ít phút',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      if (settled.status !== PaymentStatus.COMPLETED) {
        throw new HttpException(
          'Đơn hàng vừa bị huỷ. Giao dịch đã được ghi nhận để hoàn tiền',
          HttpStatus.CONFLICT,
        );
      }
      return { idempotent: false, status: 'PAID' };
    }

    throw new HttpException(
      `Không thể thanh toán đơn hàng đang ở trạng thái ${order.status}`,
      HttpStatus.BAD_REQUEST,
    );
  }
}

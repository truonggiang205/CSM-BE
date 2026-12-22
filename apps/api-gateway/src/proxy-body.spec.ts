import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { createServer, request, Server } from 'http';
import { AddressInfo } from 'net';

const listen = (server: Server) =>
  new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));

describe('Gateway chuyển tiếp thân request', () => {
  let app: INestApplication;
  let upstream: Server;
  let port: number;
  const received: { length?: string; body: string }[] = [];
  const badRequests: string[] = [];
  const oldUrl = process.env.PAYMENT_SERVICE_URL;

  beforeAll(async () => {
    upstream = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        received.push({ length: req.headers['content-length'], body });
        res.setHeader('content-type', 'application/json');
        res.end('{"success":true}');
      });
    });
    upstream.on('clientError', (err, socket) => {
      badRequests.push(err.message);
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    });
    process.env.PAYMENT_SERVICE_URL = `http://127.0.0.1:${await listen(upstream)}`;

    // Nạp sau khi đặt biến môi trường vì địa chỉ service được đọc lúc import
    const { ProxyController } = await import('./proxy.controller');
    const { LockedUsersService } = await import('./locked-users.service');
    const module = await Test.createTestingModule({
      controllers: [ProxyController],
      providers: [
        { provide: JwtService, useValue: { verify: () => ({ sub: 'u1', role: 'ADMIN', type: 'access' }) } },
        { provide: LockedUsersService, useValue: { isLocked: () => false } },
      ],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
  });

  afterAll(async () => {
    await app?.close();
    await new Promise((resolve) => upstream.close(resolve));
    if (oldUrl === undefined) delete process.env.PAYMENT_SERVICE_URL;
    else process.env.PAYMENT_SERVICE_URL = oldUrl;
  });

  beforeEach(() => {
    received.length = 0;
    badRequests.length = 0;
  });

  const post = (body?: string) =>
    new Promise<number>((resolve, reject) => {
      const headers: Record<string, string | number> = {
        authorization: 'Bearer t',
        'content-length': Buffer.byteLength(body || ''),
      };
      if (body) headers['content-type'] = 'application/json';
      const req = request(
        { host: '127.0.0.1', port, method: 'POST', path: '/api/v1/payments/transactions/p1/refunded', headers },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode || 0));
        },
      );
      req.on('error', reject);
      req.end(body);
    });

  it('POST không có thân thì service nhận đúng một request rỗng', async () => {
    for (let i = 0; i < 5; i++) expect(await post()).toBe(200);
    expect(received).toHaveLength(5);
    expect(received.every((r) => r.body === '')).toBe(true);
    expect(badRequests).toEqual([]);
  });

  it('POST có JSON tiếng Việt thì nội dung và độ dài khớp nhau', async () => {
    const body = JSON.stringify({ note: 'Đã chuyển khoản cho khách' }, null, 2);
    expect(await post(body)).toBe(200);
    expect(JSON.parse(received[0].body)).toEqual(JSON.parse(body));
    expect(Number(received[0].length)).toBe(Buffer.byteLength(received[0].body));
    expect(badRequests).toEqual([]);
  });
});

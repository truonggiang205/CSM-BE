import { INestApplication } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';

export function setupSwagger(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('CSM Convenience Store Microservices API')
    .setDescription(
      'Hệ thống Backend Microservices cho chuỗi cửa hàng tiện lợi CSM.\n\n' +
      'Bao gồm các dịch vụ:\n' +
      '- **Auth Service** (Port 3001): Xác thực, cấp JWT token (Access & Refresh), phân quyền người dùng (CUSTOMER, BRANCH_MANAGER, ADMIN).\n' +
      '- **Product Service** (Port 3002): Quản lý danh mục và thông tin sản phẩm.\n' +
      '- **Inventory Service** (Port 3003): Quản lý chi nhánh (Haversine GPS), tồn kho đa chi nhánh, Saga giữ/trừ/hoàn kho với Pessimistic Locking và Idempotency.\n' +
      '- **Order Service** (Port 3004): Quản lý vòng đời đơn hàng (State Machine), điều phối phân tán Saga, truy vấn lọc đơn đa tiêu chí theo chi nhánh.\n' +
      '- **Payment Service** (Port 3005): Cổng VNPay và MoMo sandbox, trang mô phỏng khi chưa cấu hình cổng.\n' +
      '- **Notification Service** (Port 3006): Nhận sự kiện đơn hàng qua RabbitMQ, lưu thông báo trong ứng dụng và email đăng ký nhận tin.\n'
    )
    .setVersion('1.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        name: 'Authorization',
        description: 'Nhập JWT Access Token vào đây (ví dụ: eyJhbGciOi...)',
        in: 'header',
      },
      'BearerAuth',
    )
    .build();

  // Xây dựng OpenAPI Document với đầy đủ schema và ví dụ mẫu cho từng endpoint
  const document = SwaggerModule.createDocument(app, config);

  // Bổ sung các routes và schemas chi tiết cho API Gateway
  document.paths = {
    ...document.paths,

    // ==========================================
    // 1. AUTH SERVICE ENDPOINTS
    // ==========================================
    '/api/v1/auth/register/send-otp': {
      post: {
        tags: ['1. Authentication'],
        summary: 'Gửi mã OTP xác thực email trước khi đăng ký',
        description:
          'Gửi mã 6 số (hiệu lực 10 phút) tới email qua SMTP. Gửi lại sau 60 giây (429 nếu sớm hơn), email đã có tài khoản trả 409. Chưa cấu hình SMTP và NODE_ENV khác production thì trả kèm devCode để demo.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email'],
                properties: { email: { type: 'string', format: 'email', example: 'customer.moi@csm.vn' } },
              },
            },
          },
        },
        responses: {
          200: {
            description: 'Đã gửi mã',
            content: {
              'application/json': {
                example: {
                  message: 'Đã gửi mã xác thực tới customer.moi@csm.vn. Mã có hiệu lực trong 10 phút.',
                  required: true,
                  resendAfter: 60,
                },
              },
            },
          },
          409: { description: 'Email đã được sử dụng' },
          429: { description: 'Gửi lại quá sớm' },
        },
      },
    },
    '/api/v1/auth/register': {
      post: {
        tags: ['1. Authentication'],
        summary: 'Đăng ký tài khoản khách hàng mới',
        description: 'Tạo tài khoản khách hàng mới, kèm mã OTP (field otp) lấy từ /auth/register/send-otp (tắt bằng REGISTER_REQUIRE_EMAIL_OTP=false). BẢO MẬT: Mọi yêu cầu đăng ký luôn được gán cứng role CUSTOMER, loại bỏ mọi cố gắng nâng quyền.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                  email: { type: 'string', format: 'email', example: 'customer.moi@csm.vn' },
                  password: { type: 'string', minLength: 6, example: 'MatKhau@123' },
                  fullName: { type: 'string', example: 'Nguyễn Văn A' },
                  otp: { type: 'string', example: '123456', description: 'Mã OTP 6 số đã gửi tới email' },
                },
              },
            },
          },
        },
        responses: {
          201: {
            description: 'Đăng ký thành công, trả về thông tin user và cặp token',
            content: {
              'application/json': {
                example: {
                  message: 'Đăng ký tài khoản thành công',
                  user: {
                    id: 'usr-c5a4d0e1',
                    email: 'customer.moi@csm.vn',
                    role: 'CUSTOMER',
                    fullName: 'Nguyễn Văn A',
                  },
                  accessToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
                  refreshToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
                },
              },
            },
          },
          400: { description: 'Email không hợp lệ hoặc mật khẩu dưới 6 ký tự' },
          409: { description: 'Email đã được đăng ký trong hệ thống' },
        },
      },
    },

    '/api/v1/auth/login': {
      post: {
        tags: ['1. Authentication'],
        summary: 'Đăng nhập hệ thống',
        description: 'Đăng nhập bằng email và mật khẩu (hỗ trợ cả hash bcrypt native $2b$ cũ và bcryptjs thuần JS).',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                  email: { type: 'string', example: 'customer@csm.vn' },
                  password: { type: 'string', example: 'Customer@123456' },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: 'Đăng nhập thành công',
            content: {
              'application/json': {
                example: {
                  message: 'Đăng nhập thành công',
                  user: {
                    id: 'usr-01',
                    email: 'customer@csm.vn',
                    role: 'CUSTOMER',
                    branch_id: null,
                  },
                  accessToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
                  refreshToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
                },
              },
            },
          },
          401: { description: 'Email hoặc mật khẩu không chính xác' },
        },
      },
    },

    '/api/v1/auth/refresh': {
      post: {
        tags: ['1. Authentication'],
        summary: 'Làm mới Access Token',
        description: 'Sử dụng Refresh Token hợp lệ (claim type: "refresh") để lấy cặp token mới. Từ chối nếu đưa vào Access Token.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['refreshToken'],
                properties: {
                  refreshToken: { type: 'string', example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: 'Cấp token mới thành công',
            content: {
              'application/json': {
                example: {
                  accessToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
                  refreshToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
                },
              },
            },
          },
          401: { description: 'Refresh token không hợp lệ hoặc đã hết hạn' },
        },
      },
    },

    '/api/v1/auth/profile': {
      get: {
        tags: ['1. Authentication'],
        summary: 'Lấy thông tin tài khoản hiện tại',
        security: [{ BearerAuth: [] }],
        responses: {
          200: {
            description: 'Thông tin tài khoản',
            content: {
              'application/json': {
                example: {
                  id: 'usr-01',
                  email: 'customer@csm.vn',
                  role: 'CUSTOMER',
                  branch_id: null,
                  fullName: 'Nguyễn Văn A',
                  phone: '0901234567',
                  avatarUrl: '/uploads/avatar-3f1c….jpg',
                  created_at: '2026-10-18T10:00:00.000Z',
                  updated_at: '2026-11-27T10:00:00.000Z',
                },
              },
            },
          },
          401: { description: 'Chưa đăng nhập hoặc token không hợp lệ' },
        },
      },
      patch: {
        tags: ['1. Authentication'],
        summary: 'Cập nhật hồ sơ (họ tên, số điện thoại)',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              example: { fullName: 'Nguyễn Văn A', phone: '0901234567' },
            },
          },
        },
        responses: {
          200: { description: 'Cập nhật hồ sơ thành công, trả về { message, user }' },
          400: { description: 'Họ tên hoặc số điện thoại không hợp lệ' },
          401: { description: 'Chưa đăng nhập hoặc token không hợp lệ' },
        },
      },
    },

    '/api/v1/auth/avatar': {
      post: {
        tags: ['1. Authentication'],
        summary: 'Tải lên / đổi ảnh đại diện',
        description: 'multipart/form-data, field "avatar". Chỉ nhận JPG, PNG, WEBP tối đa 2MB. Ảnh cũ sẽ bị xoá.',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: { type: 'object', properties: { avatar: { type: 'string', format: 'binary' } } },
            },
          },
        },
        responses: {
          201: { description: 'Cập nhật ảnh đại diện thành công, trả về { message, user }' },
          400: { description: 'Không có ảnh, sai định dạng hoặc vượt quá 2MB' },
          401: { description: 'Chưa đăng nhập hoặc token không hợp lệ' },
        },
      },
      delete: {
        tags: ['1. Authentication'],
        summary: 'Xoá ảnh đại diện',
        security: [{ BearerAuth: [] }],
        responses: {
          200: { description: 'Đã xoá ảnh đại diện, trả về { message, user }' },
          401: { description: 'Chưa đăng nhập hoặc token không hợp lệ' },
        },
      },
    },

    '/api/v1/auth/change-password': {
      patch: {
        tags: ['1. Authentication'],
        summary: 'Đổi mật khẩu',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              example: { currentPassword: 'MatKhauCu123', newPassword: 'MatKhauMoi456' },
            },
          },
        },
        responses: {
          200: { description: 'Đổi mật khẩu thành công' },
          400: { description: 'Mật khẩu hiện tại sai, mật khẩu mới quá ngắn hoặc trùng mật khẩu cũ' },
          401: { description: 'Chưa đăng nhập hoặc token không hợp lệ' },
        },
      },
    },

    // ==========================================
    // 2. PRODUCT SERVICE ENDPOINTS
    // ==========================================
    '/api/v1/products': {
      get: {
        tags: ['2. Products & Categories'],
        summary: 'Lấy danh sách sản phẩm',
        description: 'Lấy toàn bộ danh sách sản phẩm kèm thông tin danh mục tương ứng.',
        responses: {
          200: {
            description: 'Danh sách sản phẩm',
            content: {
              'application/json': {
                example: [
                  {
                    id: 'prod-01',
                    sku: 'SKU-DRK-001',
                    name: 'Trà Sữa Hồng Trà Truyền Thống',
                    description: 'Trà sữa đậm vị hồng trà cùng trân châu đen dai giòn',
                    base_price: 35000,
                    image_url: 'https://images.unsplash.com/photo-1558857563-b371033873b8?w=500',
                    category: { id: 'cat-01', name: 'Đồ uống & Trà sữa' },
                  },
                ],
              },
            },
          },
        },
      },
      post: {
        tags: ['2. Products & Categories'],
        summary: 'Tạo sản phẩm mới (ADMIN)',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['sku', 'name', 'base_price'],
                properties: {
                  sku: { type: 'string', example: 'SKU-SNK-999' },
                  name: { type: 'string', example: 'Bánh Snack Phô Mai' },
                  description: { type: 'string', example: 'Snack giòn tan vị bắp phô mai' },
                  base_price: { type: 'number', example: 15000 },
                  category_id: { type: 'string', example: 'cat-02' },
                  image_url: { type: 'string', example: 'https://images.unsplash.com/...' },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'Tạo sản phẩm thành công' },
          403: { description: 'Không đủ quyền (Yêu cầu ADMIN)' },
        },
      },
    },

    '/api/v1/products/{id}': {
      get: {
        tags: ['2. Products & Categories'],
        summary: 'Chi tiết sản phẩm theo ID',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' }, example: 'prod-01' },
        ],
        responses: {
          200: { description: 'Chi tiết sản phẩm' },
          404: { description: 'Không tìm thấy sản phẩm' },
        },
      },
      put: {
        tags: ['2. Products & Categories'],
        summary: 'Cập nhật sản phẩm (ADMIN)',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  name: { type: 'string', example: 'Trà Sữa Hồng Trà Đặc Biệt' },
                  base_price: { type: 'number', example: 40000 },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Cập nhật thành công' },
          403: { description: 'Không đủ quyền (Yêu cầu ADMIN)' },
          404: { description: 'Không tìm thấy sản phẩm' },
        },
      },
      delete: {
        tags: ['2. Products & Categories'],
        summary: 'Xoá sản phẩm (ADMIN)',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Xoá sản phẩm thành công' },
          403: { description: 'Không đủ quyền (Yêu cầu ADMIN)' },
        },
      },
    },

    '/api/v1/categories': {
      get: {
        tags: ['2. Products & Categories'],
        summary: 'Lấy danh mục sản phẩm',
        responses: {
          200: {
            description: 'Danh sách danh mục',
            content: {
              'application/json': {
                example: [
                  { id: 'cat-01', name: 'Đồ uống & Trà sữa', description: 'Trà sữa, cà phê, nước giải khát' },
                  { id: 'cat-02', name: 'Bánh mì & Ăn nhẹ', description: 'Đồ ăn nhanh ăn liền' },
                ],
              },
            },
          },
        },
      },
    },

    // ==========================================
    // 3. BRANCH SERVICE ENDPOINTS
    // ==========================================
    '/api/v1/branches': {
      get: {
        tags: ['3. Branches'],
        summary: 'Lấy danh sách chi nhánh đang hoạt động',
        description: 'Chỉ trả về các chi nhánh có `is_active = true`.',
        responses: {
          200: {
            description: 'Danh sách chi nhánh',
            content: {
              'application/json': {
                example: [
                  {
                    id: 'br-01',
                    name: 'CSM Bến Nghé - Quận 1',
                    address: '12 Lê Lợi, Bến Nghé, Quận 1, TP.HCM',
                    latitude: 10.776889,
                    longitude: 106.700806,
                    is_active: true,
                  },
                  {
                    id: 'br-02',
                    name: 'CSM Thảo Điền - Quận 2',
                    address: '45 Xuân Thủy, Thảo Điền, Quận 2, TP.HCM',
                    latitude: 10.804167,
                    longitude: 106.738056,
                    is_active: true,
                  },
                ],
              },
            },
          },
        },
      },
      post: {
        tags: ['3. Branches'],
        summary: 'Tạo chi nhánh mới (ADMIN)',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name', 'address'],
                properties: {
                  name: { type: 'string', example: 'CSM Phú Nhuận' },
                  address: { type: 'string', example: '100 Phan Xích Long, Phú Nhuận, TP.HCM' },
                  latitude: { type: 'number', example: 10.7963 },
                  longitude: { type: 'number', example: 106.6852 },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'Tạo chi nhánh thành công' },
          403: { description: 'Không đủ quyền (Yêu cầu ADMIN)' },
        },
      },
    },

    '/api/v1/branches/nearest': {
      get: {
        tags: ['3. Branches'],
        summary: 'Tìm chi nhánh gần nhất theo toạ độ GPS',
        description: 'Sử dụng công thức Haversine để tính khoảng cách theo đường cong Trái Đất (km) dựa trên toạ độ lat và lng.',
        parameters: [
          { name: 'lat', in: 'query', required: true, schema: { type: 'number' }, example: 10.776 },
          { name: 'lng', in: 'query', required: true, schema: { type: 'number' }, example: 106.701 },
        ],
        responses: {
          200: {
            description: 'Chi nhánh gần nhất kèm khoảng cách (km)',
            content: {
              'application/json': {
                example: {
                  id: 'br-01',
                  name: 'CSM Bến Nghé - Quận 1',
                  address: '12 Lê Lợi, Bến Nghé, Quận 1, TP.HCM',
                  latitude: 10.776889,
                  longitude: 106.700806,
                  is_active: true,
                  distance_km: 0.12,
                },
              },
            },
          },
          400: { description: 'Toạ độ không hợp lệ hoặc thiếu tham số' },
        },
      },
    },

    '/api/v1/branches/{id}': {
      delete: {
        tags: ['3. Branches'],
        summary: 'Xóa mềm chi nhánh (ADMIN)',
        description: 'Vô hiệu hóa chi nhánh (is_active = false). BẢO MẬT: Từ chối với HTTP 409 nếu chi nhánh còn hàng tồn kho > 0 hoặc còn đơn hàng PENDING/CONFIRMED.',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' }, example: 'br-01' },
        ],
        responses: {
          200: { description: 'Đã vô hiệu hóa (xóa mềm) chi nhánh' },
          409: { description: 'Xung đột: Chi nhánh còn tồn kho hoặc đơn hàng đang xử lý' },
        },
      },
    },

    // ==========================================
    // 4. INVENTORY SERVICE ENDPOINTS
    // ==========================================
    '/api/v1/inventory/product/{id}': {
      get: {
        tags: ['4. Inventory'],
        summary: 'Kiểm tra tồn kho của sản phẩm tại tất cả chi nhánh',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' }, example: 'prod-01' },
        ],
        responses: {
          200: {
            description: 'Số lượng tồn, số lượng đang giữ (reserved) và có sẵn (available = quantity - reserved)',
            content: {
              'application/json': {
                example: [
                  {
                    branch_id: 'br-01',
                    branch_name: 'CSM Bến Nghé - Quận 1',
                    branch_address: '12 Lê Lợi, Bến Nghé, Quận 1, TP.HCM',
                    quantity: 100,
                    reserved_quantity: 5,
                    available: 95,
                  },
                ],
              },
            },
          },
        },
      },
    },

    '/api/v1/inventory/branch/{branchId}': {
      get: {
        tags: ['4. Inventory'],
        summary: 'Lấy toàn bộ tồn kho tại một chi nhánh cụ thể',
        parameters: [
          { name: 'branchId', in: 'path', required: true, schema: { type: 'string' }, example: 'br-01' },
        ],
        responses: {
          200: { description: 'Danh sách tồn kho theo chi nhánh' },
        },
      },
    },

    '/api/v1/inventory/add-stock': {
      post: {
        tags: ['4. Inventory'],
        summary: 'Công ty nhập hàng vào kho chi nhánh (chỉ ADMIN)',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['branchId', 'productId', 'quantity'],
                properties: {
                  branchId: { type: 'string', example: 'br-01' },
                  productId: { type: 'string', example: 'prod-01' },
                  quantity: { type: 'number', minimum: 1, example: 50 },
                  referenceId: { type: 'string', example: 'PO-2026-10-001' },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'Nhập kho thành công và ghi sổ StockTransaction IN' },
          403: { description: 'Không đủ quyền hạn' },
        },
      },
    },

    '/api/v1/inventory/reserve-stock': {
      post: {
        tags: ['4. Inventory'],
        summary: 'SAGA Bước 1: Giữ chỗ hàng tồn kho (Nội bộ / Saga)',
        description: 'Sử dụng Pessimistic Locking (`pessimistic_write`) chống race condition và Idempotent theo referenceId + stock_id.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['branchId', 'items', 'referenceId'],
                properties: {
                  branchId: { type: 'string', example: 'br-01' },
                  referenceId: { type: 'string', example: 'order-uuid-123' },
                  items: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        productId: { type: 'string', example: 'prod-01' },
                        quantity: { type: 'number', example: 2 },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Giữ hàng thành công hoặc kết quả Idempotent' },
          400: { description: 'Hết hàng hoặc số lượng yêu cầu vượt quá số lượng có sẵn' },
        },
      },
    },

    // ==========================================
    // 5. ORDER SERVICE ENDPOINTS
    // ==========================================
    '/api/v1/orders': {
      post: {
        tags: ['5. Orders'],
        summary: 'Đặt hàng mới (COD hoặc Trực tuyến)',
        description: 'Xác thực tồn kho, gọi Saga giữ hàng tạm thời (reserve-stock), lưu đơn hàng PENDING. Nếu chọn phương thức trực tuyến (MOMO/ATM), hệ thống tạo link thanh toán mô phỏng.',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['branchId', 'items', 'shippingAddress', 'paymentMethod'],
                properties: {
                  branchId: { type: 'string', example: 'br-01' },
                  shippingAddress: { type: 'string', example: '123 Đường Nguyễn Huệ, Quận 1, TP.HCM' },
                  paymentMethod: { type: 'string', enum: ['COD', 'MOMO', 'ATM'], example: 'COD' },
                  items: {
                    type: 'array',
                    items: {
                      type: 'object',
                      required: ['productId', 'quantity'],
                      properties: {
                        productId: { type: 'string', example: 'prod-01' },
                        quantity: { type: 'number', minimum: 1, example: 2 },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        responses: {
          201: {
            description: 'Đặt hàng thành công',
            content: {
              'application/json': {
                example: {
                  success: true,
                  message: 'Đặt hàng thành công!',
                  orderId: 'b6f4e667-15d9-43c2-8419-f5ce8c843c08',
                  status: 'PENDING',
                  paymentUrl: null,
                },
              },
            },
          },
          400: { description: 'Không đủ tồn kho hoặc chi nhánh không hợp lệ' },
          404: { description: 'Sản phẩm không tồn tại' },
        },
      },
      get: {
        tags: ['5. Orders'],
        summary: 'Quản trị danh sách đơn hàng (BRANCH_MANAGER / ADMIN)',
        description: 'Lọc đa tiêu chí: status, branchId (ép chặt theo chi nhánh của Manager), tìm kiếm search mã đơn, lọc khoảng ngày fromDate/toDate. Phân trang chuẩn { items, total, page, limit, totalPages }.',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'number', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'number', default: 10 } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['PENDING', 'CONFIRMED', 'PAID', 'DELIVERING', 'SHIPPED', 'CANCELLED'] } },
          { name: 'branchId', in: 'query', schema: { type: 'string' } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'fromDate', in: 'query', schema: { type: 'string', format: 'date-time' } },
          { name: 'toDate', in: 'query', schema: { type: 'string', format: 'date-time' } },
          { name: 'paymentState', in: 'query', description: 'UNPAID = PENDING (online) + CONFIRMED (COD chưa thu tiền); bỏ qua status', schema: { type: 'string', enum: ['UNPAID'] } },
          { name: 'paymentMethod', in: 'query', schema: { type: 'string', enum: ['COD', 'MOMO', 'ZALOPAY', 'ATM'] } },
        ],
        responses: {
          200: {
            description: 'Danh sách đơn hàng',
            content: {
              'application/json': {
                example: {
                  items: [],
                  total: 0,
                  page: 1,
                  limit: 10,
                  totalPages: 0,
                },
              },
            },
          },
          403: { description: 'CUSTOMER bị cấm truy cập danh sách quản trị' },
        },
      },
    },

    '/api/v1/orders/stats': {
      get: {
        tags: ['5. Orders'],
        summary: 'Đếm đơn theo trạng thái + số đơn chưa thanh toán (STAFF / BRANCH_MANAGER / ADMIN)',
        description: 'Cùng phạm vi và bộ lọc với GET /orders (branchId, search, fromDate, toDate, paymentMethod). UNPAID = PENDING + CONFIRMED có COD.',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'branchId', in: 'query', schema: { type: 'string' } },
          { name: 'fromDate', in: 'query', schema: { type: 'string', format: 'date-time' } },
          { name: 'toDate', in: 'query', schema: { type: 'string', format: 'date-time' } },
        ],
        responses: {
          200: {
            description: 'Số đơn theo trạng thái',
            content: {
              'application/json': {
                example: { ALL: 12, UNPAID: 5, PENDING: 1, CONFIRMED: 4, PAID: 2, DELIVERING: 1, SHIPPED: 3, CANCELLED: 1 },
              },
            },
          },
          403: { description: 'CUSTOMER bị cấm' },
        },
      },
    },

    '/api/v1/orders/cash/summary': {
      get: {
        tags: ['5. Orders'],
        summary: 'Tiền theo chi nhánh: đã về công ty và COD còn giữ (ADMIN / BRANCH_MANAGER chi nhánh mình)',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'branchId', in: 'query', schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Số liệu từng chi nhánh' },
          403: { description: 'Không đủ quyền hạn' },
        },
      },
    },

    '/api/v1/orders/cash/holding': {
      get: {
        tags: ['5. Orders'],
        summary: 'Đơn COD đã giao nhưng chi nhánh chưa nộp tiền',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'branchId', in: 'query', schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Danh sách đơn và tổng số đơn' },
          403: { description: 'Không đủ quyền hạn' },
        },
      },
    },

    '/api/v1/orders/cash/remittances': {
      get: {
        tags: ['5. Orders'],
        summary: 'Lịch sử phiếu nộp tiền về công ty',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'branchId', in: 'query', schema: { type: 'string' } },
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 10, maximum: 100 } },
        ],
        responses: {
          200: { description: 'Danh sách phiếu có phân trang' },
          403: { description: 'Không đủ quyền hạn' },
        },
      },
      post: {
        tags: ['5. Orders'],
        summary: 'Xác nhận công ty đã nhận tiền COD của chi nhánh (chỉ ADMIN)',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['branchId', 'orderIds'],
                properties: {
                  branchId: { type: 'string', example: 'br-01' },
                  orderIds: { type: 'array', items: { type: 'string' }, maxItems: 500 },
                  note: { type: 'string', maxLength: 500 },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'Đã tạo phiếu nộp tiền' },
          403: { description: 'Không đủ quyền hạn' },
          409: { description: 'Có đơn đã nộp tiền hoặc không hợp lệ' },
        },
      },
    },

    '/api/v1/orders/reviews/public/products': {
      get: {
        tags: ['5. Orders'],
        summary: 'Điểm trung bình và số đánh giá của từng sản phẩm (công khai)',
        responses: { 200: { description: 'Danh sách { productId, average, count }' } },
      },
    },

    '/api/v1/orders/reviews/public/products/{productId}': {
      get: {
        tags: ['5. Orders'],
        summary: 'Đánh giá đang hiện của một sản phẩm (công khai)',
        parameters: [
          { name: 'productId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 5, maximum: 100 } },
          { name: 'rating', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 5 } },
        ],
        responses: { 200: { description: 'Điểm trung bình, số lượng theo mức sao và danh sách có phân trang' } },
      },
    },

    '/api/v1/orders/reviews/my': {
      get: {
        tags: ['5. Orders'],
        summary: 'Các đánh giá sản phẩm của tôi',
        security: [{ BearerAuth: [] }],
        responses: { 200: { description: 'Danh sách đánh giá' }, 401: { description: 'Chưa đăng nhập' } },
      },
    },

    '/api/v1/orders/reviews/my/{productId}': {
      get: {
        tags: ['5. Orders'],
        summary: 'Tôi có được đánh giá sản phẩm này không, và đánh giá đã viết',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'productId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: '{ canReview, review }' }, 401: { description: 'Chưa đăng nhập' } },
      },
      put: {
        tags: ['5. Orders'],
        summary: 'Viết hoặc sửa đánh giá sản phẩm đã nhận',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'productId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['rating', 'comment'],
                properties: {
                  rating: { type: 'integer', minimum: 1, maximum: 5, example: 5 },
                  comment: { type: 'string', maxLength: 1000 },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Đánh giá đã lưu' },
          403: { description: 'Khách chưa có đơn đã giao chứa sản phẩm này' },
        },
      },
    },

    '/api/v1/orders/reviews/admin': {
      get: {
        tags: ['5. Orders'],
        summary: 'Danh sách đánh giá để kiểm duyệt (chỉ ADMIN)',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'type', in: 'query', schema: { type: 'string', enum: ['PRODUCT', 'ORDER'], default: 'PRODUCT' } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['VISIBLE', 'HIDDEN', 'UNREPLIED'] } },
          { name: 'rating', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 5 } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 10, maximum: 100 } },
        ],
        responses: { 200: { description: 'Danh sách có phân trang' }, 403: { description: 'Không đủ quyền hạn' } },
      },
    },

    '/api/v1/orders/reviews/admin/{type}/{id}': {
      patch: {
        tags: ['5. Orders'],
        summary: 'Ẩn, hiện lại hoặc trả lời đánh giá (chỉ ADMIN)',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'type', in: 'path', required: true, schema: { type: 'string', enum: ['PRODUCT', 'ORDER'] } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  isHidden: { type: 'boolean' },
                  reply: { type: 'string', maxLength: 1000, description: 'Chuỗi rỗng = xoá câu trả lời' },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Đánh giá sau khi cập nhật' },
          403: { description: 'Không đủ quyền hạn' },
          404: { description: 'Không tìm thấy đánh giá' },
        },
      },
    },

    '/api/v1/orders/my': {
      get: {
        tags: ['5. Orders'],
        summary: 'Khách hàng xem lịch sử đơn hàng của mình',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'number', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'number', default: 10 } },
          { name: 'status', in: 'query', schema: { type: 'string' } },
          { name: 'statuses', in: 'query', description: 'Nhiều trạng thái, cách nhau dấu phẩy (vd. CONFIRMED,PAID)', schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Danh sách đơn hàng của người dùng đang đăng nhập' },
          401: { description: 'Chưa đăng nhập' },
        },
      },
    },

    '/api/v1/orders/{id}': {
      get: {
        tags: ['5. Orders'],
        summary: 'Xem chi tiết đơn hàng',
        description: 'BẢO MẬT: Khách hàng chỉ xem được đơn của mình (403 nếu xem đơn người khác). Branch Manager chỉ xem được đơn thuộc chi nhánh mình phụ trách.',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Thông tin chi tiết đơn hàng' },
          403: { description: 'Không có quyền truy cập đơn hàng này' },
          404: { description: 'Không tìm thấy đơn hàng' },
        },
      },
    },

    '/api/v1/orders/{id}/status': {
      patch: {
        tags: ['5. Orders'],
        summary: 'Cập nhật trạng thái đơn hàng (State Machine & Saga)',
        description: 'Tuân thủ nghiêm ngặt State Machine:\n- PENDING -> CONFIRMED hoặc CANCELLED\n- CONFIRMED (đơn COD) -> DELIVERING hoặc CANCELLED\n- PAID (đơn online) -> DELIVERING hoặc CANCELLED\n- DELIVERING -> SHIPPED hoặc CANCELLED (đơn COD chuyển SHIPPED là xác nhận đã thu tiền)\n- SHIPPED & CANCELLED: Trạng thái kết thúc (Terminal).\n\nKhi xác nhận đơn (PENDING -> CONFIRMED/PAID), Saga tự động gọi confirm-deduct kho. Khi huỷ đơn PENDING, Saga tự động gọi release-stock hoàn trả kho.',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['status'],
                properties: {
                  status: { type: 'string', enum: ['CONFIRMED', 'PAID', 'DELIVERING', 'SHIPPED', 'CANCELLED'], example: 'CONFIRMED' },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Cập nhật trạng thái thành công' },
          400: { description: 'Chuyển trạng thái không hợp lệ theo State Machine' },
          403: { description: 'Không có quyền thay đổi trạng thái đơn hàng' },
        },
      },
    },

    '/api/v1/orders/{id}/delivery-failure': {
      post: {
        tags: ['5. Orders'],
        summary: 'Báo giao không thành công',
        description: 'Đơn DELIVERING quay về CONFIRMED (COD) hoặc PAID (đã có tiền) để giao lại hoặc huỷ. Chỉ ADMIN, quản lý và nhân viên cùng chi nhánh.',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['reason'],
                properties: {
                  reason: { type: 'string', enum: ['UNREACHABLE', 'REFUSED', 'WRONG_ADDRESS', 'RESCHEDULED', 'OTHER'], example: 'UNREACHABLE' },
                  note: { type: 'string', maxLength: 200, description: 'Bắt buộc khi reason = OTHER' },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'Đơn đã quay về chờ giao' },
          400: { description: 'Đơn không ở trạng thái đang giao hoặc thiếu lý do' },
          403: { description: 'Không có quyền hoặc đơn thuộc chi nhánh khác' },
          409: { description: 'Đơn vừa được người khác cập nhật' },
        },
      },
    },
    '/api/v1/orders/{id}/activities': {
      get: {
        tags: ['5. Orders'],
        summary: 'Lịch sử xử lý đơn: ai làm bước nào, lúc nào',
        description: 'Chỉ ADMIN, quản lý và nhân viên cùng chi nhánh.',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Danh sách theo thứ tự thời gian' },
          403: { description: 'Khách hàng hoặc nhân viên chi nhánh khác' },
        },
      },
    },

    // ==========================================
    // 6. PAYMENT SERVICE ENDPOINTS
    // ==========================================
    '/api/v1/payments/create': {
      post: {
        tags: ['6. Payments'],
        summary: 'Tạo link thanh toán trực tuyến (VNPay, MoMo sandbox hoặc trang mô phỏng)',
        description: 'Đơn ATM và MOMO đi qua cổng VNPay và MoMo khi đã cấu hình; còn lại là trang mô phỏng gắn token JWT thời hạn 10 phút. BẢO MẬT: Bắt buộc xác thực chủ đơn hoặc ADMIN.',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['orderId', 'amount', 'method'],
                properties: {
                  orderId: { type: 'string', example: 'b6f4e667-15d9-43c2-8419-f5ce8c843c08' },
                  amount: { type: 'number', example: 70000 },
                  method: { type: 'string', enum: ['MOMO', 'ATM'], example: 'MOMO' },
                },
              },
            },
          },
        },
        responses: {
          201: {
            description: 'Link thanh toán mô phỏng',
            content: {
              'application/json': {
                example: {
                  success: true,
                  message: 'Đã tạo link thanh toán',
                  paymentUrl: 'http://localhost:8000/api/v1/payments/simulate-success/order-id?token=eyJ...',
                },
              },
            },
          },
          400: { description: 'Đơn hàng COD không được thanh toán trực tuyến' },
          403: { description: 'Không có quyền thanh toán đơn hàng này' },
        },
      },
    },

    '/api/v1/payments/vnpay/return': {
      get: {
        tags: ['6. Payments'],
        summary: 'Return URL của VNPay sandbox (trình duyệt khách quay về sau khi thanh toán)',
        description: 'Kiểm tra chữ ký HMAC-SHA512 (vnp_SecureHash), đối chiếu số tiền, nếu vnp_ResponseCode = 00 thì chuyển đơn PENDING -> CONFIRMED -> PAID (idempotent), rồi chuyển hướng về /orders/{orderId}?payment=success|failed|invalid|error. Công khai, không cần JWT.',
        parameters: [
          { name: 'vnp_TxnRef', in: 'query', required: true, schema: { type: 'string' }, description: '<orderId>-<hậu tố thời gian>' },
          { name: 'vnp_Amount', in: 'query', required: true, schema: { type: 'string' } },
          { name: 'vnp_ResponseCode', in: 'query', required: true, schema: { type: 'string' } },
          { name: 'vnp_SecureHash', in: 'query', required: true, schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'Trang HTML chuyển hướng về frontend' } },
      },
    },

    '/api/v1/payments/vnpay/ipn': {
      get: {
        tags: ['6. Payments'],
        summary: 'IPN của VNPay (máy chủ VNPay gọi máy chủ CSM báo kết quả giao dịch)',
        description: 'Trả JSON { RspCode, Message } theo chuẩn VNPay: 00 thành công, 01 không thấy đơn, 02 đơn đã xác nhận, 04 sai số tiền, 97 sai chữ ký, 99 lỗi khác.',
        responses: { 200: { description: '{ "RspCode": "00", "Message": "Confirm Success" }' } },
      },
    },

    '/api/v1/payments/momo/return': {
      get: {
        tags: ['6. Payments'],
        summary: 'Redirect URL của MoMo sandbox (trình duyệt khách quay về sau khi thanh toán)',
        description: 'Kiểm tra chữ ký HMAC-SHA256 (signature), đối chiếu số tiền, ghi sổ giao dịch, chuyển đơn sang PAID khi thành công, rồi chuyển hướng về /orders/{orderId}?payment=success|pending|failed|refund|invalid|error&gateway=momo. Công khai, không cần JWT.',
        parameters: [
          { name: 'orderId', in: 'query', required: true, schema: { type: 'string' }, description: '<orderId>-<hậu tố thời gian>' },
          { name: 'amount', in: 'query', required: true, schema: { type: 'string' } },
          { name: 'resultCode', in: 'query', required: true, schema: { type: 'string' } },
          { name: 'signature', in: 'query', required: true, schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'Trang HTML chuyển hướng về frontend' } },
      },
    },

    '/api/v1/payments/momo/ipn': {
      post: {
        tags: ['6. Payments'],
        summary: 'IPN của MoMo (máy chủ MoMo gọi máy chủ CSM báo kết quả giao dịch)',
        responses: {
          204: { description: 'Đã ghi nhận kết quả' },
          400: { description: 'Sai chữ ký, không tìm thấy đơn hoặc số tiền không khớp' },
          404: { description: 'Chưa cấu hình MoMo' },
          503: { description: 'Chưa cập nhật được đơn, job đối soát sẽ thử lại' },
        },
      },
    },

    '/api/v1/payments/simulate-success/{orderId}': {
      get: {
        tags: ['6. Payments'],
        summary: 'Trang HTML giao diện mô phỏng cổng thanh toán (GET redirect)',
        description: 'Endpoint dành cho trình duyệt khách hàng hiển thị giao diện xác nhận thanh toán mô phỏng. BẢO MẬT: GET KHÔNG ĐƯỢC PHÉP thay đổi trạng thái đơn hàng hay trừ kho.',
        parameters: [
          { name: 'orderId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'token', in: 'query', required: true, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Giao diện HTML trang thanh toán an toàn' },
          401: { description: 'Token xác thực thanh toán không hợp lệ hoặc đã hết hạn' },
        },
      },
    },

    '/api/v1/payments/simulate-confirm': {
      post: {
        tags: ['6. Payments'],
        summary: 'Xác nhận thanh toán mô phỏng (Chuyển trạng thái PAID & trừ kho)',
        description: 'Xác thực token JWT, kích hoạt Saga chuyển đơn hàng sang PAID và trừ tồn kho chính thức. Hỗ trợ Idempotency: nếu gọi lần thứ 2, giữ nguyên trạng thái và không trừ kho lặp lại.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['orderId', 'token'],
                properties: {
                  orderId: { type: 'string', example: 'b6f4e667-15d9-43c2-8419-f5ce8c843c08' },
                  token: { type: 'string', example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Thanh toán thành công hoặc kết quả Idempotent' },
          400: { description: 'Đơn hàng đã bị hủy hoặc phương thức COD không hợp lệ' },
          401: { description: 'Token không hợp lệ' },
        },
      },
    },
  };

  // Thiết lập đường dẫn Swagger UI: cả /docs và /api/v1/docs
  SwaggerModule.setup('docs', app, document, {
    customSiteTitle: 'CSM Microservices API Documentation',
    swaggerOptions: {
      persistAuthorization: true,
      docExpansion: 'list',
      filter: true,
    },
  });

  SwaggerModule.setup('api/v1/docs', app, document, {
    customSiteTitle: 'CSM Microservices API Documentation',
    swaggerOptions: {
      persistAuthorization: true,
      docExpansion: 'list',
      filter: true,
    },
  });
}

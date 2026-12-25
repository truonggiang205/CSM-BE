export type SeedProfileName = 'small' | 'standard' | 'large';

export interface SeedProfile {
  name: SeedProfileName;
  branchesActive: number; // max 5 active + 1 inactive
  staffCount: number;
  managerCount: number;
  customerCount: number;
  refreshTokenCount: number;
  emailVerificationCount: number;
  productCount: number; // tối đa bằng số sản phẩm trong catalog
  bannerCount: number;
  announcementCount: number;
  wishlistCount: number;
  voucherCount: number;
  comboCount: number;
  flashSaleCampaignCount: number;
  spinHistoryCount: number;
  orderCount: number;
  reviewCount: number;
  notificationCount: number;
  newsletterCount: number;
}

export const SEED_PROFILES: Record<SeedProfileName, SeedProfile> = {
  small: {
    name: 'small',
    branchesActive: 3,
    staffCount: 4,
    managerCount: 3,
    customerCount: 15,
    refreshTokenCount: 8,
    emailVerificationCount: 4,
    productCount: 32,
    bannerCount: 7,
    announcementCount: 5,
    wishlistCount: 20,
    voucherCount: 8,
    comboCount: 4,
    flashSaleCampaignCount: 2,
    spinHistoryCount: 8,
    orderCount: 24,
    reviewCount: 10,
    notificationCount: 18,
    newsletterCount: 12,
  },
  standard: {
    name: 'standard',
    branchesActive: 5,
    staffCount: 22,
    managerCount: 6,
    customerCount: 110,
    refreshTokenCount: 42,
    emailVerificationCount: 14,
    productCount: 226,
    bannerCount: 16,
    announcementCount: 12,
    wishlistCount: 180,
    voucherCount: 24,
    comboCount: 18,
    flashSaleCampaignCount: 8,
    spinHistoryCount: 85,
    orderCount: 360,
    reviewCount: 140,
    notificationCount: 220,
    newsletterCount: 80,
  },
  large: {
    name: 'large',
    branchesActive: 5,
    staffCount: 60,
    managerCount: 15,
    customerCount: 480,
    refreshTokenCount: 240,
    emailVerificationCount: 72,
    productCount: 226,
    bannerCount: 48,
    announcementCount: 36,
    wishlistCount: 1100,
    voucherCount: 100,
    comboCount: 84,
    flashSaleCampaignCount: 30,
    spinHistoryCount: 450,
    orderCount: 1950,
    reviewCount: 780,
    notificationCount: 1100,
    newsletterCount: 420,
  },
};

export function resolveSeedProfile(): SeedProfile {
  const arg = process.argv.find((a) => a.startsWith('--profile='));
  const raw = (arg ? arg.split('=')[1] : process.env.SEED_PROFILE || 'standard').toLowerCase();
  if (raw === 'small' || raw === 'standard' || raw === 'large') {
    return SEED_PROFILES[raw];
  }
  console.warn(`⚠️ Profile "${raw}" không hợp lệ, tự động dùng mặc định "standard".`);
  return SEED_PROFILES.standard;
}

/** Deterministic PRNG (mulberry32) để sinh dữ liệu ngẫu nhiên nhưng luôn tái lập giống hệt nhau */
export function createRng(seed = 20260404): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pickOne<T>(rng: () => number, list: readonly T[]): T {
  return list[Math.floor(rng() * list.length)];
}

export function pickWeighted<T>(rng: () => number, items: Array<{ value: T; weight: number }>): T {
  const total = items.reduce((s, i) => s + i.weight, 0);
  let r = rng() * total;
  for (const item of items) {
    r -= item.weight;
    if (r <= 0) return item.value;
  }
  return items[items.length - 1].value;
}

export function randInt(rng: () => number, min: number, max: number): number {
  return Math.floor(rng() * (max - min + 1)) + min;
}

/** Bỏ dấu tiếng Việt để tạo email thực tế từ tên */
export function toAsciiSlug(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '');
}

const LAST_NAMES = [
  'Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Huỳnh', 'Phan', 'Vũ', 'Võ', 'Đặng',
  'Bùi', 'Đỗ', 'Hồ', 'Ngô', 'Dương', 'Lý', 'Trương', 'Đinh', 'Lâm', 'Mai',
];
const MIDDLE_NAMES = [
  'Minh', 'Quốc', 'Hoàng', 'Thanh', 'Thị', 'Ngọc', 'Phương', 'Gia', 'Anh', 'Đức',
  'Bảo', 'Thảo', 'Quỳnh', 'Thu', 'Khánh', 'Hải', 'Nhật', 'Tấn', 'Mỹ', 'Xuân',
];
const FIRST_NAMES = [
  'An', 'Bình', 'Châu', 'Dũng', 'Duyên', 'Giang', 'Hà', 'Hân', 'Hiếu', 'Hùng',
  'Huy', 'Khánh', 'Khoa', 'Khôi', 'Lan', 'Linh', 'Long', 'Mai', 'Nam', 'Nga',
  'Ngân', 'Nguyên', 'Nhi', 'Nhung', 'Phát', 'Phong', 'Phúc', 'Quân', 'Quang', 'Sơn',
  'Tâm', 'Tân', 'Thảo', 'Thịnh', 'Thư', 'Tiến', 'Trang', 'Trinh', 'Trung', 'Tú',
  'Tuấn', 'Tùng', 'Uyên', 'Vân', 'Việt', 'Vinh', 'Vy', 'Yến',
];
// Tên miền dành riêng cho ví dụ (RFC 2606): thư gửi nhầm từ dữ liệu demo không tới người thật
const EMAIL_DOMAINS = ['example.com', 'example.net', 'example.org'];
const PHONE_PREFIXES = ['090', '091', '093', '094', '096', '097', '098', '086', '083', '085', '070', '079', '032', '035', '038'];

export function generateVietnameseName(rng: () => number): string {
  return `${pickOne(rng, LAST_NAMES)} ${pickOne(rng, MIDDLE_NAMES)} ${pickOne(rng, FIRST_NAMES)}`;
}

export function generateVietnamesePhone(rng: () => number): string {
  const prefix = pickOne(rng, PHONE_PREFIXES);
  const rest = String(randInt(rng, 1000000, 9999999));
  return `${prefix}${rest}`;
}

export function generateRealisticEmail(fullName: string, index: number, rng: () => number, forceDomain?: string): string {
  const slug = toAsciiSlug(fullName);
  const domain = forceDomain || pickOne(rng, EMAIL_DOMAINS);
  return `${slug}.${index}@${domain}`;
}

/**
 * Sinh ngày tạo phân bố thực tế theo nhiều khoảng thời gian:
 * - 12% trong hôm nay
 * - 23% trong 7 ngày gần nhất
 * - 30% trong 30 ngày gần nhất
 * - 25% trong 3–6 tháng gần nhất (31–180 ngày)
 * - 10% cũ hơn 6 tháng (181–300 ngày)
 */
export function generateDistributedPastDate(rng: () => number): Date {
  const bucket = pickWeighted(rng, [
    { value: 'today', weight: 12 },
    { value: '7d', weight: 23 },
    { value: '30d', weight: 30 },
    { value: '6m', weight: 25 },
    { value: 'old', weight: 10 },
  ]);
  const now = Date.now();
  let hoursAgo = 1;
  switch (bucket) {
    case 'today':
      hoursAgo = randInt(rng, 1, 12);
      break;
    case '7d':
      hoursAgo = randInt(rng, 24, 7 * 24);
      break;
    case '30d':
      hoursAgo = randInt(rng, 8 * 24, 30 * 24);
      break;
    case '6m':
      hoursAgo = randInt(rng, 31 * 24, 180 * 24);
      break;
    case 'old':
      hoursAgo = randInt(rng, 181 * 24, 300 * 24);
      break;
  }
  return new Date(now - hoursAgo * 3_600_000 - randInt(rng, 0, 59) * 60_000);
}

/** Danh mục ảnh Unsplash đa dạng theo từng nhóm ngành hàng cửa hàng tiện lợi */
export const CATEGORY_IMAGE_POOLS: Record<string, string[]> = {
  coffee_tea: [
    'https://images.unsplash.com/photo-1558857563-b371033873b8?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1461023058943-07fcbe16d735?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1556679343-c7306c1976bc?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1517701550927-30cf4ba1dba5?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?auto=format&fit=crop&w=600&q=80',
  ],
  soft_drinks: [
    'https://images.unsplash.com/photo-1548839140-29a749e1cf4d?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1622543925917-763c34d1a86e?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1600271886742-f049cd451bba?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1581006852262-e4307cf6283a?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1527960471264-932f39eb5846?auto=format&fit=crop&w=600&q=80',
  ],
  snacks: [
    'https://images.unsplash.com/photo-1566478989037-eec170784d0b?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1558961363-fa8fdf82db35?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1499636136210-6f4ee915583e?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1511381939415-e44015466834?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1508061253366-f7da158b6d46?auto=format&fit=crop&w=600&q=80',
  ],
  fast_food: [
    'https://images.unsplash.com/photo-1612929633738-8fe44f7ec841?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1585032226651-759b368d7246?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1579871494447-9811cf80d66c?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1528735602780-2552fd46c7af?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1563245372-f21724e3856d?auto=format&fit=crop&w=600&q=80',
  ],
  dairy: [
    'https://images.unsplash.com/photo-1550583724-b2692b85b150?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1488477181946-6428a0291777?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1600788886242-5c96aabe3757?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1517578239113-b03992dcdd25?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1563636619-e9143da7973b?auto=format&fit=crop&w=600&q=80',
  ],
  personal_care: [
    'https://images.unsplash.com/photo-1584308666744-24d5c474f2ae?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1584483766114-2cea6facdf57?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1584634731339-252c581abfc5?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1559591937-e6821489b449?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1556228720-195a672e8a03?auto=format&fit=crop&w=600&q=80',
  ],
  bakery_fresh: [
    'https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1555507036-ab1f4038808a?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1610832958506-aa56368176cf?auto=format&fit=crop&w=600&q=80',
  ],
  household: [
    'https://images.unsplash.com/photo-1583947215259-38e31be8751f?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1585421514738-01798e348b17?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1513885535751-8b9238bd345a?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1563805042-7684c019e1cb?auto=format&fit=crop&w=600&q=80',
  ],
};

/** Địa chỉ nhận hàng minh hoạ tại TP.HCM cho đơn hàng demo */
export const DELIVERY_ADDRESSES = [
  '12 Nguyễn Huệ, Phường Bến Nghé, Quận 1, TP.HCM',
  '45 Lý Tự Trọng, Phường Bến Thành, Quận 1, TP.HCM',
  '88 Nguyễn Thị Thập, Phường Tân Hưng, Quận 7, TP.HCM',
  '150 Huỳnh Tấn Phát, Phường Tân Thuận Đông, Quận 7, TP.HCM',
  '27 Bạch Đằng, Phường 15, Quận Bình Thạnh, TP.HCM',
  '61 Đinh Bộ Lĩnh, Phường 26, Quận Bình Thạnh, TP.HCM',
  '33 Cách Mạng Tháng Tám, Phường 5, Quận 3, TP.HCM',
  '102 Trường Chinh, Phường 12, Quận Tân Bình, TP.HCM',
  '19 Hoàng Hoa Thám, Phường 13, Quận Tân Bình, TP.HCM',
  '01 Võ Văn Ngân, Phường Linh Chiểu, TP. Thủ Đức, TP.HCM',
];

export const DELIVERY_NOTES = [
  'Gọi trước khi giao giúp mình.',
  'Giao giờ hành chính, gửi ở quầy lễ tân.',
  'Cho mình xin thêm ống hút.',
  'Nhà trong hẻm, tới đầu hẻm gọi mình ra lấy.',
];

export const REVIEW_COMMENTS_BY_RATING: Record<number, string[]> = {
  5: [
    'Giao hàng cực kỳ nhanh, đồ uống vẫn còn lạnh và đóng gói rất kỹ.',
    'Sản phẩm mới, hạn sử dụng xa, nhân viên giao hàng thân thiện lịch sự.',
    'Đặt combo sáng tiết kiệm hẳn, bánh mì nóng giòn, cà phê đậm vị.',
    'Ứng dụng đặt hàng mượt, áp mã giảm giá dễ dàng, sẽ ủng hộ dài dài.',
    'Cơm nắm tươi ngon, nhận hàng đúng hẹn trong 20 phút, rất hài lòng!',
  ],
  4: [
    'Đồ ăn ngon và đủ món, chỉ hơi chậm khoảng 5 phút vào giờ trưa cao điểm.',
    'Giá cả hợp lý, sản phẩm đóng gói cẩn thận, giao hàng ổn.',
    'Rất tiện lợi khi cần mua đồ khuya, mong cửa hàng bổ sung thêm nhiều vị snack.',
    'Chất lượng tốt, mã freeship giúp tiết kiệm khá nhiều chi phí.',
  ],
  3: [
    'Sản phẩm tạm ổn đúng mô tả, thời gian giao hàng ở mức trung bình.',
    'Đồ uống hơi ngọt so với khẩu vị của mình, lần sau sẽ ghi chú ít đường.',
    'Đóng gói ổn nhưng một số món mình muốn mua lại hết hàng ở chi nhánh gần nhà.',
  ],
  2: [
    'Giao hàng hơi lâu vào giờ tan tầm, đá trong ly trà sữa đã tan bớt.',
    'Thiếu ống hút kèm theo đơn, mong nhân viên kiểm tra kỹ hơn khi đóng gói.',
  ],
  1: [
    'Đơn hàng bị trễ khá lâu và hộp bánh hơi móp nhẹ khi nhận, cần cải thiện khâu vận chuyển.',
  ],
};

/** Nhận xét về riêng một sản phẩm (không nhắc tới giao hàng hay cả đơn) */
export const PRODUCT_REVIEW_COMMENTS_BY_RATING: Record<number, string[]> = {
  5: [
    'Đúng vị mình thích, hạn sử dụng còn xa, sẽ mua lại.',
    'Chất lượng tốt so với giá, cả nhà mình đều thích.',
    'Hàng mới, bao bì nguyên vẹn, dùng rất ổn.',
    'Mua nhiều lần rồi, lần nào chất lượng cũng như nhau.',
  ],
  4: [
    'Dùng ổn, giá hợp lý, chỉ mong có thêm loại lớn hơn.',
    'Chất lượng tốt, vị hơi khác lần trước một chút nhưng vẫn ngon.',
    'Đáng tiền, để sẵn ở nhà rất tiện.',
  ],
  3: ['Tạm ổn, đúng như mô tả, không có gì nổi bật.', 'Chất lượng bình thường so với giá.'],
  2: ['Không hợp khẩu vị của mình lắm, chắc sẽ thử loại khác.', 'Ít hơn mình tưởng so với giá.'],
  1: ['Bao bì bị móp khi mở ra, mình không hài lòng với sản phẩm này.'],
};

/** Chia mảng thành các lô nhỏ để bulk insert nhanh và tránh vượt giới hạn max_allowed_packet */
export function chunkArray<T>(arr: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

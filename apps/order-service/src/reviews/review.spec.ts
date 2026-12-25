import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ReviewController } from './review.controller';
import { ModerateReviewDto, SaveProductReviewDto } from './review.dto';
import { toPublicName } from './review.service';

const errorsOf = (cls: any, body: object) => validateSync(plainToInstance(cls, body) as object).map((e) => e.property);

describe('Đánh giá sản phẩm', () => {
  it('viết tắt tên khách khi hiện công khai', () => {
    expect(toPublicName('  Nguyễn Văn  an ')).toBe('Nguyễn Văn A.');
    expect(toPublicName('khachhang99')).toBe('kh***');
    expect(toPublicName(' ')).toBe('KH***');
  });

  it('chặn số sao sai và nội dung trống', () => {
    expect(errorsOf(SaveProductReviewDto, { rating: 5, comment: ' Ngon ' })).toEqual([]);
    for (const rating of [0, 6, 4.5, '5', undefined]) {
      expect(errorsOf(SaveProductReviewDto, { rating, comment: 'Ngon' })).toEqual(['rating']);
    }
    expect(errorsOf(SaveProductReviewDto, { rating: 5, comment: '   ' })).toEqual(['comment']);
    expect(errorsOf(SaveProductReviewDto, { rating: 5, comment: 'a'.repeat(1001) })).toEqual(['comment']);
    expect(errorsOf(ModerateReviewDto, { isHidden: 'false' })).toEqual(['isHidden']);
  });

  it('chỉ ADMIN xem và xử lý được danh sách kiểm duyệt', () => {
    const service = { listForAdmin: jest.fn(), moderate: jest.fn() };
    const controller = new ReviewController(service as any);
    for (const role of ['CUSTOMER', 'STAFF', 'BRANCH_MANAGER']) {
      const req = { user: { id: 'u1', role } };
      expect(() => controller.listForAdmin({}, req)).toThrow('Chỉ quản trị viên');
      expect(() => controller.moderate('PRODUCT', 'r1', { isHidden: true }, req)).toThrow('Chỉ quản trị viên');
    }
    const admin = { user: { id: 'a1', role: 'ADMIN', email: 'admin@csm.vn' } };
    expect(() => controller.moderate('KHAC', 'r1', {}, admin)).toThrow('PRODUCT hoặc ORDER');
    controller.moderate('ORDER', 'r1', { reply: 'Cảm ơn' }, admin);
    expect(service.moderate).toHaveBeenCalledTimes(1);
    expect(service.moderate).toHaveBeenCalledWith('ORDER', 'r1', { reply: 'Cảm ơn' }, 'admin@csm.vn');
  });
});

import { MigrationInterface, QueryRunner } from 'typeorm';

/** Ảnh minh hoạ chung mà dữ liệu mẫu từng gán cho combo, không chụp đúng các món bên trong. */
const STOCK_PHOTOS = [
  'https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?auto=format&fit=crop&w=800&q=80',
  'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80',
  'https://images.unsplash.com/photo-1621939514649-280e2ee25f60?auto=format&fit=crop&w=800&q=80',
  'https://images.unsplash.com/photo-1543168256-418811576931?auto=format&fit=crop&w=800&q=80',
];

const DESCRIPTIONS: Record<string, string> = {
  'Combo Sáng Năng Động': 'Bữa sáng gọn nhẹ có bánh và đồ uống, sẵn sàng cho ngày mới.',
  'Combo Trưa Nhanh Gọn': 'Bữa trưa no bụng chỉ trong vài phút, có sẵn nước uống đi kèm.',
  'Combo Ăn Vặt Cày Phim': 'Bánh kẹo và nước uống cho buổi xem phim cùng bạn bè.',
  'Combo Tiệc Nhẹ Văn Phòng': 'Đồ ăn nhẹ và đồ uống để chia nhau trong giờ giải lao.',
  'Combo Học Bài Đêm Khuya': 'Đồ uống tỉnh táo cùng món ăn vặt cho buổi học khuya.',
  'Combo Giải Nhiệt Mùa Hè': 'Các loại nước uống giải khát cho ngày nắng nóng.',
  'Combo Sữa Mỗi Ngày': 'Sữa và sản phẩm từ sữa cho cả nhà dùng mỗi ngày.',
  'Combo Bếp Gia Đình': 'Những món bếp nhà nào cũng cần, mua một lần cho tiện.',
  'Combo Cà Phê & Bánh Ngọt': 'Đồ uống nóng dùng kèm bánh, hợp cho bữa sáng hoặc giờ nghỉ.',
  'Combo Picnic Cuối Tuần': 'Đồ ăn và nước uống gọn nhẹ, tiện mang theo khi đi chơi.',
  'Combo Mì Cay & Nước Ngọt': 'Món mì nóng hổi dùng cùng nước uống mát lạnh.',
  'Combo Sữa & Snack Bé Yêu': 'Sữa và bánh kẹo cho bữa phụ của bé.',
  'Combo Dọn Nhà Sạch Bong': 'Đồ giặt giũ và vệ sinh nhà cửa trong một lần mua.',
  'Combo Thức Khuya Chạy Deadline': 'Đồ uống tỉnh táo và món ăn nhanh cho đêm làm việc dài.',
  'Combo Trà Chiều Thư Giãn': 'Đồ uống và bánh kẹo cho giờ nghỉ buổi chiều.',
  'Combo Bữa Xế Nạp Năng Lượng': 'Bánh và sữa cho bữa xế nhanh gọn.',
  'Combo Góc Học Tập': 'Đồ dùng học tập và tiện ích cho góc học của bạn.',
};

/**
 * Sửa combo của dữ liệu mẫu: bỏ ảnh sai món (web tự ghép ảnh từ các món thật) và thay mô tả tự sinh
 * "Gồm 1x ... + 2x ..." vì trang combo đã liệt kê từng món. Chỉ đụng tới đúng ảnh và câu mô tả
 * do seed tạo ra; combo admin tự đặt ảnh hoặc tự viết mô tả giữ nguyên.
 */
export class CleanSeedComboContent1710000000041 implements MigrationInterface {
  name = 'CleanSeedComboContent1710000000041';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE \`combos\` SET \`image_url\` = NULL WHERE \`image_url\` IN (${STOCK_PHOTOS.map(() => '?').join(', ')})`,
      STOCK_PHOTOS,
    );
    const combos: Array<{ id: string; name: string }> = await queryRunner.query(
      "SELECT `id`, `name` FROM `combos` WHERE `description` LIKE 'Gồm %x % Tiết kiệm hơn so với mua lẻ.'",
    );
    for (const combo of combos) {
      // Bộ dữ liệu lớn thêm số vào cuối tên: "Combo Ăn Vặt Cày Phim 2"
      const description = DESCRIPTIONS[combo.name.replace(/ \d+$/, '')] ?? null;
      await queryRunner.query('UPDATE `combos` SET `description` = ? WHERE `id` = ?', [description, combo.id]);
    }
  }

  public async down(): Promise<void> {
    // Không khôi phục ảnh sai món và mô tả lặp lại danh sách món.
  }
}

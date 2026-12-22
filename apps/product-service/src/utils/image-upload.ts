import { BadRequestException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

export const MAX_IMAGE_SIZE = 2 * 1024 * 1024; // 2MB

/** Chữ ký đầu tệp (magic bytes) để chặn file giả đuôi ảnh */
function looksLikeImage(buf: Buffer | undefined, ext: string): boolean {
  if (!buf || buf.length < 12) return false;
  if (ext === '.png') return buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (ext === '.webp') return buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

/** Kiểm tra dung lượng, đuôi tệp, MIME và nội dung ảnh. Trả về đuôi đã chuẩn hoá (.jpg/.png/.webp). */
export function validateImage(file?: Express.Multer.File): string {
  if (!file) {
    throw new BadRequestException('Vui lòng tải lên tệp hình ảnh');
  }

  if (file.size > MAX_IMAGE_SIZE) {
    throw new BadRequestException('Dung lượng ảnh vượt quá 2MB');
  }

  const allowed: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
  };

  const ext = path.extname(file.originalname || '').toLowerCase();
  const mime = (file.mimetype || '').toLowerCase();

  if (!allowed[ext] || allowed[ext] !== mime) {
    throw new BadRequestException('Chỉ chấp nhận tệp định dạng JPG, PNG hoặc WEBP');
  }

  if (!looksLikeImage(file.buffer, ext)) {
    throw new BadRequestException('Nội dung tệp không phải ảnh hợp lệ');
  }

  return ext === '.jpeg' ? '.jpg' : ext;
}

/**
 * Kiểm tra định dạng/dung lượng ảnh và lưu vào UPLOAD_DIR với tên ngẫu nhiên.
 * Trả về đường dẫn tương đối dạng /uploads/<uuid>.<ext>.
 */
export async function saveUploadedImage(file?: Express.Multer.File): Promise<string> {
  const normalizedExt = validateImage(file);
  const randomFilename = `${crypto.randomUUID()}${normalizedExt}`;

  const uploadDir = path.resolve(process.env.UPLOAD_DIR || path.resolve(process.cwd(), 'uploads'));
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }

  const targetFilePath = path.resolve(uploadDir, randomFilename);
  if (!targetFilePath.startsWith(uploadDir + path.sep)) {
    throw new BadRequestException('Đường dẫn lưu tệp không hợp lệ');
  }

  await fs.promises.writeFile(targetFilePath, file!.buffer);
  return `/uploads/${randomFilename}`;
}

import { BadRequestException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

/** Ảnh minh chứng đóng gói / giao hàng của đơn: tối đa 3 ảnh mỗi bước, mỗi ảnh ≤ 2MB */
export const MAX_PROOF_SIZE = 2 * 1024 * 1024;
export const MAX_PROOF_FILES = 3;
export const PROOF_PREFIX = 'proof-';

const ALLOWED: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

/** Chữ ký đầu tệp (magic bytes) để chặn file giả đuôi ảnh */
function looksLikeImage(buf: Buffer, ext: string): boolean {
  if (!buf || buf.length < 12) return false;
  if (ext === '.png') return buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (ext === '.jpg' || ext === '.jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (ext === '.webp') return buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  return false;
}

/** Thư mục lưu ảnh dùng chung với api-gateway (biến UPLOAD_DIR) */
export function getUploadDir(): string {
  return path.resolve(process.env.UPLOAD_DIR || path.resolve(process.cwd(), 'uploads'));
}

/** Kiểm tra toàn bộ ảnh trước, rồi mới lưu, để không để lại file rác khi 1 ảnh sai */
export async function saveProofImages(files?: Express.Multer.File[]): Promise<string[]> {
  if (!files || files.length === 0) {
    throw new BadRequestException('Vui lòng chọn ít nhất 1 ảnh minh chứng');
  }
  if (files.length > MAX_PROOF_FILES) {
    throw new BadRequestException(`Tối đa ${MAX_PROOF_FILES} ảnh mỗi lần`);
  }
  for (const file of files) {
    if (file.size > MAX_PROOF_SIZE) {
      throw new BadRequestException('Dung lượng ảnh vượt quá 2MB');
    }
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (!ALLOWED[ext] || ALLOWED[ext] !== mime || !looksLikeImage(file.buffer, ext)) {
      throw new BadRequestException('Chỉ chấp nhận ảnh JPG, PNG hoặc WEBP');
    }
  }

  const uploadDir = getUploadDir();
  await fs.promises.mkdir(uploadDir, { recursive: true });
  const urls: string[] = [];
  for (const file of files) {
    const ext = path.extname(file.originalname).toLowerCase();
    const filename = `${PROOF_PREFIX}${crypto.randomUUID()}${ext === '.jpeg' ? '.jpg' : ext}`;
    const target = path.resolve(uploadDir, filename);
    if (!target.startsWith(uploadDir + path.sep)) {
      throw new BadRequestException('Đường dẫn lưu tệp không hợp lệ');
    }
    await fs.promises.writeFile(target, file.buffer);
    urls.push(`/uploads/${filename}`);
  }
  return urls;
}

/** Đường dẫn an toàn tới ảnh minh chứng (chỉ tên proof-*, không cho path traversal) */
export function resolveProofPath(filename: string): string | null {
  if (!filename || !filename.startsWith(PROOF_PREFIX)) return null;
  const safe = path.basename(filename);
  if (safe !== filename || filename.includes('..')) return null;
  const uploadDir = getUploadDir();
  const target = path.resolve(uploadDir, safe);
  return target.startsWith(uploadDir + path.sep) ? target : null;
}

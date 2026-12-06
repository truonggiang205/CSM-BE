import { Controller, Get, NotFoundException, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import * as fs from 'fs';
import { resolveProofPath } from './utils/proof-storage';

/**
 * Phục vụ ảnh minh chứng đơn hàng khi chạy dev không có volume dùng chung
 * (api-gateway dự phòng gọi sang đây nếu không thấy file "proof-*" trên đĩa của nó).
 */
@Controller('uploads')
export class ProofFileController {
  @Get(':filename')
  getProof(@Param('filename') filename: string, @Res() res: Response) {
    const target = resolveProofPath(filename);
    if (!target || !fs.existsSync(target)) {
      throw new NotFoundException('Không tìm thấy ảnh');
    }
    return res.sendFile(target);
  }
}

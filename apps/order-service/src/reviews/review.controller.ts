import { BadRequestException, Body, Controller, ForbiddenException, Get, Param, Patch, Put, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { AdminReviewQueryDto, ModerateReviewDto, PublicReviewQueryDto, REVIEW_TYPES, ReviewType, SaveProductReviewDto } from './review.dto';
import { ReviewService } from './review.service';

/** Đánh giá sản phẩm của khách và phần kiểm duyệt của admin. Đường dẫn /public/* không cần đăng nhập. */
@Controller('orders/reviews')
export class ReviewController {
  constructor(private readonly reviews: ReviewService) {}

  private assertAdmin(req: any) {
    if (req.user?.role !== 'ADMIN') {
      throw new ForbiddenException('Chỉ quản trị viên được quản lý đánh giá');
    }
  }

  @Get('public/products')
  getRatings() {
    return this.reviews.getRatings();
  }

  @Get('public/products/:productId')
  getProductReviews(@Param('productId') productId: string, @Query() query: PublicReviewQueryDto) {
    return this.reviews.getProductReviews(productId, query);
  }

  @UseGuards(JwtAuthGuard)
  @Get('my')
  getMyReviews(@Req() req: any) {
    return this.reviews.getMyReviews(String(req.user.id));
  }

  @UseGuards(JwtAuthGuard)
  @Get('my/:productId')
  getMyProductReview(@Param('productId') productId: string, @Req() req: any) {
    return this.reviews.getMyProductReview(String(req.user.id), productId);
  }

  @UseGuards(JwtAuthGuard)
  @Put('my/:productId')
  saveMyProductReview(@Param('productId') productId: string, @Body() body: SaveProductReviewDto, @Req() req: any) {
    return this.reviews.saveProductReview(req.user, productId, body);
  }

  @UseGuards(JwtAuthGuard)
  @Get('admin')
  listForAdmin(@Query() query: AdminReviewQueryDto, @Req() req: any) {
    this.assertAdmin(req);
    return this.reviews.listForAdmin(query);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('admin/:type/:id')
  moderate(@Param('type') type: string, @Param('id') id: string, @Body() body: ModerateReviewDto, @Req() req: any) {
    this.assertAdmin(req);
    if (!REVIEW_TYPES.includes(type as ReviewType)) {
      throw new BadRequestException('Loại đánh giá chỉ nhận PRODUCT hoặc ORDER');
    }
    return this.reviews.moderate(type as ReviewType, id, body, req.user.email || String(req.user.id));
  }
}

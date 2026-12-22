import { Category } from '../../../apps/product-service/src/entities/category.entity';
import { Product } from '../../../apps/product-service/src/entities/product.entity';
import { Banner, BANNER_PLACEMENTS, BannerPlacement } from '../../../apps/product-service/src/entities/banner.entity';
import { Announcement, ANNOUNCEMENT_TONES, AnnouncementTone } from '../../../apps/product-service/src/entities/announcement.entity';
import { HomeLayout, HOME_BLOCK_KEYS } from '../../../apps/product-service/src/entities/home-layout.entity';
import { HomeSection, HOME_SECTION_TYPES, HomeSectionType } from '../../../apps/product-service/src/entities/home-section.entity';
import { HomeSectionItem } from '../../../apps/product-service/src/entities/home-section-item.entity';
import { WishlistItem } from '../../../apps/product-service/src/entities/wishlist.entity';
import { REALISTIC_CATEGORIES, REALISTIC_PRODUCT_CATALOG } from '../catalog/products.catalog';
import { daysFromNow, MEDIA, seedUuid } from '../config';
import { chunkArray, createRng, generateDistributedPastDate, pickOne, randInt } from '../generators';
import { SeedContext } from '../types';
import { validateProductCatalog } from '../validator';

export async function seedProductModule(ctx: SeedContext): Promise<void> {
  const { profile, rng } = ctx;
  const admin = ctx.usersByEmail.get('admin@csm.vn');
  const managerQ1 = ctx.usersByEmail.get('manager.q1@csm.vn');

  // Kiểm tra tính hợp lý của toàn bộ catalog trước khi ghi vào DB (Mục 14.7)
  const sanityIssues = validateProductCatalog(REALISTIC_CATEGORIES, REALISTIC_PRODUCT_CATALOG);
  const errors = sanityIssues.filter((i) => i.severity === 'ERROR');
  if (errors.length > 0) {
    for (const err of errors) {
      console.error(`❌ [SanityCheck] ${err.entity} (${err.key}): ${err.message}`);
    }
    throw new Error(`Phát hiện ${errors.length} lỗi bất hợp lý trong catalog sản phẩm. Đã dừng seed.`);
  }

  await ctx.ds.product.transaction(async (em) => {
    const catRepo = em.getRepository(Category);
    const prodRepo = em.getRepository(Product);
    const bannerRepo = em.getRepository(Banner);
    const annRepo = em.getRepository(Announcement);
    const layoutRepo = em.getRepository(HomeLayout);
    const secRepo = em.getRepository(HomeSection);
    const secItemRepo = em.getRepository(HomeSectionItem);
    const wishRepo = em.getRepository(WishlistItem);

    // 1. Categories (12 danh mục thực tế chuẩn cửa hàng tiện lợi)
    let catCreated = 0;
    let catSkipped = 0;
    for (const def of REALISTIC_CATEGORIES) {
      let cat = await catRepo.findOne({ where: { name: def.name } });
      if (!cat) {
        cat = await catRepo.save(catRepo.create({ name: def.name, description: def.description as any }));
        catCreated++;
      } else {
        catSkipped++;
      }
      ctx.categoriesByName.set(cat.name, cat);
    }

    ctx.reports.push({
      database: 'csm_product',
      table: 'categories',
      created: catCreated,
      skipped: catSkipped,
      total: await catRepo.count(),
      notes: `${REALISTIC_CATEGORIES.length} danh mục thực tế (có cả description=NULL)`,
    });

    // 2. Products (100% sản phẩm thực tế đã kiểm chứng tính đồng nhất thương hiệu, quy cách, giá bán)
    const prodRng = createRng(20260404 + 201);
    const existingProds = await prodRepo.find({ relations: ['category'] });
    const existingBySku = new Map(existingProds.map((p) => [p.sku, p]));

    let prodCreated = 0;
    let prodSkipped = 0;

    for (const spec of REALISTIC_PRODUCT_CATALOG) {
      const cat = ctx.categoriesByName.get(spec.categoryName)!;
      const createdAt = generateDistributedPastDate(prodRng);
      const existing = existingBySku.get(spec.sku);

      if (!existing) {
        await prodRepo.save(
          prodRepo.create({
            id: seedUuid(`prod:${spec.sku}`),
            sku: spec.sku,
            name: spec.name,
            description: spec.description as any,
            base_price: spec.base_price,
            image_url: spec.image_url as any,
            is_featured: spec.is_featured,
            is_active: spec.is_active,
            curator_note: spec.curator_note,
            details: spec.details,
            category: cat,
            created_at: createdAt,
          }),
        );
        prodCreated++;
      } else {
        // Đồng bộ lại thông tin chuẩn (tên, giá, ảnh, danh mục, chi tiết) cho đúng catalog đã xác minh
        const needsSync =
          existing.name !== spec.name ||
          Number(existing.base_price) !== spec.base_price ||
          (existing.image_url || null) !== (spec.image_url || null) ||
          existing.category?.id !== cat.id;
        if (needsSync) {
          existing.name = spec.name;
          existing.description = spec.description as any;
          existing.base_price = spec.base_price;
          existing.image_url = spec.image_url as any;
          existing.is_featured = spec.is_featured;
          existing.is_active = spec.is_active;
          existing.curator_note = spec.curator_note;
          existing.details = spec.details;
          existing.category = cat;
          await prodRepo.save(existing);
        }
        prodSkipped++;
      }
    }

    const allProds = await prodRepo.find({ relations: ['category'] });
    for (const p of allProds) {
      ctx.productsBySku.set(p.sku, p);
      if (p.is_active) ctx.activeProducts.push(p);
    }

    const verifiedCount = REALISTIC_PRODUCT_CATALOG.filter((p) => p.confidence === 'Verified').length;
    const estimatedCount = REALISTIC_PRODUCT_CATALOG.filter((p) => p.confidence === 'Estimated').length;
    const assumedCount = REALISTIC_PRODUCT_CATALOG.filter((p) => p.confidence === 'Assumed').length;

    ctx.reports.push({
      database: 'csm_product',
      table: 'products',
      created: prodCreated,
      skipped: prodSkipped,
      total: allProds.length,
      notes: `Catalog thực tế ${REALISTIC_PRODUCT_CATALOG.length} SP (${verifiedCount} Verified, ${estimatedCount} Estimated, ${assumedCount} Assumed)`,
    });

    // 3. Banners (đủ 4 placement, active/inactive, global & branch)
    const existingBannerIds = new Set((await bannerRepo.find({ select: ['id'] })).map((b) => b.id));
    const bannerPool = Object.values(MEDIA.banners);
    const bannersToInsert: any[] = [];
    for (let i = 0; i < profile.bannerCount; i++) {
      const id = seedUuid(`banner:v2:${i}`);
      if (existingBannerIds.has(id)) continue;
      const placement: BannerPlacement = BANNER_PLACEMENTS[i % BANNER_PLACEMENTS.length];
      const isInactive = i % 5 === 4;
      const branchId = i % 3 === 2 ? `br-0${(i % profile.branchesActive) + 1}` : null;
      bannersToInsert.push({
        id,
        placement,
        title:
          placement === 'HOME_HERO'
            ? `Ưu Đãi Tiện Lợi CSM Đợt ${i + 1}`
            : placement === 'PRODUCTS_TOP'
              ? `Khám Phá Danh Mục Nổi Bật #${i + 1}`
              : placement === 'CART'
                ? `Freeship Đơn Từ 100.000đ (#${i + 1})`
                : `Quà Chào Bạn Mới Tại CSM (#${i + 1})`,
        highlight: i % 4 === 0 ? null : `Giảm Đến ${15 + (i % 4) * 10}%`,
        badge: i % 3 === 0 ? null : placement === 'POPUP' ? 'QUÀ TẶNG' : 'HOT DEAL',
        description: i % 5 === 0 ? null : 'Đặt giao nhanh trong 30 phút từ chi nhánh CSM gần nhất.',
        image_url: bannerPool[i % bannerPool.length],
        link_url:
          i % 4 === 3
            ? null
            : placement === 'PRODUCTS_TOP'
              ? i % 2 === 0
                ? '/deals?tab=combo'
                : '/explore'
              : placement === 'CART' || placement === 'POPUP'
                ? '/deals'
                : i % 2 === 0
                  ? '/deals'
                  : '/products',
        cta_text: i % 4 === 3 ? null : 'Xem ngay',
        sort_order: i + 1,
        is_active: !isInactive,
        start_at: i % 2 === 0 ? daysFromNow(-randInt(rng, 1, 15)) : null,
        end_at: isInactive ? daysFromNow(-2) : i % 2 === 0 ? daysFromNow(randInt(rng, 10, 45)) : null,
        branch_id: branchId,
        click_count: isInactive ? 0 : randInt(rng, 12, 450),
        created_by: i % 6 === 0 ? null : branchId ? managerQ1?.id || null : admin?.id || null,
      });
    }
    for (const chunk of chunkArray(bannersToInsert, 25)) {
      await bannerRepo.createQueryBuilder().insert().into(Banner).values(chunk).orIgnore().execute();
    }
    ctx.reports.push({
      database: 'csm_product',
      table: 'banners',
      created: bannersToInsert.length,
      skipped: profile.bannerCount - bannersToInsert.length,
      total: await bannerRepo.count(),
      notes: 'Đủ 4 placement, active/inactive, global & branch, click_count thực tế',
    });

    // 4. Announcements (đủ 5 tone)
    const existingAnnIds = new Set((await annRepo.find({ select: ['id'] })).map((a) => a.id));
    const annsToInsert: any[] = [];
    for (let i = 0; i < profile.announcementCount; i++) {
      const id = seedUuid(`ann:v2:${i}`);
      if (existingAnnIds.has(id)) continue;
      const tone: AnnouncementTone = ANNOUNCEMENT_TONES[i % ANNOUNCEMENT_TONES.length];
      const isInactive = i % 5 === 4;
      annsToInsert.push({
        id,
        message: `Thông báo ưu đãi CSM #${i + 1}: Freeship đơn từ 100.000đ và giảm sốc khung Giờ Vàng mỗi ngày!`,
        link_url: i % 3 === 0 ? null : i % 2 === 0 ? '/deals' : '/explore',
        link_text: i % 3 === 0 ? null : 'Khám phá',
        tone,
        sort_order: i + 1,
        is_active: !isInactive,
        start_at: i % 2 === 0 ? daysFromNow(-5) : null,
        end_at: isInactive ? daysFromNow(-1) : i % 2 === 0 ? daysFromNow(30) : null,
        branch_id: i % 3 === 2 ? `br-0${(i % profile.branchesActive) + 1}` : null,
        created_by: i % 4 === 0 ? null : admin?.id || null,
      });
    }
    for (const chunk of chunkArray(annsToInsert, 25)) {
      await annRepo.createQueryBuilder().insert().into(Announcement).values(chunk).orIgnore().execute();
    }
    ctx.reports.push({
      database: 'csm_product',
      table: 'announcements',
      created: annsToInsert.length,
      skipped: profile.announcementCount - annsToInsert.length,
      total: await annRepo.count(),
      notes: 'Đủ 5 tone (primary, accent, danger, info, dark), active/inactive',
    });

    // 5. HomeLayouts
    const layoutSpecs = [
      { id: seedUuid('home-layout:global'), branch_id: null as string | null, updated_by: admin?.id || null },
      ...Array.from({ length: profile.branchesActive }, (_, i) => ({
        id: seedUuid(`home-layout:br-0${i + 1}`),
        branch_id: `br-0${i + 1}`,
        updated_by: i === 0 ? null : managerQ1?.id || null,
      })),
    ];
    let layoutCreated = 0;
    let layoutSkipped = 0;
    for (let i = 0; i < layoutSpecs.length; i++) {
      const ls = layoutSpecs[i];
      if (!(await layoutRepo.findOne({ where: { id: ls.id } }))) {
        await layoutRepo.save(
          layoutRepo.create({
            id: ls.id,
            branch_id: ls.branch_id,
            blocks: HOME_BLOCK_KEYS.map((key, kIdx) => ({
              key,
              visible: !(i > 0 && kIdx === HOME_BLOCK_KEYS.length - 1),
            })),
            updated_by: ls.updated_by,
          }),
        );
        layoutCreated++;
      } else {
        layoutSkipped++;
      }
    }
    ctx.reports.push({
      database: 'csm_product',
      table: 'home_layouts',
      created: layoutCreated,
      skipped: layoutSkipped,
      total: await layoutRepo.count(),
      notes: 'Bố cục toàn chuỗi và từng chi nhánh hoạt động',
    });

    // 6. HomeSections & HomeSectionItems
    let secCreated = 0;
    let secSkipped = 0;
    let secItemCreated = 0;
    let secItemSkipped = 0;
    const scopes: Array<string | null> = [null, 'br-01', 'br-02'];
    for (let sIdx = 0; sIdx < scopes.length; sIdx++) {
      const branchId = scopes[sIdx];
      for (const type of HOME_SECTION_TYPES) {
        const secId = seedUuid(`home-sec:${branchId || 'global'}:${type}`);
        let sec = await secRepo.findOne({ where: { id: secId } });
        if (!sec) {
          const isInactive = branchId === 'br-02' && type === 'FLASH_SALE';
          sec = await secRepo.save(
            secRepo.create({
              id: secId,
              type: type as HomeSectionType,
              title: isInactive ? null : `${type.replace('_', ' ')} ${branchId ? `(${branchId.toUpperCase()})` : 'Toàn Chuỗi'}`,
              subtitle: isInactive ? null : 'Tuyển chọn sản phẩm nổi bật hôm nay tại CSM',
              is_active: !isInactive,
              start_at: daysFromNow(-7),
              end_at: daysFromNow(30),
              branch_id: branchId,
            }),
          );
          secCreated++;
        } else {
          secSkipped++;
        }

        const itemCount = Math.min(5, ctx.activeProducts.length);
        for (let k = 0; k < itemCount; k++) {
          const prod = ctx.activeProducts[(sIdx * 7 + k * 3) % ctx.activeProducts.length];
          const itemId = seedUuid(`home-sec-item:${sec.id}:${prod.id}`);
          if (!(await secItemRepo.findOne({ where: { id: itemId } }))) {
            await secItemRepo.save(
              secItemRepo.create({
                id: itemId,
                section_id: sec.id,
                product_id: prod.id,
                sort_order: k + 1,
                note: k % 2 === 0 ? 'Gợi ý bán chạy tại CSM' : null,
              }),
            );
            secItemCreated++;
          } else {
            secItemSkipped++;
          }
        }
      }
    }
    ctx.reports.push({
      database: 'csm_product',
      table: 'home_sections',
      created: secCreated,
      skipped: secSkipped,
      total: await secRepo.count(),
      notes: 'Đủ 3 type trên toàn chuỗi & chi nhánh, active/inactive',
    });
    ctx.reports.push({
      database: 'csm_product',
      table: 'home_section_items',
      created: secItemCreated,
      skipped: secItemSkipped,
      total: await secItemRepo.count(),
      notes: 'Liên kết section_id <-> product_id với note & NULL',
    });

    // 7. WishlistItems (cố định danh sách cặp theo RNG riêng để chạy lại 100% idempotent)
    const wishRng = createRng(20260404 + 207);
    const existingWish = new Set(
      (await wishRepo.find({ select: ['user_id', 'product_id'] })).map((w) => `${w.user_id}::${w.product_id}`),
    );
    const plannedWishKeys = new Set<string>();
    const wishToInsert: Array<Partial<WishlistItem>> = [];
    let wishSkipped = 0;
    let attempts = 0;
    while (plannedWishKeys.size < profile.wishlistCount && attempts < profile.wishlistCount * 6) {
      attempts++;
      const cust = pickOne(wishRng, ctx.customers);
      const prod = pickOne(wishRng, ctx.activeProducts);
      const createdAt = generateDistributedPastDate(wishRng);
      const key = `${cust.id}::${prod.id}`;
      if (plannedWishKeys.has(key)) continue;
      plannedWishKeys.add(key);
      if (existingWish.has(key)) {
        wishSkipped++;
        continue;
      }
      wishToInsert.push({
        id: seedUuid(`wish:${key}`),
        user_id: cust.id,
        product_id: prod.id,
        created_at: createdAt,
      });
    }
    for (const chunk of chunkArray(wishToInsert, 50)) {
      await wishRepo.createQueryBuilder().insert().into(WishlistItem).values(chunk).orIgnore().execute();
    }
    ctx.reports.push({
      database: 'csm_product',
      table: 'wishlist_items',
      created: wishToInsert.length,
      skipped: wishSkipped,
      total: await wishRepo.count(),
      notes: 'Quan hệ nhiều-nhiều khách hàng <-> sản phẩm, đảm bảo UNIQUE(user_id, product_id)',
    });
  });
}

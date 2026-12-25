import { Voucher, DiscountType, VoucherScope } from '../../../apps/discount-service/src/entities/voucher.entity';
import { Combo } from '../../../apps/discount-service/src/entities/combo.entity';
import { ComboItem } from '../../../apps/discount-service/src/entities/combo-item.entity';
import { FlashSaleCampaign } from '../../../apps/discount-service/src/entities/flash-sale-campaign.entity';
import { FlashSaleItem, FlashSaleDiscountType } from '../../../apps/discount-service/src/entities/flash-sale-item.entity';
import { SpinHistory } from '../../../apps/discount-service/src/entities/spin-history.entity';
import { daysFromNow, formatDateYmd, MEDIA, seedUuid } from '../config';
import { chunkArray, createRng, pickOne, randInt } from '../generators';
import { SeedContext } from '../types';

export async function seedDiscountModule(ctx: SeedContext): Promise<void> {
  const { profile, rng } = ctx;
  const todayStr = formatDateYmd(new Date());
  const nextWeekStr = formatDateYmd(daysFromNow(7));

  await ctx.ds.discount.transaction(async (em) => {
    const voucherRepo = em.getRepository(Voucher);
    const comboRepo = em.getRepository(Combo);
    const comboItemRepo = em.getRepository(ComboItem);
    const campaignRepo = em.getRepository(FlashSaleCampaign);
    const fsItemRepo = em.getRepository(FlashSaleItem);
    const spinRepo = em.getRepository(SpinHistory);

    // 1. Vouchers (tối đa theo profile.voucherCount, bao gồm các mã chuẩn + mã hết hạn + hết lượt + sắp mở + tạm tắt)
    const coreVouchers: Array<Partial<Voucher> & { code: string }> = [
      {
        code: 'WELCOME20K',
        description: 'Giảm ngay 20.000đ cho đơn hàng đầu tiên từ 80.000đ tại CSM',
        discount_type: DiscountType.FIXED_AMOUNT,
        discount_value: 20000,
        min_order_value: 80000,
        max_discount_amount: null as any,
        usage_limit: 500,
        max_usage_per_user: 1,
        used_count: 42,
        start_date: daysFromNow(-30),
        end_date: daysFromNow(45),
        is_freeship: false,
        is_active: true,
      },
      {
        code: 'CSM10PCT',
        description: 'Giảm 10% tối đa 30.000đ cho đơn hàng từ 100.000đ',
        discount_type: DiscountType.PERCENTAGE,
        discount_value: 10,
        min_order_value: 100000,
        max_discount_amount: 30000,
        usage_limit: 400,
        max_usage_per_user: 3,
        used_count: 68,
        start_date: daysFromNow(-20),
        end_date: daysFromNow(30),
        is_freeship: false,
        is_active: true,
      },
      {
        // Đơn từ 100.000đ đã được miễn phí ship, nên mức tối thiểu của mã phải thấp hơn thì mã mới dùng được
        code: 'FREESHIP50',
        description: 'Giảm phí vận chuyển đến 15.000đ cho đơn từ 50.000đ',
        discount_type: DiscountType.FIXED_AMOUNT,
        discount_value: 15000,
        min_order_value: 50000,
        max_discount_amount: 15000,
        usage_limit: 1000,
        max_usage_per_user: 5,
        used_count: 112,
        start_date: daysFromNow(-60),
        end_date: daysFromNow(60),
        is_freeship: true,
        is_active: true,
      },
      {
        code: 'EXPIRED50K',
        description: 'Chương trình khuyến mãi tháng trước (đã hết hạn)',
        discount_type: DiscountType.FIXED_AMOUNT,
        discount_value: 50000,
        min_order_value: 200000,
        max_discount_amount: null as any,
        usage_limit: 100,
        max_usage_per_user: 1,
        used_count: 78,
        start_date: daysFromNow(-60),
        end_date: daysFromNow(-5),
        is_freeship: false,
        is_active: true,
      },
      {
        code: 'SOLDOUT25PCT',
        description: null as any,
        discount_type: DiscountType.PERCENTAGE,
        discount_value: 25,
        min_order_value: 150000,
        max_discount_amount: 50000,
        usage_limit: 30,
        max_usage_per_user: 1,
        used_count: 30,
        start_date: daysFromNow(-10),
        end_date: daysFromNow(10),
        is_freeship: false,
        is_active: true,
      },
      {
        code: 'UPCOMING15PCT',
        description: 'Mã giảm 15% cho sự kiện cuối tuần sắp tới',
        discount_type: DiscountType.PERCENTAGE,
        discount_value: 15,
        min_order_value: 120000,
        max_discount_amount: 40000,
        usage_limit: 200,
        max_usage_per_user: 1,
        used_count: 0,
        start_date: daysFromNow(3),
        end_date: daysFromNow(20),
        is_freeship: false,
        is_active: false,
      },
    ];

    for (let i = coreVouchers.length; i < profile.voucherCount; i++) {
      const isPct = i % 2 === 0;
      const isFreeship = i % 5 === 0;
      const isExpired = i % 7 === 0;
      const isUpcoming = !isExpired && i % 8 === 0;
      const isInactive = i % 6 === 0;
      const discountValue = isPct ? pickOne(rng, [5, 10, 12, 15, 20]) : pickOne(rng, [10000, 15000, 20000, 25000, 30000]);
      const usageLimit = randInt(rng, 50, 500);
      coreVouchers.push({
        code: `CSM${isFreeship ? 'FS' : isPct ? 'P' : 'V'}${String(i + 1).padStart(2, '0')}`,
        description:
          i % 9 === 0
            ? null as any
            : isFreeship
              ? `Hỗ trợ phí vận chuyển ${discountValue.toLocaleString('vi-VN')}đ đợt ${i + 1}`
              : isPct
                ? `Giảm ${discountValue}% cho đơn hàng từ ${((i % 3) + 1) * 50000}đ`
                : `Giảm trực tiếp ${discountValue.toLocaleString('vi-VN')}đ cho hóa đơn tiện lợi CSM`,
        discount_type: isPct ? DiscountType.PERCENTAGE : DiscountType.FIXED_AMOUNT,
        discount_value: discountValue,
        min_order_value: ((i % 4) + 1) * 40000,
        max_discount_amount: isPct ? discountValue * 2000 : (null as any),
        usage_limit: usageLimit,
        max_usage_per_user: randInt(rng, 1, 3),
        used_count: isUpcoming ? 0 : randInt(rng, 0, Math.floor(usageLimit * 0.6)),
        start_date: isExpired ? daysFromNow(-60) : isUpcoming ? daysFromNow(randInt(rng, 2, 10)) : daysFromNow(-randInt(rng, 5, 30)),
        end_date: isExpired ? daysFromNow(-randInt(rng, 1, 15)) : daysFromNow(randInt(rng, 15, 60)),
        is_freeship: isFreeship,
        is_active: !isInactive,
      });
    }

    // Mã theo sản phẩm, theo nhóm sản phẩm và theo khung giờ trong ngày
    const targetsOf = (...names: string[]) =>
      names.flatMap((name) => {
        const category = ctx.categoriesByName.get(name);
        return category ? [{ id: category.id, name: category.name }] : [];
      });
    const drinks = targetsOf('Đồ uống & Giải khát', 'Nước Ngọt & Nước Khoáng');
    const featured = ctx.activeProducts[0];
    const scopedBase = {
      min_order_value: 0,
      usage_limit: 300,
      max_usage_per_user: 3,
      used_count: 0,
      start_date: daysFromNow(-1),
      end_date: daysFromNow(60),
      is_freeship: false,
      is_active: true,
    };
    if (featured) {
      coreVouchers.push({
        ...scopedBase,
        code: 'MONNGON5K',
        description: `Giảm 5.000đ khi mua ${featured.name}`.slice(0, 255),
        discount_type: DiscountType.FIXED_AMOUNT,
        discount_value: 5000,
        scope: VoucherScope.PRODUCT,
        scope_targets: [{ id: featured.id, name: featured.name }],
      });
    }
    if (drinks.length > 0) {
      coreVouchers.push(
        {
          ...scopedBase,
          code: 'DOUONG10',
          description: 'Giảm 10% các món nước, tối đa 20.000đ',
          discount_type: DiscountType.PERCENTAGE,
          discount_value: 10,
          max_discount_amount: 20000,
          scope: VoucherScope.CATEGORY,
          scope_targets: drinks,
        },
        {
          ...scopedBase,
          code: 'GIOCHIEU20',
          description: 'Giảm 20% các món nước từ 14:00 đến 16:00 mỗi ngày',
          discount_type: DiscountType.PERCENTAGE,
          discount_value: 20,
          max_discount_amount: 20000,
          scope: VoucherScope.CATEGORY,
          scope_targets: drinks,
          daily_start_time: '14:00',
          daily_end_time: '16:00',
        },
      );
    }

    const byCategory: Array<{ code: string; category: string; value: number; min: number }> = [
      { code: 'SNACK5K', category: 'Bánh kẹo & Snack', value: 5000, min: 30000 },
      { code: 'ANNHANH8K', category: 'Mì & Thức ăn nhanh', value: 8000, min: 50000 },
      { code: 'SUA6K', category: 'Sữa & Sản phẩm từ sữa', value: 6000, min: 40000 },
      { code: 'TIENICH10K', category: 'Đồ dùng cá nhân & Tiện ích', value: 10000, min: 70000 },
    ];
    for (const { code, category, value, min } of byCategory) {
      const scope_targets = targetsOf(category);
      if (scope_targets.length === 0) continue;
      coreVouchers.push({
        ...scopedBase,
        code,
        description: `Giảm ${value.toLocaleString('vi-VN')}đ khi mua từ ${min.toLocaleString('vi-VN')}đ nhóm ${category}`,
        discount_type: DiscountType.FIXED_AMOUNT,
        discount_value: value,
        min_order_value: min,
        scope: VoucherScope.CATEGORY,
        scope_targets,
      });
    }

    const existingVouchers = await voucherRepo.find();
    const existingCodes = new Set(existingVouchers.map((v) => v.code));
    const vToInsert = coreVouchers
      .filter((v) => !existingCodes.has(v.code))
      .map((v) => ({ id: seedUuid(`voucher:${v.code}`), ...v }));

    for (const chunk of chunkArray(vToInsert, 50)) {
      await voucherRepo.createQueryBuilder().insert().into(Voucher).values(chunk).orIgnore().execute();
    }
    const allVouchers = await voucherRepo.find();
    for (const v of allVouchers) ctx.vouchersByCode.set(v.code, v);

    ctx.reports.push({
      database: 'csm_discount',
      table: 'vouchers',
      created: vToInsert.length,
      skipped: coreVouchers.length - vToInsert.length,
      total: allVouchers.length,
      notes: 'Đủ FIXED_AMOUNT, PERCENTAGE, freeship, active/inactive, hết hạn, hết lượt, sắp mở',
    });

    // 2. Combos & ComboItems
    const DRINKS = ['Đồ uống & Giải khát', 'Nước Ngọt & Nước Khoáng'];
    const comboThemes: Array<{ name: string; description?: string; categories: string[] }> = [
      {
        name: 'Combo Sáng Năng Động',
        description: 'Bữa sáng gọn nhẹ có bánh và đồ uống, sẵn sàng cho ngày mới.',
        categories: ['Bánh Mì & Bánh Ngọt Tươi', 'Đồ uống & Giải khát'],
      },
      {
        name: 'Combo Trưa Nhanh Gọn',
        description: 'Bữa trưa no bụng chỉ trong vài phút, có sẵn nước uống đi kèm.',
        categories: ['Mì & Thức ăn nhanh', 'Nước Ngọt & Nước Khoáng'],
      },
      {
        name: 'Combo Ăn Vặt Cày Phim',
        description: 'Bánh kẹo và nước uống cho buổi xem phim cùng bạn bè.',
        categories: ['Bánh kẹo & Snack', 'Nước Ngọt & Nước Khoáng'],
      },
      {
        name: 'Combo Tiệc Nhẹ Văn Phòng',
        description: 'Đồ ăn nhẹ và đồ uống để chia nhau trong giờ giải lao.',
        categories: ['Bánh kẹo & Snack', 'Bánh Mì & Bánh Ngọt Tươi', ...DRINKS],
      },
      {
        name: 'Combo Học Bài Đêm Khuya',
        description: 'Đồ uống tỉnh táo cùng món ăn vặt cho buổi học khuya.',
        categories: ['Trà & Cà Phê Hòa Tan', 'Bánh kẹo & Snack'],
      },
      {
        name: 'Combo Giải Nhiệt Mùa Hè',
        description: 'Các loại nước uống giải khát cho ngày nắng nóng.',
        categories: DRINKS,
      },
      {
        name: 'Combo Sữa Mỗi Ngày',
        description: 'Sữa và sản phẩm từ sữa cho cả nhà dùng mỗi ngày.',
        categories: ['Sữa & Sản phẩm từ sữa'],
      },
      {
        name: 'Combo Bếp Gia Đình',
        description: 'Những món bếp nhà nào cũng cần, mua một lần cho tiện.',
        categories: ['Gia Vị & Đồ Hộp', 'Mì & Thức ăn nhanh'],
      },
      {
        name: 'Combo Cà Phê & Bánh Ngọt',
        description: 'Đồ uống nóng dùng kèm bánh, hợp cho bữa sáng hoặc giờ nghỉ.',
        categories: ['Trà & Cà Phê Hòa Tan', 'Bánh Mì & Bánh Ngọt Tươi'],
      },
      {
        name: 'Combo Picnic Cuối Tuần',
        description: 'Đồ ăn và nước uống gọn nhẹ, tiện mang theo khi đi chơi.',
        categories: ['Bánh kẹo & Snack', 'Gia Vị & Đồ Hộp', ...DRINKS],
      },
      {
        name: 'Combo Mì Cay & Nước Ngọt',
        description: 'Món mì nóng hổi dùng cùng nước uống mát lạnh.',
        categories: ['Mì & Thức ăn nhanh', 'Nước Ngọt & Nước Khoáng'],
      },
      {
        name: 'Combo Sữa & Snack Bé Yêu',
        description: 'Sữa và bánh kẹo cho bữa phụ của bé.',
        categories: ['Sữa & Sản phẩm từ sữa', 'Bánh kẹo & Snack'],
      },
      {
        name: 'Combo Dọn Nhà Sạch Bong',
        description: 'Đồ giặt giũ và vệ sinh nhà cửa trong một lần mua.',
        categories: ['Chăm Sóc Gia Đình & Giặt Giũ'],
      },
      {
        name: 'Combo Thức Khuya Chạy Deadline',
        description: 'Đồ uống tỉnh táo và món ăn nhanh cho đêm làm việc dài.',
        categories: ['Trà & Cà Phê Hòa Tan', 'Mì & Thức ăn nhanh'],
      },
      {
        name: 'Combo Trà Chiều Thư Giãn',
        description: 'Đồ uống và bánh kẹo cho giờ nghỉ buổi chiều.',
        categories: ['Trà & Cà Phê Hòa Tan', 'Bánh kẹo & Snack'],
      },
      {
        name: 'Combo Bữa Xế Nạp Năng Lượng',
        description: 'Bánh và sữa cho bữa xế nhanh gọn.',
        categories: ['Bánh Mì & Bánh Ngọt Tươi', 'Sữa & Sản phẩm từ sữa'],
      },
      {
        name: 'Combo Góc Học Tập',
        description: 'Đồ dùng học tập và tiện ích cho góc học của bạn.',
        categories: ['Văn Phòng Phẩm & Tiện Ích Nhanh'],
      },
      { name: 'Combo Khuya Sinh Viên (Tạm ngưng)', categories: ['Mì & Thức ăn nhanh', 'Nước Ngọt & Nước Khoáng'] },
    ];

    let comboCreated = 0;
    let comboSkipped = 0;
    let ciCreated = 0;
    let ciSkipped = 0;

    for (let i = 0; i < profile.comboCount; i++) {
      const theme = comboThemes[i % comboThemes.length];
      const round = Math.floor(i / comboThemes.length);
      const name = round === 0 ? theme.name : `${theme.name} ${round + 1}`;
      const isInactive = i === profile.comboCount - 1 || i % 9 === 8;
      let combo = await comboRepo.findOne({ where: { name }, relations: ['items'] });

      if (!combo) {
        const itemCount = randInt(rng, 2, 4);
        // Lấy luân phiên từng danh mục của chủ đề để các món trong combo đi cùng nhau được
        const picked: typeof ctx.activeProducts = [];
        const pools = theme.categories.map((c) => ctx.activeProducts.filter((p) => p.category?.name === c));
        for (let k = 0; picked.length < itemCount && k < itemCount * 4; k++) {
          const pool = pools[k % pools.length];
          const p = pool[(round + Math.floor(k / pools.length)) % pool.length];
          if (p && !picked.some((x) => x.id === p.id)) picked.push(p);
        }

        let originalPrice = 0;
        const itemDrafts = picked.map((p) => {
          const qty = randInt(rng, 1, 2);
          originalPrice += Number(p.base_price) * qty;
          return { prod: p, quantity: qty };
        });
        const comboPrice = Math.round((originalPrice * (0.78 + (i % 4) * 0.03)) / 500) * 500;

        combo = await comboRepo.save(
          comboRepo.create({
            id: seedUuid(`combo:${name}`),
            name,
            description: isInactive ? null : theme.description,
            combo_price: comboPrice,
            original_price: originalPrice,
            // Để trống: web tự ghép ảnh từ các món thật trong combo. Ảnh riêng do admin tải lên.
            image_url: null,
            start_date: i % 3 === 0 ? null : daysFromNow(-randInt(rng, 5, 25)),
            end_date: i % 3 === 0 ? null : daysFromNow(randInt(rng, 10, 45)),
            max_quantity: i % 4 === 0 ? null : randInt(rng, 50, 200),
            sold_count: isInactive ? 0 : randInt(rng, 5, 45),
            is_active: !isInactive,
          }),
        );
        comboCreated++;

        const savedItems: ComboItem[] = [];
        for (const d of itemDrafts) {
          const ci = await comboItemRepo.save(
            comboItemRepo.create({
              id: seedUuid(`combo-item:${combo.id}:${d.prod.id}`),
              combo_id: combo.id,
              product_id: d.prod.id,
              product_name: d.prod.name,
              product_image: d.prod.image_url || null,
              original_price: Number(d.prod.base_price),
              quantity: d.quantity,
            }),
          );
          savedItems.push(ci);
          ciCreated++;
        }
        combo.items = savedItems;
      } else {
        comboSkipped++;
        ciSkipped += combo.items?.length || 0;
      }

      ctx.combosByName.set(combo.name, combo);
      if (combo.is_active) ctx.activeCombos.push(combo);
    }

    ctx.reports.push({
      database: 'csm_discount',
      table: 'combos',
      created: comboCreated,
      skipped: comboSkipped,
      total: await comboRepo.count(),
      notes: `${ctx.activeCombos.length} combo đang bán + combo tạm ngưng, đủ trường nullable`,
    });
    ctx.reports.push({
      database: 'csm_discount',
      table: 'combo_items',
      created: ciCreated,
      skipped: ciSkipped,
      total: await comboItemRepo.count(),
      notes: '2–4 sản phẩm/combo kèm snapshot giá gốc, tên, ảnh',
    });

    // 3. FlashSaleCampaigns & FlashSaleItems (đang chạy hôm nay, sắp diễn ra, đã kết thúc, tạm tắt)
    let campCreated = 0;
    let campSkipped = 0;
    let fsiCreated = 0;
    let fsiSkipped = 0;

    for (let i = 0; i < profile.flashSaleCampaignCount; i++) {
      const isTodayActive = i === 0;
      const isUpcoming = i % 3 === 1;
      const isPast = i % 3 === 2;
      const name = isTodayActive
        ? 'Giờ Vàng Siêu Hời Hôm Nay'
        : isUpcoming
          ? `Giờ Vàng Sắp Diễn Ra #${i + 1}`
          : `Giờ Vàng Đã Kết Thúc #${i + 1}`;

      let campaign = await campaignRepo.findOne({ where: { name }, relations: ['items'] });
      const needsCreate = !campaign;
      if (!campaign) {
        campaign = await campaignRepo.save(
          campaignRepo.create({
            id: seedUuid(`fs-camp:${name}`),
            name,
            apply_date: isTodayActive ? todayStr : isPast ? null : formatDateYmd(daysFromNow(i + 1)),
            start_date: isTodayActive ? todayStr : isPast ? formatDateYmd(daysFromNow(-10 - i)) : formatDateYmd(daysFromNow(i + 1)),
            end_date: isTodayActive ? nextWeekStr : isPast ? formatDateYmd(daysFromNow(-i - 1)) : formatDateYmd(daysFromNow(i + 5)),
            start_time: isTodayActive ? '00:00:00' : i % 2 === 0 ? '11:00:00' : '18:00:00',
            end_time: isTodayActive ? '23:59:59' : i % 2 === 0 ? '14:00:00' : '22:00:00',
            is_active: !isPast,
            banner_url: isPast ? (null as any) : MEDIA.banners.flashSale,
          }),
        );
        campCreated++;
      } else {
        campSkipped++;
        // Đảm bảo chiến dịch hôm nay luôn phủ đúng ngày hiện tại
        if (isTodayActive) {
          campaign.apply_date = todayStr;
          campaign.start_date = todayStr;
          campaign.end_date = nextWeekStr;
          campaign.start_time = '00:00:00';
          campaign.end_time = '23:59:59';
          campaign.is_active = true;
          await campaignRepo.save(campaign);
        }
      }

      const existingItems = campaign.items || [];
      const existingProductIds = new Set(existingItems.map((it) => it.product_id));
      const targetItemCount = isTodayActive ? 16 : 4;

      if (needsCreate || existingItems.length < targetItemCount) {
        // Ưu tiên chọn các sản phẩm có ảnh thật để hiển thị đẹp trên khu vực Giờ Vàng
        const pool = ctx.activeProducts.filter((p) => Boolean(p.image_url));
        const candidates = pool.length >= targetItemCount ? pool : ctx.activeProducts;

        let added = existingItems.length;
        for (let k = 0; k < candidates.length && added < targetItemCount; k++) {
          const prod = candidates[(i * 6 + k * 3) % candidates.length];
          if (existingProductIds.has(prod.id)) continue;
          existingProductIds.add(prod.id);

          const isPercent = added % 2 === 0;
          const orig = Number(prod.base_price);
          const pct = pickOne(rng, [15, 20, 25, 30]);
          const fixedDiff = Math.min(Math.floor((orig * 0.35) / 500) * 500, pickOne(rng, [3000, 5000, 8000, 10000]));
          const rawSale = isPercent ? (orig * (100 - pct)) / 100 : orig - Math.max(1000, fixedDiff);
          // Làm tròn giá sale đẹp về bội số 500đ và đảm bảo < orig
          const salePrice = Math.min(orig - 500, Math.max(5000, Math.round(rawSale / 500) * 500));
          const qtyLimit = randInt(rng, 25, 80);

          const savedItem = await fsItemRepo.save(
            fsItemRepo.create({
              id: seedUuid(`fs-item:${campaign.id}:${prod.id}`),
              campaign_id: campaign.id,
              product_id: prod.id,
              product_name: prod.name,
              product_image: prod.image_url || (null as any),
              original_price: orig,
              sale_price: salePrice,
              discount_percentage: Math.max(5, Math.round(((orig - salePrice) / orig) * 100)),
              discount_type: isPercent ? FlashSaleDiscountType.PERCENT : FlashSaleDiscountType.FIXED_AMOUNT,
              discount_value: isPercent ? pct : orig - salePrice,
              quantity_limit: qtyLimit,
              sold_count: isUpcoming ? 0 : isPast ? qtyLimit : randInt(rng, 3, Math.floor(qtyLimit * 0.6)),
              max_per_user: randInt(rng, 1, 3),
            }),
          );
          ctx.flashSaleItemsByKey.set(`${campaign.name}::${prod.sku}`, savedItem);
          fsiCreated++;
          added++;
        }
      }

      for (const it of existingItems) {
        const mp = ctx.activeProducts.find((p) => p.id === it.product_id);
        if (mp) ctx.flashSaleItemsByKey.set(`${campaign.name}::${mp.sku}`, it);
      }
      fsiSkipped += existingItems.length;
      ctx.campaignsByName.set(campaign.name, campaign);
    }

    ctx.reports.push({
      database: 'csm_discount',
      table: 'flash_sale_campaigns',
      created: campCreated,
      skipped: campSkipped,
      total: await campaignRepo.count(),
      notes: 'Đủ chiến dịch đang mở hôm nay, sắp diễn ra và đã kết thúc',
    });
    ctx.reports.push({
      database: 'csm_discount',
      table: 'flash_sale_items',
      created: fsiCreated,
      skipped: fsiSkipped,
      total: await fsItemRepo.count(),
      notes: 'Đủ cả PERCENT và FIXED_AMOUNT, sold_count = 0 / đang bán / bán hết',
    });

    // 4. SpinHistory (cố định danh sách cặp theo RNG riêng để chạy lại 100% idempotent)
    const spinRng = createRng(20260404 + 404);
    const existingSpins = new Set(
      (await spinRepo.find({ select: ['user_id', 'spin_date'] })).map((s) => `${s.user_id}::${s.spin_date}`),
    );
    // Khớp getSpinPrizes() của discount-service: mỗi lượt trúng có mã riêng, chỉ người trúng dùng được
    const prizes = [
      { id: 'prize-10k', label: 'Voucher 10K', code: 'CSM10K', value: 10000 },
      { id: 'prize-topping', label: 'Free Topping', code: 'TOPPINGFREE', value: 10000 },
      { id: 'prize-drink15', label: 'Giảm 15% Nước', code: 'DRINK15', value: 15 },
      { id: 'prize-freeship', label: 'Freeship Đơn', code: 'FREESHIP99', value: 30000 },
      { id: 'prize-20k', label: 'Voucher 20K', code: 'CSM20KSPECIAL', value: 20000 },
      { id: 'prize-luck', label: 'Chúc May Mắn', code: null, value: 0 },
    ];
    const spinVouchers: Array<Partial<Voucher>> = [];
    const plannedSpinKeys = new Set<string>();
    const spinsToInsert: Array<Partial<SpinHistory>> = [];
    let spinSkipped = 0;
    let attempts = 0;
    while (plannedSpinKeys.size < profile.spinHistoryCount && attempts < profile.spinHistoryCount * 6) {
      attempts++;
      const cust = pickOne(spinRng, ctx.customers);
      const daysBack = randInt(spinRng, 1, 45);
      const prize = pickOne(spinRng, prizes);
      const spinDate = formatDateYmd(daysFromNow(-daysBack));
      const key = `${cust.id}::${spinDate}`;
      if (plannedSpinKeys.has(key)) continue;
      plannedSpinKeys.add(key);
      if (existingSpins.has(key)) {
        spinSkipped++;
        continue;
      }
      const spunAt = daysFromNow(-daysBack);
      const voucherCode = prize.code ? `${prize.code}-${seedUuid(`spin-code:${key}`).slice(0, 8).toUpperCase()}` : null;
      const isDrinkPrize = prize.code === 'DRINK15' && drinks.length > 0;
      if (voucherCode) {
        spinVouchers.push({
          id: seedUuid(`voucher:${voucherCode}`),
          code: voucherCode,
          description: `Phần thưởng Vòng Quay May Mắn: ${prize.label}`,
          discount_type: prize.code === 'DRINK15' ? DiscountType.PERCENTAGE : DiscountType.FIXED_AMOUNT,
          discount_value: prize.value,
          max_discount_amount: prize.code === 'DRINK15' ? 20000 : null,
          min_order_value: isDrinkPrize ? 0 : 50000,
          scope: isDrinkPrize ? VoucherScope.CATEGORY : VoucherScope.ALL,
          scope_targets: isDrinkPrize ? drinks : null,
          usage_limit: 1,
          max_usage_per_user: 1,
          used_count: 0,
          start_date: spunAt,
          end_date: new Date(spunAt.getTime() + 30 * 86_400_000),
          is_freeship: prize.code === 'FREESHIP99',
          is_active: true,
          owner_user_id: cust.id,
        });
      }
      spinsToInsert.push({
        id: seedUuid(`spin:${key}`),
        user_id: cust.id,
        spin_date: spinDate,
        prize_id: prize.id,
        prize_label: prize.label,
        voucher_code: voucherCode,
      });
    }
    for (const chunk of chunkArray(spinVouchers, 50)) {
      await voucherRepo.createQueryBuilder().insert().into(Voucher).values(chunk).orIgnore().execute();
    }
    for (const chunk of chunkArray(spinsToInsert, 50)) {
      await spinRepo.createQueryBuilder().insert().into(SpinHistory).values(chunk).orIgnore().execute();
    }
    ctx.reports.push({
      database: 'csm_discount',
      table: 'spin_history',
      created: spinsToInsert.length,
      skipped: spinSkipped,
      total: await spinRepo.count(),
      notes: 'Phân bố nhiều ngày, có cả lượt trúng voucher và lượt voucher_code=NULL',
    });
  });
}

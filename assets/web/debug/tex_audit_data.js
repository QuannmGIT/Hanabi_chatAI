/*
 * HUD CHẨN ĐOÁN TEXTURE/MATERIAL – DỮ LIỆU DANH MỤC (FILE TẠM, CHỈ ĐỌC)
 * --------------------------------------------------------------------------
 * Toàn bộ nội dung ở đây là kết quả audit tĩnh + runtime (probe chỉ đọc).
 * Không file gốc nào bị sửa. Gỡ HUD: xoá thư mục assets/web/debug/.
 */
(function () {
  'use strict';

  var TEX = {
    eva: '/assets/mmd/Evanescia/tex/',
    spx: '/assets/mmd/Sparxie/tex/',
    extras: '/assets/mmd/Sparxie/extras/'
  };

  // Bộ mảnh Evanescia: mặc định Lunar (Dress, Top, Headdress, Ears, LegLace) + override.
  function evaPieces(lunarOverrides, lingerieOn) {
    var lunar = {
      Dress: true, Top: true, Bra1: false, Bra2: false, Pants2: false, Pants3: false,
      Headdress: true, Ears: true, Necklace: false, Mask: false, Bracelet: false,
      HandRope: false, Accessories: false, LegLace: true
    };
    var ling = {
      Babydoll: false, Bra: false, Choker: false, Evabowtie: false, Garter: false,
      Armstraps: false, FrillWrist: false, ThighStraps: false, PantyClosed: false,
      PantyOpen: false, Evajacket: false, HairAcc: false, NavelPiercing: false,
      Blouse: false, BlouseOpen: false, Collar: false, Labubu: false, Nails: false
    };
    var k;
    if (lunarOverrides) { for (k in lunarOverrides) if (Object.prototype.hasOwnProperty.call(lunarOverrides, k)) lunar[k] = !!lunarOverrides[k]; }
    if (lingerieOn) { for (k in lingerieOn) if (Object.prototype.hasOwnProperty.call(lingerieOn, k)) ling[k] = !!lingerieOn[k]; }
    return { lunar: lunar, lingerie: ling };
  }

  var LINGERIE_FULL = {
    Babydoll: true, Bra: true, Choker: true, Evabowtie: true, Garter: true,
    Armstraps: true, FrillWrist: true, ThighStraps: true, PantyClosed: true,
    Evajacket: true, HairAcc: true, NavelPiercing: true, Blouse: true,
    Collar: true, Labubu: true, Nails: true
  };

  var UNDEAD_TRANS_MATS = [
    'O12_Undead_CapeChains', 'O12_Undead_CoinCutouts', 'O12_Undead_HatFeather',
    'O12_Undead_HatTalismans', 'O12_Undead_LegBandages', 'O12_Undead_NeckPearls',
    'O12_Undead_ThighCoinCord'
  ];

  var UNDEAD_OPAQUE_MATS = [
    'O12_Undead_Capelet', 'O12_Undead_Collar', 'O12_Undead_DressTop', 'O12_Undead_Hat',
    'O12_Undead_HipCoins', 'O12_Undead_NeckCords', 'O12_Undead_NippleTalismans',
    'O12_Undead_OfudaSling', 'O12_Undead_Panty', 'O12_Undead_Skeleton',
    'O12_Undead_SkirtFlaps', 'O12_Undead_Sleeves'
  ];

  function zeroExtras() {
    return {
      wombtattoo: 0, buttmark: 0, egg: 0, rub: 0, cum: 0, penis: 0,
      semen: { armpit: false, chest: false, face: false, finger: false, foot: false, palm: false, hipback: false, knee: false, spain: false, vagina: false, footVariant: 0 }
    };
  }

  var EXTRA_DEMO = {
    wombtattoo: 1, buttmark: 0, egg: 1, rub: 1, cum: 4, penis: 0,
    semen: { armpit: false, chest: true, face: false, finger: false, foot: false, palm: false, hipback: false, knee: true, spain: true, vagina: false, footVariant: 0 }
  };

  var SEV_LABEL = { high: 'CAO', medium: 'TRUNG BÌNH', low: 'THẤP', info: 'THÔNG TIN', ok: 'ĐÃ KIỂM TRA' };

  var ISSUES = [
    /* ================= NHÓM E1 – EVANESCIA ALPHA ================= */
    {
      id: 'E1a',
      sev: 'high',
      group: 'E1 · Quy trình alpha Evanescia',
      title: 'Evanescia · Lingerie: alpha bán trong suốt bị vẽ như vải đục',
      model: 'Evanescia',
      outfitLabel: 'Lunar Blossom + Lingerie (bộ thường)',
      parts: ['Lng_Blouse', 'Lng_BlouseOpen', 'Lng_Collar', 'Lng_Armstraps', 'Lng_ThighStraps', 'Lng_Choker', 'Lng_Babydoll', 'Lng_FrillWrist', 'Lng_Labubu'],
      materials: ['Lng_* (16 mảnh lingerie)'],
      textures: [
        { file: 'assets/mmd/Evanescia/tex/ling_body_trans.png', note: 'RGBA 2048×2048. 22.9% pixel bán trong suốt; Lng_Blouse / BlouseOpen / Collar: 100% vertex mẫu rơi vào vùng alpha≈180; Armstraps 81%, ThighStraps 64%, Choker 44%, Babydoll 38%. Vùng alpha=0 (Labubu 7.1%, FrillWrist 1.7%, Babydoll 0.2% vertex mẫu) có RGB đen bên dưới.' }
      ],
      what: 'Vải ren/mỏng (áo sơ mi, tay áo, cổ áo, dây đai, babydoll, túi Labubu…) đáng lẽ xuyên thấu nhẹ và lộ da/lớp trong, nhưng đang được xếp như vật liệu đục: vẫn trộn màu (vì MMDToonMaterial dùng CustomBlending SrcAlpha/OneMinusSrcAlpha), NHƯNG nằm ở hàng đợi opaque, ghi depth (depthWrite=true), không cắt pixel alpha=0 (alphaTest=0) và vẫn vẽ viền outline. Hệ quả: lớp mỏng che khuất lớp phía sau, viền đen/cứng bao quanh vải mỏng, đốm tối ở vùng alpha=0 (Labubu / FrillWrist).',
      evidence: [
        'A/B cùng khung hình (đóng băng animation, chỉ đổi cờ material trong bộ nhớ): bật transparent=true cho Lng_* → 15.96% pixel vùng nhân vật đổi >8/255 (nhiễu animation nền ~3.6% trên 7 khung); tay áo và blouse trở nên xuyên thấu rõ rệt.',
        'Bật transparent + depthWrite=false + alphaTest=0.02 + tắt outline → 4.5–5.0% pixel đổi; ảnh đúng chất vải mỏng (bàn tay/lớp trong lộ qua blouse).',
        'Riêng depthWrite=false khi vẫn bật outline làm thân tối đi (hull outline lộ xuyên qua) → bắt buộc tắt outline cho mảnh trong suốt.',
        'Runtime: 14 material Lng_* visible đều transparent=false, depthWrite=true, opacity=1, alphaTest=0, outline bật.'
      ],
      cause: 'mmd_outfit_panel.js – PROFILES.evanescia.transparentMats = {} (≈ dòng 398) nên setMatShown() (≈ dòng 852) luôn ép transparent=false, depthWrite=true, đồng thời không đặt alphaTest. PMX Evanescia để diffuse alpha = 1.0 cho mọi material nên loader không tự bật transparent. Blending vẫn bật vì MMDToonMaterial dùng CustomBlending (không phải NormalBlending).',
      fix: 'Nhóm E1 trong báo cáo – tuỳ chọn 1 (bật transparent + depthWrite=false + tắt outline + alphaTest cho các material có atlas bán trong suốt), 2 (chỉ thêm alphaTest + tắt outline, giữ depthWrite), 3 (giữ nguyên hành vi hiện tại và thay atlas bằng bản đục), 4 (làm theo cơ chế PMX opacity/alpha-detect).',
      setup: { model: 'evanescia', outfit: 'lunar', pieces: evaPieces(null, LINGERIE_FULL) },
      highlight: { type: 'mats', include: ['Lng_'] },
      focus: { yaw: 0, zoom: 0.34, lookY: 11.2 },
      previews: [{ src: TEX.eva + 'ling_body_trans.png', label: 'ling_body_trans.png' }]
    },
    {
      id: 'E1b',
      sev: 'high',
      group: 'E1 · Quy trình alpha Evanescia',
      title: 'Evanescia · Lunar "Mỏng" (lunar_trans / lunar_trans2): lớp vải mỏng bị vẽ như đục',
      model: 'Evanescia',
      outfitLabel: 'Lunar Blossom Mỏng (lunar_trans)',
      parts: ['Body', 'Lun_Legs', 'Lun_Headdress', 'Lun_Ears', 'Lun_Top', 'Lun_Dress', 'Lun_LegLace', 'Lun_Pants2', 'Lun_Pants3', 'Lun_Necklace', 'Lun_Mask', 'Lun_Bracelet', 'Lun_HandRope', 'Lun_Accessories'],
      materials: ['Body', 'Lun_* (trừ Lun_BraClip)'],
      textures: [
        { file: 'assets/mmd/Evanescia/tex/lun_bodyT.png', note: 'RGBA 2048×2048. 100% vertex mẫu của Headdress/Ears/Top/Dress/Pants3/Necklace/Mask/Bracelet/HandRope/Accessories/NailArt/LegLace rơi vào vùng alpha=180; Body & Lun_Legs ~12% bán trong suốt; Pants2 ~25%.' },
        { file: 'assets/mmd/Evanescia/tex/lun_bodyT2.png', note: 'Biến thể màu tối của lun_bodyT.png – cùng cấu trúc alpha.' }
      ],
      what: 'Bộ "Mỏng" dùng atlas lun_bodyT/T2 trong đó hầu hết bề mặt áo/váy/phụ kiện có alpha ≈ 180/255 (bán trong suốt) nhưng code ép đục như E1a. Váy/áo trông đặc hơn dự kiến, outline bao quanh lớp vải mỏng; nếu chỉ tắt depthWrite mà vẫn bật outline thì hull outline lộ xuyên qua làm tối thân.',
      evidence: [
        'A/B cùng khung hình: transparent + depthWrite=false + alphaTest=0.02 + tắt outline → 6.32% pixel đổi >8/255.',
        'Riêng depthWrite=false (vẫn bật outline) → 11.21% pixel đổi và thân tối rõ do outline lộ qua; bật transparent=true đơn thuần chỉ đổi 2.14% (chưa đủ) → cần bộ transparent + depthWrite=false + tắt outline (+ alphaTest).',
        'Chỉ số UV-alpha: 12/18 material Lun_* có 100% vertex mẫu nằm trong vùng alpha=180 của lun_bodyT/T2.'
      ],
      cause: 'Giống E1a: PROFILES.evanescia.transparentMats = {} + setMatShown() ép đục; OutlineEffect luôn vẽ viền (outlineParameters.visible=true, opacity=1). Ghi chú: EVA_LING_FILES cố ý map lingerie sang ling_body.png (đục) ở lunar_trans/lunar_trans2 – đây là chủ đích của mod, không phải lỗi.',
      fix: 'Nhóm E1 – áp dụng cùng quy tắc cho Body/Lun_* khi atlas là lun_bodyT*.png hoặc lun_bodyT2.png (hoặc bất kỳ atlas nào có alpha bán trong suốt).',
      setup: { model: 'evanescia', outfit: 'lunar_trans', pieces: evaPieces() },
      highlight: { type: 'mats', include: ['Body', 'Lun_'], exclude: ['Lun_BraClip'] },
      focus: { yaw: 0, zoom: 0.36, lookY: 10.8 },
      previews: [{ src: TEX.eva + 'lun_bodyT.png', label: 'lun_bodyT.png' }]
    },

    /* ================= E2 – BRACLIP ================= */
    {
      id: 'E2',
      sev: 'medium',
      group: 'E2 · Atlas theo biến thể màu',
      title: 'Evanescia · Lun_BraClip giữ atlas trắng gốc ở bộ tối (Màu 2 / Mỏng 2)',
      model: 'Evanescia',
      outfitLabel: 'Lunar Blossom Màu 2 (lunar_color2) · bật Bra1',
      parts: ['Lun_BraClip'],
      materials: ['Lun_BraClip'],
      textures: [
        { file: 'assets/mmd/Evanescia/tex/lun_body.png', note: 'Đang bị dùng nhầm – vùng BraClip màu trắng nhạt meanRGB ≈ [217, 211, 216].' },
        { file: 'assets/mmd/Evanescia/tex/lun_body2.png', note: 'Đúng ra phải dùng ở lunar_color2 – vùng BraClip gần đen meanRGB ≈ [45, 43, 43].' },
        { file: 'assets/mmd/Evanescia/tex/lun_bodyT2.png', note: 'Đúng ra phải dùng ở lunar_trans2 – vùng BraClip cũng gần đen [45, 43, 43].' }
      ],
      what: 'Khi bật Bra1/Bra2 ở lunar_color2 hoặc lunar_trans2 (bản tối), mọi material Lun_* + Body đổi sang lun_body2.png / lun_bodyT2.png nhưng Lun_BraClip vẫn dùng lun_body.png (trắng nhạt) → miếng khóa áo ngực màu trắng nổi bật trên nền trang phục đen (nhìn rõ từ phía sau). lunar_trans không bị vì lun_bodyT.png trùng RGB với bản gốc ở vùng này.',
      evidence: [
        'Runtime (probe2): map của Lun_BraClip = /assets/mmd/Evanescia/tex/lun_body.png?v=5 trong lunar_color2 và lunar_trans2, trong khi các Lun_* khác = lun_body2.png / lun_bodyT2.png.',
        'Vùng UV BraClip (u 0.505–0.612, v 0.728–0.759): lun_body.png meanRGB [217, 211, 216] vs lun_body2.png / lun_bodyT2.png [45, 43, 43]; 100% pixel lệch >10 (trung bình 170.9). lun_bodyT.png lệch 0.0.'
      ],
      cause: 'mmd_outfit_panel.js – nhánh Evanescia của applyOutfit (≈ dòng 1052–1077): Lun_BraClip chỉ được gọi setMatShown(), không nằm trong vòng lặp applyTextureForMaterial() (chỉ duyệt Body, Lun_Legs, lunarDefs). desiredTextureFile("Lun_BraClip", outfit) vốn đã trả đúng file (vì bắt đầu bằng "Lun_") và pruneTextureCache đã tính nó vào neededTex, nhưng map không bao giờ được cập nhật.',
      fix: 'Nhóm E2 – thêm 1 dòng applyTextureForMaterial(model, byName["Lun_BraClip"], desiredTextureFile("Lun_BraClip", outfit)) sau setMatShown của BraClip (hoặc đưa BraClip vào danh sách lunarDefs). Sửa 1 dòng, không ảnh hưởng bộ khác.',
      setup: { model: 'evanescia', outfit: 'lunar_color2', pieces: evaPieces({ Dress: false, Top: false, Bra1: true }) },
      highlight: { type: 'mats', include: ['Lun_BraClip'] },
      focus: { yaw: 180, zoom: 0.30, lookY: 11.2 },
      previews: [
        { src: TEX.eva + 'lun_body.png', label: 'lun_body.png (đang dùng)' },
        { src: TEX.eva + 'lun_body2.png', label: 'lun_body2.png (đúng)' }
      ]
    },

    /* ================= SPARKLE ================= */
    {
      id: 'S2',
      sev: 'low',
      group: 'S · Sparkle (3D MMD)',
      title: 'Sparkle · Undead (bản không Trans): atlas có alpha bán trong suốt nhưng render đục',
      model: 'Sparkle',
      outfitLabel: 'Undead (undead)',
      parts: ['O12_Undead_HipCoins', 'O12_Undead_NeckCords', 'O12_Undead_Sleeves', 'O12_Undead_Hat', 'O12_Undead_Collar', 'O12_Undead_Capelet', 'O12_Undead_DressTop', 'O12_Undead_Panty', 'O12_Undead_Skeleton', 'O12_Undead_SkirtFlaps'],
      materials: ['O12_Undead_* (12 mảnh không Trans)'],
      textures: [
        { file: 'assets/mmd/Sparxie/tex/Atlas_Undead.png', note: 'Cùng bộ _Black / _Gold / _Red. Vùng UV mẫu có alpha bán trong suốt: HipCoins 25.3%, NeckCords 12.2%, Sleeves 11.9%, Hat 11.1%, còn lại <10%; alpha=0 ≈ 0%.' }
      ],
      what: 'Các mảnh không nằm trong UNDEAD_TRANS_PIECES dùng atlas thường và được render opaque (transparent=false, alphaTest=0, depthWrite=true). Vùng UV của chúng vẫn có một phần pixel bán trong suốt nên viền ren/mềm ở mép bị cắt theo hình học (cứng hơn một chút). Ảnh runtime undead không thấy đốm đen/trong suốt bất thường.',
      evidence: [
        'Thống kê alpha theo UV (mẫu vertex, mod 1.0) trên cả 4 biến thể undead: không có alpha=0 đáng kể; tỉ lệ bán trong suốt cao nhất ở HipCoins 25.3%.',
        'So sánh ảnh runtime undead/undead_black/gold/red: hiển thị đúng, không lỗi rõ.'
      ],
      cause: 'TRANSPARENT_MATS_SPARKLE chỉ gồm 7 mảnh Trans; atlas thường vẫn chứa alpha mềm ở rìa nhưng không có alphaTest.',
      fix: 'Tuỳ chọn (thấp): thêm alphaTest nhỏ (0.05–0.1) cho nhóm mảnh có tỉ lệ bán trong suốt cao (HipCoins, NeckCords, Sleeves, Hat) để làm mềm rìa; hoặc giữ nguyên nếu ảnh hiện tại đã ổn.',
      setup: { model: 'sparkle', outfit: 'undead', extras: zeroExtras() },
      highlight: { type: 'mats', include: UNDEAD_OPAQUE_MATS },
      focus: { yaw: 0, zoom: 0.42, lookY: 10.2 },
      previews: [{ src: TEX.spx + 'Atlas_Undead.png', label: 'Atlas_Undead.png' }]
    },
    {
      id: 'S1',
      sev: 'info',
      group: 'S · Sparkle (3D MMD)',
      title: 'Sparkle · Undead: 7 mảnh "Trans" (CustomBlending + depthWrite=false) – đã A/B, không thấy lỗi ảnh',
      model: 'Sparkle',
      outfitLabel: 'Undead (undead)',
      parts: ['O12_Undead_CapeChains', 'O12_Undead_CoinCutouts', 'O12_Undead_HatFeather', 'O12_Undead_HatTalismans', 'O12_Undead_LegBandages', 'O12_Undead_NeckPearls', 'O12_Undead_ThighCoinCord'],
      materials: ['7 material O12_Undead_* (Trans)'],
      textures: [
        { file: 'assets/mmd/Sparxie/tex/Atlas_Undead_Trans.png', note: 'Cùng bộ _Black / _Gold / _Red _Trans. Vùng UV mẫu: alpha=0 0.4–35.2%, bán trong suốt 38–72% → cần transparent + depthWrite=false (đã bật đúng).' }
      ],
      what: '7 mảnh dùng atlas *_Trans.png với transparent=true, depthWrite=false, DoubleSide, không outline. Material dùng CustomBlending SrcAlpha/OneMinusSrcAlpha và blendDstAlpha = DstAlphaFactor (mặc định của @moeru/three-mmd) – về lý thuyết kênh alpha canvas có thể sai và thứ tự vẽ giữa các mảnh trong cùng SkinnedMesh phụ thuộc material index. Kiểm chứng thực tế: không có lỗi thị giác.',
      evidence: [
        'A/B cùng khung hình (probe6, đóng băng animation): đổi sang NormalBlending (giữ hoặc bật depthWrite=true) → 0 pixel khác biệt so với hiện tại (max diff = 0).',
        'Tắt hẳn blending (NoBlending) → 12.3% pixel đổi (các mảnh Trans thành mảng đục); khôi phục nguyên trạng 7 khung sau lệch 12.6% do animation idle chạy tiếp, nên các thử nghiệm alphaTest/kênh alpha không đủ sạch để kết luận.',
        'Ảnh runtime undead / undead_black / gold / red không thấy viền lạ.'
      ],
      cause: 'Thiết lập gốc của loader MMD; không phải lỗi hiển thị trong pipeline hiện tại.',
      fix: 'Tuỳ chọn kỹ thuật (không bắt buộc): đặt blending = NormalBlending cho các material transparent trong postProcessMaterials(); ảnh hưởng hình ảnh = 0 pixel (đã đo) nhưng đúng chuẩn kênh alpha hơn. Hoặc giữ nguyên (khuyến nghị).',
      setup: { model: 'sparkle', outfit: 'undead', extras: zeroExtras() },
      highlight: { type: 'mats', include: UNDEAD_TRANS_MATS },
      focus: { yaw: 0, zoom: 0.42, lookY: 10.2 },
      previews: [{ src: TEX.spx + 'Atlas_Undead_Trans.png', label: 'Atlas_Undead_Trans.png' }]
    },
    {
      id: 'S3',
      sev: 'low',
      group: 'S · Sparkle (3D MMD)',
      title: 'Sparkle · Extras: texture .webp RGB nền màu da/trắng + vật liệu lệch toon',
      model: 'Sparkle',
      outfitLabel: 'Nude + bật thử Extras (wombtattoo, egg, rub, cum, semen)',
      parts: ['SpxExtrasMat_wombtattoo', 'SpxExtrasMat_egg', 'SpxExtrasMat_buttmark', 'SpxExtrasMat_rub', 'SpxExtrasMat_penis', 'SpxExtrasMat_cum', 'SpxExtrasMat_semen'],
      materials: ['SpxExtrasMat_* (7 module)'],
      textures: [
        { file: 'assets/mmd/Sparxie/extras/extra_egg.webp', note: '140×151 RGB' },
        { file: 'assets/mmd/Sparxie/extras/extra_wombtattoo.webp', note: '503×213 RGB' },
        { file: 'assets/mmd/Sparxie/extras/extra_buttmark.webp', note: '371×124 RGB' },
        { file: 'assets/mmd/Sparxie/extras/extra_rub.webp', note: '1420×829 RGB – bị tint [0.51, 0.525, 0.525]' },
        { file: 'assets/mmd/Sparxie/extras/extra_penis.webp', note: '135×130 RGB' },
        { file: 'assets/mmd/Sparxie/extras/extra_cum.webp', note: '32×32 RGB – rất thấp phân giải' },
        { file: 'assets/mmd/Sparxie/extras/extra_semen.webp', note: '86×86 RGB – thấp phân giải' }
      ],
      what: 'Toàn bộ 7 texture extras là WebP RGB (không kênh alpha), nền màu da/trắng đã nướng sẵn; mesh là miếng dán 3D phủ lên da. egg / wombtattoo / buttmark dùng clone MMDToonMaterial của Body (cùng toon), còn rub / penis / cum / semen dùng MeshStandardMaterial (roughness 0.88, metalness 0, FrontSide) → mô hình chiếu sáng khác toon, dễ lệch màu/bóng so với da; cum (32×32) và semen (86×86) rất thấp phân giải. Ảnh runtime: các miếng dán hiển thị kín, không thấy viền chữ nhật rõ do mesh bám sát bề mặt, nhưng chất liệu trông "phẳng" hơn da.',
      evidence: [
        'PIL: tất cả extras .webp đều mode RGB (không alpha); ảnh sheet extras cho thấy nền màu da/trắng nướng sẵn.',
        'Runtime (probe3): wombtattoo1/2, buttmark1, egg_base/state1 dùng MMDToonMaterial; rub7, cum39, penis25, semen_* dùng MeshStandardMaterial; tất cả transparent=false, depthWrite=true, FrontSide.',
        'Ảnh chụp thử: không thấy khoảng trắng/đen; semen/cum là mảng trắng đục nổi trên da.'
      ],
      cause: 'mmd_controller.js – makeExtrasMaterial() (≈ dòng 1106–1180): chỉ EXTRAS_TOON_MODULES (egg, wombtattoo, buttmark) được clone MMDToonMaterial; các module còn lại dùng MeshStandardMaterial. Texture xuất từ mod gốc ở dạng RGB.',
      fix: 'Tuỳ chọn (thấp): (a) giữ nguyên; (b) thêm alpha cho texture (tách nền) + dùng chung chất liệu toon cho mọi extras; (c) nâng phân giải cum/semen và bỏ tint rub nếu muốn.',
      setup: { model: 'sparkle', outfit: 'nude', extras: EXTRA_DEMO },
      highlight: { type: 'extras', modules: ['wombtattoo', 'egg', 'rub', 'cum', 'semen'] },
      focus: { yaw: 0, zoom: 0.34, lookY: 8.8 },
      previews: [
        { src: TEX.extras + 'extra_wombtattoo.webp', label: 'extra_wombtattoo.webp' },
        { src: TEX.extras + 'extra_rub.webp', label: 'extra_rub.webp' },
        { src: TEX.extras + 'extra_cum.webp', label: 'extra_cum.webp' }
      ]
    },

    /* ================= TOÀN CỤC ================= */
    {
      id: 'S4',
      sev: 'low',
      group: 'Toàn cục · Renderer/Texture',
      title: 'Toàn bộ texture 3D: anisotropy = 1 (mờ khi nhìn nghiêng / xoay nhân vật)',
      model: 'Sparkle',
      outfitLabel: 'Undead (atlas 2048² – dễ thấy nhất)',
      parts: ['Tất cả material đang hiển thị'],
      materials: ['Body / Face / Hair / trang phục'],
      textures: [
        { file: 'assets/mmd/Sparxie/tex/Atlas_Undead*.png', note: '2048×2048 – minFilter LinearMipmapLinear (1008), magFilter Linear (1006), wrap Repeat, flipY=false, colorSpace srgb, mipmap bật, anisotropy=1.' }
      ],
      what: 'Mọi texture MMD (atlas 2048², body, hair, outfit…) đều để anisotropy = 1. Khi xem chếch hoặc xoay nhân vật, atlas 2048² bị lấy mẫu thưa → mờ nhoè viền ren/chi tiết trên vải.',
      evidence: [
        'Runtime (probe1): 100% texture visible có anisotropy=1; các thông số còn lại đều chuẩn (sRGB, flipY=false, RepeatWrapping, mipmap bật, LinearMipmapLinear/Linear).',
        'Không nơi nào trong mmd_controller.js / mmd_outfit_panel.js gọi renderer.capabilities.getMaxAnisotropy() hay gán tex.anisotropy.'
      ],
      cause: 'Không nơi nào set texture.anisotropy (mmd_controller.js postProcessMaterials / mmd_outfit_panel.js getTexture).',
      fix: 'Tuỳ chọn: đặt anisotropy = min(8, maxAnisotropy) cho map trong postProcessMaterials() và getTexture(); cải thiện rõ ở góc nghiêng, tốn thêm ít băng thông cache texture (không tốn thêm VRAM); hoặc giữ 1 nếu ưu tiên tương thích tối đa.',
      setup: { model: 'sparkle', outfit: 'undead', extras: zeroExtras() },
      highlight: { type: 'all' },
      focus: { yaw: 0, zoom: 0.30, lookY: 11.0 },
      previews: []
    },
    {
      id: 'S5',
      sev: 'info',
      group: 'Toàn cục · Renderer/Texture',
      title: 'mmd_controller · postProcessMaterials ép matcap sang sRGB (hiện chưa có matcap)',
      model: 'Sparkle',
      outfitLabel: 'Mặc định (default)',
      parts: [],
      materials: [],
      textures: [],
      what: 'postProcessMaterials() duyệt props = ["map", "matcap", "gradientMap", "emissiveMap", "specularMap"] và ép colorSpace = SRGBColorSpace cho tất cả trừ gradientMap. Matcap (sphere map) là dữ liệu ánh sáng, phải ở Linear – ép sRGB sẽ làm sai màu nếu sau này model có sphere texture.',
      evidence: [
        'Cả Sparxie.pmx và Evanescia.pmx đều không có sphere/matcap texture (sphereTextureIndex = -1) → hiện không có ảnh hưởng thị giác.'
      ],
      cause: 'mmd_controller.js – hàm postProcessMaterials() (≈ dòng 4214+): danh sách props gộp matcap chung với map màu.',
      fix: 'Tuỳ chọn (an toàn, không đổi ảnh hiện tại): bỏ "matcap" khỏi danh sách ép sRGB (chỉ giữ map, emissiveMap, specularMap); hoặc giữ nguyên vì chưa dùng.',
      setup: { model: 'sparkle', outfit: 'default', extras: zeroExtras() },
      highlight: { type: 'none' },
      focus: null,
      previews: []
    },
    {
      id: 'S6',
      sev: 'info',
      group: 'Toàn cục · Renderer/Texture',
      title: 'Texture không được dùng / mồ côi (không nạp runtime)',
      model: 'Sparkle',
      outfitLabel: 'Mặc định (default)',
      parts: [],
      materials: [],
      textures: [
        { file: 'assets/mmd/Sparxie/tex/Atlas_Phoenix_Trans.png', note: '4.38MB – bản Phoenix "Trans" không được PMX lẫn code tham chiếu.' },
        { file: 'assets/mmd/Evanescia/tex/lun_bodyV.png', note: '~3.1MB – biến thể V không đưa vào UI/PMX.' },
        { file: 'assets/mmd/Evanescia/tex/lun_bodyV2.png', note: '~3.2MB – biến thể V màu 2.' },
        { file: 'assets/mmd/Evanescia/tex/lun_bodyVT.png', note: '~3.1MB – biến thể VT.' },
        { file: 'assets/mmd/Evanescia/tex/lun_bodyVT2.png', note: '~3.3MB – biến thể VT màu 2.' },
        { file: 'assets/mmd/Evanescia/tex/eva_face_blush.png', note: 'Có trong bảng texture PMX [9] nhưng không material nào dùng.' },
        { file: 'assets/mmd/Evanescia/tex/eva_face_blushlip.png', note: 'PMX [10] – không material nào dùng.' },
        { file: 'assets/mmd/Evanescia/tex/eva_face_lip.png', note: 'PMX [11] – không material nào dùng.' }
      ],
      what: 'Một số file tồn tại trên đĩa nhưng không được PMX/code tham chiếu, hoặc có trong bảng texture PMX nhưng không material nào dùng. Chúng KHÔNG bị nạp runtime nên không tốn VRAM, chỉ tốn đĩa và gây nhầm lẫn khi bảo trì.',
      evidence: [
        'Quét PMX: Evanescia texture entries [5..11] (lun_body2, lun_bodyT, lun_bodyT2, ling_body_trans, eva_face_blush, eva_face_blushlip, eva_face_lip) không được material nào dùng trong PMX (runtime thay bằng code); lun_bodyV*, lun_bodyVT*, Atlas_Phoenix_Trans.png không có trong PMX.',
        'Grep toàn bộ assets/web/js + index.html: không có tham chiếu tới lun_bodyV*, lun_bodyVT*, Atlas_Phoenix_Trans.png, eva_face_blush*, eva_face_lip.',
        'Runtime: không file nào trong số này xuất hiện trong danh sách texture đã nạp của bất kỳ bộ nào.'
      ],
      cause: 'Tàn dư từ mod gốc / tính năng chưa bật (biến thể V, biểu cảm khuôn mặt).',
      fix: 'Tuỳ chọn (dọn dẹp): xoá các file mồ côi (giảm ~22MB đĩa, không ảnh hưởng runtime) hoặc giữ lại để dành cho tính năng biểu cảm khuôn mặt / biến thể V.',
      setup: { model: 'sparkle', outfit: 'default', extras: zeroExtras() },
      highlight: { type: 'none' },
      focus: null,
      previews: [
        { src: TEX.spx + 'Atlas_Phoenix_Trans.png', label: 'Atlas_Phoenix_Trans.png' },
        { src: TEX.eva + 'lun_bodyV.png', label: 'lun_bodyV.png' },
        { src: TEX.eva + 'eva_face_blush.png', label: 'eva_face_blush.png' }
      ]
    },
    {
      id: 'S7',
      sev: 'info',
      group: 'Toàn cục · Renderer/Texture',
      title: 'VRAM & cache texture: trong ngưỡng, không rò rỉ',
      model: 'Sparkle',
      outfitLabel: 'Undead (undead – mức VRAM cao nhất)',
      parts: [],
      materials: [],
      textures: [
        { file: 'assets/mmd/Sparxie/tex/Atlas_Undead.png', note: '2048² RGBA + mipmap ≈ 21.3MB VRAM (mỗi atlas).' },
        { file: 'assets/mmd/Sparxie/tex/Atlas_Undead_Trans.png', note: '2048² RGBA + mipmap ≈ 21.3MB VRAM.' }
      ],
      what: 'VRAM texture visible (RGBA8 + mipmap 4/3): Sparkle Undead = 5 texture (body 2048×1366, face 1024², hair 2048², 2 atlas 2048²) ≈ 83.6MB; default / succubus / phoenix ≈ 62.2MB; mahiru ≈ 51.6MB; nude ≈ 40.9MB; Evanescia lunar ≈ 32.0MB; Evanescia + lingerie ≈ 53.3MB; Evanescia Mỏng ≈ 32.0MB. pruneTextureCache() giải phóng texture của bộ cũ khi đổi bộ.',
      evidence: [
        'Runtime (probe1/probe2): đếm texture URL visible + kích thước thực từng texture; renderer.info.memory.textures ≈ 8–10 khi chạy.',
        'Thanh lọc cache: pruneTextureCache() chỉ giữ texture cần cho bộ hiện tại (neededTex).'
      ],
      cause: 'Không có lỗi; chỉ là thông tin dung lượng.',
      fix: 'Không cần sửa. Nếu muốn giảm VRAM: nén atlas Trans xuống 1024² hoặc dùng KTX2/BC7 (cần thêm loader) – không bắt buộc.',
      setup: { model: 'sparkle', outfit: 'undead', extras: zeroExtras() },
      highlight: { type: 'none' },
      focus: null,
      previews: []
    },

    /* ================= ĐÃ KIỂM TRA – ỔN ================= */
    {
      id: 'S8',
      sev: 'ok',
      group: 'Đã kiểm tra – ổn',
      title: 'Sparkle · Succubus: ~21% pixel đen là thiết kế, không phải lỗi',
      model: 'Sparkle',
      outfitLabel: 'Succubus Đen (succubus_black)',
      parts: ['O4_Top_Bra_Belt', 'O4_Skirt_Panties', 'O4_Wings_Tail', 'O4_Boots', 'O4_Horns', 'O4_Arms_ThighStraps'],
      materials: ['O4_* (6 mảnh)'],
      textures: [
        { file: 'assets/mmd/Sparxie/tex/succubus_black.png', note: 'RGB 2048² – 21% pixel (0,0,0), không có kênh alpha.' },
        { file: 'assets/mmd/Sparxie/tex/succubus_white.png', note: 'RGB 2048² – 21% pixel đen, không có kênh alpha.' }
      ],
      what: 'succubus_black.png / succubus_white.png có ~21% pixel đen tuyệt đối; đây là các mảng chất liệu đen (latex/ren tối) được vẽ chủ ý, alpha = 255 toàn bộ (ảnh RGB, không có kênh alpha), không có pixel tím/hồng kiểu "missing texture". Cả 6 mảnh hiển thị đúng thiết kế.',
      evidence: [
        'PIL: mode RGB, 21% pixel (0,0,0), không có alpha; kích thước 2048×2048 khớp UV.',
        'Ảnh runtime succubus_black / succubus_white: hiển thị đúng thiết kế.'
      ],
      cause: '—',
      fix: '—',
      setup: { model: 'sparkle', outfit: 'succubus_black', extras: zeroExtras() },
      highlight: { type: 'none' },
      focus: { yaw: 0, zoom: 0.5, lookY: 10.2 },
      previews: [{ src: TEX.spx + 'succubus_black.png', label: 'succubus_black.png' }]
    },
    {
      id: 'S9',
      sev: 'ok',
      group: 'Đã kiểm tra – ổn',
      title: 'Quét toàn bộ material/texture 3D: không thiếu file, không placeholder 1×1, thông số chuẩn',
      model: 'Sparkle',
      outfitLabel: 'Mặc định (default) – đã quét chéo mọi bộ',
      parts: [],
      materials: ['Tất cả (Sparkle 48 mat + Evanescia 39 mat)'],
      textures: [],
      what: 'Đã kiểm tra tất cả material visible của mọi bộ Sparkle (default, succubus_black/white, undead + 3 biến thể, phoenix, nude, mahiru) và Evanescia (lunar, color2, trans, trans2, lingerie): không có map null, không còn placeholder 1×1 (data:image) ở material visible, không file 404; mọi texture đúng kích thước (2048², 2048×1366, 1024²), colorSpace=srgb, flipY=false, RepeatWrapping, mipmap bật, LinearMipmapLinear/Linear; 7 mảnh Undead Trans đúng transparent + depthWrite=false; Phoenix 12 mảnh 0% alpha=0; Hair_Mahiru 0% alpha=0. Hai file body/face dùng chung cho mọi bộ đều ổn.',
      evidence: [
        'Runtime dump (probe1/probe2): 183 lượt material visible (105 opaque Sparkle + 50 opaque Evanescia + 28 transparent Sparkle) – 0 bất thường về map/kích thước/colorSpace/flipY/wrap/filter.',
        'Các material đang ẩn vẫn giữ placeholder 1×1 qua loadingManager.setURLModifier cho tới khi bộ tương ứng được bật – đúng thiết kế deferred load, không rò rỉ ra material visible.'
      ],
      cause: '—',
      fix: '—',
      setup: { model: 'sparkle', outfit: 'default', extras: zeroExtras() },
      highlight: { type: 'none' },
      focus: null,
      previews: []
    },
    {
      id: 'L1',
      sev: 'ok',
      group: 'Đã kiểm tra – ổn',
      title: 'Live2D: 5 model, mỗi model 1 texture 4096² RGBA – đầy đủ file',
      model: 'Live2D (2D)',
      outfitLabel: 'Không đổi scene 3D',
      parts: [],
      materials: [],
      textures: [
        { file: 'assets/live2d/mao_pro/mao_pro.4096/texture_00.png', note: '4096² RGBA – 7.8MB' },
        { file: 'assets/live2d/sparkle_v2_vts/textures/texture_00.png', note: '4096² RGBA – 9.2MB' },
        { file: 'assets/live2d/yui-lolita/yui-lolita.4096/texture_00.png', note: '4096² RGBA – 8.6MB' },
        { file: 'assets/live2d/yui-origin/yui-origin.4096/texture_00.png', note: '4096² RGBA – 4.1MB' },
        { file: 'assets/live2d/yui-sister/yui-sister.4096/texture_00.png', note: '4096² RGBA – 5.3MB' }
      ],
      what: 'mao_pro, sparkle_v2_vts, yui-lolita, yui-origin, yui-sister: mỗi model có đúng 1 texture 4096×4096 RGBA; mọi file .moc3 / physics3.json / motion3.json được model3.json tham chiếu đều tồn tại; không có texture thiếu/hỏng. Mỗi model ≈ 89.5MB VRAM khi nạp (4096²×4×4/3); controller phá model cũ khi đổi model nên chỉ giữ 1 model. Renderer cấu hình resolution = min(dpr, 2) – hợp lý. Không phát hiện lỗi texture/material.',
      evidence: [
        'Kiểm tra model3.json → FileReferences.Textures: 5/5 texture tồn tại, đúng 4096×4096 RGBA (PIL).',
        'live2d_controller.js: destroy() model cũ (≈ dòng 666), destroy toàn bộ khi tắt (≈ dòng 746).'
      ],
      cause: '—',
      fix: '—',
      setup: null,
      highlight: { type: 'none' },
      focus: null,
      previews: []
    }
  ];

  window.TEX_AUDIT_DATA = {
    version: '1.0',
    generatedAt: '2026-12-21',
    sevLabel: SEV_LABEL,
    issues: ISSUES
  };
})();

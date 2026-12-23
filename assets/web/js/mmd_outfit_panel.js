/**
 * Sparxie Outfit Panel v2
 * ------------------------------------------------------------------
 * Bảng điều khiển trang phục cho các model MMD:
 * - Sparkle (/user_mmd/Sparxie/Sparxie.pmx): Mặc định, Succubus (Đen/Trắng),
 *   Undead (4 màu), Phoenix; mục Khác mở khóa Nude + các tính năng phía dưới
 *   bằng mã 8 số (mặc định 17012007).
 * - Evanescia (/assets/mmd/Evanescia/Evanescia.pmx): Lunar Blossom (4 biến
 *   thể màu/trong) + Nude; mảnh Lunar Blossom và mảnh Lingerie (mặc đè lên
 *   Lunar/Nude) trong hai lưới riêng.
 *
 * - Bật/tắt từng mảnh của từng bộ; mỗi bộ/nhân vật nhớ trạng thái riêng.
 * - Nút Đặt lại cho từng bộ.
 * - Tóc Mahiru dùng được với mọi bộ (chỉ Sparkle).
 * - 5 thanh trượt dáng người 0-100%: Ngực / Mông / Đùi / VaginaOpen / AnusOpen
 *   (morph Chest+/Hip+/Thighs+/VaginaOpen/AnusOpen).
 * - Thanh Độ sáng 0-100 (mặc định 50 = preset đã lưu của nhân vật).
 * - Chân trần (BareFeet) luôn bật với Sparkle; đã ẩn nút bật/tắt.
 *
 * Bản SparkleRust: dùng window.sparkleMMD (three.js) và đồng bộ chế độ xem
 * 2D/3D qua window.sparkleApp.
 */
(function () {
    'use strict';

    if (window.__sparxieOutfitPanelInstalled) return;
    window.__sparxieOutfitPanelInstalled = true;

    var NUDE_UNLOCK_KEY = 'sparkle_rust_nude_unlocked_v1';
    // Khóa cũ từng lưu trạng thái mở khóa; nay chỉ dùng để dọn sạch (không ghi nhớ nữa).
    var NUDE_UNLOCK_COOKIE = 'sparkle_rust_nude_unlocked_v1';
    var NUDE_PASSCODE = '17012007';
    var PANEL_POS_KEY = 'sparkle_rust_outfit_panel_pos_v1';
    var ROOT_ID = 'sparxie-outfit-ui';

    // ─────────────────────────── Danh sách mảnh (Sparkle) ───────────────────────────

    // [mã mảnh (hậu tố material), nhãn hiển thị, mặc định bật]
    var PIECES_SPARKLE = {
        default: [
            ['Belt', 'Thắt lưng', true],
            ['Boots', 'Bốt', true],
            ['Dress_Skirt', 'Váy', true],
            ['Gloves_Accessories', 'Găng & phụ kiện', true],
            ['Headdress', 'Phụ kiện đầu', true],
            ['Innerwear', 'Đồ lót', true],
            ['Top', 'Áo', true]
        ],
        succubus: [
            ['Arms_ThighStraps', 'Dây tay & đùi', true],
            ['Boots', 'Bốt', true],
            ['Horns', 'Sừng', true],
            ['Skirt_Panties', 'Váy & quần lót', true],
            ['Top_Bra_Belt', 'Áo & đai', true],
            ['Wings_Tail', 'Cánh & đuôi', true]
        ],
        undead: [
            ['CapeChains', 'Dây choàng vai', true],
            ['Capelet', 'Áo choàng ngắn', true],
            ['CoinCutouts', 'Đồng tiền cắt', true],
            ['Collar', 'Cổ áo', true],
            ['DressTop', 'Váy trên', true],
            ['Hat', 'Mũ', true],
            ['HatFeather', 'Lông mũ', true],
            ['HatTalismans', 'Bùa trên mũ', true],
            ['HipCoins', 'Đồng tiền hông', true],
            ['LegBandages', 'Băng chân', true],
            ['NeckCords', 'Dây cổ', true],
            ['NeckPearls', 'Ngọc cổ', true],
            ['NippleTalismans', 'Bùa ngực', false],
            ['OfudaSling', 'Đai Ofuda', false],
            ['Panty', 'Quần lót', true],
            ['Skeleton', 'Xương', true],
            ['SkirtFlaps', 'Vạt váy', true],
            ['Sleeves', 'Tay áo', true],
            ['ThighCoinCord', 'Dây đồng tiền đùi', true]
        ],
        phoenix: [
            ['Apron', 'Tạp dề', true],
            ['ApronRibbon', 'Ruy băng tạp dề', true],
            ['ArmFrills', 'Diềm tay', true],
            ['BikiniBottom', 'Quần bikini', true],
            ['BikiniTop', 'Áo bikini', true],
            ['Collar', 'Cổ áo', true],
            ['Cuff', 'Cổ tay', false],
            ['GarterStrap', 'Dây đùi', true],
            ['Headband', 'Băng đô', true],
            ['NippleBandaids', 'Băng ngực', false],
            ['ThighStraps', 'Dây đùi', true],
            ['VaginaBandaid', 'Băng kín', false]
        ],
        nude: []
    };

    var MAT_PREFIX_SPARKLE = {
        default: 'Def_',
        succubus: 'O4_',
        undead: 'O12_Undead_',
        phoenix: 'O08_Phoenix_'
    };

    // Mảnh trong suốt của Undead (dùng atlas *_Trans)
    var UNDEAD_TRANS_PIECES = {
        CapeChains: true, CoinCutouts: true, HatFeather: true, HatTalismans: true,
        LegBandages: true, NeckPearls: true, ThighCoinCord: true
    };

    var SUCC_MATS = PIECES_SPARKLE.succubus.map(function (p) { return 'O4_' + p[0]; });
    var UNDEAD_MATS = PIECES_SPARKLE.undead.map(function (p) { return 'O12_Undead_' + p[0]; });
    var PHOENIX_MATS = PIECES_SPARKLE.phoenix.map(function (p) { return 'O08_Phoenix_' + p[0]; });
    var TRANSPARENT_MATS_SPARKLE = {};
    Object.keys(UNDEAD_TRANS_PIECES).forEach(function (k) { TRANSPARENT_MATS_SPARKLE['O12_Undead_' + k] = true; });

    // ─────────────────────────── Đồ chơi & Ấn ký (Sparkle) ───────────────────────────

    var EXTRAS_ICON_BASE = '/assets/web/img/toys/';
    // [khóa, nhãn, tệp biểu tượng]
    var EXTRAS_SEMEN_PARTS = [
        ['face', 'Trán', 'porn_face.png'],
        ['chest', 'Ngực', 'porn_chest.png'],
        ['spain', 'Bụng', 'porn_spain.png'],
        ['vagina', 'Kín', 'porn_vagina.png'],
        ['finger', 'Ngón tay', 'porn_finger.png'],
        ['palm', 'Lòng bàn tay', 'porn_plam.png'],
        ['armpit', 'Nách', 'porn_armpit.png'],
        ['knee', 'Đầu gối', 'porn_knee.png'],
        ['hipback', 'Mông', 'porn_hipback.png'],
        ['foot', 'Bàn chân', 'porn_foot.png']
    ];
    var EXTRAS_CHIP_GROUPS = {
        wombtattoo: [[0, 'Tắt'], [1, 'Ấn tim'], [2, 'Ấn ký']],
        buttmark: [[0, 'Tắt'], [1, 'Bàn tay'], [2, 'Vạch đếm'], [3, 'Sọc']],
        egg: [[0, 'Tắt'], [1, 'Cơ bản'], [2, 'Rung'], [3, 'Điều khiển']],
        rub: [[0, 'Tắt'], [1, 'Bôi']],
        penis: [[0, 'Tắt'], [1, 'Bật']]
    };

    function defaultExtras() {
        return {
            wombtattoo: 0, buttmark: 0,
            semen: {
                armpit: false, chest: false, face: false, finger: false, foot: false,
                palm: false, hipback: false, knee: false, spain: false, vagina: false,
                footVariant: 0
            },
            cum: 0, penis: 0, rub: 0, egg: 0
        };
    }

    function cloneExtras(st) { return JSON.parse(JSON.stringify(st || defaultExtras())); }

    function sanitizeExtras(src) {
        var out = defaultExtras();
        if (!src || typeof src !== 'object') return out;
        function toInt(v, lo, hi, dflt) {
            var n = Number(v);
            if (!isFinite(n)) return dflt;
            return Math.max(lo, Math.min(hi, Math.round(n)));
        }
        out.wombtattoo = toInt(src.wombtattoo, 0, 2, 0);
        out.buttmark = toInt(src.buttmark, 0, 3, 0);
        out.cum = toInt(src.cum, 0, 10, 0);
        out.penis = toInt(src.penis, 0, 1, 0);
        out.rub = toInt(src.rub, 0, 1, 0);
        out.egg = toInt(src.egg, 0, 3, 0);
        if (src.semen && typeof src.semen === 'object') {
            EXTRAS_SEMEN_PARTS.forEach(function (p) {
                if (typeof src.semen[p[0]] === 'boolean') out.semen[p[0]] = src.semen[p[0]];
            });
            out.semen.footVariant = toInt(src.semen.footVariant, 0, 1, 0);
        }
        return out;
    }

    function cloneExtrasPublic(st) { return JSON.parse(JSON.stringify(st || defaultExtras())); }

    // ─────────────────────────── Bộ / màu (Sparkle) ───────────────────────────

    var OUTFIT_GROUPS_SPARKLE = [
        {
            title: 'Mặc định',
            items: [{ id: 'default', label: 'Mặc định', family: 'default' }]
        },
        {
            title: 'Succubus',
            items: [
                { id: 'succubus_black', label: 'Đen', family: 'succubus' },
                { id: 'succubus_white', label: 'Trắng', family: 'succubus' }
            ]
        },
        {
            title: 'Undead',
            items: [
                { id: 'undead', label: 'Undead', family: 'undead' },
                { id: 'undead_black', label: 'Đen', family: 'undead' },
                { id: 'undead_gold', label: 'Vàng', family: 'undead' },
                { id: 'undead_red', label: 'Đỏ', family: 'undead' }
            ]
        },
        {
            title: 'Phoenix',
            items: [{ id: 'phoenix', label: 'Phoenix', family: 'phoenix' }]
        },
        {
            title: 'Khác',
            items: [{ id: 'nude', label: 'Nude', family: 'nude' }]
        }
    ];

    var OUTFIT_LABELS_SPARKLE = {
        'default': 'Mặc định',
        'succubus_black': 'Succubus Đen',
        'succubus_white': 'Succubus Trắng',
        'undead': 'Undead',
        'undead_black': 'Undead Đen',
        'undead_gold': 'Undead Vàng',
        'undead_red': 'Undead Đỏ',
        'phoenix': 'Phoenix',
        'nude': 'Nude'
    };

    var OUTFIT_FAMILY_SPARKLE = {
        'default': 'default',
        'succubus_black': 'succubus',
        'succubus_white': 'succubus',
        'undead': 'undead',
        'undead_black': 'undead',
        'undead_gold': 'undead',
        'undead_red': 'undead',
        'phoenix': 'phoenix',
        'nude': 'nude'
    };

    var SUCC_FILES = {
        'succubus_black': 'succubus_black.png',
        'succubus_white': 'succubus_white.png'
    };
    var UNDEAD_FILES = {
        'undead': { d: 'Atlas_Undead.png', trans: 'Atlas_Undead_Trans.png' },
        'undead_black': { d: 'Atlas_Undead_Black.png', trans: 'Atlas_Undead_Black_Trans.png' },
        'undead_gold': { d: 'Atlas_Undead_Gold.png', trans: 'Atlas_Undead_Gold_Trans.png' },
        'undead_red': { d: 'Atlas_Undead_Red.png', trans: 'Atlas_Undead_Red_Trans.png' }
    };

    // ─────────────────────────── Dữ liệu Evanescia ───────────────────────────

    var EVA_OUTFIT_GROUPS = [
        {
            title: 'Lunar Blossom',
            items: [
                { id: 'lunar', label: 'Gốc', family: 'lunar' },
                { id: 'lunar_color2', label: 'Màu 2', family: 'lunar' },
                { id: 'lunar_trans', label: 'Mỏng', family: 'lunar' },
                { id: 'lunar_trans2', label: 'Mỏng 2', family: 'lunar' }
            ]
        },
        {
            title: 'Khác',
            items: [{ id: 'nude', label: 'Nude', family: 'nude' }]
        }
    ];

    var OUTFIT_LABELS_EVA = {
        'lunar': 'Lunar Blossom',
        'lunar_color2': 'Lunar Blossom Màu 2',
        'lunar_trans': 'Lunar Blossom Mỏng',
        'lunar_trans2': 'Lunar Blossom Mỏng 2',
        'nude': 'Nude'
    };

    var OUTFIT_FAMILY_EVA = {
        'lunar': 'lunar',
        'lunar_color2': 'lunar',
        'lunar_trans': 'lunar',
        'lunar_trans2': 'lunar',
        'nude': 'nude'
    };

    // Atlas thân Lunar theo bộ/màu (biến thể V/VT không đưa vào UI).
    var EVA_LUN_FILES = {
        'lunar': 'lun_body.png',
        'lunar_color2': 'lun_body2.png',
        'lunar_trans': 'lun_bodyT.png',
        'lunar_trans2': 'lun_bodyT2.png',
        'nude': 'lun_body.png'
    };

    // Atlas Lingerie theo trạng thái trong (trans=0 -> Transparent.dds mặc định
    // của mod Lingerie; trans=1 -> NonTransparent.dds).
    var EVA_LING_FILES = {
        'lunar': 'ling_body_trans.png',
        'lunar_color2': 'ling_body_trans.png',
        'lunar_trans': 'ling_body.png',
        'lunar_trans2': 'ling_body.png',
        'nude': 'ling_body_trans.png'
    };

    // Mảnh Lunar Blossom + Lingerie (chỉ các mảnh cơ bản; không gồm hiệu ứng NSFW
    // nặng của pack gốc như semen/cum/penis/virgin-blood/X-ray/insertion/...).
    // Đã lọc bỏ các mảnh dư thừa / không có hiệu ứng thị giác rõ (đo bằng render
    // thực tế trên app):
    //   - BraClip: chỉ là móc khóa sau lưng của áo ngực, bật riêng gần như vô hình;
    //     mesh này được tự động hiện/ẩn theo Bra1/Bra2 trong applyOutfit.
    //   - NailArt: chỉ có móng ở một bàn tay, vài pixel, trùng chức năng với Nails.
    //   - EvaEars: trùng hoàn toàn với Tai (Ears) của Lunar, chỉ khác atlas.
    // Lưu ý: Bra1/Bra2/Pants2/Pants3 là đồ lót trong của bộ Lunar, vẫn có tác dụng
    // khi tắt Váy/Áo nên được giữ lại. Các material đã gỡ được ẩn cố định trong
    // applyOutfit (EVA_RETIRED_MATS).
    var EVA_PIECES = {
        lunar: [
            ['Dress', 'Váy', true],
            ['Top', 'Áo', true],
            ['Bra1', 'Áo ngực 1', false],
            ['Bra2', 'Áo ngực 2', false],
            ['Pants2', 'Quần 2', false],
            ['Pants3', 'Quần 3', false],
            ['Headdress', 'Phụ kiện đầu', true],
            ['Ears', 'Tai', true],
            ['Necklace', 'Dây chuyền', false],
            ['Mask', 'Mặt nạ', false],
            ['Bracelet', 'Vòng tay', false],
            ['HandRope', 'Dây tay', false],
            ['Accessories', 'Phụ kiện', false],
            ['LegLace', 'Ren chân', true]
        ],
        lingerie: [
            ['Babydoll', 'Váy ngủ', false],
            ['Bra', 'Áo ngực ren', false],
            ['Choker', 'Vòng cổ ren', false],
            ['Evabowtie', 'Nơ cổ', false],
            ['Garter', 'Đai thắt lưng', false],
            ['Armstraps', 'Dây bắp tay', false],
            ['FrillWrist', 'Diềm cổ tay', false],
            ['ThighStraps', 'Dây đùi', false],
            ['PantyClosed', 'Quần lót kín', false],
            ['PantyOpen', 'Quần lót hở', false],
            ['Evajacket', 'Áo khoác Eva', false],
            ['HairAcc', 'Phụ kiện tóc', false],
            ['NavelPiercing', 'Khuyên rốn', false],
            ['Blouse', 'Áo sơ mi', false],
            ['BlouseOpen', 'Áo sơ mi mở', false],
            ['Collar', 'Cổ áo', false],
            ['Labubu', 'Búp bê Labubu', false],
            ['Nails', 'Móng tay', false]
        ],
        nude: []
    };

    // Material của các mảnh đã gỡ: phải ẩn cố định vì applyOutfit chỉ duyệt các
    // mảnh còn trong EVA_PIECES (nếu không, mesh sẽ hiện mặc định).
    var EVA_RETIRED_MATS = ['Lun_NailArt', 'Lng_EvaEars'];

    // Nhóm mảnh loại trừ lẫn nhau (chọn 1 mảnh sẽ tắt các mảnh còn lại trong nhóm).
    // fallback: khi tắt mảnh duy nhất đang bật thì tự bật lại mảnh fallback.
    var EVA_EXCLUSIVE = [
        { members: [['lunar', 'Bra1'], ['lunar', 'Bra2']] },
        { members: [['lunar', 'Pants2'], ['lunar', 'Pants3']] },
        { members: [['lingerie', 'PantyClosed'], ['lingerie', 'PantyOpen']] },
        { members: [['lingerie', 'Blouse'], ['lingerie', 'BlouseOpen']] }
    ];

    // ─────────────────────────── Profile registry ───────────────────────────

    var PROFILES = {
        sparkle: {
            key: 'sparkle',
            lsKey: 'sparkle_rust_outfit_v2',
            texDirFallback: '/assets/mmd/Sparxie/tex/',
            title: 'Sparkle',
            ariaLabel: 'Trang phục Sparkle',
            defaultOutfit: 'default',
            groups: OUTFIT_GROUPS_SPARKLE,
            labels: OUTFIT_LABELS_SPARKLE,
            outfitFamily: OUTFIT_FAMILY_SPARKLE,
            pieces: PIECES_SPARKLE,
            transparentMats: TRANSPARENT_MATS_SPARKLE,
            hasHairRow: true,
            bareFeetMorph: true,
            hasUndeadRev: true,
            exclusiveGroups: [],
            isModel: isSparxieModel,
            desiredTextureFile: sparkleTextureFile,
            pieceSections: function () {
                return [{ family: null, dynamic: true, title: 'Mảnh trang phục' }];
            }
        },
        evanescia: {
            key: 'evanescia',
            lsKey: 'sparkle_rust_outfit_evanescia_v1',
            texDirFallback: '/assets/mmd/Evanescia/tex/',
            title: 'Evanescia',
            ariaLabel: 'Trang phục Evanescia',
            defaultOutfit: 'lunar',
            groups: EVA_OUTFIT_GROUPS,
            labels: OUTFIT_LABELS_EVA,
            outfitFamily: OUTFIT_FAMILY_EVA,
            pieces: EVA_PIECES,
            transparentMats: {},
            hasHairRow: false,
            bareFeetMorph: false,
            hasUndeadRev: false,
            exclusiveGroups: EVA_EXCLUSIVE,
            isModel: isEvanesciaModel,
            desiredTextureFile: evanesciaTextureFile,
            pieceSections: function () {
                return [
                    { family: 'lunar', dynamic: false, title: 'Mảnh Lunar Blossom' },
                    { family: 'lingerie', dynamic: false, title: 'Mảnh Lingerie' }
                ];
            }
        }
    };

    // ─────────────────────────── State ───────────────────────────

    // Bản lưu cũ (trước khi đối chiếu với blend Sparxie_TangtangLilUndead.blend) bật
    // nhầm Đai Ofuda và tắt nhầm Tay áo / Dây cổ / Ngọc cổ. Khi di trú chỉ sửa 4
    // mảnh này, giữ nguyên các lựa chọn khác (Hat, DressTop, ...) và sliders.
    var UNDEAD_DEFAULTS_REV = 2;
    var UNDEAD_DEFAULTS_V2 = {
        Sleeves: true,
        NeckCords: true,
        NeckPearls: true,
        OfudaSling: false
    };

    var SLIDER_DEFS = [
        { key: 'chest', label: 'Ngực', morph: 'Chest+' },
        { key: 'hip', label: 'Mông', morph: 'Hip+' },
        { key: 'thigh', label: 'Đùi', morph: 'Thighs+' },
        { key: 'vaginaOpen', label: 'VaginaOpen', morph: 'VaginaOpen' },
        { key: 'anusOpen', label: 'AnusOpen', morph: 'AnusOpen' }
    ];

    // Mốc 50% = preset ánh sáng cố định của SparkleRust (controller đã cấu hình sẵn).
    var BRIGHTNESS_BASE = { ambient: 4.5, directional: 2.5, exposure: 1.25 };

    function defaultPieces(prof) {
        var out = {};
        Object.keys(prof.pieces).forEach(function (family) {
            var m = {};
            prof.pieces[family].forEach(function (p) { m[p[0]] = p[2]; });
            out[family] = m;
        });
        return out;
    }

    function defaultState(prof) {
        var st = {
            outfit: prof.defaultOutfit,
            bareFeet: true,
            mahiruHair: false,
            sliders: { chest: 0, hip: 0, thigh: 0, vaginaOpen: 0, anusOpen: 0 },
            brightness: 50,
            pieces: defaultPieces(prof)
        };
        if (prof.hasUndeadRev) st.undeadPiecesRev = UNDEAD_DEFAULTS_REV;
        if (prof.key === 'sparkle') st.extras = defaultExtras();
        return st;
    }

    function sanitizeState(parsed, st, prof) {
        if (!parsed || typeof parsed !== 'object') return st;
        if (typeof parsed.outfit === 'string' && prof.labels[parsed.outfit]) st.outfit = parsed.outfit;
        // Chân trần luôn bật (kể cả với bản lưu cũ đang tắt) và không còn nút tắt.
        st.bareFeet = true;
        st.mahiruHair = parsed.mahiruHair === true;
        if (typeof parsed.brightness === 'number' && isFinite(parsed.brightness)) {
            st.brightness = Math.max(0, Math.min(100, Math.round(parsed.brightness)));
        }
        if (parsed.sliders && typeof parsed.sliders === 'object') {
            ['chest', 'hip', 'thigh', 'vaginaOpen', 'anusOpen'].forEach(function (k) {
                var v = Number(parsed.sliders[k]);
                if (isFinite(v)) st.sliders[k] = Math.max(0, Math.min(100, Math.round(v)));
            });
        }
        if (parsed.pieces && typeof parsed.pieces === 'object') {
            Object.keys(st.pieces).forEach(function (family) {
                var src = parsed.pieces[family];
                if (!src || typeof src !== 'object') return;
                Object.keys(st.pieces[family]).forEach(function (piece) {
                    if (typeof src[piece] === 'boolean') st.pieces[family][piece] = src[piece];
                });
            });
        }
        if (prof.hasUndeadRev && (Number(parsed.undeadPiecesRev) || 0) < UNDEAD_DEFAULTS_REV) {
            var srcUndead = parsed.pieces && parsed.pieces.undead;
            if (srcUndead && typeof srcUndead === 'object') {
                Object.keys(UNDEAD_DEFAULTS_V2).forEach(function (piece) {
                    var want = UNDEAD_DEFAULTS_V2[piece];
                    if (typeof srcUndead[piece] === 'boolean' && srcUndead[piece] !== want) {
                        st.pieces.undead[piece] = want;
                    }
                });
            }
        }
        if (prof.hasUndeadRev) st.undeadPiecesRev = UNDEAD_DEFAULTS_REV;
        if (prof.key === 'sparkle') st.extras = sanitizeExtras(parsed.extras);
        return st;
    }

    function currentOriginPort() {
        try { return String((window.location && window.location.port) || ''); } catch (e) { return ''; }
    }

    function readUnlockCookie() {
        try {
            var raw = document.cookie || '';
            var parts = raw.split(';');
            for (var i = 0; i < parts.length; i++) {
                var item = parts[i].replace(/^\s+/, '');
                var eq = item.indexOf('=');
                if (eq < 0) continue;
                if (item.slice(0, eq) === NUDE_UNLOCK_COOKIE) {
                    return decodeURIComponent(item.slice(eq + 1));
                }
            }
        } catch (e) { /* bỏ qua */ }
        return '';
    }

    // Không lưu trạng thái mở khóa: mỗi lần bấm nút Trang phục phải nhập lại mã.
    function clearUnlockPersistence() {
        try {
            if (window.localStorage) window.localStorage.removeItem(NUDE_UNLOCK_KEY);
        } catch (e) { /* bỏ qua */ }
        try {
            document.cookie = NUDE_UNLOCK_COOKIE + '=; path=/; max-age=0; SameSite=Lax';
        } catch (e) { /* bỏ qua */ }
    }

    function writeUnlockPersistence() {
        // Cố ý không ghi nhớ: khóa lại ngay sau mỗi phiên mở bảng.
        clearUnlockPersistence();
    }

    function loadNudeUnlocked() {
        clearUnlockPersistence();
        return false;
    }

    var nudeUnlocked = false;
    loadNudeUnlocked();

    function syncNudeUnlockedFromStorage() {
        return nudeUnlocked === true;
    }

    function refreshNudeUnlockedFromStorage() {
        return nudeUnlocked === true;
    }

    function lockNudeAgain() {
        nudeUnlocked = false;
        clearUnlockPersistence();
        if (passInputEl) {
            passInputEl.value = '';
            passInputEl.disabled = false;
        }
        if (passErrEl) passErrEl.textContent = '';
        applyNudeLockUi();
    }

    function saveStateFor(prof, st) {
        try {
            if (window.localStorage) window.localStorage.setItem(prof.lsKey, JSON.stringify(st));
        } catch (e) { /* bỏ qua */ }
    }

    function loadStateFor(prof) {
        var st = defaultState(prof);
        try {
            var raw = window.localStorage && window.localStorage.getItem(prof.lsKey);
            if (raw) {
                var parsed = JSON.parse(raw);
                sanitizeState(parsed, st, prof);
                if (!nudeUnlocked && st.outfit === 'nude') st.outfit = prof.defaultOutfit;
                if (prof.hasUndeadRev && (!parsed || (Number(parsed.undeadPiecesRev) || 0) < UNDEAD_DEFAULTS_REV)) saveStateFor(prof, st);
                return st;
            }
        } catch (e) { /* localStorage có thể bị chặn */ }
        return st;
    }

    // ────────────────────── Model / material utils ──────────────────────

    function getCurrentModel() {
        var mmdApi = window.sparkleMMD;
        if (!mmdApi) return null;
        if (typeof mmdApi.getModel === 'function') return mmdApi.getModel();
        if (typeof mmdApi.getCurrentModel === 'function') return mmdApi.getCurrentModel();
        return null;
    }

    function getMaterials(model) {
        if (!model || !model.mesh) return [];
        var m = model.mesh.material;
        if (!m) return [];
        return Array.isArray(m) ? m : [m];
    }

    function hasMatPrefix(model, prefix) {
        var mats = getMaterials(model);
        for (var i = 0; i < mats.length; i++) {
            if (mats[i] && typeof mats[i].name === 'string' && mats[i].name.indexOf(prefix) === 0) return true;
        }
        return false;
    }

    function isSparxieModel(model) {
        if (!model || !model.mesh) return false;
        if (model.modelKey === 'evanescia') return false;
        var name = String(model.configName || '').toLowerCase();
        var url = String(model.url || '').toLowerCase();
        if (name === 'evanescia' || url.indexOf('evanescia') !== -1) return false;
        if (name === 'sparxie' || url.indexOf('sparxie') !== -1) return true;
        // Dự phòng: nhận diện qua tên material đặc trưng
        return hasMatPrefix(model, 'O12_Undead_') || hasMatPrefix(model, 'O08_Phoenix_');
    }

    function isEvanesciaModel(model) {
        if (!model || !model.mesh) return false;
        if (model.modelKey === 'evanescia') return true;
        var name = String(model.configName || '').toLowerCase();
        var url = String(model.url || '').toLowerCase();
        if (name === 'evanescia' || url.indexOf('evanescia') !== -1) return true;
        return hasMatPrefix(model, 'Lun_') || hasMatPrefix(model, 'Lng_');
    }

    function detectProfileKey() {
        var model = getCurrentModel();
        if (model) {
            if (isEvanesciaModel(model)) return 'evanescia';
            if (isSparxieModel(model)) return 'sparkle';
        }
        try {
            if (window.sparkleApp && typeof window.sparkleApp.activeModelKey === 'function' &&
                window.sparkleApp.activeModelKey() === 'evanescia') return 'evanescia';
        } catch (e) { /* bỏ qua */ }
        var api = window.sparkleMMD;
        if (api && typeof api.getModelKey === 'function' && api.getModelKey() === 'evanescia') return 'evanescia';
        return 'sparkle';
    }

    var states = {};
    // > 0 while a "silent" toggle is in flight (temporary Top/underwear hide for
    // the Sữa Hanabi serve): no 'sparkle:outfit-change' event reaches the
    // reaction layer and nothing is persisted, so hiding/restoring garments
    // causes zero reactions, zero exposure/cover triggers and no saved-state churn.
    var silentChangeDepth = 0;
    var activeProfileKey = detectProfileKey();

    function stateFor(key) {
        if (!states[key]) states[key] = loadStateFor(PROFILES[key]);
        return states[key];
    }

    function activeProfile() {
        return PROFILES[activeProfileKey] || PROFILES.sparkle;
    }

    var state = stateFor(activeProfileKey);

    function saveState(st) {
        if (silentChangeDepth > 0) return;
        saveStateFor(activeProfile(), st);
    }

    function currentFamily() {
        var prof = activeProfile();
        return prof.outfitFamily[state.outfit] || (prof.outfitFamily[prof.defaultOutfit] || prof.defaultOutfit);
    }

    function pieceDefs(family) {
        return activeProfile().pieces[family] || [];
    }

    function pieceOn(family, piece) {
        var m = state.pieces[family];
        if (!m) return false;
        if (typeof m[piece] !== 'boolean') {
            var def = true;
            pieceDefs(family).forEach(function (p) { if (p[0] === piece) def = p[2]; });
            m[piece] = def;
        }
        return m[piece] === true;
    }

    function getTexBaseUrl(model) {
        var url = (model && model.url) ? String(model.url) : '';
        if (url) {
            var idx = url.lastIndexOf('/');
            if (idx >= 0) return url.slice(0, idx + 1) + 'tex/';
            return url + '/tex/';
        }
        return activeProfile().texDirFallback;
    }

    // ────────────────────── Texture swap ──────────────────────

    var texCache = {};

    function getTexture(url, onReady) {
        var THREE = window.THREE;
        if (!THREE) return null;
        var entry = texCache[url];
        if (entry) {
            if (entry.ready) {
                if (onReady) onReady(entry.texture);
            } else if (onReady && !entry.cancelled) {
                // Texture đang tải: chờ chung một lần tải, tránh gán thiếu cho material.
                entry.waiters.push(onReady);
            }
            return entry.texture;
        }
        var record = { texture: null, ready: false, failed: false, waiters: [] };
        if (onReady) record.waiters.push(onReady);
        // Bump cache khi texture Evanescia được cập nhật (server đặt max-age 1 ngày cho /assets/).
        var fetchUrl = url;
        if (fetchUrl.indexOf('/assets/mmd/Evanescia/') !== -1 && fetchUrl.indexOf('?') === -1) fetchUrl += '?v=5';
        var tex = new THREE.TextureLoader().load(fetchUrl, function () {
            if (record.cancelled) {
                // Bộ đồ đã đổi trong lúc texture đang tải: giải phóng ngay, không giữ RAM.
                try { tex.dispose(); } catch (e) { /* bỏ qua */ }
                return;
            }
            record.ready = true;
            var ws = record.waiters.slice();
            record.waiters.length = 0;
            for (var i = 0; i < ws.length; i++) {
                try { ws[i](tex); } catch (e) { /* bỏ qua */ }
            }
        }, undefined, function (err) {
            record.failed = true;
            if (record.cancelled) return;
            console.warn('[Sparxie Outfit] Không tải được texture:', url, err || '');
        });
        tex.name = url.slice(url.lastIndexOf('/') + 1);
        tex.flipY = false;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.colorSpace = THREE.SRGBColorSpace;
        record.texture = tex;
        texCache[url] = record;
        return tex;
    }

    // Texture thay thế theo material + bộ/màu hiện tại (null = texture gốc trong PMX)
    function sparkleTextureFile(matName, outfit) {
        if (SUCC_MATS.indexOf(matName) !== -1) {
            return SUCC_FILES[outfit] || null;
        }
        // Model Face Rig tách riêng bộ Succubus Trắng thành các material O4W_*.
        if (matName.indexOf('O4W_') === 0) {
            return SUCC_FILES[outfit] || null;
        }
        if (matName.indexOf('O12_Undead_') === 0) {
            var piece = matName.slice('O12_Undead_'.length);
            var variant = UNDEAD_FILES[outfit];
            if (!variant) return null;
            return UNDEAD_TRANS_PIECES[piece] ? variant.trans : variant.d;
        }
        if (matName.indexOf('O08_Phoenix_') === 0) {
            return outfit === 'phoenix' ? 'Atlas_Phoenix.png' : null;
        }
        if (matName === 'Hair_Mahiru') {
            return state.mahiruHair ? 'mahiru_hair.png' : null;
        }
        return null;
    }

    function evanesciaTextureFile(matName, outfit) {
        if (matName === 'Body' || matName.indexOf('Lun_') === 0) {
            return EVA_LUN_FILES[outfit] || 'lun_body.png';
        }
        if (matName.indexOf('Lng_') === 0) {
            return EVA_LING_FILES[outfit] || 'ling_body_trans.png';
        }
        return null;
    }

    function desiredTextureFile(matName, outfit) {
        var prof = activeProfile();
        if (typeof prof.desiredTextureFile === 'function') return prof.desiredTextureFile(matName, outfit);
        return null;
    }

    function applyTextureForMaterial(model, mat, file) {
        if (!mat) return;
        if (!mat.userData) mat.userData = {};
        if (!mat.userData.__spxOrigMap) {
            mat.userData.__spxOrigMap = (mat.uniforms && mat.uniforms.map && mat.uniforms.map.value) || mat.map || null;
        }
        if (!file) {
            var orig = mat.userData.__spxOrigMap;
            if (orig && mat.map !== orig) {
                mat.map = orig;
                mat.needsUpdate = true;
            }
            return;
        }
        var url = getTexBaseUrl(model) + file;
        var applyIfCurrent = function (tex) {
            if (getCurrentModel() !== model) return;
            if (desiredTextureFile(mat.name, state.outfit) !== file) return;
            if (mat.map !== tex) {
                mat.map = tex;
                mat.needsUpdate = true;
            }
        };
        var cached = texCache[url];
        if (cached && cached.ready) {
            applyIfCurrent(cached.texture);
        } else {
            // Trong lúc chờ texture mới: trả material về texture gốc để texture cũ
            // (sắp bị prune/dispose) không còn được tham chiếu khi render.
            var orig = mat.userData.__spxOrigMap;
            if (orig && mat.map !== orig) {
                mat.map = orig;
                mat.needsUpdate = true;
            }
            getTexture(url, applyIfCurrent);
        }
    }

    // Giải phóng texture không còn dùng cho bộ đồ hiện tại (RAM texture ~247MB -> ~50-65MB).
    function pruneTextureCache(model, neededUrls) {
        if (!model) return;
        var base = getTexBaseUrl(model);
        Object.keys(texCache).forEach(function (url) {
            if (neededUrls[url]) return;
            if (url.indexOf(base) !== 0) return;
            var rec = texCache[url];
            if (!rec) return;
            rec.cancelled = true;
            rec.waiters.length = 0;
            delete texCache[url];
            if (rec.ready && rec.texture) {
                try { rec.texture.dispose(); } catch (e) { /* bỏ qua */ }
            }
        });
    }

    var texCacheModel = null;
    function resetTextureCacheIfModelChanged(model) {
        if (texCacheModel === model) return;
        Object.keys(texCache).forEach(function (url) {
            var rec = texCache[url];
            if (!rec) return;
            rec.cancelled = true;
            rec.waiters.length = 0;
            if (rec.ready && rec.texture) {
                try { rec.texture.dispose(); } catch (e) { /* bỏ qua */ }
            }
        });
        texCache = {};
        texCacheModel = model;
    }

    // ────────────────────── Material visibility ──────────────────────

    function setMatShown(mat, shown) {
        if (!mat) return;
        if (!mat.userData) mat.userData = {};
        var op = mat.userData.outlineParameters;
        if (!mat.userData.__spxOutlineBase) {
            mat.userData.__spxOutlineBase = op ? {
                visible: op.visible !== false,
                alpha: typeof op.alpha === 'number' ? op.alpha : 1
            } : null;
        }
        var base = mat.userData.__spxOutlineBase;
        var isTransparent = !!activeProfile().transparentMats[mat.name];

        mat.visible = !!shown;
        if (!shown) {
            mat.opacity = 0;
            mat.transparent = true;
            mat.depthWrite = false;
            if (op) {
                op.alpha = 0;
                op.visible = false;
            }
        } else {
            mat.opacity = 1;
            if (isTransparent) {
                mat.transparent = true;
                mat.depthWrite = false;
                if (op) {
                    op.alpha = 0;
                    op.visible = false;
                }
            } else {
                mat.transparent = false;
                mat.depthWrite = true;
                if (op) {
                    op.alpha = (base && base.alpha > 0) ? base.alpha : 1;
                    op.visible = base ? base.visible : true;
                }
            }
        }
    }

    // ────────────────────── Morphs ──────────────────────

    function applyMorph(model, name, value) {
        var mesh = model && model.mesh;
        if (!mesh) return false;
        var dict = mesh.morphTargetDictionary;
        var infl = mesh.morphTargetInfluences;
        if (!dict || !infl) return false;
        var idx = dict[name];
        if (idx === undefined) return false;
        infl[idx] = value;
        return true;
    }

    function applyBareFeet(model, on) {
        return applyMorph(model, 'BareFeet', on ? 1 : 0);
    }

    function applySliders(model) {
        for (var i = 0; i < SLIDER_DEFS.length; i++) {
            var d = SLIDER_DEFS[i];
            applyMorph(model, d.morph, (state.sliders[d.key] || 0) / 100);
        }
    }

    function needsMorphGuard() {
        var prof = activeProfile();
        if (prof.bareFeetMorph && state.bareFeet) return true; // Sparkle: BareFeet luôn bật
        for (var i = 0; i < SLIDER_DEFS.length; i++) {
            if (state.sliders[SLIDER_DEFS[i].key]) return true;
        }
        return false;
    }

    var morphGuardRaf = null;
    function ensureMorphGuard() {
        if (morphGuardRaf !== null && morphGuardRaf !== undefined) return;
        var step = function () {
            var prof = activeProfile();
            if (!appliedModel || !prof.isModel(appliedModel)) {
                morphGuardRaf = null;
                return;
            }
            if (needsMorphGuard()) {
                applySliders(appliedModel);
                if (prof.bareFeetMorph) applyBareFeet(appliedModel, state.bareFeet);
                morphGuardRaf = window.requestAnimationFrame(step);
            } else {
                morphGuardRaf = null;
            }
        };
        morphGuardRaf = window.requestAnimationFrame(step);
    }

    // ────────────────────── Độ sáng ──────────────────────

    function brightnessFactor() {
        var p = state.brightness;
        if (p <= 50) return 0.7 + (p / 50) * 0.3;   // 0% = 0.70, 50% = 1.00
        return 1.0 + ((p - 50) / 50) * 0.4;         // 100% = 1.40
    }

    function applyBrightness() {
        var mmdApi = window.sparkleMMD;
        if (!mmdApi) return;
        if (typeof mmdApi.setBrightnessBase === 'function') {
            mmdApi.setBrightnessBase(BRIGHTNESS_BASE);
        }
        if (typeof mmdApi.applyBrightnessFactor === 'function') {
            mmdApi.applyBrightnessFactor(brightnessFactor());
        }
    }

    // ────────────────────── Apply outfit ──────────────────────

    var appliedModel = null;

    function applyOutfit(model, reason) {
        var prof = activeProfile();
        if (!model || !prof.isModel(model)) return;
        // Hair & cloth physics: snapshot the visible garment/equipment materials
        // BEFORE this apply mutates visibility. Returns null immediately when
        // disabled (zero overhead, nothing allocated). `reason` tells physics
        // whether this is a per-piece toggle ('piece' -> physics-driven drop /
        // re-equip per item) or an instant switch ('outfit', 'sync', 'hair',
        // 'reset' -> no drop animation, in-flight ghosts discarded).
        var physicsSnap = null;
        try {
            if (window.SparkleHairClothPhysics && typeof window.SparkleHairClothPhysics.captureTopVisibility === 'function') {
                physicsSnap = window.SparkleHairClothPhysics.captureTopVisibility(model);
            }
        } catch (_) { physicsSnap = null; }
        var mats = getMaterials(model);
        var byName = {};
        for (var i = 0; i < mats.length; i++) {
            if (mats[i] && mats[i].name) byName[mats[i].name] = mats[i];
        }

        var outfit = state.outfit;
        var family = currentFamily();

        if (prof.key === 'sparkle') {
            if (!byName['Def_Top'] && !hasMatPrefix(model, 'O12_Undead_')) return;
            resetTextureCacheIfModelChanged(model);

            // Thân / mặt luôn hiện
            setMatShown(byName['Body'], true);
            setMatShown(byName['Face'], true);
            // Tóc gốc ẩn khi bật tóc Mahiru
            setMatShown(byName['Hair'], !state.mahiruHair);
            setMatShown(byName['Hair_Mahiru'], !!state.mahiruHair);
            if (byName['Hair_Mahiru']) {
                applyTextureForMaterial(model, byName['Hair_Mahiru'], desiredTextureFile('Hair_Mahiru', outfit));
            }

            // Mặc định (7 mảnh)
            for (var a = 0; a < PIECES_SPARKLE.default.length; a++) {
                var dp = PIECES_SPARKLE.default[a][0];
                setMatShown(byName['Def_' + dp], family === 'default' && pieceOn('default', dp));
            }
            // Succubus (6 mảnh) — model cũ chỉ có O4_*; model Face Rig có thêm bộ
            // O4W_* cho màu Trắng (chọn succubus_white → hiện O4W_*, ẩn O4_*).
            var hasSuccWhiteSet = hasMatPrefix(model, 'O4W_');
            for (var b = 0; b < SUCC_MATS.length; b++) {
                var sp = PIECES_SPARKLE.succubus[b][0];
                var sm = byName[SUCC_MATS[b]];
                var succOn = family === 'succubus' && pieceOn('succubus', sp);
                setMatShown(sm, succOn && (!hasSuccWhiteSet || outfit !== 'succubus_white'));
                if (sm) applyTextureForMaterial(model, sm, desiredTextureFile(sm.name, outfit));
                if (hasSuccWhiteSet) {
                    var smw = byName['O4W_' + sp];
                    setMatShown(smw, succOn && outfit === 'succubus_white');
                    if (smw) applyTextureForMaterial(model, smw, desiredTextureFile(smw.name, outfit));
                }
            }
            // Mảnh Fox (O9_*) trong model Face Rig chưa có texture/bộ điều khiển → luôn ẩn.
            for (var fo = 0; fo < mats.length; fo++) {
                if (mats[fo] && typeof mats[fo].name === 'string' && mats[fo].name.indexOf('O9_') === 0) {
                    setMatShown(mats[fo], false);
                }
            }
            // Undead (19 mảnh)
            for (var c = 0; c < UNDEAD_MATS.length; c++) {
                var up = PIECES_SPARKLE.undead[c][0];
                var um = byName[UNDEAD_MATS[c]];
                setMatShown(um, family === 'undead' && pieceOn('undead', up));
                if (um) applyTextureForMaterial(model, um, desiredTextureFile(um.name, outfit));
            }
            // Phoenix (12 mảnh, chỉ có bản màu gốc)
            for (var d = 0; d < PHOENIX_MATS.length; d++) {
                var pp = PIECES_SPARKLE.phoenix[d][0];
                var pm = byName[PHOENIX_MATS[d]];
                setMatShown(pm, family === 'phoenix' && pieceOn('phoenix', pp));
                if (pm) applyTextureForMaterial(model, pm, desiredTextureFile(pm.name, outfit));
            }
        } else {
            if (!byName['Body'] && !hasMatPrefix(model, 'Lun_')) return;
            resetTextureCacheIfModelChanged(model);

            // Thân / mặt / tóc luôn hiện
            setMatShown(byName['Body'], true);
            setMatShown(byName['Face'], true);
            setMatShown(byName['Hair'], true);
            if (byName['Body']) applyTextureForMaterial(model, byName['Body'], desiredTextureFile('Body', outfit));

            // Chân trần (Lun_Legs) luôn hiện ở cả Lunar lẫn Nude vì Body chỉ có
            // thân + tay; thiếu Lun_Legs sẽ mất toàn bộ chân. Đây không phải mảnh
            // bật/tắt được nên không nằm trong danh sách mảnh của panel.
            setMatShown(byName['Lun_Legs'], family === 'nude' || family === 'lunar');
            if (byName['Lun_Legs']) applyTextureForMaterial(model, byName['Lun_Legs'], desiredTextureFile(byName['Lun_Legs'].name, outfit));

            // Ẩn cố định các mảnh đã gỡ khỏi danh sách.
            for (var re = 0; re < EVA_RETIRED_MATS.length; re++) {
                setMatShown(byName[EVA_RETIRED_MATS[re]], false);
            }
            // Móc khóa áo ngực không còn nút riêng: hiện theo phiên bản áo ngực đang bật.
            setMatShown(byName['Lun_BraClip'], family === 'lunar' && (pieceOn('lunar', 'Bra1') || pieceOn('lunar', 'Bra2')));

            // Mảnh Lunar Blossom: chỉ hiện khi bộ hiện tại thuộc họ lunar.
            var lunarDefs = prof.pieces.lunar;
            for (var la = 0; la < lunarDefs.length; la++) {
                var lcode = lunarDefs[la][0];
                var lm = byName['Lun_' + lcode];
                var lshowed = (family === 'lunar' && pieceOn('lunar', lcode));
                setMatShown(lm, lshowed);
                if (lm) applyTextureForMaterial(model, lm, desiredTextureFile(lm.name, outfit));
            }

            // Mảnh Lingerie: mặc đè lên mọi trạng thái Lunar/Nude.
            var lingDefs = prof.pieces.lingerie;
            for (var lb = 0; lb < lingDefs.length; lb++) {
                var gcode = lingDefs[lb][0];
                var gm = byName['Lng_' + gcode];
                setMatShown(gm, pieceOn('lingerie', gcode));
                if (gm) applyTextureForMaterial(model, gm, desiredTextureFile(gm.name, outfit));
            }
        }

        // Chỉ giữ texture của bộ đang mặc (+ tóc Mahiru nếu bật), giải phóng phần còn lại.
        var neededTex = {};
        var baseTex = getTexBaseUrl(model);
        for (var t = 0; t < mats.length; t++) {
            if (!mats[t] || !mats[t].name) continue;
            var df = desiredTextureFile(mats[t].name, outfit);
            if (df) neededTex[baseTex + df] = true;
        }
        pruneTextureCache(model, neededTex);

        applySliders(model);
        if (prof.bareFeetMorph) applyBareFeet(model, state.bareFeet);
        if (needsMorphGuard()) ensureMorphGuard();
        appliedModel = model;
        updatePanelStatus();
        // Notify physics after visibility is final: hiding a top/shirt starts
        // the physics drop, re-showing it cancels any in-flight drop.
        if (physicsSnap) {
            try {
                if (window.SparkleHairClothPhysics && typeof window.SparkleHairClothPhysics.onOutfitApplied === 'function') {
                    window.SparkleHairClothPhysics.onOutfitApplied(model, physicsSnap, { reason: reason || 'piece' });
                }
            } catch (_) {}
        }
    }

    // ────────────────────── UI ──────────────────────

    var rootEl = null;
    var toggleBtn = null;
    var modeBtn = null;
    var modeBtnBadge = null;
    var modeBtnLabel = null;
    var panelEl = null;
    var titleEl = null;
    var statusEl = null;
    var outfitButtons = [];
    var outfitsWrapEl = null;
    var piecesWrapEl = null;
    var pieceSections = [];
    var hairRowEl = null;
    var hairInput = null;
    var sliderInputs = {};
    var sliderValueEls = {};
    var brightnessInput = null;
    var brightnessValueEl = null;
    var passBoxEl = null;
    var passInputEl = null;
    var passErrEl = null;
    var nudeBtnEl = null;
    var lockedSections = [];
    var extrasSectionEl = null;
    var extrasChipButtons = {};
    var extrasSemenButtons = {};
    var extrasCumInput = null;
    var extrasCumValueEl = null;
    var extrasFootVariantBtn = null;
    var uiVisible = false;
    var outfitUiVisible = false;
    var modeUiVisible = false;
    var switchingMode = false;
    var panelPos = loadPanelPos();

    // ────────────────────── Kéo thả bảng (nổi, đè lên mọi thứ) ──────────────────────

    function loadPanelPos() {
        try {
            var p = JSON.parse(localStorage.getItem(PANEL_POS_KEY) || 'null');
            if (p && typeof p.left === 'number' && typeof p.top === 'number' && isFinite(p.left) && isFinite(p.top)) {
                return { left: p.left, top: p.top };
            }
        } catch (e) { /* bỏ qua */ }
        return null;
    }

    function savePanelPos() {
        if (!panelPos) return;
        try {
            localStorage.setItem(PANEL_POS_KEY, JSON.stringify({ left: Math.round(panelPos.left), top: Math.round(panelPos.top) }));
        } catch (e) { /* bỏ qua */ }
    }

    function clampPanelPos(left, top) {
        var vw = window.innerWidth || 1280;
        var vh = window.innerHeight || 720;
        var w = (panelEl && panelEl.offsetWidth) ? panelEl.offsetWidth : 310;
        var h = (panelEl && panelEl.offsetHeight) ? panelEl.offsetHeight : 420;
        var margin = 8;
        var maxL = Math.max(margin, vw - Math.min(w, vw - margin * 2) - margin);
        var maxT = Math.max(margin, vh - Math.min(h, vh - margin * 2) - margin);
        return {
            left: Math.min(Math.max(left, margin), maxL),
            top: Math.min(Math.max(top, margin), maxT)
        };
    }

    function applyPanelPos(left, top, persist) {
        if (!panelEl) return;
        if (left === null || left === undefined || top === null || top === undefined) {
            // Về vị trí mặc định (góc dưới trái theo CSS).
            panelEl.style.left = '';
            panelEl.style.top = '';
            panelEl.style.bottom = '';
            panelEl.style.right = '';
            panelPos = null;
            return;
        }
        var c = clampPanelPos(left, top);
        panelPos = { left: c.left, top: c.top };
        panelEl.style.left = Math.round(c.left) + 'px';
        panelEl.style.top = Math.round(c.top) + 'px';
        panelEl.style.bottom = 'auto';
        panelEl.style.right = 'auto';
        if (persist) savePanelPos();
    }

    function initPanelDrag(head) {
        var drag = null;
        head.addEventListener('pointerdown', function (ev) {
            if (ev.button !== undefined && ev.button !== 0) return;
            if (ev.target && ev.target.closest && ev.target.closest('button')) return;
            ev.preventDefault();
            var r = panelEl.getBoundingClientRect();
            drag = { sx: ev.clientX, sy: ev.clientY, ol: r.left, ot: r.top, pid: ev.pointerId };
            panelPos = { left: r.left, top: r.top };
            panelEl.classList.add('spx-dragging');
            try { head.setPointerCapture(ev.pointerId); } catch (e) { /* bỏ qua */ }
        });
        head.addEventListener('pointermove', function (ev) {
            if (!drag) return;
            applyPanelPos(drag.ol + (ev.clientX - drag.sx), drag.ot + (ev.clientY - drag.sy), false);
        });
        function endDrag() {
            if (!drag) return;
            try { head.releasePointerCapture(drag.pid); } catch (e) { /* bỏ qua */ }
            drag = null;
            panelEl.classList.remove('spx-dragging');
            if (panelPos) applyPanelPos(panelPos.left, panelPos.top, true);
            // Cập nhật lại hit-test click-through ngay tại con trỏ hiện tại sau khi thả.
            if (typeof window.__sparkleRefreshIgnore === 'function') {
                try { window.__sparkleRefreshIgnore(); } catch (e) { /* bỏ qua */ }
            }
        }
        head.addEventListener('pointerup', endDrag);
        head.addEventListener('pointercancel', endDrag);
        head.addEventListener('dblclick', function (ev) {
            if (ev.target && ev.target.closest && ev.target.closest('button')) return;
            ev.preventDefault();
            ev.stopPropagation();
            applyPanelPos(null, null, false);
            try { localStorage.removeItem(PANEL_POS_KEY); } catch (e) { /* bỏ qua */ }
        });
    }

    window.addEventListener('resize', function () {
        if (panelPos && panelEl && panelEl.classList.contains('open')) {
            applyPanelPos(panelPos.left, panelPos.top, false);
        }
    });

    var CSS_TEXT = [
        '#' + ROOT_ID + '{position:fixed;right:76px;bottom:116px;z-index:99990;pointer-events:none;display:none;align-items:center;gap:8px;font-family:"Segoe UI","Microsoft YaHei",system-ui,sans-serif;font-size:13px;line-height:1.35;color:#fff;user-select:none;-webkit-user-select:none;}',
        '#' + ROOT_ID + '.spx-visible{display:flex;}',
        '#' + ROOT_ID + ' .spx-toggle{pointer-events:auto;cursor:pointer;border:1px solid rgba(255,255,255,0.22);border-radius:999px;padding:8px 14px;background:rgba(28,24,40,0.82);color:#fff;font-size:13px;font-weight:600;letter-spacing:0.2px;box-shadow:0 6px 18px rgba(0,0,0,0.35);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);display:flex;align-items:center;gap:6px;transition:background 0.15s ease,transform 0.15s ease;white-space:nowrap;}',
        '#' + ROOT_ID + ' .spx-toggle:hover{background:rgba(58,44,82,0.92);transform:translateY(-1px);}',
        '#' + ROOT_ID + ' .spx-toggle-dot{width:8px;height:8px;border-radius:50%;background:#ff7ab8;box-shadow:0 0 8px rgba(255,122,184,0.9);}',
        '#' + ROOT_ID + ' .spx-mode-toggle{pointer-events:auto;cursor:pointer;border:1px solid rgba(125,211,252,0.45);border-radius:999px;padding:8px 13px 8px 9px;background:linear-gradient(135deg,rgba(30,58,138,0.88),rgba(88,28,135,0.88));color:#fff;font-family:inherit;font-size:13px;font-weight:700;letter-spacing:0.2px;box-shadow:0 6px 18px rgba(0,0,0,0.35);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);display:flex;align-items:center;gap:7px;transition:background 0.15s ease,transform 0.15s ease,opacity 0.15s ease;white-space:nowrap;}',
        '#' + ROOT_ID + ' .spx-mode-toggle:hover:not(:disabled){filter:brightness(1.12);transform:translateY(-1px);}',
        '#' + ROOT_ID + ' .spx-mode-toggle:disabled{opacity:0.68;cursor:wait;}',
        '#' + ROOT_ID + ' .spx-mode-badge{display:inline-flex;align-items:center;justify-content:center;min-width:26px;height:20px;padding:0 5px;border-radius:999px;background:rgba(255,255,255,0.92);color:#3b1e6e;font-size:11px;font-weight:800;letter-spacing:0.4px;box-sizing:border-box;}',
        '#' + ROOT_ID + ' .spx-panel{pointer-events:auto;position:fixed;left:16px;right:auto;bottom:16px;width:310px;max-height:min(80vh,660px);overflow-y:auto;box-sizing:border-box;padding:12px 12px 10px;border-radius:16px;border:1px solid rgba(255,255,255,0.18);background:rgba(22,18,32,0.94);box-shadow:0 14px 40px rgba(0,0,0,0.5);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);display:none;scrollbar-width:thin;}',
        '#' + ROOT_ID + ' .spx-panel.open{display:block;}',
        '#' + ROOT_ID + ' .spx-head{display:flex;align-items:center;gap:6px;margin-bottom:8px;cursor:grab;touch-action:none;}',
        '#' + ROOT_ID + ' .spx-panel.spx-dragging .spx-head{cursor:grabbing;}',
        '#' + ROOT_ID + ' .spx-panel.spx-dragging{user-select:none;-webkit-user-select:none;}',
        '#' + ROOT_ID + ' .spx-grip{flex:0 0 auto;color:rgba(255,255,255,0.34);font-size:13px;line-height:1;letter-spacing:-2px;pointer-events:none;}',
        '#' + ROOT_ID + ' .spx-title{flex:1;font-size:14px;font-weight:700;letter-spacing:0.3px;color:#ffd9ee;pointer-events:none;}',
        '#' + ROOT_ID + ' .spx-close{pointer-events:auto;cursor:pointer;border:none;background:transparent;color:rgba(255,255,255,0.65);font-size:18px;line-height:1;padding:2px 6px;border-radius:8px;}',
        '#' + ROOT_ID + ' .spx-close:hover{background:rgba(255,255,255,0.12);color:#fff;}',
        '#' + ROOT_ID + ' .spx-group{margin-top:9px;}',
        '#' + ROOT_ID + ' .spx-group-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:5px;}',
        '#' + ROOT_ID + ' .spx-group-title{font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:1px;color:rgba(255,255,255,0.52);}',
        '#' + ROOT_ID + ' .spx-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px;}',
        '#' + ROOT_ID + ' .spx-grid-4{grid-template-columns:repeat(4,1fr);}',
        '#' + ROOT_ID + ' .spx-btn{pointer-events:auto;cursor:pointer;border:1px solid rgba(255,255,255,0.16);border-radius:10px;padding:7px 8px;background:rgba(255,255,255,0.07);color:#f4eef8;font-size:12.5px;font-weight:600;text-align:center;transition:background 0.12s ease,border-color 0.12s ease,color 0.12s ease;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
        '#' + ROOT_ID + ' .spx-btn:hover{background:rgba(255,255,255,0.16);}',
        '#' + ROOT_ID + ' .spx-btn.spx-active{background:linear-gradient(135deg,#ff6fb1,#b06bff);border-color:rgba(255,255,255,0.55);color:#fff;box-shadow:0 2px 10px rgba(255,111,177,0.35);}',
        '#' + ROOT_ID + ' .spx-btn-full{display:block;width:100%;box-sizing:border-box;}',
        '#' + ROOT_ID + ' .spx-pass{display:block;}',
        '#' + ROOT_ID + ' .spx-pass-input{pointer-events:auto;display:block;width:100%;box-sizing:border-box;padding:8px 10px;border-radius:10px;border:1px solid rgba(255,255,255,0.18);background:rgba(255,255,255,0.06);color:#fff;font-family:inherit;font-size:13px;font-weight:600;text-align:center;letter-spacing:4px;outline:none;user-select:text;-webkit-user-select:text;}',
        '#' + ROOT_ID + ' .spx-pass-input:focus{border-color:rgba(255,111,177,0.75);box-shadow:0 0 0 2px rgba(255,111,177,0.22);}',
        '#' + ROOT_ID + ' .spx-pass-input::placeholder{letter-spacing:0;color:rgba(255,255,255,0.4);font-weight:500;}',
        '#' + ROOT_ID + ' .spx-pass-err{min-height:14px;margin-top:4px;font-size:11px;color:#f87171;text-align:center;}',
        '#' + ROOT_ID + ' .spx-reset{pointer-events:auto;cursor:pointer;border:1px solid rgba(255,255,255,0.18);background:rgba(255,255,255,0.08);color:rgba(255,255,255,0.82);font-size:10.5px;font-weight:600;border-radius:999px;padding:2px 9px;}',
        '#' + ROOT_ID + ' .spx-reset:hover{background:rgba(255,255,255,0.18);color:#fff;}',
        '#' + ROOT_ID + ' .spx-pieces{display:grid;grid-template-columns:1fr 1fr;gap:5px;}',
        '#' + ROOT_ID + ' .spx-piece{pointer-events:auto;cursor:pointer;display:flex;align-items:center;gap:5px;min-width:0;border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:5px 6px;font-size:11.5px;font-weight:600;text-align:left;background:rgba(255,255,255,0.05);color:rgba(255,255,255,0.52);transition:background 0.12s ease,border-color 0.12s ease,color 0.12s ease;}',
        '#' + ROOT_ID + ' .spx-piece:hover{background:rgba(255,255,255,0.12);}',
        '#' + ROOT_ID + ' .spx-piece .spx-dot{flex:0 0 auto;width:12px;height:12px;border-radius:4px;border:1.5px solid rgba(255,255,255,0.35);display:flex;align-items:center;justify-content:center;font-size:9px;line-height:1;color:transparent;}',
        '#' + ROOT_ID + ' .spx-piece .spx-piece-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
        '#' + ROOT_ID + ' .spx-piece.spx-on{background:rgba(59,130,246,0.24);border-color:rgba(96,165,250,0.72);color:#eaf4ff;}',
        '#' + ROOT_ID + ' .spx-piece.spx-on .spx-dot{background:#3b82f6;border-color:#93c5fd;color:#fff;}',
        '#' + ROOT_ID + ' .spx-empty{font-size:11.5px;color:rgba(255,255,255,0.45);padding:2px 0;}',
        '#' + ROOT_ID + ' .spx-option{display:flex;align-items:center;gap:7px;margin-top:8px;padding-top:8px;border-top:1px solid rgba(255,255,255,0.1);pointer-events:auto;cursor:pointer;font-size:12.5px;}',
        '#' + ROOT_ID + ' .spx-option.spx-hidden,#' + ROOT_ID + ' .spx-hidden{display:none !important;}',
        '#' + ROOT_ID + ' .spx-option input{accent-color:#3b82f6;width:15px;height:15px;margin:0;cursor:pointer;pointer-events:auto;}',
        '#' + ROOT_ID + ' .spx-slider-row{display:flex;align-items:center;gap:8px;margin-top:6px;pointer-events:auto;}',
        '#' + ROOT_ID + ' .spx-slider-label{flex:0 0 70px;font-size:11.5px;color:rgba(255,255,255,0.75);white-space:nowrap;}',
        '#' + ROOT_ID + ' .spx-slider-row input[type=range]{flex:1;min-width:0;accent-color:#60a5fa;height:16px;cursor:pointer;pointer-events:auto;}',
        '#' + ROOT_ID + ' .spx-slider-val{flex:0 0 34px;text-align:right;font-size:11px;color:rgba(255,255,255,0.62);font-variant-numeric:tabular-nums;}',
        '#' + ROOT_ID + ' .spx-status{margin-top:8px;font-size:11px;color:rgba(255,255,255,0.55);}',
        '#' + ROOT_ID + ' .spx-extras{margin-top:10px;padding:9px 8px 8px;border-radius:12px;border:1px solid rgba(255,111,177,0.32);background:rgba(255,111,177,0.06);}',
        '#' + ROOT_ID + ' .spx-extras .spx-group-title{color:#ffb7dc;}',
        '#' + ROOT_ID + ' .spx-extras .spx-group-head{margin-bottom:2px;}',
        '#' + ROOT_ID + ' .spx-ex-sub{margin-top:8px;}',
        '#' + ROOT_ID + ' .spx-ex-sub-title{display:flex;align-items:center;justify-content:space-between;font-size:10.5px;font-weight:700;letter-spacing:0.5px;color:rgba(255,255,255,0.62);margin-bottom:4px;}',
        '#' + ROOT_ID + ' .spx-chips{display:flex;flex-wrap:wrap;gap:4px;}',
        '#' + ROOT_ID + ' .spx-chip{pointer-events:auto;cursor:pointer;border:1px solid rgba(255,255,255,0.15);border-radius:999px;padding:4px 9px;background:rgba(255,255,255,0.06);color:rgba(255,255,255,0.72);font-family:inherit;font-size:11px;font-weight:600;white-space:nowrap;transition:background 0.12s ease,border-color 0.12s ease,color 0.12s ease;}',
        '#' + ROOT_ID + ' .spx-chip:hover{background:rgba(255,255,255,0.14);}',
        '#' + ROOT_ID + ' .spx-chip.spx-on{background:linear-gradient(135deg,#ff6fb1,#b06bff);border-color:rgba(255,255,255,0.55);color:#fff;box-shadow:0 2px 8px rgba(255,111,177,0.32);}',
        '#' + ROOT_ID + ' .spx-toy-grid{display:grid;grid-template-columns:repeat(5,1fr);gap:4px;}',
        '#' + ROOT_ID + ' .spx-toy{pointer-events:auto;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:2px;min-width:0;padding:4px 2px 3px;border-radius:9px;border:1px solid rgba(255,255,255,0.12);background:rgba(255,255,255,0.05);color:rgba(255,255,255,0.62);font-family:inherit;font-size:9px;font-weight:600;line-height:1.15;transition:background 0.12s ease,border-color 0.12s ease;}',
        '#' + ROOT_ID + ' .spx-toy img{width:28px;height:28px;object-fit:contain;border-radius:6px;pointer-events:none;filter:grayscale(0.35) brightness(0.92);transition:filter 0.12s ease;}',
        '#' + ROOT_ID + ' .spx-toy:hover{background:rgba(255,255,255,0.12);}',
        '#' + ROOT_ID + ' .spx-toy.spx-on{background:rgba(255,111,177,0.24);border-color:rgba(255,140,196,0.78);color:#ffe3f1;}',
        '#' + ROOT_ID + ' .spx-toy.spx-on img{filter:none;}',
        '#' + ROOT_ID + ' .spx-toy span{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
        '#' + ROOT_ID + ' .spx-ex-slider{display:flex;align-items:center;gap:8px;pointer-events:auto;}',
        '#' + ROOT_ID + ' .spx-ex-slider input[type=range]{flex:1;min-width:0;accent-color:#ff7ab8;height:16px;cursor:pointer;pointer-events:auto;}',
        '#' + ROOT_ID + ' .spx-ex-val{flex:0 0 30px;text-align:right;font-size:11px;color:rgba(255,255,255,0.7);font-variant-numeric:tabular-nums;}',
        '#' + ROOT_ID + ' .spx-ex-cover-row{display:flex;gap:8px;margin-top:9px;}',
        '#' + ROOT_ID + ' .spx-ex-cover{pointer-events:auto;cursor:pointer;width:100%;box-sizing:border-box;margin-top:9px;border:1px solid rgba(255,140,196,0.6);border-radius:10px;padding:7px 8px;background:linear-gradient(135deg,rgba(255,111,177,0.28),rgba(176,107,255,0.28));color:#fff;font-family:inherit;font-size:12px;font-weight:700;}',
        '#' + ROOT_ID + ' .spx-ex-cover-row .spx-ex-cover{flex:1 1 0;min-width:0;margin-top:0;}',
        '#' + ROOT_ID + ' .spx-ex-cover:hover{filter:brightness(1.15);}',
        '#' + ROOT_ID + ' .spx-ex-foot-var{margin-left:auto;}',
        '@media (max-width:760px){#' + ROOT_ID + '{right:12px;bottom:180px;}#' + ROOT_ID + ' .spx-panel{left:12px;bottom:12px;width:min(310px,calc(100vw - 24px));max-height:min(70vh,560px);}}'
    ].join('\n');

    function injectStyle() {
        if (document.getElementById('sparxie-outfit-style')) return;
        var style = document.createElement('style');
        style.id = 'sparxie-outfit-style';
        style.textContent = CSS_TEXT;
        (document.head || document.documentElement).appendChild(style);
    }

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text !== undefined && text !== null) e.textContent = text;
        return e;
    }

    function rebuildOutfitButtons(prof) {
        if (!outfitsWrapEl) return;
        outfitsWrapEl.innerHTML = '';
        outfitButtons = [];
        nudeBtnEl = null;
        passBoxEl = null;
        passInputEl = null;
        passErrEl = null;

        prof.groups.forEach(function (group) {
            var g = el('div', 'spx-group');
            g.appendChild(el('div', 'spx-group-head')).appendChild(el('div', 'spx-group-title', group.title));
            if (group.title === 'Khác') {
                // Mục Khác: thay nút Nude bằng ô nhập mã 8 số. Đúng mã 17012007
                // sẽ mở khóa Nude + toàn bộ tính năng phía dưới và tự chọn Nude.
                var nudeItem = group.items[0];
                nudeBtnEl = el('button', 'spx-btn spx-btn-full spx-hidden', nudeItem.label);
                nudeBtnEl.type = 'button';
                nudeBtnEl.setAttribute('data-outfit', nudeItem.id);
                nudeBtnEl.addEventListener('click', function (ev) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    selectOutfit(nudeItem.id);
                });
                g.appendChild(nudeBtnEl);
                outfitButtons.push({ id: nudeItem.id, el: nudeBtnEl });

                passBoxEl = el('div', 'spx-pass');
                passInputEl = document.createElement('input');
                passInputEl.type = 'password';
                passInputEl.className = 'spx-pass-input';
                passInputEl.setAttribute('inputmode', 'numeric');
                passInputEl.setAttribute('maxlength', '8');
                passInputEl.setAttribute('autocomplete', 'off');
                passInputEl.setAttribute('aria-label', 'Nhập mã 8 số');
                passInputEl.placeholder = 'Nhập mã 8 số';
                passInputEl.addEventListener('input', checkPassInput);
                passInputEl.addEventListener('keydown', function (ev) {
                    ev.stopPropagation();
                    if (ev.key === 'Enter') {
                        ev.preventDefault();
                        checkPassInput();
                    }
                });
                passErrEl = el('div', 'spx-pass-err', '');
                passBoxEl.appendChild(passInputEl);
                passBoxEl.appendChild(passErrEl);
                g.appendChild(passBoxEl);
                outfitsWrapEl.appendChild(g);
                return;
            }
            var grid = el('div', 'spx-grid' + (group.items.length > 2 ? ' spx-grid-4' : ''));
            group.items.forEach(function (item) {
                var b = el('button', 'spx-btn', item.label);
                b.type = 'button';
                b.setAttribute('data-outfit', item.id);
                if (group.items.length === 1) {
                    b.style.gridColumn = '1 / -1';
                }
                b.addEventListener('click', function (ev) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    selectOutfit(item.id);
                });
                grid.appendChild(b);
                outfitButtons.push({ id: item.id, el: b });
            });
            g.appendChild(grid);
            outfitsWrapEl.appendChild(g);
        });
    }

    function rebuildPieceSections(prof) {
        if (!piecesWrapEl) return;
        piecesWrapEl.innerHTML = '';
        pieceSections = [];
        var secs = (typeof prof.pieceSections === 'function') ? prof.pieceSections() : [];
        secs.forEach(function (secDef) {
            var pieceGroup = el('div', 'spx-group');
            var phead = el('div', 'spx-group-head');
            var titleElSec = el('div', 'spx-group-title', secDef.title || 'Mảnh trang phục');
            phead.appendChild(titleElSec);
            var resetBtn = el('button', 'spx-reset', 'Đặt lại');
            resetBtn.type = 'button';
            resetBtn.addEventListener('click', function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                resetPieces(secDef.dynamic ? currentFamily() : secDef.family);
            });
            phead.appendChild(resetBtn);
            pieceGroup.appendChild(phead);
            var gridEl = el('div', 'spx-pieces');
            pieceGroup.appendChild(gridEl);
            var emptyEl = el('div', 'spx-empty spx-hidden', 'Bộ này không có mảnh phụ.');
            pieceGroup.appendChild(emptyEl);
            piecesWrapEl.appendChild(pieceGroup);
            pieceSections.push({
                family: secDef.family,
                dynamic: !!secDef.dynamic,
                title: secDef.title || 'Mảnh trang phục',
                groupEl: pieceGroup,
                titleEl: titleElSec,
                resetBtn: resetBtn,
                gridEl: gridEl,
                emptyEl: emptyEl,
                familyResolved: secDef.family,
                buttons: []
            });
        });
    }

    // ────────────────────── Đồ chơi & Ấn ký: UI ──────────────────────

    function ensureExtrasState() {
        if (!state.extras) state.extras = defaultExtras();
        return state.extras;
    }

    function pushExtrasToController() {
        var api = window.sparkleMMD;
        if (!api || typeof api.setExtrasState !== 'function') return false;
        try {
            api.setExtrasState(cloneExtras(ensureExtrasState()));
            return true;
        } catch (e) { return false; }
    }

    function buildExtrasSection() {
        var sec = el('div', 'spx-extras');
        sec.setAttribute('data-extras-section', '1');
        var head = el('div', 'spx-group-head');
        head.appendChild(el('div', 'spx-group-title', 'Đồ chơi & Ấn ký'));
        var resetBtn = el('button', 'spx-reset', 'Tắt hết');
        resetBtn.type = 'button';
        resetBtn.addEventListener('click', function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            resetExtras();
        });
        head.appendChild(resetBtn);
        sec.appendChild(head);

        function chipGroup(parent, groupKey, title) {
            var opts = EXTRAS_CHIP_GROUPS[groupKey] || [];
            var wrap = el('div', 'spx-ex-sub');
            var tEl = el('div', 'spx-ex-sub-title');
            tEl.appendChild(el('span', '', title));
            if (groupKey === 'rub') {
                tEl.appendChild(el('span', 'spx-ex-hint', ''));
            }
            wrap.appendChild(tEl);
            var row = el('div', 'spx-chips');
            var list = [];
            opts.forEach(function (opt) {
                var b = el('button', 'spx-chip', opt[1]);
                b.type = 'button';
                b.setAttribute('data-ex', groupKey);
                b.setAttribute('data-ex-val', String(opt[0]));
                b.addEventListener('click', function (ev) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    var p = {};
                    p[groupKey] = opt[0];
                    setExtras(p, { detail: { group: groupKey, value: opt[0], label: opt[1] } });
                });
                row.appendChild(b);
                list.push({ el: b, val: opt[0] });
            });
            wrap.appendChild(row);
            parent.appendChild(wrap);
            extrasChipButtons[groupKey] = list;
        }

        chipGroup(sec, 'wombtattoo', 'Ấn ký (wombtattoo)');
        chipGroup(sec, 'buttmark', 'Dấu mông (buttmark)');
        chipGroup(sec, 'egg', 'Trứng rung');

        // Chất lỏng: bấm từng biểu tượng để bôi / tẩy
        var semWrap = el('div', 'spx-ex-sub');
        semWrap.appendChild(el('div', 'spx-ex-sub-title', 'Chất lỏng (bấm để bôi / tẩy)'));
        var grid = el('div', 'spx-toy-grid');
        EXTRAS_SEMEN_PARTS.forEach(function (part) {
            var key = part[0], label = part[1], icon = part[2];
            var b = el('button', 'spx-toy');
            b.type = 'button';
            b.title = label;
            b.setAttribute('data-ex-semen', key);
            var img = document.createElement('img');
            img.src = EXTRAS_ICON_BASE + icon;
            img.alt = '';
            img.draggable = false;
            b.appendChild(img);
            b.appendChild(el('span', '', label));
            b.addEventListener('click', function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                var cur = ensureExtrasState();
                var on = !(cur.semen && cur.semen[key]);
                var patch = { semen: {} };
                patch.semen[key] = on;
                setExtras(patch, { detail: { group: 'semen', part: key, value: on, label: label } });
            });
            grid.appendChild(b);
            extrasSemenButtons[key] = b;
        });
        semWrap.appendChild(grid);
        var footRow = el('div', 'spx-ex-sub-title');
        footRow.style.marginTop = '6px';
        footRow.appendChild(el('span', '', 'Chân (khi bôi bàn chân)'));
        extrasFootVariantBtn = el('button', 'spx-chip spx-ex-foot-var', 'Thường');
        extrasFootVariantBtn.type = 'button';
        extrasFootVariantBtn.addEventListener('click', function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            var cur = ensureExtrasState();
            var nv = cur.semen && cur.semen.footVariant ? 0 : 1;
            setExtras({ semen: { footVariant: nv } }, { detail: { group: 'semen', part: 'footVariant', value: nv, label: nv ? 'Cao gót' : 'Thường' } });
        });
        footRow.appendChild(extrasFootVariantBtn);
        semWrap.appendChild(footRow);
        sec.appendChild(semWrap);

        // Mức cum 0..10
        var cumWrap = el('div', 'spx-ex-sub');
        var cumTitle = el('div', 'spx-ex-sub-title');
        cumTitle.appendChild(el('span', '', 'Mức cum (0–10)'));
        extrasCumValueEl = el('span', 'spx-ex-val', '0');
        cumTitle.appendChild(extrasCumValueEl);
        cumWrap.appendChild(cumTitle);
        var cumRow = el('div', 'spx-ex-slider');
        extrasCumInput = document.createElement('input');
        extrasCumInput.type = 'range';
        extrasCumInput.min = '0';
        extrasCumInput.max = '10';
        extrasCumInput.step = '1';
        extrasCumInput.value = '0';
        extrasCumInput.setAttribute('data-ex', 'cum');
        extrasCumInput.setAttribute('aria-label', 'Mức cum');
        extrasCumInput.addEventListener('input', function (ev) {
            ev.stopPropagation();
            var v = Math.max(0, Math.min(10, parseInt(extrasCumInput.value, 10) || 0));
            setExtras({ cum: v }, { detail: { group: 'cum', value: v, label: 'mức ' + v } });
        });
        cumRow.appendChild(extrasCumInput);
        cumWrap.appendChild(cumRow);
        sec.appendChild(cumWrap);

        chipGroup(sec, 'rub', 'Bôi (rub)');
        chipGroup(sec, 'penis', 'Dương vật');

        var coverRow = el('div', 'spx-ex-cover-row');
        var coverBtn = el('button', 'spx-ex-cover', 'Che ngực');
        coverBtn.type = 'button';
        coverBtn.setAttribute('data-ex-cover', '1');
        coverBtn.addEventListener('click', function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            triggerCoverGesture({ fromUi: true, mode: 'chest' });
        });
        coverRow.appendChild(coverBtn);
        var coverWombBtn = el('button', 'spx-ex-cover', 'Che bụng dưới');
        coverWombBtn.type = 'button';
        coverWombBtn.setAttribute('data-ex-cover', 'wombtattoo');
        coverWombBtn.setAttribute('data-ex-cover-womb', '1');
        coverWombBtn.addEventListener('click', function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            triggerCoverGesture({ fromUi: true, mode: 'wombtattoo' });
        });
        coverRow.appendChild(coverWombBtn);
        sec.appendChild(coverRow);
        return sec;
    }

    function refreshExtrasUi() {
        var ex = state.extras || defaultExtras();
        Object.keys(extrasChipButtons).forEach(function (groupKey) {
            var list = extrasChipButtons[groupKey];
            var curVal = ex[groupKey];
            for (var i = 0; i < list.length; i++) {
                var on = (Number(curVal) || 0) === list[i].val;
                list[i].el.classList.toggle('spx-on', on);
                list[i].el.setAttribute('aria-pressed', on ? 'true' : 'false');
            }
        });
        Object.keys(extrasSemenButtons).forEach(function (part) {
            var on = !!(ex.semen && ex.semen[part]);
            extrasSemenButtons[part].classList.toggle('spx-on', on);
            extrasSemenButtons[part].setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        if (extrasCumInput) extrasCumInput.value = String(Number(ex.cum) || 0);
        if (extrasCumValueEl) extrasCumValueEl.textContent = String(Number(ex.cum) || 0);
        if (extrasFootVariantBtn) {
            var fv = !!(ex.semen && ex.semen.footVariant);
            extrasFootVariantBtn.textContent = fv ? 'Cao gót' : 'Thường';
            extrasFootVariantBtn.classList.toggle('spx-on', fv);
        }
    }

    function setExtras(partial, opts) {
        opts = opts || {};
        var cur = ensureExtrasState();
        var prev = cloneExtras(cur);
        if (!partial || typeof partial !== 'object') return cloneExtras(cur);
        function toInt(v, lo, hi, curVal) {
            var n = Number(v);
            if (!isFinite(n)) return curVal;
            return Math.max(lo, Math.min(hi, Math.round(n)));
        }
        if (partial.wombtattoo !== undefined) cur.wombtattoo = toInt(partial.wombtattoo, 0, 2, cur.wombtattoo);
        if (partial.buttmark !== undefined) cur.buttmark = toInt(partial.buttmark, 0, 3, cur.buttmark);
        if (partial.cum !== undefined) cur.cum = toInt(partial.cum, 0, 10, cur.cum);
        if (partial.penis !== undefined) cur.penis = toInt(partial.penis, 0, 1, cur.penis);
        if (partial.rub !== undefined) cur.rub = toInt(partial.rub, 0, 1, cur.rub);
        if (partial.egg !== undefined) cur.egg = toInt(partial.egg, 0, 3, cur.egg);
        if (partial.semen && typeof partial.semen === 'object') {
            for (var i = 0; i < EXTRAS_SEMEN_PARTS.length; i++) {
                var k = EXTRAS_SEMEN_PARTS[i][0];
                if (typeof partial.semen[k] === 'boolean') cur.semen[k] = partial.semen[k];
            }
            if (partial.semen.footVariant !== undefined) cur.semen.footVariant = toInt(partial.semen.footVariant, 0, 1, cur.semen.footVariant);
        }
        saveState(state);
        pushExtrasToController();
        refreshExtrasUi();
        updatePanelStatus();
        var changed = JSON.stringify(prev) !== JSON.stringify(cur);
        if (changed || opts.forceEmit) {
            emitOutfitChange('extras', Object.assign({
                extras: cloneExtras(cur),
                prevExtras: prev,
                auto: !!opts.auto
            }, opts.detail ? { detail: opts.detail } : {}));
        }
        return cloneExtras(cur);
    }

    function resetExtras() {
        var prev = cloneExtras(ensureExtrasState());
        state.extras = defaultExtras();
        saveState(state);
        pushExtrasToController();
        refreshExtrasUi();
        updatePanelStatus();
        if (JSON.stringify(prev) !== JSON.stringify(state.extras)) {
            emitOutfitChange('extras', { extras: cloneExtras(state.extras), prevExtras: prev, detail: { group: 'reset', value: 0, label: 'Tắt hết' } });
        }
    }

    function getExtras() {
        return cloneExtras(ensureExtrasState());
    }

    function triggerCoverGesture(opts) {
        opts = opts || {};
        var api = window.sparkleMMD;
        var res = { ok: false };
        if (api && typeof api.playCoverGesture === 'function') {
            try { res = api.playCoverGesture(opts) || res; } catch (e) { res = { ok: false, error: String(e) }; }
        }
        if (opts.fromUi) {
            emitOutfitChange('gesture', { gesture: 'cover', trigger: 'ui' });
        }
        return res;
    }

    function buildUi() {
        if (rootEl) return;
        injectStyle();
        var prof = activeProfile();

        rootEl = document.createElement('div');
        rootEl.id = ROOT_ID;

        modeBtn = el('button', 'spx-mode-toggle spx-hidden');
        modeBtn.type = 'button';
        modeBtn.setAttribute('aria-label', 'Chuyển đổi 2D / 3D');
        modeBtnBadge = el('span', 'spx-mode-badge', '3D');
        modeBtnLabel = el('span', 'spx-mode-label', 'Chuyển sang 2D');
        modeBtn.appendChild(modeBtnBadge);
        modeBtn.appendChild(modeBtnLabel);
        modeBtn.addEventListener('click', function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            toggleAvatarMode();
        });
        rootEl.appendChild(modeBtn);

        toggleBtn = el('button', 'spx-toggle');
        toggleBtn.type = 'button';
        toggleBtn.setAttribute('aria-expanded', 'false');
        toggleBtn.appendChild(el('span', 'spx-toggle-dot'));
        toggleBtn.appendChild(el('span', '', 'Trang phục'));
        rootEl.appendChild(toggleBtn);

        panelEl = el('div', 'spx-panel');
        panelEl.setAttribute('role', 'dialog');
        panelEl.setAttribute('aria-label', prof.ariaLabel);

        var head = el('div', 'spx-head');
        head.title = 'Kéo để di chuyển bảng · nhấp đúp để về vị trí mặc định';
        head.appendChild(el('span', 'spx-grip', '\u22ee\u22ee'));
        titleEl = el('div', 'spx-title', prof.title);
        head.appendChild(titleEl);
        var closeBtn = el('button', 'spx-close', '\u00d7');
        closeBtn.type = 'button';
        closeBtn.setAttribute('aria-label', 'Đóng');
        head.appendChild(closeBtn);
        panelEl.appendChild(head);
        initPanelDrag(head);

        // ── Bộ trang phục ──
        outfitsWrapEl = el('div', 'spx-outfits');
        panelEl.appendChild(outfitsWrapEl);
        rebuildOutfitButtons(prof);

        // ── Mảnh trang phục ──
        piecesWrapEl = el('div', 'spx-pieces-wrap');
        panelEl.appendChild(piecesWrapEl);
        rebuildPieceSections(prof);

        // ── Tóc Mahiru (chỉ Sparkle) ──
        hairRowEl = el('label', 'spx-option');
        hairInput = document.createElement('input');
        hairInput.type = 'checkbox';
        hairInput.addEventListener('change', function (ev) {
            ev.stopPropagation();
            state.mahiruHair = !!hairInput.checked;
            saveState(state);
            if (appliedModel) applyOutfit(appliedModel, 'hair');
            updatePanelStatus();
            emitOutfitChange('hair', { on: state.mahiruHair === true });
        });
        hairRowEl.appendChild(hairInput);
        hairRowEl.appendChild(el('span', '', 'Tóc Mahiru (dùng cho mọi bộ)'));
        hairRowEl.style.display = prof.hasHairRow ? '' : 'none';
        panelEl.appendChild(hairRowEl);

        // ── Dáng người ──
        var sliderGroup = el('div', 'spx-group');
        sliderGroup.appendChild(el('div', 'spx-group-title', 'Dáng người (%)'));
        SLIDER_DEFS.forEach(function (d) {
            var row = el('div', 'spx-slider-row');
            row.appendChild(el('span', 'spx-slider-label', d.label));
            var inp = document.createElement('input');
            inp.type = 'range';
            inp.min = '0';
            inp.max = '100';
            inp.step = '1';
            inp.value = String(state.sliders[d.key] || 0);
            inp.setAttribute('data-slider', d.key);
            inp.setAttribute('aria-label', d.label);
            var val = el('span', 'spx-slider-val', (state.sliders[d.key] || 0) + '%');
            inp.addEventListener('input', function (ev) {
                ev.stopPropagation();
                var prevVal = state.sliders[d.key] || 0;
                state.sliders[d.key] = Math.max(0, Math.min(100, parseInt(inp.value, 10) || 0));
                val.textContent = state.sliders[d.key] + '%';
                saveState(state);
                if (appliedModel) {
                    applyMorph(appliedModel, d.morph, state.sliders[d.key] / 100);
                }
                updatePanelStatus();
                if (state.sliders[d.key] !== prevVal) {
                    emitOutfitChange('slider', {
                        slider: d.key,
                        sliderLabel: d.label,
                        morph: d.morph,
                        value: state.sliders[d.key],
                        prevValue: prevVal
                    });
                }
            });
            row.appendChild(inp);
            row.appendChild(val);
            sliderGroup.appendChild(row);
            sliderInputs[d.key] = inp;
            sliderValueEls[d.key] = val;
        });
        panelEl.appendChild(sliderGroup);

        // ── Độ sáng ──
        var brightGroup = el('div', 'spx-group');
        brightGroup.appendChild(el('div', 'spx-group-title', 'Độ sáng'));
        var brow = el('div', 'spx-slider-row');
        brow.appendChild(el('span', 'spx-slider-label', 'Sáng'));
        brightnessInput = document.createElement('input');
        brightnessInput.type = 'range';
        brightnessInput.min = '0';
        brightnessInput.max = '100';
        brightnessInput.step = '1';
        brightnessInput.value = String(state.brightness);
        brightnessInput.setAttribute('data-slider', 'brightness');
        brightnessInput.setAttribute('aria-label', 'Độ sáng');
        brightnessValueEl = el('span', 'spx-slider-val', state.brightness + '%');
        brightnessInput.addEventListener('input', function (ev) {
            ev.stopPropagation();
            state.brightness = Math.max(0, Math.min(100, parseInt(brightnessInput.value, 10) || 0));
            brightnessValueEl.textContent = state.brightness + '%';
            saveState(state);
            applyBrightness();
            updatePanelStatus();
        });
        brow.appendChild(brightnessInput);
        brow.appendChild(brightnessValueEl);
        brightGroup.appendChild(brow);
        panelEl.appendChild(brightGroup);

        // ── Chân trần (Sparkle): luôn bật, đã ẩn nút bật/tắt ──

        statusEl = el('div', 'spx-status', '');
        panelEl.appendChild(statusEl);

        // ── Đồ chơi & Ấn ký: nằm ngay dưới dòng "Đang dùng", thuộc mục Khác
        //    (chỉ hiện sau khi nhập đúng mã, phải cuộn bảng mới thấy).
        extrasSectionEl = buildExtrasSection();
        panelEl.appendChild(extrasSectionEl);

        // Các tính năng dưới mục Khác: chỉ hiện sau khi nhập đúng mã.
        lockedSections = [piecesWrapEl, hairRowEl, sliderGroup, brightGroup, statusEl, extrasSectionEl];

        rootEl.appendChild(panelEl);
        document.body.appendChild(rootEl);

        toggleBtn.addEventListener('click', function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            // Mỗi lần bấm nút Trang phục đều khóa lại mục "Khác": phải nhập mã lại từ đầu.
            lockNudeAgain();
            var open = !panelEl.classList.contains('open');
            panelEl.classList.toggle('open', open);
            toggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
            if (open) {
                if (panelPos) {
                    // Áp lại vị trí kéo thả sau khi bảng hiện (lúc này mới đo được kích thước thật để kẹp trong màn hình).
                    applyPanelPos(panelPos.left, panelPos.top, false);
                    window.requestAnimationFrame(function () {
                        if (panelPos && panelEl.classList.contains('open')) {
                            applyPanelPos(panelPos.left, panelPos.top, false);
                        }
                    });
                }
                refreshUiState();
                updatePanelStatus();
            }
        });
        closeBtn.addEventListener('click', function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            panelEl.classList.remove('open');
            toggleBtn.setAttribute('aria-expanded', 'false');
            lockNudeAgain();
        });

        // Chặn sự kiện nổi bọt để không kích hoạt click-shake / ẩn UI của app
        ['pointerdown', 'mousedown', 'touchstart', 'click', 'dblclick', 'wheel', 'contextmenu'].forEach(function (evt) {
            rootEl.addEventListener(evt, function (ev) {
                ev.stopPropagation();
            });
        });

        refreshUiState();
        applyNudeLockUi();
    }

    function switchProfile(key) {
        if (!PROFILES[key] || key === activeProfileKey) return;
        activeProfileKey = key;
        state = stateFor(key);
        var prof = activeProfile();
        // Đổi profile khi bảng chưa dựng: chỉ cần cập nhật state, buildUi sẽ dùng profile mới.
        if (!rootEl) return;
        panelEl.setAttribute('aria-label', prof.ariaLabel);
        if (titleEl) titleEl.textContent = prof.title;
        rebuildOutfitButtons(prof);
        rebuildPieceSections(prof);
        if (hairRowEl) hairRowEl.style.display = prof.hasHairRow ? '' : 'none';
        refreshExtrasUi();
        // Đổi nhân vật cũng khóa lại mục "Khác": không giữ trạng thái mở khóa chéo profile.
        lockNudeAgain();
        if (state.outfit === 'nude') {
            state.outfit = prof.defaultOutfit;
            saveState(state);
        }
        refreshUiState();
        lastSyncedModel = null;
        lastSyncedActive = false;
        appliedModel = null;
    }

    function rebuildPieceList() {
        if (!piecesWrapEl) return;
        var prof = activeProfile();
        for (var s = 0; s < pieceSections.length; s++) {
            var section = pieceSections[s];
            var family = section.dynamic ? currentFamily() : section.family;
            section.familyResolved = family;
            var defs = prof.pieces[family] || [];
            // Ở bộ Nude, các mảnh Lunar không bao giờ được hiển thị (applyOutfit chỉ
            // bật khi family === 'lunar'), nên ẩn hẳn mục này để không còn nút bấm
            // mà không có tác dụng.
            var sectionHidden = !section.dynamic && prof.key === 'evanescia' && family === 'lunar' && currentFamily() === 'nude';
            if (section.groupEl) section.groupEl.classList.toggle('spx-hidden', defs.length === 0 || sectionHidden);
            section.buttons = [];
            section.gridEl.innerHTML = '';
            if (section.dynamic) {
                section.titleEl.textContent = defs.length ? ('Mảnh trang phục · ' + prof.labels[state.outfit]) : 'Mảnh trang phục';
            } else {
                section.titleEl.textContent = section.title;
            }
            section.resetBtn.style.display = defs.length ? '' : 'none';
            section.gridEl.style.display = defs.length ? '' : 'none';
            section.emptyEl.classList.toggle('spx-hidden', defs.length > 0);
            if (!defs.length) continue;
            defs.forEach(function (def) {
                // Bắt biến family theo từng mục (không dùng chung biến var family của
                // vòng lặp ngoài — nếu không, sau vòng lặp mọi nút đều mang family
                // của mục cuối và các nút Lunar bị togglePiece trả về null, không bấm được).
                var fam = family;
                var piece = def[0], label = def[1];
                var b = el('button', 'spx-piece');
                b.type = 'button';
                b.setAttribute('data-piece', piece);
                b.title = label;
                var dot = el('span', 'spx-dot', '\u2713');
                b.appendChild(dot);
                b.appendChild(el('span', 'spx-piece-label', label));
                var on = pieceOn(fam, piece);
                b.classList.toggle('spx-on', on);
                b.setAttribute('aria-pressed', on ? 'true' : 'false');
                b.addEventListener('click', function (ev) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    togglePiece(piece, fam);
                });
                section.gridEl.appendChild(b);
                section.buttons.push({ piece: piece, el: b });
            });
        }
    }

    function refreshPieceButtons() {
        for (var s = 0; s < pieceSections.length; s++) {
            var section = pieceSections[s];
            var family = section.familyResolved || (section.dynamic ? currentFamily() : section.family);
            for (var i = 0; i < section.buttons.length; i++) {
                var item = section.buttons[i];
                var on = pieceOn(family, item.piece);
                item.el.classList.toggle('spx-on', on);
                item.el.setAttribute('aria-pressed', on ? 'true' : 'false');
            }
        }
    }

    function applyNudeLockUi() {
        if (!nudeUnlocked) syncNudeUnlockedFromStorage();
        if (passBoxEl) passBoxEl.classList.toggle('spx-hidden', nudeUnlocked);
        if (nudeBtnEl) nudeBtnEl.classList.toggle('spx-hidden', !nudeUnlocked);
        var extrasAllowed = nudeUnlocked && activeProfile().key === 'sparkle';
        for (var i = 0; i < lockedSections.length; i++) {
            var hide = !nudeUnlocked || (lockedSections[i] === extrasSectionEl && !extrasAllowed);
            lockedSections[i].classList.toggle('spx-hidden', hide);
        }
        if (passInputEl) {
            passInputEl.disabled = nudeUnlocked;
            if (nudeUnlocked) passInputEl.value = '';
        }
        if (passErrEl && nudeUnlocked) passErrEl.textContent = '';
    }

    function setNudeUnlocked(selectNude) {
        nudeUnlocked = true;
        writeUnlockPersistence();
        applyNudeLockUi();
        if (selectNude) {
            selectOutfit('nude');
        } else {
            refreshUiState();
        }
        updatePanelStatus();
    }

    function checkPassInput() {
        if (!passInputEl) return;
        if (refreshNudeUnlockedFromStorage()) return;
        var raw = String(passInputEl.value || '');
        var digits = raw.replace(/\D+/g, '').slice(0, 8);
        if (digits !== raw) passInputEl.value = digits;
        if (passErrEl) passErrEl.textContent = '';
        if (digits.length < 8) return;
        if (digits === NUDE_PASSCODE) {
            setNudeUnlocked(true);
        } else {
            passInputEl.value = '';
            if (passErrEl) passErrEl.textContent = 'Mã không đúng, thử lại.';
            try { passInputEl.focus(); } catch (e) { /* bỏ qua */ }
        }
    }

    // Phát sự kiện cho module phản ứng trò chuyện (outfit_reactions.js).
    function emitOutfitChange(kind, detail) {
        if (silentChangeDepth > 0) return;
        try {
            var prof = activeProfile();
            window.dispatchEvent(new CustomEvent('sparkle:outfit-change', {
                detail: Object.assign({
                    kind: kind,
                    model: prof.key,
                    outfit: state.outfit,
                    outfitLabel: prof.labels[state.outfit] || '',
                    family: currentFamily(),
                    hair: state.mahiruHair === true,
                    sliders: {
                        chest: state.sliders.chest,
                        hip: state.sliders.hip,
                        thigh: state.sliders.thigh,
                        vaginaOpen: state.sliders.vaginaOpen,
                        anusOpen: state.sliders.anusOpen
                    }
                }, detail || {})
            }));
        } catch (e) { /* bỏ qua */ }
    }

    function pieceLabelOf(family, piece) {
        var defs = (activeProfile().pieces[family] || []);
        for (var i = 0; i < defs.length; i++) {
            if (defs[i][0] === piece) return defs[i][1];
        }
        return piece;
    }

    function selectOutfit(id) {
        var prof = activeProfile();
        if (!prof.labels[id]) return false;
        if (id === 'nude' && !refreshNudeUnlockedFromStorage()) return false;
        var prevOutfit = state.outfit;
        var prevFamily = currentFamily();
        state.outfit = id;
        saveState(state);
        var model = getCurrentModel();
        if (model && prof.isModel(model)) {
            applyOutfit(model, 'outfit');
        }
        refreshUiState();
        updatePanelStatus();
        if (id !== prevOutfit) {
            emitOutfitChange('outfit', {
                prevOutfit: prevOutfit,
                prevOutfitLabel: prof.labels[prevOutfit] || '',
                prevFamily: prevFamily
            });
        }
        return true;
    }

    function resolvePieceTarget(piece, family) {
        var prof = activeProfile();
        if (family) {
            if (state.pieces[family] && Object.prototype.hasOwnProperty.call(state.pieces[family], piece)) return family;
            return null;
        }
        if (prof.key === 'sparkle') return currentFamily();
        var cf = currentFamily();
        if (state.pieces[cf] && Object.prototype.hasOwnProperty.call(state.pieces[cf], piece)) return cf;
        var keys = Object.keys(prof.pieces);
        for (var i = 0; i < keys.length; i++) {
            var f = keys[i];
            if (state.pieces[f] && Object.prototype.hasOwnProperty.call(state.pieces[f], piece)) return f;
        }
        return null;
    }

    function rawSetPiece(family, piece, on) {
        if (!state.pieces[family]) return;
        if (!Object.prototype.hasOwnProperty.call(state.pieces[family], piece)) return;
        state.pieces[family][piece] = !!on;
    }

    function applyExclusive(prof, family, piece, turningOn) {
        var groups = prof.exclusiveGroups || [];
        for (var g = 0; g < groups.length; g++) {
            var grp = groups[g];
            var isMember = false;
            for (var m = 0; m < grp.members.length; m++) {
                if (grp.members[m][0] === family && grp.members[m][1] === piece) { isMember = true; break; }
            }
            if (!isMember) continue;
            if (turningOn) {
                for (var o = 0; o < grp.members.length; o++) {
                    var om = grp.members[o];
                    if (om[0] === family && om[1] === piece) continue;
                    rawSetPiece(om[0], om[1], false);
                }
            } else if (grp.fallback) {
                var anyOn = false;
                for (var a = 0; a < grp.members.length; a++) {
                    if (pieceOn(grp.members[a][0], grp.members[a][1])) { anyOn = true; break; }
                }
                if (!anyOn) rawSetPiece(grp.fallback[0], grp.fallback[1], true);
            }
        }
    }

    function togglePiece(piece, family) {
        var prof = activeProfile();
        var fam = resolvePieceTarget(piece, family);
        if (!fam || !state.pieces[fam]) return;
        if (!Object.prototype.hasOwnProperty.call(state.pieces[fam], piece)) return;
        var on = !pieceOn(fam, piece);
        state.pieces[fam][piece] = on;
        applyExclusive(prof, fam, piece, on);
        saveState(state);
        if (appliedModel) applyOutfit(appliedModel, 'piece');
        refreshPieceButtons();
        updatePanelStatus();
        emitOutfitChange('piece', { piece: piece, label: pieceLabelOf(fam, piece), on: on, pieceFamily: fam });
    }

    function setPiece(piece, on, family) {
        var prof = activeProfile();
        var fam = resolvePieceTarget(piece, family);
        if (!fam || !state.pieces[fam]) return;
        if (!Object.prototype.hasOwnProperty.call(state.pieces[fam], piece)) return;
        var val = !!on;
        var changed = state.pieces[fam][piece] !== val;
        state.pieces[fam][piece] = val;
        applyExclusive(prof, fam, piece, val);
        saveState(state);
        if (appliedModel) applyOutfit(appliedModel, 'piece');
        refreshPieceButtons();
        updatePanelStatus();
        if (changed) emitOutfitChange('piece', { piece: piece, label: pieceLabelOf(fam, piece), on: val, pieceFamily: fam });
    }

    function resetPieces(family) {
        var prof = activeProfile();
        var targets = [];
        if (family) {
            targets = [family];
        } else if (prof.key === 'sparkle') {
            targets = [currentFamily()];
        } else {
            Object.keys(prof.pieces).forEach(function (f) {
                if (prof.pieces[f] && prof.pieces[f].length) targets.push(f);
            });
        }
        var changed = false;
        targets.forEach(function (f) {
            if (!prof.pieces[f] || !prof.pieces[f].length) return;
            if (!state.pieces[f]) state.pieces[f] = {};
            var m = {};
            prof.pieces[f].forEach(function (p) { m[p[0]] = p[2]; });
            state.pieces[f] = m;
            changed = true;
        });
        if (!changed) return;
        saveState(state);
        if (appliedModel) applyOutfit(appliedModel, 'reset');
        refreshUiState();
        emitOutfitChange('reset', { targetFamily: family || currentFamily() });
    }

    function refreshUiState() {
        // Cập nhật trạng thái khóa/mở khóa hiện tại trước khi vẽ lại nội dung
        // (mục "Khác" luôn khóa lại mỗi lần bấm nút Trang phục).
        applyNudeLockUi();
        var prof = activeProfile();
        for (var i = 0; i < outfitButtons.length; i++) {
            var item = outfitButtons[i];
            item.el.classList.toggle('spx-active', item.id === state.outfit);
            item.el.setAttribute('aria-pressed', item.id === state.outfit ? 'true' : 'false');
        }
        rebuildPieceList();
        if (hairInput) hairInput.checked = state.mahiruHair === true;
        if (brightnessInput) brightnessInput.value = String(state.brightness);
        if (brightnessValueEl) brightnessValueEl.textContent = state.brightness + '%';
        SLIDER_DEFS.forEach(function (d) {
            var v = state.sliders[d.key] || 0;
            if (sliderInputs[d.key]) sliderInputs[d.key].value = String(v);
            if (sliderValueEls[d.key]) sliderValueEls[d.key].textContent = v + '%';
        });
        refreshExtrasUi();
        if (prof) { /* giữ tham chiếu profile hiện tại */ }
    }

    function updatePanelStatus() {
        if (!statusEl) return;
        var prof = activeProfile();
        var label = prof.labels[state.outfit] || prof.labels[prof.defaultOutfit];
        if (prof.key === 'sparkle') {
            var extra = ' · Chân trần';
            if (state.mahiruHair) extra += ' · Tóc Mahiru';
            statusEl.textContent = 'Đang dùng: ' + label + extra;
        } else {
            statusEl.textContent = 'Đang dùng: ' + label;
        }
    }

    // ────────────────────── Visibility / sync ──────────────────────

    function baseUiAllowed() {
        if (window._cardExportPage) return false;
        return true;
    }

    function mmdContainerVisible() {
        var canvas = document.getElementById('mmd-canvas');
        if (!canvas) return false;
        if (canvas.classList && !canvas.classList.contains('mmd-active')) return false;
        if (window.getComputedStyle) {
            var cs = window.getComputedStyle(canvas);
            if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') <= 0)) {
                return false;
            }
        }
        return true;
    }

    // Chế độ hiện tại của nhân vật trong app: '2d' | '3d' | '' (nhân vật khác)
    function detectAvatarMode() {
        var app = window.sparkleApp;
        if (!app || typeof app.getViewMode !== 'function') return '';
        if (typeof app.canUse3D === 'function' && !app.canUse3D()) return '';
        return app.getViewMode() === '3d' ? '3d' : '2d';
    }

    function refreshModeButton() {
        if (!modeBtn || !modeBtnBadge || !modeBtnLabel) return;
        var mode = detectAvatarMode();
        var showing3d = (mode === '3d') || (mode === '' && !!appliedModel);
        modeBtnBadge.textContent = showing3d ? '3D' : '2D';
        if (switchingMode) {
            modeBtnLabel.textContent = 'Đang chuyển...';
            modeBtn.disabled = true;
        } else {
            modeBtnLabel.textContent = showing3d ? 'Chuyển sang 2D' : 'Chuyển sang 3D';
            modeBtn.disabled = false;
        }
        modeBtn.setAttribute('aria-pressed', showing3d ? 'true' : 'false');
    }

    function toggleAvatarMode() {
        if (switchingMode) return Promise.resolve(false);
        var app = window.sparkleApp;
        if (!app || typeof app.toggleViewMode !== 'function') return Promise.resolve(false);
        var mode = detectAvatarMode();
        if (mode !== '2d' && mode !== '3d') return Promise.resolve(false);
        switchingMode = true;
        refreshModeButton();
        return Promise.resolve()
            .then(function () { return app.toggleViewMode(); })
            .then(function (ok) {
                switchingMode = false;
                refreshModeButton();
                forceSyncPanel();
                return ok !== false;
            }, function (err) {
                console.warn('[Sparxie Outfit] Chuyển chế độ thất bại:', err);
                switchingMode = false;
                refreshModeButton();
                forceSyncPanel();
                if (typeof window.showStatusToast === 'function') {
                    try {
                        window.showStatusToast('Không chuyển được chế độ 2D/3D', 2500);
                    } catch (e) { /* bỏ qua */ }
                }
                return false;
            });
    }

    function forceSyncPanel() {
        lastSyncedModel = null;
        lastSyncedActive = false;
        sync();
    }

    function setUiVisible(visible) {
        if (!rootEl) return;
        if (visible === uiVisible) return;
        uiVisible = visible;
        rootEl.classList.toggle('spx-visible', visible);
        if (!visible && panelEl) {
            panelEl.classList.remove('open');
            if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'false');
        }
    }

    var lastSyncedModel = null;
    var lastSyncedActive = false;

    function sync() {
        if (!document.body) return;
        var wantKey = detectProfileKey();
        if (wantKey !== activeProfileKey) switchProfile(wantKey);
        if (!rootEl) buildUi();
        refreshNudeUnlockedFromStorage();
        var prof = activeProfile();
        var model = getCurrentModel();
        var avatarMode = detectAvatarMode();
        var baseAllowed = baseUiAllowed();
        var managedModel = !!(model && prof.isModel(model));

        // 3D: model đang hiển thị trong canvas MMD.
        var active = false;
        if (managedModel && baseAllowed && avatarMode === '3d') {
            active = mmdContainerVisible();
        }
        // Nút chuyển 2D/3D: hiện cho nhân vật ở cả 2 chế độ.
        var modeVisible = !!(baseAllowed && (avatarMode === '2d' || avatarMode === '3d'));
        modeUiVisible = modeVisible;
        outfitUiVisible = active;
        if (modeBtn) modeBtn.classList.toggle('spx-hidden', !modeVisible);
        if (toggleBtn) toggleBtn.classList.toggle('spx-hidden', !active);
        refreshModeButton();
        if (!active && panelEl) {
            panelEl.classList.remove('open');
            if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'false');
        }

        if (active && (model !== lastSyncedModel || !lastSyncedActive)) {
            appliedModel = model;
            applyOutfit(model, 'sync');
            applyBrightness();
            refreshUiState();
            if (prof.key === 'sparkle') pushExtrasToController();
            // Một nhịp sau khi controller cập nhật xong, áp lại độ sáng + morph
            window.setTimeout(function () {
                var p2 = activeProfile();
                if (appliedModel === model && getCurrentModel() === model && p2.isModel(model)) {
                    applyBrightness();
                    applySliders(model);
                    if (p2.bareFeetMorph) applyBareFeet(model, state.bareFeet);
                    if (needsMorphGuard()) ensureMorphGuard();
                    if (p2.key === 'sparkle') pushExtrasToController();
                }
            }, 350);
        }
        if (active && model === lastSyncedModel && appliedModel === model) {
            // Giữ độ sáng ổn định nếu controller khởi tạo lại ánh sáng
            applyBrightness();
        }
        if (model !== lastSyncedModel) {
            lastSyncedModel = model;
            appliedModel = (active && model) ? model : null;
        } else if (!active && appliedModel) {
            appliedModel = null;
        }
        lastSyncedActive = active;
        setUiVisible(active || modeVisible);
    }

    // ────────────────────── Bootstrap ──────────────────────

    function boot() {
        buildUi();
        sync();
    }

    ['sparkle:mmd-loaded', 'sparkle:mmd-disposed', 'sparkle:mmd-model-changed', 'sparkle:view-mode'].forEach(function (evt) {
        window.addEventListener(evt, function () {
            lastSyncedModel = null;
            lastSyncedActive = false;
            window.setTimeout(sync, 0);
        });
    });

    ['live2d-model-ready'].forEach(function (evt) {
        window.addEventListener(evt, function () {
            lastSyncedModel = null;
            lastSyncedActive = false;
            window.setTimeout(sync, 60);
        });
    });

    // Đồng bộ lại trạng thái mở khóa đã lưu mỗi khi người dùng quay lại app
    // hoặc tab nhận được thay đổi từ ngữ cảnh khác.
    window.addEventListener('focus', function () { refreshNudeUnlockedFromStorage(); });
    document.addEventListener('visibilitychange', function () {
        if (!document.hidden) refreshNudeUnlockedFromStorage();
    });
    window.addEventListener('storage', function (ev) {
        if (!ev || ev.key === NUDE_UNLOCK_KEY || ev.key === null) refreshNudeUnlockedFromStorage();
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }

    setInterval(sync, 700);

    // API gỡ lỗi / thao tác nhanh
    window.SparxieOutfitPanel = {
        getProfile: function () { return activeProfileKey; },
        getState: function () {
            return {
                outfit: state.outfit,
                family: currentFamily(),
                bareFeet: state.bareFeet,
                mahiruHair: state.mahiruHair,
                sliders: {
                    chest: state.sliders.chest,
                    hip: state.sliders.hip,
                    thigh: state.sliders.thigh,
                    vaginaOpen: state.sliders.vaginaOpen,
                    anusOpen: state.sliders.anusOpen
                },
                brightness: state.brightness,
                pieces: JSON.parse(JSON.stringify(state.pieces)),
                extras: state.extras ? cloneExtrasPublic(state.extras) : null
            };
        },
        getExtras: function () { return getExtras(); },
        setExtras: function (partial, opts) { return setExtras(partial, opts); },
        resetExtras: function () { resetExtras(); },
        triggerCoverGesture: function (opts) { return triggerCoverGesture(opts); },
        isExtrasAvailable: function () { return activeProfile().key === 'sparkle'; },
        getPieces: function (family) {
            var f = family || currentFamily();
            return JSON.parse(JSON.stringify(state.pieces[f] || {}));
        },
        // Nhãn hiển thị của 1 mảnh / 1 bộ (dùng chung cho mini-game, chat lệnh...).
        getPieceLabel: function (piece, family) {
            var fam = resolvePieceTarget(piece, family);
            if (!fam) return piece;
            return pieceLabelOf(fam, piece);
        },
        getOutfitLabel: function (id) {
            var prof = activeProfile();
            var key = id || state.outfit;
            return prof.labels[key] || key || '';
        },
        setOutfit: function (id) { return selectOutfit(id); },
        isNudeUnlocked: function () { return refreshNudeUnlockedFromStorage(); },
        unlockNude: function (code) {
            if (String(code) !== NUDE_PASSCODE) return false;
            setNudeUnlocked(true);
            return true;
        },
        setHair: function (on) {
            if (!activeProfile().hasHairRow) return;
            state.mahiruHair = !!on;
            saveState(state);
            if (hairInput) hairInput.checked = state.mahiruHair;
            if (appliedModel) applyOutfit(appliedModel, 'hair');
            updatePanelStatus();
        },
        setBareFeet: function () {
            // Chân trần luôn bật; giữ API để tương thích nhưng bỏ qua tham số tắt.
            state.bareFeet = true;
            saveState(state);
            if (appliedModel && activeProfile().bareFeetMorph) applyBareFeet(appliedModel, true);
            ensureMorphGuard();
            refreshUiState();
            updatePanelStatus();
        },
        setSlider: function (key, value) {
            if (!Object.prototype.hasOwnProperty.call(state.sliders, key)) return;
            var prevVal = state.sliders[key] || 0;
            var v = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
            state.sliders[key] = v;
            saveState(state);
            var def = null;
            SLIDER_DEFS.forEach(function (d) { if (d.key === key) def = d; });
            if (def) {
                if (sliderInputs[key]) sliderInputs[key].value = String(v);
                if (sliderValueEls[key]) sliderValueEls[key].textContent = v + '%';
                if (appliedModel) applyMorph(appliedModel, def.morph, v / 100);
                if (needsMorphGuard()) ensureMorphGuard();
            }
            updatePanelStatus();
            if (v !== prevVal && activeProfile().key === 'sparkle') {
                emitOutfitChange('slider', {
                    slider: key,
                    sliderLabel: def ? def.label : key,
                    morph: def ? def.morph : '',
                    value: v,
                    prevValue: prevVal
                });
            }
        },
        setBrightness: function (value) {
            var v = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
            state.brightness = v;
            saveState(state);
            if (brightnessInput) brightnessInput.value = String(v);
            if (brightnessValueEl) brightnessValueEl.textContent = v + '%';
            applyBrightness();
            updatePanelStatus();
        },
        togglePiece: function (piece, family) { togglePiece(piece, family); },
        setPiece: function (piece, on, family) { setPiece(piece, on, family); },
        // Silent toggle guard used by temporary game-driven piece changes: while
        // active setPiece() emits no 'sparkle:outfit-change' and does not persist.
        beginSilentChange: function () { silentChangeDepth++; return silentChangeDepth; },
        endSilentChange: function () { if (silentChangeDepth > 0) silentChangeDepth--; return silentChangeDepth; },
        isSilentChange: function () { return silentChangeDepth > 0; },
        resetPieces: function (family) { resetPieces(family); },
        getMode: function () { return detectAvatarMode(); },
        toggleMode: function () { return toggleAvatarMode(); },
        // Model that currently has an outfit applied (null when none / 2D mode).
        getAppliedModel: function () { return appliedModel; },
        sync: sync
    };
})();

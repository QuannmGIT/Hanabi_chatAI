/**
 * Điều khiển trang phục Sparkle bằng tin nhắn chat hoặc giọng nói (mic).
 *
 * Người dùng có thể nhắn/nói (kể cả gần đúng, thiếu dấu, thiếu vài từ, gõ nhầm):
 *   - "cởi đồ lót ra", "mặc lại quần lót vào", "cởi Đại Ofuda", "bật bùa ngực"...
 *   - "cởi áo và quần lót", "mặc lại hết đồ đi", "cởi hết ra"...
 *   - "mặc bộ phoenix", "đổi sang undead vàng", "mặc bikini" (→ Phoenix/bikini tạp dề),
 *     "mặc bộ đen", "mặc bộ phenix" (gõ nhầm), "nude"...
 *   - combo: "tháo hết nhưng chỉ giữ mỗi đồ lót", "mặc hết nhưng bỏ giày",
 *     "chỉ mặc mỗi đồ lót", "không mặc gì ngoài quần lót"...
 *   - "đừng mặc áo nữa", "tháo tạp dề giúp mình"...
 *
 * Module chỉ hoạt động khi profile trang phục đang là Sparkle. Khi nhận diện được
 * yêu cầu, nó gọi API của mmd_outfit_panel.js để đổi trạng thái thật rồi để
 * outfit_reactions.js nói câu phản ứng tương ứng (hoặc tự nói câu phản hồi
 * thân thiện khi không có gì thay đổi / món đó không có trong bộ hiện tại).
 *
 * Được chat_app.js gọi trong sendMessage() (dùng chung cho chat chữ và STT mic).
 */
(function () {
  'use strict';
  if (window.__sparkleOutfitCommandsInstalled) return;
  window.__sparkleOutfitCommandsInstalled = true;

  function L(text, expression) { return { t: text, e: expression || 'happy' }; }

  // ───────────────────────── Chuẩn hoá tiếng Việt ─────────────────────────

  function norm(s) {
    return String(s == null ? '' : s)
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function cleanRaw(s) {
    return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function hasVietDiacritics(s) {
    return /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i.test(String(s || ''));
  }

  // Giống norm() nhưng giữ phân biệt các từ dễ nhầm khi có dấu:
  // "bộ" (danh từ) -> b0 (không bị hiểu là "bỏ"), "đỏ" -> d0 (không bị hiểu là "đồ").
  function normOff(raw) {
    var base = norm(raw);
    if (!hasVietDiacritics(raw)) return base;
    var toks = cleanRaw(raw).split(' ').filter(Boolean);
    var out = toks.map(function (w) {
      var nw = norm(w);
      if (nw === 'bo' && /bộ/.test(w)) return 'b0';
      if (nw === 'do' && /đỏ/.test(w)) return 'd0';
      return nw;
    }).join(' ');
    return out.replace(/\s+/g, ' ').trim() || base;
  }

  // ───────────────────────── Tên bộ trang phục ─────────────────────────
  // Khoá là id bộ trong mmd_outfit_panel.js; giá trị là các cách gọi (đã bỏ dấu).

  var OUTFIT_ALIASES = {
    default: [
      'mac dinh', 'bo mac dinh', 'trang phuc mac dinh', 'do mac dinh', 'bo goc', 'do goc',
      'trang phuc goc', 'bo thuong', 'do thuong', 'trang phuc thuong', 'bo co ban', 'do co ban',
      'trang phuc co ban', 'do binh thuong', 'trang phuc binh thuong', 'luc dau', 'nhu ban dau',
      'nhu cu', 'bo cu', 'do cu', 'trang phuc cu', 'default'
    ],
    succubus_black: [
      'succubus den', 'succubus black', 'succubus mau den', 'quy den', 'ac quy den',
      'tieu quy den', 'succubus den tuyen', 'bo succubus den', 'do succubus den',
      'trang phuc succubus den', 'do quy den', 'trang phuc quy den', 'trang phuc ac quy den',
      'bo den', 'do den', 'trang phuc den', 'bo quy den', 'bo ac quy den'
    ],
    succubus_white: [
      'succubus trang', 'succubus white', 'succubus mau trang', 'quy trang',
      'ac quy trang', 'thien than sa nga', 'succubus trang muot', 'bo succubus trang',
      'do succubus trang', 'trang phuc succubus trang', 'do quy trang', 'trang phuc quy trang',
      'bo trang', 'do trang', 'trang phuc trang', 'bo quy trang'
    ],
    undead: [
      'undead', 'undead goc', 'undead mac dinh', 'undead thuong', 'bo undead', 'do undead',
      'trang phuc undead', 'xac song', 'xac song goc', 'do xac song', 'ma ca rong', 'bong dem'
    ],
    undead_black: [
      'undead den', 'undead black', 'undead mau den', 'bo undead den', 'do undead den',
      'trang phuc undead den', 'undead den tuyen', 'xac song den'
    ],
    undead_gold: [
      'undead vang', 'undead gold', 'undead mau vang', 'bo undead vang', 'do undead vang',
      'trang phuc undead vang', 'undead hoang kim', 'xac song vang', 'xac song hoang kim',
      'bo vang', 'do vang', 'trang phuc vang'
    ],
    undead_red: [
      'undead do', 'undead red', 'undead mau do', 'bo undead do', 'do undead do',
      'trang phuc undead do', 'huyet sac', 'do huyet sac', 'undead huyet sac', 'xac song do'
    ],
    phoenix: [
      'phoenix', 'bikini tap de', 'tap de bikini', 'bikini va tap de', 'tap de va bikini',
      'bo bikini tap de', 'bikini phoenix', 'phoenix bikini', 'tap de phoenix', 'bikini tap',
      'chim lua', 'phuong hoang', 'hoa phuong', 'phuong hoang lua', 'hoa phuong lua', 'phoenix lua',
      'bo hoa phuong', 'bo phuong hoang', 'do phuong hoang', 'trang phuc phoenix',
      'trang phuc phuong hoang', 'bo bikini', 'do bikini', 'bo do bikini', 'bikini',
      'bikini lua', 'do boi', 'bo do boi', 'phuong', 'bo tap de', 'do tap de',
      'trang phuc tap de', 'bo lua', 'do lua', 'trang phuc lua', 'do tam', 'bo do tam', 'ao tam'
    ],
    nude: [
      'nude', 'khoa than', 'o truong', 'tran truong', 'trang phuc nude', 'bo nude', 'do nude',
      'bo do nude', 'nude 100', 'nude hoan toan', 'khoa than hoan toan', 'nhu ban sinh',
      'nhu luc moi sinh', 'tho than', 'tran nhu nhien', 'khong manh vai'
    ]
  };

  var OUTFIT_LABELS = {
    'default': 'Mặc định',
    'succubus_black': 'Succubus Đen',
    'succubus_white': 'Succubus Trắng',
    'undead': 'Undead',
    'undead_black': 'Undead Đen',
    'undead_gold': 'Undead Vàng',
    'undead_red': 'Undead Đỏ',
    'phoenix': 'Phoenix (bikini tạp dề)',
    'nude': 'Nude'
  };

  // ───────────────────────── Tên mảnh trang phục ─────────────────────────

  var PIECE_LABELS = {
    Innerwear: 'đồ lót', Top: 'áo', Dress_Skirt: 'váy', Belt: 'thắt lưng', Boots: 'bốt',
    Gloves_Accessories: 'găng & phụ kiện', Headdress: 'phụ kiện đầu',
    Arms_ThighStraps: 'dây tay & đùi', Horns: 'sừng', Skirt_Panties: 'váy & quần lót',
    Top_Bra_Belt: 'áo & đai', Wings_Tail: 'cánh & đuôi',
    Capelet: 'áo choàng ngắn', CapeChains: 'dây choàng vai', CoinCutouts: 'đồng tiền cắt',
    Collar: 'cổ áo', DressTop: 'váy trên', Hat: 'mũ', HatFeather: 'lông mũ',
    HatTalismans: 'bùa trên mũ', HipCoins: 'đồng tiền hông', LegBandages: 'băng chân',
    NeckCords: 'dây cổ', NeckPearls: 'ngọc cổ', NippleTalismans: 'bùa ngực',
    OfudaSling: 'Đại Ofuda', Panty: 'quần lót', Skeleton: 'bộ xương',
    SkirtFlaps: 'vạt váy', Sleeves: 'tay áo', ThighCoinCord: 'dây đồng tiền đùi',
    Apron: 'tạp dề', ApronRibbon: 'ruy băng tạp dề', ArmFrills: 'diềm tay',
    BikiniBottom: 'quần bikini', BikiniTop: 'áo bikini', Cuff: 'cổ tay',
    GarterStrap: 'dây đùi', Headband: 'băng đô', NippleBandaids: 'băng ngực',
    ThighStraps: 'dây đùi', VaginaBandaid: 'băng kín'
  };

  // Alias động: tuỳ họ trang phục hiện tại mà trỏ tới mảnh tương ứng.
  var DYNAMIC_ALIASES = [
    {
      special: 'underwear',
      label: 'đồ lót',
      a: [
        'do lot', 'quan lot', 'quan chip', 'quan lot trong', 'do lot trong',
        'quan si lip', 'quan si', 'quan xi lip', 'xi lip', 'do trong', 'quan lot nu',
        'do nho', 'quan nho', 'quan lanh', 'quan lot duoi', 'innerwear', 'panty', 'panties'
      ]
    },
    {
      special: 'topwear',
      label: 'áo',
      a: [
        'ao', 'ao tren', 'ao chinh', 'ao corset', 'ao so mi', 'ao somi', 'ao khoac ngoai',
        'ao khoac', 'ao ngoai', 'ao thun', 'ao croptop', 'croptop', 'ao len', 'ao vest', 'do tren'
      ]
    },
    {
      special: 'brawear',
      label: 'áo ngực',
      a: ['ao nguc', 'bra', 'ao lot nguc', 'ao con', 'ao nguc ren', 'bra ren']
    },
    {
      special: 'skirtwear',
      label: 'váy',
      a: ['vay', 'vay ngan', 'chan vay', 'dress', 'vay dai', 'vay xoe', 'vay cong chua', 'vay lien', 'dam', 'vay dam']
    },
    {
      // "mũ" tuỳ họ trang phục: Mặc định → Phụ kiện đầu (Headdress), Undead → Mũ (Hat),
      // Phoenix → Băng đô (Headband)... tránh việc "mũ" chỉ trỏ mảnh Hat của Undead.
      special: 'headwear',
      label: 'mũ',
      a: ['mu', 'chiec mu', 'hat', 'non', 'mu mi', 'non la', 'mu phu thuy', 'mu luoi trai',
        'phu kien dau', 'vong dau', 'headdress', 'headband', 'bang do']
    }
  ];

  var DYNAMIC_BY_FAMILY = {
    underwear: { default: 'Innerwear', succubus: 'Skirt_Panties', undead: 'Panty', phoenix: 'BikiniBottom' },
    topwear: { default: 'Top', succubus: 'Top_Bra_Belt', undead: 'DressTop', phoenix: 'BikiniTop' },
    brawear: { default: 'Innerwear', succubus: 'Top_Bra_Belt', undead: 'DressTop', phoenix: 'BikiniTop' },
    skirtwear: { default: 'Dress_Skirt', succubus: 'Skirt_Panties', undead: 'DressTop', phoenix: 'Apron' },
    headwear: { default: 'Headdress', undead: 'Hat', phoenix: 'Headband' }
  };

  // Alias cố định (đã bỏ dấu). p có thể là 1 id hoặc mảng id.
  var PIECE_ALIASES = [
    { p: 'Innerwear', a: ['innerwear'] },
    { p: 'Belt', a: ['that lung', 'day nit', 'belt', 'dai lung'] },
    { p: 'Boots', a: ['bot', 'doi bot', 'giay bot', 'giay boot', 'boots', 'giay', 'doi giay', 'giay cao got', 'cao got', 'giay the thao', 'sneaker', 'sneakers'] },
    { p: 'Dress_Skirt', a: ['vay ngan', 'chan vay', 'dress skirt'] },
    { p: 'Gloves_Accessories', a: ['gang', 'gang tay', 'bao tay', 'phu kien', 'gloves', 'gang phu kien', 'gang va phu kien', 'phu kien tay'] },
    { p: 'Headdress', a: ['phu kien dau', 'vong dau', 'headdress'] },
    { p: 'Arms_ThighStraps', a: ['day tay va dui', 'day tay dui', 'day tay va dai dui', 'day tay', 'arms thigh straps', 'day tay va day dui'] },
    { p: 'Horns', a: ['sung', 'cap sung', 'horns', 'sung quy', 'cap sung quy'] },
    { p: 'Skirt_Panties', a: ['skirt panties', 'vay quan lot', 'vay va quan lot', 'vay panties', 'skirt va quan lot', 'vay va do lot'] },
    { p: 'Top_Bra_Belt', a: ['top bra belt', 'ao va dai', 'ao nguc va dai', 'ao va day dai'] },
    { p: 'Wings_Tail', a: ['canh', 'duoi', 'canh duoi', 'canh va duoi', 'doi canh', 'cap canh', 'canh quy', 'duoi quy', 'wings', 'tail'] },
    { p: 'Capelet', a: ['ao choang ngan', 'ao choang', 'capelet', 'choang'] },
    { p: 'CapeChains', a: ['day choang vai', 'xich choang', 'xich vai', 'day xich', 'cape chains', 'day choang'] },
    { p: 'CoinCutouts', a: ['dong tien cat', 'coin cutouts', 'dong tien tren ao', 'lo cat dong tien'] },
    { p: 'Collar', a: ['co ao', 'collar', 'co ao so mi', 'vong co ao', 'co ren'] },
    { p: 'DressTop', a: ['vay tren', 'dress top'] },
    { p: 'Hat', a: ['mu', 'chiec mu', 'hat', 'non', 'mu luoi trai', 'mu phu thuy', 'non la'] },
    { p: 'HatFeather', a: ['long mu', 'long vu', 'long chim', 'long vu tren mu', 'long tren mu', 'hat feather', 'feather'] },
    { p: 'HatTalismans', a: ['bua tren mu', 'bua mu', 'hat talismans', 'bua tren non', 'bua tren chiec mu'] },
    { p: 'HipCoins', a: ['dong tien hong', 'hip coins', 'tien hong', 'day dong tien hong'] },
    { p: 'LegBandages', a: ['bang chan', 'bang quap chan', 'bang dan chan', 'leg bandages', 'bang bo chan', 'bang dan chan'] },
    { p: 'NeckCords', a: ['day co', 'neck cords', 'day co ao', 'day deo co', 'vong day co'] },
    { p: 'NeckPearls', a: ['ngoc co', 'chuoi ngoc', 'ngoc trai', 'neck pearls', 'vong ngoc', 'vong ngoc trai', 'chuoi ngoc trai'] },
    { p: 'NippleTalismans', a: ['bua nguc', 'bua o nguc', 'bua hai ben nguc', 'bua vu', 'nipple talismans'] },
    { p: 'NippleBandaids', a: ['bang nguc', 'bang o nguc', 'bang vu', 'bang dan nguc', 'nipple bandaids', 'bang che nguc'] },
    { p: 'OfudaSling', a: ['dai ofuda', 'ofuda', 'dai bua', 'dai ofuda lon', 'ofuda sling', 'bua lon', 'dai tru ta', 'dai ofuda che than', 'dai giay', 'la bua lon', 'ofuda lon', 'day ofuda'] },
    { p: 'Panty', a: ['panty', 'panties', 'quan lot duoi'] },
    { p: 'Skeleton', a: ['xuong', 'bo xuong', 'skeleton', 'xuong nguoi', 'bo xuong nguoi'] },
    { p: 'SkirtFlaps', a: ['vat vay', 'cac vat vay', 'skirt flaps'] },
    { p: 'Sleeves', a: ['tay ao', 'ong tay', 'sleeves', 'tay dai'] },
    { p: 'ThighCoinCord', a: ['day dong tien dui', 'dong tien dui', 'day tien dui', 'thigh coin cord', 'day dong tien tren dui'] },
    { p: 'Apron', a: ['tap de', 'apron', 'tap de truoc'] },
    { p: 'ApronRibbon', a: ['ruy bang tap de', 'ruy bang', 'no tap de', 'apron ribbon', 'no sau lung', 'ruy bang sau lung'] },
    { p: 'ArmFrills', a: ['diem tay', 'diem ao tay', 'arm frills'] },
    { p: 'BikiniTop', a: ['ao bikini', 'bikini top', 'ao tam', 'ao boi', 'top bikini'] },
    { p: 'BikiniBottom', a: ['quan bikini', 'bikini bottom', 'quan tam', 'quan boi', 'bottom bikini'] },
    { p: 'Cuff', a: ['co tay', 'cuff', 'vong co tay'] },
    { p: 'GarterStrap', a: ['garter strap', 'garter', 'dai dui'] },
    { p: 'Headband', a: ['bang do', 'headband', 'vong bang do'] },
    { p: ['GarterStrap', 'ThighStraps'], a: ['day dui'] },
    { p: 'ThighStraps', a: ['thigh straps', 'day bap dui', 'day dui tren', 'day dai dui'] },
    { p: 'VaginaBandaid', a: ['bang kin', 'mieng bang', 'bang ve sinh', 'vagina bandaid', 'bang che cho do'] }
  ];

  // ───────────────────────── Câu phản hồi riêng của lệnh ─────────────────────────

  var REPLY = {
    noop_outfit: [
      L('Mình đang mặc bộ này rồi mà~ Cậu muốn đổi sang bộ khác không?', 'happy'),
      L('Bộ này đang trên người mình rồi đó nha~', 'wink'),
      L('Ừm... mình vẫn đang mặc bộ này mà, cậu không thấy sao?', 'shy')
    ],
    noop_on: [
      L('Mình đang mặc món đó rồi mà~ Cậu muốn mình mặc thêm gì nữa không?', 'happy'),
      L('Yên tâm, món đó đang trên người mình rồi đó nha~', 'wink'),
      L('Ơ... món đó thì mình đang mặc rồi mà, cậu quên rồi hả?', 'shy')
    ],
    noop_off: [
      L('Mình đã cởi món đó ra rồi mà... cậu còn muốn gì nữa đây?', 'shy'),
      L('Mình đang không mặc món đó rồi đó nha... cậu định trêu mình nữa hả?', 'smug'),
      L('Cái đó mình bỏ ra từ nãy rồi mà~ cậu nhìn lại đi!', 'wink')
    ],
    unavailable: [
      L('Bộ này không có món đó đâu cậu... đổi sang bộ khác thử xem?', 'surprised'),
      L('Ơ... bộ mình đang mặc làm gì có món đó đâu, cậu nhớ nhầm rồi~', 'shy'),
      L('Món đó chỉ có ở bộ khác thôi à... cậu chọn bộ phù hợp rồi mình chiều nha~', 'happy')
    ],
    locked_nude: [
      L('Bộ Nude vẫn đang khóa mất rồi... cậu nhập mật mã trong bảng Trang phục để mở khóa cho mình trước nha...', 'shy'),
      L('Cậu chưa mở khóa bộ Nude mà... mình không dám tự ý mặc đâu, nhập mật mã giúp mình trước đi~', 'shy')
    ],
    alloff: [
      L('C-cởi hết ra rồi... không còn gì che thân nữa đâu... cậu đừng nhìn chằm chằm mà!', 'shy'),
      L('Trời ơi... cậu bắt mình cởi sạch hết như vậy đó... mình phải lấy tay che thôi...', 'shy'),
      L('Không còn một mảnh vải nào trên người... gió lạnh làm mình run hết cả lên... cậu đừng nhìn nữa mà...', 'shy'),
      L('Hừ... cậu muốn thấy mình trần trụi đến vậy sao... được rồi, nhưng cậu phải chịu trách nhiệm đó nha...', 'smug'),
      L('Cởi hết đồ thật rồi à... cậu đúng là biết cách trêu mình... nhìn đủ chưa hay muốn lại gần hơn?', 'wink'),
      L('Xong rồi đó... mình không còn gì che chắn nữa... cậu mà còn nhìn kiểu đó là mình đỏ mặt chết mất...', 'shy')
    ],
    reset: [
      L('Mặc lại đủ hết đồ rồi nè... gọn gàng đàng hoàng rồi đó nha~', 'happy'),
      L('Xong rồi, mình mặc lại đầy đủ như cũ rồi... cậu yên tâm chưa?', 'shy'),
      L('Ừm... mặc lại hết rồi đó, cậu khỏi lo mình bị lạnh nha~', 'wink')
    ],
    on_multi: [
      L('Mặc lại mấy món đó vào rồi nè... che chắn đàng hoàng rồi đó~', 'happy'),
      L('Xong rồi, mấy món đó lên lại người rồi nha... cậu thấy ổn chưa?', 'wink'),
      L('Ừm... mấy món đó vào lại rồi... đỡ ngại hẳn đi á~', 'shy')
    ],
    off_multi: [
      L('Cởi mấy món đó ra rồi đó... cậu đừng nhìn chằm chằm vậy mà...', 'shy'),
      L('Xong rồi... mấy món đó đã rời khỏi người mình rồi... hơi lạnh mà cũng hơi ngại nữa...', 'shy'),
      L('Hừ... cởi mấy món đó ra rồi đó... cậu hài lòng chưa hay còn muốn cởi thêm gì nữa?', 'smug')
    ],
    mixed: [
      L('Xong rồi nè... mấy món đó đã thay đổi theo ý cậu rồi đó~', 'happy'),
      L('Ừm, mình chỉnh lại mấy món đó rồi nha... cậu ngắm thử xem có ổn không?', 'shy')
    ],
    piece_on: [
      L('Mặc lại món đó vào rồi nè... ổn rồi đó~', 'happy'),
      L('Xong rồi, món đó lên lại người rồi nha... cậu thấy ổn chưa?', 'shy')
    ],
    keep_only: [
      L('Cởi hết ra rồi... mình chỉ giữ lại đúng một món thôi đó... cậu đừng nhìn lâu quá nha...', 'shy'),
      L('Xong rồi... trên người còn đúng một món thôi... hơi lạnh mà cũng hơi ngại nữa...', 'shy'),
      L('Hừ... chỉ giữ lại đúng một món theo ý cậu thôi đó... cậu hài lòng chưa?', 'smug')
    ],
    noop_keep_only: [
      L('Mình đang chỉ mặc mỗi một món thôi mà... cậu còn muốn gì nữa đây?', 'shy'),
      L('Trên người mình vốn đã chỉ còn đúng một món rồi đó... cậu nhìn lại đi!', 'smug')
    ],
    on_except: [
      L('Mặc đủ hết đồ rồi nè, chỉ bỏ mấy món đó ra thôi nha~', 'happy'),
      L('Xong rồi... mình mặc lại đầy đủ hết, chỉ bỏ mấy món đó ra thôi~', 'shy'),
      L('Ừm, mặc hết đồ rồi, bỏ mấy món đó ra theo ý cậu nha~', 'wink')
    ],
    extras_noop: [
      L('Đồ chơi với ấn ký đang tắt hết rồi mà... cậu muốn bật món gì không?', 'happy'),
      L('Trên người mình có gì đâu... cậu muốn thử món nào thì nói đi~', 'wink')
    ],
    gesture_touch: [
      L('Á... cậu chạm ngực mình đột ngột vậy... khoan đã, để mình che lại...', 'surprised'),
      L('Nè nè... đừng có chạm ngực mình bất ngờ thế chứ... mình ngại lắm đó...', 'shy'),
      L('Ư... chỗ đó nhạy lắm mà... cậu chạm làm mình giật cả mình...', 'shy'),
      L('Cậu chạm vào ngực mình... mình phải lấy tay che lại thôi, ngại quá...', 'shy'),
      L('Khoan khoan... ai cho cậu chạm ngực mình hả... mình đỏ hết mặt rồi nè...', 'angry'),
      L('Bàn tay cậu lạnh quá... chạm vào ngực làm mình run hết cả lên...', 'surprised'),
      L('Đừng có chạm bừa chứ... mình phải che lại mới được...', 'shy'),
      L('Trời ơi... chạm ngực mình giữa ban ngày luôn hả... mình ngượng muốn chết...', 'shy')
    ],
    gesture_cover: [
      L('Che lại rồi nè... cậu đừng có nhìn nữa nha...', 'shy'),
      L('Mình lấy tay che lại rồi đó... ngại quá đi mất...', 'shy'),
      L('Hừ... được rồi, mình che lại đây... cậu hài lòng chưa...', 'smug'),
      L('Lấy tay che ngực lại rồi nè... giờ thì đỡ ngại hơn chút rồi...', 'shy'),
      L('Đã bảo đừng nhìn mà... thôi để mình che lại cho chắc...', 'angry'),
      L('Mình che lại rồi đó... nhưng mà cậu đừng có nhìn chằm chằm nghe chưa...', 'wink')
    ]
  };

  // ───────────────────────── Tiện ích chọn câu ─────────────────────────

  var lastLineByKey = {};

  function pickLine(key, list) {
    if (!list || !list.length) return null;
    if (list.length === 1) return list[0];
    var last = lastLineByKey[key];
    var item = null;
    for (var tries = 0; tries < 6; tries++) {
      item = list[Math.floor(Math.random() * list.length)];
      if (!item || item.t !== last) break;
    }
    if (item) lastLineByKey[key] = item.t;
    return item;
  }

  function fill(text, vars) {
    return String(text || '').replace(/\{(\w+)\}/g, function (m, k) {
      return Object.prototype.hasOwnProperty.call(vars || {}, k) ? vars[k] : m;
    });
  }

  function sayCmd(key, pool, vars, extraDetail) {
    var item = pickLine(key, pool);
    if (!item) return null;
    var text = fill(item.t, vars || {});
    var detail = Object.assign({ kind: 'command' }, extraDetail || {});
    var rx = window.sparkleReactions;
    if (rx && typeof rx.say === 'function') {
      return rx.say({ t: text, e: item.e || 'happy' }, null, key, detail);
    }
    try {
      if (window.sparkleApp && typeof window.sparkleApp.sayLine === 'function') {
        window.sparkleApp.sayLine(text, {
          expression: item.e || 'happy', speak: true, appendToChat: true, bounce: true
        });
      }
    } catch (e) { /* bỏ qua */ }
    return null;
  }

  // ───────────────────────── Danh sách alias gộp để quét ─────────────────────────

  var ALL_OUTFIT_ENTRIES = [];
  Object.keys(OUTFIT_ALIASES).forEach(function (id) {
    OUTFIT_ALIASES[id].forEach(function (a) {
      ALL_OUTFIT_ENTRIES.push({ alias: a, desc: { kind: 'outfit', id: id } });
    });
  });

  var ALL_PIECE_ENTRIES = [];
  DYNAMIC_ALIASES.forEach(function (d) {
    d.a.forEach(function (a) {
      ALL_PIECE_ENTRIES.push({ alias: a, desc: { kind: 'special', special: d.special, label: d.label } });
    });
  });
  var seenPieceAlias = {};
  PIECE_ALIASES.forEach(function (entry) {
    var ids = Array.isArray(entry.p) ? entry.p.slice() : [entry.p];
    entry.a.forEach(function (a) {
      var key = 'p:' + a;
      if (seenPieceAlias[key]) return;
      seenPieceAlias[key] = true;
      ALL_PIECE_ENTRIES.push({ alias: a, desc: { kind: 'piece', ids: ids } });
    });
  });
  // Cho phép gọi bằng id tiếng Anh của mảnh (vd "innerwear", "dress skirt").
  Object.keys(PIECE_LABELS).forEach(function (id) {
    var a = id.replace(/_/g, ' ').toLowerCase();
    var key = 'p:' + a;
    if (seenPieceAlias[key]) return;
    seenPieceAlias[key] = true;
    ALL_PIECE_ENTRIES.push({ alias: a, desc: { kind: 'piece', ids: [id] } });
  });

  function scanEntries(padded, entries, out) {
    for (var e = 0; e < entries.length; e++) {
      var alias = entries[e].alias;
      if (!alias) continue;
      var needle = ' ' + alias + ' ';
      var from = 0;
      while (true) {
        var idx = padded.indexOf(needle, from);
        if (idx < 0) break;
        out.push({
          start: idx + 1,
          end: idx + 1 + alias.length,
          len: alias.length,
          desc: entries[e].desc,
          alias: alias
        });
        from = idx + 1;
      }
    }
  }

  // Bỏ các từ chung "quần áo" để không bị hiểu nhầm thành mảnh "áo".
  function stripGenericClothes(n) {
    return String(n || '')
      .replace(/(^| )quan ao( |$)/g, ' ')
      .replace(/(^| )ao quan( |$)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    var la = a.length, lb = b.length;
    if (!la) return lb;
    if (!lb) return la;
    if (Math.abs(la - lb) > 3) return 99;
    var prev = new Array(lb + 1), cur = new Array(lb + 1);
    for (var j = 0; j <= lb; j++) prev[j] = j;
    for (var i = 1; i <= la; i++) {
      cur[0] = i;
      for (var k = 1; k <= lb; k++) {
        var cost = a.charCodeAt(i - 1) === b.charCodeAt(k - 1) ? 0 : 1;
        cur[k] = Math.min(prev[k] + 1, cur[k - 1] + 1, prev[k - 1] + cost);
      }
      var tmp = prev; prev = cur; cur = tmp;
    }
    return prev[lb];
  }

  // Từ đệm / từ chung hay gặp trong câu lệnh — không tính là "nội dung" khi so gần đúng.
  var FUZZY_STOPWORDS = {
    bo: 1, do: 1, di: 1, ra: 1, vao: 1, lai: 1, len: 1, xuong: 1, day: 1, du: 1, nhe: 1, nha: 1,
    nao: 1, thoi: 1, luon: 1, ngay: 1, cho: 1, minh: 1, toi: 1, cau: 1, ban: 1, oi: 1, nay: 1,
    vay: 1, xem: 1, thu: 1, lam: 1, on: 1, vui: 1, long: 1, giup: 1, voi: 1, cua: 1, mot: 1,
    cai: 1, nua: 1, roi: 1, a: 1, ha: 1, nhi: 1, het: 1, sach: 1, ca: 1, nhu: 1, dang: 1
  };

  // Quét gần đúng (gõ nhầm chính tả) trên các alias đủ dài.
  // Chỉ so cùng số từ với alias (thiếu từ đã có scanPartialOutfitEntries lo) và
  // sai khác rất nhỏ (1 ký tự, tối đa 2 với cụm dài) để tránh khớp bừa.
  function scanFuzzyEntries(n, entries, out) {
    var toks = n ? n.split(' ') : [];
    if (!toks.length) return;
    var starts = [];
    var off = 0;
    for (var s = 0; s < toks.length; s++) { starts.push(off); off += toks[s].length + 1; }
    var seenHit = {};
    for (var e = 0; e < entries.length; e++) {
      var alias = entries[e].alias;
      if (!alias || alias.length < 7) continue;
      var maxD = alias.length >= 12 ? 2 : 1;
      var size = alias.split(' ').length;
      if (size > toks.length) continue;
      for (var i = 0; i + size <= toks.length; i++) {
        var segToks = toks.slice(i, i + size);
        // Cụm toàn từ đệm ("day du", "bo do di"...) thì bỏ qua, không đoán bừa.
        var hasContent = false;
        for (var q = 0; q < segToks.length; q++) {
          if (!FUZZY_STOPWORDS[segToks[q]]) { hasContent = true; break; }
        }
        if (!hasContent) continue;
        var seg = segToks.join(' ');
        if (Math.abs(seg.length - alias.length) > maxD) continue;
        if (seg.charAt(0) !== alias.charAt(0)) continue;
        var d = levenshtein(seg, alias);
        if (d === 0 || d > maxD) continue;
        var key = e + ':' + i + ':' + size;
        if (seenHit[key]) continue;
        seenHit[key] = true;
        var start = 1 + starts[i];
        out.push({
          start: start,
          end: start + seg.length,
          len: seg.length,
          desc: entries[e].desc,
          alias: seg,
          fuzzy: true,
          dist: d
        });
      }
    }
  }

  // Từ chung đi với tên bộ ("bộ", "đồ", "trang phục", "màu"...) — không đủ để nhận diện bộ.
  var OUTFIT_GENERIC_TOKENS = {
    bo: 1, do: 1, trang: 1, phuc: 1, mac: 1, dinh: 1, goc: 1, thuong: 1, co: 1, ban: 1,
    mau: 1, cua: 1, mot: 1, chiec: 1, nhu: 1, lai: 1, di: 1, nha: 1, nao: 1, nhe: 1
  };

  // Thiếu vài từ: vd "mặc bộ succubus" (thiếu "đen"), "mặc bộ quỷ" (thiếu màu),
  // "mặc bộ xác" (thiếu "sống")... Chỉ áp dụng cho tên bộ và chỉ khi không khớp chính xác.
  function scanPartialOutfitEntries(n, out) {
    var toks = n.split(' ').filter(Boolean);
    if (!toks.length) return;
    var tokSet = {};
    toks.forEach(function (t) { tokSet[t] = true; });
    var best = null;
    for (var e = 0; e < ALL_OUTFIT_ENTRIES.length; e++) {
      var alias = ALL_OUTFIT_ENTRIES[e].alias || '';
      var at = alias.split(' ');
      var matchedAll = at.filter(function (t) { return !!tokSet[t]; });
      var matched = matchedAll.filter(function (t) { return !OUTFIT_GENERIC_TOKENS[t] && t.length >= 3; });
      if (!matched.length) continue;
      // Tính độ phủ trên toàn bộ token để "quỷ đen"/"quỷ trắng" công bằng (cùng 1/2),
      // tránh việc "trang" bị lọc khỏi token chung làm "quỷ" luôn thắng bộ Trắng.
      var cov = matchedAll.length / at.length;
      if (cov < 0.5) continue;
      var matchedLen = matched.join('').length;
      var score = cov * 100 + matchedLen;
      if (!best || score > best.score) {
        best = { score: score, desc: ALL_OUTFIT_ENTRIES[e].desc, matched: matched };
      }
    }
    if (!best) return;
    var label = best.matched.join(' ');
    out.push({
      start: 1,
      end: 1 + label.length,
      len: label.length,
      desc: best.desc,
      alias: label,
      fuzzy: true,
      partial: true
    });
  }

  function buildTargetsFromRaw(raw) {
    if (!raw.length) return [];
    // Ưu tiên cụm dài nhất (vd "bikini tạp đề" thay vì "bikini" + "tạp đề").
    // Cùng độ dài + vị trí thì ưu tiên tên bộ (vd "áo tắm" -> Phoenix, không phải mảnh áo bikini).
    raw.sort(function (a, b) {
      if (b.len !== a.len) return b.len - a.len;
      if (a.fuzzy !== b.fuzzy) return a.fuzzy ? 1 : -1;
      if (a.start !== b.start) return a.start - b.start;
      var pa = (a.desc && a.desc.kind === 'outfit') ? 0 : 1;
      var pb = (b.desc && b.desc.kind === 'outfit') ? 0 : 1;
      return pa - pb;
    });
    var chosen = [];
    for (var i = 0; i < raw.length; i++) {
      var m = raw[i];
      var overlap = false;
      for (var j = 0; j < chosen.length; j++) {
        if (m.start < chosen[j].end && m.end > chosen[j].start) { overlap = true; break; }
      }
      if (!overlap) chosen.push(m);
    }
    chosen.sort(function (a, b) { return a.start - b.start; });
    var targets = [];
    chosen.forEach(function (m) {
      var d = m.desc;
      if (d.kind === 'outfit') {
        targets.push({ type: 'outfit', id: d.id, alias: m.alias, fuzzy: !!m.fuzzy });
      } else if (d.kind === 'special') {
        targets.push({ type: 'special', special: d.special, label: d.label });
      } else if (d.kind === 'piece') {
        d.ids.forEach(function (id) {
          targets.push({ type: 'piece', piece: id });
        });
      }
    });
    return dedupeTargets(targets);
  }

  function findTargets(n) {
    n = stripGenericClothes(n);
    if (!n) return [];
    var padded = ' ' + n + ' ';
    var raw = [];
    scanEntries(padded, ALL_OUTFIT_ENTRIES, raw);
    scanEntries(padded, ALL_PIECE_ENTRIES, raw);
    if (!raw.length) scanFuzzyEntries(n, ALL_OUTFIT_ENTRIES, raw);
    if (!raw.length) scanFuzzyEntries(n, ALL_PIECE_ENTRIES, raw);
    if (!raw.length) scanPartialOutfitEntries(n, raw);
    return buildTargetsFromRaw(raw);
  }

  function dedupeTargets(targets) {
    var out = [];
    var seen = {};
    targets.forEach(function (t) {
      var k = t.type + ':' + (t.id || t.piece || t.special);
      if (seen[k]) return;
      seen[k] = true;
      out.push(t);
    });
    return out;
  }

  // ───────────────────────── Nhận diện ý định ─────────────────────────

  function isNonCommandChat(low, n) {
    // Bày tỏ sở thích / hỏi han, không phải yêu cầu thay đồ.
    if (/\b(thich|thich mac|thich ngam|ua thich|thao luan)\b/.test(n)) return true;
    if (/\b(dang mac gi|mac gi vay|mac gi the|mac gi a|mac gi nhi|mac mau gi|mau gi vay|mau gi the|the nao|nhu the nao|ra sao|sao vay|dung khong|phai khong|ha cau|nhi cau|co gi dau)\b/.test(n)) return true;
    // Câu mô tả trạng thái "cậu đang mặc..." không kèm động từ ra lệnh mạnh.
    if (/\bdang\b/.test(n) &&
        !/(coi|thao|bo ra|tat|doi sang|thay do|thay bo|doi bo|chuyen sang|sang bo|bat len|mac lai|mac vao|coi ra|thao ra)/.test(n) &&
        !/cởi|tháo|đổi|thay|chuyển|bật|mặc lại|mặc vào/i.test(low)) {
      return true;
    }
    // Câu hỏi "cậu có mặc ... không?" (hỏi trạng thái) trừ khi có động từ ra lệnh.
    if (/khong\??$/.test(n) &&
        !/(duoc khong|chiu khong|nhe khong|nha khong|giup minh|giup toi|ho minh|di ma|di nhe|co the|lam on|vui long)/.test(n) &&
        !/cởi|tháo|bỏ|đổi|thay|chuyển|bật|tắt/i.test(low)) {
      return true;
    }
    return false;
  }

  var ALL_OFF_NOUNS = /(^| )(ao|vay|quan|quan ao|bikini|tap de|ofuda|bua|mu|bot|giay|gang|day|panty|panties|innerwear|that lung|khan|non|do lot|quan lot|quan chip|do trong|ao nguc|ao bikini|quan bikini|vay ngan|ao choang|ao khoac|ao thun|ao len|ao vest|vong co|co ao|ngoc|long|canh|duoi|xuong|bang|phu kien|vong dau|bang do|co tay|dai dui|day dui|day co|dai ofuda|ao tam|ao boi|quan tam|quan boi)( |$)/;

  // Lưu ý: KHÔNG dùng "lot" (lột/lót sau khi bỏ dấu) làm động từ cởi, vì sẽ đụng
  // danh từ "đồ lót" (vd "cởi đồ lót ra" bị hiểu nhầm thành "lột ra" = cởi sạch).
  function detectAllOff(low, n, nOff) {
    var m = nOff || n;
    if (/(^| )(khoa than|o truong|tran truong|nhu ban sinh)( |$)/.test(m)) return true;
    if (/^(coi|thao|tuot|boc|lot)$/.test(m)) return true;
    if (/(^| )(coi|thao|tuot|boc) (ra|di|het|sach)( |$)/.test(m)) {
      if (!ALL_OFF_NOUNS.test(n)) return true;
    }
    if (/(^| )(coi|thao|bo|tuot) het( |$)/.test(m)) {
      if (!ALL_OFF_NOUNS.test(n)) return true;
    }
    // "cởi sạch sẽ" -> "coi sach se"
    if (/(^| )(coi|thao|bo|tuot) (sach|truong)( se)?( |$)/.test(m)) return true;

    // Các cụm "cởi đồ / không mặc đồ / khỏa thân..." chỉ tính là cởi sạch khi không còn danh từ món đồ phía sau.
    var allowed = {
      ra: 1, di: 1, het: 1, xuong: 1, sach: 1, nha: 1, nao: 1, giup: 1, voi: 1, ma: 1, nhe: 1,
      thoi: 1, day: 1, luon: 1, minh: 1, toi: 1, cau: 1, ban: 1, oi: 1, ngay: 1, 'se': 1,
      cua: 1, tren: 1, nguoi: 1, nua: 1, do: 1, ca: 1, het: 1, that: 1, nay: 1, kia: 1
    };
    var phrases = ['khong mac gi', 'khong mac do gi', 'khong mac do', 'khong mac quan ao',
      'coi do', 'coi quan ao', 'coi trang phuc', 'thao do', 'bo do', 'tuot do'];
    for (var i = 0; i < phrases.length; i++) {
      // "mặc bộ đồ..." (kể cả không dấu) -> "bộ" là danh từ, không phải "bỏ đồ".
      if (phrases[i] === 'bo do' && /(^| )(mac|thay|doi|chuyen|sang|chon|dien|lay|mang|thich) bo do( |$)/.test(m)) continue;
      var mm = m.match(new RegExp('(^| )' + phrases[i] + '(.*)$'));
      if (!mm) continue;
      var rest = (mm[2] || '').trim();
      if (!rest) return true;
      var words = rest.split(' ');
      var allAllowed = true;
      for (var w = 0; w < words.length; w++) {
        if (!allowed[words[w]]) { allAllowed = false; break; }
      }
      if (allAllowed && !ALL_OFF_NOUNS.test(rest)) return true;
    }
    return false;
  }

  function detectReset(n) {
    if (/(^| )(mac lai|mac day du|mac du do|mac tat ca|mac lai do|mac lai het|mac do lai|mac do vao|mac vao|mac day du do|mac lai nhu cu|mac lai dang hoang|thay do|thay bo do|reset)( |$)/.test(n)) return true;
    if (/(^| )(mac lai|mac vao|mac day du|mac het)( |$)/.test(n)) return true;
    // "mặc đồ..." chỉ tính là mặc lại đủ khi phía sau chỉ là từ đệm (không phải "mặc đồ xanh", "mặc đồ đỏ"...).
    var m = n.match(/(^| )mac do( |$)(.*)$/);
    if (m) {
      var rest = (m[3] || '').trim();
      if (!rest) return true;
      var allow = {
        di: 1, vao: 1, lai: 1, len: 1, day: 1, du: 1, nhe: 1, nha: 1, nao: 1, thoi: 1, luon: 1, ngay: 1,
        cho: 1, minh: 1, toi: 1, cau: 1, ban: 1, oi: 1, a: 1, vay: 1, them: 1, do: 1, dung: 1, hoang: 1
      };
      var words = rest.split(' ');
      var ok = true;
      for (var i = 0; i < words.length; i++) { if (!allow[words[i]]) { ok = false; break; } }
      if (ok) return true;
    }
    return false;
  }

  function stripNounBo(tokens) {
    // Trả về true nếu có "bo" mang nghĩa "bỏ" (động từ cởi), false nếu chỉ là "bộ".
    var off = false;
    for (var i = 0; i < tokens.length; i++) {
      if (tokens[i] !== 'bo') continue;
      var prev = tokens[i - 1] || '';
      var next = tokens[i + 1] || '';
      var prevIsOn = ['mac', 'thay', 'doi', 'chuyen', 'sang', 'qua', 'chon', 'di', 'lay', 'mang', 'deo'].indexOf(prev) >= 0;
      var trailing = ['ra', 'di', 'het', 'xuong', 'nha', 'nao', 'lai', 'vao', ''];
      if (prevIsOn && trailing.indexOf(next) < 0) {
        // "mặc bộ phoenix", "thay bộ undead" -> bộ (danh từ)
        continue;
      }
      off = true;
    }
    return off;
  }

  function detectIntent(low, n) {
    var hasViet = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i.test(low);
    if (hasViet) {
      // "đừng cởi" / "không được tháo" = giữ nguyên / mặc vào
      if (/(^|\s)(đừng|chớ|không được|đừng có)\s+(cởi|tháo|bỏ|tắt|tuột|lột|bóc|gỡ)(\s|$)/.test(low)) {
        return { off: false, verb: true, preventedOff: true };
      }
      var off =
        /(^|\s)(cởi|tháo|bỏ|tắt|tuột|lột|bóc|gỡ|cắt|rút)(\s|$)/.test(low) ||
        /(^|\s)(không|không cần|đừng|chớ|khỏi|miễn)\s+(mặc|mang|đeo|đội|khoác|xỏ|bật|giữ|che|phủ)(\s|$)/.test(low) ||
        /(^|\s)(không cần|khỏi|miễn)\s+(mặc|đeo|đội|khoác|mang|bật)(\s|$)/.test(low) ||
        /(^|\s)(đừng|chớ)\s+(mặc|mang|đeo|đội|khoác)(\s|$)/.test(low);
      if (off) return { off: true, verb: true };
      var on = /(^|\s)(mặc|mang|đeo|đội|khoác|xỏ|bật|giữ|che|phủ)(\s|$)/.test(low);
      if (on) return { off: false, verb: true };
      var change = /(^|\s)(đổi|thay|chuyển|sang|qua|diện|chọn)(\s|$)/.test(low);
      if (change) return { off: false, verb: true };
      return { off: false, verb: false };
    }
    // Văn bản không dấu: dùng heuristic theo token.
    if (/\b(dung|cho|khong duoc) (coi|thao|bo|tat|tuot|lot|boc|go)\b/.test(n)) {
      return { off: false, verb: true, preventedOff: true };
    }
    var toks = n.split(' ');
    var off = false;
    if (stripNounBo(toks)) off = true;
    if (/\b(thao|tat|tuot|boc|go|cat|rut)\b/.test(n)) off = true;
    if (/\b(khong|dung|cho|khoi|mien)\s+(mac|mang|deo|doi|khoac|xo|bat|giu|che|phu)\b/.test(n)) off = true;
    if (/\bcoi\b/.test(n)) {
      var coiMatch =
        /\bcoi (ra|di|het|xuong|do|quan ao)\b/.test(n) ||
        (toks[0] === 'coi' && !/\b(khong|dep|sao|the nao|gi)\b/.test(n) && /\b(ra|di|het|xuong|nha|nao|giup|voi)\b/.test(n)) ||
        /\bcoi (do lot|quan lot|ao|vay|bikini|tap de|ofuda|bua|mu|bot|gang|day|nude|phoenix)\b/.test(n);
      if (coiMatch) off = true;
    }
    if (off) return { off: true, verb: true };
    if (/\b(mac|mang|deo|doi|khoac|xo|bat|giu|che|phu)\b/.test(n)) return { off: false, verb: true };
    if (/\b(thay|chuyen|dien|chon)\b/.test(n)) return { off: false, verb: true };
    if (/\bdoi\b/.test(n)) return { off: false, verb: true };
    if (/\bsang\b/.test(n) && /\bsang (bo|qua|phoenix|undead|succubus|nude|bikini|tap de|lunar)/.test(n)) return { off: false, verb: true };
    if (/\bqua\b/.test(n) && /\bqua (bo|sang|phoenix|undead|succubus|nude|bikini|tap de)\b/.test(n)) return { off: false, verb: true };
    return { off: false, verb: false };
  }

  function isBareOutfitRequest(n, targets) {
    // "phoenix", "bikini tạp đề đi", "cậu ơi qua nude nha", "bộ phenix" (gõ nhầm)... không kèm động từ.
    var t = ' ' + n + ' ';
    t = t.replace(/\b(cau|ban|sparkle|oi|nay|nha|nao|di|do|day|thoi|nhe|vay|thu|xem|lam on|vui long|giup minh|giup toi|cho minh|voi|sang|qua|thanh|chuyen|doi|cai|mot|luon|lien|ngay|a|ha|nhi|nua)\b/g, ' ');
    t = t.replace(/\s+/g, ' ').trim();
    if (!t) return false;
    if (OUTFIT_ALIASES[n]) return true;
    var keys = Object.keys(OUTFIT_ALIASES);
    for (var i = 0; i < keys.length; i++) {
      var list = OUTFIT_ALIASES[keys[i]];
      for (var j = 0; j < list.length; j++) {
        if (t === list[j]) return true;
      }
    }
    if (!targets || !targets.length) return false;
    var tt = t.split(' ');
    for (var k = 0; k < targets.length; k++) {
      var tg = targets[k];
      if (!tg || tg.type !== 'outfit') continue;
      var al = OUTFIT_ALIASES[tg.id] || [];
      var tokMap = {};
      var l;
      for (l = 0; l < al.length; l++) {
        al[l].split(' ').forEach(function (w) { tokMap[w] = true; });
      }
      al.forEach(function (a) { tokMap[a] = true; });
      var allKnown = true;
      for (l = 0; l < tt.length; l++) {
        if (!tokMap[tt[l]]) { allKnown = false; break; }
      }
      if (allKnown) return true;
      // Gõ nhầm / thiếu chữ nhỏ: "phenix", "undea vang", "sucombus den"...
      for (l = 0; l < al.length; l++) {
        var a = al[l];
        if (Math.abs(t.length - a.length) <= 3 && levenshtein(t, a) <= (a.length >= 7 ? 2 : 1)) return true;
      }
    }
    return false;
  }

  function isPreventedOff(low, n) {
    if (/(^|\s)(đừng|chớ|không được|đừng có)\s+(cởi|tháo|bỏ|tắt|tuột|lột|bóc|gỡ)(\s|$)/.test(low)) return true;
    if (/\b(dung|cho|khong duoc) (coi|thao|bo|tat|tuot|lot|boc|go)\b/.test(n)) return true;
    return false;
  }

  // Tìm dấu hiệu "loại trừ" trong câu kiểu "mặc hết nhưng bỏ giày".
  // Trả về { marker, negRemove } — negRemove = "đừng bỏ giày" (không phải loại trừ giày).
  function scanComboExcept(tokens) {
    var marker = false, negRemove = false;
    var ONV = { mac: 1, mang: 1, deo: 1, doi: 1, khoac: 1, xo: 1, bat: 1 };
    // Không đưa "lot" vào đây vì "quần lót"/"đồ lót" sau bỏ dấu cũng là "lot".
    var OFFV = { bo: 1, thao: 1, coi: 1, tuot: 1, cat: 1, go: 1, boc: 1 };
    var NEG = { dung: 1, cho: 1, khong: 1, khoi: 1, mien: 1 };
    var ON_PREV = { mac: 1, thay: 1, doi: 1, chuyen: 1, sang: 1, qua: 1, chon: 1, di: 1, lay: 1, mang: 1, deo: 1 };
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i];
      var prev = tokens[i - 1] || '';
      var prev2 = tokens[i - 2] || '';
      var next = tokens[i + 1] || '';
      if (OFFV[t]) {
        // "mặc bộ ..." -> "bo" là danh từ "bộ", không phải "bỏ".
        if (t === 'bo' && ON_PREV[prev] && !NEG[next]) continue;
        if (NEG[prev] || (prev === 'duoc' && NEG[prev2]) || (prev === 'can' && NEG[prev2])) {
          negRemove = true;
          continue;
        }
        marker = true;
        continue;
      }
      if (t === 'tru' || t === 'thieu' || t === 'ngoai') { marker = true; continue; }
      if (NEG[t]) {
        if (ONV[next]) { marker = true; continue; }
        if (next === 'can' && ONV[tokens[i + 2] || '']) { marker = true; continue; }
        if (next === 'duoc' && ONV[tokens[i + 2] || '']) { marker = true; continue; }
      }
    }
    return { marker: marker, negRemove: negRemove };
  }

  // Lệnh kết hợp: "tháo hết nhưng chỉ giữ mỗi đồ lót", "mặc hết nhưng bỏ giày"...
  function detectCombo(raw, low, n, targets) {
    if (!targets || !targets.length) return null;
    var onVerb = /\b(mac|mang|deo|doi|khoac|xo|bat|len do|thay|reset)\b/.test(n);
    var allQ = /\b(het|sach|tat ca|toan bo|ca nguoi|tren nguoi|ca bo|du|day du|nhu cu|binh thuong|moi thu|moi do)\b/.test(n);
    var noClothes = /\bkhong mac (gi|do gi|quan ao gi|gi ca)\b/.test(n) || /\bkhong mac do\b/.test(n);
    // "cởi/tháo/bỏ ... hết/sạch" — động từ cởi phải đứng TRƯỚC từ chỉ toàn bộ.
    var offAllVerbRx = /\b(coi|thao|bo|tuot|boc|lot|cam|cat|go)\b[^]*\b(het|sach|tat ca|toan bo|ca nguoi|tren nguoi)\b/;
    var offAllCtx = offAllVerbRx.test(n) || noClothes || /\btren nguoi chi con\b/.test(n) || /\b(het|sach|tat ca|toan bo) (do|quan ao|trang phuc)\b/.test(n);
    var prevented = isPreventedOff(low, n);
    var keepStrong =
      /\bchi (giu|de|chua|con|mac|mang|deo|doi|muon|can|lay|chua lai|de lai|giu lai)\b/.test(n) ||
      /\b(giu lai|chua lai|de lai) (moi|duy nhat|rieng|chi|dung|mot)\b/.test(n) ||
      /\b(giu|chua|de) (moi|duy nhat|rieng)\b/.test(n) ||
      /\b(mac|mang|deo|doi|giu|chua|de) (moi|duy nhat|rieng)\b/.test(n) ||
      /\bkhong mac (gi|do gi|quan ao gi|gi ca) (ngoai|ngoai tru|tru)\b/.test(n) ||
      /\btren nguoi chi con\b/.test(n);
    var keepSoft = offAllCtx && /\b(giu|giu lai|giu nguyen|chua|chua lai|de lai|ngoai tru|tru ra|tru)\b/.test(n);
    if (keepStrong || keepSoft || (prevented && offAllCtx)) {
      return { kind: 'keep_only', intent: 'off', raw: raw, normalized: n, targets: targets };
    }
    var onAllCtx = (onVerb && allQ) || /\b(mac lai|mac day du|mac du|mac het|mac tat ca|mac toan bo|reset)\b/.test(n);
    var exInfo = scanComboExcept(n.split(' '));
    if (onAllCtx && exInfo.marker && !exInfo.negRemove) {
      var hasNonOutfit = targets.some(function (t) { return t.type !== 'outfit'; });
      if (hasNonOutfit) {
        return { kind: 'on_except', intent: 'on', raw: raw, normalized: n, targets: targets };
      }
    }
    return null;
  }

  // "mặc bộ đỏ" / "mặc đồ vàng"... khi có dấu: nhận diện bộ theo màu (không nhầm "đồ" với "đỏ").
  function detectColorOutfit(low) {
    if (!hasVietDiacritics(low)) return null;
    if (!/(^|\s)(mặc|mang|đổi|thay|sang|qua|bộ|đồ|màu|diện|chọn)(\s|$)/.test(low)) return null;
    var map = [
      [/(^|\s)đỏ(\s|$)/, 'undead_red'],
      [/(^|\s)vàng(\s|$)/, 'undead_gold'],
      [/(^|\s)trắng(\s|$)/, 'succubus_white'],
      [/(^|\s)đen(\s|$)/, 'succubus_black']
    ];
    for (var i = 0; i < map.length; i++) {
      if (map[i][0].test(low)) return { type: 'outfit', id: map[i][1], alias: 'mau' };
    }
    return null;
  }

  // ───────────────────────── Đồ chơi & Ấn ký: nhận diện lệnh ─────────────────────────
  // Các lệnh này độc lập với trang phục: ấn ký (wombtattoo), dấu mông (buttmark),
  // trứng rung, bôi trơn, dương vật, mức cum, chất lỏng từng bộ phận,
  // tắt hết đồ chơi và cử chỉ chạm/che ngực.

  var EXTRAS_ALL_PARTS = ['face', 'chest', 'spain', 'vagina', 'finger', 'palm', 'armpit', 'knee', 'hipback', 'foot'];
  var EXTRAS_PART_PATTERNS = [
    ['palm', ['long ban tay', 'ban tay', 'palm']],
    ['finger', ['dau ngon tay', 'ngon tay', 'dau tay', 'finger']],
    ['foot', ['long ban chan', 'ban chan', 'cao got', 'got chan', 'foot', 'chan']],
    ['knee', ['dau goi', 'goi', 'knee']],
    ['armpit', ['ho nac', 'nach', 'armpit']],
    ['hipback', ['phia sau mong', 'mong sau', 'sau mong', 'phia sau', 'hip back', 'hipback', 'mong', 'butt']],
    ['vagina', ['vung kin', 'cho kin', 'ben duoi', 'cho do', 'am ho', 'vagina']],
    ['chest', ['tren nguc', 'nguc', 'vu', 'chest']],
    ['spain', ['tren bung', 'bung', 'belly', 'spain']],
    ['face', ['tren mat', 'len mat', 'tran', 'mat', 'face']]
  ];

  function nHas(n, phrases) {
    for (var i = 0; i < phrases.length; i++) {
      if (new RegExp('(^| )' + phrases[i] + '( |$)').test(n)) return true;
    }
    return false;
  }

  function extrasFindSemenParts(n) {
    var found = [];
    for (var i = 0; i < EXTRAS_PART_PATTERNS.length; i++) {
      var key = EXTRAS_PART_PATTERNS[i][0];
      if (found.indexOf(key) >= 0) continue;
      if (nHas(n, EXTRAS_PART_PATTERNS[i][1])) found.push(key);
    }
    return found;
  }

  function parseExtras(raw, low, n) {
    var rawL = cleanRaw(raw);

    // 1) Cử chỉ: chạm ngực / che ngực.
    if (/(^| )(cham|so|bop|bam|touch|squeeze)( vao)? (nguc|vu|chest)( |$)/.test(n)) {
      return { kind: 'gesture', gesture: 'touch', raw: raw };
    }
    var coverRe = /(^| )((che)( lai)?( nguc| nguoi| than)?( di| nao| voi| gium| giup| chua)?|(cover)( lai| nguc| chest)?)( |$)/;
    if (coverRe.test(n) && !/(^| )(bang|mieng|dan|bikini|ao|bua|do|quan|vay|mu|gang|giay)( |$)/.test(n)) {
      return { kind: 'gesture', gesture: 'cover', raw: raw };
    }

    // 2) Ấn ký (wombtattoo): 0 tắt, 1 ấn tim, 2 ấn ký dạng thước/chữ.
    var wombOff = /(^| )(xoa|go|bo|tat|thao|lau|ngung|dung|thoi)( het| sach| tat ca| toan bo| do| cai)?( dau an| an ky| an tim| wombtattoo| womb| seal| ky hieu| hinh an| dong an| mang an)( |$)/.test(n)
      || /^(xoa|go|bo|tat|thao|ngung|dung) an( di| nha| nao| luon| do| tren bung| tren da| giup| voi)?$/.test(n)
      || /(^| )(wombtattoo|womb|womb tattoo|seal)( 0| off| tat| khong)( |$)/.test(n)
      || /(^| )(an ky|an tim|mang an|dau an)( 0| off| tat| khong)( |$)/.test(n)
      || /(^| )(khong|dung|thoi)( an| dong an| mang an| an ky| wombtattoo)( |$)/.test(n);
    var wombOn = nHas(n, ['wombtattoo ?[0-3]?', 'womb ?[0-3]?', 'womb tattoo', 'womb seal', 'heart seal', 'seal',
      'an ky', 'an ki hieu', 'mang an', 'an tim', 'an trai tim', 'an hinh tim', 'dau an', 'dong an',
      'an len bung', 'an vao bung', 'an len da', 'an bung', 'an chu', 'an thuoc', 'an kieu', 'an mark',
      'an len nguoi'])
      || /(^| )(mang|dong|khac|bam)( an| dau an| an ky)( |$)/.test(n);
    if (wombOff) return { kind: 'extras_set', group: 'wombtattoo', value: 0, label: 'tắt ấn ký', raw: raw };
    if (wombOn) {
      var wv = null, wlbl = 'ấn ký';
      if (nHas(n, ['an chu', 'an thuoc', 'an van ban', 'an ky tu', 'an kieu 2', 'wombtattoo ?2', 'womb ?2',
        'kieu 2', 'so 2', 'loai 2', 'thuoc do', 'thuoc ke', 'van ban', 'ruler', 'seal 2'])) {
        wv = 2; wlbl = 'ấn ký dạng thước';
      } else if (nHas(n, ['an tim', 'an trai tim', 'an hinh tim', 'wombtattoo ?1', 'womb ?1', 'kieu 1',
        'so 1', 'loai 1', 'heart', 'trai tim', 'hinh tim', 'seal 1'])) {
        wv = 1; wlbl = 'ấn tim';
      }
      return { kind: 'extras_set', group: 'wombtattoo', value: wv, label: wlbl, raw: raw };
    }

    // 3) Dấu mông (buttmark): 1 bàn tay, 2 vạch đếm, 3 sọc.
    var buttOff = /(^| )(xoa|go|bo|tat|thao|lau|ngung|dung|thoi)( het| sach| tat ca| toan bo| do| cai)?( dau mong| buttmark| dau tren mong| dau ban tay| dau tay| vet mong| vet tay| vach dem| vach| soc mong| soc)( |$)/.test(n)
      || /(^| )buttmark ?[0-3]?( 0| off| tat| khong)( |$)/.test(n)
      || /(^| )dau mong( 0| off| tat| khong| het)( |$)/.test(n)
      || /(^| )(khong|dung|thoi)( danh dau| in dau| ve dau)( mong| buttmark)?( |$)/.test(n);
    var buttOn = nHas(n, ['buttmark ?[0-3]?', 'handprint', 'tally', 'stripes'])
      || (/mong/.test(n) && nHas(n, ['dau', 'in', 'danh dau', 've', 'gach', 'vach', 'soc', 'ban tay', 'handprint', 'buttmark', 'them', 'dong dau']));
    if (buttOff) return { kind: 'extras_set', group: 'buttmark', value: 0, label: 'tắt dấu mông', raw: raw };
    if (buttOn) {
      var bv = null, blbl = 'dấu mông';
      if (nHas(n, ['ban tay', 'dau ban tay', 'in ban tay', 'in dau ban tay', 'handprint', 'buttmark ?1', 'kieu 1', 'so 1', 'loai 1', 'dau tay'])) {
        bv = 1; blbl = 'dấu bàn tay';
      } else if (nHas(n, ['vach', 'vach dem', 'gach', 'gach dem', 'tally', 'buttmark ?2', 'kieu 2', 'so 2', 'loai 2', 'vet gach', 'que tinh', 'gach cheo'])) {
        bv = 2; blbl = 'vạch đếm';
      } else if (nHas(n, ['soc', 'soc ngang', 'stripes', 'striped', 'buttmark ?3', 'kieu 3', 'so 3', 'loai 3', 'van', 'ho vang'])) {
        bv = 3; blbl = 'sọc';
      }
      return { kind: 'extras_set', group: 'buttmark', value: bv, label: blbl, raw: raw };
    }

    // 4) Trứng rung (egg): 1 cơ bản, 2 rung mạnh, 3 điều khiển từ xa.
    var eggOff = /(^| )(tat|lay|thao|rut|bo|ngung|dung|thoi|go)( trung rung| trung| egg| vibrating egg| vibrator)( |$)/.test(n)
      || /(^| )(trung rung|egg|vibrating egg|vibrator)( 0| off| tat| khong)( |$)/.test(n)
      || /(^| )(khong|dung|ngung|thoi|tat)( rung| bat trung| trung rung| egg)( |$)/.test(n);
    var eggOn = nHas(n, ['trung rung', 'vibrating egg', 'vibrator', 'egg ?[0-3]?'])
      || (/trung/.test(n) && nHas(n, ['rung', 'remote', 'dieu khien', 'bat', 'tat', 'lay', 'thao', 'rut', 'manh', 'nhe', 'co ban']))
      || /(^| )(che do|mode|muc) rung( |$)/.test(n);
    if (eggOff) return { kind: 'extras_set', group: 'egg', value: 0, label: 'tắt trứng rung', raw: raw };
    if (eggOn) {
      var ev = null, elbl = 'trứng rung';
      if (nHas(n, ['dieu khien', 'tu xa', 'remote', 'muc 3', 'so 3', 'loai 3', 'kieu 3', 'egg ?3', 'trung rung ?3', 'level 3', 'khien'])) {
        ev = 3; elbl = 'điều khiển';
      } else if (nHas(n, ['manh', 'manh hon', 'manh nhat', 'tang', 'tang len', 'tang muc', 'muc 2', 'so 2', 'loai 2', 'kieu 2', 'egg ?2', 'trung rung ?2', 'level 2', 'max', 'toi da', 'cuc manh'])) {
        ev = 2; elbl = 'rung mạnh';
      } else if (nHas(n, ['co ban', 'basic', 'nhe', 'nhe nhat', 'muc 1', 'so 1', 'loai 1', 'kieu 1', 'egg ?1', 'trung rung ?1', 'level 1'])) {
        ev = 1; elbl = 'cơ bản';
      }
      return { kind: 'extras_set', group: 'egg', value: ev, label: elbl, raw: raw };
    }

    // 5) Bôi trơn (rub).
    var rubOff = /(^| )(lau sach|lau|tay|xoa sach|xoa|rua|don sach|don|bo|tat|go|thao|ngung|dung|thoi|sach|het)( boi tron| gel| boi gel| rub| thoa| chat boi tron| dau boi tron| kem boi tron)( |$)/.test(n)
      || /(^| )(boi tron|gel|rub|chat boi tron)( 0| off| tat| khong)( |$)/.test(n)
      || /(^| )(khong|dung|thoi|ngung)( boi tron| boi gel| thoa gel| rub)( |$)/.test(n);
    var rubOn = nHas(n, ['boi tron', 'gel', 'boi gel', 'thoa gel', 'chat boi tron', 'dau boi tron', 'kem boi tron',
      'rub', 'lubricant', 'boi am', 'thoa kem', 'thoa lot'])
      || /(^| )thoa( len| vao| deu| nguoi| ca nguoi)?( |$)/.test(n);
    if (rubOff) return { kind: 'extras_set', group: 'rub', value: 0, label: 'tắt bôi trơn', raw: raw };
    if (rubOn) return { kind: 'extras_set', group: 'rub', value: 1, label: 'bôi trơn', raw: raw };

    // 6) Dương vật (penis).
    var penisOff = /(^| )(go|thao|cat|bo|tat|rut|thu|lay|bien mat|mat|khong)( duong vat| penis| cau nho| trym| cua quy)( |$)/.test(n)
      || /(^| )(duong vat|penis|trym|cau nho|cua quy)( 0| off| tat| khong| mat| het)( |$)/.test(n)
      || /(^| )(rut|thu|go|cat)( lai| no lai)( duong vat| penis)?( |$)/.test(n);
    var penisOn = nHas(n, ['duong vat', 'penis', 'cau nho', 'trym', 'cua quy', 'moc them', 'gan them'])
      || /(^| )(moc|gan|deo)( them)?( cai do| thu do)( |$)/.test(n);
    if (penisOff) return { kind: 'extras_set', group: 'penis', value: 0, label: 'tắt dương vật', raw: raw };
    if (penisOn) return { kind: 'extras_set', group: 'penis', value: 1, label: 'dương vật', raw: raw };

    // 9) Chất lỏng theo bộ phận (semen / cum bôi lên người).
    var parts = extrasFindSemenParts(n);
    var hasLiquidWord = nHas(n, ['semen', 'tinh dich', 'tinh trung', 'chat long', 'cum']);
    var onStrong = /(^| )(boi|thoa|dan|ban|phun|rai|phu|xit|dinh|tra)( |$)/.test(n);
    var offStrong = /(^| )(lau|xoa|rua|don)( |$)/.test(n) || (/tẩy/.test(rawL) && /(^| )tay( |$)/.test(n));
    var onGeneral = onStrong || nHas(n, ['len nguoi', 'ca nguoi', 'khap nguoi', 'tren nguoi']);
    var offGeneral = offStrong || /(^| )(sach|het|bo|thao|lay|go)( |$)/.test(n);
    var genericBody = nHas(n, ['nguoi', 'ca nguoi', 'khap nguoi', 'toan bo', 'tat ca', 'moi thu', 'het', 'sach']);
    if (!hasLiquidWord && genericBody && (onStrong && nHas(n, ['nguoi', 'ca nguoi', 'khap nguoi', 'tren nguoi'])) ) {
      return { kind: 'extras_set', group: 'semen', parts: EXTRAS_ALL_PARTS.slice(), semenOn: true, label: 'chất lỏng khắp người', raw: raw };
    }
    if ((parts.length && (onStrong || offStrong)) || (hasLiquidWord && parts.length && (onGeneral || offGeneral))) {
      var semenOn = offStrong || (hasLiquidWord && offGeneral && !onStrong) ? false : true;
      if (hasLiquidWord && (onStrong || onGeneral) && !offStrong) semenOn = true;
      if (offStrong) semenOn = false;
      var fv;
      if (parts.indexOf('foot') >= 0) {
        if (nHas(n, ['cao got', 'cao got'])) fv = 1;
        else if (nHas(n, ['thuong', 'normal', 'co ban', 'chan tran'])) fv = 0;
      }
      return {
        kind: 'extras_set', group: 'semen', parts: parts, semenOn: semenOn,
        footVariant: fv, label: semenOn ? 'bôi chất lỏng' : 'lau chất lỏng', raw: raw
      };
    }

    // 10) Mức cum (0..10).
    if (/(^| )(cum|muc cum)( |$)/.test(n)) {
      var cm = n.match(/(?:^| )(?:muc cum|cum)(?: (?:la|len|thanh|bang|ve|toi|dat))?(?: muc)? (\d{1,2})(?: ?\/ ?10)?(?: |$)/);
      if (!cm) cm = n.match(/(?:^| )muc(?: (?:la|len|thanh|bang|ve|toi|dat))? (\d{1,2})(?: ?\/ ?10)?(?: |$)/);
      if (!cm) cm = n.match(/(\d{1,2}) ?\/ ?10/);
      if (cm) return { kind: 'extras_set', group: 'cum', value: Math.max(0, Math.min(10, parseInt(cm[1], 10))), raw: raw };
      if (nHas(n, ['toi da', 'max', 'day', 'full', 'kin', 'tran', '10 10'])) {
        return { kind: 'extras_set', group: 'cum', value: 10, raw: raw };
      }
      if (/(^| )(tang|them|nang) cum( |$)/.test(n) || /(^| )cum( len| tang| them| nua| len nao)( |$)/.test(n) || /(^| )tang muc cum( |$)/.test(n)) {
        return { kind: 'extras_set', group: 'cum', value: 'inc', raw: raw };
      }
      if (/(^| )(giam|bot|ha) cum( |$)/.test(n) || /(^| )cum( xuong| giam| bot)( |$)/.test(n) || /(^| )giam muc cum( |$)/.test(n)) {
        return { kind: 'extras_set', group: 'cum', value: 'dec', raw: raw };
      }
      if (/(^| )(xoa|lau|rua|don|tat|het|sach|khong|bo|khong co)( |$)/.test(n)) {
        return { kind: 'extras_set', group: 'cum', value: 0, raw: raw };
      }
      return { kind: 'extras_set', group: 'cum', value: 'inc', raw: raw };
    }

    // 11) Chất lỏng chung (không nêu bộ phận) hoặc lau/bôi cả người.
    if (hasLiquidWord || ((onStrong || offStrong) && genericBody)) {
      var allParts = EXTRAS_ALL_PARTS.slice();
      var allOn;
      if (offStrong || (hasLiquidWord && offGeneral && !onStrong && !onGeneral)) allOn = false;
      else if (onStrong || onGeneral) allOn = true;
      else allOn = hasLiquidWord && !offGeneral;
      if (offStrong || onStrong || allOn !== undefined) {
        if (!hasLiquidWord && (onStrong || offStrong)) {
          // chỉ nhận khi thật sự nói tới cả người / hết / tất cả
          if (!genericBody) return null;
        }
        return {
          kind: 'extras_set', group: 'semen', parts: allParts, semenOn: allOn,
          label: allOn ? 'bôi chất lỏng khắp người' : 'lau chất lỏng', raw: raw
        };
      }
    }

    // 12) Tắt hết đồ chơi / ấn ký / extras.
    var resetNoun = nHas(n, ['do choi', 'extras', 'an ky', 'dong an', 'wombtattoo', 'buttmark', 'do nghi ngo', 'do tinh duc']);
    var resetVerb = /(^| )(tat|tat het|bo|bo het|go|go het|thao|thao het|xoa|xoa het|don|don het|reset|clean|thu hoi)( |$)/.test(n);
    var shortReset = /^(tat|bo|go|xoa|don|thao)( het| sach| tat ca)?( di| nha| nao| luon| ngay| giup| voi| do| cai| het)?$/.test(n);
    if ((resetVerb && resetNoun) || shortReset) {
      return { kind: 'extras_reset', raw: raw };
    }

    return null;
  }

  function parse(text) {
    var raw = String(text == null ? '' : text).trim();
    if (!raw) return null;
    var low = cleanRaw(raw);
    var n = norm(raw);
    var nOff = normOff(raw);
    if (!n) return null;
    if (isNonCommandChat(low, n)) return null;

    // 0a. Lệnh đồ chơi & ấn ký (độc lập với trang phục).
    var extraParsed = null;
    try { extraParsed = parseExtras(raw, low, n); } catch (e) { extraParsed = null; }
    if (extraParsed) return extraParsed;

    // 0. Lệnh kết hợp (giữ lại mỗi X / mặc hết trừ Y).
    var targets = findTargets(n);
    var combo = detectCombo(raw, low, n, targets);
    if (combo) return combo;

    // 1. Các lệnh cởi sạch / khỏa thân ("đừng cởi hết ra" thì không tính).
    if (detectAllOff(low, n, nOff)) {
      if (isPreventedOff(low, n)) return null;
      return { kind: 'alloff', intent: 'off', raw: raw, targets: [] };
    }

    // 2. Quét mục tiêu (bộ / mảnh) trước để tránh nhầm "cởi đồ lót" thành cởi sạch.
    var intent = detectIntent(low, n);
    if (!targets.length) {
      var colorTarget = detectColorOutfit(low);
      if (colorTarget) targets = [colorTarget];
    }

    // 3. Mặc lại tất cả (không có mục tiêu cụ thể).
    if (!targets.length) {
      if (detectReset(nOff)) {
        return { kind: 'reset', intent: 'on', raw: raw, targets: [] };
      }
      return null;
    }

    // 4. Nếu chỉ gọi tên bộ (vd "nude", "bikini tạp đề đi") thì coi như yêu cầu đổi bộ.
    if (!intent.verb) {
      var onlyOutfits = targets.every(function (t) { return t.type === 'outfit'; });
      if (onlyOutfits && isBareOutfitRequest(n, targets)) {
        intent = { off: false, verb: true, bare: true };
      } else {
        return null;
      }
    }

    return {
      kind: intent.off ? 'off' : 'on',
      intent: intent.off ? 'off' : 'on',
      raw: raw,
      normalized: n,
      targets: targets
    };
  }

  // ───────────────────────── Thực thi lệnh ─────────────────────────

  function currentCtx(panel) {
    var st = panel.getState();
    var fam = st.family || 'default';
    return {
      st: st,
      family: fam,
      outfit: st.outfit,
      keys: Object.keys((st.pieces && st.pieces[fam]) || {})
    };
  }

  function resolveSpecialTarget(t, family) {
    var map = DYNAMIC_BY_FAMILY[t.special] || {};
    var piece = map[family] || map['default'] || null;
    return piece ? { type: 'piece', piece: piece, label: t.label || PIECE_LABELS[piece] } : null;
  }

  function doAllOff(panel, detail) {
    var ctx = currentCtx(panel);
    if (ctx.outfit === 'nude') {
      sayCmd('cmd:noop:alloff', [L('Mình đang không mặc gì hết rồi mà... cậu còn muốn cởi gì nữa đây?', 'shy')], {}, detail);
      return { handled: true, action: 'noop', reason: 'already-nude' };
    }
    if (typeof panel.isNudeUnlocked === 'function' && panel.isNudeUnlocked()) {
      var ok = panel.setOutfit('nude');
      if (ok && panel.getState().outfit === 'nude') {
        return { handled: true, action: 'outfit', id: 'nude' };
      }
    }
    // Bộ Nude chưa mở khóa: cởi toàn bộ mảnh đang bật của bộ hiện tại.
    var pcs = (ctx.st.pieces && ctx.st.pieces[ctx.family]) || {};
    var onList = ctx.keys.filter(function (k) { return pcs[k] === true; });
    if (!onList.length) {
      sayCmd('cmd:noop:alloff', [L('Mình đang không mặc gì hết rồi mà... cậu còn muốn cởi gì nữa đây?', 'shy')], {}, detail);
      return { handled: true, action: 'noop', reason: 'nothing-on' };
    }
    var rx = window.sparkleReactions;
    var batch = rx && typeof rx.beginBatch === 'function';
    if (batch) rx.beginBatch();
    try {
      onList.forEach(function (k) {
        try { panel.setPiece(k, false, ctx.family); } catch (e) { /* bỏ qua */ }
      });
    } finally {
      if (batch) rx.endBatch();
    }
    sayCmd('cmd:alloff', REPLY.alloff, {}, { action: 'alloff', pieces: onList });
    return { handled: true, action: 'alloff', pieces: onList };
  }

  function doReset(panel, detail) {
    var ctx = currentCtx(panel);
    if (ctx.outfit === 'nude') {
      var rx = window.sparkleReactions;
      var batch = rx && typeof rx.beginBatch === 'function';
      if (batch) rx.beginBatch();
      try {
        panel.setOutfit('default');
        panel.resetPieces('default');
      } finally {
        if (batch) rx.endBatch();
      }
      sayCmd('cmd:reset', REPLY.reset, {}, { action: 'reset', from: 'nude' });
      return { handled: true, action: 'reset', from: 'nude' };
    }
    if (!ctx.keys.length) {
      sayCmd('cmd:noop:reset', REPLY.noop_outfit, {}, detail);
      return { handled: true, action: 'noop', reason: 'no-pieces' };
    }
    panel.resetPieces(ctx.family);
    return { handled: true, action: 'reset', family: ctx.family };
  }

  function applyOutfitCommand(panel, id, off, detail) {
    var ctx = currentCtx(panel);
    if (off) {
      var lblOff = OUTFIT_LABELS[id] || id;
      if (id === 'nude') {
        // "bỏ nude" -> quay lại bộ Mặc định.
        if (ctx.outfit === 'default') {
          sayCmd('cmd:noop:outfit', REPLY.noop_outfit, { label: OUTFIT_LABELS.default }, detail);
          return { handled: true, action: 'noop' };
        }
        panel.setOutfit('default');
        return { handled: true, action: 'outfit', id: 'default' };
      }
      if (id === 'default') {
        // "cởi bộ Mặc định ra" -> cởi sạch; nếu đang mặc bộ khác thì quay về Mặc định.
        if (ctx.outfit === 'default') return doAllOff(panel, detail);
        return applyOutfitCommand(panel, 'default', false, detail);
      }
      if (ctx.outfit === id) {
        // "cởi bộ X ra" -> bỏ bộ X, quay về bộ Mặc định.
        panel.setOutfit('default');
        return { handled: true, action: 'outfit', id: 'default', from: id };
      }
      sayCmd('cmd:noop:off', REPLY.noop_off, { label: lblOff }, detail);
      return { handled: true, action: 'noop', reason: 'not-wearing-outfit', outfit: id };
    }
    if (ctx.outfit === id) {
      sayCmd('cmd:noop:outfit', REPLY.noop_outfit, { label: OUTFIT_LABELS[id] || id }, detail);
      return { handled: true, action: 'noop', reason: 'same-outfit', outfit: id };
    }
    var ok = panel.setOutfit(id);
    if (!ok) {
      if (id === 'nude') {
        sayCmd('cmd:locked:nude', REPLY.locked_nude, {}, detail);
        return { handled: true, action: 'locked', id: id };
      }
      sayCmd('cmd:unavailable', REPLY.unavailable, { label: OUTFIT_LABELS[id] || id }, detail);
      return { handled: true, action: 'unavailable', id: id };
    }
    if (panel.getState().outfit !== id) {
      sayCmd('cmd:noop:outfit', REPLY.noop_outfit, { label: OUTFIT_LABELS[id] || id }, detail);
      return { handled: true, action: 'noop', reason: 'not-applied', outfit: id };
    }
    return { handled: true, action: 'outfit', id: id };
  }

  function pieceLabel(target) {
    if (target.label) return target.label;
    if (target.type === 'piece' && PIECE_LABELS[target.piece]) return PIECE_LABELS[target.piece];
    return 'món đó';
  }

  function applySinglePieceCommand(panel, target, off, detail) {
    var ctx = currentCtx(panel);
    // Đang ở bộ Nude (không có mảnh nào) mà yêu cầu mặc lại một món -> quay về bộ Mặc định.
    if (ctx.outfit === 'nude') {
      if (off) {
        sayCmd('cmd:noop:off', REPLY.noop_off, { label: pieceLabel(target) }, detail);
        return { handled: true, action: 'noop', reason: 'nude-off' };
      }
      var effFam = 'default';
      var effTarget = target;
      if (target.type === 'special') effTarget = resolveSpecialTarget(target, effFam) || target;
      var pieceId = effTarget.type === 'piece' ? effTarget.piece : null;
      var defPieces = (ctx.st.pieces && ctx.st.pieces.default) || {};
      if (!pieceId || !Object.prototype.hasOwnProperty.call(defPieces, pieceId)) {
        sayCmd('cmd:unavailable', REPLY.unavailable, { label: pieceLabel(target) }, detail);
        return { handled: true, action: 'unavailable' };
      }
      var rx = window.sparkleReactions;
      var batch = rx && typeof rx.beginBatch === 'function';
      if (batch) rx.beginBatch();
      try {
        panel.setOutfit('default');
        if (panel.getState().pieces.default[pieceId] !== true) {
          panel.setPiece(pieceId, true, 'default');
        }
      } finally {
        if (batch) rx.endBatch();
      }
      var label = PIECE_LABELS[pieceId] || pieceLabel(target);
      sayCmd('cmd:piece:on', REPLY.piece_on, { label: label }, { action: 'piece', piece: pieceId, on: true, from: 'nude' });
      return { handled: true, action: 'piece', piece: pieceId, on: true, from: 'nude' };
    }
    var fam = ctx.family;
    var resolved = target;
    if (target.type === 'special') {
      resolved = resolveSpecialTarget(target, fam);
      if (!resolved) {
        sayCmd('cmd:unavailable', REPLY.unavailable, { label: pieceLabel(target) }, detail);
        return { handled: true, action: 'unavailable' };
      }
    }
    var pid = resolved.piece;
    var pcs = (ctx.st.pieces && ctx.st.pieces[fam]) || {};
    if (!Object.prototype.hasOwnProperty.call(pcs, pid)) {
      sayCmd('cmd:unavailable', REPLY.unavailable, { label: pieceLabel(target) }, detail);
      return { handled: true, action: 'unavailable', piece: pid };
    }
    var wantOn = !off;
    var curOn = pcs[pid] === true;
    var labelP = PIECE_LABELS[pid] || pieceLabel(target);
    if (curOn === wantOn) {
      if (wantOn) sayCmd('cmd:noop:on', REPLY.noop_on, { label: labelP }, detail);
      else sayCmd('cmd:noop:off', REPLY.noop_off, { label: labelP }, detail);
      return { handled: true, action: 'noop', reason: wantOn ? 'already-on' : 'already-off', piece: pid };
    }
    panel.setPiece(pid, wantOn, fam);
    return { handled: true, action: 'piece', piece: pid, on: wantOn, family: fam };
  }

  // Bối cảnh cho lệnh kết hợp: nếu đang ở bộ Nude (không có mảnh) thì quay về bộ Mặc định.
  function comboBase(panel) {
    var ctx = currentCtx(panel);
    var needDefault = ctx.outfit === 'nude' || ctx.family === 'nude' || !ctx.keys.length;
    var fam = needDefault ? 'default' : ctx.family;
    var pcs = (ctx.st.pieces && ctx.st.pieces[fam]) || {};
    return { ctx: ctx, needDefault: needDefault, family: fam, pcs: pcs };
  }

  // Thu thập danh sách mảnh (id) từ target trong một họ trang phục; trả về cả món không có.
  function collectPieces(targets, fam, pcs) {
    var ids = [], labels = [], unavailable = [], seen = {};
    (targets || []).forEach(function (t) {
      if (t.type === 'outfit') return;
      var res = t.type === 'special' ? resolveSpecialTarget(t, fam) : t;
      if (!res || res.type !== 'piece' || !Object.prototype.hasOwnProperty.call(pcs, res.piece)) {
        unavailable.push(pieceLabel(t));
        return;
      }
      if (seen[res.piece]) return;
      seen[res.piece] = true;
      ids.push(res.piece);
      labels.push(PIECE_LABELS[res.piece] || pieceLabel(t));
    });
    return { ids: ids, labels: labels, unavailable: unavailable };
  }

  // "tháo hết nhưng chỉ giữ mỗi đồ lót" -> tắt hết mọi mảnh trừ món được giữ.
  function doKeepOnly(panel, targets, detail) {
    var nonOutfit = (targets || []).filter(function (t) { return t.type !== 'outfit'; });
    if (!nonOutfit.length) {
      // "tháo hết nhưng giữ bộ phoenix" -> chỉ mặc bộ đó.
      return applyOutfitCommand(panel, targets[targets.length - 1].id, false, detail);
    }
    var base = comboBase(panel);
    var fam = base.family;
    var pcs = base.pcs;
    var picked = collectPieces(nonOutfit, fam, pcs);
    if (!picked.ids.length) {
      sayCmd('cmd:unavailable', REPLY.unavailable, { label: picked.unavailable[0] || 'món đó' }, detail);
      return { handled: true, action: 'unavailable', unavailable: picked.unavailable };
    }
    var keepSet = {};
    picked.ids.forEach(function (id) { keepSet[id] = true; });
    var changes = [];
    Object.keys(pcs).forEach(function (pid) {
      var want = !!keepSet[pid];
      if ((pcs[pid] === true) !== want) changes.push({ piece: pid, on: want });
    });
    if (!changes.length) {
      sayCmd('cmd:noop:keep_only', REPLY.noop_keep_only, { labels: picked.labels.join(', ') }, detail);
      return { handled: true, action: 'noop', reason: 'already-keep-only', kept: picked.ids };
    }
    var rx = window.sparkleReactions;
    var batch = rx && typeof rx.beginBatch === 'function';
    if (batch) rx.beginBatch();
    try {
      if (base.needDefault) panel.setOutfit('default');
      changes.forEach(function (ch) {
        try { panel.setPiece(ch.piece, ch.on, fam); } catch (e) { /* bỏ qua */ }
      });
    } finally {
      if (batch) rx.endBatch();
    }
    sayCmd('cmd:keep_only', REPLY.keep_only, { labels: picked.labels.join(', ') }, {
      action: 'keep_only', family: fam, kept: picked.ids
    });
    return { handled: true, action: 'keep_only', family: fam, kept: picked.ids, changed: changes };
  }

  // "mặc hết nhưng bỏ giày" -> mặc lại đủ bộ hiện tại rồi tắt các món bị loại trừ.
  function doOnExcept(panel, targets, detail) {
    var base = comboBase(panel);
    var fam = base.family;
    var pcs = base.pcs;
    var picked = collectPieces(targets, fam, pcs);
    var rx = window.sparkleReactions;
    var batch = rx && typeof rx.beginBatch === 'function';
    if (!picked.ids.length) {
      if (batch) rx.beginBatch();
      try {
        if (base.needDefault) panel.setOutfit('default');
        panel.resetPieces(fam);
      } finally {
        if (batch) rx.endBatch();
      }
      sayCmd('cmd:unavailable', REPLY.unavailable, { label: picked.unavailable[0] || 'món đó' }, detail);
      return { handled: true, action: 'on_except', family: fam, excluded: [], unavailable: picked.unavailable };
    }
    if (batch) rx.beginBatch();
    try {
      if (base.needDefault) panel.setOutfit('default');
      panel.resetPieces(fam);
      picked.ids.forEach(function (pid) {
        try { panel.setPiece(pid, false, fam); } catch (e) { /* bỏ qua */ }
      });
    } finally {
      if (batch) rx.endBatch();
    }
    sayCmd('cmd:on_except', REPLY.on_except, { labels: picked.labels.join(', ') }, {
      action: 'on_except', family: fam, excluded: picked.ids
    });
    return { handled: true, action: 'on_except', family: fam, excluded: picked.ids };
  }

  // Xây danh sách thao tác cụ thể từ target + trạng thái hiện tại.
  function buildOps(panel, targets, off) {
    var ctx = currentCtx(panel);
    var baseFam = ctx.family || 'default';
    var ops = [];
    var unavailable = [];
    targets.forEach(function (t) {
      if (t.type === 'outfit') {
        ops.push({ type: 'outfit', id: t.id, off: off && t.id !== 'nude' });
        return;
      }
      var fam = baseFam;
      // Nếu trong cùng câu vừa đổi bộ thì mảnh sẽ thuộc bộ mới; xử lý đơn giản theo bộ hiện tại
      // (trừ trường hợp nude -> default đã xử lý riêng).
      var resolved = t;
      if (t.type === 'special') resolved = resolveSpecialTarget(t, fam);
      if (!resolved || resolved.type !== 'piece') {
        unavailable.push({ label: pieceLabel(t) });
        return;
      }
      var pcs = (ctx.st.pieces && ctx.st.pieces[fam]) || {};
      if (!Object.prototype.hasOwnProperty.call(pcs, resolved.piece)) {
        unavailable.push({ label: pieceLabel(t) });
        return;
      }
      ops.push({
        type: 'piece', piece: resolved.piece, family: fam, on: !off,
        current: pcs[resolved.piece] === true, label: PIECE_LABELS[resolved.piece] || pieceLabel(t)
      });
    });
    return { ctx: ctx, ops: ops, unavailable: unavailable };
  }

  // ───────────────────────── Thực thi lệnh đồ chơi & ấn ký ─────────────────────────

  function doGesture(parsed, panel) {
    var g = parsed.gesture === 'cover' ? 'cover' : 'touch';
    if (panel && typeof panel.triggerCoverGesture === 'function') {
      try { panel.triggerCoverGesture({ delayMs: 0, mode: 'chest' }); } catch (e) { /* bỏ qua */ }
    }
    var pool = g === 'touch' ? REPLY.gesture_touch : REPLY.gesture_cover;
    sayCmd('cmd:gesture:' + g, pool, {}, { action: 'gesture', gesture: g, coverGesture: true });
    return { handled: true, action: 'gesture', gesture: g };
  }

  function doExtrasReset(parsed, panel) {
    if (!panel || typeof panel.getExtras !== 'function' || typeof panel.resetExtras !== 'function') {
      return { handled: false };
    }
    var cur = panel.getExtras() || {};
    var any = !!(Number(cur.wombtattoo) || Number(cur.buttmark) ||
      Number(cur.egg) || Number(cur.rub) || Number(cur.penis) || Number(cur.cum));
    var sem = cur.semen || {};
    for (var i = 0; i < EXTRAS_ALL_PARTS.length; i++) {
      if (sem[EXTRAS_ALL_PARTS[i]]) any = true;
    }
    if (sem.footVariant) any = true;
    if (!any) {
      sayCmd('cmd:extras:noop', REPLY.extras_noop, {}, { action: 'extras_reset', noop: true });
      return { handled: true, action: 'noop', reason: 'extras-empty' };
    }
    // resetExtras() tự phát sự kiện 'extras' (detail.group='reset') để phản ứng nói câu riêng.
    panel.resetExtras();
    return { handled: true, action: 'extras_reset' };
  }

  function doExtrasSet(parsed, panel) {
    if (!panel || typeof panel.getExtras !== 'function' || typeof panel.setExtras !== 'function') {
      return { handled: false };
    }
    var group = parsed.group;
    var cur = panel.getExtras() || {};

    if (group === 'semen') {
      var curSem = cur.semen || {};
      var parts = (parsed.parts && parsed.parts.length) ? parsed.parts : EXTRAS_ALL_PARTS.slice();
      var patchS = { semen: {} };
      var anyDiff = false;
      for (var i = 0; i < parts.length; i++) {
        var k = parts[i];
        if (parsed.semenOn) {
          if (!curSem[k]) anyDiff = true;
          patchS.semen[k] = true;
        } else {
          if (curSem[k]) anyDiff = true;
          patchS.semen[k] = false;
        }
      }
      if (parsed.footVariant !== undefined) {
        if ((Number(curSem.footVariant) ? 1 : 0) !== parsed.footVariant) anyDiff = true;
        patchS.semen.footVariant = parsed.footVariant;
      } else if (!parsed.semenOn && parts.indexOf('foot') >= 0 && Number(curSem.footVariant)) {
        // Lau sạch bàn chân thì trả biến thể chân về mặc định.
        patchS.semen.footVariant = 0;
        anyDiff = true;
      }
      var detPart = (parsed.parts && parsed.parts.length === 1) ? parsed.parts[0] : undefined;
      panel.setExtras(patchS, {
        detail: {
          group: 'semen', part: detPart, parts: parts, value: parsed.semenOn,
          label: parsed.label || '', noop: !anyDiff
        },
        forceEmit: !anyDiff
      });
      return { handled: true, action: 'extras', group: 'semen', parts: parts, on: parsed.semenOn, noop: !anyDiff };
    }

    if (group === 'cum') {
      var val = parsed.value;
      if (val === 'inc') val = Math.min(10, (Number(cur.cum) || 0) + 2);
      else if (val === 'dec') val = Math.max(0, (Number(cur.cum) || 0) - 2);
      val = Math.max(0, Math.min(10, Number(val) || 0));
      var noopC = val === (Number(cur.cum) || 0);
      panel.setExtras({ cum: val }, {
        detail: { group: 'cum', value: val, label: 'mức ' + val, noop: noopC },
        forceEmit: noopC
      });
      return { handled: true, action: 'extras', group: 'cum', value: val, noop: noopC };
    }

    // Nhóm chọn mức (wombtattoo / buttmark / egg) hoặc bật-tắt (rub / penis).
    var hi = 1;
    if (group === 'wombtattoo') hi = 2;
    else if (group === 'buttmark' || group === 'egg') hi = 3;
    var curVal = Number(cur[group]) || 0;
    var value = parsed.value;
    if (value === null || value === undefined || value === 'cycle') {
      if (hi > 1) value = curVal === 0 ? 1 : (curVal >= hi ? 1 : curVal + 1);
      else value = curVal ? 0 : 1;
    }
    value = Math.max(0, Math.min(hi, Number(value) || 0));
    var noop = value === curVal;
    var patch = {};
    patch[group] = value;
    panel.setExtras(patch, {
      detail: { group: group, value: value, label: parsed.label || '', noop: noop },
      forceEmit: noop
    });
    return { handled: true, action: 'extras', group: group, value: value, noop: noop };
  }

  function execute(parsed, panel) {
    var detail = { command: parsed.kind, raw: parsed.raw };
    if (parsed.kind === 'gesture') {
      return doGesture(parsed, panel);
    }
    if (parsed.kind === 'extras_reset') {
      return doExtrasReset(parsed, panel);
    }
    if (parsed.kind === 'extras_set') {
      return doExtrasSet(parsed, panel);
    }
    if (parsed.kind === 'alloff') {
      var rAll = doAllOff(panel, detail);
      return rAll;
    }
    if (parsed.kind === 'reset') {
      return doReset(panel, detail);
    }
    if (parsed.kind === 'keep_only') {
      return doKeepOnly(panel, parsed.targets, detail);
    }
    if (parsed.kind === 'on_except') {
      return doOnExcept(panel, parsed.targets, detail);
    }
    var targets = parsed.targets || [];
    if (!targets.length) return { handled: false };

    // Trường hợp chỉ có 1 mục tiêu: đi đường phản ứng tự động để dùng câu riêng của bộ/mảnh.
    if (targets.length === 1) {
      var t0 = targets[0];
      if (t0.type === 'outfit') {
        return applyOutfitCommand(panel, t0.id, parsed.intent === 'off', detail);
      }
      return applySinglePieceCommand(panel, t0, parsed.intent === 'off', detail);
    }

    // Nhiều mục tiêu (vd "cởi áo và quần lót", "cởi dây đùi" gồm 2 món).
    var built = buildOps(panel, targets, parsed.intent === 'off');
    var ops = built.ops;
    var unavailable = built.unavailable;
    if (!ops.length) {
      sayCmd('cmd:unavailable', REPLY.unavailable, { label: unavailable.length ? unavailable[0].label : 'món đó' }, detail);
      return { handled: true, action: 'unavailable', unavailable: unavailable };
    }
    // Lọc bỏ thao tác không thực sự thay đổi trạng thái.
    var st = built.ctx.st;
    var changing = [];
    var skippedUnavailable = unavailable.slice();
    ops.forEach(function (op) {
      if (op.type === 'outfit') {
        if (op.off) {
          changing.push(op);
        } else if (st.outfit !== op.id) {
          if (op.id === 'nude' && !(typeof panel.isNudeUnlocked === 'function' && panel.isNudeUnlocked())) {
            skippedUnavailable.push({ label: OUTFIT_LABELS.nude });
          } else {
            changing.push(op);
          }
        }
      } else {
        if (op.current !== op.on) changing.push(op);
      }
    });
    if (!changing.length) {
      // Tất cả đã ở trạng thái mong muốn.
      if (unavailable.length && !ops.some(function (op) { return op.type === 'piece' && Object.prototype.hasOwnProperty.call((st.pieces && st.pieces[op.family]) || {}, op.piece); })) {
        sayCmd('cmd:unavailable', REPLY.unavailable, { label: unavailable[0].label }, detail);
        return { handled: true, action: 'unavailable' };
      }
      var anyOff = parsed.intent === 'off';
      var noopLabels = ops.map(function (op) {
        return op.type === 'outfit' ? (OUTFIT_LABELS[op.id] || op.id) : (op.label || 'món đó');
      }).join(', ');
      if (anyOff) sayCmd('cmd:noop:off', REPLY.noop_off, { label: noopLabels }, detail);
      else sayCmd('cmd:noop:on', REPLY.noop_on, { label: noopLabels }, detail);
      return { handled: true, action: 'noop', reason: 'multi-already' };
    }
    if (changing.length === 1) {
      // Chỉ còn 1 thay đổi thực sự -> đi đường phản ứng tự động.
      var only = changing[0];
      if (only.type === 'outfit') {
        return applyOutfitCommand(panel, only.id, only.off === true, detail);
      }
      var fakeTarget = { type: 'piece', piece: only.piece };
      return applySinglePieceCommand(panel, fakeTarget, !only.on, detail);
    }
    // Nhiều thay đổi thật sự: gộp thành một phản ứng duy nhất.
    var rx = window.sparkleReactions;
    var batch = rx && typeof rx.beginBatch === 'function';
    var applied = [];
    var labels = [];
    if (batch) rx.beginBatch();
    try {
      changing.forEach(function (op) {
        if (op.type === 'outfit') {
          if (op.off) {
            // Cởi bỏ bộ đang mặc trong chuỗi nhiều thao tác: bỏ qua, các món đã được xử lý riêng.
            return;
          }
          var ok = panel.setOutfit(op.id);
          if (ok) {
            applied.push(op);
            labels.push(OUTFIT_LABELS[op.id] || op.id);
          }
        } else {
          panel.setPiece(op.piece, op.on, op.family);
          applied.push(op);
          labels.push(op.label || PIECE_LABELS[op.piece] || 'món đó');
        }
      });
    } finally {
      if (batch) rx.endBatch();
    }
    var allOn = applied.length > 0 && applied.every(function (op) { return op.type === 'outfit' || op.on; });
    var allOff = applied.length > 0 && applied.every(function (op) { return op.type !== 'outfit' && !op.on; });
    var poolKey = allOff ? 'cmd:off_multi' : (allOn ? 'cmd:on_multi' : 'cmd:mixed');
    var pool = allOff ? REPLY.off_multi : (allOn ? REPLY.on_multi : REPLY.mixed);
    sayCmd(poolKey, pool, { labels: labels.join(', ') || 'mấy món đó' }, {
      action: 'multi', items: applied.map(function (op) {
        return op.type === 'outfit' ? ('outfit:' + op.id) : ('piece:' + op.piece + ':' + (op.on ? 'on' : 'off'));
      })
    });
    return {
      handled: true, action: 'multi',
      items: applied.map(function (op) {
        return op.type === 'outfit' ? { type: 'outfit', id: op.id } : { type: 'piece', piece: op.piece, on: op.on, family: op.family };
      })
    };
  }

  // ───────────────────────── Lệnh ghép nhiều vế (tuần tự) ─────────────────────────
  // Tách tại các từ nối chỉ thứ tự: "rồi", "xong", "sau đó", "tiếp theo"...
  // KHÔNG tách tại dấu phẩy / "và" vì đó là danh sách món trong cùng một vế
  // (vd "cởi váy, áo và thắt lưng" phải cởi cả ba trong một lệnh).
  var SEQ_WORD_CONNECTORS = { roi: 1, rui: 1, xong: 1 };
  var SEQ_PAIR_CONNECTORS = {
    'sau do': 1, 'sau day': 1, 'sau nua': 1,
    'tiep theo': 1, 'tiep do': 1, 'tiep den': 1,
    'ke do': 1, 'ke tiep': 1, 'ke den': 1
  };

  function splitClauses(raw) {
    var toks = cleanRaw(raw).split(' ').filter(Boolean);
    if (toks.length < 2) return [raw];
    var words = toks.map(function (w) { return norm(w); });
    var clauses = [];
    var cur = [];
    var found = false;
    for (var i = 0; i < toks.length; i++) {
      var w = words[i];
      var w2 = (i + 1 < toks.length) ? (w + ' ' + words[i + 1]) : '';
      if (SEQ_WORD_CONNECTORS[w] || SEQ_PAIR_CONNECTORS[w2]) {
        found = true;
        if (cur.length) clauses.push(cur.join(' '));
        cur = [];
        if (SEQ_PAIR_CONNECTORS[w2]) i++;
        continue;
      }
      cur.push(toks[i]);
    }
    if (cur.length) clauses.push(cur.join(' '));
    if (!found) return [raw];
    return clauses;
  }

  // Trả về { kind:'single', raw, clauses:[{text, parsed}] } hoặc
  // { kind:'sequence', raw, clauses:[...] } (>= 2 vế hiểu được), hoặc null.
  function parseSequence(text) {
    var raw = String(text == null ? '' : text).trim();
    if (!raw) return null;
    var parts = splitClauses(raw);
    if (parts.length <= 1) {
      var one = null;
      try { one = parse(raw); } catch (e) { one = null; }
      return one ? { kind: 'single', raw: raw, clauses: [{ text: raw, parsed: one }] } : null;
    }
    var clauses = [];
    for (var i = 0; i < parts.length; i++) {
      var p = null;
      try { p = parse(parts[i]); } catch (e) { p = null; }
      if (p) clauses.push({ text: parts[i], parsed: p });
    }
    if (!clauses.length) {
      // Có thể cả câu mới hiểu được (từ nối không thực sự chia vế).
      var whole = null;
      try { whole = parse(raw); } catch (e) { whole = null; }
      return whole ? { kind: 'single', raw: raw, clauses: [{ text: raw, parsed: whole }] } : null;
    }
    if (clauses.length === 1) {
      return { kind: 'single', raw: raw, clauses: clauses, partial: true };
    }
    return { kind: 'sequence', raw: raw, clauses: clauses };
  }

  // Thực thi lần lượt từng vế; mỗi vế gọi execute() lại từ đầu nên đọc trạng thái
  // trang phục mới nhất (sau khi vế trước đổi bộ, từ khoá động như "quần lót"/"mũ"
  // sẽ trỏ đúng mảnh của bộ mới).
  function executeSequence(seq, panel) {
    var rx = window.sparkleReactions;
    var batch = rx && typeof rx.beginBatch === 'function';
    if (batch) rx.beginBatch();
    var results = [];
    try {
      for (var i = 0; i < seq.clauses.length; i++) {
        var cl = seq.clauses[i];
        var r = null;
        try {
          r = execute(cl.parsed, panel);
        } catch (e) {
          console.warn('[OutfitCommands] lỗi thực thi vế ' + (i + 1) + ':', e);
          r = { handled: false, error: String(e && e.message ? e.message : e) };
        }
        results.push({ text: cl.text, parsed: cl.parsed, result: r });
      }
    } finally {
      if (batch) rx.endBatch();
    }
    var handled = results.some(function (x) { return !!(x.result && x.result.handled); });
    return { handled: handled, action: 'sequence', count: results.length, results: results };
  }

  var lastCommand = null;

  function tryHandle(text) {
    var panel = window.SparxieOutfitPanel;
    if (!panel || typeof panel.getProfile !== 'function' || typeof panel.getState !== 'function') return false;
    if (panel.getProfile() !== 'sparkle') return false;
    var seq = null;
    try { seq = parseSequence(text); } catch (e) { seq = null; }
    if (!seq) return false;
    var parsed = seq.kind === 'sequence'
      ? { kind: 'sequence', raw: seq.raw, clauses: seq.clauses.map(function (c) { return c.parsed; }) }
      : seq.clauses[0].parsed;
    var result = null;
    try {
      result = seq.kind === 'sequence' ? executeSequence(seq, panel) : execute(parsed, panel);
    } catch (e) {
      console.warn('[OutfitCommands] lỗi thực thi lệnh:', e);
      return false;
    }
    lastCommand = { text: String(text || ''), parsed: parsed, result: result, at: Date.now() };
    return !!(result && result.handled);
  }

  function isCommand(text) {
    var panel = window.SparxieOutfitPanel;
    if (panel && typeof panel.getProfile === 'function' && panel.getProfile() !== 'sparkle') return false;
    try {
      var seq = parseSequence(text);
      if (seq && seq.clauses.length && seq.clauses.some(function (c) { return c.parsed; })) return true;
      return !!parse(text);
    } catch (e) { return false; }
  }

  window.sparkleOutfitCommands = {
    parse: parse,
    parseSequence: parseSequence,
    isCommand: isCommand,
    tryHandle: tryHandle,
    getLastCommand: function () { return lastCommand; },
    parseExtras: function (text) {
      var raw = String(text == null ? '' : text).trim();
      if (!raw) return null;
      var n = norm(raw);
      if (!n) return null;
      try { return parseExtras(raw, cleanRaw(raw), n); } catch (e) { return null; }
    },
    getAliases: function () {
      return {
        outfits: JSON.parse(JSON.stringify(OUTFIT_ALIASES)),
        pieces: PIECE_LABELS,
        dynamic: DYNAMIC_BY_FAMILY
      };
    }
  };
})();

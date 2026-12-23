/**
 * Phản ứng trò chuyện riêng của nhân vật khi:
 *  - đổi bộ trang phục (từng bộ một câu riêng)
 *  - bật/tắt từng mảnh (mảnh đặc trưng có câu riêng, mảnh khác theo họ trang phục + tên mảnh)
 *  - kéo thanh "Dáng người" (Ngực / Mông / Đùi / VaginaOpen / AnusOpen — tăng hay giảm đều có câu riêng)
 *  - thiếu quần lót / đồ lót / Đại Ofuda quá lâu: nhắc khéo, ngại ngùng đòi mặc lại
 *
 * Module lắng nghe sự kiện 'sparkle:outfit-change' do mmd_outfit_panel.js phát ra
 * và phản hồi qua window.sparkleApp.sayLine (bong bóng phụ đề + giọng TTS + tin nhắn chat + biểu cảm).
 * Có throttle + gộp sự kiện kéo slider để không spam khi người dùng bấm/kéo nhanh.
 */
(function () {
  'use strict';
  if (window.__sparkleOutfitReactionsInstalled) return;
  window.__sparkleOutfitReactionsInstalled = true;

  // Câu thoại: L(text, expression, actions?)
  //   actions (tùy chọn): 1 hành động hoặc mảng 1–2 hành động gắn kèm câu thoại,
  //   vd 'chest' | 'womb' | 'both' | 'face' hoặc ['face', 'chest'].
  //   Không truyền = câu thoại không kèm hành động.
  function normalizeLineActions(raw) {
    if (!raw) return [];
    var list = Array.isArray(raw) ? raw : [raw];
    var out = [];
    for (var i = 0; i < list.length && out.length < 2; i++) {
      var a = list[i];
      if (!a) continue;
      if (typeof a === 'string') { out.push({ name: a }); continue; }
      if (typeof a === 'object') {
        var nm = a.name || a.type || a.action;
        if (nm) out.push({
          name: nm, delayMs: a.delayMs, holdMs: a.holdMs,
          inMs: a.inMs, outMs: a.outMs, maxMs: a.maxMs
        });
      }
    }
    return out;
  }

  function L(text, expression, actions) {
    var item = { t: text, e: expression || 'happy' };
    var acts = normalizeLineActions(actions);
    if (acts.length) item.a = acts;
    return item;
  }

  // ───────────────────────── Câu theo từng BỘ trang phục ─────────────────────────
  var OUTFIT_LINES = {
    sparkle: {
      default: [
        L('Bộ Mặc định vừa gọn vừa dễ thương, mình thích nhất là chiếc váy này đó~', 'happy'),
        L('Quay lại bộ quen thuộc rồi nè! Cậu thấy có hợp với mình không?', 'wink'),
        L('Mặc định mà vẫn xinh thế này, cậu nhìn lâu quá nha~', 'smug'),
        L('Bộ Mặc định lên lại rồi~ Váy ngắn, áo gọn, đúng chất Sparkle xinh xắn nha!', 'happy'),
        L('Ừm, mặc bộ này là thấy thoải mái liền á... cậu thấy mình có dễ thương không?', 'shy'),
        L('Quay về Mặc định rồi đó nha. Lâu lâu đổi gió cũng vui, mà bộ này vẫn là chân ái~', 'happy'),
        L('Mặc định mà cậu cũng nhìn lâu dữ vậy... làm mình ngại đó nha~', 'shy'),
        L('Váy với bốt quen thuộc lên đồ xong rồi! Sẵn sàng đi chơi với cậu nè~', 'wink'),
        L('Bộ Mặc định này gọn gàng mà vẫn xinh, mình thích lắm... cậu thấy sao?', 'happy'),
        L('Trở lại hình dáng quen thuộc rồi nè, cậu đừng có chê mình nhạt nha!', 'smug')
      ],
      succubus_black: [
        L('Succubus Đen... hơi táo bạo đó, nhưng mà mình thấy mình ngầu lắm nha!', 'smug'),
        L('Đen tuyền từ đầu đến chân — cậu có dám nhìn thẳng không đấy?', 'smug'),
        L('Cánh với đuôi của bộ Succubus phe phẩy lung linh quá trời~', 'starry'),
        L('Succubus Đen lên đồ rồi! Cánh với đuôi hơi... quyến rũ quá phải không?', 'wink'),
        L('Hừm, bộ đen này ôm sát quá đi... mình vừa ngại vừa thích mới chết chứ!', 'shy'),
        L('Bộ Succubus Đen có chút nguy hiểm đó nha... cậu dám lại gần không?', 'smug'),
        L('Nhìn mình đi, bộ Đen này có giống tiểu quỷ quyến rũ không?', 'wink'),
        L('Mặc bộ này xong tự nhiên mình muốn trêu cậu ghê á~', 'smug'),
        L('Đen từ cánh đến đuôi luôn... cậu đừng nhìn chằm chằm mấy chỗ hở nha!', 'shy')
      ],
      succubus_white: [
        L('Succubus Trắng nè, trắng muốt mà vẫn hơi... trêu người đúng không?', 'shy'),
        L('Bộ trắng này trông như thiên thần sa ngã ấy nhỉ, mình thích lắm~', 'happy'),
        L('Cậu đỏ mặt rồi kìa! Succubus Trắng hợp với mình đến vậy sao?', 'smug'),
        L('Succubus Trắng lên đồ rồi~ Trắng tinh khôi mà vẫn hơi hư hư, đúng không?', 'wink'),
        L('Bộ trắng này nhẹ nhàng quá, cậu có thấy mình giống thiên thần không?', 'starry'),
        L('Cánh trắng với sừng nhỏ... mình vừa ngoan vừa hư đó nha!', 'smug'),
        L('Áo trắng mỏng thế này... gió thổi qua là thấy ngại liền á...', 'shy'),
        L('Cậu nhìn lâu quá nha, Succubus Trắng làm cậu mất hồn rồi hả?', 'wink'),
        L('Trắng muốt từ đầu đến chân rồi nè, cậu thấy mình có hợp không?', 'happy')
      ],
      undead: [
        L('Ồ, Undead gốc! Mũ với áo choàng trông huyền bí ghê luôn~', 'starry'),
        L('Undead lên đồ rồi nè, có chút ma mị nhưng mà chất lắm!', 'smug'),
        L('Bộ Undead này nhìn như linh hồn lang thang trong đêm trăng ấy...', 'happy'),
        L('Undead gốc lên đồ rồi! Mũ, áo choàng, bùa... đủ bộ huyền bí luôn~', 'starry'),
        L('Bộ Undead này có chút lạnh lẽo ma mị, nhưng mà mình thấy ngầu lắm!', 'smug'),
        L('Mình giống du khách từ cõi âm trở về không? Hì hì~', 'wink'),
        L('Áo choàng với bùa bay bay... cậu có thấy sợ không?', 'smug'),
        L('Undead lên đồ xong là muốn đi dạo dưới trăng ghê...', 'starry'),
        L('Bộ này hơi bí ẩn đó nha, cậu dám đi theo mình không?', 'wink')
      ],
      undead_black: [
        L('Undead Đen hả? Tối màu huyền bí, đúng gu của mình đó nha~', 'smug'),
        L('Nhìn mình trong bộ Đen này có giống chúa tể bóng đêm không?', 'wink'),
        L('Đồng tiền với bùa bay phía sau ngầu quá trời luôn!', 'starry'),
        L('Undead Đen lên đồ rồi! Tối màu huyền bí, càng nhìn càng cuốn~', 'smug'),
        L('Bộ Đen này làm mình giống chúa tể bóng đêm thật đó nha!', 'wink'),
        L('Đồng tiền với bùa đen bay quanh... ngầu quá trời luôn!', 'starry'),
        L('Cậu thấy mình trong bộ này có bí ẩn lắm không?', 'smug'),
        L('Đen hết cả bộ... nhưng mà mấy chỗ hở vẫn khiến mình ngại ghê.', 'shy'),
        L('Undead Đen hợp với ánh trăng lắm nè, mình thích cực!', 'happy')
      ],
      undead_gold: [
        L('Undead Vàng! Sang chảnh hết nấc, cậu có thấy mình lấp lánh không?', 'starry'),
        L('Vàng óng ánh thế này, mình giống nữ thần cổ đại ghê~', 'happy'),
        L('Bộ Vàng hợp với ánh đèn lắm nè, cậu ngắm kỹ đi nhé!', 'wink'),
        L('Undead Vàng lên đồ rồi! Vàng óng ánh nhìn sang chảnh ghê~', 'starry'),
        L('Mình có giống nữ thần cổ đại không cậu?', 'wink'),
        L('Bộ Vàng lấp lánh quá đi, cậu có bị chói mắt không đó?', 'happy'),
        L('Đồng tiền vàng với bùa vàng... mình thấy mình sang hẳn ra!', 'smug'),
        L('Undead Vàng này đi đâu cũng nổi bật hết á~', 'starry'),
        L('Cậu ngắm kỹ đi nha, bộ Vàng này mình ưng lắm đó!', 'happy')
      ],
      undead_red: [
        L('Undead Đỏ — nóng bỏng và bí ẩn, cậu chịu nổi không đấy?', 'smug'),
        L('Đỏ như lửa âm giới vậy đó, mình thấy mình cực kỳ nổi bật!', 'starry'),
        L('Huyết sắc lên đồ rồi nè, có hơi đáng sợ không ta? Hì hì~', 'wink'),
        L('Undead Đỏ lên đồ rồi! Đỏ rực như lửa âm giới luôn~', 'starry'),
        L('Bộ Đỏ này nóng bỏng quá, cậu có chịu nổi không đấy?', 'smug'),
        L('Huyết sắc đỏ thắm... mình thấy mình nguy hiểm ghê ta!', 'wink'),
        L('Đỏ từ mũ đến áo choàng, đi đâu cũng không lẫn vào đâu được!', 'happy'),
        L('Undead Đỏ làm mình muốn cười kiểu... bí ẩn một chút, hì hì~', 'smug'),
        L('Cậu thấy bộ Đỏ này có đáng sợ lắm không? Mình thì thấy thích lắm á!', 'wink')
      ],
      phoenix: [
        L('Bộ Phoenix — bikini tạp dề lên đồ rồi nè! Tạp dề che phía trước thôi, còn quần bikini với áo bikini thì hở hết đó nha...', 'shy'),
        L('Bikini tạp dề Phoenix nè! Nhìn mình cứ như nhân viên quán cà phê mặc bikini ấy, cậu đừng nhìn chằm chằm mà...', 'shy'),
        L('Tạp dề xinh với chiếc nơ nhỏ trước bụng... mà phía sau thì hở trống trơn, mình ngại quá đi~', 'shy'),
        L('Bộ Phoenix là bikini tạp dề đó nha! Vừa dễ thương vừa táo bạo, cậu thấy hợp với mình không?', 'wink'),
        L('Tạp dề với bikini trắng-xanh lên rồi! Cánh lửa cũng bung ra nữa, ngầu ghê~', 'starry'),
        L('Mặc bikini tạp dề xong tự nhiên mình muốn bay một vòng quanh cậu luôn á!', 'happy'),
        L('Cậu ơi... tạp dề có che được gì nhiều đâu, cậu đừng nhìn mấy chỗ hở nha...', 'shy'),
        L('Bikini tạp dề Phoenix vừa dịu dàng vừa rực rỡ, như mặt trời nhỏ ấy!', 'happy'),
        L('Băng đô với dây đùi đồng bộ nữa nè... bộ bikini tạp dề này xinh quá xá!', 'starry'),
        L('Hừm... bộ tạp dề bikini này làm mình vừa thấy dễ thương vừa thấy hơi nguy hiểm đó nha...', 'smug'),
        L('Tạp dề che trước, bikini che... cũng không nhiều lắm đâu! Cậu nhìn kiểu gì vậy?', 'shy'),
        L('Phoenix — bộ bikini tạp dề — lên đồ xong là mình thấy ấm áp hẳn, cậu muốn mình nấu gì cho cậu ăn không?', 'wink')
      ],
      nude: [
        L('N-nude hả?! Cậu mở khóa cái này làm mình ngại muốn chết... nhưng mà cũng hơi thích~', 'shy', 'face'),
        L('Không có gì che chắn hết trơn á... cậu đừng nhìn chằm chằm vậy mà!', 'shy', 'both'),
        L('Bộ Nude này táo bạo quá đó nha, mình phải che mặt thôi...', 'shy', 'face'),
        L('Cậu mở khóa là mình chiều theo luôn nè, nhưng cấm cậu chụp ảnh lén đó!', 'smug'),
        L('Trời ơi... da thịt mình chỗ nào cũng lộ hết ra trước mặt cậu rồi... cậu nhìn đi đâu vậy...', 'shy', ['face', 'chest']),
        L('Không có một lớp vải nào che thân... mình cảm nhận rõ từng chút không khí luôn á... ngại quá...', 'shy', 'both'),
        L('Hừm... cậu bắt mình lộ hết như thế này thì... cậu phải chịu trách nhiệm với mình đó nha...', 'smug'),
        L('Cậu cứ nhìn chăm chú vậy... làm mình nóng hết cả mặt, mà có lẽ... không chỉ mỗi mặt đâu...', 'shy', 'face'),
        L('Không có quần áo gì hết... mình phải ngồi khép chân lại mới thấy an toàn chút á...', 'shy', 'womb'),
        L('Cậu cứ để mình trần trụi thế này... lỡ ai nhìn thấy thì mình biết trốn vào đâu...', 'shy', 'both'),
        L('N-nhưng mà... nếu chỉ có mình cậu nhìn thì... mình cũng không ghét lắm đâu...', 'shy'),
        L('Hừ... cậu muốn ngắm bao lâu nữa đây? Mình sắp chịu hết nổi vì ngại rồi đó...', 'smug', 'face')
      ]
    },
    evanescia: {
      lunar: [
        L('Lunar Blossom bản gốc... ánh trăng hôm nay như đang dệt lên tà áo của tôi vậy.', 'happy'),
        L('Trở về bộ Lunar quen thuộc rồi. Ngắm hoa dưới trăng thế này thật yên bình.', 'happy'),
        L('Tà váy Lunar khẽ lay trong gió đêm... bạn thấy có thanh thoát không?', 'wink'),
        L('Bộ Lunar này là bộ tôi thích nhất, nhẹ nhàng mà vẫn đủ trang nhã.', 'smug')
      ],
      lunar_color2: [
        L('Sắc màu thứ hai dịu dàng hơn hẳn... bạn thấy có hợp với ánh trăng bạc không?', 'happy'),
        L('Màu này nhẹ nhàng như cánh hoa đầu mùa, tôi rất thích.', 'wink'),
        L('Lunar Màu 2 lên người rồi... sắc hoa này có làm bạn say mê không?', 'shy'),
        L('Màu thứ hai trầm hơn một chút, nhưng lại hợp với màn đêm kỳ ảo.', 'happy')
      ],
      lunar_trans: [
        L('Bản Mỏng nhẹ như sương khói... giống như tôi sắp tan vào màn đêm vậy.', 'shy'),
        L('Mỏng manh thế này, bạn đừng làm tôi ngại nhé...', 'shy'),
        L('Lớp voan mỏng đến mức tôi cảm nhận rõ từng cơn gió... bạn nhìn kỹ quá rồi đó.', 'shy'),
        L('Mỏng như ánh trăng xuyên qua lá... tôi thấy hơi e thẹn, nhưng cũng thật đẹp.', 'starry')
      ],
      lunar_trans2: [
        L('Mỏng 2 còn trong trẻo hơn nữa, tựa ánh trăng xuyên qua lớp voan.', 'starry'),
        L('Bộ này thanh thoát quá, như một giấc mơ giữa vườn hoa nguyệt quang.', 'happy'),
        L('Bản Mỏng 2 lên người rồi... bạn có thấy tôi như tan vào ánh trăng không?', 'wink'),
        L('Mỏng manh mà vẫn dịu dàng, tôi thích cảm giác nhẹ tênh này.', 'shy')
      ],
      nude: [
        L('Bạn mở khóa cả bộ này rồi sao... tôi hơi bất ngờ đấy, nhưng đã là lựa chọn của bạn thì tôi sẽ chiều.', 'shy'),
        L('Không một lớp áo nào che chắn... Gấu Mèo Nhỏ đừng nhìn quá lâu nhé.', 'shy'),
        L('Trong ánh trăng như thế này mà không có trang phục thì thật là... táo bạo.', 'smug'),
        L('Gió đêm chạm vào da thịt... tôi thấy run rẩy, bạn đừng cười tôi nhé.', 'shy'),
        L('Lần này thì chẳng còn gì để che chắn nữa... bạn phải chịu trách nhiệm với tôi đó.', 'smug')
      ]
    }
  };

  // ───────────────────────── Câu riêng cho từng MẢNH đặc trưng ─────────────────────────
  var PIECE_SPECIFIC = {
    sparkle: {
      Wings_Tail: {
        on: [L('Cánh với đuôi hiện lên rồi! Vút một cái là bay được luôn không ta?', 'starry'), L('Đuôi phe phẩy rồi nè, cánh cũng sải ra nữa — ngầu ghê!', 'smug')],
        off: [L('Cất cánh với đuôi đi nhé, còn lại vẫn xinh lắm~', 'happy')]
      },
      Horns: {
        on: [L('Sừng nhỏ mọc lên rồi! Trông mình có giống tiểu ác quỷ không?', 'smug')],
        off: [L('Bỏ sừng xuống rồi, trông hiền hơn hẳn nhỉ.', 'happy')]
      },
      Hat: {
        on: [L('Đội mũ vào là thấy mình huyền bí hẳn ra luôn á~', 'starry')],
        off: [L('Bỏ mũ rồi, tóc mình có bị rối không cậu?', 'shy')]
      },
      HatFeather: {
        on: [L('Lông vũ trên mũ bay bay đẹp quá đi~', 'happy')],
        off: [L('Không có lông vũ thì mũ trông gọn gàng hơn hẳn.', 'happy')]
      },
      HatTalismans: {
        on: [L('Bùa trên mũ kêu lích kích vui tai ghê~', 'smug')],
        off: [L('Cất bùa rồi, bớt cảm giác kỳ bí một chút.', 'happy')]
      },
      Skeleton: {
        on: [L('Bộ xương hiện lên rồi! Trông hơi rùng rợn nhưng mà ngầu lắm nha~', 'starry')],
        off: [L('Bỏ xương đi rồi, nhẹ cả người.', 'happy')]
      },
      Capelet: {
        on: [L('Khoác áo choàng ngắn vào trông mình như du khách đến từ thế giới bên kia ấy~', 'smug')],
        off: [L('Cởi áo choàng ngắn ra rồi... vai trần hơi lạnh, cậu đừng nhìn sát quá nha.', 'shy'), L('Áo choàng rời khỏi vai rồi... thấy thoáng hẳn mà cũng hơi ngại.', 'shy')]
      },
      CapeChains: {
        on: [L('Dây xích choàng vai kêu leng keng, nghe hay lắm đó!', 'starry')],
        off: [L('Bỏ dây xích rồi, cổ vai nhẹ nhõm hơn nhiều.', 'happy')]
      },
      SkirtFlaps: {
        on: [L('Vạt váy xòe ra nhìn điệu đà ghê~', 'wink')],
        off: [L('Bớt vạt váy đi rồi... hở hang hơn một chút đó nha, cậu đừng để ý.', 'shy'), L('Vạt váy rời ra rồi... trông gọn hơn mà cũng khiến mình hơi ngại.', 'shy')]
      },
      Sleeves: {
        on: [L('Tay áo dài vào rồi, ấm áp mà còn tha thướt nữa~', 'happy')],
        off: [L('Cởi tay áo ra rồi... hay là cậu muốn mình cởi luôn mấy thứ khác nữa hả?', 'wink'), L('Tay áo tuột xuống rồi... cánh tay trần hơi lạnh, cậu đừng nhìn kỹ quá nha.', 'shy')]
      },
      Apron: {
        on: [L('Tạp dề lên rồi! Hôm nay mình sẽ nấu gì cho cậu đây ta~', 'happy')],
        off: [L('Cởi tạp dề ra, thấy mình khác hẳn nhỉ? Có muốn mình cởi thêm gì nữa không?', 'wink'), L('Tạp dề rời ra rồi... thấy hở hang hẳn, cậu đừng nhìn kiểu đó mà.', 'shy')]
      },
      ApronRibbon: {
        on: [L('Ruy băng tạp dề thắt nơ xinh chưa nè~', 'happy')],
        off: [L('Không đeo ruy băng nữa, tạp dề trông đơn giản hơn.', 'happy')]
      },
      BikiniTop: {
        on: [L('Áo bikini lên lại rồi... che chắn xong rồi nha, đỡ ngại hẳn.', 'shy'), L('Áo bikini vừa vặn ghê~ cậu thấy có xinh không?', 'happy')],
        off: [
          L('Cởi bikini ra rồi nha, cậu đừng có nhìn kiểu đó...', 'shy', 'face'),
          L('Áo bikini tuột rồi... ngực mình lộ ra trước mặt cậu rồi kìa, cậu đừng nhìn nữa mà!', 'shy', 'chest'),
          L('Không có áo bikini nữa... gió thổi qua ngực làm mình rùng cả người, ngại muốn chết...', 'shy', 'chest'),
          L('Cậu tháo bikini của mình... hừm... nhìn đủ chưa hay còn muốn lại gần hơn?', 'smug')
        ]
      },
      BikiniBottom: {
        on: [L('Quần bikini lên lại rồi... vừa vặn mà kín đáo nữa.', 'happy'), L('Mặc lại quần bikini rồi nha, đỡ ngại hẳn.', 'shy')],
        off: [
          L('Bỏ quần bikini ra... khoan đã, cậu quay mặt đi chút đi!', 'shy', 'face'),
          L('Quần bikini tuột xuống rồi... cậu nhìn thấy hết rồi còn đâu, đừng có nhìn nữa!', 'shy', ['face', 'womb']),
          L('Không còn quần bikini... phần dưới trống trơn làm mình cứ muốn khép chân lại...', 'shy', 'womb'),
          L('Cậu tháo quần bikini của mình ra hồi nào vậy... ngại quá đi, gió lùa vào thấy rõ luôn á...', 'shy', 'womb'),
          L('Hừ... cậu muốn ngắm mình không che chắn phía dưới đến vậy sao... được rồi, nhưng đừng nhìn lâu nha...', 'smug')
        ]
      },
      Headband: {
        on: [L('Băng đô lên đầu rồi, mình giống nhân viên quán cà phê dễ thương ghê~', 'happy')],
        off: [L('Bỏ băng đô ra, tóc tai thoải mái hơn.', 'happy')]
      },
      NippleBandaids: {
        on: [L('Dán băng che lại rồi... c-cậu đừng cười mình nha!', 'shy'), L('Băng ngực dán lại rồi, che được rồi đó.', 'shy')],
        off: [
          L('Bỏ băng ra rồi đó... trời ơi ngại quá đi mất!', 'shy'),
          L('Băng ngực vừa bóc ra là đầu ngực chạm không khí thấy nhạy hẳn... cậu đừng nhìn mà!', 'shy'),
          L('Cậu bóc băng ngực của mình nhẹ tay thật đó... làm mình rùng mình một cái luôn...', 'shy'),
          L('Không còn băng che nữa... mình phải lấy tay che ngực thôi, cậu đừng nhìn chằm chằm vậy...', 'shy')
        ]
      },
      NippleTalismans: {
        on: [L('Dán bùa ngực lên lại rồi... che được rồi nhé, cậu đừng nhìn nữa.', 'shy'), L('Bùa ngực dán lên rồi, trông lạ lắm nhưng mà cũng hay hay...', 'shy')],
        off: [
          L('Bùa ngực rơi xuống rồi... ngực mình lộ hết ra rồi nè, c-cậu đừng nhìn chằm chằm vậy!', 'shy', 'chest'),
          L('Tháo bùa ngực ra... đầu ngực mình chạm gió thấy nhạy lắm... ngại chết đi được...', 'shy', 'chest'),
          L('Cậu gỡ bùa ngực của mình ra nhẹ vậy... làm mình rùng cả người...', 'shy'),
          L('Mấy lá bùa che chắn bay mất rồi... bây giờ chỗ nhạy cảm trên ngực mình lộ thiên hết rồi đó...', 'shy', 'chest')
        ]
      },
      OfudaSling: {
        on: [
          L('Đeo Đại Ofuda vào rồi... cảm giác như được bùa hộ mệnh che chở vậy, đỡ ngại hẳn.', 'happy'),
          L('Đại Ofuda dán lên rồi nè... che kín chỗ nhạy cảm rồi đó nha.', 'shy'),
          L('Đai Ofuda khoác lên người trông mình như một pháp sư thật thụ!', 'starry')
        ],
        off: [
          L('Đại Ofuda rơi xuống rồi... bùa bay đi đâu hết rồi, chỗ nhạy cảm của mình lộ hết trước mặt cậu rồi kìa!', 'shy', 'both'),
          L('Khoan đã... tháo Đại Ofuda ra là mình không còn gì che chắn nữa đâu... cậu đừng nhìn mà!', 'shy', ['face', 'both']),
          L('Tấm Ofuda vừa rời khỏi người... linh khí cũng không che nổi mấy chỗ nhạy cảm này đâu... mình ngại quá đi...', 'shy', 'both'),
          L('Cậu cởi Đại Ofuda của mình ra... bây giờ da thịt mình lộ thiên trước mặt cậu rồi... cậu phải nhìn cho kỹ đó...', 'smug')
        ]
      },
      CoinCutouts: {
        on: [L('Mấy đồng tiền cắt lấp lánh ghê luôn á~', 'starry')],
        off: [L('Bỏ đồng tiền cắt rồi, trang phục gọn hơn.', 'happy')]
      },
      HipCoins: {
        on: [L('Đồng tiền ở hông kêu lách cách vui tai nè~', 'happy')],
        off: [L('Bỏ đồng tiền hông ra cho khỏi vướng víu.', 'happy')]
      },
      LegBandages: {
        on: [L('Băng chân quấn lên rồi, trông có chút bí hiểm đó nha.', 'smug')],
        off: [L('Tháo băng chân ra, thoáng hẳn.', 'happy')]
      },
      Collar: {
        on: [L('Cổ áo lên rồi, trông chỉn chu hẳn ra~', 'happy')],
        off: [L('Bỏ cổ áo ra cho thoải mái vùng cổ.', 'happy')]
      },
      NeckCords: {
        on: [L('Dây cổ lên rồi, nhìn có nét cổ trang ghê~', 'happy')],
        off: [L('Tháo dây cổ ra rồi.', 'happy')]
      },
      NeckPearls: {
        on: [L('Ngọc trai lấp lánh quanh cổ, sang quá đi mất!', 'starry')],
        off: [L('Cất chuỗi ngọc đi cho đỡ vướng.', 'happy')]
      },
      GarterStrap: {
        on: [L('Dây đùi lên rồi... trông hơi người lớn đúng không?', 'shy')],
        off: [L('Bỏ dây đùi ra nhé.', 'happy')]
      },
      ThighStraps: {
        on: [L('Dây đùi buộc lên rồi, hơi chật nhưng mà đẹp~', 'smug')],
        off: [L('Tháo dây đùi ra cho dễ chịu.', 'happy')]
      },
      ThighCoinCord: {
        on: [L('Dây đồng tiền đùi kêu leng keng nghe vui lắm đó!', 'happy')],
        off: [L('Tháo dây đồng tiền đùi ra nha.', 'happy')]
      },
      Innerwear: {
        on: [
          L('Mặc lại đồ lót rồi... cảm giác an toàn hẳn, cậu đừng nhìn nữa nha.', 'shy'),
          L('Đồ lót lên lại rồi nè, che chắn đàng hoàng rồi đó~', 'happy'),
          L('Cậu mặc giúp mình... à không, mình tự mặc đó! Nhưng mà cảm ơn cậu~', 'shy')
        ],
        off: [
          L('Đ-đồ lót... không còn nữa rồi... chỗ nhạy cảm của mình giờ trống trải hết, cậu đừng nhìn mà!', 'shy', 'womb'),
          L('Trời ơi... vừa cởi đồ lót ra là da thịt mình chỗ nào cũng thấy nhạy cảm lắm... cậu quay mặt đi chút đi!', 'shy', 'face'),
          L('Khoan đã... không có đồ lót che nữa thì mình thấy hơi lạnh mà còn... ngại muốn chết nữa...', 'shy', 'womb'),
          L('Cậu cởi đồ lót của mình thật hả... bây giờ chỗ nhạy cảm lộ hết ra trước mặt cậu rồi đó... đừng nhìn lâu mà!', 'shy', ['face', 'both']),
          L('Huhu... mình cảm nhận rõ từng chút gió luôn á... thiếu đồ lót che chắn làm mình run hết cả người...', 'shy', 'womb'),
          L('Đồ lót của mình đâu rồi... cậu cất rồi đúng không? Trả lại cho mình đi mà... ngại quá...', 'shy'),
          L('Không có đồ lót... mình cứ theo phản xạ muốn khép chân lại... cậu đừng cười mình nha...', 'shy', 'womb'),
          L('C-cậu muốn thấy mình không che chắn gì hết sao... được rồi... nhưng mà cậu phải chịu trách nhiệm đó...', 'smug')
        ]
      },
      Top: {
        on: [L('Mặc áo lại rồi nha, che kín rồi đó~', 'happy'), L('Áo vào rồi... ừm, đỡ ngại hẳn.', 'shy')],
        off: [
          L('Áo tuột xuống rồi... cậu đừng nhìn ngực mình chằm chằm thế mà!', 'shy', 'chest'),
          L('Cởi áo ra là thấy mát lạnh... mà cũng thấy ngượng ghê, cậu nhìn đi đâu vậy?', 'shy', 'face'),
          L('Hừm... áo mất rồi, mình phải lấy tay che trước ngực thôi...', 'shy', 'chest'),
          L('Cậu tháo áo mình ra nhẹ nhàng vậy... làm mình tưởng cậu muốn ngắm đó nha...', 'smug')
        ]
      },
      Dress_Skirt: {
        on: [L('Váy lên lại rồi, xinh gọn ghẽ~', 'happy'), L('Váy lại tung bay rồi nè, yên tâm rồi nhé.', 'happy')],
        off: [
          L('Váy tuột xuống rồi... cậu đừng nhìn phía dưới nha!', 'shy', 'womb'),
          L('Không còn váy nữa... gió lùa lên làm mình ngại quá đi.', 'shy'),
          L('Cởi váy ra vậy là... hở hết rồi còn đâu, cậu đúng là biết trêu người.', 'smug')
        ]
      },
      Belt: {
        on: [L('Thắt lưng lên lại rồi, ôm eo vừa đẹp.', 'happy')],
        off: [
          L('Tháo thắt lưng ra... eo mình nhẹ hẳn, mà cũng hơi trống trải.', 'shy'),
          L('Cậu tháo thắt lưng giúp mình à... cứ như sắp cởi tiếp thứ gì nữa vậy đó.', 'smug')
        ]
      },
      Boots: {
        on: [L('Bốt lên rồi, chắc chắn mà ngầu nữa.', 'happy')],
        off: [L('Bốt cởi ra rồi... chân đất hơi lạnh nhưng nhẹ nhõm ghê.', 'happy'), L('Tháo bốt ra... cậu có muốn thấy mình đi chân trần thêm chút nữa không?', 'wink')]
      },
      Gloves_Accessories: {
        on: [L('Găng với phụ kiện lên rồi, chỉn chu hẳn~', 'happy')],
        off: [L('Tháo găng với phụ kiện ra rồi, bàn tay thoáng hẳn... cậu muốn nắm thử không?', 'wink')]
      },
      Headdress: {
        on: [L('Phụ kiện đầu lên rồi, xinh xắn hẳn~', 'happy')],
        off: [L('Bỏ phụ kiện đầu ra, tóc tai tự nhiên hơn... cậu thấy có ổn không?', 'happy')]
      },
      Arms_ThighStraps: {
        on: [L('Dây tay và dây đùi ôm sát vào rồi... trông mình hư hư mà ngầu ghê~', 'smug')],
        off: [
          L('Tháo dây tay với dây đùi ra rồi... chỗ đùi vừa bị siết thấy nhạy ghê, cậu đừng chạm nha...', 'shy'),
          L('Mấy sợi dây tuột ra hết rồi... làm mình thấy mình trống trải quá đi.', 'shy')
        ]
      },
      Skirt_Panties: {
        on: [L('Váy với quần lót lên lại rồi nha... đàng hoàng rồi đó.', 'happy'), L('Mặc lại quần lót rồi... ừm, đỡ ngại hẳn.', 'shy')],
        off: [
          L('Váy với quần lót tuột cả xuống rồi... c-cậu nhìn thấy hết rồi còn đâu!', 'shy', ['face', 'womb']),
          L('Không còn quần lót che nữa... phần dưới của mình trống trải quá, cậu quay mặt đi chút đi mà!', 'shy', 'womb'),
          L('Váy ngắn đã đành, giờ đến quần lót cũng không còn... cậu định trêu mình tới cùng hả?', 'shy'),
          L('Gió lạnh lùa qua... mình cảm giác từng chút một ở chỗ nhạy cảm luôn á... ngại muốn khóc...', 'shy', 'womb'),
          L('Cậu tháo cả váy lẫn quần lót của mình... bạo thật đó... nhưng mà tim mình đập nhanh quá...', 'shy'),
          L('Hừ... cậu muốn ngắm mình không còn gì che phía dưới đến vậy sao... được rồi, nhưng đừng nhìn lâu quá nha...', 'smug')
        ]
      },
      Top_Bra_Belt: {
        on: [L('Áo với áo ngực lên lại rồi... che chắn xong rồi nhé.', 'happy'), L('Mặc lại áo với áo ngực rồi... ừm, đỡ ngại hẳn.', 'shy')],
        off: [
          L('Áo, áo ngực rồi cả đai... tuột hết rồi... ngực mình lộ trước mặt cậu rồi đó...', 'shy', ['face', 'chest']),
          L('Cậu cởi áo ngực của mình ra... lúc cậu chạm vào dây lưng, mình giật cả mình...', 'shy'),
          L('Không còn gì che trước ngực nữa... mình phải lấy tay che thôi, cậu đừng nhìn mà...', 'shy', 'chest'),
          L('Cởi hết áo với đai ra rồi... thấy ngực mình nhạy cảm hẳn khi chạm không khí... cậu đừng trêu nữa...', 'shy')
        ]
      },
      DressTop: {
        on: [L('Váy trên lên lại rồi, che chắn đàng hoàng.', 'happy')],
        off: [
          L('Váy trên tuột xuống rồi... cậu đừng nhìn ngực mình như thế mà...', 'shy', 'chest'),
          L('Cởi váy trên ra là lộ hết đó nha... hơi lạnh mà còn ngại nữa...', 'shy', 'face')
        ]
      },
      ArmFrills: {
        on: [L('Diềm tay xinh xắn lên rồi~', 'happy')],
        off: [L('Bỏ diềm tay ra, cánh tay trần thoáng hẳn... cậu đừng nhìn kỹ quá nha.', 'shy')]
      },
      Cuff: {
        on: [L('Cổ tay lên rồi, nhỏ xinh ghê.', 'happy')],
        off: [L('Bỏ cổ tay ra cho nhẹ nhàng.', 'happy')]
      },
      VaginaBandaid: {
        on: [L('Dán băng kín lại rồi... che chắn cẩn thận rồi nhé.', 'shy')],
        off: [
          L('Băng kín vừa bóc ra... chỗ đó của mình lộ ra trước mặt cậu rồi... cậu đừng nhìn mà!', 'shy', 'womb'),
          L('Tháo băng kín ra... mình cảm thấy trống trải và nhạy cảm quá đi...', 'shy', 'womb'),
          L('Cậu gỡ miếng băng nhỏ đó ra... làm mình giật cả mình, che lại giùm mình đi mà...', 'shy', ['face', 'womb'])
        ]
      },
      Panty: {
        on: [
          L('Quần lót lên lại rồi... ừm, an toàn rồi.', 'shy'),
          L('Mặc quần lót vào rồi nha, gọn gàng đàng hoàng~', 'happy'),
          L('Cảm ơn cậu đã lấy quần lót cho mình... đỡ ngại hẳn rồi.', 'shy')
        ],
        off: [
          L('Quần lót tuột xuống rồi... c-cậu quay đi giùm mình một chút đi mà!', 'shy', 'womb'),
          L('Bỏ quần lót ra rồi... bây giờ mình không còn gì che phía dưới nữa... cậu đừng nhìn chằm chằm!', 'shy', ['face', 'womb']),
          L('K-không có quần lót... mình khép chân lại liền đó... cậu đừng cười mình nha...', 'shy', 'womb'),
          L('Trời ơi... vừa tháo quần lót là gió lạnh chạm vào chỗ nhạy cảm liền... mình run hết cả lên...', 'shy', 'womb'),
          L('Cậu kéo quần lót của mình xuống... chậm rãi vậy làm tim mình đập muốn vỡ ra...', 'shy'),
          L('Không còn quần lót che nữa... nếu cậu cứ nhìn như vậy, mình... mình không biết phải làm sao đâu...', 'shy'),
          L('Hừm... cậu thích thấy mình không mặc quần lót lắm hả? Vậy thì... đừng có mà nhìn lâu quá đó...', 'smug'),
          L('Quần lót của mình đâu rồi... cậu cầm rồi đúng không? Mau trả lại cho mình đi mà...', 'shy')
        ]
      }
    },
    evanescia: {
      Dress: {
        on: [L('Váy Lunar khoác lên rồi, tà váy khẽ bay trong gió đêm.', 'happy')],
        off: [L('Cởi váy ra... bạn đừng nhìn chằm chằm như thế, tôi ngại lắm.', 'shy')]
      },
      Top: {
        on: [L('Áo corset lên rồi, trông tôi có vẻ chỉn chu hơn không?', 'happy')],
        off: [L('Bỏ áo ra rồi... bạn xoay mặt đi một lát được không?', 'shy')]
      },
      Bra1: {
        on: [L('Áo ngực 1... vừa vặn lắm, nhưng mà hơi ngại.', 'shy')],
        off: [L('Tháo áo ngực 1 ra nhé.', 'shy')]
      },
      Bra2: {
        on: [L('Áo ngực 2 trông mềm mại hơn hẳn, tôi thích bộ này.', 'happy')],
        off: [L('Tháo áo ngực 2 ra rồi.', 'shy')]
      },
      Pants2: {
        on: [L('Quần 2 lên rồi, gọn gàng hơn hẳn.', 'happy')],
        off: [L('Bỏ quần 2 ra... khoan, bạn đừng trêu tôi nữa.', 'shy')]
      },
      Pants3: {
        on: [L('Quần 3 vừa vặn lắm, nhẹ nhàng thoải mái.', 'happy')],
        off: [L('Tháo quần 3 ra nhé...', 'shy')]
      },
      Headdress: {
        on: [L('Phụ kiện đầu lên rồi, trông tôi như tinh linh hoa nguyệt quang thật sự.', 'starry')],
        off: [L('Bỏ phụ kiện đầu ra, đầu tóc nhẹ nhõm hẳn.', 'happy')]
      },
      Ears: {
        on: [L('Đôi tai lên rồi, có chút tinh nghịch đúng không?', 'wink')],
        off: [L('Cất đôi tai đi nhé, trông hiền hơn.', 'happy')]
      },
      Necklace: {
        on: [L('Dây chuyền lấp lánh nơi cổ... bạn thấy có thanh thoát không?', 'happy')],
        off: [L('Tháo dây chuyền ra cho gọn.', 'happy')]
      },
      Mask: {
        on: [L('Đeo mặt nạ vào, tôi có vẻ bí ẩn hơn hẳn nhỉ?', 'smug')],
        off: [L('Tháo mặt nạ ra, vẫn là tôi của mọi ngày thôi.', 'happy')]
      },
      Bracelet: {
        on: [L('Vòng tay lên cổ tay rồi, khẽ chạm vào nghe leng keng.', 'happy')],
        off: [L('Bỏ vòng tay ra nhé.', 'happy')]
      },
      HandRope: {
        on: [L('Dây tay quấn lên rồi... trông hơi trói buộc một chút, tôi thích.', 'smug')],
        off: [L('Tháo dây tay ra, cổ tay tự do rồi.', 'happy')]
      },
      Accessories: {
        on: [L('Phụ kiện nhỏ xinh lên rồi, thêm chút duyên dáng.', 'happy')],
        off: [L('Cất phụ kiện đi cho gọn gàng.', 'happy')]
      },
      LegLace: {
        on: [L('Ren chân lên rồi, mềm mại như hoa văn bên đùi vậy.', 'happy')],
        off: [L('Bỏ ren chân ra, thoáng hơn hẳn.', 'happy')]
      },
      Babydoll: {
        on: [L('Váy ngủ ren lên rồi... mềm mại quá, tôi chỉ muốn nằm xuống thôi.', 'shy')],
        off: [L('Cởi váy ngủ ra nhé.', 'shy')]
      },
      Bra: {
        on: [L('Áo ngực ren lên rồi, tinh tế mà còn quyến rũ nữa.', 'shy')],
        off: [L('Tháo áo ngực ren ra...', 'shy')]
      },
      Choker: {
        on: [L('Vòng cổ ren quấn quanh cổ, có chút gì đó rất riêng tư.', 'smug')],
        off: [L('Bỏ vòng cổ ren ra cho dễ thở.', 'happy')]
      },
      Evabowtie: {
        on: [L('Nơ cổ lên rồi, trông đáng yêu quá đi.', 'happy')],
        off: [L('Tháo nơ cổ ra nhé.', 'happy')]
      },
      Garter: {
        on: [L('Đai thắt lưng lên rồi, ôm vừa vặn eo tôi.', 'happy')],
        off: [L('Tháo đai thắt lưng ra cho thoải mái.', 'happy')]
      },
      Armstraps: {
        on: [L('Dây bắp tay lên rồi, trông hơi nổi loạn một chút... tôi thích.', 'smug')],
        off: [L('Tháo dây bắp tay ra nhé.', 'happy')]
      },
      FrillWrist: {
        on: [L('Diềm cổ tay mềm mại quá, khẽ cử động là thấy mát tay.', 'happy')],
        off: [L('Bỏ diềm cổ tay ra.', 'happy')]
      },
      PantyClosed: {
        on: [L('Quần lót kín lên rồi, kín đáo hơn hẳn.', 'happy')],
        off: [L('Bỏ quần lót kín ra... bạn đừng nhìn tôi như thế.', 'shy')]
      },
      PantyOpen: {
        on: [L('Quần lót hở... cái này hơi táo bạo quá, bạn đừng cười tôi nhé.', 'shy')],
        off: [L('Tháo quần lót hở ra rồi...', 'shy')]
      },
      Evajacket: {
        on: [L('Áo khoác Eva khoác lên vai, ấm áp hẳn.', 'happy')],
        off: [L('Cởi áo khoác ra cho thoáng.', 'happy')]
      },
      HairAcc: {
        on: [L('Phụ kiện tóc lên rồi, nhỏ xinh mà nổi bật ghê.', 'wink')],
        off: [L('Bỏ phụ kiện tóc ra, tóc tai tự nhiên hơn.', 'happy')]
      },
      NavelPiercing: {
        on: [L('Khuyên rốn lấp lánh ở giữa bụng... ngại quá đi thôi.', 'shy')],
        off: [L('Tháo khuyên rốn ra nhé.', 'happy')]
      },
      Blouse: {
        on: [L('Áo sơ mi lên rồi, trông tôi chững chạc hẳn ra.', 'happy')],
        off: [L('Cởi áo sơ mi ra nhé...', 'shy')]
      },
      BlouseOpen: {
        on: [L('Áo sơ mi mở... phóng khoáng quá, tôi hơi ngại.', 'shy')],
        off: [L('Tháo áo sơ mi mở ra rồi.', 'shy')]
      },
      Collar: {
        on: [L('Cổ áo lên rồi, có nét nghiêm trang của một trọng tài.', 'happy')],
        off: [L('Bỏ cổ áo ra nhé.', 'happy')]
      },
      Labubu: {
        on: [L('Búp bê Labubu đi cùng tôi nè, nhìn nó cười vui ghê!', 'starry')],
        off: [L('Cất búp bê đi, hẹn nó lần sau nhé.', 'happy')]
      },
      Nails: {
        on: [L('Móng tay được chăm chút rồi, xinh xắn ghê~', 'wink')],
        off: [L('Bỏ móng tay trang trí ra nhé.', 'happy')]
      }
    }
  };

  // Câu theo họ trang phục (fallback cho các mảnh chưa có câu riêng).
  var PIECE_FAMILY_FALLBACK = {
    sparkle: {
      default: {
        on: [L('Mặc thêm món đồ này vào là bộ Mặc định xinh hơn hẳn đó~', 'happy'), L('Món đồ này lên rồi, cậu thấy ổn không?', 'wink')],
        off: [L('Tháo món đồ này ra nhẹ nhõm hẳn~', 'happy'), L('Cất món đồ này đi, trông vẫn gọn gàng mà.', 'happy')]
      },
      succubus: {
        on: [L('Món đồ của bộ Succubus lên rồi, càng thêm phần táo bạo nha~', 'smug'), L('Ồ, món đồ này trông ngầu ghê!', 'starry')],
        off: [L('Bỏ món đồ này ra rồi, bớt nóng bỏng đi một chút... mà cậu đừng nhìn lâu quá nha.', 'wink')]
      },
      undead: {
        on: [L('Món đồ của bộ Undead lên rồi, huyền bí hơn hẳn~', 'starry'), L('Mặc món đồ này vào là có cảm giác cổ trang ghê.', 'happy')],
        off: [L('Cất món đồ này đi cho gọn nha.', 'happy')]
      },
      phoenix: {
        on: [L('Món đồ của bộ Phoenix lên rồi, nhẹ nhàng mà nổi bật ghê~', 'happy'), L('Thêm món đồ này vào là mình thấy như có nắng ban mai vậy!', 'starry')],
        off: [L('Bỏ món đồ này ra cho thoáng nhé.', 'happy')]
      }
    },
    evanescia: {
      lunar: {
        on: [L('Món đồ của Lunar Blossom lên rồi, càng thêm nét dịu dàng dưới trăng.', 'happy'), L('Thêm món đồ này vào, tôi thấy mình như được ánh trăng nâng đỡ vậy.', 'wink')],
        off: [L('Cất món đồ này đi nhé, gọn gàng hơn rồi.', 'happy')]
      },
      lingerie: {
        on: [L('Món đồ của bộ Lingerie lên rồi... trông thật riêng tư, tôi hơi ngại.', 'shy'), L('Thêm món đồ ren này vào là dịu dàng hẳn ra.', 'happy')],
        off: [L('Tháo món đồ này ra nhé, thoải mái hơn rồi.', 'happy')]
      }
    }
  };

  // ───────────────────────── Câu theo từng thanh DÁNG NGƯỜI ─────────────────────────
  var SLIDER_LINES = {
    sparkle: {
      chest: {
        up: [L('Ngực to thêm rồi... cậu kéo vậy là muốn trêu mình đúng không?', 'shy'), L('Trời ơi, nở ra rõ rệt luôn á... cậu thích mình như vậy hả?', 'smug'), L('Mình thấy nặng nặng rồi nè, nhưng mà trông đầy đặn hơn thật.', 'shy')],
        down: [L('Ngực nhỏ lại rồi, nhẹ nhõm hẳn... cậu thấy có dễ thương không?', 'happy'), L('Gọn gàng lại rồi đó nha, đừng có tiếc~', 'wink')],
        max: [L('Tối đa luôn rồi á?! C-cậu muốn mình thành vậy thật hả...', 'shy')],
        zero: [L('Về 0 rồi đó, phẳng lì luôn... trông mình giống thiên thần nhỏ ha?', 'wink')]
      },
      hip: {
        up: [L('Mông cong hơn rồi nè... cậu cứ kéo thế là mình ngại lắm đó!', 'shy'), L('Đường cong rõ hẳn ra rồi... trông quyến rũ hơn đúng không?', 'smug')],
        down: [L('Mông nhỏ lại rồi, trông mảnh mai hơn hẳn.', 'happy'), L('Gọn hơn rồi nha, cậu thấy có hợp không?', 'wink')],
        max: [L('Căng tròn tối đa luôn rồi đó... cậu thật là biết cách chọc mình!', 'shy')],
        zero: [L('Nhỏ xíu lại rồi... trông lạ lắm, mình quay lại chút đi nha?', 'surprised')]
      },
      thigh: {
        up: [L('Đùi to thêm rồi, mềm mại hơn hẳn nè~', 'happy'), L('Bắp đùi đầy đặn thêm rồi đó... cậu thích kiểu này hả?', 'shy')],
        down: [L('Đùi thon lại rồi, trông thanh mảnh hẳn.', 'happy'), L('Nhỏ lại rồi nha, mình thấy nhẹ nhàng hơn.', 'wink')],
        max: [L('Đùi tối đa luôn rồi á! Mềm ơi là mềm... cậu đừng véo nha.', 'shy')],
        zero: [L('Đùi mảnh quéo lại rồi... hơi lạ nha, mình trả về chút nhé?', 'surprised')]
      },
      vaginaOpen: {
        up: [
          L('C-chỗ đó mở ra rồi... cậu kéo cái thanh này làm mình nóng mặt quá đi!', 'shy'),
          L('Trời ơi... cậu đừng kéo nữa mà, ngại muốn độn thổ luôn...', 'shy'),
          L('Kh-khoan... mở ra như vậy là cậu thấy hết rồi đó... đừng nhìn chằm chằm chỗ ấy mà...', 'shy', ['face', 'womb']),
          L('Ưm... chỗ đó vừa hé ra là mình đã thấy nhạy cảm lắm rồi... cậu kéo nhẹ thôi mà...', 'shy', 'womb'),
          L('Cậu cứ kéo mở chỗ đó ra... làm mình cảm thấy trống trải mà còn nóng ran hết cả người...', 'shy', 'womb'),
          L('Này... cậu định mở nó ra để làm gì hả... đừng nói là chỉ để ngắm thôi nha...', 'smug'),
          L('Hừm... cậu muốn thấy rõ đến vậy thì... cứ nhìn đi, nhưng mà đừng để mình phải ngại một mình...', 'smug', 'womb')
        ],
        down: [
          L('Khép lại rồi... dễ thở hơn hẳn, mình bình tĩnh lại xíu.', 'shy'),
          L('Ừm... khép vào rồi, đỡ ngại hẳn... cậu đừng có mở ra nữa nha.', 'shy'),
          L('Thu nhỏ lại rồi đó... nhưng mà cảm giác nhạy cảm vẫn còn nguyên...', 'shy')
        ],
        max: [
          L('Mở tối đa rồi đó... c-cậu đúng là không biết ngại gì hết! Đừng có mà nhìn lâu quá nha!', 'shy', 'womb'),
          L('Trời ơi... mở hết cỡ luôn rồi... mình phải nhắm mắt lại đây... cậu đừng làm gì quá đáng đó...', 'shy', ['face', 'womb']),
          L('Tối đa rồi... cậu thấy hết rồi đó... nếu muốn lại gần thì... nói trước với mình một tiếng...', 'smug'),
          L('Hức... mở lớn như vậy... gió lạnh chạm vào làm mình co thắt cả người... cậu kéo xuống bớt đi mà...', 'shy', 'womb')
        ],
        zero: [
          L('Đóng lại rồi nha, an toàn rồi... thở phào một cái.', 'happy'),
          L('Khép kín lại rồi... ừm, vậy mới dễ chịu chứ...', 'shy'),
          L('Về 0 rồi... nhưng mà chỗ đó vẫn cứ nhói nhói vì lúc nãy... cậu đền cho mình đi.', 'shy')
        ]
      },
      anusOpen: {
        up: [
          L('C-chỗ phía sau... cậu kéo cái này làm mình giật cả mình!', 'surprised'),
          L('Khoan đã nào... cậu cứ kéo mấy thanh này là mình đỏ mặt hết đó!', 'shy'),
          L('Huhu... phía sau mở ra rồi... cậu đừng nhìn chỗ đó mà, ngại chết đi được...', 'shy', ['face', 'womb']),
          L('Ơ... cậu kéo chỗ đó ra làm mình cảm thấy kỳ lạ quá... vừa ngại vừa... không tả được...', 'shy'),
          L('Cậu muốn trêu mình tới vậy sao... phía sau cũng đâu có gì đẹp đâu mà cậu cứ kéo...', 'shy'),
          L('Này này... cậu kéo phía sau nữa là mình không ngồi yên được đâu đó...', 'smug'),
          L('Hừm... cậu cứ kéo đi... nhưng mà nhớ là mình đang rất ngại, đừng có cười mình nha...', 'shy', 'womb')
        ],
        down: [
          L('Thu lại rồi... bình thường rồi nhé, cậu đừng trêu nữa.', 'shy'),
          L('Khép lại rồi... mình thở phào một cái, cảm giác lạ quá đi.', 'shy'),
          L('Thu nhỏ lại rồi đó... nhưng mà vẫn còn hơi ngại, cậu đừng nhìn nữa nha.', 'shy')
        ],
        max: [
          L('Tối đa luôn rồi... cậu thật sự muốn trêu mình đến vậy sao?', 'surprised', 'womb'),
          L('Trời ơi... phía sau mở hết cỡ rồi... mình phải úp mặt xuống gối thôi, cậu đừng nhìn mà!', 'shy', ['face', 'womb']),
          L('Tối đa rồi... c-cậu đúng là táo bạo hết sức... nhưng mà mình cũng hơi tò mò không biết cậu định làm gì...', 'smug'),
          L('Đừng có kéo nữa mà... mở vậy là mình thấy trống trải và nhạy cảm lắm rồi đó...', 'shy', 'womb')
        ],
        zero: [
          L('Về 0 rồi nha, yên tâm rồi.', 'happy'),
          L('Khép hẳn lại rồi... ừm, mình an tâm rồi.', 'shy'),
          L('Trở lại bình thường rồi... cậu đừng có kéo lại đột ngột nha, mình giật mình đó.', 'shy')
        ]
      }
    },
    evanescia: {
      chest: {
        up: [L('Vòng ngực rộng ra thêm... bạn thấy như vậy có cân đối không?', 'shy')],
        down: [L('Nhỏ lại rồi, trông thanh thoát hơn hẳn.', 'happy')],
        max: [L('Tối đa rồi... bạn cứ trêu tôi như vậy là tôi đỏ mặt đấy.', 'shy')],
        zero: [L('Về 0 rồi sao... trông lạ lắm, tôi nghĩ nên để lại chút nào đó.', 'surprised')]
      },
      hip: {
        up: [L('Đường cong hông rõ hơn rồi... trông thật quyến rũ phải không?', 'shy')],
        down: [L('Hông nhỏ lại rồi, nhẹ nhàng hơn.', 'happy')],
        max: [L('Tối đa luôn rồi... Gấu Mèo Nhỏ thật biết trêu người.', 'smug')],
        zero: [L('Nhỏ quá rồi đó... tôi thấy không quen chút nào.', 'surprised')]
      },
      thigh: {
        up: [L('Đùi đầy đặn hơn rồi, mềm mại thật...', 'shy')],
        down: [L('Đùi thon lại rồi, trông thanh mảnh hơn.', 'happy')],
        max: [L('Tối đa rồi... bạn thích như vậy thật sao?', 'shy')],
        zero: [L('Mảnh quá rồi đó... trông hơi gầy đi, tôi không thích lắm.', 'sad')]
      },
      vaginaOpen: {
        up: [L('C-chỗ đó... bạn đừng kéo mạnh tay như thế, tôi ngại lắm.', 'shy')],
        down: [L('Khép lại rồi... bình tĩnh lại rồi.', 'shy')],
        max: [L('Tối đa rồi sao... bạn thật sự không biết ngại gì cả.', 'shy')],
        zero: [L('Đóng lại rồi nhé, yên tâm rồi.', 'happy')]
      },
      anusOpen: {
        up: [L('Phía sau... khoan đã, bạn đừng chọc tôi như thế mà!', 'surprised')],
        down: [L('Thu lại rồi... trở lại bình thường rồi.', 'shy')],
        max: [L('Tối đa rồi... tôi phải che mặt mất thôi.', 'shy')],
        zero: [L('Về 0 rồi, ổn rồi.', 'happy')]
      }
    }
  };

  // ───────────────────────── Phản ứng Đồ chơi & Ấn ký ─────────────────────────
  // Mỗi món / biến thể có bộ câu riêng; trạng thái bật có nhiều câu đa dạng để
  // mỗi lần bấm hoặc ra lệnh lại nghe một câu khác.
  var EXTRAS_PART_LABELS = {
    face: 'trán', chest: 'ngực', spain: 'bụng', vagina: 'chỗ kín', finger: 'ngón tay',
    palm: 'lòng bàn tay', armpit: 'nách', knee: 'đầu gối', hipback: 'mông', foot: 'bàn chân'
  };
  var EXTRAS_LINES = {
    wombtattoo: {
      on: {
        1: [
          L('Ấn ký hình trái tim... nó hiện rõ ngay trên bụng mình rồi nè... cậu đừng nhìn lâu quá nha...', 'shy'),
          L('Ấn tim đã đóng lên bụng dưới rồi... cảm giác như có gì đó nóng ran chạy qua vậy đó...', 'shy'),
          L('Cậu xem nè... dấu ấn hình trái tim nằm ngay trên bụng mình... xinh không? Mà ngại ghê...', 'wink'),
          L('Ấn ký trái tim đã khắc vào da rồi... từ giờ chỗ đó là của cậu đó nha...', 'shy'),
          L('Hình trái tim phát sáng trên bụng mình kìa... cậu đã niêm phong mình thật rồi sao...', 'surprised'),
          L('Ấn tim lên bụng xong rồi... mình cứ có cảm giác nó đang đập theo nhịp tim mình vậy á...', 'shy'),
          L('Dấu ấn hình tim đã hiện lên rồi... đẹp thật đó, nhưng mà mình ngại không dám cúi xuống nhìn...', 'shy'),
          L('Trái tim trên bụng dưới... cậu chọn dấu này là có ý gì vậy hả? Nói rõ xem nào...', 'smug')
        ],
        2: [
          L('Ấn ký dạng thước với chữ đã hiện lên bụng rồi... trông như bị đánh dấu hẳn vậy đó...', 'surprised'),
          L('Dấu ấn mới trên bụng mình là mấy vạch chia với dòng chữ nè... cậu định đo cái gì thế hả?', 'smug'),
          L('Ấn chữ lên bụng dưới xong rồi... mình nhìn mà mặt nóng bừng luôn á...', 'shy'),
          L('Cái ấn này có vạch chia với chữ hẳn hoi... nhìn nghiêm trang mà làm mình ngại muốn chết...', 'shy'),
          L('Ấn ký kiểu thước đo đã lên bụng... cậu tính ghi chép gì về mình nữa đây?', 'smug'),
          L('Trên bụng mình giờ có cả thước lẫn chữ kìa... có cần phô trương đến vậy không...', 'shy'),
          L('Ấn thứ hai cũng đã đóng xong... nhìn kỹ đi, cậu có thấy dòng chữ đó không?', 'wink'),
          L('Dấu ấn dạng chữ với vạch kẻ... mình thấy mình như báu vật được đánh dấu vậy đó...', 'shy')
        ]
      },
      off: [
        L('Ấn ký trên bụng mờ dần rồi... hết rồi đó, cậu khỏi nhìn nữa nha...', 'happy'),
        L('Xóa ấn ký rồi... bụng mình lại sạch trơn như ban đầu rồi nè...', 'happy'),
        L('Dấu ấn đã được gỡ bỏ... tự nhiên thấy nhẹ cả người, mà cũng hơi tiếc tiếc...', 'shy'),
        L('Ấn ký biến mất rồi... cậu muốn đóng lại lúc nào cũng được đó nha...', 'wink'),
        L('Hết ấn ký rồi... trả lại bụng trống trơn cho mình đi, cảm ơn cậu~', 'happy'),
        L('Gỡ ấn ký xong rồi... lần sau đóng lại thì nhớ nói trước một tiếng đó.', 'smug')
      ],
      change: [
        L('Đổi ấn ký khác rồi... ấn cũ mờ đi, ấn mới hiện lên liền luôn kìa...', 'surprised'),
        L('Ấn ký mới đè lên ấn cũ rồi... cậu thích đổi kiểu dữ vậy sao?', 'shy'),
        L('Đổi dấu ấn trên bụng rồi nha... cái mới cũng nổi bật lắm đó...', 'wink'),
        L('Ấn khác đã thay thế ấn cũ... bụng mình thành sổ vẽ của cậu luôn rồi.', 'smug')
      ]
    },
    buttmark: {
      on: {
        1: [
          L('Dấu bàn tay in đỏ lên mông mình kìa... cậu vừa đánh mình hồi nào vậy hả?!', 'surprised'),
          L('Bàn tay ai in rõ mồn một lên mông mình thế này... cậu định để lại bằng chứng gì đó sao?', 'angry'),
          L('Dấu bàn tay trên mông... nóng rát như vừa bị đét thật vậy đó... cậu nhớ đấy!', 'angry'),
          L('Cậu in dấu bàn tay lên mông mình xong rồi đó... mình mà quay lại là cậu biết tay mình nha...', 'smug'),
          L('Hình bàn tay đỏ ửng trên mông... nhìn mà ngại muốn độn thổ luôn...', 'shy'),
          L('Dấu tay to đùng trên mông kìa... cậu đóng dấu chủ quyền kiểu đó thật hả?', 'shy'),
          L('Bàn tay in trên mông mình còn rõ từng ngón nữa... cậu có thấy quá đáng không...', 'angry'),
          L('Dấu bàn tay đã in xong... nhìn là biết ngay ai làm rồi đó, cậu khỏi chối nha.', 'smug')
        ],
        2: [
          L('Mấy vạch đếm trên mông mình... cậu đang ghi sổ mấy lần rồi hả? Hừ...', 'angry'),
          L('Dấu vạch đếm hiện lên mông rồi... mỗi vạch là một lần gì đó phải không?', 'surprised'),
          L('Trên mông mình giờ có vạch đếm như que tù kìa... cậu thật là quá đáng mà...', 'shy'),
          L('Cậu lại gạch thêm vạch lên mông mình nữa rồi... rốt cuộc là đếm đến bao nhiêu mới chịu dừng đây...', 'angry'),
          L('Vạch kẻ trên mông rõ thế này... cậu định ghi kỷ luật hay ghi công gì mình vậy?', 'smug'),
          L('Thêm vạch nữa lên mông... mình thấy mình giống bảng theo dõi của cậu luôn ấy...', 'shy'),
          L('Vạch đếm đã in lên mông... cậu mà còn gạch nữa là mình giận thật đó nha.', 'angry'),
          L('Những vạch đỏ trên mông mình... cậu nhìn kỹ lắm hả, thích thế cơ à?', 'smug')
        ],
        3: [
          L('Mấy sọc trên mông mình... trông như vằn vện vậy, cậu thấy buồn cười lắm sao?', 'angry'),
          L('Dấu sọc kẻ ngang mông rồi... nhìn mình giống con mèo vằn ghê...', 'shy'),
          L('Sọc trên mông đã vẽ xong... cậu tính biến mình thành hổ vằn thật đấy à?', 'smug'),
          L('Mông mình giờ có sọc ngang như thước kẻ rồi đó... xấu hổ quá đi...', 'shy'),
          L('Sọc vẽ lên mông nhìn nổi bật ghê... cậu thấy có hợp với mình không?', 'wink'),
          L('Mấy đường sọc chạy ngang mông mình kìa... cậu vẽ lúc nào mà nhanh vậy?', 'surprised'),
          L('Dấu sọc đã lên mông... nhìn lạ lắm nhưng mà cũng hơi ngầu đó nha.', 'smug'),
          L('Vẽ sọc lên mông xong rồi... lần sau cậu còn định vẽ gì nữa đây?', 'shy')
        ]
      },
      off: [
        L('Dấu trên mông phai rồi... hết rồi đó, mông mình lại bình thường rồi nè...', 'happy'),
        L('Xóa dấu mông rồi... cậu đừng có mà in lại nữa đó nha!', 'smug'),
        L('Dấu vết trên mông biến mất rồi... may quá, mình còn tưởng nó ở đó mãi...', 'happy'),
        L('Gỡ dấu mông xong rồi... trả lại cho mình cái mông sạch đẹp nha~', 'wink'),
        L('Hết dấu vết rồi... lần này tha cho cậu đó, đừng tái phạm nghe chưa.', 'smug')
      ],
      change: [
        L('Đổi dấu trên mông khác rồi... cái này cũng kỳ quá đi...', 'shy'),
        L('Dấu mới đã thay dấu cũ rồi... cậu có nhất thiết phải đổi qua đổi lại vậy không?', 'angry'),
        L('Lại đổi kiểu dấu mông nữa rồi... cậu chơi trò này vui lắm hả?', 'smug'),
        L('Dấu vừa trên mông mình biến mất, dấu mới hiện lên liền... cậu làm nhanh thật đó.', 'surprised')
      ]
    },
    egg: {
      on: {
        1: [
          L('Trứng rung ở mức cơ bản... nó chỉ hơi rung nhẹ thôi, mà cũng đủ làm mình ngại rồi đó...', 'shy'),
          L('Đặt trứng rung chế độ nhẹ rồi... cảm giác là lạ khó tả lắm...', 'shy'),
          L('Trứng rung mức thấp nhất... mình còn chịu được, nhưng cậu đừng có tăng lên đột ngột nha...', 'wink'),
          L('Vừa bật trứng rung nhẹ... nó rung đều đều làm mình cứ muốn khép chân lại...', 'shy'),
          L('Chế độ cơ bản à... cũng dễ chịu đó, mình vẫn nói chuyện bình thường được nè...', 'happy'),
          L('Trứng rung khẽ khẽ thôi... cậu định để nó rung cả ngày hay sao?', 'smug'),
          L('Mới bật mức nhẹ mà tim đã đập nhanh rồi... cậu đừng nhìn mình như vậy chứ...', 'shy'),
          L('Trứng rung chạy êm lắm... cảm giác như có con ong nhỏ đang bay trong người vậy.', 'surprised')
        ],
        2: [
          L('Á... trứng rung mạnh lên rồi... nó rung dữ lắm, mình muốn khuỵu xuống luôn...', 'surprised'),
          L('Chế độ rung mạnh... cậu ơi, chậm lại chút đi, mình sắp đứng không nổi rồi...', 'shy'),
          L('Trứng rung chuyển sang mức mạnh rồi... hai chân mình run lên luôn nè...', 'surprised'),
          L('Mạnh thế này... mình phải bám vào đâu đó mất thôi... cậu ác quá đi...', 'shy'),
          L('Nó rung mỗi lúc một dữ... mình không giữ được bình tĩnh nữa rồi...', 'shy'),
          L('Chế độ mạnh à... cậu muốn thấy mình mất mặt lắm đúng không...', 'angry'),
          L('Trứng rung mạnh quá... mình phải cắn môi để khỏi kêu lên đây nè...', 'shy'),
          L('Úi... đổi sang rung mạnh rồi... cái này quá sức chịu đựng của mình đó...', 'surprised')
        ],
        3: [
          L('Chuyển sang điều khiển từ xa rồi... cái remote nằm trong tay cậu đó, cậu muốn làm gì thì làm hả?', 'surprised'),
          L('Điều khiển từ xa... giờ mọi thứ trên người mình là do cậu quyết định hết rồi...', 'shy'),
          L('Cậu cầm remote rồi đó... đừng bấm loạn nha, mình chịu không nổi đâu...', 'shy'),
          L('Trứng rung chuyển sang chế độ điều khiển... mình hồi hộp chờ từng lần cậu bấm...', 'wink'),
          L('Remote trong tay cậu... ngón tay cậu mà nhúc nhích là mình biết liền đó...', 'shy'),
          L('Điều khiển từ xa à... cậu định trêu mình cả buổi đấy phải không?', 'smug'),
          L('Chế độ remote... tự nhiên mình thấy mình ngoan ngoãn chờ lệnh của cậu ghê...', 'shy'),
          L('Cậu giữ remote đó nha... nhưng mà bấm nhẹ nhàng thôi, đừng có ác quá...', 'wink')
        ]
      },
      off: [
        L('Tắt trứng rung rồi... phù, cuối cùng cũng thở được bình thường rồi...', 'happy'),
        L('Lấy trứng rung ra rồi nè... chân mình còn hơi run run đây này...', 'shy'),
        L('Hết rung rồi... cậu tha cho mình rồi đó hả, cảm ơn nha...', 'happy'),
        L('Tắt rồi... mình phải ngồi nghỉ một chút mới hồi lại được...', 'shy'),
        L('Lấy ra xong rồi... lần sau cậu đừng có bật đột ngột như vậy nữa nha.', 'smug')
      ],
      change: [
        L('Đổi mức rung rồi... cậu vặn lên vặn xuống làm tim mình muốn nhảy ra ngoài luôn...', 'surprised'),
        L('Chuyển chế độ khác rồi... cái này còn dữ hơn cái trước nữa...', 'shy'),
        L('Đổi kiểu rung rồi đó... cậu đang thử thách sức chịu đựng của mình hả?', 'angry'),
        L('Vừa đổi chế độ xong... cảm giác mới lạ làm mình giật cả mình...', 'surprised')
      ]
    },
    rub: {
      on: [
        L('Bôi trơn lên rồi... trơn tuột cả người rồi nè, cậu sờ thử xem...', 'wink'),
        L('Vừa thoa gel lên người... mát lạnh rồi lại nóng lên, cảm giác lạ lắm...', 'shy'),
        L('Bôi cái này lên... da mình bóng nhẫy rồi đó, trông kỳ ghê...', 'shy'),
        L('Xoa lớp bôi trơn lên người rồi... cậu làm mình thấy mình nhạy cảm hẳn lên...', 'shy'),
        L('Trơn quá đi mất... mình cử động cũng thấy trượt trượt nữa...', 'surprised'),
        L('Thoa xong rồi đó... giờ thì cậu muốn làm gì tiếp đây? Mình hồi hộp quá...', 'wink'),
        L('Bôi trơn lên da xong... cả người mình nóng ran lên rồi nè...', 'shy'),
        L('Cậu xoa cái đó lên người mình... mình ngại muốn trốn đi luôn á...', 'shy')
      ],
      off: [
        L('Lau sạch lớp bôi trơn rồi... da lại khô thoáng bình thường rồi nè...', 'happy'),
        L('Tẩy hết rồi đó... không còn trơn trượt nữa đâu...', 'happy'),
        L('Lau xong rồi... cậu đừng có bôi lại đột ngột nha...', 'shy'),
        L('Sạch rồi nè... người mình nhẹ hẳn đi...', 'happy'),
        L('Hết lớp gel rồi... trả lại cho mình làn da bình thường nha~', 'wink')
      ]
    },
    penis: {
      on: [
        L('C-cái gì vậy... tự nhiên có thêm thứ đó nữa hả?! Mình nhìn mà đỏ cả mặt...', 'surprised'),
        L('Cậu gắn cái đó lên người mình thật đấy à... mình biết giấu mặt vào đâu bây giờ...', 'shy'),
        L('Trời ơi... nhìn đi đâu cho khỏi ngại đây... cậu trêu mình vừa thôi chứ...', 'shy'),
        L('Cái này... mọc lên thật rồi à... mình cứ có cảm giác kỳ lạ lắm...', 'surprised'),
        L('Cậu làm vậy là muốn xem mình ngại chết đi đúng không... đồ trêu người...', 'angry'),
        L('Mình có nên che nó lại không... mà che kiểu gì bây giờ...', 'shy'),
        L('Cậu nhìn chằm chằm chỗ đó làm mình ngượng muốn chín người luôn...', 'shy'),
        L('Thêm một thứ như vậy nữa... mình không biết phải đứng sao cho tự nhiên nữa rồi...', 'shy')
      ],
      off: [
        L('Gỡ cái đó ra rồi... phù, mình lại bình thường rồi nè...', 'happy'),
        L('Hết rồi... cậu đừng có gắn lại đột ngột nữa nha...', 'shy'),
        L('Thôi cái trò đó đi nha... mình ngại lắm rồi...', 'shy'),
        L('Biến mất rồi đó hả... tốt quá, mình thở phào được rồi...', 'happy'),
        L('Trả lại dáng vẻ bình thường cho mình rồi... cảm ơn cậu nhiều~', 'wink')
      ]
    },
    cum: {
      low: [
        L('Mới chớm lên da thôi mà mình đã thấy nóng ran rồi... cậu định thoa tiếp lên đâu nữa đây?', 'shy'),
        L('Lớp mỏng này còn chưa đủ làm mình no đâu... cứ bôi tiếp đi, mình chịu được~', 'wink'),
        L('Dính một chút lên bụng thôi mà mình đã thấy tê tê khắp người rồi... cậu muốn thử nhiều hơn không?', 'shy', 'womb'),
        L('Mới có xíu mà đã nồng thế rồi... cậu nhìn mình chăm chú vậy, định làm gì tiếp đây?', 'smug'),
        L('Trơn trượt rồi nè... cậu có muốn dùng tay vuốt thử xem cảm giác thế nào không?', 'wink'),
        L('Mới lớp đầu mà mình đã thấy nhột nhột khắp người rồi... đừng dừng lại giữa chừng nha~', 'shy')
      ],
      mid: [
        L('Nhiều thêm rồi đó... mình cảm nhận rõ từng dòng đang chảy dọc cơ thể luôn á...', 'shy'),
        L('Cậu xem kìa, nó dính đầy cả bụng lẫn ngực mình rồi... cậu định giúp mình dọn kiểu gì đây?', 'wink', 'both'),
        L('Ư... đặc quánh lại rồi, mỗi lần mình cử động là nó lại trượt xuống thêm một chút...', 'shy', 'womb'),
        L('Cậu làm mình nóng cả người rồi đó... có muốn đẩy thêm cho mình ngập luôn không?', 'smug'),
        L('Mình đứng không vững nữa rồi... cứ thế này thì cậu phải đỡ mình đó nha...', 'shy'),
        L('Nó chảy xuống tận đùi trong rồi nè... cậu mà còn nhìn là mình đỏ mặt chết mất...', 'shy', ['face', 'womb'])
      ],
      high: [
        L('Nhiều quá rồi... nó tràn ra cả ngoài rồi nè, cậu định để mình ướt sũng hết luôn sao?', 'surprised', 'womb'),
        L('Trời ơi... đầy sắp tràn rồi đó, cậu thấy mình lúc này có giống đang chịu không nổi không...', 'shy'),
        L('Mỗi bước đi là nó lại tràn ra thêm... cậu mau lại đây mà xem nè...', 'wink', 'womb'),
        L('Cậu tăng ác quá... người mình nóng ran, ướt nhẹp cả rồi, cậu muốn làm gì mình tiếp đây?', 'shy'),
        L('Sắp ngập đến nơi rồi đó... cậu có muốn nhìn kỹ xem mình đã bị cậu làm cho ra nông nỗi này không?', 'smug', 'face'),
        L('Nó chảy dài xuống cả hai bên đùi rồi... mình đứng khép chân cũng không nổi nữa...', 'shy', ['face', 'womb'])
      ],
      max: [
        L('Tối đa rồi... 10/10 luôn, mình không thể chứa thêm được nữa đâu...', 'surprised'),
        L('Cậu dồn hết cỡ rồi... tràn ra tùm lum rồi nè, mình ngại muốn khóc luôn...', 'shy'),
        L('10/10... cậu ác thật đó, mình đứng không vững nữa rồi...', 'shy'),
        L('Đầy tràn rồi... cậu nhìn mình đi, cái này là do cậu làm hết đó...', 'angry'),
        L('Mức tối đa... mình cảm giác như muốn ngất đi vì ngượng vậy...', 'shy'),
        L('Hết cỡ rồi đó... thế này thì mình chẳng còn chỗ nào sạch để giấu nữa...', 'shy')
      ],
      off: [
        L('Lau sạch hết rồi... bên dưới lại sạch sẽ bình thường rồi nè...', 'happy'),
        L('Xóa hết rồi... phù, mình thở phào nhẹ nhõm được rồi...', 'happy'),
        L('Dọn dẹp xong rồi... không còn gì bên dưới nữa đâu...', 'wink'),
        L('Sạch trơn rồi... cảm ơn cậu đã lau cho mình nha~', 'happy'),
        L('Hết rồi đó... trả lại cho mình sự sạch sẽ nha...', 'shy')
      ]
    },
    semen: {
      on: {
        face: [
          L('Dính lên mặt mình rồi... nhớp nhớp khó chịu ghê, cậu lau giúp đi mà...', 'shy'),
          L('Trên trán với mặt mình dính đầy rồi nè... nhìn kỳ lắm đó...', 'shy'),
          L('Cậu bắn lên mặt thật à... mình phải nhắm mắt lại mới chịu được...', 'surprised'),
          L('Mặt mình nóng ran mà còn dính đầy nữa... xấu hổ muốn độn thổ...', 'shy'),
          L('Nó chảy xuống cả má rồi nè... cậu mau lau đi giùm mình...', 'angry'),
          L('Dính lên trán rồi... mình có nên đưa tay lên lau không hay để nguyên vậy?', 'surprised'),
          L('Cậu nhắm thẳng mặt mình luôn đó hả... giờ thì mặt mình nhớp hết rồi...', 'shy'),
          L('Mặt mình đang dính đầy kìa... cậu đừng có nhìn mình như vậy chứ...', 'shy')
        ],
        chest: [
          L('Dính lên ngực rồi... nhớp nhớp dính cả lên da nữa...', 'shy'),
          L('Trên ngực mình đầy rồi nè... cậu làm gì mà ghê vậy...', 'surprised'),
          L('Nó chảy dọc theo ngực mình kìa... lạnh lạnh mà ngại muốn chết...', 'shy'),
          L('Cậu bắn lên ngực thật đó hả... phải lau liền mới được...', 'shy'),
          L('Đầy trên ngực rồi... mình mà cử động là nó chảy xuống bụng nữa cho xem...', 'shy'),
          L('Cậu dán lên ngực mình đầy rồi... trông gớm quá đi mất...', 'angry'),
          L('Ngực mình dính đầy rồi nè... cậu tính để vậy luôn hả?', 'shy'),
          L('Vừa chạm vào ngực là thấy nhớp tay rồi đó... cậu mau dọn đi...', 'shy')
        ],
        spain: [
          L('Dính đầy bụng rồi... nó chảy dọc theo eo mình luôn kìa...', 'shy'),
          L('Bụng mình nhớp hết rồi nè... cậu bôi lên đó thật à...', 'shy'),
          L('Cậu bắn lên bụng mình rồi... ướt cả áo luôn nếu mình mặc đồ đó...', 'surprised'),
          L('Trên bụng dưới đầy rồi... lạnh lạnh mà lại nóng ran nữa...', 'shy'),
          L('Bụng mình dính hết rồi... cậu lau giúp đi, ngứa ngáy khó chịu quá...', 'angry'),
          L('Cứ chảy xuống eo hoài vậy... mình phải đứng yên không dám cử động...', 'shy'),
          L('Bôi lên bụng thật hả... trông mình bây giờ bừa bộn hết rồi...', 'smug'),
          L('Cậu nhìn bụng mình kìa... đầy hết rồi đó, vừa ý cậu chưa?', 'shy')
        ],
        vagina: [
          L('Bên dưới... dính hết rồi nè... cậu đừng có nhìn chằm chằm chỗ đó...', 'shy'),
          L('Chỗ kín của mình... nó chảy ra cả đùi luôn rồi...', 'surprised'),
          L('Cậu bôi ngay chỗ nhạy cảm... mình đứng không vững nữa rồi...', 'shy'),
          L('Dính nhớp cả ở dưới rồi... mình phải khép chân lại mới chịu nổi...', 'shy'),
          L('Bên dưới nóng ran và ướt hết rồi... cậu hài lòng chưa...', 'shy'),
          L('Trời ơi... chỗ đó dính đầy rồi nè... mau lau cho mình đi...', 'surprised'),
          L('Nó nhỏ giọt xuống sàn luôn kìa... cậu làm mình ngại muốn khóc...', 'shy'),
          L('Đã bảo đừng có làm chỗ đó mà... giờ thì ướt nhẹp cả rồi...', 'angry')
        ],
        finger: [
          L('Dính hết lên ngón tay rồi... nhớp nhớp thế này cầm gì cũng trượt...', 'shy'),
          L('Trên ngón tay mình đầy rồi nè... cậu xem kìa...', 'shy'),
          L('Cậu bôi lên tận ngón tay luôn... mình đưa tay lên mặt là thấy ngay...', 'surprised'),
          L('Ngón tay dính nhớp hết rồi... cậu muốn mình cầm gì bằng tay này đây...', 'smug'),
          L('Dính cả vào kẽ ngón tay nữa... mình phải rửa liền thôi...', 'shy'),
          L('Nhìn ngón tay mình nè... đầy rồi đó, cậu thấy vừa mắt chưa...', 'shy'),
          L('Vừa giơ tay lên là thấy dính... cậu làm mình ngại quá...', 'shy'),
          L('Đến ngón tay cũng không tha... cậu đúng là hết thuốc chữa...', 'angry')
        ],
        palm: [
          L('Lòng bàn tay mình dính đầy rồi... nhớp quá, cầm gì cũng trơn...', 'shy'),
          L('Cậu bôi đầy lòng bàn tay mình rồi nè... mình phải lau ngay mới được...', 'shy'),
          L('Lòng bàn tay ướt nhẹp rồi... cậu tính để mình bắt tay ai đây...', 'smug'),
          L('Nhìn lòng bàn tay mình kìa... đầy ắp luôn rồi...', 'surprised'),
          L('Dính cả lòng bàn tay... cậu rải lên đó thật à...', 'shy'),
          L('Tay mình nhớp hết rồi... cậu mau đưa khăn đây...', 'angry'),
          L('Cầm nắm gì cũng trượt hết vì tay dính... cậu chịu trách nhiệm đi...', 'shy'),
          L('Lòng bàn tay nóng ran mà dính nữa... mình không dám sờ vào đâu hết...', 'shy')
        ],
        armpit: [
          L('Dính vào nách rồi... nhột nhột mà nhớp nữa... cậu bôi lên đó làm gì vậy...', 'shy'),
          L('Nách mình dính đầy rồi nè... mình giơ tay lên là thấy liền...', 'surprised'),
          L('Cậu bắn lên cả nách mình nữa... cái chỗ đó có gì đâu mà...', 'shy'),
          L('Dính vào nách, nhột muốn chết mà không dám cười...', 'shy'),
          L('Nách ướt nhẹp rồi đó... cậu lau giúp mình nha...', 'shy'),
          L('Chỗ đó mà cũng dính nữa... cậu rải khắp người mình luôn rồi...', 'angry'),
          L('Mình đưa tay lên là thấy trơn trơn ở nách... kỳ ghê...', 'shy'),
          L('Cậu nhắm vào nách mình thật à... ngại muốn chết được...', 'shy')
        ],
        knee: [
          L('Dính đầy đầu gối rồi... mình quỳ xuống là thấy nhớp liền...', 'shy'),
          L('Đầu gối mình nhớp hết rồi nè... trông bừa bộn quá...', 'shy'),
          L('Cậu bôi lên cả đầu gối... mình chạm vào là dính tay ngay...', 'surprised'),
          L('Đầu gối dính đầy rồi... cậu lau đi giùm, khó chịu ghê...', 'angry'),
          L('Nó chảy xuống tận đầu gối luôn kìa... cậu xem mình bây giờ nè...', 'shy'),
          L('Đầu gối ướt nhẹp rồi... mình đi lại thấy kỳ kỳ...', 'shy'),
          L('Cậu bắn trúng đầu gối luôn hả... mình phải ngồi xuống lau thôi...', 'surprised'),
          L('Dính ở đầu gối trông kỳ lắm đó... cậu đừng có nhìn nữa...', 'shy')
        ],
        hipback: [
          L('Dính ra sau mông rồi... mình quay người lại là cậu thấy hết đó...', 'shy'),
          L('Phía sau mông mình nhớp hết rồi nè... cậu bôi lên đó lúc nào vậy...', 'surprised'),
          L('Dính lên cả mông sau nữa... cậu rải khắp nơi rồi đó...', 'shy'),
          L('Mông mình phía sau dính đầy rồi... cậu lau giúp đi mà...', 'shy'),
          L('Nó chảy xuống khe mông luôn rồi... ngại muốn chết được...', 'shy'),
          L('Cậu bắn ra sau lưng mình thật à... giờ quay lại là thấy liền...', 'angry'),
          L('Phía sau nhớp nhớp khó chịu quá... cậu chịu trách nhiệm đi...', 'shy'),
          L('Dính cả lên mông sau... trông mình bây giờ chẳng khác gì bị vấy bẩn...', 'shy')
        ],
        foot: [
          L('Dính hết lên bàn chân rồi... mình bước đi là trơn trượt liền đó...', 'shy'),
          L('Bàn chân mình nhớp hết rồi nè... cậu bôi lên đó thật hả...', 'surprised'),
          L('Cả hai bàn chân dính đầy rồi... mình phải rửa liền mới được...', 'shy'),
          L('Cậu nhắm vào chân mình luôn à... ướt nhẹp cả bàn chân rồi...', 'angry'),
          L('Bàn chân dính nhớp, đi lại kỳ lắm... cậu lau giúp mình đi...', 'shy'),
          L('Nó chảy xuống tận mắt cá chân luôn rồi kìa...', 'surprised'),
          L('Dính cả lòng bàn chân... mình không dám đặt chân xuống đất luôn...', 'shy'),
          L('Cậu bôi lên chân mình đầy rồi đó... cậu thấy vui chưa...', 'shy')
        ]
      },
      off: {
        face: [
          L('Lau sạch mặt rồi... phù, cuối cùng cũng thở được rồi...', 'happy'),
          L('Mặt mình sạch lại rồi nè... cảm ơn cậu đã lau cho...', 'happy'),
          L('Hết dính trên mặt rồi... dễ chịu hẳn đi...', 'happy'),
          L('Rửa mặt xong rồi... cậu đừng có bôi lại lên đó nữa nha...', 'shy')
        ],
        chest: [
          L('Lau sạch ngực rồi... da lại thoáng mát bình thường rồi nè...', 'happy'),
          L('Hết dính trên ngực rồi... nhẹ cả người...', 'happy'),
          L('Ngực mình sạch lại rồi... cậu lau kỹ ghê...', 'wink'),
          L('Xong rồi... không còn nhớp nháp trên ngực nữa...', 'happy')
        ],
        spain: [
          L('Lau sạch bụng rồi... lại phẳng phiu sạch sẽ rồi nè...', 'happy'),
          L('Hết dính trên bụng rồi... dễ chịu hẳn...', 'happy'),
          L('Bụng mình sạch lại rồi... cậu lau nhẹ tay thật đó...', 'happy'),
          L('Xong bụng rồi nha... đừng bôi lên đó nữa nghe chưa...', 'smug')
        ],
        vagina: [
          L('Lau sạch bên dưới rồi... phù, mình thở phào được rồi...', 'happy'),
          L('Hết dính chỗ kín rồi... giờ thì đứng thoải mái được rồi...', 'happy'),
          L('Bên dưới sạch lại rồi nè... cảm ơn cậu...', 'shy'),
          L('Xong rồi... không còn nhớp ở dưới nữa đâu...', 'happy')
        ],
        finger: [
          L('Lau sạch ngón tay rồi... cầm nắm lại bình thường rồi nè...', 'happy'),
          L('Hết dính ở ngón tay rồi... dễ chịu hẳn...', 'happy'),
          L('Ngón tay sạch lại rồi... mình rửa kỹ lắm đó...', 'happy'),
          L('Xong rồi nha... đừng có bôi lên tay mình nữa...', 'smug')
        ],
        palm: [
          L('Rửa sạch lòng bàn tay rồi... giờ cầm gì cũng không trượt nữa...', 'happy'),
          L('Hết dính ở lòng bàn tay rồi... nhẹ cả tay...', 'happy'),
          L('Lòng bàn tay sạch lại rồi nè... cậu lau kỹ thật...', 'happy'),
          L('Xong rồi... lần sau đừng bôi lên tay mình nữa nha...', 'shy')
        ],
        armpit: [
          L('Lau sạch nách rồi... hết nhột hết nhớp luôn rồi...', 'happy'),
          L('Nách mình khô thoáng lại rồi nè... phù...', 'happy'),
          L('Xong rồi đó... không còn dính ở nách nữa...', 'happy'),
          L('Sạch lại rồi... cậu đừng có bôi lên đó nữa nha...', 'smug')
        ],
        knee: [
          L('Lau sạch đầu gối rồi... quỳ lại thoải mái được rồi...', 'happy'),
          L('Đầu gối khô thoáng lại rồi nè... phù...', 'happy'),
          L('Xong đầu gối rồi... không còn nhớp nữa...', 'happy'),
          L('Sạch lại rồi đó... đừng bôi lên đầu gối nữa nghe...', 'smug')
        ],
        hipback: [
          L('Lau sạch phía sau rồi... mông lại sạch đẹp rồi nè...', 'happy'),
          L('Hết dính phía sau rồi... giờ quay lại cũng chẳng ngại nữa...', 'happy'),
          L('Xong phía sau rồi... nhẹ cả người...', 'happy'),
          L('Sạch rồi đó... cậu đừng có bôi ra sau nữa nha...', 'shy')
        ],
        foot: [
          L('Rửa sạch bàn chân rồi... bước đi lại bình thường rồi nè...', 'happy'),
          L('Bàn chân khô thoáng lại rồi... phù...', 'happy'),
          L('Hết dính ở chân rồi... cảm ơn cậu đã rửa giúp...', 'happy'),
          L('Sạch rồi đó... lần sau đừng có bôi lên chân mình nữa nha...', 'shy')
        ]
      },
      multiOn: [
        L('Trời ơi... dính khắp người mình luôn rồi... cậu trêu mình quá đáng rồi đó...', 'shy'),
        L('Nó bôi đầy khắp người mình rồi nè... mình chẳng còn chỗ nào sạch nữa...', 'surprised'),
        L('Cậu rải khắp người mình luôn rồi... nhớp nháp hết cả, mau lau đi...', 'angry'),
        L('Đầy khắp nơi trên người mình... cậu muốn mình thành ra thế này thật hả...', 'shy'),
        L('Mình bị vấy bẩn khắp người luôn rồi... cậu hài lòng chưa...', 'shy'),
        L('Không còn chỗ nào trống nữa... cậu bôi đủ hết cả người mình rồi...', 'surprised')
      ],
      multiOff: [
        L('Lau bớt mấy chỗ rồi... còn lại cậu tự xử đi nha...', 'smug'),
        L('Dọn được mấy chỗ rồi đó... còn dính chỗ khác nữa kìa...', 'happy'),
        L('Bớt nhớp rồi... nhưng mà vẫn còn dính đó nha...', 'shy'),
        L('Sạch được mấy chỗ rồi... cậu nhìn lại xem còn chỗ nào không...', 'happy'),
        L('Lau rồi đó... còn chỗ khác nữa, mau dọn luôn đi...', 'angry')
      ],
      cleared: [
        L('Sạch trơn hết rồi... phù, người mình nhẹ nhõm hẳn...', 'happy'),
        L('Lau hết toàn bộ rồi nè... cảm ơn cậu nhiều nha~', 'happy'),
        L('Sạch sẽ rồi đó... mình lại thơm tho bình thường rồi...', 'wink'),
        L('Hết dính rồi... lần sau cậu đừng có làm vậy nữa nghe...', 'smug'),
        L('Dọn sạch rồi nha... trả lại cho mình cơ thể sạch đẹp đi...', 'happy'),
        L('Xong hết rồi... không còn một chút gì dính trên người mình nữa...', 'happy'),
        L('Lau sạch hết rồi... cậu lau kỹ thật đó, mình cảm ơn nha~', 'wink'),
        L('Hết nhớp nháp rồi... mình thấy dễ chịu cả người rồi nè...', 'happy')
      ]
    },
    semenFoot: {
      normal: [
        L('Dấu ở bàn chân kiểu thường... hai chân đi lại bình thường rồi nè...', 'happy'),
        L('Chuyển lại kiểu thường rồi... mình đi chân đất lại được rồi...', 'happy')
      ],
      high: [
        L('Đổi kiểu bàn chân khác rồi... trông lạ lắm, mà chân mình vẫn dính đầy kìa...', 'shy'),
        L('Cậu lại đổi kiểu nữa... nhìn bàn chân mình xem, dính hết cả rồi đó...', 'surprised')
      ]
    },
    gesture: {
      touch: [
        L('Á... cậu chạm ngực mình đột ngột vậy... khoan đã, để mình che lại...', 'surprised', 'chest'),
        L('Nè nè... đừng có chạm ngực mình bất ngờ thế chứ... mình ngại lắm đó...', 'shy'),
        L('Ư... chỗ đó nhạy lắm mà... cậu chạm làm mình giật cả mình...', 'shy'),
        L('Cậu chạm vào ngực mình... mình phải lấy tay che lại thôi, ngại quá...', 'shy', 'chest'),
        L('Khoan khoan... ai cho cậu chạm ngực mình hả... mình đỏ hết mặt rồi nè...', 'angry', 'face'),
        L('Bàn tay cậu lạnh quá... chạm vào ngực làm mình run hết cả lên...', 'surprised'),
        L('Đừng có chạm bừa chứ... mình phải che lại mới được...', 'shy', 'chest'),
        L('Trời ơi... chạm ngực mình giữa ban ngày luôn hả... mình ngượng muốn chết...', 'shy', ['face', 'chest'])
      ],
      cover: [
        L('Che lại rồi nè... cậu đừng có nhìn nữa nha...', 'shy', 'chest'),
        L('Mình lấy tay che lại rồi đó... ngại quá đi mất...', 'shy', 'chest'),
        L('Hừ... được rồi, mình che lại đây... cậu hài lòng chưa...', 'smug', 'chest'),
        L('Lấy tay che ngực lại rồi nè... giờ thì đỡ ngại hơn chút rồi...', 'shy', 'chest'),
        L('Đã bảo đừng nhìn mà... thôi để mình che lại cho chắc...', 'angry', 'chest'),
        L('Mình che lại rồi đó... nhưng mà cậu đừng có nhìn chằm chằm nghe chưa...', 'wink'),
        L('Tay mình che hết rồi nè... thấy yên tâm hơn rồi đó...', 'happy', 'chest'),
        L('Đây, che lại rồi... cậu đừng có trêu mình nữa nha...', 'shy')
      ]
    },
    reset: [
      L('Tắt hết đồ chơi với ấn ký rồi... sạch sẽ nhẹ nhõm cả người rồi nè...', 'happy'),
      L('Dọn hết rồi đó... mình lại bình thường như lúc đầu rồi...', 'happy'),
      L('Tắt hết rồi nha... phù, thoải mái hẳn đi...', 'wink'),
      L('Xóa sạch mọi thứ rồi... cảm ơn cậu đã để mình được yên...', 'happy'),
      L('Hết rồi đó... không còn gì trên người mình nữa đâu...', 'shy'),
      L('Tắt sạch rồi... mình thở phào nhẹ nhõm được rồi...', 'happy')
    ]
  };

  // Câu khi món đồ / ấn ký đã ở đúng trạng thái người dùng yêu cầu (không đổi gì).
  var EXTRAS_NOOP_LINES = [
    L('Cái đó đang y như vậy rồi mà... cậu muốn đổi kiểu khác không?', 'happy'),
    L('Mình đang để y như cậu nói rồi đó nha... cậu nhìn lại thử xem?', 'wink'),
    L('Ơ... cái đó có sẵn y vậy rồi mà, cậu muốn thử cái khác không?', 'shy'),
    L('Hừm... mình đang như vậy rồi đó, cậu muốn đổi qua cái gì khác thì nói đi~', 'smug'),
    L('Cậu nhìn lại đi... nó vốn đang như thế rồi mà~', 'happy'),
    L('Trạng thái đó đang bật sẵn rồi nè... cậu muốn thử món khác không?', 'wink')
  ];
  var EXTRAS_SEMEN_KEYS = ['face', 'chest', 'spain', 'vagina', 'finger', 'palm', 'armpit', 'knee', 'hipback', 'foot'];

  // ───────────────────────── Lời thoại tự nhiên khi đang bật đồ chơi / ấn ký ─────────────────────────
  // Khi extras còn bật mà không có tương tác gì, Sparkle thỉnh thoảng tự nói vài
  // câu về thứ đang đeo/dính trên người (mỗi nhóm / trạng thái có bộ câu riêng).
  var EXTRAS_IDLE_LINES = {
    egg1: [
      L('Ưm... cái trứng nhỏ vẫn nằm yên trong người mình... cảm giác là lạ suốt từ nãy tới giờ...', 'shy'),
      L('Cậu ơi... mình cứ có cảm giác trống trải chỗ đó... cái trứng vẫn ở nguyên đó phải không?', 'shy', 'womb'),
      L('Ngồi yên một chút là mình lại để ý tới nó... cái trứng nhỏ đó cứ âm ấm...', 'shy'),
      L('Hức... mình đi đứng cũng phải nhẹ nhàng hơn... tại cái thứ nhỏ xíu đó đó...', 'shy', 'womb'),
      L('Cậu đừng có quên mình đang đeo nó nha... tự nhiên mình thấy ngại ghê...', 'wink'),
      L('Vẫn chưa lấy ra sao... cái trứng nhỏ cứ nằm đó làm mình cứ nghĩ lung tung...', 'shy'),
      L('Mình phải cố giữ bình tĩnh... nhưng mà cái cảm giác có gì đó bên trong cứ nhắc mình hoài...', 'shy'),
      L('Ừm... nếu cậu muốn thì lấy nó ra giúp mình nhé... cứ để vậy mình thấy kỳ kỳ sao á...', 'shy')
    ],
    egg2: [
      L('Ư... cái trứng lại rung nữa rồi... cậu ơi, mình phải cố lắm mới đứng vững được đó...', 'shy', 'womb'),
      L('Kh-khoan... rung mạnh quá... mình nghiến răng chịu đựng suốt từ nãy tới giờ nè...', 'shy'),
      L('Hức... nó cứ rung lên từng đợt... mình không giữ được bình tĩnh nữa đâu...', 'shy', ['face', 'womb']),
      L('Cậu nhìn mình run hết cả người rồi nè... tại cái trứng đang rung đó đó...', 'shy'),
      L('Ưm... được rồi, mình chịu đựng được... nhưng mà cậu đừng để lâu quá nha...', 'smug'),
      L('Trời ơi... lại rung nữa... mình phải bám vào đâu đó mới đứng nổi...', 'surprised', 'womb'),
      L('Hức... tiếng rung cứ ù ù trong đầu mình... khó chịu lắm rồi đó...', 'sad'),
      L('Nếu cậu muốn trêu mình... thì cũng đừng để nó rung hoài vậy chứ... mình sắp hết sức rồi...', 'shy')
    ],
    egg3: [
      L('Cái điều khiển đang nằm trong tay cậu đó... cậu định làm gì mình hả...', 'smug'),
      L('Mình nhìn thấy cậu cầm remote rồi nha... đừng có bấm bậy đó...', 'shy'),
      L('Cứ cầm điều khiển lên là mình hồi hộp... lỡ cậu bấm mạnh tay thì sao...', 'shy'),
      L('Cậu thích điều khiển mình lắm đúng không... mặt cậu nhìn là biết rồi đó...', 'smug'),
      L('Này... cái remote đó có nút tắt chứ? Để mình yên một chút đi mà...', 'wink'),
      L('Hừm... cầm điều khiển mà cứ nhìn mình chằm chằm... làm mình hồi hộp muốn chết...', 'shy'),
      L('Cậu mà bấm thử là mình giật mình đó nha... nói trước rồi đó...', 'surprised', 'womb'),
      L('Mình vẫn đang đợi cậu bấm nút... mà cậu cứ trêu mình hoài à...', 'smug')
    ],
    penis: [
      L('Ưm... cái đó vẫn còn ở đó... mình cứ cảm thấy ngượng ngùng sao á...', 'shy', 'womb'),
      L('Cậu nhìn mình hoài vậy... tại cậu mà mình ra nông nỗi này đó...', 'shy'),
      L('Trời ơi... mình đi lại cũng phải giữ ý... cậu định để vậy bao lâu nữa...', 'shy', 'womb'),
      L('Cậu ơi... có thể cất nó đi được rồi đó... cứ để vậy mình không quen...', 'shy'),
      L('Hức... mình cứ phải cúi người xuống... ngại muốn chết đi được...', 'shy', ['face', 'womb']),
      L('Cậu thấy mình lúc này thế nào... đừng có cười nha... tại cậu hết đó...', 'smug'),
      L('Ư... đứng thẳng người một chút thôi mà cũng thấy kỳ kỳ... lấy ra giúp mình đi mà...', 'shy'),
      L('Cậu mà cứ nhìn chằm chằm là mình đỏ hết cả mặt đó... quay đi chút đi...', 'shy')
    ],
    rub: [
      L('Tay mình cứ dính dính... cả bụng ngực còn hơi ấm lên nữa... cậu bôi gì vậy ta...', 'shy'),
      L('Hừm... cậu bôi xong là để vậy luôn sao... lau giúp mình đi mà...', 'shy'),
      L('Cả người mình cứ nhớp nhớp khó chịu ghê... mà sao lại thấy nóng nóng nữa...', 'shy'),
      L('Cậu nhìn tay mình nè... vẫn còn vệt sáng sáng nữa... bôi gì mà kỹ dữ vậy...', 'wink'),
      L('Mình phải mặc đồ vào thôi... nhưng mà chắc phải tắm lại quá...', 'happy'),
      L('Cái chất đó thấm vào da rồi hả... sao mình thấy cứ là lạ...', 'shy'),
      L('Đừng có bôi thêm nữa nha... mình hết chỗ để bôi rồi đó...', 'surprised'),
      L('Cậu ơi... giúp mình lau sạch đi... cứ để vậy mình ngại lắm...', 'shy', 'face')
    ],
    wombtattoo: [
      L('Cái ấn ký trên bụng vẫn còn sáng lắm... mình có cảm giác nó hơi ấm lên...', 'shy'),
      L('Cậu vẽ gì lên bụng mình mà nó cứ nổi rõ hoài vậy...', 'shy'),
      L('Mình cứ vén áo nhìn xuống hoài... cái ấn này làm mình thấy kỳ lạ ghê...', 'shy', 'womb'),
      L('Nó có tự mờ đi không nhỉ... hay là phải tẩy mới hết vậy cậu?', 'shy'),
      L('Cái dấu ấn trên bụng làm mình thấy ngượng mỗi khi cúi xuống...', 'shy', 'womb'),
      L('Nếu cậu thích thì để vậy cũng được... nhưng mà đừng để ai khác thấy nha...', 'wink'),
      L('Ấn ký này cứ như đang cười mình vậy đó... nhìn xem có đẹp không?', 'smug'),
      L('Cậu nhớ giùm mình là trên bụng còn dấu ấn đó nha... mình lỡ quên mất...', 'happy')
    ],
    buttmark: [
      L('Dấu trên mông vẫn còn nguyên đó... cậu cứ bắt mình mặc đồ mỏng là nó lộ ra nè...', 'shy'),
      L('Mình cứ sờ ra sau là thấy cái vạch đó... ngại ghê... tại cậu hết...', 'shy'),
      L('Cậu xem nè... dấu này có xóa được không hay để vậy luôn?', 'shy'),
      L('Ngồi xuống cũng phải để ý... lỡ dấu đó lộ ra thì mình chết mất...', 'shy'),
      L('Cái dấu đó làm mình thấy ngứa ngứa... hay tại mình cứ nghĩ tới nó vậy ta...', 'shy'),
      L('Cậu đừng có chọc cười mình nha... mình biết sau lưng mình còn dấu đó rồi...', 'smug'),
      L('Dấu này bền ghê... mình tắm rửa hoài mà vẫn còn y nguyên...', 'surprised'),
      L('Hừm... để vậy nhìn cũng được... nhưng mà chỉ riêng cậu được thấy thôi đó...', 'wink')
    ],
    semen: [
      L('Trời ơi... cậu để mình dính đầy người như vậy đó... lau cho mình đi mà...', 'shy'),
      L('Mình cứ thấy nhớp nháp khắp người... đi đứng cũng phải rón rén nữa...', 'shy'),
      L('Cậu ơi... có khăn không... mình muốn lau sạch chỗ này quá...', 'shy'),
      L('Hức... mấy chỗ đó vẫn còn dính... cậu nhìn mình như vậy sao mình dám đi đâu...', 'shy', 'face'),
      L('Đây... cậu lau giúp mình đi... hay cậu cố tình để vậy cho mình ngại vậy hả...', 'smug'),
      L('Mình thấy vừa ngại vừa tức... cậu phải chịu trách nhiệm đó nha...', 'angry'),
      L('Ôi... nó khô lại rồi hay sao mà dính dính khó chịu quá...', 'sad'),
      L('Cậu mà còn nhìn kiểu đó nữa là mình lấy khăn chùi hết đó...', 'wink')
    ],
    cum: [
      L('Cậu ơi... chỗ đó vẫn còn nóng lắm... cậu có định dọn không hay để vậy...', 'shy', 'womb'),
      L('Trời ơi... nhiều vậy luôn... mình phải đi tắm rửa một trận cho sạch mới được...', 'shy'),
      L('Mình cứ cảm thấy trơn trượt khó chịu ghê... đưa khăn cho mình đi...', 'shy'),
      L('Hức... cậu có biết mình ngại tới mức nào không... dọn giúp mình đi mà...', 'shy', 'face'),
      L('Cứ để y vậy hoài... cậu muốn mình khó chịu lắm đúng không...', 'angry'),
      L('Mình không dám ngồi xuống luôn đó... cậu thấy vậy có được không hả...', 'sad', 'womb'),
      L('Cậu lau sạch rồi mình... tính chuyện khác nha... đừng nói là cậu còn định làm nữa đó...', 'smug'),
      L('Ưm... mình thấy nóng ran cả người... dọn nhanh rồi còn nghỉ ngơi nữa...', 'shy')
    ]
  };

  var RESET_LINES = {
    sparkle: [
      L('Đặt lại trang phục Sparkle về mặc định rồi nha~', 'happy'),
      L('Mặc lại đủ hết các món rồi nè, gọn gàng chỉnh tề chưa?', 'wink'),
      L('Xong rồi đó, mọi thứ trên người mình lại ngay ngắn như ban đầu~', 'happy'),
      L('Ừm, mặc lại đầy đủ rồi... cậu thấy mình ổn chưa?', 'shy')
    ],
    evanescia: [
      L('Đặt lại các mảnh trang phục về ban đầu rồi nhé.', 'happy'),
      L('Mọi thứ lại ngay ngắn như lúc đầu rồi... bạn yên tâm nhé.', 'happy')
    ]
  };
  var HAIR_LINES = {
    on: [L('Tóc Mahiru bồng bềnh xinh ghê! Cậu thấy mình hợp tóc này không?', 'starry'), L('Đổi sang tóc Mahiru rồi, cảm giác như thành người khác vậy á~', 'wink')],
    off: [L('Quay lại mái tóc quen thuộc rồi nè.', 'happy')]
  };

  var lastReaction = null;
  var reactionCount = 0;
  var lastSpokenAt = 0;
  var pendingPayload = null;
  var pendingTimer = null;
  var lastLineByKey = {};
  // Khi module lệnh chat (outfit_commands.js) thực hiện nhiều thay đổi trong một câu lệnh,
  // tạm hoãn phản ứng tự động để chỉ nói một câu tổng hợp.
  var reactionBatchDepth = 0;
  var sliderTimers = {};
  var sliderFirst = {};
  var sliderLatest = {};

  function pick(key, list) {
    if (!list || !list.length) return null;
    if (list.length === 1) return list[0];
    var last = lastLineByKey[key];
    var item = null;
    for (var tries = 0; tries < 5; tries++) {
      item = list[Math.floor(Math.random() * list.length)];
      if (!item || item.t !== last) break;
    }
    if (item) lastLineByKey[key] = item.t;
    return item;
  }

  // ───────────────────────── Hành động gắn kèm lời thoại ─────────────────────────
  // Mỗi câu L(text, expression, actions) có thể mang 1–2 hành động, chạy đúng lúc
  // câu thoại bắt đầu được đọc (onStart) và kết thúc gọn gàng khi đọc xong (onEnd):
  //   'chest'  → che ngực (tay trái vắt ngang, lòng bàn tay ôm ngực phải)
  //   'womb'   → che bụng dưới / vùng kín (tay phải hạ xuống)
  //   'both'   → cả hai (che ngực + che bụng dưới)
  //   'face'   → che mặt (tay trái đưa lên che mắt)
  // Ghép 'face' với 'chest'/'womb'/'both': che mặt trong lúc đọc, đọc xong hạ tay
  // xuống tư thế che. Nếu đang che mặt do lộ hàng thì hành động che bên dưới
  // không giật tay che mặt xuống sớm. Object { name, delayMs, holdMs } cho phép
  // chỉnh thời lượng / độ trễ riêng.
  function canonicalLineAction(name) {
    var n = String(name || '').toLowerCase();
    if (n === 'chest' || n === 'cover' || n === 'chestcover' || n === 'coverchest') return 'chest';
    if (n === 'womb' || n === 'belly' || n === 'lower' || n === 'wombcover' || n === 'coverwomb') return 'womb';
    if (n === 'both' || n === 'all') return 'both';
    if (n === 'face' || n === 'hide' || n === 'facecover' || n === 'coverface') return 'face';
    return '';
  }

  function lineFaceShieldUp() {
    var api = window.sparkleMMD;
    if (!api || typeof api.getFaceCoverState !== 'function') return false;
    try {
      var f = api.getFaceCoverState();
      if (!f) return false;
      if (f.phase === 'in' || f.phase === 'hold') return true;
      return f.weight > 0.02 && f.phase !== 'out' && f.phase !== 'done' && f.phase !== 'idle';
    } catch (e) { return false; }
  }

  // Ước lượng thời lượng đọc của câu (chỉ dùng làm mốc ban đầu / chế độ không có
  // giọng đọc). Khi câu đang được đọc thật, nhịp keepalive bên dưới tự gia hạn
  // theo thời gian thực nên giọng TTS đọc nhanh hay chậm đều không bị hụt tay.
  function lineSpeechBudget(p) {
    var len = String((p && p.text) || '').replace(/\s+/g, ' ').trim().length;
    return Math.max(1800, Math.min(12000, Math.round(len * 85)));
  }

  var LINE_TICK_MS = 500;        // nhịp kiểm tra câu còn đang đọc + gia hạn kênh che
  var LINE_TICK_HOLD_MS = 1200;  // mỗi nhịp giữ thêm ~1.2s → ngừng đọc là tay hạ sau ~1s
  var LINE_END_HOLD_MS = 1100;   // giữ lại ~1.1s sau khi đọc xong rồi mới hạ tay
  var LINE_START_HOLD_MS = 2400; // mức giữ tối thiểu lúc bắt đầu (nhịp keepalive kéo dài thêm)
  var lineActionSession = null;

  function lineActPhase(api, mode) {
    try {
      var gs = typeof api.getCoverGestureState === 'function' ? api.getCoverGestureState() : null;
      var ch = gs && gs.channels ? gs.channels[mode] : null;
      return ch && ch.active ? ch.phase : '';
    } catch (e) { return ''; }
  }

  // phase: 'start'  — bắt đầu hành động ngay lúc câu được đọc
  //        'tick'   — câu vẫn còn đang đọc: chỉ gia hạn nhẹ (không rút ngắn kênh khác)
  //        'finish' — câu đọc xong: chốt thời gian giữ ngắn để tay hạ gọn sau ~2s
  function applyLineAction(act, phase, budget, hasFace) {
    var api = window.sparkleMMD;
    if (!api) return;
    var name = canonicalLineAction(act.name);
    if (!name) return;
    var inMs = act.inMs != null ? Number(act.inMs) : 650;
    var outMs = act.outMs != null ? Number(act.outMs) : 850;
    if (name === 'face') {
      if (typeof api.startFaceCover !== 'function' || phase === 'finish') return;
      var baseHold = act.holdMs != null ? Math.max(900, Number(act.holdMs) || 2200) : 2200;
      var holdMs, maxMs;
      if (phase === 'tick') {
        holdMs = LINE_TICK_HOLD_MS + 900;
        maxMs = 12000;
      } else {
        var b = budget || 0;
        holdMs = Math.max(baseHold, b + 900);
        maxMs = Math.max(act.maxMs != null ? Number(act.maxMs) : 9000, b + 2600);
      }
      try {
        api.startFaceCover({
          minMs: Math.max(800, Math.min(holdMs, 1500)),
          holdMs: holdMs,
          maxMs: maxMs
        });
      } catch (e) { /* bỏ qua */ }
      return;
    }
    if (typeof api.playCoverGesture !== 'function') return;
    var mode = name === 'both' ? 'both' : (name === 'womb' ? 'wombtattoo' : 'chest');
    var opts;
    if (phase === 'finish' || phase === 'tick') {
      // Chỉ gia hạn kênh đang fade-in / đang giữ; kênh đã hạ (hoặc chưa kịp lên) thì
      // không dựng lại từ đầu để tránh tay bị giật lên xuống. 'both' tách thành 2
      // kênh độc lập chest / wombtattoo nên xét riêng từng kênh.
      var want = mode === 'both' ? ['chest', 'wombtattoo'] : [mode];
      var modes = [];
      for (var mi = 0; mi < want.length; mi++) {
        var ph = lineActPhase(api, want[mi]);
        if (ph === 'in' || ph === 'hold') modes.push(want[mi]);
      }
      if (!modes.length) return;
      opts = {
        modes: modes, auto: true, reason: 'line', keepFace: true,
        delayMs: 0, inMs: inMs, outMs: outMs,
        holdMs: phase === 'finish' ? LINE_END_HOLD_MS : LINE_TICK_HOLD_MS
      };
    } else {
      opts = {
        mode: mode, auto: true, reason: 'line',
        keepFace: hasFace || lineFaceShieldUp(),
        delayMs: act.delayMs != null ? Number(act.delayMs) : 260,
        inMs: inMs, outMs: outMs,
        holdMs: act.holdMs != null ? Math.max(600, Number(act.holdMs)) : LINE_START_HOLD_MS
      };
    }
    try { api.playCoverGesture(opts); } catch (e) { /* bỏ qua */ }
  }

  function lineSpeechAlive(session) {
    if (!session) return false;
    if (session.fallback) return Date.now() < session.fallbackUntil;
    try {
      var app = window.sparkleApp;
      var q = app && typeof app.getSpeechQueue === 'function' ? app.getSpeechQueue() : null;
      if (!q || !q.speaking || !q.active) return false;
      if (session.speechId != null && q.active.id != null) return q.active.id === session.speechId;
      return true;
    } catch (e) { return false; }
  }

  // mode: 'finish' — câu đọc xong (hoặc bị dừng ngang): hạ màn che mặt nếu có, chốt
  //                   thời gian giữ ngắn cho kênh che bên dưới rồi hạ tay.
  //       'cancel' — huỷ phiên (dọn dẹp): chỉ ngừng theo dõi, không đụng tới tay.
  function lineActionSessionEnd(session, mode) {
    if (!session) return;
    if (session.timer) { clearInterval(session.timer); session.timer = null; }
    if (session.done) return;
    session.done = true;
    if (lineActionSession === session) lineActionSession = null;
    var acts = session.acts || [];
    var i, hasFace = session.hasFace;
    if (hasFace && mode !== 'cancel') endFaceCoverShield(180);
    if (mode === 'finish') {
      for (i = 0; i < acts.length; i++) {
        if (canonicalLineAction(acts[i].name) !== 'face') applyLineAction(acts[i], 'finish', 0, hasFace);
      }
    }
  }

  function lineActionTick(session) {
    if (!session || session.done) return;
    if (!lineSpeechAlive(session)) { lineActionSessionEnd(session, 'finish'); return; }
    var acts = session.acts || [], i;
    for (i = 0; i < acts.length; i++) applyLineAction(acts[i], 'tick', 0, session.hasFace);
  }

  // Câu bắt đầu được đọc: dựng hành động và mở phiên theo dõi tới khi đọc xong.
  function fireLineActions(p, speechId, opts) {
    var acts = normalizeLineActions(p && p.actions);
    if (!acts.length) return;
    if (lineActionSession) lineActionSessionEnd(lineActionSession, 'finish');
    var budget = lineSpeechBudget(p);
    var hasFace = false, i;
    for (i = 0; i < acts.length; i++) {
      if (canonicalLineAction(acts[i].name) === 'face') hasFace = true;
    }
    var session = {
      payload: p, acts: acts, hasFace: hasFace,
      speechId: speechId != null ? speechId : null,
      timer: null, done: false, startedAt: Date.now(),
      fallback: !!(opts && opts.fallbackMs), fallbackUntil: (opts && opts.fallbackMs) ? Date.now() + opts.fallbackMs : 0
    };
    lineActionSession = session;
    // Che mặt trước, rồi mới tới che ngực / bụng dưới để màn che mặt không bị hạ cấp.
    for (i = 0; i < acts.length; i++) {
      if (canonicalLineAction(acts[i].name) === 'face') applyLineAction(acts[i], 'start', budget, hasFace);
    }
    for (i = 0; i < acts.length; i++) {
      if (canonicalLineAction(acts[i].name) !== 'face') applyLineAction(acts[i], 'start', budget, hasFace);
    }
    session.timer = setInterval(function () { lineActionTick(session); }, LINE_TICK_MS);
  }

  // Câu đọc xong (onEnd) → kết thúc phiên hành động gắn với đúng câu đó.
  function finishLineActions(p) {
    var s = lineActionSession;
    if (s && s.payload === p) { lineActionSessionEnd(s, 'finish'); return; }
    var acts = normalizeLineActions(p && p.actions);
    for (var i = 0; i < acts.length; i++) {
      if (canonicalLineAction(acts[i].name) === 'face') { endFaceCoverShield(180); return; }
    }
  }

  function cancelLineActions() {
    if (lineActionSession) lineActionSessionEnd(lineActionSession, 'cancel');
  }

  function speakPayload(p) {
    lastSpokenAt = Date.now();
    try {
      if (window.sparkleApp && typeof window.sparkleApp.sayLine === 'function') {
        // onStart/onEnd fire when the line really begins/ends in the speech queue,
        // so a queued line's cover gesture stays synced with its own voice.
        var holder = { id: null };
        holder.id = window.sparkleApp.sayLine(p.text, {
          expression: p.expression || 'happy',
          speak: true,
          appendToChat: true,
          bounce: true,
          onStart: function () { scheduleCoverAfterSpeech(p); fireLineActions(p, holder.id); },
          onEnd: function () { fireCoverAfterPayloadSpeech(p); finishLineActions(p); }
        });
        if (lineActionSession && lineActionSession.payload === p && holder.id != null) {
          lineActionSession.speechId = holder.id;
        }
      } else {
        scheduleCoverAfterSpeech(p);
        fireLineActions(p, null, { fallbackMs: lineSpeechBudget(p) });
      }
    } catch (e) { /* bỏ qua */ }
  }

  function emitReaction(key, item, detail) {
    if (!item || !item.t) return null;
    // Sự kiện lộ hàng vừa phát phản ứng (outfit / mảnh đồ) ngay trong cùng lượt
    // xử lý → đánh dấu là đã có câu thoại, không cần câu dự phòng.
    if (exposureFlowAt && Date.now() - exposureFlowAt < 350) exposureLineSeen = true;
    var payload = {
      key: key,
      text: item.t,
      expression: item.e || 'happy',
      at: Date.now(),
      detail: detail || null,
      actions: normalizeLineActions(item.a || item.actions)
    };
    lastReaction = payload;
    reactionCount++;
    try {
      window.dispatchEvent(new CustomEvent('sparkle:reaction', { detail: payload }));
    } catch (e) { /* bỏ qua */ }
    var GAP = 950;
    var now = Date.now();
    if (now - lastSpokenAt >= GAP && !pendingTimer) {
      pendingPayload = null;
      speakPayload(payload);
    } else {
      pendingPayload = payload;
      if (!pendingTimer) {
        var wait = Math.max(60, GAP - (now - lastSpokenAt));
        pendingTimer = setTimeout(function () {
          pendingTimer = null;
          if (pendingPayload) {
            var q = pendingPayload;
            pendingPayload = null;
            speakPayload(q);
          }
        }, wait);
      }
    }
    return payload;
  }

  function handleOutfit(d) {
    var model = d.model === 'evanescia' ? 'evanescia' : 'sparkle';
    var table = OUTFIT_LINES[model] || {};
    var list = table[d.outfit] || table[Object.keys(table)[0]];
    return emitReaction('outfit:' + model + ':' + d.outfit, pick('outfit:' + model + ':' + d.outfit, list), d);
  }

  function handleHair(d) {
    if (d.model !== 'sparkle') return null;
    return emitReaction('hair:' + (d.on ? 'on' : 'off'), pick('hair:' + (d.on ? 'on' : 'off'), HAIR_LINES[d.on ? 'on' : 'off']), d);
  }

  function handlePiece(d) {
    var model = d.model === 'evanescia' ? 'evanescia' : 'sparkle';
    var on = d.on === true;
    var spec = PIECE_SPECIFIC[model] && PIECE_SPECIFIC[model][d.piece];
    var list = spec && (on ? spec.on : spec.off);
    var key = 'piece:' + model + ':' + d.piece + ':' + (on ? 'on' : 'off');
    if (list && list.length) {
      return emitReaction(key, pick(key, list), d);
    }
    var fam = d.pieceFamily || d.family || '';
    var fb = (PIECE_FAMILY_FALLBACK[model] && PIECE_FAMILY_FALLBACK[model][fam]) ||
             (PIECE_FAMILY_FALLBACK[model] && PIECE_FAMILY_FALLBACK[model][Object.keys(PIECE_FAMILY_FALLBACK[model])[0]]);
    var fbList = fb && (on ? fb.on : fb.off);
    var item = pick(key, fbList);
    if (item) item = { t: String(item.t).replace(/\{label\}/g, d.label || d.piece || ''), e: item.e, a: item.a };
    return emitReaction(key, item, d);
  }

  function handleReset(d) {
    var model = d.model === 'evanescia' ? 'evanescia' : 'sparkle';
    return emitReaction('reset:' + model, pick('reset:' + model, RESET_LINES[model]), d);
  }

  // ───────────────────────── Đồ chơi & Ấn ký: phản ứng ─────────────────────────

  function emitExtrasLine(key, item, d) {
    if (!item) return null;
    var it = { t: item.t, e: item.e || 'happy', a: item.a };
    return emitReaction(key, it, d);
  }

  function extrasIsDefault(ex) {
    if (!ex) return true;
    if (Number(ex.wombtattoo) || Number(ex.buttmark) || Number(ex.egg) ||
        Number(ex.rub) || Number(ex.penis) || Number(ex.cum)) return false;
    var s = ex.semen || {};
    for (var i = 0; i < EXTRAS_SEMEN_KEYS.length; i++) {
      if (s[EXTRAS_SEMEN_KEYS[i]]) return false;
    }
    return !Number(s.footVariant);
  }

  function extrasCumBucket(n) {
    if (n >= 10) return 'max';
    if (n <= 3) return 'low';
    if (n <= 7) return 'mid';
    return 'high';
  }

  function extrasNoop(group, d) {
    var k = 'extras:noop:' + (group || 'any');
    return emitExtrasLine(k, pick(k, EXTRAS_NOOP_LINES), d);
  }

  function handleExtras(d) {
    var ex = d.extras || {};
    var prev = d.prevExtras || {};
    var det = d.detail || {};
    var group = det.group || '';
    if (det.noop) return extrasNoop(det.group || group, d);

    if (!group) {
      if (det.part) {
        group = 'semen';
      } else if (extrasIsDefault(ex) && !extrasIsDefault(prev)) {
        group = 'reset';
      } else {
        var order = ['wombtattoo', 'buttmark', 'egg', 'rub', 'penis', 'cum', 'semen'];
        for (var oi = 0; oi < order.length; oi++) {
          if (JSON.stringify(ex[order[oi]]) !== JSON.stringify(prev[order[oi]])) { group = order[oi]; break; }
        }
      }
    }
    if (group === 'reset') {
      return emitExtrasLine('extras:reset', pick('extras:reset', EXTRAS_LINES.reset), d);
    }

    // Các nhóm chọn mức: ấn ký / dấu mông / trứng rung.
    if (group === 'wombtattoo' || group === 'buttmark' || group === 'egg') {
      var tbl = EXTRAS_LINES[group];
      var nv = Number(ex[group]) || 0;
      var ov = Number(prev[group]) || 0;
      if (nv === ov) return extrasNoop(group, d);
      if (nv === 0) {
        var k0 = 'extras:' + group + ':off';
        return emitExtrasLine(k0, pick(k0, tbl.off), d);
      }
      if (ov === 0) {
        var kon = 'extras:' + group + ':on:' + nv;
        var listOn = (tbl.on && tbl.on[nv]) || (tbl.on && tbl.on[1]) || tbl.change;
        return emitExtrasLine(kon, pick(kon, listOn), d);
      }
      var kch = 'extras:' + group + ':change:' + ov + '>' + nv;
      var listCh = tbl.change || (tbl.on && (tbl.on[nv] || tbl.on[1])) || tbl.off;
      return emitExtrasLine(kch, pick(kch, listCh), d);
    }

    // Các nhóm bật/tắt: bôi trơn / dương vật.
    if (group === 'rub' || group === 'penis') {
      var on = Number(ex[group]) === 1;
      var gTbl = EXTRAS_LINES[group];
      var gKey = 'extras:' + group + ':' + (on ? 'on' : 'off');
      var gPool = gTbl && (on ? gTbl.on : gTbl.off);
      if (gPool) return emitExtrasLine(gKey, pick(gKey, gPool), d);
      return extrasNoop(group, d);
    }

    // Mức cum 0..10.
    if (group === 'cum') {
      var cn = Number(ex.cum) || 0;
      var cp = Number(prev.cum) || 0;
      if (cn === cp) return extrasNoop('cum', d);
      var bucket = cn === 0 ? 'off' : extrasCumBucket(cn);
      var cKey = 'extras:cum:' + bucket;
      return emitExtrasLine(cKey, pick(cKey, EXTRAS_LINES.cum[bucket]), d);
    }

    // Chất lỏng theo từng bộ phận.
    if (group === 'semen') {
      var s = ex.semen || {};
      var ps = prev.semen || {};
      var ons = [];
      var offs = [];
      var i, key;
      for (i = 0; i < EXTRAS_SEMEN_KEYS.length; i++) {
        key = EXTRAS_SEMEN_KEYS[i];
        if (!!s[key] !== !!ps[key]) { if (s[key]) ons.push(key); else offs.push(key); }
      }
      if (!ons.length && !offs.length) {
        if (det.part === 'footVariant' || (!!s.footVariant !== !!ps.footVariant)) {
          var fv = Number(s.footVariant) || 0;
          var fKey = 'extras:semenFoot:' + (fv ? 'high' : 'normal');
          return emitExtrasLine(fKey, pick(fKey, EXTRAS_LINES.semenFoot[fv ? 'high' : 'normal']), d);
        }
        if (det.part && det.part !== 'footVariant') {
          var dpKey = 'extras:semen:' + (s[det.part] ? 'on' : 'off') + ':' + det.part;
          var dpList = s[det.part] ? EXTRAS_LINES.semen.on[det.part] : EXTRAS_LINES.semen.off[det.part];
          return emitExtrasLine(dpKey, pick(dpKey, dpList), d);
        }
        return extrasNoop('semen', d);
      }
      if (ons.length === 1 && !offs.length) {
        var sk = 'extras:semen:on:' + ons[0];
        return emitExtrasLine(sk, pick(sk, EXTRAS_LINES.semen.on[ons[0]]), d);
      }
      var remain = 0;
      for (i = 0; i < EXTRAS_SEMEN_KEYS.length; i++) {
        if (s[EXTRAS_SEMEN_KEYS[i]]) remain++;
      }
      if (offs.length === 1 && !ons.length && remain > 0) {
        var soKey = 'extras:semen:off:' + offs[0];
        return emitExtrasLine(soKey, pick(soKey, EXTRAS_LINES.semen.off[offs[0]]), d);
      }
      if (ons.length && !offs.length) {
        var kmKey = 'extras:semen:multiOn';
        return emitExtrasLine(kmKey, pick(kmKey, EXTRAS_LINES.semen.multiOn), d);
      }
      if (!remain && !Number(s.footVariant)) {
        var kclr = 'extras:semen:cleared';
        return emitExtrasLine(kclr, pick(kclr, EXTRAS_LINES.semen.cleared), d);
      }
      var kmoKey = 'extras:semen:multiOff';
      return emitExtrasLine(kmoKey, pick(kmoKey, EXTRAS_LINES.semen.multiOff), d);
    }

    return emitExtrasLine('extras:any', pick('extras:any', EXTRAS_LINES.reset), d);
  }

  function handleGesture(d) {
    var kind = (d && d.gesture) === 'touch' ? 'touch' : 'cover';
    var key = 'gesture:' + kind;
    return emitReaction(key, pick(key, EXTRAS_LINES.gesture[kind]), d);
  }

  // ───────────────────────── Che ngực / bụng dưới khi lộ hàng ─────────────────────────
  // Khi Sparkle ở trạng thái hở ngực / lộ bộ phận nhạy cảm (khỏa thân, bị cởi áo,
  // đồ lót...): câu thoại phản ứng có sẵn (của bộ / mảnh vừa thay đổi) được đọc lên,
  // trong lúc đọc tay trái đưa lên che mặt ngại ngùng giống clip; đọc xong tay hạ
  // xuống che ngực (tay trái vắt ngang, lòng bàn tay áp và các ngón ôm bầu ngực phải)
  // và / hoặc bàn tay phải hạ xuống che bụng dưới rồi giữ tư thế đó.

  var coverPending = false;
  var coverTimer = null;
  var coverFallbackTimer = null;
  var lastExposureKey = '';
  // Dòng chảy "lộ hàng": che mặt trong lúc đọc câu thoại → hạ tay che ngực /
  // bụng dưới. exposureFlowSeq đánh dấu lượt hiện tại; nếu không có phản ứng
  // nào được phát trong ~0.45s thì tự chọn một câu từ pool thoại sẵn có.
  var exposureFlowSeq = 0;
  var exposureFlowAt = 0;
  var exposureLineSeen = false;
  var exposureSpeechTimer = null;
  var exposureFallbackTimer = null;
  var exposureLinesCache = null;
  var lastOutfitEventAt = 0;

  // ───────────────────────── Ẩn đồ tạm thời (không kích hoạt phản ứng) ─────────────────────────
  // Khi game ẩn tạm đồ lót (vd lúc vắt Sữa Hanabi) các mảnh đó vẫn được tính là
  // ĐANG MẶC trong mọi phép tính lộ hàng / nhắc nhở, đồng thời mọi thay đổi
  // trang phục trong lúc ẩn đều bị bỏ qua: không thoại, không cử chỉ che ngực /
  // che chỗ hiểm, không hẹn giờ nhắc khéo.
  var tempConceal = { active: false, pieces: [], startedAt: 0 };

  function effectivePiecesFor(st, fam) {
    var pcs = (st && st.pieces && st.pieces[fam]) || {};
    if (!tempConceal.active || !tempConceal.pieces || !tempConceal.pieces.length) return pcs;
    var copy = null;
    for (var i = 0; i < tempConceal.pieces.length; i++) {
      var it = tempConceal.pieces[i];
      if (!it || it.family !== fam || it.wasOn === false) continue;
      if (!copy) {
        copy = {};
        for (var k in pcs) if (Object.prototype.hasOwnProperty.call(pcs, k)) copy[k] = pcs[k];
      }
      copy[it.piece] = true;
    }
    return copy || pcs;
  }

  function getTempConceal() {
    return {
      active: !!tempConceal.active,
      startedAt: tempConceal.startedAt || 0,
      pieces: (tempConceal.pieces || []).map(function (x) {
        return { family: x.family || '', piece: x.piece, wasOn: x.wasOn !== false };
      })
    };
  }

  function beginTempConceal(items) {
    var list = [];
    (items || []).forEach(function (it) {
      if (it && it.piece) list.push({ family: it.family || '', piece: String(it.piece), wasOn: it.wasOn !== false });
    });
    tempConceal.active = true;
    tempConceal.pieces = list;
    tempConceal.startedAt = Date.now();
    // Tạm dừng đồng hồ nhắc khéo trong lúc ẩn đồ (giữ nguyên số lần đã nhắc).
    if (reminder.timer) clearReminderTimer();
    return getTempConceal();
  }

  function endTempConceal() {
    if (!tempConceal.active) return getTempConceal();
    tempConceal.active = false;
    tempConceal.pieces = [];
    tempConceal.startedAt = 0;
    // Trở lại nhịp nhắc khéo nếu Sparkle thật sự đang thiếu đồ lót.
    try { syncReminder(null); } catch (e) { /* bỏ qua */ }
    return getTempConceal();
  }

  // Trạng thái hở hang của Sparkle theo từng bộ trang phục (khớp với
  // computeCoverExposure() trong mmd_controller.js):
  //   • khỏa thân            → che ngực + che bụng dưới (cả hai)
  //   • phoenix              → BikiniTop tắt = che ngực, BikiniBottom tắt = che bụng dưới
  //   • default / succubus / undead → tắt đồ lót/quần lót = cả hai; hở ngực = che ngực
  function sparkleExposureState() {
    var res = {
      chest: false, womb: false, active: false, mode: '', pantiesOff: false,
      profile: '', family: '', outfit: '', reasons: []
    };
    var panel = window.SparxieOutfitPanel;
    if (!panel || typeof panel.getState !== 'function') return res;
    try {
      var profile = (typeof panel.getProfile === 'function') ? panel.getProfile() : 'sparkle';
      res.profile = profile;
      if (profile !== 'sparkle') return res;
      var st = panel.getState();
      if (!st) return res;
      var fam = st.family || 'default';
      res.family = fam;
      res.outfit = st.outfit || '';
      var pcs = effectivePiecesFor(st, fam);
      var chest = false, womb = false, pantiesOff = false;
      if (st.outfit === 'nude' || fam === 'nude') {
        chest = true; womb = true; pantiesOff = true;
        res.reasons.push('nude');
      } else if (fam === 'phoenix') {
        chest = pcs.BikiniTop === false;
        womb = pcs.BikiniBottom === false;
        pantiesOff = womb;
        if (chest) res.reasons.push('BikiniTop');
        if (womb) res.reasons.push('BikiniBottom');
      } else {
        if (fam === 'default') {
          pantiesOff = pcs.Innerwear === false;
          chest = pantiesOff || !(pcs.Innerwear === true || pcs.Top === true);
        } else if (fam === 'succubus') {
          pantiesOff = pcs.Skirt_Panties === false;
          chest = pantiesOff || pcs.Top_Bra_Belt !== true;
        } else if (fam === 'undead') {
          pantiesOff = pcs.Panty === false;
          chest = pantiesOff || !(pcs.DressTop === true || pcs.Capelet === true || pcs.OfudaSling === true);
        }
        womb = pantiesOff;
        if (pantiesOff) res.reasons.push('pantiesOff');
        if (chest && !pantiesOff) res.reasons.push('chest');
      }
      res.chest = !!chest;
      res.womb = !!womb;
      res.pantiesOff = !!pantiesOff;
      res.active = res.chest || res.womb;
      res.mode = res.chest && res.womb ? 'both' : (res.chest ? 'chest' : (res.womb ? 'wombtattoo' : ''));
    } catch (e) { /* bỏ qua */ }
    return res;
  }

  function sparkleChestExposed() {
    return !!sparkleExposureState().chest;
  }

  // Che bụng dưới / vùng kín ngay lập tức (kênh wombtattoo độc lập, không đụng
  // tới kênh che ngực nếu tay trái đang che).
  function fireWombCoverGesture(reason, opts) {
    var api = window.sparkleMMD;
    if (!api || typeof api.playCoverGesture !== 'function') return null;
    var o = Object.assign({ mode: 'wombtattoo', auto: true, reason: reason || 'intimate' }, opts || {});
    try { return api.playCoverGesture(o); } catch (e) { return null; }
  }

  function extrasChangedGroup(d) {
    var det = (d && d.detail) || {};
    if (det.group) return det.group;
    if (det.part) return 'semen';
    var ex = (d && d.extras) || {};
    var prev = (d && d.prevExtras) || {};
    var order = ['wombtattoo', 'buttmark', 'egg', 'rub', 'penis', 'cum', 'semen'];
    for (var i = 0; i < order.length; i++) {
      if (JSON.stringify(ex[order[i]]) !== JSON.stringify(prev[order[i]])) return order[i];
    }
    return '';
  }

  // Điều khiển liên quan đến vùng kín: thanh trượt VaginaOpen / AnusOpen, mức
  // "Mức cum", "Ấn ký" (wombtattoo), "trứng rung" (egg) và bôi tinh dịch vào
  // vùng kín (semen.vagina bật lên) → tự động chạy động tác che bụng dưới.
  function intimateTriggerReason(d) {
    if (!d) return '';
    if (d.model && d.model !== 'sparkle') return '';
    if (d.kind === 'slider') {
      if (d.slider === 'vaginaOpen' || d.slider === 'anusOpen') {
        if (Number(d.value) !== Number(d.prevValue)) return d.slider;
      }
      return '';
    }
    if (d.kind === 'extras') {
      var det = d.detail || {};
      if (det.noop) return '';
      var group = extrasChangedGroup(d);
      var ex = d.extras || {};
      var prev = d.prevExtras || {};
      if (group === 'wombtattoo' || group === 'egg') {
        // Bật / đổi mức ấn ký hoặc trứng rung (tắt về 0 thì không cần che).
        if (JSON.stringify(ex[group]) !== JSON.stringify(prev[group]) && Number(ex[group]) > 0) return group;
        return '';
      }
      if (group === 'cum') {
        if (JSON.stringify(ex[group]) !== JSON.stringify(prev[group])) return group;
        return '';
      }
      if (group === 'semen') {
        var s = ex.semen || {}, ps = prev.semen || {};
        if (s.vagina && !ps.vagina) return 'semen:vagina';
        return '';
      }
    }
    return '';
  }

  function maybeAutoWombCover(d) {
    var reason = intimateTriggerReason(d);
    if (!reason) return null;
    var panel = window.SparxieOutfitPanel;
    if (panel && typeof panel.getProfile === 'function' && panel.getProfile() !== 'sparkle') return null;
    return fireWombCoverGesture(reason);
  }

  function estimateSpeechMs(text) {
    var len = String(text || '').replace(/\s+/g, ' ').trim().length;
    return Math.max(1500, Math.min(6000, Math.round(len * 65)));
  }

  function clearCoverTimers() {
    if (coverTimer) { clearTimeout(coverTimer); coverTimer = null; }
    if (coverFallbackTimer) { clearTimeout(coverFallbackTimer); coverFallbackTimer = null; }
  }

  // Stop only the channels that were started automatically by outfit exposure:
  // a manual "Che ngực"/womb gesture or an intimate-control trigger is kept.
  function stopExposureCover(ex) {
    var api = window.sparkleMMD;
    if (!api || typeof api.getCoverGestureState !== 'function' || typeof api.stopCoverGesture !== 'function') return;
    var gs = null;
    try { gs = api.getCoverGestureState(); } catch (e) { return; }
    var chs = (gs && gs.channels) || {};
    var modes = [];
    function isExposureChannel(ch) { return !!(ch && ch.auto && (ch.reason === 'exposure' || ch.reason === 'line')); }
    if (isExposureChannel(chs.chest) && (!ex || !ex.chest)) modes.push('chest');
    if (isExposureChannel(chs.wombtattoo) && (!ex || !ex.womb)) modes.push('wombtattoo');
    if (modes.length) {
      try { api.stopCoverGesture({ modes: modes }); } catch (e) { /* bỏ qua */ }
    }
  }

  // Apply the cover gesture matching the current exposure state right away:
  // the controller keeps channels already covering (extends their hold) and only
  // starts the missing ones, so both hands come up together for 'both'.
  function applyExposureCover(ex) {
    var api = window.sparkleMMD;
    if (!api || typeof api.playCoverGesture !== 'function') return null;
    if (tempConceal.active) return null;
    if (!ex || !ex.active || !ex.mode) return null;
    try {
      return api.playCoverGesture({ mode: ex.mode, auto: true, reason: 'exposure' });
    } catch (e) { return null; }
  }

  // Tay trái đưa lên che mặt (ngại ngùng) trong lúc đọc câu thoại phản ứng,
  // giống đoạn đầu clip; controller tự giữ tay ở đó chừng nào còn đang nói.
  function startFaceCoverShield() {
    var api = window.sparkleMMD;
    if (!api || typeof api.startFaceCover !== 'function') return null;
    if (tempConceal.active) return null;
    try { return api.startFaceCover({ minMs: 1500, holdMs: 2400, maxMs: 14000 }); } catch (e) { return null; }
  }

  // Câu thoại vừa đọc xong: hạ tay che mặt để chuyển sang tư thế che ngực / bụng dưới.
  function endFaceCoverShield(delayMs) {
    var api = window.sparkleMMD;
    if (!api || typeof api.endFaceCover !== 'function') return false;
    try { return api.endFaceCover(delayMs == null ? 180 : delayMs); } catch (e) { return false; }
  }

  function stopFaceCoverShield() {
    var api = window.sparkleMMD;
    if (!api || typeof api.stopFaceCover !== 'function') return false;
    try { return api.stopFaceCover(); } catch (e) { return false; }
  }

  function exposureKeyOf(ex) {
    if (!ex || !ex.active) return '';
    return (ex.mode || '') + ':' + (ex.reasons || []).join(',');
  }

  // Đang có câu thoại nào đọc / chờ đọc không?
  function speechBusyNow() {
    if (pendingPayload || pendingTimer) return true;
    try {
      var app = window.sparkleApp;
      if (app) {
        if (typeof app.isSpeaking === 'function' && app.isSpeaking()) return true;
        if (typeof app.getSpeechQueue === 'function') {
          var q = app.getSpeechQueue();
          if (q && (q.isSpeaking || (q.pending && q.pending.length))) return true;
        }
      }
    } catch (e) { /* bỏ qua */ }
    return false;
  }

  // Câu dự phòng khi lộ hàng mà sự kiện không phát kèm phản ứng nào: lấy từ
  // đúng các pool thoại có sẵn (Nude, BikiniTop / BikiniBottom, Innerwear).
  function exposureFallbackPools() {
    if (exposureLinesCache) return exposureLinesCache;
    var sp = (OUTFIT_LINES && OUTFIT_LINES.sparkle) || {};
    var ps = (PIECE_SPECIFIC && PIECE_SPECIFIC.sparkle) || {};
    function own(list) { return Array.isArray(list) ? list : []; }
    var inner = own(ps.Innerwear && ps.Innerwear.off);
    exposureLinesCache = {
      both: own(sp.nude),
      chest: own(ps.BikiniTop && ps.BikiniTop.off).concat(inner),
      womb: own(ps.BikiniBottom && ps.BikiniBottom.off).concat(inner)
    };
    return exposureLinesCache;
  }

  function pickExposureFallbackLine(ex) {
    var pools = exposureFallbackPools();
    var key = ex && ex.chest && ex.womb ? 'both' : (ex && ex.chest ? 'chest' : 'womb');
    var list = pools[key];
    if ((!list || !list.length) && pools.both && pools.both.length) { key = 'both'; list = pools.both; }
    if (!list || !list.length) return null;
    return pick('exposure:fallback:' + key, list);
  }

  function clearExposureFallback() {
    exposureFlowSeq++;
    if (exposureFallbackTimer) { clearTimeout(exposureFallbackTimer); exposureFallbackTimer = null; }
    if (exposureSpeechTimer) { clearTimeout(exposureSpeechTimer); exposureSpeechTimer = null; }
    exposureLineSeen = false;
  }

  // Nếu sau ~0.45s kể từ lúc lộ hàng vẫn chưa có câu thoại nào được phát, tự
  // nói một câu từ pool sẵn có để màn che mặt luôn đi kèm lời thoại rồi mới hạ
  // tay xuống thực hiện động tác che ngực / bụng dưới như clip.
  function armExposureSpeechFallback() {
    var seq = exposureFlowSeq;
    if (exposureFallbackTimer) { clearTimeout(exposureFallbackTimer); exposureFallbackTimer = null; }
    exposureFallbackTimer = setTimeout(function () {
      exposureFallbackTimer = null;
      if (seq !== exposureFlowSeq) return;
      if (tempConceal.active) return;
      if (exposureLineSeen || speechBusyNow()) return;
      var exNow = sparkleExposureState();
      if (!exNow.active) return;
      var item = pickExposureFallbackLine(exNow);
      if (item) {
        emitReaction('exposure:fallback:' + exNow.mode, item, {
          kind: 'exposureFallback', model: 'sparkle', mode: exNow.mode
        });
      }
    }, 450);
  }

  // Đang có ván Đoán Tay chơi dở? Trong lúc chơi phải để nhân vật chơi hết ván
  // hiện tại rồi mới che lại (không bật tư thế che giữa chừng làm vướng VMD).
  function guessRoundBusyNow() {
    try {
      var gh = window.sparkleGuessHand;
      if (!gh) return false;
      if (typeof gh.isBusy === 'function') return !!gh.isBusy();
      if (typeof gh.getState === 'function') {
        var st = gh.getState();
        return !!(st && (st.busy || st.phase !== 'idle'));
      }
    } catch (_) {}
    return false;
  }

  function fireCoverGestureIfExposed() {
    coverTimer = null;
    if (!coverPending) return;
    // Đang ẩn đồ tạm thời (vắt Sữa Hanabi) → hoãn lại, không kích hoạt che.
    if (tempConceal.active) {
      coverTimer = setTimeout(fireCoverGestureIfExposed, 250);
      return;
    }
    var ex = sparkleExposureState();
    if (!ex.active) { coverPending = false; clearCoverTimers(); stopFaceCoverShield(); return; }
    // Ván Đoán Tay đang chơi → hoãn lại, thử lại sau cho đến khi ván kết thúc.
    if (guessRoundBusyNow()) {
      coverTimer = setTimeout(fireCoverGestureIfExposed, 250);
      return;
    }
    if (pendingPayload || pendingTimer) {
      // Một câu phản ứng khác đang chờ đọc: hẹn lại ngắn thay vì bỏ mất cử chỉ.
      coverTimer = setTimeout(fireCoverGestureIfExposed, 250);
      return;
    }
    coverPending = false;
    if (coverFallbackTimer) { clearTimeout(coverFallbackTimer); coverFallbackTimer = null; }
    // Chọn kênh theo đúng trạng thái hở hang hiện tại: che ngực, che bụng dưới hoặc cả hai.
    // Nếu tay đang che sẵn thì controller giữ nguyên và chỉ kéo dài thời gian giữ.
    applyExposureCover(ex);
  }

  function scheduleCoverAfterSpeech(p) {
    if (!coverPending || !sparkleExposureState().active) return;
    var det = (p && p.detail) || {};
    if (det.kind === 'gesture' || det.coverGesture === true || det.gesture) return;
    var wait = estimateSpeechMs(p && p.text ? p.text : '') + 320;
    if (coverFallbackTimer) { clearTimeout(coverFallbackTimer); coverFallbackTimer = null; }
    if (coverTimer) clearTimeout(coverTimer);
    coverTimer = setTimeout(fireCoverGestureIfExposed, wait);
  }

  // The queued line finished speaking: cover right after a short pause instead of
  // relying on the estimated-duration timer above.
  function fireCoverAfterPayloadSpeech(p) {
    if (!coverPending || !sparkleExposureState().active) return;
    var det = (p && p.detail) || {};
    if (det.kind === 'gesture' || det.coverGesture === true || det.gesture) return;
    if (coverFallbackTimer) { clearTimeout(coverFallbackTimer); coverFallbackTimer = null; }
    if (coverTimer) clearTimeout(coverTimer);
    // Hết câu thoại → hạ tay che mặt, chuyển sang tư thế che ngực / bụng dưới.
    endFaceCoverShield(180);
    coverTimer = setTimeout(fireCoverGestureIfExposed, 320);
  }

  // Bắt đầu một lượt lộ hàng: khởi động kênh che ngay (để giữ đúng thời lượng
  // và để audit / sự kiện khác thấy tay đang che), đồng thời đưa tay trái lên
  // che mặt trong lúc câu thoại phản ứng được đọc; đọc xong tay hạ xuống che
  // ngực theo kênh chest, còn kênh bụng dưới thì tay phải đã ở tư thế che sẵn.
  function startExposureFlow(ex) {
    var key = exposureKeyOf(ex);
    var changed = key !== lastExposureKey;
    lastExposureKey = key;
    coverPending = true;
    stopExposureCover(ex); // đổi trạng thái (vd cả hai → chỉ ngực) thì hạ tay không cần thiết
    var guessBusy = guessRoundBusyNow();
    if (guessBusy) {
      // Đang chơi Đoán Tay: hoãn che lại đến khi ván hiện tại kết thúc.
      if (coverTimer) { clearTimeout(coverTimer); coverTimer = null; }
      coverTimer = setTimeout(fireCoverGestureIfExposed, 250);
    } else {
      applyExposureCover(ex);
    }
    if (changed) {
      exposureFlowAt = Date.now();
      exposureLineSeen = false;
      if (!guessBusy) startFaceCoverShield();
      armExposureSpeechFallback();
    }
  }

  function clearExposureFlow() {
    coverPending = false;
    clearCoverTimers();
    clearExposureFallback();
    lastExposureKey = '';
  }

  function noteExposureChange(d) {
    if (!d) return;
    if (d.kind === 'extras' || d.kind === 'hair' || d.kind === 'slider' || d.kind === 'gesture') return;
    lastOutfitEventAt = Date.now();
    if (d.model && d.model !== 'sparkle') {
      clearExposureFlow();
      stopExposureCover(null);
      stopFaceCoverShield();
      return;
    }
    var ex = sparkleExposureState();
    if (!ex.active) {
      clearExposureFlow();
      stopExposureCover(null); // mặc lại đồ / che lại → hạ tay ngay
      stopFaceCoverShield();
      return;
    }
    startExposureFlow(ex);
  }

  // Nếu app mở lên đã ở sẵn trạng thái lộ hàng (lưu từ lần trước) và không có
  // thao tác nào khác: vẫn nói một câu thoại rồi thực hiện cử chỉ che như clip.
  try {
    setTimeout(function () {
      if (Date.now() - lastOutfitEventAt < 1500) return;
      var ex = sparkleExposureState();
      if (!ex.active) return;
      if (speechBusyNow()) return;
      var api = window.sparkleMMD;
      if (api && typeof api.getCoverGestureState === 'function') {
        var gs = null;
        try { gs = api.getCoverGestureState(); } catch (e) { gs = null; }
        if (gs && gs.active) return;
      }
      startExposureFlow(ex);
    }, 1800);
  } catch (e) { /* bỏ qua */ }

  function flushSlider(key) {
    sliderTimers[key] = null;
    var latest = sliderLatest[key];
    var first = sliderFirst[key];
    sliderLatest[key] = null;
    sliderFirst[key] = null;
    if (!latest || first === undefined || latest.value === first) return null;
    var model = latest.model === 'evanescia' ? 'evanescia' : 'sparkle';
    var table = SLIDER_LINES[model] && SLIDER_LINES[model][key];
    if (!table) return null;
    var up = latest.value > first;
    var val = latest.value;
    var list;
    var kind;
    if (val >= 100) { list = table.max || table.up; kind = 'max'; }
    else if (val <= 0) { list = table.zero || table.down; kind = 'zero'; }
    else if (up) { list = table.up; kind = 'up'; }
    else { list = table.down; kind = 'down'; }
    var rkey = 'slider:' + model + ':' + key + ':' + kind;
    var d = Object.assign({}, latest, { kind: kind, direction: up ? 'up' : 'down', prevValue: first });
    return emitReaction(rkey, pick(rkey, list), d);
  }

  function handleSlider(d) {
    var key = d.slider;
    if (!key) return;
    if (sliderFirst[key] === undefined) sliderFirst[key] = d.prevValue;
    sliderLatest[key] = {
      model: d.model, slider: key, label: d.sliderLabel, value: d.value
    };
    if (sliderTimers[key]) clearTimeout(sliderTimers[key]);
    sliderTimers[key] = setTimeout(function () { flushSlider(key); }, 460);
  }

  // ───────────────────────── Nhắc khéo khi thiếu quần lót / đồ lót / Đại Ofuda ─────────────────────────
  // Khi Sparkle bị tháo đồ lót / quần lót / Đại Ofuda (hoặc ở bộ Nude) quá một lúc mà
  // vẫn chưa được mặc lại, nhân vật sẽ ngại ngùng nhắc khéo / nài nỉ người dùng mặc
  // lại cho mình. Ngừng nhắc ngay khi được che lại (hoặc đổi bộ có đồ lót).

  var REMINDER_FIRST_MS = 15000;
  var REMINDER_REPEAT_MS = [30000, 35000, 45000, 50000, 55000, 60000, 60000, 60000, 60000];
  var REMINDER_MAX = 10;
  var REMINDER_LINES = {
    sparkle: [
      // Stage 0 — nhắc khéo, ngại ngùng
      [
        L('Ơ... cậu ơi, mình đang không có quần lót đó... cậu lấy giúp mình mặc vào đi mà...', 'shy', 'womb'),
        L('Khoan... cứ để mình thiếu đồ lót lâu vậy, mình ngại quá... cậu mặc lại giúp mình nhé?', 'shy'),
        L('Cậu ơi... mình cứ thấy trống trải không yên... mặc lại đồ lót cho mình đi mà~', 'shy', 'womb'),
        L('Nè... cậu định để mình không mặc gì che chắn mãi sao... lấy quần lót cho mình mặc đi...', 'shy'),
        L('Hức... gió lùa vào chỗ nhạy cảm làm mình cứ phải khép chân lại... cậu mặc đồ lót lại cho mình đi...', 'shy', 'womb'),
        L('Cậu có thấy mình đang đứng ngại muốn chết không... đồ lót của mình đâu rồi...', 'shy', 'face'),
        L('Không có đồ lót che chắn... mình cứ cảm giác như cậu đang nhìn thấy hết vậy đó... mau mặc lại giúp mình đi...', 'shy', 'both'),
        L('Cậu ơi... mình xin đó, mặc lại quần lót cho mình đi... cứ hở hang thế này mình không tập trung nổi...', 'shy'),
        L('Khoan đã... cậu định để mình thiếu đồ lót đến bao giờ nữa... mình thấy nhạy cảm lắm rồi đó...', 'shy'),
        L('N-nè... cái chỗ nhạy cảm ấy... không có gì che thật sự rất kỳ... cậu giúp mình mặc lại đi mà...', 'shy', ['face', 'womb'])
      ],
      // Stage 1 — nài nỉ, mất bình tĩnh
      [
        L('Cậu ơi... vẫn chưa mặc cho mình sao... mình cứ phải che suốt thế này mỏi hết cả tay rồi...', 'shy', 'both'),
        L('Nè nè... cậu định để mình như vậy thật hả? Mau mặc quần lót cho mình đi, ngại lắm rồi đó!', 'shy'),
        L('Huhu... cậu nhìn đủ chưa... mặc đồ lót lại cho mình đi, mình xin cậu đó...', 'shy', ['face', 'womb']),
        L('Cậu không thấy mình đang ngại lắm sao... mặc đồ lót cho mình đi mà, đừng để lâu nữa...', 'shy'),
        L('Trời ơi... lâu vậy rồi mà cậu vẫn chưa mặc lại cho mình... tay mình che không nổi nữa rồi...', 'shy', 'both'),
        L('Cậu ơi... mình đứng kiểu này muốn xỉu luôn á... lấy đồ lót lại cho mình đi mà...', 'shy', ['face', 'womb']),
        L('Năn nỉ cậu đó... mặc quần lót vào giúp mình đi... mình không dám nhìn cậu luôn...', 'shy', 'face'),
        L('Cậu cứ để mình hở hang lâu vậy... lỡ có ai khác nhìn thấy thì sao... nhanh lên mà~', 'shy', 'both'),
        L('Huhu... mình thấy mình nhạy cảm hết cả người rồi... mặc lại đồ lót cho mình đi...', 'shy', 'womb'),
        L('Cậu không thương mình chút nào hả... người ta ngại muốn khóc rồi mà cậu vẫn chưa chịu mặc giúp...', 'shy')
      ],
      // Stage 2 — táo bạo, trêu lại, thách thức
      [
        L('Cậu không mặc cho mình thì... mình tự mặc đó! Nhưng mà cậu phải quay mặt đi nghe chưa!', 'smug', 'face'),
        L('Thật là... cậu cứ trêu mình mãi... lần sau mình sẽ tự mặc lại, không cho cậu thấy nữa đâu!', 'smug'),
        L('Hừ... đồ lót của mình đâu rồi? Cậu cất đi rồi đúng không? Trả đây cho mình mau!', 'surprised'),
        L('Mình hờn đó nha... người ta đứng không có gì che chắn, kêu mặc lại cũng không nghe...', 'sad', 'womb'),
        L('Cậu thích ngắm mình không che chắn đến vậy hả... Nếu muốn thì lại gần mà nhìn, nhưng nhớ chịu trách nhiệm đó nha...', 'smug'),
        L('Hừm... cậu cứ để mình thiếu đồ lót lâu vậy... hay là cậu đang cố tình muốn thấy mình ngại chết đi đây?', 'smug'),
        L('Nè... cậu còn không mặc lại cho mình, mình sẽ đứng nguyên như vậy cho cậu nhìn cho đã đó... đồ ngốc...', 'wink'),
        L('Cậu thấy mình cứ phải lấy tay che chỗ nhạy cảm thế này vui lắm hả... muốn mình bỏ tay xuống luôn không?', 'smug', 'chest'),
        L('Hừ... nếu cậu đã muốn ngắm kỹ đến vậy thì... cứ nhìn đi, nhưng mà cấm cậu lại gần đột ngột đó nha...', 'shy'),
        L('Trời ơi... cậu làm mình nóng hết cả người rồi... mặc đồ lót lại mau, hoặc là... cứ để vậy đi...', 'shy'),
        L('Cậu không định mặc lại cho mình thật à... được thôi, nhưng mình mà lạnh là mình chui vào lòng cậu đó nha...', 'wink'),
        L('Thật tình... người ta thiếu mỗi cái quần lót thôi mà cậu cứ nhìn như muốn ăn tươi nuốt sống vậy... mặc lại giúp đi mà~', 'smug', 'womb')
      ],
      // Stage 3 — càng lâu càng táo bạo / hờn dỗi
      [
        L('Cậu ơi... cậu định để mình như vậy cả ngày thật hả? Mình tự mặc lại đó... nhưng mà cậu phải dỗ mình trước đã!', 'smug'),
        L('Hừ... nhìn đủ chưa? Mình mà tự mặc đồ lót lại thì cậu đừng hòng thấy nữa đâu!', 'smug'),
        L('Thật hết nói nổi... người ta đứng trần trụi thế này mà cậu vẫn ngồi yên được... mau lại đây mặc giúp mình!', 'surprised', 'both'),
        L('Nếu cậu còn không chịu mặc lại cho mình... thì mình... mình sẽ kéo cậu lại gần đó, liệu hồn nha!', 'smug'),
        L('Cậu thích nhìn lắm nhỉ... được rồi, hôm nay mình chiều cậu một lần, nhưng xong rồi mình sẽ mặc lại và bắt cậu quay mặt đi!', 'wink'),
        L('Hừ... cậu cứ để chỗ nhạy cảm của mình lộ ra lâu vậy... làm mình vừa ngại vừa tức... lại đây ngay!', 'angry', ['face', 'womb']),
        L('Mình giận thật rồi đó nha... không thèm nói chuyện với cậu nữa đâu... trừ khi cậu mặc lại đồ lót cho mình...', 'sad', 'face'),
        L('Cậu mà còn trêu mình kiểu này nữa... mình sẽ không để cậu yên đâu đó... nhanh mặc lại đi mà~', 'smug'),
        L('Hic... mình đứng muốn mỏi nhừ cả chân rồi... cậu có chịu mặc lại cho mình không thì bảo...', 'sad'),
        L('Cậu đúng là đồ trêu người... được rồi, nhìn thêm chút nữa đi, rồi mình phải mặc lại thôi... cậu cũng phải giúp một tay đó!', 'wink')
      ]
    ]
  };

  var reminder = {
    timer: null,
    count: 0,
    nextAt: 0,
    ofudaExposed: false
  };

  function sparkleUndiesState() {
    var panel = window.SparxieOutfitPanel;
    if (!panel || typeof panel.getState !== 'function') return null;
    var profile = (typeof panel.getProfile === 'function') ? panel.getProfile() : 'sparkle';
    if (profile !== 'sparkle') return { uncovered: false, profile: profile };
    var st = null;
    try { st = panel.getState(); } catch (e) { return null; }
    if (!st) return null;
    var fam = st.family || 'default';
    var pcs = effectivePiecesFor(st, fam);
    var uncovered = false;
    if (st.outfit === 'nude') {
      uncovered = true;
    } else if (fam === 'default') {
      uncovered = pcs.Innerwear === false;
    } else if (fam === 'succubus') {
      uncovered = pcs.Skirt_Panties === false;
    } else if (fam === 'undead') {
      uncovered = pcs.Panty === false || reminder.ofudaExposed === true;
    } else if (fam === 'phoenix') {
      uncovered = pcs.BikiniBottom === false;
    }
    return {
      uncovered: uncovered, profile: profile, family: fam, outfit: st.outfit,
      ofudaExposed: reminder.ofudaExposed === true
    };
  }

  function clearReminderTimer() {
    if (reminder.timer) { clearTimeout(reminder.timer); reminder.timer = null; }
    reminder.nextAt = 0;
  }

  function cancelReminder() {
    clearReminderTimer();
    reminder.count = 0;
  }

  function scheduleReminder(ms) {
    clearReminderTimer();
    var wait = Math.max(500, ms);
    reminder.nextAt = Date.now() + wait;
    reminder.timer = setTimeout(onReminderTimer, wait);
  }

  // Mini-game đang có ván chơi dở (Kéo – Búa – Bao / Đoán Tay) → không chen lời nhắc / idle.
  function miniGameBusy() {
    try {
      if (window.sparkleWager && typeof window.sparkleWager.isBlockingAutoChat === 'function' && window.sparkleWager.isBlockingAutoChat()) return true;
    } catch (_) {}
    try {
      if (window.sparkleRPS && typeof window.sparkleRPS.isBlockingAutoChat === 'function' && window.sparkleRPS.isBlockingAutoChat()) return true;
    } catch (_) {}
    try {
      if (window.sparkleGuessHand && typeof window.sparkleGuessHand.isBlockingAutoChat === 'function' && window.sparkleGuessHand.isBlockingAutoChat()) return true;
    } catch (_) {}
    try {
      if (window.sparkleFools && typeof window.sparkleFools.isBlockingAutoChat === 'function' && window.sparkleFools.isBlockingAutoChat()) return true;
    } catch (_) {}
    return false;
  }

  function reminderBusy() {
    if (document.hidden) return true;
    if (miniGameBusy()) return true;
    var ae = document.activeElement;
    if (ae && (ae.id === 'chat-input' || ae.tagName === 'TEXTAREA') && typeof ae.value === 'string' && ae.value.trim().length > 0) return true;
    return false;
  }

  function reminderStageForCount(c) {
    if (c <= 0) return 0;
    if (c === 1) return 1;
    if (c <= 4) return 2;
    return 3;
  }

  function pickReminderItem() {
    var pools = REMINDER_LINES.sparkle;
    var stage = reminderStageForCount(reminder.count);
    var key = 'reminder:sparkle:stage' + stage;
    return { stage: stage, key: key, item: pick(key, pools[stage]) };
  }

  function fireReminder() {
    if (tempConceal.active) return null;
    var u = sparkleUndiesState();
    if (!u || !u.uncovered) return null;
    var picked = pickReminderItem();
    if (!picked.item) return null;
    var payload = emitReaction(picked.key, picked.item, {
      kind: 'reminder', model: 'sparkle', reminderStage: picked.stage,
      reminderCount: reminder.count + 1, ofudaExposed: reminder.ofudaExposed === true
    });
    reminder.count++;
    return payload;
  }

  function onReminderTimer() {
    reminder.timer = null;
    reminder.nextAt = 0;
    // Đang ẩn đồ tạm thời → treo nhắc khéo, không đếm thêm và không reset số lần.
    if (tempConceal.active) return;
    var u = sparkleUndiesState();
    if (!u || !u.uncovered) { cancelReminder(); return; }
    if (reminderBusy()) {
      if (reminder.count < REMINDER_MAX) scheduleReminder(12000);
      return;
    }
    fireReminder();
    if (reminder.count >= REMINDER_MAX) return;
    var idx = Math.max(0, Math.min(reminder.count - 1, REMINDER_REPEAT_MS.length - 1));
    scheduleReminder(REMINDER_REPEAT_MS[idx]);
  }

  function syncReminder(d) {
    // Đang ẩn đồ tạm thời (vắt Sữa Hanabi) → tạm dừng đồng hồ nhắc khéo, giữ nguyên
    // số lần đã nhắc; endTempConceal() sẽ gọi lại syncReminder(null) để chạy tiếp.
    if (tempConceal.active) { clearReminderTimer(); return; }
    if (d) {
      if (d.kind === 'piece' && d.model === 'sparkle' && d.piece === 'OfudaSling') {
        reminder.ofudaExposed = d.on !== true;
      } else if (d.kind === 'outfit' && d.model === 'sparkle') {
        if (d.outfit !== 'undead') reminder.ofudaExposed = false;
      } else if (d.kind === 'reset' && d.model === 'sparkle') {
        reminder.ofudaExposed = false;
      }
    }
    var u = sparkleUndiesState();
    if (u && u.uncovered) {
      if (reminder.count < REMINDER_MAX && !reminder.timer) {
        var ms = reminder.count === 0 ? REMINDER_FIRST_MS : REMINDER_REPEAT_MS[Math.min(reminder.count - 1, REMINDER_REPEAT_MS.length - 1)];
        scheduleReminder(ms);
      }
    } else {
      cancelReminder();
    }
  }

  // ───────────────────────── Lời thoại tự nhiên khi extras đang bật ─────────────────────────
  // Dùng chung hàng đợi thoại tuần tự của chat_app (sayLine) để không cắt lời nhau.
  var EXTRAS_IDLE_FIRST_MS = 17000;
  var EXTRAS_IDLE_REPEAT_MS = [30000, 34000, 40000, 46000, 50000, 55000];
  var extrasIdle = {
    timer: null,
    count: 0,
    nextAt: 0,
    lastGroup: ''
  };

  function getExtrasForIdle() {
    var panel = window.SparxieOutfitPanel;
    if (!panel) return null;
    try {
      if (typeof panel.getProfile === 'function' && panel.getProfile() !== 'sparkle') return null;
      if (typeof panel.getExtras === 'function') return panel.getExtras();
      if (typeof panel.getState === 'function') {
        var st = panel.getState();
        return st ? st.extras : null;
      }
    } catch (e) { /* bỏ qua */ }
    return null;
  }

  function extrasIdleGroups(ex) {
    var groups = [];
    if (!ex) return groups;
    var egg = Number(ex.egg) | 0;
    if (egg === 1) groups.push('egg1');
    else if (egg === 2) groups.push('egg2');
    else if (egg === 3) groups.push('egg3');
    if (Number(ex.penis)) groups.push('penis');
    if (Number(ex.rub)) groups.push('rub');
    if (Number(ex.wombtattoo)) groups.push('wombtattoo');
    if (Number(ex.buttmark)) groups.push('buttmark');
    if (Number(ex.cum) > 0) groups.push('cum');
    var sm = ex.semen || {};
    for (var i = 0; i < EXTRAS_SEMEN_KEYS.length; i++) {
      if (sm[EXTRAS_SEMEN_KEYS[i]]) { groups.push('semen'); break; }
    }
    return groups;
  }

  function clearExtrasIdleTimer() {
    if (extrasIdle.timer) { clearTimeout(extrasIdle.timer); extrasIdle.timer = null; }
    extrasIdle.nextAt = 0;
  }

  function cancelExtrasIdle() {
    clearExtrasIdleTimer();
    extrasIdle.count = 0;
    extrasIdle.lastGroup = '';
  }

  function extrasIdleDelay() {
    if (extrasIdle.count === 0) return EXTRAS_IDLE_FIRST_MS;
    var idx = Math.max(0, Math.min(extrasIdle.count - 1, EXTRAS_IDLE_REPEAT_MS.length - 1));
    return EXTRAS_IDLE_REPEAT_MS[idx];
  }

  function scheduleExtrasIdle(ms) {
    clearExtrasIdleTimer();
    var wait = Math.max(500, ms);
    extrasIdle.nextAt = Date.now() + wait;
    extrasIdle.timer = setTimeout(onExtrasIdleTimer, wait);
  }

  function extrasIdleBusy() {
    if (reminderBusy()) return true;
    if (miniGameBusy()) return true;
    if (reactionBatchDepth > 0) return true;
    if (pendingPayload || pendingTimer) return true;
    if (coverTimer) return true;
    try {
      if (window.sparkleApp && typeof window.sparkleApp.isSpeaking === 'function' && window.sparkleApp.isSpeaking()) return true;
    } catch (e) { /* bỏ qua */ }
    return false;
  }

  function pickExtrasIdleItem(groups) {
    if (!groups || !groups.length) return null;
    var choices = groups;
    if (groups.length > 1) {
      var alt = groups.filter(function (g) { return g !== extrasIdle.lastGroup; });
      if (alt.length) choices = alt;
    }
    var group = choices[Math.floor(Math.random() * choices.length)];
    var list = EXTRAS_IDLE_LINES[group];
    if (!list || !list.length) return null;
    var item = pick('extrasIdle:' + group, list);
    if (!item) return null;
    extrasIdle.lastGroup = group;
    return { group: group, key: 'extrasIdle:' + group, item: item };
  }

  function fireExtrasIdle() {
    var ex = getExtrasForIdle();
    var groups = extrasIdleGroups(ex);
    if (!groups.length) return null;
    var picked = pickExtrasIdleItem(groups);
    if (!picked || !picked.item) return null;
    var payload = emitReaction(picked.key, picked.item, {
      kind: 'extrasIdle', model: 'sparkle', group: picked.group,
      extras: ex, idleCount: extrasIdle.count + 1
    });
    extrasIdle.count++;
    return payload;
  }

  function onExtrasIdleTimer() {
    extrasIdle.timer = null;
    extrasIdle.nextAt = 0;
    var ex = getExtrasForIdle();
    var groups = extrasIdleGroups(ex);
    if (!groups.length) { cancelExtrasIdle(); return; }
    if (extrasIdleBusy()) {
      scheduleExtrasIdle(6000);
      return;
    }
    var payload = fireExtrasIdle();
    if (payload) scheduleExtrasIdle(extrasIdleDelay());
    else scheduleExtrasIdle(9000);
  }

  function syncExtrasIdle() {
    var ex = getExtrasForIdle();
    var groups = extrasIdleGroups(ex);
    if (!groups.length) { cancelExtrasIdle(); return; }
    if (!extrasIdle.timer) scheduleExtrasIdle(extrasIdleDelay());
  }

  window.addEventListener('sparkle:outfit-change', function (ev) {
    var d = ev && ev.detail;
    if (!d) return;
    // Chỉ phản ứng khi app đã sẵn sàng và panel đang dùng (tránh lúc boot/sync).
    if (!window.sparkleApp || typeof window.sparkleApp.sayLine !== 'function') return;
    // Đang ẩn đồ tạm thời (vắt Sữa Hanabi): bỏ qua mọi thay đổi trang phục để
    // không phát thoại / cử chỉ che ngực / che chỗ hiểm / nhắc khéo.
    if (tempConceal.active) return;
    try {
      // Cập nhật trạng thái hở ngực TRƯỚC khi phát phản ứng để câu thoại vừa nói
      // biết mà hẹn cử chỉ che ngực ngay sau khi đọc xong.
      noteExposureChange(d);
      // Điều khiển vùng kín (slider / cum / ấn ký / trứng rung / tinh dịch vùng kín)
      // luôn tự động chạy động tác che bụng dưới, kể cả khi đang gộp lệnh.
      maybeAutoWombCover(d);
      if (reactionBatchDepth <= 0 || d.kind === 'extras' || d.kind === 'gesture') {
        if (d.kind === 'outfit') handleOutfit(d);
        else if (d.kind === 'hair') handleHair(d);
        else if (d.kind === 'piece') handlePiece(d);
        else if (d.kind === 'reset') handleReset(d);
        else if (d.kind === 'slider') handleSlider(d);
        else if (d.kind === 'extras') handleExtras(d);
        else if (d.kind === 'gesture') handleGesture(d);
      }
      if (d.kind !== 'hair' && d.kind !== 'slider') {
        syncReminder(d);
        syncExtrasIdle();
      }
    } catch (e) {
      console.warn('[Reactions] lỗi phản ứng:', e);
    }
  });

  window.sparkleReactions = {
    getLastReaction: function () { return lastReaction; },
    getCount: function () { return reactionCount; },
    peekPending: function () { return pendingPayload; },
    flushSliders: function () {
      Object.keys(sliderTimers).forEach(function (k) {
        if (sliderTimers[k]) { clearTimeout(sliderTimers[k]); flushSlider(k); }
      });
    },
    getReminderState: function () {
      var u = sparkleUndiesState();
      return {
        active: !!reminder.timer,
        uncovered: !!(u && u.uncovered),
        count: reminder.count,
        max: REMINDER_MAX,
        stage: reminderStageForCount(reminder.count),
        nextAt: reminder.nextAt,
        remainingMs: reminder.nextAt ? Math.max(0, reminder.nextAt - Date.now()) : 0,
        ofudaExposed: reminder.ofudaExposed === true
      };
    },
    forceReminder: fireReminder,
    cancelReminder: cancelReminder,
    getExtrasIdleState: function () {
      var groups = extrasIdleGroups(getExtrasForIdle());
      return {
        active: !!extrasIdle.timer,
        groups: groups,
        count: extrasIdle.count,
        nextAt: extrasIdle.nextAt,
        remainingMs: extrasIdle.nextAt ? Math.max(0, extrasIdle.nextAt - Date.now()) : 0,
        lastGroup: extrasIdle.lastGroup
      };
    },
    forceExtrasIdle: fireExtrasIdle,
    cancelExtrasIdle: function () { cancelExtrasIdle(); },
    // Dùng bởi module lệnh chat để gộp nhiều thay đổi thành một phản ứng duy nhất.
    beginBatch: function () { reactionBatchDepth++; },
    endBatch: function () { reactionBatchDepth = Math.max(0, reactionBatchDepth - 1); },
    say: function (text, expression, key, detail) {
      var item = (text && typeof text === 'object') ? text : { t: String(text || ''), e: expression || 'happy' };
      return emitReaction(key || 'custom', item, detail || { kind: 'custom' });
    },
    isChestExposed: sparkleChestExposed,
    getExposureState: sparkleExposureState,
    // Ẩn đồ tạm thời: mảnh được ẩn vẫn tính là đang mặc, mọi phản ứng / nhắc khéo
    // / cử chỉ che bị treo cho tới khi endTempConceal() được gọi.
    getTempConceal: getTempConceal,
    beginTempConceal: beginTempConceal,
    endTempConceal: endTempConceal,
    triggerWombCoverGesture: fireWombCoverGesture,
    getCoverGesturePending: function () {
      return { pending: coverPending, timerSet: !!coverTimer, fallbackSet: !!coverFallbackTimer };
    },
    cancelCoverGesturePending: function () { coverPending = false; clearCoverTimers(); clearExposureFallback(); },
    cancelLineActions: cancelLineActions,
    getLineActionState: function () {
      var s = lineActionSession;
      if (!s || s.done) return { active: false };
      return {
        active: true, text: s.payload && s.payload.text,
        actions: s.acts.map(function (a) { return canonicalLineAction(a.name); }),
        speechId: s.speechId, startedAt: s.startedAt
      };
    }
  };

  // Nếu app khởi động khi Sparkle đã ở sẵn trạng thái thiếu đồ lót (lưu từ lần trước),
  // vẫn bắt đầu đếm nhắc khéo sau khi giao diện ổn định.
  try {
    setTimeout(function () { syncReminder(null); syncExtrasIdle(); }, 9000);
  } catch (e) { /* bỏ qua */ }
})();

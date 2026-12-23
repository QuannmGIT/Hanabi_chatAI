/**
 * Tự động trò chuyện & hành động khi rảnh (lấy cảm hứng từ N.E.K.O Cat Mind / proactive chat).
 *
 * - Khi người dùng rảnh đủ lâu, nhân vật tự chọn một hành động nhỏ (nhún nhẹ, ngó quanh,
 *   vươn vai, biểu cảm, trêu, cổ vũ...) rồi tự nói một câu ngắn.
 * - Ưu tiên gọi LLM qua /api/chat với prompt đánh dấu "[[AUTO]]" (ẩn khỏi khung chat,
 *   LLM có thể trả [PASS] nếu không muốn nói); nếu chưa có API key / lỗi thì dùng pool
 *   thoại nội bộ theo nhân vật & hành động.
 * - Backoff kiểu N.E.K.O: nếu không được người dùng hồi đáp, khoảng cách giãn dần
 *   (M1 = 1.09167 tới mức 4, sau đó M2 = 1.55, tối đa 60 phút) và reset khi người dùng tương tác.
 * - Tạm dừng khi: đang gõ chat, đang gửi tin, mở modal/cài đặt/bảng trang phục,
 *   avatar đang ẩn/chưa tải xong, hoặc cửa sổ bị ẩn.
 * - Trạng thái lưu localStorage 'sparkle_rust_auto_chat_v1'.
 */
(function () {
  'use strict';
  if (window.__sparkleAutoChatInstalled) return;
  window.__sparkleAutoChatInstalled = true;

  var LS_KEY = 'sparkle_rust_auto_chat_v1';

  // Backoff N.E.K.O (app-proactive.js): 30s -> 120s (M1^level) rồi chậm hơn (M2), cap 1h.
  var BACKOFF_TARGET_MS = 120 * 1000;
  var BACKOFF_M1 = 1.09167;
  var BACKOFF_M2 = 1.55;
  var BACKOFF_SLOW = 4;
  var HARD_CAP_MS = 3600 * 1000;
  var MAX_LEVEL = 24;

  var DEFAULTS = {
    enabled: true,
    actions: true,
    minSec: 150,   // 2.5 phút
    maxSec: 300,   // 5 phút
    quietSec: 90,  // phải im lặng ít nhất 90s mới bắt chuyện
    level: 0,
    lastAutoAt: 0
  };

  var state = loadState();
  var lastUserAt = Date.now();
  var timer = null;
  var nextAt = 0;
  var plannedDelayMs = 0;
  var busy = false;
  var lastResult = null;
  var lastActionId = '';
  var lastLineByKey = {};
  var llmBlockedUntil = 0;
  var cycleCount = 0;
  var booted = false;

  var dom = {
    btn: null,
    chkEnabled: null,
    chkActions: null,
    inMin: null,
    inMax: null,
    inQuiet: null
  };

  function clampInt(v, lo, hi, dflt) {
    var n = parseInt(v, 10);
    if (!isFinite(n)) n = dflt;
    return Math.max(lo, Math.min(hi, n));
  }

  function sanitize(raw) {
    var s = Object.assign({}, DEFAULTS, raw || {});
    s.enabled = s.enabled !== false;
    s.actions = s.actions !== false;
    s.minSec = clampInt(s.minSec, 30, 1800, DEFAULTS.minSec);
    s.maxSec = clampInt(s.maxSec, 60, 3600, DEFAULTS.maxSec);
    if (s.maxSec < s.minSec + 5) s.maxSec = Math.min(3600, s.minSec + 5);
    s.quietSec = clampInt(s.quietSec, 15, 600, DEFAULTS.quietSec);
    s.level = clampInt(s.level, 0, MAX_LEVEL, 0);
    s.lastAutoAt = Math.max(0, Number(s.lastAutoAt) || 0);
    return s;
  }

  function loadState() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (raw) return sanitize(JSON.parse(raw));
    } catch (_) {}
    return sanitize(null);
  }

  function saveState() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (_) {}
  }

  // ───────────────────────── Kho hành động (kiểu N.E.K.O cat1 actions) ─────────────────────────

  function safe(fn) {
    try { fn(); } catch (_) {}
  }

  function bounceTimes(av, n, gap) {
    if (!av || typeof av.playBounce !== 'function') return;
    var left = Math.max(1, n || 1);
    var step = function () {
      safe(function () { av.playBounce(); });
      left--;
      if (left > 0) setTimeout(step, gap || 340);
    };
    step();
  }

  function pose(av, expr) {
    if (!av) return;
    if (typeof av.triggerPose === 'function') safe(function () { av.triggerPose(expr); });
    else if (typeof av.triggerExpression === 'function') safe(function () { av.triggerExpression(expr); });
  }

  function resetRotation(av) {
    if (av && typeof av.resetRotation === 'function') safe(function () { av.resetRotation(); });
  }

  var ACTIONS = [
    {
      id: 'idle_ping', label: 'đứng yên, khẽ nghiêng đầu nhìn bạn',
      topic: 'một câu bâng quơ, nhẹ nhàng để phá tan im lặng',
      expr: 'happy', weight: 2, bounce: false,
      anim: function () {}
    },
    {
      id: 'small_move', label: 'nhún nhẹ, nhích người một chút cho đỡ cứng',
      topic: 'cảm giác ngồi lâu hơi mỏi, muốn cựa quậy và rủ bạn thư giãn',
      expr: 'happy', weight: 3,
      anim: function (av) { bounceTimes(av, 1); }
    },
    {
      id: 'look_around', label: 'ngó quanh một vòng rồi quay về phía bạn',
      topic: 'tò mò không biết bạn đang làm gì, muốn ngắm nhìn xung quanh',
      expr: 'neutral', weight: 2,
      anim: function (av) { resetRotation(av); bounceTimes(av, 1); }
    },
    {
      id: 'stretch', label: 'vươn vai, duỗi người cho đỡ mỏi',
      topic: 'vừa vươn vai xong thấy thoải mái, nhắc bạn nghỉ mắt, giãn cơ',
      expr: 'happy', weight: 2,
      anim: function (av) { pose(av, 'happy'); bounceTimes(av, 2, 380); }
    },
    {
      id: 'express_happy', label: 'mỉm cười thật tươi',
      topic: 'tâm trạng đang rất vui, chỉ muốn cười thật tươi',
      expr: 'happy', weight: 2,
      anim: function (av) { pose(av, 'happy'); bounceTimes(av, 1); }
    },
    {
      id: 'express_wink', label: 'nháy mắt tinh nghịch',
      topic: 'trêu bạn một cái thật nhẹ nhàng, tinh nghịch',
      expr: 'wink', weight: 2,
      anim: function (av) { pose(av, 'wink'); }
    },
    {
      id: 'express_smug', label: 'cười đắc ý, ra vẻ bí ẩn',
      topic: 'tự hào về điều gì đó, khoe khéo hoặc ra vẻ bí mật với bạn',
      expr: 'smug', weight: 2,
      anim: function (av) { pose(av, 'smug'); }
    },
    {
      id: 'express_starry', label: 'mắt long lanh đầy phấn khích',
      topic: 'đang háo hức, phấn khích vì một ý tưởng thú vị',
      expr: 'starry', weight: 2,
      anim: function (av) { pose(av, 'starry'); bounceTimes(av, 2, 340); }
    },
    {
      id: 'express_shy', label: 'ngượng ngùng, e thẹn',
      topic: 'tự nhiên thấy hơi ngại, nói một câu bẽn lẽn, đỏ mặt',
      expr: 'shy', weight: 2,
      anim: function (av) { pose(av, 'shy'); }
    },
    {
      id: 'tease', label: 'trêu chọc bạn một chút',
      topic: 'trêu bạn mải mê làm việc mà quên mất nhân vật đang ở đây',
      expr: 'smug', weight: 2,
      anim: function (av) { pose(av, 'smug'); bounceTimes(av, 1); }
    },
    {
      id: 'cheer', label: 'cổ vũ, động viên bạn',
      topic: 'chúc bạn làm việc/học tập suôn sẻ, tiếp thêm năng lượng',
      expr: 'happy', weight: 2,
      anim: function (av) { pose(av, 'happy'); bounceTimes(av, 2, 360); }
    },
    {
      id: 'hum', label: 'ngân nga một giai điệu nho nhỏ',
      topic: 'tâm trạng vui vẻ, ngân nga vài câu hát vu vơ',
      expr: 'happy', weight: 2,
      anim: function (av) { pose(av, 'happy'); bounceTimes(av, 2, 450); }
    },
    {
      id: 'check_in', label: 'hỏi han xem bạn đang làm gì',
      topic: 'quan tâm xem bạn còn thức không, đang bận gì, nhắc giữ sức khỏe',
      expr: 'neutral', weight: 2,
      anim: function (av) { pose(av, 'neutral'); }
    },
    {
      id: 'pout', label: 'hờn dỗi vì bị bỏ rơi lâu',
      topic: 'hờn dỗi nhẹ vì lâu rồi bạn không trò chuyện',
      expr: 'sad', weight: 1,
      anim: function (av) { pose(av, 'sad'); }
    },
    {
      id: 'wave_hi', label: 'vẫy tay chào bạn thật tươi',
      topic: 'chào bạn một câu thật vui vẻ, ấm áp',
      expr: 'happy', weight: 2,
      anim: function (av) { pose(av, 'happy'); bounceTimes(av, 2, 300); }
    },
    {
      id: 'reset_pose', label: 'chỉnh lại tư thế cho ngay ngắn, thanh lịch',
      topic: 'nói một câu nhẹ nhàng, thanh lịch, chỉn chu',
      expr: 'happy', weight: 1,
      anim: function (av) { resetRotation(av); bounceTimes(av, 1); }
    }
  ];

  var ACTION_BY_ID = {};
  ACTIONS.forEach(function (a) { ACTION_BY_ID[a.id] = a; });

  // ───────────────────────── Pool thoại nội bộ (khi không có LLM / LLM lỗi) ─────────────────────────

  function L(t, e) { return { t: t, e: e || 'happy' }; }

  var LINES = {
    sparkle: {
      idle_ping: [
        L('Hừm... cậu đang làm gì mà im re vậy ta? Mình ngồi không chán quá đi~', 'happy'),
        L('Không khí yên ắng quá... hay là mình lẩm bẩm gì đó cho vui nhé?', 'happy'),
        L('Hôm nay trời đẹp ghê... à mà lúc nào chả đẹp, hì hì~', 'starry')
      ],
      small_move: [
        L('Ngồi lâu quá thành ra hơi cứng người rồi... mình cựa quậy chút nha.', 'happy'),
        L('Ừm~ nhích một tí cho thoải mái nào. Cậu có đang mỏi lưng không đó?', 'happy')
      ],
      look_around: [
        L('Để xem nào... quanh đây có gì thú vị không ta? À, cậu vẫn ở đó nè!', 'starry'),
        L('Mình vừa ngó quanh một vòng đó. Cậu đang làm gì mà chăm chú dữ vậy?', 'happy')
      ],
      stretch: [
        L('Vươn vai cái nào~~ Aaa, thoải mái ghê luôn! Cậu cũng duỗi người chút đi nha.', 'happy'),
        L('Mỏi cổ quá đi mất... duỗi người một cái là tỉnh liền á!', 'happy')
      ],
      express_happy: [
        L('Hì hì~ hôm nay mình vui lắm luôn á, chỉ muốn cười thôi!', 'happy'),
        L('Cậu nhìn nè, mình đang cười tươi thế này có đáng yêu không?', 'happy')
      ],
      express_wink: [
        L('Nháy mắt một cái nè~ Cậu có bị mình làm cho xao xuyến không đó?', 'wink'),
        L('Bí mật nho nhỏ... hôm nay mình thấy cậu đặc biệt dễ thương á.', 'wink')
      ],
      express_smug: [
        L('Hừm hừm~ mình vừa nghĩ ra một ý hay lắm, nhưng mà chưa nói đâu.', 'smug'),
        L('Cậu đoán xem mình đang nghĩ gì nào? Nhìn mặt mình là biết liền á.', 'smug')
      ],
      express_starry: [
        L('Oa!! Mình vừa nghĩ tới một thứ hay ơi là hay luôn! Cậu có muốn nghe không?', 'starry'),
        L('Mắt mình đang lấp lánh nè~ tại vì mình háo hức quá đi!', 'starry')
      ],
      express_shy: [
        L('À thì... ừm... tự nhiên mình thấy hơi ngại, cậu đừng nhìn mình kiểu đó mà...', 'shy'),
        L('Không có gì đâu nha! Chỉ là... mình hơi đỏ mặt một chút thôi...', 'shy')
      ],
      tease: [
        L('Cậu mải mê gì mà quên mất mình rồi đó nha~ Có cần mình nhắc nhở không?', 'smug'),
        L('Ê ê~ lâu lâu ngước lên nhìn mình một cái đi chứ, mình tủi thân á!', 'smug')
      ],
      cheer: [
        L('Cố lên cố lên nha cậu ơi! Mình tin cậu làm được hết đó!', 'happy'),
        L('Nghỉ một chút rồi chiến tiếp nha! Mình sẽ ở đây cổ vũ cho cậu!', 'happy')
      ],
      hum: [
        L('La la la~ hôm nay tâm trạng mình đẹp ghê luôn á~', 'happy'),
        L('Hừm hưm hứm~ Cậu có nghe mình ngân nga gì không? Hì hì!', 'happy')
      ],
      check_in: [
        L('Nè, cậu đang làm gì mà im lặng dữ vậy? Kể mình nghe với~', 'happy'),
        L('Cậu còn thức đó chứ? Đừng bảo là quên mất mình đang ở đây nha!', 'happy')
      ],
      pout: [
        L('Hừ... lâu rồi không ai để ý tới mình hết trơn á.', 'sad'),
        L('Mình hờn đó nha... nhưng mà thôi, cậu bận thì mình ngồi chờ vậy.', 'sad')
      ],
      wave_hi: [
        L('Hiii cậu ơi! Mình vẫn ở đây nè, có cần gì thì gọi mình nha~', 'happy'),
        L('Vẫy tay chào cậu một cái nè! Chúc cậu một ngày thật vui nha~', 'happy')
      ],
      reset_pose: [
        L('Chỉnh lại tư thế cho ngay ngắn nào... Ừm, thế này mới ra dáng chứ!', 'happy')
      ]
    },
    evanescia: {
      idle_ping: [
        L('Im lặng lâu quá... bạn đang chìm vào suy nghĩ gì vậy, Gấu Mèo Nhỏ?', 'happy'),
        L('Ánh trăng hôm nay dịu dàng thật... tôi ngồi ngắm một lát cũng thấy lòng thanh thản.', 'happy'),
        L('Bạn vẫn ở đó chứ? Tôi chỉ hỏi cho chắc thôi.', 'happy')
      ],
      small_move: [
        L('Ngồi yên lâu quá cũng hơi mỏi... cho tôi cựa mình một chút nhé.', 'happy'),
        L('Khẽ nhích người một chút... bạn đừng để ý, cứ tiếp tục việc của mình đi.', 'happy')
      ],
      look_around: [
        L('Tôi vừa ngắm quanh một lượt... mọi thứ vẫn yên bình như cũ, thật tốt.', 'happy'),
        L('Cảnh vật xung quanh chẳng có gì thay đổi... chỉ có bạn là vẫn miệt mài thôi.', 'happy')
      ],
      stretch: [
        L('Vươn vai một chút cho giãn gân cốt... Bạn cũng nên nghỉ ngơi đôi phút đi.', 'happy'),
        L('Mỏi vai quá... à, chỉ là ngồi lâu thôi, không có gì đáng lo đâu.', 'happy')
      ],
      express_happy: [
        L('Hôm nay tâm trạng tôi khá tốt... có lẽ vì bạn vẫn ở đây.', 'happy'),
        L('Một nụ cười nhẹ thôi... bạn thấy có hợp với tôi không?', 'happy')
      ],
      express_wink: [
        L('Nháy mắt một cái... xem như phần thưởng cho một ngày làm việc chăm chỉ của bạn.', 'wink'),
        L('Có một bí mật nho nhỏ... nhưng mà tôi chưa muốn nói ra đâu.', 'wink')
      ],
      express_smug: [
        L('Trông tôi có vẻ đắc ý lắm sao? Có lẽ vì tôi vừa nghĩ ra một nước đi hay.', 'smug'),
        L('Đừng nhìn tôi như thế... tôi chỉ đang tự tin hơn mọi ngày một chút thôi.', 'smug')
      ],
      express_starry: [
        L('Ồ... tôi vừa nghĩ tới một ý tưởng thú vị, ánh mắt chắc đã lộ ra mất rồi.', 'starry'),
        L('Có những điều nhỏ bé mà lấp lánh đến lạ... như lúc này chẳng hạn.', 'starry')
      ],
      express_shy: [
        L('Đừng nhìn tôi chằm chằm như thế... tôi sẽ thấy ngại mất.', 'shy'),
        L('Tự nhiên thấy hơi nóng mặt... chắc tại ánh trăng chiếu vào thôi.', 'shy')
      ],
      tease: [
        L('Bạn mải mê quá nên quên mất tôi đang ngồi đây rồi nhỉ?', 'smug'),
        L('Lâu lâu ngước lên một chút đi... tôi cũng muốn được bạn để mắt tới mà.', 'wink')
      ],
      cheer: [
        L('Cố lên nhé, Gấu Mèo Nhỏ... tôi luôn tin bạn sẽ vượt qua mọi thử thách.', 'happy'),
        L('Mệt thì nghỉ một lát, rồi mình lại tiếp tục... tôi sẽ ở đây cùng bạn.', 'happy')
      ],
      hum: [
        L('La la... một giai điệu nhỏ giữa đêm yên tĩnh cũng thú vị đấy chứ.', 'happy'),
        L('Hừm hưm... chỉ là ngân nga vu vơ thôi, bạn đừng cười tôi nhé.', 'happy')
      ],
      check_in: [
        L('Bạn đang làm gì mà quên cả thời gian vậy? Nhớ giữ sức khỏe đấy.', 'happy'),
        L('Còn tỉnh đó chứ? Đừng để bản thân kiệt sức vì công việc nhé.', 'happy')
      ],
      pout: [
        L('Hừm... lâu rồi bạn không nói với tôi câu nào đấy.', 'sad'),
        L('Tôi hơi hờn một chút thôi... nhưng bạn bận thì tôi vẫn ngồi chờ.', 'sad')
      ],
      wave_hi: [
        L('Chào bạn... tôi vẫn ở đây, khi nào cần thì cứ gọi nhé.', 'happy'),
        L('Một lời chào nhẹ nhàng gửi tới bạn... chúc bạn mọi sự suôn sẻ.', 'happy')
      ],
      reset_pose: [
        L('Chỉnh lại tư thế một chút... trông chỉn chu hơn rồi nhỉ.', 'happy')
      ]
    }
  };

  function pickLocalLine(action, model) {
    var key = model + ':' + action.id;
    var table = (LINES[model] && LINES[model][action.id]) || LINES.sparkle.idle_ping;
    var idx = Math.floor(Math.random() * table.length);
    if (table.length > 1) {
      var prev = lastLineByKey[key];
      for (var i = 0; i < 4 && idx === prev; i++) idx = Math.floor(Math.random() * table.length);
    }
    lastLineByKey[key] = idx;
    return table[idx] || table[0];
  }

  // ───────────────────────── Chọn hành động & LLM ─────────────────────────

  function pickAction(actionId, allowActions) {
    if (actionId && ACTION_BY_ID[actionId]) return ACTION_BY_ID[actionId];
    if (!allowActions) return ACTION_BY_ID.idle_ping;
    var pool = ACTIONS.filter(function (a) { return a.id !== lastActionId; });
    if (!pool.length) pool = ACTIONS;
    var total = 0;
    for (var i = 0; i < pool.length; i++) total += pool[i].weight || 1;
    var r = Math.random() * total;
    for (var j = 0; j < pool.length; j++) {
      r -= (pool[j].weight || 1);
      if (r <= 0) return pool[j];
    }
    return pool[pool.length - 1];
  }

  function buildAutoPrompt(action, model) {
    var who = model === 'evanescia'
      ? 'Evanescia — Trọng Tài Trò Chơi Ảo Nguyệt của Planarcadia, dịu dàng, thanh lịch, điềm tĩnh, xưng "tôi" và gọi người dùng là "bạn" hoặc "Gấu Mèo Nhỏ".'
      : 'Sparkle — cô bạn đồng hành AI tinh nghịch, hoạt bát, ấm áp, xưng "mình" và gọi người dùng là "cậu".';
    return '[[AUTO]] [Tự động trò chuyện — KHÔNG phải tin nhắn mới của người dùng] ' +
      'Bạn là ' + who + ' Người dùng đang rảnh và chưa nhắn gì. ' +
      'Hãy tự chủ động nói một câu thật ngắn (1-2 câu, tiếng Việt tự nhiên, đúng tính cách nhân vật, không nhắc tới việc bạn là AI hay hệ thống tự động). ' +
      'Hành động bạn vừa thực hiện: "' + action.label + '". ' +
      'Gợi ý chủ đề: ' + action.topic + '. ' +
      'Nếu thật sự không có gì tự nhiên để nói, chỉ trả lời đúng chữ [PASS].';
  }

  async function composeLine(action, model, opts) {
    var localOnly = !!(opts && opts.local);
    var cfg = null;
    try { cfg = (window.sparkleApp && window.sparkleApp.getConfig && window.sparkleApp.getConfig()) || null; } catch (_) {}
    var hasKey = !!(cfg && cfg.has_api_key);
    if (!localOnly && hasKey && Date.now() >= llmBlockedUntil) {
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var abortTimer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (_) {} }, 25000) : null;
      try {
        var payload = { message: buildAutoPrompt(action, model) };
        var resp = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: ctrl ? ctrl.signal : undefined
        });
        if (abortTimer) clearTimeout(abortTimer);
        if (resp.ok) {
          var data = await resp.json();
          if (data && data.ok && data.reply) {
            var txtRaw = String(data.reply).trim();
            if (/^\[PASS\]\s*$/i.test(txtRaw)) {
              return { pass: true, source: 'llm' };
            }
            var expr = String(data.expression || '').trim();
            if (!expr || expr.length > 24) expr = action.expr || 'happy';
            return {
              text: txtRaw,
              speech: String(data.speech_text || txtRaw).trim() || txtRaw,
              expression: expr,
              source: 'llm'
            };
          }
        }
        llmBlockedUntil = Date.now() + 5 * 60 * 1000;
      } catch (e) {
        if (abortTimer) clearTimeout(abortTimer);
        llmBlockedUntil = Date.now() + 2 * 60 * 1000;
      }
    }
    var item = pickLocalLine(action, model);
    return { text: item.t, speech: item.t, expression: item.e || action.expr || 'happy', source: 'local' };
  }

  // ───────────────────────── Bộ đếm / điều kiện tạm dừng ─────────────────────────

  function isAnyModalOpen() {
    return !!document.querySelector('.modal-backdrop:not(.hidden)');
  }

  function isOutfitPanelOpen() {
    return !!document.querySelector('.spx-panel.open');
  }

  function isUserTyping() {
    var ae = document.activeElement;
    if (!ae) return false;
    var hasDraft = function (el) { return !!(el && typeof el.value === 'string' && el.value.trim().length > 0); };
    if (ae.id === 'chat-input' || ae.tagName === 'TEXTAREA') return hasDraft(ae);
    if (ae.tagName === 'INPUT' && ae.type !== 'checkbox' && ae.type !== 'range' && ae.type !== 'button' &&
        ae.closest && ae.closest('#chat-shell')) return hasDraft(ae);
    return false;
  }

  function isChatSending() {
    var btn = document.getElementById('chat-send');
    return !!(btn && btn.disabled);
  }

  function getActiveAvatarSafe() {
    try {
      var app = window.sparkleApp;
      if (!app || typeof app.getActiveAvatar !== 'function') return null;
      return app.getActiveAvatar();
    } catch (_) { return null; }
  }

  function getModelKeySafe() {
    try {
      if (window.sparkleApp && typeof window.sparkleApp.activeModelKey === 'function') return window.sparkleApp.activeModelKey();
    } catch (_) {}
    return 'sparkle';
  }

  function blockedReason(force) {
    var now = Date.now();
    if (!state.enabled && !force) return 'disabled';
    if (busy) return 'busy';
    if (document.hidden) return 'hidden';
    if (isAnyModalOpen()) return 'modal';
    if (isOutfitPanelOpen()) return 'outfit-panel';
    // Đang có đề nghị / kèo cược lớn / VMD ăn mừng: không chen ngang câu thoại / động tác.
    try {
      if (window.sparkleWager && typeof window.sparkleWager.isBlockingAutoChat === 'function' && window.sparkleWager.isBlockingAutoChat()) return 'wager';
    } catch (_) {}
    // Đang có ván Kéo – Búa – Bao dở: không chen ngang câu thoại / động tác.
    try {
      if (window.sparkleRPS && typeof window.sparkleRPS.isBlockingAutoChat === 'function' && window.sparkleRPS.isBlockingAutoChat()) return 'rps-round';
    } catch (_) {}
    // Đang có ván Đoán Tay dở: không chen ngang câu thoại / động tác.
    try {
      if (window.sparkleGuessHand && typeof window.sparkleGuessHand.isBlockingAutoChat === 'function' && window.sparkleGuessHand.isBlockingAutoChat()) return 'guess-round';
    } catch (_) {}
    // Đang có ván Ly Rượu Của Kẻ Ngốc dở: không chen ngang câu thoại / động tác.
    try {
      if (window.sparkleFools && typeof window.sparkleFools.isBlockingAutoChat === 'function' && window.sparkleFools.isBlockingAutoChat()) return 'fools-match';
    } catch (_) {}
    if (isChatSending()) return 'chat-busy';
    if (isUserTyping()) return 'typing';
    var av = getActiveAvatarSafe();
    if (!av) return 'no-avatar';
    if (typeof av.isLoaded === 'function' && !av.isLoaded()) return 'avatar-loading';
    if (typeof av.isVisible === 'function' && !av.isVisible()) return 'avatar-hidden';
    var quietMs = Math.max(10000, (state.quietSec || DEFAULTS.quietSec) * 1000);
    if (!force && now - lastUserAt < quietMs) return 'quiet';
    return '';
  }

  // ───────────────────────── Lịch chạy + backoff ─────────────────────────

  function computeDelayMs() {
    var minS = state.minSec;
    var maxS = Math.max(state.maxSec, minS + 5);
    var baseMs = (minS + Math.random() * (maxS - minS)) * 1000;
    var lvl = Math.max(0, Math.min(MAX_LEVEL, state.level || 0));
    var d = baseMs * Math.pow(BACKOFF_M1, Math.min(lvl, BACKOFF_SLOW));
    if (lvl > BACKOFF_SLOW) d *= Math.pow(BACKOFF_M2, lvl - BACKOFF_SLOW);
    // Không bao giờ thấp hơn ngưỡng mục tiêu 120s (kiểu N.E.K.O) và cap 60 phút.
    d = Math.max(Math.min(BACKOFF_TARGET_MS, baseMs), d);
    return Math.min(HARD_CAP_MS, Math.round(d));
  }

  function armTimer(ms) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(onTimer, Math.max(500, ms));
    nextAt = Date.now() + Math.max(500, ms);
  }

  function planNext() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!state.enabled) {
      nextAt = 0;
      plannedDelayMs = 0;
      updateUi();
      return;
    }
    plannedDelayMs = computeDelayMs();
    var quietMs = Math.max(10000, (state.quietSec || DEFAULTS.quietSec) * 1000);
    var ref = Math.max(Date.now(), lastUserAt);
    var target = Math.max(ref + plannedDelayMs, lastUserAt + quietMs);
    armTimer(target - Date.now());
    updateUi();
  }

  async function onTimer() {
    timer = null;
    nextAt = 0;
    if (!state.enabled) { updateUi(); return; }
    var reason = blockedReason(false);
    if (!reason) {
      await runAutoCycle({ force: false, trigger: 'timer' });
      return;
    }
    if (reason === 'quiet' || reason === 'disabled') {
      planNext();
      return;
    }
    // Tạm thời bị chặn (đang gõ, mở modal, avatar ẩn...): thử lại sau ít phút.
    var retry = reason === 'busy' ? 5000 : 20000;
    if (state.enabled) armTimer(retry);
  }

  function noteUserActivity() {
    lastUserAt = Date.now();
    if (state.level) {
      state.level = 0;
      saveState();
    }
    if (booted && state.enabled && !busy) planNext();
  }

  // ───────────────────────── Một vòng tự động ─────────────────────────

  async function runAutoCycle(opts) {
    opts = opts || {};
    var force = !!opts.force;
    if (busy) return { ok: false, skipped: 'busy' };
    var reason = blockedReason(force);
    if (force && (reason === 'disabled' || reason === 'hidden' || reason === 'modal' ||
                  reason === 'outfit-panel' || reason === 'chat-busy' || reason === 'typing' || reason === 'quiet')) {
      reason = '';
    }
    if (reason) return { ok: false, skipped: reason };

    var now0 = Date.now();
    // Backoff: nếu lần tự nói trước chưa được người dùng hồi đáp thì tăng mức.
    if (!opts.noBackoff) {
      if (state.lastAutoAt && lastUserAt <= state.lastAutoAt) {
        state.level = Math.min(MAX_LEVEL, (state.level || 0) + 1);
      } else {
        state.level = 0;
      }
    }

    var model = getModelKeySafe();
    var av = getActiveAvatarSafe();
    var action = pickAction(opts.actionId, opts.forceActions ? true : state.actions);
    lastActionId = action.id;

    busy = true;
    updateUi();
    var spoke = false;
    var outcome = null;
    try {
      // 1) Thực hiện hành động nhỏ (nhún, biểu cảm, ngó quanh...)
      try { action.anim(av, model); } catch (_) {}

      // 2) Sinh câu nói (LLM hoặc pool nội bộ)
      var res = await composeLine(action, model, opts);
      if (res && res.pass) {
        outcome = { ok: true, pass: true, action: action.id, source: 'llm', at: Date.now(), model: model };
        // LLM chọn im lặng: tăng backoff thêm một mức để đỡ làm phiền.
        state.level = Math.min(MAX_LEVEL, (state.level || 0) + 1);
      } else if (res && res.text) {
        var text = String(res.text).trim();
        if (text.length > 420) text = text.slice(0, 417).trim() + '...';
        var app = window.sparkleApp;
        var wantSpeak = opts.speak !== false;
        if (app && typeof app.sayLine === 'function') {
          app.sayLine(text, {
            expression: res.expression || action.expr || 'happy',
            speech: res.speech || text,
            speak: wantSpeak,
            appendToChat: opts.appendToChat !== false,
            bounce: false,          // hành động đã tự nhún nhảy theo từng kiểu
            durationMs: null
          });
          spoke = true;
        }
        outcome = {
          ok: true, pass: false, text: text, expression: res.expression || action.expr || 'happy',
          action: action.id, actionLabel: action.label, source: res.source,
          model: model, at: Date.now(), spoke: spoke
        };
      } else {
        outcome = { ok: false, skipped: 'empty', action: action.id, at: Date.now() };
      }
    } catch (e) {
      outcome = { ok: false, error: String(e && e.message || e), action: action.id, at: Date.now() };
    } finally {
      busy = false;
      state.lastAutoAt = Date.now();
      cycleCount++;
      lastResult = outcome;
      saveState();
      if (!force || state.enabled) planNext();
      else updateUi();
    }
    return outcome;
  }

  // ───────────────────────── UI + API ─────────────────────────

  function formatSeconds(ms) {
    var s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return s + ' giây';
    var m = Math.floor(s / 60);
    var r = s % 60;
    if (m < 60) return m + ' phút' + (r ? ' ' + r + ' giây' : '');
    return Math.floor(m / 60) + ' giờ ' + (m % 60) + ' phút';
  }

  function syncInputsFromState() {
    if (dom.chkEnabled) dom.chkEnabled.checked = !!state.enabled;
    if (dom.chkActions) dom.chkActions.checked = !!state.actions;
    if (dom.inMin) dom.inMin.value = state.minSec;
    if (dom.inMax) dom.inMax.value = state.maxSec;
    if (dom.inQuiet) dom.inQuiet.value = state.quietSec;
  }

  function updateUi() {
    if (dom.btn) {
      dom.btn.classList.toggle('auto-on', !!state.enabled);
      var tip = state.enabled ? 'Tự động trò chuyện: BẬT' : 'Tự động trò chuyện: TẮT';
      dom.btn.setAttribute('data-tip', tip);
      try {
        dom.btn.title = 'Tự động trò chuyện & hành động khi rảnh (kiểu N.E.K.O) — ' +
          (state.enabled ? ('BẬT' + (nextAt ? ', lần tới sau ~' + formatSeconds(nextAt - Date.now()) : '')) : 'TẮT') +
          '. Bấm để bật/tắt.';
      } catch (_) {}
    }
    if (dom.chkEnabled && dom.chkEnabled.checked !== !!state.enabled) dom.chkEnabled.checked = !!state.enabled;
    if (dom.chkActions && dom.chkActions.checked !== !!state.actions) dom.chkActions.checked = !!state.actions;
    [['inMin', 'minSec'], ['inMax', 'maxSec'], ['inQuiet', 'quietSec']].forEach(function (pair) {
      var el = dom[pair[0]];
      if (el && document.activeElement !== el) {
        var v = String(state[pair[1]]);
        if (el.value !== v) el.value = v;
      }
    });
  }

  function snapshot() {
    var now = Date.now();
    return {
      enabled: !!state.enabled,
      actions: !!state.actions,
      minSec: state.minSec,
      maxSec: state.maxSec,
      quietSec: state.quietSec,
      level: state.level,
      lastAutoAt: state.lastAutoAt,
      lastUserAt: lastUserAt,
      nextAt: nextAt,
      remainingMs: nextAt ? Math.max(0, nextAt - now) : 0,
      plannedDelayMs: plannedDelayMs,
      busy: busy,
      cycles: cycleCount,
      lastResult: lastResult,
      llmBlocked: Date.now() < llmBlockedUntil,
      blockedReason: blockedReason(false),
      lastActionId: lastActionId
    };
  }

  function setEnabled(on) {
    state.enabled = !!on;
    if (state.enabled) {
      // Vừa bật: tính lại từ thời điểm hiện tại (không bắn ngay nếu người dùng chưa rảnh).
      if (Date.now() - lastUserAt > (state.quietSec || DEFAULTS.quietSec) * 1000) {
        // đã rảnh sẵn: vẫn chờ đủ một khoảng delay tự nhiên
      } else {
        lastUserAt = Date.now();
      }
      planNext();
    } else {
      if (timer) { clearTimeout(timer); timer = null; }
      nextAt = 0;
      plannedDelayMs = 0;
    }
    saveState();
    updateUi();
    return state.enabled;
  }

  function applyConfigFromInputs() {
    state.minSec = clampInt(dom.inMin && dom.inMin.value, 30, 1800, DEFAULTS.minSec);
    state.maxSec = clampInt(dom.inMax && dom.inMax.value, 60, 3600, DEFAULTS.maxSec);
    if (state.maxSec < state.minSec + 5) state.maxSec = Math.min(3600, state.minSec + 5);
    state.quietSec = clampInt(dom.inQuiet && dom.inQuiet.value, 15, 600, DEFAULTS.quietSec);
    saveState();
    if (state.enabled) planNext();
    updateUi();
  }

  function bindUi() {
    dom.btn = document.getElementById('btn-tb-auto');
    dom.chkEnabled = document.getElementById('cfg-auto-chat');
    dom.chkActions = document.getElementById('cfg-auto-actions');
    dom.inMin = document.getElementById('cfg-auto-chat-min');
    dom.inMax = document.getElementById('cfg-auto-chat-max');
    dom.inQuiet = document.getElementById('cfg-auto-chat-quiet');

    if (dom.btn) {
      dom.btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        setEnabled(!state.enabled);
        noteUserActivity();
      });
    }
    if (dom.chkEnabled) {
      dom.chkEnabled.addEventListener('change', function () {
        setEnabled(dom.chkEnabled.checked);
      });
    }
    if (dom.chkActions) {
      dom.chkActions.addEventListener('change', function () {
        state.actions = !!dom.chkActions.checked;
        saveState();
        updateUi();
      });
    }
    [dom.inMin, dom.inMax, dom.inQuiet].forEach(function (el) {
      if (el) {
        el.addEventListener('change', applyConfigFromInputs);
        el.addEventListener('blur', applyConfigFromInputs);
      }
    });

    // Khi mở modal Cài đặt, đồng bộ lại các ô điều khiển auto-chat từ localStorage.
    var modal = document.getElementById('modal-settings');
    if (modal && typeof MutationObserver !== 'undefined') {
      try {
        var obs = new MutationObserver(function () {
          if (!modal.classList.contains('hidden')) {
            syncInputsFromState();
            updateUi();
          }
        });
        obs.observe(modal, { attributes: true, attributeFilter: ['class'] });
      } catch (_) {}
    }
    syncInputsFromState();
  }

  function bindUserActivity() {
    var onAct = function () { noteUserActivity(); };
    ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(function (evt) {
      try { document.addEventListener(evt, onAct, { capture: true, passive: true }); } catch (_) { document.addEventListener(evt, onAct, true); }
    });
    try { window.addEventListener('sparkle:outfit-change', onAct); } catch (_) {}
    var input = document.getElementById('chat-input');
    if (input) input.addEventListener('input', onAct);
    try {
      window.addEventListener('blur', function () {
        // Quay lại app sau khi rời đi: coi như vừa có hoạt động để không bắn ngay.
        lastUserAt = Date.now();
      });
    } catch (_) {}
  }

  function init() {
    if (booted) return;
    booted = true;
    lastUserAt = Date.now();
    bindUi();
    bindUserActivity();
    updateUi();
    if (state.enabled) planNext();
    try {
      if (window.sparkleApp) {
        window.sparkleApp.getAutoChatState = snapshot;
        window.sparkleApp.setAutoChatEnabled = setEnabled;
        window.sparkleApp.triggerAutoChat = function (o) {
          return runAutoCycle(Object.assign({ force: true, trigger: 'manual' }, o || {}));
        };
        window.sparkleApp.triggerAutoAction = function (id, o) {
          return runAutoCycle(Object.assign({ force: true, trigger: 'manual', actionId: id }, o || {}));
        };
      }
    } catch (_) {}
  }

  window.sparkleAutoChat = {
    getState: snapshot,
    syncUi: function () { syncInputsFromState(); updateUi(); return snapshot(); },
    syncFromInputs: function () { applyConfigFromInputs(); return snapshot(); },
    setEnabled: setEnabled,
    setActionsEnabled: function (on) { state.actions = !!on; saveState(); updateUi(); return state.actions; },
    triggerNow: function (o) { return runAutoCycle(Object.assign({ force: true, trigger: 'manual' }, o || {})); },
    performAction: function (id, o) { return runAutoCycle(Object.assign({ force: true, trigger: 'manual', actionId: id }, o || {})); },
    resetBackoff: function () { state.level = 0; saveState(); if (state.enabled) planNext(); updateUi(); return snapshot(); },
    reschedule: function () { if (state.enabled) planNext(); return snapshot(); },
    getActions: function () { return ACTIONS.map(function (a) { return { id: a.id, label: a.label, expr: a.expr }; }); },
    _internal: { state: state }
  };

  if (document.readyState === 'loading') {
    // Điều khiển tự động trò chuyện nay nằm trong modal Cài đặt (#modal-settings),
    // không còn nút riêng trên toolbar nên luôn chờ DOM sẵn sàng rồi khởi tạo.
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

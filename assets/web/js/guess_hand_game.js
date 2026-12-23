/* Sparkle — Đoán Tay (Thật Hay Bịp?) mini-game
 * ------------------------------------------------------------------
 * Nhân vật giấu một món đồ vào một bàn tay (random công bằng left/right),
 * roll isBluffing (mặc định 35% bịp, giảm còn 25% khi affectionHearts >= 5),
 * chơi VMD giấu tay (hideIntro → hideHoldLoop) rồi đưa gợi ý ngắn kèm
 * facial tells (biểu cảm + liếc mắt 0.6–0.9s về bàn tay thật hoặc tay rỗng).
 *
 * Người chơi có thể bấm “Gây áp lực” 1 lần/ván khi đang chờ chọn, rồi chọn
 * Tay phải (bên trái màn hình) hoặc Tay trái (bên phải màn hình).
 * Chuỗi reveal:
 *   1) Khóa mọi nút ngay khi chọn.
 *   2) Phát VMD lật tay khớp tay đã chọn (revealLeft / revealRight).
 *   3) Tại revealTimestamp = 0.8s: hiện badge (đúng → ❤️ bay lên; sai → badge
 *      “tay rỗng” + +1 ❤️ trên HUD), RỒI mới phát biểu cảm + thoại LLM/TTS.
 *   4) Blend mượt về idle sau khi thoại + animation xong, mở khóa ván kế.
 *
 * Dùng chung HUD tim #rps-hud / #rps-heart-pill / #rps-hearts-count /
 * #rps-hearts-float + localStorage key sparkle_rust_rps_hearts_v1 với
 * Kéo – Búa – Bao (đồng bộ 2 chiều qua sự kiện sparkle:rps-hearts).
 * Không chạy đồng thời với Kéo – Búa – Bao.
 *
 * API gỡ lỗi / QA: window.sparkleGuessHand
 */
(function () {
  'use strict';

  if (window.__sparkleGuessHandInstalled) return;
  window.__sparkleGuessHandInstalled = true;

  // ─────────────────────────── Cấu hình trung tâm ───────────────────────────

  var CFG = {
    // 5 VMD của Đoán Tay (cấu hình tập trung tại đây — đổi đường dẫn chỉ cần sửa
    // các dòng vmdUrl). Các clip không có track xương mắt/morph mặt nên không
    // đụng ExpressionController, eye-glance hay lip-sync.
    vmds: {
      hideIntro: {
        id: 'hideIntro', label: 'Giấu tay',
        vmdUrl: '/assets/mmd/Sparxie/anim/guess_hand/hands_hide_intro.vmd',
        durationMs: 1500, loop: false
      },
      hideHoldLoop: {
        id: 'hideHoldLoop', label: 'Giữ tay',
        vmdUrl: '/assets/mmd/Sparxie/anim/guess_hand/hands_hide_hold.vmd',
        durationMs: 2000, loop: true
      },
      // Gây áp lực (nhánh bịp + lộ sơ hở): giật mình 1 lần, Frame 0 & Frame 45
      // khớp sẵn hands_hide_hold để vào/ra vòng hold không bị nhảy dáng.
      pressStartle: {
        id: 'pressStartle', label: 'Giật mình',
        vmdUrl: '/assets/mmd/Sparxie/anim/guess_hand/press_startle.vmd',
        durationMs: 1500, loop: false,
        crossFadeMs: 80,   // cross-fade nhanh từ hideHoldLoop (giữ độ giật sắc nét ở 0.17s)
        returnFadeMs: 140  // cross-fade mượt trở lại hideHoldLoop khi clip kết thúc
      },
      revealLeft: {
        id: 'revealLeft', label: 'Lật tay trái',
        vmdUrl: '/assets/mmd/Sparxie/anim/guess_hand/reveal_left.vmd',
        durationMs: 2500, loop: false
      },
      revealRight: {
        id: 'revealRight', label: 'Lật tay phải',
        vmdUrl: '/assets/mmd/Sparxie/anim/guess_hand/reveal_right.vmd',
        durationMs: 2500, loop: false
      }
    },
    // Mốc lộ kết quả (ms) kể từ lúc phát VMD lật tay.
    revealTimestamp: 800,
    // Xác suất bịp: mặc định 35%; khi affectionHearts >= highAffectionThreshold giảm còn 25%.
    bluffChance: 0.35,
    bluffChanceHighAffection: 0.25,
    highAffectionThreshold: 5,
    // Khi bịp: 70% liếc mắt giả về bàn tay rỗng.
    fakeGlanceChance: 0.7,
    // Khi gây áp lực lúc đang bịp: 75% lộ sơ hở (Shock → Blush + liếc về tay thật).
    pressureExposeChance: 0.75,
    glanceMsMin: 600,
    glanceMsMax: 900,
    pressureShockMs: 500,
    // Trễ ngắn sau khi badge hiện để trình duyệt kịp vẽ badge rồi mới gọi LLM/thoại.
    postBadgeDelayMs: 160,
    // Chờ thêm một nhịp ngắn sau khi thoại + animation xong mới blend idle / mở khóa.
    idleSettleMs: 320,
    introSafetyMarginMs: 250,
    // Thời gian an toàn tuyệt đối cho VMD lật tay (kể từ lúc bắt đầu reveal).
    revealSafetyMs: 6000,
    dialogueTimeoutMs: 20000,
    speechWaitMaxMs: 26000,
    streakRequired: 2,

    // Tim yêu thích dùng chung với Kéo – Búa – Bao.
    heartsStorageKey: 'sparkle_rust_rps_hearts_v1',
    heartsDefault: 0,
    streakModeStorageKey: 'sparkle_rust_guess_streak_mode_v1',

    // Hook gỡ lỗi cho QA (mặc định null = random công bằng bình thường).
    debugForceSecretHand: null,     // 'left' | 'right' | null
    debugForceBluffing: null,       // true | false | null
    debugForceFakeGlance: null,     // true | false | null
    debugForcePressureExpose: null, // true | false | null

    // Câu thoại dự phòng khi chưa có API key / LLM lỗi (tiếng Việt trung tính,
    // không phụ thuộc đại từ nhân xưng để dùng được cho cả Sparkle lẫn Evanescia).
    localLines: {
      hint: [
        { t: 'Hmm… tay nào nhỉ? Nhìn kỹ biểu cảm của mình đi, mình không nói đáp án đâu nha!', e: 'Exp_07_ShyBlush' },
        { t: 'Đoán thử xem vật đang giấu ở tay nào nào… chú ý ánh mắt và nét mặt mình một chút nhé!', e: 'Exp_03_Smug' },
        { t: 'Mình giấu kỹ lắm đó nha… nhưng biểu cảm có thể tố cáo mình đấy, nhìn cho kỹ vào!', e: 'Exp_14_SmirkDoubt' }
      ],
      pressure_check: [
        { t: 'Áp lực gì chứ… mình vẫn bình tĩnh mà, đoán đi nào!', e: 'Exp_01_Happy' },
        { t: 'Hừm… cậu nhìn kỹ thế làm mình hơi run rồi đó… nhưng mình không nói đáp án đâu nha!', e: 'Exp_07_ShyBlush' },
        { t: 'Căng thẳng quá đi… nhưng mình vẫn giấu kỹ lắm, đoán thử xem!', e: 'Exp_03_Smug' }
      ],
      player_win_pick: [
        { t: 'Ơ… mình thua thật rồi à? Thôi được, cậu chọn một món làm phần thưởng đi…', e: 'Exp_08_Pout' },
        { t: 'Trời ơi, bị cậu đoán trúng rồi… Đành chịu, chọn một món đồ của mình đi nào…', e: 'Exp_12_Worried' }
      ],
      player_win_no_items: [
        { t: 'Thua rồi… mà trên người mình chẳng còn món nào để đưa nữa! Chơi lại ván nữa nhé?', e: 'Exp_05_WinkTease' },
        { t: 'Bị cậu đoán trúng rồi, mà còn gì để cởi đâu nữa! Ván nữa không?', e: 'Exp_07_ShyBlush' }
      ],
      player_win_streak_one: [
        { t: 'Hừm, cậu mới đoán đúng một ván thôi! Thắng thêm vài ván liên tiếp nữa mới được nhận thưởng nha!', e: 'Exp_08_Pout' },
        { t: 'Đúng rồi đó… nhưng chuỗi thắng mới đi được một nửa thôi, thắng thêm ván nữa đi nào!', e: 'Exp_12_Worried' }
      ],
      player_win_closed: [
        { t: 'Trời ơi, bị cậu đoán trúng rồi! Ván sau chơi lại nhé!', e: 'Exp_08_Pout' },
        { t: 'Thua mất rồi… Thôi, chơi lại ván nữa đi!', e: 'Exp_12_Worried' }
      ],
      player_lose: [
        { t: 'Hì hì, đoán sai rồi nha! Vật đang giấu ở bên kia đó — được cộng thêm một trái tim rồi, chơi tiếp không?', e: 'Exp_05_WinkTease' },
        { t: 'Thấy chưa, mình bịp giỏi lắm đó! Thêm một trái tim rồi nha, ván nữa nhé?', e: 'Exp_06_TongueBleh' },
        { t: 'Ngây thơ quá đi! Thêm một trái tim cho cậu rồi đó, chơi lại ván nữa đi!', e: 'Exp_02_BigLaugh' }
      ],
      player_lose_high_affection: [
        { t: 'Hì hì, lại đoán sai nữa rồi~ Thêm một nụ hôn gió với trái tim nữa cho cậu đó, chơi tiếp không?', e: 'Exp_16_KissPucker' },
        { t: 'Đoán sai rồi nha cưng~ Vật đang giấu ở bên kia đó, thêm một trái tim và nụ hôn gió nữa nè!', e: 'Exp_02_BigLaugh' }
      ],
      reward_picked: [
        { t: 'Aaa mất món đồ đó thật rồi… Nhớ chơi lại để chuộc lại đấy nhé!', e: 'Exp_07_ShyBlush' },
        { t: 'Món đồ đó bị lấy mất rồi… Thôi, ván sau chơi tiếp nha!', e: 'Exp_08_Pout' }
      ],
      reward_skipped: [
        { t: 'May quá, được tha cho rồi! Ván sau chơi tiếp nha!', e: 'Exp_05_WinkTease' }
      ]
    }
  };

  // Bảng preset dự phòng (đồng bộ với guess_hand_mapping trong expressions_map.json)
  // để state/timeline vẫn nhất quán khi map chưa tải xong.
  var PRESET_FALLBACK = {
    idle: { default: 'Exp_01_Happy', idle_long: 'Exp_15_Sleepy' },
    tell_honest: { default: 'Exp_07_ShyBlush', alt: 'Exp_12_Worried' },
    tell_bluff: { default: 'Exp_03_Smug', alt: 'Exp_14_SmirkDoubt' },
    pressure_exposed_shock: { default: 'Exp_11_Shock' },
    pressure_exposed_blush: { default: 'Exp_07_ShyBlush' },
    pressure_bluff_calm: { default: 'Exp_03_Smug' },
    pressure_honest_calm: { default: 'Exp_01_Happy', alt: 'Exp_04_WinkL' },
    outcome_player_win: { dialogue: 'Exp_08_Pout', alt: 'Exp_12_Worried' },
    outcome_unequip_outer: { dialogue: 'Exp_07_ShyBlush', alt: 'Exp_08_Pout' },
    outcome_unequip_inner: { dialogue: 'Exp_11_Shock', alt: 'Exp_07_ShyBlush' },
    outcome_unequip_none_left: { dialogue: 'Exp_05_WinkTease', alt: 'Exp_07_ShyBlush' },
    outcome_player_lose_gain_heart: { dialogue: 'Exp_05_WinkTease', alt: 'Exp_06_TongueBleh', extra: ['Exp_02_BigLaugh'] },
    outcome_player_lose_high_affection: { dialogue: 'Exp_16_KissPucker', alt: 'Exp_02_BigLaugh', extra: ['Exp_05_WinkTease'] }
  };

  var INNER_GARMENT_RE = /(innerwear|pant(?:y|ies)|skirt_panties|bra|bikini|bottom|lingerie|pants\d*|nipple|vagina|underwear)/i;

  // ─────────────────────────── State ───────────────────────────

  var state = {
    panelOpen: false,
    phase: 'idle', // 'idle' | 'intro' | 'guessing' | 'reveal' | 'resolved' | 'reward'
    busy: false,
    roundSeq: 0,
    round: null,
    hearts: 0,
    winStreak: 0,
    streakMode: false,
    pickerItems: [],
    lastDialogue: null,
    lastGlance: null,
    playedAny: false,
    initialized: false
  };

  var dialogueSeq = 0;
  var lastLocalIdx = {};
  var floatTimer = null;
  var bumpTimer = null;
  var floatHeartTimer = null;
  var toastTimer = null;
  var els = {};
  var userPos = null;
  var dragState = null;

  // ─────────────────────────── Helpers chung ───────────────────────────

  function $(id) { return document.getElementById(id); }

  function emit(name, detail) {
    try { window.dispatchEvent(new CustomEvent(name, { detail: detail })); } catch (_) {}
  }

  function isOpen() {
    return !!(els.panel && !els.panel.classList.contains('hidden'));
  }

  function notifyIgnore() {
    try { if (typeof window.__sparkleRefreshIgnore === 'function') window.__sparkleRefreshIgnore(); } catch (_) {}
  }

  function showGuessToast(msg) {
    var el = $('sparkle-toast');
    if (!el) return;
    el.textContent = String(msg || '');
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      if (el) el.classList.add('hidden');
    }, 2400);
  }

  function getCtl() {
    return window.sparkleExpressions || null;
  }

  // ─────────────────────────── Heart_Prop trong lòng bàn tay ───────────────────────────
  // Prop 3D dùng chung (window.sparkleHeartProp) chỉ hiện khi đoán ĐÚNG, gắn vào
  // xương cổ tay của bàn tay đang mở (reveal_left/reveal_right). Mọi pha còn lại
  // (Idle, Kéo – Búa – Bao, giấu tay, đoán sai, đóng bảng, hết ván) đều ẩn.
  function getHeartPropApi() {
    return window.sparkleHeartProp || null;
  }

  function hideHeartPropSafe(reason) {
    var hp = getHeartPropApi();
    if (!hp) return false;
    try {
      if (typeof hp.hide === 'function') return !!hp.hide(reason || 'guess_hide');
      if (typeof hp.reset === 'function') return !!hp.reset(reason || 'guess_hide');
    } catch (_) {}
    return false;
  }

  function revealHeartPropSafe(round) {
    if (!round || round.outcome !== 'player_win' || !round.chosen || round.chosen !== round.secretHand) {
      hideHeartPropSafe('wrong_guess');
      return false;
    }
    var hp = getHeartPropApi();
    if (!hp) return false;
    try {
      if (typeof hp.ensureLoaded === 'function') {
        var lp = hp.ensureLoaded();
        if (lp && typeof lp.then === 'function') lp.then(function () {}, function () {});
      }
      if (typeof hp.startReveal === 'function') {
        var p = hp.startReveal(round.secretHand, {
          roundId: round.id,
          motionId: round.revealMotionId,
          hand: round.secretHand,
          chosen: round.chosen
        });
        if (p && typeof p.then === 'function') p.then(function () {}, function () {});
        return true;
      }
    } catch (_) {}
    return false;
  }

  function is3dMode() {
    try {
      return !!(window.sparkleApp && typeof window.sparkleApp.getViewMode === 'function' && window.sparkleApp.getViewMode() === '3d');
    } catch (_) { return false; }
  }

  function is3dLoaded() {
    var mmd = window.sparkleMMD;
    if (!is3dMode() || !mmd || typeof mmd.playAction !== 'function') return null;
    var loaded = false;
    try { loaded = !!(typeof mmd.isLoaded === 'function' && mmd.isLoaded()); } catch (_) {}
    return loaded ? mmd : null;
  }

  function randInt(min, max) {
    var a = Math.floor(Number(min) || 0);
    var b = Math.floor(Number(max) || 0);
    if (b < a) { var t = a; a = b; b = t; }
    return a + Math.floor(Math.random() * (b - a + 1));
  }

  function handSideLabel(hand) {
    if (hand === 'left') return 'trái';
    if (hand === 'right') return 'phải';
    return '?';
  }

  function handDisplayLabel(hand) {
    if (hand === 'left') return 'Tay trái';
    if (hand === 'right') return 'Tay phải';
    return '—';
  }

  function handDisplayFull(hand) {
    if (hand === 'right') return '🫲 Tay phải';
    if (hand === 'left') return '🫱 Tay trái';
    return '—';
  }

  // ─────────────────────────── Tim yêu thích (affectionHearts) ───────────────────────────

  function readHearts() {
    try {
      var raw = window.localStorage ? window.localStorage.getItem(CFG.heartsStorageKey) : null;
      var n = parseInt(raw, 10);
      if (isFinite(n) && n >= 0) return n;
    } catch (_) {}
    return CFG.heartsDefault || 0;
  }

  function writeHearts(v) {
    try {
      if (window.localStorage) window.localStorage.setItem(CFG.heartsStorageKey, String(v));
    } catch (_) {}
  }

  function renderHearts() {
    if (els.hearts) els.hearts.textContent = String(state.hearts | 0);
    if (els.heartPill) els.heartPill.setAttribute('aria-label', 'Số tim yêu thích: ' + (state.hearts | 0));
  }

  function showHeartGain(amount) {
    if (!(amount > 0)) return;
    if (els.heartPill) {
      els.heartPill.classList.remove('rps-bump');
      void els.heartPill.offsetWidth;
      els.heartPill.classList.add('rps-bump');
      clearTimeout(bumpTimer);
      bumpTimer = setTimeout(function () {
        if (els.heartPill) els.heartPill.classList.remove('rps-bump');
      }, 720);
    }
    if (els.heartsFloat) {
      els.heartsFloat.textContent = '+' + amount + ' ❤️';
      els.heartsFloat.classList.remove('hidden', 'rps-float-run');
      void els.heartsFloat.offsetWidth;
      els.heartsFloat.classList.add('rps-float-run');
      clearTimeout(floatTimer);
      floatTimer = setTimeout(function () {
        if (els.heartsFloat) {
          els.heartsFloat.classList.add('hidden');
          els.heartsFloat.classList.remove('rps-float-run');
        }
      }, 1250);
    }
  }

  function setHearts(n) {
    var v = Math.max(0, Math.floor(Number(n) || 0));
    state.hearts = v;
    writeHearts(v);
    renderHearts();
    emit('sparkle:rps-hearts', { hearts: v });
    return v;
  }

  function resetHearts() {
    return setHearts(CFG.heartsDefault || 0);
  }

  function addHearts(delta) {
    var d = Math.floor(Number(delta) || 0);
    if (!d) return 0;
    var next = Math.max(0, (state.hearts | 0) + d);
    var applied = next - (state.hearts | 0);
    state.hearts = next;
    writeHearts(next);
    renderHearts();
    if (applied > 0) showHeartGain(applied);
    emit('sparkle:rps-hearts', { hearts: next, delta: applied });
    return applied;
  }

  // ─────────────────────────── Chế độ chuỗi thắng ──────���────────────────────

  function readStreakMode() {
    try {
      var raw = window.localStorage ? window.localStorage.getItem(CFG.streakModeStorageKey) : null;
      return raw === '1' || raw === 'true';
    } catch (_) { return false; }
  }

  function renderStreak() {
    if (!els.streakCount) return;
    var n = state.winStreak | 0;
    var req = CFG.streakRequired || 2;
    els.streakCount.textContent = state.streakMode ? ('🔥 ' + n + '/' + req) : ('🔥 ' + n);
    els.streakCount.classList.toggle('is-on', !!state.streakMode);
  }

  function setStreakMode(on) {
    var v = !!on;
    if (state.busy && v !== state.streakMode) return false;
    if (v === state.streakMode) {
      if (els.streakToggle) els.streakToggle.checked = v;
      renderStreak();
      return true;
    }
    state.streakMode = v;
    state.winStreak = 0;
    try { if (window.localStorage) window.localStorage.setItem(CFG.streakModeStorageKey, v ? '1' : '0'); } catch (_) {}
    if (els.streakToggle) els.streakToggle.checked = v;
    renderStreak();
    emit('sparkle:guess-streak-mode', { streakMode: v, winStreak: 0 });
    notifyIgnore();
    return true;
  }

  // ─────────────────────────── Trang phục / phần thưởng ───────────────────────────

  function getOutfitPanel() {
    return window.SparxieOutfitPanel || null;
  }

  function getPieceLabel(piece, family) {
    var panel = getOutfitPanel();
    if (panel && typeof panel.getPieceLabel === 'function') {
      try {
        var lbl = panel.getPieceLabel(piece, family);
        if (lbl) return lbl;
      } catch (_) {}
    }
    try {
      var cmd = window.sparkleOutfitCommands;
      if (cmd && typeof cmd.getAliases === 'function') {
        var map = (cmd.getAliases() || {}).pieces || {};
        if (map[piece]) return map[piece];
      }
    } catch (_) {}
    return piece;
  }

  // Các món đang thực sự được mặc / hiển thị (khớp với applyOutfit của bảng trang phục):
  // - Sparkle: chỉ các mảnh thuộc họ (family) của bộ đang chọn.
  // - Evanescia: mảnh Lunar thuộc family hiện tại + các mảnh Lingerie mặc đè.
  function getEquippedItems(outfitState) {
    var panel = getOutfitPanel();
    var st = outfitState || (panel && typeof panel.getState === 'function' ? panel.getState() : null);
    if (!st || !st.pieces) return [];
    var profile = '';
    try {
      profile = panel && typeof panel.getProfile === 'function' ? panel.getProfile() : '';
    } catch (_) { profile = ''; }
    var families = [];
    if (st.family) families.push(st.family);
    if (profile === 'evanescia' && st.pieces.lingerie && families.indexOf('lingerie') === -1) {
      families.push('lingerie');
    }
    var out = [];
    families.forEach(function (fam) {
      var map = st.pieces[fam];
      if (!map || typeof map !== 'object') return;
      Object.keys(map).forEach(function (piece) {
        if (map[piece] === true) {
          out.push({ piece: piece, family: fam, label: getPieceLabel(piece, fam) });
        }
      });
    });
    return out;
  }

  function getOutfitContext() {
    var panel = getOutfitPanel();
    if (!panel || typeof panel.getState !== 'function') {
      return {
        available: false, profile: '', outfit: '', outfit_label: '', family: '',
        equipped_items: [], equipped_labels: []
      };
    }
    var st = panel.getState();
    var items = getEquippedItems(st);
    var prof = '';
    var outfitLabel = '';
    try { prof = typeof panel.getProfile === 'function' ? panel.getProfile() : ''; } catch (_) {}
    try { outfitLabel = typeof panel.getOutfitLabel === 'function' ? panel.getOutfitLabel() : (st.outfit || ''); } catch (_) {}
    return {
      available: true,
      profile: prof,
      outfit: st.outfit || '',
      outfit_label: outfitLabel || st.outfit || '',
      family: st.family || '',
      equipped_items: items.map(function (x) { return { piece: x.piece, family: x.family, label: x.label }; }),
      equipped_labels: items.map(function (x) { return x.label; })
    };
  }

  // Cởi 1 món qua đúng pipeline hiện có của bảng trang phục (setPiece → applyOutfit
  // → physics drop + refreshPieceButtons + lưu localStorage). Tạm gộp batch phản ứng
  // để outfit_reactions không tự nói chen câu khác; câu phản ứng theo ngữ cảnh do
  // mini-game phát sau đó.
  function unequipPiece(item) {
    var panel = getOutfitPanel();
    if (!panel || typeof panel.setPiece !== 'function') return false;
    var rx = window.sparkleReactions;
    var batched = !!(rx && typeof rx.beginBatch === 'function');
    if (batched) {
      try { rx.beginBatch(); } catch (_) { batched = false; }
    }
    var ok = false;
    try {
      var before = typeof panel.getState === 'function' ? panel.getState() : null;
      var wasOn = !!(before && before.pieces && before.pieces[item.family] && before.pieces[item.family][item.piece]);
      panel.setPiece(item.piece, false, item.family);
      var after = typeof panel.getState === 'function' ? panel.getState() : null;
      var stillOn = !!(after && after.pieces && after.pieces[item.family] && after.pieces[item.family][item.piece]);
      ok = wasOn && !stillOn;
    } catch (e) {
      console.warn('[Guess] Không cởi được món đồ:', e && e.message ? e.message : e);
      ok = false;
    } finally {
      if (batched) {
        try { rx.endBatch(); } catch (_) {}
      }
    }
    return ok;
  }

  function renderRewardPicker() {
    if (!els.rewardList) return;
    els.rewardList.innerHTML = '';
    state.pickerItems.forEach(function (item) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'rps-reward-item';
      b.setAttribute('data-rps-piece', item.piece);
      b.setAttribute('data-rps-family', item.family);
      b.title = 'Cởi ' + item.label + ' để trao cho nhân vật';
      var ico = document.createElement('span');
      ico.className = 'rps-reward-item-ico';
      ico.setAttribute('aria-hidden', 'true');
      ico.textContent = '👗';
      var name = document.createElement('span');
      name.className = 'rps-reward-item-name';
      name.textContent = item.label;
      var hint = document.createElement('span');
      hint.className = 'rps-reward-item-hint';
      hint.textContent = 'Trao';
      b.appendChild(ico);
      b.appendChild(name);
      b.appendChild(hint);
      els.rewardList.appendChild(b);
    });
  }

  // Bảng cao thêm khi mở khung chọn thưởng → kéo bảng lên cho vừa đáy màn hình
  // (để danh sách món + nút “Tha cho nhân vật” luôn nhìn thấy, không bị cắt).
  function ensurePanelFitsForReward() {
    var panel = els.panel;
    if (!panel || panel.classList.contains('hidden')) return;
    var vh = window.innerHeight || 1080;
    var rect = panel.getBoundingClientRect();
    if (rect.bottom <= vh - 12) return;
    var maxH = Math.max(240, vh - 24);
    var newTop = Math.max(12, Math.round(vh - 12 - Math.min(rect.height, maxH)));
    if (!state.rewardPrevTop) state.rewardPrevTop = panel.style.top || '';
    panel.style.top = newTop + 'px';
    if (userPos) userPos = { left: userPos.left, top: newTop };
  }

  function openRewardPicker(seq, items) {
    state.phase = 'reward';
    state.pickerItems = (items || []).slice();
    renderRewardPicker();
    if (els.reward) els.reward.classList.remove('hidden');
    ensurePanelFitsForReward();
    var r = state.round;
    if (r && r.seq === seq) r.rewardPickerOpenedAt = Date.now();
    setStatus('Bạn thắng! Chọn 1 món đồ làm phần thưởng.');
    updateButtons();
    notifyIgnore();
    emit('sparkle:guess-round', {
      phase: 'reward-open', roundId: (r && r.seq === seq) ? r.id : 0,
      items: state.pickerItems.map(function (x) { return { piece: x.piece, family: x.family, label: x.label }; }),
      at: Date.now()
    });
  }

  function closeRewardPicker() {
    state.pickerItems = [];
    if (els.rewardList) els.rewardList.innerHTML = '';
    if (els.reward) els.reward.classList.add('hidden');
    // Trả bảng về vị trí cũ sau khi khung chọn thưởng đóng (nếu bảng còn mở).
    var prev = state.rewardPrevTop || '';
    state.rewardPrevTop = '';
    if (prev && els.panel && !els.panel.classList.contains('hidden')) {
      els.panel.style.top = prev;
      if (userPos) userPos = { left: userPos.left, top: parseInt(prev, 10) || userPos.top };
    }
  }

  // ─────────────────────────── Biểu cảm / liếc mắt (ExpressionController) ───────────────────────────

  function guessEntries(key) {
    var out = [];
    var ctl = getCtl();
    try {
      if (ctl && typeof ctl.getGuessMapping === 'function') {
        var m = ctl.getGuessMapping();
        if (m && m[key] && typeof m[key] === 'object') out.push(m[key]);
      }
    } catch (_) {}
    if (PRESET_FALLBACK[key]) out.push(PRESET_FALLBACK[key]);
    return out;
  }

  function entryValue(entry, variant) {
    if (!entry || !variant) return '';
    if (!Object.prototype.hasOwnProperty.call(entry, variant)) return '';
    var v = entry[variant];
    if (typeof v === 'string' && v) return v;
    if (Array.isArray(v) && v.length && typeof v[0] === 'string') return v[0];
    return '';
  }

  function variantExists(key, variant) {
    var entries = guessEntries(key);
    for (var i = 0; i < entries.length; i++) {
      if (entryValue(entries[i], variant)) return true;
    }
    return false;
  }

  // variants: mảng tên biến thể ưu tiên (vd ['alt','dialogue']) hoặc một chuỗi.
  // Trả về preset id đầu tiên tìm thấy; nếu không có biến thể nào khớp thì rơi về
  // thứ tự mặc định default → dialogue → reveal → idle_long → alt → extra.
  function resolveGuessPreset(key, variants) {
    var order = Array.isArray(variants) ? variants.slice() : (variants ? [variants] : []);
    var entries = guessEntries(key);
    var i, j, v, val;
    for (i = 0; i < order.length; i++) {
      v = order[i];
      for (j = 0; j < entries.length; j++) {
        val = entryValue(entries[j], v);
        if (val) return val;
      }
    }
    var auto = ['default', 'dialogue', 'reveal', 'idle_long', 'alt', 'extra'];
    for (j = 0; j < entries.length; j++) {
      for (i = 0; i < auto.length; i++) {
        val = entryValue(entries[j], auto[i]);
        if (val) return val;
      }
    }
    return '';
  }

  function randomVariantPick(key, variants) {
    var list = (Array.isArray(variants) && variants.length) ? variants.slice() : ['default'];
    var viable = [];
    for (var i = 0; i < list.length; i++) {
      if (variantExists(key, list[i])) viable.push(list[i]);
    }
    if (!viable.length) viable = list;
    var chosen = viable[Math.floor(Math.random() * viable.length)] || list[0];
    var expr = resolveGuessPreset(key, [chosen]);
    if (!expr) {
      // Biến thể không tồn tại trong cả map lẫn fallback → lấy mặc định.
      expr = resolveGuessPreset(key, []);
    }
    return { variant: chosen, expr: expr || '' };
  }

  // Áp biểu cảm preset (Exp_XX_Name) trực tiếp qua ExpressionController, không đặt
  // hold timer (holdMs:null) để không bị auto-reset về neutral giữa ván.
  function applyGuessExpression(expressionId, opts) {
    opts = opts || {};
    var id = String(expressionId == null ? '' : expressionId).trim();
    if (!id || id.toLowerCase() === 'neutral') return false;
    var ctl = getCtl();
    if (ctl && typeof ctl.setExpression === 'function') {
      try {
        if (typeof ctl.isFaceRigReady !== 'function' || ctl.isFaceRigReady()) {
          var setOpts = {
            intensity: 1,
            fadeMs: (opts.fadeMs !== undefined && opts.fadeMs !== null) ? opts.fadeMs : 200,
            holdMs: (opts.holdMs !== undefined) ? opts.holdMs : null,
            source: opts.source || 'guess'
          };
          // Ưu tiên API setExpression của mmd_controller: nó còn huỷ timer reset
          // 6.2s còn sót lại từ triggerPose của sayLine (nếu không, timer cũ có
          // thể bắn resetExpressionNow và xoá mất biểu cảm guess:idle sau khi ván
          // kết thúc).
          var mmdSet = window.sparkleMMD;
          var res = null;
          if (mmdSet && typeof mmdSet.setExpression === 'function' &&
              typeof mmdSet.getExpressionController === 'function' &&
              mmdSet.getExpressionController() === ctl) {
            res = mmdSet.setExpression(id, setOpts);
          }
          if (!res) res = ctl.setExpression(id, setOpts);
          if (res) return true;
        }
      } catch (_) {}
    }
    // Dự phòng: controller chưa sẵn sàng nhưng model 3D đã tải → thử đường MMD.
    try {
      var mmd = window.sparkleMMD;
      if (is3dLoaded() && mmd && typeof mmd.triggerExpression === 'function') {
        mmd.triggerExpression(id, {
          holdMs: (opts.holdMs !== undefined ? opts.holdMs : null),
          fadeMs: opts.fadeMs,
          source: opts.source || 'guess',
          manual: true
        });
        return true;
      }
    } catch (_) {}
    return false;
  }

  function startGlanceSafe(hand, durationMs) {
    var ctl = getCtl();
    if (!ctl || typeof ctl.startGlance !== 'function') return null;
    try {
      if (typeof ctl.isFaceRigReady === 'function' && !ctl.isFaceRigReady()) return null;
      return ctl.startGlance({ hand: hand, durationMs: durationMs });
    } catch (_) { return null; }
  }

  function getGlanceInfoSafe() {
    try {
      var ctl = getCtl();
      if (ctl && typeof ctl.getGlanceInfo === 'function') {
        var g = ctl.getGlanceInfo();
        return g ? JSON.parse(JSON.stringify(g)) : null;
      }
    } catch (_) {}
    return null;
  }

  // Biểu cảm + liếc mắt "facial tell" khi bắt đầu vòng đoán.
  function applyFacialTell(r) {
    var now = Date.now();
    var tell;
    if (!r.isBluffing) {
      var pickH = randomVariantPick('tell_honest', ['default', 'alt']);
      var exprH = pickH.expr || 'Exp_07_ShyBlush';
      applyGuessExpression(exprH, { fadeMs: 240, holdMs: null, source: 'guess:tell_honest' });
      var durH = randInt(CFG.glanceMsMin, CFG.glanceMsMax);
      var glanceH = r.secretHand;
      var giH = startGlanceSafe(glanceH, durH);
      tell = {
        kind: 'honest', key: 'tell_honest', variant: pickH.variant || 'default',
        expression: exprH, glanceHand: glanceH, glanceMs: durH,
        glanceStartedAt: (giH && giH.startAt) ? giH.startAt : (giH ? Date.now() : 0),
        fakeGlance: false, glanceActive: !!giH
      };
    } else {
      var pickB = randomVariantPick('tell_bluff', ['default', 'alt']);
      var exprB = pickB.expr || 'Exp_03_Smug';
      applyGuessExpression(exprB, { fadeMs: 240, holdMs: null, source: 'guess:tell_bluff' });
      var durB = randInt(CFG.glanceMsMin, CFG.glanceMsMax);
      var fakeHand = r.secretHand === 'left' ? 'right' : 'left';
      var glanceB = null;
      var giB = null;
      var doFake = CFG.debugForceFakeGlance !== null && CFG.debugForceFakeGlance !== undefined
        ? !!CFG.debugForceFakeGlance
        : (Math.random() < Number(CFG.fakeGlanceChance));
      if (doFake) {
        glanceB = fakeHand;
        giB = startGlanceSafe(glanceB, durB);
      }
      tell = {
        kind: 'bluff', key: 'tell_bluff', variant: pickB.variant || 'default',
        expression: exprB, glanceHand: glanceB, glanceMs: glanceB ? durB : 0,
        glanceStartedAt: (giB && giB.startAt) ? giB.startAt : (giB ? Date.now() : 0),
        fakeGlance: !!glanceB, glanceActive: !!giB
      };
    }
    r.tell = tell;
    r.tellAppliedAt = now;
    r.timeline.tellAppliedAt = now;
    state.lastGlance = getGlanceInfoSafe();
    emit('sparkle:guess-round', {
      phase: 'tell', roundId: r.id, tell: tell, glance: state.lastGlance, at: now
    });
    return tell;
  }

  // ─────────────────────────── Badge / hiệu ứng ───────────────────────────

  function hideBadge() {
    if (!els.badge) return;
    els.badge.classList.add('hidden');
    els.badge.classList.remove('win', 'lose', 'draw', 'guess-empty');
    els.badge.removeAttribute('data-outcome');
    if (els.badgeTitle) els.badgeTitle.textContent = '';
    if (els.badgeDetail) els.badgeDetail.textContent = '';
  }

  function showBadge(kind, title, detail) {
    if (!els.badge) return;
    var cls = kind === 'win' ? 'win' : 'lose';
    els.badge.classList.remove('hidden', 'win', 'lose', 'draw', 'guess-empty');
    els.badge.classList.add(cls);
    if (kind !== 'win') els.badge.classList.add('guess-empty');
    els.badge.setAttribute('data-outcome', kind);
    if (els.badgeTitle) els.badgeTitle.textContent = String(title || '');
    if (els.badgeDetail) els.badgeDetail.textContent = String(detail || '');
  }

  function hideFloatHeart() {
    clearTimeout(floatHeartTimer);
    floatHeartTimer = null;
    if (!els.floatHeart) return;
    els.floatHeart.classList.add('hidden');
    els.floatHeart.classList.remove('guess-float-run');
  }

  function showFloatHeart() {
    if (!els.floatHeart) return;
    els.floatHeart.classList.remove('hidden', 'guess-float-run');
    void els.floatHeart.offsetWidth;
    els.floatHeart.classList.add('guess-float-run');
    clearTimeout(floatHeartTimer);
    floatHeartTimer = setTimeout(function () {
      if (els.floatHeart) {
        els.floatHeart.classList.add('hidden');
        els.floatHeart.classList.remove('guess-float-run');
      }
    }, 1200);
  }

  function setStatus(text) {
    if (els.status) els.status.textContent = String(text == null ? '' : text);
  }

  // ─────────────────────────── Hội thoại (câu local đã pre-render + TTS qua chat_app) ───────────────────────────

  function outcomeLabel(outcome) {
    if (outcome === 'player_win') return 'Bạn đoán đúng';
    if (outcome === 'player_lose') return 'Bạn đoán sai';
    return '';
  }

  function buildContext(kind, round, extra) {
    extra = extra || {};
    var outfit = getOutfitContext();
    var r = round || null;
    var tell = r && r.tell ? {
      kind: r.tell.kind,
      expression: r.tell.expression,
      glance_hand: r.tell.glanceHand,
      glance_ms: r.tell.glanceMs,
      glance_is_fake: !!r.tell.fakeGlance,
      note: r.tell.kind === 'honest'
        ? 'Nhân vật đang nói thật: biểu cảm hơi ngại/lo và ánh mắt liếc nhanh về bàn tay thật.'
        : (r.tell.glanceHand
          ? 'Nhân vật đang bịp: mặt tỏ ra tự mãn và ánh mắt liếc giả về bàn tay rỗng.'
          : 'Nhân vật đang bịp: mặt tỏ ra tự mãn, không liếc mắt.')
    } : null;
    var heartsUpdated = extra.hearts_updated !== undefined
      ? !!extra.hearts_updated
      : (kind === 'player_lose' || kind === 'player_lose_high_affection');
    var ctx = {
      game: 'doan_tay',
      event: kind,
      secret_hand: r ? r.secretHand : null,
      secret_hand_side: r ? handSideLabel(r.secretHand) : null,
      is_bluffing: !!(r && r.isBluffing),
      chosen_hand: r && r.chosen ? r.chosen : null,
      chosen_hand_side: r && r.chosen ? handSideLabel(r.chosen) : null,
      outcome: r ? (r.outcome || null) : null,
      outcome_label: outcomeLabel(r ? r.outcome : ''),
      player_guess_correct: r && r.outcome ? (r.outcome === 'player_win') : null,
      facial_tell: tell,
      pressure_used: !!(r && r.pressureUsed),
      pressure_result: r ? (r.pressureResult || null) : null,
      affection_hearts: state.hearts | 0,
      hearts_updated: heartsUpdated,
      win_streak: state.winStreak | 0,
      streak_mode: !!state.streakMode,
      streak_required: CFG.streakRequired || 2,
      reward_available: !!extra.reward_available,
      reward: extra.reward || null,
      pressure: extra.pressure || null,
      streak: extra.streak || null,
      outfit: outfit
    };
    return ctx;
  }

  function pickLocalLine(kind, ctx) {
    var list = CFG.localLines[kind] || CFG.localLines.hint;
    var idx = Math.floor(Math.random() * list.length);
    if (!(idx >= 0 && idx < list.length)) idx = 0;
    if (list.length > 1 && idx === lastLocalIdx[kind]) idx = (idx + 1) % list.length;
    lastLocalIdx[kind] = idx;
    var item = list[idx] || list[0];
    var text = String(item.t || '');
    if (ctx && ctx.reward && ctx.reward.label) text = text.replace(/\{item\}/g, ctx.reward.label);
    text = text.replace(/\{secret_label\}/g, ctx && ctx.secret_hand_side ? ctx.secret_hand_side : 'kia');
    text = text.replace(/\{hearts\}/g, String(state.hearts | 0));
    text = text.replace(/\{streak_needed\}/g, String((CFG.streakRequired || 2) - ((ctx && ctx.streak && ctx.streak.wins) ? ctx.streak.wins : 1)));
    return { t: text, e: item.e || '' };
  }

  function sanitizeExpression(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s || s.length > 32) return '';
    if (!/^[a-zA-Z0-9_ -]+$/.test(s)) return '';
    return s;
  }

  // Tách tag biểu cảm inline [exp:Exp_XX_Name] (ưu tiên parser dùng chung của
  // expression_controller.js; có bản dự phòng nếu thiếu).
  function splitExpTag(text) {
    var raw = String(text == null ? '' : text);
    var api = window.SparkleExpressionTags;
    if (api && typeof api.parse === 'function') {
      try {
        var p = api.parse(raw);
        return { clean: p.clean, exp: p.exp || '', tags: p.tags || [] };
      } catch (_) {}
    }
    if (raw.indexOf('[') === -1) return { clean: raw.trim(), exp: '', tags: [] };
    var tags = [];
    var replaced = raw.replace(/\[\s*exp\s*:\s*([A-Za-z0-9_]+)\s*\]/gi, function (_m, id) {
      if (id) tags.push(id);
      return '';
    });
    if (!tags.length) return { clean: raw.trim(), exp: '', tags: [] };
    var clean = replaced.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([,.!?;:…])/g, '$1').replace(/\s+\n/g, '\n').trim();
    return { clean: clean, exp: tags[0], tags: tags };
  }

  // Phát câu local đã pre-render cho mini-game (không gọi LLM /api/chat).
  // Biểu cảm do mini-game chỉ định (dlgOpts.presetExpr) luôn được ưu tiên.
  function triggerGuessDialogue(kind, round, extra, dlgOpts) {
    dlgOpts = dlgOpts || {};
    extra = extra || {};
    // Nếu engine kèo cược đang giữ biểu cảm / chờ trả về idle (vd sau khi thua kèo),
    // nhả lock để câu thoại thắng thường của host tự đặt biểu cảm.
    try {
      if (window.sparkleWager && typeof window.sparkleWager.onHostOutcomeDialogue === 'function') {
        window.sparkleWager.onHostOutcomeDialogue('guess', kind);
      }
    } catch (_) {}
    var seq = ++dialogueSeq;
    var ctx = buildContext(kind, round, extra);
    var fallback = pickLocalLine(kind, ctx);
    var fallbackExpr = sanitizeExpression(fallback.e);
    var presetExpr = sanitizeExpression(dlgOpts.presetExpr) || fallbackExpr || 'Exp_01_Happy';
    var startedAt = Date.now();
    var roundId = round ? round.id : 0;
    state.lastDialogue = {
      kind: kind, status: 'pending', context: ctx, roundId: roundId,
      requestedAt: startedAt, startedAt: startedAt, spokenAt: 0, source: 'pending',
      text: '', speech: '', expression: presetExpr, presetExpression: presetExpr
    };
    if (round && round.seq === state.roundSeq) {
      round.lastDialogueKind = kind;
      round.dialogueRequestedAt = startedAt;
      if (kind === 'hint') {
        if (!round.hintRequestedAt) round.hintRequestedAt = startedAt;
        round.timeline.hintRequestedAt = round.hintRequestedAt;
      }
      round.timeline['dialogueRequested_' + kind] = startedAt;
    }
    emit('sparkle:guess-dialogue', { phase: 'requested', kind: kind, context: ctx, roundId: roundId, at: startedAt });

    function doDeliver(clean, sp, expr, source) {
      if (seq !== dialogueSeq) return null;
      var spokenAt = Date.now();
      var scheduledAt = (state.lastDialogue && state.lastDialogue.deliverAt) || spokenAt;
      state.lastDialogue = {
        kind: kind, status: 'spoken', context: ctx, roundId: roundId,
        requestedAt: startedAt, startedAt: startedAt, spokenAt: spokenAt, deliverAt: scheduledAt, source: source || 'local',
        text: clean, speech: sp, expression: expr, presetExpression: expr
      };
      if (round && round.seq === state.roundSeq) {
        round.lastDialogueKind = kind;
        round.lastDialogueSpokenAt = spokenAt;
        round.timeline['dialogueSpoken_' + kind] = spokenAt;
        if (kind === 'hint') {
          round.hintSpokenAt = spokenAt;
          round.timeline.hintSpokenAt = spokenAt;
        }
      }
      try {
        var app = window.sparkleApp;
        if (app && typeof app.stopSpeech === 'function') {
          app.stopSpeech({ keepQueue: false });
        }
        if (app && typeof app.sayLine === 'function') {
          app.sayLine(clean, {
            expression: expr,
            speech: sp,
            subtitle: true,
            appendToChat: false
          });
        }
      } catch (e) {
        console.warn('[Guess] Không phát được câu thoại:', e && e.message ? e.message : e);
      }
      // Chốt lại biểu cảm do mini-game chọn: sayLine → triggerPose gắn hold 6.2s +
      // source 'pose'; gọi lại với holdMs:null để không bị auto-reset giữa ván và
      // để source 'guess:*' không bị _bindRps / đóng panel xử lý nhầm.
      try {
        applyGuessExpression(expr, {
          fadeMs: 200, holdMs: null, source: 'guess:dialogue:' + kind
        });
      } catch (_) {}
      // Gắn lại cú liếc mắt đúng lúc thoại thực sự bắt đầu để người chơi kịp thấy
      // (LLM có thể mất vài giây, cú liếc ban đầu lúc vào pha đoán đã tan).
      try {
        if (round && round.seq === state.roundSeq && state.round === round) {
          if (kind === 'hint' && round.tell && round.tell.glanceHand) {
            var gi = startGlanceSafe(round.tell.glanceHand, round.tell.glanceMs || randInt(CFG.glanceMsMin, CFG.glanceMsMax));
            if (gi) {
              round.tell.glanceStartedAt = gi.startAt || Date.now();
              round.tell.glanceActive = true;
            }
          } else if (kind === 'pressure_check' && round.pressureResult === 'exposed') {
            var gp = startGlanceSafe(round.secretHand, round.pressureGlanceMs || randInt(CFG.glanceMsMin, CFG.glanceMsMax));
            if (gp) round.pressureGlanceStartedAt = gp.startAt || Date.now();
          }
        }
      } catch (_) {}
      state.lastGlance = getGlanceInfoSafe();
      emit('sparkle:guess-dialogue', {
        phase: 'spoken', kind: kind, text: clean, speech: sp, expression: expr,
        source: source || 'local', context: ctx, roundId: roundId, at: spokenAt,
        deliverAt: scheduledAt, glance: state.lastGlance
      });
      if (round && round.seq === state.roundSeq && state.round === round) {
        // Câu thoại vừa bắt đầu → đặt lại mốc chờ thoại (timer an toàn tính từ lúc nói).
        round.speechDone = false;
        round.speechDoneAt = 0;
        round.speechTimedOut = false;
        if (round.timers.speechWait) {
          clearTimeout(round.timers.speechWait);
          round.timers.speechWait = 0;
        }
        try { maybeFinishRound(round.seq); } catch (_) {}
      }
      return state.lastDialogue;
    }

    function deliver(text, speech, expression, source) {
      if (seq !== dialogueSeq) return null;
      var rawText = String(text == null ? '' : text);
      var rawSpeech = String(speech == null ? rawText : speech);
      var pText = splitExpTag(rawText);
      var pSpeech = splitExpTag(rawSpeech);
      var clean = pText.clean;
      if (!clean) {
        var pf = splitExpTag(fallback.t);
        clean = pf.clean || String(fallback.t || '');
      }
      var sp = pSpeech.clean || clean;
      var expr = presetExpr || sanitizeExpression(expression) || fallbackExpr || 'Exp_01_Happy';
      var notBefore = Number(dlgOpts.notBefore) || 0;
      var wait = notBefore - Date.now();
      if (wait > 0) {
        state.lastDialogue.source = source || 'local';
        state.lastDialogue.text = clean;
        state.lastDialogue.speech = sp;
        state.lastDialogue.deliverAt = notBefore;
        setTimeout(function () {
          if (seq !== dialogueSeq) return;
          doDeliver(clean, sp, expr, source || 'local');
        }, wait);
        return state.lastDialogue;
      }
      return doDeliver(clean, sp, expr, source || 'local');
    }

    // Thoại mini-game chỉ dùng câu local đã pre-render (không gọi LLM /api/chat).
    return Promise.resolve(deliver(fallback.t, fallback.t, presetExpr, 'local'));
  }

  // ─────────────────────────── Nạp trước VMD ───────────────────────────

  function preloadGuessVmds() {
    var mmd = window.sparkleMMD;
    if (!mmd || typeof mmd.preloadAction !== 'function') return;
    try { if (typeof mmd.isLoaded === 'function' && !mmd.isLoaded()) return; } catch (_) { return; }
    ['hideIntro', 'hideHoldLoop', 'pressStartle', 'revealLeft', 'revealRight'].forEach(function (k) {
      var v = CFG.vmds[k];
      if (!v || !v.vmdUrl) return;
      try {
        var p = mmd.preloadAction(v.vmdUrl);
        if (p && typeof p.then === 'function') p.then(function () {}, function () {});
      } catch (_) {}
    });
    // Nạp sẵn prop trái tim dùng chung để lần đoán đúng đầu tiên hiện tức thì.
    try {
      var hp = getHeartPropApi();
      if (hp && typeof hp.ensureLoaded === 'function') {
        var hpP = hp.ensureLoaded();
        if (hpP && typeof hpP.then === 'function') hpP.then(function () {}, function () {});
      }
    } catch (_) {}
  }

  function clearRoundTimers(r) {
    if (!r || !r.timers) return;
    Object.keys(r.timers).forEach(function (k) {
      if (r.timers[k]) {
        clearTimeout(r.timers[k]);
        r.timers[k] = 0;
      }
    });
  }

  // ─────────────────────────── Vòng chơi: intro → hold → guessing ───────────────────────────

  function scheduleIntroFallback(r, reason, delay) {
    if (!r || r.introDone || r.finished) return;
    if (r.timers.introFallback) return;
    var seq = r.seq;
    var ms = Number(delay);
    if (!isFinite(ms) || ms < 0) ms = (Number(CFG.vmds.hideIntro.durationMs) || 1500) + (Number(CFG.introSafetyMarginMs) || 250);
    if (reason) r.introFallbackReason = reason;
    r.timers.introFallback = setTimeout(function () {
      r.timers.introFallback = 0;
      if (seq !== state.roundSeq || state.round !== r || r.introDone) return;
      markIntroDone(seq, r.introFallbackReason || 'fallback');
    }, ms);
  }

  function markIntroDone(seq, reason) {
    var r = state.round;
    if (!r || r.seq !== seq || seq !== state.roundSeq || r.introDone || r.finished) return;
    r.introDone = true;
    r.introDoneAt = Date.now();
    r.introDoneReason = reason || '';
    r.timeline.introDoneAt = r.introDoneAt;
    if (r.timers.introFallback) {
      clearTimeout(r.timers.introFallback);
      r.timers.introFallback = 0;
    }
    emit('sparkle:guess-round', {
      phase: 'intro-done', roundId: r.id, reason: r.introDoneReason,
      played: !!r.introPlayed, error: r.introError || '', at: r.introDoneAt
    });
    beginHold(r);
  }

  function startIntro(r) {
    var seq = r.seq;
    var vmd = CFG.vmds.hideIntro;
    r.introStartedAt = Date.now();
    r.timeline.introStartedAt = r.introStartedAt;
    r.stage = 'intro';
    r.introMotionId = 'guess_intro_' + r.id;
    r.motionId = r.introMotionId;
    hideHeartPropSafe('intro');
    var fallbackMs = ((Number(vmd.durationMs) || 1500) + (Number(CFG.introSafetyMarginMs) || 250));
    var mmd = is3dLoaded();
    if (mmd) {
      r.introAttempted = true;
      r.introVmd = vmd.vmdUrl;
      try {
        var p = mmd.playAction({
          id: r.introMotionId, name: 'Đoán Tay — Giấu tay',
          vmd: vmd.vmdUrl, hold: false, loop: false
        });
        if (p && typeof p.then === 'function') {
          p.then(function (res) {
            if (seq !== state.roundSeq || state.round !== r) return;
            if (res) {
              r.introPlayed = true;
              r.introDuration = Number(res.duration) || 0;
              emit('sparkle:guess-round', {
                phase: 'intro-playing', roundId: r.id, motionId: r.introMotionId,
                playing: true, duration: r.introDuration, at: Date.now()
              });
            } else {
              r.introPlayed = false;
              if (!r.introDone) scheduleIntroFallback(r, 'play_null', Math.min(fallbackMs, 900));
            }
          }, function (err) {
            if (seq !== state.roundSeq || state.round !== r) return;
            r.introPlayed = false;
            r.introError = String(err && err.message ? err.message : err || 'intro_failed');
            console.warn('[Guess] Không phát được VMD giấu tay:', r.introError);
            if (!r.introDone) scheduleIntroFallback(r, 'play_error', Math.min(fallbackMs, 900));
          });
        } else if (p) {
          r.introPlayed = true;
        }
        // Lưới an toàn: nếu động tác không kết thúc / chưa vào hold.
        scheduleIntroFallback(r, 'timer', fallbackMs);
      } catch (err) {
        r.introError = String(err && err.message ? err.message : err || 'intro_failed');
        console.warn('[Guess] Không phát được VMD giấu tay:', r.introError);
        scheduleIntroFallback(r, 'play_error', 500);
      }
    } else {
      r.introSkipped = is3dMode() ? '3d_not_loaded' : 'not_3d';
      scheduleIntroFallback(r, 'no_3d', 420);
    }
  }

  function beginHold(r) {
    if (!r || r.finished || r.seq !== state.roundSeq || state.round !== r) return;
    if (state.phase !== 'intro' && state.phase !== 'guessing') return;
    var seq = r.seq;
    var now = Date.now();
    r.holdStartedAt = now;
    r.timeline.holdStartedAt = now;
    r.stage = 'hold';
    var vmd = CFG.vmds.hideHoldLoop;
    r.holdMotionId = 'guess_hold_' + r.id;
    r.motionId = r.holdMotionId;
    hideHeartPropSafe('hold');
    var mmd = is3dLoaded();
    if (mmd) {
      r.holdAttempted = true;
      r.holdVmd = vmd.vmdUrl;
      try {
        var p = mmd.playAction({
          id: r.holdMotionId, name: 'Đoán Tay — Giữ tay',
          vmd: vmd.vmdUrl, hold: false, loop: true
        });
        if (p && typeof p.then === 'function') {
          p.then(function (res) {
            if (state.round !== r) return;
            if (res) {
              r.holdPlaying = true;
              r.holdDuration = Number(res.duration) || 0;
              if (r.chosen || r.finished) return;
              emit('sparkle:guess-round', {
                phase: 'hold-playing', roundId: r.id, motionId: r.holdMotionId,
                playing: true, loop: true, duration: r.holdDuration, at: Date.now()
              });
            }
          }, function (err) {
            if (state.round !== r) return;
            r.holdPlaying = false;
            r.holdError = String(err && err.message ? err.message : err || 'hold_failed');
            console.warn('[Guess] Không phát được VMD giữ tay:', r.holdError);
          });
        } else if (p) {
          r.holdPlaying = true;
        }
      } catch (err) {
        r.holdError = String(err && err.message ? err.message : err || 'hold_failed');
        console.warn('[Guess] Không phát được VMD giữ tay:', r.holdError);
      }
    } else {
      r.holdSkipped = is3dMode() ? '3d_not_loaded' : 'not_3d';
    }

    // Vào pha đoán: mở khóa 2 nút tay + nút Gây áp lực.
    state.phase = 'guessing';
    r.guessingEnteredAt = now;
    r.timeline.guessingEnteredAt = now;
    updateButtons();
    setStatus('Nhân vật đang giấu tay... Nhìn kỹ biểu cảm rồi chọn Tay phải (bên trái màn hình) hoặc Tay trái (bên phải màn hình)!');
    notifyIgnore();
    emit('sparkle:guess-round', {
      phase: 'hold', roundId: r.id, motionId: r.holdMotionId, loop: true,
      holdPlaying: !!r.holdPlaying, holdError: r.holdError || '', at: now
    });
    emit('sparkle:guess-round', {
      phase: 'guessing', roundId: r.id, at: now,
      secretHand: r.secretHand, isBluffing: !!r.isBluffing
    });

    // Facial tell + lời gợi ý (LLM/TTS) — không nói thẳng đáp án.
    r.hintRequestedAt = Date.now();
    r.timeline.hintRequestedAt = r.hintRequestedAt;
    applyFacialTell(r);
    triggerGuessDialogue('hint', r, {}, { presetExpr: r.tell ? r.tell.expression : '' });
  }

  // ─────────────────────────── Gây áp lực (1 lần/ván) ───────────────────────────

  function markPressureStartleDone(r, reason) {
    if (!r || r.pressureStartleDone) return;
    if (r.timers && r.timers.pressureStartleFallback) {
      clearTimeout(r.timers.pressureStartleFallback);
      r.timers.pressureStartleFallback = 0;
    }
    r.pressureStartleDone = true;
    r.pressureStartleDoneAt = Date.now();
    r.timeline.pressureStartleDoneAt = r.pressureStartleDoneAt;
    r.pressureStartleDoneReason = reason || '';
    if (r.stage === 'pressure') r.stage = 'hold';
    r.motionId = r.holdMotionId;
    if (reason === 'chain') r.holdPlaying = true;
    emit('sparkle:guess-round', {
      phase: 'pressure', roundId: r.id, pressureUsed: true,
      pressure: {
        outcome: r.pressureResult, stage: 'hold-return',
        exposed: r.pressureResult === 'exposed',
        motionId: r.holdMotionId, loop: true,
        resumed: reason === 'chain', reason: reason || '',
        at: r.pressureStartleDoneAt
      },
      holdPlaying: !!r.holdPlaying,
      motionId: r.holdMotionId
    });
  }

  // Dự phòng khi press_startle kết thúc mà không nối tiếp được (3D vừa mất, bị dừng
  // từ ngoài, hoặc kẹt): chủ động phát lại hideHoldLoop với cross-fade mượt.
  function replayHoldAfterPressure(r, reason) {
    if (!r || r.finished || r.seq !== state.roundSeq || state.round !== r) return;
    var canResume = !r.chosen && state.phase === 'guessing';
    markPressureStartleDone(r, reason || 'timer');
    if (!canResume) return;
    var mmd = is3dLoaded();
    if (!mmd) return;
    try {
      var pp = mmd.playAction({
        id: r.holdMotionId, name: 'Đoán Tay — Giữ tay',
        vmd: CFG.vmds.hideHoldLoop.vmdUrl, hold: false, loop: true,
        fadeMs: Number(CFG.vmds.pressStartle && CFG.vmds.pressStartle.returnFadeMs) || 140
      });
      if (pp && typeof pp.then === 'function') {
        pp.then(function (res) {
          if (state.round !== r || r.chosen || r.finished) return;
          if (res) { r.holdPlaying = true; r.holdError = ''; }
        }, function (err) {
          if (state.round !== r) return;
          r.holdError = String(err && err.message ? err.message : err || 'hold_failed');
        });
      } else if (pp) {
        r.holdPlaying = true;
      }
    } catch (err) {
      r.holdError = String(err && err.message ? err.message : err || 'hold_failed');
    }
  }

  function usePressure() {
    var r = state.round;
    if (!r || state.phase !== 'guessing' || !state.busy || r.finished) return false;
    if (r.pressureUsed || r.chosen) return false;
    var seq = r.seq;
    r.pressureUsed = true;
    r.pressureUsedAt = Date.now();
    r.timeline.pressureUsedAt = r.pressureUsedAt;
    hideHeartPropSafe('pressure');
    updateButtons(); // disable nút Gây áp lực ngay sau click đầu tiên
    notifyIgnore();

    var exposeRoll = CFG.debugForcePressureExpose !== null && CFG.debugForcePressureExpose !== undefined
      ? !!CFG.debugForcePressureExpose
      : (Math.random() < Number(CFG.pressureExposeChance));

    if (r.isBluffing) {
      if (exposeRoll) {
        r.pressureResult = 'exposed';
        r.pressureShockExpr = resolveGuessPreset('pressure_exposed_shock', ['default']) || 'Exp_11_Shock';
        r.pressureExpression = resolveGuessPreset('pressure_exposed_blush', ['default']) || 'Exp_07_ShyBlush';
        r.pressureShockAt = Date.now();
        r.timeline.pressureShockAt = r.pressureShockAt;
        var pv = CFG.vmds.pressStartle || {};
        var startleMs = Math.max(100, Number(pv.durationMs) || 1500);
        var startleFadeMs = Math.max(0, Number(pv.crossFadeMs) || 80);
        var returnFadeMs = Math.max(0, Number(pv.returnFadeMs) || 140);
        var shockMs = Math.max(100, Number(CFG.pressureShockMs) || 500);
        r.pressureStartleAt = r.pressureShockAt;
        r.timeline.pressureStartleAt = r.pressureStartleAt;
        r.pressureStartleVmd = pv.vmdUrl || '';
        r.pressureStartleFadeMs = startleFadeMs;
        r.pressureStartleReturnFadeMs = returnFadeMs;
        r.pressureMotionId = 'guess_press_' + r.id;
        r.stage = 'pressure';
        r.motionId = r.pressureMotionId;
        setStatus('Đang gây áp lực... nhân vật có vẻ hơi lúng túng!');
        // Đồng bộ Exp_11_Shock ngay từ 0.0s (fade 80ms) trong suốt cửa sổ 0.0s–0.5s.
        applyGuessExpression(r.pressureShockExpr, {
          fadeMs: startleFadeMs, holdMs: shockMs,
          source: 'guess:pressure_exposed_shock'
        });
        emit('sparkle:guess-round', {
          phase: 'pressure', roundId: r.id, pressureUsed: true,
          pressure: {
            outcome: 'exposed', stage: 'shock', exposed: true, expression: r.pressureShockExpr,
            motionId: r.pressureMotionId, startleVmd: r.pressureStartleVmd,
            startleFadeMs: startleFadeMs, startleMs: startleMs, at: r.pressureShockAt
          }
        });
        // (1) Phát NGAY press_startle 1 lần, cross-fade 0.08s từ hideHoldLoop để giữ
        // độ giật sắc nét ở 0.17s. Khi clip kết thúc (1.5s) controller tự nối tiếp
        // mượt về vòng lặp hideHoldLoop (chain) để chờ người chơi chọn tay.
        var mmdP = is3dLoaded();
        if (mmdP && r.pressureStartleVmd) {
          r.pressureStartleAttempted = true;
          try {
            var pPlay = mmdP.playAction({
              id: r.pressureMotionId, name: 'Đoán Tay — Giật mình',
              vmd: r.pressureStartleVmd, hold: false, loop: false,
              fadeMs: startleFadeMs,
              chain: {
                id: r.holdMotionId, name: 'Đoán Tay — Giữ tay',
                vmd: CFG.vmds.hideHoldLoop.vmdUrl, loop: true, fadeMs: returnFadeMs
              }
            });
            if (pPlay && typeof pPlay.then === 'function') {
              pPlay.then(function (res) {
                if (seq !== state.roundSeq || state.round !== r) return;
                if (res) {
                  r.pressureStartlePlayed = true;
                  r.pressureStartleDuration = Number(res.duration) || startleMs;
                } else {
                  r.pressureStartlePlayed = false;
                }
              }, function (err) {
                if (seq !== state.roundSeq || state.round !== r) return;
                r.pressureStartlePlayed = false;
                r.pressureStartleError = String(err && err.message ? err.message : err || 'startle_failed');
                console.warn('[Guess] Không phát được VMD giật mình:', r.pressureStartleError);
              });
            } else if (pPlay) {
              r.pressureStartlePlayed = true;
            }
          } catch (err) {
            r.pressureStartleError = String(err && err.message ? err.message : err || 'startle_failed');
            console.warn('[Guess] Không phát được VMD giật mình:', r.pressureStartleError);
          }
        } else {
          r.pressureStartleSkipped = is3dMode() ? '3d_not_loaded' : 'not_3d';
        }
        // Lưới an toàn: nếu clip không tự kết thúc / không nối tiếp được về hold loop.
        // Nếu clip vẫn đang phát bình thường (máy chậm / render thấp fps nên chưa
        // tới frame cuối) thì gia hạn thay vì cắt ngang, tối đa ~10s.
        var armStartleFallback = function (delayMs) {
          r.timers.pressureStartleFallback = setTimeout(function () {
            r.timers.pressureStartleFallback = 0;
            if (seq !== state.roundSeq || state.round !== r || r.finished || r.pressureStartleDone) return;
            if (r.chosen || state.phase !== 'guessing') { markPressureStartleDone(r, 'timer'); return; }
            var curM = null;
            try { curM = window.sparkleMMD && typeof window.sparkleMMD.getCurrentMotion === 'function' ? window.sparkleMMD.getCurrentMotion() : null; } catch (_) {}
            var elapsedWall = Date.now() - r.pressureStartleAt;
            if (curM && curM.id === r.pressureMotionId && curM.status === 'playing' && elapsedWall < startleMs * 4 + 2000) {
              armStartleFallback(400);
              return;
            }
            replayHoldAfterPressure(r, 'timer');
          }, delayMs);
        };
        armStartleFallback(startleMs + Math.max(150, Number(CFG.introSafetyMarginMs) || 250));
        // (2) Hết cửa sổ Shock (0.5s): chuyển mượt sang Blush + liếc nhanh về tay thật.
        r.timers.pressureShock = setTimeout(function () {
          r.timers.pressureShock = 0;
          if (seq !== state.roundSeq || state.round !== r) return;
          if (state.phase !== 'guessing' || r.chosen || r.finished) return;
          r.pressureBlushAt = Date.now();
          r.timeline.pressureBlushAt = r.pressureBlushAt;
          applyGuessExpression(r.pressureExpression, {
            fadeMs: 180, holdMs: null, source: 'guess:pressure_exposed_blush'
          });
          var dur = randInt(CFG.glanceMsMin, CFG.glanceMsMax);
          var gi = startGlanceSafe(r.secretHand, dur);
          r.pressureGlanceHand = r.secretHand;
          r.pressureGlanceMs = dur;
          r.pressureGlanceStartedAt = (gi && gi.startAt) ? gi.startAt : (gi ? Date.now() : 0);
          state.lastGlance = getGlanceInfoSafe();
          emit('sparkle:guess-round', {
            phase: 'pressure', roundId: r.id, pressureUsed: true,
            pressure: {
              outcome: 'exposed', stage: 'blush', exposed: true,
              expression: r.pressureExpression, glanceHand: r.pressureGlanceHand,
              glanceMs: dur, at: r.pressureBlushAt
            },
            glance: state.lastGlance
          });
        }, shockMs);
        // Câu thoại bắt đầu sau cửa sổ Shock (~0.5s) để Shock kịp hiện rồi mới Blush + nói.
        triggerGuessDialogue('pressure_check', r, {
          pressure: {
            outcome: 'exposed', exposed: true,
            shock_expression: r.pressureShockExpr, expression: r.pressureExpression
          }
        }, { presetExpr: r.pressureExpression, notBefore: Date.now() + shockMs });
      } else {
        r.pressureResult = 'bluff_calm';
        r.pressureExpression = resolveGuessPreset('pressure_bluff_calm', ['default']) || 'Exp_03_Smug';
        r.pressureAt = Date.now();
        r.timeline.pressureAt = r.pressureAt;
        setStatus('Nhân vật vẫn tỏ ra bình tĩnh, thách thức bạn đoán đấy!');
        applyGuessExpression(r.pressureExpression, {
          fadeMs: 200, holdMs: null, source: 'guess:pressure_bluff_calm'
        });
        emit('sparkle:guess-round', {
          phase: 'pressure', roundId: r.id, pressureUsed: true,
          pressure: { outcome: 'bluff_calm', exposed: false, expression: r.pressureExpression, at: r.pressureAt }
        });
        triggerGuessDialogue('pressure_check', r, {
          pressure: { outcome: 'bluff_calm', exposed: false, expression: r.pressureExpression }
        }, { presetExpr: r.pressureExpression });
      }
    } else {
      r.pressureResult = 'honest_calm';
      var pickP = randomVariantPick('pressure_honest_calm', ['default', 'alt']);
      r.pressureExpression = pickP.expr || 'Exp_01_Happy';
      r.pressureVariant = pickP.variant || 'default';
      r.pressureAt = Date.now();
      r.timeline.pressureAt = r.pressureAt;
      setStatus('Nhân vật vẫn thoải mái, tinh nghịch — chẳng có gì phải giấu!');
      applyGuessExpression(r.pressureExpression, {
        fadeMs: 200, holdMs: null, source: 'guess:pressure_honest_calm'
      });
      emit('sparkle:guess-round', {
        phase: 'pressure', roundId: r.id, pressureUsed: true,
        pressure: { outcome: 'honest_calm', exposed: false, expression: r.pressureExpression, at: r.pressureAt }
      });
      triggerGuessDialogue('pressure_check', r, {
        pressure: { outcome: 'honest_calm', exposed: false, expression: r.pressureExpression }
      }, { presetExpr: r.pressureExpression });
    }
    return true;
  }

  // ─────────────────────────── Chọn tay → khóa nút → VMD reveal ───────────────────────────

  function scheduleRevealDoneFallback(r, reason, delay) {
    if (!r || r.revealDone || r.finished) return;
    if (r.timers.revealFallback) return;
    var seq = r.seq;
    var ms = Number(delay);
    if (!isFinite(ms) || ms < 0) ms = 900;
    r.revealFallbackReason = reason || 'fallback';
    r.timers.revealFallback = setTimeout(function () {
      r.timers.revealFallback = 0;
      if (seq !== state.roundSeq || state.round !== r || r.revealDone) return;
      var why = r.revealFallbackReason || 'fallback';
      markRevealDone(seq, why);
      try {
        var mmd = window.sparkleMMD;
        var cur = mmd && typeof mmd.getCurrentMotion === 'function' ? mmd.getCurrentMotion() : null;
        if (cur && r.revealMotionId && cur.id === r.revealMotionId && typeof mmd.stopMotion === 'function') {
          mmd.stopMotion();
        }
      } catch (_) {}
    }, ms);
  }

  function markRevealDone(seq, reason) {
    var r = state.round;
    if (!r || r.seq !== seq || seq !== state.roundSeq || r.revealDone || r.finished) return;
    r.revealDone = true;
    r.revealDoneAt = Date.now();
    r.revealDoneReason = reason || '';
    r.timeline.revealDoneAt = r.revealDoneAt;
    if (r.timers.revealFallback) { clearTimeout(r.timers.revealFallback); r.timers.revealFallback = 0; }
    if (r.timers.revealSafety) { clearTimeout(r.timers.revealSafety); r.timers.revealSafety = 0; }
    emit('sparkle:guess-round', {
      phase: 'reveal-done', roundId: r.id, reason: r.revealDoneReason,
      played: !!r.revealPlayed, error: r.revealError || '', at: r.revealDoneAt
    });
    maybeFinishRound(seq);
  }

  function chooseHand(hand) {
    if (hand !== 'left' && hand !== 'right') return false;
    var r = state.round;
    if (!r || state.phase !== 'guessing' || !state.busy || r.chosen || r.finished) return false;
    // Người chơi bấm chọn tay khi đề nghị cược đang mở → huỷ đề nghị và chơi tiếp.
    try {
      if (window.sparkleWager && typeof window.sparkleWager.isProposalOpen === 'function' && window.sparkleWager.isProposalOpen()) {
        if (typeof window.sparkleWager.cancelProposal === 'function') window.sparkleWager.cancelProposal('hand_chosen');
      }
    } catch (_) {}
    var seq = r.seq;
    var now = Date.now();

    // (1) Khóa mọi nút NGAY LẬP TỨC + chốt lựa chọn.
    r.chosen = hand;
    r.chosenAt = now;
    r.timeline.chosenAt = now;
    r.outcome = hand === r.secretHand ? 'player_win' : 'player_lose';
    if (r.outcome !== 'player_win') hideHeartPropSafe('wrong_guess');
    var wasPressureStage = r.stage === 'pressure';
    r.stage = 'reveal';
    state.phase = 'reveal';
    if (r.timers.pressureShock) { clearTimeout(r.timers.pressureShock); r.timers.pressureShock = 0; }
    if (r.timers.pressureStartleFallback) { clearTimeout(r.timers.pressureStartleFallback); r.timers.pressureStartleFallback = 0; }
    // Nếu press_startle còn đang phát thì VMD reveal (dưới đây) sẽ thế chỗ; đánh dấu
    // kết thúc startle để không có nhánh nào cố quay lại hold loop giữa lúc reveal.
    if (wasPressureStage) {
      r.pressureStartleDone = true;
      r.pressureStartleDoneAt = r.chosenAt;
      r.timeline.pressureStartleDoneAt = r.chosenAt;
      r.pressureStartleDoneReason = 'reveal';
    }
    dialogueSeq++; // hủy phản hồi hint/pressure-check còn treo để không chen ngang reveal
    updateButtons();
    if (els.handBtnMap[hand]) els.handBtnMap[hand].classList.add('rps-picked');
    if (els.playerPick) els.playerPick.textContent = handDisplayFull(hand);
    if (els.secretPick) els.secretPick.textContent = '❓';
    setStatus('Đang lật tay...');
    notifyIgnore();
    emit('sparkle:guess-round', {
      phase: 'chosen', roundId: r.id, chosen: hand, chosenAt: now,
      outcome: r.outcome, locked: true,
      buttonsDisabled: allGuessButtonsDisabled()
    });

    // (2) Phát VMD lật tay khớp tay người chơi đã chọn.
    var vmdKey = hand === 'left' ? 'revealLeft' : 'revealRight';
    var vmd = CFG.vmds[vmdKey];
    r.revealVmdKey = vmdKey;
    r.revealVmd = vmd ? vmd.vmdUrl : '';
    r.revealStartedAt = now;
    r.timeline.revealStartedAt = now;
    r.revealMotionId = 'guess_reveal_' + hand + '_' + r.id;
    r.motionId = r.revealMotionId;
    var revealMs = Math.max(0, Number(CFG.revealTimestamp) || 0);
    var vmdDur = vmd ? (Number(vmd.durationMs) || 2500) : 2500;
    var mmd = is3dLoaded();
    if (mmd && r.revealVmd) {
      r.revealAttempted = true;
      try {
        var p = mmd.playAction({
          id: r.revealMotionId,
          name: 'Đoán Tay — Lật ' + (hand === 'left' ? 'tay trái' : 'tay phải'),
          vmd: r.revealVmd, hold: false, loop: false
        });
        if (p && typeof p.then === 'function') {
          p.then(function (res) {
            if (seq !== state.roundSeq || state.round !== r) return;
            if (res) {
              r.revealPlayed = true;
              r.revealDuration = Number(res.duration) || vmdDur;
              emit('sparkle:guess-round', {
                phase: 'reveal-playing', roundId: r.id, motionId: r.revealMotionId,
                vmd: r.revealVmd, hand: hand, playing: true, duration: r.revealDuration, at: Date.now()
              });
            } else {
              r.revealPlayed = false;
              hideHeartPropSafe('reveal_null');
              if (!r.revealDone) scheduleRevealDoneFallback(r, 'play_null', 700);
            }
          }, function (err) {
            if (seq !== state.roundSeq || state.round !== r) return;
            r.revealPlayed = false;
            r.revealError = String(err && err.message ? err.message : err || 'reveal_failed');
            hideHeartPropSafe('reveal_error');
            console.warn('[Guess] Không phát được VMD lật tay:', r.revealError);
            if (!r.revealDone) scheduleRevealDoneFallback(r, 'play_error', revealMs + 1100);
          });
        } else if (p) {
          r.revealPlayed = true;
        }
        if (!r.timers.revealFallback) {
          // Lưới an toàn tuyệt đối: nếu VMD không kết thúc (hoặc kẹt), ép kết thúc reveal.
          r.timers.revealSafety = setTimeout(function () {
            r.timers.revealSafety = 0;
            if (seq !== state.roundSeq || state.round !== r || r.revealDone) return;
            markRevealDone(seq, 'safety');
            try {
              var mm = window.sparkleMMD;
              var cur = mm && typeof mm.getCurrentMotion === 'function' ? mm.getCurrentMotion() : null;
              if (cur && r.revealMotionId && cur.id === r.revealMotionId && typeof mm.stopMotion === 'function') mm.stopMotion();
            } catch (_) {}
          }, Math.max(revealMs + 1500, Number(CFG.revealSafetyMs) || 6000));
        }
      } catch (err) {
        r.revealError = String(err && err.message ? err.message : err || 'reveal_failed');
        hideHeartPropSafe('reveal_error');
        console.warn('[Guess] Không phát được VMD lật tay:', r.revealError);
        scheduleRevealDoneFallback(r, 'play_error', revealMs + 1100);
      }
    } else {
      r.revealSkipped = is3dMode() ? '3d_not_loaded' : 'not_3d';
      scheduleRevealDoneFallback(r, r.revealSkipped, revealMs + 1100);
    }

    // (2b) Heart_Prop: chỉ gắn vào lòng bàn tay secretHand và lộ diện khi đoán
    // ĐÚNG, đồng bộ theo mốc VMD reveal (t=0.72s). Đoán sai: giữ ẩn hoàn toàn.
    if (r.outcome === 'player_win' && mmd && r.revealVmd) {
      revealHeartPropSafe(r);
    } else {
      hideHeartPropSafe(r.outcome === 'player_win' ? 'no_reveal_vmd' : 'wrong_guess');
    }

    // (3) Mốc revealTimestamp (0.8s): hiện badge TRƯỚC rồi mới gọi thoại + biểu cảm.
    r.timers.reveal = setTimeout(function () {
      r.timers.reveal = 0;
      if (seq !== state.roundSeq || state.round !== r) return;
      revealOutcome(seq, 'timestamp');
    }, revealMs);
    return true;
  }

  // ─────────────────────────── Lộ kết quả tại revealTimestamp ───────────────────────────

  function revealOutcome(seq, source) {
    var r = state.round;
    if (!r || r.seq !== seq || seq !== state.roundSeq || r.revealed || r.finished) return;
    r.revealed = true;
    r.revealedAt = Date.now();
    r.revealSource = source || '';
    r.timeline.revealedAt = r.revealedAt;
    if (r.timers.reveal) { clearTimeout(r.timers.reveal); r.timers.reveal = 0; }
    state.phase = 'resolved';

    var chosen = r.chosen;
    var secret = r.secretHand;
    var secretSide = handSideLabel(secret);
    var secretIcon = secret === 'right' ? '🫲' : '🫱';
    var isWin = r.outcome === 'player_win';
    // Đoán sai: lòng bàn tay mở ra phải trống trơn trước khi trêu + cộng +1 ❤️.
    if (!isWin) hideHeartPropSafe('wrong_guess');
    r.winStreakBefore = state.winStreak | 0;

    // Kèo cược lớn (nếu ván này là ván cược): xử lý ngay khi lộ kết quả.
    // - Nhân vật thắng (player_lose): KHÔNG cộng +1 ❤️ thường; engine trao thưởng cược.
    // - Người chơi thắng: giữ cọc + picker thường (1 món thêm); engine lo thoại thua kèo.
    var wagerApi = window.sparkleWager || null;
    var wagerReveal = null;
    if (wagerApi && typeof wagerApi.onRoundRevealed === 'function') {
      try {
        wagerReveal = wagerApi.onRoundRevealed('guess', {
          roundId: r.id, outcome: r.outcome,
          playerMove: chosen || '', charMove: secret || '',
          isBluffing: !!r.isBluffing
        });
      } catch (e) {
        console.warn('[Guess] Lỗi xử lý kèo cược:', e && e.message ? e.message : e);
        wagerReveal = null;
      }
    }
    var isWagerCharWin = !!(wagerReveal && wagerReveal.mode === 'wager_character_win');
    var isWagerPlayerWin = !!(wagerReveal && wagerReveal.mode === 'wager_player_win');
    r.wagerMode = wagerReveal ? wagerReveal.mode : 'normal';
    r.wagerReveal = wagerReveal;

    // 1) Hiện kết quả TRƯỚC (badge + cập nhật tim nếu đoán sai).
    if (els.secretPick) els.secretPick.textContent = secretIcon + ' Tay ' + secretSide + ' ✓';
    if (isWin) {
      r.winStreakAfter = r.winStreakBefore + 1;
      state.winStreak = r.winStreakAfter;
      r.rewardThresholdMet = isWagerPlayerWin ? true : (!state.streakMode || state.winStreak >= (CFG.streakRequired || 2));
      r.heartsAfter = state.hearts | 0;
      r.heartsAwarded = 0;
      showBadge('win', '🎉 Bạn đoán đúng!', isWagerPlayerWin
        ? 'Vật đang ở tay ' + secretSide + ' — bạn thắng kèo cược lớn rồi!'
        : 'Vật đang ở tay ' + secretSide + ' — nhân vật thua rồi!');
      showFloatHeart();
      if (isWagerPlayerWin) {
        setStatus('🎉 Bạn thắng kèo cược lớn! Giữ cọc + chọn thêm 1 món.');
      } else if (state.streakMode && !r.rewardThresholdMet) {
        setStatus('Bạn đoán đúng! Chuỗi thắng ' + state.winStreak + '/' + (CFG.streakRequired || 2) + ' — thắng thêm ván nữa để nhận thưởng!');
      } else {
        setStatus('Bạn đoán đúng! Nhân vật thua rồi!');
      }
    } else {
      r.winStreakAfter = 0;
      state.winStreak = 0;
      r.rewardThresholdMet = false;
      if (isWagerCharWin) {
        r.heartsAfter = state.hearts | 0;
        r.heartsAwarded = 0;
        showBadge('lose', '😱 Thua kèo cược lớn!', 'Tay bạn chọn là tay rỗng — vật đang giấu ở tay ' + secretSide + '!');
        setStatus('Bạn đoán sai — thua kèo cược lớn!');
      } else {
        addHearts(1); // +1 ❤️ hiện trên HUD #rps-heart-pill / #rps-hearts-float
        r.heartsAfter = state.hearts | 0;
        r.heartsAwarded = 1;
        showBadge('lose', '😜 Bạn đoán sai!', 'Tay bạn chọn là tay rỗng — vật đang giấu ở tay ' + secretSide + '!');
        setStatus('Bạn đoán sai — +1 ❤️');
      }
    }
    r.badgeShownAt = Date.now();
    r.timeline.badgeShownAt = r.badgeShownAt;
    renderStreak();
    updateButtons();

    emit('sparkle:guess-round', {
      phase: 'revealed', roundId: r.id,
      chosen: chosen, secretHand: secret, isBluffing: !!r.isBluffing,
      outcome: r.outcome, revealedAt: r.revealedAt, revealSource: r.revealSource,
      revealed: true, badgeShownAt: r.badgeShownAt, wagerMode: r.wagerMode,
      hearts: state.hearts | 0, heartsAwarded: r.heartsAwarded, heartsAfter: r.heartsAfter,
      winStreak: state.winStreak | 0, winStreakBefore: r.winStreakBefore, winStreakAfter: r.winStreakAfter,
      streakMode: !!state.streakMode, streakRequired: CFG.streakRequired || 2,
      rewardThresholdMet: !!r.rewardThresholdMet,
      pressureUsed: !!r.pressureUsed, pressureResult: r.pressureResult || '',
      tell: r.tell || null, glance: getGlanceInfoSafe()
    });

    // 2) CHỈ SAU KHI badge đã hiện (và kịp vẽ lên màn hình) mới xử lý tiếp:
    //    mở bảng chọn thưởng / gọi hội thoại + biểu cảm.
    var postDelay = Math.max(0, Number(CFG.postBadgeDelayMs) || 0);
    if (r.timers.dialogue) { clearTimeout(r.timers.dialogue); r.timers.dialogue = 0; }
    r.timers.dialogue = setTimeout(function () {
      r.timers.dialogue = 0;
      if (seq !== state.roundSeq || state.round !== r || r.finished) return;
      resolveAfterBadge(r);
    }, postDelay);
  }

  function resolveAfterBadge(r) {
    var seq = r.seq;
    if (!r || seq !== state.roundSeq || state.round !== r || r.finished) return;

    if (r.outcome === 'player_lose') {
      if (r.wagerMode === 'wager_character_win') {
        // CASE A: engine tự thưởng + phát thoại + VMD ăn mừng (VMD ăn mừng chờ
        // revealDone để không cắt màn lật tay). Chờ kết toán xong mới kết thúc ván.
        r.outcomeDialogueKind = 'wager_character_win';
        r.outcomeExpression = 'Exp_05_WinkTease';
        r.outcomeVariant = 'wager';
        var wr = r.wagerReveal;
        var doneWagerCharWin = function () {
          if (seq !== state.roundSeq || state.round !== r || r.finished) return;
          r.readyToFinish = true;
          maybeFinishRound(seq);
        };
        if (wr && wr.done && typeof wr.done.then === 'function') wr.done.then(doneWagerCharWin, doneWagerCharWin);
        else doneWagerCharWin();
        // Lưới an toàn: không để ván kẹt nếu kết toán gặp sự cố.
        setTimeout(function () {
          if (seq !== state.roundSeq || state.round !== r || r.finished || r.readyToFinish) return;
          doneWagerCharWin();
        }, 16000);
        return;
      }
      var high = (state.hearts | 0) >= (CFG.highAffectionThreshold || 5);
      var kind = high ? 'player_lose_high_affection' : 'player_lose';
      // Khi affectionHearts >= 5: luôn thả Exp_16_KissPucker (yêu thương, ngọt ngào).
      // Dưới ngưỡng: chọn ngẫu nhiên trong Exp_05_WinkTease / Exp_06_TongueBleh / Exp_02_BigLaugh.
      var pickLose = high
        ? randomVariantPick('outcome_player_lose_high_affection', ['dialogue'])
        : randomVariantPick('outcome_player_lose_gain_heart', ['dialogue', 'alt', 'extra']);
      var exprLose = pickLose.expr || (high ? 'Exp_16_KissPucker' : 'Exp_05_WinkTease');
      r.outcomeExpression = exprLose;
      r.outcomeVariant = pickLose.variant || 'dialogue';
      r.outcomeDialogueKind = kind;
      r.readyToFinish = true;
      triggerGuessDialogue(kind, r, {}, { presetExpr: exprLose });
      // VMD ăn mừng sau reveal, song song với thoại thắng thường (+1 ❤️).
      // Thành công khi bịp (r.isBluffing) → ưu tiên smugTease.
      try {
        if (window.sparkleWager && typeof window.sparkleWager.onNormalCharacterWin === 'function') {
          window.sparkleWager.onNormalCharacterWin('guess', {
            heartsAfter: state.hearts | 0, isBluffing: !!r.isBluffing
          });
        }
      } catch (_) {}
      maybeFinishRound(seq);
      return;
    }

    // CASE B: người chơi thắng kèo cược lớn → giữ cọc + picker thường cho 1 món nữa
    // (bỏ qua điều kiện chuỗi thắng vì đây là phần thưởng kèo cược).
    if (r.wagerMode === 'wager_player_win') {
      var itemsW = getEquippedItems();
      r.rewardItems = itemsW;
      r.outcomeExpression = 'Exp_11_Shock';
      r.outcomeVariant = 'wager';
      r.outcomeDialogueKind = 'wager_player_win';
      r.rewardThresholdMet = true;
      var sayWagerPlayerWin = function (remainingItems, panelClosed) {
        try {
          if (window.sparkleWager && typeof window.sparkleWager.onWagerPlayerWinDialogue === 'function') {
            window.sparkleWager.onWagerPlayerWinDialogue('guess', {
              remainingItems: remainingItems || [], panelClosed: !!panelClosed
            });
          }
        } catch (_) {}
      };
      if (itemsW.length && state.panelOpen) {
        // Mở outfit unequip picker (đồng bộ hiện có) cho 1 món thưởng thêm.
        openRewardPicker(seq, itemsW);
        sayWagerPlayerWin(itemsW, false);
        // readyToFinish giữ false tới khi người chơi chọn / bỏ qua / đóng panel.
      } else if (itemsW.length && !state.panelOpen) {
        r.readyToFinish = true;
        r.rewardSkipped = true;
        if (r.rewardThresholdMet) {
          r.winStreakResetFrom = state.winStreak | 0;
          state.winStreak = 0;
          renderStreak();
        }
        sayWagerPlayerWin(itemsW, true);
        maybeFinishRound(seq);
      } else {
        r.readyToFinish = true;
        if (r.rewardThresholdMet) {
          r.winStreakResetFrom = state.winStreak | 0;
          state.winStreak = 0;
          renderStreak();
        }
        sayWagerPlayerWin([], false);
        maybeFinishRound(seq);
      }
      return;
    }

    // Win
    var required = CFG.streakRequired || 2;
    if (state.streakMode && state.winStreak < required) {
      var pickW = randomVariantPick('outcome_player_win', ['dialogue', 'alt']);
      var exprW = pickW.expr || 'Exp_08_Pout';
      r.outcomeExpression = exprW;
      r.outcomeVariant = pickW.variant || 'dialogue';
      r.outcomeDialogueKind = 'player_win_streak_one';
      r.readyToFinish = true;
      triggerGuessDialogue('player_win_streak_one', r, {
        streak: { wins: state.winStreak | 0, needed: required }
      }, { presetExpr: exprW });
      maybeFinishRound(seq);
      return;
    }

    var items = getEquippedItems();
    r.rewardItems = items;
    if (items.length && state.panelOpen) {
      // Đủ ngưỡng thưởng + còn món: mở outfit unequip picker (đồng bộ hiện có).
      openRewardPicker(seq, items);
      var pickP = randomVariantPick('outcome_player_win', ['dialogue', 'alt']);
      var exprP = pickP.expr || 'Exp_08_Pout';
      r.outcomeExpression = exprP;
      r.outcomeVariant = pickP.variant || 'dialogue';
      r.outcomeDialogueKind = 'player_win_pick';
      triggerGuessDialogue('player_win_pick', r, { reward_available: true }, { presetExpr: exprP });
      // readyToFinish giữ false tới khi người chơi chọn / bỏ qua / đóng panel.
    } else if (items.length && !state.panelOpen) {
      r.readyToFinish = true;
      r.rewardSkipped = true;
      if (r.rewardThresholdMet) {
        r.winStreakResetFrom = state.winStreak | 0;
        state.winStreak = 0;
        renderStreak();
      }
      var pickC = randomVariantPick('outcome_player_win', ['dialogue', 'alt']);
      var exprC = pickC.expr || 'Exp_08_Pout';
      r.outcomeExpression = exprC;
      r.outcomeVariant = pickC.variant || 'dialogue';
      r.outcomeDialogueKind = 'player_win_closed';
      triggerGuessDialogue('player_win_closed', r, { reward_available: true }, { presetExpr: exprC });
      maybeFinishRound(seq);
    } else {
      // Hết món cởi được → Exp_05_WinkTease (nhóm outcome_unequip_none_left).
      r.readyToFinish = true;
      if (r.rewardThresholdMet) {
        r.winStreakResetFrom = state.winStreak | 0;
        state.winStreak = 0;
        renderStreak();
      }
      var pickN = randomVariantPick('outcome_unequip_none_left', ['dialogue', 'alt']);
      var exprN = pickN.expr || 'Exp_05_WinkTease';
      r.outcomeExpression = exprN;
      r.outcomeVariant = pickN.variant || 'dialogue';
      r.outcomeDialogueKind = 'player_win_no_items';
      triggerGuessDialogue('player_win_no_items', r, { reward_available: false }, { presetExpr: exprN });
      maybeFinishRound(seq);
    }
  }

  // ─────────────────────────── Phần thưởng (unequip) ───────────────────────────

  function pickReward(piece, family) {
    if (state.phase !== 'reward' || !state.round) return false;
    var r = state.round;
    if (r.pickingReward || r.applyingReward) return false;
    var live = getEquippedItems();
    var found = null;
    for (var i = 0; i < live.length; i++) {
      if (live[i].piece === piece && (!family || live[i].family === family)) { found = live[i]; break; }
    }
    if (!found || !found.piece) {
      // Trạng thái trang phục đã đổi từ lúc mở picker → đồng bộ lại danh sách.
      syncRewardPickerWithOutfit();
      return false;
    }
    r.pickingReward = true;
    if (els.rewardList) {
      var btns = els.rewardList.querySelectorAll('button');
      for (var b = 0; b < btns.length; b++) btns[b].disabled = true;
    }
    if (els.rewardSkip) els.rewardSkip.disabled = true;
    return completeReward(state.roundSeq, found, {});
  }

  function completeReward(seq, item, opts) {
    opts = opts || {};
    var r = state.round;
    if (!r || r.seq !== seq || seq !== state.roundSeq) return false;
    if (state.phase !== 'reward' && !opts.force) return false;
    if (r.applyingReward) return false;
    r.pickingReward = false;
    var picked = item || null;
    var unequipped = false;
    if (picked) {
      // setPiece phát 'sparkle:outfit-change' (kind 'piece') → listener bên dưới
      // bỏ qua để không vẽ lại picker giữa chừng khi đang cởi đồ.
      r.applyingReward = true;
      try { unequipped = unequipPiece(picked); }
      finally { r.applyingReward = false; }
    }
    var remaining = picked ? getEquippedItems() : [];
    var remainingLabels = remaining.map(function (x) { return x.label; });
    var wasInner = picked
      ? INNER_GARMENT_RE.test(String(picked.piece || '') + ' ' + String(picked.label || ''))
      : false;
    r.rewardPicked = picked ? {
      piece: picked.piece, family: picked.family, label: picked.label,
      unequipped: unequipped, was_inner: wasInner, remaining_labels: remainingLabels
    } : null;
    r.rewardSkipped = !picked;
    state.phase = 'resolved';
    r.outcomeStage = 'reward';
    r.rewardResolvedAt = Date.now();
    r.timeline.rewardResolvedAt = r.rewardResolvedAt;
    // Sau khi ván thắng đã được trao thưởng / bỏ qua / đóng panel → chuỗi thắng kết thúc.
    r.winStreakResetFrom = state.winStreak | 0;
    state.winStreak = 0;
    renderStreak();
    closeRewardPicker();
    notifyIgnore();

    var expr = '';
    if (opts.reason === 'panel_closed') {
      // Người dùng đóng bảng giữa lúc chọn thưởng: bỏ qua phần thưởng, không nói thêm.
      r.skipSpeechWait = true;
      r.readyToFinish = true;
      setStatus('Đã đóng bảng chọn phần thưởng.');
    } else if (picked) {
      setStatus('Đã trao ' + picked.label + ' cho bạn!');
      var p;
      // Biểu cảm phần thưởng cố định theo đúng thiết kế (biến thể 'dialogue' của map):
      // áo ngoài → Exp_07_ShyBlush, đồ lót/nhạy cảm → Exp_11_Shock, hết món → Exp_05_WinkTease.
      if (!remaining.length) {
        p = randomVariantPick('outcome_unequip_none_left', ['dialogue']);
        expr = p.expr || 'Exp_05_WinkTease'; // hết món cởi được
        r.rewardExpressionKey = 'outcome_unequip_none_left';
      } else if (wasInner) {
        p = randomVariantPick('outcome_unequip_inner', ['dialogue']);
        expr = p.expr || 'Exp_11_Shock'; // đồ lót / nhạy cảm
        r.rewardExpressionKey = 'outcome_unequip_inner';
      } else {
        p = randomVariantPick('outcome_unequip_outer', ['dialogue']);
        expr = p.expr || 'Exp_07_ShyBlush'; // áo ngoài
        r.rewardExpressionKey = 'outcome_unequip_outer';
      }
      r.rewardExpression = expr;
      r.rewardVariant = p.variant || 'dialogue';
      r.readyToFinish = true;
      triggerGuessDialogue('reward_picked', r, {
        reward: {
          piece: picked.piece, family: picked.family, label: picked.label,
          unequipped: unequipped, remaining_labels: remainingLabels,
          remaining_count: remaining.length, was_inner: wasInner
        }
      }, { presetExpr: expr });
    } else {
      setStatus('Đã bỏ qua phần thưởng.');
      expr = (Math.random() < 0.5) ? 'Exp_05_WinkTease' : 'Exp_01_Happy';
      r.rewardExpression = expr;
      r.readyToFinish = true;
      triggerGuessDialogue('reward_skipped', r, {}, { presetExpr: expr });
    }

    emit('sparkle:guess-round', {
      phase: 'reward', stage: 'resolved', roundId: r.id,
      picked: r.rewardPicked, skipped: r.rewardSkipped,
      rewardExpression: expr || '', rewardExpressionKey: r.rewardExpressionKey || '',
      winStreak: state.winStreak | 0, streakMode: !!state.streakMode,
      at: r.rewardResolvedAt
    });
    maybeFinishRound(seq);
    return true;
  }

  function skipReward() {
    if (state.phase !== 'reward') return false;
    if (els.rewardSkip) els.rewardSkip.disabled = true;
    return completeReward(state.roundSeq, null, {});
  }

  // Đồng bộ bảng chọn thưởng khi trạng thái trang phục thay đổi (người dùng bật/tắt
  // món trong bảng trang phục, đổi bộ, hoặc reset).
  function syncRewardPickerWithOutfit() {
    if (state.phase !== 'reward' || !state.round) return;
    if (state.round.pickingReward || state.round.applyingReward) return;
    var live = getEquippedItems();
    if (!live.length) {
      state.phase = 'resolved';
      closeRewardPicker();
      notifyIgnore();
      state.round.rewardSkipped = true;
      state.round.readyToFinish = true;
      setStatus('Không còn món đồ nào để chọn.');
      state.winStreak = 0;
      renderStreak();
      updateButtons();
      maybeFinishRound(state.round.seq);
      return;
    }
    var same = live.length === state.pickerItems.length;
    if (same) {
      for (var i = 0; i < live.length; i++) {
        var cur = state.pickerItems[i];
        if (!cur || cur.piece !== live[i].piece || cur.family !== live[i].family) { same = false; break; }
      }
    }
    if (same) return;
    state.pickerItems = live;
    renderRewardPicker();
  }

  // ─────────────────────────── Kết thúc ván (bước 4) ───────────────────────────

  function finishRound(rr) {
    if (!rr || rr.finished) return;
    hideHeartPropSafe('round_end');
    rr.finished = true;
    rr.finishedAt = Date.now();
    rr.timeline.finishedAt = rr.finishedAt;
    clearRoundTimers(rr);
    state.busy = false;
    state.phase = 'idle';
    state.playedAny = true;

    // Blend mượt về idle: panel còn mở → idle mapping; panel đã đóng → reset neutral.
    // Nếu engine kèo cược / VMD ăn mừng đang sở hữu biểu cảm ('wager:*' / 'celebrate:*')
    // thì KHÔNG ghi đè về idle — engine sẽ tự trả về idle khi kết toán / ăn mừng xong.
    var ctl = getCtl();
    try {
      var curSrc = ctl ? String(ctl.source || '') : '';
      var engineOwned = /^(wager:|celebrate:)/.test(curSrc);
      if (!engineOwned && state.panelOpen && ctl && typeof ctl.isFaceRigReady === 'function' && ctl.isFaceRigReady()) {
        ctl.playGuessMapping('idle', 'default', { fadeMs: 420, source: 'guess:idle' });
      } else if (!engineOwned && ctl && ctl.activeId && /^guess/.test(curSrc) && typeof ctl.reset === 'function') {
        ctl.reset({ fadeMs: 320, source: 'guess-end' });
      }
    } catch (_) {}
    try { if (ctl && typeof ctl.cancelGlance === 'function') ctl.cancelGlance(); } catch (_) {}
    state.lastGlance = getGlanceInfoSafe();

    updateButtons();
    renderStreak();
    if (els.startBtn) els.startBtn.textContent = '▶ Ván mới';
    setStatus('Nhấn “Ván mới” để chơi tiếp nhé!');
    notifyIgnore();

    emit('sparkle:guess-round', {
      phase: 'finished', roundId: rr.id, outcome: rr.outcome,
      chosen: rr.chosen, secretHand: rr.secretHand, isBluffing: !!rr.isBluffing,
      finishedAt: rr.finishedAt,
      revealDone: !!rr.revealDone, revealDoneAt: rr.revealDoneAt || 0,
      revealDoneReason: rr.revealDoneReason || '',
      revealPlayed: !!rr.revealPlayed, revealError: rr.revealError || '',
      hearts: state.hearts | 0,
      winStreak: state.winStreak | 0, streakMode: !!state.streakMode,
      waitedSpeech: !!rr.waitedSpeech, speechTimedOut: !!rr.speechTimedOut,
      speechDoneAt: rr.speechDoneAt || 0,
      wagerMode: rr.wagerMode || 'normal',
      dialogueKind: rr.outcomeDialogueKind || rr.lastDialogueKind || ''
    });
    // Báo engine kèo cược: cập nhật chuỗi thua / cooldown / lên lịch rủ kèo ván sau.
    try {
      if (window.sparkleWager && typeof window.sparkleWager.onRoundFinished === 'function') {
        window.sparkleWager.onRoundFinished('guess', {
          roundId: rr.id, outcome: rr.outcome, hearts: state.hearts | 0
        });
      }
    } catch (_) {}
  }

  function maybeFinishRound(seq) {
    var r = state.round;
    if (!r || r.seq !== seq || seq !== state.roundSeq) return;
    if (r.finished || !r.readyToFinish) return;
    if (!r.revealDone) return; // chờ VMD lật tay kết thúc (hoặc fallback/safety)
    if (r.pickingReward || r.applyingReward) return;
    if (state.phase === 'reward') return;
    if (r.timers && r.timers.finish) return;

    // Chờ thoại (đang chờ LLM phản hồi HOẶC TTS đang nói) xong mới blend idle.
    if (!r.skipSpeechWait && !r.speechDone) {
      var dlg = state.lastDialogue;
      var pendingDialogue = !!(dlg && dlg.status === 'pending' && dlg.roundId === r.id);
      var speaking = false;
      try {
        speaking = !!(window.sparkleApp && typeof window.sparkleApp.isSpeaking === 'function' && window.sparkleApp.isSpeaking());
      } catch (_) {}
      if (pendingDialogue || speaking) {
        if (!r.waitedSpeech) {
          r.waitedSpeech = true;
          r.speechWaitStartedAt = Date.now();
          r.timeline.speechWaitStartedAt = r.speechWaitStartedAt;
        }
        if (!r.timers.speechWait) {
          r.timers.speechWait = setTimeout(function () {
            if (!r.timers) return;
            r.timers.speechWait = 0;
            if (seq !== state.roundSeq || state.round !== r || r.finished) return;
            r.speechDone = true;
            r.speechTimedOut = true;
            r.speechDoneAt = Date.now();
            r.timeline.speechDoneAt = r.speechDoneAt;
            maybeFinishRound(seq);
          }, Math.max(1000, Number(CFG.speechWaitMaxMs) || 26000));
        }
        return;
      }
      r.speechDone = true;
      r.speechDoneAt = Date.now();
      r.timeline.speechDoneAt = r.speechDoneAt;
    }

    var settle = Math.max(0, Number(CFG.idleSettleMs) || 0);
    r.timers.finish = setTimeout(function () {
      if (!r.timers) return;
      r.timers.finish = 0;
      if (seq !== state.roundSeq) return;
      var rr = state.round;
      if (!rr || rr.seq !== seq || rr.finished) return;
      if (!rr.readyToFinish || !rr.revealDone || rr.pickingReward || rr.applyingReward) return;
      if (state.phase === 'reward') return;
      if (!rr.skipSpeechWait && !rr.speechDone) {
        var sp = false;
        try {
          sp = !!(window.sparkleApp && typeof window.sparkleApp.isSpeaking === 'function' && window.sparkleApp.isSpeaking());
        } catch (_) {}
        if (sp) { maybeFinishRound(seq); return; }
        rr.speechDone = true;
        rr.speechDoneAt = Date.now();
        rr.timeline.speechDoneAt = rr.speechDoneAt;
      }
      finishRound(rr);
    }, settle);
  }

  function onSpeechEnd(ev) {
    var r = state.round;
    if (!r || r.finished || !r.readyToFinish) return;
    if (r.timers && r.timers.speechWait) {
      clearTimeout(r.timers.speechWait);
      r.timers.speechWait = 0;
    }
    var seq = r.seq;
    if (r.skipSpeechWait) {
      maybeFinishRound(seq);
      return;
    }
    // Lùi 1 nhịp để nếu đây là speech-end do stopSpeech() trong lúc chuyển sang
    // câu thoại mới thì dòng mới đã active và maybeFinishRound tiếp tục chờ.
    setTimeout(function () {
      var rr = state.round;
      if (!rr || rr.seq !== seq || rr.finished) return;
      maybeFinishRound(seq);
    }, 0);
  }

  // ─────────────────────────── Sự kiện động tác VMD ───────────────────────────

  function onMotionEvent(ev) {
    var d = (ev && ev.detail) || {};
    var r = state.round;
    if (!r || r.finished) return;
    var seq = r.seq;
    if (seq !== state.roundSeq) return;
    var status = d.status || '';
    var id = d.id || '';
    if (status === 'loading') return;

    if (r.stage === 'intro') {
      if (r.introDone) return;
      if (status === 'idle') {
        if (!r.introPlayed) {
          // VMD chưa kịp phát đã về idle (lỗi tải / bị dừng ngay): giữ nhịp rồi mới sang hold.
          scheduleIntroFallback(r, r.introError ? 'play_error' : 'idle_before_play',
            Math.min((Number(CFG.vmds.hideIntro.durationMs) || 1500) + (Number(CFG.introSafetyMarginMs) || 250), 1200));
          return;
        }
        markIntroDone(seq, 'idle');
      } else if (status === 'playing' && id && id !== r.motionId) {
        markIntroDone(seq, (id.indexOf('guess_hold_' + r.id) === 0) ? 'hold-started' : 'replaced');
      }
    } else if (r.stage === 'hold') {
      if (r.chosen || r.finished || state.phase !== 'guessing') return;
      if (status === 'idle') {
        if (r.holdPlaying) {
          // Vòng hold bị dừng từ bên ngoài (người dùng bấm động tác khác / đổi model):
          // thử phát lại tối đa 2 lần để giữ dáng giấu tay; nếu không được thì ván vẫn tiếp tục.
          r.holdPlaying = false;
          r.holdInterrupted = (r.holdInterrupted || 0) + 1;
          if (r.holdInterrupted <= 2 && state.phase === 'guessing' && is3dLoaded()) {
            try {
              var mm = window.sparkleMMD;
              r.holdMotionId = 'guess_hold_' + r.id + '_r' + r.holdInterrupted;
              r.motionId = r.holdMotionId;
              var pp = mm.playAction({
                id: r.holdMotionId, name: 'Đoán Tay — Giữ tay',
                vmd: CFG.vmds.hideHoldLoop.vmdUrl, hold: false, loop: true
              });
              if (pp && typeof pp.then === 'function') {
                pp.then(function (res) {
                  if (state.round !== r || r.chosen || r.finished) return;
                  if (res) { r.holdPlaying = true; r.holdError = ''; }
                }, function (err) {
                  if (state.round !== r) return;
                  r.holdError = String(err && err.message ? err.message : err || 'hold_failed');
                });
              } else if (pp) {
                r.holdPlaying = true;
              }
            } catch (err) {
              r.holdError = String(err && err.message ? err.message : err || 'hold_failed');
            }
          }
        }
      } else if (status === 'playing' && id && id !== r.motionId) {
        // Một chuyển động khác thay thế vòng hold (không phải lỗi): ván vẫn tiếp tục.
        r.holdPlaying = false;
        r.holdReplacedBy = id;
      }
    } else if (r.stage === 'pressure') {
      // Đang phát press_startle (Gây áp lực nhánh bịp + lộ sơ hở).
      if (status === 'playing' && id && id === r.pressureMotionId) {
        if (!r.pressureStartlePlayed || !r.pressureStartlePlayingAt) {
          r.pressureStartlePlayed = true;
          r.pressureStartleDuration = Number(d.duration) || Number(CFG.vmds.pressStartle.durationMs) || 1500;
          r.pressureStartlePlayingAt = Date.now();
          r.timeline.pressureStartlePlayingAt = r.pressureStartlePlayingAt;
          emit('sparkle:guess-round', {
            phase: 'pressure', roundId: r.id, pressureUsed: true,
            pressure: {
              outcome: 'exposed', stage: 'startle-playing', exposed: true,
              expression: r.pressureShockExpr, motionId: id,
              duration: r.pressureStartleDuration, loop: false,
              fadeMs: r.pressureStartleFadeMs, at: r.pressureStartlePlayingAt
            }
          });
        }
      } else if (status === 'playing' && id && id === r.holdMotionId) {
        // Chain của controller: press_startle kết thúc (1.5s) → hideHoldLoop đã phát
        // lại ngay bằng cross-fade, không rơi qua idle.
        markPressureStartleDone(r, 'chain');
      } else if (status === 'idle') {
        if (r.pressureStartleDone) return;
        if (r.chosen || r.finished || state.phase !== 'guessing') {
          markPressureStartleDone(r, 'idle');
          return;
        }
        // Không đi qua chain (bị dừng ngoài / clip ngắn hơn dự kiến): chủ động
        // phát lại hideHoldLoop với cross-fade mượt.
        replayHoldAfterPressure(r, 'idle');
      } else if (status === 'playing' && id && id !== r.pressureMotionId) {
        // Chuyển động khác (người dùng bấm action, đổi model...) thế chỗ startle.
        r.holdPlaying = false;
        r.holdReplacedBy = id;
        markPressureStartleDone(r, 'replaced');
      }
    } else if (r.stage === 'reveal') {
      if (status === 'idle') {
        if (r.revealDone) return;
        if (r.revealPlayed) {
          // VMD lật tay kết thúc tự nhiên (controller đã restoreIdle).
          markRevealDone(seq, 'idle');
        } else {
          scheduleRevealDoneFallback(r, r.revealError ? 'play_error' : 'idle_before_play', 700);
        }
      } else if (status === 'playing' && id && id !== r.motionId) {
        // VMD lật tay bị chuyển động khác thay thế → animation reveal kết thúc.
        if (r.revealDone) return;
        markRevealDone(seq, 'replaced');
      }
    }
  }

  // ─────────────────────────── Bắt đầu ván ───────────────────────────

  function startRound() {
    if (!els.panel) return false;
    if (state.phase !== 'idle' || state.busy) return false;
    // Cấm 2 mini-game chạy đồng thời.
    try {
      var rps = window.sparkleRPS;
      if (rps) {
        if (typeof rps.isBlockingAutoChat === 'function' && rps.isBlockingAutoChat()) {
          showGuessToast('Kéo – Búa – Bao đang chơi dở — hoàn tất ván đó trước nhé!');
          return false;
        }
        if (typeof rps.isOpen === 'function' && rps.isOpen() && typeof rps.close === 'function') rps.close();
      }
    } catch (_) {}
    // Người chơi bấm "Ván mới" khi đề nghị cược đang mở → huỷ đề nghị và vào ván luôn.
    try {
      if (window.sparkleWager && typeof window.sparkleWager.isProposalOpen === 'function' && window.sparkleWager.isProposalOpen()) {
        if (typeof window.sparkleWager.cancelProposal === 'function') window.sparkleWager.cancelProposal('new_round');
      }
    } catch (_) {}
    preloadGuessVmds();

    var seq = ++state.roundSeq;
    dialogueSeq++; // huỷ phản hồi hội thoại cũ (nếu còn treo)
    var now = Date.now();
    var heartsNow = state.hearts | 0;
    var threshold = CFG.highAffectionThreshold || 5;
    var bluffChance = heartsNow >= threshold ? Number(CFG.bluffChanceHighAffection) : Number(CFG.bluffChance);
    if (!isFinite(bluffChance)) bluffChance = 0.35;

    // Random công bằng: secretHand left/right mỗi bên 50%.
    var secretHand;
    if (CFG.debugForceSecretHand === 'left' || CFG.debugForceSecretHand === 'right') {
      secretHand = CFG.debugForceSecretHand;
    } else {
      secretHand = Math.random() < 0.5 ? 'left' : 'right';
    }
    // Roll isBluffing: mặc định 35% bịp; giảm còn ~25% khi affectionHearts >= 5.
    var isBluffing;
    if (CFG.debugForceBluffing === true || CFG.debugForceBluffing === false) {
      isBluffing = CFG.debugForceBluffing;
    } else {
      isBluffing = Math.random() < bluffChance;
    }

    var round = {
      id: seq, seq: seq,
      secretHand: secretHand, isBluffing: isBluffing,
      bluffChance: bluffChance, highAffection: heartsNow >= threshold, heartsAtStart: heartsNow,
      startedAt: now,
      stage: 'intro', outcome: '', chosen: null, chosenAt: 0,
      // motion / VMD
      motionId: '', introMotionId: '', holdMotionId: '', revealMotionId: '',
      introStartedAt: 0, introAttempted: false, introPlayed: false, introSkipped: '', introError: '',
      introVmd: '', introDuration: 0, introDone: false, introDoneAt: 0, introDoneReason: '',
      holdStartedAt: 0, holdAttempted: false, holdPlaying: false, holdSkipped: '', holdError: '',
      holdVmd: '', holdDuration: 0, holdInterrupted: 0, holdReplacedBy: '',
      revealVmdKey: '', revealVmd: '', revealStartedAt: 0, revealAttempted: false,
      revealPlayed: false, revealSkipped: '', revealError: '', revealDuration: 0,
      revealDone: false, revealDoneAt: 0, revealDoneReason: '',
      // guessing / tell / pressure
      guessingEnteredAt: 0, hintRequestedAt: 0, hintSpokenAt: 0,
      tell: null, tellAppliedAt: 0,
      pressureUsed: false, pressureUsedAt: 0, pressureResult: '', pressureExpression: '',
      pressureShockExpr: '', pressureVariant: '', pressureShockAt: 0, pressureBlushAt: 0,
      pressureAt: 0, pressureGlanceHand: '', pressureGlanceMs: 0, pressureGlanceStartedAt: 0,
      pressureMotionId: '', pressureStartleAt: 0, pressureStartleVmd: '', pressureStartleFadeMs: 0,
      pressureStartleReturnFadeMs: 0, pressureStartleAttempted: false, pressureStartlePlayed: false,
      pressureStartleSkipped: '', pressureStartleError: '', pressureStartleDuration: 0,
      pressureStartlePlayingAt: 0, pressureStartleDone: false, pressureStartleDoneAt: 0,
      pressureStartleDoneReason: '',
      // reveal / outcome
      revealed: false, revealedAt: 0, revealSource: '', badgeShownAt: 0,
      winStreakBefore: 0, winStreakAfter: 0, rewardThresholdMet: false,
      heartsAfter: heartsNow, heartsAwarded: 0,
      outcomeExpression: '', outcomeVariant: '', outcomeDialogueKind: '', outcomeStage: '',
      // reward / finish
      rewardItems: [], rewardPicked: null, rewardSkipped: false,
      pickingReward: false, applyingReward: false, rewardPickerOpenedAt: 0, rewardResolvedAt: 0,
      rewardExpression: '', rewardExpressionKey: '', rewardVariant: '',
      winStreakResetFrom: 0,
      readyToFinish: false, waitedSpeech: false, speechWaitStartedAt: 0,
      speechDone: false, speechDoneAt: 0, speechTimedOut: false, skipSpeechWait: false,
      lastDialogueKind: '', dialogueRequestedAt: 0, lastDialogueSpokenAt: 0,
      finished: false, finishedAt: 0,
      lastError: '',
      timeline: { startedAt: now },
      timers: {
        introFallback: 0, reveal: 0, revealSafety: 0, revealFallback: 0, dialogue: 0,
        finish: 0, speechWait: 0, pressureShock: 0, pressureStartleFallback: 0
      }
    };
    state.round = round;
    state.busy = true;
    state.phase = 'intro';
    state.lastDialogue = null;
    state.lastGlance = null;

    // Báo engine kèo cược: nếu đang có activeWager cho Đoán Tay thì ván này là ván
    // cược; đồng thời huỷ VMD ăn mừng / nhả biểu cảm cược cũ.
    try {
      if (window.sparkleWager && typeof window.sparkleWager.onRoundStart === 'function') {
        window.sparkleWager.onRoundStart('guess', { roundId: round.id });
      }
    } catch (_) {}

    hideBadge();
    hideFloatHeart();
    hideHeartPropSafe('round_start');
    closeRewardPicker();
    resetHandHighlights();
    if (els.playerPick) els.playerPick.textContent = '—';
    if (els.secretPick) els.secretPick.textContent = '❓';
    updateButtons();
    setStatus('Nhân vật đang giấu tay sau lưng...');
    notifyIgnore();

    emit('sparkle:guess-round', {
      phase: 'start', roundId: round.id, startedAt: round.startedAt,
      streakMode: !!state.streakMode, winStreak: state.winStreak | 0, hearts: state.hearts | 0,
      bluffChance: bluffChance
    });

    startIntro(round);
    return true;
  }

  // ─────────────────────────── UI / Panel ───────────────────────────

  function resetHandHighlights() {
    if (!els.handBtns) return;
    for (var i = 0; i < els.handBtns.length; i++) {
      els.handBtns[i].classList.remove('rps-picked');
    }
  }

  function allGuessButtonsDisabled() {
    if (els.handBtns) {
      for (var i = 0; i < els.handBtns.length; i++) {
        if (!els.handBtns[i].disabled) return false;
      }
    }
    if (els.startBtn && !els.startBtn.disabled) return false;
    if (els.pressureBtn && !els.pressureBtn.disabled) return false;
    if (els.streakToggle && !els.streakToggle.disabled) return false;
    return true;
  }

  function updateButtons() {
    var r = state.round;
    var guessing = state.phase === 'guessing' && !!state.busy;
    var canHand = !!(guessing && r && !r.chosen && !r.finished);
    if (els.handBtns) {
      for (var i = 0; i < els.handBtns.length; i++) {
        var b = els.handBtns[i];
        b.disabled = !canHand;
        b.setAttribute('aria-disabled', canHand ? 'false' : 'true');
      }
    }
    var idle = state.phase === 'idle' && !state.busy;
    if (els.startBtn) {
      els.startBtn.disabled = !idle;
      els.startBtn.setAttribute('aria-disabled', idle ? 'false' : 'true');
      if (!state.playedAny) els.startBtn.textContent = '▶ Bắt đầu ván';
    }
    var canPressure = !!(canHand && r && !r.pressureUsed);
    if (els.pressureBtn) {
      els.pressureBtn.disabled = !canPressure;
      els.pressureBtn.setAttribute('aria-disabled', canPressure ? 'false' : 'true');
      els.pressureBtn.classList.toggle('is-used', !!(r && r.pressureUsed));
    }
    if (els.streakToggle) {
      els.streakToggle.disabled = !idle;
      els.streakToggle.setAttribute('aria-disabled', idle ? 'false' : 'true');
      els.streakToggle.checked = !!state.streakMode;
    }
    if (els.rewardSkip && state.phase !== 'reward') els.rewardSkip.disabled = false;
  }

  function applyPanelPos(left, top) {
    var panel = els.panel;
    if (!panel) return { left: 0, top: 0 };
    var vw = window.innerWidth || 1920;
    var vh = window.innerHeight || 1080;
    var pw = panel.offsetWidth || 340;
    var ph = panel.offsetHeight || 430;
    var cl = Math.min(Math.max(12, Math.round(Number(left) || 0)), Math.max(12, vw - pw - 12));
    var ct = Math.min(Math.max(64, Math.round(Number(top) || 0)), Math.max(64, vh - ph - 12));
    panel.style.left = cl + 'px';
    panel.style.top = ct + 'px';
    return { left: cl, top: ct };
  }

  function positionPanel() {
    var panel = els.panel;
    if (!panel || panel.classList.contains('hidden')) return;
    if (userPos) {
      userPos = applyPanelPos(userPos.left, userPos.top);
      return;
    }
    var vw = window.innerWidth || 1920;
    var vh = window.innerHeight || 1080;
    var pw = panel.offsetWidth || 340;
    var ph = panel.offsetHeight || 430;
    var left = vw - pw - 24;
    var top = Math.max(64, (vh - ph) / 2 - 30);
    var bounds = null;
    try {
      var app = window.sparkleApp;
      var av = app && typeof app.getActiveAvatar === 'function' ? app.getActiveAvatar() : null;
      if (av && typeof av.isVisible === 'function' && av.isVisible() && typeof av.getBoundsRect === 'function') {
        bounds = av.getBoundsRect();
      }
    } catch (_) {}
    if (bounds) {
      var gap = 16;
      var bodyTop = Math.max(64, bounds.top + Math.min(84, Math.max(24, bounds.height * 0.18)));
      if (vw - bounds.right >= pw + gap + 8) {
        left = bounds.right + gap;
        top = bodyTop;
      } else if (bounds.left >= pw + gap + 8) {
        left = bounds.left - pw - gap;
        top = bodyTop;
      } else {
        left = bounds.left + bounds.width / 2 - pw / 2;
        top = bounds.top - ph - 16;
        if (top < 64) top = Math.min(vh - ph - 12, bounds.bottom + 14);
      }
    }
    left = Math.min(Math.max(12, left), Math.max(12, vw - pw - 12));
    top = Math.min(Math.max(64, top), Math.max(64, vh - ph - 12));

    // Tránh đè lên bảng Động tác & Nhảy / bảng Kéo – Búa – Bao nếu đang mở.
    ['action-panel', 'rps-panel'].forEach(function (id) {
      var other = $(id);
      if (!other || other.classList.contains('hidden') || typeof other.getBoundingClientRect !== 'function') return;
      var or = other.getBoundingClientRect();
      var overlapX = left < or.right + 8 && left + pw > or.left - 8;
      var overlapY = top < or.bottom + 8 && top + ph > or.top - 8;
      if (overlapX && overlapY) {
        var altLeft = or.left - pw - 12;
        if (altLeft >= 12) left = altLeft;
        else if (vw - or.right - 12 >= pw) left = or.right + 12;
      }
    });
    left = Math.min(Math.max(12, left), Math.max(12, vw - pw - 12));
    panel.style.left = Math.round(left) + 'px';
    panel.style.top = Math.round(top) + 'px';
    notifyIgnore();
  }

  function open() {
    if (!els.panel) return false;
    // Ly Rượu Của Kẻ Ngốc đang chơi dở thì không mở; nếu chỉ đang mở (rảnh) thì đóng lại trước.
    try {
      var fl = window.sparkleFools;
      if (fl) {
        if (typeof fl.isBlockingAutoChat === 'function' && fl.isBlockingAutoChat()) {
          showGuessToast('Ly Rượu Của Kẻ Ngốc đang chơi dở — hoàn tất ván đó trước nhé!');
          return false;
        }
        if (typeof fl.isOpen === 'function' && fl.isOpen() && typeof fl.close === 'function') fl.close();
      }
    } catch (_) {}
    // Cấm 2 mini-game chạy đồng thời: Kéo – Búa – Bao đang chơi dở thì không mở;
    // Kéo – Búa – Bao chỉ đang mở (rảnh) thì đóng lại trước khi mở Đoán Tay.
    try {
      var rps = window.sparkleRPS;
      if (rps) {
        if (typeof rps.isBlockingAutoChat === 'function' && rps.isBlockingAutoChat()) {
          showGuessToast('Kéo – Búa – Bao đang chơi dở — hoàn tất ván đó trước nhé!');
          return false;
        }
        if (typeof rps.isOpen === 'function' && rps.isOpen() && typeof rps.close === 'function') rps.close();
      }
    } catch (_) {}
    if (isOpen()) return true;
    hideHeartPropSafe('panel_open');
    state.panelOpen = true;
    els.panel.classList.remove('hidden');
    if (els.toggle) {
      els.toggle.setAttribute('aria-expanded', 'true');
      els.toggle.classList.add('guess-active');
    }
    // Đóng popup tương tác nhanh / bảng Động tác nếu đang mở để không che nhau.
    try {
      if (window.sparkleCharacters && typeof window.sparkleCharacters.togglePopup === 'function') {
        var cp = $('char-popup');
        if (cp && !cp.classList.contains('hidden')) window.sparkleCharacters.togglePopup(false);
      }
    } catch (_) {}
    try {
      if (window.sparkleActions && typeof window.sparkleActions.isOpen === 'function' &&
          window.sparkleActions.isOpen() && typeof window.sparkleActions.close === 'function') {
        window.sparkleActions.close();
      }
    } catch (_) {}
    positionPanel();

    // Nếu mở lại giữa lúc đang chọn thưởng, vẽ lại picker theo trạng thái mới nhất.
    if (state.phase === 'reward') {
      var live = getEquippedItems();
      if (live.length) {
        state.pickerItems = live;
        renderRewardPicker();
        if (els.reward) els.reward.classList.remove('hidden');
        notifyIgnore();
      } else {
        syncRewardPickerWithOutfit();
      }
    }
    // Lúc rảnh: biểu cảm idle thân thiện (source 'guess:idle'), trừ khi engine kèo cược
    // / VMD ăn mừng đang sở hữu biểu cảm.
    if (state.phase === 'idle' && !state.busy) {
      var ctl = getCtl();
      try {
        if (ctl && !/^(wager:|celebrate:)/.test(String(ctl.source || '')) &&
            typeof ctl.isFaceRigReady === 'function' && ctl.isFaceRigReady() &&
            typeof ctl.playGuessMapping === 'function') {
          ctl.playGuessMapping('idle', 'default', { fadeMs: 320, source: 'guess:idle' });
        }
      } catch (_) {}
    }
    preloadGuessVmds();
    updateButtons();
    renderStreak();
    notifyIgnore();
    emit('sparkle:guess-panel', { open: true });
    return true;
  }

  function close() {
    if (!els.panel) return false;
    // Đóng bảng luôn reset Heart_Prop về trạng thái ẩn, kể cả khi đang lật tay dở.
    hideHeartPropSafe('panel_close');
    if (!isOpen()) {
      state.panelOpen = false;
      return false;
    }
    state.panelOpen = false;
    els.panel.classList.add('hidden');
    if (els.toggle) {
      els.toggle.setAttribute('aria-expanded', 'false');
      els.toggle.classList.remove('guess-active');
    }
    if (dragState) {
      dragState = null;
      els.panel.classList.remove('dragging');
    }
    // Đóng bảng giữa lúc đang chọn phần thưởng → bỏ qua phần thưởng để ván kết thúc sạch.
    if (state.phase === 'reward' && state.round) {
      completeReward(state.roundSeq, null, { reason: 'panel_closed' });
    }
    var ctl = getCtl();
    try {
      if (ctl) {
        if (typeof ctl.cancelGlance === 'function') ctl.cancelGlance();
        if (ctl.activeId && /^guess/.test(ctl.source || '') && typeof ctl.reset === 'function') {
          ctl.reset({ fadeMs: 320, source: 'guess-panel-close' });
        }
      }
    } catch (_) {}
    state.lastGlance = getGlanceInfoSafe();
    updateButtons();
    notifyIgnore();
    emit('sparkle:guess-panel', { open: false });
    return true;
  }

  function toggle() {
    if (isOpen()) {
      close();
      return false;
    }
    return open();
  }

  function bindDrag(panel) {
    var head = panel.querySelector('.rps-head');
    if (!head) return;
    head.addEventListener('pointerdown', function (e) {
      if (e.button !== undefined && e.button !== 0) return;
      var t = e.target;
      if (t && t.closest && t.closest('button')) return;
      if (!isOpen()) return;
      var r = panel.getBoundingClientRect();
      dragState = {
        pid: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        baseLeft: r.left,
        baseTop: r.top,
        moved: false
      };
      try { head.setPointerCapture(e.pointerId); } catch (_) {}
      panel.classList.add('dragging');
      if (e.preventDefault) e.preventDefault();
    });
    head.addEventListener('pointermove', function (e) {
      if (!dragState || e.pointerId !== dragState.pid) return;
      var dx = e.clientX - dragState.startX;
      var dy = e.clientY - dragState.startY;
      if (!dragState.moved && Math.abs(dx) + Math.abs(dy) > 3) dragState.moved = true;
      if (!dragState.moved) return;
      userPos = applyPanelPos(dragState.baseLeft + dx, dragState.baseTop + dy);
      if (e.preventDefault) e.preventDefault();
    });
    function endDrag(e) {
      if (!dragState || (e && e.pointerId !== dragState.pid)) return;
      var pid = dragState.pid;
      var moved = dragState.moved;
      dragState = null;
      panel.classList.remove('dragging');
      try { head.releasePointerCapture(pid); } catch (_) {}
      if (moved && userPos) userPos = applyPanelPos(userPos.left, userPos.top);
      notifyIgnore();
    }
    head.addEventListener('pointerup', endDrag);
    head.addEventListener('pointercancel', endDrag);
    head.addEventListener('lostpointercapture', function () {
      if (!dragState) return;
      dragState = null;
      panel.classList.remove('dragging');
      if (userPos) userPos = applyPanelPos(userPos.left, userPos.top);
    });
    head.addEventListener('dblclick', function (e) {
      var t = e.target;
      if (t && t.closest && t.closest('button')) return;
      userPos = null;
      positionPanel();
    });
  }

  function bindEvents() {
    var panel = els.panel;

    if (els.toggle) {
      els.toggle.addEventListener('click', function (e) {
        e.stopPropagation();
        toggle();
      });
    }
    // Mở bảng Động tác thì tự đóng bảng Đoán Tay (nếu đang rảnh) để hai bảng nổi
    // không đè lên nhau. Đang chơi dở / chọn thưởng thì giữ nguyên.
    var tbAction = $('btn-tb-action');
    if (tbAction) {
      tbAction.addEventListener('click', function () {
        if (state.busy || state.phase !== 'idle') return;
        if (isOpen()) close();
      });
    }
    if (!panel) return;

    if (els.close) {
      els.close.addEventListener('click', function (e) {
        e.stopPropagation();
        close();
      });
    }
    if (els.startBtn) {
      els.startBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (els.startBtn.disabled) return;
        startRound();
      });
    }
    if (els.handBtns) {
      for (var i = 0; i < els.handBtns.length; i++) {
        (function (btn) {
          btn.addEventListener('click', function (e) {
            e.stopPropagation();
            if (btn.disabled) return;
            var hand = btn.getAttribute('data-guess-hand');
            if (hand === 'left' || hand === 'right') chooseHand(hand);
          });
        })(els.handBtns[i]);
      }
    }
    if (els.pressureBtn) {
      els.pressureBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (els.pressureBtn.disabled) return;
        usePressure();
      });
    }
    if (els.streakToggle) {
      els.streakToggle.addEventListener('change', function (e) {
        e.stopPropagation();
        if (state.busy) {
          els.streakToggle.checked = !!state.streakMode;
          return;
        }
        setStreakMode(!!els.streakToggle.checked);
      });
    }
    if (els.rewardList) {
      els.rewardList.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('.rps-reward-item') : null;
        if (!btn || btn.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        pickReward(btn.getAttribute('data-rps-piece'), btn.getAttribute('data-rps-family'));
      });
    }
    if (els.rewardSkip) {
      els.rewardSkip.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (state.phase !== 'reward') return;
        completeReward(state.roundSeq, null, {});
      });
    }

    // Không để click/pointer trong bảng lọt xuống canvas 3D.
    panel.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    panel.addEventListener('click', function (e) { e.stopPropagation(); });

    bindDrag(panel);

    window.addEventListener('sparkle:motion', onMotionEvent);
    window.addEventListener('sparkle:speech-end', onSpeechEnd);

    window.addEventListener('sparkle:outfit-change', function (ev) {
      if (state.phase !== 'reward' || !state.round) return;
      if (state.round.pickingReward || state.round.applyingReward) return;
      var d = ev && ev.detail;
      if (d && (d.kind === 'slider' || d.kind === 'hair' || d.kind === 'extras' || d.kind === 'gesture')) return;
      syncRewardPickerWithOutfit();
    });

    ['sparkle:mmd-loaded', 'sparkle:mmd-model-changed'].forEach(function (evt) {
      window.addEventListener(evt, function () {
        hideHeartPropSafe(evt);
        preloadGuessVmds();
        if (isOpen()) positionPanel();
      });
    });
    ['sparkle:mmd-disposed', 'sparkle:view-mode'].forEach(function (evt) {
      window.addEventListener(evt, function () {
        hideHeartPropSafe(evt);
        if (isOpen()) positionPanel();
      });
    });

    window.addEventListener('resize', function () {
      if (!isOpen()) return;
      if (userPos) userPos = applyPanelPos(userPos.left, userPos.top);
      else positionPanel();
    });

    window.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape' || !isOpen()) return;
      var shot = $('screenshot-overlay');
      if (shot && !shot.classList.contains('hidden')) return;
      var modal = document.querySelector('.modal-backdrop:not(.hidden)');
      if (modal) return;
      try { if (window.sparkleWager && typeof window.sparkleWager.isProposalOpen === 'function' && window.sparkleWager.isProposalOpen()) return; } catch (_) {}
      close();
    });

    window.addEventListener('storage', function (ev) {
      if (!ev) return;
      if (ev.key === CFG.heartsStorageKey) {
        state.hearts = readHearts();
        renderHearts();
      } else if (ev.key === CFG.streakModeStorageKey) {
        state.streakMode = readStreakMode();
        if (!state.busy) state.winStreak = 0;
        if (els.streakToggle) els.streakToggle.checked = state.streakMode;
        renderStreak();
        updateButtons();
      }
    });

    // Đồng bộ tim 2 chiều khi Kéo – Búa – Bao cộng/đặt affectionHearts.
    window.addEventListener('sparkle:rps-hearts', function (ev) {
      var d = ev && ev.detail;
      if (!d) return;
      var h = Number(d.hearts);
      if (!isFinite(h) || h < 0) return;
      h = Math.floor(h);
      if (h === (state.hearts | 0)) return;
      state.hearts = h;
      renderHearts();
    });

    // Kéo – Búa – Bao mở panel → đóng Đoán Tay nếu đang rảnh (backup cho open()).
    window.addEventListener('sparkle:rps-panel', function (ev) {
      if (!(ev && ev.detail && ev.detail.open)) return;
      hideHeartPropSafe('rps_panel');
      if (state.busy || state.phase !== 'idle') return;
      if (isOpen()) close();
    });

    // Ly Rượu Của Kẻ Ngốc mở panel → đóng Đoán Tay nếu đang rảnh (backup cho open()).
    window.addEventListener('sparkle:fools-panel', function (ev) {
      if (!(ev && ev.detail && ev.detail.open)) return;
      hideHeartPropSafe('fools_panel');
      if (state.busy || state.phase !== 'idle') return;
      if (isOpen()) close();
    });
  }

  // ─────────────────────────── Init ───────────────────────────

  function cacheElements() {
    els.panel = $('guess-panel');
    els.toggle = $('btn-tb-guess');
    els.close = $('guess-close');
    els.badge = $('guess-badge');
    els.badgeTitle = $('guess-badge-title');
    els.badgeDetail = $('guess-badge-detail');
    els.floatHeart = $('guess-float-heart');
    els.playerPick = $('guess-player-pick');
    els.secretPick = $('guess-secret-pick');
    els.startBtn = $('guess-start-btn');
    els.pressureBtn = $('guess-pressure-btn');
    els.streakToggle = $('guess-streak-mode');
    els.streakCount = $('guess-streak-count');
    els.status = $('guess-status');
    els.reward = $('guess-reward');
    els.rewardList = $('guess-reward-list');
    els.rewardSkip = $('guess-reward-skip');
    els.hud = $('rps-hud');
    els.heartPill = $('rps-heart-pill');
    els.hearts = $('rps-hearts-count');
    els.heartsFloat = $('rps-hearts-float');
    els.handBtns = [];
    els.handBtnMap = {};
    if (els.panel) {
      var list = els.panel.querySelectorAll('.guess-hand-btn');
      for (var i = 0; i < list.length; i++) {
        els.handBtns.push(list[i]);
        var h = list[i].getAttribute('data-guess-hand');
        if (h) els.handBtnMap[h] = list[i];
      }
    }
  }

  function init() {
    if (state.initialized) return;
    state.initialized = true;
    cacheElements();
    state.hearts = readHearts();
    state.streakMode = readStreakMode();
    state.winStreak = 0;
    if (els.streakToggle) els.streakToggle.checked = state.streakMode;
    renderHearts();
    renderStreak();
    updateButtons();
    bindEvents();
    preloadGuessVmds();
    emit('sparkle:guess-ready', {});
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // ─────────────────────────── Public API ───────────────────────────

  window.sparkleGuessHand = {
    config: CFG,
    open: open,
    close: close,
    toggle: toggle,
    isOpen: isOpen,
    startRound: startRound,
    chooseHand: function (hand) { return chooseHand(hand); },
    usePressure: usePressure,
    setStreakMode: setStreakMode,
    getStreakMode: function () { return !!state.streakMode; },
    pickReward: function (piece, family) { return pickReward(piece, family); },
    skipReward: skipReward,
    getHearts: function () { return state.hearts | 0; },
    setHearts: setHearts,
    resetHearts: resetHearts,
    addHearts: addHearts,
    getEquippedItems: function () { return getEquippedItems(); },
    isBlockingAutoChat: function () { return !!state.busy || state.phase !== 'idle'; },
    isBusy: function () { return !!state.busy; },
    resetPanelPosition: function () { userPos = null; if (isOpen()) positionPanel(); },
    isPanelMoved: function () { return !!userPos; },
    refresh: function () {
      renderHearts();
      renderStreak();
      updateButtons();
      if (isOpen()) positionPanel();
    },
    getState: function () {
      var r = state.round;
      var d = state.lastDialogue;
      var ctl = getCtl();
      var activeExpr = null;
      try {
        if (ctl) {
          activeExpr = {
            id: ctl.activeId || null,
            source: ctl.source || '',
            intensity: ctl.intensity,
            fadeMs: ctl.fadeMs,
            ttsActive: !!ctl.ttsActive,
            faceRigReady: typeof ctl.isFaceRigReady === 'function' ? !!ctl.isFaceRigReady() : false
          };
        }
      } catch (_) {}
      return {
        panelOpen: !!state.panelOpen,
        phase: state.phase,
        busy: !!state.busy,
        hearts: state.hearts | 0,
        winStreak: state.winStreak | 0,
        streakMode: !!state.streakMode,
        streakRequired: CFG.streakRequired || 2,
        roundId: state.roundSeq,
        round: r ? {
          id: r.id,
          secretHand: r.secretHand,
          isBluffing: !!r.isBluffing,
          bluffChance: r.bluffChance,
          highAffection: !!r.highAffection,
          chosen: r.chosen,
          outcome: r.outcome,
          stage: r.stage,
          startedAt: r.startedAt,
          introStartedAt: r.introStartedAt,
          introMotionId: r.introMotionId,
          introAttempted: !!r.introAttempted,
          introPlayed: !!r.introPlayed,
          introSkipped: r.introSkipped || '',
          introError: r.introError || '',
          introVmd: r.introVmd || '',
          introDuration: r.introDuration || 0,
          introDone: !!r.introDone,
          introDoneAt: r.introDoneAt || 0,
          introDoneReason: r.introDoneReason || '',
          holdStartedAt: r.holdStartedAt || 0,
          holdMotionId: r.holdMotionId || '',
          holdAttempted: !!r.holdAttempted,
          holdPlaying: !!r.holdPlaying,
          holdSkipped: r.holdSkipped || '',
          holdError: r.holdError || '',
          holdVmd: r.holdVmd || '',
          holdDuration: r.holdDuration || 0,
          holdInterrupted: r.holdInterrupted || 0,
          holdReplacedBy: r.holdReplacedBy || '',
          guessingEnteredAt: r.guessingEnteredAt || 0,
          hintRequestedAt: r.hintRequestedAt || 0,
          hintSpokenAt: r.hintSpokenAt || 0,
          tell: r.tell ? JSON.parse(JSON.stringify(r.tell)) : null,
          tellAppliedAt: r.tellAppliedAt || 0,
          pressureUsed: !!r.pressureUsed,
          pressureUsedAt: r.pressureUsedAt || 0,
          pressureResult: r.pressureResult || '',
          pressureExpression: r.pressureExpression || '',
          pressureShockExpr: r.pressureShockExpr || '',
          pressureShockAt: r.pressureShockAt || 0,
          pressureBlushAt: r.pressureBlushAt || 0,
          pressureAt: r.pressureAt || 0,
          pressureGlanceHand: r.pressureGlanceHand || '',
          pressureGlanceMs: r.pressureGlanceMs || 0,
          pressureGlanceStartedAt: r.pressureGlanceStartedAt || 0,
          pressureMotionId: r.pressureMotionId || '',
          pressureStartleAt: r.pressureStartleAt || 0,
          pressureStartleVmd: r.pressureStartleVmd || '',
          pressureStartleFadeMs: r.pressureStartleFadeMs || 0,
          pressureStartleReturnFadeMs: r.pressureStartleReturnFadeMs || 0,
          pressureStartleAttempted: !!r.pressureStartleAttempted,
          pressureStartlePlayed: !!r.pressureStartlePlayed,
          pressureStartleSkipped: r.pressureStartleSkipped || '',
          pressureStartleError: r.pressureStartleError || '',
          pressureStartleDuration: r.pressureStartleDuration || 0,
          pressureStartlePlayingAt: r.pressureStartlePlayingAt || 0,
          pressureStartleDone: !!r.pressureStartleDone,
          pressureStartleDoneAt: r.pressureStartleDoneAt || 0,
          pressureStartleDoneReason: r.pressureStartleDoneReason || '',
          chosenAt: r.chosenAt || 0,
          revealVmdKey: r.revealVmdKey || '',
          revealVmd: r.revealVmd || '',
          revealMotionId: r.revealMotionId || '',
          motionId: r.motionId || '',
          revealStartedAt: r.revealStartedAt || 0,
          revealAttempted: !!r.revealAttempted,
          revealPlayed: !!r.revealPlayed,
          revealSkipped: r.revealSkipped || '',
          revealError: r.revealError || '',
          revealDuration: r.revealDuration || 0,
          revealDone: !!r.revealDone,
          revealDoneAt: r.revealDoneAt || 0,
          revealDoneReason: r.revealDoneReason || '',
          revealed: !!r.revealed,
          revealedAt: r.revealedAt || 0,
          revealSource: r.revealSource || '',
          badgeShownAt: r.badgeShownAt || 0,
          winStreakBefore: r.winStreakBefore || 0,
          winStreakAfter: r.winStreakAfter || 0,
          rewardThresholdMet: !!r.rewardThresholdMet,
          heartsAfter: r.heartsAfter | 0,
          heartsAwarded: r.heartsAwarded || 0,
          outcomeExpression: r.outcomeExpression || '',
          outcomeVariant: r.outcomeVariant || '',
          outcomeDialogueKind: r.outcomeDialogueKind || '',
          outcomeStage: r.outcomeStage || '',
          wagerMode: r.wagerMode || 'normal',
          rewardItems: (r.rewardItems || []).map(function (x) { return { piece: x.piece, family: x.family, label: x.label }; }),
          rewardPicked: r.rewardPicked ? JSON.parse(JSON.stringify(r.rewardPicked)) : null,
          rewardSkipped: !!r.rewardSkipped,
          rewardPickerOpenedAt: r.rewardPickerOpenedAt || 0,
          rewardResolvedAt: r.rewardResolvedAt || 0,
          rewardExpression: r.rewardExpression || '',
          rewardExpressionKey: r.rewardExpressionKey || '',
          rewardVariant: r.rewardVariant || '',
          winStreakResetFrom: r.winStreakResetFrom || 0,
          readyToFinish: !!r.readyToFinish,
          waitedSpeech: !!r.waitedSpeech,
          speechWaitStartedAt: r.speechWaitStartedAt || 0,
          speechDone: !!r.speechDone,
          speechDoneAt: r.speechDoneAt || 0,
          speechTimedOut: !!r.speechTimedOut,
          skipSpeechWait: !!r.skipSpeechWait,
          lastDialogueKind: r.lastDialogueKind || '',
          dialogueRequestedAt: r.dialogueRequestedAt || 0,
          lastDialogueSpokenAt: r.lastDialogueSpokenAt || 0,
          finished: !!r.finished,
          finishedAt: r.finishedAt || 0,
          lastError: r.lastError || '',
          timeline: JSON.parse(JSON.stringify(r.timeline || {})),
          timers: {
            introFallback: !!r.timers.introFallback,
            reveal: !!r.timers.reveal,
            revealSafety: !!r.timers.revealSafety,
            revealFallback: !!r.timers.revealFallback,
            dialogue: !!r.timers.dialogue,
            finish: !!r.timers.finish,
            speechWait: !!r.timers.speechWait,
            pressureShock: !!r.timers.pressureShock,
            pressureStartleFallback: !!r.timers.pressureStartleFallback
          }
        } : null,
        pickerItems: state.pickerItems.map(function (x) { return { piece: x.piece, family: x.family, label: x.label }; }),
        lastDialogue: d ? {
          kind: d.kind,
          status: d.status,
          text: d.text || '',
          speech: d.speech || '',
          expression: d.expression || '',
          presetExpression: d.presetExpression || '',
          source: d.source || '',
          roundId: d.roundId || 0,
          requestedAt: d.requestedAt || 0,
          startedAt: d.startedAt || 0,
          spokenAt: d.spokenAt || 0,
          deliverAt: d.deliverAt || 0,
          context: d.context || null
        } : null,
        lastGlance: state.lastGlance || getGlanceInfoSafe(),
        glance: getGlanceInfoSafe(),
        activeExpression: activeExpr,
        heart: (function () {
          try {
            var hp = getHeartPropApi();
            return hp && typeof hp.getState === 'function' ? hp.getState() : null;
          } catch (_) { return null; }
        })(),
        isBlockingAutoChat: !!state.busy || state.phase !== 'idle',
        initialized: !!state.initialized
      };
    }
  };
})();

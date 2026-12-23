/* Sparkle — Shared "Thêm Cược" (Raise Stakes / Proactive Wager) + win celebration engine
 * ---------------------------------------------------------------------------------
 * Dùng chung cho cả Kéo – Búa – Bao (window.sparkleRPS) và Đoán Tay (window.sparkleGuessHand).
 *
 * - Đề nghị cược trước ván: VMD raise_stakes.vmd (Exp_03_Smug → Exp_04_WinkL),
 *   lời khiêu khích qua LLM/TTS, prompt "Nhận kèo" / "Từ chối".
 * - Nhận kèo: tự chọn 1 món ngoài cùng đang mặc làm cọc (anteItem), cởi qua
 *   đúng pipeline SparxieOutfitPanel.setPiece(..., false) + drop physics, hiện HUD
 *   "🔥 ĐANG CƯỢC LỚN — Cọc: ...", bắt đầu ván cược.
 * - Kết toán: nhân vật thắng → double_hearts (+2 hoặc x2 tổng, tối thiểu +2) hoặc
 *   re_equip_two (mặc lại tối đa 2 món đã cởi; nếu chỉ còn 1 món → mặc lại 1 + +1 ❤️);
 *   người chơi thắng → giữ cọc + picker thưởng thường 1 món; Hòa (RPS) → giữ kèo.
 * - VMD ăn mừng sau reveal cho mọi ván nhân vật thắng (doublePeace / smugTease /
 *   fistPump / blowKiss).
 * - Biểu cảm do engine sở hữu mang source 'wager:*' / 'celebrate:*' để guard của
 *   expression_controller / guess_hand_game không ghi đè về idle giữa chừng.
 *
 * API gỡ lỗi / QA: window.sparkleWager
 */
(function () {
  'use strict';

  if (window.__sparkleWagerInstalled) return;
  window.__sparkleWagerInstalled = true;

  var KEYS = {
    enabled: 'sparkle_wager_enabled_v1',
    doubleMode: 'sparkle_wager_double_mode_v1'
  };
  var HEADLESS = /HeadlessChrome/i.test(String((window.navigator && window.navigator.userAgent) || ''));
  var INNER_RE = /(innerwear|pant(?:y|ies)|skirt_panties|bra|bikini|bottom|lingerie|pants\d*|nipple|vagina|underwear|babydoll)/i;
  var EXCLUSIVE_GROUPS = [
    ['Bra1', 'Bra2'],
    ['Pants2', 'Pants3'],
    ['PantyClosed', 'PantyOpen'],
    ['Blouse', 'BlouseOpen']
  ];
  // Các mảnh mặc định BẬT (theo bảng PIECES_SPARKLE / EVA_PIECES). Mảnh không có
  // trong danh sách này được coi là mặc định tắt (phụ kiện tuỳ chọn) trừ khi
  // người dùng đã từng bật rồi cởi (có trong history).
  var DEFAULT_TRUE = {
    default: ['Belt', 'Boots', 'Dress_Skirt', 'Gloves_Accessories', 'Headdress', 'Innerwear', 'Top'],
    succubus: ['Arms_ThighStraps', 'Boots', 'Horns', 'Skirt_Panties', 'Top_Bra_Belt', 'Wings_Tail'],
    undead: ['CapeChains', 'Capelet', 'CoinCutouts', 'Collar', 'DressTop', 'Hat', 'HatFeather', 'HatTalismans', 'HipCoins', 'LegBandages', 'NeckCords', 'NeckPearls', 'Panty', 'Skeleton', 'SkirtFlaps', 'Sleeves', 'ThighCoinCord'],
    phoenix: ['Apron', 'ApronRibbon', 'ArmFrills', 'BikiniBottom', 'BikiniTop', 'Collar', 'GarterStrap', 'Headband', 'ThighStraps'],
    lunar: ['Dress', 'Top', 'Headdress', 'Ears', 'LegLace']
  };

  var FALLBACK_LINES = {
    proposal: [
      'Hừm... dám chơi lớn không? Mình cởi sẵn một món đồ làm cọc trước đây — thắng thì mình lấy gấp đôi, thua thì cậu giữ cọc, chịu không?',
      'Này, cược lớn một ván nhé? Mình đặt một món đồ xuống trước luôn rồi đó... dám nhận không?'
    ],
    decline: [
      'Hừ, nhát gan thế? Thôi được, không cược thì chơi ván bình thường vậy~',
      'Tiếc ghê... vậy mình chơi ván thường nhé, lần sau nhớ dám cược hơn nha!'
    ],
    accept: [
      'Được! Mình cởi sẵn một món đồ làm cọc rồi đó... Chuẩn bị tinh thần đi, ván này mình thắng chắc!'
    ],
    char_win_double: [
      'Thắng kèo rồi nha! Nhân đôi tim nhé — số tim được cộng thêm gấp đôi luôn đó!',
      'Hì hì, cược lớn thắng lớn! Mình được cộng thêm một đống tim rồi nè!'
    ],
    char_win_reequip_two: [
      'Thắng kèo rồi! Mình mặc lại hai món đồ nhé — cảm ơn cọc của cậu~',
      'Hihi, thắng rồi nha! Trả mình hai món đồ lại đi, kèo này mình thắng rồi!'
    ],
    char_win_reequip_one: [
      'Thắng kèo rồi! Mình mặc lại một món thôi, còn lại quy ra thêm một trái tim nha!'
    ],
    player_win_items: [
      'Không thể tin nổi... mình thua mất kèo rồi! Cọc vẫn ở chỗ cậu, còn muốn lấy thêm món gì nữa đây...?',
      'Trời ơi, thua kèo lớn rồi! Cọc giữ nguyên đó... thôi được, cậu chọn thêm một món nữa đi...'
    ],
    player_win_no_items: [
      'Thua kèo rồi... mà trên người chẳng còn món nào để đưa nữa! Cọc vẫn thuộc về cậu, chơi lại ván nữa nhé?'
    ]
  };

  var state = {
    initialized: false,
    prefStored: false,
    featureForced: false,
    enabled: false,
    doubleHeartMode: 'round_x2',
    proposal: null,
    proposalSeq: 0,
    activeWager: null,
    wagerSeq: 0,
    celebrationSeq: 0,
    celebration: null,
    dialogueSeq: 0,
    lastDialogue: null,
    lockedExpr: null,
    pendingReleaseOnSpeechEnd: false,
    releaseTimer: 0,
    autoProbeTimer: 0,
    autoProbeGame: '',
    buckets: {},
    cooldown: { rps: 0, guess: 0 },
    lastProbeRoundId: { rps: 0, guess: 0 },
    lastOutcome: { rps: '', guess: '' },
    lastOutcomeRoundId: { rps: 0, guess: 0 },
    lossStreak: { rps: 0, guess: 0 },
    resolving: false,
    accepting: false,
    lastWagerResolution: null,
    appliedOutfitByEngine: false,
    x2Timer: 0,
    timers: []
  };

  var els = {};

  // ─────────────────────────── Helpers cơ bản ───────────────────────────

  function $(id) { return document.getElementById(id); }

  function emit(name, detail) {
    try { window.dispatchEvent(new CustomEvent(name, { detail: detail })); } catch (_) {}
  }

  function toast(msg) {
    var el = $('sparkle-toast');
    if (!el) return;
    el.textContent = String(msg || '');
    el.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { if (el) el.classList.add('hidden'); }, 2600);
  }

  function readEnabledRaw() {
    try { return window.localStorage ? window.localStorage.getItem(KEYS.enabled) : null; } catch (_) { return null; }
  }

  function readEnabled() {
    var raw = readEnabledRaw();
    if (raw === '1' || raw === 'true') return true;
    if (raw === '0' || raw === 'false') return false;
    return !HEADLESS;
  }

  function readDoubleMode() {
    try {
      var raw = window.localStorage ? window.localStorage.getItem(KEYS.doubleMode) : null;
      return raw === 'total_x2' ? 'total_x2' : 'round_x2';
    } catch (_) { return 'round_x2'; }
  }

  function writeKey(k, v) {
    try { if (window.localStorage) window.localStorage.setItem(k, String(v)); } catch (_) {}
  }

  // Ở trình duyệt headless (QA cũ) engine ngủ cho tới khi có preference được lưu
  // hoặc được bật thủ công — tránh mọi đề nghị ngẫu nhiên / VMD ăn mừng chen vào
  // các bộ test hành vi cũ. Người dùng thật (không headless) mặc định bật.
  function isFeatureActive() {
    return !!(state.prefStored || state.featureForced || !HEADLESS);
  }

  function isWagerSource(src) {
    return /^(wager:|celebrate:)/.test(String(src || ''));
  }

  function panelApi() {
    return window.SparxieOutfitPanel || null;
  }

  function hostApi(gameType) {
    return gameType === 'guess' ? (window.sparkleGuessHand || null) : (window.sparkleRPS || null);
  }

  function isGameOpen(gameType) {
    var h = hostApi(gameType);
    try { return !!(h && typeof h.isOpen === 'function' && h.isOpen()); } catch (_) { return false; }
  }

  function isGameIdle(gameType) {
    var h = hostApi(gameType);
    if (!h) return false;
    try {
      if (typeof h.isOpen === 'function' && !h.isOpen()) return false;
      if (gameType === 'guess') {
        var gs = typeof h.getState === 'function' ? h.getState() : null;
        return !!(gs && gs.panelOpen && gs.phase === 'idle' && !gs.busy);
      }
      var rs = typeof h.getState === 'function' ? h.getState() : null;
      return !!(rs && rs.panelOpen && rs.phase === 'idle' && !rs.busy);
    } catch (_) { return false; }
  }

  function getHearts(gameType) {
    var h = hostApi(gameType);
    try { if (h && typeof h.getHearts === 'function') return Math.max(0, Math.floor(Number(h.getHearts()) || 0)); } catch (_) {}
    try {
      var n = parseInt(window.localStorage ? window.localStorage.getItem('sparkle_rust_rps_hearts_v1') : '0', 10);
      return isFinite(n) && n >= 0 ? n : 0;
    } catch (_) { return 0; }
  }

  function addHearts(gameType, delta) {
    var d = Math.floor(Number(delta) || 0);
    if (!d) return 0;
    var h = hostApi(gameType);
    try {
      if (h && typeof h.addHearts === 'function') return Number(h.addHearts(d)) || d;
    } catch (_) {}
    // Dự phòng nếu host chưa expose addHearts: dùng setHearts + sự kiện chuẩn.
    var cur = getHearts(gameType);
    var next = Math.max(0, cur + d);
    try { if (h && typeof h.setHearts === 'function') h.setHearts(next); } catch (_) {}
    try {
      window.dispatchEvent(new CustomEvent('sparkle:rps-hearts', { detail: { hearts: next, delta: next - cur } }));
    } catch (_) {}
    return next - cur;
  }

  function pickLine(list, vars) {
    var arr = list && list.length ? list : [''];
    var idx = Math.floor(Math.random() * arr.length);
    if (!(idx >= 0 && idx < arr.length)) idx = 0;
    var t = String(arr[idx] || '');
    if (vars) {
      Object.keys(vars).forEach(function (k) {
        t = t.split('{' + k + '}').join(String(vars[k] == null ? '' : vars[k]));
      });
    }
    return t;
  }

  // ─────────────────────────── Trang phục / lịch sử cởi ───────────────────────────

  function getOutfitState() {
    var p = panelApi();
    if (!p || typeof p.getState !== 'function') return null;
    try { return p.getState(); } catch (_) { return null; }
  }

  function pieceLabel(piece, family) {
    var p = panelApi();
    if (p && typeof p.getPieceLabel === 'function') {
      try { var l = p.getPieceLabel(piece, family); if (l) return l; } catch (_) {}
    }
    return piece;
  }

  function itemKey(family, piece) { return String(family || '') + '/' + String(piece || ''); }

  function currentOutfitKey() {
    var p = panelApi();
    var st = getOutfitState();
    if (!st) return 'default';
    var prof = '';
    try { prof = p && typeof p.getProfile === 'function' ? p.getProfile() : ''; } catch (_) {}
    return [prof || '', st.outfit || '', st.family || ''].join('|');
  }

  function ensureBucket() {
    var key = currentOutfitKey();
    if (!state.buckets[key]) state.buckets[key] = { history: [] };
    return state.buckets[key];
  }

  function isDefaultTrue(family, piece) {
    var arr = DEFAULT_TRUE[family];
    return !!(arr && arr.indexOf(piece) !== -1);
  }

  function getEquippedItems(gameType) {
    var h = hostApi(gameType);
    try {
      if (h && typeof h.getEquippedItems === 'function') {
        var list = h.getEquippedItems();
        if (Array.isArray(list)) {
          return list.filter(function (x) { return x && x.piece; }).map(function (x) {
            return { piece: x.piece, family: x.family || '', label: x.label || pieceLabel(x.piece, x.family) };
          });
        }
      }
    } catch (_) {}
    // Dự phòng: đọc trực tiếp từ bảng trang phục (cùng quy tắc với 2 mini-game).
    var p = panelApi();
    var st = getOutfitState();
    if (!st || !st.pieces) return [];
    var prof = '';
    try { prof = p && typeof p.getProfile === 'function' ? p.getProfile() : ''; } catch (_) {}
    var families = [];
    if (st.family) families.push(st.family);
    if (prof === 'evanescia' && st.pieces.lingerie && families.indexOf('lingerie') === -1) families.push('lingerie');
    var out = [];
    families.forEach(function (fam) {
      var map = st.pieces[fam];
      if (!map || typeof map !== 'object') return;
      Object.keys(map).forEach(function (pc) {
        if (map[pc] === true) out.push({ piece: pc, family: fam, label: pieceLabel(pc, fam) });
      });
    });
    return out;
  }

  function anteRank(piece, label) {
    var s = String(piece || '') + ' ' + String(label || '');
    if (INNER_RE.test(s)) return 60;
    if (/(headdress|hat|horns|mask|ears|wings|tail|capelet|cape\b)/i.test(s)) return 0;
    if (/(dress|skirt|top|blouse|shirt|apron|coat|jacket|sleeves)/i.test(s)) return 10;
    if (/(gloves|accessor|bracelet|necklace|handrope|cuff|capechains|coin|collar|arms|straps|ofuda)/i.test(s)) return 20;
    if (/(belt|boots|leglace|legs?)/i.test(s)) return 30;
    return 35;
  }

  // Ưu tiên lớp ngoài cùng (theo thứ tự tự nhiên), đồ lót/nhạy cảm xếp cuối.
  function sortAnteCandidates(items) {
    return (items || []).map(function (it, idx) {
      return { item: it, idx: idx, rank: anteRank(it.piece, it.label) };
    }).sort(function (a, b) {
      if (a.rank !== b.rank) return a.rank - b.rank;
      return a.idx - b.idx;
    }).map(function (x) { return x.item; });
  }

  function pickAntePreview(gameType) {
    var list = sortAnteCandidates(getEquippedItems(gameType));
    return list.length ? list[0] : null;
  }

  function bucketPieceEntry(family, piece) {
    var b = ensureBucket();
    var k = itemKey(family, piece);
    for (var i = 0; i < b.history.length; i++) {
      if (b.history[i].key === k) return b.history[i];
    }
    return null;
  }

  function recordRemoved(item) {
    if (!item || !item.piece) return;
    var fam = item.family || '';
    var b = ensureBucket();
    var k = itemKey(fam, item.piece);
    var existing = null;
    for (var i = 0; i < b.history.length; i++) {
      if (b.history[i].key === k) { existing = b.history[i]; break; }
    }
    if (existing) {
      existing.removedAt = Date.now();
      existing.label = item.label || existing.label;
    } else {
      b.history.push({
        key: k, piece: item.piece, family: fam,
        label: item.label || pieceLabel(item.piece, fam),
        removedAt: Date.now()
      });
    }
  }

  function recordEquipped(item) {
    if (!item || !item.piece) return;
    var b = ensureBucket();
    var k = itemKey(item.family || '', item.piece);
    b.history = b.history.filter(function (h) { return h.key !== k; });
  }

  function activeFamilies(st) {
    // Chỉ các họ trang phục đang thực sự được hiển thị (cùng quy tắc getEquippedItems).
    var p = panelApi();
    var prof = '';
    try { prof = p && typeof p.getProfile === 'function' ? p.getProfile() : ''; } catch (_) {}
    var fams = [];
    if (st && st.family) fams.push(st.family);
    if (prof === 'evanescia' && st && st.pieces && st.pieces.lingerie && fams.indexOf('lingerie') === -1) {
      fams.push('lingerie');
    }
    return fams;
  }

  function getReEquipCandidates(gameType) {
    var st = getOutfitState();
    if (!st || !st.pieces) return [];
    var b = ensureBucket();
    var histMap = {};
    b.history.forEach(function (h) { histMap[h.key] = h; });
    var active = state.activeWager && state.activeWager.anteItem
      ? itemKey(state.activeWager.anteItem.family, state.activeWager.anteItem.piece)
      : '';
    var out = [];
    var seen = {};
    activeFamilies(st).forEach(function (fam) {
      // Chỉ xét các mảnh thuộc họ đang hiển thị; mảnh mặc định tắt (phụ kiện tuỳ
      // chọn) chỉ được coi là "đã cởi" nếu có trong lịch sử cởi của bộ này.
      var map = st.pieces[fam] || {};
      Object.keys(map).forEach(function (pc) {
        if (map[pc] !== false) return;
        var k = itemKey(fam, pc);
        if (seen[k]) return;
        var inHistory = !!histMap[k];
        var defaultTrue = isDefaultTrue(fam, pc);
        if (!inHistory && !defaultTrue) return;
        seen[k] = true;
        var h = histMap[k];
        out.push({
          key: k, piece: pc, family: fam,
          label: (h && h.label) || pieceLabel(pc, fam),
          removedAt: h ? h.removedAt : 0,
          isAnte: k === active,
          inner: INNER_RE.test(pc + ' ' + pieceLabel(pc, fam))
        });
      });
    });
    // Ưu tiên: anteItemId trước → đồ lót/nhạy cảm → món cởi gần đây → còn lại.
    out.sort(function (a, b2) {
      if (a.isAnte !== b2.isAnte) return a.isAnte ? -1 : 1;
      if (a.inner !== b2.inner) return a.inner ? -1 : 1;
      if (a.removedAt !== b2.removedAt) return b2.removedAt - a.removedAt;
      return 0;
    });
    return out;
  }

  function getUnequippedCount() {
    return getReEquipCandidates('rps').length;
  }

  function sameExclusiveGroup(pieceA, pieceB) {
    for (var i = 0; i < EXCLUSIVE_GROUPS.length; i++) {
      var g = EXCLUSIVE_GROUPS[i];
      if (g.indexOf(pieceA) !== -1 && g.indexOf(pieceB) !== -1) return true;
    }
    return false;
  }

  function withOutfitBatch(fn) {
    var rx = window.sparkleReactions;
    var batched = !!(rx && typeof rx.beginBatch === 'function');
    if (batched) { try { rx.beginBatch(); } catch (_) { batched = false; } }
    state.appliedOutfitByEngine = true;
    try { return fn(); }
    finally {
      state.appliedOutfitByEngine = false;
      if (batched) { try { rx.endBatch(); } catch (_) {} }
    }
  }

  function unequipItem(item) {
    var p = panelApi();
    if (!p || typeof p.setPiece !== 'function' || !item || !item.piece) return false;
    var ok = false;
    try {
      ok = withOutfitBatch(function () {
        var before = getOutfitState();
        var wasOn = !!(before && before.pieces && before.pieces[item.family] && before.pieces[item.family][item.piece]);
        if (!wasOn) return false;
        p.setPiece(item.piece, false, item.family);
        var after = getOutfitState();
        var stillOn = !!(after && after.pieces && after.pieces[item.family] && after.pieces[item.family][item.piece]);
        return wasOn && !stillOn;
      });
    } catch (e) {
      console.warn('[Wager] Không cởi được món đồ:', e && e.message ? e.message : e);
      ok = false;
    }
    if (ok) recordRemoved(item);
    return ok;
  }

  function reEquipItem(item) {
    var p = panelApi();
    if (!p || typeof p.setPiece !== 'function' || !item || !item.piece) return false;
    var ok = false;
    try {
      ok = withOutfitBatch(function () {
        var before = getOutfitState();
        var wasOn = !!(before && before.pieces && before.pieces[item.family] && before.pieces[item.family][item.piece]);
        if (wasOn) return false;
        p.setPiece(item.piece, true, item.family);
        var after = getOutfitState();
        var nowOn = !!(after && after.pieces && after.pieces[item.family] && after.pieces[item.family][item.piece]);
        return nowOn;
      });
    } catch (e) {
      console.warn('[Wager] Không mặc lại được món đồ:', e && e.message ? e.message : e);
      ok = false;
    }
    if (ok) recordEquipped(item);
    return ok;
  }

  // ─────────────────────────── Biểu cảm / giọng nói ───────────────────────────

  function ctlApi() {
    return window.sparkleExpressions || null;
  }

  function applyExpression(exprId, opts) {
    opts = opts || {};
    var id = String(exprId == null ? '' : exprId).trim();
    if (!id || id.toLowerCase() === 'neutral') return false;
    var source = opts.source || 'wager';
    var fadeMs = (opts.fadeMs !== undefined && opts.fadeMs !== null) ? opts.fadeMs : 220;
    var ctl = ctlApi();
    var ok = false;
    if (ctl && typeof ctl.setExpression === 'function') {
      try {
        var setOpts = { intensity: 1, fadeMs: fadeMs, holdMs: null, source: source };
        // Dùng API của mmd_controller khi có để huỷ timer reset 6.2s còn sót từ
        // sayLine/triggerPose — tránh timer cũ xoá biểu cảm wager:* giữa lúc giữ.
        var mmdSet = window.sparkleMMD;
        var res = null;
        if (mmdSet && typeof mmdSet.setExpression === 'function' &&
            typeof mmdSet.getExpressionController === 'function' &&
            mmdSet.getExpressionController() === ctl) {
          res = mmdSet.setExpression(id, setOpts);
        }
        if (!res) res = ctl.setExpression(id, setOpts);
        if (res) ok = true;
      } catch (_) {}
    }
    if (!ok) {
      try {
        var mmd = window.sparkleMMD;
        if (mmd && typeof mmd.triggerExpression === 'function' && typeof mmd.isLoaded === 'function' && mmd.isLoaded()) {
          mmd.triggerExpression(id, { holdMs: null, fadeMs: fadeMs, source: source, manual: false });
          ok = true;
        }
      } catch (_) {}
    }
    if (ok && opts.lock !== false) state.lockedExpr = { id: id, source: source };
    return ok;
  }

  function clearLockedExpr() {
    state.lockedExpr = null;
  }

  function clearTimer(id) {
    if (id) { try { clearTimeout(id); } catch (_) {} }
  }

  function later(ms, fn) {
    var id = setTimeout(function () {
      for (var i = 0; i < state.timers.length; i++) {
        if (state.timers[i] === id) { state.timers.splice(i, 1); break; }
      }
      try { fn(); } catch (e) { console.warn('[Wager] timer error:', e && e.message ? e.message : e); }
    }, Math.max(0, Number(ms) || 0));
    state.timers.push(id);
    return id;
  }

  function clearLaterTimers() {
    state.timers.forEach(function (t) { clearTimeout(t); });
    state.timers = [];
  }

  function stopWagerMotionIf(motionId) {
    if (!motionId) return;
    try {
      var mmd = window.sparkleMMD;
      var cur = mmd && typeof mmd.getCurrentMotion === 'function' ? mmd.getCurrentMotion() : null;
      if (cur && cur.id === motionId && typeof mmd.stopMotion === 'function') mmd.stopMotion();
    } catch (_) {}
  }

  // Trả biểu cảm về idle của mini-game đang mở (hoặc neutral nếu đã đóng panel).
  function releaseExpression(gameType, opts) {
    opts = opts || {};
    if (state.proposal || state.celebration || state.resolving || state.accepting) return false;
    clearTimeout(state.releaseTimer);
    state.releaseTimer = 0;
    state.pendingReleaseOnSpeechEnd = false;
    var ctl = ctlApi();
    if (!ctl) { clearLockedExpr(); return false; }
    var src = String(ctl.source || '');
    if (!opts.force && ctl.activeId && !isWagerSource(src)) { clearLockedExpr(); return false; }
    clearLockedExpr();
    var gt = gameType || (state.activeWager && state.activeWager.gameType) || (isGameOpen('guess') ? 'guess' : (isGameOpen('rps') ? 'rps' : ''));
    try {
      if (gt === 'guess' && isGameOpen('guess') && typeof ctl.playGuessMapping === 'function' && (!ctl.isFaceRigReady || ctl.isFaceRigReady())) {
        ctl.playGuessMapping('idle', 'default', { fadeMs: 420, source: 'guess:idle' });
        return true;
      }
      if (gt === 'rps' && isGameOpen('rps') && typeof ctl.playMapping === 'function' && (!ctl.isFaceRigReady || ctl.isFaceRigReady())) {
        ctl.playMapping('idle', 'default', { fadeMs: 420, source: 'rps' });
        return true;
      }
      if (typeof ctl.reset === 'function') {
        ctl.reset({ fadeMs: 320, source: 'wager-end' });
        return true;
      }
    } catch (_) {}
    return false;
  }

  function scheduleReleaseAfterSpeech(gameType, delayMs) {
    state.pendingReleaseOnSpeechEnd = true;
    clearTimeout(state.releaseTimer);
    state.releaseTimer = setTimeout(function () {
      state.releaseTimer = 0;
      if (!state.pendingReleaseOnSpeechEnd) return;
      if (state.proposal || state.activeWager || state.celebration || state.resolving) return;
      var speaking = false;
      try { speaking = !!(window.sparkleApp && typeof window.sparkleApp.isSpeaking === 'function' && window.sparkleApp.isSpeaking()); } catch (_) {}
      if (speaking) return;
      releaseExpression(gameType);
    }, Math.max(120, Number(delayMs) || 380));
  }

  function stripInlineTags(raw) {
    var s = String(raw == null ? '' : raw);
    var tags = [];
    var api = window.SparkleExpressionTags;
    if (api && typeof api.parse === 'function') {
      try {
        var p = api.parse(s);
        s = p.clean;
        tags = p.tags || [];
      } catch (_) {}
    }
    if (s.indexOf('[') !== -1) {
      s = s.replace(/\[\s*exp\s*:\s*([A-Za-z0-9_]+)\s*\]/gi, function (_m, id) {
        if (id) tags.push(id);
        return '';
      });
    }
    s = s.replace(/\[\[\s*WAGER_CHOICE\s*:\s*(double_hearts|re_equip_two)\s*\]\]/gi, '');
    s = s.replace(/\[\s*WAGER_CHOICE\s*:\s*(double_hearts|re_equip_two)\s*\]/gi, '');
    s = s.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([,.!?;:…])/g, '$1').replace(/\s+\n/g, '\n').trim();
    return { clean: s, tags: tags };
  }

  function parseChoiceTag(raw) {
    var m = String(raw == null ? '' : raw).match(/\[\[\s*WAGER_CHOICE\s*:\s*(double_hearts|re_equip_two)\s*\]\]/i) ||
      String(raw == null ? '' : raw).match(/\[\s*WAGER_CHOICE\s*:\s*(double_hearts|re_equip_two)\s*\]/i);
    return m ? String(m[1]).toLowerCase() : '';
  }

  function sayWagerLine(text, speech, opts) {
    opts = opts || {};
    var app = window.sparkleApp;
    try {
      if (app && typeof app.stopSpeech === 'function') app.stopSpeech({ keepQueue: false });
      if (app && typeof app.sayLine === 'function') {
        app.sayLine(text, {
          expression: opts.expression || 'Exp_01_Happy',
          speech: speech || text,
          subtitle: true,
          appendToChat: false
        });
      }
    } catch (e) {
      console.warn('[Wager] Không phát được câu thoại:', e && e.message ? e.message : e);
    }
    // sayLine → triggerPose gắn source 'pose' + hold 6.2s; khẳng định lại biểu cảm
    // của engine ngay sau đó để không bị auto-reset / ghi đè.
    if (opts.expression && opts.source) {
      applyExpression(opts.expression, { fadeMs: opts.fadeMs || 200, source: opts.source });
    }
  }

  function deliverDialogue(kind, text, speech, opts) {
    opts = opts || {};
    opts.kind = kind;
    var startedAt = Date.now();
    state.lastDialogue = {
      kind: kind, status: 'spoken', text: text, speech: speech || text,
      expression: opts.expression || '', source: opts.sourceName || 'local',
      startedAt: startedAt, spokenAt: startedAt, context: opts.ctx || null
    };
    sayWagerLine(text, speech || text, {
      expression: opts.expression,
      source: opts.exprSource,
      fadeMs: opts.fadeMs
    });
    if (opts.onDelivered) { try { opts.onDelivered(); } catch (_) {} }
    emit('sparkle:wager-dialogue', {
      phase: 'spoken', kind: kind, text: text, speech: speech || text,
      expression: opts.expression || '', source: opts.sourceName || 'local',
      context: opts.ctx || null, at: startedAt
    });
    return state.lastDialogue;
  }

  // Phát lời thoại local đã pre-render (không gọi LLM /api/chat trong mini-game).
  // opts.decision = true → trả thêm choice theo heuristic.
  function requestWagerDialogue(kind, ctx, opts) {
    opts = opts || {};
    var seq = ++state.dialogueSeq;
    state.lastDialogue = {
      kind: kind, status: 'pending', text: '', speech: '',
      expression: opts.expression || '', source: 'pending',
      startedAt: Date.now(), spokenAt: 0, context: ctx || null
    };
    emit('sparkle:wager-dialogue', { phase: 'requested', kind: kind, context: ctx || null, at: state.lastDialogue.startedAt });

    var fallback = typeof opts.fallback === 'function' ? opts.fallback : function () { return String(opts.fallbackText || ''); };
    function localDeliver(choice) {
      if (seq !== state.dialogueSeq) return null;
      var text = fallback(choice);
      var d = deliverDialogue(kind, text, text, opts);
      return { choice: choice || opts.heuristicChoice || '', text: text, speech: text, source: 'local', dialogue: d };
    }

    // Thoại mini-game chỉ dùng câu local đã pre-render (không gọi LLM /api/chat).
    if (opts.resolveObject) return Promise.resolve(localDeliver(opts.heuristicChoice));
    localDeliver(opts.heuristicChoice);
    return Promise.resolve(state.lastDialogue);
  }

  // ─────────────────────────── HUD / UI ───────────────────────────

  // Cập nhật lại hit-test xuyên chuột của cửa sổ Win32 khi bảng đề nghị vừa hiện/ẩn
  // (con trỏ có thể đang đứng yên ngay trên nút "Nhận kèo" / "Từ chối").
  function refreshCursorHit() {
    try {
      if (typeof window.__sparkleRefreshIgnore === 'function') window.__sparkleRefreshIgnore();
    } catch (_) {}
  }

  function showProposalUi(p, text) {
    if (!els.proposal) return;
    if (els.proposalAnte) els.proposalAnte.textContent = 'Cọc trước: ' + (p.ante ? p.ante.label : '—');
    if (els.proposalText) els.proposalText.textContent = text || 'Nhân vật đang rủ bạn cược lớn...';
    if (els.proposalTitle) {
      els.proposalTitle.textContent = p.source === 'manual' ? '🔥 Kèo cược lớn' : '🔥 Thêm Cược?';
    }
    els.proposal.classList.remove('hidden', 'wager-proposal-shake');
    if (els.acceptBtn) { els.acceptBtn.disabled = false; els.acceptBtn.textContent = 'Nhận kèo'; }
    if (els.declineBtn) { els.declineBtn.disabled = false; els.declineBtn.textContent = 'Từ chối'; }
    refreshCursorHit();
  }

  function hideProposalUi() {
    if (els.proposal) els.proposal.classList.add('hidden');
    refreshCursorHit();
  }

  function showActiveWagerBadge(wager) {
    if (!els.hudBadge) return;
    if (els.anteLabel) els.anteLabel.textContent = (wager && wager.anteItem && wager.anteItem.label) || '—';
    els.hudBadge.classList.remove('hidden');
  }

  function hideActiveWagerBadge() {
    if (els.hudBadge) els.hudBadge.classList.add('hidden');
    if (els.anteLabel) els.anteLabel.textContent = '—';
  }

  function showX2Float(delta) {
    if (!els.x2Float) return;
    els.x2Float.textContent = 'x2 ❤️';
    els.x2Float.classList.remove('hidden', 'wager-x2-run');
    void els.x2Float.offsetWidth;
    els.x2Float.classList.add('wager-x2-run');
    if (els.heartPill) {
      els.heartPill.classList.remove('wager-x2-pulse');
      void els.heartPill.offsetWidth;
      els.heartPill.classList.add('wager-x2-pulse');
    }
    clearTimeout(state.x2Timer);
    state.x2Timer = setTimeout(function () {
      if (els.x2Float) {
        els.x2Float.classList.add('hidden');
        els.x2Float.classList.remove('wager-x2-run');
      }
      if (els.heartPill) els.heartPill.classList.remove('wager-x2-pulse');
    }, 1900);
  }

  function syncSettingsUi() {
    if (els.enabledInput) els.enabledInput.checked = !!state.enabled;
    if (els.modeSelect) {
      els.modeSelect.disabled = false;
      els.modeSelect.value = state.doubleHeartMode;
    }
    if (els.settingsStatus) {
      var eq = 0;
      try { eq = getEquippedItems(isGameOpen('guess') ? 'guess' : 'rps').length; } catch (_) {}
      var tag = activeWagerSnapshot()
        ? 'Đang có kèo cược lớn'
        : (state.proposal ? 'Đang chờ Nhận kèo / Từ chối' : (state.enabled ? 'Đang bật' : 'Đang tắt (vẫn bấm nút dưới để rủ thủ công)'));
      els.settingsStatus.textContent = tag + ' • ' + eq + ' món có thể làm cọc';
    }
  }

  function setEnabled(on) {
    state.enabled = !!on;
    state.prefStored = true;
    writeKey(KEYS.enabled, state.enabled ? '1' : '0');
    if (!state.enabled) cancelAutoProbe();
    syncSettingsUi();
    emit('sparkle:wager-settings', getSettings());
    return state.enabled;
  }

  function setDoubleHeartMode(mode) {
    state.doubleHeartMode = String(mode) === 'total_x2' ? 'total_x2' : 'round_x2';
    state.prefStored = true;
    writeKey(KEYS.doubleMode, state.doubleHeartMode);
    syncSettingsUi();
    emit('sparkle:wager-settings', getSettings());
    return state.doubleHeartMode;
  }

  function getSettings() {
    return { enabled: !!state.enabled, doubleHeartMode: state.doubleHeartMode };
  }

  // ─────────────────────────── VMD ───────────────────────────

  function vmdConfig() {
    return window.SparkleVmdConfig || null;
  }

  function playVmd(motionId, name, vmdUrl, onDoneFallbackMs) {
    var mmd = window.sparkleMMD;
    var app = window.sparkleApp;
    var is3d = false, loaded = false;
    try { is3d = !!(app && typeof app.getViewMode === 'function' && app.getViewMode() === '3d'); } catch (_) {}
    try { loaded = !!(mmd && typeof mmd.isLoaded === 'function' && mmd.isLoaded()); } catch (_) {}
    if (!(mmd && is3d && loaded && typeof mmd.playAction === 'function' && vmdUrl)) return { played: false, reason: is3d ? '3d_not_loaded' : 'not_3d' };
    try {
      mmd.playAction({ id: motionId, name: name, vmd: vmdUrl, hold: false, loop: false });
      return { played: true };
    } catch (e) {
      console.warn('[Wager] Không phát được VMD:', e && e.message ? e.message : e);
      return { played: false, reason: 'play_error' };
    }
  }

  // ─────────────────────────── Đề nghị cược (Proposal) ───────────────────────────

  function cancelAutoProbe() {
    if (state.autoProbeTimer) { clearTimeout(state.autoProbeTimer); state.autoProbeTimer = 0; }
    state.autoProbeGame = '';
  }

  function activeWagerSnapshot() {
    var w = state.activeWager;
    if (!w || !w.active) return null;
    return {
      active: true,
      id: w.id,
      anteItemId: w.anteItemId,
      anteItem: w.anteItem ? { piece: w.anteItem.piece, family: w.anteItem.family, label: w.anteItem.label } : null,
      gameType: w.gameType,
      startedRoundId: w.startedRoundId || 0,
      roundIds: (w.roundIds || []).slice(),
      createdAt: w.createdAt
    };
  }

  function currentHeartsFor(gameType) {
    return getHearts(gameType || (state.activeWager && state.activeWager.gameType) || 'rps');
  }

  function proposalContext(gameType, ante) {
    return {
      event: 'wager_proposal',
      game: gameType === 'guess' ? 'doan_tay' : 'keo_bua_bao',
      ante_item: ante ? { piece: ante.piece, family: ante.family, label: ante.label } : null,
      ante_label: ante ? ante.label : '',
      equipped_count: getEquippedItems(gameType).length,
      unequipped_count: getUnequippedCount(),
      affection_hearts: getHearts(gameType),
      double_heart_mode: state.doubleHeartMode,
      rules: 'Người chơi nhận kèo → nhân vật cởi sẵn 1 món làm cọc. Nhân vật thắng: +2 ❤️ (hoặc x2 tổng) hoặc mặc lại tối đa 2 món. Người chơi thắng: giữ cọc và nhận thêm 1 món thường.'
    };
  }

  function startProposal(gameType, opts) {
    opts = opts || {};
    if (!isFeatureActive()) return false;
    if (state.proposal || state.activeWager) return false;
    if (!isGameOpen(gameType) || !isGameIdle(gameType)) return false;
    // Nếu đang có VMD ăn mừng / biểu cảm cũ → dọn trước.
    cancelCelebration({ restore: false });
    var items = getEquippedItems(gameType);
    if (!items.length) {
      toast('Không còn món đồ nào để làm cọc cả!');
      return false;
    }
    var ante = pickAntePreview(gameType);
    if (!ante) return false;

    var cfg = vmdConfig();
    var rs = cfg && cfg.raiseStakes ? cfg.raiseStakes : null;
    var seq = ++state.proposalSeq;
    var startedAt = Date.now();
    var p = {
      id: seq, gameType: gameType, source: opts.source || 'auto',
      ante: { piece: ante.piece, family: ante.family, label: ante.label },
      startedAt: startedAt, resolved: false, accepted: false,
      motionId: 'wager_raise_stakes_' + seq,
      vmdPlayed: false, vmdError: '',
      expression: (rs && rs.defaultExpression) || 'Exp_03_Smug',
      challengeExpression: (rs && rs.challengeExpression) || 'Exp_04_WinkL',
      stage: 'smug'
    };
    state.proposal = p;
    state.lastProbeRoundId[gameType] = getRoundId(gameType);
    state.cooldown[gameType] = Math.max(state.cooldown[gameType] || 0, 1);
    cancelAutoProbe();
    showProposalUi(p, 'Cọc trước: ' + p.ante.label + ' — chuẩn bị tinh thần nhé...');
    if (els.acceptBtn) els.acceptBtn.disabled = true;
    if (els.declineBtn) els.declineBtn.disabled = true;

    // 1) VMD raise_stakes.vmd (motion id 'wager_' không khớp /^rps_|^guess_/).
    if (rs && rs.vmdUrl) {
      var res = playVmd(p.motionId, 'Thêm Cược — Rủ cược lớn', rs.vmdUrl, rs.durationMs);
      p.vmdPlayed = !!res.played;
      p.vmdError = res.reason || '';
    } else {
      p.vmdError = 'missing_config';
    }

    // 2) Biểu cảm: Exp_03_Smug → Exp_04_WinkL tại challengeTimestamp (1.73s).
    applyExpression(p.expression, { fadeMs: 220, source: 'wager:proposal-smug' });
    var anteMs = rs && rs.anteTimestamp ? Math.round(Number(rs.anteTimestamp) * 1000) : 930;
    var challengeMs = rs && rs.challengeTimestamp ? Math.round(Number(rs.challengeTimestamp) * 1000) : 1730;
    if (anteMs > 0) {
      later(anteMs, function () {
        if (state.proposal !== p || p.resolved) return;
        if (els.proposal) {
          els.proposal.classList.remove('wager-proposal-ante-pulse');
          void els.proposal.offsetWidth;
          els.proposal.classList.add('wager-proposal-ante-pulse');
        }
      });
    }
    later(challengeMs, function () {
      if (state.proposal !== p || p.resolved) return;
      p.stage = 'challenge';
      p.expression = p.challengeExpression;
      applyExpression(p.challengeExpression, { fadeMs: 220, source: 'wager:proposal-challenge' });
    });

    // 3) Lời khiêu khích LLM/TTS (giải thích cọc trước); enable nút sau khi có câu thoại.
    var ctx = proposalContext(gameType, p.ante);
    var exprAtDelivery = function () { return p.stage === 'challenge' ? p.challengeExpression : p.expression; };
    var exprSrcAtDelivery = function () { return p.stage === 'challenge' ? 'wager:proposal-challenge' : 'wager:proposal-smug'; };
    requestWagerDialogue('proposal', ctx, {
      expression: p.expression,
      exprSource: 'wager:proposal-smug',
      fallback: function () { return pickLine(FALLBACK_LINES.proposal, { ante: p.ante.label }); },
      timeoutMs: 12000,
      onDelivered: function () {
        if (state.proposal !== p || p.resolved) return;
        // Nếu mã quyết định / biểu cảm đến muộn, khẳng định lại theo mốc hiện tại.
        var curExpr = exprAtDelivery();
        applyExpression(curExpr, { fadeMs: 200, source: exprSrcAtDelivery() });
        if (els.acceptBtn) els.acceptBtn.disabled = false;
        if (els.declineBtn) els.declineBtn.disabled = false;
      }
    }).then(function (dlg) {
      if (state.proposal !== p || p.resolved) return;
      if (dlg && dlg.text && els.proposalText) els.proposalText.textContent = dlg.text;
      if (els.acceptBtn) els.acceptBtn.disabled = false;
      if (els.declineBtn) els.declineBtn.disabled = false;
    });

    // Trong trường hợp LLM treo lâu, vẫn mở khóa nút sau 1.2s để người chơi không bị kẹt.
    later(1200, function () {
      if (state.proposal !== p || p.resolved) return;
      if (els.acceptBtn) els.acceptBtn.disabled = false;
      if (els.declineBtn) els.declineBtn.disabled = false;
    });

    emit('sparkle:wager-proposal', {
      phase: 'open', id: p.id, gameType: gameType, source: p.source,
      anteItem: { piece: p.ante.piece, family: p.ante.family, label: p.ante.label },
      anteItemId: p.ante.piece, motionId: p.motionId, vmdPlayed: p.vmdPlayed,
      startedAt: startedAt
    });
    syncSettingsUi();
    return true;
  }

  function getRoundId(gameType) {
    var h = hostApi(gameType);
    try { if (h && typeof h.getState === 'function') return h.getState().roundId | 0; } catch (_) {}
    return 0;
  }

  function forceProposalButtons() {
    if (els.acceptBtn) els.acceptBtn.disabled = false;
    if (els.declineBtn) els.declineBtn.disabled = false;
  }

  function declineProposal(source) {
    var p = state.proposal;
    if (!p || p.resolved) return false;
    p.resolved = true;
    state.proposal = null;
    state.dialogueSeq++;
    state.pendingReleaseOnSpeechEnd = false;
    clearLaterTimers();
    hideProposalUi();
    forceProposalButtons();
    stopWagerMotionIf(p.motionId);
    emit('sparkle:wager-proposal', {
      phase: 'declined', id: p.id, gameType: p.gameType, reason: source || 'user',
      anteItemId: p.ante.piece
    });
    syncSettingsUi();

    var gt = p.gameType;
    var expr = Math.random() < 0.5 ? 'Exp_08_Pout' : 'Exp_14_SmirkDoubt';
    applyExpression(expr, { fadeMs: 220, source: 'wager:decline' });
    var ctx = proposalContext(gt, p.ante);
    ctx.event = 'wager_declined';
    requestWagerDialogue('decline', ctx, {
      expression: expr,
      exprSource: 'wager:decline',
      fallback: function () { return pickLine(FALLBACK_LINES.decline, { ante: p.ante.label }); },
      onDelivered: function () {
        if (state.proposal || state.activeWager || state.resolving) return;
        var ctl = ctlApi();
        if (ctl && isWagerSource(ctl.source)) {
          applyExpression(expr, { fadeMs: 200, source: 'wager:decline' });
        }
      }
    }).then(function (dlg) {
      if (dlg && dlg.status === 'spoken' && dlg.source === 'local') {
        // Câu cục bộ đã nói đồng bộ → hẹn trả về idle sau khi TTS kết thúc.
        scheduleReleaseAfterSpeech(gt, 420);
      } else if (dlg && dlg.status === 'spoken') {
        scheduleReleaseAfterSpeech(gt, 420);
      }
    });
    return true;
  }

  // Huỷ im lặng đề nghị đang mở (vd người chơi bấm chọn nước đi / bắt đầu ván ngay).
  function cancelProposal(source) {
    var p = state.proposal;
    if (!p || p.resolved) return false;
    p.resolved = true;
    state.proposal = null;
    state.dialogueSeq++;
    state.pendingReleaseOnSpeechEnd = false;
    clearLaterTimers();
    cancelAutoProbe();
    hideProposalUi();
    forceProposalButtons();
    stopWagerMotionIf(p.motionId);
    emit('sparkle:wager-proposal', {
      phase: 'cancelled', id: p.id, gameType: p.gameType, reason: source || 'cancelled',
      anteItemId: p.ante.piece
    });
    syncSettingsUi();
    var ctl = ctlApi();
    if (ctl && isWagerSource(ctl.source)) {
      try {
        var app = window.sparkleApp;
        if (app && typeof app.stopSpeech === 'function') app.stopSpeech({ keepQueue: false });
      } catch (_) {}
      releaseExpression(p.gameType, { force: true });
    }
    return true;
  }

  function acceptProposal() {
    var p = state.proposal;
    if (!p || p.resolved || state.accepting) return false;
    p.resolved = true;
    state.accepting = true;
    state.dialogueSeq++;
    state.pendingReleaseOnSpeechEnd = false;
    clearLaterTimers();
    cancelAutoProbe();
    stopWagerMotionIf(p.motionId);
    if (els.acceptBtn) els.acceptBtn.disabled = true;
    if (els.declineBtn) els.declineBtn.disabled = true;

    var gt = p.gameType;
    // Chọn cọc: ưu tiên món ngoài cùng còn đang mặc; nếu món xem trước đã bị đổi
    // thì thử lần lượt các ứng viên khác.
    var candidates = sortAnteCandidates(getEquippedItems(gt));
    var ante = null, unequipped = false;
    for (var i = 0; i < candidates.length; i++) {
      if (unequipItem(candidates[i])) { ante = candidates[i]; unequipped = true; break; }
    }
    if (!unequipped || !ante) {
      p.resolved = true;
      state.proposal = null;
      state.accepting = false;
      hideProposalUi();
      forceProposalButtons();
      toast('Không cởi được món đồ nào để làm cọc!');
      releaseExpression(gt, { force: true });
      emit('sparkle:wager-proposal', { phase: 'failed', id: p.id, gameType: gt, reason: 'unequip_failed' });
      syncSettingsUi();
      return false;
    }

    var wager = {
      active: true, id: ++state.wagerSeq,
      anteItemId: ante.piece,
      anteItem: { piece: ante.piece, family: ante.family, label: ante.label },
      gameType: gt,
      createdAt: Date.now(),
      startedRoundId: 0,
      roundIds: []
    };
    state.activeWager = wager;
    state.proposal = null;
    hideProposalUi();
    forceProposalButtons();
    showActiveWagerBadge(wager);
    syncSettingsUi();

    // Biểu cảm: Exp_07_ShyBlush → Exp_03_Smug kèm câu xác nhận ngắn.
    var shyExpr = 'Exp_07_ShyBlush';
    var smugExpr = 'Exp_03_Smug';
    applyExpression(shyExpr, { fadeMs: 180, source: 'wager:accept-shy' });
    var text = pickLine(FALLBACK_LINES.accept, { ante: ante.label });
    state.dialogueSeq++;
    state.lastDialogue = {
      kind: 'accept', status: 'spoken', text: text, speech: text,
      expression: smugExpr, source: 'local', startedAt: Date.now(), spokenAt: Date.now(),
      context: { event: 'wager_accept', ante_item: wager.anteItem }
    };
    sayWagerLine(text, text, { expression: shyExpr, source: 'wager:accept-shy', fadeMs: 180 });
    emit('sparkle:wager-dialogue', {
      phase: 'spoken', kind: 'accept', text: text, speech: text,
      expression: shyExpr, source: 'local', context: state.lastDialogue.context, at: Date.now()
    });
    later(680, function () {
      if (!state.activeWager || state.activeWager.id !== wager.id) return;
      // Chỉ đổi sang Smug nếu mini-game chưa tự đặt biểu cảm riêng (vd Đoán Tay vào ván ngay).
      var ctl = ctlApi();
      var src = ctl ? String(ctl.source || '') : '';
      if (src && !/^wager:accept/.test(src)) return;
      applyExpression(smugExpr, { fadeMs: 220, source: 'wager:accept-smug' });
    });

    state.accepting = false;
    emit('sparkle:wager-proposal', {
      phase: 'accepted', id: p.id, gameType: gt, source: p.source,
      anteItemId: wager.anteItemId, anteItem: wager.anteItem
    });
    emit('sparkle:wager-active', {
      active: true, wager: activeWagerSnapshot(), anteItem: wager.anteItem, reason: 'accepted'
    });

    // Bắt đầu ván cược ngay: Đoán Tay tự vào ván; RPS mở khóa nút để người chơi chọn nước đi.
    try {
      if (gt === 'guess') {
        var gh = window.sparkleGuessHand;
        if (gh && typeof gh.startRound === 'function') gh.startRound({ fromWager: true });
      } else {
        var rps = window.sparkleRPS;
        if (rps && typeof rps.beginWageredRound === 'function') rps.beginWageredRound();
      }
    } catch (e) {
      console.warn('[Wager] Không bắt đầu được ván cược:', e && e.message ? e.message : e);
    }
    return true;
  }

  // ─────────────────────────── Vòng cược / kết toán ───────────────────────────

  function onRoundStart(gameType, info) {
    info = info || {};
    cancelAutoProbe();
    if (state.proposal) {
      // Đang có đề nghị mà ván bắt đầu (trường hợp bất thường) → huỷ im lặng.
      var p = state.proposal;
      p.resolved = true;
      state.proposal = null;
      state.dialogueSeq++;
      clearLaterTimers();
      hideProposalUi();
      stopWagerMotionIf(p.motionId);
      emit('sparkle:wager-proposal', { phase: 'cancelled', id: p.id, gameType: p.gameType, reason: 'round_start' });
    }
    if (state.celebration) cancelCelebration({ restore: true, gameType: gameType });
    state.pendingReleaseOnSpeechEnd = false;
    clearTimeout(state.releaseTimer);
    state.releaseTimer = 0;
    // Ván mới bắt đầu → nhả biểu cảm cược cũ (accept / decline) để mini-game tự dẫn dắt.
    try {
      var ctl0 = ctlApi();
      if (ctl0 && isWagerSource(ctl0.source)) {
        clearLockedExpr();
        releaseExpression(gameType);
      }
    } catch (_) {}
    var w = state.activeWager;
    if (w && w.active && w.gameType === gameType) {
      w.startedRoundId = info.roundId || 0;
      if (info.roundId && w.roundIds.indexOf(info.roundId) === -1) w.roundIds.push(info.roundId);
      emit('sparkle:wager-round', {
        phase: 'start', gameType: gameType, roundId: info.roundId || 0,
        anteItemId: w.anteItemId, anteItem: w.anteItem, wagerId: w.id
      });
      return activeWagerSnapshot();
    }
    return null;
  }

  function onRoundRevealed(gameType, detail, hostBridge) {
    detail = detail || {};
    var w = state.activeWager;
    var isWagerRound = !!(w && w.active && w.gameType === gameType && w.startedRoundId === detail.roundId);
    if (!isWagerRound) return { mode: 'normal' };

    var outcome = detail.outcome;

    // RPS Hòa: giữ nguyên kèo cược, chơi tiếp ván nữa.
    if (outcome === 'draw') {
      emit('sparkle:wager-round', {
        phase: 'draw', gameType: gameType, roundId: detail.roundId, wagerId: w.id,
        anteItemId: w.anteItemId
      });
      return { mode: 'wager_draw', keepWager: true };
    }

    if (outcome === 'player_lose') {
      // CASE A — nhân vật thắng kèo.
      state.resolving = true;
      state.pendingReleaseOnSpeechEnd = false;
      clearTimeout(state.releaseTimer);
      state.releaseTimer = 0;
      // Trì hoãn 1 nhịp ngắn để host kịp hiện badge kết quả + phát sự kiện 'revealed'
      // trước khi báo 'resolving' / trao thưởng / phát thoại / bật VMD ăn mừng.
      var done = new Promise(function (resolveDone) {
        setTimeout(function () {
          if (!state.activeWager || state.activeWager.id !== w.id) {
            state.resolving = false;
            resolveDone({ mode: 'wager_aborted' });
            return;
          }
          // Lúc này badge kết quả đã hiện → mới phát 'resolving' và bắt đầu phản ứng.
          var preExpr = Math.random() < 0.5 ? 'Exp_05_WinkTease' : 'Exp_02_BigLaugh';
          applyExpression(preExpr, { fadeMs: 200, source: 'wager:resolve-win' });
          emit('sparkle:wager-round', {
            phase: 'resolving', gameType: gameType, roundId: detail.roundId, wagerId: w.id,
            winner: 'character', anteItemId: w.anteItemId
          });
          var inner;
          try {
            inner = resolveCharacterWinWager(gameType, detail, w);
          } catch (err) {
            state.resolving = false;
            console.warn('[Wager] Lỗi kết toán kèo:', err && err.message ? err.message : err);
            cleanupActiveWager(gameType, 'error');
            releaseExpression(gameType, { force: true });
            resolveDone({ mode: 'wager_character_win', reward: '', error: true });
            return;
          }
          Promise.resolve(inner).then(function (res) {
            state.resolving = false;
            resolveDone(res);
          }, function (err) {
            state.resolving = false;
            console.warn('[Wager] Lỗi kết toán kèo:', err && err.message ? err.message : err);
            cleanupActiveWager(gameType, 'error');
            releaseExpression(gameType, { force: true });
            resolveDone({ mode: 'wager_character_win', reward: '', error: true });
          });
        }, 220);
      });
      return { mode: 'wager_character_win', done: done, wagerId: w.id };
    }

    // outcome === 'player_win' → CASE B: người chơi thắng kèo, giữ cọc + thưởng thường.
    cancelCelebration({ restore: false });
    cleanupActiveWager(gameType, 'player_win');
    state.resolving = false;
    applyExpression('Exp_11_Shock', { fadeMs: 200, source: 'wager:player-win-shock' });
    var laterExpr = Math.random() < 0.5 ? 'Exp_12_Worried' : 'Exp_08_Pout';
    var wagerId = w.id;
    state.lastWagerResolution = {
      wagerId: wagerId, gameType: gameType, roundId: detail.roundId, winner: 'player', reward: 'ante_stays',
      anteItem: w.anteItem, heartsDelta: 0, laterExpr: laterExpr, at: Date.now()
    };
    later(900, function () {
      if (state.resolving || state.activeWager) return;
      if (state.lastWagerResolution && state.lastWagerResolution.wagerId !== wagerId) return;
      var ctl = ctlApi();
      if (ctl && /^wager:player-win/.test(String(ctl.source || ''))) {
        applyExpression(laterExpr, { fadeMs: 220, source: 'wager:player-win-worried' });
      } else if (state.lockedExpr && /^wager:player-win/.test(String(state.lockedExpr.source || ''))) {
        applyExpression(laterExpr, { fadeMs: 220, source: 'wager:player-win-worried' });
      }
    });
    state.lastWagerResolution.wagerId = wagerId;
    emit('sparkle:wager-round', {
      phase: 'player_win', gameType: gameType, roundId: detail.roundId, wagerId: wagerId,
      anteItemId: w.anteItemId, anteItem: w.anteItem
    });
    return { mode: 'wager_player_win', laterExpr: laterExpr };
  }

  function pickHeuristicReward(wager) {
    var candidates = getReEquipCandidates(wager ? wager.gameType : 'rps');
    var unequipped = candidates.length;
    // "sensitive/inner layers missing" → ưu tiên re_equip_two hơn.
    var missingInner = false;
    for (var i = 0; i < candidates.length; i++) {
      if (candidates[i].inner) { missingInner = true; break; }
    }
    var pReEquip = (unequipped >= 2 || missingInner) ? 0.70 : 0.35;
    if (!candidates.length) return 'double_hearts';
    return (Math.random() < pReEquip) ? 're_equip_two' : 'double_hearts';
  }

  function selectReEquipItems(candidates) {
    var picked = [];
    for (var i = 0; i < candidates.length && picked.length < 2; i++) {
      var c = candidates[i];
      var conflict = false;
      for (var j = 0; j < picked.length; j++) {
        if (sameExclusiveGroup(c.piece, picked[j].piece)) { conflict = true; break; }
      }
      if (conflict) continue;
      picked.push(c);
    }
    return picked;
  }

  function resolveCharacterWinWager(gameType, detail, wager) {
    var heartsBefore = getHearts(gameType);
    var mode = state.doubleHeartMode === 'total_x2' ? 'total_x2' : 'round_x2';
    var doubleDelta = mode === 'total_x2' ? Math.max(2, heartsBefore) : 2;
    var candidates = getReEquipCandidates(gameType).slice(0, 2).map(function (x) {
      return { piece: x.piece, family: x.family, label: x.label };
    });
    if (!candidates.length) candidates = [];
    var heuristic = pickHeuristicReward(wager);
    var ctx = {
      event: 'wager_character_win',
      game: gameType === 'guess' ? 'doan_tay' : 'keo_bua_bao',
      ante_item: wager.anteItem,
      hearts_before: heartsBefore,
      double_heart_mode: mode,
      double_hearts_delta: doubleDelta,
      hearts_after_double: heartsBefore + doubleDelta,
      unequipped_count: getUnequippedCount(),
      re_equip_candidates: candidates,
      heuristic_choice: heuristic,
      is_bluffing: gameType === 'guess' ? !!detail.isBluffing : false,
      turn: detail.playerMove || '',
      character_move: detail.charMove || ''
    };

    var finishWith = function (choice, llmText, llmSpeech, sourceName) {
      var requested = choice;
      if (choice !== 're_equip_two' || !candidates.length) choice = 'double_hearts';
      // Nếu LLM chọn re_equip_two nhưng bị ép sang double_hearts (hết món), bỏ lời
      // thoại LLM để không nói sai phần thưởng.
      if (requested !== choice) { llmText = ''; llmSpeech = ''; sourceName = 'local'; }
      return finishCharacterWinWager(gameType, detail, wager, choice, {
        heartsBefore: heartsBefore, mode: mode, doubleDelta: doubleDelta,
        llmText: llmText, llmSpeech: llmSpeech, sourceName: sourceName || 'local'
      });
    };

    var fallbackLine = function (choice) {
      if (choice === 're_equip_two' && candidates.length) {
        if (candidates.length >= 2) {
          return pickLine(FALLBACK_LINES.char_win_reequip_two, { item1: candidates[0].label, item2: candidates[1].label });
        }
        return pickLine(FALLBACK_LINES.char_win_reequip_one, { item1: candidates[0].label });
      }
      return pickLine(FALLBACK_LINES.char_win_double, { delta: doubleDelta, hearts: heartsBefore + doubleDelta });
    };

    // Thoại mini-game chỉ dùng câu local đã pre-render (không gọi LLM /api/chat).
    // Phần thưởng chọn theo heuristic và câu thoại lấy từ FALLBACK_LINES (prebuilt).
    return Promise.resolve(finishWith(heuristic, '', '', 'local'));
  }

  // Quyết định phần thưởng có cấu trúc: gọi LLM (nếu có) và chỉ phát câu thoại sau
  // khi phần thưởng đã được áp dụng. Trả { choice, text, speech, source }.
  function requestRewardDecision(kind, ctx, opts) {
    opts = opts || {};
    var seq = ++state.dialogueSeq;
    state.lastDialogue = {
      kind: kind, status: 'pending', text: '', speech: '',
      expression: opts.expression || '', source: 'pending',
      startedAt: Date.now(), spokenAt: 0, context: ctx || null
    };
    emit('sparkle:wager-dialogue', { phase: 'requested', kind: kind, context: ctx || null, at: state.lastDialogue.startedAt });
    var fallback = opts.fallback || function () { return ''; };
    function local() {
      return { choice: opts.heuristicChoice || '', text: fallback(opts.heuristicChoice), speech: fallback(opts.heuristicChoice), source: 'local' };
    }
    // Thoại mini-game chỉ dùng câu local đã pre-render (không gọi LLM /api/chat).
    return Promise.resolve(local());
  }

  function finishCharacterWinWager(gameType, detail, wager, choice, info) {
    info = info || {};
    // Nếu kèo đã bị dọn (đóng panel / rời mini-game giữa lúc chờ LLM) → huỷ kết toán,
    // không cộng tim / mặc lại đồ / phát thoại nữa.
    if (!wager || !state.activeWager || state.activeWager.id !== wager.id) {
      state.resolving = false;
      return { mode: 'wager_aborted' };
    }
    var heartsBefore = info.heartsBefore != null ? info.heartsBefore : getHearts(gameType);
    var mode = info.mode || state.doubleHeartMode || 'round_x2';
    var requested= choice;
    var reward = choice;
    var applied = { reward: '', heartsDelta: 0, heartsBefore: heartsBefore, heartsAfter: heartsBefore, items: [], compensation: 0 };
    var candidates = getReEquipCandidates(gameType).slice(0, 2);

    if (reward === 're_equip_two') {
      if (!candidates.length) {
        reward = 'double_hearts';
      } else {
        var picked = selectReEquipItems(candidates);
        var doneItems = [];
        for (var i = 0; i < picked.length; i++) {
          if (reEquipItem(picked[i])) doneItems.push({ piece: picked[i].piece, family: picked[i].family, label: picked[i].label });
        }
        // Kiểm tra lại trạng thái cuối (nhóm loại trừ lẫn nhau có thể tắt món trước).
        doneItems = doneItems.filter(function (it) {
          var st = getOutfitState();
          return !!(st && st.pieces && st.pieces[it.family] && st.pieces[it.family][it.piece] === true);
        });
        if (!doneItems.length) {
          reward = 'double_hearts';
        } else {
          applied.reward = 're_equip_two';
          applied.items = doneItems;
          if (doneItems.length === 1) {
            applied.compensation = 1;
            addHearts(gameType, 1);
            applied.heartsDelta = 1;
          }
          applied.heartsAfter = heartsBefore + applied.heartsDelta;
        }
      }
    }

    if (reward === 'double_hearts') {
      var delta = mode === 'total_x2' ? Math.max(2, heartsBefore) : 2;
      var appliedDelta = addHearts(gameType, delta);
      if (!appliedDelta && delta) appliedDelta = delta;
      applied.reward = 'double_hearts';
      applied.heartsDelta = appliedDelta;
      applied.heartsAfter = heartsBefore + appliedDelta;
    }

    // Phần thưởng thực tế khác lựa chọn ban đầu (vd re_equip_two thất bại → double_hearts)
    // → bỏ lời thoại LLM để không thông báo sai.
    if (requested !== applied.reward) { info.llmText = ''; info.llmSpeech = ''; }

    // Dọn kèo đang hoạt động + HUD badge.
    var wagerId = wager ? wager.id : 0;
    cleanupActiveWager(gameType, 'character_win');
    state.resolving = false;
    state.lastWagerResolution = {
      wagerId: wagerId, gameType: gameType, roundId: detail.roundId, winner: 'character',
      reward: applied.reward, heartsDelta: applied.heartsDelta, heartsBefore: heartsBefore,
      heartsAfter: applied.heartsAfter, items: applied.items.slice(), compensation: applied.compensation,
      at: Date.now()
    };
    if (applied.reward === 'double_hearts') {
      showX2Float(applied.heartsDelta);
    }

    // Biểu cảm + câu thông báo theo nhánh thưởng.
    var expr, fallbackText;
    if (applied.reward === 'double_hearts') {
      expr = (mode === 'total_x2' || Math.random() < 0.5) ? 'Exp_16_KissPucker' : 'Exp_02_BigLaugh';
      fallbackText = pickLine(FALLBACK_LINES.char_win_double, { delta: applied.heartsDelta, hearts: applied.heartsAfter });
    } else if (applied.items.length >= 2) {
      expr = Math.random() < 0.5 ? 'Exp_03_Smug' : 'Exp_05_WinkTease';
      fallbackText = pickLine(FALLBACK_LINES.char_win_reequip_two, { item1: applied.items[0].label, item2: applied.items[1].label });
    } else {
      expr = Math.random() < 0.5 ? 'Exp_03_Smug' : 'Exp_05_WinkTease';
      fallbackText = pickLine(FALLBACK_LINES.char_win_reequip_one, { item1: applied.items[0] ? applied.items[0].label : 'món đồ' });
    }
    var exprSource = applied.reward === 're_equip_two' ? 'wager:resolve-reequip' : 'wager:resolve-double-hearts';
    var text = info.llmText || fallbackText;
    var speech = info.llmSpeech || text;
    var sourceName = info.llmText ? (info.sourceName || 'llm') : 'local';
    applyExpression(expr, { fadeMs: 200, source: exprSource });
    state.lastDialogue = {
      kind: 'character_win_wager', status: 'spoken', text: text, speech: speech,
      expression: expr, source: sourceName, startedAt: Date.now(), spokenAt: Date.now(),
      context: { event: 'wager_character_win', reward: applied.reward, ante_item: wager ? wager.anteItem : null }
    };
    sayWagerLine(text, speech, { expression: expr, source: exprSource, fadeMs: 200 });
    emit('sparkle:wager-dialogue', {
      phase: 'spoken', kind: 'character_win_wager', text: text, speech: speech,
      expression: expr, source: sourceName, context: state.lastDialogue.context, at: Date.now()
    });

    // VMD ăn mừng sau khi đã áp dụng thưởng + phát câu thông báo.
    var celebration = chooseCelebration('wager', {
      reward: applied.reward, reEquippedCount: applied.items.length,
      heartsAfter: applied.heartsAfter, isBluffing: !!detail.isBluffing
    });
    startCelebration(gameType, celebration, { source: 'wager', reward: applied.reward });

    emit('sparkle:wager-round', {
      phase: 'resolved', gameType: gameType, roundId: detail.roundId, wagerId: wagerId,
      winner: 'character', reward: applied.reward, heartsDelta: applied.heartsDelta,
      heartsBefore: heartsBefore, heartsAfter: applied.heartsAfter,
      items: applied.items.map(function (x) { return { piece: x.piece, family: x.family, label: x.label }; }),
      compensation: applied.compensation, celebration: celebration.name,
      at: Date.now()
    });
    return { mode: 'wager_character_win', reward: applied.reward, heartsDelta: applied.heartsDelta, items: applied.items.slice(), source: sourceName };
  }

  // Gọi khi người chơi thắng kèo (CASE B) — sau khi đã mở picker thường (nếu có món).
  function onWagerPlayerWinDialogue(gameType, info) {
    info = info || {};
    var remaining = Array.isArray(info.remainingItems) ? info.remainingItems : [];
    var ctx = {
      event: 'wager_player_win',
      game: gameType === 'guess' ? 'doan_tay' : 'keo_bua_bao',
      remaining_count: remaining.length,
      remaining_items: remaining.slice(0, 6).map(function (x) { return { piece: x.piece, family: x.family, label: x.label }; }),
      panel_closed: !!info.panelClosed
    };
    var fallback = function () {
      return remaining.length ? pickLine(FALLBACK_LINES.player_win_items) : pickLine(FALLBACK_LINES.player_win_no_items);
    };
    // Biểu cảm hiện tại: Shock → (nếu đã qua 0.9s) Worried/Pout.
    var curWorry = state.lastWagerResolution && state.lastWagerResolution.laterExpr ? state.lastWagerResolution.laterExpr : (Math.random() < 0.5 ? 'Exp_12_Worried' : 'Exp_08_Pout');
    var startAt = Date.now();
    var seq = state.dialogueSeq;
    var spoken = false;
    function speak(text, speech, sourceName) {
      if (spoken || seq !== state.dialogueSeq) return;
      spoken = true;
      var elapsed = Date.now() - startAt;
      var useWorry = elapsed >= 850;
      var expr = useWorry ? curWorry : 'Exp_11_Shock';
      var exprSrc = useWorry ? 'wager:player-win-worried' : 'wager:player-win-shock';
      state.lastDialogue = {
        kind: 'player_win_wager', status: 'spoken', text: text, speech: speech || text,
        expression: expr, source: sourceName || 'local', startedAt: startAt, spokenAt: Date.now(),
        context: ctx
      };
      applyExpression(expr, { fadeMs: 180, source: exprSrc });
      sayWagerLine(text, speech || text, { expression: expr, source: exprSrc, fadeMs: 180 });
      emit('sparkle:wager-dialogue', {
        phase: 'spoken', kind: 'player_win_wager', text: text, speech: speech || text,
        expression: expr, source: sourceName || 'local', context: ctx, at: Date.now()
      });
      later(900 - elapsed > 0 ? 900 - elapsed : 0, function () {
        if (state.activeWager || state.proposal || state.celebration || state.resolving) return;
        var ctl = ctlApi();
        if (ctl && /^wager:player-win/.test(String(ctl.source || ''))) {
          applyExpression(curWorry, { fadeMs: 220, source: 'wager:player-win-worried' });
        }
      });
      // Khi bảng chọn thưởng đang mở (người chơi thắng kèo, còn món để chọn): giữ
      // biểu cảm bối rối Shock → Worried/Pout tới khi người chơi chọn/bỏ qua (host
      // sẽ gọi onHostOutcomeDialogue để nhả lock) thay vì trả idle quá sớm.
      var waitingPicker = !!(remaining && remaining.length && !info.panelClosed);
      if (!waitingPicker) scheduleReleaseAfterSpeech(gameType, 520);
    }
    state.resolving = true;
    var doneResolve = function () { state.resolving = false; };
    // Thoại mini-game chỉ dùng câu local đã pre-render (không gọi LLM /api/chat).
    speak(fallback(), fallback(), 'local');
    doneResolve();
    return Promise.resolve(state.lastDialogue);
  }

  function cleanupActiveWager(gameType, reason) {
    var w = state.activeWager;
    state.activeWager = null;
    hideActiveWagerBadge();
    state.pendingReleaseOnSpeechEnd = false;
    syncSettingsUi();
    if (w) {
      emit('sparkle:wager-active', {
        active: false, reason: reason || 'cleanup', wager: activeWagerSnapshot(),
        anteItemId: w.anteItemId, anteItem: w.anteItem, gameType: w.gameType,
        resolution: state.lastWagerResolution
      });
    }
  }

  // ─────────────────────────── VMD ăn mừng ───────────────────────────

  function chooseCelebration(kind, info) {
    var heartsAfter = info && info.heartsAfter != null ? info.heartsAfter : 0;
    var r = Math.random();
    // Ưu tiên blowKiss khi tim >= 5 (40%).
    if (heartsAfter >= 5 && r < 0.40) {
      return { name: 'blowKiss', cfgName: 'blowKiss' };
    }
    if (kind === 'wager') {
      if (info && info.reward === 're_equip_two' && info.reEquippedCount >= 2) return { name: 'smugTease', cfgName: 'smugTease' };
      return { name: 'fistPump', cfgName: 'fistPump' };
    }
    // Normal win: ưu tiên smugTease khi bluff thành công ở Đoán Tay.
    var preferSmug = !!(info && info.isBluffing);
    var smugChance = preferSmug ? 0.80 : 0.50;
    if (Math.random() < smugChance) return { name: 'smugTease', cfgName: 'smugTease' };
    return { name: 'doublePeace', cfgName: 'doublePeace' };
  }

  function celebrationExpression(c, elapsedMs) {
    if (c.name === 'blowKiss') {
      if (elapsedMs < 700) return 'Exp_01_Happy';
      if (elapsedMs < 1600) return c.cfg.kissExpression || 'Exp_16_KissPucker';
      return c.cfg.winkExpression || 'Exp_04_WinkL';
    }
    if (c.name === 'smugTease') return Math.random() < 0.5 ? 'Exp_05_WinkTease' : 'Exp_03_Smug';
    if (c.name === 'fistPump') return 'Exp_02_BigLaugh';
    return 'Exp_01_Happy';
  }

  function cancelCelebration(opts) {
    opts = opts || {};
    var c = state.celebration;
    if (!c) return false;
    state.celebration = null;
    c.timers.forEach(function (t) { clearTimeout(t); });
    c.timers = [];
    if (c.motionId) stopWagerMotionIf(c.motionId);
    if (state.lockedExpr && /^celebrate/.test(String(state.lockedExpr.source || ''))) clearLockedExpr();
    if (opts.restore) {
      var gt = opts.gameType || c.gameType;
      releaseExpression(gt, { force: false });
    }
    emit('sparkle:celebrate', { phase: 'cancelled', name: c.name, motionId: c.motionId, reason: opts.reason || 'cancel' });
    return true;
  }

  // Với Đoán Tay: chờ VMD lật tay kết thúc (round.revealDone) rồi mới phát VMD ăn mừng
  // để không cắt ngang màn lật tay.
  function canCelebrateNow(gameType) {
    if (gameType !== 'guess') return true;
    try {
      var h = window.sparkleGuessHand;
      var st = h && typeof h.getState === 'function' ? h.getState() : null;
      var r = st && st.round;
      if (!r || r.finished) return true;
      return !!r.revealDone;
    } catch (_) { return true; }
  }

  function startCelebration(gameType, choice, info) {
    if (!isFeatureActive()) return null;
    if (!choice) return null;
    cancelCelebration({ restore: false });
    var cfgRoot = vmdConfig();
    var cCfg = cfgRoot && typeof cfgRoot.getCelebration === 'function' ? cfgRoot.getCelebration(choice.cfgName || choice.name) : null;
    if (!cCfg && cfgRoot && cfgRoot.celebrations) cCfg = cfgRoot.celebrations[choice.cfgName || choice.name] || cfgRoot.celebrations.doublePeace;
    if (!cCfg) return null;
    var seq = ++state.celebrationSeq;
    var name = choice.name || choice.cfgName || 'doublePeace';
    var motionId = cfgRoot && typeof cfgRoot.celebrationMotionId === 'function'
      ? cfgRoot.celebrationMotionId(choice.cfgName || name, seq)
      : ('celebrate_' + (choice.cfgName || name) + '_' + seq);
    var c = {
      seq: seq, name: name, gameType: gameType, motionId: motionId,
      cfg: cCfg, startedAt: Date.now(), timers: [], expression: '', source: 'celebrate:' + name,
      vmdStarted: false, waitingReveal: false
    };
    state.celebration = c;
    var durMs = Number(cCfg.durationMs) || 3000;

    // Biểu cảm ban đầu (blowKiss: 0–0.7s Happy → 0.7–1.6s KissPucker → 1.6s+ WinkL).
    c.expression = celebrationExpression(c, 0);
    applyExpression(c.expression, { fadeMs: 200, source: c.source });

    var beginVmd = function () {
      if (state.celebration !== c || c.vmdStarted) return;
      c.vmdStarted = true;
      c.waitingReveal = false;
      // VMD ăn mừng (motion id 'celebrate_' không khớp /^rps_|^guess_/).
      var res = playVmd(motionId, 'Ăn mừng — ' + name, cCfg.vmdUrl, cCfg.durationMs);
      c.vmdPlayed = !!res.played;
      c.vmdError = res.reason || '';

      var switchExpr = function (ms, exprId, label) {
        var t = setTimeout(function () {
          if (state.celebration !== c) return;
          c.expression = exprId;
          c.exprLabel = label || '';
          applyExpression(exprId, { fadeMs: 180, source: c.source });
        }, Math.max(0, ms));
        c.timers.push(t);
      };
      if (name === 'blowKiss') {
        switchExpr(Number(cCfg.kissStartMs) || 700, cCfg.kissExpression || 'Exp_16_KissPucker', 'kiss');
        switchExpr(Number(cCfg.winkAtMs) || 1600, cCfg.winkExpression || 'Exp_04_WinkL', 'wink');
      }

      var endTimer = setTimeout(function () {
        if (state.celebration !== c) return;
        c.timers = [];
        state.celebration = null;
        if (state.lockedExpr && /^celebrate/.test(String(state.lockedExpr.source || ''))) clearLockedExpr();
        emit('sparkle:celebrate', {
          phase: 'finished', name: name, motionId: motionId, gameType: gameType, at: Date.now()
        });
        if (!state.proposal && !state.activeWager && !state.resolving && !state.accepting) {
          releaseExpression(gameType);
        }
      }, durMs);
      c.timers.push(endTimer);

      emit('sparkle:celebrate', {
        phase: 'started', name: name, motionId: motionId, gameType: gameType,
        expression: c.expression, vmdPlayed: c.vmdPlayed, vmdError: c.vmdError || '',
        source: (info && info.source) || 'normal', startedAt: c.startedAt, durationMs: durMs
      });
    };

    if (canCelebrateNow(gameType)) {
      beginVmd();
    } else {
      c.waitingReveal = true;
      var waitStart = Date.now();
      var poll = function () {
        if (state.celebration !== c) return;
        if (canCelebrateNow(gameType) || (Date.now() - waitStart) > 3500) { beginVmd(); return; }
        var t = setTimeout(poll, 100);
        c.timers.push(t);
      };
      var t0 = setTimeout(poll, 100);
      c.timers.push(t0);
      emit('sparkle:celebrate', {
        phase: 'queued', name: name, motionId: motionId, gameType: gameType,
        expression: c.expression, waitingReveal: true, source: (info && info.source) || 'normal',
        startedAt: c.startedAt, durationMs: durMs
      });
    }
    return c;
  }

  // Gọi sau khi mini-game đã phát lời thoại/thắng bình thường (nhân vật thắng, không cược).
  function onNormalCharacterWin(gameType, info) {
    if (!isFeatureActive()) return null;
    info = info || {};
    if (state.activeWager || state.proposal || state.resolving) return null;
    var heartsAfter = info.heartsAfter != null ? info.heartsAfter : getHearts(gameType);
    var choice = chooseCelebration('normal', { heartsAfter: heartsAfter, isBluffing: !!info.isBluffing });
    return startCelebration(gameType, choice, { source: 'normal' });
  }

  // Host sắp phát 1 lời thoại outcome mới (vd reward_picked sau khi thắng kèo):
  // nhả lock biểu cảm của engine để câu mới không bị ghi đè.
  function onHostOutcomeDialogue(gameType, kind) {
    if (kind === 'reward_picked' || kind === 'reward_skipped' || kind === 'player_win_pick' || kind === 'player_win_no_items' || kind === 'player_win_closed' || kind === 'draw') {
      state.pendingReleaseOnSpeechEnd = false;
      clearTimeout(state.releaseTimer);
      state.releaseTimer = 0;
      if (state.lockedExpr) {
        var src = String(state.lockedExpr.source || '');
        if (/^wager:player-win/.test(src) || /^wager:resolve/.test(src)) clearLockedExpr();
      }
      if (state.celebration && state.celebration.source && state.celebration.source !== 'normal') {
        // Không cắt VMD ăn mừng của ván trước nếu ván mới chưa bắt đầu; chỉ nhả biểu cảm.
      }
      // Câu thoại chủ động của host sẽ tự đặt biểu cảm; ngừng re-assert của engine.
      if (state.lockedExpr && /^wager:player-win/.test(String(state.lockedExpr.source || ''))) clearLockedExpr();
    }
  }

  // ─────────────────────────── Vòng đời ván / panel ───────────────────────────

  function onRoundFinished(gameType, detail) {
    detail = detail || {};
    var outcome = String(detail.outcome || '');
    var prevLossStreak = state.lossStreak[gameType] | 0;
    if (outcome === 'player_lose') {
      state.lossStreak[gameType] = prevLossStreak + 1;
    } else {
      state.lossStreak[gameType] = 0;
    }
    state.lastOutcome[gameType] = outcome;
    state.lastOutcomeRoundId[gameType] = detail.roundId || 0;
    if (state.cooldown[gameType] > 0) state.cooldown[gameType] = Math.max(0, state.cooldown[gameType] - 1);

    var w = state.activeWager;
    if (w && w.active && w.gameType === gameType && w.startedRoundId === detail.roundId) {
      if (outcome === 'draw' && gameType === 'rps') {
        // Hòa: giữ kèo, chờ người chơi chọn nước đi ván kế tiếp.
        w.startedRoundId = 0;
        emit('sparkle:wager-round', {
          phase: 'draw-keep', gameType: gameType, roundId: detail.roundId, wagerId: w.id, anteItemId: w.anteItemId
        });
        syncSettingsUi();
        return;
      }
    }
    syncSettingsUi();
    // Nếu VMD ăn mừng còn đang phát, lùi lịch rủ kèo tới sau khi ăn mừng xong.
    var remain = 0;
    try {
      var cel = state.celebration;
      if (cel && typeof cel.startedAt === 'number' && cel.cfg) {
        remain = Math.max(0, (Number(cel.cfg.durationMs) || 3000) - (Date.now() - cel.startedAt));
      }
    } catch (_) {}
    scheduleAutoProbe(gameType, 900 + remain);
  }

  function autoProbeChance(gameType) {
    var w = state.activeWager;
    if (w && w.active) return 0;
    var unequipped = getUnequippedCount();
    var lossStreak = state.lossStreak[gameType] | 0;
    var last = state.lastOutcome[gameType] || '';
    if (unequipped >= 2 || lossStreak >= 2) return 0.55;
    if (last === 'player_lose') return 0.30;
    return 0;
  }

  function scheduleAutoProbe(gameType, delayMs) {
    cancelAutoProbe();
    if (!isFeatureActive() || !state.enabled) return false;
    if (state.proposal || state.activeWager || state.resolving || state.accepting) return false;
    if ((state.cooldown[gameType] | 0) > 0) return false;
    if (!isGameOpen(gameType) || !isGameIdle(gameType)) return false;
    if (!getEquippedItems(gameType).length) return false;
    var p = autoProbeChance(gameType);
    if (!(p > 0)) return false;
    var roll = Math.random();
    if (!(roll < p)) {
      emit('sparkle:wager-probe', { phase: 'skipped', gameType: gameType, chance: p, roll: roll });
      return false;
    }
    var roundAt = getRoundId(gameType);
    state.autoProbeGame = gameType;
    emit('sparkle:wager-probe', { phase: 'scheduled', gameType: gameType, chance: p, roll: roll, delayMs: delayMs || 900 });
    var fire = function (delay) {
      state.autoProbeTimer = setTimeout(function () {
        state.autoProbeTimer = 0;
        var g = state.autoProbeGame;
        if (g !== gameType) { state.autoProbeGame = ''; return; }
        if (!isFeatureActive() || !state.enabled) { state.autoProbeGame = ''; return; }
        if (state.proposal || state.activeWager || state.resolving || state.accepting) { state.autoProbeGame = ''; return; }
        if ((state.cooldown[gameType] | 0) > 0) { state.autoProbeGame = ''; return; }
        if (!isGameIdle(gameType)) { state.autoProbeGame = ''; return; }
        if (getRoundId(gameType) !== roundAt) { state.autoProbeGame = ''; return; }
        if (state.celebration) {
          // VMD ăn mừng đang phát → chờ thêm rồi mới rủ kèo (giữ nguyên lượt roll).
          fire(450);
          return;
        }
        state.autoProbeGame = '';
        startProposal(gameType, { source: 'auto' });
      }, Math.max(150, Number(delay) || 900));
    };
    fire(delayMs || 900);
    return true;
  }

  function onPanelOpen(gameType) {
    if (!isFeatureActive()) return;
    if (state.enabled && !state.activeWager && !state.proposal) {
      scheduleAutoProbe(gameType, 1100);
    }
    syncSettingsUi();
  }

  function onPanelClose(gameType) {
    if (state.autoProbeGame === gameType || state.autoProbeTimer) cancelAutoProbe();
    clearLaterTimers();
    var p = state.proposal;
    if (p && p.gameType === gameType) {
      p.resolved = true;
      state.proposal = null;
      state.dialogueSeq++;
      hideProposalUi();
      forceProposalButtons();
      stopWagerMotionIf(p.motionId);
      emit('sparkle:wager-proposal', { phase: 'cancelled', id: p.id, gameType: gameType, reason: 'panel_closed' });
    }
    var w = state.activeWager;
    if (w && w.gameType === gameType) {
      // Thoát mini-game giữa lúc đang cược → dọn kèo + HUD badge.
      // (Kết toán đang chờ LLM sẽ tự huỷ vì activeWager không còn.)
      state.dialogueSeq++;
      state.resolving = false;
      state.accepting = false;
      cleanupActiveWager(gameType, 'panel_closed');
    }
    if (state.celebration && state.celebration.gameType === gameType) {
      cancelCelebration({ restore: false });
    }
    // Ngắt câu thoại / biểu cảm do engine sở hữu để trở về idle sạch sẽ.
    try {
      var ctl = ctlApi();
      if (ctl && isWagerSource(ctl.source)) {
        var app = window.sparkleApp;
        if (app && typeof app.stopSpeech === 'function') app.stopSpeech({ keepQueue: false });
      }
    } catch (_) {}
    clearLockedExpr();
    state.pendingReleaseOnSpeechEnd = false;
    var ctl2 = ctlApi();
    if (ctl2 && isWagerSource(ctl2.source) && typeof ctl2.reset === 'function') {
      ctl2.reset({ fadeMs: 320, source: 'wager-end' });
    }
    state.lastOutcome[gameType] = '';
    state.lossStreak[gameType] = 0;
    syncSettingsUi();
  }

  // ─────────────────────────── Manual trigger ───────────────────────────

  function triggerNow(gameType, opts) {
    opts = opts || {};
    state.featureForced = true;
    if (state.proposal) { toast('Đang chờ bạn chọn “Nhận kèo” hoặc “Từ chối” kèo hiện tại!'); return false; }
    if (state.activeWager) { toast('Đang có kèo cược lớn chưa ngã ngũ — hoàn tất ván cược trước nhé!'); return false; }
    if (state.resolving || state.accepting) { toast('Đang xử lý kèo cược, chờ một chút nhé!'); return false; }
    var rps = window.sparkleRPS, gh = window.sparkleGuessHand;
    try {
      if (rps && typeof rps.isBlockingAutoChat === 'function' && rps.isBlockingAutoChat() && isGameOpen('rps')) {
        toast('Hãy hoàn tất ván Kéo – Búa – Bao hiện tại trước khi mở kèo cược nhé!'); return false;
      }
      if (gh && typeof gh.isBlockingAutoChat === 'function' && gh.isBlockingAutoChat() && isGameOpen('guess')) {
        toast('Hãy hoàn tất ván Đoán Tay hiện tại trước khi mở kèo cược nhé!'); return false;
      }
    } catch (_) {}

    var gt = gameType === 'rps' || gameType === 'guess' ? gameType : (isGameOpen('guess') ? 'guess' : 'rps');
    // Đóng modal cài đặt nếu đang mở để prompt kèo cược không bị che.
    try {
      var modal = $('modal-settings');
      if (modal && !modal.classList.contains('hidden')) {
        var closeBtn = modal.querySelector('.modal-close');
        if (closeBtn) closeBtn.click();
      }
    } catch (_) {}
    // Đảm bảo panel mini-game tương ứng đang mở.
    if (!isGameOpen(gt)) {
      var h = hostApi(gt);
      if (!h || typeof h.open !== 'function' || !h.open()) {
        // Nếu không mở được game đã chọn, thử game còn lại.
        var alt = gt === 'rps' ? 'guess' : 'rps';
        if (isGameOpen(alt)) gt = alt;
        else {
          var h2 = hostApi(alt);
          if (h2 && typeof h2.open === 'function' && h2.open()) gt = alt;
          else { toast('Không mở được bảng mini-game để bắt đầu kèo cược!'); return false; }
        }
      }
    }
    if (!isGameIdle(gt)) { toast('Hãy hoàn tất ván hiện tại trước khi mở kèo cược nhé!'); return false; }
    if (!getEquippedItems(gt).length) {
      toast('Không còn món đồ nào để làm cọc cả!');
      return false;
    }
    return startProposal(gt, { source: 'manual' });
  }

  // ─────────────────────────── Sự kiện toàn cục ───────────────────────────

  function bindEvents() {
    // Nút Nhận kèo / Từ chối.
    if (els.acceptBtn) {
      els.acceptBtn.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        if (els.acceptBtn.disabled) return;
        acceptProposal();
      });
    }
    if (els.declineBtn) {
      els.declineBtn.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        if (els.declineBtn.disabled) return;
        declineProposal('user');
      });
    }
    if (els.proposal) {
      els.proposal.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
      els.proposal.addEventListener('click', function (e) { e.stopPropagation(); });
    }
    // Cài đặt: toggle + select + nút kích hoạt thủ công.
    if (els.enabledInput) {
      els.enabledInput.addEventListener('change', function () {
        setEnabled(!!els.enabledInput.checked);
      });
    }
    if (els.modeSelect) {
      els.modeSelect.addEventListener('change', function () {
        setDoubleHeartMode(els.modeSelect.value);
      });
    }
    if (els.settingsBtn) {
      els.settingsBtn.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        triggerNow('', { source: 'settings' });
      });
    }
    ['rpsWagerNow', 'guessWagerNow'].forEach(function (k) {
      var b = els[k];
      if (!b) return;
      b.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        var gt = b.getAttribute('data-wager-game') || (k === 'guessWagerNow' ? 'guess' : 'rps');
        triggerNow(gt, { source: 'panel' });
      });
    });

    // Theo dõi thay đổi trang phục để biết món nào đã bị cởi (lịch sử mặc lại).
    window.addEventListener('sparkle:outfit-change', function (ev) {
      var d = ev && ev.detail;
      if (!d) return;
      var kind = d.kind || '';
      if (kind === 'piece') {
        if (state.appliedOutfitByEngine) return;
        var item = { piece: d.piece, family: d.pieceFamily || '', label: d.label || pieceLabel(d.piece, d.pieceFamily) };
        if (d.on === false) recordRemoved(item);
        else if (d.on === true) recordEquipped(item);
      } else if (kind === 'reset') {
        // resetPieces đưa các mảnh về mặc định → xoá lịch sử mặc lại của outfit hiện tại.
        var b = ensureBucket();
        b.history = [];
      }
    });

    // Panel mini-game mở/đóng → dọn đề nghị / kèo / lịch probe.
    window.addEventListener('sparkle:rps-panel', function (ev) {
      var open = !!(ev && ev.detail && ev.detail.open);
      if (open) onPanelOpen('rps'); else onPanelClose('rps');
    });
    window.addEventListener('sparkle:guess-panel', function (ev) {
      var open = !!(ev && ev.detail && ev.detail.open);
      if (open) onPanelOpen('guess'); else onPanelClose('guess');
    });

    // TTS bắt đầu: khẳng định lại biểu cảm engine đang khoá (chống triggerPose của sayLine).
    window.addEventListener('sparkle:speech-start', function () {
      if (!state.lockedExpr) return;
      var le = state.lockedExpr;
      if (!isWagerSource(le.source)) return;
      applyExpression(le.id, { fadeMs: 160, source: le.source });
    });

    // TTS kết thúc: nếu đang chờ trả về idle sau câu thoại từ chối / thua kèo thì làm ngay.
    window.addEventListener('sparkle:speech-end', function () {
      if (!state.pendingReleaseOnSpeechEnd) return;
      if (state.proposal || state.activeWager || state.celebration || state.resolving) return;
      clearTimeout(state.releaseTimer);
      state.releaseTimer = setTimeout(function () {
        state.releaseTimer = 0;
        if (!state.pendingReleaseOnSpeechEnd) return;
        if (state.proposal || state.activeWager || state.celebration || state.resolving) return;
        var speaking = false;
        try { speaking = !!(window.sparkleApp && typeof window.sparkleApp.isSpeaking === 'function' && window.sparkleApp.isSpeaking()); } catch (_) {}
        if (speaking) return;
        releaseExpression('', {});
      }, 280);
    });

    // Lời thoại thắng bình thường của host đến muộn (LLM async): giữ biểu cảm ăn mừng.
    ['sparkle:rps-dialogue', 'sparkle:guess-dialogue'].forEach(function (evt) {
      window.addEventListener(evt, function (ev) {
        var d = ev && ev.detail;
        if (!d || d.phase !== 'spoken') return;
        if (state.celebration) {
          var c = state.celebration;
          applyExpression(c.expression || c.cfg.defaultExpression || 'Exp_01_Happy', { fadeMs: 140, source: c.source });
        } else if (state.lockedExpr && isWagerSource(state.lockedExpr.source)) {
          applyExpression(state.lockedExpr.id, { fadeMs: 160, source: state.lockedExpr.source });
        }
      });
    });

    // Cửa sổ storage: đồng bộ toggle/mode giữa các tab.
    window.addEventListener('storage', function (ev) {
      if (!ev) return;
      if (ev.key === KEYS.enabled) {
        state.prefStored = true;
        state.enabled = ev.newValue === '1' || ev.newValue === 'true';
        if (!state.enabled) cancelAutoProbe();
        syncSettingsUi();
      } else if (ev.key === KEYS.doubleMode) {
        state.prefStored = true;
        state.doubleHeartMode = ev.newValue === 'total_x2' ? 'total_x2' : 'round_x2';
        syncSettingsUi();
      }
    });

    // Escape khi đang có đề nghị cược → từ chối.
    window.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape' || !state.proposal) return;
      var modal = document.querySelector('.modal-backdrop:not(.hidden)');
      if (modal) return;
      // Ch?n c?c handler Escape kh?c (??ng panel mini-game) ?? Escape ch? t? ch?i k?o.
      try { e.preventDefault(); e.stopImmediatePropagation(); e.stopPropagation(); } catch (_) {}
      declineProposal('escape');
    }, true);
  }

  function cacheElements() {
    els.proposal = $('wager-proposal');
    els.proposalAnte = $('wager-proposal-ante');
    els.proposalText = $('wager-proposal-text');
    els.proposalTitle = els.proposal ? els.proposal.querySelector('.wager-proposal-title') : null;
    els.acceptBtn = $('wager-accept-btn');
    els.declineBtn = $('wager-decline-btn');
    els.hudBadge = $('wager-hud-badge');
    els.anteLabel = $('wager-ante-label');
    els.x2Float = $('wager-x2-float');
    els.heartPill = $('rps-heart-pill');
    els.enabledInput = $('cfg-wager-enabled');
    els.modeSelect = $('cfg-wager-double-mode');
    els.settingsBtn = $('cfg-wager-trigger-btn');
    els.settingsStatus = $('cfg-wager-status');
    els.rpsWagerNow = $('rps-wager-now');
    els.guessWagerNow = $('guess-wager-now');
  }

  function init() {
    if (state.initialized) return;
    state.initialized = true;
    cacheElements();
    var raw = readEnabledRaw();
    state.prefStored = raw !== null;
    state.enabled = readEnabled();
    state.doubleHeartMode = readDoubleMode();
    bindEvents();
    syncSettingsUi();
    emit('sparkle:wager-ready', getSettings());
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // ─────────────────────────── Public API ───────────────────────────

  function getState() {
    var p = state.proposal;
    var c = state.celebration;
    return {
      initialized: !!state.initialized,
      featureActive: isFeatureActive(),
      headless: HEADLESS,
      enabled: !!state.enabled,
      doubleHeartMode: state.doubleHeartMode,
      settings: getSettings(),
      proposal: p ? {
        id: p.id, gameType: p.gameType, source: p.source,
        anteItem: { piece: p.ante.piece, family: p.ante.family, label: p.ante.label },
        anteItemId: p.ante.piece, motionId: p.motionId, vmdPlayed: !!p.vmdPlayed,
        vmdError: p.vmdError || '', expression: p.expression, stage: p.stage,
        startedAt: p.startedAt
      } : null,
      isProposalOpen: !!p,
      activeWager: activeWagerSnapshot(),
      celebrating: c ? {
        name: c.name, motionId: c.motionId, gameType: c.gameType,
        expression: c.expression, source: c.source, startedAt: c.startedAt,
        durationMs: Number(c.cfg && c.cfg.durationMs) || 3000,
        vmdPlayed: !!c.vmdPlayed, vmdError: c.vmdError || ''
      } : null,
      resolving: !!state.resolving,
      accepting: !!state.accepting,
      lastWagerResolution: state.lastWagerResolution ? JSON.parse(JSON.stringify(state.lastWagerResolution)) : null,
      lastDialogue: state.lastDialogue ? JSON.parse(JSON.stringify(state.lastDialogue)) : null,
      lockedExpression: state.lockedExpr ? { id: state.lockedExpr.id, source: state.lockedExpr.source } : null,
      cooldown: { rps: state.cooldown.rps | 0, guess: state.cooldown.guess | 0 },
      lastProbeRoundId: { rps: state.lastProbeRoundId.rps | 0, guess: state.lastProbeRoundId.guess | 0 },
      lastOutcome: { rps: state.lastOutcome.rps || '', guess: state.lastOutcome.guess || '' },
      lossStreak: { rps: state.lossStreak.rps | 0, guess: state.lossStreak.guess | 0 },
      unequippedCount: getUnequippedCount(),
      history: (ensureBucket().history || []).map(function (h) { return { key: h.key, piece: h.piece, family: h.family, label: h.label, removedAt: h.removedAt }; })
    };
  }

  function isBlockingAutoChat() {
    return !!(state.proposal || state.resolving || state.accepting || state.celebration);
  }

  window.sparkleWager = {
    // Vòng đời
    getState: getState,
    getSettings: getSettings,
    setEnabled: setEnabled,
    setDoubleHeartMode: setDoubleHeartMode,
    syncSettingsFromInputs: function () {
      if (els.enabledInput) setEnabled(!!els.enabledInput.checked);
      if (els.modeSelect) setDoubleHeartMode(els.modeSelect.value);
      return getSettings();
    },
    refreshUi: syncSettingsUi,
    isBlockingAutoChat: isBlockingAutoChat,
    isResolving: function () { return !!(state.resolving || state.accepting); },

    // Đề nghị cược
    triggerNow: function (gameType, opts) { return triggerNow(gameType, opts); },
    startProposal: startProposal,
    acceptProposal: acceptProposal,
    declineProposal: declineProposal,
    cancelProposal: cancelProposal,
    isProposalOpen: function () { return !!state.proposal; },

    // Host hooks
    onRoundStart: onRoundStart,
    onRoundRevealed: onRoundRevealed,
    onRoundFinished: onRoundFinished,
    onNormalCharacterWin: onNormalCharacterWin,
    onWagerPlayerWinDialogue: onWagerPlayerWinDialogue,
    onHostOutcomeDialogue: onHostOutcomeDialogue,
    onPanelOpen: onPanelOpen,
    onPanelClose: onPanelClose,

    // Trang phục / tim / tiện ích cho QA & host
    getEquippedItems: getEquippedItems,
    getReEquipCandidates: getReEquipCandidates,
    unequipItem: unequipItem,
    reEquipItem: reEquipItem,
    pickAntePreview: pickAntePreview,
    getHearts: getHearts,
    addHearts: function (gameType, delta) { return addHearts(gameType, delta); },
    chooseCelebration: chooseCelebration,
    startCelebration: function (gameType, cfgName, info) {
      var c = { name: cfgName, cfgName: cfgName };
      return startCelebration(gameType || 'rps', c, info || {});
    },
    cancelCelebration: cancelCelebration,

    // QA hooks
    config: { keys: KEYS, headless: HEADLESS }
  };
})();

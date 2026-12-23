/* Sparkle — Kéo – Búa – Bao (Rock-Paper-Scissors) mini-game
 * ------------------------------------------------------------------
 * Người chơi chọn Kéo / Búa / Bao → nhân vật chọn ngẫu nhiên (fair 1/3)
 * → phát động tác VMD FIRST (cấu hình đường dẫn tập trung ở CFG.moves[*].vmdUrl,
 * có fallback an toàn khi thiếu VMD / không ở chế độ 3D)
 * → chờ động tác xong HOẶC mốc revealAtMs (mặc định 1.2s)
 * → hiện badge Thắng / Thua / Hòa (và cập nhật ❤️ nếu người chơi thua)
 * → CHỈ SAU ĐÓ (trễ postBadgeDelayMs để badge kịp hiện) mới gọi hội thoại qua
 *   pipeline câu local đã pre-render + sayLine (không gọi LLM /api/chat).
 *
 * - Thắng: mở bảng chọn phần thưởng gồm các món đang mặc (đọc trực tiếp từ
 *   window.SparxieOutfitPanel.getState()); chọn 1 món → gọi setPiece(piece,false)
 *   (đi qua pipeline cởi đồ + physics drop + đồng bộ nút bật/tắt của bảng trang phục)
 *   → gọi câu thoại phản ứng theo ngữ cảnh mới.
 * - Thua: affectionHearts += 1, lưu localStorage, hiện +1 ❤️ nổi cạnh HUD.
 * - Hòa: câu khích lệ, mời chơi lại.
 * - Hết ván: động tác tự trả về idle (controller), nút bấm được bật lại.
 *
 * API gỡ lỗi / QA: window.sparkleRPS
 */
(function () {
  'use strict';

  if (window.__sparkleRpsInstalled) return;
  window.__sparkleRpsInstalled = true;

  // ─────────────────────────── Cấu hình trung tâm ───────────────────────────

  var CFG = {
    // Nước đi + đường dẫn VMD (cấu hình tập trung tại đây — đổi thư mục/đường dẫn
    // chỉ cần sửa 3 dòng vmdUrl bên dưới).
    moves: {
      scissors: {
        id: 'scissors', label: 'Kéo', icon: '✌️',
        vmdUrl: '/assets/mmd/Sparxie/anim/rps/scissors.vmd',
        pose: 'wink'
      },
      rock: {
        id: 'rock', label: 'Búa', icon: '✊',
        vmdUrl: '/assets/mmd/Sparxie/anim/rps/rock.vmd',
        pose: 'smug'
      },
      paper: {
        id: 'paper', label: 'Bao', icon: '✋',
        vmdUrl: '/assets/mmd/Sparxie/anim/rps/paper.vmd',
        pose: 'happy'
      }
    },
    moveOrder: ['scissors', 'rock', 'paper'],
    // Vòng tròn thắng: kéo thắng bao, bao thắng búa, búa thắng kéo.
    beats: { scissors: 'paper', paper: 'rock', rock: 'scissors' },

    // Mốc lộ kết quả (ms) kể từ lúc bắt đầu động tác. Đặt null để chỉ chờ
    // động tác kết thúc (hoặc timeout an toàn gestureTimeoutMs).
    revealAtMs: 1200,
    // Thời gian tối đa chờ động tác trước khi cưỡng bức trả về idle / lộ kết quả.
    gestureTimeoutMs: 5000,
    // Chờ thêm một nhịp ngắn sau khi đã về idle để hiệu ứng lắng xuống rồi mới mở lại nút.
    idleSettleMs: 320,
    // Trễ ngắn sau khi badge kết quả hiện để trình duyệt kịp vẽ badge rồi mới mở
    // bảng chọn thưởng / gọi LLM (bảo đảm thứ tự: badge → hội thoại).
    postBadgeDelayMs: 160,
    dialogueTimeoutMs: 25000,

    // Tim yêu thích (affectionHearts) — mặc định 0, lưu bền qua localStorage.
    heartsStorageKey: 'sparkle_rust_rps_hearts_v1',
    heartsDefault: 0,

    defaultExpression: {
      draw: 'happy',
      player_lose: 'smug',
      player_win_pick: 'shy',
      player_win_no_items: 'smug',
      player_win_closed: 'smug',
      reward_picked: 'shy',
      reward_skipped: 'happy'
    },

    // Câu thoại dự phòng khi chưa có API key / LLM lỗi (tiếng Việt trung tính,
    // không phụ thuộc đại từ nhân xưng để dùng được cho cả Sparkle lẫn Evanescia).
    localLines: {
      draw: [
        { t: 'Hòa nhau rồi! Chơi hay lắm, làm thêm ván nữa cho vui nhé!', e: 'happy' },
        { t: 'Hòa rồi nha! Chưa phân thắng bại đâu, chơi tiếp ván nữa không?', e: 'wink' },
        { t: 'Ngang tài ngang sức luôn! Thử lại ván nữa xem ai thắng nhé!', e: 'smug' }
      ],
      player_lose: [
        { t: 'Hì hì, thắng rồi nha! Được cộng thêm một trái tim rồi đó, chơi tiếp không?', e: 'smug' },
        { t: 'Thấy chưa, đừng đùa với cao thủ nha! Thêm một trái tim rồi, ván nữa nhé?', e: 'happy' },
        { t: 'Thắng đẹp quá ta! Cảm ơn trái tim nha, chơi tiếp ván nữa đi!', e: 'wink' }
      ],
      player_win_pick: [
        { t: 'Ơ... thua mất rồi! Đành chịu, chọn một món đồ làm phần thưởng đi nào.', e: 'shy' },
        { t: 'Trời ơi, thua rồi! Thôi được, lấy một món trên người làm phần thưởng nhé...', e: 'sad' }
      ],
      player_win_no_items: [
        { t: 'Thua rồi... mà trên người chẳng còn món đồ nào để đưa nữa! Chơi lại ván nữa nhé?', e: 'smug' },
        { t: 'Ôi thua mất rồi, mà chẳng còn gì để cởi luôn! Đấu lại ván nữa không?', e: 'happy' }
      ],
      player_win_closed: [
        { t: 'Trời ơi, thua mất rồi! Ván sau chơi lại để gỡ gạc nhé!', e: 'sad' },
        { t: 'Thua rồi nha... Thôi, chơi lại ván nữa đi!', e: 'smug' }
      ],
      reward_picked: [
        { t: 'Aaa mất món đồ đó thật rồi... Nhớ chơi lại để chuộc lại đấy nhé!', e: 'shy' },
        { t: 'Món đồ đó bị lấy mất rồi... Thôi, ván sau chơi tiếp nha!', e: 'sad' }
      ],
      reward_skipped: [
        { t: 'May quá, được tha cho rồi! Ván sau chơi tiếp nha!', e: 'happy' }
      ]
    }
  };

  // ─────────────────────────── State ───────────────────────────

  var state = {
    panelOpen: false,
    phase: 'idle', // 'idle' | 'gesture' | 'resolved' | 'reward'
    busy: false,
    roundSeq: 0,
    round: null,
    hearts: 0,
    pickerItems: [],
    lastDialogue: null,
    initialized: false
  };

  var dialogueSeq = 0;
  var lastLocalIdx = {};
  var floatTimer = null;
  var bumpTimer = null;
  var toastTimer = null;
  var els = {};
  var userPos = null;
  var dragState = null;

  // ─────────────────────────── Helpers DOM ───────────────────────────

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

  function showRpsToast(msg) {
    var el = $('sparkle-toast');
    if (!el) return;
    el.textContent = String(msg || '');
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      if (el) el.classList.add('hidden');
    }, 2400);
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
      // Ép trình duyệt tính lại layout để animation chạy lại từ đầu.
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
      console.warn('[RPS] Không cởi được món đồ:', e && e.message ? e.message : e);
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

  function openRewardPicker(seq, items) {
    state.phase = 'reward';
    state.pickerItems = (items || []).slice();
    renderRewardPicker();
    if (els.reward) els.reward.classList.remove('hidden');
    setStatus('Bạn thắng! Chọn 1 món đồ làm phần thưởng.');
    notifyIgnore();
  }

  function closeRewardPicker() {
    state.pickerItems = [];
    if (els.rewardList) els.rewardList.innerHTML = '';
    if (els.reward) els.reward.classList.add('hidden');
  }

  function pickReward(piece, family) {
    if (state.phase !== 'reward' || !state.round) return false;
    var r = state.round;
    if (r.pickingReward) return false;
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
    r.rewardPicked = picked
      ? { piece: picked.piece, family: picked.family, label: picked.label, unequipped: unequipped }
      : null;
    r.rewardSkipped = !picked;
    state.phase = 'resolved';
    closeRewardPicker();
    notifyIgnore();

    if (opts.reason === 'panel_closed') {
      // Người dùng đóng bảng giữa lúc chọn thưởng: bỏ qua phần thưởng, không nói thêm.
    } else if (picked) {
      var remaining = getEquippedItems();
      setStatus('Đã trao ' + picked.label + ' cho bạn!');
      triggerOutcomeDialogue('reward_picked', r, {
        reward: {
          piece: picked.piece,
          family: picked.family,
          label: picked.label,
          unequipped: unequipped,
          remaining_labels: remaining.map(function (x) { return x.label; })
        }
      });
    } else {
      setStatus('Đã bỏ qua phần thưởng.');
      triggerOutcomeDialogue('reward_skipped', r, {});
    }

    emit('sparkle:rps-round', {
      phase: 'reward', roundId: r.id, picked: r.rewardPicked, skipped: r.rewardSkipped
    });
    r.readyToFinish = true;
    maybeFinishRound(seq);
    return true;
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
      setStatus('Không còn món đồ nào để chọn.');
      state.round.readyToFinish = true;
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

  // ─────────────────────────── Hội thoại (câu local đã pre-render + TTS qua chat_app) ───────────────────────────

  function outcomeLabel(outcome) {
    if (outcome === 'player_win') return 'Bạn thắng';
    if (outcome === 'player_lose') return 'Bạn thua';
    return 'Hòa';
  }

  function buildContext(kind, round, extra) {
    extra = extra || {};
    var outfit = getOutfitContext();
    return {
      game: 'keo_bua_bao',
      event: kind,
      player_move: { id: round.playerMove, label: CFG.moves[round.playerMove].label },
      character_move: { id: round.charMove, label: CFG.moves[round.charMove].label },
      outcome: round.outcome,
      outcome_label: outcomeLabel(round.outcome),
      affection_hearts: state.hearts | 0,
      hearts_updated: round.outcome === 'player_lose',
      outfit: outfit,
      reward_available: round.outcome === 'player_win' && outfit.equipped_items.length > 0,
      reward: extra.reward || null
    };
  }

  function pickLocalLine(kind, ctx) {
    var list = CFG.localLines[kind] || CFG.localLines.draw;
    var idx = Math.floor(Math.random() * list.length);
    if (!(idx >= 0 && idx < list.length)) idx = 0;
    if (list.length > 1 && idx === lastLocalIdx[kind]) idx = (idx + 1) % list.length;
    lastLocalIdx[kind] = idx;
    var item = list[idx] || list[0];
    var text = String(item.t || '');
    if (ctx && ctx.reward && ctx.reward.label) {
      text = text.replace(/\{item\}/g, ctx.reward.label);
    }
    text = text.replace(/\{hearts\}/g, String(state.hearts | 0));
    return { t: text, e: item.e || CFG.defaultExpression[kind] || 'happy' };
  }

  function sanitizeExpression(raw) {
    var s = String(raw == null ? '' : raw).trim();
    // Chấp nhận cả ID Face Rig (vd 'Exp_08_Pout', tối đa 32 ký tự) lẫn alias ngắn.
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

  function triggerOutcomeDialogue(kind, round, extra) {
    var seq = ++dialogueSeq;
    // Nếu engine kèo cược đang giữ biểu cảm / chờ trả về idle (vd sau khi thua kèo),
    // nhả lock để câu thoại thắng thường của host tự đặt biểu cảm.
    try {
      if (window.sparkleWager && typeof window.sparkleWager.onHostOutcomeDialogue === 'function') {
        window.sparkleWager.onHostOutcomeDialogue('rps', kind);
      }
    } catch (_) {}
    var ctx = buildContext(kind, round, extra);
    var fallback = pickLocalLine(kind, ctx);
    var defaultExpr = CFG.defaultExpression[kind] || 'happy';
    var startedAt = Date.now();
    state.lastDialogue = {
      kind: kind, status: 'pending', context: ctx, roundId: round ? round.id : 0,
      startedAt: startedAt, spokenAt: 0, source: 'pending',
      text: '', speech: '', expression: defaultExpr
    };
    emit('sparkle:rps-dialogue', { phase: 'requested', kind: kind, context: ctx, at: startedAt });

    function deliver(text, speech, expression, source) {
      if (seq !== dialogueSeq) return null;
      var rawText = String(text == null ? '' : text);
      var rawSpeech = String(speech == null ? rawText : speech);
      // Tag [exp:Exp_XX_Name] inline trong câu thoại LLM: tách khỏi text/speech
      // (không hiển thị, không đưa vào TTS) và ưu tiên làm biểu cảm.
      var pText = splitExpTag(rawText);
      var pSpeech = splitExpTag(rawSpeech);
      var tagExp = pText.exp || pSpeech.exp || '';
      var clean = pText.clean;
      if (!clean) {
        var pf = splitExpTag(fallback.t);
        clean = pf.clean || fallback.t;
        if (!tagExp && pf.exp) tagExp = pf.exp;
      }
      var expr = sanitizeExpression(tagExp) || sanitizeExpression(expression) || defaultExpr;
      var sp = pSpeech.clean || clean;
      state.lastDialogue = {
        kind: kind, status: 'spoken', context: ctx, roundId: round ? round.id : 0,
        startedAt: startedAt, spokenAt: Date.now(), source: source || 'local',
        text: clean, speech: sp, expression: expr
      };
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
        console.warn('[RPS] Không phát được câu thoại:', e && e.message ? e.message : e);
      }
      emit('sparkle:rps-dialogue', {
        phase: 'spoken', kind: kind, text: clean, speech: sp, expression: expr,
        source: source || 'local', context: ctx, at: state.lastDialogue.spokenAt
      });
      return state.lastDialogue;
    }

    // Thoại mini-game chỉ dùng câu local đã pre-render (không gọi LLM /api/chat).
    return Promise.resolve(deliver(fallback.t, fallback.t, fallback.e, 'local'));
  }

  // ─────────────────────────── Vòng chơi ───────────────────────────

  function pickCharacterMove() {
    var order = CFG.moveOrder;
    var idx = Math.floor(Math.random() * order.length);
    if (!(idx >= 0 && idx < order.length)) idx = 0;
    return order[idx];
  }

  function judge(player, char) {
    if (player === char) return 'draw';
    return CFG.beats[player] === char ? 'player_win' : 'player_lose';
  }

  function clearRoundTimers(r) {
    if (!r || !r.timers) return;
    ['reveal', 'safety', 'finish', 'dialogue', 'fallback'].forEach(function (k) {
      if (r.timers[k]) {
        clearTimeout(r.timers[k]);
        r.timers[k] = 0;
      }
    });
  }

  function revealDelayMs() {
    return (typeof CFG.revealAtMs === 'number' && isFinite(CFG.revealAtMs) && CFG.revealAtMs >= 0)
      ? CFG.revealAtMs : null;
  }

  // Fallback an toàn khi không phát được VMD (2D / 3D chưa tải / thiếu tệp / lỗi):
  // vẫn giữ nhịp "ra dấu" bằng thời gian rồi mới lộ kết quả như bình thường.
  function fallbackDelayMs() {
    var rd = revealDelayMs();
    if (rd !== null) return rd;
    return Math.min(700, Math.max(120, Number(CFG.idleSettleMs) || 320) + 280);
  }

  function scheduleGestureFallback(round, reason, delay) {
    if (!round) return;
    var seq = round.seq;
    if (seq !== state.roundSeq || state.round !== round) return;
    if (round.gestureDone) return;
    if (reason) round.gestureSkipped = reason;
    round.motionId = '';
    if (!round.timers) return;
    if (round.timers.fallback) return;
    var ms = Number(delay);
    if (!isFinite(ms) || ms < 0) ms = fallbackDelayMs();
    round.timers.fallback = setTimeout(function () {
      if (round.timers) round.timers.fallback = 0;
      if (seq !== state.roundSeq || state.round !== round) return;
      if (round.gestureDone) return;
      markGestureDone(seq, 'fallback');
    }, ms);
  }

  function markGestureDone(seq, reason) {
    var r = state.round;
    if (!r || r.seq !== seq || seq !== state.roundSeq || r.gestureDone) return;
    r.gestureDone = true;
    r.gestureDoneAt = Date.now();
    r.gestureDoneReason = reason || '';
    emit('sparkle:rps-gesture', {
      phase: 'done', roundId: r.id, reason: r.gestureDoneReason,
      played: !!r.gesturePlayed, error: r.gestureError || ''
    });
    tryReveal(seq, 'gesture-done');
    maybeFinishRound(seq);
  }

  function onMotionEvent(ev) {
    var d = (ev && ev.detail) || {};
    var r = state.round;
    if (!r || !state.round) return;
    if (!r.motionId) return;
    if (r.gestureDone) return;
    if (d.status === 'idle') {
      if (!r.gesturePlayed) {
        // VMD chưa kịp phát đã về idle (lỗi tải / bị dừng ngay): giữ nhịp fallback
        // thay vì lộ kết quả tức thì.
        scheduleGestureFallback(r, r.gestureError ? 'play_error' : 'idle_before_play', fallbackDelayMs());
        return;
      }
      // VMD kết thúc → controller đã tự restoreIdle.
      markGestureDone(r.seq, 'idle');
    } else if (d.status === 'playing' && d.id && d.id !== r.motionId) {
      // Một động tác khác (vd người dùng bấm bảng Động tác) thay thế động tác RPS.
      markGestureDone(r.seq, 'replaced');
    }
  }

  function startGesture(round) {
    var seq = round.seq;
    var move = CFG.moves[round.charMove];
    var now = Date.now();
    round.gestureStartedAt = now;
    var revealDelay = revealDelayMs();
    var safetyDelay = Math.max(Number(CFG.gestureTimeoutMs) || 5000, (revealDelay || 0) + 1500);

    // Lưới an toàn: nếu vì lý do gì động tác không kết thúc / chưa lộ kết quả.
    round.timers.safety = setTimeout(function () {
      round.timers.safety = 0;
      if (seq !== state.roundSeq || !state.round || state.round.seq !== seq || state.round.finished) return;
      try {
        var mmd = window.sparkleMMD;
        var cur = mmd && typeof mmd.getCurrentMotion === 'function' ? mmd.getCurrentMotion() : null;
        if (cur && round.motionId && cur.id === round.motionId && typeof mmd.stopMotion === 'function') {
          mmd.stopMotion();
        }
      } catch (_) {}
      markGestureDone(seq, 'safety');
      tryReveal(seq, 'safety');
      maybeFinishRound(seq);
    }, safetyDelay);

    // Mốc lộ kết quả (mặc định 1.2 giây): lộ khi tới mốc HOẶC khi động tác kết thúc, tùy cái nào tới trước.
    if (revealDelay !== null) {
      round.timers.reveal = setTimeout(function () {
        round.timers.reveal = 0;
        if (seq !== state.roundSeq || !state.round || state.round.seq !== seq) return;
        tryReveal(seq, 'timestamp');
      }, revealDelay);
    }

    var mmd = window.sparkleMMD;
    var app = window.sparkleApp;
    var is3d = false;
    var loaded = false;
    try { is3d = !!(app && typeof app.getViewMode === 'function' && app.getViewMode() === '3d'); } catch (_) {}
    try { loaded = !!(mmd && typeof mmd.isLoaded === 'function' && mmd.isLoaded()); } catch (_) {}
    var vmdUrl = move && move.vmdUrl ? String(move.vmdUrl) : '';

    if (mmd && is3d && loaded && typeof mmd.playAction === 'function' && vmdUrl) {
      round.motionId = 'rps_' + round.charMove + '_' + round.id;
      round.gestureAttempted = true;
      round.gestureVmd = vmdUrl;
      var p = null;
      try {
        p = mmd.playAction({
          id: round.motionId,
          name: 'Kéo Búa Bao — ' + move.label,
          vmd: vmdUrl,
          hold: false,
          loop: false
        });
      } catch (err) {
        round.gestureError = String(err && err.message ? err.message : err || 'gesture_failed');
        console.warn('[RPS] Không phát được VMD động tác (' + vmdUrl + '):', round.gestureError);
        scheduleGestureFallback(round, 'play_error', fallbackDelayMs());
      }
      if (p && typeof p.then === 'function') {
        p.then(function (res) {
          if (seq !== state.roundSeq || !state.round || state.round.seq !== seq) return;
          if (res) {
            round.gesturePlayed = true;
            round.gestureDuration = Number(res.duration) || 0;
          } else {
            round.gesturePlayed = false;
          }
        }, function (err) {
          if (seq !== state.roundSeq || !state.round || state.round.seq !== seq) return;
          round.gesturePlayed = false;
          round.gestureError = String(err && err.message ? err.message : err || 'gesture_failed');
          console.warn('[RPS] Không phát được VMD động tác (' + vmdUrl + '):', round.gestureError);
          // Controller đã restoreIdle + phát 'idle'; nếu sự kiện đó tới trước thì
          // timer fallback đã được đặt, nếu không thì đặt ngay tại đây.
          if (!round.gestureDone) scheduleGestureFallback(round, 'play_error', fallbackDelayMs());
        });
      } else if (p) {
        round.gesturePlayed = true;
      }
    } else {
      // Không có 3D / chưa tải xong model: fallback an toàn bằng nhịp thời gian.
      scheduleGestureFallback(round, is3d ? '3d_not_loaded' : 'not_3d', fallbackDelayMs());
    }
  }

  function outcomeDetail(round) {
    var p = CFG.moves[round.playerMove];
    var c = CFG.moves[round.charMove];
    var base = 'Bạn: ' + p.icon + ' ' + p.label + '  •  Nhân vật: ' + c.icon + ' ' + c.label;
    if (round.outcome === 'draw') return base + ' — Hòa nhau!';
    var winner = round.outcome === 'player_win' ? p.label : c.label;
    var loser = round.outcome === 'player_win' ? c.label : p.label;
    return base + ' — ' + winner + ' thắng ' + loser + '.';
  }

  function hideBadge() {
    if (!els.badge) return;
    els.badge.classList.add('hidden');
    els.badge.classList.remove('win', 'lose', 'draw');
    els.badge.removeAttribute('data-outcome');
    if (els.badgeTitle) els.badgeTitle.textContent = '';
    if (els.badgeDetail) els.badgeDetail.textContent = '';
  }

  function showBadge(outcome, round) {
    if (!els.badge) return;
    var cls = outcome === 'player_win' ? 'win' : (outcome === 'player_lose' ? 'lose' : 'draw');
    els.badge.classList.remove('hidden', 'win', 'lose', 'draw');
    els.badge.classList.add(cls);
    els.badge.setAttribute('data-outcome', outcome);
    if (els.badgeTitle) {
      els.badgeTitle.textContent = outcome === 'player_win'
        ? '🎉 Bạn thắng!'
        : (outcome === 'player_lose' ? '😜 Bạn thua!' : '🤝 Hòa nhau!');
    }
    if (els.badgeDetail) els.badgeDetail.textContent = outcomeDetail(round);
  }

  function tryReveal(seq, source) {
    var r = state.round;
    if (!r || r.seq !== seq || seq !== state.roundSeq) return;
    if (r.revealed) return;
    r.revealed = true;
    r.revealedAt = Date.now();
    r.revealSource = source || '';
    if (r.timers && r.timers.reveal) {
      clearTimeout(r.timers.reveal);
      r.timers.reveal = 0;
    }
    state.phase = 'resolved';

    var outcome = r.outcome;
    var playerMove = CFG.moves[r.playerMove];
    var charMove = CFG.moves[r.charMove];

    // Kèo cược lớn (nếu ván này là ván cược): xử lý ngay khi lộ kết quả.
    // - Nhân vật thắng (player_lose): KHÔNG cộng +1 ❤️ thường; engine trao thưởng cược.
    // - Người chơi thắng: giữ cọc + picker thường (1 món thêm); engine lo thoại thua kèo.
    // - Hòa: giữ nguyên kèo, chơi lại ván nữa.
    var wagerApi = window.sparkleWager || null;
    var wagerReveal = null;
    if (wagerApi && typeof wagerApi.onRoundRevealed === 'function') {
      try {
        wagerReveal = wagerApi.onRoundRevealed('rps', {
          roundId: r.id, outcome: outcome, playerMove: r.playerMove, charMove: r.charMove
        });
      } catch (e) {
        console.warn('[RPS] Lỗi xử lý kèo cược:', e && e.message ? e.message : e);
        wagerReveal = null;
      }
    }
    var isWagerCharWin = !!(wagerReveal && wagerReveal.mode === 'wager_character_win');
    var isWagerPlayerWin = !!(wagerReveal && wagerReveal.mode === 'wager_player_win');
    var isWagerDraw = !!(wagerReveal && wagerReveal.mode === 'wager_draw');
    r.wagerMode = wagerReveal ? wagerReveal.mode : 'normal';

    // 1) Hiện kết quả TRƯỚC (badge + nước đi của 2 bên + cập nhật tim nếu thua).
    if (els.playerPick) els.playerPick.textContent = playerMove.icon + ' ' + playerMove.label;
    if (els.charPick) els.charPick.textContent = charMove.icon + ' ' + charMove.label;
    showBadge(outcome, r);
    if (outcome === 'player_lose') {
      if (isWagerCharWin) {
        setStatus('😱 Bạn thua kèo cược lớn — nhân vật thắng cược!');
      } else {
        setStatus('Bạn thua — +1 ❤️');
        addHearts(1);
      }
    } else if (outcome === 'player_win') {
      setStatus(isWagerPlayerWin ? '🎉 Bạn thắng kèo cược lớn! Giữ cọc + chọn thêm 1 món.' : 'Bạn thắng!');
    } else {
      setStatus(isWagerDraw ? 'Hòa nhau — kèo cược vẫn giữ nguyên, chơi lại nhé!' : 'Hòa nhau — chơi lại nhé!');
    }
    r.badgeShownAt = Date.now();

    emit('sparkle:rps-round', {
      phase: 'revealed',
      roundId: r.id,
      outcome: outcome,
      playerMove: r.playerMove,
      charMove: r.charMove,
      revealedAt: r.revealedAt,
      revealSource: r.revealSource,
      badgeShownAt: r.badgeShownAt,
      wagerMode: r.wagerMode,
      hearts: state.hearts | 0
    });

    // 2) CHỈ SAU KHI badge đã hiện (và kịp vẽ lên màn hình) mới xử lý tiếp:
    //    mở bảng chọn thưởng / gọi hội thoại. Trễ postBadgeDelayMs để bảo đảm
    //    trình tự quan sát được: badge → hội thoại.
    var postDelay = Math.max(0, Number(CFG.postBadgeDelayMs) || 0);
    r.timers.dialogue = setTimeout(function () {
      if (r.timers) r.timers.dialogue = 0;
      if (seq !== state.roundSeq || state.round !== r || r.finished) return;
      if (outcome === 'draw') {
        triggerOutcomeDialogue('draw', r, {});
        r.readyToFinish = true;
        maybeFinishRound(seq);
      } else if (outcome === 'player_lose') {
        if (isWagerCharWin) {
          // CASE A: engine tự thưởng + phát thoại + VMD ăn mừng; chờ kết toán xong
          // mới mở khóa nút để ván kết thúc gọn gàng.
          var finishAfterWager = function () {
            if (seq !== state.roundSeq || state.round !== r || r.finished) return;
            r.readyToFinish = true;
            maybeFinishRound(seq);
          };
          if (wagerReveal && wagerReveal.done && typeof wagerReveal.done.then === 'function') {
            wagerReveal.done.then(finishAfterWager, finishAfterWager);
          } else {
            finishAfterWager();
          }
          // Lưới an toàn: không để nút bị khóa quá lâu nếu có sự cố bất ngờ.
          r.timers.fallback = setTimeout(function () {
            if (r.timers) r.timers.fallback = 0;
            finishAfterWager();
          }, 16000);
        } else {
          triggerOutcomeDialogue('player_lose', r, {});
          // VMD ăn mừng sau reveal, song song với thoại thắng thường (+1 ❤️).
          try {
            if (wagerApi && typeof wagerApi.onNormalCharacterWin === 'function') {
              wagerApi.onNormalCharacterWin('rps', { heartsAfter: state.hearts | 0, isBluffing: false });
            }
          } catch (_) {}
          r.readyToFinish = true;
          maybeFinishRound(seq);
        }
      } else {
        // player_win
        var items = getEquippedItems();
        r.rewardItems = items;
        if (items.length && state.panelOpen) {
          openRewardPicker(seq, items);
          if (isWagerPlayerWin) {
            // CASE B: cọc đã thuộc về người chơi; vẫn mở picker thường cho 1 món nữa.
            try {
              if (wagerApi && typeof wagerApi.onWagerPlayerWinDialogue === 'function') {
                wagerApi.onWagerPlayerWinDialogue('rps', { remainingItems: items });
              }
            } catch (_) {}
          } else {
            triggerOutcomeDialogue('player_win_pick', r, {});
          }
          // Nút giữ disabled tới khi người chơi chọn hoặc bỏ qua phần thưởng.
        } else if (items.length && !state.panelOpen) {
          r.readyToFinish = true;
          r.rewardSkipped = true;
          if (isWagerPlayerWin) {
            try {
              if (wagerApi && typeof wagerApi.onWagerPlayerWinDialogue === 'function') {
                wagerApi.onWagerPlayerWinDialogue('rps', { remainingItems: items, panelClosed: true });
              }
            } catch (_) {}
          } else {
            triggerOutcomeDialogue('player_win_closed', r, {});
          }
          maybeFinishRound(seq);
        } else {
          r.readyToFinish = true;
          if (isWagerPlayerWin) {
            try {
              if (wagerApi && typeof wagerApi.onWagerPlayerWinDialogue === 'function') {
                wagerApi.onWagerPlayerWinDialogue('rps', { remainingItems: [] });
              }
            } catch (_) {}
          } else {
            triggerOutcomeDialogue('player_win_no_items', r, {});
          }
          maybeFinishRound(seq);
        }
      }
    }, postDelay);
  }

  function maybeFinishRound(seq) {
    var r = state.round;
    if (!r || r.seq !== seq || seq !== state.roundSeq) return;
    if (r.finished || !r.readyToFinish) return;
    // Nếu động tác VMD còn đang chạy, đợi nó kết thúc (sự kiện idle / safety timer)
    // để controller tự trả về idle rồi mới mở lại nút.
    if (!r.gestureDone && r.motionId) return;
    if (r.timers && r.timers.finish) return;
    var settle = Math.max(0, Number(CFG.idleSettleMs) || 0);
    r.timers.finish = setTimeout(function () {
      if (seq !== state.roundSeq) return;
      var rr = state.round;
      if (!rr || rr.seq !== seq || rr.finished) return;
      if (!rr.gestureDone && rr.motionId) return;
      rr.finished = true;
      rr.finishedAt = Date.now();
      state.busy = false;
      if (state.phase !== 'reward') state.phase = 'idle';
      setButtonsDisabled(false);
      if (els.badge && !els.badge.classList.contains('hidden')) {
        setStatus('Chọn Kéo, Búa hoặc Bao để chơi ván tiếp theo.');
      } else {
        setStatus('Chọn Kéo, Búa hoặc Bao để bắt đầu.');
      }
      clearRoundTimers(rr);
      emit('sparkle:rps-round', {
        phase: 'finished',
        roundId: rr.id,
        outcome: rr.outcome,
        finishedAt: rr.finishedAt,
        gestureDone: rr.gestureDone,
        gestureDoneAt: rr.gestureDoneAt,
        gestureDoneReason: rr.gestureDoneReason || '',
        gesturePlayed: !!rr.gesturePlayed,
        gestureError: rr.gestureError || '',
        hearts: state.hearts | 0
      });
      // Báo engine kèo cược: cập nhật chuỗi thua / cooldown / lên lịch rủ kèo ván sau.
      try {
        if (window.sparkleWager && typeof window.sparkleWager.onRoundFinished === 'function') {
          window.sparkleWager.onRoundFinished('rps', {
            roundId: rr.id, outcome: rr.outcome, hearts: state.hearts | 0
          });
        }
      } catch (_) {}
    }, settle);
  }

  function playRound(playerMoveId) {
    var playerMove = CFG.moves[playerMoveId];
    if (!playerMove) return false;
    if (state.busy || state.phase === 'reward') return false;
    if (!els.panel) return false;

    // Người chơi bấm chọn nước đi khi đề nghị cược đang mở → huỷ đề nghị và chơi tiếp.
    try {
      if (window.sparkleWager && typeof window.sparkleWager.isProposalOpen === 'function' && window.sparkleWager.isProposalOpen()) {
        if (typeof window.sparkleWager.cancelProposal === 'function') window.sparkleWager.cancelProposal('move_clicked');
      }
    } catch (_) {}

    var seq = ++state.roundSeq;
    var charMoveId = pickCharacterMove();
    var outcome = judge(playerMoveId, charMoveId);
    var round = {
      id: seq,
      seq: seq,
      playerMove: playerMoveId,
      charMove: charMoveId,
      outcome: outcome,
      startedAt: Date.now(),
      revealed: false,
      revealedAt: 0,
      revealSource: '',
      badgeShownAt: 0,
      gestureStartedAt: 0,
      gestureDone: false,
      gestureDoneAt: 0,
      gestureDoneReason: '',
      gestureAttempted: false,
      gesturePlayed: false,
      gestureSkipped: '',
      gestureError: '',
      gestureVmd: '',
      motionId: '',
      gestureDuration: 0,
      readyToFinish: false,
      finished: false,
      finishedAt: 0,
      rewardItems: [],
      rewardPicked: null,
      rewardSkipped: false,
      pickingReward: false,
      applyingReward: false,
      timers: { reveal: 0, safety: 0, finish: 0, dialogue: 0, fallback: 0 }
    };
    state.round = round;
    state.busy = true;
    state.phase = 'gesture';

    // Huỷ phản hồi hội thoại cũ (nếu còn đang chờ) để câu mới không bị ghi đè ngược.
    dialogueSeq++;

    // Báo engine kèo cược: nếu đang có activeWager cho RPS thì ván này là ván cược
    // (đánh dấu startedRoundId); đồng thời huỷ VMD ăn mừng / nhả biểu cảm cược cũ.
    try {
      if (window.sparkleWager && typeof window.sparkleWager.onRoundStart === 'function') {
        window.sparkleWager.onRoundStart('rps', { roundId: round.id });
      }
    } catch (_) {}

    hideBadge();
    closeRewardPicker();
    resetMoveHighlights();
    if (els.moveBtnMap[playerMoveId]) els.moveBtnMap[playerMoveId].classList.add('rps-picked');
    if (els.playerPick) els.playerPick.textContent = playerMove.icon + ' ' + playerMove.label;
    if (els.charPick) els.charPick.textContent = '❓';
    setButtonsDisabled(true);
    setStatus('Nhân vật đang ra dấu...');
    notifyIgnore();

    emit('sparkle:rps-round', {
      phase: 'start',
      roundId: round.id,
      playerMove: playerMoveId,
      startedAt: round.startedAt
    });

    startGesture(round);
    return true;
  }

  // Gọi bởi engine kèo cược ngay sau khi người chơi bấm "Nhận kèo": RPS không tự
  // chọn nước đi thay người chơi, chỉ đổi trạng thái chờ vào ván cược.
  function beginWageredRound() {
    if (!els.panel || !state.panelOpen) return false;
    if (state.busy || state.phase === 'reward') return false;
    setStatus('🔥 Kèo cược lớn đã bắt đầu — chọn Kéo, Búa hoặc Bao để vào ván!');
    notifyIgnore();
    return true;
  }

  // ─────────────────────────── UI / Panel ───────────────────────────

  function setButtonsDisabled(disabled) {
    if (!els.moveBtns) return;
    for (var i = 0; i < els.moveBtns.length; i++) {
      var b = els.moveBtns[i];
      b.disabled = !!disabled;
      b.setAttribute('aria-disabled', disabled ? 'true' : 'false');
    }
  }

  function resetMoveHighlights() {
    if (!els.moveBtns) return;
    for (var i = 0; i < els.moveBtns.length; i++) {
      els.moveBtns[i].classList.remove('rps-picked');
    }
  }

  function setStatus(text) {
    if (els.status) els.status.textContent = text;
  }

  function applyPanelPos(left, top) {
    var panel = els.panel;
    if (!panel) return { left: 0, top: 0 };
    var vw = window.innerWidth || 1920;
    var vh = window.innerHeight || 1080;
    var pw = panel.offsetWidth || 340;
    var ph = panel.offsetHeight || 380;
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
    var ph = panel.offsetHeight || 380;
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

    // Tránh đè lên bảng Động tác & Nhảy nếu bảng đó đang mở.
    var ap = $('action-panel');
    if (ap && !ap.classList.contains('hidden') && typeof ap.getBoundingClientRect === 'function') {
      var ar = ap.getBoundingClientRect();
      var overlapX = left < ar.right + 8 && left + pw > ar.left - 8;
      var overlapY = top < ar.bottom + 8 && top + ph > ar.top - 8;
      if (overlapX && overlapY) {
        var altLeft = ar.left - pw - 12;
        if (altLeft >= 12) left = altLeft;
        else if (vw - ar.right - 12 >= pw) left = ar.right + 12;
      }
    }
    left = Math.min(Math.max(12, left), Math.max(12, vw - pw - 12));
    panel.style.left = Math.round(left) + 'px';
    panel.style.top = Math.round(top) + 'px';
    notifyIgnore();
  }

  function open() {
    if (!els.panel) return false;
    // Ly Rượu Của Kẻ Ngốc đang chơi dở thì không mở; nếu chỉ đang mở (rảnh) thì listener
    // sparkle:rps-panel sẽ tự đóng nó lại.
    try {
      var fl = window.sparkleFools;
      if (fl) {
        if (typeof fl.isBlockingAutoChat === 'function' && fl.isBlockingAutoChat()) {
          showRpsToast('Ly Rượu Của Kẻ Ngốc đang chơi dở — hoàn tất ván đó trước nhé!');
          return false;
        }
        if (typeof fl.isOpen === 'function' && fl.isOpen() && typeof fl.close === 'function') fl.close();
      }
    } catch (_) {}
    // Cấm 2 mini-game chạy đồng thời: Đoán Tay đang chơi dở thì không mở;
    // Đoán Tay chỉ đang mở (rảnh) thì đóng lại trước khi mở Kéo – Búa – Bao.
    try {
      var gh = window.sparkleGuessHand;
      if (gh) {
        if (typeof gh.isBlockingAutoChat === 'function' && gh.isBlockingAutoChat()) {
          showRpsToast('Đoán Tay đang chơi dở — hoàn tất ván đó trước nhé!');
          return false;
        }
        if (typeof gh.isOpen === 'function' && gh.isOpen() && typeof gh.close === 'function') gh.close();
      }
    } catch (_) {}
    if (isOpen()) return true;
    state.panelOpen = true;
    els.panel.classList.remove('hidden');
    if (els.toggle) {
      els.toggle.setAttribute('aria-expanded', 'true');
      els.toggle.classList.add('rps-active');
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
    notifyIgnore();
    emit('sparkle:rps-panel', { open: true });
    return true;
  }

  function close() {
    if (!els.panel) return false;
    if (!isOpen()) {
      state.panelOpen = false;
      return false;
    }
    state.panelOpen = false;
    els.panel.classList.add('hidden');
    if (els.toggle) {
      els.toggle.setAttribute('aria-expanded', 'false');
      els.toggle.classList.remove('rps-active');
    }
    if (dragState) {
      dragState = null;
      els.panel.classList.remove('dragging');
    }
    // Đóng bảng giữa lúc đang chọn phần thưởng → bỏ qua phần thưởng để ván kết thúc sạch.
    if (state.phase === 'reward' && state.round) {
      completeReward(state.roundSeq, null, { reason: 'panel_closed' });
    }
    notifyIgnore();
    emit('sparkle:rps-panel', { open: false });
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

    var tbBtn = $('btn-tb-rps');
    // Tránh gắn 2 listener lên cùng 1 nút (nếu els.toggle chính là nút toolbar thì
    // một cú click sẽ gọi toggle() hai lần → mở rồi đóng ngay).
    if (els.toggle && els.toggle !== tbBtn) {
      els.toggle.addEventListener('click', function (e) {
        e.stopPropagation();
        toggle();
      });
    }
    if (tbBtn) {
      tbBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        toggle();
      });
    }
    // Mở bảng Động tác thì tự đóng bảng Kéo – Búa – Bao (nếu đang rảnh) để hai bảng
    // nổi không đè lên nhau. Đang chơi dở / chọn thưởng thì giữ nguyên.
    var tbAction = $('btn-tb-action');
    if (tbAction) {
      tbAction.addEventListener('click', function () {
        if (state.busy || state.phase === 'reward') return;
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

    // Nút chọn nước đi.
    if (els.moveBtns) {
      for (var i = 0; i < els.moveBtns.length; i++) {
        (function (btn) {
          btn.addEventListener('click', function (e) {
            e.stopPropagation();
            if (btn.disabled || state.busy) return;
            var mv = btn.getAttribute('data-rps-move');
            if (mv) playRound(mv);
          });
        })(els.moveBtns[i]);
      }
    }

    // Chọn / bỏ qua phần thưởng.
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

    window.addEventListener('sparkle:outfit-change', function (ev) {
      if (state.phase !== 'reward' || !state.round) return;
      if (state.round.pickingReward || state.round.applyingReward) return;
      var d = ev && ev.detail;
      if (d && (d.kind === 'slider' || d.kind === 'hair' || d.kind === 'extras' || d.kind === 'gesture')) return;
      syncRewardPickerWithOutfit();
    });

    ['sparkle:mmd-loaded', 'sparkle:mmd-disposed', 'sparkle:mmd-model-changed', 'sparkle:view-mode'].forEach(function (evt) {
      window.addEventListener(evt, function () {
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
      if (!ev || ev.key !== CFG.heartsStorageKey) return;
      state.hearts = readHearts();
      renderHearts();
    });

    // Đồng bộ tim 2 chiều khi module khác (Đoán Tay) cộng/đặt affectionHearts.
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

    // Đoán Tay mở panel → đóng Kéo – Búa – Bao nếu đang rảnh (backup cho open()).
    window.addEventListener('sparkle:guess-panel', function (ev) {
      if (!(ev && ev.detail && ev.detail.open)) return;
      if (state.busy || state.phase === 'reward' || state.phase === 'gesture') return;
      if (isOpen()) close();
    });

    // Ly Rượu Của Kẻ Ngốc mở panel → đóng Kéo – Búa – Bao nếu đang rảnh (backup cho open()).
    window.addEventListener('sparkle:fools-panel', function (ev) {
      if (!(ev && ev.detail && ev.detail.open)) return;
      if (state.busy || state.phase === 'reward' || state.phase === 'gesture') return;
      if (isOpen()) close();
    });
  }

  // ─────────────────────────── Init ───────────────────────────

  function cacheElements() {
    els.hud = $('rps-hud');
    els.toggle = $('rps-toggle') || $('btn-tb-rps');
    els.heartPill = $('rps-heart-pill');
    els.hearts = $('rps-hearts-count');
    els.heartsFloat = $('rps-hearts-float');
    els.panel = $('rps-panel');
    els.close = $('rps-close');
    els.status = $('rps-status');
    els.playerPick = $('rps-player-pick');
    els.charPick = $('rps-char-pick');
    els.badge = $('rps-badge');
    els.badgeTitle = $('rps-badge-title');
    els.badgeDetail = $('rps-badge-detail');
    els.reward = $('rps-reward');
    els.rewardList = $('rps-reward-list');
    els.rewardSkip = $('rps-reward-skip');
    els.moveBtns = [];
    els.moveBtnMap = {};
    if (els.panel) {
      var list = els.panel.querySelectorAll('.rps-move-btn');
      for (var i = 0; i < list.length; i++) {
        els.moveBtns.push(list[i]);
        var mv = list[i].getAttribute('data-rps-move');
        if (mv) els.moveBtnMap[mv] = list[i];
      }
    }
  }

  function init() {
    if (state.initialized) return;
    state.initialized = true;
    cacheElements();
    state.hearts = readHearts();
    renderHearts();
    setButtonsDisabled(false);
    bindEvents();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // ─────────────────────────── Public API ───────────────────────────

  window.sparkleRPS = {
    config: CFG,
    open: open,
    close: close,
    toggle: toggle,
    isOpen: isOpen,
    playRound: playRound,
    beginWageredRound: beginWageredRound,
    pickReward: function (piece, family) { return pickReward(piece, family); },
    skipReward: function () {
      if (state.phase !== 'reward') return false;
      return completeReward(state.roundSeq, null, {});
    },
    getHearts: function () { return state.hearts | 0; },
    setHearts: setHearts,
    addHearts: addHearts,
    resetHearts: resetHearts,
    getEquippedItems: function () { return getEquippedItems(); },
    isBlockingAutoChat: function () {
      // Chỉ chặn auto-chat khi đang có ván chơi dở (tránh chen ngang câu thoại /
      // động tác của mini-game); lúc bảng mở nhưng rảnh vẫn để auto-chat bình thường.
      return !!state.busy || state.phase === 'gesture' || state.phase === 'reward';
    },
    resetPanelPosition: function () { userPos = null; if (isOpen()) positionPanel(); },
    isPanelMoved: function () { return !!userPos; },
    refresh: function () {
      renderHearts();
      if (isOpen()) positionPanel();
    },
    getState: function () {
      var r = state.round;
      var d = state.lastDialogue;
      return {
        panelOpen: state.panelOpen,
        phase: state.phase,
        busy: state.busy,
        hearts: state.hearts | 0,
        roundId: state.roundSeq,
        round: r ? {
          id: r.id,
          playerMove: r.playerMove,
          charMove: r.charMove,
          outcome: r.outcome,
          startedAt: r.startedAt,
          revealed: r.revealed,
          revealedAt: r.revealedAt,
          revealSource: r.revealSource,
          badgeShownAt: r.badgeShownAt,
          gestureStartedAt: r.gestureStartedAt,
          gestureDone: r.gestureDone,
          gestureDoneAt: r.gestureDoneAt,
          gestureDoneReason: r.gestureDoneReason,
          gestureAttempted: r.gestureAttempted,
          gesturePlayed: !!r.gesturePlayed,
          gestureSkipped: r.gestureSkipped,
          gestureError: r.gestureError,
          gestureVmd: r.gestureVmd,
          gestureDuration: r.gestureDuration,
          motionId: r.motionId,
          readyToFinish: r.readyToFinish,
          finished: r.finished,
          finishedAt: r.finishedAt,
          rewardItems: (r.rewardItems || []).map(function (x) { return { piece: x.piece, family: x.family, label: x.label }; }),
          rewardPicked: r.rewardPicked || null,
          rewardSkipped: !!r.rewardSkipped,
          wagerMode: r.wagerMode || 'normal'
        } : null,
        pickerItems: state.pickerItems.map(function (x) { return { piece: x.piece, family: x.family, label: x.label }; }),
        lastDialogue: d ? {
          kind: d.kind,
          status: d.status,
          text: d.text || '',
          speech: d.speech || '',
          expression: d.expression || '',
          source: d.source || '',
          startedAt: d.startedAt || 0,
          spokenAt: d.spokenAt || 0,
          context: d.context || null
        } : null
      };
    }
  };
})();

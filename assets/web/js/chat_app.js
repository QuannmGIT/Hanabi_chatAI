(function () {
  const CHAT_POS_KEY = 'sparkle_rust_chat_pos_v1';
  const CHAT_HIDDEN_KEY = 'sparkle_rust_chat_hidden_v1';
  const VIEW_MODE_KEY = 'sparkle_rust_view_mode';

  let viewMode = '2d'; // '2d' = Live2D PixiJS, '3d' = MMD Sparxie/Evanescia (three.js)
  let viewModeSwitching = false;
  let viewModeSwitchPromise = null;
  let viewModeSwitchTarget = null;
  let config = null;
  let chatHidden = false;
  let sending = false;
  let subtitleTimer = null;
  let audioCtx = null;
  let audioCtxIdleTimer = null;
  let currentAudio = null;
  let currentAudioUrl = null;
  let lipSyncRaf = 0;

  // Microphone recording + VAD state
  let micState = null;
  let micBusy = false;
  let healthPollTimer = null;
// Updated by pollVoiceStatus(): true when sparkle-rvc-rust.exe + models are present on disk.
let sparkleRvcReady = true;
let sparkleRvcStatusTimer = null;

  // Hit-test state for Win32 click-through
  let lastIgnored = null;
  let leaveTimer = null;
  let isPointerDown = false;
  let lastCursorPos = { x: -1, y: -1 };

  // Screenshot region-selection overlay + pending chat attachments (N.E.K.O style)
  let pendingScreenshots = [];
  const shotState = {
    active: false,
    busy: false,
    frameW: 0,
    frameH: 0,
    drag: null,
    rect: null,
  };

  function postIpc(payload) {
    try {
      if (window.ipc && typeof window.ipc.postMessage === 'function') {
        window.ipc.postMessage(JSON.stringify(payload));
      }
    } catch (_) {}
  }

  function applyIgnoreNow(ignore) {
    if (ignore !== lastIgnored) {
      lastIgnored = ignore;
      postIpc({ type: 'mouse', ignore: !!ignore });
    }
  }

  function sendIgnore(ignore) {
    if (!ignore) {
      if (leaveTimer) { clearTimeout(leaveTimer); leaveTimer = null; }
      applyIgnoreNow(false);
      return;
    }
    if (lastIgnored === true || leaveTimer) return;
    leaveTimer = setTimeout(() => {
      leaveTimer = null;
      if (!isPointerDown) applyIgnoreNow(true);
    }, 160);
  }

  // Interactive UI controls: global pointer handlers must never hijack them
  // (no preventDefault / stopPropagation / setPointerCapture on buttons).
  const UI_CONTROL_SELECTOR = 'button, a, input, select, textarea, label, [role="button"], .ui-interactive';
  function isUiControlTarget(target) {
    try { return !!(target && typeof target.closest === 'function' && target.closest(UI_CONTROL_SELECTOR)); } catch (_) { return false; }
  }

  function rectHit(el, x, y, pad = 0) {
    if (!el || el.classList.contains('hidden')) return false;
    const cs = window.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') < 0.02) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    return x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
  }

  function isInteractiveAt(x, y) {
    if (isPointerDown) return true;
    if (shotState.active || shotState.busy) return true;
    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return false;

    // 1. Open modals (Settings / Memories)
    const modals = document.querySelectorAll('.modal-backdrop:not(.hidden) .modal-card');
    for (const m of modals) {
      if (rectHit(m, x, y, 8)) return true;
    }

    // 2. Solid chat window rectangle (+10px safety margin)
    const chat = document.getElementById('chat-shell');
    if (!chatHidden && rectHit(chat, x, y, 10)) return true;

    // 3. Floating toolbar, game frame, quick interaction popup & subtitle pill
    if (rectHit(document.getElementById('sparkle-toolbar'), x, y, 10)) return true;
    // Khung trò chơi nhỏ (nút Kéo – Búa – Bao / Đoán Tay).
    if (rectHit(document.getElementById('sparkle-game-frame'), x, y, 10)) return true;
    // Đề nghị kèo cược (Thêm Cược): thiếu bước này Win32 coi vùng nút
    // "Nhận kèo" / "Từ chối" là xuyên chuột → không bấm được.
    if (rectHit(document.getElementById('wager-proposal'), x, y, 10)) return true;
    if (rectHit(document.getElementById('char-popup'), x, y, 8)) return true;
    if (rectHit(document.getElementById('action-panel'), x, y, 8)) return true;
    // Bảng Kéo – Búa – Bao (panel nổi + picker phần thưởng bên trong).
    if (rectHit(document.getElementById('rps-panel'), x, y, 8)) return true;
    // Bảng Đoán Tay (panel nổi + picker phần thưởng bên trong).
    if (rectHit(document.getElementById('guess-panel'), x, y, 8)) return true;
    // Bảng Ly Rượu Của Kẻ Ngốc (panel nổi + picker phần thưởng bên trong).
    if (rectHit(document.getElementById('fools-panel'), x, y, 8)) return true;
    // Modal của Ly Rượu (Đổi luật / Lấy đồ / Trả đồ / Sữa Hanabi): thiếu bước này
    // Win32 coi vùng nút modal là xuyên chuột → bấm không ăn.
    const foolsModals = document.querySelectorAll('.fools-rule-modal:not(.hidden)');
    for (const fm of foolsModals) {
      if (rectHit(fm, x, y, 0)) return true;
    }
    // Nút nổi "Về giữa" của mô hình 3D (tạo động, display:none khi ẩn).
    if (rectHit(document.getElementById('mmd-view-reset'), x, y, 8)) return true;
    if (rectHit(document.getElementById('subtitle-pill'), x, y, 6)) return true;

    // 3b. Bảng trang phục Sparkle (panel nổi + 2 nút "Trang phục" / chuyển 2D-3D)
    // Thiếu bước này thì Win32 coi vùng panel là xuyên chuột -> lúc bấm được lúc không.
    const outfitRoot = document.getElementById('sparxie-outfit-ui');
    if (outfitRoot) {
      if (rectHit(outfitRoot.querySelector('.spx-panel'), x, y, 8)) return true;
      if (rectHit(outfitRoot.querySelector('.spx-toggle'), x, y, 6)) return true;
      if (rectHit(outfitRoot.querySelector('.spx-mode-toggle'), x, y, 6)) return true;
    }

    // 4. Live2D / 3D character
    const av = activeAvatar();
    if (av && av.isPointHit(x, y, 16)) return true;

    return false;
  }

  function updateToolbarVisibility(x, y) {
    const tb = document.getElementById('sparkle-toolbar');
    const gf = document.getElementById('sparkle-game-frame');
    const av = activeAvatar();
    if (!tb || !av || !av.isVisible()) {
      if (tb) tb.classList.remove('visible');
      if (gf) {
        gf.classList.remove('visible');
        gf.setAttribute('aria-hidden', 'true');
      }
      return;
    }
    const r = av.getBoundsRect();
    if (!r) return;

    const padX = 12;
    const tbW = tb.offsetWidth || 250;
    const tbH = tb.offsetHeight || 42;
    const tbLeft = Math.min(Math.max(r.left + r.width / 2 - tbW / 2, padX), Math.max(padX, window.innerWidth - tbW - padX));
    const tbTop = Math.max(12, r.top - 46);
    tb.style.left = `${Math.round(tbLeft)}px`;
    tb.style.top = `${Math.round(tbTop)}px`;

    // Khung trò chơi nhỏ nằm cạnh thanh tác vụ (ưu tiên bên phải, kế đến bên trái,
    // cuối cùng mới xuống dưới) để không che mặt nhân vật.
    let frameRect = null;
    if (gf) {
      const gfW = gf.offsetWidth || 250;
      const gfH = gf.offsetHeight || 62;
      let gfLeft = tbLeft + tbW + 8;
      let gfTop = tbTop + Math.max(0, (tbH - gfH) / 2);
      if (gfLeft + gfW > window.innerWidth - padX) {
        const altLeft = tbLeft - 8 - gfW;
        if (altLeft >= padX) {
          gfLeft = altLeft;
        } else {
          gfLeft = Math.min(Math.max(tbLeft + (tbW - gfW) / 2, padX), Math.max(padX, window.innerWidth - gfW - padX));
          gfTop = tbTop + tbH + 8;
        }
      }
      gfTop = Math.min(Math.max(8, gfTop), Math.max(8, window.innerHeight - gfH - 8));
      gf.style.left = `${Math.round(gfLeft)}px`;
      gf.style.top = `${Math.round(gfTop)}px`;
      frameRect = { left: gfLeft, top: gfTop, right: gfLeft + gfW, bottom: gfTop + gfH };
    }

    let overFrame = false;
    if (frameRect) {
      overFrame = x >= frameRect.left - 12 && x <= frameRect.right + 12 &&
        y >= frameRect.top - 12 && y <= frameRect.bottom + 12;
    }
    const nearChar = !!micState || micBusy || overFrame ||
      (x >= r.left - 36 && x <= r.right + 36 && y >= r.top - 62 && y <= r.bottom + 24);
    tb.classList.toggle('visible', nearChar);
    if (gf) {
      gf.classList.toggle('visible', nearChar);
      gf.setAttribute('aria-hidden', nearChar ? 'false' : 'true');
    }
  }

  // Called at 40Hz from Rust's Win32 GetCursorPos poller!
  window.__sparkleCursor = function (x, y) {
    lastCursorPos.x = x;
    lastCursorPos.y = y;
    const av = activeAvatar();
    if (av && av.isVisible()) {
      av.updateEyeTrack(x, y);
    }
    updateToolbarVisibility(x, y);
    sendIgnore(!isInteractiveAt(x, y));
  };

  function refreshIgnoreAtLastCursor() {
    if (lastCursorPos.x >= 0 && lastCursorPos.y >= 0) {
      sendIgnore(!isInteractiveAt(lastCursorPos.x, lastCursorPos.y));
    } else {
      sendIgnore(false);
    }
  }
  // Dùng khi UI nổi (vd. bảng trang phục) vừa đổi kích thước/vị trí dưới con trỏ hiện tại.
  window.__sparkleRefreshIgnore = refreshIgnoreAtLastCursor;

  window.addEventListener('pointerdown', (e) => {
    if (isUiControlTarget(e && e.target)) return; // UI controls handle their own clicks
    isPointerDown = true; sendIgnore(false);
  }, true);
  window.addEventListener('pointerup', (e) => {
    isPointerDown = false;
    sendIgnore(!isInteractiveAt(e.clientX, e.clientY));
  }, true);
  window.addEventListener('blur', () => { isPointerDown = false; });

  // Draggable Chat Window
  function applyChatPos(left, top, save) {
    const shell = document.getElementById('chat-shell');
    if (!shell) return;
    const vw = window.innerWidth || 1920;
    const vh = window.innerHeight || 1080;
    const w = shell.offsetWidth || 380;
    const h = shell.offsetHeight || 510;
    const cl = Math.min(Math.max(Math.round(left), 10), Math.max(10, vw - w - 10));
    const ct = Math.min(Math.max(Math.round(top), 10), Math.max(10, vh - h - 10));
    shell.style.left = `${cl}px`;
    shell.style.top = `${ct}px`;
    shell.style.bottom = 'auto';
    if (save) {
      try { localStorage.setItem(CHAT_POS_KEY, JSON.stringify({ left: cl, top: ct })); } catch (_) {}
    }
  }

  function initChatDrag() {
    const shell = document.getElementById('chat-shell');
    const header = document.getElementById('chat-header');
    if (!shell || !header) return;

    try {
      const saved = JSON.parse(localStorage.getItem(CHAT_POS_KEY) || 'null');
      if (saved && typeof saved.left === 'number' && typeof saved.top === 'number') {
        applyChatPos(saved.left, saved.top, false);
      }
    } catch (_) {}

    let drag = null;
    header.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || isUiControlTarget(e.target)) return;
      const r = shell.getBoundingClientRect();
      drag = { sx: e.clientX, sy: e.clientY, ol: r.left, ot: r.top, pid: e.pointerId };
      shell.classList.add('dragging');
      try { header.setPointerCapture(e.pointerId); } catch (_) {}
    });

    window.addEventListener('pointermove', (e) => {
      if (!drag) return;
      applyChatPos(drag.ol + (e.clientX - drag.sx), drag.ot + (e.clientY - drag.sy), false);
    });

    window.addEventListener('pointerup', () => {
      if (!drag) return;
      const r = shell.getBoundingClientRect();
      try { header.releasePointerCapture(drag.pid); } catch (_) {}
      drag = null;
      shell.classList.remove('dragging');
      applyChatPos(r.left, r.top, true);
    });
  }

  function setChatHidden(hidden) {
    chatHidden = !!hidden;
    const shell = document.getElementById('chat-shell');
    if (shell) shell.classList.toggle('hidden', chatHidden);
    try { localStorage.setItem(CHAT_HIDDEN_KEY, chatHidden ? '1' : '0'); } catch (_) {}
  }

  function activeCharacter() {
    try {
      return (window.sparkleCharacters && typeof window.sparkleCharacters.getActive === 'function')
        ? window.sparkleCharacters.getActive()
        : null;
    } catch (_) {
      return null;
    }
  }

  // ────────────────────── Chế độ xem 2D / 3D ──────────────────────
  // Nhân vật dùng model 3D MMD: Sparkle (Sparxie PMX) và Evanescia (thẻ 3D-only).
  // Nhân vật khác luôn dùng Live2D 2D.
  function isEvanesciaChar(ch) {
    if (!ch) return false;
    const name = String(ch.name || '').toLowerCase();
    const id = String(ch.id || '').toLowerCase();
    const mmd = String(ch.mmd_model || '').toLowerCase();
    const url = String(ch.model_url || '').toLowerCase();
    return id === 'evanescia' || mmd === 'evanescia' || name === 'evanescia' || url.indexOf('evanescia') !== -1;
  }

  function canUse3D() {
    const ch = activeCharacter();
    if (!ch) return true; // chưa tải xong danh sách: mặc định là Sparkle
    if (isEvanesciaChar(ch)) return true;
    const name = String(ch.name || '').toLowerCase();
    const id = String(ch.id || '').toLowerCase();
    const url = String(ch.model_url || '').toLowerCase();
    return name.indexOf('sparkle') !== -1 || id.indexOf('sparkle') !== -1 || url.indexOf('sparkle') !== -1;
  }

  // Khoá model 3D tương ứng nhân vật đang hoạt động ('sparkle' | 'evanescia').
  function activeModelKey() {
    const ch = activeCharacter();
    return isEvanesciaChar(ch) ? 'evanescia' : 'sparkle';
  }

  function activeAvatar() {
    if (viewMode === '3d' && window.sparkleMMD) return window.sparkleMMD;
    return window.sparkleLive2D;
  }

  function loadSavedViewMode() {
    try {
      const v = localStorage.getItem(VIEW_MODE_KEY);
      if (v === '3d' || v === '2d') return v;
    } catch (_) {}
    return '2d';
  }

  function persistViewMode(mode) {
    try { localStorage.setItem(VIEW_MODE_KEY, mode); } catch (_) {}
  }

  function updateModeButton() {
    // Nút chuyển 2D/3D + nút Trang phục đã được đưa ra khỏi thanh toolbar nổi
    // (giờ nằm ở cụm nút riêng của bảng Sparkle / #sparxie-outfit-ui).
    // Giữ hàm rỗng để các nơi gọi cũ (sparkleApp.updateModeButton) không lỗi.
  }

  function dispatchViewMode() {
    updateModeButton();
    try {
      window.dispatchEvent(new CustomEvent('sparkle:view-mode', { detail: { mode: viewMode } }));
    } catch (_) {}
  }

  function setViewMode(mode) {
    const target = mode === '3d' ? '3d' : '2d';
    // Cuộc gọi chồng lấn (vd. boot() và applyActiveToUi() cùng lúc khi khởi động):
    // dùng chung promise của lần chuyển đang chạy thay vì trả về false.
    if (viewModeSwitchPromise) {
      if (target === viewModeSwitchTarget) return viewModeSwitchPromise;
      return Promise.resolve(false);
    }
    if (target === '3d' && (!canUse3D() || !window.sparkleMMD)) return Promise.resolve(false);
    if (target === '2d' && !window.sparkleLive2D) return Promise.resolve(false);
    viewModeSwitching = true;
    viewModeSwitchTarget = target;
    const run = (async function () {
      try {
        if (target === '3d') {
          // Giải phóng Live2D (Pixi app + WebGL + texture) trước khi nạp model 3D.
          try { if (window.sparkleLive2D.destroy) window.sparkleLive2D.destroy(); } catch (_) {}
          viewMode = '3d';
          let loaded = false;
          try {
            if (typeof window.sparkleMMD.setModel === 'function') {
              await window.sparkleMMD.setModel(activeModelKey());
            }
            await window.sparkleMMD.init();
            loaded = !!(window.sparkleMMD.isLoaded && window.sparkleMMD.isLoaded());
          } catch (e) {
            console.warn('[Sparkle] 3D init failed:', e);
          }
          if (!loaded) {
            throw new Error((window.sparkleMMD.getLastError && window.sparkleMMD.getLastError()) || '3d_load_failed');
          }
          persistViewMode('3d');
          dispatchViewMode();
          return true;
        }
        // Chuyển về 2D: giải phóng hoàn toàn renderer 3D rồi nạp lại Live2D.
        viewMode = '2d';
        try { if (window.sparkleMMD && window.sparkleMMD.dispose) window.sparkleMMD.dispose(); } catch (_) {}
        persistViewMode('2d');
        if (!isEvanesciaChar(activeCharacter())) {
          // Evanescia chỉ có model 3D: không nạp Live2D (tránh tải nhầm file .pmx).
          try { await window.sparkleLive2D.init(); } catch (e) { console.warn('[Sparkle] 2D init failed:', e); }
        }
        dispatchViewMode();
        return true;
      } catch (err) {
        console.warn('[Sparkle] Chuyển chế độ 2D/3D thất bại:', err && err.message ? err.message : err);
        if (target === '3d') {
          viewMode = '2d';
          try { if (window.sparkleMMD && window.sparkleMMD.dispose) window.sparkleMMD.dispose(); } catch (_) {}
          persistViewMode('2d');
          if (!isEvanesciaChar(activeCharacter())) {
            try { if (window.sparkleLive2D) await window.sparkleLive2D.init(); } catch (_) {}
          }
          dispatchViewMode();
          showSubtitle('⚠ Không tải được mô hình 3D — đã quay lại 2D.', true, 3500);
        }
        return false;
      } finally {
        viewModeSwitching = false;
        viewModeSwitchPromise = null;
        viewModeSwitchTarget = null;
      }
    })();
    // Nếu nhánh chuyển hoàn tất đồng bộ (vd. Evanescia về 2D không nạp Live2D),
    // finally đã chạy và reset viewModeSwitching: không được giữ lại promise cũ
    // (nếu không các lần chuyển chế độ sau sẽ bị chặn mãi).
    if (viewModeSwitching) viewModeSwitchPromise = run;
    return run;
  }

  function toggleViewMode() {
    return setViewMode(viewMode === '3d' ? '2d' : '3d');
  }

  async function refreshModeUi() {
    if (viewMode === '3d' && !canUse3D()) {
      await setViewMode('2d');
      return;
    }
    if (viewMode === '3d' && canUse3D() && window.sparkleMMD && typeof window.sparkleMMD.setModel === 'function') {
      const want = activeModelKey();
      const cur = typeof window.sparkleMMD.getModelKey === 'function'
        ? window.sparkleMMD.getModelKey()
        : (typeof window.sparkleMMD.getActiveModelKey === 'function' ? window.sparkleMMD.getActiveModelKey() : 'sparkle');
      if (cur !== want) {
        try {
          await window.sparkleMMD.setModel(want);
        } catch (e) {
          console.warn('[Sparkle] Đổi model 3D thất bại:', e && e.message ? e.message : e);
        }
      }
    }
    updateModeButton();
  }

  function toggleOutfitPanel() {
    if (viewMode !== '3d') {
      showSubtitle('👗 Bảng trang phục chỉ dùng ở chế độ 3D — nhấn nút 2D/3D để chuyển.', true, 3200);
      return;
    }
    const root = document.getElementById('sparxie-outfit-ui');
    if (!root) return;
    const toggle = root.querySelector('.spx-toggle');
    if (toggle && !toggle.classList.contains('spx-hidden')) {
      toggle.click();
    }
  }

  function avatarSetMouth(open, form = 0) {
    const av = activeAvatar();
    if (!av) return;
    if (typeof av.setMouth === 'function') av.setMouth(open, form);
    else if (typeof av.setMouthOpen === 'function') av.setMouthOpen(open);
  }

  function avatarTriggerPose(pose) {
    const av = activeAvatar();
    if (!av) return;
    if (typeof av.triggerPose === 'function') av.triggerPose(pose);
    else if (typeof av.triggerExpression === 'function') av.triggerExpression(pose);
  }

  function currentCharName() {
    const ch = activeCharacter();
    return (ch && ch.name) || (config && config.character_name) || 'Nhân vật';
  }

  function showSubtitle(text, forceShow = false, durationMs = null, speakerName = null) {
    const pill = document.getElementById('subtitle-pill');
    if (!pill || (!chatHidden && !forceShow)) return;
    const speakerEl = document.getElementById('subtitle-speaker');
    const textEl = document.getElementById('subtitle-text');
    if (speakerEl) speakerEl.textContent = speakerName || currentCharName();
    if (textEl) textEl.textContent = text;
    else pill.textContent = text;
    const av = activeAvatar();
    if (av && av.isVisible()) {
      const r = av.getBoundsRect();
      if (r) {
        pill.style.left = `${Math.round(Math.min(Math.max(r.left - 30, 16), window.innerWidth - 340))}px`;
        pill.style.top = `${Math.round(Math.max(16, r.top - 84))}px`;
      }
    } else {
      pill.style.left = `${Math.round(Math.max(16, window.innerWidth - 360))}px`;
      pill.style.top = `${Math.round(Math.max(16, window.innerHeight - 160))}px`;
    }
    pill.classList.remove('hidden');
    clearTimeout(subtitleTimer);
    if (durationMs !== 0) {
      const ms = durationMs || Math.min(12000, Math.max(4500, text.length * 95));
      subtitleTimer = setTimeout(() => pill.classList.add('hidden'), ms);
    }
  }

  function hideSubtitle() {
    const pill = document.getElementById('subtitle-pill');
    clearTimeout(subtitleTimer);
    if (pill) pill.classList.add('hidden');
  }

  function setMicUiState(mode) {
    const tb = document.getElementById('sparkle-toolbar');
    const btns = [document.getElementById('btn-tb-mic'), document.getElementById('chat-mic')];
    if (tb) tb.classList.toggle('recording', mode === 'recording' || mode === 'processing');
    for (const b of btns) {
      if (!b) continue;
      b.classList.toggle('recording', mode === 'recording');
      b.classList.toggle('processing', mode === 'processing');
      b.textContent = mode === 'recording' ? '⏹' : (mode === 'processing' ? '⏳' : '🎤');
    }
  }

  function encodeWav16kMono(chunks, srcSampleRate) {
    let totalLen = 0;
    for (const c of chunks) totalLen += c.length;
    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }

    // Downsample cleanly to 16000 Hz mono
    const targetSr = 16000;
    let mono16k = merged;
    if (srcSampleRate !== targetSr && merged.length > 0) {
      const ratio = srcSampleRate / targetSr;
      const outLen = Math.max(1, Math.round(merged.length / ratio));
      mono16k = new Float32Array(outLen);
      for (let i = 0; i < outLen; i++) {
        const start = Math.floor(i * ratio);
        const end = Math.min(merged.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
        let sum = 0;
        for (let k = start; k < end; k++) sum += merged[k];
        mono16k[i] = sum / (end - start);
      }
    }

    const buf = new ArrayBuffer(44 + mono16k.length * 2);
    const view = new DataView(buf);
    const writeStr = (pos, s) => { for (let i = 0; i < s.length; i++) view.setUint8(pos + i, s.charCodeAt(i)); };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + mono16k.length * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, targetSr, true);
    view.setUint32(28, targetSr * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, mono16k.length * 2, true);
    for (let i = 0; i < mono16k.length; i++) {
      const s = Math.max(-1, Math.min(1, mono16k[i]));
      view.setInt16(44 + i * 2, Math.round(s * 32767), true);
    }
    return new Blob([buf], { type: 'audio/wav' });
  }

  async function startMicRecording() {
    if (micState || micBusy) return;
    stopCurrentSpeech();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showSubtitle('⚠ WebView không hỗ trợ thu âm Micro.', true, 4000);
      return;
    }

    // Pre-warm lazy Rust Vietnamese ASR in background while user speaks (0 MB idle RAM, 0ms post-speech wait!)
    fetch('/api/stt/warmup', { method: 'POST' }).catch(() => {});

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      const AC = window.AudioContext || window.webkitAudioContext;
      const recCtx = new AC();
      if (recCtx.state === 'suspended') await recCtx.resume().catch(() => {});
      const src = recCtx.createMediaStreamSource(stream);
      const proc = recCtx.createScriptProcessor(4096, 1, 1);

      const st = {
        stream,
        ctx: recCtx,
        src,
        proc,
        chunks: [],
        sampleRate: recCtx.sampleRate || 48000,
        spoke: false,
        lastVoiceTs: Date.now(),
        startedAt: Date.now(),
        maxTimer: null,
      };
      micState = st;
      setMicUiState('recording');
      showSubtitle('🎤 Đang nghe... Nói xong mình tự gửi (hoặc nhấn ⏹ để dừng)', true, 0);

      proc.onaudioprocess = (ev) => {
        if (micState !== st) return;
        const input = ev.inputBuffer.getChannelData(0);
        const copy = new Float32Array(input.length);
        copy.set(input);
        st.chunks.push(copy);

        // Simple energy VAD for hands-free auto-send after user finishes speaking
        let sum = 0;
        for (let i = 0; i < copy.length; i++) sum += copy[i] * copy[i];
        const rms = Math.sqrt(sum / copy.length);
        const now = Date.now();
        if (rms > 0.015) {
          st.spoke = true;
          st.lastVoiceTs = now;
        } else if (st.spoke && now - st.lastVoiceTs > 1350 && now - st.startedAt > 900) {
          stopMicRecording(false);
        }
      };

      // Connect through silent gain node so ScriptProcessor fires without mic feedback
      const muteGain = recCtx.createGain();
      muteGain.gain.value = 0;
      src.connect(proc);
      proc.connect(muteGain);
      muteGain.connect(recCtx.destination);
      st.muteGain = muteGain;

      st.maxTimer = setTimeout(() => {
        if (micState === st) stopMicRecording(false);
      }, 14000);
    } catch (err) {
      micState = null;
      setMicUiState('idle');
      showSubtitle(`⚠ Không mở được Micro: ${err.message || err}`, true, 4500);
    }
  }

  async function stopMicRecording(cancelOnly = false) {
    const st = micState;
    if (!st) return;
    micState = null;
    clearTimeout(st.maxTimer);

    try { st.proc.disconnect(); } catch (_) {}
    try { st.src.disconnect(); } catch (_) {}
    try { if (st.muteGain) st.muteGain.disconnect(); } catch (_) {}
    try { st.stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
    try { await st.ctx.close(); } catch (_) {}

    if (cancelOnly || !st.chunks.length) {
      setMicUiState('idle');
      hideSubtitle();
      return;
    }

    micBusy = true;
    setMicUiState('processing');
    showSubtitle('✨ Đang nhận diện giọng nói tiếng Việt...', true, 0);

    try {
      const wavBlob = encodeWav16kMono(st.chunks, st.sampleRate);
      const resp = await fetch('/api/stt', {
        method: 'POST',
        headers: { 'Content-Type': 'audio/wav' },
        body: wavBlob,
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        showSubtitle(`⚠ ${data.error || 'Lỗi nhận diện giọng nói'}`, true, 4000);
      } else {
        const text = (data.text || '').trim();
        if (!text) {
          showSubtitle('🎤 Chưa nghe rõ lời cậu, thử nói lại nhé!', true, 3000);
        } else {
          showSubtitle(`🗣️ "${text}"`, true, 2200);
          sendMessage(text);
        }
      }
    } catch (e) {
      showSubtitle(`⚠ Lỗi STT: ${e.message}`, true, 4000);
    } finally {
      micBusy = false;
      setMicUiState('idle');
    }
  }

  function toggleMic() {
    if (micState) {
      stopMicRecording(false);
    } else if (!micBusy) {
      startMicRecording();
    }
  }

  // Audio playback + real-time Web Audio API Lip-Sync + 30s AI Auto-Unload trigger!
  function scheduleAudioCtxRelease() {
    clearTimeout(audioCtxIdleTimer);
    const delayMs = Math.max(2000, ((config && config.ai_unload_seconds != null) ? config.ai_unload_seconds : 30) * 1000);
    audioCtxIdleTimer = setTimeout(() => {
      if (!currentAudio && !micState && audioCtx) {
        try { audioCtx.close(); } catch (_) {}
        audioCtx = null;
      }
    }, delayMs);
  }

  function notifySpeechEnded() {
    fetch('/api/ai/speech-ended', { method: 'POST' }).catch(() => {});
    scheduleAudioCtxRelease();
  }

  // Preview playback for the "Test giọng VieNeu-Rust" action: plays the returned WAV
  // through an AnalyserNode so mouth lip-sync (a/i/u/e/o) can be verified visually.
  let testPreviewAudio = null;
  let testPreviewRaf = 0;
  async function previewTestWav(base64) {
    stopCurrentSpeech();
    if (testPreviewAudio) { try { testPreviewAudio.pause(); } catch (_) {} testPreviewAudio = null; }
    if (testPreviewRaf) { cancelAnimationFrame(testPreviewRaf); testPreviewRaf = 0; }
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') await audioCtx.resume().catch(() => {});
    const audio = new Audio(`data:audio/wav;base64,${base64}`);
    audio.volume = config ? (config.voice_volume ?? 0.92) : 0.92;
    testPreviewAudio = audio;
    let analyser = null;
    let timeData = null;
    let freqData = null;
    if (audioCtx) {
      try {
        const src = audioCtx.createMediaElementSource(audio);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.55;
        timeData = new Uint8Array(analyser.frequencyBinCount);
        freqData = new Uint8Array(analyser.frequencyBinCount);
        src.connect(analyser);
        analyser.connect(audioCtx.destination);
      } catch (_) {}
    }
    const fakeEntry = { id: 'vieneu-test', text: 'Test giọng VieNeu-Rust', speech: 'Test giọng VieNeu-Rust', speak: true };
    const endPreview = () => {
      if (testPreviewRaf) { cancelAnimationFrame(testPreviewRaf); testPreviewRaf = 0; }
      avatarSetMouth(0, 0);
      dispatchSpeechEvent('sparkle:speech-end', fakeEntry, { finished: true, tts: true, preview: true });
      if (testPreviewAudio === audio) testPreviewAudio = null;
    };
    audio.addEventListener('ended', endPreview, { once: true });
    audio.addEventListener('error', endPreview, { once: true });
    dispatchSpeechEvent('sparkle:speech-start', fakeEntry, { tts: true, preview: true });
    try { await audio.play(); } catch (_) { endPreview(); return; }
    const lip = () => {
      if (testPreviewAudio !== audio || audio.paused || audio.ended) {
        avatarSetMouth(0, 0);
        testPreviewRaf = 0;
        return;
      }
      if (analyser && timeData) {
        analyser.getByteTimeDomainData(timeData);
        let sum = 0;
        for (let i = 0; i < timeData.length; i++) {
          const v = (timeData[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / timeData.length);
        const open = Math.min(1, Math.max(0, (rms - 0.014) * 5.1));
        let form = 0;
        if (open > 0.025 && freqData) {
          analyser.getByteFrequencyData(freqData);
          let lowBand = 0;
          for (let b = 3; b <= 9 && b < freqData.length; b++) lowBand += freqData[b];
          lowBand /= 7;
          let highBand = 0;
          for (let b = 12; b <= 34 && b < freqData.length; b++) highBand += freqData[b];
          highBand /= 23;
          const ratio = (highBand - lowBand * 0.72) / (highBand + lowBand + 1);
          form = Math.min(0.92, Math.max(-0.88, ratio * 1.75 + 0.14));
        }
        avatarSetMouth(open, form);
      }
      testPreviewRaf = requestAnimationFrame(lip);
    };
    testPreviewRaf = requestAnimationFrame(lip);
  }

  // ─────────────────────────── Sequential speech queue ───────────────────────────
  // Every spoken line (chat replies, outfit/extras reactions, reminders, auto-chat,
  // greetings, replays) goes through one FIFO queue. A line's subtitle, expression
  // and bounce appear when that line actually starts; the next line begins only
  // after the current one finishes (audio 'ended'/'error', or an estimated
  // duration when voice is off / TTS fails).
  const speechQueue = [];
  let speechActive = null;
  let speechSeq = 0;

  // ───────────────────── Prebuilt fixed-line voice assets ─────────────────────
  // Every deterministic/non-chat line (greeting, outfit/extras reactions, local
  // auto-chat, mini-game local fallbacks, wager fallbacks...) is pre-rendered offline
  // by `sparkle-rvc-rust --prerender` (VieNeu-TTS-Rust -> Sparkle RVC v2 with
  // f0 in [-2..0], index_rate=1.0, protect=0.0) into assets/voice/sparkle_prebuilt/.
  // The speech queue plays those WAVs directly (zero /api/tts / RVC call); only
  // dynamic chat/LLM lines fall through to the live `/api/tts` pipeline.
  const PREBUILT_VOICE_BASE = '/assets/voice/sparkle_prebuilt';
  let prebuiltManifest = null;
  let prebuiltManifestPromise = null;
  const prebuiltVoiceStats = {
    hits: 0,
    misses: 0,
    lastKey: '',
    lastFile: '',
  };
  // Disk cache for dynamic (chat/LLM) lines: consulted only after a prebuilt miss and
  // before `/api/tts`, so repeated dynamic lines replay without spawning TTS/RVC.
  const voiceCacheStats = {
    lookups: 0,
    hits: 0,
    misses: 0,
    lastKey: '',
    lastFile: '',
  };

  function normalizePrebuiltKey(text) {
    return String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  }

  // FNV-1a 64-bit (must match `fnv1a64_hex` in sparkle-rvc-rust/src/main.rs).
  function fnv1a64Hex(str) {
    let h = 0xcbf29ce484222325n;
    const prime = 0x100000001b3n;
    const mask = 0xffffffffffffffffn;
    const bytes = new TextEncoder().encode(String(str || ''));
    for (let i = 0; i < bytes.length; i++) {
      h ^= BigInt(bytes[i]);
      h = (h * prime) & mask;
    }
    return h.toString(16).padStart(16, '0');
  }

  function ensurePrebuiltManifest() {
    if (prebuiltManifest) return Promise.resolve(prebuiltManifest);
    if (!prebuiltManifestPromise) {
      prebuiltManifestPromise = fetch(PREBUILT_VOICE_BASE + '/manifest.json', { cache: 'no-store' })
        .then((resp) => (resp && resp.ok ? resp.json() : null))
        .then((data) => {
          if (data && data.entries && typeof data.entries === 'object') {
            prebuiltManifest = data;
            return prebuiltManifest;
          }
          prebuiltManifestPromise = null;
          return null;
        })
        .catch(() => {
          prebuiltManifestPromise = null;
          return null;
        });
    }
    return prebuiltManifestPromise;
  }

  async function getPrebuiltEntry(speech) {
    const manifest = await ensurePrebuiltManifest();
    if (!manifest || !manifest.entries) {
      prebuiltVoiceStats.misses++;
      return null;
    }
    const key = fnv1a64Hex(normalizePrebuiltKey(speech));
    const entry = manifest.entries[key];
    if (!entry || !entry.file) {
      prebuiltVoiceStats.misses++;
      return null;
    }
    prebuiltVoiceStats.lastKey = key;
    prebuiltVoiceStats.lastFile = entry.file;
    return Object.assign({ key: key }, entry);
  }

  function getPrebuiltVoiceStatus() {
    const packs = prebuiltManifest && Array.isArray(prebuiltManifest.packs)
      ? prebuiltManifest.packs.map((p) => ({
          id: p.id,
          name: p.name,
          count: p.count,
          wav_dir: p.wav_dir,
        }))
      : [];
    return {
      loaded: !!prebuiltManifest,
      entries: prebuiltManifest && prebuiltManifest.entries
        ? Object.keys(prebuiltManifest.entries).length
        : 0,
      packs: packs,
      packCount: packs.length,
      hits: prebuiltVoiceStats.hits,
      misses: prebuiltVoiceStats.misses,
      lastKey: prebuiltVoiceStats.lastKey,
      lastFile: prebuiltVoiceStats.lastFile,
    };
  }

  async function lookupVoiceCache(speech, emotion) {
    const text = String(speech == null ? '' : speech).trim();
    if (!text) return null;
    voiceCacheStats.lookups++;
    try {
      const body = { text: text };
      if (emotion != null && String(emotion).trim()) body.emotion = String(emotion).trim();
      const resp = await fetch('/api/voice-cache', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store',
      });
      if (!resp || !resp.ok) {
        voiceCacheStats.misses++;
        return null;
      }
      const ct = String(resp.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('audio/')) {
        voiceCacheStats.misses++;
        return null;
      }
      const blob = await resp.blob();
      if (!blob || blob.size < 100) {
        voiceCacheStats.misses++;
        return null;
      }
      const url = URL.createObjectURL(blob);
      const key = resp.headers.get('x-voice-cache-key') || '';
      const sr = Number(resp.headers.get('x-sample-rate')) || 48000;
      voiceCacheStats.hits++;
      voiceCacheStats.lastKey = key;
      voiceCacheStats.lastFile = 'voice_cache/' + key + '.wav';
      return { key: key, url: url, sample_rate: sr, cached: true };
    } catch (_) {
      voiceCacheStats.misses++;
      return null;
    }
  }

  function getVoiceCacheStatus() {
    return {
      lookups: voiceCacheStats.lookups,
      hits: voiceCacheStats.hits,
      misses: voiceCacheStats.misses,
      lastKey: voiceCacheStats.lastKey,
      lastFile: voiceCacheStats.lastFile,
    };
  }

  ensurePrebuiltManifest().catch(() => {});

  function estimateSpeechMs(text) {
    const len = String(text || '').replace(/\s+/g, ' ').trim().length;
    return Math.max(1200, Math.min(12000, Math.round(len * 62)));
  }

  function voicePlaybackEnabled() {
    return !config || !!config.voice_enabled;
  }

  function speechEntrySummary(entry) {
    if (!entry) return null;
    return {
      id: entry.id,
      text: entry.text || '',
      speech: entry.speech || '',
      expression: entry.expression || null,
      queuedAt: entry.queuedAt,
      startedAt: entry.startedAt || 0,
      prebuilt: !!entry._prebuilt,
      cached: !!entry._cachedVoice,
    };
  }

  function getSpeechQueue() {
    const items = [];
    if (speechActive) items.push(speechEntrySummary(speechActive));
    for (const e of speechQueue) items.push(speechEntrySummary(e));
    return {
      speaking: !!speechActive,
      isSpeaking: !!speechActive,
      active: speechEntrySummary(speechActive),
      activeStartedAt: speechActive ? speechActive.startedAt : 0,
      pending: speechQueue.map(speechEntrySummary),
      length: items.length,
      items,
    };
  }

  function isSpeakingNow() {
    return !!speechActive;
  }

  function stopLipSync() {
    if (lipSyncRaf) {
      cancelAnimationFrame(lipSyncRaf);
      lipSyncRaf = 0;
    }
  }

  function revokeAudioUrl(url) {
    if (!url) return;
    try { URL.revokeObjectURL(url); } catch (_) {}
  }

  // Báo cho ExpressionController (Face Rig) & các module khác biết dòng thoại
  // bắt đầu / kết thúc. detail.tts = dòng này có thực sự phát giọng hay không.
  function dispatchSpeechEvent(type, entry, extra) {
    try {
      const detail = Object.assign({
        id: entry ? entry.id : null,
        text: entry ? (entry.text || '') : '',
        tts: !!(entry && entry.speak !== false && voicePlaybackEnabled()),
      }, extra || {});
      window.dispatchEvent(new CustomEvent(type, { detail }));
    } catch (_) {}
  }

  function stopActiveSpeech(notifyBackend) {
    const entry = speechActive;
    if (!entry) return false;
    speechActive = null;
    dispatchSpeechEvent('sparkle:speech-end', entry, { aborted: true });
    if (entry) entry._spoke = false;
    if (typeof entry._abort === 'function') {
      try { entry._abort(); } catch (_) {}
    }
    stopLipSync();
    const audio = entry._audio;
    const url = entry._url;
    const mediaCleanup = entry._mediaCleanup;
    const hadAudio = (!!audio && !(audio.ended || audio.paused)) || !!entry._streamPlaying;
    entry._audio = null;
    entry._url = null;
    entry._mediaCleanup = null;
    entry._streamPlaying = false;
    if (audio) { try { audio.pause(); } catch (_) {} }
    if (typeof mediaCleanup === 'function') { try { mediaCleanup(); } catch (_) {} }
    if (currentAudio === audio) currentAudio = null;
    if (currentAudioUrl === url) currentAudioUrl = null;
    revokeAudioUrl(url);
    avatarSetMouth(0, 0);
    if (hadAudio) {
      if (entry._prebuilt || entry._cachedVoice) scheduleAudioCtxRelease();
      else if (notifyBackend) notifySpeechEnded();
    }
    return true;
  }

  // keepQueue=true: stop only the line that is playing and continue with the
  // next queued line. Default clears the whole queue.
  function stopCurrentSpeech(notifyBackend = true, keepQueue = false) {
    stopActiveSpeech(notifyBackend);
    if (!keepQueue) {
      for (const entry of speechQueue.splice(0)) {
        if (entry && typeof entry._abort === 'function') { try { entry._abort(); } catch (_) {} }
      }
    }
    avatarSetMouth(0, 0);
    if (keepQueue) setTimeout(pumpSpeechQueue, 0);
  }

  function enqueueSpeech(item) {
    if (!item) return null;
    const entry = Object.assign({}, item);
    entry.id = ++speechSeq;
    entry.queuedAt = Date.now();
    entry.text = String(entry.text == null ? '' : entry.text).trim();
    entry.speech = String(entry.speech != null ? entry.speech : entry.text).trim();
    if (!entry.text && !entry.speech) return null;
    speechQueue.push(entry);
    pumpSpeechQueue();
    return entry.id;
  }

  function pumpSpeechQueue() {
    if (speechActive) return;
    const next = speechQueue.shift();
    if (!next) return;
    speechActive = next;
    next.startedAt = Date.now();
    runSpeechEntry(next);
  }

  async function runSpeechEntry(entry) {
    let finished = false;
    let fallbackTimer = null;
    let abortExtra = null;
    const entryWillVoice = entry.speak !== false && voicePlaybackEnabled();
    const clearFallback = () => {
      if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
    };
    const cleanupMedia = () => {
      const audio = entry._audio;
      const url = entry._url;
      const cleanupNodes = entry._mediaCleanup;
      entry._audio = null;
      entry._url = null;
      entry._mediaCleanup = null;
      if (audio) { try { audio.pause(); } catch (_) {} }
      if (typeof cleanupNodes === 'function') { try { cleanupNodes(); } catch (_) {} }
      if (currentAudio === audio) currentAudio = null;
      if (currentAudioUrl === url) currentAudioUrl = null;
      revokeAudioUrl(url);
      stopLipSync();
      avatarSetMouth(0, 0);
    };
    const finish = () => {
      if (finished) return;
      finished = true;
      clearFallback();
      const hadAudio = !!entry._audio || !!entry._hadStreamAudio || !!entry._streamPlaying;
      if (typeof abortExtra === 'function') { try { abortExtra(); } catch (_) {} abortExtra = null; }
      entry._streamPlaying = false;
      cleanupMedia();
      if (speechActive === entry) {
        speechActive = null;
        dispatchSpeechEvent('sparkle:speech-end', entry, { finished: true, tts: entryWillVoice });
        if (hadAudio) {
          // Prebuilt + disk-cached WAVs never call backend TTS/RVC, so they must not reset
          // the server's speech/activity state (that would delay VRAM idle unload).
          if (entry._prebuilt || entry._cachedVoice) scheduleAudioCtxRelease();
          else notifySpeechEnded();
        }
        try { if (typeof entry.onEnd === 'function') entry.onEnd(entry); } catch (_) {}
        setTimeout(pumpSpeechQueue, 0);
      }
    };
    entry._abort = () => {
      finished = true;
      clearFallback();
      if (typeof abortExtra === 'function') { try { abortExtra(); } catch (_) {} abortExtra = null; }
      entry._streamPlaying = false;
      entry._hadStreamAudio = false;
    };
    const armFallback = (ms) => {
      clearFallback();
      fallbackTimer = setTimeout(finish, Math.max(400, ms));
    };

    // Show / pose the line at the moment it starts speaking.
    try { if (typeof entry.onStart === 'function') entry.onStart(entry); } catch (e) { console.warn('speech onStart error:', e); }

    // Dòng thoại bắt đầu: Face Rig dùng thông tin này để bật chế độ TTS-safe.
    dispatchSpeechEvent('sparkle:speech-start', entry, { tts: entryWillVoice });

    const speech = entry.speech || entry.text;
    if (!speech || entry.speak === false || !voicePlaybackEnabled()) {
      // No voice playback: keep the sequence timing with an estimated duration.
      armFallback(estimateSpeechMs(speech || entry.text));
      return;
    }

    clearTimeout(audioCtxIdleTimer);

    // Emotion hint forwarded to `sparkle-rvc-rust` so it picks the matching preset
    // (f0_up_key / index_rate / protect / vieneu_speed) from sparkle_voice_profile.json.
    // Priority: inline [exp:Exp_XX_Name] tag → LLM emotion word → expression pose.
    const resolveTtsEmotion = () => {
      const parsed = parseExpTag(speech || entry.speech || entry.text || '');
      if (parsed && parsed.tags && parsed.tags.length) return parsed.tags[0];
      const rawEmo = String(entry.emotion || '').trim();
      if (rawEmo) return rawEmo;
      return String(entry.expression || '').trim();
    };
    const ttsEmotion = resolveTtsEmotion();
    const ttsRequestBody = () => {
      const body = { text: speech };
      if (ttsEmotion) body.emotion = ttsEmotion;
      return JSON.stringify(body);
    };

    // Real-time lip-sync via AnalyserNode: RMS drives mouth opening, band ratio drives
    // rounded (o/ô/u) vs spread (a/e/ê/i) vowel shaping.
    const startLipLoop = (analyser, timeData, freqData, audioEl) => {
      const lipEntry = entry;
      stopLipSync();
      function lipLoop() {
        if (speechActive !== lipEntry || finished) {
          avatarSetMouth(0, 0);
          lipSyncRaf = 0;
          return;
        }
        if (audioEl && (currentAudio !== audioEl || audioEl.paused || audioEl.ended)) {
          avatarSetMouth(0, 0);
          lipSyncRaf = 0;
          return;
        }
        if (analyser && timeData) {
          analyser.getByteTimeDomainData(timeData);
          let sum = 0;
          for (let i = 0; i < timeData.length; i++) {
            const v = (timeData[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / timeData.length);
          const open = Math.min(1, Math.max(0, (rms - 0.014) * 5.1));
          let form = 0;
          if (open > 0.025 && freqData && analyser) {
            analyser.getByteFrequencyData(freqData);
            let lowBand = 0;
            for (let b = 3; b <= 9 && b < freqData.length; b++) lowBand += freqData[b];
            lowBand /= 7;
            let highBand = 0;
            for (let b = 12; b <= 34 && b < freqData.length; b++) highBand += freqData[b];
            highBand /= 23;
            const ratio = (highBand - lowBand * 0.72) / (highBand + lowBand + 1);
            form = Math.min(0.92, Math.max(-0.88, ratio * 1.75 + 0.14));
          }
          avatarSetMouth(open, form);
        }
        lipSyncRaf = requestAnimationFrame(lipLoop);
      }
      lipSyncRaf = requestAnimationFrame(lipLoop);
    };

    // ── 1) Streaming PCM16 (s16le mono, chunked HTTP) scheduled via Web Audio ──
    // Returns true when it handled playback (even partially), false when no audio
    // was received yet so the caller can safely fall back to `/api/tts` WAV.
    // ── 0) Local WAV playback (prebuilt fixed line or disk-cached dynamic line) ──
    // Instant local playback with real-time lip-sync; never calls /api/tts.
    const playLocalAudio = async (url, opts) => {
      opts = opts || {};
      if (!url) return false;
      const isPrebuilt = !!opts.prebuilt;
      const isCached = !!opts.cached;
      const label = opts.label || (isPrebuilt ? 'prebuilt' : 'voice-cache');
      clearTimeout(audioCtxIdleTimer);
      const audio = new Audio(url);
      audio.preload = 'auto';
      audio.volume = config ? (config.voice_volume ?? 0.92) : 0.92;
      entry._audio = audio;
      entry._prebuilt = isPrebuilt;
      entry._cachedVoice = isCached;
      if (isCached) entry._url = url;
      currentAudio = audio;

      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) audioCtx = new AC();
      }
      if (audioCtx && audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }
      if (finished) {
        try { audio.pause(); } catch (_) {}
        if (entry._audio === audio) entry._audio = null;
        if (currentAudio === audio) currentAudio = null;
        return true;
      }

      let srcNode = null;
      let analyser = null;
      let timeData = null;
      let freqData = null;
      if (audioCtx) {
        try {
          srcNode = audioCtx.createMediaElementSource(audio);
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.55;
          timeData = new Uint8Array(analyser.frequencyBinCount);
          freqData = new Uint8Array(analyser.frequencyBinCount);
          srcNode.connect(analyser);
          analyser.connect(audioCtx.destination);
          entry._mediaCleanup = () => {
            try { if (srcNode) srcNode.disconnect(); } catch (_) {}
            try { if (analyser) analyser.disconnect(); } catch (_) {}
          };
        } catch (_) {}
      }

      let playStarted = false;
      let loadFailed = false;
      const onEnded = () => { finish(); };
      const onError = () => {
        // A load/decode error before playback starts must not settle the queue line:
        // let the caller fall back to the live `/api/tts` pipeline instead.
        if (!playStarted) { loadFailed = true; return; }
        finish();
      };
      audio.addEventListener('ended', onEnded, { once: true });
      audio.addEventListener('error', onError, { once: true });

      const armAudioFallback = () => {
        if (finished) return;
        const knownMs = Number(opts.durationMs) || 0;
        const d = Number(audio.duration);
        let ms = estimateSpeechMs(speech) + 6000;
        if (knownMs > 100) ms = knownMs + 2500;
        else if (isFinite(d) && d > 0.2) ms = d * 1000 + 2500;
        armFallback(ms);
      };
      audio.addEventListener('loadedmetadata', armAudioFallback);
      audio.addEventListener('durationchange', armAudioFallback);
      armAudioFallback();

      let playErr = null;
      try {
        await audio.play();
      } catch (e) {
        playErr = e;
      }
      if (finished) {
        try { audio.pause(); } catch (_) {}
        return true;
      }
      if (playErr || loadFailed) {
        audio.removeEventListener('ended', onEnded);
        audio.removeEventListener('error', onError);
        clearFallback();
        try { audio.pause(); } catch (_) {}
        try { if (srcNode) srcNode.disconnect(); } catch (_) {}
        try { if (analyser) analyser.disconnect(); } catch (_) {}
        entry._mediaCleanup = null;
        if (entry._audio === audio) entry._audio = null;
        if (currentAudio === audio) currentAudio = null;
        entry._prebuilt = false;
        entry._cachedVoice = false;
        if (isCached) {
          if (entry._url === url) { revokeAudioUrl(url); entry._url = null; }
          voiceCacheStats.hits = Math.max(0, voiceCacheStats.hits - 1);
          voiceCacheStats.misses++;
        }
        if (isPrebuilt) {
          prebuiltVoiceStats.hits = Math.max(0, prebuiltVoiceStats.hits - 1);
          prebuiltVoiceStats.misses++;
        }
        stopLipSync();
        avatarSetMouth(0, 0);
        console.warn('Local voice playback failed, falling back to /api/tts:', label, playErr || 'media error');
        return false;
      }
      playStarted = true;
      if (audio.duration && isFinite(audio.duration)) armAudioFallback();
      if (isPrebuilt) prebuiltVoiceStats.hits++;
      entry._prebuilt = isPrebuilt;
      entry._cachedVoice = isCached;
      startLipLoop(analyser, timeData, freqData, audio);
      return true;
    };

    const playStreamed = async () => {
      if (config && config.vieneu_rust_streaming === false) return false;
      // RVC v2 cần toàn bộ câu để phân tích F0/ContentVec → bỏ qua PCM streaming, đi thẳng WAV 48 kHz.
      if (config && config.voice_engine === 'vieneu_rust' && config.sparkle_rvc_enabled !== false && sparkleRvcReady) return false;
      const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      const abortFetch = () => { try { if (controller) controller.abort(); } catch (_) {} };
      // Abort the HTTP request immediately if speech is interrupted while waiting for headers
      // (cold start / model load), so the engine stops synthesizing and the next line isn't delayed.
      abortExtra = abortFetch;
      let resp;
      try {
        resp = await fetch('/api/tts/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: ttsRequestBody(),
          signal: controller ? controller.signal : undefined,
        });
      } catch (e) {
        if (abortExtra === abortFetch) abortExtra = null;
        if (finished) return true;
        throw e;
      }
      if (finished) {
        try { if (resp.body && resp.body.cancel) resp.body.cancel(); } catch (_) {}
        try { if (controller) controller.abort(); } catch (_) {}
        if (abortExtra === abortFetch) abortExtra = null;
        return true;
      }
      if (!resp.ok || !resp.body || typeof resp.body.getReader !== 'function') {
        try { if (resp.body && resp.body.cancel) resp.body.cancel(); } catch (_) {}
        if (abortExtra === abortFetch) abortExtra = null;
        return false;
      }
      // Chỉ chấp nhận stream PCM thật (Content-Type audio/* hoặc X-Format: pcm_s16le).
      // Nếu server/proxy trả 200 kèm JSON/HTML (không phải audio), bỏ stream và fallback WAV.
      const _ct = String(resp.headers.get('Content-Type') || '').toLowerCase();
      const _xf = String(resp.headers.get('X-Format') || '').toLowerCase();
      if (!(_ct.indexOf('audio/') === 0 || _xf.indexOf('pcm') === 0 || /pcm|s16le/.test(_ct))) {
        try { if (resp.body && resp.body.cancel) resp.body.cancel(); } catch (_) {}
        if (abortExtra === abortFetch) abortExtra = null;
        return false;
      }
      const sr = Math.max(8000, parseInt(resp.headers.get('X-Sample-Rate') || '48000', 10) || 48000);
      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) {
          try { resp.body.cancel(); } catch (_) {}
          try { if (controller) controller.abort(); } catch (_) {}
          if (abortExtra === abortFetch) abortExtra = null;
          return false;
        }
        audioCtx = new AC();
      }
      if (audioCtx.state === 'suspended') await audioCtx.resume().catch(() => {});
      if (finished) {
        try { await resp.body.cancel(); } catch (_) {}
        try { if (controller) controller.abort(); } catch (_) {}
        if (abortExtra === abortFetch) abortExtra = null;
        return true;
      }

      const gain = audioCtx.createGain();
      gain.gain.value = config ? (config.voice_volume ?? 0.92) : 0.92;
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.55;
      const timeData = new Uint8Array(analyser.frequencyBinCount);
      const freqData = new Uint8Array(analyser.frequencyBinCount);
      gain.connect(analyser);
      analyser.connect(audioCtx.destination);
      // Lip-sync starts right away (streaming buffers arrive while this is running).
      startLipLoop(analyser, timeData, freqData, null);

      const reader = resp.body.getReader();
      const sources = new Set();
      let nextTime = 0;
      let scheduledAny = false;
      let streamClosed = false;
      let carry = -1;
      let pending = [];
      let pendingLen = 0;
      let totalSamples = 0;
      // Hold the first ~40 ms so tiny leading chunks are scheduled as one clean buffer.
      const firstFlushSamples = Math.max(1024, Math.round(sr * 0.04));

      const stopStream = () => {
        // reader.cancel() trả về Promise có thể reject (AbortError khi stream đã bị hủy)
        // → luôn gắn .catch để không phát sinh unhandled rejection khi ngắt lời thoại.
        try {
          if (!streamClosed) {
            const p = reader.cancel();
            if (p && typeof p.catch === 'function') p.catch(() => {});
          }
        } catch (_) {}
        streamClosed = true;
        for (const s of sources) {
          try { s.stop(); } catch (_) {}
          try { s.disconnect(); } catch (_) {}
        }
        sources.clear();
        try { gain.disconnect(); } catch (_) {}
        try { analyser.disconnect(); } catch (_) {}
      };
      const cancelAll = () => {
        try { if (controller) controller.abort(); } catch (_) {}
        stopStream();
      };
      abortExtra = cancelAll;

      const flush = (force) => {
        if (finished || !pendingLen) return;
        if (!force && !scheduledAny && pendingLen < firstFlushSamples) return;
        const f32 = new Float32Array(pendingLen);
        let off = 0;
        for (const arr of pending) { f32.set(arr, off); off += arr.length; }
        pending = [];
        pendingLen = 0;
        const buffer = audioCtx.createBuffer(1, f32.length, sr);
        try { buffer.copyToChannel(f32, 0); } catch (_) { buffer.getChannelData(0).set(f32); }
        const src = audioCtx.createBufferSource();
        src.buffer = buffer;
        src.connect(gain);
        const now = audioCtx.currentTime;
        if (!scheduledAny || nextTime < now + 0.02) nextTime = now + 0.055;
        src.start(nextTime);
        nextTime += buffer.duration;
        scheduledAny = true;
        entry._streamPlaying = true;
        entry._hadStreamAudio = true;
        sources.add(src);
        src.onended = () => {
          sources.delete(src);
          try { src.disconnect(); } catch (_) {}
          if (!finished && streamClosed && sources.size === 0) finish();
        };
      };
      const queueRemainingMs = () => Math.max(0, nextTime - audioCtx.currentTime) * 1000 + 4000;

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (finished) break;
          if (done) { streamClosed = true; break; }
          if (!value || !value.length) continue;
          let bytes = value;
          if (carry >= 0) {
            const merged = new Uint8Array(bytes.length + 1);
            merged[0] = carry;
            merged.set(bytes, 1);
            bytes = merged;
            carry = -1;
          }
          const usable = bytes.length & ~1;
          if (usable < bytes.length) carry = bytes[bytes.length - 1];
          if (usable < 2) continue;
          const view = new DataView(bytes.buffer, bytes.byteOffset, usable);
          const n = usable >> 1;
          const f32 = new Float32Array(n);
          for (let i = 0; i < n; i++) f32[i] = view.getInt16(i * 2, true) / 32768;
          totalSamples += n;
          pending.push(f32);
          pendingLen += n;
          flush(false);
          // Safety net while network stream is still open.
          armFallback(scheduledAny ? Math.max(8000, queueRemainingMs() + 6000) : estimateSpeechMs(speech) + 12000);
        }
        if (finished) return true;
        if (totalSamples > 0) flush(true);
      } catch (e) {
        // Aborted by finish()/stop: never schedule late audio or finish again.
        if (finished) return true;
        console.warn('TTS stream read error:', e);
        if (totalSamples > 0) {
          try { flush(true); } catch (_) {}
        }
      }
      if (!scheduledAny) {
        try {
          if (!streamClosed) {
            const p = reader.cancel();
            if (p && typeof p.catch === 'function') p.catch(() => {});
          }
        } catch (_) {}
        try { if (controller) controller.abort(); } catch (_) {}
        try { gain.disconnect(); } catch (_) {}
        try { analyser.disconnect(); } catch (_) {}
        stopLipSync();
        avatarSetMouth(0, 0);
        if (abortExtra === cancelAll || abortExtra === abortFetch) abortExtra = null;
        return false; // No audio received yet → safely fall back to complete WAV.
      }
      streamClosed = true;
      entry._hadStreamAudio = true;
      if (sources.size === 0) { finish(); return true; }
      armFallback(queueRemainingMs() + 6000);
      startLipLoop(analyser, timeData, freqData, null);
      return true;
    };

    // ── 2) Fallback: complete WAV from `/api/tts` + <audio> element ──
    let batchAttempted = false;
    const playBatch = async () => {
      batchAttempted = true;
      const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      const abortBatch = () => { try { if (controller) controller.abort(); } catch (_) {} };
      abortExtra = abortBatch;
      let resp;
      try {
        resp = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: ttsRequestBody(),
          signal: controller ? controller.signal : undefined,
        });
      } catch (e) {
        if (abortExtra === abortBatch) abortExtra = null;
        if (finished) return;
        throw e;
      }
      if (finished) return;
      if (!resp.ok) { abortExtra = null; armFallback(700); return; }
      const blob = await resp.blob();
      if (finished) return;
      if (abortExtra === abortBatch) abortExtra = null;
      const url = URL.createObjectURL(blob);
      entry._url = url;
      currentAudioUrl = url;

      const audio = new Audio(url);
      audio.volume = config ? (config.voice_volume ?? 0.92) : 0.92;
      entry._audio = audio;
      currentAudio = audio;

      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) audioCtx = new AC();
      }
      if (audioCtx && audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }
      if (finished) return;

      let srcNode = null;
      let analyser = null;
      let timeData = null;
      let freqData = null;
      if (audioCtx) {
        try {
          srcNode = audioCtx.createMediaElementSource(audio);
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.55;
          timeData = new Uint8Array(analyser.frequencyBinCount);
          freqData = new Uint8Array(analyser.frequencyBinCount);
          srcNode.connect(analyser);
          analyser.connect(audioCtx.destination);
          entry._mediaCleanup = () => {
            try { if (srcNode) srcNode.disconnect(); } catch (_) {}
            try { if (analyser) analyser.disconnect(); } catch (_) {}
          };
        } catch (_) {}
      }

      audio.addEventListener('ended', () => { finish(); }, { once: true });
      audio.addEventListener('error', () => { finish(); }, { once: true });
      // Duration-based fallback: if the media element never fires ended/error,
      // advance once the clip should be over. Prefer the real duration when known.
      const armAudioFallback = () => {
        if (finished) return;
        const d = Number(audio.duration);
        const ms = (isFinite(d) && d > 0.2) ? d * 1000 + 2500 : estimateSpeechMs(speech) + 6000;
        armFallback(ms);
      };
      audio.addEventListener('loadedmetadata', armAudioFallback);
      audio.addEventListener('durationchange', armAudioFallback);
      armFallback(estimateSpeechMs(speech) + 6000);

      await audio.play();
      if (finished) {
        try { audio.pause(); } catch (_) {}
        return;
      }
      if (audio.duration && isFinite(audio.duration)) armAudioFallback();
      startLipLoop(analyser, timeData, freqData, audio);
    };

    try {
      const prebuiltEntry = await getPrebuiltEntry(speech);
      if (finished) return;
      if (prebuiltEntry) {
        const file = String(prebuiltEntry.file || '').replace(/^\/+/, '');
        const playedPrebuilt = await playLocalAudio(PREBUILT_VOICE_BASE + '/' + file, {
          durationMs: prebuiltEntry.duration_ms,
          prebuilt: true,
          label: file,
        });
        if (finished || playedPrebuilt) return;
      }
      // Gate before live TTS: dynamic chat lines already rendered before are served
      // from the bounded disk cache (no /api/tts call, no engine wake-up).
      const cachedEntry = await lookupVoiceCache(speech, ttsEmotion);
      if (finished) {
        if (cachedEntry) revokeAudioUrl(cachedEntry.url);
        return;
      }
      if (cachedEntry) {
        const playedCached = await playLocalAudio(cachedEntry.url, {
          cached: true,
          label: 'voice_cache/' + cachedEntry.key + '.wav',
        });
        if (finished || playedCached) return;
        if (entry._url === cachedEntry.url) entry._url = null;
      }
      const handled = await playStreamed();
      if (finished || handled) return;
      await playBatch();
    } catch (e) {
      console.warn('TTS play error:', e);
      if (!finished) {
        if (entry._url) { revokeAudioUrl(entry._url); entry._url = null; }
        if (!batchAttempted) {
          try { await playBatch(); } catch (_) { if (!finished) armFallback(700); }
        } else {
          armFallback(700);
        }
      }
    }
  }

  // ===== Screenshot capture (region overlay + pending chat attachments) =====
  function updateShotSelectionVisual() {
    const sel = document.getElementById('screenshot-selection');
    if (!sel) return;
    const r = shotState.rect;
    if (!r || r.w < 2 || r.h < 2) {
      sel.classList.add('hidden');
      return;
    }
    sel.style.left = `${Math.round(r.x)}px`;
    sel.style.top = `${Math.round(r.y)}px`;
    sel.style.width = `${Math.round(r.w)}px`;
    sel.style.height = `${Math.round(r.h)}px`;
    sel.classList.remove('hidden');
  }

  function closeShotOverlayUi() {
    const overlay = document.getElementById('screenshot-overlay');
    if (overlay) overlay.classList.add('hidden');
    const sel = document.getElementById('screenshot-selection');
    if (sel) sel.classList.add('hidden');
    const preview = document.getElementById('screenshot-preview');
    if (preview) preview.removeAttribute('src');
    shotState.active = false;
    shotState.busy = false;
    shotState.frameW = 0;
    shotState.frameH = 0;
    shotState.drag = null;
    shotState.rect = null;
    refreshIgnoreAtLastCursor();
  }

  async function cancelScreenshot() {
    try {
      await fetch('/api/screenshot/cancel', { method: 'POST' });
    } catch (_) {}
    closeShotOverlayUi();
  }

  async function startScreenshotFlow() {
    if (shotState.active || shotState.busy) return;
    stopCurrentSpeech();
    shotState.busy = true;
    if (leaveTimer) {
      clearTimeout(leaveTimer);
      leaveTimer = null;
    }
    applyIgnoreNow(false);
    showSubtitle('📸 Đang chụp màn hình...', true, 0);

    try {
      // Backend briefly hides Sparkle's window, freezes the screen via GDI and returns a preview.
      const resp = await fetch('/api/screenshot/start', { method: 'POST' });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Không chụp được màn hình');
      }
      shotState.active = true;
      shotState.busy = false;
      shotState.frameW = data.width || window.innerWidth;
      shotState.frameH = data.height || window.innerHeight;
      shotState.rect = null;
      shotState.drag = null;

      const preview = document.getElementById('screenshot-preview');
      if (preview) preview.src = data.data_url;
      const sel = document.getElementById('screenshot-selection');
      if (sel) sel.classList.add('hidden');
      const overlay = document.getElementById('screenshot-overlay');
      if (overlay) overlay.classList.remove('hidden');
      hideSubtitle();
      applyIgnoreNow(false);
    } catch (e) {
      shotState.active = false;
      shotState.busy = false;
      hideSubtitle();
      refreshIgnoreAtLastCursor();
      const msg = `⚠ Không chụp được màn hình: ${e.message || e}`;
      showSubtitle(msg, true, 4500);
      appendMessage('assistant', msg);
    }
  }

  async function commitScreenshotRect(rectCss) {
    if (!shotState.active || shotState.busy) return;
    shotState.busy = true;
    const scaleX = shotState.frameW / Math.max(1, window.innerWidth);
    const scaleY = shotState.frameH / Math.max(1, window.innerHeight);
    const x = Math.max(0, Math.min(shotState.frameW - 1, Math.round(rectCss.x * scaleX)));
    const y = Math.max(0, Math.min(shotState.frameH - 1, Math.round(rectCss.y * scaleY)));
    const width = Math.max(1, Math.min(shotState.frameW - x, Math.round(rectCss.w * scaleX)));
    const height = Math.max(1, Math.min(shotState.frameH - y, Math.round(rectCss.h * scaleY)));

    try {
      const resp = await fetch('/api/screenshot/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ x, y, width, height }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Không xử lý được ảnh chụp');
      }
      closeShotOverlayUi();
      attachScreenshot(data.data_url, data.saved_path || null);
      setChatHidden(false);
      refreshIgnoreAtLastCursor();
      const input = document.getElementById('chat-input');
      if (input) input.focus();
      if (data.saved_path) {
        showSubtitle(`📸 Đã chụp & lưu vào ${data.saved_path}`, true, 3500);
      } else {
        showSubtitle('📸 Đã chụp! Nhập lời nhắn rồi gửi cho Sparkle nhé~', true, 3000);
      }
    } catch (e) {
      closeShotOverlayUi();
      const msg = `⚠ Lỗi chụp màn hình: ${e.message || e}`;
      showSubtitle(msg, true, 4500);
      appendMessage('assistant', msg);
    }
  }

  function bindScreenshotOverlay() {
    const overlay = document.getElementById('screenshot-overlay');
    if (!overlay) return;

    overlay.addEventListener('pointerdown', (e) => {
      if (!shotState.active || shotState.busy || e.button !== 0) return;
      if (e.target.closest('#screenshot-actions')) return;
      e.preventDefault();
      try { overlay.setPointerCapture(e.pointerId); } catch (_) {}
      shotState.drag = { sx: e.clientX, sy: e.clientY, pid: e.pointerId };
      shotState.rect = { x: e.clientX, y: e.clientY, w: 0, h: 0 };
      updateShotSelectionVisual();
    });

    overlay.addEventListener('pointermove', (e) => {
      if (!shotState.drag) return;
      const x = Math.min(Math.max(e.clientX, 0), window.innerWidth);
      const y = Math.min(Math.max(e.clientY, 0), window.innerHeight);
      const sx = shotState.drag.sx;
      const sy = shotState.drag.sy;
      shotState.rect = {
        x: Math.min(sx, x),
        y: Math.min(sy, y),
        w: Math.abs(x - sx),
        h: Math.abs(y - sy),
      };
      updateShotSelectionVisual();
    });

    const finishDrag = (e) => {
      if (!shotState.drag) return;
      const drag = shotState.drag;
      shotState.drag = null;
      try { overlay.releasePointerCapture(drag.pid); } catch (_) {}
      const r = shotState.rect;
      if (!r || r.w < 6 || r.h < 6) {
        shotState.rect = null;
        updateShotSelectionVisual();
        return;
      }
      commitScreenshotRect(r);
    };
    overlay.addEventListener('pointerup', finishDrag);
    overlay.addEventListener('pointercancel', () => {
      shotState.drag = null;
      shotState.rect = null;
      updateShotSelectionVisual();
    });

    const fullBtn = document.getElementById('screenshot-full-btn');
    if (fullBtn) {
      fullBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!shotState.active || shotState.busy) return;
        commitScreenshotRect({ x: 0, y: 0, w: window.innerWidth, h: window.innerHeight });
      });
    }
    const cancelBtn = document.getElementById('screenshot-cancel-btn');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        cancelScreenshot();
      });
    }

    window.addEventListener('keydown', (e) => {
      if (!shotState.active) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancelScreenshot();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        if (shotState.busy) return;
        const r = shotState.rect;
        if (r && r.w >= 6 && r.h >= 6) {
          commitScreenshotRect(r);
        } else {
          commitScreenshotRect({ x: 0, y: 0, w: window.innerWidth, h: window.innerHeight });
        }
      }
    }, true);
  }

  function attachScreenshot(dataUrl, savedPath) {
    if (!dataUrl) return;
    if (pendingScreenshots.length >= 4) pendingScreenshots.shift();
    pendingScreenshots.push({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      dataUrl,
      savedPath: savedPath || null,
    });
    renderAttachments();
  }

  function renderAttachments() {
    const box = document.getElementById('chat-attachments');
    if (!box) return;
    box.innerHTML = '';
    if (!pendingScreenshots.length) {
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    for (const item of pendingScreenshots) {
      const wrap = document.createElement('div');
      wrap.className = 'attach-item';
      const img = document.createElement('img');
      img.src = item.dataUrl;
      img.alt = 'Ảnh chụp màn hình';
      img.draggable = false;
      img.title = item.savedPath ? `Đã lưu: ${item.savedPath}` : 'Ảnh chụp màn hình';
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'attach-remove';
      del.title = 'Bỏ ảnh này';
      del.textContent = '✕';
      del.addEventListener('click', () => {
        pendingScreenshots = pendingScreenshots.filter((x) => x.id !== item.id);
        renderAttachments();
      });
      wrap.appendChild(img);
      wrap.appendChild(del);
      box.appendChild(wrap);
    }
  }

  // ─────────────────────────── Inline [exp:Exp_XX_Name] tags ───────────────────────────
  // LLM có thể chèn tag biểu cảm inline (vd "[exp:Exp_08_Pout] Hừ..."). Tag được
  // tách khỏi văn bản hiển thị + câu đưa vào TTS và dùng để kích hoạt Face Rig.
  const EXP_TAG_FALLBACK_RE = /\[\s*exp\s*:\s*([A-Za-z0-9_]+)\s*\]/gi;
  function stripExpTagSpacing(s) {
    return String(s || '')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/[ \t]+([,.!?;:…])/g, '$1')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n[ \t]+/g, '\n')
      .trim();
  }
  function parseExpTag(text) {
    const raw = text == null ? '' : String(text);
    if (raw.indexOf('[') === -1) return { clean: raw.trim(), exp: '', tags: [] };
    const api = window.SparkleExpressionTags;
    if (api && typeof api.parse === 'function') {
      try { return api.parse(raw); } catch (_) {}
    }
    const tags = [];
    const replaced = raw.replace(EXP_TAG_FALLBACK_RE, (_m, id) => { if (id) tags.push(id); return ''; });
    if (!tags.length) return { clean: raw.trim(), exp: '', tags: [] };
    return { clean: stripExpTagSpacing(replaced), exp: tags[0], tags };
  }
  function stripExpTags(text) { return parseExpTag(text).clean; }
  function lastExpTag(text) {
    const p = parseExpTag(text);
    return p.tags.length ? p.tags[p.tags.length - 1] : '';
  }

  function appendMessage(role, content, savedMemCount = 0, speechText = null, images = null, expression = null) {
    const box = document.getElementById('chat-messages');
    if (!box) return;
    const row = document.createElement('div');
    row.className = `msg-row ${role}`;

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    // Với tin nhắn của nhân vật: bỏ tag [exp:...] khỏi nội dung hiển thị; tag
    // (nếu có) được ưu tiên làm biểu cảm khi phát lại câu đó.
    const rawText = content == null ? '' : String(content);
    const parsedTag = role === 'assistant' ? parseExpTag(rawText) : { clean: rawText, exp: '', tags: [] };
    const text = parsedTag.clean;
    if (text) {
      const textEl = document.createElement('div');
      textEl.className = 'msg-text';
      textEl.textContent = text;
      bubble.appendChild(textEl);
    }
    if (Array.isArray(images) && images.length) {
      const gallery = document.createElement('div');
      gallery.className = 'msg-images';
      for (const src of images) {
        const img = document.createElement('img');
        img.src = src;
        img.alt = 'Ảnh chụp màn hình';
        img.draggable = false;
        gallery.appendChild(img);
      }
      bubble.appendChild(gallery);
    }
    row.appendChild(bubble);

    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    const who = role === 'user' ? (config?.user_name || 'Bạn') : currentCharName();
    meta.textContent = who;

    if (role === 'assistant') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'replay-btn';
      btn.title = `Nghe lại giọng ${currentCharName()}`;
      btn.textContent = '🔊';
      const scriptToSpeak = stripExpTags(speechText || content) || text;
      const replayExpr = parsedTag.exp || (speechText ? lastExpTag(speechText) : '') || expression || 'happy';
      row.dataset.pose = replayExpr || '';
      btn.addEventListener('click', () => {
        sayLine(scriptToSpeak || text, {
          speech: scriptToSpeak || text,
          expression: replayExpr,
          subtitle: false,
          bounce: false,
        });
      });
      meta.appendChild(btn);
      if (savedMemCount > 0) {
        const memTag = document.createElement('span');
        memTag.textContent = `• 🧠 +${savedMemCount}`;
        meta.appendChild(memTag);
      }
    }

    row.appendChild(meta);
    box.appendChild(row);
    box.scrollTop = box.scrollHeight;
  }

  async function sendMessage(text) {
    const typed = (text || '').trim();
    const attached = pendingScreenshots.slice();
    const images = attached.map((a) => a.dataUrl);
    const msg = typed || (images.length ? 'Cậu xem ảnh chụp màn hình này giúp mình nhé!' : '');
    if ((!msg && !images.length) || sending) return;

    sending = true;
    const sendBtn = document.getElementById('chat-send');
    if (sendBtn) sendBtn.disabled = true;
    pendingScreenshots = [];
    renderAttachments();
    appendMessage('user', msg, 0, null, images);

    // Lệnh trang phục bằng chat/mic (vd "cởi đồ lót", "mặc bộ bikini tạp dề"...):
    // xử lý cục bộ ngay, không gửi lên LLM.
    if (!images.length && window.sparkleOutfitCommands && typeof window.sparkleOutfitCommands.tryHandle === 'function') {
      let handledCmd = false;
      try { handledCmd = !!window.sparkleOutfitCommands.tryHandle(msg); } catch (e) { handledCmd = false; }
      if (handledCmd) {
        sending = false;
        if (sendBtn) sendBtn.disabled = false;
        return;
      }
    }

    const box = document.getElementById('chat-messages');
    const typingRow = document.createElement('div');
    typingRow.className = 'msg-row assistant';
    const typingBubble = document.createElement('div');
    typingBubble.className = 'msg-bubble';
    typingBubble.textContent = images.length
      ? `${currentCharName()} đang xem ảnh chụp màn hình...`
      : `${currentCharName()} đang suy nghĩ...`;
    typingRow.appendChild(typingBubble);
    box.appendChild(typingRow);
    box.scrollTop = box.scrollHeight;

    try {
      const payload = images.length ? { message: msg, images } : { message: msg };
      const resp = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      typingRow.remove();

      if (!resp.ok || !data.ok) {
        appendMessage('assistant', `⚠ ${data.error || 'Không thể kết nối LLM.'}`);
      } else {
        const memCount = Array.isArray(data.saved_memories) ? data.saved_memories.length : 0;
        // Tách tag [exp:Exp_XX_Name] khỏi câu trả lời & câu đọc TTS trước khi hiển thị.
        const replyTag = parseExpTag(data.reply);
        const speechTag = parseExpTag(data.speech_text || data.reply);
        const cleanReply = replyTag.clean;
        const speechScript = speechTag.clean || cleanReply;
        const expTag = replyTag.exp || speechTag.exp || '';
        const expr = expTag || data.expression || null;
        // A fresh reply supersedes anything still queued (old reactions/reminders).
        stopCurrentSpeech(false);
        appendMessage('assistant', cleanReply, memCount, speechScript, null, expr);
        enqueueSpeech({
          text: cleanReply,
          speech: speechScript,
          expression: expr,
          emotion: data.emotion || expTag || expr || '',
          speak: true,
          onStart: function () {
            showSubtitle(cleanReply);
            if (expr) avatarTriggerPose(expr);
          },
        });
      }
    } catch (e) {
      typingRow.remove();
      appendMessage('assistant', `⚠ Lỗi kết nối: ${e.message}`);
    } finally {
      sending = false;
      if (sendBtn) sendBtn.disabled = false;
    }
  }

  async function loadHistory() {
    try {
      const resp = await fetch('/api/history');
      const items = await resp.json();
      const box = document.getElementById('chat-messages');
      if (!box) return;
      box.innerHTML = '';
      if (!Array.isArray(items) || !items.length) {
        const ch = activeCharacter();
        const greeting = (ch && ch.greeting && ch.greeting.trim())
          ? ch.greeting.trim()
          : `Hì hì~ ${currentCharName()} phiên bản 100% Rust đã sẵn sàng rồi nè! Cậu muốn nói chuyện hay chơi cùng mình không?`;
        appendMessage('assistant', greeting);
      } else {
        for (const m of items) {
          // Ẩn các prompt kích hoạt tự động trò chuyện (auto-chat) khỏi khung chat.
          if (m.role === 'user' && /^\s*\[\[AUTO\]\]/.test(String(m.content || ''))) continue;
          // Ẩn câu [PASS] (nhân vật chọn không lên tiếng) khỏi lịch sử hiển thị.
          if (m.role === 'assistant' && /^\s*\[PASS\]\s*$/i.test(String(m.content || ''))) continue;
          // Tin nhắn chỉ gồm tag biểu cảm (không còn chữ) → bỏ qua.
          if (m.role === 'assistant' && String(m.content || '').trim() && !stripExpTags(m.content)) continue;
          appendMessage(m.role, m.content);
        }
      }
    } catch (_) {}
  }

  async function loadConfig() {
    try {
      const resp = await fetch('/api/config');
      config = await resp.json();
      updateVoiceUi();
    } catch (_) {}
  }

  function applyConfigFromServer(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    config = cfg;
    updateVoiceUi();
  }

  async function onCharacterChanged() {
    updateVoiceUi();
    const cfgModal = document.getElementById('modal-settings');
    if (cfgModal && !cfgModal.classList.contains('hidden')) {
      fillSettingsForm();
      refreshMemoriesList();
    }
    try { await refreshModeUi(); } catch (_) {}
    await loadHistory();
    pollVoiceStatus();
  }

  function updateVoiceUi() {
    const tbVoice = document.getElementById('btn-tb-voice');
    if (tbVoice && config) {
      tbVoice.textContent = config.voice_enabled ? '🔊' : '🔇';
    }
  }

  async function pollVoiceStatus() {
    clearTimeout(healthPollTimer);
    const badge = document.getElementById('voice-badge');
    try {
      const r = await fetch('/api/health');
      const h = await r.json();
      sparkleRvcReady = h.sparkle_rvc_ready !== false;
      if (badge) {
        const eng = h.voice_engine || 'vieneu_rust';
        const vname = h.vieneu_rust_voice || h.vieneu_voice || 'sparkle';
        const vs = h.vieneu_status || {};
        const backend = vs.backend || h.vieneu_rust_backend || 'candle_cpu';
        const sr = vs.sample_rate || (String(backend).includes('Nano') ? 24000 : 48000);
        badge.title = '';
        badge.classList.remove('ready');
        if (!h.vieneu_ready) {
          badge.textContent = 'Thiếu VieNeu';
          badge.title = 'Không tìm thấy tools/vieneu/vieneu.exe hoặc thư mục models';
        } else if (eng === 'vieneu_rust') {
          const khz = Math.round(sr / 1000);
          badge.textContent = vs.model_loaded ? `${khz}kHz ✓` : 'VieNeu sẵn sàng';
          badge.title = `${vname} • ${backend} • ${vs.model_loaded ? 'model đã nạp' : 'model chưa nạp (tự nạp khi nói)'} • cổng ${vs.port || h.vieneu_rust_port || '—'}`;
          badge.classList.add('ready');
        } else if (!vs.last_error || vs.available !== false) {
          badge.textContent = 'VieNeu-Rust ✓';
          badge.title = `${vname} • ${backend}`;
          badge.classList.add('ready');
        }
        if (badge.classList.contains('ready') && sparkleRvcReady && h.sparkle_rvc_enabled !== false) {
          badge.title += ` • Sparkle RVC v2: ${h.sparkle_rvc_loaded ? 'đang nạp' : ((h.sparkle_rvc_status && h.sparkle_rvc_status.running) ? 'chờ nói' : 'chưa chạy')}`;
        }
      }
      if (badge && badge.classList.contains('ready')) return;
    } catch (_) {}
    healthPollTimer = setTimeout(pollVoiceStatus, 3000);
  }

  // Populate the voice pickers (Settings + Character editor) from the v0.2.0 catalog.
  async function loadVieneuVoices() {
    try {
      const r = await fetch('/api/vieneu/voices');
      const data = await r.json();
      if (!data || !Array.isArray(data.voices)) return;
      const selects = [document.getElementById('cfg-vieneu-voice'), document.getElementById('ce-vieneu-voice')];
      for (const sel of selects) {
        if (!sel) continue;
        const prev = sel.value;
        sel.innerHTML = '';
        for (const v of data.voices) {
          const opt = document.createElement('option');
          opt.value = v.id;
          const kind = v.custom ? '🧬 ' : '';
          const nanoOnly = (!v.custom && v.nano && data.backend === 'onnx_nano') ? ' • Nano' : '';
          opt.textContent = `${kind}${v.name} — ${v.description}${nanoOnly}`;
          sel.appendChild(opt);
        }
        if (prev && Array.from(sel.options).some((o) => o.value === prev)) sel.value = prev;
      }
      const hint = document.getElementById('cfg-vieneu-voice-hint');
      if (hint) hint.textContent = `(${data.backend_label || data.backend || ''})`;
      // Re-sync selection after options were rebuilt.
      if (config) {
        const cfgSel = document.getElementById('cfg-vieneu-voice');
        if (cfgSel) {
          let want = config.vieneu_rust_voice || config.vieneu_voice || 'sparkle';
          if (want === 'sparkle_clone') want = 'sparkle';
          if (Array.from(cfgSel.options).some((o) => o.value === want)) cfgSel.value = want;
        }
      }
    } catch (e) {
      console.warn('[Sparkle] loadVieneuVoices failed:', e);
    }
  }

  // Modals: Memories & Settings
  async function refreshMemoriesList() {
    const list = document.getElementById('mem-list');
    if (!list) return;
    const resp = await fetch('/api/memories');
    const items = await resp.json();
    list.innerHTML = '';
    if (!Array.isArray(items) || !items.length) {
      const empty = document.createElement('div');
      empty.style.cssText = 'opacity:.65;font-size:13px';
      empty.textContent = `Chưa có trí nhớ dài hạn nào cho ${currentCharName()}. Hãy trò chuyện hoặc tự thêm ở trên!`;
      list.appendChild(empty);
      return;
    }
    for (const m of items) {
      const row = document.createElement('div');
      row.className = 'mem-item';
      const txt = document.createElement('span');
      txt.textContent = m.content;
      const del = document.createElement('button');
      del.className = 'mem-del';
      del.textContent = 'Xóa';
      del.addEventListener('click', async () => {
        await fetch(`/api/memories/${m.id}`, { method: 'DELETE' });
        refreshMemoriesList();
      });
      row.appendChild(txt);
      row.appendChild(del);
      list.appendChild(row);
    }
  }

  // Sparkle RVC v2 slider labels + sidecar status (Settings → Giọng nói & TTS).
  function syncSparkleRvcSliderLabels() {
    const f0El = document.getElementById('cfg-sparkle-rvc-f0');
    const idxEl = document.getElementById('cfg-sparkle-rvc-index');
    const protEl = document.getElementById('cfg-sparkle-rvc-protect');
    const f0Lbl = document.getElementById('lbl-rvc-f0');
    const idxLbl = document.getElementById('lbl-rvc-index');
    const protLbl = document.getElementById('lbl-rvc-protect');
    if (f0El && f0Lbl) {
      const v = Math.round(parseFloat(f0El.value) || 0);
      f0Lbl.textContent = v > 0 ? `+${v}` : `${v}`;
    }
    if (idxEl && idxLbl) idxLbl.textContent = (parseFloat(idxEl.value) || 0).toFixed(2);
    if (protEl && protLbl) protLbl.textContent = (parseFloat(protEl.value) || 0).toFixed(2);
  }

  async function refreshSparkleRvcStatus() {
    const el = document.getElementById('cfg-sparkle-rvc-status');
    if (!el) return;
    try {
      const r = await fetch('/api/sparkle-rvc/status');
      const d = await r.json();
      const st = d.status || {};
      if (!st.available) {
        el.textContent = `✗ Không tìm thấy sparkle-rvc-rust.exe hoặc bộ mô hình (${st.last_error || 'thiếu tệp'}) — sẽ dùng VieNeu-TTS-Rust trực tiếp.`;
        return;
      }
      const dev = st.device ? ` • thiết bị ${st.device}` : '';
      const run = st.running
        ? (st.model_loaded ? 'đang nạp trong bộ nhớ' : 'đang chạy (model chưa nạp)')
        : 'chưa chạy (tự bật khi nói)';
      const flags = `${st.safetensors_found ? '✓' : '✗'} safetensors • ${st.index_safetensors_found ? '✓' : '✗'} index • ${st.contentvec_onnx_found ? '✓' : '✗'} contentvec.onnx • ${st.rmvpe_onnx_found ? '✓' : '✗'} rmvpe.onnx`;
      el.textContent = `${d.enabled === false ? '○ Đang tắt' : '● Đang bật'} • ${run}${dev} • cổng ${st.port || d.port || 8010} • tự giải phóng VRAM sau ${st.idle_unload_seconds ?? 30}s • ${flags}${st.last_error ? ` • lỗi: ${st.last_error}` : ''}`;
    } catch (e) {
      el.textContent = `Không đọc được trạng thái Sparkle RVC: ${e.message || e}`;
    }
  }

  function fillSettingsForm() {
    if (!config) return;
    document.getElementById('cfg-base-url').value = config.api_base_url || '';
    document.getElementById('cfg-api-key').value = '';
    document.getElementById('cfg-key-hint').textContent = config.has_api_key ? `(Đã lưu: ${config.api_key_masked})` : '(Chưa có key)';
    document.getElementById('cfg-model').value = config.model || '';
    const setField = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
    const setCheck = (id, value) => { const el = document.getElementById(id); if (el) el.checked = !!value; };
    setField('cfg-voice-engine', 'vieneu_rust');
    setField('cfg-vieneu-backend', config.vieneu_rust_backend || 'candle_cpu');
    const vieneuSel = document.getElementById('cfg-vieneu-voice');
    const vieneuName = config.vieneu_rust_voice || config.vieneu_voice || 'sparkle';
    if (vieneuSel) {
      const exists = vieneuSel.querySelector(`option[value="${CSS.escape(vieneuName)}"]`);
      if (exists) vieneuSel.value = vieneuName;
    }
    setCheck('cfg-voice-enabled', config.voice_enabled);
    setCheck('cfg-ai-prosody', config.ai_prosody_enabled !== false);
    setCheck('cfg-screenshot-save', config.screenshot_save_local);
    setCheck('cfg-vieneu-streaming', config.vieneu_rust_streaming !== false);
    setCheck('cfg-vieneu-clone-enabled', config.vieneu_clone_enabled !== false);
    document.getElementById('cfg-voice-vol').value = config.voice_volume ?? 0.92;
    document.getElementById('lbl-vol').textContent = `${Math.round((config.voice_volume ?? 0.92) * 100)}%`;
    setField('cfg-vieneu-speed', config.vieneu_rust_speed ?? 1.0);
    setField('cfg-vieneu-temp', config.vieneu_rust_temperature ?? 0.8);
    setField('cfg-vieneu-topk', config.vieneu_rust_top_k ?? 25);
    setField('cfg-vieneu-topp', config.vieneu_rust_top_p ?? 0.95);
    setField('cfg-vieneu-rep', config.vieneu_rust_repetition_penalty ?? 1.2);
    setField('cfg-vieneu-port', config.vieneu_rust_port ?? 18080);
    const cloneVoiceId = config.vieneu_clone_voice_id === 'sparkle_clone' ? 'sparkle' : (config.vieneu_clone_voice_id || 'sparkle');
    const builtinCloneRefs = {
      sparkle: 'assets/voice/sparkle_clone/sparkle_ref_main_48k.wav',
      sparkle_alt: 'assets/voice/sparkle_clone/sparkle_ref_alt_48k.wav',
    };
    setField('cfg-vieneu-clone-id', cloneVoiceId);
    setField('cfg-vieneu-clone-ref', builtinCloneRefs[cloneVoiceId] || config.vieneu_clone_ref_path || builtinCloneRefs.sparkle);
    const aiUnloadEl = document.getElementById('cfg-ai-unload');
    if (aiUnloadEl) aiUnloadEl.value = config.ai_unload_seconds ?? 30;
    // Sparkle RVC v2 controls (defaults from sparkle_voice_profile.json → default_playful).
    setCheck('cfg-sparkle-rvc-enabled', config.sparkle_rvc_enabled !== false);
    setField('cfg-sparkle-rvc-f0', String(Math.round(config.sparkle_rvc_f0_up_key ?? -1)));
    setField('cfg-sparkle-rvc-index', String(config.sparkle_rvc_index_rate ?? 1));
    setField('cfg-sparkle-rvc-protect', String(config.sparkle_rvc_protect ?? 0));
    syncSparkleRvcSliderLabels();
    refreshSparkleRvcStatus();
    loadVieneuVoices();
    const physicsEl = document.getElementById('cfg-hair-cloth-physics');
    const physicsAPI = window.SparkleHairClothPhysics;
    if (physicsEl) {
      physicsEl.checked = !!(physicsAPI && physicsAPI.isEnabled());
      // Đồng bộ lại nếu bật/tắt từ nơi khác (console, API) khi modal đang mở.
      if (!physicsEl.dataset.spxPhysicsBound) {
        physicsEl.dataset.spxPhysicsBound = '1';
        physicsEl.addEventListener('change', () => {
          if (!window.SparkleHairClothPhysics) return;
          try {
            window.SparkleHairClothPhysics.setEnabled(!!physicsEl.checked);
          } catch (e) { console.warn('[Sparkle] hair/cloth physics toggle failed:', e); }
        });
      }
      const gravityEl = document.getElementById('cfg-physics-gravity');
      if (gravityEl && !gravityEl.dataset.spxPhysicsBound) {
        gravityEl.dataset.spxPhysicsBound = '1';
        const applyGravity = () => {
          if (!window.SparkleHairClothPhysics) return;
          try { window.SparkleHairClothPhysics.setGravityScale(parseFloat(gravityEl.value)); } catch (_) {}
        };
        gravityEl.addEventListener('input', applyGravity);
        gravityEl.addEventListener('change', applyGravity);
      }
      const windEl = document.getElementById('cfg-physics-wind');
      if (windEl && !windEl.dataset.spxPhysicsBound) {
        windEl.dataset.spxPhysicsBound = '1';
        windEl.addEventListener('change', () => {
          if (!window.SparkleHairClothPhysics) return;
          try { window.SparkleHairClothPhysics.setWindEnabled(!!windEl.checked); } catch (_) {}
        });
      }
      if (physicsAPI && typeof physicsAPI.syncBoundControls === 'function') {
        try { physicsAPI.syncBoundControls(); } catch (_) {}
      }
    }
    try {
      if (window.sparkleWager && typeof window.sparkleWager.refreshUi === 'function') window.sparkleWager.refreshUi();
    } catch (_) {}
    document.getElementById('cfg-save-status').textContent = '';
  }

  function openModal(name) {
    if (name === 'characters' && window.sparkleCharacters) {
      window.sparkleCharacters.open();
      return;
    }
    // "memories" không còn modal riêng: mở Cài đặt và cuộn tới mục Trí nhớ dài hạn.
    const target = name === 'memories' ? 'settings' : name;
    closeModals();
    const el = document.getElementById(`modal-${target}`);
    if (!el) return;
    el.classList.remove('hidden');
    if (target === 'settings') {
      fillSettingsForm();
      refreshMemoriesList();
      // Kèo cược lớn ("Thêm Cược"): đồng bộ toggle / chế độ nhân đôi / trạng thái.
      try {
        if (window.sparkleWager && typeof window.sparkleWager.refreshUi === 'function') window.sparkleWager.refreshUi();
      } catch (_) {}
      try {
        if (window.sparkleExpressions) {
          if (typeof window.sparkleExpressions.initUi === 'function') window.sparkleExpressions.initUi();
          if (typeof window.sparkleExpressions.updateUi === 'function') window.sparkleExpressions.updateUi();
        }
      } catch (_) {}
      if (window.sparkleAutoChat && typeof window.sparkleAutoChat.syncUi === 'function') {
        try { window.sparkleAutoChat.syncUi(); } catch (_) {}
      }
      if (name === 'memories') {
        const memSec = document.getElementById('settings-memories');
        if (memSec && typeof memSec.scrollIntoView === 'function') {
          setTimeout(() => {
            try { memSec.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (_) {}
          }, 30);
        }
      }
    }
  }

  // Floating reaction / greeting bubble for a character line (tap reactions, switch greeting...)
  // Queued: the bubble, expression and bounce appear when this line's turn comes,
  // and the next line waits until this one finishes speaking.
  function sayLine(text, opts = {}) {
    // Tag [exp:Exp_XX_Name] inline: ưu tiên tag làm biểu cảm, tách khỏi câu hiển
    // thị / phụ đề / TTS. Nếu không có tag mới dùng opts.expression (mặc định 'happy').
    const parsedText = parseExpTag(text);
    const parsedSpeech = parseExpTag(opts.speech != null ? opts.speech : text);
    const clean = parsedText.clean;
    if (!clean) return null;
    const expTag = parsedText.exp || parsedSpeech.exp || '';
    const expression = expTag || (opts.expression === undefined ? 'happy' : opts.expression);
    const speech = parsedSpeech.clean || clean;
    return enqueueSpeech({
      text: clean,
      speech,
      speak: opts.speak !== false,
      expression: expression || null,
      emotion: opts.emotion || expTag || '',
      onStart: function () {
        const av = activeAvatar();
        if (av) {
          if (opts.bounce !== false && typeof av.playBounce === 'function') {
            av.playBounce();
          }
          if (expression) {
            if (typeof av.triggerPose === 'function') av.triggerPose(expression);
            else if (typeof av.triggerExpression === 'function') av.triggerExpression(expression);
          }
        }
        if (opts.subtitle !== false) showSubtitle(clean, true, opts.durationMs || null);
        if (opts.appendToChat) appendMessage('assistant', clean);
        if (typeof opts.onStart === 'function') {
          try { opts.onStart(); } catch (e) { console.warn('sayLine onStart error:', e); }
        }
      },
      onEnd: typeof opts.onEnd === 'function' ? function () {
        try { opts.onEnd(); } catch (e) { console.warn('sayLine onEnd error:', e); }
      } : null,
    });
  }

  // Single click/tap on the Live2D character (not drag): toggle the quick interaction popup.
  function onCharacterTap() {
    if (window.sparkleCharacters && typeof window.sparkleCharacters.togglePopup === 'function') {
      window.sparkleCharacters.togglePopup();
    }
  }

  function closeModals() {
    document.querySelectorAll('.modal-backdrop').forEach((m) => m.classList.add('hidden'));
  }

  function bindUiEvents() {
    const tbMic = document.getElementById('btn-tb-mic');
    if (tbMic) tbMic.addEventListener('click', toggleMic);
    const chatMic = document.getElementById('chat-mic');
    if (chatMic) chatMic.addEventListener('click', toggleMic);

    const tbShot = document.getElementById('btn-tb-screenshot');
    if (tbShot) tbShot.addEventListener('click', startScreenshotFlow);
    const chatShot = document.getElementById('chat-screenshot');
    if (chatShot) chatShot.addEventListener('click', startScreenshotFlow);
    bindScreenshotOverlay();
    renderAttachments();

    document.getElementById('btn-tb-chat').addEventListener('click', () => setChatHidden(!chatHidden));
    const tbPoke = document.getElementById('btn-tb-poke');
    if (tbPoke) {
      tbPoke.addEventListener('click', () => {
        if (window.sparkleActions && typeof window.sparkleActions.close === 'function') window.sparkleActions.close();
        if (window.sparkleCharacters) window.sparkleCharacters.togglePopup();
      });
    }
    const tbChars = document.getElementById('btn-tb-characters');
    if (tbChars) tbChars.addEventListener('click', () => openModal('characters'));
    const chatChars = document.getElementById('btn-chat-characters');
    if (chatChars) chatChars.addEventListener('click', () => openModal('characters'));
    const chatAvatar = document.getElementById('chat-avatar');
    if (chatAvatar) chatAvatar.addEventListener('click', () => openModal('characters'));
    // Các lối tắt cũ trên toolbar đã gộp vào Cài đặt (auto-chat / giọng nói / trí nhớ)
    // — vẫn null-guard để không vỡ nếu thiếu nút.
    const tbMemories = document.getElementById('btn-tb-memories');
    if (tbMemories) tbMemories.addEventListener('click', () => openModal('memories'));
    const tbSettings = document.getElementById('btn-tb-settings');
    if (tbSettings) tbSettings.addEventListener('click', () => openModal('settings'));
    const tbVoice = document.getElementById('btn-tb-voice');
    if (tbVoice) tbVoice.addEventListener('click', async () => {
      if (!config) return;
      const next = !config.voice_enabled;
      const resp = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voice_enabled: next }),
      });
      config = await resp.json();
      updateVoiceUi();
      if (!next) stopCurrentSpeech();
    });

    const chatMemories = document.getElementById('btn-chat-memories');
    if (chatMemories) chatMemories.addEventListener('click', () => openModal('memories'));
    const chatSettings = document.getElementById('btn-chat-settings');
    if (chatSettings) chatSettings.addEventListener('click', () => openModal('settings'));
    document.getElementById('btn-chat-hide').addEventListener('click', () => setChatHidden(true));
    document.getElementById('btn-chat-clear').addEventListener('click', async () => {
      await fetch('/api/history', { method: 'DELETE' });
      loadHistory();
    });

    document.querySelectorAll('.modal-close').forEach((btn) => {
      btn.addEventListener('click', closeModals);
    });

    // Memories add (nằm trong modal Cài đặt)
    const memAddBtn = document.getElementById('mem-add-btn');
    const memNewInput = document.getElementById('mem-new-input');
    const addMemory = async () => {
      if (!memNewInput) return;
      const val = memNewInput.value.trim();
      if (!val) return;
      await fetch('/api/memories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: val, importance: 3 }),
      });
      memNewInput.value = '';
      refreshMemoriesList();
    };
    if (memAddBtn) memAddBtn.addEventListener('click', addMemory);
    if (memNewInput) {
      memNewInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          addMemory();
        }
      });
    }

    // Settings volume label + save
    document.getElementById('cfg-voice-vol').addEventListener('input', (e) => {
      document.getElementById('lbl-vol').textContent = `${Math.round(parseFloat(e.target.value) * 100)}%`;
    });

    // VieNeu-Rust quick test: cold start + streaming TTFA + clarity + lip-sync preview.
    const btnVieneuTest = document.getElementById('btn-vieneu-test');
    const vieneuTestStatus = document.getElementById('cfg-vieneu-test-status');
    if (btnVieneuTest) btnVieneuTest.addEventListener('click', async () => {
      if (btnVieneuTest.disabled) return;
      btnVieneuTest.disabled = true;
      const t0 = performance.now();
      if (vieneuTestStatus) vieneuTestStatus.textContent = '⏳ Đang khởi động VieNeu-Rust và tổng hợp câu thử giọng...';
      try {
        const textEl = document.getElementById('cfg-vieneu-test-text');
        const text = textEl && textEl.value.trim() ? textEl.value.trim() : undefined;
        const resp = await fetch('/api/vieneu/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(text ? { text } : {}),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        const wall = Math.round(performance.now() - t0);
        const khz = Math.round((data.sample_rate || 48000) / 1000);
        const msg = `✓ ${data.voice} • ${data.backend} • ${khz} kHz • khởi động nguội ${data.cold_start_ms} ms • TTFA ${data.ttfa_ms} ms • thời lượng ${data.duration_ms} ms • tổng ${data.total_ms} ms (client ${wall} ms)${data.clone_fallback ? ' • ⚠ clone lỗi, tạm dùng mai_anh' : ''}`;
        if (vieneuTestStatus) vieneuTestStatus.textContent = msg;
        if (data.wav_base64) await previewTestWav(data.wav_base64);
        pollVoiceStatus();
      } catch (e) {
        if (vieneuTestStatus) vieneuTestStatus.textContent = `✗ Test thất bại: ${e.message || e}`;
      } finally {
        btnVieneuTest.disabled = false;
      }
    });

    // Built-in clone profiles ↔ selector: choosing `sparkle` / `sparkle_alt` keeps the clone
    // id + reference WAV fields in sync so "Nhân bản / nạp lại" re-encodes the selected sample.
    const vieneuVoiceSel = document.getElementById('cfg-vieneu-voice');
    if (vieneuVoiceSel && !vieneuVoiceSel.dataset.spxCloneSyncBound) {
      vieneuVoiceSel.dataset.spxCloneSyncBound = '1';
      vieneuVoiceSel.addEventListener('change', () => {
        const builtinRefs = {
          sparkle: 'assets/voice/sparkle_clone/sparkle_ref_main_48k.wav',
          sparkle_alt: 'assets/voice/sparkle_clone/sparkle_ref_alt_48k.wav',
        };
        const ref = builtinRefs[vieneuVoiceSel.value];
        if (!ref) return;
        const idEl = document.getElementById('cfg-vieneu-clone-id');
        const refEl = document.getElementById('cfg-vieneu-clone-ref');
        if (idEl) idEl.value = vieneuVoiceSel.value;
        if (refEl) refEl.value = ref;
      });
    }

    const btnVieneuClone = document.getElementById('btn-vieneu-clone');
    const vieneuCloneStatus = document.getElementById('cfg-vieneu-clone-status');
    if (btnVieneuClone) btnVieneuClone.addEventListener('click', async () => {
      if (btnVieneuClone.disabled) return;
      btnVieneuClone.disabled = true;
      const cloneId = (document.getElementById('cfg-vieneu-clone-id')?.value || 'sparkle').trim();
      const refPath = (document.getElementById('cfg-vieneu-clone-ref')?.value || 'assets/voice/sparkle_clone/sparkle_ref_main_48k.wav').trim();
      const cloneEnabled = document.getElementById('cfg-vieneu-clone-enabled')?.checked ?? true;
      if (vieneuCloneStatus) vieneuCloneStatus.textContent = '⏳ Đang trích xuất đặc trưng giọng mẫu (speaker_encoder + denoiser)...';
      try {
        // Persist clone settings first so auto-enroll on next TTS uses the same values.
        const cfgResp = await fetch('/api/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            vieneu_clone_enabled: cloneEnabled,
            vieneu_clone_voice_id: cloneId,
            vieneu_clone_ref_path: refPath,
          }),
        });
        if (cfgResp.ok) applyConfigFromServer(await cfgResp.json());
        const resp = await fetch('/api/vieneu/clone', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: cloneId, ref_path: refPath }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        if (vieneuCloneStatus) {
          vieneuCloneStatus.textContent = data.already_existed
            ? `✓ Giọng "${data.id}" đã có sẵn trong VieNeu-Rust (không cần nạp lại).`
            : `✓ Đã nhân bản giọng "${data.id}" từ ${data.ref_path}.`;
        }
        await loadVieneuVoices();
      } catch (e) {
        if (vieneuCloneStatus) vieneuCloneStatus.textContent = `✗ Nhân bản thất bại: ${e.message || e}`;
      } finally {
        btnVieneuClone.disabled = false;
      }
    });

    const btnVieneuUnload = document.getElementById('btn-vieneu-unload');
    if (btnVieneuUnload) btnVieneuUnload.addEventListener('click', async () => {
      try {
        const resp = await fetch('/api/vieneu/unload', { method: 'POST' });
        const data = await resp.json().catch(() => ({}));
        if (vieneuTestStatus) {
          vieneuTestStatus.textContent = data.unloaded
            ? '✓ Đã giải phóng RAM model VieNeu-Rust (server vẫn chạy nền, tự nạp lại khi nói).'
            : (data.was_loaded ? '⚠ Chưa giải phóng được model (có thể đang bận).' : 'ℹ Model chưa nạp nên không cần giải phóng.');
        }
        pollVoiceStatus();
      } catch (e) {
        if (vieneuTestStatus) vieneuTestStatus.textContent = `✗ Không gọi được /api/vieneu/unload: ${e.message || e}`;
      }
    });

    // Sparkle RVC v2 settings: slider labels live-update + "Test giọng Sparkle" full chain test.
    for (const id of ['cfg-sparkle-rvc-f0', 'cfg-sparkle-rvc-index', 'cfg-sparkle-rvc-protect']) {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('input', syncSparkleRvcSliderLabels);
        el.addEventListener('change', syncSparkleRvcSliderLabels);
      }
    }
    const rvcEnabledChk = document.getElementById('cfg-sparkle-rvc-enabled');
    if (rvcEnabledChk) {
      rvcEnabledChk.addEventListener('change', () => { refreshSparkleRvcStatus(); });
    }
    const btnSparkleTest = document.getElementById('btn-sparkle-rvc-test');
    const sparkleTestStatus = document.getElementById('cfg-sparkle-rvc-test-status');
    if (btnSparkleTest) btnSparkleTest.addEventListener('click', async () => {
      if (btnSparkleTest.disabled) return;
      btnSparkleTest.disabled = true;
      const t0 = performance.now();
      if (sparkleTestStatus) sparkleTestStatus.textContent = '⏳ Đang chạy VieNeu-TTS-Rust → Sparkle RVC v2 (lần đầu nạp model có thể lâu hơn)...';
      try {
        const textEl = document.getElementById('cfg-sparkle-rvc-test-text');
        const text = textEl && textEl.value.trim() ? textEl.value.trim() : undefined;
        const body = {
          f0_up_key: Math.round(parseFloat(document.getElementById('cfg-sparkle-rvc-f0')?.value || '-1')),
          index_rate: parseFloat(document.getElementById('cfg-sparkle-rvc-index')?.value || '1'),
          protect: parseFloat(document.getElementById('cfg-sparkle-rvc-protect')?.value || '0'),
        };
        if (text) body.text = text;
        const resp = await fetch('/api/sparkle-rvc/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        const wall = Math.round(performance.now() - t0);
        const khz = Math.round((data.sample_rate || 48000) / 1000);
        const f0v = data.f0_up_key > 0 ? `+${data.f0_up_key}` : `${data.f0_up_key}`;
        const msg = `✓ ${data.voice} • ${data.backend} • preset ${data.emotion} • f0 ${f0v} / index ${Number(data.index_rate).toFixed(2)} / protect ${Number(data.protect).toFixed(2)} • ${khz} kHz • VieNeu ${data.vieneu_ms} ms + RVC ${data.rvc_ms} ms = tổng ${data.total_ms} ms (client ${wall} ms) • thời lượng ${data.duration_ms} ms${data.rvc_applied ? '' : ` • ⚠ RVC fallback: ${data.fallback_reason || 'không rõ'}`}`;
        if (sparkleTestStatus) sparkleTestStatus.textContent = msg;
        if (data.wav_base64) await previewTestWav(data.wav_base64);
        pollVoiceStatus();
        refreshSparkleRvcStatus();
      } catch (e) {
        if (sparkleTestStatus) sparkleTestStatus.textContent = `✗ Test Sparkle thất bại: ${e.message || e}`;
      } finally {
        btnSparkleTest.disabled = false;
      }
    });

    document.getElementById('cfg-save-btn').addEventListener('click', async () => {
      // Tự động trò chuyện lưu localStorage ngay khi đổi ô, nhưng chốt lại giá trị
      // hiện tại trong form (kể cả khi người dùng gõ số rồi bấm Lưu luôn).
      if (window.sparkleAutoChat && typeof window.sparkleAutoChat.syncFromInputs === 'function') {
        try { window.sparkleAutoChat.syncFromInputs(); } catch (_) {}
      }
      // Vật lý tóc & trang phục: chốt lại trạng thái checkbox hiện tại (localStorage).
      const physicsChk = document.getElementById('cfg-hair-cloth-physics');
      if (physicsChk && window.SparkleHairClothPhysics && typeof window.SparkleHairClothPhysics.setEnabled === 'function') {
        try { window.SparkleHairClothPhysics.setEnabled(!!physicsChk.checked); } catch (_) {}
      }
      const physicsGrav = document.getElementById('cfg-physics-gravity');
      if (physicsGrav && window.SparkleHairClothPhysics && typeof window.SparkleHairClothPhysics.setGravityScale === 'function') {
        try { window.SparkleHairClothPhysics.setGravityScale(parseFloat(physicsGrav.value)); } catch (_) {}
      }
      const physicsWind = document.getElementById('cfg-physics-wind');
      if (physicsWind && window.SparkleHairClothPhysics && typeof window.SparkleHairClothPhysics.setWindEnabled === 'function') {
        try { window.SparkleHairClothPhysics.setWindEnabled(!!physicsWind.checked); } catch (_) {}
      }
      // Kèo cược lớn: chốt toggle bật/tắt + chế độ nhân đôi tim vào localStorage.
      if (window.sparkleWager && typeof window.sparkleWager.syncSettingsFromInputs === 'function') {
        try { window.sparkleWager.syncSettingsFromInputs(); } catch (_) {}
      }
      const numVal = (id, fallback) => {
        const el = document.getElementById(id);
        if (!el) return fallback;
        const n = parseFloat(el.value);
        return Number.isFinite(n) ? n : fallback;
      };
      const payload = {
        api_base_url: document.getElementById('cfg-base-url').value.trim(),
        api_key: document.getElementById('cfg-api-key').value.trim() || undefined,
        model: document.getElementById('cfg-model').value.trim(),
        voice_engine: 'vieneu_rust',
        vieneu_rust_backend: document.getElementById('cfg-vieneu-backend')?.value || 'candle_cpu',
        vieneu_voice: document.getElementById('cfg-vieneu-voice')?.value || 'sparkle',
        vieneu_rust_speed: numVal('cfg-vieneu-speed', 1.0),
        vieneu_rust_temperature: numVal('cfg-vieneu-temp', 0.8),
        vieneu_rust_top_k: Math.round(numVal('cfg-vieneu-topk', 25)),
        vieneu_rust_top_p: numVal('cfg-vieneu-topp', 0.95),
        vieneu_rust_repetition_penalty: numVal('cfg-vieneu-rep', 1.2),
        vieneu_rust_streaming: document.getElementById('cfg-vieneu-streaming')?.checked ?? true,
        vieneu_rust_port: Math.round(numVal('cfg-vieneu-port', 18080)),
        vieneu_clone_enabled: document.getElementById('cfg-vieneu-clone-enabled')?.checked ?? true,
        vieneu_clone_voice_id: (document.getElementById('cfg-vieneu-clone-id')?.value || 'sparkle').trim(),
        vieneu_clone_ref_path: (document.getElementById('cfg-vieneu-clone-ref')?.value || 'assets/voice/sparkle_clone/sparkle_ref_main_48k.wav').trim(),
        sparkle_rvc_enabled: document.getElementById('cfg-sparkle-rvc-enabled')?.checked ?? true,
        sparkle_rvc_f0_up_key: Math.round(numVal('cfg-sparkle-rvc-f0', -1)),
        sparkle_rvc_index_rate: numVal('cfg-sparkle-rvc-index', 1),
        sparkle_rvc_protect: numVal('cfg-sparkle-rvc-protect', 0),
        voice_enabled: document.getElementById('cfg-voice-enabled').checked,
        ai_prosody_enabled: document.getElementById('cfg-ai-prosody')?.checked ?? true,
        screenshot_save_local: document.getElementById('cfg-screenshot-save')?.checked ?? false,
        voice_volume: parseFloat(document.getElementById('cfg-voice-vol').value),
        ai_unload_seconds: parseInt(document.getElementById('cfg-ai-unload')?.value ?? '30', 10),
      };
      const resp = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (resp.ok) {
        applyConfigFromServer(await resp.json());
        fillSettingsForm();
        await loadVieneuVoices();
        pollVoiceStatus();
        refreshSparkleRvcStatus();
        // Global voice settings are mirrored back to the active character card.
        // Await the reload first: onCharacterChanged() refills the settings form and
        // clears #cfg-save-status, so the confirmation must be written afterwards.
        if (window.sparkleCharacters && typeof window.sparkleCharacters.reload === 'function') {
          try { await window.sparkleCharacters.reload(); } catch (_) {}
        }
        const saveStatusEl = document.getElementById('cfg-save-status');
        if (saveStatusEl) saveStatusEl.textContent = '✓ Đã lưu cấu hình!';
      }
    });

    // Chat form submit
    const form = document.getElementById('chat-form');
    const input = document.getElementById('chat-input');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const txt = input.value;
      input.value = '';
      sendMessage(txt);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const txt = input.value;
        input.value = '';
        sendMessage(txt);
      }
    });
  }

  async function boot() {
    applyIgnoreNow(true);
    viewMode = loadSavedViewMode();
    try {
      if (localStorage.getItem(CHAT_HIDDEN_KEY) === '1') setChatHidden(true);
    } catch (_) {}

    // Tạm hoãn vòng lặp vẽ khi app bị ẩn xuống khay / cửa sổ khác che.
    document.addEventListener('visibilitychange', () => {
      if (viewMode !== '3d' || !window.sparkleMMD) return;
      try {
        if (document.hidden) window.sparkleMMD.pause();
        else window.sparkleMMD.resume();
      } catch (_) {}
    });

    initChatDrag();
    bindUiEvents();
    updateModeButton();

    await loadConfig();
    await loadVieneuVoices();
    let charactersReady = false;
    if (window.sparkleCharacters) {
      try {
        await window.sparkleCharacters.init();
        charactersReady = true;
      } catch (e) {
        console.warn('[Sparkle] characters init failed:', e);
      }
    }
    updateModeButton();
    if (viewMode === '3d' && canUse3D() && window.sparkleMMD) {
      // Lần trước người dùng đã chọn 3D: nạp thẳng model 3D (Live2D không cần nạp).
      const ok3d = await setViewMode('3d');
      if (!ok3d && window.sparkleLive2D) await window.sparkleLive2D.init();
    } else {
      viewMode = '2d';
      if (window.sparkleLive2D) window.sparkleLive2D.init();
      dispatchViewMode();
    }
    if (!charactersReady) await loadHistory();
    pollVoiceStatus();
  }

  window.sparkleApp = {
    toggleChat: () => setChatHidden(!chatHidden),
    openChat: () => setChatHidden(false),
    toggleMic,
    openModal,
    closeModals,
    startScreenshot: startScreenshotFlow,
    applyConfigFromServer,
    onCharacterChanged,
    onCharacterTap,
    sayLine,
    enqueueSpeech,
    getSpeechQueue,
    getPrebuiltVoiceStatus,
    getVoiceCacheStatus,
    isSpeaking: isSpeakingNow,
    sendMessage,
    stopSpeech: (opts) => stopCurrentSpeech(true, !!(opts && opts.keepQueue)),
    reloadHistory: loadHistory,
    getConfig: () => config,
    getViewMode: () => viewMode,
    setViewMode,
    toggleViewMode,
    canUse3D,
    activeModelKey,
    getActiveAvatar: activeAvatar,
    refreshModeUi,
    updateModeButton,
    toggleOutfitPanel,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();

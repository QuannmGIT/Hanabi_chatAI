/* Sparkle — Action & Dance panel
 * Toolbar button 🎬 (next to ✨ Tương tác) opens a floating panel with:
 *  - Động tác: one-shot VMD motions from Test/Động tác (assets/mmd/Sparxie/anim/actions)
 *  - Nhảy: VMD dance + expression + song from Test/Nhảy (assets/mmd/Sparxie/anim/dances)
 * The panel can be dragged by pressing and holding its title bar (.ap-head).
 * Motions are played by the 3D MMD controller (window.sparkleMMD.playMotion).
 */
(function () {
  'use strict';

  var ASSET_BASE = '/assets/mmd/Sparxie/anim';

  var ACTIONS = [
    {
      id: 'peekaboo', kind: 'action', icon: '🙈', name: 'Ú òa (Peek-a-boo)',
      desc: 'Che mắt ú òa, chụm tay lắc hông rồi tung tay "ta-da" giơ cao qua đầu', durText: '18 giây',
      vmd: ASSET_BASE + '/actions/peekaboo.vmd'
    },
    {
      id: 'heart_flutter', kind: 'action', icon: '💓', name: 'Rung động con tim',
      desc: 'Đứng e thẹn, tay ôm ngực, trái tim đập thình thịch', durText: '13 giây',
      vmd: ASSET_BASE + '/actions/heart_flutter.vmd'
    },
    {
      id: 'lightstick_wave', kind: 'action', icon: '🌟', name: 'Vẫy lightstick',
      desc: 'Cầm đèn cổ vũ vẫy qua lại đầy phấn khích', durText: '13 giây',
      vmd: ASSET_BASE + '/actions/lightstick_wave.vmd'
    },
    {
      id: 'bunny_hop', kind: 'action', icon: '🐰', name: 'Nhảy Bunny',
      desc: 'Nhún nhảy tưng bừng kiểu thỏ Bunny', durText: '15 giây',
      vmd: ASSET_BASE + '/actions/bunny_hop.vmd'
    },
    {
      id: 'feminine_hey', kind: 'action', icon: '👋', name: 'Chào kiểu nữ tính',
      desc: 'Vẫy tay "Hey!" điệu đà, duyên dáng', durText: '11 giây',
      vmd: ASSET_BASE + '/actions/feminine_hey.vmd'
    },
    {
      id: 'sit_lie', kind: 'action', icon: '🛋️', name: 'Ngồi & nằm thư giãn',
      desc: 'Ngồi xuống rồi nằm nghỉ ngơi thoải mái', durText: '11 giây',
      vmd: ASSET_BASE + '/actions/sit_lie.vmd'
    },
    {
      id: 'cold_lonely', kind: 'action', icon: '🥀', name: 'Lạnh lùng cô đơn',
      desc: 'Tạo dáng lạnh lùng, phảng phất nỗi cô đơn', durText: '18 giây',
      vmd: ASSET_BASE + '/actions/cold_lonely.vmd'
    },
    {
      id: 'chair_tease', kind: 'action', icon: '🪑', name: 'Ngồi ghế trêu đùa',
      desc: 'Ngồi trên ghế với ánh mắt, cử chỉ trêu ngươi', durText: '19 giây',
      vmd: ASSET_BASE + '/actions/chair_tease.vmd'
    },
    {
      id: 'fall_action', kind: 'action', icon: '💥', name: 'Cú ngã trời giáng',
      desc: 'Hành động té ngã nhào long trời lở đất', durText: '29 giây',
      vmd: ASSET_BASE + '/actions/fall_action.vmd'
    },
    {
      id: 'miku_all_poses', kind: 'action', icon: '🎤', name: 'Tạo dáng Miku',
      desc: 'Pose mẫu cổ điển — giữ nguyên dáng tới khi bấm Dừng', durText: 'Giữ dáng',
      hold: true,
      vmd: ASSET_BASE + '/actions/miku_all_poses.vmd'
    },
    {
      id: 'cute_pose', kind: 'action', icon: '🌸', name: 'Tạo dáng e thẹn',
      desc: 'Nghiêng người, kiễng chân điệu đà, tay chạm má — giữ nguyên dáng tới khi bấm Dừng', durText: 'Giữ dáng',
      hold: true,
      vmd: ASSET_BASE + '/actions/cute_pose.vmd'
    }
  ];

  var DANCES = [
    {
      id: 'gameboy', kind: 'dance', icon: '🎮', name: 'GameBoy',
      desc: 'Vũ điệu tuổi thơ tinh nghịch, tiết tấu vui tươi', durText: '9 giây',
      vmd: ASSET_BASE + '/dances/gameboy/motion.vmd',
      expressionUrl: ASSET_BASE + '/dances/gameboy/expression.vmd',
      musicUrl: ASSET_BASE + '/dances/gameboy/music.wav'
    },
    {
      id: 'higher', kind: 'dance', icon: '🔥', name: 'HIGHER',
      desc: 'Bùng nổ năng lượng, chuyển động dứt khoát', durText: '20 giây',
      vmd: ASSET_BASE + '/dances/higher/motion.vmd',
      expressionUrl: ASSET_BASE + '/dances/higher/expression.vmd',
      musicUrl: ASSET_BASE + '/dances/higher/music.wav'
    },
    {
      id: 'miss_you', kind: 'dance', icon: '🌙', name: 'Nhớ nhung',
      desc: 'Nhẹ nhàng, dễ thương — giai điệu "Nghĩ mãi nhớ mãi"', durText: '10 giây',
      vmd: ASSET_BASE + '/dances/miss_you/motion.vmd',
      expressionUrl: ASSET_BASE + '/dances/miss_you/expression.vmd',
      musicUrl: ASSET_BASE + '/dances/miss_you/music.wav'
    },
    {
      id: 'tractor', kind: 'dance', icon: '🚜', name: 'Xe kéo',
      desc: 'Vũ điệu vui nhộn, bắt tai — "Tractor"', durText: '22 giây',
      vmd: ASSET_BASE + '/dances/tractor/motion.vmd',
      musicUrl: ASSET_BASE + '/dances/tractor/music.wav'
    },
    {
      id: 'konnichiwa', kind: 'dance', icon: '👋', name: 'Konnichiwa (空你几哇)',
      desc: 'Vũ điệu chào hỏi dễ thương, tay múa nhí nhố — "Basta Jovenes"', durText: '9 giây',
      vmd: ASSET_BASE + '/dances/konnichiwa/motion.vmd',
      musicUrl: ASSET_BASE + '/dances/konnichiwa/music.wav'
    }
  ];

  var TAB_SUBS = {
    actions: 'Chọn động tác cho nhân vật 3D (bấm lại để dừng)',
    dances: 'Chọn bài hát để nhân vật nhảy theo điệu nhạc'
  };

  var initialized = false;
  var activeTab = 'actions';
  var lastDetail = { status: 'idle' };
  var runSeq = 0;
  var preparing = false;
  var progressTimer = null;
  var toastTimer = null;
  // Panel placement: null = automatic (near the character bounds); once the
  // user drags the panel by its title bar we keep their {left, top} for the
  // rest of the session. Double-clicking the title bar restores automatic.
  var userPos = null;
  var dragState = null;

  function $(id) { return document.getElementById(id); }

  function toast(msg, ms) {
    var el = $('sparkle-toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.remove('show');
      setTimeout(function () { el.classList.add('hidden'); }, 220);
    }, ms || 2600);
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function itemHtml(item) {
    return '' +
      '<button type="button" class="ap-item" data-ap-kind="' + escapeHtml(item.kind) + '" data-ap-id="' + escapeHtml(item.id) + '" title="' + escapeHtml(item.desc) + '">' +
        '<span class="ap-item-ico" aria-hidden="true">' + item.icon + '</span>' +
        '<span class="ap-item-main">' +
          '<span class="ap-item-name">' + escapeHtml(item.name) + '</span>' +
          '<span class="ap-item-desc">' + escapeHtml(item.desc) + '</span>' +
        '</span>' +
        '<span class="ap-item-side">' +
          '<span class="ap-item-dur">' + escapeHtml(item.durText || '') + '</span>' +
          '<span class="ap-item-state"></span>' +
        '</span>' +
      '</button>';
  }

  function buildLists() {
    var actionList = $('ap-action-list');
    var danceList = $('ap-dance-list');
    if (actionList) actionList.innerHTML = ACTIONS.map(itemHtml).join('');
    if (danceList) danceList.innerHTML = DANCES.map(itemHtml).join('');
  }

  function findItem(kind, id) {
    var list = kind === 'dance' ? DANCES : ACTIONS;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  function isOpen() {
    var panel = $('action-panel');
    return !!panel && !panel.classList.contains('hidden');
  }

  // Clamp a panel position so the whole panel stays inside the viewport and
  // write it to the element. Returns the clamped position.
  function applyPanelPos(left, top) {
    var panel = $('action-panel');
    if (!panel) return { left: 0, top: 0 };
    var vw = window.innerWidth || 1920;
    var vh = window.innerHeight || 1080;
    var pw = panel.offsetWidth || 360;
    var ph = panel.offsetHeight || 440;
    var cl = Math.min(Math.max(12, Math.round(Number(left) || 0)), Math.max(12, vw - pw - 12));
    var ct = Math.min(Math.max(12, Math.round(Number(top) || 0)), Math.max(12, vh - ph - 12));
    panel.style.left = cl + 'px';
    panel.style.top = ct + 'px';
    return { left: cl, top: ct };
  }

  function positionPanel() {
    var panel = $('action-panel');
    if (!panel || panel.classList.contains('hidden')) return;
    if (userPos) {
      userPos = applyPanelPos(userPos.left, userPos.top);
      return;
    }
    var vw = window.innerWidth || 1920;
    var vh = window.innerHeight || 1080;
    var pw = panel.offsetWidth || 360;
    var ph = panel.offsetHeight || 440;
    var left = vw - pw - 24;
    var top = Math.max(12, (vh - ph) / 2 - 30);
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
      var bodyTop = bounds.top + Math.min(84, Math.max(24, bounds.height * 0.18));
      if (vw - bounds.right >= pw + gap + 8) {
        left = bounds.right + gap;
        top = bodyTop;
      } else if (bounds.left >= pw + gap + 8) {
        left = bounds.left - pw - gap;
        top = bodyTop;
      } else {
        left = bounds.left + bounds.width / 2 - pw / 2;
        top = bounds.top - ph - 16;
        if (top < 12) top = Math.min(vh - ph - 12, bounds.bottom + 14);
      }
    }
    left = Math.min(Math.max(12, left), Math.max(12, vw - pw - 12));
    top = Math.min(Math.max(12, top), Math.max(12, vh - ph - 12));
    panel.style.left = Math.round(left) + 'px';
    panel.style.top = Math.round(top) + 'px';
  }

  function selectTab(tab) {
    activeTab = tab === 'dances' ? 'dances' : 'actions';
    var panel = $('action-panel');
    if (!panel) return;
    panel.querySelectorAll('.ap-tab').forEach(function (btn) {
      var on = btn.dataset.apTab === activeTab;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    panel.querySelectorAll('.ap-pane').forEach(function (pane) {
      pane.classList.toggle('hidden', pane.dataset.apPane !== activeTab);
    });
    var sub = $('ap-sub');
    if (sub) sub.textContent = TAB_SUBS[activeTab];
    positionPanel();
  }

  function activeKindPlaying() {
    if (lastDetail && lastDetail.status !== 'idle' && lastDetail.kind && lastDetail.id) {
      return { kind: lastDetail.kind, id: lastDetail.id };
    }
    var mmd = window.sparkleMMD;
    var cur = mmd && typeof mmd.getCurrentMotion === 'function' ? mmd.getCurrentMotion() : null;
    if (cur && cur.kind && cur.id) return { kind: cur.kind, id: cur.id };
    return null;
  }

  function fmtTime(sec) {
    var s = Math.max(0, Math.floor(Number(sec) || 0));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }

  function updateProgress() {
    var mmd = window.sparkleMMD;
    var cur = mmd && typeof mmd.getCurrentMotion === 'function' ? mmd.getCurrentMotion() : null;
    var bar = $('ap-progress');
    var fill = $('ap-progress-fill');
    if (!bar || !fill) return;
    if (!cur || cur.status !== 'playing' || cur.hold || !(cur.duration > 0)) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    var pct = Math.max(0, Math.min(1, (Number(cur.time) || 0) / cur.duration));
    fill.style.width = (pct * 100).toFixed(1) + '%';
    bar.title = fmtTime(cur.time) + ' / ' + fmtTime(cur.duration);
  }

  function startProgressTimer() {
    if (progressTimer) return;
    progressTimer = setInterval(updateProgress, 150);
  }

  function stopProgressTimer() {
    if (progressTimer) {
      clearInterval(progressTimer);
      progressTimer = null;
    }
  }

  function renderMotion(detail, opts) {
    opts = opts || {};
    if (detail && typeof detail === 'object') {
      lastDetail = detail;
    } else {
      lastDetail = { status: 'idle' };
    }
    var panel = $('action-panel');
    var d = lastDetail;
    var status = d.status || 'idle';
    var playing = status === 'loading' || status === 'playing';

    // Highlight the active row in both lists.
    if (panel) {
      panel.querySelectorAll('.ap-item').forEach(function (el) {
        var on = playing && el.dataset.apKind === d.kind && el.dataset.apId === d.id;
        el.classList.toggle('active', on);
        el.classList.toggle('is-loading', on && status === 'loading');
        el.setAttribute('aria-pressed', on ? 'true' : 'false');
        var stateEl = el.querySelector('.ap-item-state');
        if (stateEl) {
          if (!on) stateEl.textContent = '';
          else if (status === 'loading') stateEl.textContent = '⏳ Đang tải';
          else if (d.kind === 'dance') stateEl.textContent = d.audioFailed ? '💃 Đang nhảy' : '♪ Đang phát';
          else if (d.hold) stateEl.textContent = '📌 Đang giữ';
          else stateEl.textContent = '▶ Đang diễn';
        }
      });
    }

    var dot = $('ap-status-dot');
    var statusText = $('ap-status-text');
    var stopBtn = $('ap-stop');
    var bar = $('ap-progress');
    var tbBtn = $('btn-tb-action');

    if (dot) {
      dot.classList.toggle('live', status === 'playing');
      dot.classList.toggle('loading', status === 'loading');
    }
    if (tbBtn) {
      tbBtn.classList.toggle('playing', playing);
      tbBtn.classList.toggle('loading', status === 'loading');
    }
    if (stopBtn) stopBtn.classList.toggle('hidden', !playing);

    if (status === 'idle') {
      if (statusText) statusText.textContent = preparing ? '⏳ Đang chuẩn bị chế độ 3D…' : 'Đang ở dáng chờ';
      if (bar) bar.classList.add('hidden');
      stopProgressTimer();
    } else if (status === 'loading') {
      if (statusText) statusText.textContent = (preparing ? '⏳ Đang chuẩn bị 3D: ' : '⏳ Đang tải: ') + (d.name || '');
      if (bar) bar.classList.add('hidden');
      stopProgressTimer();
    } else {
      var label = d.name || '';
      if (d.kind === 'dance') {
        if (d.audioFailed) label = '💃 Đang nhảy (không có âm thanh): ' + label;
        else label = '♪ Đang nhảy: ' + label;
      } else if (d.hold) {
        label = '📌 Đang giữ dáng: ' + label;
      } else {
        label = '🎭 Đang diễn: ' + label;
      }
      if (statusText) statusText.textContent = label;
      if (bar) bar.classList.toggle('hidden', !!d.hold || !(d.duration > 0));
      updateProgress();
      if (isOpen()) startProgressTimer();
    }

    if (isOpen() && !opts.skipPosition) positionPanel();
  }

  function open(tab) {
    var panel = $('action-panel');
    if (!panel) return;
    if (window.sparkleCharacters && typeof window.sparkleCharacters.togglePopup === 'function') {
      try { window.sparkleCharacters.togglePopup(false); } catch (_) {}
    }
    panel.classList.remove('hidden');
    if (tab) selectTab(tab);
    // Sync with the controller in case a motion is already running.
    var mmd = window.sparkleMMD;
    var cur = mmd && typeof mmd.getCurrentMotion === 'function' ? mmd.getCurrentMotion() : null;
    if (cur) {
      renderMotion(cur, { skipPosition: true });
    } else if (!preparing) {
      renderMotion({ status: 'idle' }, { skipPosition: true });
    }
    positionPanel();
    if (lastDetail && lastDetail.status === 'playing' && isOpen()) startProgressTimer();
  }

  function close() {
    var panel = $('action-panel');
    if (panel) panel.classList.add('hidden');
    stopProgressTimer();
  }

  function toggle(tab) {
    if (isOpen() && !tab) close();
    else open(tab);
  }

  function friendlyError(err) {
    var code = String(err && err.message ? err.message : err || '');
    if (code === '3d_unavailable' || code === 'app_not_ready') {
      return '⚠ Không bật được chế độ 3D cho nhân vật này.';
    }
    if (code === '3d_not_ready' || code === '3d_load_failed') {
      return '⚠ Chế độ 3D chưa sẵn sàng — hãy thử lại sau khi mô hình tải xong.';
    }
    if (code === 'empty_motion') {
      return '⚠ Mẫu 3D hiện tại không khớp xương với động tác này. Hãy dùng nhân vật Sparkle (3D).';
    }
    if (code === 'missing_vmd') return '⚠ Thiếu tệp động tác.';
    if (/fetch|load|network|404|Failed/i.test(code)) {
      return '⚠ Không tải được tệp động tác. Kiểm tra lại tài nguyên trong thư mục assets.';
    }
    return '⚠ Không phát được động tác: ' + code;
  }

  async function ensure3DReady() {
    var app = window.sparkleApp;
    if (!app) throw new Error('app_not_ready');
    if (typeof app.getViewMode === 'function' && app.getViewMode() !== '3d') {
      var ok = await app.setViewMode('3d');
      if (!ok) throw new Error('3d_unavailable');
    }
    var mmd = window.sparkleMMD;
    if (!mmd) throw new Error('3d_unavailable');
    if (typeof mmd.isLoaded !== 'function' || !mmd.isLoaded()) {
      if (typeof mmd.init === 'function') await mmd.init();
    }
    if (typeof mmd.isLoaded !== 'function' || !mmd.isLoaded()) {
      throw new Error('3d_not_ready');
    }
    return mmd;
  }

  async function runMotion(cfg) {
    if (!cfg) return;
    var mmdApi = window.sparkleMMD;
    var cur = mmdApi && typeof mmdApi.getCurrentMotion === 'function' ? mmdApi.getCurrentMotion() : null;
    // Clicking the row that is already playing (or loading) stops it.
    if (cur && cur.kind === cfg.kind && cur.id === cfg.id) {
      runSeq++;
      preparing = false;
      try { if (typeof mmdApi.stopMotion === 'function') mmdApi.stopMotion(); } catch (_) {}
      renderMotion({ status: 'idle' });
      return;
    }

    var seq = ++runSeq;
    preparing = true;
    renderMotion({ status: 'loading', kind: cfg.kind, id: cfg.id, name: cfg.name });

    try {
      var mmd = await ensure3DReady();
      if (seq !== runSeq) return;
      // The controller may already be busy loading/playing something else:
      // playMotion supersedes it (and keeps the audio in sync).
      var payload = {
        kind: cfg.kind, id: cfg.id, name: cfg.name,
        vmd: cfg.vmd, expressionUrl: cfg.expressionUrl,
        musicUrl: cfg.musicUrl, hold: !!cfg.hold, loop: !!cfg.loop
      };
      preparing = false;
      await mmd.playMotion(payload);
    } catch (err) {
      if (seq !== runSeq) return;
      preparing = false;
      renderMotion({ status: 'idle' });
      toast(friendlyError(err), 3200);
    }
  }

  function stop() {
    runSeq++;
    preparing = false;
    var mmd = window.sparkleMMD;
    var stopped = false;
    if (mmd && typeof mmd.stopMotion === 'function') {
      try { stopped = mmd.stopMotion(); } catch (_) { stopped = false; }
    }
    if (!stopped) renderMotion({ status: 'idle' });
  }

  function playAction(id) {
    var item = findItem('action', id);
    if (!item) return Promise.resolve(false);
    return runMotion(item);
  }

  function playDance(id) {
    var item = findItem('dance', id);
    if (!item) return Promise.resolve(false);
    return runMotion(item);
  }

  function bindEvents() {
    var panel = $('action-panel');
    if (!panel) return;

    var tbBtn = $('btn-tb-action');
    if (tbBtn) {
      tbBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        toggle();
      });
    }

    panel.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('#ap-close')) {
        e.stopPropagation();
        close();
        return;
      }
      if (t.closest('#ap-stop')) {
        e.stopPropagation();
        stop();
        return;
      }
      var tabBtn = t.closest('.ap-tab');
      if (tabBtn) {
        e.stopPropagation();
        selectTab(tabBtn.dataset.apTab);
        return;
      }
      var itemBtn = t.closest('.ap-item');
      if (itemBtn) {
        e.stopPropagation();
        var item = findItem(itemBtn.dataset.apKind, itemBtn.dataset.apId);
        if (item) {
          // Unlock the audio context synchronously inside the click gesture so
          // the song can still start after the 3D model finishes loading.
          if (item.kind === 'dance' && window.sparkleMMD && typeof window.sparkleMMD.unlockAudio === 'function') {
            try { window.sparkleMMD.unlockAudio(); } catch (_) {}
          }
          runMotion(item);
        }
      }
    });
    // Drag the floating panel by pressing and holding its title bar.
    var head = panel.querySelector('.ap-head');
    if (head) {
      head.addEventListener('pointerdown', function (e) {
        if (e.button !== undefined && e.button !== 0) return;
        var t = e.target;
        if (t && t.closest && t.closest('button')) return; // close button etc.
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
      }
      head.addEventListener('pointerup', endDrag);
      head.addEventListener('pointercancel', endDrag);
      head.addEventListener('lostpointercapture', function () {
        // Capture lost without pointerup (e.g. window blur): stop dragging but
        // keep whichever position the panel already reached.
        if (!dragState) return;
        dragState = null;
        panel.classList.remove('dragging');
        if (userPos) userPos = applyPanelPos(userPos.left, userPos.top);
      });
      head.addEventListener('dblclick', function (e) {
        var t = e.target;
        if (t && t.closest && t.closest('button')) return;
        // Double-click on the title bar: back to automatic placement.
        userPos = null;
        positionPanel();
      });
    }

    // Prevent clicks inside the panel from leaking to the canvas underneath.
    panel.addEventListener('pointerdown', function (e) { e.stopPropagation(); });

    window.addEventListener('sparkle:motion', function (e) {
      var d = (e && e.detail) || { status: 'idle' };
      // Ignore idle chatter emitted while a local 3D preparation is underway.
      if (preparing && d.status === 'idle') return;
      renderMotion(d);
    });
    ['sparkle:mmd-loaded', 'sparkle:mmd-disposed', 'sparkle:mmd-model-changed', 'sparkle:view-mode'].forEach(function (evt) {
      window.addEventListener(evt, function () {
        if (isOpen()) positionPanel();
      });
    });
    window.addEventListener('resize', function () {
      if (!isOpen()) return;
      // If the user dragged the panel, keep their spot (clamped on-screen).
      if (userPos) {
        userPos = applyPanelPos(userPos.left, userPos.top);
      } else {
        positionPanel();
      }
    });
    window.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape' || !isOpen()) return;
      var shot = $('screenshot-overlay');
      if (shot && !shot.classList.contains('hidden')) return;
      close();
    });
  }

  function init() {
    if (initialized) return;
    initialized = true;
    buildLists();
    selectTab('actions');
    bindEvents();
    var mmd = window.sparkleMMD;
    var cur = mmd && typeof mmd.getCurrentMotion === 'function' ? mmd.getCurrentMotion() : null;
    renderMotion(cur || { status: 'idle' }, { skipPosition: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.sparkleActions = {
    open: open,
    close: close,
    toggle: toggle,
    isOpen: isOpen,
    selectTab: selectTab,
    playAction: playAction,
    playDance: playDance,
    stop: stop,
    refresh: function () { renderMotion(lastDetail); },
    resetPanelPosition: function () { userPos = null; positionPanel(); },
    isPanelMoved: function () { return !!userPos; },
    actions: ACTIONS,
    dances: DANCES
  };
})();

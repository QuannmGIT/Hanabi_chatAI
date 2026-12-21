/*
 * HUD CHẨN ĐOÁN TEXTURE/MATERIAL – LOGIC (FILE TẠM, CHỈ ĐỌC)
 * --------------------------------------------------------------------------
 * Trang cha nhúng app gốc "/" trong iframe cùng origin, phủ HUD ở lớp cha.
 * KHÔNG sửa bất kỳ file gốc nào. Thao tác trên cảnh 3D chỉ là tạm thời
 * trong bộ nhớ (đổi outfit/mảnh/extras để soi, đổi emissive để chiếu sáng
 * vùng lỗi rồi trả lại nguyên trạng khi bỏ chọn).
 *
 * Gỡ HUD hoàn toàn: xoá thư mục assets/web/debug/.
 */
(function () {
  'use strict';

  var DATA = window.TEX_AUDIT_DATA;
  if (!DATA || !DATA.issues) {
    document.body.innerHTML = '<pre style="color:#f88;padding:16px">Không tải được tex_audit_data.js</pre>';
    return;
  }

  var frame = document.getElementById('appFrame');
  var rootEl = document.getElementById('hudRoot');
  var listEl = document.getElementById('hudList');
  var detailEl = document.getElementById('hudDetail');
  var statusEl = document.getElementById('hudStatus');
  var summaryEl = document.getElementById('hudSummary');
  var filtersEl = document.getElementById('hudFilters');
  var btnReopen = document.getElementById('btnReopen');

  var SEV_ORDER = { high: 0, medium: 1, low: 2, info: 3, ok: 4 };
  var SEV_LABEL = DATA.sevLabel || { high: 'CAO', medium: 'TRUNG BÌNH', low: 'THẤP', info: 'THÔNG TIN', ok: 'ĐÃ KIỂM TRA' };
  var HIGHLIGHT_RGB = [1.0, 0.30, 0.06];

  var state = {
    selectedId: null,
    filter: 'all',
    busy: false,
    token: 0,
    hook: null,
    hl: [],
    hlNoteEl: null,
    savedExtras: null,
    frameCssInjected: false,
    ready: false,
    chain: Promise.resolve()
  };

  /* ------------------------------------------------------------------ */
  /* Tiện ích DOM                                                        */
  /* ------------------------------------------------------------------ */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function setStatus(text, kind) {
    statusEl.textContent = text;
    statusEl.className = 'hud-status' + (kind ? ' ' + kind : '');
  }

  function zeroExtras() {
    return {
      wombtattoo: 0, buttmark: 0, egg: 0, rub: 0, cum: 0, penis: 0,
      semen: {
        armpit: false, chest: false, face: false, finger: false, foot: false,
        palm: false, hipback: false, knee: false, spain: false, vagina: false, footVariant: 0
      }
    };
  }

  function findIssue(id) {
    for (var i = 0; i < DATA.issues.length; i++) if (DATA.issues[i].id === id) return DATA.issues[i];
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* Truy cập iframe app gốc                                             */
  /* ------------------------------------------------------------------ */
  function appWin() {
    try { return frame.contentWindow || null; } catch (_) { return null; }
  }

  function injectFrameCss() {
    if (state.frameCssInjected) return;
    var w = appWin();
    if (!w || !w.document || !w.document.head) return;
    try {
      var st = w.document.createElement('style');
      st.id = 'tex-audit-frame-style';
      st.textContent =
        '#chat-shell,#char-popup,#action-panel,#subtitle-pill,#sparkle-toolbar,' +
        '#sparxie-outfit-ui,#screenshot-overlay,#screenshot-hint,' +
        '[class*="settings-"],[id*="settings-"],[id*="modal"]{display:none!important;}' +
        'html,body{background:#34343a!important;overflow:hidden!important;}';
      w.document.head.appendChild(st);
      // Phím tắt H / Esc vẫn hoạt động khi focus đang ở trong iframe (vừa kéo xoay nhân vật).
      if (!w.__texAuditKeyBound) {
        w.__texAuditKeyBound = true;
        w.document.addEventListener('keydown', function (ev) {
          if (ev.key === 'h' || ev.key === 'H' || ev.key === 'Escape') handleKey(ev);
        });
      }
      state.frameCssInjected = true;
    } catch (_) {}
  }

  function handleKey(ev) {
    var t = ev.target;
    var tag = t && t.tagName ? t.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable)) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.key === 'h' || ev.key === 'H') { toggleHud(); }
    else if (ev.key === 'Escape') { if (state.selectedId) clearSelection(); }
  }

  async function waitFor(fn, timeoutMs, label) {
    var t0 = Date.now();
    var lastErr = null;
    while (Date.now() - t0 < timeoutMs) {
      try {
        var v = fn();
        if (v) return v;
      } catch (e) { lastErr = e; }
      await sleep(150);
    }
    throw new Error('Hết thời gian chờ: ' + label + (lastErr ? ' (' + (lastErr.message || lastErr) + ')' : ''));
  }

  function isModelReady(w, key) {
    var mmd = w.sparkleMMD;
    var panel = w.SparxieOutfitPanel;
    if (!mmd || !panel) return false;
    if (typeof mmd.isLoaded === 'function' && !mmd.isLoaded()) return false;
    if (typeof mmd.getModelKey === 'function' && mmd.getModelKey() !== key) return false;
    if (typeof panel.getProfile === 'function' && panel.getProfile() !== key) return false;
    if (!panel.getAppliedModel()) return false;
    var cur = mmd.getCurrentModel();
    if (!cur || !cur.mesh) return false;
    return true;
  }

  function texturesSettled(w) {
    var m = w.sparkleMMD.getCurrentModel();
    if (!m || !m.mesh) return true;
    var mats = Array.isArray(m.mesh.material) ? m.mesh.material : [m.mesh.material];
    for (var i = 0; i < mats.length; i++) {
      var mt = mats[i];
      if (!mt || mt.visible === false) continue;
      var t = null;
      try {
        t = (mt.uniforms && mt.uniforms.map && mt.uniforms.map.value) || mt.map || null;
      } catch (_) {}
      if (!t || !t.image) continue;
      var im = t.image;
      if (im.complete === false) return false;
      if (im.naturalWidth !== undefined && im.naturalWidth > 0 && im.naturalWidth <= 32) return false;
    }
    return true;
  }

  function extrasSettled(w, mods) {
    var scene = w.sparkleMMD.getScene();
    if (!scene || typeof scene.traverse !== 'function') return false;
    var found = {};
    scene.traverse(function (o) {
      if (o && o.userData && o.userData.spxExtra && o.visible && o.userData.spxModule) {
        found[o.userData.spxModule] = true;
      }
    });
    for (var i = 0; i < mods.length; i++) if (!found[mods[i]]) return false;
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* Chiếu sáng vùng lỗi                                                 */
  /* ------------------------------------------------------------------ */
  function getEmissive(mt) {
    try {
      if (mt.uniforms && mt.uniforms.emissive && mt.uniforms.emissive.value && mt.uniforms.emissive.value.isColor) {
        return mt.uniforms.emissive.value;
      }
      if (mt.emissive && mt.emissive.isColor) return mt.emissive;
    } catch (_) {}
    return null;
  }

  function clearHighlight() {
    var w = appWin();
    if (state.hook) {
      try { if (w && w.sparkleMMD && w.sparkleMMD.removeFrameHook) w.sparkleMMD.removeFrameHook(state.hook); } catch (_) {}
      state.hook = null;
    }
    for (var i = 0; i < state.hl.length; i++) {
      var e = state.hl[i];
      try { e.em.copy(e.orig); } catch (_) {}
      if (e.op && e.outline) {
        try { for (var c = 0; c < 3; c++) e.op.color[c] = e.outline[c]; } catch (_) {}
      }
    }
    state.hl = [];
  }

  function matNameMatches(name, patterns) {
    if (!patterns) return false;
    for (var i = 0; i < patterns.length; i++) {
      var p = patterns[i];
      if (name === p) return true;
      if (p.charAt(p.length - 1) === '_' && name.indexOf(p) === 0) return true;
    }
    return false;
  }

  function applyHighlight(w, spec) {
    clearHighlight();
    if (!spec || spec.type === 'none' || !w || !w.sparkleMMD) return 0;
    var entries = [];
    var seen = [];
    function addMat(mt) {
      if (!mt) return;
      if (seen.indexOf(mt) !== -1) return;
      var em = getEmissive(mt);
      if (!em) return;
      seen.push(mt);
      // Viền outline (OutlineEffect) phủ lên các dải vải rất mỏng (vd. Lun_BraClip):
      // tạm đổi cả màu viền sang cam để vùng lỗi vẫn nổi bật, trả lại khi bỏ chọn.
      var op = mt.userData && mt.userData.outlineParameters;
      var outline = (op && Array.isArray(op.color) && op.color.length >= 3) ? op.color.slice(0, 3) : null;
      entries.push({ mat: mt, em: em, orig: em.clone(), op: op || null, outline: outline });
    }
    if (spec.type === 'extras') {
      var scene = w.sparkleMMD.getScene();
      if (scene && typeof scene.traverse === 'function') {
        scene.traverse(function (o) {
          if (!o || !o.userData || !o.userData.spxExtra) return;
          if (!o.visible) return;
          if (spec.modules && spec.modules.indexOf(o.userData.spxModule) === -1) return;
          addMat(o.material);
        });
      }
    } else {
      var m = w.sparkleMMD.getCurrentModel();
      if (m && m.mesh) {
        var mats = Array.isArray(m.mesh.material) ? m.mesh.material : [m.mesh.material];
        for (var i = 0; i < mats.length; i++) {
          var mt = mats[i];
          if (!mt || mt.visible === false) continue;
          var name = mt.name || '';
          if (spec.type === 'mats') {
            if (!matNameMatches(name, spec.include)) continue;
            if (spec.exclude && matNameMatches(name, spec.exclude)) continue;
          }
          addMat(mt);
        }
      }
    }
    if (!entries.length) return 0;

    var hl = entries[0].orig.clone();
    hl.setRGB(HIGHLIGHT_RGB[0], HIGHLIGHT_RGB[1], HIGHLIGHT_RGB[2]);

    state.hl = entries;
    state.hook = function () {
      var t = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      var k = 0.52 + 0.42 * (0.5 + 0.5 * Math.sin(t * 0.0065));
      for (var j = 0; j < entries.length; j++) {
        var ej = entries[j];
        ej.em.copy(ej.orig).lerp(hl, k);
        if (ej.outline) {
          for (var c = 0; c < 3; c++) {
            ej.op.color[c] = ej.outline[c] + (HIGHLIGHT_RGB[c] - ej.outline[c]) * k;
          }
        }
      }
    };
    w.sparkleMMD.addFrameHook(state.hook);
    return entries.length;
  }

  /* Xoay nhân vật quanh trục đứng (mô phỏng kéo chuột ngang trên canvas). */
  function rotateBy(w, rad) {
    var api = w.sparkleMMD;
    var c = api.getCenter();
    var canvas = w.document.getElementById('mmd-canvas');
    if (!c || !canvas || !isFinite(rad) || !rad) return;
    var dx = rad / 0.012; // ROTATE_YAW_SPEED trong mmd_controller.js
    function fire(type, target, x, y, buttons) {
      var ev;
      try {
        ev = new w.PointerEvent(type, {
          bubbles: true, cancelable: true, clientX: x, clientY: y,
          button: 0, buttons: buttons, pointerId: 77, pointerType: 'mouse', isPrimary: true
        });
      } catch (_) {
        ev = new w.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: buttons });
      }
      target.dispatchEvent(ev);
    }
    fire('pointerdown', canvas, c.x, c.y, 1);
    fire('pointermove', w, c.x + dx * 0.5, c.y, 1);
    fire('pointermove', w, c.x + dx, c.y, 1);
    fire('pointerup', w, c.x + dx, c.y, 0);
  }

  /* ------------------------------------------------------------------ */
  /* Trạng thái extras của người dùng (khôi phục khi bỏ chọn)            */
  /* ------------------------------------------------------------------ */
  function captureSavedExtras(w) {
    if (state.savedExtras !== null) return;
    var panel = w.SparxieOutfitPanel;
    if (!panel || typeof panel.getExtras !== 'function') return;
    try {
      if (panel.getProfile && panel.getProfile() === 'sparkle') {
        state.savedExtras = panel.getExtras();
      }
    } catch (_) {}
  }

  function restoreSavedExtrasIfSparkle(w) {
    if (state.savedExtras === null) return;
    var panel = w && w.SparxieOutfitPanel;
    if (!panel || typeof panel.setExtras !== 'function') return;
    try {
      if (panel.getProfile && panel.getProfile() === 'sparkle') {
        panel.setExtras(state.savedExtras);
      }
    } catch (_) {}
  }

  /* ------------------------------------------------------------------ */
  /* Chuẩn bị cảnh theo issue                                            */
  /* ------------------------------------------------------------------ */
  async function prepare(issue, token) {
    var w = appWin();
    await waitFor(function () {
      var win = appWin();
      return frame.contentDocument && frame.contentDocument.readyState === 'complete' &&
        win && win.sparkleApp && win.sparkleMMD && win.SparxieOutfitPanel;
    }, 120000, 'app trong iframe khởi động');
    if (token !== state.token) return;
    w = appWin();
    injectFrameCss();
    state.ready = true;

    if (issue.setup) {
      var modeNow = '';
      try { modeNow = w.sparkleApp.getViewMode ? w.sparkleApp.getViewMode() : ''; } catch (_) {}
      var loadedNow = !!(w.sparkleMMD.isLoaded && w.sparkleMMD.isLoaded());
      // Chỉ gọi setViewMode('3d') khi chưa ở chế độ 3D đã nạp xong: hàm này luôn
      // nạp lại model đang active và sẽ đè lên setModel() mà HUD sắp gọi.
      if (modeNow !== '3d' || !loadedNow) {
        if (token === state.token) setStatus('Đang chuyển sang chế độ 3D…', 'busy');
        // setViewMode('3d') có thể trả về false nếu lúc đó app đang chạy một lần
        // chuyển chế độ khác (vd. boot đang chuyển 2D): thử lại định kỳ. Nếu nó
        // liên tục từ chối (nhân vật đang active không hỗ trợ 3D) thì báo lỗi rõ.
        var tStart = Date.now();
        var lastTry = 0;
        var rejectSince = 0;
        while (Date.now() - tStart < 180000) {
          if (w.sparkleMMD.isLoaded && w.sparkleMMD.isLoaded()) break;
          if (rejectSince && Date.now() - rejectSince > 8000) {
            throw new Error('Không bật được chế độ 3D – hãy chọn nhân vật Sparkle hoặc Evanescia trong app rồi thử lại');
          }
          if (Date.now() - lastTry > 700) {
            lastTry = Date.now();
            try {
              var r = w.sparkleApp.setViewMode('3d');
              if (r && typeof r.then === 'function') {
                r.then(function (ok) {
                  if (ok === false && w.sparkleApp.getViewMode() !== '3d') { if (!rejectSince) rejectSince = Date.now(); }
                  else rejectSince = 0;
                }, function () {});
              } else if (r === false) {
                if (!rejectSince) rejectSince = Date.now();
              } else {
                rejectSince = 0;
              }
            } catch (_) {}
          }
          await sleep(180);
          if (token !== state.token) return;
        }
        if (!(w.sparkleMMD.isLoaded && w.sparkleMMD.isLoaded())) throw new Error('Hết thời gian chờ nạp model 3D');
      }
      if (token !== state.token) return;

      var key = issue.setup.model;
      var curKey = w.sparkleMMD.getModelKey ? w.sparkleMMD.getModelKey() : 'sparkle';
      if (curKey !== key) {
        // Trả extras của Sparkle về trạng thái người dùng trước khi rời model.
        if (curKey === 'sparkle') restoreSavedExtrasIfSparkle(w);
        if (token === state.token) setStatus('Đang nạp ' + (key === 'sparkle' ? 'Sparkle' : 'Evanescia') + '…', 'busy');
        try {
          var p = w.sparkleMMD.setModel(key);
          if (p && typeof p.then === 'function') p.catch(function () {});
        } catch (_) {}
      }
      await waitFor(function () { return isModelReady(w, key); }, 180000, 'model ' + key + ' sẵn sàng');
      // Chờ panel sync (700ms) và lần đẩy extras trễ 350ms.
      await sleep(650);
      if (token !== state.token) return;

      var panel = w.SparxieOutfitPanel;
      var setup = issue.setup;
      if (key === 'sparkle') {
        captureSavedExtras(w);
        if (setup.outfit === 'nude' && typeof panel.unlockNude === 'function') {
          try { panel.unlockNude('17012007'); } catch (_) {}
        }
        panel.setOutfit(setup.outfit);
        if (typeof panel.setExtras === 'function') {
          panel.setExtras(setup.extras || zeroExtras());
        }
      } else {
        panel.setOutfit(setup.outfit);
        if (setup.pieces) {
          var fams = ['lunar', 'lingerie'];
          for (var fi = 0; fi < fams.length; fi++) {
            var fam = fams[fi];
            var map = setup.pieces[fam] || {};
            for (var k in map) {
              if (Object.prototype.hasOwnProperty.call(map, k)) {
                try { panel.setPiece(k, !!map[k], fam); } catch (_) {}
              }
            }
          }
        }
      }

      await sleep(80);
      await waitFor(function () { return texturesSettled(w); }, 20000, 'texture hiển thị').catch(function () {});
      if (token !== state.token) return;

      if (setup.extras) {
        // Chỉ chờ những module extras thực sự được bật trong kịch bản (giá trị 0 = tắt).
        var needMods = [];
        var ex = setup.extras;
        if (ex.wombtattoo) needMods.push('wombtattoo');
        if (ex.buttmark) needMods.push('buttmark');
        if (ex.egg) needMods.push('egg');
        if (ex.rub) needMods.push('rub');
        if (ex.cum) needMods.push('cum');
        if (ex.penis) needMods.push('penis');
        if (ex.semen) {
          var anySemen = false;
          for (var sk in ex.semen) {
            if (Object.prototype.hasOwnProperty.call(ex.semen, sk) && ex.semen[sk]) { anySemen = true; break; }
          }
          if (anySemen) needMods.push('semen');
        }
        if (needMods.length) {
          if (token === state.token) setStatus('Đang nạp extras…', 'busy');
          await waitFor(function () { return extrasSettled(w, needMods); }, 20000, 'extras').catch(function () {});
        }
      }
      await sleep(280);
      if (token !== state.token) return;
    }

    // Xoay nhân vật theo focus.yaw (ví dụ 180° để soi phía sau).
    try {
      if (w.sparkleMMD.resetRotation) w.sparkleMMD.resetRotation();
      var yawDeg = issue.focus && issue.focus.yaw ? issue.focus.yaw : 0;
      if (issue.setup && yawDeg) {
        await sleep(90);
        rotateBy(w, yawDeg * Math.PI / 180);
        await sleep(160);
      }
    } catch (_) {}
    if (token !== state.token) return;

    var n = applyHighlight(w, issue.highlight);
    state.busy = false;
    state.token = token;

    // Ghi chú chiếu sáng trong detail
    if (state.hlNoteEl) {
      if (n > 0) {
        var note = 'Đang chiếu sáng vùng lỗi: ' + n + ' material (màu cam nhấp nháy). ';
        if (yawDeg) note += 'Đã xoay nhân vật ' + yawDeg + '° để thấy vùng cần soi. ';
        note += 'Có thể kéo xoay / cuộn thu phóng nhân vật ở vùng bên phải.';
        state.hlNoteEl.textContent = note;
        state.hlNoteEl.className = 'hl-note on';
      } else if (issue.highlight && issue.highlight.type !== 'none') {
        state.hlNoteEl.textContent = 'Không tìm thấy material nào đang hiển thị để chiếu sáng. Hãy thử bấm "Soi lại vị trí này".';
        state.hlNoteEl.className = 'hl-note';
      } else {
        state.hlNoteEl.textContent = (issue.highlight && issue.highlight.type === 'none')
          ? 'Mục này không có vùng nhân vật cụ thể để chiếu sáng (thông tin toàn cục / đã kiểm tra).'
          : 'Mục này không có vùng chiếu sáng.';
        state.hlNoteEl.className = 'hl-note off';
      }
      if (!state.hlNoteEl.className) state.hlNoteEl.className = 'hl-note';
    }
    renderActiveUi(n);
  }

  function selectById(id) {
    var issue = findIssue(id);
    if (!issue) return false;
    state.token += 1;
    var token = state.token;
    state.selectedId = issue.id;
    state.busy = true;
    clearHighlight();
    renderList();
    renderDetail(issue);
    renderActiveUi(0);
    setStatus('Đang chuẩn bị vị trí ' + issue.id + '…', 'busy');
    // Xếp hàng các lần chuẩn bị để không giẫm lên thao tác nạp model đang chạy dở;
    // lần nào bị thay thế (token cũ) sẽ tự thoát ở điểm kiểm tra kế tiếp.
    state.chain = state.chain.then(function () {
      if (token !== state.token) return;
      return prepare(issue, token).catch(function (e) {
        if (token !== state.token) return;
        state.busy = false;
        setStatus('Lỗi khi chuẩn bị ' + issue.id + ': ' + (e && e.message ? e.message : e), 'err');
        renderActiveUi(0);
      });
    });
    return true;
  }

  function clearSelection() {
    state.token += 1;
    state.selectedId = null;
    state.busy = false;
    clearHighlight();
    var w = appWin();
    if (w) restoreSavedExtrasIfSparkle(w);
    state.hlNoteEl = null;
    renderList();
    renderEmptyDetail();
    renderActiveUi(-1);
    if (state.ready) setStatus('Đã bỏ chọn · vùng chiếu sáng đã tắt.', '');
    else setStatus('Đang khởi động app…', '');
  }

  function reselect() {
    if (state.selectedId) selectById(state.selectedId);
  }

  /* ------------------------------------------------------------------ */
  /* UI: danh sách + bộ lọc + tổng quan                                  */
  /* ------------------------------------------------------------------ */
  var SEV_FILTERS = [
    ['all', 'Tất cả'],
    ['high', 'Cao'],
    ['medium', 'Trung bình'],
    ['low', 'Thấp'],
    ['info', 'Thông tin'],
    ['ok', 'Đã kiểm tra – ổn']
  ];

  function renderSummary() {
    var counts = { high: 0, medium: 0, low: 0, info: 0, ok: 0 };
    DATA.issues.forEach(function (it) { if (counts[it.sev] !== undefined) counts[it.sev]++; });
    summaryEl.innerHTML = '';
    summaryEl.appendChild(document.createTextNode('Tổng ' + DATA.issues.length + ' mục: '));
    var parts = [
      ['high', counts.high + ' cao'],
      ['medium', counts.medium + ' trung bình'],
      ['low', counts.low + ' thấp'],
      ['info', counts.info + ' thông tin'],
      ['ok', counts.ok + ' ổn']
    ];
    parts.forEach(function (p, i) {
      var b = el('b', 'sum-' + p[0], p[1]);
      summaryEl.appendChild(b);
      if (i < parts.length - 1) summaryEl.appendChild(document.createTextNode(' · '));
    });
  }

  function renderFilters() {
    filtersEl.innerHTML = '';
    SEV_FILTERS.forEach(function (f) {
      var btn = el('button', 'hud-filter' + (state.filter === f[0] ? ' active' : ''), f[1]);
      btn.type = 'button';
      btn.addEventListener('click', function () {
        state.filter = f[0];
        renderFilters();
        renderList();
      });
      filtersEl.appendChild(btn);
    });
  }

  function renderList() {
    listEl.innerHTML = '';
    var items = DATA.issues.slice().sort(function (a, b) {
      var oa = SEV_ORDER[a.sev];
      var ob = SEV_ORDER[b.sev];
      var d = (oa === undefined ? 9 : oa) - (ob === undefined ? 9 : ob);
      return d !== 0 ? d : (a.id < b.id ? -1 : 1);
    });
    var shown = 0;
    items.forEach(function (it) {
      if (state.filter !== 'all' && it.sev !== state.filter) return;
      shown++;
      var btn = el('button', 'hud-item' +
        (state.selectedId === it.id ? ' selected' : '') +
        (state.selectedId === it.id && state.busy ? ' loading' : ''));
      btn.type = 'button';
      btn.setAttribute('data-issue-id', it.id);
      var badge = el('span', 'hud-badge sev-' + it.sev, SEV_LABEL[it.sev] || it.sev);
      var body = el('span', 'hud-item-body');
      body.appendChild(el('span', 'hud-item-title', it.id + ' · ' + it.title));
      body.appendChild(el('span', 'hud-item-meta', it.model + ' · ' + it.outfitLabel));
      btn.appendChild(badge);
      btn.appendChild(body);
      btn.addEventListener('click', function () { selectById(it.id); });
      listEl.appendChild(btn);
    });
    if (!shown) {
      listEl.appendChild(el('div', 'hud-empty', 'Không có mục nào trong bộ lọc này.'));
    }
  }

  /* ------------------------------------------------------------------ */
  /* UI: chi tiết issue                                                  */
  /* ------------------------------------------------------------------ */
  function renderEmptyDetail() {
    detailEl.innerHTML = '';
    var box = el('div', 'hud-empty');
    box.appendChild(el('p', '', 'Chọn một mục trong danh sách bên trên để HUD tự chuyển model / bộ trang phục / mảnh tương ứng và chiếu sáng vùng lỗi trên nhân vật.'));
    box.appendChild(el('p', '', 'Mẹo: nhấn H để ẩn/hiện HUD, Esc để bỏ chọn. Có thể kéo xoay và cuộn thu phóng nhân vật ở vùng bên phải.'));
    box.appendChild(el('p', '', 'Đây là HUD tạm, tách biệt hoàn toàn khỏi app gốc. Gỡ hoàn toàn bằng cách xoá thư mục assets/web/debug/.'));
    detailEl.appendChild(box);
    state.hlNoteEl = null;
  }

  function addSection(parent, title, nodeOrText) {
    var sec = el('div', 'detail-sec');
    sec.appendChild(el('h3', '', title));
    if (nodeOrText instanceof Node) sec.appendChild(nodeOrText);
    else sec.appendChild(el('p', '', nodeOrText));
    parent.appendChild(sec);
    return sec;
  }

  function chipsFor(list, cls) {
    var wrap = el('div', '');
    for (var i = 0; i < list.length; i++) {
      wrap.appendChild(el('span', 'chip' + (cls ? ' ' + cls : ''), list[i]));
    }
    return wrap;
  }

  function renderDetail(issue) {
    detailEl.innerHTML = '';
    state.hlNoteEl = null;

    var titleRow = el('div', 'detail-title');
    titleRow.appendChild(el('h2', '', issue.title));
    titleRow.appendChild(el('span', 'hud-badge sev-' + issue.sev, SEV_LABEL[issue.sev] || issue.sev));
    detailEl.appendChild(titleRow);
    detailEl.appendChild(el('div', 'detail-id', 'Mã ' + issue.id + ' · Nhóm: ' + issue.group));

    var note = el('div', 'hl-note', 'Đang chuẩn bị cảnh để chiếu sáng vùng lỗi…');
    detailEl.appendChild(note);
    state.hlNoteEl = note;

    // Thiết lập xem
    var setupBox = el('div', '');
    if (issue.setup) {
      setupBox.appendChild(el('span', 'chip hl', 'Model: ' + (issue.setup.model === 'sparkle' ? 'Sparkle' : 'Evanescia')));
      setupBox.appendChild(el('span', 'chip hl', 'Bộ: ' + issue.setup.outfit));
      if (issue.setup.pieces) {
        var onL = [], onG = [];
        ['lunar', 'lingerie'].forEach(function (fam) {
          var m = issue.setup.pieces[fam] || {};
          for (var k in m) {
            if (!Object.prototype.hasOwnProperty.call(m, k) || !m[k]) continue;
            if (fam === 'lunar') onL.push(k); else onG.push(k);
          }
        });
        if (onL.length) setupBox.appendChild(el('span', 'chip', 'Lunar: ' + onL.join(', ')));
        if (onG.length) setupBox.appendChild(el('span', 'chip', 'Lingerie: ' + onG.join(', ')));
      }
      if (issue.setup.extras) {
        var e = issue.setup.extras;
        var s = [];
        if (e.wombtattoo) s.push('wombtattoo=' + e.wombtattoo);
        if (e.egg) s.push('egg=' + e.egg);
        if (e.rub) s.push('rub=' + e.rub);
        if (e.cum) s.push('cum=' + e.cum);
        if (e.semen) {
          var sp = [];
          ['chest', 'knee', 'spain'].forEach(function (k) { if (e.semen[k]) sp.push(k); });
          if (sp.length) s.push('semen: ' + sp.join(', '));
        }
        setupBox.appendChild(el('span', 'chip', 'Extras: ' + s.join(' · ')));
      }
      if (issue.focus && issue.focus.yaw) {
        setupBox.appendChild(el('span', 'chip', 'Xoay tự động: ' + issue.focus.yaw + '°'));
      }
    } else {
      setupBox.appendChild(el('span', 'chip', 'Không đổi cảnh 3D (chỉ thông tin)'));
    }
    addSection(detailEl, 'Thiết lập xem', setupBox);

    // Hiện tượng
    if (issue.what && issue.what !== '—') addSection(detailEl, 'Hiện tượng', issue.what);

    // Bằng chứng
    if (issue.evidence && issue.evidence.length) {
      var ul = el('ul', '');
      issue.evidence.forEach(function (li) { ul.appendChild(el('li', '', li)); });
      addSection(detailEl, 'Bằng chứng', ul);
    }

    // Nguyên nhân
    if (issue.cause && issue.cause !== '—') addSection(detailEl, 'Nguyên nhân', issue.cause);

    // Hướng khắc phục
    if (issue.fix && issue.fix !== '—') addSection(detailEl, 'Hướng khắc phục (chờ bạn chọn)', issue.fix);

    // Vị trí
    if (issue.parts && issue.parts.length) {
      addSection(detailEl, 'Vị trí trên nhân vật (mesh/material)', chipsFor(issue.parts, 'hl'));
    }
    if (issue.materials && issue.materials.length) {
      addSection(detailEl, 'Material', chipsFor(issue.materials, ''));
    }

    // Texture
    if (issue.textures && issue.textures.length) {
      var texWrap = el('div', '');
      issue.textures.forEach(function (t) {
        var row = el('div', '');
        row.appendChild(el('span', 'chip file', t.file));
        if (t.note) row.appendChild(el('p', '', t.note));
        texWrap.appendChild(row);
      });
      if (issue.previews && issue.previews.length) {
        var thumbs = el('div', 'hud-thumbs');
        issue.previews.forEach(function (p) {
          var a = el('a', 'hud-thumb');
          a.href = p.src;
          a.target = '_blank';
          a.rel = 'noopener';
          a.title = p.label + ' – mở ảnh gốc';
          var img = document.createElement('img');
          img.src = p.src;
          img.alt = p.label;
          img.loading = 'lazy';
          a.appendChild(img);
          a.appendChild(el('span', '', p.label));
          thumbs.appendChild(a);
        });
        texWrap.appendChild(thumbs);
      }
      addSection(detailEl, 'Texture', texWrap);
    }

    // Nút hành động
    var actions = el('div', 'detail-actions');
    var btnAgain = el('button', 'hud-btn primary', 'Soi lại vị trí này');
    btnAgain.type = 'button';
    btnAgain.addEventListener('click', reselect);
    actions.appendChild(btnAgain);
    var btnClear = el('button', 'hud-btn', 'Bỏ chọn (Esc)');
    btnClear.type = 'button';
    btnClear.addEventListener('click', clearSelection);
    actions.appendChild(btnClear);
    detailEl.appendChild(actions);

    detailEl.appendChild(el('div', 'detail-note',
      'HUD tạm – chỉ đọc, không sửa code/asset gốc. Thao tác trên cảnh (bộ/mảnh/extras/chiếu sáng) chỉ nằm trong bộ nhớ trình duyệt và được trả lại khi bỏ chọn. Gỡ hoàn toàn: xoá thư mục assets/web/debug/.'));
  }

  function renderActiveUi(hlCount) {
    // Cập nhật trạng thái dòng trạng thái khi không bận
    if (!state.busy && state.ready) {
      if (state.selectedId) {
        var issue = findIssue(state.selectedId);
        var msg = 'Đang soi ' + state.selectedId + ' · ' + issue.model + ' · ' + issue.outfitLabel;
        if (hlCount > 0) msg += ' · chiếu sáng ' + hlCount + ' material';
        setStatus(msg, '');
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Ẩn / hiện HUD                                                       */
  /* ------------------------------------------------------------------ */
  function hideHud() {
    rootEl.classList.add('hud-hidden');
    btnReopen.hidden = false;
  }
  function showHud() {
    rootEl.classList.remove('hud-hidden');
    btnReopen.hidden = true;
  }
  function toggleHud() {
    if (rootEl.classList.contains('hud-hidden')) showHud(); else hideHud();
  }

  /* ------------------------------------------------------------------ */
  /* Khởi tạo                                                            */
  /* ------------------------------------------------------------------ */
  function init() {
    renderSummary();
    renderFilters();
    renderList();
    renderEmptyDetail();
    setStatus('Đang khởi động app trong iframe…', '');

    document.getElementById('btnClear').addEventListener('click', clearSelection);
    document.getElementById('btnHide').addEventListener('click', hideHud);
    btnReopen.addEventListener('click', showHud);

    document.addEventListener('keydown', handleKey);

    // Theo dõi iframe sẵn sàng
    var poll = setInterval(function () {
      var w = appWin();
      if (w && w.document && w.document.readyState === 'complete' && w.sparkleApp && w.sparkleMMD && w.SparxieOutfitPanel) {
        injectFrameCss();
        if (!state.ready) {
          state.ready = true;
          setStatus('Sẵn sàng · chọn một mục trong danh sách để soi vùng lỗi.', '');
          clearInterval(poll);
        }
      }
    }, 300);
    frame.addEventListener('load', function () { state.frameCssInjected = false; });

    // Cho phép mở thẳng một mục qua ?issue=E1a (tiện kiểm thử)
    try {
      var q = new URLSearchParams(window.location.search).get('issue');
      if (q && findIssue(q)) {
        setTimeout(function () { selectById(q); }, 300);
      }
    } catch (_) {}
  }

  window.__texAuditHud = {
    select: selectById,
    clear: clearSelection,
    toggleHud: toggleHud,
    showHud: showHud,
    hideHud: hideHud,
    getSelected: function () { return state.selectedId; },
    isBusy: function () { return state.busy; },
    isReady: function () { return state.ready; },
    getHighlightCount: function () { return state.hl.length; },
    getIssues: function () { return DATA.issues.slice(); }
  };

  init();
})();

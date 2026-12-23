/**
 * Sparkle — ExpressionController (Sparxie Face Rig v2)
 * ------------------------------------------------------------------
 * Điều khiển biểu cảm khuôn mặt cho model Sparxie_FaceRig.pmx theo
 * expressions_map.json:
 *   - Vertex morph: ghi trọng số vào mesh.morphTargetInfluences (Proxy sparse
 *     morph của mmd_controller) cho từng thành phần trong full_components.
 *   - Bone morph (BM_*): cộng dồn pos + slerp quat (trục local) lên xương sau
 *     khi animation / IK / Grant Inheritance đã chạy, KHÔNG sửa pose gốc
 *     (boneBackup) — mỗi frame overlay được dựng lại từ pose gốc.
 *   - TTS lip-sync safe: khi TTS / khẩu hình đang chạy → chỉ dùng
 *     tts_lipsync_safe_upper_components (mày, mắt, xương mắt), nhả morph miệng
 *     あ/い/う/え/お cho lip-sync; xong TTS → blend mượt sang full_components.
 *   - Auto-blink: chớp mắt thủ tục (まばたき) tự tạm dừng khi biểu cảm đang
 *     nhắm/nháy mắt (Exp_02, Exp_04, Exp_05, Exp_16, Exp_18, Exp_15...) và
 *     tự chạy lại mượt mà sau đó.
 *   - RPS bridge: lắng nghe sparkle:rps-* và áp dụng rps_minigame_mapping.
 *   - Guess-hand bridge (Đoán Tay): glance({hand, durationMs}) xoay xương mắt
 *     左目/右目 (fallback 両目) về phía bàn tay thật trong world-space
 *     (左手首/右手首 → 左腕/右腕), cộng dồn sau BM_* overlay và nằm trong
 *     lastOverlay để hoàn tác đúng; không đụng morph miệng/TTS-safe.
 *   - Tag [exp:Exp_XX_Name]: parser tĩnh dùng chung (chat_app / rps_game).
 *
 * API: window.sparkleExpressions (singleton) + window.SparkleExpressionTags.
 */
(function () {
  'use strict';

  if (window.sparkleExpressions) return;

  var DEFAULT_MAP_URL = '/assets/mmd/Sparxie/expressions_map.json';
  var FACE_RIG_MARKER_MORPH = 'Exp_01_Happy';
  var BLINK_MORPH = 'まばたき';
  var MOUTH_MORPHS = { 'あ': true, 'い': true, 'う': true, 'え': true, 'お': true };
  var BLINK_PAUSE_PRESETS = {
    Exp_02_BigLaugh: true,
    Exp_04_WinkL: true,
    Exp_05_WinkTease: true,
    Exp_16_KissPucker: true,
    Exp_18_Ecstasy: true
  };
  // Morph đóng / nháy mắt → không chớp mắt thủ tục đè lên.
  var EYE_CLOSING_RE = /^(?:まばたき|ウィンク.*|ｳｨﾝｸ.*|.*Close\d*_Eye.*)$/;
  var PRESET_ID_RE = /^Exp_\d{2}_[A-Za-z0-9_]+$/i;

  // Đoán Tay: xương tay đích (world-space) + xương mắt cho cú liếc.
  var GLANCE_HAND_BONES = {
    left: ['左手首', '左ひじ', '左腕'],
    right: ['右手首', '右ひじ', '右腕']
  };
  var GLANCE_EYE_BONES = ['左目', '右目'];
  var GLANCE_FALLBACK_EYE_BONE = '両目';
  var GLANCE_MAX_YAW = 0.42;    // rad (~24°) — đủ rõ để thấy liếc trái/phải
  var GLANCE_MAX_PITCH = 0.18;  // rad (~10°) — không lộn mắt
  var GLANCE_FADE_IN_MS = 90;
  var GLANCE_FADE_OUT_MS = 150;

  // Alias ngữ nghĩa (Live2D / MMD cũ) → preset Face Rig.
  var ALIAS_TO_PRESET = {
    happy: 'Exp_01_Happy', vui: 'Exp_01_Happy', smile: 'Exp_01_Happy', joy: 'Exp_01_Happy',
    wink: 'Exp_04_WinkL', foxwink: 'Exp_04_WinkL',
    smug: 'Exp_03_Smug', teasing: 'Exp_03_Smug', 'trêu': 'Exp_03_Smug',
    starry: 'Exp_01_Happy', excited: 'Exp_02_BigLaugh',
    surprised: 'Exp_11_Shock', surprise: 'Exp_11_Shock', shock: 'Exp_11_Shock', 'ngạc nhiên': 'Exp_11_Shock',
    shy: 'Exp_07_ShyBlush', blush: 'Exp_07_ShyBlush', 'ngại': 'Exp_07_ShyBlush',
    angry: 'Exp_09_Angry', mad: 'Exp_09_Angry', 'giận': 'Exp_09_Angry',
    sad: 'Exp_13_Sad', 'buồn': 'Exp_13_Sad',
    pout: 'Exp_08_Pout', sleepy: 'Exp_15_Sleepy', kiss: 'Exp_16_KissPucker',
    ecstasy: 'Exp_18_Ecstasy', worried: 'Exp_12_Worried'
  };

  // ─────────────────────────── Tag [exp:...] parser ───────────────────────────

  var EXP_TAG_RE = /\[\s*exp\s*:\s*([A-Za-z0-9_]+)\s*\]/gi;

  function stripSpacing(text) {
    return String(text == null ? '' : text)
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/[ \t]+([,.!?;:…])/g, '$1')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n[ \t]+/g, '\n')
      .trim();
  }

  /**
   * Tách tag biểu cảm inline khỏi văn bản.
   * Trả về { clean, exp, tags } — clean đã bỏ tag (dùng để hiển thị + TTS),
   * exp là tag đầu tiên (hoặc '').
   */
  function parseExpressionTags(text) {
    var raw = text == null ? '' : String(text);
    var tags = [];
    if (raw.indexOf('[') === -1) return { clean: raw.trim(), exp: '', tags: tags };
    var replaced = raw.replace(EXP_TAG_RE, function (_m, id) {
      if (id) tags.push(id);
      return '';
    });
    if (!tags.length) return { clean: raw.trim(), exp: '', tags: tags };
    return { clean: stripSpacing(replaced), exp: tags[0], tags: tags };
  }

  window.SparkleExpressionTags = {
    parse: parseExpressionTags,
    strip: function (text) { return parseExpressionTags(text).clean; },
    first: function (text) { return parseExpressionTags(text).exp; },
    isPresetId: function (raw) { return PRESET_ID_RE.test(String(raw || '').trim()); }
  };

  // ─────────────────────────── Helpers ───────────────────────────

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function num(v, dflt) { var n = Number(v); return isFinite(n) ? n : dflt; }
  function nowMs() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }
  function round3(v) { return Math.round(v * 1000) / 1000; }

  // ─────────────────────────── Controller ───────────────────────────

  function ExpressionController() {
    this.mapUrl = DEFAULT_MAP_URL;
    this.map = null;
    this.mapReady = false;
    this.mapError = '';
    this.mapPromise = null;

    // Gắn với model 3D hiện tại
    this.mesh = null;
    this.modelKey = '';
    this.hooks = {};
    this.dict = null;
    this.bonesByName = {};
    this.faceRig = false;

    // Trạng thái biểu cảm
    this.activeId = null;
    this.source = '';
    this.intensity = 1;
    this.fadeMs = 220;
    this.returnTo = 'neutral';
    this.holdTimer = 0;
    this.assignedAt = 0;
    this.pending = null; // yêu cầu đến trước khi map tải xong

    // Trọng số mượt (vertex morph + BM_* bone morph)
    this.weights = {};
    this.written = {};
    this.lastTargetNames = [];   // các thành phần đang được nhắm (sau khi lọc TTS-safe)

    // Bone overlay
    this.lastOverlay = [];
    this.pendingBaseReset = true;

    // Blink
    this.blinkCur = 0;
    this.blinkPhase = 'idle';
    this.blinkStart = 0;
    this.blinkNextAt = 0;
    this.blinkPaused = false;
    this.blinkCount = 0;
    this.blinkPauseReasons = [];

    // TTS
    this.ttsActive = false;
    this.lastTts = false;
    this.speechEventActive = false;
    this.speechEventId = null;
    this.speechEventTts = false;   // dòng đang nói có phát TTS (audio) hay không
    this.speechEventsSeen = false; // chat_app đã phát sự kiện speech-* chưa

    // UI
    this.uiBound = false;
    this.uiWantedIntensity = 1;

    // RPS bridge
    this.rps = {
      panelOpen: false,
      roundActive: false,
      seq: 0,
      idleTimer: 0,
      idleAfterSeq: 0
    };

    // Guess-hand (Đoán Tay) eye glance: xoay mắt tạm thời về phía bàn tay.
    this._glance = null;
    this._glanceSeq = 0;
    this._glanceInfo = null;
    this._glanceTmp = null;

    this._warned = {};
    this._tmpQ = null;
    this._idQ = null;
    this._lastState = null;

    var self = this;
    try {
      window.addEventListener('sparkle:speech-start', function (ev) {
        var d = (ev && ev.detail) || {};
        self.speechEventsSeen = true;
        self.speechEventActive = true;
        self.speechEventId = d.id != null ? d.id : null;
        self.speechEventTts = d.tts !== false;
        self._requestFrame();
      });
      window.addEventListener('sparkle:speech-end', function (ev) {
        var d = (ev && ev.detail) || {};
        var id = d.id != null ? d.id : null;
        if (id != null && self.speechEventId != null && id !== self.speechEventId) return;
        self.speechEventsSeen = true;
        self.speechEventActive = false;
        self.speechEventId = null;
        self.speechEventTts = false;
        self._onSpeechEnded();
      });
      ['sparkle:mmd-loaded', 'sparkle:mmd-disposed', 'sparkle:mmd-model-changed', 'sparkle:view-mode'].forEach(function (evt) {
        window.addEventListener(evt, function () { self.updateUi(); });
      });
    } catch (_) {}
  }

  // ── Map ──

  ExpressionController.prototype.load = function (url) {
    var self = this;
    if (url) this.mapUrl = String(url);
    if (this.mapPromise) return this.mapPromise;
    this.mapError = '';
    this.mapPromise = fetch(this.mapUrl, { cache: 'no-cache' })
      .then(function (resp) {
        if (!resp.ok) throw new Error('http_' + resp.status);
        return resp.json();
      })
      .then(function (data) {
        if (!data || !data.expressions) throw new Error('invalid_expressions_map');
        self.map = data;
        self.mapReady = true;
        self.mapError = '';
        self._afterMapLoaded();
        self.emitChange('map-loaded');
        self.updateUi();
        return data;
      })
      .catch(function (err) {
        self.mapError = String(err && err.message ? err.message : err || 'load_failed');
        self._warnOnce('map', 'Không tải được expressions_map.json:', self.mapError);
        self.mapPromise = null; // cho phép thử lại
        self.updateUi();
        return null;
      });
    return this.mapPromise;
  };

  ExpressionController.prototype._afterMapLoaded = function () {
    if (this.pending) {
      var p = this.pending;
      this.pending = null;
      try { this.setExpression(p.id, p.opts); } catch (_) {}
    }
    if (this.uiBound) this.renderPresetButtons();
    this.updateUi();
  };

  ExpressionController.prototype._warnOnce = function (key, a, b) {
    if (this._warned[key]) return;
    this._warned[key] = true;
    try { console.warn('[SparkleExpr]', a, b || ''); } catch (_) {}
  };

  // ── Attach / detach ──

  ExpressionController.prototype.attach = function (params) {
    params = params || {};
    var mesh = params.mesh || null;
    if (!mesh) return false;
    this.clearHoldTimer();
    this.mesh = mesh;
    this.modelKey = params.modelKey || '';
    this.hooks = params.hooks || {};
    this.dict = mesh.morphTargetDictionary || (mesh.__spxMorphs && mesh.__spxMorphs.dictionary) || {};
    this.faceRig = !!this.dict && this.dict[FACE_RIG_MARKER_MORPH] !== undefined;
    this.bonesByName = {};
    try {
      var bones = mesh.skeleton && mesh.skeleton.bones;
      if (bones) for (var i = 0; i < bones.length; i++) { if (bones[i] && bones[i].name) this.bonesByName[bones[i].name] = bones[i]; }
    } catch (_) {}
    // Mesh mới → trọng số bắt đầu lại từ 0 (mảng morph của mesh mới vốn đã = 0)
    this.weights = {};
    this.written = {};
    this.lastOverlay = [];
    this.pendingBaseReset = true;
    this.blinkCur = 0;
    this.blinkPhase = 'idle';
    this.blinkNextAt = 0;
    this.blinkPaused = false;
    this.blinkPauseReasons = [];
    this.lastTargetNames = [];
    this.ttsActive = false;
    this.lastTts = false;
    this._glance = null;
    this._glanceInfo = null;
    if (!this.faceRig) {
      // Model cũ (không có group morph Exp_*) → controller không can thiệp.
      this.activeId = null;
    } else {
      // Nếu có biểu cảm đang chờ (đặt trước khi model gắn xong) thì giữ lại.
      if (this.activeId && this.map) {
        /* giữ activeId để step tự dựng lại từ 0 */
      }
    }
    if (this.map) this.load(this.mapUrl);
    this.emitChange('attach');
    this.updateUi();
    return this.faceRig;
  };

  ExpressionController.prototype.detach = function () {
    this.clearHoldTimer();
    var wasAttached = !!this.mesh;
    this.mesh = null;
    this.modelKey = '';
    this.hooks = {};
    this.dict = null;
    this.bonesByName = {};
    this.faceRig = false;
    this.pending = null;
    this.activeId = null;
    this.source = '';
    this.weights = {};
    this.written = {};
    this.lastOverlay = [];
    this.lastTargetNames = [];
    this.blinkCur = 0;
    this.blinkPhase = 'idle';
    this.blinkNextAt = 0;
    this.blinkPaused = false;
    this.blinkPauseReasons = [];
    this.ttsActive = false;
    this.lastTts = false;
    this._glance = null;
    this._glanceInfo = null;
    if (wasAttached) this.emitChange('detach');
    this.updateUi();
  };

  ExpressionController.prototype.canDriveModel = function () {
    return !!(this.mesh && this.faceRig);
  };

  ExpressionController.prototype.isFaceRigReady = function () {
    return !!(this.mesh && this.faceRig && this.mapReady && this.map);
  };

  ExpressionController.prototype.hasPreset = function (id) {
    var r = this.resolveId(id);
    return !!r;
  };

  // Tìm ID preset chính xác (không phân biệt hoa thường) trong map.
  ExpressionController.prototype.resolveId = function (raw) {
    if (!this.map || !this.map.expressions) return null;
    var s = String(raw == null ? '' : raw).trim();
    if (!s) return null;
    var exprs = this.map.expressions;
    if (Object.prototype.hasOwnProperty.call(exprs, s)) return s;
    var lower = s.toLowerCase();
    var keys = Object.keys(exprs);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === lower) return keys[i];
    }
    return null;
  };

  // Alias ngữ nghĩa → preset (chỉ khi model Face Rig đang gắn).
  ExpressionController.prototype.resolveAlias = function (raw) {
    if (!this.map) return null;
    var s = String(raw == null ? '' : raw).trim().toLowerCase();
    if (!s) return null;
    var direct = this.resolveId(s);
    if (direct) return direct;
    var mapped = ALIAS_TO_PRESET[s];
    if (mapped) return this.resolveId(mapped);
    return null;
  };

  ExpressionController.prototype.getDefinition = function (id) {
    var r = this.resolveId(id);
    if (!r || !this.map) return null;
    return this.map.expressions[r] || null;
  };

  ExpressionController.prototype.listExpressions = function () {
    var out = [];
    if (!this.map || !this.map.expressions) return out;
    var keys = Object.keys(this.map.expressions);
    for (var i = 0; i < keys.length; i++) {
      var id = keys[i];
      var e = this.map.expressions[id] || {};
      out.push({
        id: id,
        description: e.description || id,
        pmx_group_morph: e.pmx_group_morph || '',
        full_components: e.full_components || {},
        tts_lipsync_safe_upper_components: e.tts_lipsync_safe_upper_components || {}
      });
    }
    return out;
  };

  ExpressionController.prototype.getExpressionIds = function () {
    return Object.keys((this.map && this.map.expressions) || {});
  };

  ExpressionController.prototype.getMapping = function () {
    return (this.map && this.map.rps_minigame_mapping) || null;
  };

  ExpressionController.prototype.getBoneMorphTable = function () {
    return (this.map && this.map.bone_morphs) || {};
  };

  // ── Hold timer ──

  ExpressionController.prototype.clearHoldTimer = function () {
    if (this.holdTimer) {
      clearTimeout(this.holdTimer);
      this.holdTimer = 0;
    }
  };

  ExpressionController.prototype._requestFrame = function () {
    if (this.hooks && typeof this.hooks.requestFrame === 'function') {
      try { this.hooks.requestFrame(); } catch (_) {}
    }
  };

  // ── Public: setExpression / reset ──

  /**
   * setExpression(expressionId, { intensity = 1.0, fadeMs = 220, holdMs = null, returnTo = 'neutral' })
   */
  ExpressionController.prototype.setExpression = function (expressionId, opts) {
    opts = opts || {};
    var raw = String(expressionId == null ? '' : expressionId).trim();
    if (!raw || raw.toLowerCase() === 'neutral' || raw.toLowerCase() === 'none') {
      this.reset({ fadeMs: opts.fadeMs, source: opts.source });
      return { id: null, neutral: true };
    }
    if (!this.map) {
      // Map chưa tải xong → nhớ lại để áp dụng ngay khi tải xong.
      if (this.canDriveModel() || PRESET_ID_RE.test(raw) || ALIAS_TO_PRESET[raw.toLowerCase()]) {
        this.pending = { id: raw, opts: opts };
        this.load(this.mapUrl);
        return { id: raw, pending: true };
      }
      return null;
    }
    var resolved = this.resolveId(raw);
    if (!resolved) {
      if (raw.toLowerCase() === 'neutral') { this.reset(opts); return { id: null, neutral: true }; }
      resolved = this.resolveAlias(raw);
    }
    if (!resolved) return null;
    this.pending = null;
    this.clearHoldTimer();

    this.activeId = resolved;
    this.source = opts.source || 'api';
    this.intensity = (opts.intensity !== undefined && opts.intensity !== null) ? clamp(num(opts.intensity, 1), 0, 1) : 1;
    if (opts.fadeMs !== undefined && opts.fadeMs !== null) {
      var f = num(opts.fadeMs, 220);
      if (f >= 0) this.fadeMs = clamp(f, 0, 10000);
    } else if (opts.keepFade !== true) {
      this.fadeMs = 220;
    }
    this.returnTo = opts.returnTo != null ? String(opts.returnTo) : 'neutral';
    this.assignedAt = Date.now();

    var holdMs = (opts.holdMs !== undefined && opts.holdMs !== null) ? num(opts.holdMs, 0) : 0;
    if (holdMs > 0) {
      var self = this;
      this.holdTimer = setTimeout(function () {
        self.holdTimer = 0;
        if (self.activeId !== resolved) return;
        var rt = self.returnTo;
        if (!rt || rt === 'neutral' || rt === 'none') {
          self.reset({ fadeMs: Math.min(self.fadeMs || 220, 260), source: 'hold-end' });
        } else {
          self.setExpression(rt, { intensity: 1, fadeMs: self.fadeMs || 220, holdMs: null, source: 'hold-end' });
        }
      }, holdMs);
    }

    this.emitChange('set');
    this._requestFrame();
    return { id: resolved, intensity: this.intensity, fadeMs: this.fadeMs };
  };

  ExpressionController.prototype.reset = function (opts) {
    opts = opts || {};
    this.clearHoldTimer();
    this.pending = null;
    var had = !!this.activeId || Object.keys(this.weights).length > 0;
    this.activeId = null;
    this.source = opts.source || '';
    this.intensity = 0;
    if (opts.fadeMs !== undefined && opts.fadeMs !== null) {
      var f = num(opts.fadeMs, 200);
      if (f >= 0) this.fadeMs = clamp(f, 0, 10000);
    } else {
      this.fadeMs = 200;
    }
    this.lastTargetNames = [];
    // fadeMs = 0 → trả về trạng thái trung tính NGAY (kể cả khi vòng render đang tạm dừng).
    if (this.fadeMs === 0) this._clearImmediate();
    this.emitChange('reset');
    this._requestFrame();
    return had;
  };

  ExpressionController.prototype._clearImmediate = function () {
    var dict = this.dict || (this.mesh && this.mesh.morphTargetDictionary) || {};
    var inf = this.mesh && this.mesh.morphTargetInfluences;
    var self = this;
    for (var name in this.weights) {
      if (!Object.prototype.hasOwnProperty.call(this.weights, name)) continue;
      if (self._isBoneMorph(name)) continue;
      var idx = dict[name];
      if (idx !== undefined && inf) { try { inf[idx] = 0; } catch (_) {} }
    }
    this.weights = {};
    this.written = {};
    // Overlay xương cũ không thể "trừ" khỏi pose gốc đã bị thay mới → bỏ qua;
    // frame sau sẽ dựng lại từ boneBackup (pendingBaseReset).
    this.lastOverlay = [];
    this.pendingBaseReset = true;
    this.blinkPhase = 'idle';
    this.blinkCur = 0;
    this.blinkNextAt = 0;
    if (this._glance) this._glance.active = false;
    this._glanceInfo = null;
  };

  // Áp dụng 1 mục trong rps_minigame_mapping (vd playMapping('throw_rock', 'reveal')).
  ExpressionController.prototype.playMapping = function (key, variant, opts) {
    var mapping = this.getMapping();
    if (!mapping) return null;
    var entry = mapping[key];
    if (!entry || typeof entry !== 'object') return null;
    var id = '';
    if (variant && typeof entry[variant] === 'string') id = entry[variant];
    if (!id) {
      var order = ['default', 'dialogue', 'reveal', 'idle_long', 'alt'];
      for (var i = 0; i < order.length; i++) {
        if (typeof entry[order[i]] === 'string') { id = entry[order[i]]; break; }
      }
    }
    if (!id) {
      var ks = Object.keys(entry);
      for (var k = 0; k < ks.length; k++) { if (typeof entry[ks[k]] === 'string') { id = entry[ks[k]]; break; } }
    }
    if (!id) return null;
    var o = {};
    if (opts) for (var p in opts) if (Object.prototype.hasOwnProperty.call(opts, p)) o[p] = opts[p];
    if (o.intensity === undefined) o.intensity = 1;
    if (o.fadeMs === undefined) o.fadeMs = 240;
    if (!o.source) o.source = 'mapping:' + key;
    return this.setExpression(id, o);
  };

  // ── TTS ──

  ExpressionController.prototype._detectTts = function (env) {
    // Sự kiện sparkle:speech-start/end từ chat_app là nguồn chính xác nhất:
    // chỉ tính là TTS đang phát khi dòng thoại thực sự bật giọng (tts !== false).
    var speaking = this.speechEventsSeen ? (this.speechEventActive && this.speechEventTts) : false;
    if (!this.speechEventsSeen) {
      // Dự phòng khi chat_app chưa phát sự kiện (vd: bản cũ): hỏi trực tiếp.
      try {
        var app = window.sparkleApp;
        if (app) {
          var cfg = typeof app.getConfig === 'function' ? app.getConfig() : null;
          var voiceOn = !cfg || cfg.voice_enabled !== false;
          if (voiceOn) {
            if (typeof app.isSpeakingNow === 'function') speaking = !!app.isSpeakingNow();
            else if (typeof app.isSpeaking === 'function') speaking = !!app.isSpeaking();
          }
        }
      } catch (_) {}
    }
    // Viseme (khẩu hình miệng do lip-sync TTS đẩy vào) cũng khóa thành phần miệng.
    var visemes = false;
    if (env && typeof env.lipVisemesActive === 'function') {
      try { visemes = !!env.lipVisemesActive(); } catch (_) {}
    }
    return !!(speaking || visemes);
  };

  ExpressionController.prototype._onSpeechEnded = function () {
    // Khi TTS kết thúc: nếu đang chờ áp dụng idle sau vòng chơi thì áp dụng ngay.
    // (Không cần đặc biệt cho blend TTS: step() tự thấy ttsActive=false và blend
    // full_components trở lại; chỉ đánh thức vòng render.)
    var r = this.rps;
    if (r.idleAfterSeq) {
      var seq = r.idleAfterSeq;
      r.idleAfterSeq = 0;
      if (seq === r.seq && r.panelOpen && !r.roundActive && this.isFaceRigReady() &&
          !isWagerOwnedSource(this.source)) {
        this._rpsApply('idle', 'default', { fadeMs: 420, source: 'rps' });
      }
    }
    this._requestFrame();
  };

  // ── Per-frame step (gọi từ mmd_controller.renderFrame sau updateMouthMorphs) ──

  ExpressionController.prototype.step = function (dt, now, env) {
    env = env || {};
    var res = { wroteMouth: false, ttsYield: false, bonesChanged: false, ttsActive: false, blinkPaused: false };
    if (!this.mesh) return res;
    if (!this.faceRig || !this.map || !this.mapReady) return res;

    dt = clamp(num(dt, 0), 0, 0.25);
    if (!isFinite(now)) now = nowMs();

    var baseReset = env.baseReset !== false;
    if (!baseReset) this._undoOverlay();
    else this.lastOverlay = [];

    var ttsActive = this._detectTts(env);
    this.ttsActive = ttsActive;
    res.ttsActive = ttsActive;

    var def = this.activeId ? this.getDefinition(this.activeId) : null;
    var comps = null;
    if (def) {
      comps = ttsActive
        ? (def.tts_lipsync_safe_upper_components || {})
        : (def.full_components || {});
    }
    var targets = {};
    if (comps) {
      for (var cname in comps) {
        if (!Object.prototype.hasOwnProperty.call(comps, cname)) continue;
        var tw = num(comps[cname], 0) * this.intensity;
        if (tw > 0.0001) targets[cname] = tw;
      }
    }
    this.lastTargetNames = Object.keys(targets);
    // Khi TTS đang nói và biểu cảm có thành phần miệng (あ/い/う/え/お), nhường
    // hoàn toàn các morph miệng đó cho lip-sync (mmd_controller.updateMouthMorphs).
    if (ttsActive && def) {
      var fullComps = def.full_components || {};
      for (var fc in fullComps) {
        if (Object.prototype.hasOwnProperty.call(fullComps, fc) && MOUTH_MORPHS[fc] && num(fullComps[fc], 0) * this.intensity > 0.0001) {
          res.ttsYield = true;
          break;
        }
      }
    }

    // Smoothing: fadeMs → đạt ~95% sau fadeMs; đổi chế độ TTS thì phản hồi nhanh.
    var fadeSec = Math.max(0.016, this.fadeMs / 1000);
    var modeChanged = (ttsActive !== this.lastTts);
    var tau = modeChanged ? Math.min(fadeSec, 0.14) : fadeSec;
    var k = dt > 0 ? (1 - Math.exp(-3 * dt / tau)) : 0;

    var cur = this.weights;
    var name;
    // Thành phần đang có → tiến về target (hoặc 0 nếu không còn trong target)
    for (name in cur) {
      if (!Object.prototype.hasOwnProperty.call(cur, name)) continue;
      var tg = targets[name] || 0;
      var nv = cur[name] + (tg - cur[name]) * k;
      if (tg === 0 && nv <= 0.0005) {
        cur[name] = 0; // giữ 1 frame để ghi 0 rồi mới xoá
      } else {
        cur[name] = nv;
      }
    }
    // Thành phần mới → bắt đầu từ 0 rồi tiến về target
    for (name in targets) {
      if (!Object.prototype.hasOwnProperty.call(targets, name)) continue;
      if (cur[name] === undefined) cur[name] = 0 + (targets[name] - 0) * k;
    }
    // Dọn các entry đã về 0
    for (name in cur) {
      if (cur[name] === 0 && !(targets[name] > 0)) {
        delete cur[name];
      }
    }
    this.lastTts = ttsActive;

    // ── Auto-blink ──
    var pauseInfo = this._computeBlinkPause(def, targets);
    this.blinkPaused = pauseInfo.paused;
    this.blinkPauseReasons = pauseInfo.reasons;
    var blinkTarget = 0;
    if (this.blinkPaused) {
      if (this.blinkPhase !== 'idle') {
        this.blinkPhase = 'idle';
        this.blinkNextAt = now + 900 + Math.random() * 1200;
      }
      blinkTarget = 0;
    } else {
      if (!this.blinkNextAt) this.blinkNextAt = now + 1600 + Math.random() * 2400;
      if (this.blinkPhase === 'idle') {
        if (now >= this.blinkNextAt) {
          this.blinkPhase = 'closing';
          this.blinkStart = now;
          this.blinkCount++;
        }
      }
      if (this.blinkPhase === 'closing') {
        var tc = (now - this.blinkStart) / 70;
        blinkTarget = clamp(tc, 0, 1);
        if (tc >= 1) { this.blinkPhase = 'opening'; this.blinkStart = now; }
      } else if (this.blinkPhase === 'opening') {
        var to = (now - this.blinkStart) / 140;
        blinkTarget = clamp(1 - to, 0, 1);
        if (to >= 1) {
          this.blinkPhase = 'idle';
          blinkTarget = 0;
          this.blinkNextAt = now + 2400 + Math.random() * 3200;
        }
      }
    }
    if (dt > 0) {
      var bk = 1 - Math.exp(-dt / 0.04);
      this.blinkCur += (blinkTarget - this.blinkCur) * bk;
    }
    if (blinkTarget === 0 && this.blinkCur < 0.004) this.blinkCur = 0;
    res.blinkPaused = this.blinkPaused;

    // ── Ghi vertex morph ──
    var dict = this.dict || (this.mesh.morphTargetDictionary) || {};
    var inf = this.mesh.morphTargetInfluences;
    var prevWritten = this.written || {};
    var nextWritten = {};
    var wroteMouth = false;
    var writeSet = {};
    for (name in this.weights) writeSet[name] = true;
    for (name in prevWritten) writeSet[name] = true;
    if (this.blinkCur > 0.0005 || prevWritten[BLINK_MORPH] !== undefined) writeSet[BLINK_MORPH] = true;
    for (name in writeSet) {
      if (!Object.prototype.hasOwnProperty.call(writeSet, name)) continue;
      if (this._isBoneMorph(name)) continue; // BM_* xử lý ở overlay xương
      // Khi TTS đang chạy: nhả hoàn toàn あ/い/う/え/お cho lip-sync.
      if (ttsActive && MOUTH_MORPHS[name]) continue;
      var idx = dict[name];
      if (idx === undefined) continue;
      var v = this.weights[name] || 0;
      if (name === BLINK_MORPH) {
        // Chớp mắt thủ tục: cộng dồn (max) với trọng số biểu cảm nếu preset cũng dùng まばたき.
        if (this.blinkCur > v) v = this.blinkCur;
      }
      v = clamp(v, 0, 2);
      var prevV = prevWritten[name];
      if (inf) {
        try { inf[idx] = v; } catch (_) {}
      }
      if (prevV === undefined || Math.abs(prevV - v) > 1e-5) {
        if (MOUTH_MORPHS[name]) wroteMouth = true;
      }
      if (v > 0.0001) nextWritten[name] = v;
    }
    this.written = nextWritten;
    this.wroteMouth = wroteMouth;
    res.wroteMouth = wroteMouth;

    // ── Bone morph overlay (sau animation / IK / Grant Inheritance) ──
    var bonesChanged = this._applyBoneOverlays();
    // ── Eye glance overlay (Đoán Tay): áp SAU BM_* để hướng nhìn là tuyệt đối ──
    var glanceChanged = this._applyGlanceOverlay(now);
    res.glanceActive = !!(this._glance && this._glance.active);
    res.bonesChanged = bonesChanged || glanceChanged || this.lastBonesChanged;
    this.lastBonesChanged = bonesChanged || glanceChanged;

    return res;
  };

  ExpressionController.prototype._isBoneMorph = function (name) {
    var bm = this.map && this.map.bone_morphs;
    return !!(bm && Object.prototype.hasOwnProperty.call(bm, name));
  };

  ExpressionController.prototype._computeBlinkPause = function (def, targets) {
    var reasons = [];
    var activeId = this.activeId;
    if (activeId && BLINK_PAUSE_PRESETS[activeId] && this.intensity > 0.02) {
      reasons.push('preset:' + activeId);
    }
    if (this.intensity > 0.02) {
      for (var n in targets) {
        if (Object.prototype.hasOwnProperty.call(targets, n) && targets[n] > 0.02 && EYE_CLOSING_RE.test(n)) {
          reasons.push('morph:' + n);
          break;
        }
      }
    }
    return { paused: reasons.length > 0, reasons: reasons };
  };

  ExpressionController.prototype._applyBoneOverlays = function () {
    var THREE = window.THREE;
    var cur = this.weights;
    var table = this.map && this.map.bone_morphs;
    if (!THREE || !table) return false;
    if (!this._tmpQ) {
      this._tmpQ = new THREE.Quaternion();
      this._idQ = new THREE.Quaternion(0, 0, 0, 1);
    }
    var tmpQ = this._tmpQ;
    var overlay = [];
    var changed = false;
    for (var name in cur) {
      if (!Object.prototype.hasOwnProperty.call(cur, name)) continue;
      if (!Object.prototype.hasOwnProperty.call(table, name)) continue;
      var w = cur[name];
      if (!(w >= 0.0005)) continue;
      var entries = table[name] || [];
      var wq = clamp(w, 0, 1);
      for (var i = 0; i < entries.length; i++) {
        var e = entries[i];
        if (!e || !e.bone) continue;
        var bone = this.bonesByName[e.bone];
        if (!bone) continue;
        var p = e.pos || [0, 0, 0];
        var px = num(p[0], 0) * w, py = num(p[1], 0) * w, pz = num(p[2], 0) * w;
        if (px || py || pz) {
          bone.position.x += px;
          bone.position.y += py;
          bone.position.z += pz;
        }
        var q = e.quat;
        var appliedQ = null;
        if (q) {
          var qx = num(q[0], 0), qy = num(q[1], 0), qz = num(q[2], 0), qw = num(q[3], 1);
          var len = Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw);
          if (len > 1e-6) {
            qx /= len; qy /= len; qz /= len; qw /= len;
            if (qw < 0) { qx = -qx; qy = -qy; qz = -qz; qw = -qw; }
            var theta = Math.acos(clamp(qw, -1, 1));
            var sinT = Math.sin(theta);
            var scale = sinT > 1e-6 ? Math.sin(theta * wq) / sinT : wq;
            tmpQ.set(qx * scale, qy * scale, qz * scale, Math.cos(theta * wq));
            if (Math.abs(tmpQ.x) + Math.abs(tmpQ.y) + Math.abs(tmpQ.z) + Math.abs(tmpQ.w - 1) > 1e-7) {
              bone.quaternion.multiply(tmpQ);
              appliedQ = tmpQ.clone();
            }
          }
        }
        if (px || py || pz || appliedQ) {
          overlay.push({ bone: bone, px: px, py: py, pz: pz, quat: appliedQ });
          changed = true;
        }
      }
    }
    this.lastOverlay = overlay;
    if (changed) {
      try { if (this.mesh && this.mesh.updateMatrixWorld) this.mesh.updateMatrixWorld(true); } catch (_) {}
    }
    return changed;
  };

  ExpressionController.prototype._undoOverlay = function () {
    var list = this.lastOverlay;
    if (!list || !list.length) return;
    for (var i = list.length - 1; i >= 0; i--) {
      var rec = list[i];
      var b = rec.bone;
      if (!b) continue;
      if (rec.px) b.position.x -= rec.px;
      if (rec.py) b.position.y -= rec.py;
      if (rec.pz) b.position.z -= rec.pz;
      if (rec.quat) {
        var inv = rec.quat.clone();
        try { inv.invert(); } catch (_) { inv.conjugate(); }
        b.quaternion.multiply(inv);
      }
    }
    this.lastOverlay = [];
  };

  // ── Guess-hand (Đoán Tay): eye glance overlay + mapping ──

  ExpressionController.prototype.getGuessMapping = function () {
    return (this.map && this.map.guess_hand_mapping) || null;
  };

  // Áp dụng 1 mục trong guess_hand_mapping (tách khỏi rps_minigame_mapping).
  ExpressionController.prototype.playGuessMapping = function (key, variant, opts) {
    var mapping = this.getGuessMapping();
    if (!mapping) return null;
    var entry = mapping[key];
    if (!entry || typeof entry !== 'object') return null;
    var id = '';
    if (variant && typeof entry[variant] === 'string') id = entry[variant];
    if (!id) {
      var order = ['default', 'dialogue', 'reveal', 'idle_long', 'alt'];
      for (var i = 0; i < order.length; i++) {
        if (typeof entry[order[i]] === 'string') { id = entry[order[i]]; break; }
      }
    }
    if (!id) {
      var ks = Object.keys(entry);
      for (var k = 0; k < ks.length; k++) { if (typeof entry[ks[k]] === 'string') { id = entry[ks[k]]; break; } }
    }
    if (!id) return null;
    var o = {};
    if (opts) for (var p in opts) if (Object.prototype.hasOwnProperty.call(opts, p)) o[p] = opts[p];
    if (o.intensity === undefined) o.intensity = 1;
    if (o.fadeMs === undefined) o.fadeMs = 220;
    if (!o.source) o.source = 'guess:' + key;
    return this.setExpression(id, o);
  };

  // Bắt đầu cú liếc mắt về phía 1 bàn tay (world-space): opts = { hand:'left'|'right', durationMs }.
  // Liếc độc lập với morph miệng nên không phá TTS lip-sync; tự tan sau durationMs.
  ExpressionController.prototype.startGlance = function (opts) {
    var hand = null;
    var durationMs = 750;
    if (typeof opts === 'string') {
      hand = opts;
    } else if (opts && typeof opts === 'object') {
      hand = opts.hand;
      if (opts.durationMs !== undefined && opts.durationMs !== null) durationMs = num(opts.durationMs, 750);
    }
    hand = String(hand || '').trim().toLowerCase();
    if (hand !== 'left' && hand !== 'right') return null;
    if (!isFinite(durationMs)) durationMs = 750;
    durationMs = clamp(Math.round(durationMs), 200, 5000);
    var now = nowMs();
    var seq = ++this._glanceSeq;
    var g = {
      seq: seq,
      active: true,
      hand: hand,
      startAt: now,
      durationMs: durationMs,
      fadeInMs: Math.min(GLANCE_FADE_IN_MS, Math.floor(durationMs * 0.25)),
      fadeOutMs: Math.min(GLANCE_FADE_OUT_MS, Math.floor(durationMs * 0.3))
    };
    this._glance = g;
    this._glanceInfo = {
      seq: seq, active: true, hand: hand, durationMs: durationMs,
      startAt: now, elapsed: 0, remainingMs: durationMs, env: 0,
      yaw: 0, pitch: 0, yawRaw: 0, pitchRaw: 0,
      handBone: '', eyeBones: [], targetLocal: null, eyeLocal: null,
      eyes: [], error: ''
    };
    this._requestFrame();
    try { this.emitChange('glance-start'); } catch (_) {}
    return this._glanceInfo;
  };

  ExpressionController.prototype.cancelGlance = function () {
    var g = this._glance;
    if (!g || !g.active) return false;
    g.active = false;
    if (this._glanceInfo) {
      this._glanceInfo.active = false;
      this._glanceInfo.cancelled = true;
      this._glanceInfo.remainingMs = 0;
      this._glanceInfo.env = 0;
    }
    this._requestFrame();
    return true;
  };

  ExpressionController.prototype.getGlanceInfo = function () {
    var g = this._glance;
    if (!g) return null;
    if (this._glanceInfo) return this._glanceInfo;
    return {
      seq: g.seq, active: !!g.active, hand: g.hand, durationMs: g.durationMs,
      startAt: g.startAt, elapsed: 0, remainingMs: g.durationMs, env: 0,
      yaw: 0, pitch: 0, yawRaw: 0, pitchRaw: 0,
      handBone: '', eyeBones: [], targetLocal: null, eyeLocal: null,
      eyes: [], error: ''
    };
  };

  // Gọi sau _applyBoneOverlays() trong step(): xoay 左目/右目 (fallback 両目) để
  // trục +Z của mắt hướng về bàn tay thật (左手首/右手首) trong world-space.
  ExpressionController.prototype._applyGlanceOverlay = function (now) {
    var g = this._glance;
    var info = this._glanceInfo;
    if (!g) return false;
    if (!g.active) { if (info) info.active = false; return false; }
    var THREE = window.THREE;
    if (!THREE || !this.mesh) {
      g.active = false;
      if (info) { info.active = false; info.error = 'no_model_or_three'; }
      return false;
    }
    if (!isFinite(now)) now = nowMs();
    var elapsed = now - g.startAt;
    if (elapsed < 0) elapsed = 0;
    if (elapsed >= g.durationMs) {
      g.active = false;
      if (info) {
        info.active = false;
        info.elapsed = g.durationMs;
        info.remainingMs = 0;
        info.env = 0;
        info.endedAt = now;
      }
      return false;
    }

    var bones = this.bonesByName || {};
    var handBone = null;
    var handNames = GLANCE_HAND_BONES[g.hand] || [];
    for (var hi = 0; hi < handNames.length; hi++) {
      if (bones[handNames[hi]]) { handBone = bones[handNames[hi]]; break; }
    }
    var eyeBones = [];
    for (var ei = 0; ei < GLANCE_EYE_BONES.length; ei++) {
      if (bones[GLANCE_EYE_BONES[ei]]) eyeBones.push(bones[GLANCE_EYE_BONES[ei]]);
    }
    if (!eyeBones.length && bones[GLANCE_FALLBACK_EYE_BONE]) eyeBones.push(bones[GLANCE_FALLBACK_EYE_BONE]);
    if (!handBone || !eyeBones.length) {
      g.active = false;
      if (info) {
        info.active = false;
        info.error = !handBone ? 'missing_hand_bone' : 'missing_eye_bone';
        info.handBone = handBone ? handBone.name : '';
        info.eyeBones = eyeBones.map(function (b) { return b.name; });
      }
      return false;
    }

    // Envelope fade in/out mượt.
    var env = 1;
    if (elapsed < g.fadeInMs) env = elapsed / Math.max(1, g.fadeInMs);
    var left = g.durationMs - elapsed;
    if (left < g.fadeOutMs) env = Math.min(env, left / Math.max(1, g.fadeOutMs));
    env = clamp(env, 0, 1);
    env = env * env * (3 - 2 * env);

    // Ma trận thế giới phải phản ánh cả overlay BM_* (vd BM_EyeRollUp) vừa áp.
    try { this.mesh.updateMatrixWorld(true); } catch (_) {}

    var handWorld = new THREE.Vector3();
    handBone.getWorldPosition(handWorld);
    var eyeWorld = new THREE.Vector3();
    eyeBones[0].getWorldPosition(eyeWorld);

    // Đưa về không gian model (mesh-local) để tính hướng thật từ mắt tới tay.
    var meshInv = new THREE.Matrix4();
    try { meshInv.copy(this.mesh.matrixWorld).invert(); } catch (_) { meshInv.getInverse(this.mesh.matrixWorld); }
    var handLocal = handWorld.clone().applyMatrix4(meshInv);
    var eyeLocal = eyeWorld.clone().applyMatrix4(meshInv);
    var dx = handLocal.x - eyeLocal.x;
    var dy = handLocal.y - eyeLocal.y;
    var dz = handLocal.z - eyeLocal.z;
    // Yaw lấy dấu từ dx thực tế (không hard-code trái/phải) nên mắt luôn liếc
    // đúng bàn tay dù model xoay; pitch clamp để mắt không lộn.
    var flat = Math.sqrt(dx * dx + dz * dz);
    var yawRaw = Math.atan2(dx, dz);
    var pitchRaw = Math.atan2(dy, Math.max(1e-4, flat));
    var yaw = clamp(yawRaw, -GLANCE_MAX_YAW, GLANCE_MAX_YAW) * env;
    var pitch = clamp(pitchRaw, -GLANCE_MAX_PITCH, GLANCE_MAX_PITCH) * env;
    var cp = Math.cos(pitch);
    var dirModel = new THREE.Vector3(Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp);
    var meshQuat = new THREE.Quaternion();
    this.mesh.getWorldQuaternion(meshQuat);
    var dirWorld = dirModel.clone().applyQuaternion(meshQuat).normalize();

    // Với từng xương mắt: q sao cho world quaternion mới * (+Z) = dirWorld.
    var zAxis = new THREE.Vector3(0, 0, 1);
    var applied = [];
    for (var bi = 0; bi < eyeBones.length; bi++) {
      var eye = eyeBones[bi];
      var eyeWQ = new THREE.Quaternion();
      eye.getWorldQuaternion(eyeWQ);
      var invWQ = eyeWQ.clone();
      try { invWQ.invert(); } catch (_) { invWQ.conjugate(); }
      var dLocal = dirWorld.clone().applyQuaternion(invWQ).normalize();
      var q = new THREE.Quaternion().setFromUnitVectors(zAxis, dLocal);
      if (!(Math.abs(q.x) + Math.abs(q.y) + Math.abs(q.z) + Math.abs(q.w - 1) > 1e-7)) continue;
      eye.quaternion.multiply(q);
      if (!this.lastOverlay) this.lastOverlay = [];
      this.lastOverlay.push({ bone: eye, px: 0, py: 0, pz: 0, quat: q.clone() });
      applied.push({
        bone: eye.name,
        angle: round3(2 * Math.acos(clamp(q.w, -1, 1))),
        quat: [round3(q.x), round3(q.y), round3(q.z), round3(q.w)],
        dirLocal: [round3(dLocal.x), round3(dLocal.y), round3(dLocal.z)]
      });
    }
    try { this.mesh.updateMatrixWorld(true); } catch (_) {}

    if (info) {
      info.active = true;
      info.hand = g.hand;
      info.durationMs = g.durationMs;
      info.startAt = g.startAt;
      info.elapsed = Math.round(elapsed);
      info.remainingMs = Math.max(0, Math.round(g.durationMs - elapsed));
      info.env = round3(env);
      info.yaw = round3(yaw);
      info.pitch = round3(pitch);
      info.yawRaw = round3(yawRaw);
      info.pitchRaw = round3(pitchRaw);
      info.handBone = handBone.name;
      info.eyeBones = eyeBones.map(function (b) { return b.name; });
      info.targetLocal = [round3(handLocal.x), round3(handLocal.y), round3(handLocal.z)];
      info.eyeLocal = [round3(eyeLocal.x), round3(eyeLocal.y), round3(eyeLocal.z)];
      info.eyes = applied;
      info.error = '';
    }
    return applied.length > 0;
  };

  // ── Introspection ──

  ExpressionController.prototype.isBusy = function () {
    // Giữ vòng render 60fps khi model Face Rig đang gắn (blink + blend mượt).
    return !!(this.mesh && this.faceRig && this.mapReady);
  };

  ExpressionController.prototype.getTargetComponentSet = function () {
    var def = this.activeId ? this.getDefinition(this.activeId) : null;
    if (!def) return {};
    var src = this.ttsActive
      ? (def.tts_lipsync_safe_upper_components || {})
      : (def.full_components || {});
    var out = {};
    for (var n in src) {
      if (!Object.prototype.hasOwnProperty.call(src, n)) continue;
      var w = num(src[n], 0) * this.intensity;
      if (w > 0.0001) out[n] = round3(w);
    }
    return out;
  };

  ExpressionController.prototype.getState = function () {
    var comps = {};
    var activeComponents = [];
    var activeBones = [];
    for (var n in this.weights) {
      if (!Object.prototype.hasOwnProperty.call(this.weights, n)) continue;
      // Ngưỡng khớp với _applyBoneOverlays / step: trọng số < 0.0005 coi như đã về 0.
      if (!(this.weights[n] >= 0.0005)) continue;
      var w = round3(this.weights[n]);
      if (w <= 0) continue;
      if (this._isBoneMorph(n)) activeBones.push(n);
      else activeComponents.push({ name: n, weight: w });
      comps[n] = w;
    }
    var morphWeights = {};
    var dict = this.dict || {};
    for (var i = 0; i < activeComponents.length; i++) {
      var c = activeComponents[i];
      if (dict[c.name] !== undefined) morphWeights[c.name] = c.weight;
    }
    if (this.blinkCur > 0.001 && dict[BLINK_MORPH] !== undefined) {
      morphWeights[BLINK_MORPH] = Math.max(morphWeights[BLINK_MORPH] || 0, round3(this.blinkCur));
    }
    var def = this.activeId ? this.getDefinition(this.activeId) : null;
    return {
      loaded: !!this.mapReady,
      mapReady: !!this.mapReady,
      mapError: this.mapError || '',
      mapVersion: (this.map && this.map.version) || '',
      attached: !!this.mesh,
      modelKey: this.modelKey,
      faceRigReady: this.isFaceRigReady(),
      activeId: this.activeId || null,
      description: def ? (def.description || '') : '',
      source: this.source || '',
      intensity: this.intensity,
      fadeMs: this.fadeMs,
      returnTo: this.returnTo,
      holdPending: !!this.holdTimer,
      ttsActive: !!this.ttsActive,
      ttsMode: !!this.ttsActive,
      speechEventActive: !!this.speechEventActive,
      blinkPaused: !!this.blinkPaused,
      blinkPauseReasons: this.blinkPauseReasons.slice(),
      blinkCur: round3(this.blinkCur),
      blinkPhase: this.blinkPhase,
      blinkCount: this.blinkCount,
      targetComponents: this.getTargetComponentSet(),
      targetComponentNames: this.lastTargetNames.slice(),
      components: comps,
      morphWeights: morphWeights,
      activeComponents: activeComponents,
      activeBones: activeBones,
      boneOverlayCount: this.lastOverlay.length,
      glance: this.getGlanceInfo(),
      pending: this.pending ? this.pending.id : null
    };
  };

  ExpressionController.prototype.emitChange = function (reason) {
    try {
      var snap = this.getState();
      snap.reason = reason || '';
      snap.at = Date.now();
      this._lastState = snap;
      window.dispatchEvent(new CustomEvent('sparkle:expression', { detail: snap }));
    } catch (_) {}
    this.updateUi();
  };

  // ─────────────────────────── Drawer UI (Cài đặt → Biểu cảm) ───────────────────────────

  // "Exp_11_Shock" → "Exp_11 · Shock" (giữ nguyên mã Exp_XX, chỉ đổi dấu _ giữa các từ).
  function formatPresetCode(id) {
    var s = String(id == null ? '' : id);
    var m = /^Exp_(\d+)_(.+)$/.exec(s);
    if (m) return 'Exp_' + m[1] + ' · ' + m[2].replace(/_/g, ' ');
    return s.replace(/_/g, ' ');
  }

  ExpressionController.prototype.initUi = function () {
    var grid = document.getElementById('expr-preset-grid');
    if (!grid) return;
    if (this.uiBound) { this.updateUi(); return; }
    this.uiBound = true;
    var self = this;
    var slider = document.getElementById('expr-intensity');
    var sliderVal = document.getElementById('expr-intensity-value');
    if (slider) {
      var sv = parseFloat(slider.value);
      this.uiWantedIntensity = isFinite(sv) ? clamp(sv, 0, 1) : 1;
      if (sliderVal) sliderVal.textContent = Math.round(this.uiWantedIntensity * 100) + '%';
      slider.addEventListener('input', function () {
        var v = clamp(num(parseFloat(slider.value), 1), 0, 1);
        self.uiWantedIntensity = v;
        if (sliderVal) sliderVal.textContent = Math.round(v * 100) + '%';
        if (self.activeId && self.source === 'preview') {
          self.setExpression(self.activeId, { intensity: v, fadeMs: 110, source: 'preview' });
        }
      });
      slider.addEventListener('change', function () { self.updateUi(); });
    }
    var resetBtn = document.getElementById('expr-reset-btn');
    if (resetBtn) {
      resetBtn.addEventListener('click', function (e) {
        e.preventDefault();
        if (self.activeId) self.reset({ fadeMs: 180, source: 'preview' });
      });
    }
    grid.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('button[data-exp-id]') : null;
      if (!btn || btn.disabled) return;
      e.preventDefault();
      var id = btn.getAttribute('data-exp-id');
      if (!id) return;
      self.setExpression(id, { intensity: self.uiWantedIntensity, fadeMs: 220, source: 'preview' });
    });
    this.renderPresetButtons();
    this.updateUi();
  };

  ExpressionController.prototype.renderPresetButtons = function () {
    var grid = document.getElementById('expr-preset-grid');
    if (!grid) return;
    var list = this.listExpressions();
    if (!list.length) return;
    grid.innerHTML = '';
    for (var i = 0; i < list.length; i++) {
      (function (item) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'expr-preset-btn';
        b.setAttribute('data-exp-id', item.id);
        b.title = item.id + ' — ' + item.description;
        var code = document.createElement('span');
        code.className = 'expr-preset-code';
        code.textContent = formatPresetCode(item.id);
        var nameEl = document.createElement('span');
        nameEl.className = 'expr-preset-name';
        nameEl.textContent = item.description;
        b.appendChild(code);
        b.appendChild(nameEl);
        grid.appendChild(b);
      })(list[i]);
    }
  };

  ExpressionController.prototype.updateUi = function () {
    if (!this.uiBound) return;
    var grid = document.getElementById('expr-preset-grid');
    var note = document.getElementById('expr-drawer-note');
    var status = document.getElementById('expr-current-label');
    var resetBtn = document.getElementById('expr-reset-btn');
    var slider = document.getElementById('expr-intensity');
    var sliderVal = document.getElementById('expr-intensity-value');
    if (!grid) return;
    var ready = this.isFaceRigReady();
    var buttons = grid.querySelectorAll('button[data-exp-id]');
    for (var i = 0; i < buttons.length; i++) {
      var b = buttons[i];
      var id = b.getAttribute('data-exp-id');
      b.disabled = !ready;
      b.classList.toggle('is-active', !!this.activeId && this.activeId === id);
    }
    if (slider) slider.disabled = false;
    if (resetBtn) resetBtn.disabled = !(ready && this.activeId);
    if (note) {
      if (!this.mapReady) {
        note.textContent = this.mapError
          ? 'Không tải được expressions_map.json — kiểm tra lại tệp cấu hình.'
          : 'Đang tải expressions_map.json...';
      } else if (!this.canDriveModel()) {
        note.textContent = 'Bảng xem trước chỉ hoạt động ở chế độ 3D với model Sparxie Face Rig.';
      } else {
        note.textContent = 'Bấm một biểu cảm để xem trước trên nhân vật 3D. Khi TTS đang nói, controller tự dùng thành phần an toàn cho khẩu hình miệng.';
      }
    }
    var summaryState = document.getElementById('expr-summary-state');
    if (status) {
      var def = this.activeId ? this.getDefinition(this.activeId) : null;
      var txt = def ? (this.activeId + ' — ' + (def.description || '')) : 'Trung tính';
      if (def) txt += ' · ' + Math.round(this.intensity * 100) + '%';
      if (this.activeId && this.ttsActive) txt += ' · TTS-safe';
      status.textContent = txt;
      if (summaryState) {
        summaryState.textContent = this.activeId
          ? (formatPresetCode(this.activeId) + (ready ? '' : ' (chưa sẵn sàng)'))
          : 'Trung tính';
      }
    }
    if (slider && document.activeElement !== slider) {
      slider.value = String(this.uiWantedIntensity);
      if (sliderVal) sliderVal.textContent = Math.round(this.uiWantedIntensity * 100) + '%';
    }
  };

  // ─────────────────────────── RPS bridge ───────────────────────────

  var INNER_GARMENT_RE = /(innerwear|pant(?:y|ies)|skirt_panties|bra|bikini|bottom|lingerie|pants\d*|nipple|vagina|underwear)/i;
  var LONG_IDLE_MS = 45000;

  function isInnerGarment(piece, family, label) {
    var s = String(piece || '') + ' ' + String(label || '');
    return INNER_GARMENT_RE.test(s);
  }

  // Wager/celebration expressions are owned by window.sparkleWager; RPS/guess
  // idle blending must not overwrite them until the wager engine resets.
  function isWagerOwnedSource(src) {
    // 'wager-end' là source trung tính sau khi engine reset → KHÔNG coi là đang sở hữu.
    return /^(wager:|celebrate:)/.test(String(src || ''));
  }

  ExpressionController.prototype._rpsApply = function (key, variant, opts) {
    if (!this.isFaceRigReady()) return null;
    return this.playMapping(key, variant, opts);
  };

  ExpressionController.prototype._rpsOutcomeMapping = function (detail) {
    var kind = detail && detail.kind;
    var ctx = (detail && detail.context) || {};
    var hearts = num(ctx.affection_hearts, NaN);
    if (!isFinite(hearts)) {
      try { hearts = num(window.sparkleRPS && window.sparkleRPS.getHearts ? window.sparkleRPS.getHearts() : 0, 0); } catch (_) { hearts = 0; }
    }
    if (kind === 'draw') return ['outcome_draw', 'dialogue'];
    if (kind === 'player_lose') {
      return hearts >= 5 ? ['high_affection_bonus', 'dialogue'] : ['outcome_player_lose_gain_heart', 'dialogue'];
    }
    if (kind === 'player_win_pick') return ['outcome_player_win_picker_open', 'dialogue'];
    if (kind === 'player_win_no_items' || kind === 'player_win_closed') return ['outcome_player_win_picker_open', 'alt'];
    if (kind === 'reward_picked') {
      var reward = ctx.reward || {};
      var remaining = Array.isArray(reward.remaining_labels) ? reward.remaining_labels.length : 1;
      if (remaining <= 0) return ['outcome_unequip_none_left', 'dialogue'];
      if (isInnerGarment(reward.piece, reward.family, reward.label)) return ['outcome_unequip_inner', 'dialogue'];
      return ['outcome_unequip_outer', 'dialogue'];
    }
    if (kind === 'reward_skipped') return ['outcome_draw', 'alt'];
    return null;
  };

  ExpressionController.prototype._cancelRpsIdle = function () {
    var r = this.rps;
    if (r.idleTimer) { clearTimeout(r.idleTimer); r.idleTimer = 0; }
    r.idleAfterSeq = 0;
  };

  ExpressionController.prototype._scheduleRpsIdle = function (delayMs) {
    var self = this;
    var r = this.rps;
    this._cancelRpsIdle();
    var seq = r.seq;
    r.idleTimer = setTimeout(function () {
      r.idleTimer = 0;
      if (seq !== r.seq) return;
      if (!r.panelOpen) return;
      // Nếu TTS vẫn đang nói câu thoại kết quả → đợi nói xong mới đổi biểu cảm.
      var speaking = false;
      try { speaking = !!(self.speechEventActive || (window.sparkleApp && typeof window.sparkleApp.isSpeaking === 'function' && window.sparkleApp.isSpeaking())); } catch (_) {}
      if (speaking) { r.idleAfterSeq = seq; return; }
      if (isWagerOwnedSource(self.source)) return;
      self._rpsApply('idle', 'default', { fadeMs: 420, source: 'rps' });
    }, Math.max(0, delayMs || 0));
  };

  ExpressionController.prototype._bindRps = function () {
    var self = this;
    var r = this.rps;

    window.addEventListener('sparkle:rps-panel', function (ev) {
      var open = !!(ev && ev.detail && ev.detail.open);
      r.seq++;
      r.panelOpen = open;
      self._cancelRpsIdle();
      if (open) {
        if (!r.roundActive && !isWagerOwnedSource(self.source)) {
          self._rpsApply('idle', 'default', { fadeMs: 320, source: 'rps' });
        }
      } else {
        r.roundActive = false;
        if (self.activeId && /^rps/.test(self.source || '')) {
          self.reset({ fadeMs: 320, source: 'rps-panel-close' });
        }
      }
      self._updateRpsIdleTimer();
    });

    window.addEventListener('sparkle:rps-round', function (ev) {
      var d = (ev && ev.detail) || {};
      var phase = d.phase;
      if (phase === 'start') {
        r.roundActive = true;
        self._cancelRpsIdle();
      } else if (phase === 'revealed') {
        var move = String(d.charMove || '');
        if (move) self._rpsApply('throw_' + move, 'reveal', { fadeMs: 200, source: 'rps' });
      } else if (phase === 'finished') {
        r.roundActive = false;
        r.seq++;
        self._updateRpsIdleTimer();
        if (r.panelOpen) self._scheduleRpsIdle(Math.max(650, 300));
      }
    });

    window.addEventListener('sparkle:rps-dialogue', function (ev) {
      var d = (ev && ev.detail) || {};
      if (d.phase !== 'spoken') return;
      if (!self.isFaceRigReady()) return;
      r.seq++;
      self._cancelRpsIdle();
      // Tag inline từ LLM (đã được chat_app / rps_game tách vào expression) được ưu tiên.
      var tagged = (d.expression && PRESET_ID_RE.test(String(d.expression))) ? self.resolveId(String(d.expression)) : null;
      if (tagged) {
        self.setExpression(tagged, { intensity: 1, fadeMs: 220, source: 'rps:tag' });
      } else {
        var pair = self._rpsOutcomeMapping(d);
        if (pair) self._rpsApply(pair[0], pair[1], { fadeMs: 240, source: 'rps' });
      }
      self._scheduleRpsIdle(950);
    });
  };

  ExpressionController.prototype._updateRpsIdleTimer = function () {
    var r = this.rps;
    if (!r.panelOpen || r.roundActive) { this._cancelRpsIdle(); return; }
    if (r.idleTimer) return;
    var self = this;
    var seq = r.seq;
    r.idleTimer = setTimeout(function () {
      r.idleTimer = 0;
      if (seq !== r.seq || !r.panelOpen || r.roundActive) return;
      if (!self.isFaceRigReady()) return;
      if (isWagerOwnedSource(self.source)) return;
      self._rpsApply('idle', 'idle_long', { fadeMs: 650, source: 'rps:idle-long' });
    }, LONG_IDLE_MS);
  };

  // ─────────────────────────── Bootstrap ───────────────────────────

  var controller = new ExpressionController();
  window.sparkleExpressions = controller;
  window.SparkleExpressionController = ExpressionController;

  function boot() {
    controller._bindRps();
    controller.initUi();
    controller.load();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();

(function () {
  if (window.PIXI) window.PIXI = window.PIXI;

  const POS_KEY = 'sparkle_rust_live2d_pos_v2';
  const HOLD_POSE_KEY = 'sparkle_rust_hold_pose_v1';
  const ASSET_BUST = 'v2_12exp';
  const DEFAULT_MODEL_URL = '/assets/live2d/sparkle_v2_vts/sparkle_v2.model3.json';

  let app = null;
  let model = null;
  let currentUrl = '';
  let desiredUrl = DEFAULT_MODEL_URL;
  let loadPromise = null;
  let loadGeneration = 0;
  let lastError = '';
  let visible = true;
  let mouthValue = 0;
  let targetMouthValue = 0;
  let mouthFormValue = 0;
  let targetMouthFormValue = 0;
  let wasSpeaking = false;
  let dragging = false;
  let globalPointerBound = false;
  let resizeBound = false;
  let dragMoved = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragStartAt = 0;
  let dragOffsetX = 0;
  let dragOffsetY = 0;
  let userScale = 1.0;
  let scaleMul = 1.0;
  let wakePopAnim = null;
  let bounceAnim = null;
  // Interactive character rotation (radians around the vertical axis through the
  // belly pivot), controlled by dragging on the character.
  let spinAngle = 0;
  let dragCtrl = false;
  let dragStartAngle = 0;
  const ROTATE_SPEED = 0.012; // rad per pixel of horizontal drag (≈523px per full turn)
  // Vertical position of the belly / mid-body pivot inside the Live2D bounds
  // (0 = top of bounds, 1 = bottom). Sparkle v2 is a waist-up rig whose belly
  // sits at the dark obi band just below the chest.
  const BELLY_PIVOT_RATIO = 0.78;
  let expressionResetTimer = null;
  let holdExpression = true;
  try {
    const savedHold = localStorage.getItem(HOLD_POSE_KEY);
    if (savedHold === '0') holdExpression = false;
  } catch (_) {}
  let mouthPose = null; // active 2D vowel mouth pose ({ key, open, form }) from the 12-pose rig
  let currentPose = 'neutral';
  let loadingModel = false;
  let queuedExpression = null;
  let queuedExpressionAt = 0;
  let activeFpsUntil = 0;
  let lastFocusX = -9999;
  let lastFocusY = -9999;

  const IDLE_FPS = 30;
  const ACTIVE_FPS = 60;

  function boostFps(holdMs = 1200) {
    activeFpsUntil = Math.max(activeFpsUntil, performance.now() + holdMs);
    if (app && app.ticker) app.ticker.maxFPS = ACTIVE_FPS;
  }

  // Semantic emotion -> model-specific expression aliases. Models can name their
  // expressions anything (N.E.K.O's Yui models use numbers/abbreviations), so we
  // also fall back to motion groups with the same semantic names.
  const EXPRESSION_ALIASES = {
    happy: ['HappySmile', 'happy_exp_01', 'exp_exp_01', '001', 'expression1', 'expression2', 'happy', 'smile', 'joy', 'fun'],
    wink: ['FoxWink', 'wink', 'exp_exp_02', 'yyy', 'neutral_yyy', 'expression3'],
    smug: ['Smug', 'FoxWink', 'by', 'neutral_by', 'exp_exp_04', 'expression4', 'smug', 'teasing', 'cat'],
    starry: ['Starry', 'xxy', 'syhs', 'neutral_xxy', 'neutral_syhs', 'sbx', 'expression5', 'HappySmile', 'starry', 'excited', 'sparkle'],
    surprised: ['Surprised', 'surprised_exp_07', 'exp_exp_07', 'wy', 'neutral_wy', 'neutral_wuyu', 'expression6', 'surprised', 'surprise', 'shock'],
    sad: ['Sad', 'sad_exp_03', 'exp_exp_03', 'bzy', 'swz', 'neutral_bzy', 'neutral_swz', 'neutral_k1', 'neutral_k2', 'expression7', 'sad', 'sorrow', 'cry'],
    angry: ['Angry', 'angry_exp_08', 'exp_exp_08', 'z1', 'z2', 'neutral_z1', 'neutral_s1', 'neutral_s2', 'expression8', 'angry', 'mad', 'rage', 'annoyed'],
    shy: ['Shy', 'szhs', 'neutral_szhs', 'exp_exp_04', 'expression9', 'shy', 'blush', 'embarrassed'],
    neutral: ['Neutral', 'neutral_exp_05', 'exp_exp_05', 'neutral', 'calm', 'normal'],
    mouth_a: ['LipSyncA', 'LipSync_A', 'LipSync A', 'mouth_a', 'lipsync_a'],
    mouth_ie: ['LipSyncIE', 'LipSync_I', 'LipSync_E', 'LipSync I/E', 'mouth_ie', 'lipsync_ie'],
    mouth_ou: ['LipSyncOU', 'LipSync_O', 'LipSync_U', 'LipSync O/U', 'mouth_ou', 'lipsync_ou'],
  };

  const MOTION_GROUPS_FOR = {
    happy: 'happy',
    wink: 'happy',
    smug: 'happy',
    starry: 'happy',
    surprised: 'surprised',
    sad: 'sad',
    angry: 'angry',
    shy: 'neutral',
    neutral: 'neutral',
  };

  // 3 vowel mouth poses from the 2K Sparkle rig (5-layer mouth driven by
  // ParamMouthOpenY + ParamMouthForm), matching rows 10-12 of the 12-pose sheet:
  //   LipSync A    : Open = 0.92, Form = +0.75
  //   LipSync I/E  : Open = 0.42, Form = +0.90
  //   LipSync O/U  : Open = 0.68, Form = -0.90
  const MOUTH_POSES = {
    mouth_a: {
      open: 0.92,
      form: 0.75,
      aliases: ['mouth_a', 'lip_a', 'lipsync_a', 'lipsync a', 'vowel_a', 'mouth a', 'khau_hinh_a', 'khẩu hình a', 'a', 'ah'],
    },
    mouth_ie: {
      open: 0.42,
      form: 0.90,
      aliases: ['mouth_ie', 'mouth_i', 'lip_ie', 'lip_i', 'lipsync_ie', 'lipsync i/e', 'vowel_ie', 'vowel_i', 'mouth i', 'mouth i/e', 'khau_hinh_ie', 'khẩu hình i/e', 'i', 'e', 'ie', 'i/e'],
    },
    mouth_ou: {
      open: 0.68,
      form: -0.90,
      aliases: ['mouth_ou', 'mouth_o', 'mouth_u', 'lip_ou', 'lip_o', 'lipsync_ou', 'lipsync o/u', 'vowel_ou', 'vowel_o', 'mouth o', 'mouth o/u', 'khau_hinh_ou', 'khẩu hình o/u', 'o', 'u', 'ou', 'o/u'],
    },
  };

  function mouthPoseFor(raw) {
    const k = String(raw || '').trim().toLowerCase();
    if (!k) return null;
    for (const key of Object.keys(MOUTH_POSES)) {
      if (MOUTH_POSES[key].aliases.includes(k)) {
        return { key, open: MOUTH_POSES[key].open, form: MOUTH_POSES[key].form };
      }
    }
    return null;
  }

  function normalizeEmotion(raw) {
    const k = String(raw || '').trim().toLowerCase();
    if (!k) return 'happy';
    const vowelPose = mouthPoseFor(k);
    if (vowelPose) return vowelPose.key;
    if (EXPRESSION_ALIASES[k]) return k;
    if (/(star|hào hứng|excit|hype|lấp lánh|mắt sao|admire|fascinat)/.test(k)) return 'starry';
    if (/(smug|teas|trêu|đắc ý|cà khịa|mischief|playful|tinh nghịch|ranh mãnh)/.test(k)) return 'smug';
    if (/(wink|nhay|nháy|flirt)/.test(k)) return 'wink';
    if (/(vui|happy|smile|joy|cheer|fun)/.test(k)) return 'happy';
    if (/(surpris|ngạc|bất ngờ|shock|wow|curious)/.test(k)) return 'surprised';
    if (/(sad|buồn|tủi|cry|khóc|hurt|pity)/.test(k)) return 'sad';
    if (/(angry|giận|tức|mad|annoy|dỗi|pout)/.test(k)) return 'angry';
    if (/(shy|ngại|blush|ngượng|e thẹn|fluster)/.test(k)) return 'shy';
    if (/(khẩu hình|khau hinh|lip.?sync|vowel)/.test(k)) {
      if (/(i\/e|\bie\b|\bi\b|\be\b)/.test(k)) return 'mouth_ie';
      if (/(o\/u|\bou\b|\bo\b|\bu\b)/.test(k)) return 'mouth_ou';
      if (/(\ba\b|^a$)/.test(k)) return 'mouth_a';
    }
    if (/(neutral|bình thường|calm|idle|default)/.test(k)) return 'neutral';
    return k;
  }

  function loadSavedPos() {
    try {
      const raw = localStorage.getItem(POS_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) return p;
      }
    } catch (_) {}
    return null;
  }

  function savePos() {
    if (!model) return;
    try {
      localStorage.setItem(POS_KEY, JSON.stringify({
        x: Math.round(model.x),
        y: Math.round(model.y),
        scale: Number(userScale.toFixed(3)),
      }));
    } catch (_) {}
  }

  // Matches N.E.K.O.'s WebGL buffer binding fix for bundled pixi-live2d-display
  function patchRendererProfile(m) {
    try {
      const renderer = m && m.internalModel && m.internalModel.renderer;
      const profile = renderer && renderer._rendererProfile;
      if (!profile || profile.__sparklePatchApplied || typeof profile.save !== 'function') return;
      const origSave = profile.save;
      const src = Function.prototype.toString.call(origSave);
      if (!/_lastArrayBufferBinding\s*=\s*this\.gl\.getParameter\(\s*this\.gl\.ELEMENT_ARRAY_BUFFER_BINDING\s*\)/.test(src)) {
        return;
      }
      profile.save = function () {
        const gl = this.gl;
        const arrayBuf = gl ? gl.getParameter(gl.ARRAY_BUFFER_BINDING) : undefined;
        origSave.call(this);
        if (gl) {
          this._lastElementArrayBufferBinding = this._lastArrayBufferBinding;
          this._lastArrayBufferBinding = arrayBuf;
        }
      };
      profile.__sparklePatchApplied = true;
    } catch (_) {}
  }

  function baseScaleForViewport() {
    const vw = window.innerWidth || 1920;
    const vh = window.innerHeight || 1080;
    const origH = (model && model.internalModel && model.internalModel.originalHeight) || 2048;
    const origW = (model && model.internalModel && model.internalModel.originalWidth) || 2048;
    const byH = (vh * 0.56) / Math.max(origH, 512);
    const byW = (vw * 0.34) / Math.max(origW, 512);
    return Math.min(byH, byW);
  }

  function getTargetScale() {
    return baseScaleForViewport() * userScale;
  }

  function applyScale(mul = 1.0) {
    if (!model) return;
    scaleMul = mul;
    const base = getTargetScale() * scaleMul;
    const cosA = Math.cos(spinAngle);
    const drawA = Math.abs(cosA) < 0.001 ? 0.001 : cosA;
    // Horizontal card-flip around the vertical axis through the model anchor
    // (x = model.x = bounds center = belly pivot X). Vertical scale/position stays
    // untouched, so the belly pivot stays fixed on screen while rotating.
    model.scale.set(base * drawA, base);
  }

  // Reset interactive rotation back to facing the viewer.
  function resetRotation() {
    if (!spinAngle) return false;
    spinAngle = 0;
    applyScale(scaleMul);
    return true;
  }

  function getPivotInfo() {
    const b = getRawBounds();
    const pivotX = b ? (b.x + b.width * 0.5) : (model ? model.x : 0);
    const pivotY = b ? (b.y + b.height * BELLY_PIVOT_RATIO) : (model ? model.y : 0);
    return { screen: { x: pivotX, y: pivotY }, baseX: model ? model.x : 0, boundsRatioY: BELLY_PIVOT_RATIO };
  }

  function clampModelPosition() {
    if (!model) return;
    const vw = window.innerWidth || 1920;
    const vh = window.innerHeight || 1080;
    const s = getTargetScale();
    const origW = (model.internalModel && model.internalModel.originalWidth) || 2048;
    const origH = (model.internalModel && model.internalModel.originalHeight) || 2048;
    const w = origW * s;
    const h = origH * s;
    // Keep head, torso, and lower body cleanly inside the visible screen
    const minX = Math.max(90, w * 0.28);
    const maxX = Math.max(minX, vw - Math.max(90, w * 0.28));
    const minY = Math.max(140, h * 0.52);
    const maxY = Math.max(minY, vh - h * 0.14);
    model.x = Math.min(Math.max(model.x, minX), maxX);
    model.y = Math.min(Math.max(model.y, minY), maxY);
  }

  function ensurePixiApp() {
    if (app) return app;
    const canvas = document.getElementById('live2d-canvas');
    if (!canvas || !window.PIXI) {
      lastError = 'PIXI or canvas missing';
      return null;
    }
    const initW = Math.max(window.innerWidth || 1920, 1);
    const initH = Math.max(window.innerHeight || 1080, 1);
    app = new PIXI.Application({
      view: canvas,
      width: initW,
      height: initH,
      autoStart: true,
      transparent: true,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      resizeTo: window,
    });
    try {
      canvas.style.background = 'transparent';
      canvas.style.backgroundColor = 'transparent';
      if (app.renderer) {
        app.renderer.backgroundAlpha = 0;
        if (app.renderer.background) app.renderer.background.alpha = 0;
      }
    } catch (_) {}

    app.ticker.maxFPS = IDLE_FPS;
    app.ticker.add(() => {
      if (!model || !visible) return;
      if (app.ticker.maxFPS !== IDLE_FPS && performance.now() > activeFpsUntil && targetMouthValue < 0.01 && !dragging && !wakePopAnim && !bounceAnim) {
        app.ticker.maxFPS = IDLE_FPS;
      }
      // Smooth wake-up pop-in animation
      if (wakePopAnim) {
        const t = Math.min(1, (performance.now() - wakePopAnim.start) / wakePopAnim.dur);
        const ease = 1 - Math.pow(1 - t, 3);
        const popMul = 0.72 + 0.28 * ease;
        applyScale(popMul);
        model.alpha = Math.min(1, ease * 1.25);
        if (t >= 1) {
          wakePopAnim = null;
          applyScale(1.0);
          model.alpha = 1;
        }
      } else if (bounceAnim) {
        const t = Math.min(1, (performance.now() - bounceAnim.start) / bounceAnim.dur);
        const mul = 1 + Math.sin(t * Math.PI) * bounceAnim.amp;
        applyScale(mul);
        if (t >= 1) {
          bounceAnim = null;
          applyScale(1.0);
        }
      }
      // Smooth real-time 2D vowel lip-sync (OpenY + MouthForm)
      mouthValue += (targetMouthValue - mouthValue) * 0.38;
      mouthFormValue += (targetMouthFormValue - mouthFormValue) * 0.28;
      const speakingNow = mouthValue > 0.008 || targetMouthValue > 0.008;
      if (!speakingNow && wasSpeaking) {
        wasSpeaking = false;
        mouthValue = 0;
        mouthFormValue = 0;
        try {
          const core = model.internalModel && model.internalModel.coreModel;
          if (core && typeof core.setParameterValueById === 'function') {
            core.setParameterValueById('ParamMouthOpenY', 0);
            core.setParameterValueById('ParamMouthForm', 0);
          }
        } catch (_) {}
      } else if (speakingNow) {
        wasSpeaking = true;
      }
    });

    bindPointerInteraction(canvas);
    if (!resizeBound) {
      resizeBound = true;
      window.addEventListener('resize', () => {
        if (!model) return;
        applyScale(1.0);
        clampModelPosition();
      });
    }
    return app;
  }

  function getExpressionNames() {
    try {
      const mgr = model && model.internalModel && model.internalModel.motionManager && model.internalModel.motionManager.expressionManager;
      const defs = (mgr && (mgr.definitions || mgr._definitions)) || [];
      return defs.map((d) => d && (d.Name || d.name)).filter(Boolean);
    } catch (_) {
      return [];
    }
  }

  function getMotionGroups() {
    try {
      const mm = model && model.internalModel && model.internalModel.motionManager;
      const defs = (mm && mm.definitions) || {};
      return Object.keys(defs);
    } catch (_) {
      return [];
    }
  }

  function resolveExpression(emotion) {
    const names = getExpressionNames();
    if (!names.length) return null;
    const lower = names.map((n) => ({ raw: n, low: String(n).toLowerCase() }));
    const rawKey = String(emotion || '').trim();
    const exactRaw = lower.find((n) => n.low === rawKey.toLowerCase());
    if (exactRaw) return exactRaw.raw;
    const aliases = EXPRESSION_ALIASES[emotion] || [];
    for (const alias of aliases) {
      const a = alias.toLowerCase();
      const exact = lower.find((n) => n.low === a);
      if (exact) return exact.raw;
    }
    for (const alias of aliases) {
      const a = alias.toLowerCase();
      const partial = lower.find((n) => n.low.includes(a));
      if (partial) return partial.raw;
    }
    return null;
  }

  function notifyPoseChanged() {
    try {
      window.dispatchEvent(new CustomEvent('sparkle:pose', { detail: { key: currentPose } }));
    } catch (_) {}
  }

  function forceApplyExpression(mappedName) {
    if (!model || !mappedName) return false;
    try {
      const mgr = model.internalModel && model.internalModel.motionManager && model.internalModel.motionManager.expressionManager;
      if (mgr) {
        // Work around pixi-live2d-display bug where resetExpression() leaves mgr.currentExpression
        // pointing at the previous expression and blocks re-selecting the same expression!
        mgr.currentExpression = mgr.defaultExpression;
        mgr.reserveExpressionIndex = -1;
      }
      model.expression(mappedName);
      return true;
    } catch (_) {
      return false;
    }
  }

  function resetExpressionNow(silent = false) {
    clearTimeout(expressionResetTimer);
    mouthPose = null;
    const changed = currentPose !== 'neutral';
    currentPose = 'neutral';
    try {
      const mgr = model && model.internalModel && model.internalModel.motionManager && model.internalModel.motionManager.expressionManager;
      if (mgr) {
        mgr.currentExpression = mgr.defaultExpression;
        mgr.reserveExpressionIndex = -1;
        if (typeof mgr.resetExpression === 'function') mgr.resetExpression();
      }
    } catch (_) {}
    if (changed && !silent) notifyPoseChanged();
  }

  function resetExpressionSoon(delayMs = 6200, isManual = false) {
    clearTimeout(expressionResetTimer);
    if (isManual && holdExpression) return;
    expressionResetTimer = setTimeout(() => {
      resetExpressionNow();
    }, delayMs);
  }

  function setHoldExpression(on) {
    holdExpression = !!on;
    try { localStorage.setItem(HOLD_POSE_KEY, holdExpression ? '1' : '0'); } catch (_) {}
    if (holdExpression) {
      clearTimeout(expressionResetTimer);
    } else if (currentPose !== 'neutral') {
      resetExpressionSoon(6200, false);
    }
    return holdExpression;
  }

  function triggerExpression(expKey, opts = {}) {
    const isManual = !!(opts && opts.manual);
    // While a new Live2D model is loading, apply expressions afterwards on the
    // incoming model instead of the outgoing one (which is about to be destroyed).
    if (loadingModel) {
      if (visible) {
        queuedExpression = expKey;
        queuedExpressionAt = performance.now();
      }
      return;
    }
    if (!model || !visible) return;
    boostFps(1800);
    const rawStr = String(expKey || '').trim();
    if (!rawStr) return;

    // Allow direct raw native expression names (e.g. raw:<ExpName> from model's expression list)
    if (rawStr.startsWith('raw:')) {
      const rawName = rawStr.slice(4);
      mouthPose = null;
      if (forceApplyExpression(rawName)) {
        currentPose = rawStr;
        resetExpressionSoon(6200, isManual);
        notifyPoseChanged();
      }
      return;
    }

    const emotion = normalizeEmotion(rawStr);
    if (!emotion) return;

    // Vowel mouth poses (LipSync A / I/E / O/U): prefer the model's own .exp3
    // expression when present (Sparkle v2 ships LipSyncA/LipSyncIE/LipSyncOU), and
    // keep the ParamMouthOpenY/ParamMouthForm beforeModelUpdate preset as fallback
    // for models without dedicated vowel expressions.
    const vowelPose = mouthPoseFor(emotion);
    if (vowelPose) {
      resetExpressionNow(true);
      const vowelMapped = resolveExpression(emotion);
      if (vowelMapped) {
        forceApplyExpression(vowelMapped);
      }
      mouthPose = vowelPose;
      currentPose = vowelPose.key;
      resetExpressionSoon(6200, isManual);
      notifyPoseChanged();
      return;
    }

    mouthPose = null;
    if (emotion === 'neutral') {
      resetExpressionNow(true);
      const neutralMapped = resolveExpression('neutral');
      if (neutralMapped) forceApplyExpression(neutralMapped);
      notifyPoseChanged();
      return;
    }
    let appliedExpression = false;
    const mapped = resolveExpression(emotion);
    if (mapped && forceApplyExpression(mapped)) {
      appliedExpression = true;
      currentPose = emotion;
      resetExpressionSoon(6200, isManual);
    }
    if (appliedExpression) notifyPoseChanged();

    // Fall back to (or reinforce with) semantic motion groups for models like Yui
    // that only expose numeric expression names.
    try {
      const group = MOTION_GROUPS_FOR[emotion] || emotion;
      const groups = getMotionGroups();
      const lowerGroups = groups.map((g) => ({ raw: g, low: String(g).toLowerCase() }));
      const match = lowerGroups.find((g) => g.low === group) || lowerGroups.find((g) => g.low === emotion);
      if (match && typeof model.motion === 'function') {
        if (!appliedExpression || match.low !== 'neutral') {
          model.motion(match.raw, 0);
        }
      }
    } catch (_) {}
  }

  function playBounce() {
    if (!model || !visible) return;
    bounceAnim = { start: performance.now(), dur: 320, amp: 0.045 };
    boostFps(700);
  }

  async function loadModel(url) {
    const targetUrl = (typeof url === 'string' && url.trim()) ? url.trim() : DEFAULT_MODEL_URL;
    desiredUrl = targetUrl;
    if (model && currentUrl === targetUrl) return model;

    const pixiApp = ensurePixiApp();
    if (!pixiApp) return null;

    const Live2DModel = window.PIXI && window.PIXI.live2d && window.PIXI.live2d.Live2DModel;
    if (!Live2DModel) {
      lastError = 'PIXI.live2d.Live2DModel is undefined (check script order)';
      console.error('[SparkleLive2D]', lastError);
      return null;
    }

    try {
      if (typeof Live2DModel.registerTicker === 'function' && window.PIXI.Ticker) {
        Live2DModel.registerTicker(window.PIXI.Ticker);
      }
    } catch (_) {}

    const myGen = ++loadGeneration;
    loadingModel = true;
    const previous = model;
    const prevX = previous ? previous.x : null;
    const prevY = previous ? previous.y : null;

    try {
      // Match N.E.K.O.: { autoFocus: false } so Rust global eye-track owns focus cleanly.
      // Append cache-buster so WebView2 never serves an older cached model3.json.
      const fetchUrl = targetUrl.includes('?') ? `${targetUrl}&v=${ASSET_BUST}` : `${targetUrl}?v=${ASSET_BUST}`;
      const loaded = await Live2DModel.from(fetchUrl, {
        autoFocus: false,
        autoUpdate: true,
      });
      if (myGen !== loadGeneration) {
        try { loaded.destroy({ children: true }); } catch (_) {}
        return null;
      }
      patchRendererProfile(loaded);

      // Preserve expression eye poses across CubismEyeBlink!
      // In pixi-live2d-display, eyeBlink.updateParameters() runs AFTER expressionManager.update()
      // and overwrites ParamEyeLOpen/ROpen to [0..1] (clobbering closed ^ ^ smile/wink eyes and 1.25 wide surprised eyes).
      try {
        const eb = loaded.internalModel && loaded.internalModel.eyeBlink;
        if (eb && !eb.__sparkleWrapped && typeof eb.updateParameters === 'function') {
          const origBlink = eb.updateParameters.bind(eb);
          eb.updateParameters = function (core, dt) {
            if (!core || typeof core.getParameterValueById !== 'function') {
              return origBlink(core, dt);
            }
            const expL = Number(core.getParameterValueById('ParamEyeLOpen'));
            const expR = Number(core.getParameterValueById('ParamEyeROpen'));
            origBlink(core, dt);
            const blinkL = Number(core.getParameterValueById('ParamEyeLOpen'));
            const blinkR = Number(core.getParameterValueById('ParamEyeROpen'));
            if (Number.isFinite(expL)) {
              core.setParameterValueById('ParamEyeLOpen', expL <= 0.06 ? expL : expL * Math.min(1, blinkL));
            }
            if (Number.isFinite(expR)) {
              core.setParameterValueById('ParamEyeROpen', expR <= 0.06 ? expR : expR * Math.min(1, blinkR));
            }
          };
          eb.__sparkleWrapped = true;
        }
      } catch (_) {}

      // Hook post-expression / pre-physics frame update so 2D vowel lip-sync articulates
      // cleanly during speech while leaving expressions 100% untouched when silent!
      try {
        if (loaded.internalModel && typeof loaded.internalModel.on === 'function') {
          loaded.internalModel.on('beforeModelUpdate', () => {
            const core = loaded.internalModel && loaded.internalModel.coreModel;
            if (!core || typeof core.setParameterValueById !== 'function') return;
            if (mouthValue <= 0.008 && targetMouthValue <= 0.008) {
              // Hold a selected vowel mouth pose (LipSync A / I/E / O/U) while silent.
              if (mouthPose) {
                core.setParameterValueById('ParamMouthOpenY', mouthPose.open);
                core.setParameterValueById('ParamMouthForm', mouthPose.form);
              }
              return;
            }
            const expOpen = typeof core.getParameterValueById === 'function'
              ? (Number(core.getParameterValueById('ParamMouthOpenY')) || 0)
              : 0;
            const expForm = typeof core.getParameterValueById === 'function'
              ? (Number(core.getParameterValueById('ParamMouthForm')) || 0)
              : 0;
            const openOut = Math.min(1, Math.max(0, Math.max(mouthValue, expOpen * 0.18)));
            const formOut = Math.min(1, Math.max(-1, expForm * 0.35 + mouthFormValue * 0.78));
            core.setParameterValueById('ParamMouthOpenY', openOut);
            core.setParameterValueById('ParamMouthForm', formOut);
          });
        }
      } catch (_) {}

      model = loaded;
      currentUrl = targetUrl;
      lastError = '';
      spinAngle = 0;
      scaleMul = 1.0;
      model.anchor.set(0.5, 0.72);

      const saved = loadSavedPos();
      if (saved && typeof saved.scale === 'number') {
        userScale = Math.min(Math.max(saved.scale, 0.45), 2.0);
      }
      applyScale(1.0);

      if (prevX != null && prevY != null) {
        model.x = prevX;
        model.y = prevY;
      } else if (saved) {
        model.x = saved.x;
        model.y = saved.y;
      } else {
        const vw = window.innerWidth || 1920;
        const vh = window.innerHeight || 1080;
        const s = getTargetScale();
        const w = ((model.internalModel && model.internalModel.originalWidth) || 2048) * s;
        model.x = vw - Math.max(210, w * 0.48);
        model.y = vh - 40;
      }
      clampModelPosition();
      model.visible = visible;
      model.alpha = 1;
      pixiApp.stage.addChild(model);

      if (previous && previous !== model) {
        try { pixiApp.stage.removeChild(previous); } catch (_) {}
        try { previous.destroy({ children: true }); } catch (_) {}
      }

      // Start Idle motion explicitly if available
      try {
        if (typeof model.motion === 'function') model.motion('Idle', 0);
      } catch (_) {}

      if (visible) {
        if (app && app.ticker && !app.ticker.started) {
          try { app.ticker.start(); } catch (_) {}
        }
        boostFps(1200);
      }

      // Flush any expression requested during the model switch (e.g. greeting/poke).
      if (myGen === loadGeneration) {
        loadingModel = false;
        const queued = queuedExpression;
        queuedExpression = null;
        if (queued && performance.now() - queuedExpressionAt < 4000) {
          try { triggerExpression(queued); } catch (_) {}
        }
      }

      // Preload all expressions of the newly loaded model so first click triggers with 0ms delay!
      try {
        const mgr = model.internalModel && model.internalModel.motionManager && model.internalModel.motionManager.expressionManager;
        if (mgr && Array.isArray(mgr.definitions) && typeof mgr.loadExpression === 'function') {
          for (let idx = 0; idx < mgr.definitions.length; idx++) {
            Promise.resolve(mgr.loadExpression(idx)).catch(() => {});
          }
        }
      } catch (_) {}

      // Notify UI that a model and its full expression list are now ready
      try {
        window.dispatchEvent(new CustomEvent('sparkle:model-loaded', {
          detail: { url: targetUrl, expressions: getExpressionNames() },
        }));
      } catch (_) {}

      return model;
    } catch (err) {
      lastError = String(err && err.message ? err.message : err);
      console.error('[SparkleLive2D] Failed to load model:', targetUrl, err);
      return null;
    } finally {
      if (myGen === loadGeneration) loadingModel = false;
    }
  }

  async function ensureLoaded() {
    if (model) return model;
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      try {
        return await loadModel(desiredUrl || DEFAULT_MODEL_URL);
      } finally {
        loadPromise = null;
      }
    })();
    return loadPromise;
  }

  async function init() {
    visible = true;
    const canvas = document.getElementById('live2d-canvas');
    if (canvas) {
      canvas.style.display = 'block';
      canvas.style.visibility = 'visible';
      canvas.style.opacity = '1';
    }
    await ensureLoaded();
    if (model) model.visible = true;
  }

  // Release the PixiJS app, WebGL context, Live2D textures and GPU memory when the
  // 2D avatar is not in use (switching to 3D mode). A fresh canvas element
  // is swapped in so PIXI pointer listeners on the old canvas are collected with it.
  function destroy() {
    loadGeneration++;
    loadingModel = false;
    loadPromise = null;
    queuedExpression = null;
    if (expressionResetTimer) {
      try { clearTimeout(expressionResetTimer); } catch (_) {}
      expressionResetTimer = null;
    }
    wakePopAnim = null;
    bounceAnim = null;
    spinAngle = 0;
    scaleMul = 1.0;
    dragging = false;
    dragMoved = false;
    dragCtrl = false;
    wasSpeaking = false;
    mouthValue = 0;
    targetMouthValue = 0;
    mouthFormValue = 0;
    targetMouthFormValue = 0;
    mouthPose = null;
    currentPose = 'neutral';
    if (model) {
      try { model.destroy({ children: true }); } catch (_) {}
      model = null;
    }
    currentUrl = '';
    if (app) {
      try { if (app.ticker && app.ticker.started) app.ticker.stop(); } catch (_) {}
      try { if (app.stage && typeof app.stage.removeChildren === 'function') app.stage.removeChildren(); } catch (_) {}
      try { app.destroy(false, { children: true, texture: true, baseTexture: true }); } catch (_) {
        try { app.destroy(false, true); } catch (_) {}
      }
      app = null;
    }
    try {
      const oldCanvas = document.getElementById('live2d-canvas');
      if (oldCanvas && oldCanvas.parentNode) {
        const fresh = oldCanvas.cloneNode(false);
        fresh.style.display = 'none';
        fresh.style.visibility = 'hidden';
        fresh.style.opacity = '0';
        oldCanvas.parentNode.replaceChild(fresh, oldCanvas);
      }
    } catch (_) {}
    lastError = '';
  }

  function setModel(url) {
    const targetUrl = (typeof url === 'string' && url.trim()) ? url.trim() : DEFAULT_MODEL_URL;
    if (targetUrl === desiredUrl && (model || loadPromise)) return Promise.resolve(!!model);
    desiredUrl = targetUrl;
    // If the renderer hasn't been initialized yet, just remember the URL; init() loads it.
    if (!app && !model) return Promise.resolve(false);
    return loadModel(targetUrl).then((m) => !!m);
  }

  // Raw bounds of the drawn model. Unlike getBoundsRect this also returns a
  // very thin rect while the 2D card-flip is edge-on (cos(angle) ≈ 0), so the
  // belly pivot and grab area stay well defined at every rotation angle.
  function getRawBounds() {
    if (!model || !visible) return null;
    try {
      const b = model.getBounds();
      if (!b || b.height < 12) return null;
      return b;
    } catch (_) {
      return null;
    }
  }

  function getBoundsRect() {
    const b = getRawBounds();
    if (!b || b.width < 12) return null;
    return { left: b.x, top: b.y, width: b.width, height: b.height, right: b.x + b.width, bottom: b.y + b.height };
  }

  function isPointHit(x, y, pad = 16) {
    const b = getRawBounds();
    if (!b) return false;
    const cx = b.x + b.width * 0.5;
    const halfW = Math.max(b.width * 0.5, 20);
    return x >= cx - halfW - pad && x <= cx + halfW + pad && y >= b.y - pad && y <= b.y + b.height + pad;
  }

  // UI controls always win over canvas drag / zoom / tap interactions.
  const UI_CONTROL_SELECTOR = 'button, a, input, select, textarea, label, [role="button"], .ui-interactive';
  function isUiControlTarget(target) {
    try { return !!(target && typeof target.closest === 'function' && target.closest(UI_CONTROL_SELECTOR)); } catch (_) { return false; }
  }

  function bindPointerInteraction(canvas) {
    canvas.addEventListener('pointerdown', (e) => {
      if (isUiControlTarget(e && e.target)) return;
      if (e.button !== 0 || !visible || !model) return;
      if (!isPointHit(e.clientX, e.clientY, 12)) return;
      dragging = true;
      dragMoved = false;
      dragCtrl = !!(e.ctrlKey || e.metaKey);
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      dragStartAt = performance.now();
      dragStartAngle = spinAngle;
      dragOffsetX = model.x - e.clientX;
      dragOffsetY = model.y - e.clientY;
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    });

    if (!globalPointerBound) {
      globalPointerBound = true;
      window.addEventListener('pointermove', (e) => {
        if (!dragging || !model) return;
        const dx = e.clientX - dragStartX;
        const dy = e.clientY - dragStartY;
        if (!dragMoved && (Math.abs(dx) + Math.abs(dy) > 2)) dragMoved = true;
        if (!dragMoved) return;
        if (dragCtrl) {
          // Ctrl + left drag: move the character (position persists).
          model.x = e.clientX + dragOffsetX;
          model.y = e.clientY + dragOffsetY;
          clampModelPosition();
        } else {
          // Plain left drag: rotate the character around its belly pivot
          // following the horizontal mouse direction (2D card flip).
          spinAngle = dragStartAngle + dx * ROTATE_SPEED;
          applyScale(scaleMul);
        }
      });

      window.addEventListener('pointerup', (e) => {
        if (!dragging) return;
        dragging = false;
        const wasMoved = dragMoved;
        const ctrlTap = dragCtrl;
        dragMoved = false;
        dragCtrl = false;
        if (wasMoved) {
          if (ctrlTap) savePos();
          // Rotation/card facing stays where the user dragged it.
          return;
        }
        if (ctrlTap) return;
        // Quick click/tap on the character (no drag): open the interaction popup.
        if (performance.now() - dragStartAt < 600 && e && typeof e.clientX === 'number' && !isUiControlTarget(e.target)) {
          if (window.sparkleApp && typeof window.sparkleApp.onCharacterTap === 'function') {
            window.sparkleApp.onCharacterTap(e.clientX, e.clientY);
          }
        }
      });
      window.addEventListener('pointercancel', () => {
        dragging = false;
        dragMoved = false;
        dragCtrl = false;
      });
    }

    canvas.addEventListener('wheel', (e) => {
      if (isUiControlTarget(e && e.target)) return;
      if (!visible || !model) return;
      if (!isPointHit(e.clientX, e.clientY, 16)) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 1.07 : 0.93;
      userScale = Math.min(Math.max(userScale * delta, 0.45), 2.0);
      applyScale(1.0);
      clampModelPosition();
      savePos();
    }, { passive: false });

    canvas.addEventListener('dblclick', (e) => {
      if (isUiControlTarget(e && e.target)) return;
      if (!visible || !model) return;
      if (!isPointHit(e.clientX, e.clientY, 16)) return;
      if (window.sparkleApp) window.sparkleApp.toggleChat();
    });
  }

  function updateEyeTrack(x, y) {
    if (!model || !visible) return;
    if (Math.abs(x - lastFocusX) + Math.abs(y - lastFocusY) < 2.5) return;
    lastFocusX = x;
    lastFocusY = y;
    try {
      model.focus(x, y);
    } catch (_) {}
  }

  function setMouth(openY, form = 0) {
    targetMouthValue = Math.min(Math.max(Number(openY) || 0, 0), 1);
    targetMouthFormValue = Math.min(Math.max(Number(form) || 0, -1), 1);
    if (targetMouthValue > 0.02) boostFps(800);
  }

  function setMouthOpen(v) {
    setMouth(v, targetMouthValue > 0.02 ? targetMouthFormValue : 0);
  }

  async function setVisible(show, moveToPos, animateWake = false) {
    visible = !!show;
    const canvas = document.getElementById('live2d-canvas');
    if (canvas) {
      canvas.style.display = 'block';
      canvas.style.visibility = visible ? 'visible' : 'hidden';
      canvas.style.opacity = visible ? '1' : '0';
    }

    if (visible && !model) {
      await ensureLoaded();
    }

    if (model) {
      if (visible && moveToPos && Number.isFinite(moveToPos.x) && Number.isFinite(moveToPos.y)) {
        model.x = moveToPos.x;
        model.y = moveToPos.y;
        clampModelPosition();
        savePos();
      }
      model.visible = visible;
      if (!visible) {
        // Pause WebGL rendering completely while hidden -> ~0% WebView2 GPU usage!
        if (app && app.ticker && app.ticker.started) {
          try { app.ticker.stop(); } catch (_) {}
        }
      } else {
        boostFps(1500);
        if (app && app.ticker && !app.ticker.started) {
          try { app.ticker.start(); } catch (_) {}
        }
        if (animateWake) {
          wakePopAnim = { start: performance.now(), dur: 320 };
          applyScale(0.72);
          model.alpha = 0.2;
        } else {
          wakePopAnim = null;
          applyScale(1.0);
          model.alpha = 1;
        }
      }
    }
  }

  function getCenter() {
    if (!model) return { x: (window.innerWidth || 1920) - 220, y: (window.innerHeight || 1080) - 220 };
    const r = getBoundsRect();
    if (r) {
      return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.62 };
    }
    return { x: model.x, y: model.y };
  }

  window.sparkleLive2D = {
    init,
    destroy,
    ensureLoaded,
    isLoaded: () => !!model,
    isVisible: () => visible && !!model,
    setVisible,
    setModel,
    getModelUrl: () => currentUrl || desiredUrl,
    isPointHit,
    getBoundsRect,
    getCenter,
    updateEyeTrack,
    setMouth,
    setMouthOpen,
    triggerExpression,
    triggerPose: triggerExpression,
    resetExpression: () => resetExpressionNow(false),
    isHoldExpression: () => holdExpression,
    setHoldExpression,
    playBounce,
    resetRotation,
    cancelSpin: resetRotation,
    isSpinning: () => !!(dragging && !dragCtrl && dragMoved),
    getSpinState: () => ({ spinning: !!(dragging && !dragCtrl && dragMoved), angle: spinAngle }),
    getPivotInfo,
    getExpressionNames,
    getMouthPoseNames: () => Object.keys(MOUTH_POSES),
    getCurrentPose: () => currentPose,
    getMouthPose: () => (mouthPose ? { key: mouthPose.key, open: mouthPose.open, form: mouthPose.form } : null),
    getDebugInfo: () => ({
      loaded: !!model,
      visible,
      url: currentUrl || desiredUrl,
      lastError,
      expressions: getExpressionNames(),
      mouthPoses: Object.keys(MOUTH_POSES),
      pose: currentPose,
      mouthPose: mouthPose ? { key: mouthPose.key, open: mouthPose.open, form: mouthPose.form } : null,
      motions: getMotionGroups(),
      hasCubism4: typeof window.Live2DCubismCore !== 'undefined',
      hasCubism2: typeof window.Live2D !== 'undefined',
      hasPixiLive2D: !!(window.PIXI && window.PIXI.live2d && window.PIXI.live2d.Live2DModel),
      bounds: getBoundsRect(),
      spin: { spinning: !!(dragging && !dragCtrl && dragMoved), angle: spinAngle },
      pivot: getPivotInfo(),
    }),
  };
})();

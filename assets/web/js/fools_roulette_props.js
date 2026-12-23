/* Sparkle — "Ly Rượu Của Kẻ Ngốc" v3: Reflux 3-Cup — 3D props controller
 * Owns the 3-slot bar mat Reflux_BarMat_3Slot.glb at
 * bar_mat_3slot_placement.threejs_world_pos [0,9.72,4.35] (optional toggle:
 * Roulette_Tray_3Slot.glb at round_tray_3slot_placement [0,9.62,4.55]) with
 * exactly 3 slots, pooled Mystery / Peach Orange / Fire Black glass clones,
 * floating ? / ABV label sprites, raycast hitboxes, hover lift +0.12 with
 * highlight ring, a foreground player glass, and the wrist-attached glass on
 * 右手首 (wrist_R) using threejs_glb_local_* from roulette_v3_config.json.
 * 5 GLBs are loaded ONCE and reused for the whole session (no per-round loads).
 *
 * Timelines (from roulette_v3_config.json animations — identical timestamps):
 *   cheers_toast: grab .47 (Mystery on wrist) → clink 1.00 → reveal+sip 1.93
 *                 (Orange/Black on wrist + player glass) → release 2.93 / 3.5s
 *   sip_savor   : grab .47 → reveal+sip 1.00 → savor 2.00 → release 2.77 / 3.2s
 * Preview-then-shuffle: reshuffle 3 glasses; ABV reroll: quick 3D shake.
 * Events: sparkle:fools-v2-{props-loaded,hover,pick,grab,clink,reveal,savor,
 *   release,timeline,discard-flash,shuffle,shake,base-changed}
 */
(function () {
  'use strict';
  if (window.__sparkleFoolsPropsInstalled) return;
  window.__sparkleFoolsPropsInstalled = true;

  var CFG = {
    assetBase: '/assets/mmd/Sparxie/roulette_v3/',
    configUrl: '/assets/mmd/Sparxie/roulette_v3/roulette_v3_config.json',
    glb: {
      mat: '/assets/mmd/Sparxie/roulette_v3/props/Reflux_BarMat_3Slot.glb',
      tray: '/assets/mmd/Sparxie/roulette_v3/props/Roulette_Tray_3Slot.glb',
      mystery: '/assets/mmd/Sparxie/roulette_v3/props/ShotGlass_Mystery.glb',
      fire: '/assets/mmd/Sparxie/roulette_v3/props/ShotGlass_Fire_Black.glb',
      peach: '/assets/mmd/Sparxie/roulette_v3/props/ShotGlass_Peach_Orange.glb',
      // v3.1 — Sữa Hanabi (Hanabi's Milk) props.
      hanabiGlass: '/assets/mmd/Sparxie/roulette_v3/props/ShotGlass_HanabiMilk.glb',
      milkStream: '/assets/mmd/Sparxie/roulette_v3/props/Milk_Stream.glb'
    },
    vmd: {
      cheers: '/assets/mmd/Sparxie/roulette_v3/vmd/reflux_cheers_toast.vmd',
      sip: '/assets/mmd/Sparxie/roulette_v3/vmd/reflux_sip_savor.vmd',
      ruleChange: '/assets/mmd/Sparxie/roulette_v3/vmd/reflux_rule_change.vmd',
      teaseLean: '/assets/mmd/Sparxie/roulette_v3/vmd/reflux_tease_lean.vmd',
      overdrunk: '/assets/mmd/Sparxie/roulette_v3/vmd/reflux_overdrunk_slump.vmd',
      tipsyIdle: '/assets/mmd/Sparxie/roulette_v3/vmd/reflux_tipsy_idle.vmd',
      hanabiMilk: '/assets/mmd/Sparxie/roulette_v3/vmd/hanabi_milk_serve.vmd'
    }
  };

  // Identical to roulette_v3_config.json — used only if the runtime fetch fails.
  // v3 config has NO recommended_scale and NO player_glass_placement, so the
  // props fall back to [1,1,1] and the derived foreground-glass placement.
  var FALLBACK = {
    matPos: [0.0, 9.72, 4.35],
    matScale: [1.0, 1.0, 1.0],
    surfaceY: 0.086,
    slotPositions: [
      [-0.94, 0.086, 0.12], [0.0, 0.086, -0.1], [0.94, 0.086, 0.12]
    ],
    tray: {
      pos: [0.0, 9.62, 4.55],
      scale: [1.0, 1.0, 1.0],
      surfaceY: 0.256,
      rotationStep: 2.094395,
      slotPositions: [
        [0.0, 0.256, 0.96], [0.8314, 0.256, -0.48], [-0.8314, 0.256, -0.48]
      ]
    },
    playerGlassPos: [-3.15, 9.5, 6.0],
    playerGlassScale: [1.18, 1.18, 1.18],
    hand: {
      parent_bone_jp: '右手首', parent_bone_en: 'wrist_R',
      pos: [-0.0878, -0.7148, -0.3347],
      quat: [0.27458, -0.71877, -0.59472, 0.23299],
      scale: [1.0, 1.0, 1.0]
    },
    anim: {
      cheers: { frames: 105, duration: 3.5, grab: 0.47, clink: 1.0, sip: 1.93, release: 2.93 },
      sip: { frames: 96, duration: 3.2, grab: 0.47, sip: 1.0, savor: 2.0, release: 2.77 },
      rule: { frames: 90, duration: 3.0, point: 0.87 },
      tease: { frames: 90, duration: 3.0, lean: 0.67 },
      overdrunk: { frames: 120, duration: 4.0, brace: 0.53, slump: 2.2 },
      tipsy: { frames: 120, duration: 4.0, loop: true, seamless: true }
    },
    // v3.1 — Sữa Hanabi (Hanabi's Milk): hanabi_milk_serve.vmd (4.5s / 135f).
    // Glass on 右手首 (wrist_R) with a liquid child node driven from empty →
    // full; milk stream attached to 左胸 (breast_L) while she cups/squeezes.
    hanabi: {
      duration: 4.5,
      frames: 135,
      glassShow: 0.53,
      pourStart: 1.07,
      pourEnd: 2.67,
      offerStart: 3.27,
      offerPeak: 3.93,
      release: 4.05,
      liquidNode: 'Liquid_HanabiMilk',
      liquidEmpty: 0.001,
      liquidFull: 1.0,
      glass: {
        parent_bone_jp: '右手首', parent_bone_en: 'wrist_R',
        pos: [-0.0878, -0.7148, -0.3347],
        quat: [0.27458, -0.71877, -0.59472, 0.23299],
        scale: [1.0, 1.0, 1.0]
      },
      stream: {
        parent_bone_jp: '左胸', parent_bone_en: 'breast_L',
        pos: [-0.08, -0.10, 0.96],
        quat: [0, 0, 0, 1],
        scale: [1.0, 1.0, 1.0]
      }
    }
  };

  var GLASS_TYPES = ['mystery', 'fire', 'peach'];
  var SLOT_COUNT = 3;
  var HOVER_LIFT = 0.12;
  var PICK_TWEEN_SEC = 0.45;
  var GLASS_COLOR = { peach: '#FF7A0F', fire: '#0B080E', mystery: '#D8D4E6' };

  var THREE = null;
  var cfg = null, cfgRaw = null, configSource = 'fallback';
  var loadPromise = null, loaded = false, loadedOnce = false, loadError = '';
  var sources = { mat: null, tray: null, mystery: null, fire: null, peach: null, hanabiGlass: null, milkStream: null };
  var barRoot = null, matModel = null, slotsGroup = null;
  // v3.1 — Sữa Hanabi props (glass on 右手首 + liquid child, stream on 左胸).
  var hanabiGlassRoot = null, hanabiLiquidNode = null, hanabiStreamRoot = null;
  var hanabi = null; // active Hanabi timeline state (null when idle/cleared)
  var hanabiHold = false; // QA-only: freeze the Hanabi clock
  var matGroup = null, trayGroup = null, trayModel = null;
  var activeBaseMode = 'mat'; // 'mat' (Reflux_BarMat_3Slot) | 'tray' (Roulette_Tray_3Slot)
  var slotMounts = [];
  var handRoot = null, handModels = { mystery: null, fire: null, peach: null };
  var playerRoot = null, playerModels = { mystery: null, fire: null, peach: null }, playerLabel = null;
  var sparkSprite = null, sparkState = null;
  var timelineHold = false; // QA-only: freeze the timeline clock for stable screenshots
  var active = false, hookAttached = false, lastHiddenReason = '';
  var timeline = null, pickTween = null;
  var shuffleAnim = null, pendingShuffleView = null;
  var debugShuffleHold = false; // QA-only: freeze the preview-shuffle clock mid-flight
  var shakeAnim = null, pendingShakeView = null;
  var debugShakeHold = false; // QA-only: freeze the ABV-reroll shake clock mid-flight
  var handAttached = false, handAttachedBone = null, handBoneName = '', handType = '';
  var lastHandAttachInfo = null, lastHoveredSlot = -1, hoverSerial = 0;
  var lastClink = null, lastReveal = null, lastPick = null;
  var poolStats = { barRoots: 0, glassSources: 0, slotGlassClones: 0, handGlassClones: 0, playerGlassClones: 0, labelSprites: 0, hitboxes: 0 };
  var frameCount = 0;

  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
  function easeOutCubic(u) { u = clamp01(u); return 1 - Math.pow(1 - u, 3); }
  function easeInOutCubic(u) { u = clamp01(u); return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2; }
  function nowMs() { return performance.now(); }
  function toNum(v, fb) { var n = Number(v); return isFinite(n) ? n : fb; }
  function toArr3(v, fb) {
    if (!Array.isArray(v) || v.length !== 3) return fb.slice();
    var o = []; for (var i = 0; i < 3; i++) { var n = Number(v[i]); if (!isFinite(n)) return fb.slice(); o.push(n); } return o;
  }
  function toArr4(v, fb) {
    if (!Array.isArray(v) || v.length !== 4) return fb.slice();
    var o = []; for (var i = 0; i < 4; i++) { var n = Number(v[i]); if (!isFinite(n)) return fb.slice(); o.push(n); } return o;
  }
  function emit(name, detail) {
    try { window.dispatchEvent(new CustomEvent(name, { detail: detail || {} })); } catch (_) {}
  }

  function parseSlots3(list, fbSlots) {
    var out = fbSlots.map(function (p) { return p.slice(); });
    if (!Array.isArray(list) || list.length !== SLOT_COUNT) return out;
    var tmp = [], ok = true;
    for (var i = 0; i < SLOT_COUNT; i++) {
      var rec = list[i] || {};
      var idx = rec.slot != null ? Math.floor(Number(rec.slot)) : i;
      if (!(idx >= 0 && idx < SLOT_COUNT) || !Array.isArray(rec.local_pos) || rec.local_pos.length !== 3) { ok = false; break; }
      tmp[idx] = toArr3(rec.local_pos, fbSlots[idx]);
    }
    if (ok && tmp.length === SLOT_COUNT) return tmp;
    return out;
  }

  function normalizeConfig(raw) {
    var fb = FALLBACK;
    var propsRaw = (raw && raw.props) || {};
    var bp = (raw && raw.bar_mat_3slot_placement) || (raw && raw.bar_mat_placement) || {};
    var tp = (raw && raw.round_tray_3slot_placement) || {};
    var handRaw = (raw && raw.hand_glass_attachment) || {};
    var anims = (raw && raw.animations) || {};
    var cRaw = anims['reflux_cheers_toast.vmd'] || {};
    var sRaw = anims['reflux_sip_savor.vmd'] || {};
    var rRaw = anims['reflux_rule_change.vmd'] || {};
    var tRaw = anims['reflux_tease_lean.vmd'] || {};
    var oRaw = anims['reflux_overdrunk_slump.vmd'] || {};
    var iRaw = anims['reflux_tipsy_idle.vmd'] || {};
    var bpProps = propsRaw.bar_mat_3slot || {};
    var tpProps = propsRaw.round_tray_3slot || {};

    var matSlots = parseSlots3(bp.slot_positions_threejs, fb.slotPositions);
    var traySlots = parseSlots3(tp.slot_positions_threejs, fb.tray.slotPositions);
    var matScale = toArr3(bp.recommended_scale, fb.matScale);
    var trayScale = toArr3(tp.recommended_scale, fb.tray.scale);
    return {
      matPos: toArr3(bp.threejs_world_pos, fb.matPos),
      matScale: matScale,
      surfaceY: toNum(bp.surface_y_local != null ? bp.surface_y_local : bpProps.surface_y_local, fb.surfaceY),
      slotPositions: matSlots,
      matSlots: matSlots,
      tray: {
        pos: toArr3(tp.threejs_world_pos, fb.tray.pos),
        scale: trayScale,
        surfaceY: toNum(tp.surface_y_local != null ? tp.surface_y_local : tpProps.surface_y_local, fb.tray.surfaceY),
        rotationStep: toNum(tp.rotation_step_rad != null ? tp.rotation_step_rad : tpProps.rotation_step_rad, fb.tray.rotationStep),
        slotPositions: traySlots,
        slots: traySlots
      },
      cupCountPerRound: toNum(raw && raw.cup_count_per_round, SLOT_COUNT),
      glassHex: {
        peach: String((propsRaw.glass_peach && propsRaw.glass_peach.hex) || '#FF7A0F'),
        fire: String((propsRaw.glass_fire && propsRaw.glass_fire.hex) || '#0B080E'),
        mystery: '#D8D4E6'
      },
      // v3 config has no player_glass_placement / recommended_scale for hand.
      playerGlassPos: toArr3(raw && raw.player_glass_placement && raw.player_glass_placement.threejs_world_pos, fb.playerGlassPos),
      playerGlassScale: toArr3(raw && raw.player_glass_placement && raw.player_glass_placement.recommended_scale, fb.playerGlassScale),
      hand: {
        parent_bone_jp: String(handRaw.parent_bone_jp || fb.hand.parent_bone_jp),
        parent_bone_en: String(handRaw.parent_bone_en || fb.hand.parent_bone_en),
        pos: toArr3(handRaw.threejs_glb_local_pos, fb.hand.pos),
        quat: toArr4(handRaw.threejs_glb_local_quat, fb.hand.quat),
        scale: toArr3(handRaw.recommended_scale, fb.hand.scale)
      },
      anim: {
        cheers: {
          frames: toNum(cRaw.frames, fb.anim.cheers.frames), duration: toNum(cRaw.duration_s, fb.anim.cheers.duration),
          grab: toNum(cRaw.grab_s, fb.anim.cheers.grab), clink: toNum(cRaw.clink_s, fb.anim.cheers.clink),
          sip: toNum(cRaw.sip_s, fb.anim.cheers.sip), release: toNum(cRaw.release_s, fb.anim.cheers.release)
        },
        sip: {
          frames: toNum(sRaw.frames, fb.anim.sip.frames), duration: toNum(sRaw.duration_s, fb.anim.sip.duration),
          grab: toNum(sRaw.grab_s, fb.anim.sip.grab), sip: toNum(sRaw.sip_s, fb.anim.sip.sip),
          savor: toNum(sRaw.savor_wide_s, fb.anim.sip.savor), release: toNum(sRaw.release_s, fb.anim.sip.release)
        },
        rule: { frames: toNum(rRaw.frames, fb.anim.rule.frames), duration: toNum(rRaw.duration_s, fb.anim.rule.duration), point: toNum(rRaw.point_peak_s, fb.anim.rule.point) },
        tease: { frames: toNum(tRaw.frames, fb.anim.tease.frames), duration: toNum(tRaw.duration_s, fb.anim.tease.duration), lean: toNum(tRaw.lean_peak_s, fb.anim.tease.lean) },
        overdrunk: {
          frames: toNum(oRaw.frames, fb.anim.overdrunk.frames), duration: toNum(oRaw.duration_s, fb.anim.overdrunk.duration),
          brace: toNum(oRaw.brace_s, fb.anim.overdrunk.brace), slump: toNum(oRaw.slump_s, fb.anim.overdrunk.slump)
        },
        tipsy: { frames: toNum(iRaw.frames, fb.anim.tipsy.frames), duration: toNum(iRaw.duration_s, fb.anim.tipsy.duration), loop: iRaw.loop !== false, seamless: iRaw.seamless_loop !== false }
      },
      // v3.1 — Sữa Hanabi (static timings from hanabi_milk_config.json).
      hanabi: clone(fb.hanabi)
    };
  }

  function normalizeGlassType(type) {
    var t = String(type == null ? '' : type).trim().toLowerCase();
    if (t === 'fire' || t === 'fire_black' || t === 'live' || t === 'black' || t === 'shotglass_fire_black') return 'fire';
    if (t === 'peach' || t === 'peach_orange' || t === 'blank' || t === 'orange' || t === 'shotglass_peach_orange') return 'peach';
    if (t === 'mystery' || t === 'hidden' || t === '?') return 'mystery';
    return 'hidden';
  }

  function currentMeshSafe() {
    var api = window.sparkleMMD; if (!api) return null;
    try {
      if (typeof api.isLoaded === 'function' && !api.isLoaded()) return null;
      var model = typeof api.getCurrentModel === 'function' ? api.getCurrentModel() : null;
      return (model && model.mesh) || null;
    } catch (_) { return null; }
  }
  function currentSceneSafe() {
    var api = window.sparkleMMD; if (!api) return null;
    try { var sc = typeof api.getScene === 'function' ? api.getScene() : null; return sc && sc.isScene ? sc : null; } catch (_) { return null; }
  }
  function currentCameraSafe() {
    var api = window.sparkleMMD; if (!api) return null;
    try { var c = typeof api.getCamera === 'function' ? api.getCamera() : null; return c && c.isCamera ? c : null; } catch (_) { return null; }
  }
  function getHandBone() {
    var mesh = currentMeshSafe(), skel = mesh && mesh.skeleton, bones = skel && skel.bones;
    if (!bones || !bones.length) return null;
    var att = (cfg && cfg.hand) || FALLBACK.hand;
    var names = [att.parent_bone_jp, att.parent_bone_en, FALLBACK.hand.parent_bone_jp, FALLBACK.hand.parent_bone_en];
    var i, n, name, b;
    for (n = 0; n < names.length; n++) {
      name = names[n]; if (!name) continue;
      for (i = 0; i < bones.length; i++) { b = bones[i]; if (b && (b.name === name || (b.userData && b.userData.name === name))) return b; }
    }
    for (n = 0; n < names.length; n++) {
      name = names[n]; if (!name) continue;
      for (i = 0; i < bones.length; i++) { b = bones[i]; if (b && typeof b.name === 'string' && b.name.indexOf(name) !== -1) return b; }
    }
    return null;
  }
  function getBoneByName(names) {
    var mesh = currentMeshSafe(), skel = mesh && mesh.skeleton, bones = skel && skel.bones;
    if (!bones || !bones.length || !names || !names.length) return null;
    var i, n, name, b;
    for (n = 0; n < names.length; n++) {
      name = names[n]; if (!name) continue;
      for (i = 0; i < bones.length; i++) { b = bones[i]; if (b && (b.name === name || (b.userData && b.userData.name === name))) return b; }
    }
    return null;
  }
  function isBoneInCurrentModel(bone) {
    if (!bone) return false;
    var mesh = currentMeshSafe(), bones = mesh && mesh.skeleton && mesh.skeleton.bones;
    if (!bones) return false;
    for (var i = 0; i < bones.length; i++) if (bones[i] === bone) return true;
    return false;
  }

  // ─────────────────────────── Asset loading (once per session) ───────────────────────────

  function loadOneGlb(loader, url) {
    return new Promise(function (resolve, reject) {
      loader.load(url, resolve, undefined, function (e) { reject(new Error('glb_load_failed:' + url + ':' + (e && e.message ? e.message : e))); });
    });
  }

  function cloneGlassSource(src) {
    var c = src.clone(true);
    c.traverse(function (o) {
      if (o && o.isMesh) { o.frustumCulled = false; o.castShadow = false; o.receiveShadow = false; o.userData.sparkleFoolsGlass = true; }
    });
    return c;
  }

  function ensureLoaded() {
    if (loadedOnce && loadPromise) return loadPromise;
    loadPromise = (async function () {
      var rawCfg = null;
      try {
        var resp = await fetch(CFG.configUrl, { cache: 'no-cache' });
        if (resp && resp.ok) rawCfg = await resp.json();
      } catch (_) { rawCfg = null; }
      cfgRaw = rawCfg;
      configSource = rawCfg ? 'json' : 'fallback';
      cfg = normalizeConfig(rawCfg);

      var three = window.THREE || null;
      if (!three) three = await import('three');
      if (!window.THREE) window.THREE = three;
      THREE = three;
      var gltfMod = await import('three/addons/loaders/GLTFLoader.js');
      var Loader = gltfMod.GLTFLoader || (gltfMod.default && gltfMod.default.GLTFLoader);
      if (!Loader) throw new Error('gltf_loader_unavailable');
      var loader = new Loader();

      var res = await Promise.all([
        loadOneGlb(loader, CFG.glb.mat),
        loadOneGlb(loader, CFG.glb.tray),
        loadOneGlb(loader, CFG.glb.mystery),
        loadOneGlb(loader, CFG.glb.fire),
        loadOneGlb(loader, CFG.glb.peach),
        loadOneGlb(loader, CFG.glb.hanabiGlass),
        loadOneGlb(loader, CFG.glb.milkStream)
      ]);
      sources.mat = (res[0] && res[0].scene) || null;
      sources.tray = (res[1] && res[1].scene) || null;
      sources.mystery = (res[2] && res[2].scene) || null;
      sources.fire = (res[3] && res[3].scene) || null;
      sources.peach = (res[4] && res[4].scene) || null;
      sources.hanabiGlass = (res[5] && res[5].scene) || null;
      sources.milkStream = (res[6] && res[6].scene) || null;
      if (!sources.mat || !sources.tray || !sources.mystery || !sources.fire || !sources.peach) throw new Error('glb_empty_scene');
      // Hanabi props are optional at boot (never break the base 3-cup mat if missing).
      if (!sources.hanabiGlass) { try { window.__sparxieWarn && window.__sparxieWarn('hanabi_glass_glb_missing'); } catch (_) {} }
      if (!sources.milkStream) { try { window.__sparxieWarn && window.__sparxieWarn('hanabi_stream_glb_missing'); } catch (_) {} }

      sources.mat.traverse(function (o) { if (o && o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
      sources.tray.traverse(function (o) { if (o && o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
      buildPool();
      buildHanabiProps();
      loaded = true; loadedOnce = true; loadError = '';
      emit('sparkle:fools-v2-props-loaded', {
        configSource: configSource, poolStats: clone(poolStats), cfg: clone(cfg),
        glbLoads: 7, assetBase: CFG.assetBase, slotCount: SLOT_COUNT,
        hanabi: { glassLoaded: !!sources.hanabiGlass, streamLoaded: !!sources.milkStream }
      });
      return true;
    })();
    loadPromise.catch(function (err) {
      loadError = String(err && err.message ? err.message : err);
      loadPromise = null; loadedOnce = false;
    });
    return loadPromise;
  }

  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }

  function makeLabelSprite(text, opts) {
    opts = opts || {};
    var canvas = document.createElement('canvas');
    canvas.width = 384; canvas.height = 128;
    var c = canvas.getContext('2d');
    var tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace || tex.colorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    var mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
    var sprite = new THREE.Sprite(mat);
    sprite.scale.set(1.18, 0.393, 1);
    sprite.renderOrder = 999;
    sprite.userData.sparkleFoolsLabel = true;
    var label = { sprite: sprite, canvas: canvas, ctx: c, texture: tex, material: mat, text: '', sub: '', tone: '', hidden: null };
    drawLabel(label, text, opts);
    poolStats.labelSprites++;
    return label;
  }

  function drawLabel(label, text, opts) {
    opts = opts || {};
    var textStr = String(text == null ? '' : text);
    var sub = String(opts.sub == null ? '' : opts.sub);
    var tone = String(opts.tone || 'hidden');
    if (label.text === textStr && label.sub === sub && label.tone === tone) return;
    label.text = textStr; label.sub = sub; label.tone = tone;
    var c = label.ctx, W = label.canvas.width, H = label.canvas.height;
    c.clearRect(0, 0, W, H);
    var isQ = tone === 'hidden';
    var bg = isQ ? 'rgba(22,18,34,0.88)' : (tone === 'peach' ? 'rgba(52,24,4,0.92)' : 'rgba(8,6,12,0.94)');
    var border = isQ ? '#B9AEE0' : (tone === 'peach' ? '#FF9A3D' : '#FF5E6E');
    var fg = isQ ? '#EDE7FF' : (tone === 'peach' ? '#FFB35C' : '#FF8A96');
    // Hidden "?" pills are kept narrow so the three labels on the 3-slot mat
    // never overlap each other. Revealed pills are wider
    // (name + ABV on two lines) and only show when a glass is truly revealed.
    var x0 = isQ ? 88 : 54, y0 = isQ ? 12 : 10, w = isQ ? 208 : 276, h = isQ ? 104 : 108, r = isQ ? 44 : 34;
    c.beginPath();
    c.moveTo(x0 + r, y0); c.lineTo(x0 + w - r, y0); c.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + r);
    c.lineTo(x0 + w, y0 + h - r); c.quadraticCurveTo(x0 + w, y0 + h, x0 + w - r, y0 + h);
    c.lineTo(x0 + r, y0 + h); c.quadraticCurveTo(x0, y0 + h, x0, y0 + h - r);
    c.lineTo(x0, y0 + r); c.quadraticCurveTo(x0, y0, x0 + r, y0); c.closePath();
    c.fillStyle = bg; c.fill();
    c.lineWidth = 6; c.strokeStyle = border; c.stroke();
    if (isQ) {
      c.fillStyle = fg; c.font = '900 92px "Segoe UI", Arial, sans-serif';
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('?', W / 2, H / 2 + 4);
    } else {
      c.fillStyle = fg; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = '800 44px "Segoe UI", Arial, sans-serif';
      c.fillText(textStr, W / 2, sub ? H / 2 - 16 : H / 2 + 2, w - 24);
      if (sub) { c.font = '800 36px "Segoe UI", Arial, sans-serif'; c.fillStyle = '#FFFFFF'; c.fillText(sub, W / 2, H / 2 + 30, w - 24); }
    }
    label.texture.needsUpdate = true;
  }

  function buildPool() {
    if (barRoot) return;
    barRoot = new THREE.Group();
    barRoot.name = 'FoolsV2_Root';
    barRoot.visible = false;

    // v3 3-slot bar mat at bar_mat_3slot_placement.threejs_world_pos [0,9.72,4.35].
    matGroup = new THREE.Group();
    matGroup.name = 'FoolsV3_RefluxBarMat3Slot';
    matGroup.position.fromArray(cfg.matPos);
    matGroup.scale.fromArray(cfg.matScale);
    matModel = sources.mat.clone(true);
    matModel.name = 'Reflux_BarMat_3Slot';
    matGroup.add(matModel);
    barRoot.add(matGroup);

    // Optional obsidian 3-slot roulette tray at round_tray_3slot_placement [0,9.62,4.55].
    trayGroup = new THREE.Group();
    trayGroup.name = 'FoolsV3_RouletteTray3Slot';
    trayGroup.position.fromArray(cfg.tray.pos);
    trayGroup.scale.fromArray(cfg.tray.scale);
    trayModel = sources.tray.clone(true);
    trayModel.name = 'Roulette_Tray_3Slot';
    trayGroup.add(trayModel);
    trayGroup.visible = false;
    barRoot.add(trayGroup);
    poolStats.barRoots++;

    activeBaseMode = 'mat';
    slotsGroup = new THREE.Group();
    slotsGroup.name = 'FoolsV3_Slots';
    matGroup.add(slotsGroup);
    slotMounts = [];
    for (var i = 0; i < SLOT_COUNT; i++) {
      var local = cfg.slotPositions[i];
      var root = new THREE.Group();
      root.name = 'FoolsV2_Slot_' + i;
      root.position.set(local[0], local[1], local[2]);
      root.userData.slot = i;

      var glassGroup = new THREE.Group();
      glassGroup.name = 'FoolsV2_SlotGlass_' + i;
      var models = {};
      var held = [];
      for (var t = 0; t < GLASS_TYPES.length; t++) {
        var type = GLASS_TYPES[t];
        var m = cloneGlassSource(sources[type]);
        m.name = 'Glass_' + type + '_slot' + i;
        m.visible = (type === 'mystery');
        glassGroup.add(m);
        models[type] = m;
        held.push(m);
        poolStats.slotGlassClones++;
      }
      root.add(glassGroup);

      // Highlight / target ring sitting on the felt under the glass.
      var ringMat = new THREE.MeshBasicMaterial({ color: 0xFFD76A, transparent: true, opacity: 0.92, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      var ring = new THREE.Mesh(new THREE.RingGeometry(0.44, 0.54, 44), ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.012;
      ring.visible = false;
      ring.renderOrder = 5;
      root.add(ring);

      // Invisible, slightly generous raycast hitbox around the glass.
      var hbMat = new THREE.MeshBasicMaterial({ visible: false });
      var hitbox = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 1.22, 12), hbMat);
      hitbox.position.y = 0.56;
      hitbox.name = 'FoolsV2_Hitbox_' + i;
      hitbox.userData.slot = i;
      hitbox.userData.isFoolsGlassHitbox = true;
      root.add(hitbox);
      poolStats.hitboxes++;

      var label = makeLabelSprite('?', { tone: 'hidden' });
      label.sprite.position.set(0, 1.62, 0);
      root.add(label.sprite);

      slotsGroup.add(root);
      slotMounts.push({
        slot: i, root: root, glassGroup: glassGroup, models: models, held: held, hitbox: hitbox,
        ring: ring, label: label,
        localPos: local.slice(), baseY: local[1] + 0, lift: 0, liftTarget: 0,
        currentType: 'mystery', hasGlass: true, revealed: false, targetable: false, selected: false, preview: false,
        glass: '', abv: 0, effectiveAbv: 0, hidden: false, pickHidden: false, rootVisible: true
      });
    }

    // Hand-attached glass (hidden until a timeline grabs it).
    handRoot = new THREE.Group();
    handRoot.name = 'FoolsV2_HandGlass';
    handRoot.visible = false;
    handModels = {};
    for (var h = 0; h < GLASS_TYPES.length; h++) {
      var ht = GLASS_TYPES[h];
      var hm = cloneGlassSource(sources[ht]);
      hm.name = 'HandGlass_' + ht;
      hm.visible = (ht === 'mystery');
      handModels[ht] = hm;
      handRoot.add(hm);
      poolStats.handGlassClones++;
    }
    handRoot.scale.fromArray(cfg.hand.scale);

    // Foreground player glass (the one the player picks up for Pick & Cheers).
    playerRoot = new THREE.Group();
    playerRoot.name = 'FoolsV2_PlayerGlass';
    playerRoot.visible = false;
    playerRoot.position.fromArray(cfg.playerGlassPos);
    playerRoot.scale.fromArray(cfg.playerGlassScale);
    playerModels = {};
    for (var p = 0; p < GLASS_TYPES.length; p++) {
      var pt = GLASS_TYPES[p];
      var pm = cloneGlassSource(sources[pt]);
      pm.name = 'PlayerGlass_' + pt;
      pm.visible = (pt === 'mystery');
      playerModels[pt] = pm;
      playerRoot.add(pm);
      poolStats.playerGlassClones++;
    }
    playerLabel = makeLabelSprite('?', { tone: 'hidden' });
    playerLabel.sprite.position.set(0, 1.7, 0);
    playerLabel.sprite.scale.set(1.0, 0.333, 1);
    playerRoot.add(playerLabel.sprite);
    barRoot.add(playerRoot);

    // Clink spark sprite.
    var sparkMat = new THREE.SpriteMaterial({ map: makeSparkTexture(), transparent: true, depthTest: false, depthWrite: false, toneMapped: false, opacity: 0 });
    sparkSprite = new THREE.Sprite(sparkMat);
    sparkSprite.scale.set(1.4, 1.4, 1);
    sparkSprite.visible = false;
    sparkSprite.renderOrder = 1000;
    barRoot.add(sparkSprite);
  }

  function makeSparkTexture() {
    var cv = document.createElement('canvas'); cv.width = 128; cv.height = 128;
    var c = cv.getContext('2d');
    var g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,236,170,0.95)');
    g.addColorStop(0.55, 'rgba(255,170,70,0.5)');
    g.addColorStop(1, 'rgba(255,140,40,0)');
    c.fillStyle = g; c.fillRect(0, 0, 128, 128);
    c.strokeStyle = 'rgba(255,250,220,0.95)'; c.lineWidth = 4; c.lineCap = 'round';
    for (var i = 0; i < 8; i++) {
      var a = (Math.PI * 2 * i) / 8, r1 = 30, r2 = i % 2 ? 52 : 60;
      c.beginPath(); c.moveTo(64 + Math.cos(a) * r1, 64 + Math.sin(a) * r1);
      c.lineTo(64 + Math.cos(a) * r2, 64 + Math.sin(a) * r2); c.stroke();
    }
    var tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace || tex.colorSpace;
    return tex;
  }

  // ─────────────────────────── Base mode (bar mat ⇄ optional tray) ───────────────────────────

  function getBaseSlots(mode) {
    return mode === 'tray' ? cfg.tray.slotPositions : cfg.slotPositions;
  }
  function getBaseSurfaceY(mode) {
    return mode === 'tray' ? cfg.tray.surfaceY : cfg.surfaceY;
  }

  // Switch between the recommended 3-slot bar mat and the optional obsidian
  // 3-slot roulette tray (swaps base model + slot placement together).
  function applyBaseMode(mode) {
    if (!THREE || !slotsGroup) return activeBaseMode;
    var want = (mode === 'tray') ? 'tray' : 'mat';
    var old = activeBaseMode;
    activeBaseMode = want;
    if (shuffleAnim) finishShuffle(true);
    if (shakeAnim) finishShake(true);
    var parentGroup = want === 'tray' ? trayGroup : matGroup;
    if (matGroup) matGroup.visible = want !== 'tray';
    if (trayGroup) trayGroup.visible = want === 'tray';
    if (parentGroup && slotsGroup.parent !== parentGroup) {
      try { if (slotsGroup.parent) slotsGroup.parent.remove(slotsGroup); } catch (_) {}
      parentGroup.add(slotsGroup);
    }
    var slots = getBaseSlots(want);
    for (var i = 0; i < slotMounts.length; i++) {
      var m = slotMounts[i];
      var local = slots[i] || [0, 0, 0];
      m.localPos = [local[0], local[1], local[2]];
      m.baseY = local[1];
      m.root.position.set(local[0], local[1], local[2]);
      m.root.scale.set(1, 1, 1);
      m.root.rotation.y = 0;
      m.glassGroup.position.y = m.lift;
    }
    if (old !== want) {
      lastHoveredSlot = -1;
      applyRingStyles();
      emit('sparkle:fools-v2-base-changed', {
        base: want, trayEnabled: want === 'tray',
        pos: (want === 'tray' ? cfg.tray.pos : cfg.matPos).slice(),
        slots: slots.map(function (p) { return p.slice(); }),
        surfaceY: getBaseSurfaceY(want)
      });
    }
    if (lastView && lastView.length) syncSlots(lastView);
    return activeBaseMode;
  }
  function setBaseMode(mode) { return applyBaseMode(mode); }
  function setTrayEnabled(on) { return applyBaseMode(on ? 'tray' : 'mat'); }
  function getBaseMode() { return activeBaseMode; }

  // ─────────────────────────── Scene activation ───────────────────────────

  function ensureRootInScene() {
    if (!barRoot || !THREE) return false;
    var scene = currentSceneSafe();
    if (!scene) return false;
    if (barRoot.parent !== scene) {
      try { if (barRoot.parent) barRoot.parent.remove(barRoot); } catch (_) {}
      scene.add(barRoot);
    }
    return true;
  }

  function attachHook() {
    if (hookAttached) return;
    var api = window.sparkleMMD;
    if (api && typeof api.addFrameHook === 'function') {
      try { hookAttached = !!api.addFrameHook(updateFrame); } catch (_) { hookAttached = false; }
    }
    if (!hookAttached) {
      hookAttached = true;
      var loop = function (ts) {
        if (!hookAttached) return;
        try { updateFrame(ts); } catch (_) {}
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }
  }

  function detachHook() {
    if (!hookAttached) return;
    hookAttached = false;
    var api = window.sparkleMMD;
    if (api && typeof api.removeFrameHook === 'function') { try { api.removeFrameHook(updateFrame); } catch (_) {} }
  }

  function activate() {
    return ensureLoaded().then(function () {
      active = true;
      ensureRootInScene();
      applyBaseMode(activeBaseMode);
      if (barRoot) barRoot.visible = true;
      bindPointer();
      attachHook();
      syncSlots(lastView || []);
      return true;
    }, function (err) {
      loadError = String(err && err.message ? err.message : err);
      return false;
    });
  }

  function deactivate(reason) {
    active = false;
    lastHiddenReason = reason || 'deactivate';
    if (shuffleAnim) finishShuffle(true);
    pendingShuffleView = null;
    if (shakeAnim) finishShake(true);
    pendingShakeView = null;
    clearTimeline();
    clearHanabiTimeline();
    detachHand();
    unbindPointer();
    if (playerRoot) playerRoot.visible = false;
    clearPickTween();
    if (sparkSprite) { sparkSprite.visible = false; sparkState = null; }
    if (barRoot) {
      barRoot.visible = false;
      try { if (barRoot.parent) barRoot.parent.remove(barRoot); } catch (_) {}
    }
    hideAllSlots();
    lastView = [];
    detachHook();
    interactiveWanted = false; targetingWanted = null; interactive = false; targeting = null;
    setHoverSlot(-1, true);
    hoverSerial++;
    emit('sparkle:fools-v2-props-hidden', { reason: lastHiddenReason });
    return true;
  }

  // ─────────────────────────── Slot / label rendering ───────────────────────────

  var lastView = [];

  function viewTypeFor(entry) {
    if (!entry || entry.present === false) return 'hidden';
    if (entry.consumed || entry.discarded) return 'hidden';
    if (entry.revealed && entry.glass) return normalizeGlassType(entry.glass);
    if (entry.type) { var tt = normalizeGlassType(entry.type); if (tt !== 'hidden') return tt; }
    return 'mystery';
  }

  // view entry: { slot, present, revealed, glass:'fire'|'peach', abv, label, sub, tone, selected, preview }
  function applySlotView(view) {
    if (!slotMounts.length) return;
    var byslot = {};
    for (var v = 0; v < view.length; v++) { var e = view[v]; if (e && e.slot != null) byslot[Math.floor(Number(e.slot))] = e; }
    for (var i = 0; i < slotMounts.length; i++) {
      var m = slotMounts[i];
      var entry = byslot[i] || null;
      var type = viewTypeFor(entry);
      m.present = type !== 'hidden';
      m.rootVisible = m.present;
      m.root.visible = m.present;
      m.preview = !!(entry && entry.preview) && m.present;
      if (!m.present) { m.hasGlass = false; m.targetable = false; m.revealed = false; m.glass = ''; continue; }
      m.hasGlass = true;
      if (m.currentType !== type) {
        m.currentType = type;
        for (var t = 0; t < GLASS_TYPES.length; t++) m.models[GLASS_TYPES[t]].visible = (GLASS_TYPES[t] === type);
      }
      m.revealed = type !== 'mystery';
      m.glass = (entry && entry.glass) || (type === 'fire' ? 'fire' : (type === 'peach' ? 'peach' : ''));
      m.abv = entry && entry.abv != null ? Number(entry.abv) : 0;
      m.selected = !!(entry && entry.selected);
      m.pickHidden = !!(entry && entry.pickHidden);
      // Label: NEVER leak true color/ABV while the Mystery model is showing.
      if (type === 'mystery') {
        drawLabel(m.label, '?', { sub: '', tone: 'hidden' });
      } else {
        var nm = (entry && entry.label) || (type === 'fire' ? 'Hỏa Tinh' : 'Trà Đào');
        var abvTxt = (entry && entry.sub != null) ? String(entry.sub) : ('ABV ' + m.abv);
        drawLabel(m.label, nm, { sub: abvTxt, tone: type === 'peach' ? 'peach' : 'fire' });
      }
    }
    applyRingStyles();
  }

  // While the preview-shuffle animation is flying glasses between slots, the
  // game's syncs are deferred and applied once the glasses have landed.
  function syncSlots(view) {
    lastView = Array.isArray(view) ? view : [];
    if (shuffleAnim) { pendingShuffleView = lastView; return; }
    if (shakeAnim) { pendingShakeView = lastView; return; }
    applySlotView(lastView);
  }

  // Full reset to the resting hidden state (used on close / teardown).
  function hideAllSlots() {
    for (var i = 0; i < slotMounts.length; i++) {
      var m = slotMounts[i];
      m.present = false; m.hasGlass = false; m.rootVisible = false; m.root.visible = false;
      m.lift = 0; m.liftTarget = 0; m.glassGroup.position.y = 0; m.hovered = false;
      m.selected = false; m.targetable = false; m.preview = false;
      try {
        m.root.position.set(m.localPos[0], m.localPos[1], m.localPos[2]);
        m.root.scale.set(1, 1, 1); m.root.rotation.y = 0;
      } catch (_) {}
      m.ring.visible = false;
    }
    if (playerRoot) playerRoot.visible = false;
  }

  function applyRingStyles() {
    var tNow = nowMs() * 0.004;
    for (var i = 0; i < slotMounts.length; i++) {
      var m = slotMounts[i];
      if (!m.present || shuffleAnim || shakeAnim) { m.ring.visible = false; continue; }
      if (m.preview) {
        // Read-only preview before the shuffle: warm amber glow under every glass.
        m.ring.visible = true; m.ring.material.color.setHex(0xFFD76A);
        m.ring.material.opacity = 0.42 + 0.26 * (0.5 + 0.5 * Math.sin(tNow * 1.6 + i * 0.7));
      } else if (m.selected) {
        // A chosen card target keeps its pink ring even while the pointer hovers it.
        m.ring.visible = true; m.ring.material.color.setHex(0xFF5CA8); m.ring.material.opacity = 0.95;
      } else if (m.hovered && interactive) {
        m.ring.visible = true; m.ring.material.color.setHex(0xFFD76A); m.ring.material.opacity = 0.95;
      } else if (m.targetable && interactive) {
        m.ring.visible = true; m.ring.material.color.setHex(0x7FD6FF);
        m.ring.material.opacity = 0.30 + 0.16 * (0.5 + 0.5 * Math.sin(tNow + i));
      } else {
        m.ring.visible = false;
      }
    }
  }

  // ─────────────────────────── Preview-shuffle animation ───────────────────────────
  // moves: [{ from: oldSlot, to: newSlot, glass:'fire'|'peach', abv, fromRule }]
  // The destination mount shows the incoming glass' true colour + label while
  // it flies from the old slot to the new one, then the deferred game view
  // (all Mystery "?") is applied when it lands.
  function playShuffle(moves, opts) {
    opts = opts || {};
    if (!THREE || !slotMounts.length || !Array.isArray(moves) || !moves.length) return { ok: false, why: 'not_ready' };
    if (shuffleAnim) finishShuffle(true);
    if (shakeAnim) finishShake(true);
    var dur = Math.max(0.25, (Number(opts.durationMs) || 1350) / 1000);
    var list = [], usedTo = {};
    for (var i = 0; i < moves.length; i++) {
      var mv = moves[i] || {};
      var from = Math.floor(Number(mv.from)), to = Math.floor(Number(mv.to));
      if (!(from >= 0 && from < slotMounts.length) || !(to >= 0 && to < slotMounts.length)) continue;
      if (from === to) continue;
      var src = slotMounts[from], dst = slotMounts[to];
      if (!src || !dst || usedTo[to]) continue;
      usedTo[to] = true;
      var type = normalizeGlassType(mv.glass);
      if (type === 'hidden' || type === 'mystery') type = 'mystery';
      dst.present = true; dst.rootVisible = true; dst.root.visible = true; dst.hasGlass = true;
      dst.currentType = type;
      for (var t = 0; t < GLASS_TYPES.length; t++) dst.models[GLASS_TYPES[t]].visible = (GLASS_TYPES[t] === type);
      dst.revealed = type !== 'mystery';
      dst.glass = type === 'mystery' ? '' : type;
      dst.abv = Number(mv.abv) || 0;
      dst.hovered = false; dst.selected = false; dst.targetable = false; dst.pickHidden = false; dst.preview = false;
      dst.lift = 0; dst.liftTarget = 0; dst.glassGroup.position.y = 0; dst.ring.visible = false;
      if (type === 'mystery') {
        drawLabel(dst.label, '?', { sub: '', tone: 'hidden' });
      } else {
        var nm = (mv.fromRule === 'hellspirytus') ? 'Hellspirytus' : (type === 'fire' ? 'Hỏa Tinh' : 'Trà Đào');
        drawLabel(dst.label, nm, { sub: 'ABV ' + dst.abv, tone: type === 'peach' ? 'peach' : 'fire' });
      }
      var fp = src.localPos, tp = dst.localPos;
      list.push({
        from: from, to: to, glass: type, abv: dst.abv,
        dx: fp[0] - tp[0], dy: fp[1] - tp[1], dz: fp[2] - tp[2],
        delay: Math.min(0.18, (i % 3) * 0.06),
        moveDur: dur - Math.min(0.18, (i % 3) * 0.06),
        arc: 0.55 + 0.32 * (((i * 3 + from + to) % 5) / 4),
        sway: (((i + to) % 2) ? 1 : -1) * (0.10 + 0.06 * ((i + from) % 3)),
        spin: (((i + from) % 2) ? 1 : -1) * (0.35 + 0.12 * ((i + to) % 3))
      });
    }
    if (!list.length) return { ok: false, why: 'no_moves' };
    lastHoveredSlot = -1;
    for (var z = 0; z < slotMounts.length; z++) {
      var zm = slotMounts[z];
      if (!zm) continue;
      zm.preview = false; zm.hovered = false; zm.selected = false; zm.targetable = false;
      zm.lift = 0; zm.liftTarget = 0; zm.glassGroup.position.y = 0;
    }
    shuffleAnim = { t: 0, dur: dur, list: list };
    // Pose at t=0 immediately (each flying glass sits at its old slot) so there
    // is no one-frame flash before the next animation frame.
    applyShufflePose(shuffleAnim);
    applyRingStyles();
    emit('sparkle:fools-v2-shuffle', { phase: 'start', count: list.length, durationMs: Math.round(dur * 1000) });
    return { ok: true, durationMs: Math.round(dur * 1000), count: list.length };
  }

  function finishShuffle(cancelled) {
    debugShuffleHold = false;
    if (!shuffleAnim) return false;
    var sa = shuffleAnim;
    shuffleAnim = null;
    for (var i = 0; i < sa.list.length; i++) {
      var m = slotMounts[sa.list[i].to];
      if (!m) continue;
      m.root.position.set(m.localPos[0], m.localPos[1], m.localPos[2]);
      m.root.scale.set(1, 1, 1);
      m.root.rotation.y = 0;
    }
    for (var k = 0; k < slotMounts.length; k++) {
      var sm = slotMounts[k];
      if (!sm) continue;
      sm.root.position.set(sm.localPos[0], sm.localPos[1], sm.localPos[2]);
      sm.root.scale.set(1, 1, 1);
      sm.root.rotation.y = 0;
      sm.glassGroup.position.y = sm.lift;
    }
    var pv = pendingShuffleView; pendingShuffleView = null;
    if (!cancelled) {
      if (pv) applySlotView(pv);
      else applySlotView(lastView);
      // Re-apply any interactivity requested while the glasses were still flying.
      applyInteractive();
      emit('sparkle:fools-v2-shuffle', { phase: 'done', cancelled: false });
    } else {
      emit('sparkle:fools-v2-shuffle', { phase: 'done', cancelled: true });
    }
    return true;
  }

  function applyShufflePose(sa) {
    for (var i = 0; i < sa.list.length; i++) {
      var it = sa.list[i];
      var m = slotMounts[it.to];
      if (!m) continue;
      var u = clamp01((sa.t - it.delay) / it.moveDur);
      var e = easeInOutCubic(u);
      var bob = Math.sin(Math.PI * u);
      m.root.position.set(
        m.localPos[0] + it.dx * (1 - e) + bob * it.sway,
        m.localPos[1] + it.dy * (1 - e) + bob * it.arc,
        m.localPos[2] + it.dz * (1 - e)
      );
      var sc = 1 + 0.07 * bob;
      m.root.scale.set(sc, sc, sc);
      m.root.rotation.y = it.spin * Math.sin(Math.PI * u);
    }
  }
  function stepShuffle(dt) {
    if (!shuffleAnim) return;
    var sa = shuffleAnim;
    sa.t += dt;
    applyShufflePose(sa);
    if (sa.t >= sa.dur) finishShuffle(false);
  }
  // QA-only: jump the frozen shuffle to a specific point (seconds) and pose it.
  function debugStepShuffle(sec) {
    if (!shuffleAnim) return { ok: false };
    var sa = shuffleAnim;
    sa.t = Math.max(0, Math.min(sa.dur, sa.t + Math.max(0, Number(sec) || 0)));
    applyShufflePose(sa);
    if (sa.t >= sa.dur) { finishShuffle(false); return { ok: true, done: true }; }
    return { ok: true, t: Math.round(sa.t * 1000) / 1000, done: false };
  }

  // ─────────────────────────── ABV reroll: quick 3D shake ───────────────────────────
  // All glasses on the mat rattle, spin and hop; the deferred game view (the
  // engine has re-rolled kinds/ABV and re-hidden peeked cups back to Mystery)
  // is applied the moment they settle.

  function playShake(opts) {
    opts = opts || {};
    if (!THREE || !slotMounts.length) return { ok: false, why: 'not_ready' };
    var any = false;
    for (var i = 0; i < slotMounts.length; i++) if (slotMounts[i].present) { any = true; break; }
    if (!any) return { ok: false, why: 'no_glass' };
    if (shuffleAnim) finishShuffle(true);
    if (shakeAnim) finishShake(true);
    var dur = Math.max(0.2, (Number(opts.durationMs) || 760) / 1000);
    lastHoveredSlot = -1;
    for (var z = 0; z < slotMounts.length; z++) {
      var zm = slotMounts[z];
      if (!zm) continue;
      zm.hovered = false; zm.selected = false; zm.targetable = false;
      zm.lift = 0; zm.liftTarget = 0; zm.glassGroup.position.y = 0;
    }
    shakeAnim = { t: 0, dur: dur, seed: Number(opts.seed) || 0 };
    applyShakePose(shakeAnim);
    applyRingStyles();
    emit('sparkle:fools-v2-shake', { phase: 'start', durationMs: Math.round(dur * 1000) });
    return { ok: true, durationMs: Math.round(dur * 1000), count: slotMounts.filter(function (m) { return m.present; }).length };
  }

  function applyShakePose(sa) {
    var u = clamp01(sa.t / sa.dur);
    var decay = 1 - u;
    for (var i = 0; i < slotMounts.length; i++) {
      var m = slotMounts[i];
      if (!m || !m.present) continue;
      var ph = i * 2.1 + sa.seed * 0.37;
      var tt = sa.t;
      var amp = 0.17 * decay;
      var ox = Math.sin(tt * 46 + ph) * amp;
      var oz = Math.cos(tt * 38 + ph * 1.3) * amp * 0.75;
      var hop = Math.abs(Math.sin(tt * 17 + ph)) * 0.26 * decay;
      m.root.position.set(m.localPos[0] + ox, m.localPos[1] + hop, m.localPos[2] + oz);
      m.root.rotation.y = Math.sin(tt * 30 + ph) * 0.55 * decay;
      var sc = 1 + 0.09 * Math.sin(tt * 25 + ph) * decay;
      m.root.scale.set(sc, sc, sc);
    }
  }

  function stepShake(dt) {
    if (!shakeAnim) return;
    var sa = shakeAnim;
    sa.t += dt;
    applyShakePose(sa);
    if (sa.t >= sa.dur) finishShake(false);
  }

  function finishShake(cancelled) {
    debugShakeHold = false;
    if (!shakeAnim) return false;
    shakeAnim = null;
    for (var k = 0; k < slotMounts.length; k++) {
      var sm = slotMounts[k];
      if (!sm) continue;
      sm.root.position.set(sm.localPos[0], sm.localPos[1], sm.localPos[2]);
      sm.root.scale.set(1, 1, 1);
      sm.root.rotation.y = 0;
      sm.glassGroup.position.y = sm.lift;
    }
    var pv = pendingShakeView; pendingShakeView = null;
    if (!cancelled) {
      if (pv) applySlotView(pv);
      else applySlotView(lastView);
      applyInteractive();
      emit('sparkle:fools-v2-shake', { phase: 'done', cancelled: false });
    } else {
      emit('sparkle:fools-v2-shake', { phase: 'done', cancelled: true });
    }
    return true;
  }

  // QA-only: jump the frozen shake to a specific point (seconds) and pose it.
  function debugStepShake(sec) {
    if (!shakeAnim) return { ok: false };
    var sa = shakeAnim;
    sa.t = Math.max(0, Math.min(sa.dur, sa.t + Math.max(0, Number(sec) || 0)));
    applyShakePose(sa);
    if (sa.t >= sa.dur) { finishShake(false); return { ok: true, done: true }; }
    return { ok: true, t: Math.round(sa.t * 1000) / 1000, progress: Math.round(clamp01(sa.t / sa.dur) * 1000) / 1000, done: false };
  }

  // ─────────────────────────── Raycast / hover / click ───────────────────────────

  var interactive = false, targeting = null;
  var interactiveWanted = false, targetingWanted = null;
  var raycaster = null, ndc = null, hitboxes = [];
  var pointerBound = false, canvasEl = null;
  var lastHoverEmit = -2;

  function ensureRaycaster() {
    if (!raycaster && THREE) { raycaster = new THREE.Raycaster(); ndc = new THREE.Vector2(); }
  }

  function applyInteractive() {
    interactive = !!interactiveWanted && !shuffleAnim && !shakeAnim;
    targeting = targetingWanted || null;
    var need = targeting ? Math.max(0, Math.floor(Number(targeting.need) || 0)) : 0;
    for (var i = 0; i < slotMounts.length; i++) {
      var m = slotMounts[i];
      m.targetable = !!(interactive && m.present && !m.preview && (!targeting || need > 0));
    }
    if (!interactive) setHoverSlot(-1);
    applyRingStyles();
  }
  function setInteractive(enabled, targetMode) {
    interactiveWanted = !!enabled;
    targetingWanted = targetMode || null;
    applyInteractive();
  }

  function raycastAtClient(clientX, clientY) {
    ensureRaycaster();
    if (!raycaster) return -1;
    var camera = currentCameraSafe();
    var canvas = canvasEl || getCanvas();
    if (!camera || !canvas) return -1;
    var rect = canvas.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return -1;
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    hitboxes.length = 0;
    for (var i = 0; i < slotMounts.length; i++) if (slotMounts[i].present && slotMounts[i].hasGlass) hitboxes.push(slotMounts[i].hitbox);
    if (!hitboxes.length) return -1;
    var hits = raycaster.intersectObjects(hitboxes, false);
    if (!hits || !hits.length) return -1;
    var slot = hits[0].object && hits[0].object.userData ? hits[0].object.userData.slot : -1;
    slot = Math.floor(Number(slot));
    return (slot >= 0 && slot < SLOT_COUNT) ? slot : -1;
  }

  function setHoverSlot(slot, silent) {
    slot = (slot == null) ? -1 : Math.floor(Number(slot));
    if (!(slot >= 0 && slot < SLOT_COUNT) || !slotMounts[slot] || !slotMounts[slot].present) slot = -1;
    if (slot === lastHoveredSlot && silent !== true) return slot;
    if (lastHoveredSlot >= 0 && slotMounts[lastHoveredSlot]) {
      slotMounts[lastHoveredSlot].hovered = false;
      slotMounts[lastHoveredSlot].liftTarget = 0;
    }
    lastHoveredSlot = slot;
    if (slot >= 0) {
      var m = slotMounts[slot];
      m.hovered = true;
      if (!m.pickHidden) m.liftTarget = HOVER_LIFT;
    }
    applyRingStyles();
    if (!silent && slot !== lastHoverEmit) {
      lastHoverEmit = slot;
      var cv = canvasEl || getCanvas();
      if (cv && cv.style) cv.style.cursor = (slot >= 0 && interactive) ? 'pointer' : '';
      emit('sparkle:fools-v2-hover', { slot: slot, targeting: targeting ? targeting.cardType : null });
    }
    return slot;
  }

  function getCanvas() {
    var api = window.sparkleMMD;
    if (!api) return null;
    try {
      var r = typeof api.getRenderer === 'function' ? api.getRenderer() : null;
      return (r && r.domElement) || null;
    } catch (_) { return null; }
  }

  // Never start a 3D cup pick / hover from a click that belongs to a UI control.
  var UI_SELECTOR = 'button, a, input, select, textarea, label, [role="button"], .ui-interactive';
  function isUiTarget(target) {
    try { return !!(target && typeof target.closest === 'function' && target.closest(UI_SELECTOR)); } catch (_) { return false; }
  }

  function onPointerMove(e) {
    if (!active || !interactive) return;
    if (e && isUiTarget(e.target)) { setHoverSlot(-1); return; }
    var slot = raycastAtClient(e.clientX, e.clientY);
    if (slot >= 0 && !slotMounts[slot].targetable) slot = -1;
    setHoverSlot(slot);
  }
  function onPointerLeave() { if (active) setHoverSlot(-1); }
  function onPointerDown(e) {
    if (!active || !interactive) return;
    if (e && e.target && e.target.tagName !== 'CANVAS') return; // UI control / overlay, never a 3D cup pick
    if (e.button != null && e.button !== 0) return;
    var slot = raycastAtClient(e.clientX, e.clientY);
    if (slot < 0 || !slotMounts[slot] || !slotMounts[slot].present || !slotMounts[slot].targetable) return;
    // Consume the event so orbit / click handlers do not fight a glass click.
    try { e.preventDefault(); e.stopPropagation(); if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation(); } catch (_) {}
    emit('sparkle:fools-v2-pick', {
      slot: slot, source: 'raycast', cardType: targeting ? targeting.cardType : null,
      clientX: e.clientX, clientY: e.clientY
    });
  }

  function bindPointer() {
    if (pointerBound) return;
    canvasEl = getCanvas();
    if (!canvasEl) return;
    canvasEl.addEventListener('pointermove', onPointerMove, { passive: true });
    canvasEl.addEventListener('pointerleave', onPointerLeave, { passive: true });
    canvasEl.addEventListener('pointerdown', onPointerDown, { capture: true });
    pointerBound = true;
  }
  function unbindPointer() {
    if (canvasEl) {
      try {
        canvasEl.removeEventListener('pointermove', onPointerMove);
        canvasEl.removeEventListener('pointerleave', onPointerLeave);
        canvasEl.removeEventListener('pointerdown', onPointerDown, { capture: true });
      } catch (_) {}
      try { canvasEl.style.cursor = ''; } catch (_) {}
    }
    pointerBound = false; canvasEl = null;
  }

  // ─────────────────────────── Wrist-attached glass (右手首 / wrist_R) ───────────────────────────

  function setHandKind(kind) {
    var k = normalizeGlassType(kind == null ? 'mystery' : kind);
    if (k === 'hidden') k = 'mystery';
    handType = k;
    if (!handModels || !handModels.mystery) return k;
    for (var i = 0; i < GLASS_TYPES.length; i++) {
      if (handModels[GLASS_TYPES[i]]) handModels[GLASS_TYPES[i]].visible = (GLASS_TYPES[i] === k);
    }
    if (handRoot) handRoot.visible = handAttached;
    return k;
  }

  function attachHand(kind, opts) {
    opts = opts || {};
    if (!handRoot || !THREE) return { ok: false, why: 'not_loaded' };
    var bone = getHandBone();
    if (!bone) {
      handAttached = false; handAttachedBone = null; handBoneName = '';
      if (handRoot.parent) { try { handRoot.parent.remove(handRoot); } catch (_) {} }
      handRoot.visible = false;
      lastHandAttachInfo = { ok: false, why: 'no_hand_bone', at: nowMs() };
      return lastHandAttachInfo;
    }
    var att = (cfg && cfg.hand) || FALLBACK.hand;
    if (handRoot.parent !== bone) {
      try { if (handRoot.parent) handRoot.parent.remove(handRoot); } catch (_) {}
      bone.add(handRoot);
    }
    handRoot.position.fromArray(att.pos);
    handRoot.quaternion.fromArray(att.quat);
    handRoot.scale.fromArray(att.scale);
    handAttached = true;
    handAttachedBone = bone;
    handBoneName = bone.name || att.parent_bone_jp;
    setHandKind(kind == null ? 'mystery' : kind);
    handRoot.visible = true;
    lastHandAttachInfo = {
      ok: true,
      parentBoneName: bone.name || '',
      parentBoneJp: att.parent_bone_jp,
      parentBoneEn: att.parent_bone_en,
      localPos: att.pos.slice(),
      localQuat: att.quat.slice(),
      scale: att.scale.slice(),
      type: handType,
      attachedAt: nowMs(),
      motionId: opts.motionId || ''
    };
    return lastHandAttachInfo;
  }

  function detachHand() {
    var was = handAttached;
    if (handRoot) {
      handRoot.visible = false;
      try { if (handRoot.parent) handRoot.parent.remove(handRoot); } catch (_) {}
    }
    handAttached = false; handAttachedBone = null; handBoneName = '';
    return was;
  }

  function getHandAttachInfo() {
    var bone = handAttachedBone || null;
    var att = (cfg && cfg.hand) || FALLBACK.hand;
    var info = {
      attached: !!handAttached,
      boneName: handBoneName || '',
      expectedBoneJp: att.parent_bone_jp,
      expectedBoneEn: att.parent_bone_en,
      localPos: handRoot ? [handRoot.position.x, handRoot.position.y, handRoot.position.z] : null,
      localQuat: handRoot ? [handRoot.quaternion.x, handRoot.quaternion.y, handRoot.quaternion.z, handRoot.quaternion.w] : null,
      type: handType,
      parentIsExpectedBone: !!(bone && handAttachedBone && handRoot && handRoot.parent === handAttachedBone),
      boneInModel: !!(bone && isBoneInCurrentModel(bone)),
      visible: !!(handRoot && handRoot.visible),
      lastAttach: lastHandAttachInfo ? clone(lastHandAttachInfo) : null
    };
    return info;
  }

  // ─────────────────────────── v3.1: Sữa Hanabi props & timeline ───────────────────────────
  // ShotGlass_HanabiMilk.glb rides 右手首 (wrist_R) with child Liquid_HanabiMilk
  // whose scale.y is driven 0.001 (empty) → 1.0 (full) during pour_start..pour_end;
  // Milk_Stream.glb hangs off 左胸 (breast_L) and only shows during the pour.

  function hanabiCfg() { return (cfg && cfg.hanabi) || FALLBACK.hanabi; }

  function buildHanabiProps() {
    if (!THREE) return;
    var hc = hanabiCfg();
    if (sources.hanabiGlass && !hanabiGlassRoot) {
      hanabiGlassRoot = sources.hanabiGlass.clone(true);
      hanabiGlassRoot.name = 'FoolsV31_HanabiGlass';
      hanabiGlassRoot.traverse(function (o) {
        if (o && o.isMesh) { o.frustumCulled = false; o.castShadow = false; o.receiveShadow = false; o.userData.sparkleFoolsGlass = true; }
      });
      hanabiLiquidNode = hanabiGlassRoot.getObjectByName(hc.liquidNode) || null;
      if (hanabiLiquidNode && hanabiLiquidNode.scale) hanabiLiquidNode.scale.y = hc.liquidEmpty;
      hanabiGlassRoot.visible = false;
    }
    if (sources.milkStream && !hanabiStreamRoot) {
      hanabiStreamRoot = sources.milkStream.clone(true);
      hanabiStreamRoot.name = 'FoolsV31_MilkStream';
      hanabiStreamRoot.traverse(function (o) {
        if (o && o.isMesh) { o.frustumCulled = false; o.castShadow = false; o.receiveShadow = false; }
      });
      hanabiStreamRoot.visible = false;
    }
  }

  function setHanabiLiquid(fill) {
    var hc = hanabiCfg();
    var f = Number(fill);
    if (!isFinite(f)) f = hc.liquidEmpty;
    f = Math.max(hc.liquidEmpty, Math.min(hc.liquidFull, f));
    if (hanabiLiquidNode && hanabiLiquidNode.scale) hanabiLiquidNode.scale.y = f;
    return f;
  }

  function attachHanabiPart(which) {
    var hc = hanabiCfg();
    if (which === 'glass') {
      if (!hanabiGlassRoot || !THREE) return { ok: false, why: 'not_loaded' };
      var ga = hc.glass;
      var gb = getBoneByName([ga.parent_bone_jp, ga.parent_bone_en, FALLBACK.hanabi.glass.parent_bone_jp, FALLBACK.hanabi.glass.parent_bone_en]);
      if (!gb) return { ok: false, why: 'no_glass_bone' };
      if (hanabiGlassRoot.parent !== gb) {
        try { if (hanabiGlassRoot.parent) hanabiGlassRoot.parent.remove(hanabiGlassRoot); } catch (_) {}
        gb.add(hanabiGlassRoot);
      }
      hanabiGlassRoot.position.fromArray(ga.pos);
      hanabiGlassRoot.quaternion.fromArray(ga.quat);
      hanabiGlassRoot.scale.fromArray(ga.scale);
      hanabiGlassRoot.visible = true;
      return { ok: true, boneName: gb.name || ga.parent_bone_jp, boneJp: ga.parent_bone_jp, localPos: ga.pos.slice(), localQuat: ga.quat.slice() };
    }
    if (!hanabiStreamRoot || !THREE) return { ok: false, why: 'not_loaded' };
    var sa = hc.stream;
    var sb = getBoneByName([sa.parent_bone_jp, sa.parent_bone_en, FALLBACK.hanabi.stream.parent_bone_jp, FALLBACK.hanabi.stream.parent_bone_en]);
    if (!sb) return { ok: false, why: 'no_stream_bone' };
    if (hanabiStreamRoot.parent !== sb) {
      try { if (hanabiStreamRoot.parent) hanabiStreamRoot.parent.remove(hanabiStreamRoot); } catch (_) {}
      sb.add(hanabiStreamRoot);
    }
    hanabiStreamRoot.position.fromArray(sa.pos);
    hanabiStreamRoot.quaternion.fromArray(sa.quat);
    hanabiStreamRoot.scale.fromArray(sa.scale);
    hanabiStreamRoot.visible = true;
    return { ok: true, boneName: sb.name || sa.parent_bone_jp, boneJp: sa.parent_bone_jp, localPos: sa.pos.slice(), localQuat: sa.quat.slice() };
  }
  function detachHanabiPart(which) {
    if (which === 'glass') {
      if (hanabiGlassRoot) { hanabiGlassRoot.visible = false; try { if (hanabiGlassRoot.parent) hanabiGlassRoot.parent.remove(hanabiGlassRoot); } catch (_) {} }
    } else if (hanabiStreamRoot) {
      hanabiStreamRoot.visible = false; try { if (hanabiStreamRoot.parent) hanabiStreamRoot.parent.remove(hanabiStreamRoot); } catch (_) {}
    }
  }

  function hanabiEventList() {
    var hc = hanabiCfg();
    return [
      { name: 'start', t: 0 },
      { name: 'glass_show', t: hc.glassShow },
      { name: 'pour_start', t: hc.pourStart },
      { name: 'pour_end', t: hc.pourEnd },
      { name: 'offer', t: hc.offerStart },
      { name: 'offer_peak', t: hc.offerPeak },
      { name: 'release', t: hc.release },
      { name: 'complete', t: hc.duration }
    ];
  }

  // opts: { motionId, autoAdvance, speed }
  function startHanabiTimeline(opts) {
    clearHanabiTimeline();
    opts = opts || {};
    var hc = hanabiCfg();
    var evs = hanabiEventList();
    hanabi = {
      opts: opts, motionId: String(opts.motionId || ''),
      events: evs, fired: {}, steps: [],
      time: 0, duration: hc.duration,
      speed: Number(opts.speed) > 0 ? Number(opts.speed) : 1,
      autoAdvance: !!opts.autoAdvance || !opts.motionId,
      motionSeen: false, motionEnded: false,
      startedPerf: nowMs(), started: false, glassShown: false, streamShown: false,
      pourStartedAt: 0, pourEndedAt: 0, released: false,
      liquidFill: hc.liquidEmpty, finished: false, completedAt: 0
    };
    return {
      ok: true, variant: 'hanabi_milk', motionId: hanabi.motionId, duration: hc.duration,
      glassShow: hc.glassShow, pourStart: hc.pourStart, pourEnd: hc.pourEnd,
      offerStart: hc.offerStart, offerPeak: hc.offerPeak, release: hc.release,
      events: clone(evs)
    };
  }

  function fireHanabiEvent(h, ev) {
    if (!h || h.fired[ev.name]) return;
    h.fired[ev.name] = true;
    var hc = hanabiCfg();
    h.steps.push({ event: ev.name, t: ev.t, time: Math.round(h.time * 1000) / 1000, perf: Math.round(nowMs() - h.startedPerf) });
    var detail = { variant: 'hanabi_milk', event: ev.name, motionId: h.motionId, t: ev.t, time: h.time, at: nowMs() };
    if (ev.name === 'start') {
      h.started = true;
    } else if (ev.name === 'glass_show') {
      detail.glass = attachHanabiPart('glass');
      h.glassShown = true;
      h.liquidFill = setHanabiLiquid(hc.liquidEmpty);
      detachHanabiPart('stream');
      h.streamShown = false;
    } else if (ev.name === 'pour_start') {
      detail.stream = attachHanabiPart('stream');
      h.streamShown = !!(detail.stream && detail.stream.ok);
      h.pourStartedAt = h.time;
    } else if (ev.name === 'pour_end') {
      detachHanabiPart('stream');
      h.streamShown = false;
      h.pourEndedAt = h.time;
      h.liquidFill = setHanabiLiquid(hc.liquidFull);
    } else if (ev.name === 'release') {
      detachHanabiPart('glass');
      detachHanabiPart('stream');
      h.glassShown = false; h.streamShown = false; h.released = true;
      h.liquidFill = setHanabiLiquid(hc.liquidEmpty);
      detail.released = true;
    } else if (ev.name === 'complete') {
      h.finished = true; h.completedAt = nowMs();
      detachHanabiPart('glass');
      detachHanabiPart('stream');
      h.glassShown = false; h.streamShown = false; h.released = true;
      h.liquidFill = setHanabiLiquid(hc.liquidEmpty);
      detail.finished = true;
    }
    try { window.dispatchEvent(new CustomEvent('sparkle:fools-v2-timeline', { detail: detail })); } catch (_) {}
    emit('sparkle:fools-hanabi', detail);
  }

  function updateHanabiVisuals(h) {
    if (!h) return;
    var hc = hanabiCfg();
    if (h.glassShown && !h.released) {
      // Liquid fill 0.001 → 1.0 across pour_start..pour_end, with a short
      // smooth easing at both ends so the milk level rises organically.
      if (h.time >= hc.pourStart && h.time < hc.pourEnd) {
        var u = clamp01((h.time - hc.pourStart) / Math.max(0.001, hc.pourEnd - hc.pourStart));
        var e = u * u * (3 - 2 * u);
        h.liquidFill = setHanabiLiquid(hc.liquidEmpty + (hc.liquidFull - hc.liquidEmpty) * e);
      } else if (h.time >= hc.pourEnd) {
        h.liquidFill = setHanabiLiquid(hc.liquidFull);
      }
    }
    if (h.streamShown && hanabiStreamRoot && hanabiStreamRoot.visible) {
      // Subtle organic pulse while the left hand cups/strokes/squeezes.
      var sa = hc.stream;
      var px = 1 + 0.055 * Math.sin(h.time * 13.0) + 0.028 * Math.sin(h.time * 21.7 + 1.3);
      var py = 1 + 0.035 * Math.sin(h.time * 17.3 + 0.6);
      var pz = 1 + 0.05 * Math.sin(h.time * 11.4 + 2.1);
      hanabiStreamRoot.scale.set(sa.scale[0] * px, sa.scale[1] * py, sa.scale[2] * pz);
      hanabiStreamRoot.quaternion.fromArray(sa.quat);
      try { hanabiStreamRoot.rotateZ(0.03 * Math.sin(h.time * 8.3)); } catch (_) {}
    }
  }

  function advanceHanabiTo(targetTime) {
    var h = hanabi;
    if (!h) return null;
    if (!h.finished) {
      h.time = Math.max(h.time, Number(targetTime) || 0);
      for (var i = 0; i < h.events.length; i++) {
        var ev = h.events[i];
        if (!h.fired[ev.name] && ev.t <= h.time + 0.0001) fireHanabiEvent(h, ev);
      }
      updateHanabiVisuals(h);
    }
    return getHanabiState();
  }

  function debugAdvanceHanabi(seconds) {
    if (!hanabi) return null;
    return advanceHanabiTo(hanabi.time + (Number(seconds) || 0));
  }
  function debugHoldHanabi(hold) {
    hanabiHold = !!hold;
    return hanabiHold;
  }

  function clearHanabiTimeline() {
    hanabi = null; hanabiHold = false;
    detachHanabiPart('glass');
    detachHanabiPart('stream');
    setHanabiLiquid(hanabiCfg().liquidEmpty);
    return true;
  }

  function stepHanabi(now, dt) {
    var h = hanabi;
    if (!h || h.finished || hanabiHold) return;
    var live = null;
    var api = window.sparkleMMD;
    if (!h.autoAdvance && api && typeof api.getCurrentMotion === 'function') {
      try { live = api.getCurrentMotion(); } catch (_) { live = null; }
      if (live && live.id && (live.id === h.motionId || String(live.id).indexOf(h.motionId) === 0)) {
        if (!live.status || live.status === 'playing') {
          h.motionSeen = true;
          var mt = Number(live.time) || 0;
          if (mt > h.time) h.time = mt;
        }
      } else if (h.motionSeen) {
        h.motionEnded = true;
      }
    }
    if (h.autoAdvance) h.time += dt * h.speed;
    else if (!h.motionSeen) { if (now - h.startedPerf > 1800) h.time += dt * h.speed; }
    advanceHanabiTo(h.time);
    if (h.motionEnded) advanceHanabiTo(h.duration);
    // Model swapped mid-serve: keep the glass/stream riding the fresh bones.
    if (h.glassShown && hanabiGlassRoot && hanabiGlassRoot.parent && !isBoneInCurrentModel(hanabiGlassRoot.parent)) attachHanabiPart('glass');
    if (h.streamShown && hanabiStreamRoot && hanabiStreamRoot.parent && !isBoneInCurrentModel(hanabiStreamRoot.parent)) attachHanabiPart('stream');
  }

  function getHanabiState() {
    var hc = hanabiCfg();
    var h = hanabi;
    // PMX skeleton bones may carry their canonical name only in userData.name
    // (getBoneByName() matches on both), so prefer .name and fall back to it.
    function boneOf(root) {
      try {
        if (!root || !root.parent) return '';
        var p = root.parent;
        return p.name || (p.userData && p.userData.name) || '';
      } catch (_) { return ''; }
    }
    var liquidFill = hanabiLiquidNode ? Math.round(hanabiLiquidNode.scale.y * 100000) / 100000 : hc.liquidEmpty;
    return {
      running: !!h,
      active: !!h && !h.finished,
      finished: !!(h && h.finished),
      motionId: h ? h.motionId : '',
      time: h ? Math.round(h.time * 1000) / 1000 : 0,
      duration: hc.duration,
      glassShow: hc.glassShow, pourStart: hc.pourStart, pourEnd: hc.pourEnd,
      offerStart: hc.offerStart, offerPeak: hc.offerPeak, release: hc.release,
      glassVisible: !!(hanabiGlassRoot && hanabiGlassRoot.visible),
      glassAttached: !!(hanabiGlassRoot && hanabiGlassRoot.parent),
      glassParentBone: boneOf(hanabiGlassRoot),
      glassLocalPos: hanabiGlassRoot ? [hanabiGlassRoot.position.x, hanabiGlassRoot.position.y, hanabiGlassRoot.position.z] : null,
      glassLocalQuat: hanabiGlassRoot ? [hanabiGlassRoot.quaternion.x, hanabiGlassRoot.quaternion.y, hanabiGlassRoot.quaternion.z, hanabiGlassRoot.quaternion.w] : null,
      streamVisible: !!(hanabiStreamRoot && hanabiStreamRoot.visible),
      streamAttached: !!(hanabiStreamRoot && hanabiStreamRoot.parent),
      streamParentBone: boneOf(hanabiStreamRoot),
      streamLocalPos: hanabiStreamRoot ? [hanabiStreamRoot.position.x, hanabiStreamRoot.position.y, hanabiStreamRoot.position.z] : null,
      streamScale: hanabiStreamRoot ? [hanabiStreamRoot.scale.x, hanabiStreamRoot.scale.y, hanabiStreamRoot.scale.z] : null,
      liquidNodeFound: !!hanabiLiquidNode,
      liquidFill: liquidFill,
      liquidLocalY: hanabiLiquidNode ? hanabiLiquidNode.position.y : null,
      fired: h ? clone(h.fired) : {},
      steps: h ? h.steps.slice() : [],
      motionSeen: !!(h && h.motionSeen),
      motionEnded: !!(h && h.motionEnded),
      autoAdvance: !!(h && h.autoAdvance),
      hold: !!hanabiHold,
      glbLoaded: { glass: !!sources.hanabiGlass, stream: !!sources.milkStream }
    };
  }

  // ─────────────────────────── Player foreground glass ───────────────────────────

  function setPlayerKind(kind) {
    var k = normalizeGlassType(kind);
    if (k === 'hidden') k = 'mystery';
    if (!playerModels || !playerModels.mystery) return k;
    for (var i = 0; i < GLASS_TYPES.length; i++) {
      if (playerModels[GLASS_TYPES[i]]) playerModels[GLASS_TYPES[i]].visible = (GLASS_TYPES[i] === k);
    }
    return k;
  }

  function setPlayerLabelHidden() {
    if (playerLabel) drawLabel(playerLabel, '?', { sub: '', tone: 'hidden' });
  }

  function pickToPlayer(slot, entry) {
    slot = Math.floor(Number(slot));
    if (shuffleAnim) finishShuffle(true);
    pendingShuffleView = null;
    if (shakeAnim) finishShake(true);
    pendingShakeView = null;
    var m = (slot >= 0 && slot < slotMounts.length) ? slotMounts[slot] : null;
    if (!m || !m.present || !THREE || !playerRoot) return { ok: false, why: m ? 'no_glass' : 'bad_slot' };
    entry = entry || {};
    ensureRootInScene();
    try { barRoot.updateMatrixWorld(true); } catch (_) {}
    var from = new THREE.Vector3();
    m.root.getWorldPosition(from);
    from.y += 0.55;
    if (barRoot && barRoot.parent) {
      // barRoot is placed at identity so world == local, but stay general.
      barRoot.worldToLocal(from);
    }
    // Remove the glass from its slot immediately: it is travelling to the player.
    m.present = false; m.hasGlass = false; m.root.visible = false;
    m.hovered = false; m.lift = 0; m.liftTarget = 0; m.glassGroup.position.y = 0;
    m.ring.visible = false;

    var revealed = !!entry.revealed && entry.glass;
    var type = revealed ? normalizeGlassType(entry.glass) : 'mystery';
    if (type === 'hidden') type = 'mystery';
    setPlayerKind(type);
    if (type === 'mystery') setPlayerLabelHidden();
    else setPlayerLabel(entry);
    var to = new THREE.Vector3().fromArray(cfg.playerGlassPos);
    playerRoot.position.copy(from);
    playerRoot.visible = true;
    pickTween = { t: 0, dur: PICK_TWEEN_SEC, from: from, to: to };
    lastPick = { slot: slot, at: nowMs(), revealedBefore: revealed, type: type, from: from.toArray(), to: to.toArray() };
    if (lastHoveredSlot === slot) { lastHoveredSlot = -1; lastHoverEmit = -1; }
    applyRingStyles();
    return { ok: true, from: lastPick.from.slice(), to: lastPick.to.slice() };
  }

  function setPlayerLabel(entry) {
    entry = entry || {};
    var type = normalizeGlassType(entry.glass || entry.type);
    if (type === 'hidden' || type === 'mystery') { setPlayerLabelHidden(); return; }
    var nm = entry.label || (type === 'fire' ? 'Hỏa Tinh' : 'Trà Đào');
    var sub = entry.sub != null ? String(entry.sub) : ('ABV ' + (Number(entry.abv) || 0));
    drawLabel(playerLabel, nm, { sub: sub, tone: type === 'peach' ? 'peach' : 'fire' });
  }

  function revealPlayerGlass(entry) {
    entry = entry || {};
    if (!playerRoot) return { ok: false };
    var type = normalizeGlassType(entry.glass || entry.type);
    if (type === 'hidden') type = 'mystery';
    setPlayerKind(type);
    if (type === 'mystery') setPlayerLabelHidden(); else setPlayerLabel(entry);
    var pos = [playerRoot.position.x, playerRoot.position.y, playerRoot.position.z];
    lastReveal = { target: 'player', glass: type, abv: entry.abv != null ? Number(entry.abv) : 0, pos: pos, at: nowMs() };
    return { ok: true, type: type, label: playerLabel ? playerLabel.text : '', sub: playerLabel ? playerLabel.sub : '' };
  }

  function hidePlayerGlass() {
    if (playerRoot) playerRoot.visible = false;
    clearPickTween();
    setPlayerKind('mystery');
    setPlayerLabelHidden();
  }

  function clearPickTween() { pickTween = null; }

  // ─────────────────────────── Clink spark ───────────────────────────

  function playClinkSpark(pos) {
    if (!sparkSprite || !THREE) return { ok: false };
    if (!pos) {
      var v = new THREE.Vector3();
      if (handAttached && handRoot && handRoot.parent) {
        try { handRoot.parent.updateWorldMatrix(true, false); handRoot.getWorldPosition(v); if (barRoot && barRoot.parent) barRoot.worldToLocal(v); } catch (_) {}
      } else if (playerRoot) v.copy(playerRoot.position).add(new THREE.Vector3(0, 0.7, 0));
      pos = [v.x, v.y, v.z];
    }
    sparkSprite.position.set(pos[0], pos[1], pos[2]);
    sparkSprite.visible = true;
    sparkSprite.material.opacity = 1;
    sparkSprite.scale.set(1.0, 1.0, 1);
    sparkState = { age: 0, dur: 0.65, pos: [pos[0], pos[1], pos[2]] };
    lastClink = { pos: [pos[0], pos[1], pos[2]], at: nowMs() };
    return { ok: true, pos: lastClink.pos.slice() };
  }
  function hideSpark() {
    if (sparkSprite) { sparkSprite.visible = false; sparkSprite.material.opacity = 0; }
    sparkState = null;
  }

  // ─────────────────────────── Pick & Cheers timelines ───────────────────────────

  // opts: { variant:'cheers'|'sip', motionId, autoAdvance, speed,
  //         playerKind, playerSlot, playerAbv, playerSub, playerLabel,
  //         sparxieKind, sparxieSlot, sparxieAbv, sparxieSub, sparxieLabel }
  function startTimeline(opts) {
    if (shuffleAnim) finishShuffle(true);
    pendingShuffleView = null;
    if (shakeAnim) finishShake(true);
    pendingShakeView = null;
    clearTimeline();
    opts = opts || {};
    var variant = opts.variant === 'sip' ? 'sip' : 'cheers';
    var a = variant === 'sip' ? cfg.anim.sip : cfg.anim.cheers;
    var events;
    if (variant === 'cheers') {
      events = [
        { name: 'start', t: 0 },
        { name: 'grab', t: a.grab },
        { name: 'clink', t: a.clink },
        { name: 'reveal', t: a.sip },
        { name: 'release', t: a.release },
        { name: 'complete', t: a.duration }
      ];
    } else {
      events = [
        { name: 'start', t: 0 },
        { name: 'grab', t: a.grab },
        { name: 'reveal', t: a.sip },
        { name: 'savor', t: a.savor },
        { name: 'release', t: a.release },
        { name: 'complete', t: a.duration }
      ];
    }
    events.sort(function (x, y) { return x.t - y.t; });
    timeline = {
      variant: variant, motionId: String(opts.motionId || ''), opts: opts,
      events: events, fired: {}, steps: [],
      startedPerf: nowMs(), lastPerf: nowMs(),
      time: 0, duration: a.duration, anim: a,
      speed: Number(opts.speed) > 0 ? Number(opts.speed) : 1,
      autoAdvance: !!opts.autoAdvance || !opts.motionId,
      motionSeen: false, motionEnded: false, motionClock: 0,
      finished: false, completedAt: 0, started: false
    };
    return { ok: true, variant: variant, motionId: timeline.motionId, duration: timeline.duration, events: clone(events) };
  }

  function fireTimelineEvent(tl, ev) {
    if (!tl || tl.fired[ev.name]) return;
    tl.fired[ev.name] = true;
    tl.steps.push({ event: ev.name, t: ev.t, time: Math.round(tl.time * 1000) / 1000, perf: Math.round(nowMs() - tl.startedPerf) });
    var o = tl.opts || {};
    var detail = { event: ev.name, variant: tl.variant, motionId: tl.motionId, t: ev.t, time: tl.time, at: nowMs() };
    if (ev.name === 'start') {
      tl.started = true;
      emit('sparkle:fools-v2-timeline', detail);
    } else if (ev.name === 'grab') {
      if (o.skipHand) {
        detail.hand = { ok: false, why: 'skip_hand' };
      } else {
        detail.hand = attachHand('mystery', { motionId: tl.motionId });
      }
      emit('sparkle:fools-v2-timeline', detail);
    } else if (ev.name === 'clink') {
      detail.spark = playClinkSpark(handAttached ? null : (playerRoot ? [playerRoot.position.x, playerRoot.position.y + 0.7, playerRoot.position.z] : null));
      emit('sparkle:fools-v2-timeline', detail);
    } else if (ev.name === 'reveal') {
      var sk = normalizeGlassType(o.sparxieKind || 'mystery'); if (sk === 'hidden') sk = 'mystery';
      var pk = normalizeGlassType(o.playerKind || 'mystery'); if (pk === 'hidden') pk = 'mystery';
      if (handAttached) {
        setHandKind(sk);
        lastReveal = {
          target: 'hand', glass: sk, abv: o.sparxieAbv != null ? Number(o.sparxieAbv) : 0,
          slot: o.sparxieSlot != null ? o.sparxieSlot : null, at: nowMs(), handBone: handBoneName
        };
      }
      var pr = null;
      if (playerRoot && playerRoot.visible) {
        pr = revealPlayerGlass({ glass: pk, abv: o.playerAbv, sub: o.playerSub, label: o.playerLabel });
      }
      detail.handGlass = sk;
      detail.playerGlass = pk;
      detail.player = pr;
      detail.sparxieAbv = o.sparxieAbv != null ? Number(o.sparxieAbv) : 0;
      detail.playerAbv = o.playerAbv != null ? Number(o.playerAbv) : 0;
      emit('sparkle:fools-v2-timeline', detail);
    } else if (ev.name === 'savor') {
      emit('sparkle:fools-v2-timeline', detail);
    } else if (ev.name === 'release') {
      detail.wasAttached = detachHand();
      emit('sparkle:fools-v2-timeline', detail);
    } else if (ev.name === 'complete') {
      tl.finished = true; tl.completedAt = nowMs();
      if (handAttached) detachHand();
      emit('sparkle:fools-v2-timeline', detail);
    }
  }

  function advanceTimelineTo(targetTime) {
    var tl = timeline;
    if (!tl) return null;
    if (!tl.finished) {
      tl.time = Math.max(tl.time, Number(targetTime) || 0);
      for (var i = 0; i < tl.events.length; i++) {
        var ev = tl.events[i];
        if (!tl.fired[ev.name] && ev.t <= tl.time + 0.0001) fireTimelineEvent(tl, ev);
      }
    }
    return getTimelineState();
  }

  function debugAdvanceTimeline(seconds) {
    if (!timeline) return null;
    return advanceTimelineTo(timeline.time + (Number(seconds) || 0));
  }

  function debugHoldTimeline(hold) {
    timelineHold = !!hold;
    return timelineHold;
  }

  function clearTimeline() {
    timeline = null;
    timelineHold = false;
    if (shuffleAnim) finishShuffle(true);
    pendingShuffleView = null;
  }

  function getTimelineState() {
    if (!timeline) return null;
    var tl = timeline;
    return {
      variant: tl.variant, motionId: tl.motionId, time: Math.round(tl.time * 1000) / 1000,
      duration: tl.duration, finished: !!tl.finished, autoAdvance: !!tl.autoAdvance,
      motionSeen: !!tl.motionSeen, motionEnded: !!tl.motionEnded,
      fired: clone(tl.fired), steps: tl.steps.slice(),
      elapsedWallMs: Math.round(nowMs() - tl.startedPerf)
    };
  }

  function onMotionEvent(ev) {
    var d = ev && ev.detail; if (!d || !timeline || timeline.finished) return;
    var tl = timeline;
    if (!tl.motionId || !d.id) return;
    if (d.id !== tl.motionId && String(d.id).indexOf(tl.motionId) !== 0) return;
    if (d.status === 'playing') {
      tl.motionSeen = true; tl.motionClock = Number(d.time) || 0;
    } else if (d.status === 'idle' || d.status === 'stopped') {
      if (tl.motionSeen) tl.motionEnded = true;
    }
  }
  try { window.addEventListener('sparkle:motion', onMotionEvent); } catch (_) {}

  // ─────────────────────────── Frame update ───────────────────────────

  var lastFramePerf = 0;

  function updateFrame() {
    var now = nowMs();
    var dt = lastFramePerf ? Math.max(0, Math.min(0.25, (now - lastFramePerf) / 1000)) : 0.016;
    lastFramePerf = now;
    frameCount++;
    if (!THREE || !barRoot) return;

    if (active) {
      ensureRootInScene();
      if (!pointerBound) bindPointer();
      if (handAttached && !isBoneInCurrentModel(handAttachedBone)) {
        // Model reloaded / swapped: re-attach onto the current 右手首.
        attachHand(handType || 'mystery');
      }
      // Preview-shuffle: glasses hop and swap places, then snap to final slots.
      if (shuffleAnim && !debugShuffleHold) stepShuffle(dt);
      // ABV reroll: quick 3D shake, then the re-rolled hidden view lands.
      if (shakeAnim && !debugShakeHold) stepShake(dt);
      // Hover lift smoothing (+0.12 max, about 20 mm at model scale).
      if (!shuffleAnim && !shakeAnim) {
        for (var i = 0; i < slotMounts.length; i++) {
          var m = slotMounts[i];
          var diff = m.liftTarget - m.lift;
          if (Math.abs(diff) > 0.0006) {
            m.lift += diff * Math.min(1, dt * 14);
            m.glassGroup.position.y = m.lift;
          } else if (m.lift !== m.liftTarget) {
            m.lift = m.liftTarget;
            m.glassGroup.position.y = m.lift;
          }
        }
      }
      var anyPreview = false;
      for (var pvI = 0; pvI < slotMounts.length; pvI++) { if (slotMounts[pvI] && slotMounts[pvI].preview) { anyPreview = true; break; } }
      if ((interactive && targeting) || anyPreview) applyRingStyles();

      // Player glass tween from the bar slot to the foreground hand spot.
      if (pickTween && playerRoot) {
        pickTween.t += dt;
        var u = clamp01(pickTween.t / pickTween.dur);
        var e = easeOutCubic(u);
        playerRoot.position.lerpVectors(pickTween.from, pickTween.to, e);
        playerRoot.position.y += Math.sin(Math.PI * u) * 0.45;
        if (u >= 1) { playerRoot.position.copy(pickTween.to); pickTween = null; }
      }

      // Clink spark pop.
      if (sparkState && sparkSprite) {
        sparkState.age += dt;
        var su = clamp01(sparkState.age / sparkState.dur);
        sparkSprite.material.opacity = 1 - su;
        var ss = 0.9 + 1.5 * easeOutCubic(su);
        sparkSprite.scale.set(ss, ss, 1);
        if (su >= 1) { sparkSprite.visible = false; sparkState = null; }
      }

      // Pick & Cheers timeline: keyed to the VMD's own elapsed time when that
      // motion is running, otherwise to frame delta so the flow never stalls.
      if (timeline && !timeline.finished && !timelineHold) {
        var tl = timeline;
        var live = null;
        var api = window.sparkleMMD;
        if (!tl.autoAdvance && api && typeof api.getCurrentMotion === 'function') {
          try { live = api.getCurrentMotion(); } catch (_) { live = null; }
          if (live && live.id && (live.id === tl.motionId || String(live.id).indexOf(tl.motionId) === 0)) {
            if (!live.status || live.status === 'playing') {
              tl.motionSeen = true;
              var mt = Number(live.time) || 0;
              if (mt > tl.time) tl.time = mt;
            }
          } else if (tl.motionSeen) {
            tl.motionEnded = true;
          }
        }
        if (tl.autoAdvance) {
          tl.time += dt * tl.speed;
        } else if (!tl.motionSeen) {
          // While the VMD is still loading, hold the clock for a short grace
          // period so events stay keyed to the VMD's own elapsed seconds. If the
          // motion never starts (load failure / 3D off), fall back to wall clock.
          if (now - tl.startedPerf > 1800) tl.time += dt * tl.speed;
        }
        advanceTimelineTo(tl.time);
        if (tl.motionEnded) advanceTimelineTo(tl.duration);
      }

      // v3.1 — Sữa Hanabi timeline (glass on wrist, stream on 左胸, liquid fill).
      stepHanabi(now, dt);
    } else {
      if (handAttached) detachHand();
      if (hanabi) clearHanabiTimeline();
    }
  }

  // ─────────────────────────── QA helpers / public API ───────────────────────────

  function getSlotScreenPoint(slot, liftDelta) {
    slot = Math.floor(Number(slot));
    if (!THREE || !slotMounts[slot]) return null;
    var camera = currentCameraSafe();
    var canvas = canvasEl || getCanvas();
    if (!camera || !canvas || !slotMounts[slot].present) return null;
    try { barRoot.updateMatrixWorld(true); } catch (_) {}
    var v = new THREE.Vector3();
    slotMounts[slot].root.getWorldPosition(v);
    v.y += 0.55 + (Number(liftDelta) || 0);
    var proj = v.clone().project(camera);
    var rect = canvas.getBoundingClientRect();
    return {
      slot: slot,
      x: rect.left + (proj.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-proj.y * 0.5 + 0.5) * rect.height,
      ndc: [proj.x, proj.y, proj.z],
      inView: proj.z > -1 && proj.z < 1 && Math.abs(proj.x) <= 1 && Math.abs(proj.y) <= 1
    };
  }

  function getDebugState() {
    var slots = [];
    for (var i = 0; i < slotMounts.length; i++) {
      var m = slotMounts[i];
      slots.push({
        slot: i, present: !!m.present, visible: !!(m.present && m.root.visible), type: m.currentType,
        modelVisible: {
          mystery: !!(m.models.mystery && m.models.mystery.visible),
          fire: !!(m.models.fire && m.models.fire.visible),
          peach: !!(m.models.peach && m.models.peach.visible)
        },
        label: m.label ? m.label.text : '', sub: m.label ? m.label.sub : '', tone: m.label ? m.label.tone : '',
        hovered: !!m.hovered, targetable: !!m.targetable, selected: !!m.selected, preview: !!m.preview,
        lift: Math.round(m.lift * 1000) / 1000, liftTarget: m.liftTarget,
        ringVisible: !!(m.ring && m.ring.visible),
        ringColor: m.ring ? ('#' + m.ring.material.color.getHexString()) : '',
        glassWorldPos: m.root ? [m.root.position.x, m.root.position.y, m.root.position.z] : null,
        baseLocalPos: m.localPos ? m.localPos.slice() : null,
        flying: !!(shuffleAnim && m.root && (Math.abs(m.root.position.x - m.localPos[0]) > 1e-4 || Math.abs(m.root.position.y - m.localPos[1]) > 1e-4 || Math.abs(m.root.position.z - m.localPos[2]) > 1e-4))
      });
    }
    var hand = getHandAttachInfo();
    return {
      loaded: !!loaded, active: !!active, configSource: configSource, loadError: loadError,
      loading: !loaded && !!loadPromise, glbLoads: loaded ? 7 : 0, frameCount: frameCount,
      cfg: cfg ? clone(cfg) : null,
      poolStats: clone(poolStats),
      rootInScene: !!(barRoot && barRoot.parent), rootVisible: !!(barRoot && barRoot.visible),
      baseMode: activeBaseMode, trayEnabled: activeBaseMode === 'tray',
      base: {
        mode: activeBaseMode,
        matVisible: !!(matGroup && matGroup.visible),
        trayVisible: !!(trayGroup && trayGroup.visible),
        pos: (activeBaseMode === 'tray' ? cfg.tray.pos : cfg.matPos).slice(),
        surfaceY: getBaseSurfaceY(activeBaseMode)
      },
      interactive: !!interactive, targeting: targeting ? clone(targeting) : null,
      hoverSlot: lastHoveredSlot, pointerBound: pointerBound,
      shuffle: shuffleAnim ? {
        active: true, deferredView: !!pendingShuffleView, durationMs: Math.round(shuffleAnim.dur * 1000),
        t: Math.round(shuffleAnim.t * 1000) / 1000,
        progress: Math.round(clamp01(shuffleAnim.t / shuffleAnim.dur) * 1000) / 1000,
        moves: shuffleAnim.list.map(function (it) { return { from: it.from, to: it.to, glass: it.glass, abv: it.abv }; })
      } : { active: false, deferredView: !!pendingShuffleView },
      shake: shakeAnim ? {
        active: true, deferredView: !!pendingShakeView, durationMs: Math.round(shakeAnim.dur * 1000),
        t: Math.round(shakeAnim.t * 1000) / 1000,
        progress: Math.round(clamp01(shakeAnim.t / shakeAnim.dur) * 1000) / 1000
      } : { active: false, deferredView: !!pendingShakeView },
      slots: slots,
      hand: hand,
      player: {
        visible: !!(playerRoot && playerRoot.visible),
        type: playerRoot ? (playerModels.mystery.visible ? 'mystery' : (playerModels.fire.visible ? 'fire' : 'peach')) : '',
        label: playerLabel ? playerLabel.text : '', sub: playerLabel ? playerLabel.sub : '',
        position: playerRoot ? [playerRoot.position.x, playerRoot.position.y, playerRoot.position.z] : null,
        tweening: !!pickTween
      },
      timeline: getTimelineState(),
      hanabi: getHanabiState(),
      lastPick: lastPick ? clone(lastPick) : null,
      lastReveal: lastReveal ? clone(lastReveal) : null,
      lastClink: lastClink ? clone(lastClink) : null,
      sparkVisible: !!(sparkSprite && sparkSprite.visible),
      lastHiddenReason: lastHiddenReason
    };
  }

  function getObjects() {
    return {
      root: barRoot, matGroup: matGroup, trayGroup: trayGroup, hand: handRoot, player: playerRoot,
      spark: sparkSprite, slotMounts: slotMounts.slice(), sources: sources,
      hanabiGlass: hanabiGlassRoot, hanabiLiquid: hanabiLiquidNode, milkStream: hanabiStreamRoot
    };
  }

  function disposeAll() {
    deactivate('dispose');
    try {
      function disposeTree(root) {
        if (!root) return;
        root.traverse(function (o) {
          if (!o) return;
          try { if (o.geometry && typeof o.geometry.dispose === 'function') o.geometry.dispose(); } catch (_) {}
          try {
            var mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
            for (var i = 0; i < mats.length; i++) {
              var mm = mats[i]; if (!mm) continue;
              if (mm.map && typeof mm.map.dispose === 'function') mm.map.dispose();
              if (typeof mm.dispose === 'function') mm.dispose();
            }
          } catch (_) {}
        });
      }
      disposeTree(barRoot);
      disposeTree(handRoot);
      if (hanabiGlassRoot && hanabiGlassRoot.parent) hanabiGlassRoot.parent.remove(hanabiGlassRoot);
      if (hanabiStreamRoot && hanabiStreamRoot.parent) hanabiStreamRoot.parent.remove(hanabiStreamRoot);
      for (var i = 0; i < slotMounts.length; i++) {
        var m = slotMounts[i];
        try { if (m.ring) m.ring.geometry.dispose(); } catch (_) {}
      }
      if (playerRoot && playerRoot.parent) playerRoot.parent.remove(playerRoot);
      if (handRoot && handRoot.parent) handRoot.parent.remove(handRoot);
      if (sparkSprite && sparkSprite.parent) sparkSprite.parent.remove(sparkSprite);
    } catch (_) {}
    barRoot = null; matModel = null; slotsGroup = null; slotMounts = [];
    matGroup = null; trayGroup = null; trayModel = null; activeBaseMode = 'mat';
    shuffleAnim = null; pendingShuffleView = null;
    shakeAnim = null; pendingShakeView = null; debugShakeHold = false;
    handRoot = null; handModels = { mystery: null, fire: null, peach: null };
    hanabi = null; hanabiHold = false;
    hanabiGlassRoot = null; hanabiLiquidNode = null; hanabiStreamRoot = null;
    playerRoot = null; playerModels = { mystery: null, fire: null, peach: null }; playerLabel = null;
    sparkSprite = null; sparkState = null;
    sources = { mat: null, tray: null, mystery: null, fire: null, peach: null, hanabiGlass: null, milkStream: null };
    lastView = [];
    loaded = false; loadedOnce = false; loadPromise = null; loadError = '';
    return true;
  }

  function hideAll(reason) { return deactivate(reason || 'hide_all'); }

  // Register the public global immediately so the game controller can call in.
  window.sparkleFoolsProps = {
    CFG: CFG, FALLBACK: FALLBACK, HOVER_LIFT: HOVER_LIFT, PICK_TWEEN_SEC: PICK_TWEEN_SEC,
    GLASS_COLOR: GLASS_COLOR,
    ensureLoaded: ensureLoaded, activate: activate, deactivate: deactivate, hideAll: hideAll, disposeAll: disposeAll,
    isLoaded: function () { return !!loaded; }, isActive: function () { return !!active; },
    getConfig: function () { return cfg ? clone(cfg) : null; },
    getConfigSource: function () { return configSource; },
    getPoolStats: function () { return clone(poolStats); },
    syncSlots: syncSlots, hideAllSlots: hideAllSlots, setInteractive: setInteractive,
    setHoverSlot: function (slot) { return setHoverSlot(slot); },
    raycastAtClient: raycastAtClient, getSlotScreenPoint: getSlotScreenPoint,
    pickToPlayer: pickToPlayer, revealPlayerGlass: revealPlayerGlass, hidePlayerGlass: hidePlayerGlass,
    attachHand: attachHand, setHandKind: setHandKind, detachHand: detachHand, getHandAttachInfo: getHandAttachInfo,
    startTimeline: startTimeline, clearTimeline: clearTimeline, getTimeline: getTimelineState,
    playShuffle: playShuffle, finishShuffle: finishShuffle, isShuffling: function () { return !!shuffleAnim; },
    debugHoldShuffle: function (hold) { debugShuffleHold = !!hold; return debugShuffleHold; },
    debugStepShuffle: debugStepShuffle,
    playShake: playShake, finishShake: finishShake, isShaking: function () { return !!shakeAnim; },
    debugHoldShake: function (hold) { debugShakeHold = !!hold; return debugShakeHold; },
    debugStepShake: debugStepShake,
    setBaseMode: setBaseMode, setTrayEnabled: setTrayEnabled, getBaseMode: getBaseMode,
    getBaseSlots: function (mode) { return getBaseSlots(mode).map(function (p) { return p.slice(); }); },
    debugAdvanceTimeline: debugAdvanceTimeline, debugHoldTimeline: debugHoldTimeline, playClinkSpark: playClinkSpark, hideSpark: hideSpark,
    // v3.1 — Sữa Hanabi (Hanabi's Milk) props timeline.
    startHanabiTimeline: startHanabiTimeline, clearHanabiTimeline: clearHanabiTimeline, getHanabi: getHanabiState,
    debugAdvanceHanabi: debugAdvanceHanabi, debugHoldHanabi: debugHoldHanabi,
    getDebugState: getDebugState, getObjects: getObjects, getLastHoverEventSlot: function () { return lastHoverEmit; }
  };
})();

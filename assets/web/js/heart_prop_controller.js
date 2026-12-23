/* Sparkle — Heart_Prop palm prop controller (Guess Which Hand / Đoán Tay)
 * ------------------------------------------------------------------
 * Loads ONE reusable Heart_Prop.glb instance via GLTFLoader and re-parents it
 * to Sparxie's wrist bone (左手首 / 右手首) using the exact local position +
 * quaternion from heart_attach_config.json (threejs_glb_* fields for .glb).
 *
 * Visibility rules:
 *   - Hidden by default (Idle, RPS, closed-fist phases, wrong guess, panel
 *     closed, round ended, model switched/disposed).
 *   - On a correct guess the guess module calls startReveal(secretHand):
 *       t = 0.00s : hidden, attached to palm bone
 *       t = 0.72s : visible, elastic pop-in scale 0.01 -> 1.15 -> 1.0 over 0.22s
 *       0.94s..   : gentle world-vertical hover/bob ±0.08 + slow local-Y spin
 *       1.62s..   : smooth scale down to 0
 *       t = 1.85s : scale 0, visible = false
 *
 * Public API:
 *   window.attachHeartToHand('left' | 'right')
 *   window.sparkleHeartProp.{ensureLoaded, attachHeartToHand, startReveal,
 *                            reveal, hide, reset, getState, getConfig}
 *   window.heartProp (the THREE.Group instance once loaded)
 */
(function () {
  'use strict';

  if (window.__sparkleHeartPropInstalled) return;
  window.__sparkleHeartPropInstalled = true;

  var CFG = {
    assetBase: '/assets/mmd/Sparxie/heart/',
    glbUrl: '/assets/mmd/Sparxie/heart/Heart_Prop.glb',
    configUrl: '/assets/mmd/Sparxie/heart/heart_attach_config.json',
    propKind: 'glb',
    bones: {
      left: { jp: '左手首', en: 'wrist_L' },
      right: { jp: '右手首', en: 'wrist_R' }
    },
    // Fallback = exact threejs_glb_* values from heart_attach_config.json.
    fallbackAttachments: {
      right: {
        pos: [-0.2199, -0.5615, -0.0151],
        quat: [0.58528, -0.25578, 0.7024, 0.31409],
        scale: [1, 1, 1]
      },
      left: {
        pos: [0.2199, -0.5615, -0.0151],
        quat: [-0.58528, -0.25578, 0.7024, -0.31409],
        scale: [1, 1, 1]
      }
    },
    // Reveal timeline, seconds relative to startReveal() / reveal VMD start.
    revealAtSec: 0.72,
    popDurationSec: 0.22,
    popStartScale: 0.01,
    popPeakScale: 1.15,
    popEndScale: 1.0,
    popPeakAt: 0.6,            // fraction of the pop window where 1.15 peaks
    hideStartSec: 1.62,        // begin smooth shrink while arm lowers to Idle
    hideEndSec: 1.85,          // scale reaches 0 and visible = false here
    bobAmplitude: 0.08,        // ± MMD units, world-vertical hover
    bobPeriodSec: 0.82,
    spinSpeedRadPerSec: 1.2    // slow local-Y spin
  };

  var THREE = null;
  var heartProp = null;        // THREE.Group: the single reusable instance
  var innerModel = null;
  var attachCfg = null;        // normalized { left:{pos,quat,scale,...}, right:{...} }
  var attachConfigRaw = null;
  var configSource = 'fallback';
  var loadPromise = null;
  var loadedOnce = false;
  var loadError = '';

  var attachedHand = '';
  var attachedBone = null;
  var attachedBoneName = '';
  var basePos = null;
  var baseQuat = null;
  var baseScale = null;

  var revealToken = 0;
  var revealHand = '';
  var revealMotionId = '';
  var revealStartPerf = 0;
  var revealActive = false;
  var revealMotionSynced = false;
  var phase = 'hidden';        // hidden | waiting | popping | holding | hiding
  var scaleFactor = 0;
  var bobOffset = 0;
  var spinAngle = 0;
  var lastHiddenReason = '';
  var lastRevealRequest = null;
  var hookAttached = false;

  var _tmpQuat = null;
  var _tmpSpin = null;
  var _tmpOff = null;
  var _yAxis = null;

  window.heartProp = null;

  // ─────────────────────────── Small math helpers ───────────────────────────

  function clamp01(v) {
    return v < 0 ? 0 : (v > 1 ? 1 : v);
  }

  function easeOutCubic(u) {
    u = clamp01(u);
    var f = 1 - u;
    return 1 - f * f * f;
  }

  function easeInOutCubic(u) {
    u = clamp01(u);
    return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
  }

  function popScaleAt(u) {
    u = clamp01(u);
    var peakU = Math.min(0.95, Math.max(0.05, CFG.popPeakAt));
    if (u <= peakU) {
      var k = easeOutCubic(u / peakU);
      return CFG.popStartScale + (CFG.popPeakScale - CFG.popStartScale) * k;
    }
    var k2 = easeInOutCubic((u - peakU) / (1 - peakU));
    return CFG.popPeakScale + (CFG.popEndScale - CFG.popPeakScale) * k2;
  }

  // ─────────────────────────── Config ───────────────────────────

  function toNumArray(value, fallback) {
    if (!Array.isArray(value) || value.length !== fallback.length) return fallback.slice();
    var out = [];
    for (var i = 0; i < value.length; i++) {
      var n = Number(value[i]);
      if (!isFinite(n)) return fallback.slice();
      out.push(n);
    }
    return out;
  }

  function isHand(hand) {
    return hand === 'left' || hand === 'right';
  }

  function normalizeAttachments(raw) {
    var out = {};
    ['left', 'right'].forEach(function (hand) {
      var fb = CFG.fallbackAttachments[hand];
      var src = (raw && raw.attachments && raw.attachments[hand]) || {};
      // GLB uses threejs_glb_* (handedness already converted for three.js);
      // a PMX prop would use mmd_pmx_* instead.
      var posKey = CFG.propKind === 'glb' ? 'threejs_glb_local_pos' : 'mmd_pmx_local_pos';
      var quatKey = CFG.propKind === 'glb' ? 'threejs_glb_local_quat' : 'mmd_pmx_local_quat';
      out[hand] = {
        pos: toNumArray(src[posKey], fb.pos),
        quat: toNumArray(src[quatKey], fb.quat),
        scale: toNumArray(src.recommended_scale, fb.scale),
        parent_bone_jp: String(src.parent_bone_jp || CFG.bones[hand].jp),
        parent_bone_en: String(src.parent_bone_en || CFG.bones[hand].en)
      };
    });
    return out;
  }

  // ─────────────────────────── Loader (single instance, cached) ───────────────────────────

  function loadHeartProp() {
    if (heartProp) return Promise.resolve(heartProp);
    if (loadPromise) return loadPromise;
    loadPromise = (async function () {
      var rawCfg = null;
      try {
        var resp = await fetch(CFG.configUrl, { cache: 'no-cache' });
        if (resp && resp.ok) rawCfg = await resp.json();
      } catch (_) { /* fallback values below keep the prop usable */ }
      attachConfigRaw = rawCfg;
      attachCfg = normalizeAttachments(rawCfg);
      configSource = rawCfg ? 'json' : 'fallback';

      try {
        var three = window.THREE || null;
        if (!three) three = await import('three');
        if (!window.THREE) window.THREE = three;
        var gltfMod = await import('three/addons/loaders/GLTFLoader.js');
        var Loader = gltfMod.GLTFLoader || (gltfMod.default && gltfMod.default.GLTFLoader);
        if (!Loader) throw new Error('gltf_loader_unavailable');
        var loader = new Loader();
        var gltf = await new Promise(function (resolve, reject) {
          loader.load(CFG.glbUrl, resolve, undefined, reject);
        });
        var inner = gltf && (gltf.scene || (gltf.scenes && gltf.scenes[0]));
        if (!inner) throw new Error('gltf_empty_scene');

        THREE = three;
        var root = new three.Group();
        root.name = 'Heart_Prop';
        root.visible = false;
        root.userData.sparkleHeartProp = true;
        root.userData.propKind = 'glb';
        root.userData.assetUrl = CFG.glbUrl;
        inner.name = inner.name || 'Heart_Prop_Model';
        innerModel = inner;
        inner.traverse(function (o) {
          if (o && o.isMesh) {
            o.frustumCulled = false;
            o.castShadow = false;
            o.receiveShadow = false;
          }
        });
        root.add(inner);

        // Default transform before the first attachHeartToHand().
        basePos = new three.Vector3().fromArray(attachCfg.right.pos);
        baseQuat = new three.Quaternion().fromArray(attachCfg.right.quat);
        baseScale = new three.Vector3().fromArray(attachCfg.right.scale);
        root.position.copy(basePos);
        root.quaternion.copy(baseQuat);
        root.scale.copy(baseScale).multiplyScalar(CFG.popStartScale);

        heartProp = root;
        window.heartProp = root;
        loadedOnce = true;
        loadError = '';
        try {
          window.dispatchEvent(new CustomEvent('sparkle:heart-prop-loaded', {
            detail: {
              url: CFG.glbUrl,
              propKind: CFG.propKind,
              configSource: configSource,
              reused: true
            }
          }));
        } catch (_) {}
        return root;
      } catch (err) {
        loadError = String(err && err.message ? err.message : err);
        loadPromise = null; // allow a retry on the next reveal
        throw err;
      }
    })();
    return loadPromise;
  }

  function ensureLoaded() {
    return loadHeartProp();
  }

  // ─────────────────────────── Bone lookup / attach ───────────────────────────

  function currentMeshSafe() {
    var api = window.sparkleMMD;
    if (!api) return null;
    try {
      if (typeof api.isLoaded === 'function' && !api.isLoaded()) return null;
      var model = typeof api.getCurrentModel === 'function' ? api.getCurrentModel() : null;
      return (model && model.mesh) || null;
    } catch (_) {
      return null;
    }
  }

  function getHandBone(hand) {
    if (!isHand(hand)) return null;
    var mesh = currentMeshSafe();
    var skel = mesh && mesh.skeleton;
    var bones = skel && skel.bones;
    if (!bones || !bones.length) return null;
    var att = attachCfg && attachCfg[hand];
    var names = [
      att && att.parent_bone_jp,
      att && att.parent_bone_en,
      CFG.bones[hand].jp,
      CFG.bones[hand].en
    ];
    var i, n, name;
    for (n = 0; n < names.length; n++) {
      name = names[n];
      if (!name) continue;
      for (i = 0; i < bones.length; i++) {
        var b = bones[i];
        if (!b) continue;
        if (b.name === name || (b.userData && b.userData.name === name)) return b;
      }
    }
    // Tolerant fallback for runtimes that suffix/prefix bone names.
    for (n = 0; n < names.length; n++) {
      name = names[n];
      if (!name) continue;
      for (i = 0; i < bones.length; i++) {
        var b2 = bones[i];
        if (b2 && typeof b2.name === 'string' && b2.name.indexOf(name) !== -1) return b2;
      }
    }
    return null;
  }

  function isBoneInCurrentModel(bone) {
    if (!bone) return false;
    var mesh = currentMeshSafe();
    var bones = mesh && mesh.skeleton && mesh.skeleton.bones;
    if (!bones) return false;
    for (var i = 0; i < bones.length; i++) {
      if (bones[i] === bone) return true;
    }
    return false;
  }

  // Reparent the single reusable Heart_Prop instance to Sparxie's wrist bone
  // and apply the exact local pos/quat from heart_attach_config.json.
  async function attachHeartToHand(hand) {
    if (!isHand(hand)) throw new Error('invalid_hand: ' + String(hand));
    if (!heartProp) await loadHeartProp();
    if (!heartProp || !THREE) return null;
    if (!attachCfg) attachCfg = normalizeAttachments(null);
    var bone = getHandBone(hand);
    if (!bone) return null;
    var att = attachCfg[hand];

    // Object3D.add() also removes from the previous wrist bone (re-parent).
    if (heartProp.parent !== bone) {
      try { if (heartProp.parent) heartProp.parent.remove(heartProp); } catch (_) {}
      bone.add(heartProp);
    }

    attachedHand = hand;
    attachedBone = bone;
    attachedBoneName = bone.name || att.parent_bone_jp;
    basePos = new THREE.Vector3().fromArray(att.pos);
    baseQuat = new THREE.Quaternion().fromArray(att.quat);
    baseScale = new THREE.Vector3().fromArray(att.scale);
    heartProp.position.copy(basePos);
    heartProp.quaternion.copy(baseQuat);
    var s = revealActive ? Math.max(CFG.popStartScale, scaleFactor) : CFG.popStartScale;
    heartProp.scale.copy(baseScale).multiplyScalar(s);

    try { bone.updateWorldMatrix(true, false); } catch (_) {}
    try { heartProp.updateMatrixWorld(true); } catch (_) {}

    return {
      hand: hand,
      bone: attachedBoneName,
      parent: bone,
      localPos: basePos.toArray(),
      localQuat: [baseQuat.x, baseQuat.y, baseQuat.z, baseQuat.w],
      scale: baseScale.toArray(),
      inScene: isBoneInCurrentModel(bone)
    };
  }

  // ─────────────────────────── Timeline / frame hook ───────────────────────────

  function applyHeartTransform(bob, s, spin) {
    if (!heartProp || !THREE || !attachedBone || !basePos || !baseQuat || !baseScale) return;
    if (!_tmpQuat) {
      _tmpQuat = new THREE.Quaternion();
      _tmpSpin = new THREE.Quaternion();
      _tmpOff = new THREE.Vector3();
      _yAxis = new THREE.Vector3(0, 1, 0);
    }
    if (bob) {
      // World-vertical hover converted into the wrist bone's local space.
      attachedBone.getWorldQuaternion(_tmpQuat);
      _tmpQuat.invert();
      _tmpOff.set(0, bob, 0).applyQuaternion(_tmpQuat);
      heartProp.position.copy(basePos).add(_tmpOff);
    } else {
      heartProp.position.copy(basePos);
    }
    _tmpSpin.setFromAxisAngle(_yAxis, spin || 0);
    heartProp.quaternion.copy(baseQuat).multiply(_tmpSpin);
    heartProp.scale.copy(baseScale).multiplyScalar(s);
  }

  function detachHook() {
    if (!hookAttached) return;
    var api = window.sparkleMMD;
    if (api && typeof api.removeFrameHook === 'function') {
      try { api.removeFrameHook(updateHeartFrame); } catch (_) {}
    }
    hookAttached = false;
  }

  function attachHook() {
    var api = window.sparkleMMD;
    if (api && typeof api.addFrameHook === 'function') {
      try { hookAttached = !!api.addFrameHook(updateHeartFrame); } catch (_) {}
    }
  }

  // Put the single prop back into its resting state (hidden, zero scale,
  // detached) without touching the reveal token / lastHiddenReason.
  function parkHeartHidden() {
    if (!heartProp) return;
    heartProp.visible = false;
    if (THREE) heartProp.scale.set(0, 0, 0);
    try { if (heartProp.parent) heartProp.parent.remove(heartProp); } catch (_) {}
    attachedHand = '';
    attachedBone = null;
    attachedBoneName = '';
  }

  function hideHeartProp(reason) {
    revealToken++;
    var wasVisible = !!(heartProp && heartProp.visible);
    revealActive = false;
    revealMotionSynced = false;
    phase = 'hidden';
    revealHand = '';
    revealMotionId = '';
    scaleFactor = 0;
    bobOffset = 0;
    spinAngle = 0;
    // Detach from the wrist so it can never poke out on an old hand/model.
    parkHeartHidden();
    detachHook();
    lastHiddenReason = reason || 'reset';
    if (wasVisible) {
      try {
        window.dispatchEvent(new CustomEvent('sparkle:heart-hidden', {
          detail: { reason: lastHiddenReason, at: performance.now() }
        }));
      } catch (_) {}
    }
    return wasVisible;
  }

  function startHeartReveal(hand, opts) {
    if (!isHand(hand)) return Promise.resolve(false);
    opts = opts || {};
    var token = ++revealToken;
    revealHand = hand;
    revealMotionId = String(opts.motionId || opts.revealMotionId || '');
    revealStartPerf = (typeof opts.startedAt === 'number' && isFinite(opts.startedAt))
      ? opts.startedAt
      : performance.now();
    revealActive = true;
    revealMotionSynced = false;
    phase = 'waiting';
    scaleFactor = CFG.popStartScale;
    bobOffset = 0;
    spinAngle = 0;
    lastRevealRequest = {
      hand: hand,
      roundId: opts.roundId || 0,
      motionId: revealMotionId,
      startedAt: revealStartPerf
    };
    if (heartProp) {
      heartProp.visible = false;
      if (THREE) heartProp.scale.set(0, 0, 0);
    }
    attachHook();

    // Same instance is re-parented to the target wrist bone.
    return attachHeartToHand(hand).then(function (info) {
      if (token !== revealToken) {
        // A hide/newer reveal cancelled this pending attach while it awaited.
        // If nothing newer is active, park the prop again without clobbering
        // the hide reason (e.g. panel_close / rps_panel).
        if (!revealActive) {
          parkHeartHidden();
          detachHook();
        } else if (attachedHand !== revealHand) {
          // A newer reveal started while this stale attach was awaiting the
          // asset: move the single prop onto the newer reveal's hand.
          try { attachHeartToHand(revealHand); } catch (_) {}
        }
        return false;
      }
      if (!info) {
        hideHeartProp('no_hand_bone');
        return false;
      }
      // Keep a tight attachment: mark that the same frame hook is active.
      attachHook();
      return true;
    }, function (err) {
      if (token === revealToken) {
        loadError = String(err && err.message ? err.message : err);
        hideHeartProp('attach_failed');
      }
      return false;
    });
  }

  function updateHeartFrame(dt, now) {
    if (!heartProp || !THREE) return;
    if (typeof now !== 'number' || !isFinite(now)) now = performance.now();
    if (!revealActive) {
      if (heartProp.visible) heartProp.visible = false;
      return;
    }
    if (!attachedBone || !attachedHand || attachedHand !== revealHand) {
      heartProp.visible = false;
      return;
    }
    // If the model was reloaded underneath us, re-attach once to the new bone.
    if (!isBoneInCurrentModel(attachedBone)) {
      var newBone = getHandBone(revealHand);
      if (!newBone) {
        hideHeartProp('bone_missing');
        return;
      }
      attachedBone = newBone;
      attachedBoneName = newBone.name || attachedBoneName;
      if (heartProp.parent !== newBone) newBone.add(heartProp);
    }

    var t = Math.max(0, (now - revealStartPerf) / 1000);
    var revealAt = CFG.revealAtSec;
    var popEnd = revealAt + CFG.popDurationSec;

    if (t < revealAt) {
      phase = 'waiting';
      scaleFactor = CFG.popStartScale;
      bobOffset = 0;
      spinAngle = 0;
      heartProp.visible = false;
      applyHeartTransform(0, CFG.popStartScale, 0);
      return;
    }

    if (t >= CFG.hideEndSec) {
      phase = 'hidden';
      scaleFactor = 0;
      bobOffset = 0;
      revealActive = false;
      heartProp.visible = false;
      heartProp.scale.set(0, 0, 0);
      // Detach from the wrist at the end so the prop is fully back to its
      // reusable resting state (and can never poke out of a lowered hand).
      var endedHand = revealHand;
      parkHeartHidden();
      revealHand = '';
      revealMotionId = '';
      lastHiddenReason = 'timeline_end';
      detachHook();
      try {
        window.dispatchEvent(new CustomEvent('sparkle:heart-hidden', {
          detail: { reason: 'timeline_end', hand: endedHand, at: now }
        }));
      } catch (_) {}
      return;
    }

    heartProp.visible = true;
    var s;
    var bob = 0;
    if (t < popEnd) {
      phase = 'popping';
      var u = (t - revealAt) / CFG.popDurationSec;
      s = popScaleAt(u);
      bob = 0;
    } else if (t < CFG.hideStartSec) {
      phase = 'holding';
      s = CFG.popEndScale;
      var holdT = t - popEnd;
      bob = Math.sin((holdT * 2 * Math.PI) / CFG.bobPeriodSec) * CFG.bobAmplitude;
    } else {
      phase = 'hiding';
      var hu = (t - CFG.hideStartSec) / Math.max(0.001, CFG.hideEndSec - CFG.hideStartSec);
      var hk = easeInOutCubic(hu);
      s = CFG.popEndScale * (1 - hk);
      var holdT2 = t - popEnd;
      bob = Math.sin((holdT2 * 2 * Math.PI) / CFG.bobPeriodSec) * CFG.bobAmplitude * (1 - hk);
    }
    scaleFactor = s;
    bobOffset = bob;
    spinAngle = Math.max(0, t - revealAt) * CFG.spinSpeedRadPerSec;
    applyHeartTransform(bob, s, spinAngle);
  }

  // ─────────────────────────── State / QA API ───────────────────────────

  function getHeartState() {
    var now = performance.now();
    var elapsed = revealActive ? Math.max(0, (now - revealStartPerf) / 1000) : null;
    return {
      loaded: !!heartProp,
      loadedOnce: loadedOnce,
      loading: !!loadPromise && !heartProp,
      error: loadError,
      assetUrl: CFG.glbUrl,
      propKind: CFG.propKind,
      configUrl: CFG.configUrl,
      configSource: configSource,
      phase: phase,
      visible: !!(heartProp && heartProp.visible),
      active: !!revealActive,
      revealHand: revealHand || null,
      hand: attachedHand || null,
      attachedHand: attachedHand || null,
      parentBone: attachedBone ? attachedBone.name : null,
      attachedBoneName: attachedBoneName || null,
      attachedToCurrentModel: isBoneInCurrentModel(attachedBone),
      localPosition: heartProp ? heartProp.position.toArray() : null,
      localQuaternion: heartProp
        ? [heartProp.quaternion.x, heartProp.quaternion.y, heartProp.quaternion.z, heartProp.quaternion.w]
        : null,
      baseLocalPosition: basePos ? basePos.toArray() : null,
      baseLocalQuaternion: baseQuat ? [baseQuat.x, baseQuat.y, baseQuat.z, baseQuat.w] : null,
      scale: heartProp ? [heartProp.scale.x, heartProp.scale.y, heartProp.scale.z] : null,
      baseScale: baseScale ? baseScale.toArray() : null,
      scaleFactor: scaleFactor,
      bobOffset: bobOffset,
      spinAngle: spinAngle,
      elapsedSec: elapsed,
      revealStartedPerf: revealStartPerf || 0,
      revealMotionId: revealMotionId || '',
      lastRevealRequest: lastRevealRequest ? JSON.parse(JSON.stringify(lastRevealRequest)) : null,
      lastHiddenReason: lastHiddenReason,
      timeline: {
        revealAtSec: CFG.revealAtSec,
        popDurationSec: CFG.popDurationSec,
        popStartScale: CFG.popStartScale,
        popPeakScale: CFG.popPeakScale,
        popEndScale: CFG.popEndScale,
        hideStartSec: CFG.hideStartSec,
        hideEndSec: CFG.hideEndSec,
        bobAmplitude: CFG.bobAmplitude,
        bobPeriodSec: CFG.bobPeriodSec,
        spinSpeedRadPerSec: CFG.spinSpeedRadPerSec
      },
      attachments: attachCfg ? JSON.parse(JSON.stringify(attachCfg)) : null,
      rawConfigLoaded: !!attachConfigRaw,
      inScene: !!(heartProp && heartProp.parent),
      isSingleInstance: !!(heartProp && window.heartProp === heartProp),
      innerModelName: innerModel ? innerModel.name : '',
      inCurrentScene: !!(heartProp && currentMeshSafe() && isBoneInCurrentModel(attachedBone))
    };
  }

  // ─────────────────────────── Global safety listeners ───────────────────────────
  // The prop must be hidden outside a correct guess reveal: Idle, RPS, closed-fist
  // phases, wrong guess, round end, mini-game/panel switch, model switch/dispose.

  window.addEventListener('sparkle:mmd-loaded', function () {
    // Preload the single prop instance as soon as the 3D model is ready.
    try { loadHeartProp().then(function () {}, function () {}); } catch (_) {}
  });

  ['sparkle:mmd-model-changed', 'sparkle:mmd-disposed', 'sparkle:view-mode'].forEach(function (evt) {
    window.addEventListener(evt, function () { hideHeartProp(evt); });
  });

  window.addEventListener('sparkle:guess-panel', function (ev) {
    var d = (ev && ev.detail) || {};
    hideHeartProp(d.open ? 'panel_open' : 'panel_close');
  });

  window.addEventListener('sparkle:rps-panel', function (ev) {
    var d = (ev && ev.detail) || {};
    if (d.open) hideHeartProp('rps_panel');
  });

  window.addEventListener('sparkle:fools-panel', function (ev) {
    var d = (ev && ev.detail) || {};
    if (d.open) hideHeartProp('fools_panel');
  });

  window.addEventListener('sparkle:guess-round', function (ev) {
    var d = (ev && ev.detail) || {};
    var p = d.phase || '';
    if (p === 'start' || p === 'intro-playing' || p === 'hold' || p === 'hold-playing' ||
        p === 'guessing' || p === 'pressure' || p === 'finished') {
      hideHeartProp('round_' + p);
    } else if (p === 'chosen' || p === 'revealed') {
      if (d.outcome !== 'player_win') hideHeartProp('wrong_guess');
    }
  });

  window.addEventListener('sparkle:motion', function (ev) {
    var d = (ev && ev.detail) || {};
    if (!revealActive) return;
    var status = d.status || '';
    var id = String(d.id || '');
    if (status === 'idle') {
      hideHeartProp('motion_idle');
      return;
    }
    if (status === 'playing') {
      var isOurReveal = !!id && id.indexOf('guess_reveal_') === 0 &&
        !!revealMotionId && id === revealMotionId;
      if (!isOurReveal) { hideHeartProp('motion_replaced'); return; }
      // The reveal VMD may have needed to load before actually starting: anchor
      // the 0.72s pop timeline to the real start of playback, not to the click.
      if (revealActive && !revealMotionSynced) {
        revealMotionSynced = true;
        revealStartPerf = performance.now();
        if (lastRevealRequest) lastRevealRequest.startedAt = revealStartPerf;
      }
      return;
    }
    if (status === 'loading') {
      var isOurLoading = !!id && id.indexOf('guess_reveal_') === 0 &&
        (!revealMotionId || id === revealMotionId);
      if (!isOurLoading) hideHeartProp('motion_loading');
    }
  });

  // ─────────────────────────── Public API ───────────────────────────

  window.attachHeartToHand = attachHeartToHand;

  window.sparkleHeartProp = {
    config: CFG,
    ensureLoaded: ensureLoaded,
    load: loadHeartProp,
    attachHeartToHand: attachHeartToHand,
    startReveal: startHeartReveal,
    reveal: startHeartReveal,
    hide: hideHeartProp,
    reset: hideHeartProp,
    hideHeartProp: hideHeartProp,
    getHeartProp: function () { return heartProp; },
    getState: getHeartState,
    getConfig: function () { return attachCfg ? JSON.parse(JSON.stringify(attachCfg)) : null; }
  };
})();

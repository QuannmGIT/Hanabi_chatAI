/**
 * Sparkle MMD 3D controller (SparkleRust standalone)
 * ------------------------------------------------------------------
 * Renders the Sparxie MMD model (/assets/mmd/Sparxie/Sparxie.pmx) with
 * three.js + @moeru/three-mmd for the Sparkle desktop companion.
 *
 * RAM / VRAM optimisations:
 *  - three.js & three-mmd are dynamically imported only when 3D is used.
 *  - Outfit atlas textures (Succubus / Undead / Phoenix / Mahiru hair) are
 *    NOT loaded with the PMX: they are deferred to a 1x1 placeholder and
 *    the outfit panel loads only the currently worn set (~50 MB decoded
 *    instead of ~247 MB).
 *  - PMX has 228 full-mesh vertex morphs. @moeru/three-mmd expands each one
 *    into a full vertex buffer (~726 MB RAM + ~1 GB GPU morph texture in
 *    three r180). We strip those arrays immediately and replace them with a
 *    sparse CPU morph system (~10 MB) that only touches vertices belonging
 *    to active morphs. Slider / expression / lip-sync behaviour is preserved
 *    through the standard mesh.morphTargetDictionary / morphTargetInfluences
 *    interface (via a Proxy).
 *  - dispose() releases renderer, geometries, materials, textures and the
 *    WebGL context (forced context loss) when switching back to 2D.
 *  - The render loop is paused while hidden, in 2D mode or while disposed.
 */
(function () {
  'use strict';

  if (window.__sparkleMmdControllerInstalled) return;
  window.__sparkleMmdControllerInstalled = true;

  // Sparxie Face Rig v2 (297 xương + 4 master face controller + nhóm morph Exp_01..18).
  // Bản cũ /assets/mmd/Sparxie/Sparxie.pmx vẫn giữ làm dự phòng.
  var MODEL_URL = '/assets/mmd/Sparxie/Sparxie_FaceRig.pmx';
  var TEX_DIR = '/assets/mmd/Sparxie/tex/';
  var ANIM_DIR = '/assets/mmd/Sparxie/anim/';
  var EVANESCIA_MODEL_URL = '/assets/mmd/Evanescia/Evanescia.pmx?v=5';
  var IDLE_ANIMS = ['wait01.vmd', 'wait02.vmd', 'wait03.vmd', 'wait04.vmd', 'wait05.vmd'];
  // Idle riêng của Evanescia (tự dựng, không lấy từ Sparxie): đứng điềm tĩnh,
  // hai tay đặt nhẹ trước bụng, thở chậm + nghiêng đầu nhẹ. Các wait0x giữ lại
  // làm dự phòng nếu file riêng không tải được.
  var EVANESCIA_IDLE_ANIMS = ['eva_idle01.vmd', 'wait01.vmd', 'wait02.vmd', 'wait03.vmd', 'wait04.vmd', 'wait05.vmd'];
  var HOLD_POSE_KEY = 'sparkle_rust_hold_pose_v1';
  var CAM_KEY = 'sparkle_rust_mmd_cam_v1';
  var CHAR_POS_KEY = 'sparkle_rust_mmd_pivot_v1';
  var ROTATE_YAW_SPEED = 0.012;   // rad per pixel of horizontal drag (≈523px per full turn)
  var ROTATE_PITCH_SPEED = 0.006; // rad per pixel of vertical drag (3D tilt)
  var ROTATE_PITCH_LIMIT = 0.9;   // clamp X-axis tilt so the model never flips upside-down
  // Zoom / free-move limits: allow close-up inspection (dist 12) up to very far
  // (dist 320), and dragging the character up to ~6 screens away in each axis.
  var CAM_DIST_MIN = 12;
  var CAM_DIST_MAX = 320;
  var CAM_DIST_DEFAULT = 70;
  var CHAR_MOVE_LIMIT_FACTOR = 6;
  var DEFAULT_BRIGHTNESS_BASE = { ambient: 4.5, directional: 2.5, exposure: 1.25 };

  // Deferred outfit atlases -> 1x1 white placeholder (panel swaps them on demand).
  var DEFERRED_TEX_RE = /\/(?:succubus_(?:black|white)|Atlas_Undead(?:_Black|_Gold|_Red)?(?:_Trans)?|Atlas_Phoenix|mahiru_hair|fox|fox_cape)\.png(?:[?#].*)?$/i;
  var PLACEHOLDER_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=';

  // Emotion -> MMD morphs (only one complete expression at a time).
  var EMOTION_MORPHS = {
    happy: { 'Emo_Sparxie_00_Ani_PhotoGraph_Gentle': 1 },
    wink: { 'ウィンク': 1 },
    smug: { 'にやり': 1 },
    starry: { 'Emo_Sparxie_00_Ani_Idleshow': 1, 'にこり': 0.35 },
    surprised: { 'Emo_Sparxie_00_Ani_PhotoGraph_Surprise': 1 },
    shy: { 'Emo_Sparxie_00_Ani_PhotoGraph_Shy': 1 },
    angry: { 'Emo_Sparxie_00_Ani_PhotoGraph_Angry': 1 },
    sad: { 'Emo_Sparxie_00_Ani_PhotoGraph_Trouble': 1 },
    neutral: {}
  };
  var EMOTION_FALLBACKS = {
    happy: { 'にこり': 1, '笑い': 0.5 },
    wink: { 'ウィンク右': 1 },
    smug: { 'にやり': 1, 'にこり': 0.5 },
    starry: { 'にこり': 1, '笑い': 0.6 },
    surprised: { 'びっくり': 1 },
    shy: { 'にこり': 0.7, 'まばたき': 0.3 },
    angry: { '怒り': 1 },
    sad: { '困る': 1 },
    neutral: {}
  };
  var MOUTH_POSES = {
    mouth_a: { key: 'mouth_a', open: 0.85, form: 0.75, morph: 'あ', weight: 0.85 },
    mouth_ie: { key: 'mouth_ie', open: 0.6, form: 0.9, morph: 'い', weight: 0.8 },
    mouth_ou: { key: 'mouth_ou', open: 0.75, form: -0.9, morph: 'お', weight: 0.8 }
  };

  // Multi-model registry. Sparkle (Sparxie) is the default and keeps all of
  // the original atlas/morph/expression configuration; Evanescia is the second
  // 3D model (Evanescia + Lunar Blossoming / Lingerie packs).
  var MODELS = {
    sparkle: {
      key: 'sparkle',
      url: MODEL_URL,
      configName: 'Sparxie',
      texDir: TEX_DIR,
      animDir: ANIM_DIR,
      idleAnims: IDLE_ANIMS,
      deferredTexRe: DEFERRED_TEX_RE,
      emotionMorphs: EMOTION_MORPHS,
      emotionFallbacks: EMOTION_FALLBACKS,
      mouthPoses: MOUTH_POSES,
      mouthMorphs: true,
      faceRig: true,
      expressionsMapUrl: '/assets/mmd/Sparxie/expressions_map.json'
    },
    evanescia: {
      key: 'evanescia',
      url: EVANESCIA_MODEL_URL,
      configName: 'Evanescia',
      texDir: '/assets/mmd/Evanescia/tex/',
      animDir: '/assets/mmd/Evanescia/anim/',
      // Cache-bust VMD (server max-age=1 day). Bump when VMDs change.
      animVer: '7',
      idleAnims: EVANESCIA_IDLE_ANIMS,
      deferredTexRe: null,
      emotionMorphs: {},
      emotionFallbacks: {},
      mouthPoses: null,
      mouthMorphs: false,
      faceRig: false,
      expressionsMapUrl: ''
    }
  };
  var activeModelKey = 'sparkle';
  function activeModel() {
    return MODELS[activeModelKey] || MODELS.sparkle;
  }

  // Expression aliases (same semantic keys as the Live2D controller).
  var EXPRESSION_ALIASES = {
    happy: ['happy', 'vui', 'smile', 'joy', 'happysmile', 'happysmile_exp'],
    wink: ['wink', 'foxwink', 'nháy mắt'],
    smug: ['smug', 'trêu', 'teasing', 'tinh nghịch'],
    starry: ['starry', 'mắt sao', 'excited'],
    surprised: ['surprised', 'surprise', 'ngạc nhiên', 'bất ngờ'],
    sad: ['sad', 'buồn'],
    angry: ['angry', 'giận'],
    shy: ['shy', 'ngại', 'ngại ngùng', 'blush'],
    neutral: ['neutral', 'bình thường', 'default', 'calm', 'idle']
  };

  var log = function () {
    var args = Array.prototype.slice.call(arguments);
    args.unshift('[SparkleMMD]');
    try { console.log.apply(console, args); } catch (_) {}
  };
  var warn = function () {
    var args = Array.prototype.slice.call(arguments);
    args.unshift('[SparkleMMD]');
    try { console.warn.apply(console, args); } catch (_) {}
  };

  // ─────────────────────────── Module state ───────────────────────────
  var THREE = null;
  var mmdModule = null;
  var OutlineEffect = null;
  var CCDIKSolver = null;
  var libsPromise = null;

  var renderer = null;
  var effect = null;
  var scene = null;
  var camera = null;
  var ambientLight = null;
  var directionalLight = null;
  var canvasEl = null;

  var mmd = null;
  var anim = null;
  var boundsBox = null;
  // Rest pose of the current model (captured after skel.pose()) + cached idle
  // clip so one-shot actions / dances can return to idle afterwards.
  var restPose = null;
  var idleClip = null;
  var idleClipName = '';
  var clipCache = new Map();
  var motionLoadSeq = 0;
  var currentMotion = null;
  var motionAudio = null;
  // Chuyển cảnh nối tiếp sau một one-shot VMD (vd: press_startle → hideHoldLoop)
  // và bộ đệm tạm cho cross-fade theo pose snapshot.
  var pendingChain = null;
  var fadeTmpPos = null;
  var fadeTmpQuat = null;

  var rafId = 0;
  var lastFrameAt = 0;
  var sessionGen = 0;
  var loadingPromise = null;
  var loadProgress = 0;
  var lastError = '';
  var visible = false;
  var paused = false;
  var disposedOnce = false;

  var brightnessBase = { ambient: DEFAULT_BRIGHTNESS_BASE.ambient, directional: DEFAULT_BRIGHTNESS_BASE.directional, exposure: DEFAULT_BRIGHTNESS_BASE.exposure };
  var brightnessFactor = 1.0;

  var wakePopAnim = null;
  var bounceAnim = null;

  // Expression / lip sync state
  var currentPose = 'neutral';
  var mouthPose = null;
  var exprActive = {};
  var expressionResetTimer = null;
  var holdExpression = true;
  try {
    if (localStorage.getItem(HOLD_POSE_KEY) === '0') holdExpression = false;
  } catch (_) {}
  var queuedExpression = null;
  var queuedExpressionAt = 0;

  var mouthTargetOpen = 0;
  var mouthTargetForm = 0;
  var mouthOpen = 0;
  var mouthForm = 0;
  var lastMouthWrite = { a: -1, i: -1, o: -1 };

  // Camera state: fixed front view (the old camera-orbit drag was removed in favour
  // of rotating the character itself around its belly pivot). Only zoom persists.
  var cam = { yaw: 0, pitch: 0, dist: 70 };
  try {
    var savedCam = JSON.parse(localStorage.getItem(CAM_KEY) || 'null');
    if (savedCam && typeof savedCam === 'object') {
      if (isFinite(savedCam.dist)) cam.dist = clamp(Number(savedCam.dist), CAM_DIST_MIN, CAM_DIST_MAX);
    }
  } catch (_) {}
  // 3D eye tracking (cursor gaze). The PMX rig exposes standard eyeball bones
  // (左目 / 右目) whose rest axes align with the model axes (X right, Y up,
  // Z front); rotating them makes the irises look toward the mouse cursor.
  // Model 3D: mắt giữ hướng tự nhiên theo pose idle, KHÔNG bám theo con trỏ chuột
  // (trước đây xoay xương mắt theo chuột làm 2 mắt trông lệch nhau ở một số góc).
  // Bản Live2D vẫn giữ eye-track riêng trong live2d_controller.js.
  var EYE_TRACK_ENABLED = false;
  var EYE_YAW_MAX = 0.40;   // ~23° left / right
  var EYE_PITCH_MAX = 0.24; // ~14° up / down
  var EYE_SMOOTH = 0.24;
  var eyeTargetX = 0, eyeTargetY = 0;     // desired offset from eye centre, [-1,1]
  var eyeLookX = 0, eyeLookY = 0;         // smoothed gaze offsets, [-1,1]
  var eyeLookYaw = 0, eyeLookPitch = 0;   // last applied local bone rotation (rad)
  var eyeBones = [];
  var eyeRestQuats = [];
  var eyeVecA = null, eyeVecB = null, eyeEuler = null, eyeQuat = null;
  var lookLastX = -99999, lookLastY = -99999;

  // Character pivot: mid-body / belly center (local mesh space).
  // charOffset is the user-moved pivot position in screen pixels relative to the
  // default desktop-companion layout (persisted across restarts).
  var pivotLocal = { x: 0, y: 0, z: 0 };
  var PIVOT_BONE_NAMES = ['上半身', '上半身2', '腰'];
  var PIVOT_HEIGHT_RATIO = 0.585; // fallback: belly height (58.5% up from feet)
  var charOffset = { dx: 0, dy: 0 };
  try {
    var savedPivot = JSON.parse(localStorage.getItem(CHAR_POS_KEY) || 'null');
    if (savedPivot && typeof savedPivot === 'object') {
      if (isFinite(savedPivot.dx)) charOffset.dx = Number(savedPivot.dx);
      if (isFinite(savedPivot.dy)) charOffset.dy = Number(savedPivot.dy);
    }
  } catch (_) {}
  // Interactive character rotation (radians), controlled by dragging on the
  // character: spinAngle = yaw around the vertical axis through the belly pivot,
  // charPitch = tilt around the horizontal axis through the pivot.
  var spinAngle = 0;
  var charPitch = 0;
  var rotVecA = null;
  var rotVecB = null;

  var dragRotate = null;
  var dragMove = null;
  var orbitGlobalBound = false;

  function clamp(v, lo, hi) { return Math.min(Math.max(v, lo), hi); }
  function saveCam() {
    try { localStorage.setItem(CAM_KEY, JSON.stringify({ yaw: Number(cam.yaw.toFixed(4)), pitch: Number(cam.pitch.toFixed(4)), dist: Number(cam.dist.toFixed(2)) })); } catch (_) {}
  }
  function saveCharPos() {
    try {
      localStorage.setItem(CHAR_POS_KEY, JSON.stringify({
        dx: Math.round(charOffset.dx),
        dy: Math.round(charOffset.dy)
      }));
    } catch (_) {}
  }
  // Belly / mid-body pivot in local mesh space.
  // Prefer the model's rest-pose torso bone (上半身 = upper-body/belly bone) so
  // the point sits exactly inside the character's midsection, centred in depth;
  // fall back to a geometry-derived point at the same height when the skeleton
  // uses different bone names.
  function computePivotLocal(mmdObj, geom, box) {
    var fallback = {
      x: box ? (box.min.x + box.max.x) * 0.5 : 0,
      y: box ? box.min.y + (box.max.y - box.min.y) * PIVOT_HEIGHT_RATIO : 0,
      z: 0
    };
    try {
      var mesh = mmdObj && mmdObj.mesh;
      var skel = mesh && mesh.skeleton;
      var bones = skel && skel.bones;
      if (bones && bones.length && THREE) {
        var idx = -1;
        for (var n = 0; n < PIVOT_BONE_NAMES.length && idx < 0; n++) {
          for (var b = 0; b < bones.length; b++) {
            if (bones[b] && bones[b].name === PIVOT_BONE_NAMES[n]) { idx = b; break; }
          }
        }
        if (idx >= 0) {
          var inv = skel.boneInverses && skel.boneInverses[idx];
          if (inv) {
            // boneInverses[idx] is the inverse bind matrix in mesh space, so its
            // inverse translation is the rest-pose bone position (unaffected by
            // the idle animation currently playing).
            var bind = new THREE.Matrix4().copy(inv).invert();
            var v = new THREE.Vector3().setFromMatrixPosition(bind);
            if (isFinite(v.x) && isFinite(v.y) && isFinite(v.z)) {
              return { x: v.x, y: v.y, z: v.z };
            }
          }
        }
      }
    } catch (_) {}
    try {
      if (!geom || !box) return fallback;
      var pos = geom.attributes && geom.attributes.position;
      if (!pos || !pos.count) return fallback;
      var height = Math.max(box.max.y - box.min.y, 0.001);
      var targetY = box.min.y + height * PIVOT_HEIGHT_RATIO;
      var cx = (box.min.x + box.max.x) * 0.5;
      var band = height * 0.02;
      var maxHalfX = Math.max(0.25, height * 0.07);
      var sumZ = 0, countZ = 0;
      for (var i = 0; i < pos.count; i++) {
        if (Math.abs(pos.getY(i) - targetY) <= band && Math.abs(pos.getX(i) - cx) <= maxHalfX) {
          sumZ += pos.getZ(i);
          countZ++;
        }
      }
      if (countZ > 0 && isFinite(sumZ)) {
        return { x: cx, y: targetY, z: sumZ / countZ };
      }
    } catch (_) {}
    return fallback;
  }

  // ─────────────────────────── Libs loading ───────────────────────────

  function ensureLibs() {
    if (THREE && mmdModule) return Promise.resolve();
    if (!libsPromise) {
      libsPromise = (function () {
        return (async function () {
          var three = await import('three');
          THREE = three;
          window.THREE = three;
          mmdModule = await import('@moeru/three-mmd');
          try {
            var outlineMod = await import('three/addons/effects/OutlineEffect.js');
            OutlineEffect = outlineMod.OutlineEffect || null;
          } catch (e) {
            warn('OutlineEffect unavailable:', e && e.message ? e.message : e);
          }
          try {
            var ikMod = await import('three/addons/animation/CCDIKSolver.js');
            CCDIKSolver = ikMod.CCDIKSolver || null;
          } catch (e2) {
            warn('CCDIKSolver unavailable:', e2 && e2.message ? e2.message : e2);
          }
        })();
      })().catch(function (err) {
        libsPromise = null;
        throw err;
      });
    }
    return libsPromise;
  }

  // ─────────────────────────── Scene / renderer ───────────────────────────

  function onResize() {
    if (!renderer || !camera || !THREE) return;
    var w = Math.max(window.innerWidth || 1920, 1);
    var h = Math.max(window.innerHeight || 1080, 1);
    try {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    } catch (_) {}
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (effect && typeof effect.setSize === 'function') {
      try { effect.setSize(w, h); } catch (_) {}
    }
    updateCamera();
  }

  function ensureRenderer() {
    if (renderer && scene && camera) {
      if (canvasEl) canvasEl.classList.add('mmd-active');
      onResize();
      return;
    }
    if (THREE.ColorManagement) THREE.ColorManagement.enabled = true;

    var old = document.getElementById('mmd-canvas');
    var fresh = document.createElement('canvas');
    fresh.id = 'mmd-canvas';
    fresh.className = 'mmd-active';
    if (old && old.parentNode) {
      old.parentNode.replaceChild(fresh, old);
    } else if (old) {
      old.replaceWith(fresh);
    } else {
      var anchor = document.getElementById('sparkle-toolbar');
      var first = document.body ? document.body.firstChild : null;
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(fresh, anchor);
      else if (first && first.parentNode) first.parentNode.insertBefore(fresh, first);
      else if (document.body) document.body.appendChild(fresh);
    }
    canvasEl = fresh;

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(30, Math.max(window.innerWidth || 1920, 1) / Math.max(window.innerHeight || 1080, 1), 1, 2000);
    camera.position.set(0, 10, 70);
    camera.lookAt(0, 10, 0);

    try {
      renderer = new THREE.WebGLRenderer({
        canvas: fresh,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
        precision: 'highp',
        preserveDrawingBuffer: false,
        depth: true
      });
    } catch (e) {
      renderer = null;
      lastError = 'WebGL renderer creation failed: ' + (e && e.message ? e.message : e);
      console.error('[SparkleMMD]', lastError);
      throw new Error(lastError);
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(Math.max(window.innerWidth || 1920, 1), Math.max(window.innerHeight || 1080, 1), false);
    renderer.setClearColor(0x000000, 0);
    if (THREE.SRGBColorSpace !== undefined) renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping !== undefined ? THREE.NeutralToneMapping : THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = brightnessBase.exposure * brightnessFactor;

    if (OutlineEffect) {
      try {
        effect = new OutlineEffect(renderer);
        effect.autoClear = true;
      } catch (e) {
        effect = null;
        warn('OutlineEffect init failed:', e && e.message ? e.message : e);
      }
    }

    scene.add(camera);
    ambientLight = new THREE.AmbientLight(0xaaaaaa, brightnessBase.ambient * brightnessFactor);
    scene.add(ambientLight);
    directionalLight = new THREE.DirectionalLight(0xffffff, brightnessBase.directional * brightnessFactor);
    directionalLight.position.set(-1, 1, 1).normalize();
    directionalLight.castShadow = false;
    scene.add(directionalLight);

    // Canvas pointer interaction (orbit / zoom / click popup).
    fresh.addEventListener('pointerdown', onCanvasPointerDown);
    fresh.addEventListener('wheel', onCanvasWheel, { passive: false });
    fresh.addEventListener('dblclick', onCanvasDblClick);

    updateCamera();
  }

  // ─────────────────────────── Camera / orbit ───────────────────────────

  function updateCamera() {
    if (!camera || !THREE) return;
    var w = Math.max(window.innerWidth || 1920, 1);
    var h = Math.max(window.innerHeight || 1080, 1);
    var fovRad = 15 * Math.PI / 180;
    var ppu = h / (2 * cam.dist * Math.tan(fovRad));
    // Place the character on the right side of the desktop (like the Live2D default).
    var shiftPx = w >= 900 ? w * 0.24 : (w >= 640 ? w * 0.16 : 0);
    var baseTX = -shiftPx / ppu;
    // Fixed front camera: the character rotates itself around its belly pivot,
    // so the view must not drift with cursor movement or drags.
    var tx = baseTX;
    var ty = 10;
    var cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    camera.position.set(tx + Math.sin(cam.yaw) * cp * cam.dist, ty + sp * cam.dist, Math.cos(cam.yaw) * cp * cam.dist);
    camera.lookAt(tx, ty, 0);
    camera.updateMatrixWorld();
    applyCharTransform();
  }

  // Applies the character's screen-space pivot offset and interactive rotation.
  // The character itself rotates around pivotLocal (belly / mid-body point):
  // the pivot's world position is kept anchored on screen while yaw (Y) and
  // pitch (X) follow the mouse drag direction.
  function applyCharTransform() {
    if (!mmd || !mmd.mesh || !camera) return;
    var mesh = mmd.mesh;
    var w = Math.max(window.innerWidth || 1920, 1);
    var h = Math.max(window.innerHeight || 1080, 1);
    var fovRad = 15 * Math.PI / 180;
    var ppu = h / (2 * cam.dist * Math.tan(fovRad));
    var e = camera.matrixWorld.elements;
    var rx = e[0], ry = e[1], rz = e[2];
    var ux = e[4], uy = e[5], uz = e[6];
    var dx = charOffset.dx / ppu;
    var dy = charOffset.dy / ppu;
    var baseX = rx * dx - ux * dy;
    var baseY = ry * dx - uy * dy;
    var baseZ = rz * dx - uz * dy;
    var s = (mesh.scale && isFinite(mesh.scale.x)) ? mesh.scale.x : 1;
    var px = pivotLocal.x || 0, py = pivotLocal.y || 0, pz = pivotLocal.z || 0;
    if (spinAngle || charPitch) {
      mesh.rotation.set(charPitch, spinAngle, 0);
      if (!rotVecA) {
        rotVecA = new THREE.Vector3();
        rotVecB = new THREE.Vector3();
      }
      rotVecA.set(px, py, pz);
      rotVecB.copy(rotVecA).applyEuler(mesh.rotation);
      mesh.position.set(
        baseX + s * (px - rotVecB.x),
        baseY + s * (py - rotVecB.y),
        baseZ + s * (pz - rotVecB.z)
      );
    } else {
      mesh.rotation.set(0, 0, 0);
      mesh.position.set(baseX, baseY, baseZ);
    }
  }

  function resetRotation() {
    if (!spinAngle && !charPitch) return false;
    spinAngle = 0;
    charPitch = 0;
    updateCamera();
    return true;
  }

  // ─────────────────────────── 3D eye tracking ───────────────────────────

  function resolveEyeBones(mmdObj) {
    eyeBones = [];
    eyeRestQuats = [];
    eyeLookYaw = 0;
    eyeLookPitch = 0;
    if (THREE) {
      if (!eyeVecA) eyeVecA = new THREE.Vector3();
      if (!eyeVecB) eyeVecB = new THREE.Vector3();
    }
    var skel = mmdObj && mmdObj.mesh && mmdObj.mesh.skeleton;
    var bones = skel && skel.bones;
    if (!bones || !bones.length) return;
    var byName = Object.create(null);
    for (var i = 0; i < bones.length; i++) {
      if (bones[i] && bones[i].name) byName[bones[i].name] = bones[i];
    }
    // Standard MMD eyeball bones; fall back to the 両目 control bone.
    var names = ['左目', '右目'];
    var picked = [];
    for (var n = 0; n < names.length; n++) {
      if (byName[names[n]]) picked.push(byName[names[n]]);
    }
    if (!picked.length && byName['両目']) picked.push(byName['両目']);
    for (var j = 0; j < picked.length; j++) {
      eyeBones.push(picked[j]);
      eyeRestQuats.push(picked[j].quaternion.clone());
    }
  }

  function getEyeScreenCenter() {
    if (!mmd || !mmd.mesh || !camera || !THREE) return null;
    var vw = window.innerWidth || 1920;
    var vh = window.innerHeight || 1080;
    if (eyeBones.length && eyeVecA && eyeVecB) {
      try {
        if (eyeBones.length >= 2) {
          eyeBones[0].getWorldPosition(eyeVecA);
          eyeBones[1].getWorldPosition(eyeVecB);
          eyeVecA.add(eyeVecB).multiplyScalar(0.5);
        } else {
          eyeBones[0].getWorldPosition(eyeVecA);
        }
        eyeVecB.copy(eyeVecA).project(camera);
        var sx = (eyeVecB.x * 0.5 + 0.5) * vw;
        var sy = (-eyeVecB.y * 0.5 + 0.5) * vh;
        if (isFinite(sx) && isFinite(sy)) return { x: sx, y: sy };
      } catch (_) {}
    }
    var r = getBoundsRect();
    if (r) return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.15 };
    return { x: vw * 0.74, y: vh * 0.32 };
  }

  // Applied every rendered frame after the idle animation/IK/grants: the idle
  // pose (base) stays in boneBackup and the gaze rotation is multiplied on top,
  // so gaze never accumulates frame over frame.
  function updateEyeLook(dt) {
    if (!mmd || !mmd.mesh) return;
    if (!EYE_TRACK_ENABLED) {
      // Không ghi đè xương mắt: giữ nguyên pose mắt cân đối của animation/rest.
      eyeTargetX = 0; eyeTargetY = 0; eyeLookX = 0; eyeLookY = 0;
      eyeLookYaw = 0; eyeLookPitch = 0;
      return;
    }
    var k = 1 - Math.pow(1 - EYE_SMOOTH, Math.max(0.001, dt) * 60);
    eyeLookX += (eyeTargetX - eyeLookX) * k;
    eyeLookY += (eyeTargetY - eyeLookY) * k;
    if (!eyeBones.length || !THREE) return;
    // Desired gaze angles, converted into the model's local facing so the eyes
    // still point toward the cursor after the character is drag-rotated.
    var wantYaw = eyeLookX * EYE_YAW_MAX - spinAngle;
    wantYaw = Math.atan2(Math.sin(wantYaw), Math.cos(wantYaw));
    var wantPitch = eyeLookY * EYE_PITCH_MAX - charPitch;
    eyeLookYaw = clamp(wantYaw, -EYE_YAW_MAX, EYE_YAW_MAX);
    eyeLookPitch = clamp(wantPitch, -EYE_PITCH_MAX, EYE_PITCH_MAX);
    if (!eyeEuler) {
      eyeEuler = new THREE.Euler(0, 0, 0, 'XYZ');
      eyeQuat = new THREE.Quaternion();
    }
    eyeEuler.set(eyeLookPitch, eyeLookYaw, 0, 'XYZ');
    eyeQuat.setFromEuler(eyeEuler);
    for (var i = 0; i < eyeBones.length; i++) {
      // Without an idle clip the bones keep their previous pose each frame, so
      // reset to the rest rotation before adding the gaze offset.
      if (!anim && eyeRestQuats[i]) eyeBones[i].quaternion.copy(eyeRestQuats[i]);
      eyeBones[i].quaternion.multiply(eyeQuat);
    }
    try { mmd.mesh.updateMatrixWorld(true); } catch (_) {}
  }

  function getEyeLookState() {
    var eulers = [];
    if (THREE) {
      for (var i = 0; i < eyeBones.length; i++) {
        var e = new THREE.Euler().setFromQuaternion(eyeBones[i].quaternion, 'XYZ');
        eulers.push({ name: eyeBones[i].name, x: e.x, y: e.y, z: e.z });
      }
    }
    return {
      enabled: EYE_TRACK_ENABLED && eyeBones.length > 0,
      tracking: EYE_TRACK_ENABLED,
      bones: eyeBones.map(function (b) { return b.name; }),
      target: { x: eyeTargetX, y: eyeTargetY },
      look: { x: eyeLookX, y: eyeLookY },
      gaze: { yaw: eyeLookYaw, pitch: eyeLookPitch },
      eulers: eulers,
      screenCenter: getEyeScreenCenter()
    };
  }

  // UI controls always win over canvas drag / zoom / tap interactions.
  var UI_CONTROL_SELECTOR = 'button, a, input, select, textarea, label, [role="button"], .ui-interactive';
  function isUiControlTarget(target) {
    try { return !!(target && typeof target.closest === 'function' && target.closest(UI_CONTROL_SELECTOR)); } catch (_) { return false; }
  }

  function onCanvasPointerDown(e) {
    if (isUiControlTarget(e && e.target)) return;
    if (e.button !== 0 || !visible || !mmd) return;
    if (!isPointHit(e.clientX, e.clientY, 16)) return;
    var moveMode = !!(e.ctrlKey || e.metaKey);
    if (moveMode) {
      dragMove = {
        startX: e.clientX,
        startY: e.clientY,
        baseDx: charOffset.dx,
        baseDy: charOffset.dy,
        moved: false,
        pid: e.pointerId
      };
    } else {
      dragRotate = {
        startX: e.clientX,
        startY: e.clientY,
        angle0: spinAngle,
        pitch0: charPitch,
        moved: false,
        startAt: performance.now(),
        pid: e.pointerId
      };
    }
    try { canvasEl.setPointerCapture(e.pointerId); } catch (_) {}
    e.preventDefault();
  }

  function bindOrbitGlobal() {
    if (orbitGlobalBound) return;
    orbitGlobalBound = true;
    window.addEventListener('pointermove', function (e) {
      if (dragMove) {
        var mdx = e.clientX - dragMove.startX;
        var mdy = e.clientY - dragMove.startY;
        if (!dragMove.moved && Math.abs(mdx) + Math.abs(mdy) > 2) dragMove.moved = true;
        charOffset.dx = dragMove.baseDx + mdx;
        charOffset.dy = dragMove.baseDy + mdy;
        clampCharOffset();
        return;
      }
      if (!dragRotate) return;
      var dx = e.clientX - dragRotate.startX;
      var dy = e.clientY - dragRotate.startY;
      if (!dragRotate.moved && Math.abs(dx) + Math.abs(dy) > 2) dragRotate.moved = true;
      if (!dragRotate.moved) return;
      // Rotate the character around its belly pivot following the mouse path:
      // horizontal drag = 360° yaw, vertical drag = tilt (clamped).
      spinAngle = dragRotate.angle0 + dx * ROTATE_YAW_SPEED;
      charPitch = clamp(dragRotate.pitch0 + dy * ROTATE_PITCH_SPEED, -ROTATE_PITCH_LIMIT, ROTATE_PITCH_LIMIT);
      updateCamera();
    });
    window.addEventListener('pointerup', function (e) {
      if (dragMove) {
        var mv = dragMove;
        dragMove = null;
        if (mv.moved) {
          clampCharOffset();
          saveCharPos();
        } else {
          charOffset.dx = mv.baseDx;
          charOffset.dy = mv.baseDy;
          updateCamera();
        }
        return;
      }
      if (!dragRotate) return;
      var st = dragRotate;
      dragRotate = null;
      if (st.moved) {
        // Keep the dragged facing (like a 3D model viewer); no popup after rotating.
        return;
      }
      if (performance.now() - st.startAt < 600 && e && typeof e.clientX === 'number' && !isUiControlTarget(e.target)) {
        // Quick left click on the character (no drag): open the interaction popup.
        if (window.sparkleApp && typeof window.sparkleApp.onCharacterTap === 'function') {
          try { window.sparkleApp.onCharacterTap(e.clientX, e.clientY); } catch (_) {}
        }
      }
    });
    window.addEventListener('pointercancel', function () { dragRotate = null; dragMove = null; });
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        stopLoop();
      } else if (visible && !paused && renderer) {
        lastFrameAt = performance.now();
        startLoop();
      }
    });
  }

  function onCanvasWheel(e) {
    if (isUiControlTarget(e && e.target)) return;
    if (!visible || !mmd) return;
    e.preventDefault();
    var factor = e.deltaY < 0 ? 0.90 : 1.10;
    cam.dist = clamp(cam.dist * factor, CAM_DIST_MIN, CAM_DIST_MAX);
    updateCamera();
    saveCam();
  }

  function onCanvasDblClick(e) {
    if (isUiControlTarget(e && e.target)) return;
    if (!visible || !mmd) return;
    if (!isPointHit(e.clientX, e.clientY, 16)) return;
    if (window.sparkleApp && typeof window.sparkleApp.toggleChat === 'function') {
      try { window.sparkleApp.toggleChat(); } catch (_) {}
    }
  }

  // ─────────────────────────── Sparse morph system ───────────────────────────

  function buildSparseMorphs(mmdObj) {
    var mesh = mmdObj && mmdObj.mesh;
    var pmx = mmdObj && mmdObj.pmx;
    if (!mesh || !mesh.geometry) return;
    var geometry = mesh.geometry;
    var morphs = (pmx && pmx.morphs) ? pmx.morphs : [];
    var VERTEX = 1; // PmxObject.Morph.Type.VertexMorph
    var GROUP = 0;  // PmxObject.Morph.Type.GroupMorph

    var posAttr = geometry.attributes.position;
    var base = new Float32Array(posAttr.array.length);
    base.set(posAttr.array);
    var working = new Float32Array(base.length);

    // Drop the huge per-morph full-mesh arrays built by @moeru/three-mmd before
    // three ever creates its GPU morph texture.
    try {
      geometry.morphAttributes = {};
      geometry.morphTargetsRelative = false;
    } catch (_) {}

    var vcache = new Map();

    function getSparse(mi, depth) {
      if (vcache.has(mi)) return vcache.get(mi);
      var m = morphs[mi];
      var out = null;
      if (m && m.type === VERTEX && m.indices && m.positions) {
        var ind = m.indices, pos = m.positions;
        var oi = [], op = [];
        var n = Math.min(ind.length, Math.floor(pos.length / 3));
        for (var i = 0; i < n; i++) {
          var x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
          if ((x !== 0 || y !== 0 || z !== 0) && ind[i] >= 0 && ind[i] * 3 + 2 < base.length) {
            oi.push(ind[i]);
            op.push(x, y, z);
          }
        }
        out = { indices: new Int32Array(oi), dpos: new Float32Array(op) };
      } else if (m && m.type === GROUP && m.indices && depth < 4) {
        var map = new Map();
        for (var g = 0; g < m.indices.length; g++) {
          var child = getSparse(m.indices[g], depth + 1);
          if (!child) continue;
          var ratio = (m.ratios && typeof m.ratios[g] === 'number') ? m.ratios[g] : 1;
          if (!ratio) continue;
          var ci = child.indices, cp = child.dpos;
          for (var j = 0; j < ci.length; j++) {
            var vi = ci[j];
            var acc = map.get(vi);
            if (!acc) { acc = [0, 0, 0]; map.set(vi, acc); }
            acc[0] += cp[j * 3] * ratio;
            acc[1] += cp[j * 3 + 1] * ratio;
            acc[2] += cp[j * 3 + 2] * ratio;
          }
        }
        var oi2 = new Int32Array(map.size);
        var op2 = new Float32Array(map.size * 3);
        var k = 0;
        map.forEach(function (acc, vi2) {
          oi2[k] = vi2;
          op2[k * 3] = acc[0];
          op2[k * 3 + 1] = acc[1];
          op2[k * 3 + 2] = acc[2];
          k++;
        });
        out = { indices: oi2, dpos: op2 };
      }
      vcache.set(mi, out);
      return out;
    }

    var dictionary = {};
    var entries = [];
    for (var mi2 = 0; mi2 < morphs.length; mi2++) {
      var mm = morphs[mi2];
      if (!mm || (mm.type !== VERTEX && mm.type !== GROUP)) continue;
      dictionary[mm.name] = entries.length;
      entries.push(getSparse(mi2, 0));
    }

    var count = entries.length;
    var weights = new Float32Array(count);
    var ms = {
      dictionary: dictionary,
      weights: weights,
      entries: entries,
      base: base,
      working: working,
      attr: posAttr,
      dirty: false,
      mesh: mesh,
      influences: null
    };
    var proxy = new Proxy(weights, {
      set: function (target, prop, value) {
        if (typeof prop === 'string') {
          var idx = Number(prop);
          if (idx >= 0 && idx < count && String(idx) === prop) {
            var v = Number(value);
            if (isFinite(v)) {
              if (Math.abs(target[idx] - v) > 1e-5) {
                target[idx] = v;
                ms.dirty = true;
              }
              return true;
            }
          }
        }
        target[prop] = value;
        return true;
      }
    });
    ms.influences = proxy;
    mesh.__spxMorphs = ms;
    mesh.morphTargetDictionary = dictionary;
    mesh.morphTargetInfluences = proxy;
    log('sparse morphs ready:', count, 'morphs, base verts:', Math.floor(base.length / 3));
  }

  function applyMorphs() {
    var ms = mmd && mmd.mesh && mmd.mesh.__spxMorphs;
    if (!ms || !ms.dirty) return;
    ms.dirty = false;
    var w = ms.weights;
    var dst = ms.working, base = ms.base;
    dst.set(base);
    for (var i = 0; i < w.length; i++) {
      var weight = w[i];
      if (!weight) continue;
      var e = ms.entries[i];
      if (!e || !e.indices.length) continue;
      var ind = e.indices, dp = e.dpos;
      for (var j = 0; j < ind.length; j++) {
        var o = ind[j] * 3;
        dst[o] += dp[j * 3] * weight;
        dst[o + 1] += dp[j * 3 + 1] * weight;
        dst[o + 2] += dp[j * 3 + 2] * weight;
      }
    }
    ms.attr.array.set(dst);
    ms.attr.needsUpdate = true;
  }

  function morphDict() {
    var ms = mmd && mmd.mesh && mmd.mesh.__spxMorphs;
    return ms ? ms.dictionary : null;
  }

  function setInfluence(name, value) {
    var ms = mmd && mmd.mesh && mmd.mesh.__spxMorphs;
    if (!ms) return false;
    var idx = ms.dictionary[name];
    if (idx === undefined) return false;
    var v = Number(value);
    if (!isFinite(v)) return false;
    v = clamp(v, 0, 2);
    if (Math.abs(ms.weights[idx] - v) > 1e-4) {
      ms.influences[idx] = v;
    }
    return true;
  }

  // ─────────────────────────── Materials ───────────────────────────

  function postProcessMaterials(mmdObj) {
    if (!THREE || !mmdObj || !mmdObj.mesh) return;
    var mats = Array.isArray(mmdObj.mesh.material) ? mmdObj.mesh.material : [mmdObj.mesh.material];
    var srgb = THREE.SRGBColorSpace;
    var props = ['map', 'matcap', 'gradientMap', 'emissiveMap', 'specularMap'];
    mats.forEach(function (mat) {
      if (!mat) return;
      var changed = false;
      props.forEach(function (prop) {
        var tex = (mat.uniforms && mat.uniforms[prop] && mat.uniforms[prop].value) || mat[prop] || null;
        if (tex && tex.isTexture && srgb && tex.colorSpace !== srgb) {
          if (prop === 'gradientMap') return;
          tex.colorSpace = srgb;
          if (tex.image) tex.needsUpdate = true;
          changed = true;
        }
      });
      if (changed) mat.needsUpdate = true;
    });
  }

  // ─────────────────── Extras (Sparxie mod pieces) ───────────────────
  // Extra toggleable decoration pieces extracted from the Sparxie mod
  // (womb-tattoo seal, butt marks, liquids, toy states...). They render as
  // SkinnedMeshes sharing the main PMX skeleton so they follow every pose
  // and dance exactly like the body. Only available on the Sparxie model.

  var EXTRAS_DIR = '/assets/mmd/Sparxie/extras/';
  var EXTRAS_MANIFEST_URL = EXTRAS_DIR + 'manifest.json';
  // Per-module material tints (linear RGB multipliers). The rub patch base was
  // authored warmer than the app skin; cool it down so "Bôi" matches bare skin.
  var EXTRAS_MODULE_TINTS = { rub: { r: 0.51, g: 0.525, b: 0.525 } };
  // Modules that must shade exactly like the body skin: clone the body's
  // MMDToonMaterial (toon ramp + shared lighting) and swap in the extra's UV map.
  var EXTRAS_TOON_MODULES = { egg: true, wombtattoo: true, buttmark: true };
  var extrasCacheTag = '';

  function defaultExtrasState() {
    return {
      wombtattoo: 0, buttmark: 0,
      semen: {
        armpit: false, chest: false, face: false, finger: false, foot: false,
        palm: false, hipback: false, knee: false, spain: false, vagina: false,
        footVariant: 0
      },
      cum: 0, penis: 0, rub: 0, egg: 0
    };
  }
  var extrasState = defaultExtrasState();
  var extrasManifest = null;        // cached manifest v2 (tiny JSON)
  var extrasManifestPromise = null;
  var extrasManifestVersion = 0;
  var extrasPieceModule = {};       // piece name -> module name
  var extrasModules = {};           // module name -> { name, info, buf, texture, material, pieces, bytes, texBytes }
  var extrasLoading = {};           // module name -> in-flight Promise
  var extrasRoot = null;            // THREE.Group attached to mmd.mesh
  var extrasMeshes = {};            // piece name -> SkinnedMesh (currently loaded pieces)
  var extrasTimers = { eggFlip: false, eggAcc: 0, rubFrame: 0, rubAcc: 0, penisFrame: 1, penisAcc: 0 };
  var extrasFrontSign = 1;
  var coverGesture = null;          // { startAt, durIn, durHold, durOut, totalMs, guard, lowerMix, vaginaTouched }
  // External hold (e.g. Sữa Hanabi milk-serve VMD): while active the chest/womb
  // cover channels and the face-cover shield yield completely (fade weight 1)
  // and their clocks pause; when released the remaining hold time plays out and
  // the cover gesture resumes where it left off.
  var coverHold = { active: false, reason: '', startedAt: 0 };
  var coverLandmarks = { mesh: null, ms: null, chestL: -1, chestR: -1, vagina: -1 };
  var coverDebug = null;
  var COVER_TOTAL_MS = 30000;       // default cover-gesture duration (per channel)
  var COVER_PALM_DIST = 0.45;       // wrist -> palm centre distance (along 手首 -> 中指１)
  // RPS gesture (rock/paper/scissors VMD) needs the right hand to rise and show
  // the sign: fade the right-hand cover overlay out during the motion, then
  // blend it back so she covers herself again once the gesture is done.
  var COVER_RELEASE_OUT_MS = 180;   // hand leaves the cover pose when the VMD starts
  var COVER_RELEASE_IN_MS = 520;    // hand returns to the cover pose after the VMD
  var extrasLoadError = '';
  var extrasDebugFrame = null;      // QA override: show a single named piece
  var extrasMorphState = { ms: null, sig: '', weights: {} };

  function cloneExtrasState(st) { return JSON.parse(JSON.stringify(st)); }

  function normalizeExtrasState(partial, base) {
    var out = cloneExtrasState(base || defaultExtrasState());
    if (!partial || typeof partial !== 'object') return out;
    function toInt(v, lo, hi, dflt) {
      var n = Number(v);
      if (!isFinite(n)) return dflt;
      return Math.max(lo, Math.min(hi, Math.round(n)));
    }
    if (partial.wombtattoo !== undefined) out.wombtattoo = toInt(partial.wombtattoo, 0, 2, out.wombtattoo);
    if (partial.buttmark !== undefined) out.buttmark = toInt(partial.buttmark, 0, 3, out.buttmark);
    if (partial.cum !== undefined) out.cum = toInt(partial.cum, 0, 10, out.cum);
    if (partial.penis !== undefined) out.penis = toInt(partial.penis, 0, 1, out.penis);
    if (partial.rub !== undefined) out.rub = toInt(partial.rub, 0, 1, out.rub);
    if (partial.egg !== undefined) out.egg = toInt(partial.egg, 0, 3, out.egg);
    if (partial.semen && typeof partial.semen === 'object') {
      var keys = ['armpit', 'chest', 'face', 'finger', 'foot', 'palm', 'hipback', 'knee', 'spain', 'vagina'];
      for (var i = 0; i < keys.length; i++) {
        if (typeof partial.semen[keys[i]] === 'boolean') out.semen[keys[i]] = partial.semen[keys[i]];
      }
      if (partial.semen.footVariant !== undefined) out.semen.footVariant = toInt(partial.semen.footVariant, 0, 1, out.semen.footVariant);
    }
    return out;
  }

  function loadExtrasManifest() {
    if (extrasManifest) return Promise.resolve(extrasManifest);
    if (extrasManifestPromise) return extrasManifestPromise;
    extrasManifestPromise = (async function () {
      var res = await fetch(EXTRAS_MANIFEST_URL, { cache: 'no-cache' });
      if (!res.ok) throw new Error('extras manifest HTTP ' + res.status);
      var man = await res.json();
      if (!man || !man.modules || !man.modules.egg) throw new Error('extras manifest invalid');
      extrasPieceModule = {};
      for (var mn in man.modules) {
        if (!Object.prototype.hasOwnProperty.call(man.modules, mn)) continue;
        var pcs = man.modules[mn].pieces || {};
        for (var pn in pcs) {
          if (Object.prototype.hasOwnProperty.call(pcs, pn)) extrasPieceModule[pn] = mn;
        }
      }
      extrasManifest = man;
      extrasManifestVersion = Number(man.version) || 0;
      extrasCacheTag = extrasManifestVersion ? ('?v=' + encodeURIComponent(String(extrasManifestVersion))) : '';
      extrasLoadError = '';
      log('extras manifest ready:', Object.keys(extrasPieceModule).length, 'pieces in', Object.keys(man.modules).length, 'modules', 'v' + extrasManifestVersion);
      return man;
    })();
    extrasManifestPromise.catch(function (e) {
      extrasManifestPromise = null;
      extrasLoadError = String(e && e.message ? e.message : e);
      warn('extras manifest failed:', extrasLoadError);
    });
    return extrasManifestPromise;
  }

  function isExtraModuleActive(name) {
    var names = extrasWantedNames();
    for (var i = 0; i < names.length; i++) {
      if (extrasPieceModule[names[i]] === name) return true;
    }
    return false;
  }

  function loadExtrasModule(name) {
    if (extrasModules[name]) return Promise.resolve(extrasModules[name]);
    if (extrasLoading[name]) return extrasLoading[name];
    var p = (async function () {
      var man = await loadExtrasManifest();
      var info = man.modules[name];
      if (!info) throw new Error('extras module missing: ' + name);
      var qtag = extrasCacheTag || (extrasManifestVersion ? ('?v=' + encodeURIComponent(String(extrasManifestVersion))) : '');
      var loaded = await Promise.all([
        fetch(EXTRAS_DIR + info.file + qtag, { cache: 'no-cache' }).then(function (r) {
          if (!r.ok) throw new Error('extras ' + name + ' HTTP ' + r.status);
          return r.arrayBuffer();
        }),
        new Promise(function (resolve, reject) {
          new THREE.TextureLoader().load(EXTRAS_DIR + info.texture + qtag, function (tex) {
            tex.flipY = false;
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.wrapS = THREE.ClampToEdgeWrapping;
            tex.wrapT = THREE.ClampToEdgeWrapping;
            tex.minFilter = THREE.LinearMipmapLinearFilter;
            tex.magFilter = THREE.LinearFilter;
            tex.needsUpdate = true;
            tex.name = 'spx_extra_' + name;
            resolve(tex);
          }, undefined, function (err) { reject(err || new Error('extras texture failed: ' + name)); });
        })
      ]);
      var buf = loaded[0], tex = loaded[1];
      if (!extrasRoot || !isExtraModuleActive(name)) {
        try { tex.dispose(); } catch (_) {}
        return null;
      }
      var mat = makeExtrasMaterial(name, tex);
      var mod = {
        name: name,
        info: info,
        buf: buf,
        texture: tex,
        material: mat,
        pieces: {},
        bytes: buf.byteLength,
        texBytes: (info.texW || 0) * (info.texH || 0) * 4
      };
      extrasModules[name] = mod;
      return mod;
    })();
    extrasLoading[name] = p;
    p.then(function () { delete extrasLoading[name]; }, function () { delete extrasLoading[name]; });
    return p;
  }

  function makeExtrasMaterial(name, tex) {
    var tint = EXTRAS_MODULE_TINTS[name];
    var bodyMat = (EXTRAS_TOON_MODULES[name] && mmd && mmd.mesh && !tint) ? mmd.mesh.material : null;
    if (Array.isArray(bodyMat)) bodyMat = bodyMat[0];
    if (bodyMat && typeof bodyMat.clone === 'function' && bodyMat.isMMDToonMaterial || (bodyMat && bodyMat.type === 'MMDToonMaterial')) {
      try {
        var toon = bodyMat.clone();
        toon.name = 'SpxExtrasMat_' + name;
        toon.map = tex;
        if (toon.uniforms && toon.uniforms.map) toon.uniforms.map.value = tex;
        toon.transparent = false;
        toon.depthWrite = true;
        toon.depthTest = true;
        toon.polygonOffset = true;
        toon.polygonOffsetFactor = -2;
        toon.polygonOffsetUnits = -2;
        toon.userData = toon.userData || {};
        toon.userData.outlineParameters = { visible: false };
        toon.needsUpdate = true;
        return toon;
      } catch (e) {
        warn('extras toon material fallback for', name, e && e.message ? e.message : e);
      }
    }
    var mat = new THREE.MeshStandardMaterial({
      name: 'SpxExtrasMat_' + name,
      map: tex,
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.0,
      transparent: false,
      depthWrite: true,
      side: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    });
    if (tint) mat.color.setRGB(tint.r, tint.g, tint.b);
    // OutlineEffect would draw a dark inverted-hull around every extra piece
    // (covering fluids/marks and glitching over the body); keep them outline-free.
    mat.userData = mat.userData || {};
    mat.userData.outlineParameters = { visible: false };
    return mat;
  }

  function buildExtraGeometry(mod, name) {
    if (mod.pieces[name]) return mod.pieces[name].geometry;
    if (!mod || !mod.info || !mod.info.pieces) return null;
    var rec = mod.info.pieces[name];
    if (!rec || !mod.buf) return null;
    var buf = mod.buf;
    try {
      var g = new THREE.BufferGeometry();
      var basePos = new Float32Array(buf.slice(rec.pos, rec.pos + rec.v * 12));
      var nrmArr = new Float32Array(buf.slice(rec.nrm, rec.nrm + rec.v * 12));
      // Tattoo / butt-mark patches were modelled flush with the skin (the mod
      // relies on game draw-order bias). Lift them a hair along the normal so
      // they never sink beneath the body surface during animation.
      if (/^(wombtattoo|buttmark)/.test(name)) {
        for (var vi = 0; vi < rec.v; vi++) {
          basePos[vi * 3] += nrmArr[vi * 3] * 0.045;
          basePos[vi * 3 + 1] += nrmArr[vi * 3 + 1] * 0.045;
          basePos[vi * 3 + 2] += nrmArr[vi * 3 + 2] * 0.045;
        }
      }
      g.setAttribute('position', new THREE.BufferAttribute(basePos.slice(), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nrmArr, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(buf, rec.uv, rec.v * 2), 2));
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(buf, rec.si, rec.v * 4), 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(buf, rec.sw, rec.v * 4), 4));
      if (rec.idx16) g.setIndex(new THREE.BufferAttribute(new Uint16Array(buf, rec.idx, rec.i), 1));
      else g.setIndex(new THREE.BufferAttribute(new Uint32Array(buf, rec.idx, rec.i), 1));
      g.userData.spxBasePos = basePos;
      g.userData.spxMi = new Uint32Array(buf, rec.mi, rec.v * 4);
      g.userData.spxMw = new Float32Array(buf, rec.mw, rec.v * 4);
      g.userData.spxMorphSig = '';
      g.computeBoundingSphere();
      g.computeBoundingBox();
      return g;
    } catch (e) {
      warn('extras geometry failed for', name, e && e.message ? e.message : e);
      return null;
    }
  }

  function ensureExtraMesh(mod, name) {
    if (extrasMeshes[name]) return extrasMeshes[name];
    if (!extrasRoot || !mmd || !mmd.mesh || !mod || !mod.material) return null;
    var geom = buildExtraGeometry(mod, name);
    if (!geom) return null;
    var main = mmd.mesh;
    if (!main.skeleton) return null;
    var mesh = new THREE.SkinnedMesh(geom, mod.material);
    mesh.name = 'spxExtra:' + name;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = true;
    mesh.bindMode = main.bindMode || 'attached';
    mesh.bind(main.skeleton, main.bindMatrix.clone());
    if (main.bindMatrixInverse) mesh.bindMatrixInverse.copy(main.bindMatrixInverse);
    mesh.position.set(0, 0, 0);
    mesh.quaternion.identity();
    mesh.scale.set(1, 1, 1);
    mesh.visible = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.spxExtra = true;
    mesh.userData.spxModule = mod.name;
    mesh.userData.spxPiece = name;
    extrasRoot.add(mesh);
    extrasMeshes[name] = mesh;
    mod.pieces[name] = mesh;
    return mesh;
  }

  function computeActiveExtraPieces(st, tm) {
    var list = [];
    if (st.wombtattoo === 1) list.push('wombtattoo1');
    else if (st.wombtattoo === 2) list.push('wombtattoo2');
    if (st.buttmark >= 1 && st.buttmark <= 3) list.push('buttmark' + st.buttmark);
    var sm = st.semen || {};
    var parts = ['armpit', 'chest', 'face', 'finger', 'palm', 'hipback', 'knee', 'spain', 'vagina'];
    for (var i = 0; i < parts.length; i++) {
      if (sm[parts[i]]) list.push('semen_' + parts[i]);
    }
    if (sm.foot) {
      var fv = sm.footVariant ? 1 : 0;
      list.push('semen_foot_l' + fv);
      list.push('semen_foot_r' + fv);
    }
    if (st.cum > 0) list.push('cum' + (34 + clamp(Math.round(st.cum), 1, 10)));
    if (st.penis) list.push('penis' + clamp(tm.penisFrame || 1, 1, 45));
    if (st.rub) list.push('rub' + clamp(tm.rubFrame || 0, 0, 11));
    if (st.egg > 0) {
      list.push('egg_base');
      if (st.egg === 1) list.push('egg_state1');
      else if (st.egg === 2) list.push(tm.eggFlip ? 'egg_state2b' : 'egg_state2a');
      else if (st.egg === 3) list.push('egg_remote');
    }
    return list;
  }

  function extrasWantedNames() {
    return extrasDebugFrame ? [extrasDebugFrame] : computeActiveExtraPieces(extrasState, extrasTimers);
  }

  function unloadExtraModule(name) {
    var mod = extrasModules[name];
    if (!mod) return;
    for (var piece in mod.pieces) {
      if (!Object.prototype.hasOwnProperty.call(mod.pieces, piece)) continue;
      var mesh = extrasMeshes[piece];
      if (mesh) {
        try { if (mesh.parent) mesh.parent.remove(mesh); } catch (_) {}
        try { if (mesh.geometry) mesh.geometry.dispose(); } catch (_) {}
        delete extrasMeshes[piece];
      }
    }
    delete extrasModules[name];
    try { if (mod.material) mod.material.dispose(); } catch (_) {}
    try { if (mod.texture) mod.texture.dispose(); } catch (_) {}
    mod.buf = null;
  }

  function revealModulePieces(mod, wanted) {
    if (!mod || !mod.info || !mod.info.pieces) return;
    for (var name in mod.info.pieces) {
      if (!Object.prototype.hasOwnProperty.call(mod.info.pieces, name)) continue;
      if (!wanted[name]) continue;
      var mesh = ensureExtraMesh(mod, name);
      if (mesh) mesh.visible = true;
    }
  }

  function applyExtraVisibility(names) {
    if (!extrasRoot) return;
    if (!extrasManifest) {
      loadExtrasManifest().then(function () {
        if (extrasRoot) applyExtraVisibility(extrasWantedNames());
      }).catch(function () {});
      return;
    }
    var wanted = {};
    for (var i = 0; i < names.length; i++) wanted[names[i]] = true;
    var reqModules = {};
    for (var n in wanted) {
      if (!Object.prototype.hasOwnProperty.call(wanted, n)) continue;
      var mn = extrasPieceModule[n];
      if (mn) reqModules[mn] = true;
    }
    // Only keep modules that have an active piece right now (per-module assets save RAM).
    for (var m in extrasModules) {
      if (!Object.prototype.hasOwnProperty.call(extrasModules, m)) continue;
      if (!reqModules[m]) unloadExtraModule(m);
    }
    for (var k in extrasMeshes) {
      if (!Object.prototype.hasOwnProperty.call(extrasMeshes, k)) continue;
      if (!wanted[k]) extrasMeshes[k].visible = false;
    }
    for (var rm in reqModules) {
      if (!Object.prototype.hasOwnProperty.call(reqModules, rm)) continue;
      var mod = extrasModules[rm];
      if (mod) revealModulePieces(mod, wanted);
    }
    for (var lm in reqModules) {
      if (!Object.prototype.hasOwnProperty.call(reqModules, lm)) continue;
      if (extrasModules[lm] || extrasLoading[lm]) continue;
      (function (modName) {
        loadExtrasModule(modName).then(function (mod2) {
          if (!mod2 || !extrasRoot) return;
          var curWanted = {};
          var curNames = extrasWantedNames();
          for (var j = 0; j < curNames.length; j++) curWanted[curNames[j]] = true;
          if (extrasModules[modName] === mod2) revealModulePieces(mod2, curWanted);
          applyExtraMorphs();
        }).catch(function (e) {
          warn('extras module load failed:', e && e.message ? e.message : e);
        });
      })(lm);
    }
    applyExtraMorphs();
  }

  function findBoneByName(mesh, name) {
    var bones = mesh && mesh.skeleton && mesh.skeleton.bones;
    if (!bones) return null;
    for (var i = 0; i < bones.length; i++) if (bones[i].name === name) return bones[i];
    return null;
  }

  // ── Extra morph following (Chest+/Hip+/Thighs+/VaginaOpen/AnusOpen) ──
  // Each extra vertex stores 4 nearest app-PMX body reference vertices and IDW
  // weights (mi/mw); per-frame we blend those reference vertices' sparse morph
  // deltas so extras follow sliders identically to the body skin.

  function morphLookupFor(ms, name) {
    var cache = ms.__spxExtraMorphLookups;
    if (!cache) cache = ms.__spxExtraMorphLookups = {};
    if (Object.prototype.hasOwnProperty.call(cache, name)) return cache[name];
    var idx = ms.dictionary ? ms.dictionary[name] : undefined;
    var e = (idx !== undefined && ms.entries) ? ms.entries[idx] : null;
    var info = { entry: (e && e.indices && e.indices.length) ? e : null, map: null };
    if (info.entry) {
      var vc = Math.floor(ms.base.length / 3);
      var map = new Int32Array(vc);
      map.fill(-1);
      var ind = info.entry.indices;
      for (var j = 0; j < ind.length; j++) {
        var vi = ind[j];
        if (vi >= 0 && vi < vc) map[vi] = j;
      }
      info.map = map;
    }
    cache[name] = info;
    return info;
  }

  function getExtraMorphDeltas(geom) {
    if (geom.userData.spxMorphDeltas) return geom.userData.spxMorphDeltas;
    var ms = mmd && mmd.mesh && mmd.mesh.__spxMorphs;
    var names = (extrasManifest && extrasManifest.morphs) || [];
    var posAttr = geom.attributes.position;
    var V = posAttr ? posAttr.count : 0;
    var mi = geom.userData.spxMi, mw = geom.userData.spxMw;
    var out = {};
    for (var n = 0; n < names.length; n++) {
      var nm = names[n];
      var delta = new Float32Array(V * 3);
      var info = (ms && mi && mw) ? morphLookupFor(ms, nm) : null;
      if (info && info.entry && info.map) {
        var e = info.entry, map = info.map, ind = e.indices, dp = e.dpos;
        for (var v = 0; v < V; v++) {
          var dx = 0, dy = 0, dz = 0;
          for (var r = 0; r < 4; r++) {
            var w = mw[v * 4 + r];
            if (!w) continue;
            var vi = mi[v * 4 + r];
            if (vi < 0 || vi >= map.length) continue;
            var j = map[vi];
            if (j < 0) continue;
            dx += dp[j * 3] * w;
            dy += dp[j * 3 + 1] * w;
            dz += dp[j * 3 + 2] * w;
          }
          delta[v * 3] = dx;
          delta[v * 3 + 1] = dy;
          delta[v * 3 + 2] = dz;
        }
      }
      out[nm] = delta;
    }
    geom.userData.spxMorphDeltas = out;
    return out;
  }

  function applyExtraMorphs() {
    var ms = mmd && mmd.mesh && mmd.mesh.__spxMorphs;
    if (!ms) return false;
    var names = (extrasManifest && extrasManifest.morphs) || [];
    if (extrasMorphState.ms !== ms) {
      extrasMorphState.ms = ms;
      extrasMorphState.sig = '';
      extrasMorphState.weights = {};
    }
    var weights = {};
    var sigParts = [];
    var anyNonZero = false;
    for (var i = 0; i < names.length; i++) {
      var nm = names[i];
      var idx = ms.dictionary ? ms.dictionary[nm] : undefined;
      var w = (idx !== undefined) ? Number(ms.weights[idx]) : 0;
      if (!isFinite(w)) w = 0;
      weights[nm] = w;
      if (Math.abs(w) > 1e-5) anyNonZero = true;
      sigParts.push(w.toFixed(4));
    }
    var sig = sigParts.join(',');
    extrasMorphState.weights = weights;
    extrasMorphState.sig = sig;
    var applied = false;
    for (var pn in extrasMeshes) {
      if (!Object.prototype.hasOwnProperty.call(extrasMeshes, pn)) continue;
      var mesh = extrasMeshes[pn];
      if (!mesh || !mesh.geometry) continue;
      var geom = mesh.geometry;
      if (geom.userData.spxMorphSig === sig) continue;
      var base = geom.userData.spxBasePos;
      var attr = geom.attributes.position;
      if (!base || !attr) continue;
      var arr = attr.array;
      arr.set(base);
      if (anyNonZero) {
        var deltas = getExtraMorphDeltas(geom);
        for (var n2 = 0; n2 < names.length; n2++) {
          var w2 = weights[names[n2]];
          if (!w2) continue;
          var d = deltas[names[n2]];
          if (!d) continue;
          for (var k = 0; k < arr.length; k++) arr[k] += d[k] * w2;
        }
      }
      attr.needsUpdate = true;
      geom.userData.spxMorphSig = sig;
      applied = true;
    }
    return applied;
  }

  function disposeExtrasRuntime(keepManifest) {
    for (var m in extrasModules) {
      if (!Object.prototype.hasOwnProperty.call(extrasModules, m)) continue;
      unloadExtraModule(m);
    }
    extrasModules = {};
    extrasMeshes = {};
    extrasLoading = {};
    if (extrasRoot) {
      try { if (extrasRoot.parent) extrasRoot.parent.remove(extrasRoot); } catch (_) {}
      extrasRoot = null;
    }
    extrasMorphState.ms = null;
    extrasMorphState.sig = '';
    extrasMorphState.weights = {};
    if (!keepManifest) {
      extrasManifest = null;
      extrasManifestPromise = null;
      extrasPieceModule = {};
    }
  }

  async function setupExtrasOnModel(gen) {
    if (!mmd || !mmd.mesh || activeModelKey !== 'sparkle' || mmd.modelKey === 'evanescia') return;
    try {
      await loadExtrasManifest();
    } catch (e) { return; }
    if (gen !== sessionGen || !mmd || !mmd.mesh || activeModelKey !== 'sparkle') return;
    disposeExtrasRuntime(true);
    var root = new THREE.Group();
    root.name = 'spxExtrasRoot';
    extrasRoot = root;
    mmd.mesh.add(root);
    applyExtraVisibility(extrasWantedNames());
    log('extras attached to model; frontSign:', extrasFrontSign);
  }

  // ── Cover gestures: chest-cover (left arm) & wombtattoo-cover (right hand) ──
  // Lấy cảm hứng từ clip Nefer: một tay (trái) vắt ngang qua ngực, lòng bàn tay
  // áp lên bầu ngực bên kia; tay còn lại (phải) buông dọc theo hông rồi đặt
  // lòng bàn tay che phần bụng dưới / vùng kín, các ngón tay hướng xuống.
  // Two independent procedural arm IK overlays applied AFTER the clip + IK/grant
  // solvers each frame. Each channel has its own fade-in / hold / fade-out
  // timeline and they can run at the same time (underwear off, or both bikini
  // pieces off) because the chest channel drives the left arm and the
  // wombtattoo channel drives the right arm.
  // Sign convention: chest frame x = character's left (+X), y = up, z = front.
  // Chest params are written for the LEFT arm crossing to the RIGHT breast.
  // Womb params are written for the RIGHT hand covering the crotch from her right side.

  var coverParams = {
    // Tay trái vắt ngang ngực, lòng bàn tay áp lên bầu ngực phải (đỉnh Chest+ bên
    // phải, chestR), các ngón tay khum lại ôm vào bầu ngực (chestGrip) như trong
    // clip; cẳng tay chạy ngang phía dưới bầu ngực.
    chestClear: 0.08, chestPalmX: 0.02, chestPalmY: 0.02,
    chestDirX: -0.82, chestDirY: 0.42, chestDirZ: 0.0,
    chestTiltX: -0.20, chestTiltY: -0.10,
    chestPoleX: 0.85, chestPoleY: -2.10, chestPoleZ: 0.20,
    chestNudgeX: 0.0, chestNudgeY: 0.0, chestNudgeZ: 0.0,
    chestGrip: 1.30,
    // Tay phải buông dọc hông, cẳng tay chéo từ hông phải vào giữa, bàn tay úp
    // che phần bụng dưới / vùng kín, các ngón tay xoè hướng xuống dưới.
    wombWristX: -0.32, wombWristY: 0.52, wombWristZ: 0.34,
    wombDirX: 0.30, wombDirY: -0.93, wombDirZ: 0.04,
    wombPoleX: -1.10, wombPoleY: -1.60, wombPoleZ: 0.10,
    wombPalmTiltY: 0.08, wombPalmTiltX: 0.0, wombNudgeX: 0.0, wombNudgeY: 0.0, wombNudgeZ: 0.0,
    wombGrip: 0.0,
    // Tay trái đưa lên che mắt (ngại ngùng) trong lúc đọc câu thoại phản ứng khi
    // vừa lộ ngực / bộ phận nhạy cảm (giống clip), rồi hạ xuống che ngực.
    // Toạ độ tính trong khung đầu (x = bên trái nhân vật, y = lên, z = trước);
    // mốc là trung điểm hai xương mắt (左目 / 右目).
    faceFwd: 0.46, facePalmX: 0.0, facePalmY: 0.02,
    faceDirX: -0.97, faceDirY: -0.14, faceDirZ: 0.0,
    faceTiltX: 0.0, faceTiltY: 0.0,
    facePoleX: 1.30, facePoleY: 0.95, facePoleZ: 0.15,
    fingerOpen: 0.95, thumbSide: 0.80, thumbFwd: 0.55,
    palmDist: 0.45
  };

  function idleCoverGuard() {
    return {
      active: false, chestExposed: false, wombExposed: false, mode: '',
      pantiesOff: false, eggOn: false, vaginaOpen: false, vaginaTouched: false, reasons: []
    };
  }

  // Exposure rules per outfit family (only the Sparkle profile has these outfits):
  //   • underwear off  → both gestures (chest + wombtattoo)
  //   • phoenix        → BikiniTop off = chest, BikiniBottom off = wombtattoo
  //   • other families → chest-cover when the chest is exposed (old rule)
  function computeCoverExposure() {
    var res = {
      chest: false, womb: false, active: false, mode: '',
      chestExposed: false, wombExposed: false, pantiesOff: false,
      profile: '', family: '', outfit: '', reasons: []
    };
    var panel = window.SparxieOutfitPanel;
    if (!panel || typeof panel.getState !== 'function') return res;
    try {
      if (typeof panel.getProfile === 'function') res.profile = panel.getProfile();
      if (res.profile && res.profile !== 'sparkle') return res;
      var st = panel.getState();
      if (!st) return res;
      var fam = st.family || 'default';
      res.family = fam;
      res.outfit = st.outfit || '';
      var pcs = (st.pieces && st.pieces[fam]) || {};
      // Garments temporarily concealed (e.g. underwear hidden only for the Sữa
      // Hanabi milk serve) stay counted as worn so the exposure guard never
      // reports them as exposed while they are off-screen.
      try {
        var rxTc = window.sparkleReactions;
        var tc = rxTc && typeof rxTc.getTempConceal === 'function' ? rxTc.getTempConceal() : null;
        if (tc && tc.active && tc.pieces && tc.pieces.length) {
          var pcsEff = null;
          for (var ti = 0; ti < tc.pieces.length; ti++) {
            var tp = tc.pieces[ti];
            if (!tp || tp.family !== fam || tp.wasOn === false) continue;
            if (!pcsEff) {
              pcsEff = {};
              for (var tk in pcs) if (Object.prototype.hasOwnProperty.call(pcs, tk)) pcsEff[tk] = pcs[tk];
            }
            pcsEff[tp.piece] = true;
          }
          if (pcsEff) pcs = pcsEff;
        }
      } catch (_) {}
      var chest = false, womb = false, pantiesOff = false;
      if (st.outfit === 'nude' || fam === 'nude') {
        chest = true; womb = true; pantiesOff = true;
        res.reasons.push('nude');
      } else if (fam === 'phoenix') {
        chest = pcs.BikiniTop === false;
        womb = pcs.BikiniBottom === false;
        pantiesOff = womb;
        if (chest) res.reasons.push('BikiniTop');
        if (womb) res.reasons.push('BikiniBottom');
      } else {
        if (fam === 'default') {
          pantiesOff = pcs.Innerwear === false;
          chest = pantiesOff || !(pcs.Innerwear === true || pcs.Top === true);
        } else if (fam === 'succubus') {
          pantiesOff = pcs.Skirt_Panties === false;
          chest = pantiesOff || pcs.Top_Bra_Belt !== true;
        } else if (fam === 'undead') {
          pantiesOff = pcs.Panty === false;
          chest = pantiesOff || !(pcs.DressTop === true || pcs.Capelet === true || pcs.OfudaSling === true);
        }
        womb = pantiesOff;
        if (pantiesOff) res.reasons.push('pantiesOff');
        if (chest && !pantiesOff) res.reasons.push('chest');
      }
      res.chest = !!chest;
      res.womb = !!womb;
      res.chestExposed = !!chest;
      res.wombExposed = !!womb;
      res.pantiesOff = !!pantiesOff;
      res.active = res.chest || res.womb;
      res.mode = res.chest && res.womb ? 'both' : (res.chest ? 'chest' : (res.womb ? 'wombtattoo' : ''));
    } catch (e) { /* ignore */ }
    return res;
  }

  function resolveCoverModes(opts) {
    opts = opts || {};
    var chest = false, womb = false;
    var list = Array.isArray(opts.modes) ? opts.modes : (Array.isArray(opts.targets) ? opts.targets : null);
    if (list) {
      for (var i = 0; i < list.length; i++) {
        var it = String(list[i] || '').toLowerCase();
        if (it === 'chest' || it === 'cover') chest = true;
        else if (it === 'wombtattoo' || it === 'womb' || it === 'belly' || it === 'lower') womb = true;
        else if (it === 'both' || it === 'all') { chest = true; womb = true; }
      }
    }
    if (opts.chest === true) chest = true;
    if (opts.womb === true || opts.wombtattoo === true) womb = true;
    if (!chest && !womb) {
      var m = String(opts.mode || opts.target || '').toLowerCase();
      if (m === 'both' || m === 'all') { chest = true; womb = true; }
      else if (m === 'wombtattoo' || m === 'womb' || m === 'belly' || m === 'lower') { womb = true; }
      else if (m === 'auto') {
        var ex = computeCoverExposure();
        chest = !!ex.chest;
        womb = !!ex.womb;
      } else { chest = true; } // default / 'chest' / 'cover'
    }
    return { chest: chest, wombtattoo: womb };
  }

  function buildCoverChannel(opts, now) {
    opts = opts || {};
    var delayMs = Math.max(0, Number(opts.delayMs) || 0);
    var inMs = clamp(Number(opts.inMs) || 650, 120, 3000);
    var outMs = clamp(Number(opts.outMs) || 800, 120, 4000);
    var totalMs;
    if (opts.totalMs !== undefined && isFinite(Number(opts.totalMs))) {
      totalMs = Number(opts.totalMs);
    } else if (opts.holdMs !== undefined && isFinite(Number(opts.holdMs))) {
      totalMs = inMs + Number(opts.holdMs) + outMs;
    } else {
      totalMs = COVER_TOTAL_MS;
    }
    totalMs = Math.round(clamp(totalMs, inMs + outMs + 200, 300000));
    var durIn = inMs / 1000;
    var durOut = outMs / 1000;
    var durHold = (totalMs - inMs - outMs) / 1000;
    return {
      startAt: now + delayMs, delayMs: delayMs, inMs: inMs, outMs: outMs,
      durIn: durIn, durHold: durHold, durOut: durOut, totalMs: totalMs,
      auto: !!opts.auto, reason: opts.reason || '',
      weight: 0, phase: 'delayed', elapsedMs: 0, remainingMs: totalMs + delayMs
    };
  }

  function coverChannelState(ch, now) {
    if (!ch) return null;
    var meta = { auto: !!ch.auto, reason: ch.reason || '' };
    var t0 = now - ch.startAt;
    if (t0 < 0) {
      return Object.assign({
        active: true, phase: 'delayed', weight: 0, elapsedMs: 0,
        remainingMs: ch.totalMs - t0, totalMs: ch.totalMs, delayMs: ch.delayMs
      }, meta);
    }
    if (t0 >= ch.totalMs) {
      return Object.assign({
        active: false, phase: 'done', weight: 0, elapsedMs: ch.totalMs,
        remainingMs: 0, totalMs: ch.totalMs, delayMs: ch.delayMs
      }, meta);
    }
    var t = t0 / 1000;
    var w, phase;
    if (t < ch.durIn) { w = t / ch.durIn; phase = 'in'; }
    else if (t < ch.durIn + ch.durHold) { w = 1; phase = 'hold'; }
    else { w = 1 - (t - ch.durIn - ch.durHold) / ch.durOut; phase = 'out'; }
    w = clamp(w, 0, 1);
    w = w * w * (3 - 2 * w);
    return Object.assign({
      active: true, phase: phase, weight: w,
      elapsedMs: Math.min(ch.totalMs, t0), remainingMs: Math.max(0, ch.totalMs - t0),
      totalMs: ch.totalMs, delayMs: ch.delayMs
    }, meta);
  }

  // Re-triggering a channel that is already fading in / holding (e.g. dragging the
  // vaginaOpen slider, or an exposure cover refreshed by speech hooks) must NOT
  // restart the fade from weight 0 (that would make the hand dip and re-rise).
  // Keep the current weight and simply extend the hold so the cover stays smooth.
  function refreshCoverChannel(ch, opts, now) {
    var nc = buildCoverChannel(opts, now);
    if (!ch || opts.restart === true) return nc;
    var st = coverChannelState(ch, now);
    if (!st || !st.active || st.phase === 'out' || st.phase === 'delayed') return nc;
    var elapsed = Math.max(0, now - ch.startAt);
    var wantHoldEnd = elapsed + (nc.delayMs || 0) + nc.durHold * 1000;
    var curHoldEnd = (ch.durIn + ch.durHold) * 1000;
    if (wantHoldEnd > curHoldEnd) {
      ch.totalMs = Math.round(wantHoldEnd + ch.durOut * 1000);
      ch.durHold = Math.max(0, (ch.totalMs - ch.durIn * 1000 - ch.durOut * 1000) / 1000);
    }
    // A manual trigger takes ownership of the channel; an auto trigger never
    // downgrades a channel the user started by hand. A specific intimate trigger
    // (slider / cum / tattoo / egg) takes over an exposure-driven channel so
    // wearing clothes again does not drop that cover early.
    if (!opts.auto) { ch.auto = false; ch.reason = opts.reason || 'manual'; }
    else if (ch.auto && ch.reason === 'exposure' && opts.reason && opts.reason !== 'exposure' && opts.reason !== 'line') { ch.reason = opts.reason; }
    return ch;
  }

  // ── Màn "che mặt" ngại ngùng khi vừa lộ hàng (giống clip) ──
  // Khi exposure vừa kích hoạt, outfit_reactions gọi startFaceCover(): tay trái
  // đưa lên che mắt trong lúc câu thoại phản ứng được đọc (giữ nguyên chừng nào
  // còn đang nói), rồi hạ xuống để chuyển sang tư thế che ngực / bụng dưới.
  var coverFace = null;
  var faceInMs = 0.48, faceOutMs = 0.52;
  function faceEase(w) { w = clamp(w, 0, 1); return w * w * (3 - 2 * w); }
  function faceWeightAt(f, now) {
    if (!f) return 0;
    var w;
    if (f.outAt) {
      var ot = (now - f.outAt) / Math.max(1, f.outMs * 1000);
      if (ot >= 1) return 0;
      w = 1 - ot;
    } else {
      w = (now - f.startAt) / Math.max(1, f.inMs * 1000);
    }
    return faceEase(w);
  }
  function coverFaceSpeechBusy() {
    try {
      var app = window.sparkleApp;
      if (app) {
        if (typeof app.isSpeaking === 'function' && app.isSpeaking()) return true;
        if (typeof app.getSpeechQueue === 'function') {
          var q = app.getSpeechQueue();
          if (q && (q.isSpeaking || (q.pending && q.pending.length))) return true;
        }
      }
      var rx = window.sparkleReactions;
      if (rx && typeof rx.peekPending === 'function' && rx.peekPending()) return true;
    } catch (e) { /* bỏ qua */ }
    return false;
  }
  function startFaceFadeOut(now, outMs) {
    var f = coverFace;
    if (!f || f.outAt) return;
    f.outMs = Math.max(0.08, outMs || faceOutMs);
    f.outAt = now;
    coverDebug = null;
  }
  function updateFaceCover(now) {
    var f = coverFace;
    if (!f) return 0;
    if (f.outAt) {
      if (now - f.outAt >= f.outMs * 1000) { coverFace = null; return 0; }
      return faceWeightAt(f, now);
    }
    var busy = coverFaceSpeechBusy();
    // Giữ tay che mặt chừng nào câu thoại còn đang đọc (tối đa maxUntil).
    if (busy && now < f.maxUntil) f.holdUntil = Math.max(f.holdUntil, now + 300);
    if (!f.hardOutAt) {
      if (now >= f.maxUntil || now >= f.holdUntil) f.forceOutAt = f.forceOutAt || now;
    }
    var wantOutAt = f.hardOutAt || f.forceOutAt;
    if (wantOutAt && now >= wantOutAt) {
      if (f.hardOutAt) startFaceFadeOut(now, f.hardOutMs || 0.34);
      else if (busy && now < f.maxUntil) f.forceOutAt = now + 200;
      else startFaceFadeOut(now, faceOutMs);
    }
    return faceWeightAt(f, now);
  }
  function startFaceCover(opts) {
    opts = opts || {};
    var now = performance.now();
    var minMs = Math.max(0, opts.minMs != null ? Number(opts.minMs) : 1500);
    var holdMs = Math.max(minMs, opts.holdMs != null ? Number(opts.holdMs) : 2400);
    var maxMs = Math.max(holdMs, opts.maxMs != null ? Number(opts.maxMs) : 9000);
    if (coverFace && coverFace.outAt) {
      // Đang hạ tay mà lại lộ tiếp: giữ nguyên độ cao hiện tại rồi đưa lên lại.
      var curW = faceWeightAt(coverFace, now);
      coverFace.outAt = 0;
      coverFace.startAt = now - curW * coverFace.inMs * 1000;
      coverFace.minUntil = Math.max(coverFace.minUntil, now + minMs);
      coverFace.holdUntil = Math.max(now + holdMs, coverFace.holdUntil);
      coverFace.maxUntil = Math.max(now + maxMs, coverFace.maxUntil);
      coverFace.forceOutAt = 0; coverFace.hardOutAt = 0;
    } else if (coverFace) {
      // Đang che mặt: chỉ kéo dài thời gian giữ, không giật tay. Huỷ lệnh hạ tay
      // còn treo từ lượt trước để tay kịp ở lại che mặt cho câu thoại mới.
      coverFace.minUntil = Math.max(coverFace.minUntil, now + minMs);
      coverFace.holdUntil = Math.max(coverFace.holdUntil, now + holdMs);
      coverFace.maxUntil = Math.max(coverFace.maxUntil, now + maxMs);
      if (!coverFace.hardOutAt) coverFace.forceOutAt = 0;
    } else {
      coverFace = {
        startAt: now, inMs: Math.max(0.08, opts.inMs != null ? Number(opts.inMs) : faceInMs),
        outMs: faceOutMs, minUntil: now + minMs, holdUntil: now + holdMs,
        maxUntil: now + maxMs, outAt: 0, forceOutAt: 0, hardOutAt: 0, hardOutMs: 0
      };
    }
    coverDebug = null;
    lastFrameAt = now;
    if (visible && !paused && renderer && !rafId) startLoop();
    return getFaceCoverState(now);
  }
  function endFaceCover(delayMs) {
    var f = coverFace;
    if (!f || f.outAt || f.hardOutAt) return false;
    f.forceOutAt = performance.now() + Math.max(0, Number(delayMs) || 0);
    return true;
  }
  function stopFaceCover() {
    if (!coverFace) return false;
    coverFace = null;
    coverDebug = null;
    return true;
  }
  function getFaceCoverState(now) {
    var t = typeof now === 'number' ? now : performance.now();
    var f = coverFace;
    if (!f) return { active: false, phase: 'idle', weight: 0, elapsedMs: 0, remainingMs: 0 };
    var w = faceWeightAt(f, t);
    var phase;
    if (f.outAt) phase = (t - f.outAt >= f.outMs * 1000) ? 'done' : 'out';
    else if (t - f.startAt < f.inMs * 1000) phase = 'in';
    else phase = 'hold';
    return {
      active: w > 0.0005, phase: phase, weight: w,
      elapsedMs: Math.max(0, t - f.startAt),
      remainingMs: f.outAt ? Math.max(0, f.outMs * 1000 - (t - f.outAt)) : Math.max(0, f.holdUntil - t),
      holdUntil: f.holdUntil, maxUntil: f.maxUntil
    };
  }

  function playCoverGesture(opts) {
    opts = opts || {};
    var now = performance.now();
    var modes = resolveCoverModes(opts);
    if (!modes.chest && !modes.wombtattoo) {
      return { ok: false, mode: '', modes: [], delayMs: 0, durationMs: 0, totalMs: 0, inMs: 0, holdMs: 0, outMs: 0 };
    }
    // Một lệnh che cụ thể (bấm nút, kéo thanh trượt, ấn ký, cum...) phải hạ tay
    // che mặt xuống ngay để tay chuyển sang che ngực / bụng dưới; chỉ lệnh tự
    // động do lộ hàng (reason 'exposure') mới đi kèm màn che mặt ngại ngùng.
    if (coverFace && !coverFace.outAt && (opts.reason || '') !== 'exposure' && opts.keepFace !== true) {
      coverFace.hardOutAt = now;
      coverFace.hardOutMs = 0.34;
      coverFace.forceOutAt = 0;
    }
    if (!coverGesture) {
      coverGesture = {
        channels: {}, guard: null, guardAt: -1e9, guardDirty: true, vaginaTouched: false,
        lastStepAt: now, releaseW: 0, releaseAt: now,
        guessReleaseW: isGuessRoundActive() ? 1 : 0, guessReleaseAt: now
      };
    }
    var g = coverGesture;
    g.channels = g.channels || {};
    var ch = buildCoverChannel(opts, now);
    var res = {
      ok: true, mode: '', modes: [], delayMs: ch.delayMs, durationMs: ch.delayMs + ch.totalMs,
      totalMs: ch.totalMs, inMs: ch.inMs, holdMs: Math.round(ch.durHold * 1000), outMs: ch.outMs,
      auto: !!opts.auto, reason: opts.reason || ''
    };
    if (modes.chest) { g.channels.chest = refreshCoverChannel(g.channels.chest, opts, now); res.modes.push('chest'); }
    if (modes.wombtattoo) { g.channels.wombtattoo = refreshCoverChannel(g.channels.wombtattoo, opts, now); res.modes.push('wombtattoo'); }
    res.mode = res.modes.length === 2 ? 'both' : res.modes[0];
    var firstCh = g.channels[res.modes[0]];
    if (firstCh) res.totalMs = firstCh.totalMs;
    g.guardDirty = true;
    coverDebug = null;
    lastFrameAt = now;
    if (visible && !paused && renderer && !rafId) startLoop();
    return res;
  }

  // stopCoverGesture()               → stop every channel
  // stopCoverGesture({mode:'chest'}) → stop only that channel (keeps the other one)
  // stopCoverGesture({modes:[...]})  → stop the listed channels
  function stopCoverGesture(opts) {
    opts = opts || {};
    var hadFace = !!coverFace;
    var list = Array.isArray(opts.modes) ? opts.modes : (opts.mode !== undefined && opts.mode !== null ? [opts.mode] : null);
    if (!list || !list.length) {
      var hadAny = !!coverGesture || hadFace;
      coverGesture = null;
      coverFace = null;
      coverDebug = null;
      return hadAny;
    }
    if (!coverGesture) {
      if (!hadFace) return false;
      coverFace = null;
      coverDebug = null;
      return true;
    }
    var chest = false, womb = false;
    for (var i = 0; i < list.length; i++) {
      var m = String(list[i] || '').toLowerCase();
      if (m === 'both' || m === 'all') { chest = true; womb = true; }
      else if (m === 'chest' || m === 'cover') chest = true;
      else if (m === 'wombtattoo' || m === 'womb' || m === 'belly' || m === 'lower') womb = true;
    }
    var chs = coverGesture.channels || {};
    var removed = false;
    if (chest && chs.chest) { delete chs.chest; removed = true; }
    if (womb && chs.wombtattoo) { delete chs.wombtattoo; removed = true; }
    if (removed) coverDebug = null;
    if (!chs.chest && !chs.wombtattoo) {
      // Không còn tay nào che thì màn che mặt (nếu có) cũng kết thúc.
      coverGesture = null;
      coverFace = null;
      coverDebug = null;
      if (hadFace) removed = true;
    }
    return removed;
  }

  function getCoverGestureState(now) {
    var t = typeof now === 'number' ? now : performance.now();
    var g = coverGesture;
    var guard = g ? (g.guard || readCoverGuard(g, t)) : idleCoverGuard();
    var chestSt = g && g.channels.chest ? coverChannelState(g.channels.chest, t) : null;
    var wombSt = g && g.channels.wombtattoo ? coverChannelState(g.channels.wombtattoo, t) : null;
    var faceSt = getFaceCoverState(t);
    var activeChs = [];
    var modes = [];
    if (chestSt && chestSt.active) { activeChs.push(chestSt); modes.push('chest'); }
    if (wombSt && wombSt.active) { activeChs.push(wombSt); modes.push('wombtattoo'); }
    var dbg = coverDebug || {};
    var faceInfo = { active: !!(faceSt && faceSt.active), phase: faceSt ? faceSt.phase : 'idle', weight: faceSt ? faceSt.weight : 0 };
    var release = coverReleaseInfo(g);
    if (!activeChs.length) {
      return {
        active: false, phase: 'idle', weight: 0, totalMs: 0, elapsedMs: 0, remainingMs: 0, delayMs: 0,
        mode: '', modes: [], chest: chestSt, wombtattoo: wombSt,
        channels: { chest: chestSt, wombtattoo: wombSt },
        face: faceSt || null, faceActive: faceInfo.active, facePhase: faceInfo.phase, faceWeight: faceInfo.weight,
        lowering: false, lowerWeight: 0, vaginaGuard: false,
        guard: guard, guardActive: !!guard.active,
        release: release, handReleaseWeight: release.weight, handReleased: release.active,
        handTargets: null, leftPalmWorld: null, rightPalmWorld: null, leftHandPos: null
      };
    }
    var phases = [];
    var delayMs = 0, totalMs = 0, elapsedMs = 0, remainingMs = 0, weight = 0;
    for (var i = 0; i < activeChs.length; i++) {
      var c = activeChs[i];
      phases.push(c.phase);
      if ((c.delayMs || 0) > delayMs) delayMs = c.delayMs || 0;
      if ((c.totalMs || 0) > totalMs) totalMs = c.totalMs;
      if ((c.elapsedMs || 0) > elapsedMs) elapsedMs = c.elapsedMs || 0;
      if ((c.remainingMs || 0) > remainingMs) remainingMs = c.remainingMs;
      if ((c.weight || 0) > weight) weight = c.weight;
    }
    var phase;
    if (phases.indexOf('in') >= 0) phase = 'in';
    else if (phases.indexOf('hold') >= 0) phase = 'hold';
    else if (phases.indexOf('out') >= 0) phase = 'out';
    else phase = phases[0] || 'delayed';
    var wombW = wombSt ? wombSt.weight : 0;
    return {
      active: true, phase: phase, weight: weight,
      totalMs: totalMs, elapsedMs: Math.min(totalMs, elapsedMs),
      remainingMs: remainingMs, delayMs: delayMs,
      mode: modes.length === 2 ? 'both' : modes[0],
      modes: modes,
      chest: chestSt, wombtattoo: wombSt,
      channels: { chest: chestSt, wombtattoo: wombSt },
      face: faceSt || null, faceActive: faceInfo.active, facePhase: faceInfo.phase, faceWeight: faceInfo.weight,
      lowering: wombW > 0.02, lowerWeight: wombW, vaginaGuard: wombW > 0.5,
      guard: guard, guardActive: !!guard.active,
      release: release, handReleaseWeight: release.weight, handReleased: release.active,
      handTargets: dbg.targets || null,
      leftPalmWorld: dbg.leftPalmWorld || null,
      rightPalmWorld: dbg.rightPalmWorld || null,
      leftHandPos: dbg.leftPalmWorld || null,
      chestPalmWorld: dbg.chestPalmWorld || null,
      wombPalmWorld: dbg.wombPalmWorld || null,
      clearance: dbg.clearance || null
    };
  }

  function readCoverGuard(g, now) {
    if (g && g.guard && !g.guardDirty && (now - g.guardAt) < 200) return g.guard;
    var ex = computeCoverExposure();
    var eggOn = false, vagOpen = false;
    var panel = window.SparxieOutfitPanel;
    try {
      if (panel && typeof panel.getState === 'function') {
        var st = panel.getState();
        if (st) {
          eggOn = Number(st.extras && st.extras.egg) > 0;
          vagOpen = Number(st.sliders && st.sliders.vaginaOpen) > 0;
        }
      }
    } catch (e) { /* ignore */ }
    var res = {
      active: !!(ex.active || eggOn || vagOpen || (g && g.vaginaTouched)),
      chestExposed: !!ex.chest, wombExposed: !!ex.womb, mode: ex.mode || '',
      pantiesOff: !!ex.pantiesOff, eggOn: eggOn, vaginaOpen: vagOpen,
      vaginaTouched: !!(g && g.vaginaTouched),
      reasons: (ex.reasons || []).concat(eggOn ? ['egg'] : [], vagOpen ? ['vaginaOpen'] : [])
    };
    if (g) { g.guard = res; g.guardAt = now; g.guardDirty = false; }
    return res;
  }

  // Pick stable skin vertices that sit on the front of each breast (Chest+ max)
  // and on the VaginaOpen point; they are re-skinned every frame so the hand
  // targets follow the body sway, sliders and poses exactly.
  function ensureCoverLandmarks(mesh) {
    if (!mesh || !mesh.geometry) return null;
    var ms = mesh.__spxMorphs;
    if (coverLandmarks.mesh === mesh && coverLandmarks.ms === ms &&
        coverLandmarks.chestL >= 0 && coverLandmarks.chestR >= 0 && coverLandmarks.vagina >= 0) {
      return coverLandmarks;
    }
    coverLandmarks = { mesh: mesh, ms: ms, chestL: -1, chestR: -1, vagina: -1 };
    if (!ms || !ms.base || !ms.dictionary || !ms.entries) return coverLandmarks;
    var geo = mesh.geometry;
    var base = ms.base;
    var vc = Math.floor(base.length / 3);
    var body = new Uint8Array(vc);
    var idx = geo.index ? geo.index.array : null;
    var count = 0;
    if (idx && geo.groups && geo.groups.length) {
      for (var gi = 0; gi < geo.groups.length; gi++) {
        var gr = geo.groups[gi];
        if (gr.materialIndex !== 0) continue;
        for (var q = gr.start; q < gr.start + gr.count && q < idx.length; q++) body[idx[q]] = 1;
      }
      for (var b = 0; b < vc; b++) if (body[b]) count++;
    }
    if (count < 100) { body.fill(1); count = vc; }
    function pick(name, accept, score) {
      var di = ms.dictionary[name];
      var e = di !== undefined ? ms.entries[di] : null;
      if (!e || !e.indices || !e.dpos) return -1;
      var best = -1, bestScore = -Infinity;
      for (var j = 0; j < e.indices.length; j++) {
        var vi = e.indices[j];
        if (vi < 0 || vi >= vc || !body[vi]) continue;
        var dx = e.dpos[j * 3], dy = e.dpos[j * 3 + 1], dz = e.dpos[j * 3 + 2];
        var L = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (L < 0.04) continue;
        var x = base[vi * 3], y = base[vi * 3 + 1], z = base[vi * 3 + 2];
        var x1 = x + dx, y1 = y + dy, z1 = z + dz;
        if (!accept(x, y, z, x1, y1, z1, L)) continue;
        var sc = score(x, y, z, x1, y1, z1, L);
        if (sc > bestScore) { bestScore = sc; best = vi; }
      }
      return best;
    }
    coverLandmarks.chestL = pick('Chest+',
      function (x, y, z, x1, y1, z1, L) { return L > 0.15 && x1 > 0.15 && x1 < 1.05 && y1 > 12.0 && y1 < 13.05; },
      function (x, y, z, x1, y1, z1) { return z1 - Math.abs(y1 - 12.55) * 0.35 - Math.abs(x1 - 0.56) * 0.2; });
    coverLandmarks.chestR = pick('Chest+',
      function (x, y, z, x1, y1, z1, L) { return L > 0.15 && -x1 > 0.15 && -x1 < 1.05 && y1 > 12.0 && y1 < 13.05; },
      function (x, y, z, x1, y1, z1) { return z1 - Math.abs(y1 - 12.55) * 0.35 - Math.abs(-x1 - 0.56) * 0.2; });
    coverLandmarks.vagina = pick('VaginaOpen',
      function (x, y, z, x1, y1, z1, L) { return L > 0.04 && Math.abs(x1) <= 0.12 && y1 >= 8.95 && y1 <= 9.45; },
      function (x, y, z, x1, y1, z1) { return z1 - Math.abs(x1) * 0.8 - Math.abs(y1 - 9.22) * 0.3; });
    // Fallback when a morph entry is missing: nearest base vertex.
    if (coverLandmarks.vagina < 0 || coverLandmarks.chestL < 0 || coverLandmarks.chestR < 0) {
      var targetPts = { chestL: [0.56, 12.55, 1.3], chestR: [-0.56, 12.55, 1.3], vagina: [0, 9.22, 0.9] };
      for (var key in targetPts) {
        if (!Object.prototype.hasOwnProperty.call(targetPts, key) || coverLandmarks[key] >= 0) continue;
        var tp = targetPts[key], bestD = Infinity, bestV = -1;
        for (var v = 0; v < vc; v++) {
          if (!body[v]) continue;
          var ddx = base[v * 3] - tp[0], ddy = base[v * 3 + 1] - tp[1], ddz = base[v * 3 + 2] - tp[2];
          var dd = ddx * ddx + ddy * ddy + ddz * ddz;
          if (dd < bestD) { bestD = dd; bestV = v; }
        }
        coverLandmarks[key] = bestV;
      }
    }
    return coverLandmarks;
  }

  function coverVertexWorld(mesh, vi, out) {
    if (vi < 0 || !mesh || !mesh.geometry) return null;
    var pos = mesh.geometry.attributes && mesh.geometry.attributes.position;
    if (!pos || vi >= pos.count) return null;
    out.fromBufferAttribute(pos, vi);
    if (mesh.applyBoneTransform) mesh.applyBoneTransform(vi, out);
    out.applyMatrix4(mesh.matrixWorld);
    return out;
  }

  // Hand-local axes: f = wrist -> middle knuckle, s = index side (pinky -> index),
  // n = anatomical palm normal. Left and right hand bones are mirrored in local X,
  // so the palm normal flips sign between sides: n = f × s for the left hand but
  // n = -(f × s) for the right hand (otherwise the right palm faces outward).
  function handLocalBasis(mesh, hand, side) {
    var mid = findBoneByName(mesh, side + '中指１');
    if (!mid) return null;
    var midL = hand.worldToLocal(mid.getWorldPosition(new THREE.Vector3()));
    var f = midL.clone().normalize();
    var s = null;
    var idxF = findBoneByName(mesh, side + '人指１');
    var pinky = findBoneByName(mesh, side + '小指１');
    if (idxF && pinky) {
      var a = hand.worldToLocal(idxF.getWorldPosition(new THREE.Vector3()));
      var b = hand.worldToLocal(pinky.getWorldPosition(new THREE.Vector3()));
      s = a.sub(b);
      s.addScaledVector(f, -s.dot(f));
    }
    if (!s || s.lengthSq() < 1e-8) {
      s = new THREE.Vector3(0, 0, 1);
      s.addScaledVector(f, -s.dot(f));
    }
    if (s.lengthSq() < 1e-8) s.set(0, 1, 0).addScaledVector(f, -f.y);
    s.normalize();
    var sign = side === '右' ? -1 : 1;
    var n = new THREE.Vector3().crossVectors(f, s).normalize().multiplyScalar(sign);
    var sb = new THREE.Vector3().crossVectors(n, f).normalize();
    return { f: f, s: sb, n: n };
  }

  function coverHandWorldQuat(local, fingerDir, palmNormal) {
    var F = fingerDir.clone().normalize();
    var N = palmNormal.clone().addScaledVector(F, -palmNormal.dot(F));
    if (N.lengthSq() < 1e-6) N.set(0, 0, 1).addScaledVector(F, -F.z);
    if (N.lengthSq() < 1e-6) N.set(1, 0, 0).addScaledVector(F, -F.x);
    N.normalize();
    // The local basis (f, s, n) is right-handed for the left hand (n = f×s)
    // but left-handed for the right hand (n = -(f×s)). Build the world radial
    // axis with the same handedness; otherwise the right-hand matrix is a
    // reflection and the palm ends up twisted away from the body.
    var handed = local.n.dot(new THREE.Vector3().crossVectors(local.f, local.s));
    var S = handed >= 0
      ? new THREE.Vector3().crossVectors(N, F).normalize()
      : new THREE.Vector3().crossVectors(F, N).normalize();
    var mDes = new THREE.Matrix4().makeBasis(F, S, N);
    var mLoc = new THREE.Matrix4().makeBasis(local.f, local.s, local.n);
    var m = mDes.multiply(mLoc.transpose());
    return new THREE.Quaternion().setFromRotationMatrix(m);
  }

  // Straighten the finger joints while a cover hand is active so the hand lies
  // open and flat (the idle clip sometimes curls the fingers into a fist).
  // The chest hand then curls its fingers around the right breast (chestGrip) so
  // the palm presses and the fingers hug the mound like in the reference clip.
  var COVER_FINGER_BONES = ['親指０', '親指１', '親指２', '人指１', '人指２', '人指３',
    '中指１', '中指２', '中指３', '薬指１', '薬指２', '薬指３', '小指１', '小指２', '小指３'];
  var COVER_CURL_BONES = [
    ['人指１', '人指２', '人指３'],
    ['中指１', '中指２', '中指３'],
    ['薬指１', '薬指２', '薬指３'],
    ['小指１', '小指２', '小指３']
  ];
  // Joint curl angles (radians at grip = 1) and per-finger multipliers: the
  // pinky curls a little more than the index, like a hand cupping a round mound.
  var COVER_CURL_ANGLES = [0.30, 0.52, 0.40];
  var COVER_CURL_FINGER_SCALE = [0.94, 1.0, 1.06, 1.14];

  // Curl the four fingers toward the palm normal (hand basis: f = wrist->middle
  // knuckle, n = anatomical palm normal). Rotation axis a = f × n rotates the
  // finger direction toward n, i.e. closes the fingers around what the palm holds.
  function curlCoverFingers(g, mesh, side, hand, local, amt) {
    amt = clamp(amt, 0, 1.5);
    if (amt <= 0.001 || !hand || !local) return;
    var hq = hand.getWorldQuaternion(new THREE.Quaternion());
    var Fw = local.f.clone().applyQuaternion(hq).normalize();
    var Nw = local.n.clone().applyQuaternion(hq).normalize();
    var axis = new THREE.Vector3().crossVectors(Fw, Nw);
    if (axis.lengthSq() < 1e-8) return;
    axis.normalize();
    if (!g.fingers || g.fingers.mesh !== mesh) g.fingers = { mesh: mesh };
    var key = 'curl' + side;
    if (!g.fingers[key]) {
      var groups = [];
      for (var f = 0; f < COVER_CURL_BONES.length; f++) {
        var chain = [];
        for (var j = 0; j < COVER_CURL_BONES[f].length; j++) {
          var b = findBoneByName(mesh, side + COVER_CURL_BONES[f][j]);
          if (b) chain.push(b);
        }
        if (chain.length) groups.push(chain);
      }
      g.fingers[key] = groups;
    }
    var groups = g.fingers[key];
    var pw = new THREE.Quaternion(), qW = new THREE.Quaternion(), dq = new THREE.Quaternion();
    for (var a = 0; a < groups.length; a++) {
      var gchain = groups[a];
      var fmul = COVER_CURL_FINGER_SCALE[a] || 1;
      for (var k = 0; k < gchain.length; k++) {
        var bone = gchain[k];
        var ang = COVER_CURL_ANGLES[k] * amt * fmul;
        if (ang <= 0.0005) continue;
        bone.parent.getWorldQuaternion(pw);
        qW.setFromAxisAngle(axis, ang);
        dq.copy(pw).invert().multiply(qW).multiply(pw);
        bone.quaternion.premultiply(dq);
        bone.updateMatrixWorld(true);
      }
    }
  }
  function coverFingerList(g, mesh, side, key) {
    if (!g.fingers || g.fingers.mesh !== mesh) g.fingers = { mesh: mesh };
    if (g.fingers[key]) return g.fingers[key];
    var list = [];
    for (var i = 0; i < COVER_FINGER_BONES.length; i++) {
      var b = findBoneByName(mesh, side + COVER_FINGER_BONES[i]);
      if (b) list.push(b);
    }
    g.fingers[key] = list;
    return list;
  }
  function openCoverFingers(g, mesh, side, key, w) {
    var amt = clamp(w, 0, 1) * clamp(Number(coverParams.fingerOpen) || 0, 0, 1);
    if (amt <= 0.001) return;
    var list = coverFingerList(g, mesh, side, key);
    var ident = g.identQuat || (g.identQuat = new THREE.Quaternion());
    for (var i = 0; i < list.length; i++) list[i].quaternion.slerp(ident, amt);
  }

  // Lay the thumb flat in the palm plane (toward the index side + slightly
  // toward the fingers). In the MMD rest pose the thumb juts out on the palm
  // side, so a hand pressed palm-on-body would otherwise push the thumb tip
  // deep into the torso. Rotate 親指０ as a rigid chain so 親指１/２ follow.
  function flattenCoverThumb(g, mesh, side, w, hand, local) {
    var amt = clamp(w, 0, 1) * clamp(Number(coverParams.fingerOpen) || 0, 0, 1);
    if (amt <= 0.001 || !hand || !local) return;
    var t0 = findBoneByName(mesh, side + '親指０');
    var t2 = findBoneByName(mesh, side + '親指２');
    if (!t0 || !t2) return;
    var hq = hand.getWorldQuaternion(new THREE.Quaternion());
    var Fw = local.f.clone().applyQuaternion(hq).normalize();
    var Sw = local.s.clone().applyQuaternion(hq).normalize();
    var p0 = t0.getWorldPosition(new THREE.Vector3());
    var p2 = t2.getWorldPosition(new THREE.Vector3());
    var v = p2.sub(p0);
    var len = v.length();
    if (len < 1e-4) return;
    var ts = Number(coverParams.thumbSide), tf = Number(coverParams.thumbFwd);
    if (!isFinite(ts)) ts = 0.8;
    if (!isFinite(tf)) tf = 0.55;
    // local.s is n × f: index side for the left hand, pinky side for the right.
    var tgt = Sw.clone().multiplyScalar(side === '右' ? -ts : ts).addScaledVector(Fw, tf);
    if (tgt.lengthSq() < 1e-6) return;
    tgt.normalize();
    var qW = new THREE.Quaternion().setFromUnitVectors(v.multiplyScalar(1 / len), tgt);
    var localDelta = hq.clone().invert().multiply(qW).multiply(hq);
    var qNew = localDelta.multiply(t0.quaternion.clone());
    t0.quaternion.slerp(qNew, amt);
    t0.updateMatrixWorld(true);
  }

  // Solve upper-arm / forearm / hand local quaternions reaching a world-space
  // wrist target with the elbow pulled toward `pole`, then restore the base pose.
  function solveArmCover(upper, lower, hand, target, pole, handWorldQuat) {
    var baseU = upper.quaternion.clone(), baseL = lower.quaternion.clone(), baseH = hand.quaternion.clone();
    function restore() {
      upper.quaternion.copy(baseU);
      lower.quaternion.copy(baseL);
      hand.quaternion.copy(baseH);
      upper.updateMatrixWorld(true);
    }
    var S = new THREE.Vector3(), E = new THREE.Vector3(), W = new THREE.Vector3();
    upper.getWorldPosition(S); lower.getWorldPosition(E); hand.getWorldPosition(W);
    var L1 = S.distanceTo(E), L2 = E.distanceTo(W);
    var d = target.clone().sub(S);
    var dist = d.length();
    if (dist < 1e-4 || L1 < 1e-4 || L2 < 1e-4) return { upper: baseU, lower: baseL, hand: baseH };
    d.multiplyScalar(1 / dist);
    dist = clamp(dist, Math.abs(L1 - L2) + 0.03, L1 + L2 - 0.03);
    var T = S.clone().addScaledVector(d, dist);
    var a = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist);
    var h2 = L1 * L1 - a * a;
    var h = h2 > 0 ? Math.sqrt(h2) : 0;
    var pv = pole.clone().sub(S);
    pv.addScaledVector(d, -pv.dot(d));
    if (pv.lengthSq() < 1e-5) {
      pv.set(0, -1, 0);
      pv.addScaledVector(d, -pv.dot(d));
    }
    pv.normalize();
    var Enew = S.clone().addScaledVector(d, a).addScaledVector(pv, h);
    var cur = E.clone().sub(S).normalize();
    var des = Enew.clone().sub(S).normalize();
    var dq = new THREE.Quaternion().setFromUnitVectors(cur, des);
    var pw = new THREE.Quaternion(), wq = new THREE.Quaternion();
    upper.parent.getWorldQuaternion(pw);
    upper.getWorldQuaternion(wq);
    upper.quaternion.copy(pw.clone().invert().multiply(dq.clone().multiply(wq)));
    upper.updateMatrixWorld(true);
    // forearm
    lower.getWorldPosition(E);
    hand.getWorldPosition(W);
    cur.copy(W).sub(E).normalize();
    des.copy(T).sub(E).normalize();
    dq.setFromUnitVectors(cur, des);
    lower.parent.getWorldQuaternion(pw);
    lower.getWorldQuaternion(wq);
    lower.quaternion.copy(pw.clone().invert().multiply(dq.clone().multiply(wq)));
    lower.updateMatrixWorld(true);
    // hand orientation: full basis so the palm faces the body and fingers follow fingerDir
    if (handWorldQuat) {
      hand.parent.getWorldQuaternion(pw);
      hand.quaternion.copy(pw.clone().invert().multiply(handWorldQuat));
    }
    var solved = { upper: upper.quaternion.clone(), lower: lower.quaternion.clone(), hand: hand.quaternion.clone() };
    restore();
    return solved;
  }

  function coverPalmWorld(hand, finger) {
    var W = hand.getWorldPosition(new THREE.Vector3());
    if (!finger) return W;
    var F = finger.getWorldPosition(new THREE.Vector3());
    var v = F.sub(W);
    var len = v.length();
    if (len < 1e-6) return W;
    return W.addScaledVector(v, coverParams.palmDist / len);
  }

  function coverFrame(quat, fs) {
    return {
      x: new THREE.Vector3(1, 0, 0).applyQuaternion(quat).normalize(),
      y: new THREE.Vector3(0, 1, 0).applyQuaternion(quat).normalize(),
      z: new THREE.Vector3(0, 0, fs).applyQuaternion(quat).normalize()
    };
  }

  // Left arm (chest channel): crosses the torso horizontally from her left
  // shoulder and the left palm presses the FAR (character-right) breast, like
  // the Nefer clip. The right breast apex (Chest+ skinned vertex, chestR)
  // anchors the palm in front of the body; the wrist sits under/outside that
  // breast and the fingers point up across it.
  function solveChestCover(mesh, lms, chest, lU, lL, lH) {
    var cB = coverVertexWorld(mesh, lms.chestR, new THREE.Vector3());
    if (!cB) return null;
    var fs = extrasFrontSign || 1;
    var cq = chest.getWorldQuaternion(new THREE.Quaternion());
    var fr = coverFrame(cq, fs);
    var P = coverParams;
    var palm = cB.clone()
      .addScaledVector(fr.z, P.chestClear)
      .addScaledVector(fr.x, P.chestPalmX)
      .addScaledVector(fr.y, P.chestPalmY);
    var F = fr.x.clone().multiplyScalar(P.chestDirX)
      .addScaledVector(fr.y, P.chestDirY)
      .addScaledVector(fr.z, P.chestDirZ || 0).normalize();
    var N = fr.z.clone().multiplyScalar(-1)
      .addScaledVector(fr.x, P.chestTiltX || 0)
      .addScaledVector(fr.y, P.chestTiltY || 0).normalize();
    var wrist = palm.clone().addScaledVector(F, -P.palmDist);
    var qHand = coverHandWorldQuat(lms.handL, F, N);
    var SL = lU.getWorldPosition(new THREE.Vector3());
    var pole = SL.clone()
      .addScaledVector(fr.x, P.chestPoleX)
      .addScaledVector(fr.y, P.chestPoleY)
      .addScaledVector(fr.z, P.chestPoleZ);
    var solved = solveArmCover(lU, lL, lH, wrist, pole, qHand);
    return {
      solved: solved, palm: palm, wrist: wrist, F: F, N: N,
      shoulder: SL, frame: fr, nudge: new THREE.Vector3(P.chestNudgeX, P.chestNudgeY, P.chestNudgeZ)
    };
  }

  // Right hand (wombtattoo channel): the arm hangs down along her right side
  // (elbow low and slightly out, not raised forward) and the palm cups the
  // lower belly / crotch from the front, fingers spread pointing down, kept in
  // front of the body surface so nothing clips.
  function solveWombCover(mesh, lms, hipBone, rU, rL, rH) {
    var cV = coverVertexWorld(mesh, lms.vagina, new THREE.Vector3());
    if (!cV) return null;
    var fs = extrasFrontSign || 1;
    var hq = hipBone.getWorldQuaternion(new THREE.Quaternion());
    var fr = coverFrame(hq, fs);
    var P = coverParams;
    var wrist = cV.clone()
      .addScaledVector(fr.x, P.wombWristX)
      .addScaledVector(fr.y, P.wombWristY)
      .addScaledVector(fr.z, P.wombWristZ);
    var F = fr.x.clone().multiplyScalar(P.wombDirX)
      .addScaledVector(fr.y, P.wombDirY)
      .addScaledVector(fr.z, P.wombDirZ).normalize();
    var N = fr.z.clone().multiplyScalar(-1)
      .addScaledVector(fr.y, P.wombPalmTiltY || 0)
      .addScaledVector(fr.x, P.wombPalmTiltX || 0).normalize();
    var qHand = coverHandWorldQuat(lms.handR, F, N);
    var SR = rU.getWorldPosition(new THREE.Vector3());
    var pole = SR.clone()
      .addScaledVector(fr.x, P.wombPoleX)
      .addScaledVector(fr.y, P.wombPoleY)
      .addScaledVector(fr.z, P.wombPoleZ);
    var solved = solveArmCover(rU, rL, rH, wrist, pole, qHand);
    return {
      solved: solved, palm: wrist.clone().addScaledVector(F, P.palmDist), wrist: wrist, F: F, N: N,
      shoulder: SR, frame: fr, nudge: new THREE.Vector3(P.wombNudgeX, P.wombNudgeY, P.wombNudgeZ)
    };
  }

  // Midpoint of the two eye bones in world space (falls back to a fixed offset
  // from the head bone if the model has no separate eye bones).
  function coverEyeWorld(mesh, fr, headPos, out) {
    var eL = findBoneByName(mesh, '左目'), eR = findBoneByName(mesh, '右目');
    if (eL && eR) {
      var a = eL.getWorldPosition(new THREE.Vector3());
      var b = eR.getWorldPosition(new THREE.Vector3());
      return out.copy(a).add(b).multiplyScalar(0.5);
    }
    return out.copy(headPos).addScaledVector(fr.y, 0.63).addScaledVector(fr.z, 0.57);
  }

  // Left arm, shy face phase while the reaction line is being spoken: the hand
  // lies flat across the eyes, fingers pointing to her right, forearm crossing
  // in front of the face and elbow raised out to her left — like the reference
  // clip (frames 1-95). The head bone's frame anchors the pose so it follows
  // head sway/tilt each frame.
  function solveFaceCover(mesh, lms, head, lU, lL, lH) {
    var fs = extrasFrontSign || 1;
    var hq = head.getWorldQuaternion(new THREE.Quaternion());
    var fr = coverFrame(hq, fs);
    var H = head.getWorldPosition(new THREE.Vector3());
    var eye = coverEyeWorld(mesh, fr, H, new THREE.Vector3());
    var P = coverParams;
    var palm = eye.clone()
      .addScaledVector(fr.z, P.faceFwd)
      .addScaledVector(fr.x, P.facePalmX || 0)
      .addScaledVector(fr.y, P.facePalmY || 0);
    var F = fr.x.clone().multiplyScalar(P.faceDirX)
      .addScaledVector(fr.y, P.faceDirY)
      .addScaledVector(fr.z, P.faceDirZ || 0).normalize();
    var N = fr.z.clone().multiplyScalar(-1)
      .addScaledVector(fr.x, P.faceTiltX || 0)
      .addScaledVector(fr.y, P.faceTiltY || 0).normalize();
    var wrist = palm.clone().addScaledVector(F, -P.palmDist);
    var qHand = coverHandWorldQuat(lms.handL, F, N);
    var SL = lU.getWorldPosition(new THREE.Vector3());
    var pole = SL.clone()
      .addScaledVector(fr.x, P.facePoleX)
      .addScaledVector(fr.y, P.facePoleY)
      .addScaledVector(fr.z, P.facePoleZ);
    var solved = solveArmCover(lU, lL, lH, wrist, pole, qHand);
    return { solved: solved, palm: palm, wrist: wrist, F: F, N: N, shoulder: SL, frame: fr };
  }

  // RPS gesture motion (rps_game.js plays it via playAction with id
  // 'rps_<move>_<roundId>', kind 'action', one-shot). While that VMD is running
  // the right-hand (wombtattoo) cover overlay yields to the animation so the
  // right hand can rise and show rock/paper/scissors.
  function isRpsGestureMotionActive() {
    if (!currentMotion || !anim || !anim.isMotion) return false;
    if (currentMotion.kind !== 'action' || currentMotion.status !== 'playing') return false;
    if (currentMotion.hold) return false;
    return /^rps_/.test(String(currentMotion.id || ''));
  }

  // Đoán Tay: trong suốt một ván (từ lúc bắt đầu đến khi finished) toàn bộ overlay
  // che (che ngực, che bụng dưới lẫn che mặt) phải nhường chỗ cho VMD giấu tay /
  // lật tay. Chỉ khi ván kết thúc mới che lại; đồng hồ các kênh che được tạm dừng
  // trong lúc nhường chỗ để không hết hạn giữa chừng.
  function isGuessRoundActive() {
    try {
      var gh = window.sparkleGuessHand;
      if (gh) {
        if (typeof gh.isBusy === 'function') return !!gh.isBusy();
        if (typeof gh.getState === 'function') {
          var st = gh.getState();
          return !!(st && (st.busy || st.phase !== 'idle'));
        }
      }
    } catch (_) {}
    return false;
  }

  // Hold API for the milk-serve VMD: pause every cover overlay (chest, womb and
  // face shield) without dropping the channels, so covering resumes only after
  // the serve has finished. Turning the hold on snaps the release weight to 1
  // immediately, so the serve VMD is never fought by an active cover pose.
  function isCoverHoldActive() { return !!(coverHold && coverHold.active); }
  function setCoverHold(opts) {
    var want, reason;
    if (opts && typeof opts === 'object') { want = opts.active !== false && opts.on !== false; reason = opts.reason || ''; }
    else { want = !!opts; reason = ''; }
    var now = performance.now();
    var wasActive = !!coverHold.active;
    var hadCover = !!coverGesture;
    var hadFace = !!coverFace;
    coverHold.active = want;
    coverHold.reason = want ? String(reason || 'hold') : '';
    coverHold.startedAt = want ? (wasActive ? coverHold.startedAt : now) : 0;
    if (want && !wasActive) {
      if (coverGesture) {
        coverGesture.guessReleaseW = 1;
        coverGesture.guessReleaseAt = now;
        coverGesture.guessReleaseActive = true;
      }
      if (coverFace) {
        coverFace.hardOutAt = now;
        coverFace.hardOutMs = Math.max(0.08, COVER_RELEASE_OUT_MS / 1000);
        coverFace.forceOutAt = 0;
        coverFace.outAt = 0;
      }
      coverDebug = null;
    }
    return {
      active: !!coverHold.active, reason: coverHold.reason || '', startedAt: coverHold.startedAt || 0,
      wasActive: wasActive, hadCover: hadCover, hadFace: hadFace
    };
  }
  function getCoverHoldState() {
    return { active: !!coverHold.active, reason: coverHold.reason || '', startedAt: coverHold.startedAt || 0 };
  }

  function coverReleaseInfo(g) {
    var w = g ? clamp(Number(g.releaseW) || 0, 0, 1) : 0;
    var gw = g ? clamp(Number(g.guessReleaseW) || 0, 0, 1) : 0;
    var hold = isCoverHoldActive();
    return {
      active: w > 0.0005,
      weight: w,
      gestureMotion: isRpsGestureMotionActive(),
      guessRound: isGuessRoundActive(),
      guessWeight: gw,
      hold: hold,
      fullRelease: w > 0.0005 || gw > 0.0005 || hold
    };
  }

  function applyCoverGestureOverlay(now) {
    var g = coverGesture;
    var guessRound = isGuessRoundActive();
    var holdActive = isCoverHoldActive();
    var roundRelease = guessRound || holdActive;
    // Ván Đoán Tay / lúc vắt Sữa Hanabi bắt đầu khi tay trái đang che mặt → hạ
    // tay che mặt xuống ngay (overlay cả hai tay sẽ được nhả dần bên dưới) để
    // không vướng VMD giấu tay / VMD vắt sữa.
    if (roundRelease && coverFace && !coverFace.hardOutAt) {
      coverFace.hardOutAt = now;
      coverFace.hardOutMs = Math.max(0.08, COVER_RELEASE_OUT_MS / 1000);
      coverFace.forceOutAt = 0;
    }
    var faceW = updateFaceCover(now);
    if (!mmd || !mmd.mesh) return;
    if (!g && faceW <= 0.0005) return;
    if (!g) {
      g = coverGesture = {
        channels: {}, guard: null, guardAt: -1e9, guardDirty: true, vaginaTouched: false,
        lastStepAt: now, releaseW: 0, releaseAt: now,
        guessReleaseW: roundRelease ? 1 : 0, guessReleaseAt: now
      };
    }
    var chs = g.channels || (g.channels = {});
    // Động tác RPS: nhả dần overlay che bên phải (tay phải) khi VMD bắt đầu và
    // trả lại tư thế che khi VMD kết thúc / bị dừng / bị thay thế.
    var rel = clamp(Number(g.releaseW) || 0, 0, 1);
    var rawDtMs = Math.max(0, now - (g.releaseAt === undefined ? now : g.releaseAt));
    g.releaseAt = now;
    var relDt = clamp(rawDtMs / 1000, 0, 0.35);
    var gestureMotion = isRpsGestureMotionActive();
    var wasReleased = gestureMotion || rel > 0.0005;
    if (gestureMotion) rel = Math.min(1, rel + relDt * (1000 / COVER_RELEASE_OUT_MS));
    else rel = Math.max(0, rel - relDt * (1000 / COVER_RELEASE_IN_MS));
    g.releaseW = rel;
    g.releaseActive = gestureMotion;
    // Đoán Tay / hold vắt Sữa Hanabi: nhả toàn bộ overlay (cả hai tay + che mặt)
    // trong suốt ván / suốt lúc vắt sữa, chỉ che lại sau khi kết thúc. Dùng chung
    // nhịp fade với RPS.
    var guessRel = clamp(Number(g.guessReleaseW) || 0, 0, 1);
    var wasGuessReleased = roundRelease || guessRel > 0.0005;
    if (roundRelease) guessRel = Math.min(1, guessRel + relDt * (1000 / COVER_RELEASE_OUT_MS));
    else guessRel = Math.max(0, guessRel - relDt * (1000 / COVER_RELEASE_IN_MS));
    g.guessReleaseW = guessRel;
    g.guessReleaseActive = roundRelease;
    // Tạm dừng đồng hồ kênh che trong suốt lúc nhả tay (kể cả lúc trả tay về) để
    // sau động tác bàn tay che lại đủ thời gian còn lại thay vì hết hạn giữa
    // chừng. Dùng rawDtMs (không clamp theo dt) để không bị trôi khi frame chậm.
    if (chs.wombtattoo && (wasReleased || wasGuessReleased)) chs.wombtattoo.startAt += rawDtMs;
    if (chs.chest && wasGuessReleased) chs.chest.startAt += rawDtMs;
    var chestCh = chs.chest || null;
    var wombCh = chs.wombtattoo || null;
    var chestSt = chestCh ? coverChannelState(chestCh, now) : null;
    var wombSt = wombCh ? coverChannelState(wombCh, now) : null;
    if (chestCh && (!chestSt || !chestSt.active)) { delete chs.chest; chestCh = null; chestSt = null; }
    if (wombCh && (!wombSt || !wombSt.active)) { delete chs.wombtattoo; wombCh = null; wombSt = null; }
    if (!chestCh && !wombCh && faceW <= 0.0005) { coverGesture = null; coverDebug = null; return; }
    var wChest = chestSt ? chestSt.weight : 0;
    var wWomb = wombSt ? wombSt.weight : 0;
    g.guard = readCoverGuard(g, now);
    // Trong lúc tay trái che mặt (faceW > 0) như clip, tay phải vẫn hạ che bụng
    // dưới nếu kênh đó đang bật; khi tay trái hạ xuống thì chuyển sang áp ngực.
    // Khi đang chơi Đoán Tay (guessRel > 0), cả che mặt lẫn che ngực/bụng đều nhả.
    var faceVis = faceW * (1 - guessRel);
    var wChestVis = wChest * (1 - faceVis) * (1 - guessRel);
    // Tay phải (kênh wombtattoo) nhường chỗ cho động tác RPS khi releaseW > 0;
    // tay trái (che ngực / che mặt) giữ nguyên (trừ khi đang chơi Đoán Tay).
    var wWombVis = wWomb * (1 - rel) * (1 - guessRel);
    if (faceW <= 0.0005 && wChest <= 0.0005 && wWomb <= 0.0005) return;

    var mesh = mmd.mesh;
    var chest = findBoneByName(mesh, '上半身2') || findBoneByName(mesh, '上半身');
    var head = findBoneByName(mesh, '頭') || findBoneByName(mesh, '首') || chest;
    var hipBone = findBoneByName(mesh, '腰') || findBoneByName(mesh, '下半身') || chest;
    var leftUpper = findBoneByName(mesh, '左腕'), leftLower = findBoneByName(mesh, '左ひじ'), leftHand = findBoneByName(mesh, '左手首');
    var rightUpper = findBoneByName(mesh, '右腕'), rightLower = findBoneByName(mesh, '右ひじ'), rightHand = findBoneByName(mesh, '右手首');
    if (!chest || !head || !hipBone || !leftUpper || !leftLower || !leftHand || !rightUpper || !rightLower || !rightHand) return;
    var leftFinger = findBoneByName(mesh, '左中指１');
    var rightFinger = findBoneByName(mesh, '右中指１');
    // Refresh every bone world matrix (torso, breast jiggle bones, arms) so
    // the landmarks sampled below match this frame's animation exactly.
    var topNode = mesh;
    while (topNode.parent) topNode = topNode.parent;
    topNode.updateMatrixWorld(true);
    if (mesh.skeleton && typeof mesh.skeleton.update === 'function') mesh.skeleton.update();
    var lms = ensureCoverLandmarks(mesh);
    if (!lms || lms.chestL < 0 || lms.chestR < 0 || lms.vagina < 0) return;
    if (!lms.handR) lms.handR = handLocalBasis(mesh, rightHand, '右');
    if (!lms.handL) lms.handL = handLocalBasis(mesh, leftHand, '左');

    var baseRU = rightUpper.quaternion.clone(), baseRL = rightLower.quaternion.clone(), baseRH = rightHand.quaternion.clone();
    var baseLU = leftUpper.quaternion.clone(), baseLL = leftLower.quaternion.clone(), baseLH = leftHand.quaternion.clone();
    var solF = null, solC = null, solW = null;
    if (faceVis > 0.0005 && lms.handL) {
      solF = solveFaceCover(mesh, lms, head, leftUpper, leftLower, leftHand);
    }
    if (chestCh && wChest > 0.0005 && wChestVis > 0.0005 && lms.handL) {
      solC = solveChestCover(mesh, lms, chest, leftUpper, leftLower, leftHand);
    }
    if (wombCh && wWomb > 0.0005 && wWombVis > 0.0005 && lms.handR) {
      solW = solveWombCover(mesh, lms, hipBone, rightUpper, rightLower, rightHand);
    }

    if (solF || solC) {
      var qU = baseLU.clone(), qL = baseLL.clone(), qH = baseLH.clone();
      if (solF) {
        qU.slerp(solF.solved.upper, faceVis);
        qL.slerp(solF.solved.lower, faceVis);
        qH.slerp(solF.solved.hand, faceVis);
      }
      if (solC) {
        // Tay trái đi từ đáy lên (hoặc từ tư thế che mặt) sang áp ngực.
        qU.slerp(solC.solved.upper, wChestVis);
        qL.slerp(solC.solved.lower, wChestVis);
        qH.slerp(solC.solved.hand, wChestVis);
      }
      leftUpper.quaternion.copy(qU);
      leftLower.quaternion.copy(qL);
      leftHand.quaternion.copy(qH);
    }
    if (solW) {
      rightUpper.quaternion.copy(baseRU).slerp(solW.solved.upper, wWombVis);
      rightLower.quaternion.copy(baseRL).slerp(solW.solved.lower, wWombVis);
      rightHand.quaternion.copy(baseRH).slerp(solW.solved.hand, wWombVis);
    }
    mesh.updateMatrixWorld(true);
    // Bàn tay: mở thẳng các ngón (tránh nắm tay từ clip idle), rồi khum các ngón
    // ôm vào bầu ngực (chestGrip) / vùng kín (wombGrip), và ép ngón cái nằm gọn
    // trong mặt phẳng lòng bàn tay.
    var leftOpenW = Math.max(faceVis, wChestVis);
    if (leftOpenW > 0.0005) openCoverFingers(g, mesh, '左', 'L', leftOpenW);
    if (wChestVis > 0.0005) {
      curlCoverFingers(g, mesh, '左', leftHand, lms.handL, wChestVis * clamp(Number(coverParams.chestGrip) || 0, 0, 1.5));
    }
    if (leftOpenW > 0.0005) flattenCoverThumb(g, mesh, '左', leftOpenW, leftHand, lms.handL);
    if (wWombVis > 0.0005) {
      openCoverFingers(g, mesh, '右', 'R', wWombVis);
      curlCoverFingers(g, mesh, '右', rightHand, lms.handR, wWombVis * clamp(Number(coverParams.wombGrip) || 0, 0, 1.5));
      flattenCoverThumb(g, mesh, '右', wWombVis, rightHand, lms.handR);
    }
    mesh.updateMatrixWorld(true);
    if (mesh.skeleton && typeof mesh.skeleton.update === 'function') mesh.skeleton.update();

    var leftPalmW = coverPalmWorld(leftHand, leftFinger);
    var rightPalmW = coverPalmWorld(rightHand, rightFinger);
    var targets = {};
    if (solF) {
      targets.face = solF.palm.toArray();
      targets.faceWrist = solF.wrist.toArray();
    }
    if (solC) {
      targets.chest = solC.palm.toArray();
      targets.chestR = solC.palm.toArray();
      targets.wristL = solC.wrist.toArray();
      targets.elbowL = leftLower.getWorldPosition(new THREE.Vector3()).toArray();
    }
    if (solW) {
      targets.womb = solW.palm.toArray();
      targets.vagina = solW.palm.toArray();
      targets.wristR = solW.wrist.toArray();
      targets.elbowR = rightLower.getWorldPosition(new THREE.Vector3()).toArray();
    }
    coverDebug = {
      phase: (chestSt && chestSt.phase === 'in') || (wombSt && wombSt.phase === 'in') ? 'in' :
        ((chestSt && chestSt.phase === 'hold') || (wombSt && wombSt.phase === 'hold') ? 'hold' : 'out'),
      facePhase: getFaceCoverState(now).phase,
      faceWeight: faceW,
      faceVisibleWeight: faceVis,
      releaseWeight: rel,
      guessRound: guessRound,
      coverHold: holdActive,
      guessReleaseWeight: guessRel,
      gestureMotion: gestureMotion,
      targets: targets,
      leftPalmWorld: leftPalmW.toArray(),
      rightPalmWorld: rightPalmW.toArray(),
      facePalmWorld: solF ? solF.palm.toArray() : null,
      chestPalmWorld: solC ? leftPalmW.toArray() : null,
      wombPalmWorld: solW ? rightPalmW.toArray() : null
    };
  }

  // Keep the guard inputs live while a cover gesture is running.
  window.addEventListener('sparkle:outfit-change', function (ev) {
    var g = coverGesture;
    if (!g) return;
    var d = ev && ev.detail;
    if (!d) return;
    if (d.kind === 'slider' && (d.slider === 'vaginaOpen' || d.slider === 'anusOpen')) {
      if (d.value !== d.prevValue || Number(d.value) > 0) g.vaginaTouched = true;
    }
    g.guardDirty = true;
  });

  function updateExtras(dt, now) {
    var mesh = mmd && mmd.mesh;
    if (!mesh) return;
    var isSparxie = activeModelKey === 'sparkle' && mmd.modelKey !== 'evanescia';
    if (!isSparxie) {
      if (extrasRoot) extrasRoot.visible = false;
      return;
    }
    if (extrasRoot) extrasRoot.visible = true;
    var st = extrasState;
    var tm = extrasTimers;
    if (st.egg === 2) {
      tm.eggAcc += dt;
      if (tm.eggAcc >= 0.32) { tm.eggAcc = 0; tm.eggFlip = !tm.eggFlip; }
    } else { tm.eggFlip = false; tm.eggAcc = 0; }
    if (st.rub) {
      tm.rubAcc += dt;
      var fr = 1 / 14;
      while (tm.rubAcc >= fr) { tm.rubAcc -= fr; tm.rubFrame = (tm.rubFrame + 1) % 12; }
    } else { tm.rubAcc = 0; tm.rubFrame = 0; }
    if (st.penis) {
      tm.penisAcc += dt;
      if (tm.penisFrame === 45) {
        if (tm.penisAcc >= 0.38) { tm.penisAcc = 0; tm.penisFrame = 1; }
      } else {
        var fp = 1 / 18;
        while (tm.penisAcc >= fp) {
          tm.penisAcc -= fp;
          tm.penisFrame++;
          if (tm.penisFrame >= 35) { tm.penisFrame = 45; tm.penisAcc = 0; break; }
        }
      }
    } else { tm.penisAcc = 0; tm.penisFrame = 1; }
    if (extrasRoot) {
      var names = extrasWantedNames();
      applyExtraVisibility(names);
      applyExtraMorphs();
    }
    applyCoverGestureOverlay(now);
  }

  function getExtrasInfo() {
    var names = [];
    for (var k in extrasMeshes) {
      if (Object.prototype.hasOwnProperty.call(extrasMeshes, k) && extrasMeshes[k].visible) names.push(k);
    }
    var mods = [], modBytes = 0, texBytes = 0;
    for (var m in extrasModules) {
      if (!Object.prototype.hasOwnProperty.call(extrasModules, m)) continue;
      var mod = extrasModules[m];
      mods.push({
        name: m,
        bytes: mod.bytes,
        texBytes: mod.texBytes,
        texW: mod.info.texW || 0,
        texH: mod.info.texH || 0,
        pieces: Object.keys(mod.pieces).length
      });
      modBytes += mod.bytes;
      texBytes += mod.texBytes;
    }
    return {
      loaded: !!extrasManifest,
      error: extrasLoadError,
      root: !!extrasRoot,
      frontSign: extrasFrontSign,
      activePieces: names,
      meshCount: Object.keys(extrasMeshes).length,
      pieceCount: extrasManifest ? Object.keys(extrasPieceModule).length : 0,
      modules: mods,
      activeModules: mods.map(function (x) { return x.name; }),
      loadingModules: Object.keys(extrasLoading),
      moduleCount: mods.length,
      moduleBytes: modBytes,
      textureBytes: texBytes,
      debugFrame: extrasDebugFrame,
      cover: getCoverGestureState(),
      timers: { eggFlip: extrasTimers.eggFlip, rubFrame: extrasTimers.rubFrame, penisFrame: extrasTimers.penisFrame },
      morphTargets: (extrasManifest && extrasManifest.morphs) || [],
      morphWeights: JSON.parse(JSON.stringify(extrasMorphState.weights || {}))
    };
  }

  // ─────────────────────────── Model load ───────────────────────────

  function disposeMmdObject(mmdObj) {
    if (!mmdObj) return;
    var mesh = mmdObj.mesh;
    if (!mesh) return;
    try { if (scene) scene.remove(mesh); } catch (_) {}
    var textures = new Set();
    try {
      var mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach(function (mat) {
        if (!mat) return;
        ['map', 'matcap', 'gradientMap', 'emissiveMap', 'specularMap'].forEach(function (prop) {
          var tex = (mat.uniforms && mat.uniforms[prop] && mat.uniforms[prop].value) || mat[prop] || null;
          if (tex && tex.isTexture) textures.add(tex);
        });
        try { mat.dispose(); } catch (_) {}
      });
    } catch (_) {}
    textures.forEach(function (tex) { try { tex.dispose(); } catch (_) {} });
    try { if (mesh.material && typeof mesh.material.dispose === 'function') mesh.material.dispose(); } catch (_) {}
    try { if (mesh.geometry) mesh.geometry.dispose(); } catch (_) {}
    try { if (mesh.skeleton && typeof mesh.skeleton.dispose === 'function') mesh.skeleton.dispose(); } catch (_) {}
    try { mesh.__spxMorphs = null; } catch (_) {}
  }

  function materialNames() {
    if (!mmd || !mmd.mesh) return [];
    var mats = Array.isArray(mmd.mesh.material) ? mmd.mesh.material : [mmd.mesh.material];
    return mats.map(function (m) { return m ? m.name : ''; });
  }

  // three.js quaternion tracks interpolate with slerp assuming hemisphere continuity;
  // VMD keyframes can alternate signs, producing 360-degree spins. Normalize each
  // consecutive quaternion pair so dot(prev, next) >= 0.
  function normalizeQuaternionTrackSigns(clip) {
    if (!clip || !clip.tracks || !THREE || !THREE.QuaternionKeyframeTrack) return;
    for (var t = 0; t < clip.tracks.length; t++) {
      var track = clip.tracks[t];
      if (!(track instanceof THREE.QuaternionKeyframeTrack)) continue;
      var v = track.values;
      if (!v || v.length < 8) continue;
      for (var i = 4; i < v.length; i += 4) {
        var dot = v[i - 4] * v[i] + v[i - 3] * v[i + 1] + v[i - 2] * v[i + 2] + v[i - 1] * v[i + 3];
        if (dot < 0) {
          v[i] = -v[i];
          v[i + 1] = -v[i + 1];
          v[i + 2] = -v[i + 2];
          v[i + 3] = -v[i + 3];
        }
      }
    }
  }

  function resetBonesToRest() {
    if (!mmd || !mmd.mesh || !restPose) return;
    var bones = mmd.mesh.skeleton && mmd.mesh.skeleton.bones;
    if (!bones) return;
    for (var i = 0; i < bones.length && i < restPose.pos.length; i++) {
      bones[i].position.copy(restPose.pos[i]);
      bones[i].quaternion.copy(restPose.quat[i]);
    }
  }

  // Chụp pose xương hiện tại (local bone space) để cross-fade mượt sang clip mới.
  function capturePoseSnapshot() {
    if (!mmd || !mmd.mesh || !mmd.mesh.skeleton || !mmd.mesh.skeleton.bones) return null;
    var bones = mmd.mesh.skeleton.bones;
    var pos = new Array(bones.length);
    var quat = new Array(bones.length);
    for (var i = 0; i < bones.length; i++) {
      pos[i] = bones[i].position.clone();
      quat[i] = bones[i].quaternion.clone();
    }
    return { pos: pos, quat: quat };
  }

  // Clear morph weights written by the previous VMD clip, but keep any
  // expression the user pinned from the interaction popup.
  function resetClipMorphs() {
    var ms = mmd && mmd.mesh && mmd.mesh.__spxMorphs;
    if (!ms || !ms.influences) return;
    for (var i = 0; i < ms.weights.length; i++) {
      if (ms.weights[i] !== 0) ms.influences[i] = 0;
    }
    lastMouthWrite = { a: -1, i: -1, o: -1 };
    if (exprActive) {
      Object.keys(exprActive).forEach(function (name) {
        var w = exprActive[name];
        if (w) setInfluence(name, w);
      });
    }
  }

  // QA override: null = decide per clip, true/false = force IK on/off.
  var debugIkOverride = null;

  // Leg IK only makes sense when the clip drives the IK control bones (足ＩＫ /
  // つま先ＩＫ). FK-baked clips (e.g. BVH-style action VMDs) key only the leg
  // chain; running CCDIK on them pins the ankles to the rest-pose IK target and
  // stretches the legs whenever センター moves.
  function clipDrivesLegIK(clip) {
    if (!clip || !clip.tracks) return false;
    for (var i = 0; i < clip.tracks.length; i++) {
      var n = clip.tracks[i].name || '';
      if (n.indexOf('.bones[左足ＩＫ]') === 0 || n.indexOf('.bones[右足ＩＫ]') === 0 ||
          n.indexOf('.bones[左つま先ＩＫ]') === 0 || n.indexOf('.bones[右つま先ＩＫ]') === 0) return true;
    }
    return false;
  }

  // Build a fresh AnimationMixer/action from a clip, starting from the clean
  // rest pose so bones animated by the previous clip never leak into this one.
  function createAnimState(clip, opts) {
    opts = opts || {};
    var mesh = mmd.mesh;
    var bones = mesh.skeleton.bones;
    resetBonesToRest();
    resetClipMorphs();
    var mixer = new THREE.AnimationMixer(mesh);
    var action = mixer.clipAction(clip);
    var loop = opts.loop !== false;
    if (loop) {
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
    } else {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
    }
    action.play();
    try { mixer.update(0); } catch (e3) { warn('mixer.update(0) failed:', e3 && e3.message ? e3.message : e3); }
    // Capture the frame-0 pose BEFORE IK/grants run, so every later frame
    // starts from the same base (unchanged bones keep their VMD frame-0 pose,
    // IK re-solves from there instead of compounding).
    var boneBackup = {
      pos: bones.map(function (bn) { return bn.position.clone(); }),
      quat: bones.map(function (bn) { return bn.quaternion.clone(); })
    };
    var ikSolver = null;
    var useIk = debugIkOverride !== null ? !!debugIkOverride : clipDrivesLegIK(clip);
    if (useIk && mmd.iks && mmd.iks.length && CCDIKSolver) {
      try { ikSolver = new CCDIKSolver(mesh, mmd.iks); } catch (e4) { warn('CCDIKSolver failed:', e4 && e4.message ? e4.message : e4); }
    }
    var grantSolver = null;
    if (mmd.grants && mmd.grants.length && mmdModule.GrantSolver) {
      try { grantSolver = new mmdModule.GrantSolver(mesh, mmd.grants); } catch (e5) { warn('GrantSolver failed:', e5 && e5.message ? e5.message : e5); }
    }
    try {
      mesh.updateMatrixWorld(true);
      if (ikSolver) ikSolver.update();
      if (grantSolver) grantSolver.update();
    } catch (_) {}
    // Morph indices driven by this clip's tracks: the mouth sync must not
    // overwrite them while the motion (with expression VMD) is playing.
    var morphIndices = null;
    if (clip && clip.tracks) {
      for (var ti = 0; ti < clip.tracks.length; ti++) {
        var mm = /^\.morphTargetInfluences\[(\d+)\]$/.exec(clip.tracks[ti].name);
        if (mm) {
          if (!morphIndices) morphIndices = {};
          morphIndices[Number(mm[1])] = true;
        }
      }
    }
    return {
      mixer: mixer,
      action: action,
      ikSolver: ikSolver,
      grantSolver: grantSolver,
      boneBackup: boneBackup,
      bones: bones,
      name: opts.name || '',
      clip: clip,
      loop: loop,
      hold: !!opts.hold,
      isMotion: !!opts.isMotion,
      kind: opts.kind || null,
      id: opts.id || null,
      audioClock: opts.audioClock || null,
      clampedAtEnd: false,
      morphIndices: morphIndices,
      fadeFrom: (opts.fadeFrom && Number(opts.fadeMs) > 0) ? opts.fadeFrom : null,
      fadeMs: Math.max(0, Number(opts.fadeMs) || 0),
      fadeElapsed: 0
    };
  }

  function buildClipFromVmd(vmdObj) {
    if (!mmdModule || !mmdModule.buildAnimation || !mmd) return null;
    var clip = mmdModule.buildAnimation(vmdObj, mmd.mesh);
    if (!clip || !clip.tracks || !clip.tracks.length) return null;
    try { normalizeQuaternionTrackSigns(clip); } catch (eN) { warn('normalizeQuaternionTrackSigns failed:', eN && eN.message ? eN.message : eN); }
    return clip;
  }

  function loadVmdFile(url) {
    return new Promise(function (resolve, reject) {
      var vmdLoader = new mmdModule.VMDLoader();
      vmdLoader.load(url, resolve, undefined, reject);
    });
  }

  function mergeClips(baseClip, extraClip) {
    if (!baseClip) return extraClip || null;
    if (!extraClip || !extraClip.tracks || !extraClip.tracks.length) return baseClip;
    var map = new Map();
    baseClip.tracks.forEach(function (t) { map.set(t.name, t); });
    extraClip.tracks.forEach(function (t) { map.set(t.name, t); });
    var tracks = [];
    map.forEach(function (t) { tracks.push(t); });
    return new THREE.AnimationClip('', -1, tracks);
  }

  function computeMotionTime() {
    if (!anim || !anim.isMotion) return { time: 0, duration: 0 };
    var dur = (anim.clip && isFinite(anim.clip.duration)) ? anim.clip.duration : 0;
    if (motionAudio && anim.audioClock === motionAudio) {
      var ad = Number(motionAudio.duration);
      if (isFinite(ad) && ad > 0) dur = ad;
      return { time: Math.max(0, Number(motionAudio.currentTime) || 0), duration: dur };
    }
    return { time: Math.min(dur, anim.action ? anim.action.time : 0), duration: dur };
  }

  function notifyMotionChanged(status) {
    try {
      var detail;
      if (!currentMotion) {
        detail = { status: 'idle' };
      } else {
        var tm = computeMotionTime();
        detail = {
          status: status || currentMotion.status || 'playing',
          kind: currentMotion.kind,
          id: currentMotion.id,
          name: currentMotion.name,
          loop: !!currentMotion.loop,
          hold: !!currentMotion.hold,
          hasMusic: !!(currentMotion.hasMusic && motionAudio && anim && anim.audioClock === motionAudio),
          audioFailed: !!currentMotion.audioFailed,
          time: tm.time,
          duration: tm.duration,
          fadeMs: (anim && anim.isMotion && anim.id === currentMotion.id) ? (anim.fadeMs || 0) : 0,
          fading: !!(anim && anim.isMotion && anim.id === currentMotion.id && anim.fadeFrom)
        };
      }
      window.dispatchEvent(new CustomEvent('sparkle:motion', { detail: detail }));
    } catch (_) {}
  }

  // ---- Dance audio -------------------------------------------------------
  // Web Audio is preferred over <audio> because the song usually starts after
  // the 3D model finished loading (several seconds after the click), when the
  // browser's transient user activation has expired. The AudioContext is
  // unlocked synchronously in the click handler (unlockAudio) and stays
  // running, so the decoded buffer can start at any later moment.
  var audioCtx = null;
  var audioBuffers = new Map();

  function getAudioContext() {
    if (audioCtx) return audioCtx;
    var Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    try { audioCtx = new Ctor(); } catch (e) {
      warn('AudioContext failed:', e && e.message ? e.message : e);
      audioCtx = null;
    }
    return audioCtx;
  }

  function unlockAudio() {
    var ctx = getAudioContext();
    if (!ctx) return false;
    try {
      if (ctx.state === 'suspended') {
        var p = ctx.resume();
        if (p && typeof p.catch === 'function') p.catch(function () {});
      }
    } catch (_) {}
    return true;
  }

  function loadAudioBuffer(ctx, url) {
    var p = audioBuffers.get(url);
    if (p) return p;
    p = fetch(url).then(function (resp) {
      if (!resp.ok) throw new Error('audio_http_' + resp.status);
      return resp.arrayBuffer();
    }).then(function (buf) {
      return new Promise(function (resolve, reject) {
        var ret = null;
        try { ret = ctx.decodeAudioData(buf, resolve, reject); } catch (eD) { reject(eD); return; }
        if (ret && typeof ret.then === 'function') ret.then(resolve, reject);
      });
    });
    audioBuffers.set(url, p);
    p.catch(function () { if (audioBuffers.get(url) === p) audioBuffers.delete(url); });
    return p;
  }

  function webAudioTime(h) {
    if (h.playing && h.ctx) {
      var t = h.offset + (h.ctx.currentTime - h.startedAt);
      var d = h.duration;
      if (d > 0) t = Math.min(d, t);
      return Math.max(0, t);
    }
    return Math.max(0, h.offset || 0);
  }

  function startWebDanceSource(h, offset) {
    var ctx = h.ctx;
    if (!ctx || !h.buffer) return false;
    if (h.source) {
      var old = h.source;
      h.source = null;
      old.onended = null;
      try { old.stop(); } catch (_) {}
      try { old.disconnect(); } catch (_) {}
    }
    var src = null;
    try { src = ctx.createBufferSource(); } catch (_) { return false; }
    src.buffer = h.buffer;
    if (!h.gain) {
      try { h.gain = ctx.createGain(); h.gain.connect(ctx.destination); } catch (_) { return false; }
    }
    try { h.gain.gain.value = h.volume; } catch (_) {}
    try { src.connect(h.gain); } catch (_) { return false; }
    src.onended = function () {
      if (h.source !== src) return;
      h.source = null;
      if (!h.playing) return;
      // Natural end of the song.
      h.playing = false;
      h.ended = true;
      h.offset = h.duration || offset;
      if (typeof h.onended === 'function') h.onended();
    };
    h.source = src;
    h.offset = offset;
    h.startedAt = ctx.currentTime;
    h.ended = false;
    try {
      var maxStart = Math.max(0, (h.buffer.duration || 0) - 0.002);
      src.start(0, Math.max(0, Math.min(offset, maxStart)));
    } catch (eS) {
      warn('dance audio start failed:', eS && eS.message ? eS.message : eS);
      h.source = null;
      return false;
    }
    h.playing = true;
    return true;
  }

  function createWebDanceAudio(url, opts) {
    var ctx = getAudioContext();
    if (!ctx) return null;
    var h = {
      url: url,
      ctx: ctx,
      buffer: null,
      source: null,
      gain: null,
      volume: clamp(typeof opts.volume === 'number' ? opts.volume : 0.9, 0, 1),
      offset: 0,
      startedAt: 0,
      playing: false,
      ended: false,
      stopped: false,
      onended: null
    };
    Object.defineProperty(h, 'duration', {
      get: function () { return h.buffer && isFinite(h.buffer.duration) ? h.buffer.duration : 0; }
    });
    Object.defineProperty(h, 'currentTime', {
      get: function () { return webAudioTime(h); }
    });
    Object.defineProperty(h, 'paused', {
      get: function () { return !h.playing; }
    });
    h.pause = function () {
      if (!h.playing) return;
      h.offset = webAudioTime(h);
      h.playing = false;
      var src = h.source;
      h.source = null;
      if (src) {
        src.onended = null;
        try { src.stop(); } catch (_) {}
        try { src.disconnect(); } catch (_) {}
      }
    };
    h.stop = function () {
      h.stopped = true;
      h.playing = false;
      var src = h.source;
      h.source = null;
      if (src) {
        src.onended = null;
        try { src.stop(); } catch (_) {}
        try { src.disconnect(); } catch (_) {}
      }
      if (h.gain) {
        try { h.gain.disconnect(); } catch (_) {}
        h.gain = null;
      }
      h.onended = null;
    };
    h.play = function () {
      if (h.stopped) return Promise.reject(new Error('stopped'));
      var ready = null;
      if (h.buffer) {
        ready = Promise.resolve(h.buffer);
      } else {
        ready = loadAudioBuffer(ctx, url).then(function (buf) {
          if (h.stopped) throw new Error('stopped');
          h.buffer = buf;
          return buf;
        });
      }
      return ready.then(function () {
        if (h.stopped) throw new Error('stopped');
        if (ctx.state === 'suspended') {
          return Promise.resolve(ctx.resume()).then(function () { return null; });
        }
        return null;
      }).then(function () {
        if (h.stopped) throw new Error('stopped');
        if (h.playing) return true;
        if (ctx.state !== 'running') throw new Error('audio_context_' + ctx.state);
        if (h.offset >= h.duration - 0.01) h.offset = 0;
        if (!startWebDanceSource(h, h.offset)) throw new Error('audio_start_failed');
        return true;
      });
    };
    return h;
  }

  function stopAudio() {
    var a = motionAudio;
    motionAudio = null;
    if (!a) return;
    if (typeof a.stop === 'function') {
      try { a.stop(); } catch (_) {}
      return;
    }
    try { a.onended = null; a.onerror = null; a.pause(); } catch (_) {}
    try { a.removeAttribute('src'); a.load(); } catch (_) {}
  }

  function createMotionAudio(url, opts) {
    stopAudio();
    var web = createWebDanceAudio(url, opts || {});
    if (web) {
      web.onended = function () {
        if (motionAudio !== web) return;
        if (currentMotion) finishMotion();
      };
      motionAudio = web;
      return web;
    }
    // Fallback for browsers without Web Audio.
    var a = new Audio();
    a.preload = 'auto';
    a.src = url;
    try { a.volume = clamp(typeof opts.volume === 'number' ? opts.volume : 0.9, 0, 1); } catch (_) {}
    a.onended = function () {
      if (motionAudio !== a) return;
      if (currentMotion) finishMotion();
    };
    a.onerror = function () {
      if (motionAudio !== a) return;
      warn('dance audio error:', url);
      motionAudio = null;
      if (anim && anim.isMotion && anim.audioClock === a) anim.audioClock = null;
      if (currentMotion) { currentMotion.hasMusic = false; currentMotion.audioFailed = true; notifyMotionChanged('playing'); }
    };
    motionAudio = a;
    return a;
  }

  function restoreIdle(silent) {
    pendingChain = null;
    if (!mmd) return;
    if (anim) {
      try { if (anim.action) anim.action.stop(); } catch (_) {}
      try { if (anim.mixer) anim.mixer.stopAllAction(); } catch (_) {}
      anim = null;
    }
    currentMotion = null;
    if (idleClip) {
      try {
        anim = createAnimState(idleClip, { loop: true, name: idleClipName || 'idle' });
        log('idle animation restored:', anim.name);
      } catch (e) {
        warn('restore idle failed:', e && e.message ? e.message : e);
        anim = null;
      }
    }
    if (!silent) notifyMotionChanged('idle');
  }

  function finishMotion() {
    stopAudio();
    if (!mmd) {
      currentMotion = null;
      notifyMotionChanged('idle');
      return;
    }
    restoreIdle(false);
  }

  function stopMotion() {
    motionLoadSeq++;
    pendingChain = null;
    stopAudio();
    if (!mmd) {
      currentMotion = null;
      notifyMotionChanged('idle');
      return false;
    }
    if (!currentMotion && anim && !anim.isMotion) return false;
    restoreIdle(false);
    return true;
  }

  function getCurrentMotion() {
    if (!currentMotion) return null;
    var tm = computeMotionTime();
    return {
      status: currentMotion.status || 'playing',
      kind: currentMotion.kind,
      id: currentMotion.id,
      name: currentMotion.name,
      loop: !!currentMotion.loop,
      hold: !!currentMotion.hold,
      hasMusic: !!(currentMotion.hasMusic && motionAudio && anim && anim.audioClock === motionAudio),
      audioFailed: !!currentMotion.audioFailed,
      musicUrl: currentMotion.musicUrl || null,
      time: tm.time,
      duration: tm.duration,
      fadeMs: (anim && anim.isMotion && anim.id === currentMotion.id) ? (anim.fadeMs || 0) : 0,
      fading: !!(anim && anim.isMotion && anim.id === currentMotion.id && anim.fadeFrom)
    };
  }

  // Play a one-shot VMD action, a held pose, or a VMD dance synced to a song.
  // opts: { kind:'action'|'dance', id, name, vmd, expressionUrl?, musicUrl?, loop?, hold?, volume? }
  async function playMotion(opts) {
    opts = opts || {};
    if (!mmd || !mmdModule || !mmdModule.VMDLoader || !mmdModule.buildAnimation) {
      throw new Error('3d_not_ready');
    }
    var kind = opts.kind === 'dance' ? 'dance' : 'action';
    var id = String(opts.id || opts.name || 'motion');
    var name = String(opts.name || id);
    var vmdUrl = opts.vmd || opts.vmdUrl;
    if (!vmdUrl) throw new Error('missing_vmd');

    // Cross-fade ngắn (tuỳ chọn): chụp pose hiện tại TRƯỚC khi dừng anim cũ để
    // clip mới hoà mượt từ dáng đang đứng thay vì giật về rest pose.
    var fadeMs = Math.max(0, Number(opts.fadeMs) || 0);
    var prevPose = (fadeMs > 0 && anim) ? capturePoseSnapshot() : null;
    // Chain: one-shot kế tiếp sẽ tự chuyển sang clip này khi kết thúc (không qua idle).
    pendingChain = (opts.chain && opts.chain.vmd) ? {
      id: String(opts.chain.id || 'next'),
      name: String(opts.chain.name || opts.chain.id || 'next'),
      vmd: opts.chain.vmd,
      loop: opts.chain.loop === true,
      fadeMs: Math.max(0, Number(opts.chain.fadeMs) || 0)
    } : null;

    var seq = ++motionLoadSeq;
    // Cancel whatever was playing (audio + motion) and keep the idle loop alive
    // while the new VMD downloads/parses.
    stopAudio();
    if (anim) {
      try { if (anim.action) anim.action.stop(); } catch (_) {}
      try { if (anim.mixer) anim.mixer.stopAllAction(); } catch (_) {}
      anim = null;
    }
    if (idleClip) {
      try { anim = createAnimState(idleClip, { loop: true, name: idleClipName || 'idle' }); } catch (_) { anim = null; }
    }
    currentMotion = {
      kind: kind, id: id, name: name,
      loop: opts.loop === true, hold: !!opts.hold,
      hasMusic: !!opts.musicUrl, musicUrl: opts.musicUrl || null,
      status: 'loading'
    };
    notifyMotionChanged('loading');

    try {
      var cacheKey = 'm|' + vmdUrl + '|' + (opts.expressionUrl || '');
      var clip = clipCache.get(cacheKey) || null;
      if (!clip) {
        var vmdObj = await loadVmdFile(vmdUrl);
        if (seq !== motionLoadSeq || !mmd) return null;
        clip = buildClipFromVmd(vmdObj);
        if (!clip) throw new Error('empty_motion');
        if (opts.expressionUrl) {
          try {
            var exprVmd = await loadVmdFile(opts.expressionUrl);
            if (seq !== motionLoadSeq || !mmd) return null;
            var exprClip = buildClipFromVmd(exprVmd);
            if (exprClip) clip = mergeClips(clip, exprClip);
          } catch (eExpr) {
            warn('expression VMD failed:', opts.expressionUrl, eExpr && eExpr.message ? eExpr.message : eExpr);
          }
        }
        clipCache.set(cacheKey, clip);
        // Clip phải tải qua mạng → lúc này bones đang ở idle loop; chụp lại pose
        // hiện tại để cross-fade từ dáng đang hiển thị.
        if (fadeMs > 0) prevPose = capturePoseSnapshot();
      }
      if (seq !== motionLoadSeq || !mmd) return null;

      var audio = null;
      if (opts.musicUrl) {
        try { audio = createMotionAudio(opts.musicUrl, opts); } catch (eA) {
          warn('dance audio create failed:', eA && eA.message ? eA.message : eA);
          audio = null;
        }
      }
      var loop = opts.loop === true;
      var hold = !!opts.hold;
      try {
        // The audio clock is attached once playback has really started; until
        // then the dance follows the motion clock so it never stalls.
        anim = createAnimState(clip, {
          loop: loop, hold: hold, name: name, isMotion: true,
          kind: kind, id: id, audioClock: null,
          fadeFrom: prevPose, fadeMs: fadeMs
        });
      } catch (eC) {
        stopAudio();
        throw eC;
      }
      currentMotion = {
        kind: kind, id: id, name: name,
        loop: loop, hold: hold,
        hasMusic: !!audio, audioFailed: false, musicUrl: opts.musicUrl || null,
        status: 'playing'
      };
      notifyMotionChanged('playing');
      if (audio) {
        var myAudio = audio;
        var playPromise = null;
        try { playPromise = audio.play(); } catch (eP) { playPromise = Promise.reject(eP); }
        Promise.resolve(playPromise).then(function () {
          if (motionAudio !== myAudio) return;
          if (!currentMotion || !anim || !anim.isMotion || anim.id !== id) return;
          anim.audioClock = myAudio;
          log('dance audio started:', opts.musicUrl, 'dur:', myAudio.duration);
          notifyMotionChanged('playing');
        }).catch(function (err) {
          warn('dance audio failed:', err && err.message ? err.message : err);
          if (motionAudio !== myAudio) return;
          // Keep dancing silently on the motion's own clock.
          try { if (typeof myAudio.stop === 'function') myAudio.stop(); } catch (_) {}
          motionAudio = null;
          if (anim && anim.isMotion && anim.audioClock === myAudio) anim.audioClock = null;
          if (currentMotion) { currentMotion.hasMusic = false; currentMotion.audioFailed = true; notifyMotionChanged('playing'); }
        });
      }
      log('motion playing:', kind, id, 'tracks:', clip.tracks.length, 'duration:', clip.duration, 'audio:', !!audio);
      return getCurrentMotion();
    } catch (err) {
      if (seq === motionLoadSeq) {
        stopAudio();
        restoreIdle(true);
        notifyMotionChanged('idle');
      }
      throw err;
    }
  }

  async function setupIdleAnimation(mmdObj, gen) {
    if (!mmdModule || !mmdModule.VMDLoader || !mmdModule.buildAnimation) return;
    var mesh = mmdObj.mesh;
    var skel = mesh.skeleton;
    if (!skel || !skel.bones || !skel.bones.length) return;
    skel.pose();
    mesh.updateMatrixWorld(true);
    var bones = skel.bones;
    var bindPos = bones.map(function (b) { return b.position.clone(); });
    var bindQuat = bones.map(function (b) { return b.quaternion.clone(); });
    restPose = { pos: bindPos, quat: bindQuat };
    idleClip = null;
    idleClipName = '';
    var animDir = '/assets/mmd/Sparxie/anim/';
    var idleAnims = IDLE_ANIMS;
    var activeCfg = activeModel();
    if (activeCfg) {
      if (activeCfg.animDir) animDir = activeCfg.animDir;
      if (activeCfg.idleAnims && activeCfg.idleAnims.length) idleAnims = activeCfg.idleAnims;
    }

    for (var i = 0; i < idleAnims.length; i++) {
      if (gen !== sessionGen) return;
      var vmdObj = null;
      var animUrl = animDir + idleAnims[i];
      if (activeCfg && activeCfg.animVer && animUrl.indexOf('?') === -1) animUrl += '?v=' + activeCfg.animVer;
      try {
        vmdObj = await loadVmdFile(animUrl);
      } catch (e) {
        warn('idle anim failed:', idleAnims[i], e && e.message ? e.message : e);
        continue;
      }
      if (gen !== sessionGen) return;
      resetBonesToRest();
      var clip = null;
      try {
        clip = buildClipFromVmd(vmdObj);
      } catch (e2) {
        warn('buildAnimation failed:', idleAnims[i], e2 && e2.message ? e2.message : e2);
        continue;
      }
      if (!clip) continue;
      idleClip = clip;
      idleClipName = idleAnims[i];
      try {
        anim = createAnimState(clip, { loop: true, name: idleAnims[i] });
      } catch (eA) {
        warn('activate idle failed:', idleAnims[i], eA && eA.message ? eA.message : eA);
        anim = null;
        continue;
      }
      log('idle animation ready:', idleAnims[i], 'tracks:', clip.tracks.length, 'ik:', !!anim.ikSolver, 'grants:', !!anim.grantSolver);
      return;
    }
    warn('no idle VMD loaded; model stays in rest pose');
    anim = null;
    idleClip = null;
    resetBonesToRest();
    mesh.updateMatrixWorld(true);
  }

  async function loadModelInternal(gen) {
    loadProgress = 0;
    var model = activeModel();
    var modelUrl = model.url;
    var modelKey = model.key;
    var modelConfigName = model.configName;
    var modelDeferredRe = model.deferredTexRe;
    var loadingManager = new THREE.LoadingManager();
    loadingManager.onError = function (url) { warn('resource load failed:', url); };
    loadingManager.setURLModifier(function (url) {
      if (url && modelDeferredRe && modelDeferredRe.test(url)) return PLACEHOLDER_URL;
      // Bump cache khi model Evanescia được cập nhật (server đặt max-age 1 ngày cho /assets/).
      if (url && url.indexOf('/assets/mmd/Evanescia/') !== -1 && url.indexOf('?') === -1) return url + '?v=5';
      return url;
    });
    var loader = new mmdModule.MMDLoader([], loadingManager);
    var loaded = await new Promise(function (resolve, reject) {
      loader.load(modelUrl, resolve, function (p) {
        if (p && p.total) loadProgress = Math.min(1, p.loaded / p.total);
      }, reject);
    });
    if (gen !== sessionGen) { disposeMmdObject(loaded); return; }
    loaded.url = modelUrl;
    loaded.configName = modelConfigName;
    loaded.modelKey = modelKey;

    // Replace 228 full-mesh morph target arrays with sparse CPU morphs.
    buildSparseMorphs(loaded);
    postProcessMaterials(loaded);

    var geom = loaded.mesh.geometry;
    geom.computeBoundingBox();
    boundsBox = geom.boundingBox ? geom.boundingBox.clone() : null;
    // Rotation/position pivot = belly (mid-body) center from the rest-pose torso bone.
    pivotLocal = computePivotLocal(loaded, geom, boundsBox);
    loaded.mesh.frustumCulled = false;

    if (gen !== sessionGen) { disposeMmdObject(loaded); return; }
    mmd = loaded;
    mmd.mesh.visible = visible;
    scene.add(mmd.mesh);
    // Capture eyeball bones + their rest rotations before the idle VMD touches the pose.
    resolveEyeBones(mmd);

    await setupIdleAnimation(mmd, gen);
    if (gen !== sessionGen) {
      disposeMmdObject(mmd);
      mmd = null;
      return;
    }
    if (modelKey === 'sparkle') {
      try { await setupExtrasOnModel(gen); } catch (eEx) { warn('extras setup failed:', eEx && eEx.message ? eEx.message : eEx); }
    }
    if (gen !== sessionGen) {
      disposeMmdObject(mmd);
      mmd = null;
      return;
    }
    loadProgress = 1;
    lastError = '';
    applyBrightnessFactor(brightnessFactor);
    onResize();
    clampCharOffset();
    lastFrameAt = performance.now();
    if (visible) startLoop();

    // Gắn ExpressionController (Face Rig) trước khi flush biểu cảm chờ sẵn.
    attachExpressionController(modelKey, model);

    // Flush expression requested while loading.
    var queued = queuedExpression;
    queuedExpression = null;
    if (queued && performance.now() - queuedExpressionAt < 5000) {
      try {
        if (typeof queued === 'string') triggerExpression(queued);
        else if (queued && typeof queued === 'object') triggerExpression(queued.key, queued.opts);
      } catch (_) {}
    }

    updateResetButtonVisibility();
    try {
      window.dispatchEvent(new CustomEvent('sparkle:mmd-loaded', { detail: { url: modelUrl, model: modelKey, configName: modelConfigName } }));
    } catch (_) {}
    log('model ready:', materialNames().length, 'materials, morphs:', mmd.mesh.__spxMorphs ? Object.keys(mmd.mesh.__spxMorphs.dictionary).length : 0);
  }

  async function init() {
    visible = true;
    disposedOnce = false;
    await ensureLibs();
    ensureRenderer();
    bindOrbitGlobal();
    if (canvasEl) canvasEl.classList.add('mmd-active');
    if (mmd) {
      mmd.mesh.visible = true;
      paused = false;
      lastFrameAt = performance.now();
      startLoop();
      updateResetButtonVisibility();
      return mmd;
    }
    if (loadingPromise) {
      await loadingPromise;
      if (mmd) { mmd.mesh.visible = true; paused = false; startLoop(); updateResetButtonVisibility(); }
      return mmd;
    }
    var gen = sessionGen;
    var loadP = (async function () {
      try {
        await loadModelInternal(gen);
      } catch (e) {
        lastError = String(e && e.message ? e.message : e);
        console.error('[SparkleMMD] Failed to load model:', e);
      } finally {
        if (loadingPromise === loadP) loadingPromise = null;
      }
    })();
    loadingPromise = loadP;
    await loadP;
    if (gen === sessionGen && mmd) {
      mmd.mesh.visible = visible;
      paused = false;
      lastFrameAt = performance.now();
      startLoop();
    }
    updateResetButtonVisibility();
    return mmd;
  }

  // Release the current model (geometry / materials / textures / idle clip)
  // while keeping the WebGL renderer, scene, camera and lights alive so the
  // shared canvas/context can be reused for another model.
  function disposeModel() {
    sessionGen++;
    motionLoadSeq++;
    loadingPromise = null;
    stopLoop();
    dragRotate = null;
    dragMove = null;
    spinAngle = 0;
    charPitch = 0;
    wakePopAnim = null;
    bounceAnim = null;
    clearTimeout(expressionResetTimer);
    expressionResetTimer = null;
    currentPose = 'neutral';
    mouthPose = null;
    exprActive = {};
    mouthOpen = 0; mouthForm = 0; mouthTargetOpen = 0; mouthTargetForm = 0;
    lastMouthWrite = { a: -1, i: -1, o: -1 };
    queuedExpression = null;
    var oldExprCtl = exprCtl();
    if (oldExprCtl && typeof oldExprCtl.detach === 'function') {
      try { oldExprCtl.detach(); } catch (_) {}
    }

    stopAudio();
    pendingChain = null;
    currentMotion = null;
    restPose = null;
    idleClip = null;
    idleClipName = '';
    clipCache.clear();
    if (anim) {
      try { if (anim.action) anim.action.stop(); } catch (_) {}
      try { if (anim.mixer) anim.mixer.stopAllAction(); } catch (_) {}
      anim = null;
    }
    coverGesture = null;
    coverFace = null;
    coverHold.active = false; coverHold.reason = ''; coverHold.startedAt = 0;
    extrasDebugFrame = null;
    disposeExtrasRuntime(true);
    if (mmd) {
      disposeMmdObject(mmd);
      mmd = null;
    }
    notifyMotionChanged('idle');
    boundsBox = null;
    eyeBones = [];
    eyeRestQuats = [];
    eyeTargetX = 0; eyeTargetY = 0;
    eyeLookX = 0; eyeLookY = 0;
    eyeLookYaw = 0; eyeLookPitch = 0;
    lookLastX = -99999; lookLastY = -99999;
    updateResetButtonVisibility();
  }

  // Switch active 3D model ('sparkle' | 'evanescia'). Keeps the shared
  // renderer/scene/canvas; reloads the new model when currently visible.
  function setModel(key) {
    var k = String(key || '').toLowerCase();
    if (!MODELS[k]) k = 'sparkle';
    if (k === activeModelKey) return Promise.resolve(activeModelKey);
    var wasShowing = visible;
    activeModelKey = k;
    disposeModel();
    lastError = '';
    loadProgress = 0;
    try {
      window.dispatchEvent(new CustomEvent('sparkle:mmd-model-changed', { detail: { model: activeModelKey, url: activeModel().url, configName: activeModel().configName } }));
    } catch (_) {}
    if (wasShowing) {
      return init().then(function () { return activeModelKey; });
    }
    return Promise.resolve(activeModelKey);
  }

  function dispose() {
    disposeModel();
    visible = false;
    paused = false;
    effect = null;
    if (renderer) {
      try { renderer.dispose(); } catch (_) {}
      try { if (typeof renderer.forceContextLoss === 'function') renderer.forceContextLoss(); } catch (_) {}
      renderer = null;
    }
    if (canvasEl) {
      try { canvasEl.classList.remove('mmd-active'); } catch (_) {}
      // Force WebGL context loss on the old canvas; a fresh canvas is created on next init.
    }
    canvasEl = null;
    scene = null;
    camera = null;
    ambientLight = null;
    directionalLight = null;
    eyeBones = [];
    eyeRestQuats = [];
    eyeTargetX = 0; eyeTargetY = 0;
    eyeLookX = 0; eyeLookY = 0;
    eyeLookYaw = 0; eyeLookPitch = 0;
    lookLastX = -99999; lookLastY = -99999;
    updateResetButtonVisibility();
    disposedOnce = true;
    try {
      window.dispatchEvent(new CustomEvent('sparkle:mmd-disposed'));
    } catch (_) {}
  }

  function pause() {
    if (paused) return;
    paused = true;
    if (motionAudio && anim && anim.audioClock === motionAudio) {
      try { motionAudio.pause(); } catch (_) {}
    }
    stopLoop();
  }

  function resume() {
    if (!paused) return;
    paused = false;
    lastFrameAt = performance.now();
    if (motionAudio && anim && anim.audioClock === motionAudio && motionAudio.paused && !motionAudio.ended) {
      try {
        var p = motionAudio.play();
        if (p && typeof p.catch === 'function') p.catch(function () {});
      } catch (_) {}
    }
    if (visible && renderer) startLoop();
  }

  // ─────────────────────────── Render loop ───────────────────────────

  // Optional post-animation / pre-render hooks (hair & cloth physics, etc.).
  // They run after the animation, IK and camera/character transform have been
  // resolved and right before the scene is rendered, so they share this loop
  // instead of spawning a second requestAnimationFrame ticker.
  var preRenderHooks = [];

  function addFrameHook(fn) {
    if (typeof fn !== 'function') return false;
    for (var i = 0; i < preRenderHooks.length; i++) {
      if (preRenderHooks[i] === fn) return true;
    }
    preRenderHooks.push(fn);
    // While a hook is attached the loop must tick at 60fps even if the idle
    // animation would otherwise throttle to 30fps.
    if (visible && !paused && renderer) {
      lastFrameAt = performance.now();
      startLoop();
    }
    return true;
  }

  function removeFrameHook(fn) {
    for (var i = 0; i < preRenderHooks.length; i++) {
      if (preRenderHooks[i] === fn) {
        preRenderHooks.splice(i, 1);
        return true;
      }
    }
    return false;
  }

  function startLoop() {
    if (rafId || !visible || paused || !renderer) return;
    lastFrameAt = performance.now();
    rafId = requestAnimationFrame(frame);
  }

  function stopLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function frame(now) {
    rafId = 0;
    if (!visible || paused || !renderer || !scene || !camera) return;
    rafId = requestAnimationFrame(frame);
    if (document.hidden) return;
    var eyeMoving = Math.abs(eyeTargetX - eyeLookX) + Math.abs(eyeTargetY - eyeLookY) > 0.005;
    var exprActiveNow = false;
    try { var exprCtlF = exprCtl(); exprActiveNow = !!(exprCtlF && typeof exprCtlF.isBusy === 'function' && exprCtlF.isBusy()); } catch (_) {}
    var active = !!(bounceAnim || wakePopAnim || dragRotate || dragMove || eyeMoving || mouthOpen > 0.02 || mouthTargetOpen > 0.02 ||
      coverGesture || coverFace || extrasState.rub || extrasState.penis || extrasState.egg === 2 || preRenderHooks.length > 0 || exprActiveNow);
    var fps = active ? 60 : 30;
    var elapsed = now - lastFrameAt;
    if (elapsed < (1000 / fps) - 1) return;
    if (elapsed > 1000) elapsed = 1000 / fps; // avoid huge dt after stalls
    var dt = Math.min(0.1, Math.max(0.001, elapsed / 1000));
    lastFrameAt = now;
    try {
      renderFrame(dt, now);
    } catch (e) {
      if (!frame._errLogged) {
        frame._errLogged = true;
        warn('render error:', e && e.message ? e.message : e);
      }
    }
  }

  function stepAnimation(dt) {
    var a = anim;
    if (!a || !mmd) return;
    var mesh = mmd.mesh;
    var bones = a.bones, bk = a.boneBackup;
    if (!bones || !bk) return;
    var i;
    for (i = 0; i < bones.length; i++) {
      bones[i].position.copy(bk.pos[i]);
      bones[i].quaternion.copy(bk.quat[i]);
    }
    if (a.audioClock && a.audioClock === motionAudio && !a.audioClock.ended) {
      // Dance: slave the VMD clock to the song so motion and music stay in sync.
      var ct = Number(a.audioClock.currentTime);
      if (!isFinite(ct) || ct < 0) ct = 0;
      var clipDur = (a.clip && isFinite(a.clip.duration)) ? a.clip.duration : 0;
      if (!a.loop && clipDur > 0 && ct >= clipDur) {
        if (!a.clampedAtEnd) {
          a.mixer.setTime(clipDur);
          a.clampedAtEnd = true;
        }
      } else {
        a.mixer.setTime(ct);
      }
    } else {
      a.mixer.update(dt);
    }
    // Cross-fade theo pose snapshot: hoà từ dáng của clip trước sang clip mới
    // trong a.fadeMs đầu tiên (ease smoothstep), rồi thả snapshot.
    if (a.fadeFrom && a.fadeMs > 0) {
      a.fadeElapsed += dt * 1000;
      var ft = Math.min(1, a.fadeElapsed / a.fadeMs);
      var fe = ft * ft * (3 - 2 * ft);
      if (!fadeTmpPos && THREE) fadeTmpPos = new THREE.Vector3();
      if (!fadeTmpQuat && THREE) fadeTmpQuat = new THREE.Quaternion();
      var ff = a.fadeFrom;
      var fn = Math.min(bones.length, ff.pos.length);
      if (fadeTmpPos && fadeTmpQuat) {
        for (i = 0; i < fn; i++) {
          fadeTmpPos.copy(ff.pos[i]).lerp(bones[i].position, fe);
          bones[i].position.copy(fadeTmpPos);
          fadeTmpQuat.copy(ff.quat[i]).slerp(bones[i].quaternion, fe);
          bones[i].quaternion.copy(fadeTmpQuat);
        }
      }
      if (ft >= 1) a.fadeFrom = null;
    }
    for (i = 0; i < bones.length; i++) {
      bk.pos[i].copy(bones[i].position);
      bk.quat[i].copy(bones[i].quaternion);
    }
    mesh.updateMatrixWorld(true);
    if (a.ikSolver) a.ikSolver.update();
    if (a.grantSolver) a.grantSolver.update();
    // One-shot actions/dances without audio: when the clamped clip finishes,
    // return to idle. Held poses (hold=true) stay until stopped; audio-driven
    // dances are finished by the song's 'ended' event so the music never gets
    // cut off when the song is longer than the motion.
    if (a.isMotion && !a.loop && !a.hold && !(a.audioClock && a.audioClock === motionAudio) && a.action && a.action.paused) {
      if (pendingChain && currentMotion && currentMotion.id === a.id) {
        // One-shot kết thúc → phát tiếp clip đã hẹn (cross-fade từ pose cuối,
        // không rơi qua idle để giữ độ liền mạch của động tác).
        var nextChain = pendingChain;
        pendingChain = null;
        try {
          var chainPromise = playMotion({
            kind: 'action', id: nextChain.id, name: nextChain.name, vmd: nextChain.vmd,
            loop: nextChain.loop === true, hold: false, fadeMs: nextChain.fadeMs
          });
          if (chainPromise && typeof chainPromise.catch === 'function') chainPromise.catch(function () {});
        } catch (_) { finishMotion(); }
      } else {
        finishMotion();
      }
    }
  }

  function clipControlsMorph(name) {
    var a = anim;
    if (!a || !a.morphIndices) return false;
    var d = morphDict();
    if (!d) return false;
    var idx = d[name];
    return idx !== undefined && a.morphIndices[idx] === true;
  }

  function writeMouthMorphs(a, i, o) {
    if (lastMouthWrite.a !== a) {
      if (!clipControlsMorph('あ')) { setInfluence('あ', a); lastMouthWrite.a = a; }
    }
    if (lastMouthWrite.i !== i) {
      if (!clipControlsMorph('い')) { setInfluence('い', i); lastMouthWrite.i = i; }
    }
    if (lastMouthWrite.o !== o) {
      if (!clipControlsMorph('お')) { setInfluence('お', o); lastMouthWrite.o = o; }
    }
  }

  function updateMouthMorphs(dt) {
    var kOpen = 1 - Math.pow(1 - 0.38, dt * 60);
    var kForm = 1 - Math.pow(1 - 0.28, dt * 60);
    mouthOpen += (mouthTargetOpen - mouthOpen) * kOpen;
    mouthForm += (mouthTargetForm - mouthForm) * kForm;
    if (mouthOpen < 0.004 && mouthTargetOpen < 0.004) {
      mouthOpen = 0;
      mouthForm += (0 - mouthForm) * kForm;
      if (mouthPose) {
        writeMouthMorphs(
          mouthPose.morph === 'あ' ? mouthPose.weight : 0,
          mouthPose.morph === 'い' ? mouthPose.weight : 0,
          mouthPose.morph === 'お' ? mouthPose.weight : 0
        );
      } else {
        writeMouthMorphs(0, 0, 0);
      }
      return;
    }
    var open = clamp(mouthOpen, 0, 1);
    var f = clamp(mouthForm, -1, 1);
    var a, i = 0, o = 0;
    if (f >= 0) {
      i = open * f;
      a = open * (1 - f);
    } else {
      o = open * (-f);
      a = open * (1 + f);
    }
    writeMouthMorphs(Math.round(a * 1000) / 1000, Math.round(i * 1000) / 1000, Math.round(o * 1000) / 1000);
  }

  // ─────────────────── Face Rig expression controller bridge ───────────────────
  // expression_controller.js (window.sparkleExpressions) sở hữu state biểu cảm
  // (blend mượt, TTS-safe, auto-blink, RPS mapping, bone morph overlay). Ở đây
  // chỉ là cầu nối: attach khi model sẵn sàng, gọi step() mỗi frame và chuyển
  // các lời gọi triggerExpression()/reset về controller khi model là Face Rig.

  function exprCtl() {
    var c = window.sparkleExpressions;
    return (c && typeof c.setExpression === 'function' && typeof c.step === 'function') ? c : null;
  }

  function expressionControllerActive() {
    var ctl = exprCtl();
    if (!ctl || typeof ctl.canDriveModel !== 'function') return false;
    try { return !!(ctl.canDriveModel() && ctl.modelKey === activeModelKey); } catch (_) { return false; }
  }

  function attachExpressionController(modelKey, modelCfg) {
    var ctl = exprCtl();
    if (!ctl || !mmd || !mmd.mesh) return false;
    var mapUrl = (modelCfg && modelCfg.expressionsMapUrl) || '';
    try {
      if (mapUrl && typeof ctl.load === 'function') ctl.load(mapUrl);
      var facesRig = ctl.attach({
        mesh: mmd.mesh,
        modelKey: modelKey,
        hooks: {
          requestFrame: function () {
            if (visible && !paused && mmd && !rafId) startLoop();
          },
          isMotionPlaying: function () { return !!anim; },
          clipControlsMorph: clipControlsMorph,
          lipVisemesActive: function () { return (mouthTargetOpen > 0.02 || mouthOpen > 0.02); }
        }
      });
      return !!facesRig;
    } catch (e) {
      warn('attach expression controller failed:', e && e.message ? e.message : e);
      return false;
    }
  }

  function stepExpressionController(dt, now) {
    var ctl = exprCtl();
    if (!ctl || !mmd || !mmd.mesh || !expressionControllerActive()) return null;
    try {
      var res = ctl.step(dt, now, {
        baseReset: true,
        isMotionPlaying: !!(anim && anim.clip),
        clipControlsMorph: clipControlsMorph,
        lipVisemesActive: function () { return (mouthTargetOpen > 0.02 || mouthOpen > 0.02); }
      });
      if (res && res.bonesChanged && mmd.mesh && mmd.mesh.updateMatrixWorld) mmd.mesh.updateMatrixWorld(true);
      // Controller tự kết thúc hold (về trung tính hoặc returnTo) → đồng bộ currentPose.
      if (ctl.source === 'hold-end' && !mouthPose) {
        var settledPose = ctl.activeId || 'neutral';
        if (currentPose !== settledPose) {
          currentPose = settledPose;
          notifyPoseChanged();
        }
      }
      return res;
    } catch (e) {
      if (!stepExpressionController._errLogged) {
        stepExpressionController._errLogged = true;
        warn('expression controller step failed:', e && e.message ? e.message : e);
      }
      return null;
    }
  }

  function renderFrame(dt, now) {
    var mesh = mmd && mmd.mesh;
    if (!mesh) return;
    stepAnimation(dt);
    updateEyeLook(dt);
    updateMouthMorphs(dt);
    // Face Rig: ghi đè / cộng thêm biểu cảm SAU animation + lip-sync và TRƯỚC khi
    // sparse morph được áp dụng. Overlay xương (BM_*) dựng trên pose gốc vừa restore.
    var exprStep = stepExpressionController(dt, now);
    if (exprStep && (exprStep.wroteMouth || exprStep.ttsYield)) {
      // Buộc updateMouthMorphs ghi lại あ/い/お ở frame sau để không bị cache cũ chặn.
      lastMouthWrite = { a: -1, i: -1, o: -1 };
    }
    applyMorphs();
    updateExtras(dt, now);

    // Wake pop / bounce scale animation
    if (wakePopAnim) {
      var t = Math.min(1, (performance.now() - wakePopAnim.start) / wakePopAnim.dur);
      var ease = 1 - Math.pow(1 - t, 3);
      mesh.scale.setScalar(0.72 + 0.28 * ease);
      if (t >= 1) { wakePopAnim = null; mesh.scale.setScalar(1); }
    } else if (bounceAnim) {
      var tb = Math.min(1, (performance.now() - bounceAnim.start) / bounceAnim.dur);
      mesh.scale.setScalar(1 + Math.sin(tb * Math.PI) * bounceAnim.amp);
      if (tb >= 1) { bounceAnim = null; mesh.scale.setScalar(1); }
    }

    updateCamera();

    // Post-animation physics hooks: run after the camera / character transform
    // is applied and before rendering. A failing hook is isolated and logged
    // once so it can never break rendering or interactions.
    if (preRenderHooks.length) {
      var hookCount = preRenderHooks.length;
      for (var hi = 0; hi < hookCount && hi < preRenderHooks.length; hi++) {
        var hookFn = preRenderHooks[hi];
        try {
          hookFn(dt, now);
        } catch (hookErr) {
          if (!hookFn._sparkleErrLogged) {
            hookFn._sparkleErrLogged = true;
            warn('frame hook error:', hookErr && hookErr.message ? hookErr.message : hookErr);
          }
        }
      }
    }

    if (effect) effect.render(scene, camera);
    else renderer.render(scene, camera);
  }

  // ─────────────────────────── Expressions / mouth ───────────────────────────

  function notifyPoseChanged() {
    try {
      window.dispatchEvent(new CustomEvent('sparkle:pose', { detail: { key: currentPose } }));
    } catch (_) {}
  }

  function normalizeEmotion(raw) {
    var k = String(raw || '').trim().toLowerCase();
    if (!k) return 'happy';
    if (MOUTH_POSES[k]) return k;
    if (EXPRESSION_ALIASES[k]) return k;
    if (/(star|hào hứng|excit|hype|lấp lánh|mắt sao|admire|fascinat)/.test(k)) return 'starry';
    if (/(smug|teas|trêu|đắc ý|cà khịa|mischief|playful|tinh nghịch|ranh mãnh)/.test(k)) return 'smug';
    if (/(wink|nhay|nháy|flirt)/.test(k)) return 'wink';
    if (/(vui|happy|smile|joy|cheer|fun)/.test(k)) return 'happy';
    if (/(surpris|ngạc|bất ngờ|shock|wow|curious)/.test(k)) return 'surprised';
    if (/(sad|buồn|tủi|cry|khóc|hurt|pity)/.test(k)) return 'sad';
    if (/(angry|giận|tức|mad|annoy|dỗi|pout)/.test(k)) return 'angry';
    if (/(shy|ngại|blush|ngượng|e thẹn|fluster)/.test(k)) return 'shy';
    if (/(neutral|bình thường|calm|idle|default)/.test(k)) return 'neutral';
    return k;
  }

  function clearExprMorphs() {
    Object.keys(exprActive).forEach(function (name) { setInfluence(name, 0); });
    exprActive = {};
  }

  function applyExprSet(def, fallback) {
    var dict = morphDict();
    if (!dict) return false;
    var applied = false;
    function applyOne(set) {
      var ok = false;
      Object.keys(set).forEach(function (name) {
        if (dict[name] !== undefined) {
          setInfluence(name, set[name]);
          exprActive[name] = set[name];
          ok = true;
        }
      });
      return ok;
    }
    applied = applyOne(def);
    if (!applied && fallback) applied = applyOne(fallback);
    return applied;
  }

  function resetExpressionNow(silent) {
    clearTimeout(expressionResetTimer);
    expressionResetTimer = null;
    mouthPose = null;
    clearExprMorphs();
    // Face Rig: trả controller về trung tính ngay (không đợi timer 6.2s cũ).
    var ctl = exprCtl();
    if (ctl && expressionControllerActive()) {
      try { ctl.reset({ fadeMs: 0, source: 'reset' }); } catch (_) {}
    }
    var changed = currentPose !== 'neutral';
    currentPose = 'neutral';
    if (changed && !silent) notifyPoseChanged();
  }

  function resetExpressionSoon(delayMs, isManual) {
    clearTimeout(expressionResetTimer);
    if (isManual && holdExpression) return;
    expressionResetTimer = setTimeout(function () {
      resetExpressionNow(false);
    }, delayMs || 6200);
  }

  function setHoldExpression(on) {
    holdExpression = !!on;
    try { localStorage.setItem(HOLD_POSE_KEY, holdExpression ? '1' : '0'); } catch (_) {}
    if (holdExpression) {
      clearTimeout(expressionResetTimer);
      expressionResetTimer = null;
    } else if (currentPose !== 'neutral') {
      resetExpressionSoon(6200, false);
    }
    return holdExpression;
  }

  // Chuyển 1 lời gọi biểu cảm sang ExpressionController khi model là Face Rig.
  // Trả về: true (đã xử lý) | false (không phải Face Rig → dùng đường MMD cũ).
  function triggerViaExpressionController(rawStr, opts, isManual) {
    var ctl = exprCtl();
    if (!ctl || !expressionControllerActive() || !ctl.mapReady) return false;
    var o = opts || {};
    var lower = rawStr.toLowerCase();
    var isPreset = /^Exp_\d{2}_/i.test(rawStr);
    var norm = normalizeEmotion(rawStr);
    var resolved = null;
    try { resolved = ctl.resolveId(rawStr) || ctl.resolveAlias(rawStr) || ctl.resolveAlias(norm); } catch (_) { resolved = null; }
    var isNeutral = lower === 'neutral' || lower === 'none' || lower === 'trung tính' || lower === 'binh thuong' || lower === 'bình thường';
    if (!isPreset && !resolved && !isNeutral) return false;
    // Mouth pose (mouth_a/mouth_ie/mouth_ou) vẫn do đường MMD cũ đảm nhiệm.
    if (!isPreset && activeModel().mouthPoses && activeModel().mouthPoses[norm] && !resolved) return false;

    clearExprMorphs();
    mouthPose = null;
    clearTimeout(expressionResetTimer);
    expressionResetTimer = null;

    if (isNeutral && !isPreset && !resolved) {
      ctl.reset({ fadeMs: (o.fadeMs !== undefined ? o.fadeMs : 160), source: o.source || 'pose' });
      currentPose = 'neutral';
      if (visible && !rafId) startLoop();
      notifyPoseChanged();
      return true;
    }

    var manualHold = isManual && holdExpression;
    var holdMs;
    if (o.holdMs !== undefined) holdMs = o.holdMs;
    else if (o.hold === true) holdMs = null;
    else if (manualHold) holdMs = null;
    else holdMs = 6200;

    var setOpts = {
      intensity: o.intensity !== undefined ? o.intensity : 1,
      fadeMs: o.fadeMs !== undefined ? o.fadeMs : 240,
      holdMs: holdMs,
      returnTo: o.returnTo || 'neutral',
      source: o.source || 'pose'
    };
    ctl.setExpression(resolved || rawStr, setOpts);
    currentPose = isPreset ? (ctl.resolveId(rawStr) || rawStr) : norm;
    if (visible && !rafId) startLoop();
    notifyPoseChanged();
    return true;
  }

  function triggerExpression(expKey, opts) {
    var isManual = !!(opts && opts.manual);
    var rawStr = String(expKey || '').trim();
    if (!rawStr) return;
    if (!mmd) {
      queuedExpression = { key: expKey, opts: opts };
      queuedExpressionAt = performance.now();
      return;
    }
    if (!visible) return;

    if (rawStr.indexOf('raw:') === 0) {
      var rawName = rawStr.slice(4);
      clearExprMorphs();
      mouthPose = null;
      var dict = morphDict();
      if (dict && dict[rawName] !== undefined) {
        setInfluence(rawName, 1);
        exprActive[rawName] = 1;
        currentPose = rawStr;
        resetExpressionSoon(6200, isManual);
        notifyPoseChanged();
      }
      return;
    }

    // Face Rig (Exp_XX_* hoặc alias ngữ nghĩa) → ExpressionController.
    if (triggerViaExpressionController(rawStr, opts, isManual)) return;

    var emotion = normalizeEmotion(rawStr);
    if (!emotion) return;

    var model = activeModel();
    var modelMouthPoses = model.mouthPoses || MOUTH_POSES;
    if (modelMouthPoses[emotion]) {
      clearExprMorphs();
      mouthPose = {
        key: modelMouthPoses[emotion].key,
        open: modelMouthPoses[emotion].open,
        form: modelMouthPoses[emotion].form,
        morph: modelMouthPoses[emotion].morph,
        weight: modelMouthPoses[emotion].weight
      };
      currentPose = mouthPose.key;
      resetExpressionSoon(6200, isManual);
      if (model.mouthMorphs) updateMouthMorphs(0.016);
      notifyPoseChanged();
      return;
    }

    clearExprMorphs();
    mouthPose = null;
    if (emotion === 'neutral') {
      currentPose = 'neutral';
      notifyPoseChanged();
      return;
    }
    var def = model.emotionMorphs ? model.emotionMorphs[emotion] : null;
    var fallback = model.emotionFallbacks ? model.emotionFallbacks[emotion] : null;
    if (!def) {
      // Unknown emotion: try direct morph name match.
      var d2 = morphDict();
      if (d2 && d2[rawStr] !== undefined) {
        def = {};
        def[rawStr] = 1;
        fallback = null;
      } else {
        return;
      }
    }
    if (applyExprSet(def, fallback)) {
      currentPose = emotion;
      resetExpressionSoon(6200, isManual);
      notifyPoseChanged();
    }
  }

  // API trực tiếp cho Face Rig: setExpression('Exp_05_WinkTease', { intensity, fadeMs, holdMs, returnTo }).
  function setExpressionApi(id, opts) {
    var ctl = exprCtl();
    if (!ctl) return null;
    var raw = String(id == null ? '' : id).trim();
    if (!raw) return null;
    var lower = raw.toLowerCase();
    if (lower === 'neutral' || lower === 'none') {
      resetExpressionNow(false);
      return { id: null, neutral: true };
    }
    // Đang gắn model không phải Face Rig (Evanescia) → từ chối.
    if (ctl.mesh && !expressionControllerActive()) return null;
    var o = {};
    if (opts) Object.keys(opts).forEach(function (k) { o[k] = opts[k]; });
    if (o.source === undefined) o.source = 'api';
    var res = ctl.setExpression(raw, o);
    if (res && !res.pending) {
      clearTimeout(expressionResetTimer);
      expressionResetTimer = null;
      mouthPose = null;
      clearExprMorphs();
      currentPose = ctl.resolveId(raw) || raw;
      if (visible && !rafId) startLoop();
      notifyPoseChanged();
    } else if (res && res.pending) {
      currentPose = raw;
    }
    return res;
  }

  function playBounce() {
    if (!mmd || !visible) return;
    bounceAnim = { start: performance.now(), dur: 320, amp: 0.04 };
    if (!rafId) startLoop();
  }

  function setMouth(openY, form) {
    mouthTargetOpen = clamp(Number(openY) || 0, 0, 1);
    mouthTargetForm = clamp(Number(form) || 0, -1, 1);
    if (mouthTargetOpen > 0.02 && visible && !rafId) startLoop();
  }

  function setMouthOpen(v) {
    setMouth(v, mouthTargetOpen > 0.02 ? mouthTargetForm : 0);
  }

  // Floating "Về giữa" button shown while the 3D model is visible. It resets
  // the position, zoom and rotation in one click, which is also the way back
  // when the character was dragged far outside the window.
  var resetBtnEl = null;
  function ensureResetButton() {
    if (resetBtnEl && resetBtnEl.parentNode) return resetBtnEl;
    if (!document.body) return null;
    var btn = document.getElementById('mmd-view-reset');
    if (!btn) {
      btn = document.createElement('button');
      btn.id = 'mmd-view-reset';
      btn.type = 'button';
      btn.title = 'Đưa nhân vật về vị trí giữa và thu phóng mặc định';
      btn.setAttribute('aria-label', 'Về giữa');
      btn.textContent = '⌖ Về giữa';
      btn.style.cssText = 'display:none;position:fixed;left:18px;bottom:18px;z-index:99985;pointer-events:auto;cursor:pointer;border:1px solid rgba(255,255,255,0.22);border-radius:999px;padding:8px 14px;background:rgba(28,24,40,0.82);color:#fff;font:600 13px/1.35 "Segoe UI","Microsoft YaHei",system-ui,sans-serif;letter-spacing:0.2px;box-shadow:0 6px 18px rgba(0,0,0,0.35);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);align-items:center;gap:6px;white-space:nowrap;';
      // Plain UI button: never swallow/cancel pointer events (global canvas/cloth
      // handlers already bail out for any UI control target).
      btn.addEventListener('click', function () { resetView(); });
      document.body.appendChild(btn);
    }
    resetBtnEl = btn;
    return btn;
  }
  function updateResetButtonVisibility() {
    var btn = ensureResetButton();
    if (!btn) return;
    btn.style.display = (visible && mmd) ? 'flex' : 'none';
  }

  // ─────────────────────────── Visibility / queries ───────────────────────────

  async function setVisible(show, moveToPos, animateWake) {
    if (show) {
      visible = true;
      if (!mmd) {
        await init();
      }
      if (!mmd) return;
      if (canvasEl) canvasEl.classList.add('mmd-active');
      mmd.mesh.visible = true;
      paused = false;
      if (animateWake) {
        wakePopAnim = { start: performance.now(), dur: 320 };
        mmd.mesh.scale.setScalar(0.72);
      } else {
        wakePopAnim = null;
        bounceAnim = null;
        mmd.mesh.scale.setScalar(1);
      }
      lastFrameAt = performance.now();
      startLoop();
      updateResetButtonVisibility();
    } else {
      if (currentMotion || motionAudio) {
        try { stopMotion(); } catch (_) {}
      }
      visible = false;
      stopLoop();
      if (mmd) mmd.mesh.visible = false;
      if (canvasEl) canvasEl.classList.remove('mmd-active');
      updateResetButtonVisibility();
    }
  }

  function computeBoundsRectRaw() {
    if (!mmd || !camera || !boundsBox || !THREE) return null;
    var w = window.innerWidth || 1920;
    var h = window.innerHeight || 1080;
    var mesh = mmd.mesh;
    if (mesh && typeof mesh.updateMatrixWorld === 'function') {
      try { mesh.updateMatrixWorld(true); } catch (_) {}
    }
    var min = boundsBox.min, max = boundsBox.max;
    var v = new THREE.Vector3();
    var left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (var xi = 0; xi < 2; xi++) {
      for (var yi = 0; yi < 2; yi++) {
        for (var zi = 0; zi < 2; zi++) {
          v.set(xi ? max.x : min.x, yi ? max.y : min.y, zi ? max.z : min.z);
          if (mesh && mesh.matrixWorld) v.applyMatrix4(mesh.matrixWorld);
          v.project(camera);
          var sx = (v.x * 0.5 + 0.5) * w;
          var sy = (-v.y * 0.5 + 0.5) * h;
          if (sx < left) left = sx;
          if (sx > right) right = sx;
          if (sy < top) top = sy;
          if (sy > bottom) bottom = sy;
        }
      }
    }
    if (!(right - left > 8 && bottom - top > 8)) return null;
    return { left: left, top: top, width: right - left, height: bottom - top, right: right, bottom: bottom };
  }

  function getBoundsRect() {
    if (!mmd || !visible || !camera || !boundsBox || !THREE) return null;
    var raw = computeBoundsRectRaw();
    if (!raw) return null;
    var w = window.innerWidth || 1920;
    var h = window.innerHeight || 1080;
    var left = clamp(raw.left, 0, w);
    var top = clamp(raw.top, 0, h);
    var right = clamp(raw.right, 0, w);
    var bottom = clamp(raw.bottom, 0, h);
    if (!(right - left > 8 && bottom - top > 8)) return null;
    return { left: left, top: top, width: right - left, height: bottom - top, right: right, bottom: bottom };
  }

  // Free character placement: allow dragging up to ~6 screens away in each
  // direction from the default layout (the "Về giữa" button brings it back).
  function clampCharOffset() {
    if (!mmd || !mmd.mesh || !camera) return;
    var w = window.innerWidth || 1920;
    var h = window.innerHeight || 1080;
    var limX = w * CHAR_MOVE_LIMIT_FACTOR;
    var limY = h * CHAR_MOVE_LIMIT_FACTOR;
    charOffset.dx = clamp(charOffset.dx, -limX, limX);
    charOffset.dy = clamp(charOffset.dy, -limY, limY);
    updateCamera();
    try { mmd.mesh.updateMatrixWorld(true); } catch (_) {}
  }

  function getPivotInfo() {
    var local = { x: pivotLocal.x, y: pivotLocal.y, z: pivotLocal.z };
    var offset = { dx: charOffset.dx, dy: charOffset.dy };
    if (!mmd || !mmd.mesh || !camera || !THREE) return { local: local, screen: null, offset: offset };
    try {
      mmd.mesh.updateMatrixWorld(true);
      var v = new THREE.Vector3(pivotLocal.x, pivotLocal.y, pivotLocal.z);
      v.applyMatrix4(mmd.mesh.matrixWorld);
      var world = { x: v.x, y: v.y, z: v.z };
      v.project(camera);
      var w = window.innerWidth || 1920;
      var h = window.innerHeight || 1080;
      return {
        local: local,
        world: world,
        screen: { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h },
        offset: offset
      };
    } catch (_) {
      return { local: local, screen: null, offset: offset };
    }
  }

  function resetCharPosition() {
    charOffset.dx = 0;
    charOffset.dy = 0;
    saveCharPos();
    updateCamera();
    try { if (mmd && mmd.mesh) mmd.mesh.updateMatrixWorld(true); } catch (_) {}
    return { dx: 0, dy: 0 };
  }

  // "Về giữa": bring the character back to the default layout, reset the zoom
  // to 70 and clear any rotation (yaw / tilt) the user applied by dragging.
  function resetView() {
    charOffset.dx = 0;
    charOffset.dy = 0;
    spinAngle = 0;
    charPitch = 0;
    cam.yaw = 0;
    cam.pitch = 0;
    cam.dist = CAM_DIST_DEFAULT;
    dragRotate = null;
    dragMove = null;
    saveCharPos();
    saveCam();
    updateCamera();
    try { if (mmd && mmd.mesh) mmd.mesh.updateMatrixWorld(true); } catch (_) {}
    return { dx: 0, dy: 0, dist: cam.dist, angle: 0, pitch: 0 };
  }

  function isPointHit(x, y, pad) {
    var r = getBoundsRect();
    if (!r) return false;
    var p = (typeof pad === 'number') ? pad : 16;
    return x >= r.left - p && x <= r.right + p && y >= r.top - p && y <= r.bottom + p;
  }

  function getCenter() {
    var r = getBoundsRect();
    if (r) return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.62 };
    var w = window.innerWidth || 1920;
    var h = window.innerHeight || 1080;
    return { x: w * 0.76, y: h * 0.55 };
  }

  function updateEyeTrack(x, y) {
    if (!EYE_TRACK_ENABLED) return;
    if (!mmd || !visible) return;
    if (!isFinite(x) || !isFinite(y)) return;
    if (Math.abs(x - lookLastX) + Math.abs(y - lookLastY) < 1.5) return;
    lookLastX = x;
    lookLastY = y;
    var vw = window.innerWidth || 1920;
    var vh = window.innerHeight || 1080;
    var c = getEyeScreenCenter() || { x: vw * 0.74, y: vh * 0.32 };
    // Full gaze range once the cursor is ~30% of the viewport away from the
    // eyes in either direction (closer movement gives proportional look).
    var rangeX = Math.max(200, Math.min(vw * 0.30, 480));
    var rangeY = Math.max(140, Math.min(vh * 0.30, 320));
    eyeTargetX = clamp((x - c.x) / rangeX, -1, 1);
    eyeTargetY = clamp((y - c.y) / rangeY, -1, 1);
  }

  // ─────────────────────────── Brightness ───────────────────────────

  function setBrightnessBase(base) {
    if (base && typeof base === 'object') {
      brightnessBase = {
        ambient: (typeof base.ambient === 'number' && isFinite(base.ambient)) ? base.ambient : brightnessBase.ambient,
        directional: (typeof base.directional === 'number' && isFinite(base.directional)) ? base.directional : brightnessBase.directional,
        exposure: (typeof base.exposure === 'number' && isFinite(base.exposure)) ? base.exposure : brightnessBase.exposure
      };
    }
    applyBrightnessFactor(brightnessFactor);
  }

  function applyBrightnessFactor(f) {
    var factor = (typeof f === 'number' && isFinite(f)) ? clamp(f, 0.1, 3) : 1;
    brightnessFactor = factor;
    if (ambientLight) ambientLight.intensity = brightnessBase.ambient * factor;
    if (directionalLight) directionalLight.intensity = brightnessBase.directional * factor;
    if (renderer) renderer.toneMappingExposure = brightnessBase.exposure * factor;
  }

  // ─────────────────────────── Debug / QA helpers ───────────────────────────

  function debugMorphList() {
    var ms = mmd && mmd.mesh && mmd.mesh.__spxMorphs;
    if (!ms) return [];
    var out = [];
    for (var i = 0; i < ms.weights.length; i++) {
      if (Math.abs(ms.weights[i]) > 1e-4) {
        var found = '';
        // reverse lookup only for active morphs (small set)
        for (var k in ms.dictionary) {
          if (ms.dictionary[k] === i) { found = k; break; }
        }
        out.push({ index: i, name: found, weight: Number(ms.weights[i].toFixed(4)) });
      }
    }
    return out;
  }

  function debugMorphNames() {
    var d = morphDict();
    return d ? Object.keys(d) : [];
  }

  function debugSamplePosition(vertexIndex) {
    var ms = mmd && mmd.mesh && mmd.mesh.__spxMorphs;
    if (!ms || !ms.attr) return null;
    var i = (typeof vertexIndex === 'number' ? vertexIndex : 0) * 3;
    return [ms.attr.array[i], ms.attr.array[i + 1], ms.attr.array[i + 2]];
  }

  // QA: force IK on/off (null = auto per clip) for the next clips and the
  // currently active state.
  function debugSetIk(flag) {
    debugIkOverride = (flag === null || flag === undefined) ? null : !!flag;
    if (anim) {
      var want = debugIkOverride !== null ? debugIkOverride : clipDrivesLegIK(anim.clip);
      if (!want) { anim.ikSolver = null; }
      else if (!anim.ikSolver && mmd && mmd.iks && mmd.iks.length && CCDIKSolver) {
        try { anim.ikSolver = new CCDIKSolver(mmd.mesh, mmd.iks); } catch (_) {}
      }
    }
    return debugIkOverride;
  }

  // QA: jump the active clip to `seconds`, re-apply IK/grants and repaint one
  // frame. Pause the controller first so the clip clock stays frozen.
  function seekMotion(seconds) {
    var a = anim;
    if (!a || !mmd || !mmd.mesh || !scene || !camera) return false;
    var mesh = mmd.mesh, bones = a.bones, bk = a.boneBackup;
    var dur = (a.clip && isFinite(a.clip.duration)) ? a.clip.duration : 0;
    var t = Math.max(0, Number(seconds) || 0);
    if (dur > 0) t = Math.min(t, dur);
    for (var i = 0; i < bones.length; i++) { bones[i].position.copy(bk.pos[i]); bones[i].quaternion.copy(bk.quat[i]); }
    try { a.mixer.setTime(t); } catch (_) {}
    for (var j = 0; j < bones.length; j++) { bk.pos[j].copy(bones[j].position); bk.quat[j].copy(bones[j].quaternion); }
    mesh.updateMatrixWorld(true);
    if (a.ikSolver) a.ikSolver.update();
    if (a.grantSolver) a.grantSolver.update();
    try {
      // Face Rig: dựng lại overlay biểu cảm (xương BM_* + trọng số morph) trên pose đã seek.
      stepExpressionController(0, performance.now());
      applyMorphs();
      applyExtraMorphs();
      updateCamera();
      if (effect) effect.render(scene, camera); else if (renderer) renderer.render(scene, camera);
    } catch (_) {}
    return { time: t, duration: dur, ik: !!a.ikSolver, name: a.name || a.id || '' };
  }

  // ─────────────────────────── Public API ───────────────────────────

  window.sparkleMMD = {
    MODEL_URL: MODEL_URL,
    EVANESCIA_MODEL_URL: EVANESCIA_MODEL_URL,
    MODELS: MODELS,
    setModel: setModel,
    getModelKey: function () { return activeModelKey; },
    getActiveModelKey: function () { return activeModelKey; },
    getModelConfig: function () { return activeModel(); },
    init: init,
    ensureLoaded: init,
    dispose: dispose,
    addFrameHook: addFrameHook,
    removeFrameHook: removeFrameHook,
    getFrameHookCount: function () { return preRenderHooks.length; },
    getScene: function () { return scene; },
    getCamera: function () { return camera; },
    getRenderer: function () { return renderer; },
    pause: pause,
    resume: resume,
    isLoaded: function () { return !!mmd; },
    isVisible: function () { return visible && !!mmd; },
    isPaused: function () { return paused; },
    setVisible: setVisible,
    getLoadProgress: function () { return loadProgress; },
    getLastError: function () { return lastError; },
    isPointHit: isPointHit,
    getBoundsRect: getBoundsRect,
    getCenter: getCenter,
    updateEyeTrack: updateEyeTrack,
    getEyeLookState: getEyeLookState,
    setMouth: setMouth,
    setMouthOpen: setMouthOpen,
    triggerExpression: triggerExpression,
    triggerPose: triggerExpression,
    resetExpression: function () { resetExpressionNow(false); },
    setExpression: setExpressionApi,
    getExpressionState: function () {
      var ctl = exprCtl();
      if (!ctl || typeof ctl.getState !== 'function') return null;
      var st = ctl.getState();
      st.pose = currentPose;
      return st;
    },
    getExpressionController: exprCtl,
    isHoldExpression: function () { return holdExpression; },
    setHoldExpression: setHoldExpression,
    playBounce: playBounce,
    playMotion: playMotion,
    // Nạp trước VMD vào clipCache để lần playAction kế tiếp chuyển cảnh tức thì
    // (không rơi về idle trong lúc tải). Dùng cho mini-game Đoán Tay.
    preloadAction: function (vmdUrl) {
      var url = String(vmdUrl || '');
      if (!url || !mmd || !mmdModule || !mmdModule.VMDLoader || !mmdModule.buildAnimation) return Promise.resolve(false);
      var cacheKey = 'm|' + url + '|';
      if (clipCache.get(cacheKey)) return Promise.resolve(true);
      return loadVmdFile(url).then(function (vmdObj) {
        if (!mmd) return false;
        if (clipCache.get(cacheKey)) return true;
        var clip = buildClipFromVmd(vmdObj);
        if (!clip) return false;
        clipCache.set(cacheKey, clip);
        return true;
      }).catch(function () { return false; });
    },
    playAction: function (cfg) {
      var c = cfg || {};
      return playMotion({
        kind: 'action', id: c.id, name: c.name, vmd: c.vmd || c.vmdUrl,
        expressionUrl: c.expressionUrl, loop: c.loop === true, hold: !!c.hold,
        fadeMs: c.fadeMs, chain: c.chain
      });
    },
    playDance: function (cfg) {
      var c = cfg || {};
      return playMotion({
        kind: 'dance', id: c.id, name: c.name, vmd: c.vmd || c.vmdUrl,
        expressionUrl: c.expressionUrl, musicUrl: c.musicUrl, volume: c.volume,
        loop: c.loop === true, hold: !!c.hold
      });
    },
    stopMotion: stopMotion,
    seekMotion: seekMotion,
    debugSetIk: debugSetIk,
    unlockAudio: unlockAudio,
    setExtrasState: function (partial) {
      extrasState = normalizeExtrasState(partial, extrasState);
      extrasDebugFrame = null;
      if (extrasRoot) {
        applyExtraVisibility(extrasWantedNames());
        applyExtraMorphs();
      }
      return cloneExtrasState(extrasState);
    },
    getExtrasState: function () { return cloneExtrasState(extrasState); },
    debugSetExtraFrame: function (name) {
      if (!name) {
        extrasDebugFrame = null;
        if (extrasRoot) { applyExtraVisibility(extrasWantedNames()); applyExtraMorphs(); }
        return null;
      }
      if (!extrasPieceModule[name]) return null;
      extrasDebugFrame = name;
      if (extrasRoot) { applyExtraVisibility([name]); applyExtraMorphs(); }
      return name;
    },
    playCoverGesture: playCoverGesture,
    stopCoverGesture: stopCoverGesture,
    getCoverGestureState: getCoverGestureState,
    setCoverHold: setCoverHold,
    getCoverHoldState: getCoverHoldState,
    startFaceCover: startFaceCover,
    endFaceCover: endFaceCover,
    stopFaceCover: stopFaceCover,
    getFaceCoverState: getFaceCoverState,
    getCoverExposure: computeCoverExposure,
    getCoverParams: function () { return JSON.parse(JSON.stringify(coverParams)); },
    setCoverParams: function (partial) {
      if (partial && typeof partial === 'object') {
        Object.keys(partial).forEach(function (k) {
          if (Object.prototype.hasOwnProperty.call(coverParams, k)) {
            var n = Number(partial[k]);
            if (isFinite(n)) coverParams[k] = n;
          }
        });
      }
      return JSON.parse(JSON.stringify(coverParams));
    },
    getExtrasInfo: getExtrasInfo,
    ensureExtrasReady: function () {
      if (extrasRoot) return Promise.resolve(true);
      if (activeModelKey !== 'sparkle' || !mmd) return Promise.resolve(false);
      return loadExtrasManifest().then(function () {
        if (mmd && !extrasRoot && activeModelKey === 'sparkle' && mmd.modelKey !== 'evanescia') {
          return setupExtrasOnModel(sessionGen).then(function () { return !!extrasRoot; });
        }
        return !!extrasRoot;
      }).catch(function () { return false; });
    },
    getCurrentMotion: getCurrentMotion,
    isMotionPlaying: function () { return !!(anim && anim.isMotion); },
    isMotionLoading: function () { return !!(currentMotion && currentMotion.status === 'loading'); },
    resetRotation: resetRotation,
    cancelSpin: resetRotation,
    isSpinning: function () { return !!(dragRotate && dragRotate.moved); },
    getSpinState: function () {
      var rot = (mmd && mmd.mesh && mmd.mesh.rotation) || null;
      return {
        spinning: !!(dragRotate && dragRotate.moved),
        angle: spinAngle,
        pitch: charPitch,
        rotationY: rot ? rot.y : spinAngle,
        rotationX: rot ? rot.x : charPitch,
        rotationZ: rot ? rot.z : 0
      };
    },
    getPivotInfo: getPivotInfo,
    resetCharPosition: resetCharPosition,
    resetView: resetView,
    getExpressionNames: function () {
      var ctl = exprCtl();
      if (ctl && typeof ctl.getExpressionIds === 'function' && ctl.mapReady) return ctl.getExpressionIds();
      return [];
    },
    getMouthPoseNames: function () { var mp = activeModel().mouthPoses || MOUTH_POSES; return Object.keys(mp); },
    getCurrentPose: function () { return currentPose; },
    getMouthPose: function () { return mouthPose ? { key: mouthPose.key, open: mouthPose.open, form: mouthPose.form } : null; },
    getCurrentModel: function () { return mmd; },
    getModel: function () { return mmd; },
    setBrightnessBase: setBrightnessBase,
    getBrightnessBase: function () { return { ambient: brightnessBase.ambient, directional: brightnessBase.directional, exposure: brightnessBase.exposure }; },
    applyBrightnessFactor: applyBrightnessFactor,
    debugMorphNames: debugMorphNames,
    debugActiveMorphs: debugMorphList,
    debugSamplePosition: debugSamplePosition,
    getDebugInfo: function () {
      return {
        loaded: !!mmd,
        visible: visible,
        paused: paused,
        error: lastError,
        progress: loadProgress,
        model: activeModelKey,
        configName: activeModel().configName,
        url: activeModel().url,
        idleAnim: anim ? anim.name : null,
        motion: getCurrentMotion(),
        pose: currentPose,
        mouthPose: mouthPose ? mouthPose.key : null,
        expression: (function () { var c = exprCtl(); return (c && typeof c.getState === 'function') ? c.getState() : null; })(),
        materialCount: materialNames().length,
        materials: materialNames(),
        morphCount: (function () { var d = morphDict(); return d ? Object.keys(d).length : 0; })(),
        activeMorphs: debugMorphList(),
        bounds: getBoundsRect(),
        camera: { yaw: cam.yaw, pitch: cam.pitch, dist: cam.dist },
        spin: {
          spinning: !!(dragRotate && dragRotate.moved),
          angle: spinAngle,
          pitch: charPitch,
          rotationY: (mmd && mmd.mesh && mmd.mesh.rotation) ? mmd.mesh.rotation.y : 0,
          rotationX: (mmd && mmd.mesh && mmd.mesh.rotation) ? mmd.mesh.rotation.x : 0
        },
        charPos: { dx: charOffset.dx, dy: charOffset.dy },
        pivot: getPivotInfo(),
        eye: getEyeLookState(),
        brightnessBase: { ambient: brightnessBase.ambient, directional: brightnessBase.directional, exposure: brightnessBase.exposure },
        brightnessFactor: brightnessFactor,
        render: renderer ? {
          calls: renderer.info.render.calls,
          triangles: renderer.info.render.triangles,
          geometries: renderer.info.memory.geometries,
          textures: renderer.info.memory.textures,
          width: renderer.domElement ? renderer.domElement.width : 0,
          height: renderer.domElement ? renderer.domElement.height : 0
        } : null
      };
    }
  };
})();

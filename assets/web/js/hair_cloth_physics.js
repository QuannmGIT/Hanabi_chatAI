/**
 * SparkleRust — Hair & Cloth Physics (MMD / three.js)
 * ------------------------------------------------------------------
 * Isolated, opt-in secondary-motion & cloth-drop controller for the 3D MMD
 * renderer. Everything is lazy:
 *   - While disabled (default) this file only defines the config + API.
 *     No solvers, typed arrays, constraint lists, ghost meshes, event
 *     listeners or frame hooks exist.
 *   - Enabling attaches the model-lifecycle listeners and, when a 3D model is
 *     loaded, builds the runtime: Verlet spring-bone chains for hair / skirt /
 *     sleeves / ribbons (driving existing MMD bones) and a cloth ghost solver
 *     for the "drop the top" animation when a top/shirt piece is switched off.
 *   - The simulation shares the existing mmd_controller render loop through
 *     window.sparkleMMD.addFrameHook() — no second requestAnimationFrame loop.
 *   - Disabling synchronously removes the hook + listeners, disposes every
 *     ghost mesh/geometry/material and every typed array, restores driven bones
 *     to their saved pre-physics pose and nulls all runtime references.
 *
 * Tuning lives in `window.SparkleHairClothPhysics.config`.
 */
(function () {
  'use strict';

  if (window.SparkleHairClothPhysics) return;

  var STORAGE_KEY = 'sparkle_rust_hair_cloth_physics_v1';
  var GRAVITY_STORAGE_KEY = 'sparkle_rust_hair_cloth_gravity_v1';
  var WIND_STORAGE_KEY = 'sparkle_rust_hair_cloth_wind_v1';
  var MAX_GRAVITY_SCALE = 2;
  var CAP_STRIDE = 14; // per capsule: a(3) b(3) r(1) aabb(6) friction(1)
  var DEG = Math.PI / 180;

  // ─────────────────────────── Central tuning config ───────────────────────────
  // Units: world units (the MMD character is ~17 units tall), seconds.

  var DEFAULT_CONFIG = {
    // Core forces
    gravity: 30,                 // legacy/base gravity magnitude in world units / s^2
    gravityVector: [0, -9.81, 0], // world-space gravity direction (normalised to base gravity)
    gravityScale: 1,             // live slider 0.0x .. 2.0x (effective = base * scale)
    gravityMinDrop: 0.18,        // small downward bias for drops when gravityScale = 0
    damping: 0.94,               // linear velocity retention per 1/60s step
    angularDamping: 0.955,       // extra tangential (swing) retention per 1/60s step
    stiffness: 15,               // shape spring toward the animated pose (1/s)
    dragCoefficient: 0.035,      // quadratic air drag (1 / world unit)

    // Optional wind turbulence (completely skipped when windEnabled is false)
    windEnabled: false,
    windStrength: 90,            // peak wind acceleration in world units / s^2
    windSpeed: 1.6,              // time multiplier for gust frequencies
    windSpatialScale: 0.22,      // world-space phase scale (non-synchronous motion)
    windGust: 0.45,              // 0..1 gust envelope depth

    // Material mass / drag overrides: slot | piece code | material name ->
    // number (mass) or { mass, dragScale|drag, windScale, pointerScale }
    massByMaterial: {},

    // Fixed timestep
    timeStep: 1 / 60,
    maxFrameDt: 0.05,            // clamp long frames
    maxSubSteps: 3,

    // Soft-cloth PBD solver (cloth drop ghosts + iterative chain constraints)
    solverIterations: 5,         // 4..6: alternating distance/bend -> pins -> colliders
    clothStiffness: 0.86,        // 0..1 edge (stretch) stiffness
    bendCompliance: 0.85,        // 0 = rigid bend, 1 = no bending resistance (soft fabric)
    collisionMargin: 0.06,       // collision skin thickness for cloth vs capsules / floor
    clothFriction: 0.34,         // tangential sliding friction against capsules / floor
    clothFrictionScale: 1.0,     // unused global slot hook (profiles carry their own)
    maxParticleSpeed: 60,        // world units/s velocity clamp (anti-tunnelling)
    chainCollisionMargin: 0.05,
    floorY: 0.03,

    // Pointer "brush" impulse (dragging on the 3D canvas nudges nearby hair)
    pointerImpulse: 0.1,         // delta-v units/s per pixel of pointer motion
    pointerRadiusPx: 150,

    // Direct pointer pull/push (Mode A) and Alt+drag pull-to-detach (Mode B)
    grabRadius: 1.8,             // world-space smooth falloff radius around the hit point
    maxStretchDistance: 1.8,     // max world displacement of pulled fabric / hair from its rest
    grabStiffness: 22,           // 1/s follow rate of the pulled particles
    detachPullThreshold: 2.8,    // world pull distance from anchor before auto-detach
    grabDeflectScale: 0.35,      // Mode B visual strain multiplier (resistance below threshold)
    detachInertia: 6.5,          // world units/s impulse along pull direction on detach
    pointerPickRadiusPx: 18,     // screen-space fallback pick tolerance

    // Unequip / drop animation (ghost cloth or rigid body)
    pinReleaseDuration: 1.15,    // seconds until all anchor pins release (scaled per slot)
    pinStagger: 0.45,            // fraction of duration used to stagger collar vs shoulder pins
    pinTopFraction: 0.72,        // pins = vertices in the top (1 - fraction) of garment height
    pinBandMin: 0.9,             // world units: minimum anchor band
    pinBandMax: 2.4,             // world units: maximum anchor band (large garments)
    fadeOutStartY: 0.24,         // normalized viewport Y (0 = bottom, 1 = top): start fading
    fadeOutEndY: 0.02,           // normalized viewport Y where alpha reaches 0
    fadeDuration: 0.9,           // seconds to finish fading once below fadeOutStartY (even if snagged)
    requipDuration: 0.24,        // seconds to smooth-interpolate a ghost back to rest pose
    maxDropSeconds: 8,           // safety: start forcing fade after this long
    forceFadeSeconds: 0.6,       // duration of the forced fade
    maxDropTriangles: 32000,     // above this a garment falls back to instant hide
    maxConcurrentDrops: 8,       // simultaneous ghost garments cap

    // Rigid-body drop (hats, boots, armor, jewelry)
    rigidDamping: 0.992,         // linear damping per 1/60s step
    rigidAngularDamping: 0.985,  // angular damping per 1/60s step
    rigidAngularInertia: 1.6,    // initial tumble speed (rad/s)
    rigidSideKick: 0.45,         // slight deterministic sideways detach velocity
    rigidFloorRestitution: 0.22, // vertical bounce on the floor

    // Capsule colliders built from core skeleton bones (resolved by bone name).
    // a/b: bone names, extendB: extend past b along a->b, radius, friction.
    // Legs: thigh (足->ひざ) + shin (ひざ->足首) with the knee at the shared joint,
    // pelvis (腰->下半身), chest, head/neck and arms.
    colliders: [
      { a: '首', b: '頭', extendB: 1.5, radius: 1.28, friction: 0.9 },
      { a: '上半身2', b: '首', radius: 1.42, friction: 1.0 },
      { a: '上半身', b: '上半身2', radius: 1.3, friction: 1.0 },
      { a: '腰', b: '下半身', radius: 1.5, friction: 1.0 },
      { a: '左腕', b: '左ひじ', radius: 0.56, friction: 0.9 },
      { a: '左ひじ', b: '左手首', radius: 0.46, friction: 0.9 },
      { a: '右腕', b: '右ひじ', radius: 0.56, friction: 0.9 },
      { a: '右ひじ', b: '右手首', radius: 0.46, friction: 0.9 },
      { a: '左足', b: '左ひざ', radius: 0.86, friction: 0.95 },
      { a: '左ひざ', b: '左足首', radius: 0.64, friction: 0.95 },
      { a: '右足', b: '右ひざ', radius: 0.86, friction: 0.95 },
      { a: '右ひざ', b: '右足首', radius: 0.64, friction: 0.95 }
    ],

    // ── Front hair / bangs exclusion (STATIC) ──────────────────────────────
    // Hair chains only drive back hair, side locks, ponytails and long flowing
    // strands. Any hair bone matching these patterns is skipped by chain
    // discovery, stays rigidly parented to the head and is never rotated.
    hairExcludePatterns: [
      '^HairF', '^HairFR', '^HairFL', '^HairFM', '^HairFB',
      '^(?i:bang)', '^(?i:fringe)', '^(?i:ahoge)', '^hair_F'
    ],

    // Skeleton chain discovery (regex source, tested against bone.name).
    // Hubs with >1 matching child are skipped so chains never fight over a bone.
    chainPatterns: [
      { kind: 'hair', pattern: '^(Hair|hair_)' },
      { kind: 'skirt', pattern: '^[Ss]kirt' },
      { kind: 'sleeve', pattern: '^(ClothSec|ClothPendant)' },
      { kind: 'ribbon', pattern: '^(Collar_B_|RibbonBack_|PendantRibbon_F_|PendantRow_M_|PendantBow|PendantEar__|ShoulderCard_)' }
    ],
    chainKinds: {
      hair: { stiffnessScale: 1.0, mass: 1.0, windScale: 3.0 },
      skirt: { stiffnessScale: 0.55, frictionScale: 0.45, mass: 0.7, windScale: 2.0 },
      sleeve: { stiffnessScale: 0.7, frictionScale: 0.2, mass: 1.0, windScale: 1.4 },
      ribbon: { stiffnessScale: 0.82, frictionScale: 0.15, mass: 0.65, windScale: 2.0 }
    },

    // ── Data-driven per-slot drop profiles ─────────────────────────────────
    // kind: 'cloth' (PBD soft fabric with anchor pins) or 'rigid' (socket
    // detachment + gravity/angular inertia). anchors selects the pin band:
    //   shoulders -> top of tops/capes/sleeves (collar releases first)
    //   waist     -> waistband/top of skirts, pants, underwear
    //   cuff      -> top cuff of gloves / socks
    //   socket    -> rigid detachment from parent bone (no pins)
    slotProfiles: {
      top:       { kind: 'cloth', anchors: 'shoulders', detachPullThreshold: 3.2 },
      skirt:     { kind: 'cloth', anchors: 'waist', detachPullThreshold: 2.8 },
      pants:     { kind: 'cloth', anchors: 'waist', detachPullThreshold: 2.9 },
      underwear: { kind: 'cloth', anchors: 'waist', detachPullThreshold: 2.4 },
      cape:      { kind: 'cloth', anchors: 'shoulders', detachPullThreshold: 3.4, mass: 1.75, windScale: 1.0 },
      sleeve:    { kind: 'cloth', anchors: 'shoulders', detachPullThreshold: 2.6, mass: 1.0, windScale: 1.0 },
      glove:     { kind: 'cloth', anchors: 'cuff', detachPullThreshold: 1.8, mass: 0.65, windScale: 0.8 },
      sock:      { kind: 'cloth', anchors: 'cuff', detachPullThreshold: 1.9, mass: 0.6, windScale: 0.85 },
      boots:     { kind: 'rigid', anchors: 'socket', angularInertia: 1.1, detachPullThreshold: 2.2, mass: 2.4, windScale: 0.15, pointerScale: 0.5 },
      headwear:  { kind: 'rigid', anchors: 'socket', angularInertia: 2.2, detachPullThreshold: 2.2, mass: 1.9, windScale: 0.18, pointerScale: 0.5 },
      armor:     { kind: 'rigid', anchors: 'socket', angularInertia: 0.9, detachPullThreshold: 2.4, mass: 3.2, windScale: 0.12, pointerScale: 0.45 },
      accessory: { kind: 'rigid', anchors: 'socket', angularInertia: 1.6, detachPullThreshold: 2.0, mass: 2.0, windScale: 0.2, pointerScale: 0.5 }
    },

    // Soft-fabric material profile per cloth slot: low bending stiffness,
    // natural gravity drape, inertia and air drag. Pin band parameters override
    // the global pinTopFraction / pinBandMin / pinBandMax / pinReleaseDuration.
    // mass: thinner fabrics (skirts/underwear) are lighter -> they flutter and
    // react to pointer pulls more; tops/capes are heavier -> drape and hang.
    softClothProfiles: {
      top:       { mass: 1.35, windScale: 0.85, pointerScale: 1.0, clothStiffness: 0.88, bendCompliance: 0.90, dragScale: 1.00, frictionScale: 1.00, pinTopFraction: 0.72, pinBandMin: 0.9, pinBandMax: 2.4, releaseDurationScale: 1.00, pinStaggerScale: 1.00 },
      skirt:     { mass: 0.58, windScale: 1.50, pointerScale: 1.35, clothStiffness: 0.85, bendCompliance: 0.82, dragScale: 1.10, frictionScale: 1.15, pinTopFraction: 0.88, pinBandMin: 0.55, pinBandMax: 1.6, releaseDurationScale: 0.85, pinStaggerScale: 0.35 },
      pants:     { mass: 0.9, windScale: 1.1, pointerScale: 1.1, clothStiffness: 0.85, bendCompliance: 0.82, dragScale: 1.05, frictionScale: 1.10, pinTopFraction: 0.86, pinBandMin: 0.55, pinBandMax: 1.5, releaseDurationScale: 0.80, pinStaggerScale: 0.30 },
      underwear: { mass: 0.45, windScale: 1.60, pointerScale: 1.4, clothStiffness: 0.84, bendCompliance: 0.84, dragScale: 1.00, frictionScale: 1.10, pinTopFraction: 0.85, pinBandMin: 0.40, pinBandMax: 1.1, releaseDurationScale: 0.70, pinStaggerScale: 0.25 },
      cape:      { mass: 1.75, windScale: 1.00, pointerScale: 0.9, clothStiffness: 0.80, bendCompliance: 0.92, dragScale: 1.30, frictionScale: 0.95, pinTopFraction: 0.68, pinBandMin: 0.9, pinBandMax: 2.8, releaseDurationScale: 1.20, pinStaggerScale: 1.00 },
      sleeve:    { mass: 1.0, windScale: 1.0, pointerScale: 1.0, clothStiffness: 0.82, bendCompliance: 0.88, dragScale: 1.15, frictionScale: 0.90, pinTopFraction: 0.74, pinBandMin: 0.6, pinBandMax: 1.8, releaseDurationScale: 0.80, pinStaggerScale: 0.40 },
      glove:     { mass: 0.65, windScale: 0.8, pointerScale: 1.2, clothStiffness: 0.84, bendCompliance: 0.80, dragScale: 1.00, frictionScale: 1.00, pinTopFraction: 0.86, pinBandMin: 0.35, pinBandMax: 1.0, releaseDurationScale: 0.55, pinStaggerScale: 0.20 },
      sock:      { mass: 0.6, windScale: 0.85, pointerScale: 1.2, clothStiffness: 0.84, bendCompliance: 0.80, dragScale: 1.00, frictionScale: 1.00, pinTopFraction: 0.86, pinBandMin: 0.35, pinBandMax: 1.0, releaseDurationScale: 0.55, pinStaggerScale: 0.20 }
    },

    // Material piece code (name after stripping materialPrefixes) -> slot.
    // Covers every togglable piece of Sparxie (Def_, O4_, O12_Undead_,
    // O08_Phoenix_) and Evanescia (Lun_, Lng_). Keyword fallback in
    // inferSlot() handles any piece not listed here.
    pieceSlots: {
      // tops / shirts
      Top: 'top', Top_Bra_Belt: 'top', DressTop: 'top', BikiniTop: 'top',
      Blouse: 'top', BlouseOpen: 'top', Evajacket: 'top', Babydoll: 'top',
      // skirts / dresses / pants
      Dress_Skirt: 'skirt', Skirt_Panties: 'skirt', SkirtFlaps: 'skirt', Apron: 'skirt', Dress: 'skirt',
      Pants2: 'pants', Pants3: 'pants',
      // underwear / lingerie
      Innerwear: 'underwear', Panty: 'underwear', BikiniBottom: 'underwear',
      Bra1: 'underwear', Bra2: 'underwear', Bra: 'underwear',
      PantyClosed: 'underwear', PantyOpen: 'underwear',
      NippleBandaids: 'underwear', NippleTalismans: 'underwear', VaginaBandaid: 'underwear',
      // capes / sleeves
      Capelet: 'cape', Sleeves: 'sleeve',
      // gloves / wrist frills (cuff pins)
      Gloves_Accessories: 'glove', Cuff: 'glove', ArmFrills: 'glove', FrillWrist: 'glove',
      // socks / soft legwear (cuff pins)
      LegBandages: 'sock', LegLace: 'sock',
      // footwear / headwear (rigid socket)
      Boots: 'boots',
      Headdress: 'headwear', Hat: 'headwear', HatFeather: 'headwear', HatTalismans: 'headwear',
      Horns: 'headwear', Headband: 'headwear', Ears: 'headwear', HairAcc: 'headwear', Mask: 'headwear',
      // rigid accessories / jewellery / straps / armor
      Belt: 'accessory', Arms_ThighStraps: 'accessory', Wings_Tail: 'accessory', CapeChains: 'accessory',
      CoinCutouts: 'accessory', Collar: 'accessory', HipCoins: 'accessory', NeckCords: 'accessory',
      NeckPearls: 'accessory', OfudaSling: 'accessory', Skeleton: 'accessory', ThighCoinCord: 'accessory',
      ApronRibbon: 'accessory', GarterStrap: 'accessory', ThighStraps: 'accessory',
      Necklace: 'accessory', Bracelet: 'accessory', HandRope: 'accessory', Accessories: 'accessory',
      Choker: 'accessory', Evabowtie: 'accessory', Garter: 'accessory', Armstraps: 'accessory',
      NavelPiercing: 'accessory', Labubu: 'accessory', Nails: 'accessory'
    },
    garmentFallbackSlot: 'accessory',

    // Materials that are body / hair / internal helpers, never dropped.
    nonGarmentMaterials: {
      Body: true, Face: true, Hair: true, Hair_Mahiru: true,
      Lun_Body: true, Lun_Legs: true, Lun_NailArt: true, Lng_EvaEars: true, Lun_BraClip: true
    },
    // Longest prefixes first so O12_Undead_ beats O12_ etc.
    materialPrefixes: ['O12_Undead_', 'O08_Phoenix_', 'Def_', 'O4_', 'Lun_', 'Lng_']
  };

  function cloneConfig(src) {
    var out = {};
    for (var k in src) {
      if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
      var v = src[k];
      if (Array.isArray(v)) {
        out[k] = v.map(function (item) {
          if (item && typeof item === 'object') {
            var c = {};
            for (var kk in item) if (Object.prototype.hasOwnProperty.call(item, kk)) c[kk] = item[kk];
            return c;
          }
          return item;
        });
      } else if (v && typeof v === 'object') {
        var o = {};
        for (var kk2 in v) {
          if (!Object.prototype.hasOwnProperty.call(v, kk2)) continue;
          var vv = v[kk2];
          if (vv && typeof vv === 'object') {
            var c2 = {};
            for (var kk3 in vv) if (Object.prototype.hasOwnProperty.call(vv, kk3)) c2[kk3] = vv[kk3];
            o[kk2] = c2;
          } else o[kk2] = vv;
        }
        out[k] = o;
      } else out[k] = v;
    }
    return out;
  }

  var DEFAULT_CONFIG_SNAPSHOT = cloneConfig(DEFAULT_CONFIG);
  var config = cloneConfig(DEFAULT_CONFIG);

  // ─────────────────────────── Module state (all lazy) ───────────────────────────
  // Only primitives/flags exist until the user explicitly enables physics.

  var enabled = false;
  var lifecycleAttached = false;
  var pointerAttached = false;
  var runtime = null;
  var runtimeGen = 0;
  var altKeyDown = false;

  // ─────────────────────────── Small helpers ───────────────────────────

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function smoothstep(u) { return u * u * (3 - 2 * u); }
  function num(v, fallback) { var n = Number(v); return isFinite(n) ? n : fallback; }

  function readStorage(key) {
    try { return window.localStorage ? window.localStorage.getItem(key) : null; }
    catch (_) { return null; }
  }
  function writeStorage(key, value) {
    try { if (window.localStorage) window.localStorage.setItem(key, value); }
    catch (_) {}
  }
  function readPref() { return readStorage(STORAGE_KEY); }
  function writePref(on) { writeStorage(STORAGE_KEY, on ? '1' : '0'); }
  function writeGravityPref(scale) { writeStorage(GRAVITY_STORAGE_KEY, String(scale)); }
  function writeWindPref(on) { writeStorage(WIND_STORAGE_KEY, on ? '1' : '0'); }

  // ─────────────────────────── Gravity / mass helpers ───────────────────────────

  function parseGravityVector(src, fallback) {
    var x, y, z;
    if (Array.isArray(src) && src.length >= 3) {
      x = Number(src[0]); y = Number(src[1]); z = Number(src[2]);
    } else if (src && typeof src === 'object') {
      x = Number(src.x); y = Number(src.y); z = Number(src.z);
    } else if (fallback && Array.isArray(fallback)) {
      x = Number(fallback[0]); y = Number(fallback[1]); z = Number(fallback[2]);
    } else { x = 0; y = -9.81; z = 0; }
    if (!isFinite(x) || !isFinite(y) || !isFinite(z)) {
      x = 0; y = -9.81; z = 0;
    }
    return [x, y, z];
  }

  function getGravityScaleValue() {
    return clamp(num(config.gravityScale, 1), 0, MAX_GRAVITY_SCALE);
  }

  // Effective world-space gravity acceleration (world units / s^2):
  // normalised config.gravityVector * config.gravity * gravityScale.
  function computeEffectiveGravity() {
    var gv = parseGravityVector(config.gravityVector, [0, -9.81, 0]);
    var l = Math.sqrt(gv[0] * gv[0] + gv[1] * gv[1] + gv[2] * gv[2]);
    if (l < 1e-9) { gv = [0, -1, 0]; l = 1; }
    var mag = Math.max(0, num(config.gravity, 30)) * getGravityScaleValue();
    return [gv[0] / l * mag, gv[1] / l * mag, gv[2] / l * mag];
  }

  // Override lookup precedence: slot -> piece code -> material name.
  // Returns { mass?, dragScale?, windScale?, pointerScale? } (only present keys).
  function collectMassOverrides(matName, code, slot) {
    var mb = config.massByMaterial;
    var out = {};
    if (!mb || typeof mb !== 'object') return out;
    var keys = [slot, code, matName];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (!k || !hasOwn(mb, k)) continue;
      var o = mb[k];
      if (typeof o === 'number' && isFinite(o)) {
        out.mass = o;
      } else if (o && typeof o === 'object') {
        if (hasOwn(o, 'mass') && isFinite(Number(o.mass))) out.mass = Number(o.mass);
        if (hasOwn(o, 'dragScale') && isFinite(Number(o.dragScale))) out.dragScale = Number(o.dragScale);
        else if (hasOwn(o, 'drag') && isFinite(Number(o.drag))) out.dragScale = Number(o.drag);
        if (hasOwn(o, 'windScale') && isFinite(Number(o.windScale))) out.windScale = Number(o.windScale);
        if (hasOwn(o, 'pointerScale') && isFinite(Number(o.pointerScale))) out.pointerScale = Number(o.pointerScale);
      }
    }
    return out;
  }

  function resolveMaterialPhysics(cls, matName) {
    if (!cls) return null;
    var slot = cls.slot || 'accessory';
    var prof = cls.profile || {};
    var rigid = prof.kind === 'rigid';
    var base = rigid ? prof : ((config.softClothProfiles || {})[slot] || {});
    var mass = Math.max(0.05, num(base.mass, rigid ? 2.0 : 1.0));
    var dragScale = Math.max(0, num(base.dragScale, 1));
    var windScale = Math.max(0, num(base.windScale, rigid ? 0.18 : 1.0));
    var pointerScale = Math.max(0, num(base.pointerScale, 1));
    var over = collectMassOverrides(matName, cls.code, slot);
    if (over.mass !== undefined) mass = Math.max(0.05, over.mass);
    if (over.dragScale !== undefined) dragScale = Math.max(0, dragScale * over.dragScale);
    if (over.windScale !== undefined) windScale = Math.max(0, windScale * over.windScale);
    if (over.pointerScale !== undefined) pointerScale = Math.max(0, pointerScale * over.pointerScale);
    return { mass: mass, dragScale: dragScale, windScale: windScale, pointerScale: pointerScale };
  }

  function getMaterialProfile(matName) {
    var cls = classifyMaterial(matName);
    if (!cls) return null;
    var mp = resolveMaterialPhysics(cls, matName);
    return {
      material: matName,
      code: cls.code,
      slot: cls.slot,
      kind: cls.profile && cls.profile.kind === 'rigid' ? 'rigid' : 'cloth',
      anchors: (cls.profile && cls.profile.anchors) || 'shoulders',
      mass: mp.mass,
      drag: mp.dragScale,
      windScale: mp.windScale,
      pointerScale: mp.pointerScale
    };
  }

  function familyForMaterial(matName, code) {
    if (!matName) return undefined;
    if (matName.indexOf('O12_Undead_') === 0) return 'undead';
    if (matName.indexOf('O08_Phoenix_') === 0) return 'phoenix';
    if (matName.indexOf('O4_') === 0) return 'succubus';
    if (matName.indexOf('Lun_') === 0) return 'lunar';
    if (matName.indexOf('Lng_') === 0) return 'lingerie';
    if (matName.indexOf('Def_') === 0) return 'default';
    return undefined;
  }

  function getMaterials(model) {
    if (!model || !model.mesh) return [];
    var m = model.mesh.material;
    if (!m) return [];
    return Array.isArray(m) ? m : [m];
  }

  function isMatVisible(mat) {
    if (!mat) return false;
    if (mat.visible === false) return false;
    if (typeof mat.opacity === 'number' && mat.opacity <= 0.001) return false;
    return true;
  }

  function quatsClose(a, b) {
    return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z) + Math.abs(a.w - b.w) < 1e-4;
  }

  function hasOwn(obj, key) {
    return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
  }

  // ─────────────────────────── Garment classification ───────────────────────────
  // Data-driven mapping: material name -> piece code -> slot -> drop profile.
  // Front hair / body / helper materials return null (never tracked, never dropped).

  function inferSlot(code) {
    if (/(skirt|dress|apron)/i.test(code)) return 'skirt';
    if (/(pants|trousers|shorts)/i.test(code)) return 'pants';
    if (/(panty|panties|bra|lingerie|underwear|bikini|innerwear)/i.test(code)) return 'underwear';
    if (/(top|blouse|shirt|jacket|coat|cape|cloak|babydoll|sweater)/i.test(code)) return 'top';
    if (/(glove|mitt|wrist|cuff|frill)/i.test(code)) return 'glove';
    if (/(sock|stocking|hose|bandage|leglace)/i.test(code)) return 'sock';
    if (/(boot|shoe|heel|sandal)/i.test(code)) return 'boots';
    if (/(hat|helm|head|ear|horn|crown|mask|glass|hairacc)/i.test(code)) return 'headwear';
    return null;
  }

  function classifyMaterial(matName) {
    if (!matName) return null;
    var blocked = config.nonGarmentMaterials || {};
    if (hasOwn(blocked, matName) && blocked[matName]) return null;
    var code = matName;
    var prefixes = Array.isArray(config.materialPrefixes) ? config.materialPrefixes : [];
    for (var i = 0; i < prefixes.length; i++) {
      var pre = prefixes[i];
      if (pre && matName.indexOf(pre) === 0) { code = matName.slice(pre.length); break; }
    }
    var pieceMap = config.pieceSlots || {};
    var slot = hasOwn(pieceMap, code) ? pieceMap[code] : null;
    if (!slot) slot = inferSlot(code);
    if (!slot) slot = config.garmentFallbackSlot || 'accessory';
    var profiles = config.slotProfiles || {};
    var profile = (hasOwn(profiles, slot) && profiles[slot]) ? profiles[slot] : (profiles.accessory || { kind: 'rigid', anchors: 'socket' });
    return { material: matName, code: code, slot: slot, profile: profile };
  }

  // ─────────────────────────── Runtime construction (only while enabled) ───────────────────────────

  function ensureRuntime(model) {
    if (!enabled) return null;
    var api = window.sparkleMMD;
    if (!api || !model || !model.mesh) return null;
    if (runtime) {
      if (runtime.model === model) return runtime;
      disposeRuntime();
    }
    var THREE = window.THREE;
    var mesh = model.mesh;
    var skel = mesh && mesh.skeleton;
    if (!THREE || !skel || !skel.bones || !skel.bones.length) return null;
    var scene = typeof api.getScene === 'function' ? api.getScene() : null;
    var camera = typeof api.getCamera === 'function' ? api.getCamera() : null;
    var renderer = typeof api.getRenderer === 'function' ? api.getRenderer() : null;
    if (!scene || !camera || !renderer) return null;

    var gen = ++runtimeGen;
    var rt = {
      generation: gen,
      model: model,
      mesh: mesh,
      skeleton: skel,
      scene: scene,
      camera: camera,
      renderer: renderer,
      THREE: THREE,
      baselineReady: false,
      chains: [],
      chainBones: [],
      chainBoneMap: new Map(),
      excludedHairBones: [],
      colliders: [],
      capsules: null,
      drops: {},
      dropNames: [],
      accumulator: 0,
      hasStepped: false,
      // pointer impulse state (consumed inside the first fixed substep)
      impPending: false,
      impVX: 0, impVY: 0, impVZ: 0,
      // Pointer interaction (raycaster + grab structures are lazy / transient)
      grab: null,
      raycaster: null,
      canvasLeaveBound: null,
      pendingDetach: null,
      lastDetach: null,
      windTime: 0,
      windVec: new Float32Array(3),
      env: null,
      tmp: {
        v1: new THREE.Vector3(),
        v2: new THREE.Vector3(),
        v3: new THREE.Vector3(),
        v4: new THREE.Vector3(),
        v5: new THREE.Vector3(),
        v6: new THREE.Vector3(),
        q1: new THREE.Quaternion(),
        q2: new THREE.Quaternion(),
        q3: new THREE.Quaternion(),
        m3: new THREE.Matrix3()
      },
      pointer: {
        down: false, pointerId: -1,
        x: 0, y: 0, lastX: 0, lastY: 0,
        accX: 0, accY: 0,
        viewW: 1, viewH: 1,
        mode: null
      }
    };

    try { mesh.updateMatrixWorld(true); } catch (_) {}

    // Colliders — resolve bone names once.
    var byName = {};
    for (var bi = 0; bi < skel.bones.length; bi++) {
      var bn = skel.bones[bi];
      if (bn && bn.name && !Object.prototype.hasOwnProperty.call(byName, bn.name)) byName[bn.name] = bn;
    }
    var specs = Array.isArray(config.colliders) ? config.colliders : [];
    for (var ci = 0; ci < specs.length; ci++) {
      var sp = specs[ci];
      if (!sp) continue;
      var ba = byName[sp.a];
      var bb = byName[sp.b];
      if (!ba || !bb) continue;
      rt.colliders.push({
        a: ba,
        b: bb,
        extendB: Math.max(0, num(sp.extendB, 0)),
        radius: Math.max(0.01, num(sp.radius, 0.5)),
        friction: clamp(num(sp.friction, 1), 0, 2)
      });
    }
    rt.capsules = new Float32Array(Math.max(1, rt.colliders.length) * CAP_STRIDE);

    // Chains — discover chain paths in the skeleton hierarchy matching patterns.
    // Rules that handle the real PMX rigs cleanly:
    //   - A matched bone whose parent is NOT matched is a chain root.
    //   - A root that branches into several matched children is an anchor hub
    //     (skirt_JNT, HairFLb_00_JNT, HairFR_00_JNT, Pendant_FM_00_JNT...): the
    //     hub itself is not driven; each child subtree with depth >= 2 becomes
    //     its own chain.
    //   - Inside a chain, a branch continues through the deepest child; side
    //     branches with depth >= 2 become their own chains after the main chain
    //     is emitted (so the hub's physics rotation is written first). Leaf side
    //     children (bows, tufts, pendant parts...) are left rigid on their parent.
    // Front hair / bangs exclusion: compile patterns once per runtime. Hair
    // bones matching any exclusion are skipped by chain discovery (they stay
    // rigidly parented to the head and are never rotated by physics).
    var excludeRes = [];
    var excludeSrc = Array.isArray(config.hairExcludePatterns) ? config.hairExcludePatterns : [];
    for (var xi = 0; xi < excludeSrc.length; xi++) {
      try { excludeRes.push(new RegExp(excludeSrc[xi])); } catch (_) {}
    }
    var isHairExcluded = function (name) {
      for (var xe = 0; xe < excludeRes.length; xe++) {
        if (excludeRes[xe].test(name)) return true;
      }
      return false;
    };
    var patterns = Array.isArray(config.chainPatterns) ? config.chainPatterns : [];
    var matched = new Map();
    for (var pi = 0; pi < patterns.length; pi++) {
      var pg = patterns[pi];
      if (!pg || !pg.pattern) continue;
      var re;
      try { re = new RegExp(pg.pattern); } catch (_) { continue; }
      var kind = pg.kind || 'chain';
      for (var bj = 0; bj < skel.bones.length; bj++) {
        var bone = skel.bones[bj];
        if (!bone || !bone.name || matched.has(bone)) continue;
        if (!re.test(bone.name)) continue;
        if (kind === 'hair' && isHairExcluded(bone.name)) {
          if (rt.excludedHairBones.indexOf(bone.name) === -1) rt.excludedHairBones.push(bone.name);
          continue; // front hair / bangs: static, head-parented
        }
        matched.set(bone, kind);
      }
    }
    var matchedKids = function (b) {
      var out = [];
      var ch = b.children || [];
      for (var k = 0; k < ch.length; k++) if (matched.has(ch[k])) out.push(ch[k]);
      return out;
    };
    var depthMap = new Map();
    var subtreeDepth = function (b) {
      var known = depthMap.get(b);
      if (known !== undefined) return known;
      var kids = matchedKids(b);
      var d = 1;
      for (var k = 0; k < kids.length; k++) {
        var cd = 1 + subtreeDepth(kids[k]);
        if (cd > d) d = cd;
      }
      depthMap.set(b, d);
      return d;
    };
    var sortByDepth = function (kids) {
      // Stable: deeper subtree first; ties keep original hierarchy order.
      return kids.map(function (k, i) { return { k: k, i: i }; })
        .sort(function (a, b) { return (subtreeDepth(b.k) - subtreeDepth(a.k)) || (a.i - b.i); })
        .map(function (x) { return x.k; });
    };
    var paths = [];
    var buildChain = function (start) {
      var path = [start];
      var cur = start;
      var sides = [];
      while (true) {
        var kids = matchedKids(cur);
        if (!kids.length) break;
        var sorted = sortByDepth(kids);
        for (var s = 1; s < sorted.length; s++) {
          if (subtreeDepth(sorted[s]) >= 2) sides.push(sorted[s]);
        }
        path.push(sorted[0]);
        cur = sorted[0];
        if (path.length > 64) break; // sanity guard against cyclic hierarchies
      }
      if (path.length >= 2) paths.push({ kind: matched.get(start) || 'chain', bones: path });
      for (var q = 0; q < sides.length; q++) buildChain(sides[q]);
    };
    var roots = [];
    matched.forEach(function (_kind, b) {
      var p = b.parent;
      if (!p || !matched.has(p)) roots.push(b);
    });
    roots.sort(function (a, b) {
      var an = a.name || '', bn = b.name || '';
      return an < bn ? -1 : (an > bn ? 1 : 0);
    });
    for (var rk = 0; rk < roots.length; rk++) {
      var rootBone = roots[rk];
      var rootKids = matchedKids(rootBone);
      if (rootKids.length > 1) {
        // Anchor hub: leave undriven, start one chain per branching child.
        var sortedRootKids = sortByDepth(rootKids);
        for (var rj = 0; rj < sortedRootKids.length; rj++) {
          if (subtreeDepth(sortedRootKids[rj]) >= 2) buildChain(sortedRootKids[rj]);
        }
      } else {
        buildChain(rootBone);
      }
    }
    for (var pk = 0; pk < paths.length; pk++) {
      rt.chains.push(createChain(rt, paths[pk].kind, paths[pk].bones));
    }

    rt.colliderSpecs = specs;
    runtime = rt;

    updateCapsuleData(rt);
    for (var ck = 0; ck < rt.chains.length; ck++) {
      measureChainRest(rt, rt.chains[ck]);
      var chain = rt.chains[ck];
      chain.pos.set(chain.rest);
      chain.prev.set(chain.rest);
    }

    // Baseline: if the outfit panel has already applied an outfit to this model
    // (physics enabled while the model was on screen), visibility changes from
    // now on are real user toggles. Otherwise the first apply after load only
    // establishes which top materials start hidden.
    var appliedModel = null;
    try {
      if (window.SparxieOutfitPanel && typeof window.SparxieOutfitPanel.getAppliedModel === 'function') {
        appliedModel = window.SparxieOutfitPanel.getAppliedModel();
      }
    } catch (_) {}
    rt.baselineReady = (appliedModel === model);

    attachPointerListeners(rt);
    if (typeof api.addFrameHook === 'function') {
      try { api.addFrameHook(frameHook); } catch (_) {}
    }
    return rt;
  }

  function getBoneRecord(rt, bone) {
    var rec = rt.chainBoneMap.get(bone);
    if (rec) return rec;
    rec = {
      bone: bone,
      baseQuat: bone.quaternion.clone(),
      prevQuat: bone.quaternion.clone(),
      hasPrev: false
    };
    rt.chainBoneMap.set(bone, rec);
    rt.chainBones.push(rec);
    return rec;
  }

  function createChain(rt, kind, bones) {
    var count = bones.length;
    var n = count - 1;
    var chain = {
      kind: kind,
      bones: bones,
      count: count,
      driven: [],
      pos: new Float32Array(count * 3),
      prev: new Float32Array(count * 3),
      rest: new Float32Array(count * 3),
      len: new Float32Array(n)
    };
    for (var i = 0; i < n; i++) {
      var bone = bones[i];
      var child = bones[i + 1];
      var ux = child.position.x, uy = child.position.y, uz = child.position.z;
      var l = Math.sqrt(ux * ux + uy * uy + uz * uz);
      if (l < 1e-6) { ux = 0; uy = 1; uz = 0; } else { ux /= l; uy /= l; uz /= l; }
      chain.driven.push({ bone: bone, rec: getBoneRecord(rt, bone), ux: ux, uy: uy, uz: uz });
    }
    return chain;
  }

  // ─────────────────────────── Capsule colliders ───────────────────────────

  function updateCapsuleData(rt) {
    var caps = rt.capsules;
    var cols = rt.colliders;
    if (!caps) return;
    for (var i = 0; i < cols.length; i++) {
      var c = cols[i];
      var ea = c.a.matrixWorld.elements;
      var eb = c.b.matrixWorld.elements;
      var ax = ea[12], ay = ea[13], az = ea[14];
      var bx = eb[12], by = eb[13], bz = eb[14];
      var abx = bx - ax, aby = by - ay, abz = bz - az;
      var abl = Math.sqrt(abx * abx + aby * aby + abz * abz);
      if (c.extendB > 0 && abl > 1e-6) {
        var f = c.extendB / abl;
        bx += abx * f; by += aby * f; bz += abz * f;
      }
      var base = i * CAP_STRIDE;
      var r = c.radius;
      caps[base] = ax; caps[base + 1] = ay; caps[base + 2] = az;
      caps[base + 3] = bx; caps[base + 4] = by; caps[base + 5] = bz;
      caps[base + 6] = r;
      caps[base + 7] = Math.min(ax, bx) - r;
      caps[base + 8] = Math.max(ax, bx) + r;
      caps[base + 9] = Math.min(ay, by) - r;
      caps[base + 10] = Math.max(ay, by) + r;
      caps[base + 11] = Math.min(az, bz) - r;
      caps[base + 12] = Math.max(az, bz) + r;
      caps[base + 13] = c.friction;
    }
    rt.colliderCount = cols.length;
  }

  // Push particle #o (index into pos) out of every capsule + floor.
  // `prev` is the start-of-step position buffer (optional). When `fric` > 0
  // the tangential part of the step displacement is damped so fabric glides
  // over the body instead of snapping (hair passes fric = 0 and slides freely).
  function collideChainPoint(rt, pos, o, prev, fric) {
    var px = pos[o], py = pos[o + 1], pz = pos[o + 2];
    var caps = rt.capsules;
    var nCaps = rt.colliderCount || 0;
    var margin = Math.max(0, num(config.chainCollisionMargin, 0.05));
    for (var c = 0; c < nCaps; c++) {
      var base = c * CAP_STRIDE;
      if (px < caps[base + 7] - margin || px > caps[base + 8] + margin ||
          py < caps[base + 9] - margin || py > caps[base + 10] + margin ||
          pz < caps[base + 11] - margin || pz > caps[base + 12] + margin) continue;
      var ax = caps[base], ay = caps[base + 1], az = caps[base + 2];
      var abx = caps[base + 3] - ax, aby = caps[base + 4] - ay, abz = caps[base + 5] - az;
      var apx = px - ax, apy = py - ay, apz = pz - az;
      var ab2 = abx * abx + aby * aby + abz * abz;
      var t = ab2 > 1e-10 ? (apx * abx + apy * aby + apz * abz) / ab2 : 0;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      var cx = ax + abx * t, cy = ay + aby * t, cz = az + abz * t;
      var dx = px - cx, dy = py - cy, dz = pz - cz;
      var r = caps[base + 6] + margin;
      var d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < r * r) {
        var nx, ny, nz;
        if (d2 > 1e-10) {
          var d = Math.sqrt(d2);
          var sc = r / d;
          nx = dx / d; ny = dy / d; nz = dz / d;
          px = cx + dx * sc; py = cy + dy * sc; pz = cz + dz * sc;
        } else {
          nx = 0; ny = 1; nz = 0;
          px = cx; py = cy + r; pz = cz;
        }
        if (fric > 0 && prev) {
          var cf = fric * caps[base + 13];
          var mdx = px - prev[o], mdy = py - prev[o + 1], mdz = pz - prev[o + 2];
          var dn = mdx * nx + mdy * ny + mdz * nz;
          px -= (mdx - nx * dn) * cf;
          py -= (mdy - ny * dn) * cf;
          pz -= (mdz - nz * dn) * cf;
        }
      }
    }
    var floorY = num(config.floorY, 0.03);
    if (py < floorY) {
      if (fric > 0 && prev) {
        px -= (px - prev[o]) * fric;
        pz -= (pz - prev[o + 2]) * fric;
      }
      py = floorY;
    }
    pos[o] = px; pos[o + 1] = py; pos[o + 2] = pz;
  }

  // ─────────────────────────── Chain simulation ───────────────────────────

  function measureChainRest(rt, chain) {
    var bones = chain.bones, rest = chain.rest, count = chain.count, len = chain.len;
    var i, e;
    for (i = 0; i < count; i++) {
      e = bones[i].matrixWorld.elements;
      rest[i * 3] = e[12]; rest[i * 3 + 1] = e[13]; rest[i * 3 + 2] = e[14];
    }
    for (i = 0; i < count - 1; i++) {
      var o = i * 3;
      var dx = rest[o + 3] - rest[o], dy = rest[o + 4] - rest[o + 1], dz = rest[o + 5] - rest[o + 2];
      len[i] = Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
  }

  function beginSubstepImpulse(rt) {
    var p = rt.pointer;
    rt.impPending = false;
    if (!p || !p.down) return;
    var ax = p.accX, ay = p.accY;
    p.accX = 0; p.accY = 0;
    if (p.mode === 'detach') return;
    if (Math.abs(ax) < 0.05 && Math.abs(ay) < 0.05) return;
    var scale = Math.max(0, num(config.pointerImpulse, 0));
    if (scale <= 0) return;
    var cam = rt.camera;
    var e = cam && cam.matrixWorld ? cam.matrixWorld.elements : null;
    if (!e) return;
    // Camera right = (e[0..2]), camera up = (e[4..6]). Dragging right pushes
    // along +right; dragging down pushes along -up (toward the floor).
    rt.impVX = (e[0] * ax - e[4] * ay) * scale;
    rt.impVY = (e[1] * ax - e[5] * ay) * scale;
    rt.impVZ = (e[2] * ax - e[6] * ay) * scale;
    rt.impPending = true;
  }

  function applyPointerImpulse(rt, chain, h) {
    var p = rt.pointer;
    var radius = Math.max(10, num(config.pointerRadiusPx, 150));
    var w = p.viewW || window.innerWidth || 1;
    var hgt = p.viewH || window.innerHeight || 1;
    var px = p.x, py = p.y;
    var pos = chain.pos;
    var tmp = rt.tmp.v1;
    var cam = rt.camera;
    var ivx = rt.impVX, ivy = rt.impVY, ivz = rt.impVZ;
    for (var i = 1; i < chain.count; i++) {
      var o = i * 3;
      tmp.set(pos[o], pos[o + 1], pos[o + 2]).project(cam);
      if (tmp.z < -1 || tmp.z > 1) continue;
      var sx = (tmp.x * 0.5 + 0.5) * w;
      var sy = (-tmp.y * 0.5 + 0.5) * hgt;
      var dx = sx - px, dy = sy - py;
      var dist = Math.sqrt(dx * dx + dy * dy);
      if (dist >= radius) continue;
      var fall = 1 - dist / radius;
      fall *= fall;
      var f = fall * h;
      pos[o] += ivx * f; pos[o + 1] += ivy * f; pos[o + 2] += ivz * f;
    }
  }

  // Multi-frequency, position-phased wind acceleration (deterministic; no
  // Math.random). Only called while windEnabled is true — when OFF the caller
  // branches around this entirely so no trig/noise work happens.
  function windAccelAt(rt, x, y, z, windScale, mass, out) {
    var st = Math.max(0, num(config.windStrength, 90));
    if (st <= 0 || windScale <= 0) { out[0] = 0; out[1] = 0; out[2] = 0; return; }
    var invMass = 1 / Math.max(0.05, mass);
    var t = rt.windTime * Math.max(0.01, num(config.windSpeed, 1.6));
    var sp = num(config.windSpatialScale, 0.22);
    var gd = clamp(num(config.windGust, 0.45), 0, 0.95);
    var gust = 1 - gd * (0.5 + 0.5 * Math.sin(t * 0.37 + 0.8 + x * sp * 0.15 + z * sp * 0.11));
    var s1 = Math.sin(t * 0.91 + x * sp + y * sp * 0.35 + z * sp * 0.7);
    var s2 = Math.sin(t * 1.73 - x * sp * 1.3 + y * sp * 0.5 + z * sp * 1.1 + 1.7);
    var s3 = Math.sin(t * 0.47 + x * sp * 0.6 - y * sp * 0.8 + z * sp * 1.6 + 3.1);
    var amp = st * gust * Math.max(0, windScale) * invMass;
    out[0] = amp * (0.10 + 0.55 * s1 + 0.25 * s2 + 0.10 * s3);
    out[1] = amp * 0.16 * Math.sin(t * 1.27 + x * sp * 0.9 + z * sp * 1.4 + 0.4);
    out[2] = amp * (0.35 * s2 + 0.30 * Math.sin(t * 1.09 + x * sp * 0.8 - y * sp * 0.7 + 2.2));
  }

  // Apply an active Mode A pull / Mode B strain constraint to a chain.
  function applyChainGrab(rt, chain, h) {
    var grab = rt.grab;
    if (!grab || !grab.active || !grab.targets || !grab.targets.length) return;
    var targets = grab.targets;
    var tgt = null;
    for (var t = 0; t < targets.length; t++) {
      if (targets[t].chain === chain) { tgt = targets[t]; break; }
    }
    if (!tgt || !tgt.weights) return;
    var dx = grab.targetX - grab.anchorX;
    var dy = grab.targetY - grab.anchorY;
    var dz = grab.targetZ - grab.anchorZ;
    var dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
    var maxStretch = Math.max(0, num(config.maxStretchDistance, 1.8));
    if (dl > maxStretch && dl > 1e-9) {
      var cs = maxStretch / dl;
      dx *= cs; dy *= cs; dz *= cs;
    }
    var scale = num(tgt.scale, 1);
    var blend = 1 - Math.exp(-Math.max(0, num(config.grabStiffness, 22)) * h);
    var rest = chain.rest, pos = chain.pos, prev = chain.prev;
    var w = tgt.weights, count = chain.count;
    for (var i = 1; i < count; i++) {
      var wt = w[i] * blend;
      if (wt <= 0.001) continue;
      var o = i * 3;
      var ox = pos[o], oy = pos[o + 1], oz = pos[o + 2];
      var desiredX = rest[o] + dx * scale * w[i];
      var desiredY = rest[o + 1] + dy * scale * w[i];
      var desiredZ = rest[o + 2] + dz * scale * w[i];
      var nx = ox + (desiredX - ox) * blend;
      var ny = oy + (desiredY - oy) * blend;
      var nz = oz + (desiredZ - oz) * blend;
      // Never stretch further than maxStretchDistance from the animated rest.
      var sx = nx - rest[o], sy = ny - rest[o + 1], sz = nz - rest[o + 2];
      var sl = Math.sqrt(sx * sx + sy * sy + sz * sz);
      if (sl > maxStretch && sl > 1e-9) {
        var ss = maxStretch / sl;
        nx = rest[o] + sx * ss; ny = rest[o + 1] + sy * ss; nz = rest[o + 2] + sz * ss;
      }
      pos[o] = nx; pos[o + 1] = ny; pos[o + 2] = nz;
      // Carry prev along so grabbing does not inject an explosive velocity.
      prev[o] += nx - ox; prev[o + 1] += ny - oy; prev[o + 2] += nz - oz;
    }
  }

  function stepChain(rt, chain, env, sBlend) {
    var h = env.h;
    var pos = chain.pos, prev = chain.prev, rest = chain.rest, len = chain.len;
    var n = chain.count - 1;
    var angBase = clamp(num(config.angularDamping, 0.955), 0, 1);
    var chainCfg = (config.chainKinds || {})[chain.kind] || {};
    var chainMass = Math.max(0.05, num(chainCfg.mass, 1));
    var chainWind = Math.max(0, num(chainCfg.windScale, 1));
    var dragC = env.dragC / chainMass;
    var windOn = env.windOn;
    var wv = rt.windVec;
    var h2 = h * h;

    // Anchor follows the animated root bone.
    pos[0] = rest[0]; pos[1] = rest[1]; pos[2] = rest[2];
    prev[0] = rest[0]; prev[1] = rest[1]; prev[2] = rest[2];

    var i, o;
    for (i = 1; i <= n; i++) {
      o = i * 3;
      var x = pos[o], y = pos[o + 1], z = pos[o + 2];
      var dx = (x - prev[o]) * env.dampBase;
      var dy = (y - prev[o + 1]) * env.dampBase;
      var dz = (z - prev[o + 2]) * env.dampBase;

      // Angular damping: damp the tangential (swing) part of the velocity
      // relative to the chain root, keeping the radial part.
      if (angBase < 0.9999) {
        var rx = x - rest[0], ry = y - rest[1], rz = z - rest[2];
        var r2 = rx * rx + ry * ry + rz * rz;
        if (r2 > 1e-8) {
          var radial = (dx * rx + dy * ry + dz * rz) / r2;
          var tangF = Math.pow(angBase, h * 60);
          var rdx = rx * radial, rdy = ry * radial, rdz = rz * radial;
          dx = rdx + (dx - rdx) * tangF;
          dy = rdy + (dy - rdy) * tangF;
          dz = rdz + (dz - rdz) * tangF;
        }
      }

      // Quadratic air drag on the per-step displacement.
      if (dragC > 0) {
        var dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
        var df = 1 / (1 + dragC * dl);
        dx *= df; dy *= df; dz *= df;
      }

      var wx = 0, wy = 0, wz = 0;
      if (windOn) {
        windAccelAt(rt, x, y, z, chainWind, chainMass, wv);
        wx = wv[0] * h2; wy = wv[1] * h2; wz = wv[2] * h2;
      }

      var nx = x + dx + env.gH2x + wx + (rest[o] - x) * sBlend;
      var ny = y + dy + env.gH2y + wy + (rest[o + 1] - y) * sBlend;
      var nz = z + dz + env.gH2z + wz + (rest[o + 2] - z) * sBlend;

      prev[o] = x; prev[o + 1] = y; prev[o + 2] = z;
      pos[o] = nx; pos[o + 1] = ny; pos[o + 2] = nz;
    }

    if (rt.impPending) applyPointerImpulse(rt, chain, h);
    if (rt.grab && rt.grab.active) applyChainGrab(rt, chain, h);

    // Iterative PBD-style resolution: alternate length constraints (rooted at
    // the animated anchor) with capsule + floor projection. Skirt chains use
    // tangential friction so fabric glides over the leg capsules instead of
    // snapping; hair chains have zero friction.
    var fric = Math.max(0, num(chainCfg.frictionScale, 0)) > 0
      ? clamp(num(config.clothFriction, 0.34) * num(chainCfg.frictionScale, 0), 0, 1) : 0;
    var maxStep = env.maxStep, floorY = env.floorY;
    var iters = clamp(Math.floor(num(config.solverIterations, 5)), 1, 8);
    for (var iter = 0; iter < iters; iter++) {
      var itFric = (iter === iters - 1) ? fric : 0;
      for (i = 1; i <= n; i++) {
        o = i * 3;
        var o0 = o - 3;
        var ax = pos[o] - pos[o0], ay = pos[o + 1] - pos[o0 + 1], az = pos[o + 2] - pos[o0 + 2];
        var L = len[i - 1];
        var d = Math.sqrt(ax * ax + ay * ay + az * az);
        if (d > 1e-6 && L > 1e-6) {
          var corr = (d - L) / d;
          pos[o] -= ax * corr; pos[o + 1] -= ay * corr; pos[o + 2] -= az * corr;
        }
        collideChainPoint(rt, pos, o, prev, itFric);
      }
    }

    // Speed clamp (anti-tunnelling) & NaN guard, then a final collider pass so
    // no clamped particle ends the step inside a leg/body capsule.
    for (i = 1; i <= n; i++) {
      o = i * 3;
      var vx = pos[o] - prev[o], vy = pos[o + 1] - prev[o + 1], vz = pos[o + 2] - prev[o + 2];
      var vl = Math.sqrt(vx * vx + vy * vy + vz * vz);
      if (vl > maxStep) {
        var sc = maxStep / vl;
        pos[o] = prev[o] + vx * sc; pos[o + 1] = prev[o + 1] + vy * sc; pos[o + 2] = prev[o + 2] + vz * sc;
      }
      if (!isFinite(pos[o]) || !isFinite(pos[o + 1]) || !isFinite(pos[o + 2])) {
        pos[o] = rest[o]; pos[o + 1] = rest[o + 1]; pos[o + 2] = rest[o + 2];
        prev[o] = rest[o]; prev[o + 1] = rest[o + 1]; prev[o + 2] = rest[o + 2];
      }
      collideChainPoint(rt, pos, o, prev, 0);
    }
  }

  // Convert particle positions into local bone rotations for the chain.
  function writeChainRotations(rt, chain) {
    var driven = chain.driven, pos = chain.pos;
    var bones = chain.bones;
    var qParent = rt.tmp.q1, qLocal = rt.tmp.q2, vDir = rt.tmp.v3, vU = rt.tmp.v2;
    var parent = bones[0].parent;
    if (!parent) return;
    parent.getWorldQuaternion(qParent);
    for (var i = 0; i < driven.length; i++) {
      var d = driven[i];
      var o = i * 3;
      var dx = pos[o + 3] - pos[o], dy = pos[o + 4] - pos[o + 1], dz = pos[o + 5] - pos[o + 2];
      var dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dl < 1e-6) {
        qParent.multiply(d.bone.quaternion);
        continue;
      }
      dx /= dl; dy /= dl; dz /= dl;
      // desired direction in parent-local space = conj(qParent) * worldDir
      qLocal.copy(qParent).invert();
      vDir.set(dx, dy, dz).applyQuaternion(qLocal);
      vU.set(d.ux, d.uy, d.uz);
      d.bone.quaternion.setFromUnitVectors(vU, vDir);
      qParent.multiply(d.bone.quaternion);
      // Refresh this bone's world matrix so child chains branching from it
      // read the updated parent world quaternion.
      try { d.bone.updateMatrixWorld(true); } catch (_) {}
    }
  }

  // ─────────────────────────── Cloth drop ghost ───────────────────────────

  // Clone material (shares textures, no new GPU texture memory), build a
  // world-space BufferGeometry and mount it into the scene. Returns null on
  // failure without leaking the cloned material / geometry.
  function mountGhostMesh(rt, srcMat, matName, pos, nrm, uv, indices) {
    var THREE = rt.THREE;
    var ghostMat = null;
    try { ghostMat = srcMat.clone(); } catch (_) { ghostMat = null; }
    if (!ghostMat) return null;
    ghostMat.visible = true;
    ghostMat.opacity = 1;
    ghostMat.transparent = true;
    ghostMat.depthWrite = false;
    if (!ghostMat.userData) ghostMat.userData = {};
    ghostMat.userData.outlineParameters = { visible: false };
    ghostMat.needsUpdate = true;

    var geometry = new THREE.BufferGeometry();
    var positionAttr = new THREE.BufferAttribute(pos, 3);
    geometry.setAttribute('position', positionAttr);
    geometry.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    try { geometry.computeBoundingSphere(); } catch (_) {}

    var ghostMesh = new THREE.Mesh(geometry, ghostMat);
    ghostMesh.name = '__spx_cloth_drop_' + matName;
    ghostMesh.frustumCulled = false;
    ghostMesh.matrixAutoUpdate = false;
    ghostMesh.updateMatrix();
    ghostMesh.renderOrder = 5;
    try { rt.scene.add(ghostMesh); } catch (_) {
      try { geometry.dispose(); } catch (_) {}
      try { ghostMat.dispose(); } catch (_) {}
      return null;
    }
    return { mesh: ghostMesh, geometry: geometry, material: ghostMat, positionAttr: positionAttr };
  }

  function buildGhost(rt, model, matName, cls) {
    var THREE = rt.THREE;
    var mesh = rt.mesh;
    var mats = getMaterials(model);
    var matIndex = -1;
    for (var mi = 0; mi < mats.length; mi++) {
      if (mats[mi] && mats[mi].name === matName) { matIndex = mi; break; }
    }
    if (matIndex < 0) return null;
    var srcMat = mats[matIndex];
    var geom = mesh.geometry;
    if (!geom || !geom.attributes || !geom.attributes.position) return null;
    var groups = geom.groups || [];
    var triGroups = [];
    var triCount = 0;
    for (var gi = 0; gi < groups.length; gi++) {
      var g = groups[gi];
      if (!g || g.materialIndex !== matIndex || g.count < 3) continue;
      var tris = Math.floor(g.count / 3);
      if (tris <= 0) continue;
      triGroups.push({ start: g.start, count: tris * 3 });
      triCount += tris;
    }
    if (!triGroups.length) return null;
    var maxTris = Math.max(100, num(config.maxDropTriangles, 32000));
    if (triCount > maxTris) return null;

    var indexAttr = geom.index;
    var indexArr = indexAttr ? indexAttr.array : null;
    var posAttr = geom.attributes.position;
    var uvAttr = geom.attributes.uv || null;
    var nrmAttr = geom.attributes.normal || null;
    var totalVerts = posAttr.count;
    if (!indexArr && triCount * 3 > totalVerts * 6) { /* implicit index still fine */ }

    var tmpV = rt.tmp.v2;
    var tmpN = rt.tmp.v3;
    var normalMat = rt.tmp.m3.getNormalMatrix(mesh.matrixWorld);
    var meshMatrix = mesh.matrixWorld;

    var srcToGhost = new Map();
    var ghostToSrc = [];
    var posList = [];
    var uvList = [];
    var nrmList = [];
    var indices = new Uint32Array(triCount * 3);
    var outI = 0;
    var N = 0;

    for (var tg = 0; tg < triGroups.length; tg++) {
      var grp = triGroups[tg];
      for (var ii = grp.start; ii < grp.start + grp.count; ii += 3) {
        for (var k = 0; k < 3; k++) {
          var raw = indexArr ? indexArr[ii + k] : (ii + k);
          var src = raw | 0;
          if (src < 0 || src >= totalVerts) { src = 0; }
          var out = srcToGhost.get(src);
          if (out === undefined) {
            out = N++;
            srcToGhost.set(src, out);
            ghostToSrc.push(src);
            mesh.getVertexPosition(src, tmpV);
            tmpV.applyMatrix4(meshMatrix);
            posList.push(tmpV.x, tmpV.y, tmpV.z);
            if (uvAttr) uvList.push(uvAttr.getX(src), uvAttr.getY(src));
            else uvList.push(0, 0);
            if (nrmAttr) {
              tmpN.fromBufferAttribute(nrmAttr, src).applyMatrix3(normalMat);
              var nl = tmpN.length();
              if (nl > 1e-8) tmpN.multiplyScalar(1 / nl); else tmpN.set(0, 1, 0);
              nrmList.push(tmpN.x, tmpN.y, tmpN.z);
            } else nrmList.push(0, 1, 0);
          }
          indices[outI++] = out;
        }
      }
    }
    if (N < 3 || outI < 3) return null;

    var pos = new Float32Array(posList);
    var nrm = new Float32Array(nrmList);
    var uv = new Float32Array(uvList);
    if (outI !== indices.length) indices = indices.subarray(0, outI);
    var srcIndex = new Uint32Array(ghostToSrc);
    var triN = outI / 3;

    var profile = (cls && cls.profile) || {};
    var kind = profile.kind === 'rigid' ? 'rigid' : 'cloth';
    var slot = cls && cls.slot ? cls.slot : 'accessory';
    var anchors = profile.anchors || (kind === 'rigid' ? 'socket' : 'shoulders');
    var soft = (config.softClothProfiles || {})[slot] || {};
    var matPhys = resolveMaterialPhysics(cls, matName) || { mass: 1, dragScale: 1, windScale: 1, pointerScale: 1 };

    // ── Rigid equipment: socket-detached rigid body (no cloth buffers) ──
    if (kind === 'rigid') {
      var lx = 0, ly = 0, lz = 0;
      for (var ri = 0; ri < N; ri++) {
        lx += pos[ri * 3]; ly += pos[ri * 3 + 1]; lz += pos[ri * 3 + 2];
      }
      lx /= N; ly /= N; lz /= N;
      var localPos = new Float32Array(N * 3);
      for (ri = 0; ri < N; ri++) {
        localPos[ri * 3] = pos[ri * 3] - lx;
        localPos[ri * 3 + 1] = pos[ri * 3 + 1] - ly;
        localPos[ri * 3 + 2] = pos[ri * 3 + 2] - lz;
      }
      var mountedR = mountGhostMesh(rt, srcMat, matName, pos, nrm, uv, indices);
      if (!mountedR) return null;
      // Deterministic detach tumble so each accessory falls differently but
      // reproducibly (no Math.random -> stable tests / replays).
      var hsh = 0;
      for (ri = 0; ri < matName.length; ri++) hsh = (hsh * 31 + matName.charCodeAt(ri)) >>> 0;
      var angA = ((hsh % 997) / 997) * Math.PI * 2;
      var angB = (((hsh >>> 10) % 991) / 991) * Math.PI * 2;
      var rax = Math.cos(angA) * Math.sin(angB), ray = Math.cos(angB) * 0.6, raz = Math.sin(angA) * Math.sin(angB);
      var ral = Math.sqrt(rax * rax + ray * ray + raz * raz) || 1;
      var spin = Math.max(0, num(profile.angularInertia, num(config.rigidAngularInertia, 1.6)));
      var kick = Math.max(0, num(config.rigidSideKick, 0.45));
      return {
        matName: matName, matIndex: matIndex, slot: slot, code: cls && cls.code,
        kind: 'rigid', anchors: anchors,
        mass: matPhys.mass, dragScale: matPhys.dragScale, windScale: matPhys.windScale, pointerScale: matPhys.pointerScale,
        mesh: mountedR.mesh, geometry: mountedR.geometry, material: mountedR.material,
        positionAttr: mountedR.positionAttr,
        indexArray: indices, normalArray: nrm, uvArray: uv,
        particleCount: N, triangleCount: triN,
        pos: pos, prev: new Float32Array(pos), restPos: null,
        srcIndex: srcIndex,
        edges: null, edgeCount: 0, restLen: null,
        bendA: null, bendB: null, bendRest: null, bendCount: 0,
        pinVerts: null, pinTargets: null, pinNorm: null, pinWeights: null, pinCount: 0,
        pinsActive: false,
        localPos: localPos, center: [lx, ly, lz],
        qx: 0, qy: 0, qz: 0, qw: 1,
        wx: (rax / ral) * spin, wy: (ray / ral) * spin, wz: (raz / ral) * spin,
        velX: Math.cos(angA) * kick, velY: 0, velZ: Math.sin(angA) * kick * 0.6,
        mode: 'drop', age: 0, alpha: 1, screenY: 1, fadeBelow: 0,
        startPos: null, startAlpha: 1
      };
    }

    // ── Soft cloth: edges + bend constraints + anchor pins ──
    // Distance (stretch) edges from garment triangles, deduplicated; opposite
    // vertices of triangles sharing an edge form bend (second-neighbour)
    // constraints whose resistance is scaled by (1 - bendCompliance).
    var edgeSet = new Set();
    var edgeList = [];
    var edgeOpp = new Map();
    var bendList = [];
    var linkTriEdge = function (u, v, opp) {
      if (u === v) return;
      var lo = u < v ? u : v;
      var hi = u < v ? v : u;
      var key = lo * N + hi;
      if (!edgeSet.has(key)) {
        edgeSet.add(key);
        edgeList.push(u, v);
      }
      if (edgeOpp.has(key)) {
        var po = edgeOpp.get(key);
        if (po !== opp) {
          var pa = po * 3, pb = opp * 3;
          var bx = pos[pb] - pos[pa], by = pos[pb + 1] - pos[pa + 1], bz = pos[pb + 2] - pos[pa + 2];
          var bl = Math.sqrt(bx * bx + by * by + bz * bz);
          if (bl > 1e-4) bendList.push(po, opp, bl);
        }
      } else {
        edgeOpp.set(key, opp);
      }
    };
    for (var t = 0; t < triN; t++) {
      var a = indices[t * 3], b = indices[t * 3 + 1], c = indices[t * 3 + 2];
      linkTriEdge(a, b, c);
      linkTriEdge(b, c, a);
      linkTriEdge(c, a, b);
    }
    edgeOpp.clear();
    edgeOpp = null;
    var E = edgeList.length / 2;
    if (E < 1) return null;
    var edges = new Uint32Array(edgeList);
    var restLen = new Float32Array(E);
    for (var e = 0; e < E; e++) {
      var ea = edges[e * 2] * 3, eb = edges[e * 2 + 1] * 3;
      var ex = pos[eb] - pos[ea], ey = pos[eb + 1] - pos[ea + 1], ez = pos[eb + 2] - pos[ea + 2];
      restLen[e] = Math.sqrt(ex * ex + ey * ey + ez * ez);
    }
    var B = bendList.length / 3;
    var bendA = null, bendB = null, bendRest = null;
    if (B > 0) {
      bendA = new Uint32Array(B);
      bendB = new Uint32Array(B);
      bendRest = new Float32Array(B);
      for (var bq = 0; bq < B; bq++) {
        bendA[bq] = bendList[bq * 3];
        bendB[bq] = bendList[bq * 3 + 1];
        bendRest[bq] = bendList[bq * 3 + 2];
      }
    }

    // Anchor pins: per-slot band at the top of the garment in world Y
    // (shoulders/collar for tops & capes, waistband for skirts/pants/underwear,
    // cuff for gloves/socks). Collar / upper pins release earlier via stagger.
    var minY = Infinity, maxY = -Infinity;
    for (var vi = 0; vi < N; vi++) {
      var y = pos[vi * 3 + 1];
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    var height = Math.max(0.001, maxY - minY);
    var pinTop = clamp(num(soft.pinTopFraction, num(config.pinTopFraction, 0.72)), 0, 0.98);
    var band = height * (1 - pinTop);
    var bandMin = Math.max(0.05, num(soft.pinBandMin, num(config.pinBandMin, 0.9)));
    var bandMax = Math.max(bandMin + 0.05, num(soft.pinBandMax, num(config.pinBandMax, 2.4)));
    band = clamp(band, bandMin, bandMax);
    var pinThreshold = maxY - band;
    var pinList = [];
    for (vi = 0; vi < N; vi++) if (pos[vi * 3 + 1] >= pinThreshold) pinList.push(vi);
    if (!pinList.length) {
      pinThreshold = maxY - Math.max(0.25, height * 0.15);
      for (vi = 0; vi < N; vi++) if (pos[vi * 3 + 1] >= pinThreshold) pinList.push(vi);
    }
    if (!pinList.length) pinList.push(0);
    var P = pinList.length;
    var pinVerts = new Uint32Array(pinList);
    var pinTargets = new Float32Array(P * 3);
    var pinNorm = new Float32Array(P);
    var pinWeights = new Float32Array(P);
    var pinSpan = Math.max(0.0001, maxY - pinThreshold);
    for (var p = 0; p < P; p++) {
      var pv = pinVerts[p] * 3;
      pinTargets[p * 3] = pos[pv];
      pinTargets[p * 3 + 1] = pos[pv + 1];
      pinTargets[p * 3 + 2] = pos[pv + 2];
      pinNorm[p] = clamp((pos[pv + 1] - pinThreshold) / pinSpan, 0, 1);
      pinWeights[p] = 1;
    }

    var mounted = mountGhostMesh(rt, srcMat, matName, pos, nrm, uv, indices);
    if (!mounted) return null;

    return {
      matName: matName,
      matIndex: matIndex,
      slot: slot,
      code: cls && cls.code,
      kind: 'cloth',
      anchors: anchors,
      mesh: mounted.mesh,
      geometry: mounted.geometry,
      material: mounted.material,
      positionAttr: mounted.positionAttr,
      indexArray: indices,
      normalArray: nrm,
      uvArray: uv,
      particleCount: N,
      triangleCount: triN,
      pos: pos,
      prev: new Float32Array(pos),
      restPos: new Float32Array(pos),
      srcIndex: srcIndex,
      edges: edges,
      edgeCount: E,
      restLen: restLen,
      bendA: bendA,
      bendB: bendB,
      bendRest: bendRest,
      bendCount: B,
      pinVerts: pinVerts,
      pinTargets: pinTargets,
      pinNorm: pinNorm,
      pinWeights: pinWeights,
      pinCount: P,
      pinsActive: true,
      // Per-slot soft-fabric material profile (mass/drag merged with massByMaterial)
      mass: matPhys.mass,
      windScale: matPhys.windScale,
      pointerScale: matPhys.pointerScale,
      solverIterations: clamp(Math.floor(num(config.solverIterations, 5)), 1, 8),
      edgeStiffness: clamp(num(soft.clothStiffness, num(config.clothStiffness, 0.86)), 0, 1),
      bendCompliance: clamp(num(soft.bendCompliance, num(config.bendCompliance, 0.85)), 0, 1),
      dragScale: Math.max(0, matPhys.dragScale),
      frictionScale: Math.max(0, num(soft.frictionScale, 1)),
      releaseScale: Math.max(0.05, num(soft.releaseDurationScale, 1)),
      staggerScale: Math.max(0, num(soft.pinStaggerScale, 1)),
      mode: 'drop',       // 'drop' -> 'requip'
      age: 0,
      alpha: 1,
      screenY: 1,
      fadeBelow: 0,       // time spent below fadeOutStartY (guarantees fade completion)
      startPos: null,     // lazily allocated only if re-equip interrupts a drop
      startAlpha: 1
    };
  }

  // Free every anchor pin immediately and give the freshly-built ghost a kick
  // along the pull direction (Alt + left drag detach hand-off).
  function applyDetachKick(ghost, pd) {
    var dirX = num(pd.dirX, 0), dirY = num(pd.dirY, -1), dirZ = num(pd.dirZ, 0);
    var dl = Math.sqrt(dirX * dirX + dirY * dirY + dirZ * dirZ);
    if (dl < 1e-6) { dirX = 0; dirY = -1; dirZ = 0; dl = 1; }
    dirX /= dl; dirY /= dl; dirZ /= dl;
    var inertia = Math.max(0, num(pd.inertia, num(config.detachInertia, 6.5)));
    var h = Math.max(1 / 240, num(config.timeStep, 1 / 60));
    if (ghost.kind === 'rigid') {
      ghost.velX += dirX * inertia;
      ghost.velY += dirY * inertia;
      ghost.velZ += dirZ * inertia;
    } else {
      if (ghost.pinWeights) ghost.pinWeights.fill(0);
      ghost.pinsActive = false;
      var pos = ghost.pos, prev = ghost.prev, N = ghost.particleCount;
      var kx = dirX * inertia * h, ky = dirY * inertia * h, kz = dirZ * inertia * h;
      for (var i = 0; i < N; i++) {
        var o = i * 3;
        prev[o] = pos[o] - kx;
        prev[o + 1] = pos[o + 1] - ky;
        prev[o + 2] = pos[o + 2] - kz;
      }
    }
    ghost.detachedByPull = true;
    ghost.detachAge = 0;
  }

  function consumePendingDetach(rt, ghost) {
    var pd = rt && rt.pendingDetach;
    if (!pd || !ghost || pd.matName !== ghost.matName) return;
    rt.pendingDetach = null;
    applyDetachKick(ghost, pd);
  }

  function startDrop(rt, matName) {
    if (!rt) return false;
    if (rt.drops[matName]) disposeGhost(rt, matName);
    var cls = classifyMaterial(matName);
    if (!cls) return false; // body / hair / helper material: never dropped
    var maxDrops = Math.max(1, Math.floor(num(config.maxConcurrentDrops, 8)));
    var guard = 0;
    while (rt.dropNames.length >= maxDrops && guard++ < 32) {
      var oldest = rt.dropNames[0];
      disposeGhost(rt, oldest);
      if (rt.dropNames[0] === oldest && rt.drops[oldest]) break;
    }
    // Extraction reads current skinned bone matrices — make sure they are fresh.
    try { rt.mesh.updateMatrixWorld(true); } catch (_) {}
    var ghost = buildGhost(rt, rt.model, matName, cls);
    if (!ghost) {
      if (rt.pendingDetach && rt.pendingDetach.matName === matName) rt.pendingDetach = null;
      return false;
    }
    rt.drops[matName] = ghost;
    rt.dropNames.push(matName);
    consumePendingDetach(rt, ghost);
    return true;
  }

  function abortDropForReequip(rt, matName) {
    var g = rt && rt.drops ? rt.drops[matName] : null;
    if (!g || g.mode !== 'drop') return;
    if (!g.startPos) g.startPos = new Float32Array(g.pos);
    else g.startPos.set(g.pos);
    // Rigid ghosts allocate restPos lazily (the requip loop refills it from
    // the live skinned garment each frame).
    if (!g.restPos) g.restPos = new Float32Array(g.pos.length);
    g.startAlpha = clamp(g.alpha, 0, 1);
    g.mode = 'requip';
    g.age = 0;
    g.pinsActive = false; // pins conceptually restored: snap toward rest pose
  }

  function updatePinTargets(rt, ghost, mesh) {
    var t = ghost.age;
    var dur = Math.max(0.0001, num(config.pinReleaseDuration, 1.15) * num(ghost.releaseScale, 1));
    var stagger = clamp(num(config.pinStagger, 0.45) * num(ghost.staggerScale, 1), 0, 0.9);
    var pins = ghost.pinVerts, P = ghost.pinCount, w = ghost.pinWeights;
    var targets = ghost.pinTargets, norm = ghost.pinNorm;
    var srcIndex = ghost.srcIndex;
    var tmpV = rt.tmp.v2;
    var mm = mesh.matrixWorld;
    var any = false;
    for (var p = 0; p < P; p++) {
      var delay = dur * stagger * (1 - norm[p]);
      var span = Math.max(0.0001, dur - delay);
      var u = (t - delay) / span;
      var wp;
      if (u <= 0) wp = 1;
      else if (u >= 1) wp = 0;
      else wp = 1 - smoothstep(u);
      w[p] = wp;
      if (wp > 0.001) {
        any = true;
        var src = srcIndex[pins[p]];
        mesh.getVertexPosition(src, tmpV);
        tmpV.applyMatrix4(mm);
        targets[p * 3] = tmpV.x;
        targets[p * 3 + 1] = tmpV.y;
        targets[p * 3 + 2] = tmpV.z;
      }
    }
    ghost.pinsActive = any;
  }

  function applyPins(ghost) {
    var pins = ghost.pinVerts, w = ghost.pinWeights, targets = ghost.pinTargets, pos = ghost.pos;
    var P = ghost.pinCount;
    for (var p = 0; p < P; p++) {
      var wp = w[p];
      if (wp <= 0.001) continue;
      var o = pins[p] * 3;
      pos[o] += (targets[p * 3] - pos[o]) * wp;
      pos[o + 1] += (targets[p * 3 + 1] - pos[o + 1]) * wp;
      pos[o + 2] += (targets[p * 3 + 2] - pos[o + 2]) * wp;
    }
  }

  function applyGhostGrabPull(rt, ghost, env) {
    var grab = rt.grab;
    if (!grab || !grab.active || !grab.ghostTarget) return;
    var gt = grab.ghostTarget;
    if (gt.ghost !== ghost || !gt.start || !gt.weights) return;
    var pos = ghost.pos, start = gt.start, w = gt.weights, N = ghost.particleCount;
    var dx = grab.targetX - grab.anchorX;
    var dy = grab.targetY - grab.anchorY;
    var dz = grab.targetZ - grab.anchorZ;
    var dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
    var maxStretch = Math.max(0, num(config.maxStretchDistance, 1.8));
    if (dl > maxStretch && dl > 1e-9) {
      var cs = maxStretch / dl;
      dx *= cs; dy *= cs; dz *= cs;
    }
    var blend = 1 - Math.exp(-Math.max(0, num(config.grabStiffness, 22)) * env.h);
    for (var i = 0; i < N; i++) {
      var wt = w[i];
      if (wt <= 0.001) continue;
      var o = i * 3;
      var desiredX = start[o] + dx * wt;
      var desiredY = start[o + 1] + dy * wt;
      var desiredZ = start[o + 2] + dz * wt;
      var nx = pos[o] + (desiredX - pos[o]) * blend;
      var ny = pos[o + 1] + (desiredY - pos[o + 1]) * blend;
      var nz = pos[o + 2] + (desiredZ - pos[o + 2]) * blend;
      var sx = nx - start[o], sy = ny - start[o + 1], sz = nz - start[o + 2];
      var sl = Math.sqrt(sx * sx + sy * sy + sz * sz);
      if (sl > maxStretch && sl > 1e-9) {
        var ss = maxStretch / sl;
        nx = start[o] + sx * ss; ny = start[o + 1] + sy * ss; nz = start[o + 2] + sz * ss;
      }
      pos[o] = nx; pos[o + 1] = ny; pos[o + 2] = nz;
    }
  }

  function clampGhostGrabStretch(rt, ghost) {
    var grab = rt.grab;
    if (!grab || !grab.active || !grab.ghostTarget) return;
    var gt = grab.ghostTarget;
    if (gt.ghost !== ghost || !gt.start || !gt.weights) return;
    var pos = ghost.pos, start = gt.start, w = gt.weights, N = ghost.particleCount;
    var maxStretch = Math.max(0, num(config.maxStretchDistance, 1.8));
    for (var i = 0; i < N; i++) {
      if (w[i] <= 0.001) continue;
      var o = i * 3;
      var sx = pos[o] - start[o], sy = pos[o + 1] - start[o + 1], sz = pos[o + 2] - start[o + 2];
      var sl = Math.sqrt(sx * sx + sy * sy + sz * sz);
      if (sl > maxStretch && sl > 1e-9) {
        var ss = maxStretch / sl;
        pos[o] = start[o] + sx * ss; pos[o + 1] = start[o + 1] + sy * ss; pos[o + 2] = start[o + 2] + sz * ss;
      }
    }
  }

  function stepCloth(rt, ghost, env) {
    var h = env.h;
    var N = ghost.particleCount;
    var pos = ghost.pos, prev = ghost.prev;
    var gmass = Math.max(0.05, num(ghost.mass, 1));
    var dragC = Math.max(0, env.dragC * num(ghost.dragScale, 1) / gmass);
    var windOn = env.windOn;
    var wv = rt.windVec;
    var h2 = h * h;
    var i, o;
    for (i = 0; i < N; i++) {
      o = i * 3;
      var x = pos[o], y = pos[o + 1], z = pos[o + 2];
      var dx = (x - prev[o]) * env.dampBase;
      var dy = (y - prev[o + 1]) * env.dampBase;
      var dz = (z - prev[o + 2]) * env.dampBase;
      if (dragC > 0) {
        var dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
        var df = 1 / (1 + dragC * dl);
        dx *= df; dy *= df; dz *= df;
      }
      var wx = 0, wy = 0, wz = 0;
      if (windOn) {
        windAccelAt(rt, x, y, z, num(ghost.windScale, 1), gmass, wv);
        wx = wv[0] * h2; wy = wv[1] * h2; wz = wv[2] * h2;
      }
      var nx = x + dx + env.dropGH2x + wx;
      var ny = y + dy + env.dropGH2y + wy;
      var nz = z + dz + env.dropGH2z + wz;
      prev[o] = x; prev[o + 1] = y; prev[o + 2] = z;
      pos[o] = nx; pos[o + 1] = ny; pos[o + 2] = nz;
    }

    if (rt.grab && rt.grab.active) applyGhostGrabPull(rt, ghost, env);

    var edges = ghost.edges, E = ghost.edgeCount, restLen = ghost.restLen;
    var bendA = ghost.bendA, bendB = ghost.bendB, bendRest = ghost.bendRest, B = ghost.bendCount || 0;
    var iters = clamp(Math.floor(num(ghost.solverIterations, num(config.solverIterations, 5))), 1, 8);
    var halfStiff = clamp(num(ghost.edgeStiffness, num(config.clothStiffness, 0.86)), 0, 1) * 0.5;
    var bendCompliance = clamp(num(ghost.bendCompliance, num(config.bendCompliance, 0.85)), 0, 1);
    // Soft fabric: bend constraints are intentionally compliant (low bending
    // stiffness), scaled by (1 - bendCompliance).
    var bendHalf = (1 - bendCompliance) * 0.25;
    var pinsActive = ghost.pinsActive;

    var caps = rt.capsules;
    var nCaps = rt.colliderCount || 0;
    var margin = Math.max(0, num(config.collisionMargin, 0.06));
    var fric = clamp(num(config.clothFriction, 0.34) * num(ghost.frictionScale, 1), 0, 1);
    var fricIter = fric / iters; // cumulative tangential grip over all iterations
    var floorY = num(config.floorY, 0.03);
    var maxStep = Math.max(0.5, num(config.maxParticleSpeed, 60)) * h;

    for (var it = 0; it < iters; it++) {
      // (a) stretch (edge distance) constraints
      for (var e = 0; e < E; e++) {
        var ia = edges[e * 2] * 3, ib = edges[e * 2 + 1] * 3;
        var ax = pos[ia], ay = pos[ia + 1], az = pos[ia + 2];
        var bx = pos[ib], by = pos[ib + 1], bz = pos[ib + 2];
        var ex = bx - ax, ey = by - ay, ez = bz - az;
        var d = Math.sqrt(ex * ex + ey * ey + ez * ez);
        if (d < 1e-7) continue;
        var corr = ((d - restLen[e]) / d) * halfStiff;
        ex *= corr; ey *= corr; ez *= corr;
        pos[ia] += ex; pos[ia + 1] += ey; pos[ia + 2] += ez;
        pos[ib] -= ex; pos[ib + 1] -= ey; pos[ib + 2] -= ez;
      }
      // (b) bend constraints: opposite vertices of triangles sharing an edge
      if (B > 0 && bendHalf > 0) {
        for (var bi = 0; bi < B; bi++) {
          var ba = bendA[bi] * 3, bb = bendB[bi] * 3;
          var bax = pos[ba], bay = pos[ba + 1], baz = pos[ba + 2];
          var bbx = pos[bb], bby = pos[bb + 1], bbz = pos[bb + 2];
          var bex = bbx - bax, bey = bby - bay, bez = bbz - baz;
          var bd = Math.sqrt(bex * bex + bey * bey + bez * bez);
          if (bd < 1e-7) continue;
          var bcorr = ((bd - bendRest[bi]) / bd) * bendHalf;
          bex *= bcorr; bey *= bcorr; bez *= bcorr;
          pos[ba] += bex; pos[ba + 1] += bey; pos[ba + 2] += bez;
          pos[bb] -= bex; pos[bb + 1] -= bey; pos[bb + 2] -= bez;
        }
      }
      // (c) anchor pins (released progressively over pinReleaseDuration)
      if (pinsActive) applyPins(ghost);

      // (d) body capsules (pelvis, thighs, knees, shins, torso, arms) + floor:
      //     push outward along the collider normal with collisionMargin plus
      //     subtle tangential sliding friction, then clamp velocity so fast
      //     legs cannot tunnel through the fabric.
      for (i = 0; i < N; i++) {
        o = i * 3;
        var px = pos[o], py = pos[o + 1], pz = pos[o + 2];
        for (var c = 0; c < nCaps; c++) {
          var base = c * CAP_STRIDE;
          if (px < caps[base + 7] - margin || px > caps[base + 8] + margin ||
              py < caps[base + 9] - margin || py > caps[base + 10] + margin ||
              pz < caps[base + 11] - margin || pz > caps[base + 12] + margin) continue;
          var cax = caps[base], cay = caps[base + 1], caz = caps[base + 2];
          var abx = caps[base + 3] - cax, aby = caps[base + 4] - cay, abz = caps[base + 5] - caz;
          var apx = px - cax, apy = py - cay, apz = pz - caz;
          var ab2 = abx * abx + aby * aby + abz * abz;
          var t = ab2 > 1e-10 ? (apx * abx + apy * aby + apz * abz) / ab2 : 0;
          if (t < 0) t = 0; else if (t > 1) t = 1;
          var cx = cax + abx * t, cy = cay + aby * t, cz = caz + abz * t;
          var dxc = px - cx, dyc = py - cy, dzc = pz - cz;
          var r = caps[base + 6] + margin;
          var d2 = dxc * dxc + dyc * dyc + dzc * dzc;
          if (d2 < r * r) {
            var nx, ny, nz;
            if (d2 > 1e-10) {
              var dd = Math.sqrt(d2);
              var sc = r / dd;
              nx = dxc / dd; ny = dyc / dd; nz = dzc / dd;
              px = cx + dxc * sc; py = cy + dyc * sc; pz = cz + dzc * sc;
            } else {
              nx = 0; ny = 1; nz = 0;
              px = cx; py = cy + r; pz = cz;
            }
            if (fricIter > 0) {
              var cf = fricIter * caps[base + 13];
              var mdx = px - prev[o], mdy = py - prev[o + 1], mdz = pz - prev[o + 2];
              var dn = mdx * nx + mdy * ny + mdz * nz;
              px -= (mdx - nx * dn) * cf;
              py -= (mdy - ny * dn) * cf;
              pz -= (mdz - nz * dn) * cf;
            }
          }
        }
        if (py < floorY) {
          if (fricIter > 0) {
            px -= (px - prev[o]) * fricIter;
            pz -= (pz - prev[o + 2]) * fricIter;
          }
          py = floorY;
        }
        // Speed clamp (anti-tunnelling) & NaN guard.
        var vx = px - prev[o], vy = py - prev[o + 1], vz = pz - prev[o + 2];
        var vl = Math.sqrt(vx * vx + vy * vy + vz * vz);
        if (vl > maxStep) {
          var vs = maxStep / vl;
          px = prev[o] + vx * vs; py = prev[o + 1] + vy * vs; pz = prev[o + 2] + vz * vs;
        }
        if (!isFinite(px) || !isFinite(py) || !isFinite(pz)) {
          px = ghost.restPos[o]; py = ghost.restPos[o + 1]; pz = ghost.restPos[o + 2];
          prev[o] = px; prev[o + 1] = py; prev[o + 2] = pz;
        }
        pos[o] = px; pos[o + 1] = py; pos[o + 2] = pz;
      }
    }
    if (pinsActive) applyPins(ghost);
    if (rt.grab && rt.grab.active) clampGhostGrabStretch(rt, ghost);
    // Final floor clamp so pinned fabric never rests below the ground.
    for (i = 0; i < N; i++) {
      o = i * 3;
      if (pos[o + 1] < floorY) {
        pos[o + 1] = floorY;
        prev[o + 1] = floorY;
      }
    }
  }

  // Rotate a local vector by quaternion (qx,qy,qz,qw) -> out[o..o+2].
  function rotateVecByQuat(qx, qy, qz, qw, x, y, z, out, o) {
    var tx = 2 * (qy * z - qz * y);
    var ty = 2 * (qz * x - qx * z);
    var tz = 2 * (qx * y - qy * x);
    out[o] = x + qw * tx + (qy * tz - qz * ty);
    out[o + 1] = y + qw * ty + (qz * tx - qx * tz);
    out[o + 2] = z + qw * tz + (qx * ty - qy * tx);
  }

  function stepRigid(rt, g, env) {
    var h = env.h;
    var N = g.particleCount;
    var local = g.localPos, pos = g.pos, c = g.center;
    var rmass = Math.max(0.05, num(g.mass, 1));
    var rd = Math.pow(clamp(num(config.rigidDamping, 0.992), 0.01, 1), h * 60);
    var rad = Math.pow(clamp(num(config.rigidAngularDamping, 0.985), 0.01, 1), h * 60);
    // Linear: world gravity vector (or 0x-drift bias) + damping + air drag.
    g.velX = g.velX * rd + env.dropGx * h;
    g.velY = g.velY * rd + env.dropGy * h;
    g.velZ = g.velZ * rd + env.dropGz * h;
    if (env.windOn) {
      windAccelAt(rt, c[0], c[1], c[2], num(g.windScale, 0.18), rmass, rt.windVec);
      g.velX += rt.windVec[0] * h;
      g.velY += rt.windVec[1] * h;
      g.velZ += rt.windVec[2] * h;
    }
    var dragC = Math.max(0, env.dragC) * 0.5 * num(g.dragScale, 1) / rmass;
    if (dragC > 0) {
      var vlen = Math.sqrt(g.velX * g.velX + g.velY * g.velY + g.velZ * g.velZ);
      var df = 1 / (1 + dragC * vlen * h);
      g.velX *= df; g.velY *= df; g.velZ *= df;
    }
    var maxV = Math.max(0.5, num(config.maxParticleSpeed, 60));
    var vl = Math.sqrt(g.velX * g.velX + g.velY * g.velY + g.velZ * g.velZ);
    if (vl > maxV) { var vs = maxV / vl; g.velX *= vs; g.velY *= vs; g.velZ *= vs; }
    c[0] += g.velX * h; c[1] += g.velY * h; c[2] += g.velZ * h;

    // Angular: slight deterministic inertia, damped tumble.
    g.wx *= rad; g.wy *= rad; g.wz *= rad;
    var hw = 0.5 * h;
    var qx = g.qx, qy = g.qy, qz = g.qz, qw = g.qw;
    var dqx = hw * (qw * g.wx + g.wy * qz - g.wz * qy);
    var dqy = hw * (qw * g.wy + g.wz * qx - g.wx * qz);
    var dqz = hw * (qw * g.wz + g.wx * qy - g.wy * qx);
    var dqw = hw * (-g.wx * qx - g.wy * qy - g.wz * qz);
    qx += dqx; qy += dqy; qz += dqz; qw += dqw;
    var ql = Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw);
    if (ql < 1e-8 || !isFinite(ql)) { qx = 0; qy = 0; qz = 0; qw = 1; }
    else { qx /= ql; qy /= ql; qz /= ql; qw /= ql; }
    g.qx = qx; g.qy = qy; g.qz = qz; g.qw = qw;

    // Compose world positions and find the lowest vertex for the floor clamp.
    var minY = Infinity, i, o;
    for (i = 0; i < N; i++) {
      o = i * 3;
      rotateVecByQuat(qx, qy, qz, qw, local[o], local[o + 1], local[o + 2], pos, o);
      pos[o] += c[0]; pos[o + 1] += c[1]; pos[o + 2] += c[2];
      if (pos[o + 1] < minY) minY = pos[o + 1];
    }
    var floorY = num(config.floorY, 0.03);
    if (minY < floorY) {
      var lift = floorY - minY;
      c[1] += lift;
      if (g.velY < 0) {
        var rest = clamp(num(config.rigidFloorRestitution, 0.22), 0, 0.9);
        g.velY = Math.abs(g.velY) > 1.2 ? -g.velY * rest : 0;
        // Ground contact: scrub horizontal velocity and tumble.
        g.velX *= 0.55; g.velZ *= 0.55;
        g.wx *= 0.6; g.wy *= 0.6; g.wz *= 0.6;
      }
      for (i = 0; i < N; i++) {
        o = i * 3;
        rotateVecByQuat(qx, qy, qz, qw, local[o], local[o + 1], local[o + 2], pos, o);
        pos[o] += c[0]; pos[o + 1] = Math.max(floorY, pos[o + 1] + c[1]); pos[o + 2] += c[2];
      }
    }
    if (g.positionAttr) g.positionAttr.needsUpdate = true;
  }

  function updateDropsVisual(rt, frameDt) {
    var names = rt.dropNames;
    for (var di = names.length - 1; di >= 0; di--) {
      var name = names[di];
      var g = rt.drops[name];
      if (!g) {
        var ix = names.indexOf(name);
        if (ix !== -1) names.splice(ix, 1);
        continue;
      }
      if (g.mode === 'requip') {
        g.age += frameDt;
        var rd = Math.max(0.001, num(config.requipDuration, 0.24));
        var u = clamp(g.age / rd, 0, 1);
        var s = smoothstep(u);
        var posR = g.pos, sp = g.startPos, rp = g.restPos;
        var n3 = g.particleCount * 3;
        // Re-target the live equipped pose each frame so the ghost returns onto
        // the garment's current skinned position even if the character moved.
        if (g.srcIndex && rp && rt.mesh) {
          var srcG = g.srcIndex, tmpG = rt.tmp.v2, mmG = rt.mesh.matrixWorld;
          for (var q = 0; q < g.particleCount; q++) {
            rt.mesh.getVertexPosition(srcG[q], tmpG);
            tmpG.applyMatrix4(mmG);
            var qo = q * 3;
            rp[qo] = tmpG.x; rp[qo + 1] = tmpG.y; rp[qo + 2] = tmpG.z;
          }
        }
        if (sp) {
          for (var k = 0; k < n3; k++) posR[k] = sp[k] + (rp[k] - sp[k]) * s;
        } else {
          posR.set(rp);
        }
        if (g.positionAttr) g.positionAttr.needsUpdate = true;
        g.alpha = g.startAlpha * (1 - s);
        if (g.material) { try { g.material.opacity = g.alpha; } catch (_) {} }
        if (u >= 1 || g.alpha <= 0.01) disposeGhost(rt, name);
        continue;
      }

      // Drop mode
      var pos = g.pos, N = g.particleCount;
      var cx = 0, cy = 0, cz = 0, bad = false;
      for (var i = 0; i < N; i++) {
        var o = i * 3;
        var x = pos[o], y = pos[o + 1], z = pos[o + 2];
        if (!isFinite(x) || !isFinite(y) || !isFinite(z)) { bad = true; break; }
        cx += x; cy += y; cz += z;
      }
      if (bad) { disposeGhost(rt, name); continue; }
      cx /= N; cy /= N; cz /= N;
      if (g.positionAttr) g.positionAttr.needsUpdate = true;

      var tv = rt.tmp.v4;
      tv.set(cx, cy, cz).project(rt.camera);
      var screenY = tv.y * 0.5 + 0.5;
      if (tv.z < -1 || tv.z > 1) screenY = -1;
      g.screenY = screenY;

      var fStart = num(config.fadeOutStartY, 0.24);
      var fEnd = num(config.fadeOutEndY, 0.02);
      if (fEnd > fStart) fEnd = fStart;
      var fadeDur = Math.max(0.05, num(config.fadeDuration, 0.9));
      if (screenY < fStart) g.fadeBelow = Math.min(fadeDur, (g.fadeBelow || 0) + frameDt);
      else g.fadeBelow = 0;
      var alpha = 1;
      if (screenY < fStart || g.fadeBelow > 0) {
        alpha = clamp((screenY - fEnd) / Math.max(1e-5, fStart - fEnd), 0, 1);
        var alphaT = 1 - clamp(g.fadeBelow / fadeDur, 0, 1);
        if (alphaT < alpha) alpha = alphaT;
      }

      var maxDrop = Math.max(1, num(config.maxDropSeconds, 11));
      var force = 0;
      if (g.age > maxDrop) {
        var ff = Math.max(0.05, num(config.forceFadeSeconds, 0.6));
        force = clamp((g.age - maxDrop) / ff, 0, 1);
        alpha *= (1 - force);
      }
      g.alpha = alpha;
      if (g.material) { try { g.material.opacity = alpha; } catch (_) {} }
      if (alpha <= 0.015 || force >= 1) disposeGhost(rt, name);
    }
  }

  function disposeGhost(rt, matName) {
    if (!rt || !rt.drops) return;
    var g = rt.drops[matName];
    if (g) {
      // A Mode A grab on this free-falling cloth must let go before its
      // typed arrays are nulled.
      if (rt.grab && rt.grab.active && rt.grab.ghostTarget && rt.grab.ghostTarget.ghost === g) {
        releaseGrab(rt, 'ghost-disposed');
      }
      try { if (g.mesh && rt.scene) rt.scene.remove(g.mesh); } catch (_) {}
      try { if (g.geometry) g.geometry.dispose(); } catch (_) {}
      try { if (g.material) g.material.dispose(); } catch (_) {}
      g.mesh = null; g.geometry = null; g.material = null; g.positionAttr = null;
      g.pos = null; g.prev = null; g.restPos = null; g.srcIndex = null;
      g.edges = null; g.restLen = null;
      g.bendA = null; g.bendB = null; g.bendRest = null; g.bendCount = 0;
      g.pinVerts = null; g.pinTargets = null; g.pinNorm = null; g.pinWeights = null;
      g.startPos = null; g.indexArray = null; g.normalArray = null; g.uvArray = null;
      g.localPos = null; g.center = null;
      delete rt.drops[matName];
    }
    var ix = rt.dropNames.indexOf(matName);
    if (ix !== -1) rt.dropNames.splice(ix, 1);
  }

  // ─────────────────────────── Fixed-step update ───────────────────────────

  function stepFixed(rt, h) {
    var i;
    var env = rt.env;
    if (!env) { env = {}; rt.env = env; }
    env.h = h;
    env.dampBase = Math.pow(clamp(num(config.damping, 0.94), 0.01, 1), h * 60);
    env.dragC = Math.max(0, num(config.dragCoefficient, 0.035));
    var stiff = Math.max(0, num(config.stiffness, 15));
    env.maxStep = Math.max(0.5, num(config.maxParticleSpeed, 60)) * h;
    env.floorY = num(config.floorY, 0.03);
    var h2 = h * h;

    // World-space gravity vector * live gravity scale. Chains use env.g*;
    // drops keep a small downward bias at 0.0x so garments still exit smoothly.
    var gv = parseGravityVector(config.gravityVector, [0, -9.81, 0]);
    var gl = Math.sqrt(gv[0] * gv[0] + gv[1] * gv[1] + gv[2] * gv[2]);
    if (gl < 1e-9) { gv = [0, -1, 0]; gl = 1; }
    var gMag = Math.max(0, num(config.gravity, 30)) * getGravityScaleValue();
    env.gx = gv[0] / gl * gMag;
    env.gy = gv[1] / gl * gMag;
    env.gz = gv[2] / gl * gMag;
    env.gH2x = env.gx * h2;
    env.gH2y = env.gy * h2;
    env.gH2z = env.gz * h2;
    if (getGravityScaleValue() > 0.0001) {
      env.dropGx = env.gx; env.dropGy = env.gy; env.dropGz = env.gz;
    } else {
      env.dropGx = 0;
      env.dropGy = -Math.max(0, num(config.gravityMinDrop, 0.18));
      env.dropGz = 0;
    }
    env.dropGH2x = env.dropGx * h2;
    env.dropGH2y = env.dropGy * h2;
    env.dropGH2z = env.dropGz * h2;
    env.windOn = !!(config.windEnabled && num(config.windStrength, 90) > 0);
    if (env.windOn) rt.windTime += h;

    var kinds = config.chainKinds || {};

    beginSubstepImpulse(rt);

    for (i = 0; i < rt.chains.length; i++) {
      var chain = rt.chains[i];
      var kt = kinds[chain.kind];
      var kScale = kt && typeof kt.stiffnessScale === 'number' ? kt.stiffnessScale : 1;
      var sBlend = stiff > 0 ? 1 - Math.exp(-stiff * kScale * h) : 0;
      stepChain(rt, chain, env, sBlend);
    }
    rt.impPending = false;

    for (i = 0; i < rt.dropNames.length; i++) {
      var ghost = rt.drops[rt.dropNames[i]];
      if (!ghost || ghost.mode !== 'drop') continue;
      if (ghost.kind === 'rigid') stepRigid(rt, ghost, env);
      else stepCloth(rt, ghost, env);
    }
  }

  // Frame hook called by mmd_controller after animation/IK/camera, before render.
  function frameHook(dt, now) {
    if (!enabled) return;
    var api = window.sparkleMMD;
    if (!runtime) return;
    var rt = runtime;
    var model = api && typeof api.getModel === 'function' ? api.getModel() : null;
    if (!model || model !== rt.model || !model.mesh || model.mesh !== rt.mesh) {
      // Model vanished or changed without an event reaching us — rebuild lazily.
      disposeRuntime();
      if (enabled && model) ensureRuntime(model);
      return;
    }
    var mesh = rt.mesh;
    var recs = rt.chainBones;
    var ri, rec;

    var frameDt = (typeof dt === 'number' && isFinite(dt)) ? dt : 0;
    if (frameDt < 0) frameDt = 0;
    var maxFrameDt = Math.max(0.001, num(config.maxFrameDt, 0.05));
    if (frameDt > maxFrameDt) frameDt = maxFrameDt;

    // 1) If a driven bone was not overwritten by animation/IK since our last
    //    write (e.g. no idle VMD), restore the saved base so rest sampling is
    //    not polluted by physics. Then save the current animated pose as base.
    for (ri = 0; ri < recs.length; ri++) {
      rec = recs[ri];
      var bq = rec.bone.quaternion;
      if (rec.hasPrev && quatsClose(bq, rec.prevQuat)) bq.copy(rec.baseQuat);
      rec.baseQuat.copy(bq);
    }
    try { mesh.updateMatrixWorld(true); } catch (_) { return; }
    // Camera matrices may be needed for screen-space fade + pointer projection;
    // keep them current before the renderer updates them.
    try { rt.camera.updateMatrixWorld(); } catch (_) {}

    updateCapsuleData(rt);

    // 2) Age ghost drops + refresh pinned targets from the animated (skinned)
    //    garment before any bone overrides.
    for (var di = 0; di < rt.dropNames.length; di++) {
      var g = rt.drops[rt.dropNames[di]];
      if (!g || g.mode !== 'drop') continue;
      g.age += frameDt;
      if (!g.pinsActive) {
        // Pins already fully released — nothing to skin this frame.
        continue;
      }
      updatePinTargets(rt, g, mesh);
    }

    // 3) Sample animated rest pose for every chain.
    for (var ci = 0; ci < rt.chains.length; ci++) measureChainRest(rt, rt.chains[ci]);

    // 4) Fixed-timestep accumulator (clamped frame dt, bounded sub-steps).
    var h = Math.max(1 / 240, num(config.timeStep, 1 / 60));
    var maxSteps = Math.max(1, Math.min(6, Math.floor(num(config.maxSubSteps, 3))));
    rt.accumulator += frameDt;
    var maxAcc = h * maxSteps;
    if (rt.accumulator > maxAcc) rt.accumulator = maxAcc;
    var steps = 0;
    while (rt.accumulator >= h - 1e-9 && steps < maxSteps) {
      stepFixed(rt, h);
      rt.accumulator -= h;
      steps++;
      if (rt.accumulator < 0) rt.accumulator = 0;
    }

    var applied = false;
    if (steps > 0) {
      rt.hasStepped = true;
      for (ci = 0; ci < rt.chains.length; ci++) writeChainRotations(rt, rt.chains[ci]);
      applied = true;
    } else if (rt.hasStepped) {
      // Not enough time elapsed for a full fixed step: hold the previous
      // physics pose instead of letting the bones snap back to animation.
      var held = false;
      for (ri = 0; ri < recs.length; ri++) {
        rec = recs[ri];
        if (rec.hasPrev) { rec.bone.quaternion.copy(rec.prevQuat); held = true; }
      }
      applied = held;
    }

    if (applied) {
      for (ri = 0; ri < recs.length; ri++) {
        rec = recs[ri];
        rec.prevQuat.copy(rec.bone.quaternion);
        rec.hasPrev = true;
      }
      try { mesh.updateMatrixWorld(true); } catch (_) {}
    }

    // 5) Fade / requip transitions / unmount.
    updateDropsVisual(rt, frameDt);

    // 6) Keep ghost pin targets in mind for the next frame's base restore — no-op.
    void now;
  }

  // ─────────────────────────── Pointer interaction (only while enabled) ───────────────────────────
  // Mode A (no Alt): direct pull/push on back/side hair & soft cloth. Smooth
  //   world-space falloff within grabRadius, stretch clamped to maxStretchDistance,
  //   elastic release back to equilibrium, swipe push impulse preserved.
  // Mode B (Alt + left mouse): pull-to-detach on equipped garment/equipment.
  //   Below detachPullThreshold the item strains against resistance; crossing it
  //   releases the grab, frees all pins/socket, adds pull-direction inertia and
  //   hands off to the free-fall drop, syncing the outfit panel toggle to OFF.
  // Camera/character rotation conflict: the capture-phase pointerdown listener
  // stops propagation ONLY when the press hits an interactive region, so empty
  // area drags still rotate normally and control is never left stuck.

  function pointerView(rt) {
    var p = rt.pointer;
    p.viewW = window.innerWidth || 1;
    p.viewH = window.innerHeight || 1;
    return p;
  }

  function canvasRectOf(rt) {
    try {
      var c = rt.renderer && rt.renderer.domElement;
      if (c && typeof c.getBoundingClientRect === 'function') {
        var r = c.getBoundingClientRect();
        if (r && r.width > 0 && r.height > 0) return r;
      }
    } catch (_) {}
    return { left: 0, top: 0, width: window.innerWidth || 1, height: window.innerHeight || 1 };
  }

  function eventNdc(rt, x, y, out) {
    var r = canvasRectOf(rt);
    out.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1, 0);
    return out;
  }

  function ensureRaycaster(rt) {
    if (!rt.raycaster) rt.raycaster = new rt.THREE.Raycaster();
    return rt.raycaster;
  }

  function updateCameraForPick(rt) {
    try { rt.camera.updateMatrixWorld(); } catch (_) {}
    try { rt.mesh.updateMatrixWorld(true); } catch (_) {}
  }

  function worldRadiusToPx(rt, worldRadius, x, y, z) {
    var e = rt.camera && rt.camera.matrixWorld ? rt.camera.matrixWorld.elements : null;
    var cx = e ? e[12] : 0, cy = e ? e[13] : 0, cz = e ? e[14] : 0;
    var dx = x - cx, dy = y - cy, dz = z - cz;
    var depth = Math.max(0.05, Math.sqrt(dx * dx + dy * dy + dz * dz));
    var fov = (rt.camera && rt.camera.fov ? rt.camera.fov : 30) * DEG;
    var visibleH = 2 * depth * Math.tan(fov * 0.5);
    return worldRadius * ((rt.pointer.viewH || 1) / Math.max(1e-4, visibleH));
  }

  function pickGhostByRay(rt, x, y) {
    var meshes = [], ghosts = [];
    for (var i = 0; i < rt.dropNames.length; i++) {
      var g = rt.drops[rt.dropNames[i]];
      if (!g || !g.mesh || g.kind === 'rigid') continue;
      meshes.push(g.mesh); ghosts.push(g);
    }
    if (!meshes.length) return null;
    var rc = ensureRaycaster(rt);
    eventNdc(rt, x, y, rt.tmp.v2);
    try { rc.setFromCamera(rt.tmp.v2, rt.camera); } catch (_) { return null; }
    var hits = null;
    try { hits = rc.intersectObjects(meshes, false); } catch (_) { hits = null; }
    if (!hits || !hits.length) return null;
    var obj = hits[0].object, found = null;
    for (var k = 0; k < meshes.length; k++) if (meshes[k] === obj) { found = ghosts[k]; break; }
    if (!found) return null;
    var pt = hits[0].point;
    return { type: 'ghost', ghostName: found.matName, ghost: found, anchor: [pt.x, pt.y, pt.z] };
  }

  function pickHairOrChainByScreen(rt, x, y, hairOnly) {
    var radiusW = Math.max(0.05, num(config.grabRadius, 1.8));
    var viewW = rt.pointer.viewW, viewH = rt.pointer.viewH;
    var cam = rt.camera;
    var camE = cam && cam.matrixWorld ? cam.matrixWorld.elements : null;
    var camX = camE ? camE[12] : 0, camY = camE ? camE[13] : 0, camZ = camE ? camE[14] : 0;
    var tmpV = rt.tmp.v6;
    var best = null, bestScore = Infinity;
    for (var ci = 0; ci < rt.chains.length; ci++) {
      var chain = rt.chains[ci];
      var isHair = chain.kind === 'hair';
      if (hairOnly ? !isHair : isHair) continue;
      var pos = chain.pos;
      for (var i = 1; i < chain.count; i++) {
        var o = i * 3;
        var wx = pos[o], wy = pos[o + 1], wz = pos[o + 2];
        tmpV.set(wx, wy, wz).project(cam);
        if (tmpV.z < -1 || tmpV.z > 1) continue;
        var sx = (tmpV.x * 0.5 + 0.5) * viewW;
        var sy = (-tmpV.y * 0.5 + 0.5) * viewH;
        var ddx = sx - x, ddy = sy - y;
        var dist = Math.sqrt(ddx * ddx + ddy * ddy);
        // Screen-space pick tolerance: world grabRadius can project to >100px
        // at close camera depths, which would steal empty-area camera drags.
        var rpx = Math.min(worldRadiusToPx(rt, radiusW, wx, wy, wz),
          Math.max(12, num(config.pointerPickRadiusPx, 18)) * 1.5);
        if (dist > rpx) continue;
        var score = dist / Math.max(1, rpx);
        if (score < bestScore) {
          bestScore = score;
          var ddx2 = wx - camX, ddy2 = wy - camY, ddz2 = wz - camZ;
          best = {
            type: hairOnly ? 'hair' : 'cloth',
            chain: chain,
            particleIndex: i,
            anchor: [wx, wy, wz],
            cameraDistance: Math.sqrt(ddx2 * ddx2 + ddy2 * ddy2 + ddz2 * ddz2)
          };
        }
      }
    }
    return best;
  }

  function pickGarmentByRay(rt, x, y, mode, occ) {
    updateCameraForPick(rt);
    var rc = ensureRaycaster(rt);
    eventNdc(rt, x, y, rt.tmp.v2);
    try { rc.setFromCamera(rt.tmp.v2, rt.camera); } catch (_) { return null; }
    var hits = null;
    try { hits = rc.intersectObject(rt.mesh, false); } catch (_) { hits = null; }
    if (!hits || !hits.length) return null;
    var mats = getMaterials(rt.model);
    for (var h = 0; h < hits.length; h++) {
      var hit = hits[h];
      var mi = -1;
      if (hit.face && typeof hit.face.materialIndex === 'number') mi = hit.face.materialIndex;
      else if (!Array.isArray(rt.mesh.material)) mi = 0;
      if (mi < 0 || mi >= mats.length) continue;
      var mat = mats[mi];
      if (!mat || !mat.name || !isMatVisible(mat)) continue;
      var cls = classifyMaterial(mat.name);
      if (!cls) {
        // Nearest visible surface is body / skin / hair / any non-garment
        // material: it occludes garments behind it. The pointer did not land
        // on a garment, so camera orbit/drag must stay available.
        if (occ) {
          occ.blocked = true;
          occ.matName = mat.name;
          occ.distance = typeof hit.distance === 'number' ? hit.distance : 0;
        }
        return null;
      }
      if (mode === 'pull' && cls.profile && cls.profile.kind === 'rigid') {
        // Rigid accessories are never direct-draggable in Mode A and they
        // occlude soft cloth behind them (clicking boots must not pull a skirt
        // worn behind/under them).
        if (occ) {
          occ.blocked = true;
          occ.matName = mat.name;
          occ.distance = typeof hit.distance === 'number' ? hit.distance : 0;
        }
        return null;
      }
      var pt = hit.point;
      return {
        type: 'garment', matName: mat.name, cls: cls,
        anchor: [pt.x, pt.y, pt.z],
        cameraDistance: typeof hit.distance === 'number' ? hit.distance : 0
      };
    }
    return null;
  }

  function pickGarmentByScreen(rt, x, y, mode) {
    var geom = rt.mesh && rt.mesh.geometry;
    if (!geom || !geom.groups || !geom.groups.length || !geom.attributes || !geom.attributes.position) return null;
    updateCameraForPick(rt);
    var mats = getMaterials(rt.model);
    var indexAttr = geom.index, indexArr = indexAttr ? indexAttr.array : null;
    var totalVerts = geom.attributes.position.count;
    var viewW = rt.pointer.viewW, viewH = rt.pointer.viewH;
    var tmpV = rt.tmp.v5;
    var mw = rt.mesh.matrixWorld;
    var cam = rt.camera;
    var maxDist = Math.max(6, num(config.pointerPickRadiusPx, 18));
    if (mode === 'pull') maxDist += 6;
    var best = null, bestDist = maxDist + 1, bestDepth = Infinity;
    for (var gi = 0; gi < geom.groups.length; gi++) {
      var grp = geom.groups[gi];
      if (!grp || grp.count < 3) continue;
      var mat = mats[grp.materialIndex];
      if (!mat || !mat.name || !isMatVisible(mat)) continue;
      var cls = classifyMaterial(mat.name);
      if (!cls) continue;
      if (mode === 'pull' && cls.profile && cls.profile.kind === 'rigid') continue;
      var tris = Math.floor(grp.count / 3);
      var step = Math.max(1, Math.floor(tris / 700));
      for (var ti = 0; ti < tris; ti += step) {
        var base = grp.start + ti * 3;
        for (var k = 0; k < 3; k++) {
          var raw = indexArr ? indexArr[base + k] : (base + k);
          var src = raw | 0;
          if (src < 0 || src >= totalVerts) continue;
          rt.mesh.getVertexPosition(src, tmpV);
          tmpV.applyMatrix4(mw);
          var wx = tmpV.x, wy = tmpV.y, wz = tmpV.z;
          tmpV.project(cam);
          if (tmpV.z < -1 || tmpV.z > 1) continue;
          var sx = (tmpV.x * 0.5 + 0.5) * viewW;
          var sy = (-tmpV.y * 0.5 + 0.5) * viewH;
          var ddx = sx - x, ddy = sy - y;
          var dist = Math.sqrt(ddx * ddx + ddy * ddy);
          if (dist > maxDist) continue;
          if (dist < bestDist - 0.5 || (Math.abs(dist - bestDist) <= 0.5 && tmpV.z < bestDepth)) {
            bestDist = dist; bestDepth = tmpV.z;
            best = { type: 'garment', matName: mat.name, cls: cls, anchor: [wx, wy, wz] };
          }
        }
      }
    }
    return best;
  }

  function pickGhostByScreen(rt, x, y) {
    var viewW = rt.pointer.viewW, viewH = rt.pointer.viewH;
    var tmpV = rt.tmp.v5;
    var maxDist = Math.max(8, num(config.pointerPickRadiusPx, 18)) + 8;
    var best = null, bestDist = maxDist + 1;
    for (var di = 0; di < rt.dropNames.length; di++) {
      var g = rt.drops[rt.dropNames[di]];
      if (!g || !g.pos || g.kind === 'rigid') continue;
      var N = g.particleCount, pos = g.pos;
      var step = Math.max(1, Math.floor(N / 240));
      for (var i = 0; i < N; i += step) {
        var o = i * 3;
        var wx = pos[o], wy = pos[o + 1], wz = pos[o + 2];
        tmpV.set(wx, wy, wz).project(rt.camera);
        if (tmpV.z < -1 || tmpV.z > 1) continue;
        var sx = (tmpV.x * 0.5 + 0.5) * viewW;
        var sy = (-tmpV.y * 0.5 + 0.5) * viewH;
        var ddx = sx - x, ddy = sy - y;
        var dist = Math.sqrt(ddx * ddx + ddy * ddy);
        if (dist < bestDist) {
          bestDist = dist;
          best = { type: 'ghost', ghostName: g.matName, ghost: g, anchor: [wx, wy, wz] };
        }
      }
    }
    return best;
  }

  function hitTestPointer(rt, x, y, wantDetach) {
    updateCameraForPick(rt);
    if (!wantDetach) {
      var gr = pickGhostByRay(rt, x, y);
      if (gr) return gr;
    }
    if (wantDetach) {
      // Mode B: only a visible equipped garment/equipment surface can be
      // gripped. Hair/skin/body in front occludes garments behind it and
      // leaves the pointer to the camera-orbit path; the screen-space
      // tolerance fallback is used only when the ray missed every surface.
      var occD = { blocked: false };
      var det = pickGarmentByRay(rt, x, y, 'detach', occD);
      if (det) return det;
      if (occD.blocked) return null;
      return pickGarmentByScreen(rt, x, y, 'detach');
    }
    // Mode A: hair vs soft cloth, preferring whichever surface is in front.
    var hair = pickHairOrChainByScreen(rt, x, y, true);
    var occA = { blocked: false };
    var garment = pickGarmentByRay(rt, x, y, 'pull', occA);
    if (hair && garment) {
      var hd = hair.cameraDistance || 0;
      var gd = garment.cameraDistance || 0;
      return hd < gd - 0.02 ? hair : garment;
    }
    if (hair) return hair;
    if (garment) return garment;
    // An occluding visible surface (body, bangs, rigid accessory) means the
    // click is not on soft cloth; only sub-pixel/tolerance fallbacks when the
    // ray hit nothing at all.
    if (occA.blocked) return null;
    var gs = pickGarmentByScreen(rt, x, y, 'pull');
    if (gs) return gs;
    var ghostScr = pickGhostByScreen(rt, x, y);
    if (ghostScr) return ghostScr;
    return pickHairOrChainByScreen(rt, x, y, false);
  }

  function buildChainGrabTargets(rt, ax, ay, az, opts) {
    var radius = Math.max(0.05, num(config.grabRadius, 1.8));
    var r2 = radius * radius;
    var targets = [];
    for (var ci = 0; ci < rt.chains.length; ci++) {
      var chain = rt.chains[ci];
      var isHair = chain.kind === 'hair';
      if (opts.hair && !isHair) continue;
      if (opts.cloth && isHair) continue;
      if (!opts.hair && !opts.cloth) continue;
      var rest = chain.rest, weights = null;
      for (var i = 1; i < chain.count; i++) {
        var o = i * 3;
        var dx = rest[o] - ax, dy = rest[o + 1] - ay, dz = rest[o + 2] - az;
        var d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < r2) {
          if (!weights) weights = new Float32Array(chain.count);
          var u = 1 - Math.sqrt(d2) / radius;
          weights[i] = smoothstep(clamp(u, 0, 1));
        }
      }
      if (weights) targets.push({ chain: chain, weights: weights, scale: num(opts.scale, 1) });
    }
    return targets;
  }

  function forceChainTarget(grab, chain, particleIndex, scale) {
    if (!chain) return;
    var targets = grab.targets || (grab.targets = []);
    for (var i = 0; i < targets.length; i++) {
      if (targets[i].chain === chain) {
        var w = targets[i].weights;
        if (w) w[Math.max(1, Math.min(chain.count - 1, particleIndex || 1))] = 1;
        return;
      }
    }
    var w2 = new Float32Array(chain.count);
    w2[Math.max(1, Math.min(chain.count - 1, particleIndex || 1))] = 1;
    targets.push({ chain: chain, weights: w2, scale: scale === undefined ? 1 : scale });
  }

  function beginGrab(rt, e, mode, hit) {
    var p = rt.pointer;
    var ax = hit.anchor[0], ay = hit.anchor[1], az = hit.anchor[2];
    var radius = Math.max(0.05, num(config.grabRadius, 1.8));
    var r2 = radius * radius;
    var grab = {
      active: true,
      mode: mode,
      pointerId: p.pointerId,
      startX: e.clientX, startY: e.clientY,
      x: e.clientX, y: e.clientY,
      anchorX: ax, anchorY: ay, anchorZ: az,
      targetX: ax, targetY: ay, targetZ: az,
      hitType: hit.type,
      matName: hit.matName || null,
      cls: hit.cls || null,
      piece: hit.cls ? hit.cls.code : null,
      family: hit.matName ? familyForMaterial(hit.matName, hit.cls && hit.cls.code) : undefined,
      slot: hit.cls ? hit.cls.slot : null,
      kind: hit.cls && hit.cls.profile ? hit.cls.profile.kind : null,
      ghostTarget: null,
      targets: null,
      pullThreshold: 0,
      pullDistance: 0,
      stretch: 0
    };
    if (hit.type === 'hair') {
      grab.targets = buildChainGrabTargets(rt, ax, ay, az, { hair: true, scale: 1 });
      if (!grab.targets.length) forceChainTarget(grab, hit.chain, hit.particleIndex, 1);
    } else if (hit.type === 'ghost') {
      var g = (rt.drops && hit.ghostName && rt.drops[hit.ghostName]) || hit.ghost;
      if (g && g.kind !== 'rigid' && g.pos) {
        var N = g.particleCount, pos = g.pos;
        var start = new Float32Array(N * 3);
        start.set(pos);
        var weights = new Float32Array(N);
        var any = false, bestI = 0, bestD = Infinity;
        for (var i = 0; i < N; i++) {
          var o = i * 3;
          var dx = pos[o] - ax, dy = pos[o + 1] - ay, dz = pos[o + 2] - az;
          var d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < bestD) { bestD = d2; bestI = i; }
          if (d2 < r2) {
            weights[i] = smoothstep(clamp(1 - Math.sqrt(d2) / radius, 0, 1));
            if (weights[i] > 0.001) any = true;
          }
        }
        if (!any) weights[bestI] = 1;
        grab.ghostTarget = { ghost: g, start: start, weights: weights };
      }
    } else if (hit.type === 'garment') {
      if (mode === 'detach') {
        grab.targets = buildChainGrabTargets(rt, ax, ay, az, { cloth: true, scale: Math.max(0, num(config.grabDeflectScale, 0.35)) });
        var prof = (config.slotProfiles || {})[hit.cls.slot] || {};
        grab.pullThreshold = Math.max(0.05, num(prof.detachPullThreshold, num(config.detachPullThreshold, 2.8)));
      } else {
        grab.targets = buildChainGrabTargets(rt, ax, ay, az, { cloth: true, scale: 1 });
      }
    } else if (hit.type === 'cloth') {
      grab.targets = buildChainGrabTargets(rt, ax, ay, az, { cloth: true, scale: mode === 'detach' ? Math.max(0, num(config.grabDeflectScale, 0.35)) : 1 });
      if (!grab.targets.length) forceChainTarget(grab, hit.chain, hit.particleIndex, 1);
    }
    rt.grab = grab;
    p.mode = mode;
    return grab;
  }

  function releaseGrab(rt, reason) {
    if (!rt) return;
    var grab = rt.grab;
    rt.grab = null;
    var p = rt.pointer;
    if (p) {
      p.down = false;
      p.pointerId = -1;
      p.accX = 0; p.accY = 0;
      p.mode = null;
    }
    if (grab) {
      grab.active = false;
      if (grab.targets) {
        for (var i = 0; i < grab.targets.length; i++) {
          grab.targets[i].chain = null;
          grab.targets[i].weights = null;
        }
      }
      grab.targets = null;
      if (grab.ghostTarget) {
        grab.ghostTarget.ghost = null;
        grab.ghostTarget.start = null;
        grab.ghostTarget.weights = null;
      }
      grab.ghostTarget = null;
      grab.releaseReason = reason || 'release';
    }
  }

  function updateGrabTarget(rt, grab, x, y) {
    if (!grab || !grab.active) return false;
    updateCameraForPick(rt);
    var rc = ensureRaycaster(rt);
    eventNdc(rt, x, y, rt.tmp.v2);
    try { rc.setFromCamera(rt.tmp.v2, rt.camera); } catch (_) { return false; }
    var dir = rc.ray.direction, origin = rc.ray.origin;
    var nrm = rt.camera.getWorldDirection(rt.tmp.v5);
    var denom = dir.x * nrm.x + dir.y * nrm.y + dir.z * nrm.z;
    if (Math.abs(denom) < 1e-6) return false;
    var t = ((grab.anchorX - origin.x) * nrm.x + (grab.anchorY - origin.y) * nrm.y + (grab.anchorZ - origin.z) * nrm.z) / denom;
    if (!isFinite(t) || t <= 0.01) return false;
    var tx = origin.x + dir.x * t;
    var ty = origin.y + dir.y * t;
    var tz = origin.z + dir.z * t;
    if (!isFinite(tx) || !isFinite(ty) || !isFinite(tz)) return false;
    grab.targetX = tx; grab.targetY = ty; grab.targetZ = tz;
    var dx = tx - grab.anchorX, dy = ty - grab.anchorY, dz = tz - grab.anchorZ;
    var len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    grab.pullDistance = len;
    grab.stretch = Math.min(len, Math.max(0, num(config.maxStretchDistance, 1.8)));
    return true;
  }

  function findMaterialByName(model, matName) {
    var mats = getMaterials(model);
    for (var i = 0; i < mats.length; i++) if (mats[i] && mats[i].name === matName) return mats[i];
    return null;
  }

  function hideMaterialFallback(mat) {
    if (!mat) return;
    mat.visible = false;
    mat.opacity = 0;
    mat.transparent = true;
    mat.depthWrite = false;
    try { mat.needsUpdate = true; } catch (_) {}
  }

  function applyDetachUI(rt, matName, cls, familyHint) {
    var info = { called: false, ok: false, piece: cls ? cls.code : matName, family: familyHint };
    var panel = window.SparxieOutfitPanel;
    if (!panel || typeof panel.setPiece !== 'function') return info;
    var piece = cls ? cls.code : matName;
    var fam = familyHint;
    try {
      var state = typeof panel.getState === 'function' ? panel.getState() : null;
      if (state && state.pieces) {
        var valid = !!(fam && state.pieces[fam] && hasOwn(state.pieces[fam], piece));
        if (!valid) {
          fam = undefined;
          if (state.family && state.pieces[state.family] && hasOwn(state.pieces[state.family], piece)) {
            fam = state.family;
          } else {
            for (var f in state.pieces) {
              if (hasOwn(state.pieces, f) && state.pieces[f] && hasOwn(state.pieces[f], piece)) { fam = f; break; }
            }
          }
        }
      }
      info.called = true;
      info.family = fam;
      panel.setPiece(piece, false, fam);
      info.ok = true;
    } catch (_) { info.ok = false; }
    return info;
  }

  function triggerDetach(rt, grab) {
    if (!rt || !grab || !grab.active || grab.mode !== 'detach') return false;
    var matName = grab.matName, cls = grab.cls;
    if (!matName || !cls) return false;
    var dx = grab.targetX - grab.anchorX;
    var dy = grab.targetY - grab.anchorY;
    var dz = grab.targetZ - grab.anchorZ;
    var len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len > 1e-6) { dx /= len; dy /= len; dz /= len; }
    else { dx = 0; dy = -1; dz = 0; }
    var inertia = Math.max(0, num(config.detachInertia, 6.5));
    var pullDist = grab.pullDistance;
    var piece = grab.piece || cls.code;
    var family = grab.family;
    var slot = cls.slot;
    releaseGrab(rt, 'detach');

    rt.pendingDetach = { matName: matName, dirX: dx, dirY: dy, dirZ: dz, inertia: inertia };
    // 1) Sync the UI toggle OFF & persist; the real outfit panel hides the
    //    material and calls onOutfitApplied('piece') which starts the drop
    //    ghost and consumes pendingDetach (free pins + inertia kick).
    var ui = applyDetachUI(rt, matName, cls, family);
    var dropStarted = !!(rt.drops && rt.drops[matName]);
    // 2) Fallback when no outfit panel is present / the panel did not hide it.
    if (!dropStarted) {
      var mat = findMaterialByName(rt.model, matName);
      if (mat && isMatVisible(mat)) hideMaterialFallback(mat);
      dropStarted = startDrop(rt, matName);
    }
    if (rt.pendingDetach && rt.pendingDetach.matName === matName) rt.pendingDetach = null;
    var last = rt.lastDetach || (rt.lastDetach = {});
    last.matName = matName;
    last.piece = piece;
    last.family = family;
    last.slot = slot;
    last.kind = cls.profile ? cls.profile.kind : 'cloth';
    last.pullDistance = pullDist;
    last.direction = [dx, dy, dz];
    last.inertia = inertia;
    last.uiSynced = !!ui.ok;
    last.dropStarted = !!dropStarted;
    return true;
  }

  // UI controls always win over cloth/garment drag (never hijack button clicks).
  var UI_CONTROL_SELECTOR = 'button, a, input, select, textarea, label, [role="button"], .ui-interactive';
  function isUiControlTarget(target) {
    try { return !!(target && typeof target.closest === 'function' && target.closest(UI_CONTROL_SELECTOR)); } catch (_) { return false; }
  }

  function onPointerDown(e) {
    if (!enabled || !runtime || !runtime.pointer || !e) return;
    if (isUiControlTarget(e.target)) return;
    var rt = runtime;
    var canvas = rt.renderer && rt.renderer.domElement;
    if (!canvas || e.target !== canvas) return;
    if (e.button !== undefined && e.button !== 0) return;
    if (rt.grab) return;
    if (typeof e.clientX !== 'number' || typeof e.clientY !== 'number') return;
    altKeyDown = !!e.altKey;
    var p = pointerView(rt);
    var wantDetach = !!e.altKey;
    var hit = hitTestPointer(rt, e.clientX, e.clientY, wantDetach);
    if (!hit) return; // empty area / body: camera + character rotation untouched
    if (wantDetach && hit.type !== 'garment') return;
    // Interactive region hit: temporarily block camera/character drag for this
    // gesture only (mmd_controller listens on the canvas in the bubble phase).
    if (typeof e.stopPropagation === 'function') e.stopPropagation();
    p.down = true;
    p.pointerId = e.pointerId;
    p.x = e.clientX; p.y = e.clientY;
    p.lastX = e.clientX; p.lastY = e.clientY;
    p.accX = 0; p.accY = 0;
    beginGrab(rt, e, wantDetach ? 'detach' : 'pull', hit);
  }

  function onPointerMove(e) {
    var rt = runtime;
    if (!enabled || !rt || !rt.pointer || !e) return;
    var p = rt.pointer;
    if (!p.down) return;
    if (p.pointerId !== undefined && e.pointerId !== undefined && e.pointerId !== p.pointerId) return;
    var nx = e.clientX, ny = e.clientY;
    if (typeof nx !== 'number' || typeof ny !== 'number' || !isFinite(nx) || !isFinite(ny)) return;
    var dx = nx - p.lastX, dy = ny - p.lastY;
    p.lastX = nx; p.lastY = ny; p.x = nx; p.y = ny;
    var grab = rt.grab;
    if (!grab || !grab.active) return;
    if (grab.mode === 'pull') {
      p.accX = clamp(p.accX + dx, -80, 80);
      p.accY = clamp(p.accY + dy, -80, 80);
    } else if (grab.mode === 'detach' && e.altKey === false) {
      releaseGrab(rt, 'alt');
      return;
    }
    if (!updateGrabTarget(rt, grab, nx, ny)) return;
    if (grab.mode === 'detach' && grab.pullThreshold > 0 && grab.pullDistance >= grab.pullThreshold) {
      triggerDetach(rt, grab);
    }
  }

  function onPointerUp(e) {
    var rt = runtime;
    if (!rt || !rt.pointer) return;
    var p = rt.pointer;
    if (!p.down) { p.accX = 0; p.accY = 0; return; }
    if (e && e.pointerId !== undefined && p.pointerId !== undefined && e.pointerId !== p.pointerId) return;
    releaseGrab(rt, 'up');
  }

  function onPointerLeave(e) {
    var rt = runtime;
    if (!rt || !rt.pointer || !rt.pointer.down) return;
    if (e && e.pointerId !== undefined && rt.pointer.pointerId !== undefined && e.pointerId !== rt.pointer.pointerId) return;
    releaseGrab(rt, 'leave');
  }

  function onKeyDown(e) {
    if (!e) return;
    if (e.key === 'Alt' || e.altKey === true) altKeyDown = true;
    if (e.key === 'Escape' && runtime && runtime.grab && runtime.grab.active) releaseGrab(runtime, 'escape');
  }

  function onKeyUp(e) {
    if (!e) return;
    if (e.key === 'Alt' || typeof e.key !== 'string') {
      altKeyDown = false;
      if (runtime && runtime.grab && runtime.grab.active && runtime.grab.mode === 'detach') {
        releaseGrab(runtime, 'alt');
      }
    }
  }

  function onWindowBlur() {
    altKeyDown = false;
    if (runtime) releaseGrab(runtime, 'blur');
  }

  function attachPointerListeners(rt) {
    if (pointerAttached) return;
    pointerAttached = true;
    // Capture phase so an interactive hit can stop mmd_controller's canvas
    // pointerdown (bubble phase) before it starts rotating the character.
    window.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerUp, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    var canvas = rt && rt.renderer && rt.renderer.domElement;
    if (canvas && typeof canvas.addEventListener === 'function') {
      canvas.addEventListener('pointerleave', onPointerLeave);
      if (rt) rt.canvasLeaveBound = canvas;
    }
  }

  function detachPointerListeners(rt) {
    if (!pointerAttached) return;
    pointerAttached = false;
    window.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);
    window.removeEventListener('pointerleave', onPointerLeave, true);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onWindowBlur);
    var canvas = rt && rt.canvasLeaveBound;
    if (canvas && typeof canvas.removeEventListener === 'function') {
      try { canvas.removeEventListener('pointerleave', onPointerLeave); } catch (_) {}
    }
    if (rt) rt.canvasLeaveBound = null;
    altKeyDown = false;
  }

  // ─────────────────────────── Lifecycle events (only while enabled) ───────────────────────────

  function onModelLoadedEvent() {
    if (!enabled) return;
    var mmd = window.sparkleMMD && typeof window.sparkleMMD.getModel === 'function' ? window.sparkleMMD.getModel() : null;
    if (!mmd) return;
    if (runtime && runtime.model !== mmd) disposeRuntime();
    ensureRuntime(mmd);
  }

  function onModelGoneEvent() {
    // Model switch / 2D switch: free runtime + ghosts synchronously.
    disposeRuntime();
  }

  function attachLifecycleListeners() {
    if (lifecycleAttached) return;
    lifecycleAttached = true;
    window.addEventListener('sparkle:mmd-loaded', onModelLoadedEvent);
    window.addEventListener('sparkle:mmd-model-changed', onModelGoneEvent);
    window.addEventListener('sparkle:mmd-disposed', onModelGoneEvent);
  }

  function detachLifecycleListeners() {
    if (!lifecycleAttached) return;
    lifecycleAttached = false;
    window.removeEventListener('sparkle:mmd-loaded', onModelLoadedEvent);
    window.removeEventListener('sparkle:mmd-model-changed', onModelGoneEvent);
    window.removeEventListener('sparkle:mmd-disposed', onModelGoneEvent);
  }

  function disposeRuntime() {
    runtimeGen++;
    var rt = runtime;
    runtime = null;
    if (!rt) return;
    try {
      var api = window.sparkleMMD;
      if (api && typeof api.removeFrameHook === 'function') api.removeFrameHook(frameHook);
    } catch (_) {}
    // Cancel any active grab / detach strain before tearing listeners down.
    try { releaseGrab(rt, 'dispose'); } catch (_) {}
    detachPointerListeners(rt);

    // Dispose every transient ghost mesh/geometry/material + typed arrays.
    try {
      if (rt.dropNames && rt.dropNames.length) {
        var names = rt.dropNames.slice();
        for (var i = 0; i < names.length; i++) disposeGhost(rt, names[i]);
      }
    } catch (_) {}

    // Restore physics-driven bones to their saved (pre-physics) animation pose.
    var recs = rt.chainBones || [];
    var restored = false;
    for (var r = 0; r < recs.length; r++) {
      var rec = recs[r];
      try {
        if (rec.bone) {
          if (rec.hasPrev) {
            // If physics pose is still on the bone, put the saved base back.
            if (quatsClose(rec.bone.quaternion, rec.prevQuat)) {
              rec.bone.quaternion.copy(rec.baseQuat);
              restored = true;
            }
          }
        }
      } catch (_) {}
      rec.bone = null;
      rec.baseQuat = null;
      rec.prevQuat = null;
    }
    if (restored && rt.mesh) {
      try { rt.mesh.updateMatrixWorld(true); } catch (_) {}
    }

    // Null every runtime reference so nothing is retained by this module.
    rt.chains = null;
    rt.chainBones = null;
    if (rt.chainBoneMap && typeof rt.chainBoneMap.clear === 'function') rt.chainBoneMap.clear();
    rt.chainBoneMap = null;
    rt.colliders = null;
    rt.colliderSpecs = null;
    rt.capsules = null;
    rt.grab = null;
    rt.env = null;
    rt.windVec = null;
    rt.pendingDetach = null;
    rt.lastDetach = null;
    rt.raycaster = null;
    rt.canvasLeaveBound = null;
    rt.drops = null;
    rt.dropNames = null;
    rt.tmp = null;
    rt.pointer = null;
    rt.model = null;
    rt.mesh = null;
    rt.skeleton = null;
    rt.scene = null;
    rt.camera = null;
    rt.renderer = null;
    rt.THREE = null;
  }

  // ─────────────────────────── Outfit panel integration ───────────────────────────

  // Snapshot visibility of every garment/equipment material BEFORE applyOutfit
  // mutates them. Returns null immediately when disabled (zero allocation /
  // overhead). Body / hair / helper materials are never included.
  // (Name kept for API compatibility with mmd_outfit_panel and tests.)
  function captureTopVisibility(model) {
    if (!enabled || !model || !model.mesh) return null;
    var mats = getMaterials(model);
    if (!mats.length) return null;
    var snap = {};
    for (var i = 0; i < mats.length; i++) {
      var m = mats[i];
      if (!m || !m.name) continue;
      if (!classifyMaterial(m.name)) continue;
      snap[m.name] = isMatVisible(m);
    }
    return snap;
  }

  // Called by mmd_outfit_panel.applyOutfit after visibility is final.
  // meta.reason:
  //   'piece' / undefined -> per-item unequip drop or re-equip return
  //   anything else       -> instant reconcile (outfit switch, sync, hair,
  //                          reset): discard in-flight ghosts on changed items,
  //                          never start a new drop.
  function onOutfitApplied(model, prevSnap, meta) {
    if (!enabled || !model || !model.mesh) return;
    // The outfit panel can apply the outfit BEFORE sparkle:mmd-loaded fires
    // (boot with saved 3D mode, or a model switch). If this apply is what
    // creates the runtime, the pre-apply snapshot only reflects raw PMX
    // defaults (e.g. a top that persisted outfit state hides on load) and must
    // never be interpreted as a user toggle — record the baseline and stop.
    var hadRuntime = !!(runtime && runtime.model === model);
    if (!hadRuntime) ensureRuntime(model);
    var rt = runtime;
    if (!rt || rt.model !== model) return;
    // First apply after a fresh model load only establishes the baseline.
    if (!hadRuntime || !rt.baselineReady) {
      rt.baselineReady = true;
      return;
    }
    if (!prevSnap) return;
    var reason = (meta && typeof meta.reason === 'string') ? meta.reason : 'piece';
    var perPiece = reason === 'piece';
    if (!perPiece) {
      // Instant reconcile (whole outfit switch / sync / hair / reset): no drop
      // animation and no requip; discard every in-flight ghost immediately.
      if (rt.grab && rt.grab.active) releaseGrab(rt, 'reconcile');
      var stale = rt.dropNames.slice();
      for (var di = 0; di < stale.length; di++) disposeGhost(rt, stale[di]);
      return;
    }
    var mats = getMaterials(model);
    for (var i = 0; i < mats.length; i++) {
      var m = mats[i];
      if (!m || !m.name) continue;
      if (!hasOwn(prevSnap, m.name)) continue;
      if (!classifyMaterial(m.name)) continue;
      var was = prevSnap[m.name] === true;
      var now = isMatVisible(m);
      if (was === now) continue;
      // Toggling the very garment currently held by a grab (Mode A pull or
      // Mode B strain) must release the grab safely before drop/requip.
      if (rt.grab && rt.grab.active && rt.grab.matName === m.name) releaseGrab(rt, 'piece-toggle');
      if (was && !now) startDrop(rt, m.name);
      else abortDropForReequip(rt, m.name);
    }
  }

  // ─────────────────────────── Public enable / disable API ───────────────────────────

  function enable() {
    if (enabled) { syncBoundControls(); return true; }
    enabled = true;
    writePref(true);
    attachLifecycleListeners();
    var mmd = window.sparkleMMD && typeof window.sparkleMMD.getModel === 'function' ? window.sparkleMMD.getModel() : null;
    if (mmd) ensureRuntime(mmd);
    syncBoundControls();
    return true;
  }

  function disable() {
    enabled = false;
    writePref(false);
    detachLifecycleListeners();
    runtimeGen++;
    disposeRuntime();
    syncBoundControls();
    return true;
  }

  function setEnabled(on) {
    var want = !!on;
    if (want === enabled) {
      writePref(want);
      if (want) {
        attachLifecycleListeners();
        var mmd = window.sparkleMMD && typeof window.sparkleMMD.getModel === 'function' ? window.sparkleMMD.getModel() : null;
        if (mmd && !runtime) ensureRuntime(mmd);
      }
      syncBoundControls();
      return enabled;
    }
    return want ? enable() : disable();
  }

  function isEnabled() { return enabled; }

  function getConfig() { return cloneConfig(config); }

  // Legacy v1 knob names -> v2 primary names (kept so older callers/tests work).
  var CONFIG_ALIASES = {
    clothEdgeStiffness: 'clothStiffness',
    clothMargin: 'collisionMargin',
    clothIterations: 'solverIterations'
  };
  var CONFIG_ARRAY_KEYS = { colliders: true, chainPatterns: true, hairExcludePatterns: true, materialPrefixes: true, gravityVector: true };
  var CONFIG_OBJECT_KEYS = {
    chainKinds: true, slotProfiles: true, softClothProfiles: true,
    pieceSlots: true, nonGarmentMaterials: true, massByMaterial: true
  };
  // Live-tunable keys: changing these must NEVER rebuild the solver/runtime.
  var CONFIG_LIVE_KEYS = {
    gravity: true, gravityScale: true, windEnabled: true, windStrength: true,
    windSpeed: true, windSpatialScale: true, windGust: true,
    grabRadius: true, maxStretchDistance: true, grabStiffness: true,
    detachPullThreshold: true, grabDeflectScale: true, detachInertia: true,
    pointerPickRadiusPx: true, pointerImpulse: true, pointerRadiusPx: true
  };

  function setConfig(partial) {
    if (!partial || typeof partial !== 'object') return getConfig();
    var rebuild = false;
    for (var k in partial) {
      if (!Object.prototype.hasOwnProperty.call(partial, k)) continue;
      var key = hasOwn(CONFIG_ALIASES, k) ? CONFIG_ALIASES[k] : k;
      if (!hasOwn(DEFAULT_CONFIG, key)) continue;
      if (hasOwn(CONFIG_ARRAY_KEYS, key)) {
        if (key === 'gravityVector') {
          if (Array.isArray(partial[k]) && partial[k].length >= 3) {
            var gv = [Number(partial[k][0]), Number(partial[k][1]), Number(partial[k][2])];
            if (isFinite(gv[0]) && isFinite(gv[1]) && isFinite(gv[2])) config.gravityVector = gv;
          } else if (partial[k] && typeof partial[k] === 'object') {
            var gvo = [Number(partial[k].x), Number(partial[k].y), Number(partial[k].z)];
            if (isFinite(gvo[0]) && isFinite(gvo[1]) && isFinite(gvo[2])) config.gravityVector = gvo;
          }
          continue;
        }
        config[key] = Array.isArray(partial[k]) ? partial[k].slice() : config[key];
        if (key === 'colliders' || key === 'chainPatterns' || key === 'hairExcludePatterns') rebuild = true;
      } else if (hasOwn(CONFIG_OBJECT_KEYS, key)) {
        config[key] = partial[k] && typeof partial[k] === 'object' ? partial[k] : config[key];
      } else if (typeof partial[k] === 'boolean') {
        config[key] = partial[k];
      } else if (typeof partial[k] === 'string') {
        config[key] = partial[k];
      } else {
        var n = Number(partial[k]);
        if (isFinite(n)) config[key] = n;
      }
    }
    if (config.gravityScale !== undefined) config.gravityScale = clamp(num(config.gravityScale, 1), 0, MAX_GRAVITY_SCALE);
    if (rebuild && runtime) {
      var m = runtime.model;
      disposeRuntime();
      if (enabled && m) ensureRuntime(m);
    }
    syncBoundControls();
    return getConfig();
  }

  function resetConfig() {
    var wasRuntimeModel = runtime ? runtime.model : null;
    // Mutate the live config object in place so `window.SparkleHairClothPhysics.config`
    // stays the same reference as documented.
    var fresh = cloneConfig(DEFAULT_CONFIG_SNAPSHOT);
    var k;
    for (k in config) if (Object.prototype.hasOwnProperty.call(config, k)) delete config[k];
    for (k in fresh) if (Object.prototype.hasOwnProperty.call(fresh, k)) config[k] = fresh[k];
    if (runtime) {
      disposeRuntime();
      if (enabled && wasRuntimeModel) ensureRuntime(wasRuntimeModel);
    }
    syncBoundControls();
    return getConfig();
  }

  // Live gravity slider setter (0.0x .. 2.0x). Applied on the next step; never
  // rebuilds the solver. Persists to localStorage by default.
  function setGravityScale(scale, opts) {
    var v = clamp(num(scale, 1), 0, MAX_GRAVITY_SCALE);
    v = Math.round(v * 10) / 10;
    config.gravityScale = v;
    if (!opts || opts.persist !== false) writeGravityPref(v);
    syncBoundControls();
    return v;
  }

  // Live wind toggle. When false, windAccelAt is never called (zero cost).
  function setWindEnabled(on, opts) {
    config.windEnabled = !!on;
    if (!opts || opts.persist !== false) writeWindPref(config.windEnabled);
    syncBoundControls();
    return config.windEnabled;
  }

  // Keep any bound settings controls in sync (used by chat_app.js + API toggles).
  // Master OFF greys out / disables the gravity slider and wind toggle.
  function syncBoundControls() {
    try {
      var el = document.getElementById('cfg-hair-cloth-physics');
      if (el) el.checked = !!enabled;
      var slider = document.getElementById('cfg-physics-gravity');
      if (slider) {
        var gv = getGravityScaleValue();
        slider.value = String(gv);
        slider.disabled = !enabled;
      }
      var out = document.getElementById('cfg-physics-gravity-value');
      if (out) out.textContent = getGravityScaleValue().toFixed(1) + '×';
      var wind = document.getElementById('cfg-physics-wind');
      if (wind) {
        wind.checked = !!config.windEnabled;
        wind.disabled = !enabled;
      }
      var group = document.getElementById('settings-physics');
      if (group && group.classList) {
        if (enabled) group.classList.remove('physics-disabled');
        else group.classList.add('physics-disabled');
      }
    } catch (_) {}
  }

  function typedBytesOfDrop(g) {
    if (!g) return 0;
    var bytes = 0;
    function add(a) { if (a && typeof a.byteLength === 'number') bytes += a.byteLength; }
    add(g.pos); add(g.prev); add(g.restPos); add(g.srcIndex);
    add(g.edges); add(g.restLen);
    add(g.bendA); add(g.bendB); add(g.bendRest); add(g.localPos);
    add(g.pinVerts); add(g.pinTargets); add(g.pinNorm); add(g.pinWeights);
    add(g.startPos); add(g.indexArray); add(g.normalArray); add(g.uvArray);
    return bytes;
  }

  function getStats() {
    var out = {
      enabled: enabled,
      hasRuntime: !!runtime,
      lifecycleListeners: lifecycleAttached,
      pointerListeners: pointerAttached,
      hookCount: 0,
      chains: 0,
      chainBones: 0,
      drops: 0,
      clothDrops: 0,
      rigidDrops: 0,
      excludedHairBones: 0,
      colliders: 0,
      baselineReady: false,
      typedArrayBytes: 0
    };
    try {
      if (window.sparkleMMD && typeof window.sparkleMMD.getFrameHookCount === 'function') {
        out.hookCount = window.sparkleMMD.getFrameHookCount();
      }
    } catch (_) {}
    if (runtime) {
      var rt = runtime;
      out.chains = rt.chains.length;
      out.chainBones = rt.chainBones.length;
      out.drops = rt.dropNames.length;
      out.excludedHairBones = rt.excludedHairBones ? rt.excludedHairBones.length : 0;
      for (var kd = 0; kd < rt.dropNames.length; kd++) {
        var gk = rt.drops[rt.dropNames[kd]];
        if (gk && gk.kind === 'rigid') out.rigidDrops++;
        else out.clothDrops++;
      }
      out.colliders = rt.colliderCount || 0;
      out.baselineReady = !!rt.baselineReady;
      out.grabbing = !!(rt.grab && rt.grab.active);
      out.grabMode = rt.grab && rt.grab.active ? rt.grab.mode : null;
      out.raycasterAllocated = !!rt.raycaster;
      var bytes = 0;
      if (rt.capsules) bytes += rt.capsules.byteLength;
      for (var i = 0; i < rt.chains.length; i++) {
        var c = rt.chains[i];
        bytes += c.pos.byteLength + c.prev.byteLength + c.rest.byteLength + c.len.byteLength;
      }
      for (var d = 0; d < rt.dropNames.length; d++) {
        bytes += typedBytesOfDrop(rt.drops[rt.dropNames[d]]);
      }
      out.typedArrayBytes = bytes;
    }
    return out;
  }

  function getChainDebug() {
    if (!runtime) return [];
    return runtime.chains.map(function (c) {
      return {
        kind: c.kind,
        bones: c.bones.map(function (b) { return b.name; }),
        driven: c.driven.length,
        lengths: Array.prototype.slice.call(c.len)
      };
    });
  }

  function getDropStates() {
    var out = {};
    if (!runtime) return out;
    for (var i = 0; i < runtime.dropNames.length; i++) {
      var name = runtime.dropNames[i];
      var g = runtime.drops[name];
      if (!g) continue;
      out[name] = {
        mode: g.mode,
        kind: g.kind || 'cloth',
        slot: g.slot || 'top',
        anchors: g.anchors || 'shoulders',
        age: g.age,
        alpha: g.alpha,
        screenY: g.screenY,
        fadeBelow: g.fadeBelow || 0,
        particles: g.particleCount,
        triangles: g.triangleCount || 0,
        edges: g.edges ? g.edgeCount : 0,
        bends: g.bendCount || 0,
        pins: g.pinCount,
        pinsActive: !!g.pinsActive,
        detachedByPull: !!g.detachedByPull,
        mass: g.mass !== undefined ? g.mass : 1,
        windScale: g.windScale !== undefined ? g.windScale : 1
      };
    }
    return out;
  }

  // ─────────────────────────── Public API ───────────────────────────

  window.SparkleHairClothPhysics = {
    STORAGE_KEY: STORAGE_KEY,
    config: config,
    isEnabled: isEnabled,
    setEnabled: setEnabled,
    enable: enable,
    disable: disable,
    toggle: function () { return setEnabled(!enabled); },
    getConfig: getConfig,
    setConfig: setConfig,
    resetConfig: resetConfig,
    captureTopVisibility: captureTopVisibility,
    onOutfitApplied: onOutfitApplied,
    syncBoundControls: syncBoundControls,
    setGravityScale: setGravityScale,
    setWindEnabled: setWindEnabled,
    getGravityScale: getGravityScaleValue,
    getEffectiveGravity: function () { return computeEffectiveGravity(); },
    getMaterialProfile: getMaterialProfile,
    getInteractionState: function () {
      var grab = runtime && runtime.grab && runtime.grab.active ? runtime.grab : null;
      return {
        enabled: enabled,
        windEnabled: !!config.windEnabled,
        windTime: runtime ? runtime.windTime : 0,
        gravityScale: getGravityScaleValue(),
        effectiveGravity: computeEffectiveGravity(),
        altKeyDown: altKeyDown,
        pointerDown: !!(runtime && runtime.pointer && runtime.pointer.down),
        grabbing: !!grab,
        grabMode: grab ? grab.mode : null,
        hitType: grab ? grab.hitType : null,
        matName: grab ? grab.matName : null,
        piece: grab ? grab.piece : null,
        family: grab ? grab.family : null,
        slot: grab ? grab.slot : null,
        kind: grab ? grab.kind : null,
        pullDistance: grab ? grab.pullDistance : 0,
        pullThreshold: grab ? grab.pullThreshold : 0,
        lastDetach: runtime && runtime.lastDetach ? {
          matName: runtime.lastDetach.matName,
          piece: runtime.lastDetach.piece,
          family: runtime.lastDetach.family,
          slot: runtime.lastDetach.slot,
          kind: runtime.lastDetach.kind,
          pullDistance: runtime.lastDetach.pullDistance,
          direction: runtime.lastDetach.direction.slice(),
          inertia: runtime.lastDetach.inertia,
          uiSynced: runtime.lastDetach.uiSynced,
          dropStarted: runtime.lastDetach.dropStarted
        } : null
      };
    },
    getStats: getStats,
    getChainDebug: getChainDebug,
    getDropStates: getDropStates,
    // Debug/test probe: on-demand copies of live chain / ghost buffers
    // (allocates nothing during simulation; only when explicitly called).
    getChainProbe: function () {
      if (!runtime) return [];
      return runtime.chains.map(function (c) {
        return { kind: c.kind, pos: Array.from(c.pos), rest: Array.from(c.rest), count: c.count };
      });
    },
    getDropProbe: function (matName) {
      var g = runtime && runtime.drops ? runtime.drops[matName] : null;
      if (!g) return null;
      return {
        matName: g.matName, kind: g.kind || 'cloth', mode: g.mode,
        detachedByPull: !!g.detachedByPull, mass: g.mass,
        pinsActive: !!g.pinsActive,
        pos: g.pos ? Array.from(g.pos) : [],
        center: g.center ? Array.from(g.center) : null,
        vel: g.kind === 'rigid' ? [g.velX, g.velY, g.velZ] : null
      };
    },
    classifyMaterial: classifyMaterial,
    getExcludedHairBones: function () {
      return runtime && runtime.excludedHairBones ? runtime.excludedHairBones.slice() : [];
    },
    // Debug / test helper: abort a single in-flight drop ghost.
    abortDrop: function (matName) {
      if (runtime && runtime.drops) disposeGhost(runtime, matName);
    }
  };

  // Restore previously saved explicit preferences (read only — never writes on
  // cold start so storage stays empty until the user changes something).
  try {
    var bootG = readStorage(GRAVITY_STORAGE_KEY);
    if (bootG !== null && bootG !== undefined && bootG !== '') {
      var bootGN = Number(bootG);
      if (isFinite(bootGN)) config.gravityScale = clamp(Math.round(bootGN * 10) / 10, 0, MAX_GRAVITY_SCALE);
    }
    var bootW = readStorage(WIND_STORAGE_KEY);
    if (bootW === '1') config.windEnabled = true;
    else if (bootW === '0') config.windEnabled = false;
    syncBoundControls();
    if (readPref() === '1') {
      enabled = true;
      attachLifecycleListeners();
      var bootMmd = window.sparkleMMD && typeof window.sparkleMMD.getModel === 'function' ? window.sparkleMMD.getModel() : null;
      if (bootMmd) ensureRuntime(bootMmd);
      syncBoundControls();
    }
  } catch (_) {}

  void DEG;
})();

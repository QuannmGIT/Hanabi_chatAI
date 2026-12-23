/* Central VMD motion config for mini-game wager ("Thêm Cược") and win celebrations.
 * Single source of truth for clip paths, durations, facial-morph/eye-key counts
 * and expression timing windows. */
(function () {
  'use strict';

  var WAGER_DIR = '/assets/mmd/Sparxie/anim/wager/';
  var CELEB_DIR = '/assets/mmd/Sparxie/anim/celebrations/';

  var config = {
    fps: 30,
    raiseStakes: {
      id: 'raise_stakes',
      file: 'raise_stakes.vmd',
      vmdUrl: WAGER_DIR + 'raise_stakes.vmd',
      durationMs: 3000,
      fps: 30,
      anteTimestamp: 0.93,
      challengeTimestamp: 1.73,
      facialMorphs: 0,
      eyeBoneKeys: 0,
      defaultExpression: 'Exp_03_Smug',
      challengeExpression: 'Exp_04_WinkL'
    },
    celebrations: {
      doublePeace: {
        id: 'double_peace',
        file: 'win_double_peace.vmd',
        vmdUrl: CELEB_DIR + 'win_double_peace.vmd',
        durationMs: 3000,
        fps: 30,
        facialMorphs: 0,
        eyeBoneKeys: 0,
        defaultExpression: 'Exp_02_BigLaugh',
        altExpression: 'Exp_01_Happy'
      },
      smugTease: {
        id: 'smug_tease',
        file: 'win_smug_tease.vmd',
        vmdUrl: CELEB_DIR + 'win_smug_tease.vmd',
        durationMs: 3000,
        fps: 30,
        facialMorphs: 0,
        eyeBoneKeys: 0,
        defaultExpression: 'Exp_05_WinkTease',
        altExpression: 'Exp_03_Smug'
      },
      fistPump: {
        id: 'fist_pump',
        file: 'win_fist_pump.vmd',
        vmdUrl: CELEB_DIR + 'win_fist_pump.vmd',
        durationMs: 3000,
        fps: 30,
        facialMorphs: 0,
        eyeBoneKeys: 0,
        defaultExpression: 'Exp_02_BigLaugh',
        altExpression: 'Exp_03_Smug'
      },
      blowKiss: {
        id: 'blow_kiss',
        file: 'win_blow_kiss.vmd',
        vmdUrl: CELEB_DIR + 'win_blow_kiss.vmd',
        durationMs: 3000,
        fps: 30,
        facialMorphs: 0,
        eyeBoneKeys: 0,
        kissExpression: 'Exp_16_KissPucker',
        winkExpression: 'Exp_04_WinkL',
        kissStartMs: 700,
        kissEndMs: 1150,
        winkAtMs: 1600,
        defaultExpression: 'Exp_04_WinkL',
        altExpression: 'Exp_16_KissPucker'
      }
    },
    // Convenience lookup by motion key used in wager_engine.js.
    wagerMotionId: function (seq) {
      return 'wager_raise_stakes_' + (seq || 0);
    },
    celebrationMotionId: function (name, seq) {
      return 'celebrate_' + String(name || 'doublePeace') + '_' + (seq || 0);
    },
    getCelebration: function (name) {
      return (config.celebrations && config.celebrations[name]) || config.celebrations.doublePeace;
    }
  };

  window.SparkleVmdConfig = config;
})();

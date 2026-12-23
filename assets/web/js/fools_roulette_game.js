/* Sparkle — "Ly Rượu Của Kẻ Ngốc" v3: Reflux 3-Cup Drunken Goddess — game controller / UI
 * -----------------------------------------------------------------------------
 * Wires the pure FoolsRouletteEngine v3 (fools_roulette_engine.js) to:
 *   - 3D props (fools_roulette_props.js): Refux_BarMat_3Slot with 3 slots (plus
 *     optional Roulette_Tray_3Slot toggle), pooled Mystery / Peach Orange / Fire
 *     Black glasses, floating ?/ABV sprites, raycast free picking (+0.12 hover
 *     lift + ring), ABV-reroll shake, foreground player glass, and the
 *     wrist-attached glass on 右手首 (wrist_R).
 *   - 6 Reflux VMDs: reflux_cheers_toast, reflux_sip_savor, reflux_rule_change,
 *     reflux_tease_lean (rotated with existing win VMDs + Trade-Back bargain),
 *     reflux_overdrunk_slump, reflux_tipsy_idle (LoopRepeat at >= 50% Sparxie
 *     Intoxication) + v3.1 hanabi_milk_serve (Sữa Hanabi first-loss offer).
 *   - Chalkboard scoreboard (SPARXIE vs BẠN: Current / Max Intoxication + Coins),
 *     unlimited horizontally scrolling card tray with "Bán (+X Xu)" selling,
 *     "Đổi nồng độ" ABV reroll, extra_cup_ai forced double drink, garment stakes
 *     (Trigger A garment pick modal, Trigger B 50/75% tipsy auto-unequip), and
 *     the Trade-Back Bargain modal (return a garment for Intox reduction or rule
 *     removal), Rule Change modal, reward picker, hearts.
 * Public API: window.sparkleFools.{open,close,toggle,isOpen,isBlockingAutoChat,
 *   isBusy,startMatch,restart,pickGlass,selectTarget,playCard,cancelTargeting,
 *   rerollAbv,sellCard,ruleAction,getRuleOffer,pickReward,skipReward,
 *   chooseGarment,tradeBackAction,getTradeBackOffer,toggleTray,setTrayEnabled,
 *   getHearts,addHearts,setHearts,resetHearts,getEquippedItems,getState,
 *   refresh,getEngine,getProps,...}
 */
(function () {
  'use strict';
  if (window.__sparkleFoolsInstalled) return;
  window.__sparkleFoolsInstalled = true;

  var V3_BASE = '/assets/mmd/Sparxie/roulette_v3/';
  var CFG = {
    heartsStorageKey: 'sparkle_rust_rps_hearts_v1',
    heartsDefault: 0,
    vmd: {
      cheers: V3_BASE + 'vmd/reflux_cheers_toast.vmd',
      sip: V3_BASE + 'vmd/reflux_sip_savor.vmd',
      ruleChange: V3_BASE + 'vmd/reflux_rule_change.vmd',
      teaseLean: V3_BASE + 'vmd/reflux_tease_lean.vmd',
      overdrunk: V3_BASE + 'vmd/reflux_overdrunk_slump.vmd',
      tipsyIdle: V3_BASE + 'vmd/reflux_tipsy_idle.vmd',
      // v3.1 — Sữa Hanabi (edited VMD: left hand cups/squeezes left breast & offers)
      hanabiMilk: V3_BASE + 'vmd/hanabi_milk_serve.vmd'
    },
    durations: { cheers: 3500, sip: 3200, ruleChange: 3000, teaseLean: 3000, overdrunk: 4000, tipsyIdle: 4000, hanabiMilk: 4500, celebration: 3000 },
    // v3.1 — Sữa Hanabi beat sheet (seconds, synced with hanabi_milk_serve.vmd
    // and fools_roulette_props.js: 48 tracks × 12 keys @ f0..f135).
    hanabi: { glassShow: 0.53, pourStart: 1.07, pourMid: 1.87, pourEnd: 2.67, offerStart: 3.27, offerPeak: 3.93, release: 4.05, duration: 4.5 },
    toastMs: 2600,
    tipsyIdlePercent: 50,
    // ABV reroll (Coins): quick 3D shake of every remaining cup on the mat.
    abvReroll: { shakeMs: 760 },
    // Before every round: show each glass' true kind/ABV for a beat, then
    // shuffle the same glasses into new hidden slots.
    preview: { showMs: 1700, shuffleMs: 1350 },
    // Sparxie win celebrations (v2 rotates reflux_tease_lean with the classic three).
    celebrations: ['refluxTeaseLean', 'smugTease', 'fistPump', 'blowKiss'],
    celebrationNames: {
      refluxTeaseLean: 'reflux_tease_lean.vmd',
      smugTease: 'win_smug_tease.vmd',
      fistPump: 'win_fist_pump.vmd',
      blowKiss: 'win_blow_kiss.vmd'
    },
    // Face Rig IDs validated against assets/mmd/Sparxie/expressions_map.json.
    expr: {
      playful: 'Exp_01_Happy',
      playfulAlt: 'Exp_04_WinkL',
      bigLaugh: 'Exp_02_BigLaugh',
      smug: 'Exp_05_WinkTease',
      smugAlt: 'Exp_03_Smug',
      excited: 'Exp_02_BigLaugh',
      shy: 'Exp_07_ShyBlush',
      kiss: 'Exp_16_KissPucker',
      pout: 'Exp_08_Pout',
      shocked: 'Exp_11_Shock',
      worried: 'Exp_12_Worried',
      sleepy: 'Exp_15_Sleepy',
      tongue: 'Exp_06_TongueBleh'
    }
  };

  // Prompt-quoted IDs that do not exist in the Face Rig map -> nearest valid ID.
  var EXPR_ALIAS = {
    Exp_09_Surprised: 'Exp_11_Shock',
    Exp_08_ShyBlush: 'Exp_07_ShyBlush',
    Exp_14_Pout: 'Exp_08_Pout'
  };

  // Vietnamese lines spoken by Sparxie (TTS): plain text, no [exp:...] tags.
  var LINES = {
    preview_show: [
      { t: 'Xem trước nào! Nhìn kỹ số độ từng ly rồi em xáo lại đó~', e: 'Exp_04_WinkL', emo: 'default_playful' }
    ],
    preview_shuffle: [
      { t: 'Xáo mâm! Úp lại hết rồi, anh chọn ly nào cũng được~', e: 'Exp_05_WinkTease', emo: 'teasing_smug' }
    ],
    round_load: [
      { t: 'Vòng mới! Ba ly úp kín trên mâm, anh chọn ly nào cũng được~', e: 'Exp_01_Happy', emo: 'default_playful' },
      { t: 'Lại nạp mâm mới rồi! Ba ly kín bưng, nhấp thẳng vào ly đi nào~', e: 'Exp_04_WinkL', emo: 'default_playful' }
    ],
    pick_prompt: [
      { t: 'Tới lượt anh đó! Chọn một ly trên mâm đi~', e: 'Exp_04_WinkL', emo: 'default_playful' },
      { t: 'Anh chọn ly nào trước đây? Em cũng chọn một ly rồi mình cạn ly nhé~', e: 'Exp_05_WinkTease', emo: 'default_playful' }
    ],
    cheers_clink: [
      { t: 'Cạn ly~!', e: 'Exp_02_BigLaugh', emo: 'default_playful' }
    ],
    player_peach: [
      { t: 'Trà đào ngọt quá! Ly của anh nhẹ thôi, uống ngon miệng nhé~', e: 'Exp_01_Happy', emo: 'default_playful' }
    ],
    player_fire: [
      { t: 'Ui da! Ly của anh là Hỏa Tinh đó... anh say chưa?', e: 'Exp_11_Shock', emo: 'default_playful' },
      { t: 'Hỏa Tinh! Cay nóng quá, anh uống chậm thôi mà~', e: 'Exp_12_Worried', emo: 'default_playful' }
    ],
    sparxie_fire: [
      { t: 'Hic... Hỏa Tinh! Nóng quá, em choáng mất rồi...', e: 'Exp_07_ShyBlush', emo: 'shy_blush' },
      { t: 'Ư... em hơi say rồi đó...', e: 'Exp_15_Sleepy', emo: 'shy_blush' }
    ],
    sparxie_peach_sip: [
      { t: 'Trà đào mát lạnh, ngọt quá à~', e: 'Exp_02_BigLaugh', emo: 'default_playful' },
      { t: 'Ôi ngon quá! Trà đào ngọt lịm luôn~', e: 'Exp_01_Happy', emo: 'default_playful' }
    ],
    sparxie_skip: [
      { t: 'Hihi, tha cho em ly này nhé!', e: 'Exp_05_WinkTease', emo: 'teasing_smug' }
    ],
    overkill: [
      { t: 'Trời ơi... em quá chén mất rồi... anh thắng đậm luôn...', e: 'Exp_07_ShyBlush', emo: 'shy_blush' }
    ],
    rule_tipsy50: [
      { t: 'Em say năm mươi phần trăm rồi! Luật phải đổi thôi~', e: 'Exp_05_WinkTease', emo: 'teasing_smug' }
    ],
    rule_between: [
      { t: 'Hết vòng rồi! Đổi luật trước khi chơi tiếp nhé~', e: 'Exp_03_Smug', emo: 'teasing_smug' }
    ],
    rule_accept: [
      { t: 'Chấp nhận luật mới! Chơi tiếp nào~', e: 'Exp_03_Smug', emo: 'teasing_smug' }
    ],
    rule_reroll: [
      { t: 'Đổi luật tốn Xu đó nha! Xem luật mới này~', e: 'Exp_05_WinkTease', emo: 'teasing_smug' }
    ],
    card_peek: [
      { t: 'Soi ly rồi nhé! Màu thật lộ ra hết~', e: 'Exp_05_WinkTease', emo: 'default_playful' }
    ],
    card_invert: [
      { t: 'Đảo cực! Trà đào hóa Hỏa Tinh, Hỏa Tinh hóa Trà đào~', e: 'Exp_03_Smug', emo: 'teasing_smug' }
    ],
    card_double: [
      { t: 'Nhân đôi! Ly đó mà trúng là nặng lắm đó nha~', e: 'Exp_11_Shock', emo: 'default_playful' }
    ],
    card_discard: [
      { t: 'Hất bỏ ly đó đi! Xem nó là gì nào...', e: 'Exp_04_WinkL', emo: 'default_playful' }
    ],
    card_swap: [
      { t: 'Tráo mâm! Đố anh biết ly nào là gì nữa~', e: 'Exp_05_WinkTease', emo: 'teasing_smug' }
    ],
    card_skip: [
      { t: 'Khóa lượt! Lần cạn ly tới em bỏ lượt à... gian quá đó~', e: 'Exp_08_Pout', emo: 'default_playful' }
    ],
    card_antidote: [
      { t: 'Nước giải rượu! Tỉnh táo lại nào~', e: 'Exp_01_Happy', emo: 'default_playful' }
    ],
    card_mask: [
      { t: 'Mặt nạ kẻ ngốc! Vượt Max một lần sẽ được cứu đó~', e: 'Exp_03_Smug', emo: 'teasing_smug' }
    ],
    mask_saved: [
      { t: 'Mặt nạ kẻ ngốc đỡ đòn rồi! Say về không, chơi tiếp nào~', e: 'Exp_05_WinkTease', emo: 'teasing_smug' }
    ],
    card_denied: [
      { t: 'Thuế trò bịp mà! Không đủ Xu thì đừng hòng đánh thẻ~', e: 'Exp_03_Smug', emo: 'teasing_smug' }
    ],
    demon_decree: [
      { t: 'Sắc lệnh quỷ dữ! Trà đào làm em giảm Say đó nha~', e: 'Exp_03_Smug', emo: 'teasing_smug' }
    ],
    femmes_blessing: [
      { t: 'Phúc lành phụ nữ! Anh uống nhẹ hơn em nên Max Say bị giảm đó~', e: 'Exp_05_WinkTease', emo: 'teasing_smug' }
    ],
    last_call: [
      { t: 'Lời gọi cuối! Chưa vượt Max sáu độ thì em tỉnh lại thôi~', e: 'Exp_03_Smug', emo: 'teasing_smug' }
    ],
    player_win: [
      { t: 'Trời ơi... em say mất rồi! Anh thắng trận này rồi đó...', e: 'Exp_07_ShyBlush', emo: 'shy_blush' }
    ],
    sparxie_win: [
      { t: 'Hihi, em thắng trận rồi nhé! Chịu thua đi nào~', e: 'Exp_05_WinkTease', emo: 'excited_win' },
      { t: 'Anh say quá rồi! Em thắng rồi nha~', e: 'Exp_03_Smug', emo: 'excited_win' }
    ],
    reward_picked: [
      { t: 'Món đồ này em nhận nhé! Cảm ơn anh~', e: 'Exp_07_ShyBlush', emo: 'shy_blush' }
    ],
    reward_skipped: [
      { t: 'Thôi, tha cho anh đó! Ván sau chơi tiếp nha~', e: 'Exp_05_WinkTease', emo: 'default_playful' }
    ],
    player_win_no_items: [
      { t: 'Em say mất rồi... mà anh chẳng có món nào để trao cả, đành tha cho anh đó~', e: 'Exp_04_WinkL', emo: 'default_playful' }
    ],
    // ── v3: ABV reroll ──
    reroll_abv: [
      { t: 'Đổi nồng độ! Xáo lại ba ly còn trên mâm, úp hết thành bí ẩn nha~', e: 'Exp_05_WinkTease', emo: 'teasing_smug' },
      { t: 'Lắc lắc lắc! Nồng độ mới toanh, anh đoán lại từ đầu đi~', e: 'Exp_04_WinkL', emo: 'default_playful' }
    ],
    reroll_denied: [
      { t: 'Hết Xu rồi mà còn đòi đổi nồng độ à? Chọn ly đi nào~', e: 'Exp_03_Smug', emo: 'teasing_smug' }
    ],
    // ── v3: extra_cup_ai ──
    card_extra: [
      { t: 'Ép chọn thêm một ly! Lượt này em phải uống liền cả hai ly còn lại đó nha...', e: 'Exp_11_Shock', emo: 'default_playful' },
      { t: 'Ác quá! Bắt em uống thêm một ly nữa — trên mâm ba ly là em uống liền hai ly còn lại luôn à?!', e: 'Exp_12_Worried', emo: 'default_playful' }
    ],
    extra_cup_armed_again: [
      { t: 'Đã ép rồi mà, một lượt chỉ ép một lần thôi nha!', e: 'Exp_08_Pout', emo: 'default_playful' }
    ],
    // ── v3: garment stakes ──
    sparxie_slump: [
      { t: 'Hic... em say quá rồi... gục mất thôi... anh thắng lượt này rồi đó...', e: 'Exp_07_ShyBlush', emo: 'shy_blush' }
    ],
    shy_blush: [
      { t: 'Ư... anh đừng nhìn em như thế mà... ngại chết đi được...', e: 'Exp_07_ShyBlush', emo: 'shy_blush' },
      { t: 'Hừm... mất một món rồi... anh nhớ đấy, em sẽ gỡ lại!', e: 'Exp_08_Pout', emo: 'shy_blush' }
    ],
    garment_none: [
      { t: 'Em thua rồi... mà anh chẳng còn món nào để em lấy cả, tha cho anh đó~', e: 'Exp_04_WinkL', emo: 'default_playful' }
    ],
    garment_tipsy_50: [
      { t: 'Nóng quá à... em say năm mươi phần trăm rồi, cởi bớt một món cho mát nha~', e: 'Exp_06_TongueBleh', emo: 'default_playful' },
      { t: 'Ui da, em bắt đầu lâng lâng rồi đó... nóng hết cả người, em cởi món này ra nhé~', e: 'Exp_07_ShyBlush', emo: 'shy_blush' }
    ],
    garment_tipsy_75: [
      { t: 'Bảy mươi lăm phần trăm rồi... em choáng quá, nóng lắm luôn... cởi thêm món này nữa nha~', e: 'Exp_07_ShyBlush', emo: 'shy_blush' },
      { t: 'Trời ơi say quá... em không chịu nổi nữa rồi, món này em tự cởi đó...', e: 'Exp_15_Sleepy', emo: 'shy_blush' }
    ],
    // ── v3: trade-back bargain ──
    trade_back_offer: [
      { t: 'Nè~ hay là mình thương lượng chút đi? Anh trả lại em một món đồ, em đổi cho anh bớt say hoặc bỏ một luật, chịu không?', e: 'Exp_05_WinkTease', emo: 'teasing_smug' },
      { t: 'Anh ơi~ trả em một món đồ đi mà, em giúp anh tỉnh hơn hoặc gỡ luật xấu cho, lời lắm đó nha~', e: 'Exp_05_WinkTease', emo: 'teasing_smug' }
    ],
    trade_back_intox: [
      { t: 'Cảm ơn anh~ Đây là nước giải rượu, anh tỉnh táo lại chút đi nhé!', e: 'Exp_01_Happy', emo: 'default_playful' }
    ],
    trade_back_rule: [
      { t: 'Món đồ về tay em rồi! Luật đó em gỡ bỏ cho anh nha, dễ thở hơn rồi đó~', e: 'Exp_05_WinkTease', emo: 'teasing_smug' }
    ],
    trade_back_decline: [
      { t: 'Hừm... tiếc thế, anh giữ đồ đi vậy. Em vẫn còn giữ đồ của anh trong này đó nha~', e: 'Exp_08_Pout', emo: 'default_playful' }
    ],
    sell_card: [
      { t: 'Bán thẻ lấy Xu à? Buôn bán cũng khôn ghê đó nha~', e: 'Exp_04_WinkL', emo: 'default_playful' }
    ],
    // ── v3.1: Sữa Hanabi (first-loss offer) ──
    hanabi_milk_offer: [
      { t: 'Anh ơi... ván đầu tiên anh thua rồi, em thấy áy náy quá. Anh có muốn uống Sữa Hanabi của em không? Uống xong coi như ván thua đó chưa từng xảy ra nha~', e: 'Exp_07_ShyBlush', emo: 'shy_blush' }
    ],
    hanabi_milk_pour: [
      { t: 'Ưm... anh đợi em chút nhé... em vắt sữa Hanabi rót đầy ly cho anh đây...', e: 'Exp_07_ShyBlush', emo: 'shy_blush' }
    ],
    hanabi_milk_accept: [
      { t: 'Hihi, uống hết rồi nhé! Ván thua vừa rồi xóa sổ, mình chơi tiếp thôi~', e: 'Exp_04_WinkL', emo: 'default_playful' }
    ],
    hanabi_milk_decline: [
      { t: 'Hừm... anh không uống thì thôi! Vậy thì ván thua đó vẫn được tính như bình thường nha...', e: 'Exp_08_Pout', emo: 'default_playful' }
    ]
  };

  var CARD_ACCENT = {
    peek: 'peek', invert: 'invert', double_shot: 'double', discard: 'discard',
    swap: 'swap', skip_turn: 'skip', antidote: 'antidote', fools_mask: 'mask',
    extra_cup_ai: 'extra'
  };

  var STATE_LABEL = {
    IDLE: 'Sẵn sàng',
    ROUND_LOAD: 'Nạp ly…',
    PLAYER_PICK: 'Chọn ly',
    RESOLVE_CHEERS: 'Cạn ly!',
    RULE_CHANGE: 'Đổi luật',
    MATCH_END: 'Kết thúc'
  };

  // ─────────────────────────── State ───────────────────────────

  var engine = null;
  var els = {};
  var userPos = null;
  var dragState = null;
  var toastState = { queue: [], showing: false, timer: 0, current: '' };
  var lastLineIdx = {};
  var lastCoinsShown = 0;

  var state = {
    initialized: false,
    panelOpen: false,
    busy: false,
    flow: 'idle',            // idle | round_load | pick | cheers | rule_change | reward | match_end
    runToken: 0,
    seq: 0,
    hearts: 0,
    matchActive: false,
    rewardWait: false,
    rewardApplying: false,
    pickerItems: [],
    statusText: '',
    lastToast: '',
    targeting: null,         // { cardId, type, need, chosen: [] }
    cheerCtx: null,
    preview: null,           // { phase:'preview'|'shuffle', round, slots|moves, changed, at } before PLAYER_PICK
    ruleModal: null,         // current offer while modal is open
    ruleReason: '',
    ruleModalOpen: false,
    ruleChoosing: false,
    celebration: null,
    celebrationIdx: 0,
    tipsyIdleActive: false,
    tipsyIdleMotionId: '',
    hoverSlot: -1,
    propsReady: false,
    lastError: '',
    lastHellspirytusSlot: null,
    reducedMotion: false,
    currentExpr: { id: null, source: '', at: 0 },
    lastMotion: null,
    lastMotionId: '',
    lastMotionWait: null,
    lastDialogue: null,
    lastResolution: null,
    lastRuleChange: null,
    resetCounter: 0,
    cardsSig: '',
    // ── v3 state ──
    abvRerolling: false,     // true while the 3D reroll shake is running
    cardSellMode: false,     // true = clicking a card sells it for Coins
    trayEnabled: false,      // optional Roulette_Tray_3Slot base toggle
    extraCupArmed: false,    // mirror of snapshot.extraCupArmed for quick checks
    garmentPickOpen: false,  // Trigger A modal (Sparxie lost the drinking round)
    garmentPickBusy: false,
    garmentPickCause: '',
    garmentPickItems: [],
    tradeBackOpen: false,    // Trade-Back Bargain modal
    tradeBackChoosing: false,
    tradeBackOffer: null,
    tradeBackSelGarment: 0,
    tradeBackSelRule: '',
    lastGarmentPick: null,
    lastMilestone: null,
    lastTradeBack: null,
    lastReroll: null,
    lastSale: null,
    lastSellLineAt: 0,
    lastTurnMilestones: [],
    pendingTradeBack: false,  // a drinking turn just ended → check the Trade-Back offer on return to pick
    takenSig: '',             // DOM signature for the taken-garments strip
    // ── v3.1 state: Sữa Hanabi ──
    hanabiMilkOpen: false,    // first-loss offer modal open
    hanabiMilkChoosing: false, // accept/decline buttons unlocked
    hanabiMilkBusy: false,    // serve VMD playing / choice being applied
    hanabiMilkPhase: '',      // 'offer' | 'serving'
    hanabiMilkSig: '',
    hanabiMilkOfferedLocal: false, // one-time guard mirror of engine.hanabiMilkOffered
    hanabiServeCtx: null,
    hanabiTopTempOff: false,  // "Áo" (Top) temporarily removed for the serve VMD
    hanabiTopFamily: '',      // family/piece actually removed (restored in finally)
    hanabiTopPiece: '',
    hanabiUnderwearTempOff: false, // worn underwear temporarily hidden for the serve VMD
    hanabiUnderwearItems: [],  // [{ family, piece }] still waiting to be restored
    hanabiTempConcealHeld: false, // reactions layer marks temp pieces as still worn
    hanabiCoverHeld: false,    // cover overlay (chest/womb/face) paused for the serve
    lastHanabiMilk: null,
    qa: {
      timelineEvents: [], motionEvents: [], speech: [], actions: [], engineEvents: [], picks: [], cardsPlayed: [], ruleEvents: [], celebrations: [], reveals: [], handAttaches: [],
      garmentEvents: [], tradeBackEvents: [], rerolls: [], soldCards: [], shakeEvents: [], hanabiMilkEvents: []
    }
  };

  var pendingTimers = new Set();
  var pendingSleeps = [];
  var motionWaiters = [];
  var shuffleWaiters = [];
  var shakeWaiters = [];
  var garmentPickWaiter = null;
  var tradeBackWaiter = null;
  var hanabiMilkWaiter = null;
  var debugPreviewHold = false, previewHoldWaiters = []; // QA-only pause during the pre-play preview
  var speech = { queue: [], active: null, gen: 0, timer: 0 };

  function $(id) { return document.getElementById(id); }
  function emit(name, detail) { try { window.dispatchEvent(new CustomEvent(name, { detail: detail || {} })); } catch (_) {} }
  function nowMs() { return Date.now(); }
  function pushTail(arr, item, max) { arr.push(item); if (arr.length > (max || 40)) arr.splice(0, arr.length - (max || 40)); }
  function qaLog(kind, detail) { try { pushTail(state.qa.actions, Object.assign({ kind: kind, at: nowMs() }, detail || {}), 80); } catch (_) {} }
  function notifyIgnore() { try { if (typeof window.__sparkleRefreshIgnore === 'function') window.__sparkleRefreshIgnore(); } catch (_) {} }
  function getEngineClass() { return window.FoolsRouletteEngine || null; }
  function getProps() { return window.sparkleFoolsProps || null; }
  function getCtl() { return window.sparkleExpressions || null; }
  function getMmd() { return window.sparkleMMD || null; }

  function is3dMode() {
    try { return !!(window.sparkleApp && typeof window.sparkleApp.getViewMode === 'function' && window.sparkleApp.getViewMode() === '3d'); } catch (_) { return false; }
  }
  function is3dLoaded() {
    var mmd = getMmd();
    if (!mmd || typeof mmd.playAction !== 'function') return null;
    if (!is3dMode()) return null;
    var loaded = false;
    try { loaded = !!(typeof mmd.isLoaded === 'function' && mmd.isLoaded()); } catch (_) {}
    return loaded ? mmd : null;
  }
  function currentMotionSafe() {
    var mmd = getMmd(); if (!mmd || typeof mmd.getCurrentMotion !== 'function') return null;
    try { return mmd.getCurrentMotion(); } catch (_) { return null; }
  }
  function isFoolsMotionId(id) { return /^(fools_|reflux_|celebrate_)/.test(String(id || '')); }
  function stopMotionIfOurs() {
    var cm = currentMotionSafe();
    if (cm && cm.id && isFoolsMotionId(cm.id)) {
      try { if (window.sparkleMMD && typeof window.sparkleMMD.stopMotion === 'function') window.sparkleMMD.stopMotion(); } catch (_) {}
      return true;
    }
    return false;
  }

  function showSharedToast(msg) {
    var el = $('sparkle-toast');
    if (!el) { showToast(msg, { durationMs: 2600 }); return; }
    el.textContent = String(msg || '');
    el.classList.remove('hidden');
    clearTimeout(showSharedToast._t);
    showSharedToast._t = setTimeout(function () { if (el) el.classList.add('hidden'); }, 2600);
  }

  // ─────────────────────────── Toast ───────────────────────────

  function showToast(text, opts) {
    opts = opts || {};
    var msg = String(text == null ? '' : text).trim();
    if (!msg) return;
    var item = { text: msg, durationMs: Math.max(900, Number(opts.durationMs) || CFG.toastMs), tone: opts.tone || '' };
    if (opts.force) {
      // Replace whatever is on screen (and drop stale queued toasts) so this
      // message is immediately visible and becomes state.lastToast.
      toastState.queue.length = 0;
      clearTimeout(toastState.timer);
      toastState.showing = false;
      presentToast(item);
      return;
    }
    if (toastState.showing) {
      if (toastState.queue.length >= 4) toastState.queue.shift();
      toastState.queue.push(item);
      return;
    }
    presentToast(item);
  }
  function presentToast(item) {
    var el = els.toast;
    state.lastToast = item.text;
    if (!el) { toastState.showing = false; return; }
    toastState.showing = true;
    toastState.current = item.text;
    el.textContent = item.text;
    el.className = 'fools-toast' + (item.tone ? (' fools-toast--' + item.tone) : '');
    el.classList.remove('hidden');
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(toastState.timer);
    toastState.timer = setTimeout(function () {
      toastState.showing = false;
      el.classList.remove('show');
      el.classList.add('hidden');
      var next = toastState.queue.shift();
      if (next && state.panelOpen) presentToast(next); else toastState.queue.length = 0;
    }, item.durationMs);
  }
  function clearToasts() {
    toastState.queue.length = 0; toastState.showing = false; clearTimeout(toastState.timer);
    if (els.toast) { els.toast.classList.add('hidden'); els.toast.classList.remove('show'); }
  }

  // ─────────────────────────── Timers / sleep / motion waiters ───────────────────────────

  function later(fn, ms, token) {
    if (token != null && token !== state.runToken) return 0;
    var id = setTimeout(function () {
      pendingTimers.delete(id);
      if (token != null && token !== state.runToken) return;
      try { fn(); } catch (e) { console.warn('[Fools] timer error:', e && e.message ? e.message : e); }
    }, Math.max(0, Number(ms) || 0));
    pendingTimers.add(id);
    return id;
  }
  function sleep(ms, token) {
    return new Promise(function (resolve) {
      if (token !== state.runToken) { resolve(false); return; }
      var rec = { id: 0, resolve: resolve };
      rec.id = setTimeout(function () {
        var idx = pendingSleeps.indexOf(rec);
        if (idx >= 0) pendingSleeps.splice(idx, 1);
        pendingTimers.delete(rec.id);
        resolve(token === state.runToken);
      }, Math.max(0, Number(ms) || 0));
      pendingTimers.add(rec.id);
      pendingSleeps.push(rec);
    });
  }
  function cancelTimers() {
    pendingTimers.forEach(function (id) { clearTimeout(id); });
    pendingTimers.clear();
    var arr = pendingSleeps.splice(0);
    arr.forEach(function (rec) { try { rec.resolve(false); } catch (_) {} });
  }
  function alive(token) { return token === state.runToken && !!state.panelOpen; }

  function resolveShuffleWaiters(ok, why) {
    var arr = shuffleWaiters.splice(0);
    arr.forEach(function (w) { try { w.finish(!!ok, why || 'cancelled'); } catch (_) {} });
  }
  // Resolves true when the props' 3D preview-shuffle animation reports done,
  // false on timeout / cancel. Never hangs even if the 3D props are unavailable.
  function waitShuffleDone(token, timeoutMs) {
    return new Promise(function (resolve) {
      if (token !== state.runToken) { resolve(false); return; }
      var settled = false;
      var w = {
        finish: function (ok) {
          if (settled) return;
          settled = true;
          clearTimeout(w.timer); pendingTimers.delete(w.timer);
          var idx = shuffleWaiters.indexOf(w); if (idx >= 0) shuffleWaiters.splice(idx, 1);
          resolve(!!ok);
        }
      };
      w.timer = setTimeout(function () { w.finish(false); }, Math.max(200, Number(timeoutMs) || 0));
      pendingTimers.add(w.timer);
      shuffleWaiters.push(w);
    });
  }

  function resolveShakeWaiters(ok, why) {
    var arr = shakeWaiters.splice(0);
    arr.forEach(function (w) { try { w.finish(!!ok, why || 'cancelled'); } catch (_) {} });
  }
  // Resolves true when the props' ABV-reroll shake reports done, false on
  // timeout / cancel. Never hangs even if the 3D props are unavailable.
  function waitShakeDone(token, timeoutMs) {
    return new Promise(function (resolve) {
      if (token !== state.runToken) { resolve(false); return; }
      var settled = false;
      var w = {
        finish: function (ok) {
          if (settled) return;
          settled = true;
          clearTimeout(w.timer); pendingTimers.delete(w.timer);
          var idx = shakeWaiters.indexOf(w); if (idx >= 0) shakeWaiters.splice(idx, 1);
          resolve(!!ok);
        }
      };
      w.timer = setTimeout(function () { w.finish(false); }, Math.max(200, Number(timeoutMs) || 0));
      pendingTimers.add(w.timer);
      shakeWaiters.push(w);
    });
  }

  function getSlotCount() {
    var E = getEngineClass();
    return (E && E.SLOT_COUNT) ? E.SLOT_COUNT : 3;
  }

  function resolvePreviewWaiters(ok) {
    var arr = previewHoldWaiters.splice(0);
    arr.forEach(function (w) { try { w.finish(!!ok); } catch (_) {} });
  }
  function waitPreviewRelease(token) {
    return new Promise(function (resolve) {
      if (token !== state.runToken) { resolve(false); return; }
      var settled = false;
      var w = {
        finish: function (ok) {
          if (settled) return;
          settled = true;
          clearTimeout(w.timer); pendingTimers.delete(w.timer);
          var idx = previewHoldWaiters.indexOf(w); if (idx >= 0) previewHoldWaiters.splice(idx, 1);
          resolve(!!ok);
        }
      };
      w.timer = setTimeout(function () { w.finish(false); }, 120000);
      pendingTimers.add(w.timer);
      previewHoldWaiters.push(w);
    });
  }
  function debugHoldPreview(flag) {
    debugPreviewHold = !!flag;
    if (!debugPreviewHold) resolvePreviewWaiters(true);
    return debugPreviewHold;
  }

  function resolveMotionWaiters(ok, why) {
    var arr = motionWaiters.splice(0);
    arr.forEach(function (w) { try { w.finish(!!ok, why || 'cancelled'); } catch (_) {} });
  }
  function makeMotionWaiter(motionId, token, timeoutMs) {
    var w = { motionId: String(motionId || ''), token: token, resolved: false, timer: 0, finish: null, promise: null };
    w.promise = new Promise(function (resolve) {
      w.finish = function (ok, why) {
        if (w.resolved) return;
        w.resolved = true;
        clearTimeout(w.timer);
        var i = motionWaiters.indexOf(w);
        if (i >= 0) motionWaiters.splice(i, 1);
        state.lastMotionWait = { motionId: w.motionId, ok: !!ok, why: why || '', at: nowMs() };
        resolve(!!ok);
      };
      if (token !== state.runToken) { w.resolved = true; resolve(false); return; }
      motionWaiters.push(w);
      w.timer = setTimeout(function () { w.finish(false, 'timeout'); }, Math.max(1200, Number(timeoutMs) || 8000));
    });
    return w;
  }

  // ─────────────────────────── Expressions ───────────────────────────

  function resolveExpr(id) {
    var raw = String(id == null ? '' : id).trim();
    if (!raw) return '';
    if (EXPR_ALIAS[raw]) raw = EXPR_ALIAS[raw];
    if (!/^Exp_\d{2}_[A-Za-z0-9_]+$/.test(raw)) return '';
    return raw;
  }
  function applyFoolsExpression(expressionId, opts) {
    opts = opts || {};
    var id = resolveExpr(expressionId);
    if (!id) return false;
    var source = opts.source || 'fools';
    if (state.celebration && state.celebration.active && String(source).indexOf('celebrate') !== 0) return false;
    var ctl = getCtl();
    var ok = false;
    try {
      if (ctl && typeof ctl.setExpression === 'function' &&
          (typeof ctl.isFaceRigReady !== 'function' || ctl.isFaceRigReady())) {
        var setOpts = { intensity: 1, fadeMs: (opts.fadeMs !== undefined && opts.fadeMs !== null) ? opts.fadeMs : 200, holdMs: (opts.holdMs !== undefined) ? opts.holdMs : null, source: source };
        var mmdSet = getMmd();
        var res = null;
        if (mmdSet && typeof mmdSet.setExpression === 'function' &&
            typeof mmdSet.getExpressionController === 'function' && mmdSet.getExpressionController() === ctl) {
          res = mmdSet.setExpression(id, setOpts);
        }
        if (!res) res = ctl.setExpression(id, setOpts);
        if (res) ok = true;
      }
    } catch (_) { ok = false; }
    if (!ok) {
      try {
        var mmd = getMmd();
        if (is3dLoaded() && mmd && typeof mmd.triggerExpression === 'function') {
          mmd.triggerExpression(id, { holdMs: null, fadeMs: opts.fadeMs, source: source, manual: true });
          ok = true;
        }
      } catch (_) {}
    }
    if (ok) {
      state.currentExpr = { id: id, source: source, at: nowMs() };
      emit('sparkle:fools-expression', { id: id, source: source, at: state.currentExpr.at });
    }
    return ok;
  }
  function applyCelebrationExpr(expressionId) {
    var id = resolveExpr(expressionId);
    if (!id) return false;
    var ok = false;
    try {
      var ctl = getCtl();
      if (ctl && typeof ctl.setExpression === 'function' &&
          (typeof ctl.isFaceRigReady !== 'function' || ctl.isFaceRigReady())) {
        var setOpts = { intensity: 1, fadeMs: 200, holdMs: null, source: 'celebrate:fools' };
        var mmdSet = getMmd(), res = null;
        if (mmdSet && typeof mmdSet.setExpression === 'function' &&
            typeof mmdSet.getExpressionController === 'function' && mmdSet.getExpressionController() === ctl) {
          res = mmdSet.setExpression(id, setOpts);
        }
        if (!res) res = ctl.setExpression(id, setOpts);
        ok = !!res;
      }
    } catch (_) { ok = false; }
    if (!ok) {
      try {
        var mmd = getMmd();
        if (is3dLoaded() && mmd && typeof mmd.triggerExpression === 'function') {
          mmd.triggerExpression(id, { holdMs: null, fadeMs: 200, source: 'celebrate:fools', manual: true });
          ok = true;
        }
      } catch (_) {}
    }
    if (ok) {
      state.currentExpr = { id: id, source: 'celebrate:fools', at: nowMs() };
      emit('sparkle:fools-expression', { id: id, source: 'celebrate:fools', at: state.currentExpr.at });
    }
    return ok;
  }

  // ─────────────────────────── Hearts (shared affectionHearts) ───────────────────────────

  function readHearts() {
    try {
      var raw = window.localStorage ? window.localStorage.getItem(CFG.heartsStorageKey) : null;
      var n = parseInt(raw, 10);
      if (isFinite(n) && n >= 0) return n;
    } catch (_) {}
    return CFG.heartsDefault || 0;
  }
  function writeHearts(v) { try { if (window.localStorage) window.localStorage.setItem(CFG.heartsStorageKey, String(v)); } catch (_) {} }
  function renderHearts() {
    if (els.hearts) els.hearts.textContent = String(state.hearts | 0);
    if (els.heartPill) els.heartPill.setAttribute('aria-label', 'Số tim yêu thích: ' + (state.hearts | 0));
  }
  function showHeartGain(amount) {
    if (!(amount > 0)) return;
    var pill = $('rps-heart-pill'), floatEl = $('rps-hearts-float');
    if (pill) {
      pill.classList.remove('rps-bump'); void pill.offsetWidth; pill.classList.add('rps-bump');
      clearTimeout(showHeartGain._bump);
      showHeartGain._bump = setTimeout(function () { pill.classList.remove('rps-bump'); }, 720);
    }
    if (floatEl) {
      floatEl.textContent = '+' + amount + ' ❤️';
      floatEl.classList.remove('hidden', 'rps-float-run'); void floatEl.offsetWidth; floatEl.classList.add('rps-float-run');
      clearTimeout(showHeartGain._float);
      showHeartGain._float = setTimeout(function () { floatEl.classList.add('hidden'); floatEl.classList.remove('rps-float-run'); }, 1250);
    }
  }
  function setHearts(n) {
    var v = Math.max(0, Math.floor(Number(n) || 0));
    state.hearts = v; writeHearts(v); renderHearts(); emit('sparkle:rps-hearts', { hearts: v }); return v;
  }
  function resetHearts() { return setHearts(CFG.heartsDefault || 0); }
  function addHearts(delta) {
    var d = Math.floor(Number(delta) || 0);
    if (!d) return 0;
    var next = Math.max(0, (state.hearts | 0) + d);
    var applied = next - (state.hearts | 0);
    state.hearts = next; writeHearts(next); renderHearts();
    if (applied > 0) showHeartGain(applied);
    emit('sparkle:rps-hearts', { hearts: next, delta: applied });
    return applied;
  }

  // ─────────────────────────── Outfit / reward helpers ───────────────────────────

  function getOutfitPanel() { return window.SparxieOutfitPanel || null; }
  function getPieceLabel(piece, family) {
    var panel = getOutfitPanel();
    if (panel && typeof panel.getPieceLabel === 'function') {
      try { var lbl = panel.getPieceLabel(piece, family); if (lbl) return lbl; } catch (_) {}
    }
    try {
      var cmd = window.sparkleOutfitCommands;
      if (cmd && typeof cmd.getAliases === 'function') {
        var map = (cmd.getAliases() || {}).pieces || {};
        if (map[piece]) return map[piece];
      }
    } catch (_) {}
    return piece;
  }
  function getEquippedItems(outfitState) {
    var panel = getOutfitPanel();
    var st = outfitState || (panel && typeof panel.getState === 'function' ? panel.getState() : null);
    if (!st || !st.pieces) return [];
    var profile = '';
    try { profile = panel && typeof panel.getProfile === 'function' ? panel.getProfile() : ''; } catch (_) { profile = ''; }
    var families = [];
    if (st.family) families.push(st.family);
    if (profile === 'evanescia' && st.pieces.lingerie && families.indexOf('lingerie') === -1) families.push('lingerie');
    var out = [];
    families.forEach(function (fam) {
      var map = st.pieces[fam];
      if (!map || typeof map !== 'object') return;
      Object.keys(map).forEach(function (piece) {
        if (map[piece] === true) out.push({ piece: piece, family: fam, label: getPieceLabel(piece, fam) });
      });
    });
    return out;
  }
  function unequipPiece(item) {
    var panel = getOutfitPanel();
    if (!panel || typeof panel.setPiece !== 'function') return false;
    var rx = window.sparkleReactions;
    var batched = !!(rx && typeof rx.beginBatch === 'function');
    if (batched) { try { rx.beginBatch(); } catch (_) { batched = false; } }
    var ok = false;
    try {
      var before = typeof panel.getState === 'function' ? panel.getState() : null;
      var wasOn = !!(before && before.pieces && before.pieces[item.family] && before.pieces[item.family][item.piece]);
      panel.setPiece(item.piece, false, item.family);
      var after = typeof panel.getState === 'function' ? panel.getState() : null;
      var stillOn = !!(after && after.pieces && after.pieces[item.family] && after.pieces[item.family][item.piece]);
      ok = wasOn && !stillOn;
    } catch (e) { ok = false; }
    finally { if (batched) { try { rx.endBatch(); } catch (_) {} } }
    return ok;
  }
  // Trade-Back: put the returned garment straight back on the 3D model and
  // sync the outfit panel toggles (physics aborts any in-flight drop ghost).
  function reequipPiece(item) {
    var panel = getOutfitPanel();
    if (!panel || typeof panel.setPiece !== 'function' || !item || !item.piece) return false;
    var rx = window.sparkleReactions;
    var batched = !!(rx && typeof rx.beginBatch === 'function');
    if (batched) { try { rx.beginBatch(); } catch (_) { batched = false; } }
    var ok = false;
    try {
      panel.setPiece(item.piece, true, item.family);
      var after = typeof panel.getState === 'function' ? panel.getState() : null;
      ok = !!(after && after.pieces && after.pieces[item.family] && after.pieces[item.family][item.piece]);
    } catch (_) { ok = false; }
    finally { if (batched) { try { rx.endBatch(); } catch (_) {} } }
    return ok;
  }
  // v3.1 — Temporary garment toggles for the Sữa Hanabi serve VMD.
  // "Áo" (Top) and every worn underwear piece are hidden during the serve and
  // put back in finally. The toggles are fully silent: outfit-panel changes made
  // while a silent change is open neither persist to storage nor emit
  // 'sparkle:outfit-change', and the reactions layer marks these pieces as still
  // worn (temp conceal) so hiding them can never fire the cover gesture, a
  // speech line, an expression or a reminder.
  var HANABI_TOP_BY_FAMILY = {
    default: 'Top', succubus: 'Top_Bra_Belt', undead: 'DressTop', phoenix: 'BikiniTop', lunar: 'Top'
  };
  var HANABI_UNDERWEAR_BY_FAMILY = {
    default: ['Innerwear'],
    succubus: ['Skirt_Panties'],
    undead: ['Panty', 'NippleTalismans'],
    phoenix: ['BikiniBottom', 'NippleBandaids', 'VaginaBandaid'],
    lunar: ['Pants2', 'Pants3', 'Bra1', 'Bra2'],
    lingerie: ['PantyClosed', 'PantyOpen', 'Bra']
  };
  var HANABI_UNDERWEAR_RX = /^(?:Innerwear|Panty|PantyClosed|PantyOpen|Skirt_Panties|BikiniBottom|Pants\d*|Bra\d*|Bra|NippleTalismans|NippleBandaids|VaginaBandaid)$/i;

  function hanabiPieceOn(st, family, piece) {
    return !!(st && st.pieces && st.pieces[family] && st.pieces[family][piece] === true);
  }
  function collectHanabiUnderwearItems(st) {
    // Currently worn underwear for the active outfit family (plus lingerie for
    // the evanescia profile, where lingerie can show alongside Lunar pieces).
    var out = [];
    if (!st || !st.pieces) return out;
    var fam = st.family || 'default';
    var fams = [fam];
    if (fam !== 'lingerie') {
      try {
        var panel = getOutfitPanel();
        if (panel && typeof panel.getProfile === 'function' && panel.getProfile() === 'evanescia') {
          if (fams.indexOf('lingerie') === -1) fams.push('lingerie');
        }
      } catch (_) {}
    }
    var seen = {};
    fams.forEach(function (f) {
      var map = st.pieces[f];
      if (!map || typeof map !== 'object') return;
      var known = HANABI_UNDERWEAR_BY_FAMILY[f] || [];
      Object.keys(map).forEach(function (piece) {
        if (map[piece] !== true) return;
        if (known.indexOf(piece) === -1 && !HANABI_UNDERWEAR_RX.test(piece)) return;
        var key = f + '::' + piece;
        if (seen[key]) return;
        seen[key] = true;
        out.push({ family: f, piece: piece });
      });
    });
    return out;
  }
  function setPieceSilent(item, on) {
    var panel = getOutfitPanel();
    if (!panel || typeof panel.setPiece !== 'function' || !item || !item.piece) return false;
    var phys = window.SparkleHairClothPhysics;
    var prevHook = (phys && typeof phys.onOutfitApplied === 'function') ? phys.onOutfitApplied : null;
    if (phys && prevHook) { try { phys.onOutfitApplied = function () {}; } catch (_) {} }
    var silent = typeof panel.beginSilentChange === 'function';
    if (silent) { try { panel.beginSilentChange(); } catch (_) { silent = false; } }
    var rx = window.sparkleReactions;
    var batched = !!(rx && typeof rx.beginBatch === 'function');
    if (batched) { try { rx.beginBatch(); } catch (_) { batched = false; } }
    try { panel.setPiece(item.piece, !!on, item.family); } catch (e) {}
    finally {
      if (batched) { try { rx.endBatch(); } catch (_) {} }
      if (silent) { try { panel.endSilentChange(); } catch (_) {} }
      if (phys && prevHook) { try { phys.onOutfitApplied = prevHook; } catch (_) {} }
    }
    try {
      var st = typeof panel.getState === 'function' ? panel.getState() : null;
      return !!(st && st.pieces && st.pieces[item.family] && st.pieces[item.family][item.piece] === !!on);
    } catch (_) { return false; }
  }
  function holdHanabiCover(reason) {
    var mmdApi = window.sparkleMMD;
    if (!mmdApi || typeof mmdApi.setCoverHold !== 'function') { state.hanabiCoverHeld = false; return false; }
    var res = null;
    try { res = mmdApi.setCoverHold({ active: true, reason: reason || 'hanabi_milk' }); } catch (_) { res = null; }
    state.hanabiCoverHeld = true;
    var info = {
      ok: !!(res && res.active), reason: reason || 'hanabi_milk',
      hadCover: !!(res && res.hadCover), hadFace: !!(res && res.hadFace), at: nowMs()
    };
    pushTail(state.qa.hanabiMilkEvents, Object.assign({ kind: 'cover_hold' }, info), 100);
    emit('sparkle:fools-hanabi-milk', Object.assign({ phase: 'cover_hold' }, info));
    return info.ok;
  }
  function releaseHanabiCover(reason) {
    if (!state.hanabiCoverHeld) return false;
    state.hanabiCoverHeld = false;
    var mmdApi = window.sparkleMMD;
    var ok = false;
    if (mmdApi && typeof mmdApi.setCoverHold === 'function') {
      try { mmdApi.setCoverHold({ active: false }); ok = true; } catch (_) { ok = false; }
    }
    var info = { ok: ok, reason: reason || '', at: nowMs() };
    pushTail(state.qa.hanabiMilkEvents, Object.assign({ kind: 'cover_released' }, info), 100);
    emit('sparkle:fools-hanabi-milk', Object.assign({ phase: 'cover_released' }, info));
    return ok;
  }
  function beginHanabiTempConceal(items) {
    var rx = window.sparkleReactions;
    if (!rx || typeof rx.beginTempConceal !== 'function') { state.hanabiTempConcealHeld = false; return false; }
    try { rx.beginTempConceal(items || []); state.hanabiTempConcealHeld = true; return true; }
    catch (_) { state.hanabiTempConcealHeld = false; return false; }
  }
  function endHanabiTempConceal() {
    if (!state.hanabiTempConcealHeld) return false;
    state.hanabiTempConcealHeld = false;
    var rx = window.sparkleReactions;
    if (rx && typeof rx.endTempConceal === 'function') {
      try { rx.endTempConceal(); return true; } catch (_) { return false; }
    }
    return false;
  }
  function restoreHanabiTop(reason) {
    if (!state.hanabiTopTempOff) return false;
    state.hanabiTopTempOff = false;
    var fam = state.hanabiTopFamily || 'default';
    var piece = state.hanabiTopPiece || HANABI_TOP_BY_FAMILY[fam] || 'Top';
    state.hanabiTopFamily = ''; state.hanabiTopPiece = '';
    var ok = setPieceSilent({ piece: piece, family: fam }, true);
    pushTail(state.qa.hanabiMilkEvents, { kind: 'top_restored', ok: ok, family: fam, piece: piece, reason: reason || '', at: nowMs() }, 100);
    emit('sparkle:fools-hanabi-milk', { phase: 'top_restored', ok: ok, family: fam, piece: piece, reason: reason || '', at: nowMs() });
    state.takenSig = ''; state.cardsSig = '';
    return ok;
  }
  function restoreHanabiUnderwear(reason) {
    var items = (state.hanabiUnderwearItems || []).slice();
    if (!state.hanabiUnderwearTempOff && !items.length) {
      state.hanabiUnderwearTempOff = false; state.hanabiUnderwearItems = [];
      return false;
    }
    var restored = [], failed = [];
    items.forEach(function (it) {
      var ok = setPieceSilent({ piece: it.piece, family: it.family }, true);
      if (ok) restored.push({ family: it.family, piece: it.piece });
      else failed.push({ family: it.family, piece: it.piece });
    });
    var allOk = items.length > 0 && failed.length === 0;
    state.hanabiUnderwearTempOff = failed.length > 0;
    state.hanabiUnderwearItems = failed;
    var info = { ok: allOk, restored: restored, failed: failed, reason: reason || '', at: nowMs() };
    pushTail(state.qa.hanabiMilkEvents, Object.assign({ kind: 'underwear_restored' }, info), 100);
    emit('sparkle:fools-hanabi-milk', Object.assign({ phase: 'underwear_restored' }, info));
    state.takenSig = ''; state.cardsSig = '';
    return allOk;
  }
  // Puts back every temporarily removed garment, ends the temp conceal and only
  // then releases the cover hold so an active cover gesture/speech resumes after
  // the serve has fully finished. Never throws.
  function restoreHanabiTempGarments(reason) {
    var r = reason || '';
    if (state.hanabiTopTempOff) {
      try { restoreHanabiTop(r); }
      catch (_) { state.hanabiTopTempOff = false; state.hanabiTopFamily = ''; state.hanabiTopPiece = ''; }
    }
    if (state.hanabiUnderwearTempOff || (state.hanabiUnderwearItems && state.hanabiUnderwearItems.length)) {
      try { restoreHanabiUnderwear(r); }
      catch (_) { state.hanabiUnderwearTempOff = false; state.hanabiUnderwearItems = []; }
    }
    try { endHanabiTempConceal(); } catch (_) { state.hanabiTempConcealHeld = false; }
    if (state.hanabiCoverHeld) {
      try { releaseHanabiCover(r); } catch (_) { state.hanabiCoverHeld = false; }
    }
    return {
      topRestored: !state.hanabiTopTempOff,
      underwearRestored: !state.hanabiUnderwearTempOff,
      coverReleased: !state.hanabiCoverHeld
    };
  }
  function hanabiTempGarmentsPending() {
    return !!(state.hanabiTopTempOff || state.hanabiUnderwearTempOff ||
      (state.hanabiUnderwearItems && state.hanabiUnderwearItems.length) ||
      state.hanabiTempConcealHeld || state.hanabiCoverHeld);
  }
  function familyLabel(fam) {
    if (fam === 'default' || fam === 'outfit') return 'Trang phục';
    if (fam === 'accessory') return 'Phụ kiện';
    if (fam === 'lingerie') return 'Đồ lót';
    return fam ? String(fam) : '';
  }
  function garmentOwnerLabel(by) {
    if (by === 'sparxie') return 'Sparxie tự cởi';
    if (by === 'trade') return 'Trả lại';
    return 'Bạn mất';
  }
  function garmentCauseLabel(cause) {
    if (cause === 'overkill') return 'Overkill';
    if (cause === 'drink_loss') return 'Thua lượt uống';
    if (cause === 'tipsy_50') return 'Say 50%';
    if (cause === 'tipsy_75') return 'Say 75%';
    return '';
  }

  function renderRewardPicker() {
    if (!els.rewardList) return;
    els.rewardList.innerHTML = '';
    state.pickerItems.forEach(function (item) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'rps-reward-item';
      b.setAttribute('data-fools-piece', item.piece); b.setAttribute('data-fools-family', item.family);
      b.title = 'Cởi ' + item.label + ' để trao cho nhân vật';
      var ico = document.createElement('span'); ico.className = 'rps-reward-item-ico'; ico.setAttribute('aria-hidden', 'true'); ico.textContent = '👗';
      var name = document.createElement('span'); name.className = 'rps-reward-item-name'; name.textContent = item.label;
      var hint = document.createElement('span'); hint.className = 'rps-reward-item-hint'; hint.textContent = 'Trao';
      b.appendChild(ico); b.appendChild(name); b.appendChild(hint);
      els.rewardList.appendChild(b);
    });
  }
  function hideRewardPicker() {
    state.pickerItems = [];
    if (els.rewardList) els.rewardList.innerHTML = '';
    if (els.reward) els.reward.classList.add('hidden');
    if (els.rewardSkip) els.rewardSkip.disabled = false;
  }
  function plainItems(list) { return (list || []).map(function (x) { return { piece: x.piece, family: x.family, label: x.label }; }); }

  // ─────────────────────────── Speech queue (sequential, non-overlapping) ───────────────────────────

  function splitExpTag(text) {
    var raw = String(text == null ? '' : text);
    var api = window.SparkleExpressionTags;
    if (api && typeof api.parse === 'function') {
      try { var p = api.parse(raw); return { clean: p.clean, exp: p.exp || '', tags: p.tags || [] }; } catch (_) {}
    }
    if (raw.indexOf('[') === -1) return { clean: raw.trim(), exp: '', tags: [] };
    var tags = [];
    var replaced = raw.replace(/\[\s*exp\s*:\s*([A-Za-z0-9_]+)\s*\]/gi, function (_m, id) { if (id) tags.push(id); return ''; });
    if (!tags.length) return { clean: raw.trim(), exp: '', tags: [] };
    var clean = replaced.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([,.!?;:…])/g, '$1').replace(/\s+\n/g, '\n').trim();
    return { clean: clean, exp: tags[0], tags: tags };
  }
  function stripMarkdownForSpeech(raw) {
    var s = splitExpTag(raw).clean;
    return String(s || '')
      .replace(/```[a-zA-Z0-9_-]*\s?/g, '').replace(/```/g, '')
      .replace(/^\s{0,3}#{1,6}\s+/gm, '').replace(/^\s{0,3}>\s?/gm, '')
      .replace(/^\s{0,3}[-*+•]\s+/gm, '').replace(/^\s*\d+[.)]\s+/gm, '')
      .replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1').replace(/`([^`]+)`/g, '$1')
      .replace(/[*_`#>~|]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function pickLine(key) {
    var arr = LINES[key];
    if (!arr || !arr.length) return null;
    var idx = 0;
    if (arr.length > 1) { idx = Math.floor(Math.random() * arr.length); if (idx === lastLineIdx[key]) idx = (idx + 1) % arr.length; }
    lastLineIdx[key] = idx;
    return arr[idx];
  }
  function enqueueLine(key, opts) {
    opts = opts || {};
    var base = opts.text ? { t: opts.text, e: opts.expression, emo: opts.emotion } : pickLine(key);
    if (!base) return null;
    var clean = stripMarkdownForSpeech(base.t);
    if (!clean) return null;
    var expr = resolveExpr(opts.expression || base.e) || CFG.expr.playful;
    var item = {
      key: key || 'line', gen: speech.gen, text: clean,
      speech: stripMarkdownForSpeech(opts.speech || base.t) || clean,
      expression: expr, emotion: opts.emotion || base.emo || 'default_playful',
      isolateExpression: !!opts.isolateExpression, queuedAt: nowMs()
    };
    speech.queue.push(item);
    if (speech.queue.length > 8) speech.queue.splice(0, speech.queue.length - 8);
    state.lastDialogue = { key: item.key, text: item.text, speech: item.speech, expression: item.expression, emotion: item.emotion, status: 'queued', at: item.queuedAt };
    emit('sparkle:fools-dialogue', { phase: 'queued', key: item.key, text: item.text, expression: item.expression, emotion: item.emotion, at: item.queuedAt });
    pumpSpeechQueue();
    return item;
  }
  function pumpSpeechQueue() {
    if (speech.active) return;
    var item = speech.queue.shift();
    if (!item) return;
    if (item.gen !== speech.gen) { pumpSpeechQueue(); return; }
    speech.active = item;
    item.startedAt = nowMs();
    var ended = false;
    var app = window.sparkleApp;
    function finish(reason) {
      if (ended) return;
      ended = true; clearTimeout(speech.timer); speech.timer = 0; item.endedAt = nowMs();
      if (speech.active === item) speech.active = null;
      pushTail(state.qa.speech, { phase: 'end', key: item.key, reason: reason || 'ended', startedAt: item.startedAt, endedAt: item.endedAt, durationMs: item.endedAt - item.startedAt }, 60);
      if (state.lastDialogue && state.lastDialogue.at === item.queuedAt) { state.lastDialogue.status = 'ended'; state.lastDialogue.endedAt = item.endedAt; }
      emit('sparkle:fools-dialogue', { phase: 'ended', key: item.key, text: item.text, reason: reason || 'ended', at: item.endedAt });
      if (item.gen === speech.gen) pumpSpeechQueue();
    }
    var est = Math.max(1800, Math.min(14000, 1100 + item.text.length * 58));
    speech.timer = setTimeout(function () {
      if (speech.active !== item) return;
      try { if (app && typeof app.isSpeaking === 'function' && app.isSpeaking() && typeof app.stopSpeech === 'function') app.stopSpeech({ keepQueue: false }); } catch (_) {}
      finish('timeout');
    }, est + 1600);
    try {
      if (app && typeof app.isSpeaking === 'function' && typeof app.stopSpeech === 'function') {
        try { if (app.isSpeaking()) app.stopSpeech({ keepQueue: false }); } catch (_) {}
      }
      if (!app || typeof app.sayLine !== 'function') { setTimeout(function () { finish('no_tts'); }, Math.min(1800, 500 + item.text.length * 12)); return; }
      var entryId = app.sayLine(item.text, {
        speech: item.speech, expression: item.expression, emotion: item.emotion,
        subtitle: true, appendToChat: false, speak: true,
        onStart: function () {
          if (ended || speech.active !== item) return;
          item.spokeAt = nowMs();
          if (!item.isolateExpression && !(state.celebration && state.celebration.active)) {
            applyFoolsExpression(item.expression, { fadeMs: 180, holdMs: null, source: 'fools:speech:' + item.key });
          }
          state.lastDialogue = { key: item.key, text: item.text, speech: item.speech, expression: item.expression, emotion: item.emotion, status: 'spoken', at: item.startedAt, spokeAt: item.spokeAt };
          pushTail(state.qa.speech, { phase: 'start', key: item.key, text: item.text, expression: item.expression, emotion: item.emotion, at: item.spokeAt, entryId: entryId }, 60);
          emit('sparkle:fools-dialogue', { phase: 'spoken', key: item.key, text: item.text, expression: item.expression, emotion: item.emotion, at: item.spokeAt });
        },
        onEnd: function () { finish('ended'); }
      });
      if (entryId == null) finish('rejected');
    } catch (e) {
      console.warn('[Fools] Không phát được câu thoại:', e && e.message ? e.message : e);
      finish('error');
    }
  }
  function stopFoolsSpeech() {
    speech.gen++; speech.queue.length = 0;
    var act = speech.active; speech.active = null;
    clearTimeout(speech.timer); speech.timer = 0;
    try { if (window.sparkleApp && typeof window.sparkleApp.stopSpeech === 'function') window.sparkleApp.stopSpeech({ keepQueue: false }); } catch (_) {}
    if (act) pushTail(state.qa.speech, { phase: 'abort', key: act.key, at: nowMs() }, 60);
  }

  // ─────────────────────────── VMD preload ───────────────────────────

  function preloadFoolsVmds() {
    var mmd = getMmd();
    if (!mmd || typeof mmd.preloadAction !== 'function') return;
    try { if (typeof mmd.isLoaded === 'function' && !mmd.isLoaded()) return; } catch (_) { return; }
    var urls = [CFG.vmd.cheers, CFG.vmd.sip, CFG.vmd.ruleChange, CFG.vmd.teaseLean, CFG.vmd.overdrunk, CFG.vmd.tipsyIdle, CFG.vmd.hanabiMilk];
    try {
      var vc = window.SparkleVmdConfig;
      if (vc && typeof vc.getCelebration === 'function') {
        ['smugTease', 'fistPump', 'blowKiss'].forEach(function (name) {
          var c = vc.getCelebration(name); if (c && c.vmdUrl) urls.push(c.vmdUrl);
        });
      }
    } catch (_) {}
    urls.forEach(function (url) {
      if (!url) return;
      try { var p = mmd.preloadAction(url); if (p && typeof p.then === 'function') p.then(function () {}, function () {}); } catch (_) {}
    });
  }

  // ─────────────────────────── Tipsy idle loop (>= 50% Sparxie Intoxication) ───────────────────────────

  function shouldTipsyIdle(snap) {
    return !!(snap && snap.sparxieMax > 0 && snap.sparxieIntox >= snap.sparxieMax * (CFG.tipsyIdlePercent / 100));
  }
  function maybeStartTipsyIdle() {
    if (!state.panelOpen || !state.matchActive || state.busy || state.flow !== 'pick') return false;
    if (!engine || engine.state !== 'PLAYER_PICK') return false;
    var snap = engine.getSnapshot();
    if (!shouldTipsyIdle(snap)) return false;
    var mmd = is3dLoaded();
    if (!mmd) return false;
    var cm = currentMotionSafe();
    if (cm && cm.id && String(cm.id).indexOf('fools_tipsy_idle_') === 0 && cm.loop) { state.tipsyIdleActive = true; return true; }
    if (cm && cm.id && cm.status && cm.status !== 'idle' && String(cm.id).indexOf('fools_tipsy_idle_') !== 0) return false;
    var id = 'fools_tipsy_idle_' + (++state.seq);
    state.tipsyIdleActive = true;
    state.tipsyIdleMotionId = id;
    try {
      var p = mmd.playAction({ id: id, name: 'Ly Rượu — Say lắc lư', vmd: CFG.vmd.tipsyIdle, loop: true, hold: false, fadeMs: 220 });
      if (p && typeof p.catch === 'function') p.catch(function () { if (state.tipsyIdleMotionId === id) state.tipsyIdleActive = false; });
    } catch (_) { state.tipsyIdleActive = false; return false; }
    pushTail(state.qa.actions, { kind: 'tipsy_idle_start', motionId: id, sparxieIntox: snap.sparxieIntox, sparxieMax: snap.sparxieMax, at: nowMs() }, 80);
    emit('sparkle:fools-tipsy-idle', { active: true, motionId: id, percent: snap.sparxiePercent, at: nowMs() });
    return true;
  }
  function stopTipsyIdle(reason) {
    var was = state.tipsyIdleActive;
    var cm = currentMotionSafe();
    var isLoop = !!(cm && cm.id && String(cm.id).indexOf('fools_tipsy_idle_') === 0);
    state.tipsyIdleActive = false;
    if (isLoop) { try { var mmd = getMmd(); if (mmd && typeof mmd.stopMotion === 'function') mmd.stopMotion(); } catch (_) {} }
    if (was || isLoop) {
      pushTail(state.qa.actions, { kind: 'tipsy_idle_stop', reason: reason || '', at: nowMs() }, 80);
      emit('sparkle:fools-tipsy-idle', { active: false, reason: reason || '', at: nowMs() });
    }
    return was || isLoop;
  }

  // Cancel every async sequence / timer / speech line / celebration and park flow.
  function cancelRun(reason) {
    state.runToken++;
    cancelTimers();
    resolveMotionWaiters(false, reason || 'cancelled');
    resolveShuffleWaiters(false, reason || 'cancelled');
    resolveShakeWaiters(false, reason || 'cancelled');
    resolvePreviewWaiters(false);
    // Cancel any open v3 modals/flow waiters (garment pick / trade-back / reroll).
    if (state.garmentPickOpen || garmentPickWaiter) {
      var gw = garmentPickWaiter; garmentPickWaiter = null;
      state.garmentPickOpen = false; state.garmentPickBusy = false; state.garmentPickItems = [];
      if (els.garmentModal) els.garmentModal.classList.add('hidden');
      if (els.garmentList) els.garmentList.innerHTML = '';
      if (gw && typeof gw.resolve === 'function') { try { gw.resolve({ ok: false, reason: reason || 'cancelled' }); } catch (_) {} }
    }
    if (state.tradeBackOpen || tradeBackWaiter) {
      var tw = tradeBackWaiter; tradeBackWaiter = null;
      state.tradeBackOpen = false; state.tradeBackChoosing = false; state.tradeBackOffer = null;
      if (els.tradeBackModal) els.tradeBackModal.classList.add('hidden');
      if (tw && typeof tw.resolve === 'function') { try { tw.resolve({ ok: false, reason: reason || 'cancelled' }); } catch (_) {} }
    }
    // v3.1: close the Sữa Hanabi offer modal, release its waiter, clear the
    // Hanabi props timeline and put back the temporarily removed "Áo".
    if (state.hanabiMilkOpen || hanabiMilkWaiter || state.hanabiMilkBusy) {
      var hw = hanabiMilkWaiter; hanabiMilkWaiter = null;
      state.hanabiMilkOpen = false; state.hanabiMilkChoosing = false; state.hanabiMilkBusy = false; state.hanabiMilkSig = '';
      if (els.hanabiModal) els.hanabiModal.classList.add('hidden');
      if (hw && typeof hw.resolve === 'function') { try { hw.resolve({ ok: false, accepted: false, reason: reason || 'cancelled' }); } catch (_) {} }
    }
    try { var prH = getProps(); if (prH && typeof prH.clearHanabiTimeline === 'function') prH.clearHanabiTimeline(); } catch (_) {}
    if (hanabiTempGarmentsPending()) { try { restoreHanabiTempGarments(reason || 'cancel'); } catch (_) { state.hanabiTopTempOff = false; state.hanabiUnderwearTempOff = false; state.hanabiUnderwearItems = []; state.hanabiTempConcealHeld = false; state.hanabiCoverHeld = false; } }
    state.abvRerolling = false;
    // A frozen QA shake must be released so the props never stay stuck mid-flight.
    try {
      var pr = getProps();
      if (pr && typeof pr.isShaking === 'function' && pr.isShaking() && typeof pr.finishShake === 'function') pr.finishShake(true);
    } catch (_) {}
    stopFoolsSpeech();
    try {
      if (state.celebration && state.celebration.source === 'wager' && window.sparkleWager &&
          typeof window.sparkleWager.cancelCelebration === 'function') {
        window.sparkleWager.cancelCelebration({ reason: reason || 'fools_cancel', gameType: 'fools', restore: false });
      }
    } catch (_) {}
    state.celebration = null;
    state.busy = false;
    state.flow = 'idle';
    state.targeting = null;
    state.cheerCtx = null;
    state.preview = null;
    state.tipsyIdleActive = false;
    state.rewardWait = false;
    state.rewardApplying = false;
  }

  // ─────────────────────────── Panel positioning / drag ───────────────────────────

  function applyPanelPos(left, top) {
    var panel = els.panel;
    if (!panel) return { left: 0, top: 0 };
    var vw = window.innerWidth || 1920, vh = window.innerHeight || 1080;
    var pw = panel.offsetWidth || 372, ph = panel.offsetHeight || 560;
    var cl = Math.min(Math.max(12, Math.round(Number(left) || 0)), Math.max(12, vw - pw - 12));
    var ct = Math.min(Math.max(64, Math.round(Number(top) || 0)), Math.max(64, vh - ph - 12));
    panel.style.left = cl + 'px'; panel.style.top = ct + 'px';
    return { left: cl, top: ct };
  }
  function positionPanel() {
    var panel = els.panel;
    if (!panel || panel.classList.contains('hidden')) return;
    if (userPos) { userPos = applyPanelPos(userPos.left, userPos.top); return; }
    var vw = window.innerWidth || 1920, vh = window.innerHeight || 1080;
    var pw = panel.offsetWidth || 372, ph = panel.offsetHeight || 560;
    var left = vw - pw - 24;
    var top = Math.max(64, (vh - ph) / 2 - 30);
    var bounds = null;
    try {
      var app = window.sparkleApp;
      var av = app && typeof app.getActiveAvatar === 'function' ? app.getActiveAvatar() : null;
      if (av && typeof av.isVisible === 'function' && av.isVisible() && typeof av.getBoundsRect === 'function') bounds = av.getBoundsRect();
    } catch (_) {}
    if (bounds) {
      var gap = 16;
      var bodyTop = Math.max(64, bounds.top + Math.min(84, Math.max(24, bounds.height * 0.18)));
      if (vw - bounds.right >= pw + gap + 8) { left = bounds.right + gap; top = bodyTop; }
      else if (bounds.left >= pw + gap + 8) { left = bounds.left - pw - gap; top = bodyTop; }
      else {
        left = bounds.left + bounds.width / 2 - pw / 2;
        top = bounds.top - ph - 16;
        if (top < 64) top = Math.min(vh - ph - 12, bounds.bottom + 14);
      }
    }
    left = Math.min(Math.max(12, left), Math.max(12, vw - pw - 12));
    top = Math.min(Math.max(64, top), Math.max(64, vh - ph - 12));
    ['action-panel', 'rps-panel', 'guess-panel'].forEach(function (id) {
      var other = $(id);
      if (!other || other.classList.contains('hidden') || typeof other.getBoundingClientRect !== 'function') return;
      var or = other.getBoundingClientRect();
      var overlapX = left < or.right + 8 && left + pw > or.left - 8;
      var overlapY = top < or.bottom + 8 && top + ph > or.top - 8;
      if (overlapX && overlapY) {
        var altLeft = or.left - pw - 12;
        if (altLeft >= 12) left = altLeft; else if (vw - or.right - 12 >= pw) left = or.right + 12;
      }
    });
    left = Math.min(Math.max(12, left), Math.max(12, vw - pw - 12));
    panel.style.left = Math.round(left) + 'px'; panel.style.top = Math.round(top) + 'px';
    notifyIgnore();
  }
  function bindDrag(panel) {
    var head = panel.querySelector('.rps-head');
    if (!head) return;
    head.addEventListener('pointerdown', function (e) {
      if (e.button !== undefined && e.button !== 0) return;
      var t = e.target; if (t && t.closest && t.closest('button, a, input, select, textarea, label, [role="button"], .ui-interactive')) return;
      if (!isPanelOpen()) return;
      var r = panel.getBoundingClientRect();
      dragState = { pid: e.pointerId, startX: e.clientX, startY: e.clientY, baseLeft: r.left, baseTop: r.top, moved: false };
      try { head.setPointerCapture(e.pointerId); } catch (_) {}
      panel.classList.add('dragging');
      if (e.preventDefault) e.preventDefault();
    });
    head.addEventListener('pointermove', function (e) {
      if (!dragState || e.pointerId !== dragState.pid) return;
      var dx = e.clientX - dragState.startX, dy = e.clientY - dragState.startY;
      if (!dragState.moved && Math.abs(dx) + Math.abs(dy) > 3) dragState.moved = true;
      if (!dragState.moved) return;
      userPos = applyPanelPos(dragState.baseLeft + dx, dragState.baseTop + dy);
      if (e.preventDefault) e.preventDefault();
    });
    function endDrag(e) {
      if (!dragState || (e && e.pointerId !== dragState.pid)) return;
      var pid = dragState.pid, moved = dragState.moved;
      dragState = null;
      panel.classList.remove('dragging');
      try { head.releasePointerCapture(pid); } catch (_) {}
      if (moved && userPos) userPos = applyPanelPos(userPos.left, userPos.top);
      notifyIgnore();
    }
    head.addEventListener('pointerup', endDrag);
    head.addEventListener('pointercancel', endDrag);
    head.addEventListener('lostpointercapture', function () { if (!dragState) return; dragState = null; panel.classList.remove('dragging'); if (userPos) userPos = applyPanelPos(userPos.left, userPos.top); });
    head.addEventListener('dblclick', function (e) { var t = e.target; if (t && t.closest && t.closest('button, a, input, select, textarea, label, [role="button"], .ui-interactive')) return; userPos = null; positionPanel(); });
  }

  // ─────────────────────────── Rendering helpers ───────────────────────────

  function fmtNum(n) {
    n = Number(n) || 0;
    return Math.abs(n - Math.round(n)) < 1e-9 ? String(Math.round(n)) : String(Math.round(n * 10) / 10);
  }
  function slotKindName(kind) { return kind === 'fire' ? 'Hỏa Tinh' : 'Trà Đào'; }
  function cardDef(type) {
    var E = getEngineClass();
    return (E && E.CARD_DEFS && E.CARD_DEFS[type]) || { id: type, name: type, icon: '🃏', target: 0, desc: '' };
  }
  function ruleDef(id) {
    var E = getEngineClass();
    return (E && E.RULE_DEFS && E.RULE_DEFS[id]) || { id: id, name: id, icon: '📜', tone: 'warn', desc: '' };
  }

  // Build the 3-slot view model handed to the 3D props. Hidden glasses are
  // ALWAYS the neutral Mystery model with a "?" label; true colors/ABV only
  // appear after peek / invert / when the glass is revealed during the sip.
  function buildGlassView(snap, opts) {
    opts = opts || {};
    var out = [];
    if (!snap || !snap.slots) return out;
    var selected = opts.selectedSlots || [];
    var keepSlot = (opts.keepSlot != null) ? Math.floor(Number(opts.keepSlot)) : -1;
    var keepSlots = Array.isArray(opts.keepSlots) ? opts.keepSlots : [];
    // Pre-play preview: show every glass' true kind + ABV without touching the
    // engine's revealed flags (it is shuffled back to hidden right after).
    var previewReveal = !!(state.preview && state.preview.phase === 'preview');
    snap.slots.forEach(function (s) {
      var present = !s.consumed && !s.discarded;
      var revealed = !!s.revealed || previewReveal;
      var kept = null;
      for (var k = 0; k < keepSlots.length; k++) {
        if (keepSlots[k] && Math.floor(Number(keepSlots[k].slot)) === s.slot) { kept = keepSlots[k]; break; }
      }
      if (s.slot === keepSlot && !kept) kept = { slot: s.slot, revealed: !!opts.keepRevealed };
      if (kept) {
        // Sparxie's chosen glass (and forced extra cups not yet drunk) stays on
        // the mat as neutral Mystery unless it was already revealed earlier,
        // until that stage's VMD grab beat at 0.47s.
        present = true;
        revealed = !!kept.revealed;
      }
      var entry = {
        slot: s.slot, present: present, revealed: revealed, glass: s.glass,
        abv: s.effectiveAbv, selected: selected.indexOf(s.slot) !== -1,
        preview: previewReveal && present && !kept,
        label: slotKindName(s.glass), sub: 'ABV ' + fmtNum(s.effectiveAbv),
        tone: s.glass === 'fire' ? 'fire' : 'peach'
      };
      if (revealed && s.fromRule === 'hellspirytus') entry.label = 'Hellspirytus';
      if (revealed && s.mult > 1) entry.label = slotKindName(s.glass) + ' ×' + fmtNum(s.mult);
      out.push(entry);
    });
    return out;
  }

  function targetingModeFor(snap) {
    var t = state.targeting;
    if (!t) return null;
    if (!snap || snap.state !== 'PLAYER_PICK') return null;
    var still = (snap.hand || []).some(function (c) { return c.id === t.cardId; });
    if (!still) return null;
    return { cardType: t.type, need: Math.max(0, t.need - t.chosen.length), chosen: t.chosen.slice() };
  }

  function canPickNow(snap) {
    return !!(state.panelOpen && !state.busy && !state.abvRerolling && !state.ruleModalOpen &&
      !state.garmentPickOpen && !state.tradeBackOpen && !state.hanabiMilkOpen && !state.hanabiMilkBusy &&
      state.flow === 'pick' && snap && snap.state === 'PLAYER_PICK');
  }

  // Push the current slot view + interactivity to the 3D props.
  function syncProps() {
    var props = getProps();
    if (!props || !engine) return;
    var snap = engine.getSnapshot();
    var canPick = canPickNow(snap);
    var tm = targetingModeFor(snap);
    var opts = { selectedSlots: tm ? tm.chosen : [] };
    var cc = state.cheerCtx;
    if (cc && cc.aiPicks && cc.aiPicks.length) {
      // Keep every AI glass that has not been grabbed yet visible on the mat
      // as Mystery (covers the forced extra cups of extra_cup_ai).
      var keep = [];
      for (var i = 0; i < cc.aiPicks.length; i++) {
        var p = cc.aiPicks[i];
        if (!p) continue;
        var grabbed = (cc.grabbedSlots || []).indexOf(p.slot) !== -1;
        if (!grabbed) keep.push({ slot: p.slot, revealed: !!p.wasRevealed });
      }
      opts.keepSlots = keep;
    } else if (cc && cc.aiSlot != null && !cc.handGrabbed) {
      opts.keepSlot = cc.aiSlot;
      opts.keepRevealed = !!cc.aiWasRevealed;
    }
    try { props.syncSlots(buildGlassView(snap, opts)); } catch (_) {}
    try { props.setInteractive(canPick, tm); } catch (_) {}
  }

  function updateChips(snap, canPick) {
    if (!els.pickPills) return;
    var tm = targetingModeFor(snap);
    var targeting = !!(canPick && tm && tm.need > 0);
    var pv = state.preview;
    var previewReveal = !!(pv && pv.phase === 'preview');
    var shuffling = !!(pv && pv.phase === 'shuffle');
    if (els.pickPills.classList) els.pickPills.classList.toggle('is-shuffling', shuffling);
    var children = els.pickPills.children;
    var cc = state.cheerCtx;
    for (var i = 0; i < children.length; i++) {
      var btn = children[i];
      var s = snap && snap.slots ? snap.slots[i] : null;
      var present = !!(s && !s.consumed && !s.discarded);
      var revealed = !!(s && s.revealed) || (previewReveal && present);
      if (cc && cc.aiPicks && cc.aiPicks.length) {
        // Keep Sparxie's glasses looking hidden on the chip row until each grab beat.
        for (var k = 0; k < cc.aiPicks.length; k++) {
          var pk = cc.aiPicks[k];
          if (pk && pk.slot === i && (cc.grabbedSlots || []).indexOf(i) === -1) { present = true; revealed = !!pk.wasRevealed; break; }
        }
      } else if (cc && cc.aiSlot === i && !cc.handGrabbed) {
        present = true; revealed = !!cc.aiWasRevealed;
      }
      var selected = !!(tm && tm.chosen.indexOf(i) !== -1);
      btn.className = 'fools-pick-pill ' + (!present ? 'is-empty' : (revealed ? (s.glass === 'fire' ? 'is-fire' : 'is-peach') : 'is-mystery')) +
        (previewReveal && present ? ' is-preview' : '') + (shuffling ? ' is-shuffling' : '') +
        (targeting ? ' is-targetable' : '') + (selected ? ' is-selected' : '');
      var chipsDisabled = !present || !canPick;
      btn.setAttribute('aria-disabled', chipsDisabled ? 'true' : 'false');
      btn.disabled = chipsDisabled;
      var label;
      if (!present) label = 'Đã uống';
      else if (!revealed) label = shuffling ? 'Đang xáo mâm…' : 'Ly bí ẩn — chưa lộ màu';
      else if (previewReveal) label = 'Xem trước: ' + slotKindName(s.glass) + ' — ABV ' + fmtNum(s.effectiveAbv);
      else label = slotKindName(s.glass) + ' — ABV ' + fmtNum(s.effectiveAbv);
      btn.title = label;
      btn.setAttribute('aria-label', 'Ly ' + (i + 1) + ': ' + label);
      btn.innerHTML = '';
      if (!present) {
        var em = document.createElement('span'); em.className = 'pill-name'; em.textContent = '—'; btn.appendChild(em);
      } else if (!revealed) {
        var q = document.createElement('span'); q.className = 'pill-q'; q.textContent = '?'; btn.appendChild(q);
        var nm = document.createElement('span'); nm.className = 'pill-name'; nm.textContent = 'Ly ' + (i + 1); btn.appendChild(nm);
      } else {
        var n2 = document.createElement('span'); n2.className = 'pill-name'; n2.textContent = (revealed && s.fromRule === 'hellspirytus') ? 'Hell' : slotKindName(s.glass); btn.appendChild(n2);
        var a2 = document.createElement('span'); a2.className = 'pill-abv'; a2.textContent = 'ABV ' + fmtNum(s.effectiveAbv) + (s.mult > 1 ? ' ×' + fmtNum(s.mult) : ''); btn.appendChild(a2);
      }
    }
  }

  function defaultStatus(snap) {
    var cupN = (snap && snap.cupCountPerRound) || getSlotCount();
    if (state.abvRerolling) return '🎲 Đang xáo lại nồng độ các ly trên mâm…';
    if (!snap || snap.state === 'IDLE') return 'Nhấn “Bắt đầu ván” để nạp ' + cupN + ' ly lên mâm.';
    if (state.preview && state.preview.phase === 'preview') {
      return '👀 Xem trước: ' + (snap.activeSlotCount || cupN) + ' ly sắp vào mâm — ghi nhớ số độ rồi xáo lại!';
    }
    if (state.preview && state.preview.phase === 'shuffle') {
      return '🔀 Đang xáo lại mâm… úp hết thành ly bí ẩn!';
    }
    if (snap.state === 'ROUND_LOAD') return 'Đang nạp ' + cupN + ' ly bí ẩn lên mâm…';
    if (snap.state === 'RESOLVE_CHEERS') return 'Cạn ly~! Cả hai cùng nâng ly và uống…';
    if (snap.state === 'RULE_CHANGE') return 'Luật mới đang được ban hành…';
    if (snap.state === 'MATCH_END') {
      if (snap.winner === 'player') return '🏆 Bạn thắng trận! Cảm ơn anh đã chơi cùng em~';
      return 'Sparxie thắng trận này! Nhấn “Ván mới” để phục thù nhé.';
    }
    if (snap.state === 'PLAYER_PICK') {
      if (state.targeting) {
        var def = cardDef(state.targeting.type);
        var left = Math.max(0, state.targeting.need - state.targeting.chosen.length);
        return '🎯 ' + def.name + ': nhấp ' + left + ' ly còn lại trên mâm (hoặc bấm “Hủy”).';
      }
      if (snap.activeRules && snap.activeRules.indexOf('trick_tax') !== -1) {
        return 'Nhấp thẳng vào một ly trên mâm để chọn — hoặc dùng thẻ (mỗi thẻ tốn ' + snap.cardCost + ' Xu).';
      }
      return 'Nhấp thẳng vào một ly trên mâm để chọn — dùng thẻ trước khi uống cũng được.';
    }
    return '';
  }

  function setCoinsDisplay(snap) {
    if (!els.coinsValue || !snap) return;
    var val = snap.coins | 0;
    els.coinsValue.textContent = String(val);
    if (val !== lastCoinsShown) {
      if (lastCoinsShown !== 0 || val !== 0) {
        if (els.coins) { els.coins.classList.remove('is-flash'); void els.coins.offsetWidth; els.coins.classList.add('is-flash'); }
      }
      lastCoinsShown = val;
    }
  }

  function render() {
    if (!els.panel) return;
    var snap = engine ? engine.getSnapshot() : null;
    var canPick = canPickNow(snap);
    // Targeting is only valid during the player's pick state with the card in hand.
    if (state.targeting && (!snap || snap.state !== 'PLAYER_PICK')) state.targeting = null;
    if (state.targeting && targetingModeFor(snap) === null) state.targeting = null;

    if (snap) {
      setCoinsDisplay(snap);
      if (els.roundPill) {
        els.roundPill.textContent = snap.state === 'IDLE' ? 'Chưa bắt đầu' : (snap.state === 'MATCH_END' ? 'Kết thúc • Vòng ' + snap.round : 'Vòng ' + snap.round + '/' + snap.totalRounds);
      }
      if (els.sparxieIntox) els.sparxieIntox.textContent = fmtNum(snap.sparxieIntox);
      if (els.sparxieMax) els.sparxieMax.textContent = fmtNum(snap.sparxieMax);
      if (els.playerIntox) els.playerIntox.textContent = fmtNum(snap.playerIntox);
      if (els.playerMax) els.playerMax.textContent = fmtNum(snap.playerMax);
      var pPct = snap.playerMax > 0 ? Math.min(100, (snap.playerIntox / snap.playerMax) * 100) : 0;
      var sPct = snap.sparxieMax > 0 ? Math.min(100, (snap.sparxieIntox / snap.sparxieMax) * 100) : 0;
      if (els.sparxieFill) els.sparxieFill.style.width = Math.max(0, sPct).toFixed(1) + '%';
      if (els.playerFill) els.playerFill.style.width = Math.max(0, pPct).toFixed(1) + '%';
      if (els.sparxieCol) {
        els.sparxieCol.classList.toggle('is-over', snap.sparxieIntox >= snap.sparxieMax);
        els.sparxieCol.classList.toggle('is-danger', snap.sparxieIntox >= snap.sparxieMax * 0.75 && snap.sparxieIntox < snap.sparxieMax);
      }
      if (els.playerCol) {
        els.playerCol.classList.toggle('is-over', snap.playerIntox >= snap.playerMax);
        els.playerCol.classList.toggle('is-danger', snap.playerIntox >= snap.playerMax * 0.75 && snap.playerIntox < snap.playerMax);
      }
      if (els.winsPill) {
        els.winsPill.textContent = 'Thắng vòng: Bạn ' + snap.roundWins.player + ' – ' + snap.roundWins.sparxie + ' Sparxie (cần ' + snap.roundWinTarget + ')' +
          (snap.matchWon ? ' 🏆' : '');
      }
      if (els.statePill) {
        els.statePill.textContent = STATE_LABEL[snap.state] || snap.state;
        els.statePill.setAttribute('data-state', snap.state);
      }
    }

    // Status line
    var statusText = state.statusText || (snap ? defaultStatus(snap) : '');
    if (els.status) els.status.textContent = statusText;

    // Start / restart button
    if (els.startBtn) {
      var ended = !snap || snap.state === 'IDLE' || snap.state === 'MATCH_END';
      els.startBtn.textContent = (!snap || snap.state === 'IDLE') ? '🍸 Bắt đầu ván' : (ended ? '🔁 Ván mới' : '↻ Bắt đầu lại');
      // Restart is only offered while it is safe: idle / match over / picking /
      // reward picker. It is locked while a VMD, round load or modal runs.
      els.startBtn.disabled = !!state.busy || state.ruleModalOpen || state.garmentPickOpen || state.tradeBackOpen || state.hanabiMilkOpen || state.hanabiMilkBusy || !!state.abvRerolling;
    }

    // Target bar
    var tm = targetingModeFor(snap);
    if (els.targetBar) {
      if (canPick && tm && tm.need > 0) {
        els.targetBar.classList.remove('hidden');
        var def2 = cardDef(tm.cardType);
        // targetingModeFor() already returns the REMAINING count in tm.need.
        var left = Math.max(0, tm.need);
        if (els.targetText) {
          els.targetText.textContent = '🎯 ' + def2.icon + ' ' + def2.name + ' — chọn ' + left + ' ly trên mâm' +
            (tm.chosen.length ? ' (đã chọn ' + tm.chosen.length + '/' + (tm.chosen.length + left) + ')' : '') + '.';
        }
      } else {
        els.targetBar.classList.add('hidden');
      }
    }

    // Chips
    updateChips(snap, canPick);

    // Rules
    if (els.rules) {
      els.rules.innerHTML = '';
      var rules = snap ? (snap.activeRuleDefs || []) : [];
      if (rules.length) {
        rules.forEach(function (r) {
          var chip = document.createElement('div');
          chip.className = 'fools-rule-chip is-' + (r.tone || 'warn');
          chip.setAttribute('data-rule-id', r.id);
          chip.title = r.desc || '';
          var txt = document.createElement('span');
          txt.textContent = (r.icon || '📜') + ' ';
          var b = document.createElement('b'); b.textContent = r.name; txt.appendChild(b);
          chip.appendChild(txt);
          els.rules.appendChild(chip);
        });
      }
    }

    // Cards (unlimited hand, horizontally scrolling tray + per-card sell button)
    if (els.cards) {
      var hand = snap ? (snap.hand || []) : [];
      if (els.handCount) els.handCount.textContent = 'Tổng: ' + hand.length + ' thẻ';
      var sig = hand.map(function (c) { return c.id + ':' + c.type; }).join('|') + '#' +
        (canPick ? '1' : '0') + '#' + (snap ? snap.cardCost : 0) + '#' + (snap ? snap.coins : 0) + '#' +
        (state.cardSellMode ? 'sell' : 'use') + '#' + (snap && snap.extraCupArmed ? 'armed' : '') + '#' +
        (state.targeting ? state.targeting.cardId + ':' + state.targeting.chosen.join(',') : '');
      if (state.cardsSig !== sig) {
        state.cardsSig = sig;
        els.cards.innerHTML = '';
        if (!hand.length) {
          var empty = document.createElement('div');
          empty.className = 'fools-cards-empty';
          empty.textContent = snap && snap.state === 'IDLE' ? 'Bắt đầu ván để rút 2 thẻ chiến thuật mỗi vòng.' : 'Hết thẻ rồi — chọn một ly trên mâm để cạn ly nhé.';
          els.cards.appendChild(empty);
        } else {
          hand.forEach(function (c) {
            var def = cardDef(c.type);
            var slotWrap = document.createElement('div');
            slotWrap.className = 'fools-card-slot' + (state.cardSellMode ? ' is-sell-mode' : '');
            slotWrap.setAttribute('data-card-id', c.id);
            slotWrap.setAttribute('data-card-type', c.type);
            var sellVal = (c.sell != null) ? (c.sell | 0) : (def.sell || 0);
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'fools-card fools-card--' + (CARD_ACCENT[c.type] || 'default') + (c.rarity === 'rare' ? ' is-rare' : '');
            btn.setAttribute('data-card-id', c.id);
            btn.setAttribute('data-card-type', c.type);
            btn.disabled = !canPick;
            if (!canPick) btn.classList.add('is-disabled');
            if (state.cardSellMode) btn.classList.add('is-sell-armed');
            if (state.targeting && state.targeting.cardId === c.id) btn.classList.add('is-targeting');
            if (snap && snap.trickTaxActive && (snap.coins | 0) < (snap.cardCost | 0)) btn.classList.add('is-tax-blocked');
            if (c.type === 'extra_cup_ai' && snap && snap.extraCupArmed) btn.classList.add('is-armed');
            var targetHint = def.target === 1 ? ' • chọn 1 ly' : (def.target === 2 ? ' • chọn 2 ly' : ' • dùng ngay');
            btn.title = (state.cardSellMode ? ('Bán lấy ' + sellVal + ' Xu — ') : '') + def.desc + targetHint + (snap && snap.cardCost ? ' (Thuế trò bịp: ' + snap.cardCost + ' Xu)' : '');
            var ico = document.createElement('span'); ico.className = 'fools-card-ico'; ico.setAttribute('aria-hidden', 'true'); ico.textContent = def.icon || '🃏';
            var body = document.createElement('span'); body.className = 'fools-card-body';
            var nameRow = document.createElement('span'); nameRow.className = 'fools-card-name'; nameRow.textContent = def.name;
            if (c.rarity === 'rare') { var rareEl = document.createElement('span'); rareEl.className = 'fools-card-rare'; rareEl.textContent = 'Rare'; nameRow.appendChild(rareEl); }
            if (snap && snap.cardCost > 0) { var costEl = document.createElement('span'); costEl.className = 'fools-card-cost'; costEl.textContent = '−' + snap.cardCost + ' Xu'; nameRow.appendChild(costEl); }
            var copy = document.createElement('span'); copy.className = 'fools-card-copy'; copy.textContent = def.target === 1 ? 'Chọn 1 ly' : (def.target === 2 ? 'Chọn 2 ly' : 'Dùng ngay');
            var desc = document.createElement('span'); desc.className = 'fools-card-desc'; desc.textContent = def.desc;
            body.appendChild(nameRow); body.appendChild(copy); body.appendChild(desc);
            btn.appendChild(ico); btn.appendChild(body);
            slotWrap.appendChild(btn);
            var sellBtn = document.createElement('button');
            sellBtn.type = 'button';
            sellBtn.className = 'fools-card-sell';
            sellBtn.setAttribute('data-card-sell-id', c.id);
            sellBtn.setAttribute('data-card-sell-type', c.type);
            sellBtn.textContent = 'Bán (+' + sellVal + ' Xu)';
            sellBtn.title = 'Bán ' + def.name + ' ngay để lấy ' + sellVal + ' Xu';
            sellBtn.disabled = !canPick;
            slotWrap.appendChild(sellBtn);
            els.cards.appendChild(slotWrap);
          });
        }
      }
    }

    // Panel classes
    els.panel.classList.toggle('fools-v2', true);
    els.panel.classList.toggle('fools-v3', true);
    els.panel.classList.toggle('fools-reward-open', state.flow === 'reward' && !!state.rewardWait);
    els.panel.classList.toggle('fools-match-over', !!(snap && snap.state === 'MATCH_END'));
    els.panel.classList.toggle('fools-previewing', !!(state.preview && state.preview.phase === 'preview'));
    els.panel.classList.toggle('fools-shuffling', !!(state.preview && state.preview.phase === 'shuffle'));
    els.panel.classList.toggle('fools-rerolling', !!state.abvRerolling);
    els.panel.classList.toggle('fools-sell-mode', !!state.cardSellMode);
    els.panel.classList.toggle('fools-extra-armed', !!(snap && snap.extraCupArmed));
    els.panel.classList.toggle('fools-tray-on', !!state.trayEnabled);
    if (els.reward) els.reward.classList.toggle('hidden', !(state.flow === 'reward' && !!state.rewardWait));

    // v3 tools: reroll ABV + tray toggle + sell toggle + extra badge + taken strip
    if (els.rerollBtn) {
      var rCost = snap ? (snap.abvRerollCost | 0) : 15;
      var rNext = snap ? (rCost + ((snap.constants && snap.constants.abvRerollStep) || 10)) : 25;
      var rBusy = !!state.abvRerolling || !!state.busy || !!state.preview || !!state.hanabiMilkOpen || !!state.hanabiMilkBusy;
      var rCoins = snap ? (snap.coins | 0) : 0;
      var rPick = !!(snap && snap.state === 'PLAYER_PICK' && state.flow === 'pick');
      var rCan = !!(rPick && !rBusy && rCoins >= rCost);
      els.rerollBtn.textContent = '🎲 Đổi nồng độ (Tốn ' + rCost + ' Xu)';
      els.rerollBtn.disabled = !rCan;
      els.rerollBtn.classList.toggle('is-locked', !!(rPick && !rBusy && rCoins < rCost));
      els.rerollBtn.title = rBusy ? 'Đợi lượt xáo hiện tại xong…' :
        (rCoins < rCost ? ('Không đủ Xu — cần ' + rCost + ' Xu, bạn có ' + rCoins + ' Xu') :
          ('Xáo lại ABV và loại ly của các ly còn trên mâm (ly đã soi sẽ úp lại thành bí ẩn). Lần sau: ' + rNext + ' Xu'));
      els.rerollBtn.setAttribute('data-cost', String(rCost));
    }
    if (els.trayToggle) {
      els.trayToggle.textContent = '🥃 Khay 3 ô: ' + (state.trayEnabled ? 'BẬT' : 'TẮT');
      els.trayToggle.setAttribute('aria-pressed', state.trayEnabled ? 'true' : 'false');
      var tDisabled = !!(state.busy || state.preview || state.abvRerolling || state.ruleModalOpen || state.garmentPickOpen || state.tradeBackOpen || state.hanabiMilkOpen || state.hanabiMilkBusy);
      els.trayToggle.disabled = tDisabled;
      els.trayToggle.classList.toggle('is-on', !!state.trayEnabled);
      els.trayToggle.title = state.trayEnabled ? 'Đang dùng khay roulette 3 ô (tùy chọn) — bấm để quay lại thảm bar 3 ô' : 'Đang dùng thảm bar 3 ô (khuyến nghị) — bấm để đổi sang khay roulette 3 ô';
    }
    if (els.sellToggle) {
      els.sellToggle.textContent = state.cardSellMode ? '💰 Bán thẻ: BẬT' : '💰 Bán thẻ';
      els.sellToggle.setAttribute('aria-pressed', state.cardSellMode ? 'true' : 'false');
      els.sellToggle.disabled = !canPick;
      els.sellToggle.classList.toggle('is-on', !!state.cardSellMode);
      els.sellToggle.title = state.cardSellMode ? 'Đang ở chế độ bán thẻ — nhấp vào thẻ để bán lấy Xu ngay (bấm để tắt)' : 'Bật chế độ bán thẻ: nhấp vào thẻ để bán lấy Xu ngay';
    }
    if (els.handHint) {
      els.handHint.textContent = state.cardSellMode
        ? '💰 Chế độ bán thẻ: nhấp vào thẻ (hoặc nút “Bán (+X Xu)”) để đổi ngay lấy Xu!'
        : 'Kéo ngang hàng thẻ • Bấm thẻ để dùng hoặc bấm “Bán (+X Xu)” để đổi lấy Xu ngay';
    }
    if (els.extraBadge) {
      var armed = !!(snap && snap.extraCupArmed);
      els.extraBadge.classList.toggle('hidden', !armed);
      if (armed) {
        var rem = snap ? Math.max(0, (snap.activeSlotCount || getSlotCount()) - 1) : 0;
        els.extraBadge.textContent = '🍹 Đã ép Sparxie uống thêm 1 ly — lượt này cô ấy sẽ uống liền ' + rem + ' ly còn lại!';
      }
    }
    // Taken garments strip
    if (els.taken) {
      var taken = snap ? (snap.takenGarments || []) : [];
      els.taken.classList.toggle('hidden', !taken.length);
      if (els.takenCount) els.takenCount.textContent = String(taken.length);
      var tsig = taken.map(function (g) { return (g.id || '') + ':' + g.piece + ':' + g.by; }).join('|');
      if (els.takenList && state.takenSig !== tsig) {
        state.takenSig = tsig;
        els.takenList.innerHTML = '';
        taken.forEach(function (g) {
          var pill = document.createElement('span');
          pill.className = 'fools-taken-item is-' + (g.by || 'player');
          pill.setAttribute('data-garment-piece', g.piece);
          pill.setAttribute('data-garment-by', g.by || 'player');
          pill.title = g.label + ' • ' + garmentOwnerLabel(g.by) + (g.cause ? (' • ' + garmentCauseLabel(g.cause)) : '');
          var ic = document.createElement('span'); ic.className = 'fools-taken-ico'; ic.textContent = g.by === 'sparxie' ? '💦' : '👗';
          var nm = document.createElement('span'); nm.className = 'fools-taken-name'; nm.textContent = g.label || g.piece;
          var who = document.createElement('span'); who.className = 'fools-taken-who'; who.textContent = garmentOwnerLabel(g.by);
          pill.appendChild(ic); pill.appendChild(nm); pill.appendChild(who);
          els.takenList.appendChild(pill);
        });
      }
    }
    if (els.cards && canPick) {
      // Targeting needs the hand buttons enabled even though pick is busy-free.
      Array.prototype.forEach.call(els.cards.querySelectorAll('.fools-card'), function (b) { b.disabled = false; b.classList.remove('is-disabled'); });
      Array.prototype.forEach.call(els.cards.querySelectorAll('.fools-card-sell'), function (b) { b.disabled = false; });
    }
    if (state.garmentPickOpen) renderGarmentPickModal();
    if (state.tradeBackOpen) renderTradeBackModal();
    // The offer modal is only shown while the player is choosing. During the
    // serve VMD (phase 'serving' / hanabiMilkBusy) it is hidden so the 3D
    // milking + pouring + offering animation is fully visible.
    if (state.hanabiMilkOpen && !state.hanabiMilkBusy && state.hanabiMilkPhase !== 'serving') renderHanabiMilkModal();
    else if (els.hanabiModal) els.hanabiModal.classList.add('hidden');

    syncProps();
    if (state.ruleModalOpen) renderRuleModal();
    // The panel grows/shrinks between idle, pick, rules and v3 modals; keep its
    // bottom edge inside the viewport so the card tray + sell buttons stay clickable.
    fitPanelInViewport();
    // UI geometry / overlay visibility just changed: refresh the Win32 click-through
    // hit-test immediately so newly shown modal buttons never pass clicks through.
    notifyIgnore();
  }

  function fitPanelInViewport() {
    if (!state.panelOpen || !els.panel || els.panel.classList.contains('hidden')) return;
    var vh = window.innerHeight || 900;
    var r = els.panel.getBoundingClientRect();
    if (r.height <= 0) return;
    if (r.bottom > vh - 8 || r.top < 56) {
      if (userPos) userPos = applyPanelPos(userPos.left, userPos.top);
      else positionPanel();
    }
  }

  function setStatus(text) { state.statusText = String(text || ''); if (els.status) els.status.textContent = state.statusText; }

  // ─────────────────────────── Rule Change modal ───────────────────────────

  function ruleReasonTitle(reason) {
    if (reason === 'tipsy_50') return 'Sparxie đã say 50% — Luật mới!';
    return 'Hết vòng — Luật mới cho vòng kế!';
  }

  function renderRuleModal() {
    var offer = state.ruleModal;
    if (!offer) return;
    if (els.ruleReason) els.ruleReason.textContent = ruleReasonTitle(offer.reason);
    if (els.ruleCards) {
      els.ruleCards.innerHTML = '';
      (offer.offered || []).forEach(function (r) {
        var card = document.createElement('div');
        card.className = 'fools-rule-card fools-rule-card--' + (r.tone || 'warn');
        card.setAttribute('data-rule-id', r.id);
        var head = document.createElement('div'); head.className = 'fools-rule-card-head';
        var ico = document.createElement('span'); ico.className = 'fools-rule-card-ico'; ico.setAttribute('aria-hidden', 'true'); ico.textContent = r.icon || '📜';
        var name = document.createElement('span'); name.className = 'fools-rule-card-name'; name.textContent = r.name;
        var tag = document.createElement('span'); tag.className = 'fools-rule-card-tag'; tag.textContent = offer.count > 1 ? 'Luật mới' : 'Luật cưỡng chế';
        head.appendChild(ico); head.appendChild(name); head.appendChild(tag);
        var desc = document.createElement('div'); desc.className = 'fools-rule-card-desc'; desc.textContent = r.desc || '';
        card.appendChild(head); card.appendChild(desc);
        els.ruleCards.appendChild(card);
      });
    }
    if (els.ruleCost) {
      var E = getEngineClass();
      var step = E && E.THRESHOLDS ? E.THRESHOLDS.rerollStep : 15;
      var txt = '🪙 Bạn có ' + (engine ? engine.coins : 0) + ' Xu';
      if (offer.rerollable) {
        txt += ' • Đổi luật tốn ' + offer.rerollCost + ' Xu (lần sau ' + (offer.rerollCost + step) + ' Xu)';
        if (!offer.canReroll) txt += ' — không đủ Xu!';
      } else {
        txt += ' • Đã dùng hết luật có thể đổi.';
      }
      els.ruleCost.textContent = txt;
    }
    var locked = !state.ruleChoosing || !!state.busy;
    if (els.ruleReroll) {
      els.ruleReroll.textContent = 'Đổi luật — tốn ' + offer.rerollCost + ' Xu';
      els.ruleReroll.disabled = locked || !offer.canReroll;
      els.ruleReroll.setAttribute('data-cost', String(offer.rerollCost));
      els.ruleReroll.title = locked ? 'Đợi Sparxie công bố luật…' :
        (offer.canReroll ? ('Trả ' + offer.rerollCost + ' Xu để bốc luật khác') : (offer.rerollable ? 'Không đủ Xu' : 'Không còn luật để đổi'));
    }
    if (els.ruleAccept) {
      els.ruleAccept.disabled = locked;
      els.ruleAccept.textContent = 'Chấp nhận';
      els.ruleAccept.title = locked ? 'Đợi Sparxie công bố luật…' : 'Chấp nhận luật này';
    }
  }
  function showRuleModal(offer, reason) {
    state.ruleModal = offer; state.ruleReason = reason || offer.reason; state.ruleModalOpen = true;
    renderRuleModal();
    if (els.ruleModal) els.ruleModal.classList.remove('hidden');
    emit('sparkle:fools-rule-offer', { reason: state.ruleReason, offer: JSON.parse(JSON.stringify(offer)), at: nowMs() });
  }
  function hideRuleModal() {
    state.ruleModalOpen = false; state.ruleModal = null;
    if (els.ruleModal) els.ruleModal.classList.add('hidden');
  }

  // ─────────────────────────── Engine events ───────────────────────────

  function onEngineEvent(ev) {
    try { pushTail(state.qa.engineEvents, { type: ev.type, at: ev.at || nowMs(), detail: ev }, 80); } catch (_) {}
    if (!ev) return;
    if (ev.type === 'overkill_bonus') {
      showToast('💥 OVERKILL BONUS! Sparxie vượt Max +6 — thưởng thêm ' + ev.bonus + ' Xu (×2)!', { tone: 'good', durationMs: 3200 });
      emit('sparkle:fools-overkill', ev);
    } else if (ev.type === 'rule_activated') {
      if (ev.id === 'demons_decree') enqueueLine('demon_decree');
      else if (ev.id === 'femmes_blessing') enqueueLine('femmes_blessing');
      else if (ev.id === 'last_call') enqueueLine('last_call');
      emit('sparkle:fools-rule-activated', ev);
    } else if (ev.type === 'rule_change_enter') {
      emit('sparkle:fools-rule-change-enter', ev);
    } else if (ev.type === 'round_end') {
      emit('sparkle:fools-round-end', ev);
    } else if (ev.type === 'last_call_reset') {
      showToast('🔔 Lời Gọi Cuối: Sparxie chưa bị Overkill nên tỉnh lại về ' + ev.after + '/' + ev.max + ' Say.', { tone: 'warn', durationMs: 2800 });
    } else if (ev.type === 'mask_saved') {
      showToast('🎭 Mặt Nạ Kẻ Ngốc đỡ đòn! Say của bạn về 0 và tiếp tục ván.', { tone: 'good', durationMs: 2800 });
      enqueueLine('mask_saved');
    } else if (ev.type === 'femmes_blessing') {
      showToast('⚖️ Phúc Lành Phụ Nữ: bạn uống nhẹ hơn Sparxie — Max Say giảm ' + ev.penalty + ' (còn ' + ev.newMax + ').', { tone: 'warn', durationMs: 2800 });
    } else if (ev.type === 'bar_refilled') {
      var cupTxt = ev.filled ? (ev.filled + ' ly bí ẩn') : '3 ly bí ẩn';
      showToast('🍸 Mâm đã hết ly — ' + cupTxt + ' mới vừa được nạp lên!', { tone: 'info', durationMs: 2400 });
    } else if (ev.type === 'glass_added') {
      showToast('🔥 Hellspirytus! Một ly Hỏa Tinh đen ABV 9 vừa được thêm lên mâm.', { tone: 'bad', durationMs: 3000 });
    } else if (ev.type === 'bar_rerolled') {
      emit('sparkle:fools-bar-rerolled', ev);
    } else if (ev.type === 'card_sold') {
      emit('sparkle:fools-card-sold', ev);
    } else if (ev.type === 'garment_taken') {
      emit('sparkle:fools-garment-taken', ev);
    } else if (ev.type === 'rule_removed') {
      emit('sparkle:fools-rule-removed', ev);
    } else if (ev.type === 'trade_back_resolved') {
      emit('sparkle:fools-trade-back-resolved', ev);
    } else if (ev.type === 'sparxie_milestone') {
      emit('sparkle:fools-milestone', ev);
    } else if (ev.type === 'extra_cup_drinks') {
      showToast('🍹 Ép Chọn Thêm 1 Ly: Sparxie vừa uống liền ' + ev.count + ' ly ép thêm (+' + fmtNum(ev.totalDelta) + ' Say → ' + fmtNum(ev.sparxieAfter) + ')!', { tone: 'warn', durationMs: 3000 });
      emit('sparkle:fools-extra-cup-drinks', ev);
    } else if (ev.type === 'hanabi_milk_offered' || ev.type === 'hanabi_milk_accepted' || ev.type === 'hanabi_milk_declined') {
      // v3.1: Sữa Hanabi engine events (controller also emits its own phases).
      emit('sparkle:fools-hanabi-milk-engine', ev);
    }
  }

  // ─────────────────────────── Free picking & card targeting ───────────────────────────

  function cancelTargeting(silent) {
    if (!state.targeting) return false;
    state.targeting = null;
    state.statusText = '';
    pushTail(state.qa.actions, { kind: 'target_cancel', at: nowMs() }, 80);
    if (!silent) render();
    return true;
  }

  // Single entry point for glass clicks: 3D raycast (sparkle:fools-v2-pick),
  // DOM chips, and the public API all arrive here.
  function pickGlass(slot, source) {
    slot = Math.floor(Number(slot));
    if (!engine || !state.panelOpen || state.busy || state.flow !== 'pick') return Promise.resolve({ ok: false, error: 'not_pickable' });
    if (state.hanabiMilkOpen || state.hanabiMilkBusy) return Promise.resolve({ ok: false, error: 'modal_open' });
    if (engine.state !== 'PLAYER_PICK') return Promise.resolve({ ok: false, error: 'wrong_state' });
    var snap = engine.getSnapshot();
    var s = snap.slots[slot];
    if (!s || s.consumed || s.discarded) return Promise.resolve({ ok: false, error: 'invalid_glass' });
    pushTail(state.qa.picks, { slot: slot, source: source || 'api', targeting: state.targeting ? state.targeting.type : null, at: nowMs() }, 100);
    if (state.targeting) return Promise.resolve(handleTargetPick(slot));
    return resolvePick(slot, source || 'api');
  }
  function selectTarget(slot) { return pickGlass(slot, 'target'); }

  function handleTargetPick(slot) {
    var t = state.targeting;
    if (!t) return { ok: false, error: 'no_targeting' };
    if (t.need > 1) {
      var idx = t.chosen.indexOf(slot);
      if (idx !== -1) {
        if (t.chosen.length < t.need) {
          t.chosen.splice(idx, 1);
          pushTail(state.qa.actions, { kind: 'target_unselect', cardType: t.type, slot: slot, at: nowMs() }, 80);
          render();
          return { ok: true, targeting: true, chosen: t.chosen.slice(), need: t.need };
        }
      }
    }
    if (t.need > 1 && t.chosen.length < t.need) {
      t.chosen.push(slot);
      pushTail(state.qa.actions, { kind: 'target_select', cardType: t.type, slot: slot, chosen: t.chosen.slice(), at: nowMs() }, 80);
      if (t.chosen.length >= t.need) return executeCard(t.cardId, t.chosen.slice(), 'target');
      render();
      return { ok: true, targeting: true, chosen: t.chosen.slice(), need: t.need };
    }
    return executeCard(t.cardId, [slot], 'target');
  }

  async function playCard(cardId, targets) {
    if (!engine || !state.panelOpen || state.busy || state.abvRerolling || state.ruleModalOpen ||
        state.garmentPickOpen || state.tradeBackOpen || state.hanabiMilkOpen || state.hanabiMilkBusy ||
        state.flow !== 'pick' || engine.state !== 'PLAYER_PICK') {
      return { ok: false, error: 'not_allowed' };
    }
    var snap = engine.getSnapshot();
    var c = (snap.hand || []).filter(function (x) { return x.id === cardId; })[0];
    if (!c) {
      c = (snap.hand || []).filter(function (x) { return x.type === cardId; })[0];
      if (c) cardId = c.id;
    }
    if (!c) return { ok: false, error: 'card_not_in_hand' };
    // Sell mode: clicking a card (no explicit targeting) sells it for instant Coins.
    if (state.cardSellMode && !Array.isArray(targets)) return sellCardAction(cardId);
    var def = cardDef(c.type);
    // Direct API / QA path: explicit targets (or instant cards) execute right away.
    if (Array.isArray(targets)) return executeCard(cardId, targets, 'api');
    if (def.target === 0) return executeCard(cardId, [], 'api');
    if (state.targeting && state.targeting.cardId === cardId) {
      cancelTargeting();
      return { ok: true, cancelled: true };
    }
    if (snap.trickTaxActive && (snap.coins | 0) < (snap.cardCost | 0)) {
      showToast('🪙 Không đủ Xu trả Thuế Trò Bịp (' + snap.cardCost + ' Xu)!', { tone: 'bad', durationMs: 2400 });
      enqueueLine('card_denied');
      return { ok: false, error: 'not_enough_coins', cost: snap.cardCost, coins: snap.coins };
    }
    state.targeting = { cardId: cardId, type: c.type, need: def.target, chosen: [] };
    state.statusText = '';
    pushTail(state.qa.actions, { kind: 'target_start', cardType: c.type, need: def.target, at: nowMs() }, 80);
    emit('sparkle:fools-card-target', { phase: 'start', cardType: c.type, need: def.target, at: nowMs() });
    render();
    return { ok: true, targeting: true, cardType: c.type, need: def.target };
  }

  async function executeCard(cardId, targets, source) {
    if (!engine || state.busy || state.abvRerolling || state.ruleModalOpen || state.garmentPickOpen || state.tradeBackOpen ||
        state.hanabiMilkOpen || state.hanabiMilkBusy ||
        state.flow !== 'pick' || engine.state !== 'PLAYER_PICK') return { ok: false, error: 'not_allowed' };
    var snap = engine.getSnapshot();
    var card = (snap.hand || []).filter(function (c) { return c.id === cardId; })[0];
    if (!card) return { ok: false, error: 'card_not_in_hand' };
    var def = cardDef(card.type);
    var ts = def.target > 0 ? (Array.isArray(targets) ? targets.slice() : (targets == null ? [] : [targets])) : [];
    var res = engine.playCard(cardId, ts);
    if (!res.ok) {
      if (res.error === 'not_enough_coins') {
        showToast('🪙 Không đủ Xu trả Thuế Trò Bịp (' + res.cost + ' Xu)!', { tone: 'bad', durationMs: 2400 });
        enqueueLine('card_denied');
      } else if (res.error === 'already_armed') {
        showToast('🍹 Lượt này đã ép Sparxie uống thêm 1 ly rồi — mỗi lượt chỉ ép được 1 lần thôi!', { tone: 'info', durationMs: 2600 });
        enqueueLine('extra_cup_armed_again');
        applyFoolsExpression(CFG.expr.pout, { source: 'fools:card:extra-armed', fadeMs: 160 });
      } else if (res.error === 'invalid_target_count') {
        // e.g. swap with 1 target from the API: keep targeting so the player can pick the second.
        if (card.type === 'swap') {
          var t = state.targeting && state.targeting.cardId === cardId ? state.targeting : { cardId: cardId, type: 'swap', need: 2, chosen: [] };
          state.targeting = t;
          for (var k = 0; k < ts.length; k++) if (t.chosen.indexOf(ts[k]) === -1 && t.chosen.length < 2) t.chosen.push(ts[k]);
          render();
          return { ok: false, error: 'invalid_target_count', need: 2, targeting: true, chosen: t.chosen.slice() };
        }
      } else if (res.error !== 'invalid_target_count' || !state.targeting) {
        showToast('Không thể dùng thẻ này — hãy chọn ly hợp lệ trên mâm.', { tone: 'warn', durationMs: 2000 });
      }
      render();
      return res;
    }
    state.targeting = null; state.statusText = '';
    var d = res.details || {};
    var targetSlot = ts.length ? ts[0] : null;
    pushTail(state.qa.cardsPlayed, { cardId: cardId, type: card.type, targets: ts.slice(), source: source || 'ui', cost: res.cost, ok: true, details: JSON.parse(JSON.stringify(d)), at: nowMs() }, 100);
    emit('sparkle:fools-card', { phase: 'played', cardType: card.type, targets: ts.slice(), cost: res.cost, coins: res.coinsAfter, details: d, at: nowMs() });
    if (res.cost > 0) {
      showToast('🪙 Thuế Trò Bịp: −' + res.cost + ' Xu (còn ' + res.coinsAfter + ' Xu).', { tone: 'warn', durationMs: 2000 });
      if (els.coins) { els.coins.classList.remove('is-flash'); void els.coins.offsetWidth; els.coins.classList.add('is-flash'); }
    }
    if (card.type === 'peek') {
      showToast('🔍 Soi Ly: ly #' + ((d.slot | 0) + 1) + ' là ' + slotKindName(d.glass) + ' — ABV ' + fmtNum(d.abv) + '!', { tone: d.glass === 'fire' ? 'bad' : 'good', durationMs: 2800 });
      enqueueLine('card_peek');
      applyFoolsExpression(CFG.expr.smug, { source: 'fools:card:peek', fadeMs: 180 });
    } else if (card.type === 'invert') {
      showToast('🔄 Đảo Cực: ly #' + ((d.slot | 0) + 1) + ' biến thành ' + slotKindName(d.glass) + ' — ABV ' + fmtNum(d.abv) + '!', { tone: d.glass === 'fire' ? 'bad' : 'good', durationMs: 2800 });
      enqueueLine('card_invert');
      applyFoolsExpression(CFG.expr.smugAlt, { source: 'fools:card:invert', fadeMs: 180 });
    } else if (card.type === 'double_shot') {
      showToast('✖️2 Nhân Đôi: ly #' + ((d.slot | 0) + 1) + ' nhân ' + fmtNum(d.mult) + ' lần — ABV ' + fmtNum(d.abv) + ' và Xu ×' + fmtNum(d.mult) + '!', { tone: 'warn', durationMs: 2800 });
      enqueueLine('card_double');
      applyFoolsExpression(CFG.expr.shocked, { source: 'fools:card:double', fadeMs: 160 });
    } else if (card.type === 'discard') {
      showToast('🗑️ Hất Bỏ: ly #' + ((d.slot | 0) + 1) + ' là ' + slotKindName(d.glass) + ' ABV ' + fmtNum(d.abv) + ' — đã hất khỏi mâm.', { tone: 'info', durationMs: 2800 });
      enqueueLine('card_discard');
      applyFoolsExpression(CFG.expr.playfulAlt, { source: 'fools:card:discard', fadeMs: 180 });
    } else if (card.type === 'swap') {
      showToast('🔀 Tráo Mâm: đã tráo nội dung ly #' + ((d.a | 0) + 1) + ' và ly #' + ((d.b | 0) + 1) + '.', { tone: 'info', durationMs: 2400 });
      enqueueLine('card_swap');
      applyFoolsExpression(CFG.expr.smug, { source: 'fools:card:swap', fadeMs: 180 });
    } else if (card.type === 'skip_turn') {
      showToast('⏭️ Khóa Lượt: lần cạn ly tới Sparxie sẽ bỏ lượt chọn ly.', { tone: 'good', durationMs: 2600 });
      enqueueLine('card_skip');
      applyFoolsExpression(CFG.expr.pout, { source: 'fools:card:skip', fadeMs: 180 });
    } else if (card.type === 'antidote') {
      showToast('🧪 Nước Giải Rượu: Say của bạn giảm ' + fmtNum(d.reduced) + ' (còn ' + fmtNum(d.after) + ').', { tone: 'good', durationMs: 2600 });
      enqueueLine('card_antidote');
      applyFoolsExpression(CFG.expr.playful, { source: 'fools:card:antidote', fadeMs: 180 });
    } else if (card.type === 'fools_mask') {
      showToast('🎭 Mặt Nạ Kẻ Ngốc: sẵn sàng đỡ 1 lần vượt Max.', { tone: 'good', durationMs: 2600 });
      enqueueLine('card_mask');
      applyFoolsExpression(CFG.expr.smugAlt, { source: 'fools:card:mask', fadeMs: 180 });
    } else if (card.type === 'extra_cup_ai') {
      // v3: Sparxie must drink 1 extra cup this turn (on the 3-cup mat she
      // drains every remaining cup after her own pick, stacking ABV).
      var est = (d.extraDrinksEstimate != null) ? (d.extraDrinksEstimate | 0) : Math.max(0, (snap.activeSlotCount || getSlotCount()) - 1);
      state.extraCupArmed = true;
      showToast('🍹 Ép Chọn Thêm 1 Ly: lượt này Sparxie sẽ uống thêm 1 ly — trên mâm 3 ly cô ấy uống liền ' + Math.max(1, est) + ' ly còn lại sau khi bạn chọn!', { tone: 'warn', durationMs: 3200 });
      enqueueLine('card_extra');
      applyFoolsExpression(CFG.expr.shocked, { source: 'fools:card:extra', fadeMs: 160 });
    }
    if (targetSlot != null) {
      // Small spark at the target glass to sell the card landing on that slot.
      try {
        var props = getProps();
        if (props && props.playClinkSpark) {
          var sp = props.getObjects ? props.getObjects() : null;
          if (sp && sp.root && sp.slotMounts && sp.slotMounts[targetSlot] && sp.slotMounts[targetSlot].root) {
            var wp = sp.slotMounts[targetSlot].root.position;
            props.playClinkSpark([wp.x, wp.y + 0.6, wp.z]);
          }
        }
      } catch (_) {}
    }
    render();
    scheduleTipsyCheck(state.runToken, 120);
    return res;
  }

  function scheduleTipsyCheck(token, ms) {
    later(function () {
      if (!alive(token) || state.busy) return;
      if (state.flow !== 'pick') return;
      maybeStartTipsyIdle();
    }, ms == null ? 120 : ms, token);
  }

  // ─────────────────────────── Motion helpers (VMD playback + timing) ───────────────────────────

  var motionPolls = [];

  function ownerGlassName(kind, fromRule) {
    if (fromRule === 'hellspirytus') return 'Hellspirytus';
    return kind === 'fire' ? 'Hỏa Tinh' : 'Trà Đào';
  }
  function abvSub(abv, mult) {
    return 'ABV ' + fmtNum(abv) + (mult > 1 ? ' ×' + fmtNum(mult) : '');
  }

  // Generic poller for a VMD played through sparkleMMD.playAction: resolves when
  // the motion ends / is replaced, with a generous wall-clock safety timeout
  // (headless SwiftShader advances the mixer slower than real time).
  function waitForMotion(id, token, durationMs, onTick) {
    return new Promise(function (resolve) {
      if (token !== state.runToken) { resolve('aborted'); return; }
      var t0 = nowMs(), seen = false, done = false;
      var maxMs = Math.round(Math.max(1000, Number(durationMs) || 3000) * 2.6 + 3200);
      function finish(why) {
        if (done) return; done = true;
        clearInterval(iv); clearTimeout(to);
        var idx = motionPolls.indexOf(rec); if (idx >= 0) motionPolls.splice(idx, 1);
        resolve(why);
      }
      function tick() {
        if (!alive(token)) { finish('aborted'); return; }
        var cm = currentMotionSafe();
        var our = (cm && cm.id === id) ? cm : null;
        if (our) seen = true;
        var tSec = our ? (Number(our.time) || 0) : ((nowMs() - t0) / 1000);
        if (onTick) { try { onTick({ our: our, time: tSec, seen: seen, elapsedMs: nowMs() - t0 }); } catch (_) {} }
        if (seen && !our) { finish('ended'); return; }
        if (!seen && (nowMs() - t0) > Math.max(2500, (Number(durationMs) || 3000) + 1500)) { finish('never_started'); return; }
      }
      var rec = { id: id, finish: finish };
      motionPolls.push(rec);
      var iv = setInterval(tick, 70);
      var to = setTimeout(function () { finish('timeout'); }, maxMs);
      tick();
    });
  }

  // Wait until the props timeline for the current cheers/sip fires its final
  // 'complete' event, or the VMD ends, or the safety timeout hits.
  function waitTimelineDone(ctx, token, durationSec) {
    return new Promise(function (resolve) {
      if (token !== state.runToken) { resolve('aborted'); return; }
      var props = getProps();
      var done = false;
      var fallbackMs = Math.round(Math.max(1, Number(durationSec) || 3.5) * 2600 + 4200);
      function finish(why) {
        if (done) return; done = true;
        clearInterval(iv); clearTimeout(to);
        var idx = motionPolls.indexOf(rec); if (idx >= 0) motionPolls.splice(idx, 1);
        resolve(why);
      }
      function flushTimeline() {
        try { if (props && props.debugAdvanceTimeline) props.debugAdvanceTimeline(99); } catch (_) {}
      }
      function tick() {
        if (!alive(token) || state.cheerCtx !== ctx) { finish('aborted'); return; }
        var tl = null; try { tl = props && props.getTimeline ? props.getTimeline() : null; } catch (_) {}
        if (ctx.timelineComplete || (tl && tl.finished)) { finish('complete'); return; }
        var cm = currentMotionSafe();
        var our = cm && cm.id === ctx.motionId ? cm : null;
        if (our) ctx.motionSeen = true;
        if (ctx.motionSeen && !our) {
          // The VMD ended before the timeline clock reached the end: fire any
          // remaining events (release / complete) right away.
          flushTimeline();
          ctx.timelineComplete = true;
          finish('motion_ended');
          return;
        }
      }
      var rec = { id: ctx.motionId, finish: finish };
      motionPolls.push(rec);
      var iv = setInterval(tick, 70);
      var to = setTimeout(function () {
        flushTimeline();
        ctx.timelineComplete = true;
        finish('fallback');
      }, fallbackMs);
      tick();
    });
  }

  // ─────────────────────────── Pick & Cheers timeline events ───────────────────────────

  function aiPickParts(ctx) {
    var picks = (ctx.aiPicks && ctx.aiPicks.length) ? ctx.aiPicks
      : (ctx.aiSlot != null ? [{ slot: ctx.aiSlot, glass: ctx.aiGlass, abv: ctx.aiAbv, delta: ctx.aiDelta, extra: ctx.stageIndex > 0 }] : []);
    return picks.map(function (p) {
      return (p.extra ? 'Ly ép thêm' : 'Ly của Sparxie') + ': ' + ownerGlassName(p.glass) + ' — ABV ' + fmtNum(p.abv) +
        (p.delta < 0 ? ' (giảm ' + fmtNum(-p.delta) + ' Say)' : (p.extra ? ' (+' + fmtNum(p.delta) + ' Say)' : ''));
    });
  }

  function revealToastsAndLines(ctx) {
    var stage = ctx.stageIndex | 0;
    var pName = ownerGlassName(ctx.playerGlass);
    var pAbv = fmtNum(ctx.playerAbv);
    var aiKind = ctx.aiGlass, aiAbv = fmtNum(ctx.aiAbv), aiName = ownerGlassName(aiKind);
    if (stage > 0) {
      // Forced extra cup (extra_cup_ai): consecutive extra drink stage.
      var partsX = ['🍹 Ly ép thêm #' + (ctx.aiSlot != null ? (ctx.aiSlot + 1) : '?') + ' của Sparxie: ' + aiName + ' — ABV ' + aiAbv +
        (ctx.aiDelta < 0 ? ' (giảm ' + fmtNum(-ctx.aiDelta) + ' Say)' : ' (+' + fmtNum(ctx.aiDelta) + ' Say)')];
      if (ctx.resolution && ctx.resolution.overkill) partsX.push('💥 OVERKILL!');
      showToast(partsX.join(' • '), { tone: ctx.aiGlass === 'fire' ? 'warn' : 'good', durationMs: 3200 });
      if (ctx.variant === 'sip') enqueueLine('sparxie_peach_sip');
      else if (aiKind === 'fire') enqueueLine('sparxie_fire');
      return;
    }
    var parts = ['🍹 Ly của bạn: ' + pName + ' — ABV ' + pAbv + (ctx.playerMult > 1 ? ' (×' + fmtNum(ctx.playerMult) + ')' : '') + ' (+' + (ctx.playerCoins | 0) + ' Xu)'];
    var aiParts = aiPickParts(ctx);
    if (aiParts.length) parts = parts.concat(aiParts);
    else parts.push('Sparxie bỏ lượt vì không còn ly nào!');
    if (ctx.resolution && ctx.resolution.overkill) parts.push('💥 OVERKILL!');
    showToast(parts.join(' • '), { tone: (ctx.playerGlass === 'fire' || aiKind === 'fire') ? 'warn' : 'good', durationMs: 3600 });
    // Reaction line at the sip moment (one at a time; speech queue is sequential).
    if (ctx.variant === 'sip') {
      enqueueLine('sparxie_peach_sip');
      if (ctx.playerGlass === 'fire') enqueueLine('player_fire');
    } else if (aiKind === 'fire') {
      enqueueLine('sparxie_fire');
      if (ctx.playerGlass === 'fire') enqueueLine('player_fire');
    } else if (ctx.playerGlass === 'fire') {
      enqueueLine('player_fire');
    } else if (!aiParts.length) {
      enqueueLine('sparxie_skip');
      enqueueLine('player_peach');
    } else {
      enqueueLine('player_peach');
    }
  }

  function revealExpressions(ctx) {
    if (ctx.variant === 'sip') {
      applyFoolsExpression(CFG.expr.playful /* Exp_01_Happy */, { source: 'fools:sip:reveal', fadeMs: 160 });
      return;
    }
    if (ctx.aiGlass === 'fire') applyFoolsExpression(CFG.expr.shy /* Exp_07_ShyBlush */, { source: 'fools:cheers:reveal-fire', fadeMs: 160 });
    else if (ctx.aiGlass === 'peach') applyFoolsExpression(CFG.expr.playful /* Exp_01_Happy */, { source: 'fools:cheers:reveal-peach', fadeMs: 160 });
    else applyFoolsExpression(CFG.expr.playfulAlt /* Exp_04_WinkL */, { source: 'fools:cheers:reveal-skip', fadeMs: 160 });
  }

  function handleTimelineEvent(d) {
    if (!d) return;
    pushTail(state.qa.timelineEvents, {
      event: d.event || '', variant: d.variant || '', motionId: d.motionId || '', t: d.t, time: d.time,
      at: d.at || nowMs(), handOk: d.hand ? !!d.hand.ok : null, handBone: d.hand && d.hand.parentBoneName ? d.hand.parentBoneName : '',
      handGlass: d.handGlass || '', playerGlass: d.playerGlass || '', playerSub: d.player && d.player.sub ? d.player.sub : '',
      wasAttached: d.wasAttached
    }, 140);
    emit('sparkle:fools-timeline', Object.assign({ phase: 'event' }, d));
    var ctx = state.cheerCtx;
    if (!ctx) return;
    if (d.variant && d.variant !== ctx.variant) return;
    if (d.motionId && ctx.motionId && d.motionId !== ctx.motionId) return;

    if (d.event === 'start') {
      ctx.started = true;
      return;
    }
    if (d.event === 'grab') {
      ctx.handGrabbed = true;
      if (ctx.aiSlot != null && ctx.aiSlot >= 0) {
        if (!Array.isArray(ctx.grabbedSlots)) ctx.grabbedSlots = [];
        if (ctx.grabbedSlots.indexOf(ctx.aiSlot) === -1) ctx.grabbedSlots.push(ctx.aiSlot);
      }
      if (d.hand && d.hand.ok) {
        pushTail(state.qa.handAttaches, { ok: true, bone: d.hand.parentBoneName || '', boneJp: d.hand.parentBoneJp || '', localPos: d.hand.localPos, localQuat: d.hand.localQuat, type: d.hand.type || 'mystery', motionId: ctx.motionId, variant: ctx.variant, stage: ctx.stageIndex | 0, at: nowMs() }, 30);
        pushTail(state.qa.actions, { kind: 'hand_attach', bone: d.hand.parentBoneName || '', motionId: ctx.motionId, at: nowMs() }, 100);
        emit('sparkle:fools-hand-attach', { ok: true, bone: d.hand.parentBoneName || '', motionId: ctx.motionId, stage: ctx.stageIndex | 0, at: nowMs() });
      } else if (ctx.aiSlot == null) {
        // No Sparxie glass this turn (skip card / empty bar): nothing to attach.
      } else {
        pushTail(state.qa.actions, { kind: 'hand_attach_failed', why: d.hand && d.hand.why ? d.hand.why : 'unknown', motionId: ctx.motionId, at: nowMs() }, 100);
      }
      render(); // the wrist glass is out → hide the AI glass on the bar mat
      return;
    }
    if (d.event === 'clink') {
      pushTail(state.qa.actions, { kind: 'clink', pos: d.spark && d.spark.pos ? d.spark.pos : null, motionId: ctx.motionId, time: d.time, at: nowMs() }, 100);
      emit('sparkle:fools-clink', { pos: d.spark && d.spark.pos ? d.spark.pos : null, motionId: ctx.motionId, time: d.time, at: nowMs() });
      showToast('🍻 Cạn ly~!', { tone: 'good', durationMs: 1500 });
      applyFoolsExpression(CFG.expr.bigLaugh, { source: 'fools:cheers:clink', fadeMs: 120 });
      return;
    }
    if (d.event === 'reveal') {
      ctx.revealDone = true;
      ctx.handRevealedKind = d.handGlass || '';
      ctx.playerRevealedKind = d.playerGlass || '';
      var rec = {
        variant: ctx.variant, motionId: ctx.motionId, time: d.time, t: d.t, stage: ctx.stageIndex | 0,
        aiExtra: !!(ctx.aiPicks && ctx.aiPicks[(ctx.stageIndex | 0)] && ctx.aiPicks[(ctx.stageIndex | 0)].extra),
        playerSlot: ctx.playerSlot, playerGlass: ctx.playerGlass, playerAbv: ctx.playerAbv, playerMult: ctx.playerMult,
        playerWasRevealed: ctx.playerWasRevealed,
        aiSlot: ctx.aiSlot, aiGlass: ctx.aiGlass, aiAbv: ctx.aiAbv, aiWasRevealed: ctx.aiWasRevealed, aiDelta: ctx.aiDelta,
        aiPickCount: (ctx.aiPicks && ctx.aiPicks.length) || (ctx.aiSlot != null ? 1 : 0),
        handGlassOnReveal: ctx.handRevealedKind, playerGlassOnReveal: ctx.playerRevealedKind,
        at: nowMs()
      };
      pushTail(state.qa.reveals, rec, 40);
      pushTail(state.qa.actions, Object.assign({ kind: 'reveal' }, rec), 100);
      emit('sparkle:fools-reveal', rec);
      revealToastsAndLines(ctx);
      revealExpressions(ctx);
      return;
    }
    if (d.event === 'savor') {
      applyFoolsExpression(CFG.expr.bigLaugh /* Exp_02_BigLaugh */, { source: 'fools:sip:savor', fadeMs: 160 });
      pushTail(state.qa.actions, { kind: 'savor', motionId: ctx.motionId, time: d.time, expr: CFG.expr.bigLaugh, at: nowMs() }, 100);
      emit('sparkle:fools-savor', { motionId: ctx.motionId, time: d.time, expression: CFG.expr.bigLaugh, at: nowMs() });
      return;
    }
    if (d.event === 'release') {
      pushTail(state.qa.actions, { kind: 'release', motionId: ctx.motionId, time: d.time, at: nowMs() }, 100);
      return;
    }
    if (d.event === 'complete') {
      ctx.timelineComplete = true;
      return;
    }
  }

  // ─────────────────────────── Overkill / Overdrunk slump ───────────────────────────

  // reflux_overdrunk_slump.vmd (4.0s): brace @0.53 Exp_11_Shock → slump @2.20
  // Exp_07_ShyBlush / Exp_08_Pout, voice preset shy_blush.
  async function playOverdrunkSequence(token, opts) {
    if (!alive(token)) return { ok: false, why: 'aborted' };
    var isOverkill = !(opts && opts.overkill === false);
    var id = 'fools_overdrunk_' + (++state.seq);
    var mmd = is3dLoaded();
    state.lastMotion = { id: id, kind: 'overdrunk', vmd: CFG.vmd.overdrunk, durationMs: CFG.durations.overdrunk, startedAt: nowMs() };
    state.lastMotionId = id;
    setStatus(isOverkill ? '💥 Overkill! Sparxie vượt Max +6 và gục xuống vì quá chén…' : '🍷 Sparxie vượt Max Say và gục xuống vì quá chén…');
    enqueueLine(isOverkill ? 'overkill' : 'sparxie_slump', { isolateExpression: true });
    pushTail(state.qa.actions, { kind: 'overdrunk_start', motionId: id, at: nowMs() }, 100);
    emit('sparkle:fools-timeline', { phase: 'start', kind: 'overdrunk', motionId: id, vmd: CFG.vmd.overdrunk, at: nowMs() });
    applyFoolsExpression(CFG.expr.shocked /* Exp_11_Shock */, { source: 'fools:overdrunk:brace', fadeMs: 120 });
    var points = { brace: false, slump: false };
    function onTick(t) {
      if (!points.brace && t >= 0.53) {
        points.brace = true;
        applyFoolsExpression(CFG.expr.shocked, { source: 'fools:overdrunk:brace', fadeMs: 90 });
        pushTail(state.qa.actions, { kind: 'overdrunk_brace', motionId: id, time: Math.round(t * 1000) / 1000, expr: CFG.expr.shocked, at: nowMs() }, 100);
        emit('sparkle:fools-timeline', { phase: 'point', kind: 'overdrunk', point: 'brace', motionId: id, time: t, expr: CFG.expr.shocked, at: nowMs() });
      }
      if (!points.slump && t >= 2.2) {
        points.slump = true;
        applyFoolsExpression(CFG.expr.shy /* Exp_07_ShyBlush */, { source: 'fools:overdrunk:slump', fadeMs: 240 });
        later(function () {
          if (!alive(token)) return;
          if (state.currentExpr.source === 'fools:overdrunk:slump') {
            applyFoolsExpression(CFG.expr.pout /* Exp_08_Pout */, { source: 'fools:overdrunk:pout', fadeMs: 260 });
          }
        }, 1100, token);
        pushTail(state.qa.actions, { kind: 'overdrunk_slump', motionId: id, time: Math.round(t * 1000) / 1000, expr: CFG.expr.shy, at: nowMs() }, 100);
        emit('sparkle:fools-timeline', { phase: 'point', kind: 'overdrunk', point: 'slump', motionId: id, time: t, expr: CFG.expr.shy, at: nowMs() });
      }
    }
    var why = 'no_3d';
    if (mmd) {
      try {
        var p = mmd.playAction({ id: id, name: 'Ly Rượu — Quá chén gục xuống', vmd: CFG.vmd.overdrunk, loop: false, hold: false, fadeMs: 160 });
        if (p && typeof p.catch === 'function') p.catch(function () {});
      } catch (_) {}
      why = await waitForMotion(id, token, CFG.durations.overdrunk, onTick);
    } else {
      var t0 = nowMs();
      while (alive(token) && (nowMs() - t0) < CFG.durations.overdrunk) {
        onTick((nowMs() - t0) / 1000);
        await sleep(90, token);
      }
      why = 'wall';
    }
    if (!points.slump) onTick(99); // ensure both expression beats landed even on a weird clock
    pushTail(state.qa.actions, { kind: 'overdrunk_end', motionId: id, why: why, at: nowMs() }, 100);
    emit('sparkle:fools-timeline', { phase: 'complete', kind: 'overdrunk', motionId: id, why: why, at: nowMs() });
    if (!alive(token)) return { ok: false, why: 'aborted' };
    applyFoolsExpression(CFG.expr.shy, { source: 'fools:overdrunk:end', fadeMs: 280 });
    await sleep(220, token);
    return { ok: true, motionId: id, why: why };
  }

  // ─────────────────────────── Free glass pick → Pick & Cheers ───────────────────────────

  // Called from pickGlass() when the player is NOT targeting a card: the chosen
  // glass becomes the player's Pick & Cheers glass, Sparxie picks another
  // remaining glass, both drink, and the engine resolves the turn.
  async function resolvePick(slot, source) {
    if (!engine || !state.panelOpen || state.busy || state.flow !== 'pick') return { ok: false, error: 'not_pickable' };
    if (engine.state !== 'PLAYER_PICK') return { ok: false, error: 'wrong_state' };
    if (state.abvRerolling || state.garmentPickOpen || state.tradeBackOpen || state.ruleModalOpen || state.hanabiMilkOpen || state.hanabiMilkBusy) return { ok: false, error: 'not_pickable' };
    var snapBefore = engine.getSnapshot();
    var sBefore = snapBefore.slots[slot];
    if (!sBefore || sBefore.consumed || sBefore.discarded) return { ok: false, error: 'invalid_glass' };
    var res = engine.resolveCheers(slot);
    if (!res.ok) { render(); return res; }
    var R = res.resolution;
    var token = state.runToken;
    stopTipsyIdle('pick_resolved');
    state.busy = true; state.flow = 'cheers'; state.targeting = null; state.statusText = '';
    state.cardSellMode = false;
    state.lastResolution = R;
    state.lastRuleChange = null;
    state.lastTurnMilestones = (R.sparxieMilestones || []).slice();
    state.pendingTradeBack = true;

    // v3 multi-drink: aiPicks[] holds Sparxie's normal pick (index 0) plus any
    // forced extra cups from extra_cup_ai, each drunk in a consecutive stage.
    var aiPicks = (R.aiPicks || []).map(function (p) {
      var b = snapBefore.slots ? snapBefore.slots[p.slot] : null;
      return {
        slot: p.slot, glass: p.glass, abv: p.abv, baseAbv: p.baseAbv, rawAbv: p.rawAbv,
        delta: p.delta, before: p.before, after: p.after, underDecree: !!p.underDecree,
        variant: p.variant === 'sip' ? 'sip' : 'cheers', extra: !!p.extra, forcedBy: p.forcedBy || '',
        index: p.index, wasRevealed: !!(b && b.revealed)
      };
    });
    var ai = aiPicks.length ? aiPicks[0] : null;
    var variant = ai ? (R.sparxieVariant === 'sip' ? 'sip' : 'cheers') : 'cheers';
    var pPick = R.playerPick;
    var ctx = {
      variant: variant, stageIndex: 0,
      playerSlot: pPick.slot, playerGlass: pPick.glass, playerAbv: pPick.abv, playerMult: pPick.mult,
      playerCoins: pPick.coins, playerWasRevealed: !!pPick.revealedBefore,
      aiSlot: ai ? ai.slot : null, aiGlass: ai ? ai.glass : '', aiAbv: ai ? ai.abv : 0,
      aiDelta: ai ? ai.delta : 0, aiWasRevealed: ai ? !!ai.wasRevealed : false,
      aiPicks: aiPicks, grabbedSlots: [],
      handGrabbed: false, revealDone: false, timelineComplete: false, motionId: '', motionSeen: false,
      startedAt: nowMs(), resolution: R
    };
    state.cheerCtx = ctx;
    pushTail(state.qa.actions, {
      kind: 'pick', source: source || 'api', slot: pPick.slot, variant: variant,
      playerGlass: pPick.glass, playerAbv: pPick.abv, playerWasRevealed: ctx.playerWasRevealed,
      aiSlot: ctx.aiSlot, aiGlass: ctx.aiGlass, aiAbv: ctx.aiAbv, aiWasRevealed: ctx.aiWasRevealed,
      aiPickCount: aiPicks.length, extraCupUsed: !!R.extraCupUsed, at: nowMs()
    }, 100);

    var props = getProps();
    // Move the picked glass to the player's foreground hand spot. Before the
    // sip it stays the neutral Mystery model unless this glass was already
    // peeked earlier (then its true look is already known to the player).
    try {
      if (props && props.pickToPlayer) {
        props.pickToPlayer(pPick.slot, {
          revealed: ctx.playerWasRevealed, glass: pPick.glass, abv: pPick.abv,
          label: ownerGlassName(pPick.glass), sub: abvSub(pPick.abv, pPick.mult)
        });
      }
    } catch (_) {}

    setStatus(aiPicks.length > 1
      ? '🍻 Cạn ly~! Cả hai cùng nâng ly — rồi Sparxie sẽ uống liền các ly ép thêm…'
      : '🍻 Cạn ly~! Cả hai cùng nâng ly và uống…');
    render(); // shows the AI glass(es) still on the mat (as Mystery) until their grab beat

    // Safety: any unexpected throw inside the turn stages must never leave
    // state.busy / the panel locked forever.
    try {
      await runDrinkStage(ctx, token);
      if (!alive(token) || state.cheerCtx !== ctx) return { ok: true, resolution: R, aborted: true };

      // extra_cup_ai: Sparxie drains every remaining cup consecutively.
      for (var si = 1; si < aiPicks.length; si++) {
        if (!alive(token) || state.cheerCtx !== ctx) return { ok: true, resolution: R, aborted: true };
        var pick = aiPicks[si];
        ctx.stageIndex = si;
        ctx.variant = pick.variant;
        ctx.aiSlot = pick.slot; ctx.aiGlass = pick.glass; ctx.aiAbv = pick.abv; ctx.aiDelta = pick.delta;
        ctx.aiWasRevealed = !!pick.wasRevealed;
        ctx.handGrabbed = false; ctx.revealDone = false; ctx.timelineComplete = false;
        ctx.motionId = ''; ctx.motionSeen = false; ctx.handRevealedKind = ''; ctx.playerRevealedKind = '';
        setStatus('🍹 Ly ép thêm #' + (si + 1) + ': Sparxie phải uống tiếp ' + ownerGlassName(pick.glass) + ' — ABV ' + fmtNum(pick.abv) + '…');
        render(); // the next ungrabbed cup stays on the mat as Mystery until its grab beat
        await sleep(160, token);
        if (!alive(token) || state.cheerCtx !== ctx) return { ok: true, resolution: R, aborted: true };
        await runDrinkStage(ctx, token);
      }
      if (!alive(token) || state.cheerCtx !== ctx) return { ok: true, resolution: R, aborted: true };
      await finishCheersSequence(token, ctx);
      return { ok: true, resolution: R, state: engine ? engine.state : '' };
    } catch (err) {
      console.warn('[Fools] resolvePick error:', err && err.message ? err.message : err);
      if (alive(token) && state.cheerCtx === ctx) {
        state.cheerCtx = null;
        state.busy = false;
        state.hanabiMilkOpen = false; state.hanabiMilkChoosing = false; state.hanabiMilkBusy = false; state.hanabiMilkPhase = ''; state.hanabiMilkSig = '';
        try { if (els.hanabiModal) els.hanabiModal.classList.add('hidden'); } catch (_) {}
        try { if (hanabiTempGarmentsPending()) restoreHanabiTempGarments('resolve_error'); } catch (_) {}
        try { if (state.hanabiServeCtx) { var pc = getProps(); if (pc && typeof pc.clearHanabiTimeline === 'function') pc.clearHanabiTimeline(); state.hanabiServeCtx = null; } } catch (_) {}
        state.flow = 'pick';
        if (state.panelOpen) { try { render(); } catch (_) {} }
        // If the engine was still mid-RESOLVE_CHEERS, advance it so the player
        // is never locked out of picking for the rest of the match.
        try {
          if (engine && engine.state === 'RESOLVE_CHEERS') {
            var rec = engine.completeCheers();
            if (rec && rec.ok) {
              if (rec.next === 'RULE_CHANGE' && rec.offer) {
                state.busy = false;
                try { await enterRuleChange(rec.offer, rec.reason, token); } catch (_) {}
              } else if (rec.next === 'ROUND_LOAD' && rec.roundInfo) {
                state.busy = false;
                try { await runRoundLoad(rec.roundInfo, token); } catch (_) {}
              } else if (rec.next === 'MATCH_END') {
                state.busy = false;
                try { await handleMatchEnd(token, rec); } catch (_) {}
              } else {
                state.flow = 'pick'; state.busy = false;
                if (state.panelOpen) { try { render(); } catch (_) {} }
              }
            }
          }
        } catch (recErr) {
          console.warn('[Fools] resolvePick recovery error:', recErr && recErr.message ? recErr.message : recErr);
        }
      }
      return { ok: false, error: 'turn_error', resolution: R, state: engine ? engine.state : '' };
    }
  }

  // One Pick & Cheers / forced-extra drink stage: props timeline + VMD + wait.
  async function runDrinkStage(ctx, token) {
    var props = getProps();
    var variant = ctx.variant === 'sip' ? 'sip' : 'cheers';
    var ai = ctx.aiSlot != null;
    var stageIdx = ctx.stageIndex | 0;
    var motionId = 'fools_' + variant + '_' + (++state.seq);
    ctx.motionId = motionId;
    var vmdUrl = variant === 'sip' ? CFG.vmd.sip : CFG.vmd.cheers;
    var durMs = variant === 'sip' ? CFG.durations.sip : CFG.durations.cheers;
    state.lastMotion = { id: motionId, kind: variant, vmd: vmdUrl, durationMs: durMs, stage: stageIdx, startedAt: nowMs() };
    state.lastMotionId = motionId;
    pushTail(state.qa.actions, { kind: 'motion', stage: variant, stageIndex: stageIdx, motionId: motionId, vmd: vmdUrl, aiSlot: ctx.aiSlot, at: nowMs() }, 100);
    emit('sparkle:fools-timeline', { phase: 'start', kind: variant, motionId: motionId, vmd: vmdUrl, variant: variant, stage: stageIdx, at: nowMs() });

    // Props timeline first (events keyed by the VMD's own elapsed seconds), then VMD.
    try {
      if (props && props.startTimeline) {
        props.startTimeline({
          variant: variant, motionId: motionId, skipHand: !ai,
          playerKind: ctx.playerGlass, playerSlot: ctx.playerSlot, playerAbv: ctx.playerAbv,
          playerSub: abvSub(ctx.playerAbv, ctx.playerMult), playerLabel: ownerGlassName(ctx.playerGlass),
          sparxieKind: ai ? ctx.aiGlass : 'mystery', sparxieSlot: ai ? ctx.aiSlot : null,
          sparxieAbv: ai ? ctx.aiAbv : 0, sparxieSub: ai ? abvSub(ctx.aiAbv) : ''
        });
      }
    } catch (_) {}

    // "Cạn ly~!" — both raise their glasses for the toast (first stage only).
    if (stageIdx === 0) enqueueLine('cheers_clink');
    applyFoolsExpression(CFG.expr.bigLaugh, { source: 'fools:cheers:start', fadeMs: 120 });

    var mmd = is3dLoaded();
    if (mmd) {
      try {
        var mp = mmd.playAction({
          id: motionId, name: variant === 'sip' ? 'Ly Rượu — Nhâm nhi Trà Đào' : 'Ly Rượu — Cạn ly',
          vmd: vmdUrl, loop: false, hold: false, fadeMs: 150
        });
        if (mp && typeof mp.catch === 'function') mp.catch(function () {});
      } catch (_) {}
    }
    // Wait for the timeline to complete (or motion end / fallback).
    var why = await waitTimelineDone(ctx, token, durMs / 1000);
    if (!alive(token) || state.cheerCtx !== ctx) return 'aborted';
    pushTail(state.qa.actions, { kind: 'cheers_timeline_done', motionId: motionId, why: why, stageIndex: stageIdx, at: nowMs() }, 100);
    emit('sparkle:fools-timeline', { phase: 'complete', kind: variant, motionId: motionId, why: why, stage: stageIdx, at: nowMs() });
    return why;
  }

  async function finishCheersSequence(token, ctx) {
    var R = ctx.resolution || state.lastResolution;
    var props = getProps();
    try { if (props && props.hidePlayerGlass) props.hidePlayerGlass(); } catch (_) {}
    try { if (props && props.hideSpark) props.hideSpark(); } catch (_) {}
    state.cheerCtx = null;
    setStatus(state.flow === 'cheers' ? '' : state.statusText);
    // Garment stakes Trigger A: Sparxie loses a drinking round (Intoxication >=
    // Max or Overkill) → reflux_overdrunk_slump.vmd (4.0s) → the player freely
    // picks 1 equipped garment/accessory to take.
    var sparxieLostTurn = !!(R && (R.sparxieLost || (R.roundResult && R.roundResult.loser === 'sparxie')));
    if (R && (R.overkill || sparxieLostTurn)) {
      await playOverdrunkSequence(token, { overkill: !!R.overkill });
      if (!alive(token)) return;
    }
    if (sparxieLostTurn) {
      await openGarmentPick({ cause: R.overkill ? 'overkill' : 'drink_loss' });
      if (!alive(token)) return;
      state.busy = true;
      // Let the shy reaction + garment drop physics breathe before the turn resolves.
      await sleep(750, token);
      if (!alive(token)) return;
    }
    if (!engine) return;
    // v3.1 — Sữa Hanabi: right after the player's FIRST round loss of the match
    // (and before completing cheers), Sparxie offers her milk to erase the loss.
    var hanabiOffer = null;
    if (!state.hanabiMilkOfferedLocal && typeof engine.shouldOfferHanabiMilk === 'function') {
      var offerDue = false;
      try { offerDue = engine.shouldOfferHanabiMilk(); } catch (_) { offerDue = false; }
      if (offerDue) {
        hanabiOffer = await openHanabiMilkOffer(token);
        if (!alive(token)) return;
        if (hanabiOffer && hanabiOffer.accepted) {
          // The engine loss was already undone in acceptHanabiMilk(); now play
          // the full Sữa Hanabi serve VMD (Áo off → pour → offer → Áo back on).
          state.hanabiMilkOpen = true; state.hanabiMilkBusy = true; state.hanabiMilkChoosing = false; state.hanabiMilkPhase = 'serving'; state.hanabiMilkSig = '';
          if (state.panelOpen) render();
          await playHanabiMilkServe(token);
          if (!alive(token)) return;
        }
      }
    }
    var done = engine.completeCheers();
    pushTail(state.qa.actions, { kind: 'complete_cheers', next: done.next || '', reason: done.reason || '', at: nowMs(), hanabiMilk: hanabiOffer ? (hanabiOffer.accepted ? 'accepted' : 'declined') : '' }, 100);
    if (!done.ok) { state.busy = false; state.flow = 'pick'; render(); return; }
    if (hanabiOffer && hanabiOffer.accepted) {
      // Shown after completeCheers() on purpose: its bar-refill toast fires inside
      // completeCheers() and would otherwise hide the Sữa Hanabi confirmation.
      showToast('🥛 Đã uống Sữa Hanabi — ván thua vừa rồi được xóa (−1 ván thua), Say của bạn về 0 và chơi tiếp ván này!', { tone: 'good', durationMs: 3600, force: true });
    }

    if (done.next === 'MATCH_END') {
      await handleMatchEnd(token, done);
      return;
    }
    if (done.next === 'RULE_CHANGE') {
      await enterRuleChange(done.offer, done.reason, token);
      return;
    }
    if (done.next === 'ROUND_LOAD') {
      state.flow = 'round_load'; state.busy = true; state.statusText = '';
      render();
      await runRoundLoad(done.roundInfo, token);
      return;
    }
    // Continue in the same round (PLAYER_PICK), possibly with a refilled bar.
    state.flow = 'pick'; state.busy = false; state.statusText = ''; state.targeting = null; state.cardsSig = '';
    render();
    pushTail(state.qa.actions, { kind: 'back_to_pick', round: engine.round, sparxieIntox: engine.sparxie ? engine.sparxie.intox : 0, at: nowMs() }, 100);
    emit('sparkle:fools-turn-end', { next: 'PLAYER_PICK', round: engine.round, barRefilled: !!done.barRefilled, at: nowMs() });
    // Garment stakes Trigger B: 50% / 75% tipsy auto-unequip milestones.
    await processTurnMilestones(token);
    if (!alive(token)) return;
    maybeStartTipsyIdle();
    // Trade-Back Bargain: after a drinking turn, offer a garment trade when eligible.
    await processPendingTradeBack(token);
  }

  // ─────────────────────────── v3: Garment stakes (Trigger A / Trigger B) ───────────────────────────

  function renderGarmentPickModal() {
    var items = state.garmentPickItems || [];
    var sig = 'v1|' + items.map(function (x) { return x.family + ':' + x.piece; }).join(',') + '#' +
      (state.garmentPickCause || '') + '#' + (state.garmentPickBusy ? 'busy' : 'idle');
    if (els.garmentModal) els.garmentModal.classList.remove('hidden');
    if (state.garmentSig === sig) return;
    state.garmentSig = sig;
    if (els.garmentSub) {
      els.garmentSub.textContent = state.garmentPickCause === 'overkill'
        ? 'Sparxie vượt Max +6 và gục xuống vì quá chén (Overkill)! Bạn được quyền chọn 1 món đồ cô ấy đang mặc để lấy.'
        : 'Sparxie thua lượt uống này (Say chạm Max)! Bạn được quyền chọn 1 món đồ cô ấy đang mặc để lấy.';
    }
    var has = items.length > 0;
    if (els.garmentNone) els.garmentNone.classList.toggle('hidden', has);
    if (els.garmentContinue) els.garmentContinue.classList.toggle('hidden', has);
    if (els.garmentList) {
      els.garmentList.innerHTML = '';
      items.forEach(function (item) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'fools-garment-card';
        b.setAttribute('data-fools-piece', item.piece);
        b.setAttribute('data-fools-family', item.family);
        b.disabled = !!state.garmentPickBusy;
        var ico = document.createElement('span'); ico.className = 'fools-garment-card-ico';
        ico.textContent = item.family === 'accessory' ? '🎀' : (item.family === 'lingerie' ? '👙' : '👗');
        var body = document.createElement('span'); body.className = 'fools-garment-card-body';
        var nm = document.createElement('span'); nm.className = 'fools-garment-card-name'; nm.textContent = item.label || item.piece;
        var fam = document.createElement('span'); fam.className = 'fools-garment-card-fam'; fam.textContent = familyLabel(item.family);
        body.appendChild(nm); body.appendChild(fam);
        var take = document.createElement('span'); take.className = 'fools-garment-card-take'; take.textContent = 'Lấy món này';
        b.appendChild(ico); b.appendChild(body); b.appendChild(take);
        els.garmentList.appendChild(b);
      });
    }
  }

  // Trigger A: opens the garment-pick modal and resolves once the player chose
  // 1 equipped garment (or immediately when nothing removable is left).
  function openGarmentPick(opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var cause = opts.cause || 'drink_loss';
      var items = plainItems(getEquippedItems());
      state.garmentPickCause = cause;
      state.garmentPickItems = items;
      state.garmentPickBusy = false;
      state.garmentSig = '';
      if (!items.length) {
        state.lastGarmentPick = { piece: '', family: '', label: '', cause: cause, by: 'none', count: 0, at: nowMs() };
        pushTail(state.qa.garmentEvents, { kind: 'none', cause: cause, at: nowMs() }, 80);
        pushTail(state.qa.actions, { kind: 'garment_pick_none', cause: cause, at: nowMs() }, 100);
        showToast('👗 Sparxie thua lượt này — nhưng cô ấy chẳng còn món đồ nào để lấy!', { tone: 'info', durationMs: 2800 });
        enqueueLine('garment_none');
        applyFoolsExpression(CFG.expr.playfulAlt, { source: 'fools:garment:none', fadeMs: 200 });
        emit('sparkle:fools-garment-pick', { phase: 'none', cause: cause, at: nowMs() });
        resolve({ ok: true, none: true });
        return;
      }
      state.garmentPickOpen = true;
      state.busy = false; // interactive modal: panel is locked by garmentPickOpen, not busy
      garmentPickWaiter = { resolve: resolve };
      pushTail(state.qa.actions, { kind: 'garment_pick_open', cause: cause, items: items.map(function (x) { return x.piece; }), at: nowMs() }, 100);
      pushTail(state.qa.garmentEvents, { kind: 'open', cause: cause, items: items.map(function (x) { return x.piece; }), at: nowMs() }, 80);
      emit('sparkle:fools-garment-pick', { phase: 'open', cause: cause, items: items.slice(), at: nowMs() });
      render();
    });
  }

  // Player freely picks 1 equipped garment/accessory from the Trigger A modal:
  // unequip (existing gravity drop physics) → record in takenGarments → shy line.
  function chooseGarment(piece, family) {
    if (!state.garmentPickOpen || state.garmentPickBusy) return { ok: false, error: 'no_garment_pick' };
    if (!engine) return { ok: false, error: 'no_engine' };
    var live = getEquippedItems();
    var item = live.filter(function (x) { return x.piece === piece && (!family || x.family === family); })[0] ||
      (state.garmentPickItems || []).filter(function (x) { return x.piece === piece && (!family || x.family === family); })[0];
    if (!item) return { ok: false, error: 'item_not_found' };
    state.garmentPickBusy = true;
    var ok = unequipPiece(item);
    if (!ok) {
      state.garmentPickBusy = false;
      showToast('Không thể cởi ' + (item.label || item.piece) + ' lúc này — thử món khác nhé.', { tone: 'warn', durationMs: 2200 });
      renderGarmentPickModal();
      return { ok: false, error: 'unequip_failed' };
    }
    var cause = state.garmentPickCause || 'drink_loss';
    var rec = engine.recordGarmentTaken({
      piece: item.piece, family: item.family, label: item.label || item.piece,
      familyLabel: familyLabel(item.family), by: 'player', cause: cause
    });
    state.lastGarmentPick = { piece: item.piece, family: item.family, label: item.label || item.piece, cause: cause, by: 'player', count: rec.count || 0, at: nowMs() };
    pushTail(state.qa.garmentEvents, { kind: 'taken', piece: item.piece, family: item.family, label: item.label || item.piece, by: 'player', cause: cause, count: rec.count || 0, at: nowMs() }, 80);
    pushTail(state.qa.actions, { kind: 'garment_taken', piece: item.piece, family: item.family, cause: cause, count: rec.count || 0, at: nowMs() }, 100);
    // Shy reaction: Exp_08_ShyBlush / Exp_14_Pout (aliased) + shy_blush voice preset.
    applyFoolsExpression(Math.random() < 0.5 ? 'Exp_08_ShyBlush' : 'Exp_14_Pout', { source: 'fools:garment:shy', fadeMs: 200 });
    enqueueLine('shy_blush', { isolateExpression: true });
    showToast('👗 Bạn đã lấy ' + (item.label || item.piece) + ' của Sparxie! (Đồ đã mất: ' + (rec.count || 0) + ' món)', { tone: 'good', durationMs: 3200 });
    state.garmentPickBusy = false; state.garmentPickOpen = false; state.garmentPickItems = [];
    state.cardsSig = ''; state.takenSig = ''; state.garmentSig = '';
    if (els.garmentModal) els.garmentModal.classList.add('hidden');
    if (els.garmentList) els.garmentList.innerHTML = '';
    var w = garmentPickWaiter; garmentPickWaiter = null;
    emit('sparkle:fools-garment-pick', { phase: 'chosen', piece: item.piece, family: item.family, label: item.label || item.piece, by: 'player', cause: cause, count: rec.count || 0, at: nowMs() });
    if (w && typeof w.resolve === 'function') { try { w.resolve({ ok: true, garment: rec.garment, item: item, count: rec.count || 0 }); } catch (_) {} }
    if (state.panelOpen) render();
    return { ok: true, garment: rec.garment, item: item, count: rec.count || 0 };
  }

  // Empty-state fallback for the Trigger A modal (no removable garment left).
  function garmentContinue() {
    if (!state.garmentPickOpen) return { ok: false, error: 'no_garment_pick' };
    state.garmentPickOpen = false; state.garmentPickBusy = false; state.garmentPickItems = []; state.garmentSig = '';
    if (els.garmentModal) els.garmentModal.classList.add('hidden');
    if (els.garmentList) els.garmentList.innerHTML = '';
    var w = garmentPickWaiter; garmentPickWaiter = null;
    pushTail(state.qa.garmentEvents, { kind: 'skipped', cause: state.garmentPickCause || '', at: nowMs() }, 80);
    if (w && typeof w.resolve === 'function') { try { w.resolve({ ok: true, none: true, skipped: true }); } catch (_) {} }
    if (state.panelOpen) render();
    return { ok: true, none: true };
  }

  // Trigger B: tipsy milestones (50% / 75% Max, once per round each). Sparxie
  // complains she's hot/tipsy, auto-picks 1 of her own garments to remove
  // (drop physics via unequipPiece) and the idle switches to reflux_tipsy_idle.
  async function processTurnMilestones(token) {
    var list = (state.lastTurnMilestones || []).slice();
    state.lastTurnMilestones = [];
    if (!list.length || !engine) return { handled: [] };
    list.sort(function (a, b) { return a - b; });
    state.busy = true; // lock picking while the tipsy auto-unequip plays out
    render();
    var handled = [];
    try {
      for (var i = 0; i < list.length; i++) {
        if (!alive(token)) break;
        var pct = list[i];
        var live = getEquippedItems();
        var item = live[0] || null;
        var cause = 'tipsy_' + pct;
        if (!item) {
          pushTail(state.qa.garmentEvents, { kind: 'milestone_none', percent: pct, at: nowMs() }, 80);
          continue;
        }
        var ok = unequipPiece(item);
        if (!ok) {
          pushTail(state.qa.garmentEvents, { kind: 'milestone_failed', percent: pct, piece: item.piece, at: nowMs() }, 80);
          continue;
        }
        var rec = engine.recordGarmentTaken({
          piece: item.piece, family: item.family, label: item.label || item.piece,
          familyLabel: familyLabel(item.family), by: 'sparxie', cause: cause
        });
        state.lastMilestone = { percent: pct, piece: item.piece, family: item.family, label: item.label || item.piece, cause: cause, count: rec.count || 0, at: nowMs() };
        pushTail(state.qa.garmentEvents, { kind: 'milestone', percent: pct, piece: item.piece, family: item.family, label: item.label || item.piece, by: 'sparxie', cause: cause, count: rec.count || 0, at: nowMs() }, 80);
        pushTail(state.qa.actions, { kind: 'tipsy_milestone', percent: pct, piece: item.piece, count: rec.count || 0, at: nowMs() }, 100);
        showToast('💦 Sparxie say ' + pct + '% — nóng quá, cô ấy tự cởi ' + (item.label || item.piece) + '!', { tone: 'warn', durationMs: 3200 });
        enqueueLine(pct >= 75 ? 'garment_tipsy_75' : 'garment_tipsy_50');
        applyFoolsExpression(pct >= 75 ? CFG.expr.shy : CFG.expr.tongue, { source: 'fools:milestone:' + pct, fadeMs: 200 });
        emit('sparkle:fools-garment-milestone', { percent: pct, piece: item.piece, family: item.family, label: item.label || item.piece, count: rec.count || 0, at: nowMs() });
        handled.push(pct);
        state.cardsSig = ''; state.takenSig = '';
        render();
        await sleep(320, token);
      }
    } catch (err) {
      console.warn('[Fools] processTurnMilestones error:', err && err.message ? err.message : err);
    } finally {
      // Safety: the tipsy bus must never stay locked on an unexpected error.
      if (alive(token)) {
        state.busy = false;
        state.cardsSig = '';
        try { render(); } catch (_) {}
      }
    }
    return { handled: handled };
  }

  // ─────────────────────────── v3: Trade-Back Bargain ───────────────────────────

  function renderTradeBackModal() {
    var offer = state.tradeBackOffer;
    if (!offer) return;
    if (els.tradeBackModal) els.tradeBackModal.classList.remove('hidden');
    var taken = offer.taken || [];
    var rules = offer.rules || [];
    var choosing = !!state.tradeBackChoosing && !state.busy;
    var sig = 'v2|' + taken.map(function (g) { return g.id + ':' + g.piece; }).join(',') + '#' + state.tradeBackSelGarment + '#' +
      rules.map(function (r) { return r.id; }).join(',') + '#' + state.tradeBackSelRule + '#' + (choosing ? 'choose' : 'wait') + '#' +
      offer.reduceAmount + '#' + offer.playerIntox + '#' + offer.playerMax;
    if (state.tradeBackSig === sig) return;
    state.tradeBackSig = sig;
    if (els.tradeBackGarmentCount) els.tradeBackGarmentCount.textContent = '(' + taken.length + ' món)';
    if (els.tradeBackIntro) {
      els.tradeBackIntro.textContent = 'Sparxie đang giữ ' + taken.length + ' món đồ của bạn. Trả lại 1 món để đổi lấy: giảm Say của bạn hoặc gỡ 1 luật đang áp dụng.' +
        (choosing ? '' : ' — nghe Sparxie nài nỉ chút đã…');
    }
    if (els.tradeBackGarments) {
      els.tradeBackGarments.innerHTML = '';
      taken.forEach(function (g, idx) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'fools-tradeback-garment' + (idx === state.tradeBackSelGarment ? ' is-selected' : '');
        b.setAttribute('data-tb-garment-index', String(idx));
        b.setAttribute('data-tb-piece', g.piece);
        b.setAttribute('aria-pressed', idx === state.tradeBackSelGarment ? 'true' : 'false');
        b.disabled = !choosing;
        var ico = document.createElement('span'); ico.className = 'fools-tradeback-garment-ico'; ico.textContent = g.by === 'sparxie' ? '💦' : '👗';
        var body = document.createElement('span'); body.className = 'fools-tradeback-garment-body';
        var nm = document.createElement('span'); nm.className = 'fools-tradeback-garment-name'; nm.textContent = g.label || g.piece;
        var meta = document.createElement('span'); meta.className = 'fools-tradeback-garment-meta';
        meta.textContent = (familyLabel(g.family) ? familyLabel(g.family) + ' • ' : '') + garmentOwnerLabel(g.by) + (g.cause ? ' • ' + garmentCauseLabel(g.cause) : '');
        body.appendChild(nm); body.appendChild(meta);
        var chk = document.createElement('span'); chk.className = 'fools-tradeback-check'; chk.textContent = idx === state.tradeBackSelGarment ? '✓' : '';
        b.appendChild(ico); b.appendChild(body); b.appendChild(chk);
        els.tradeBackGarments.appendChild(b);
      });
    }
    if (els.tradeBackIntox) {
      els.tradeBackIntox.disabled = !choosing || !offer.canReduceIntox;
      els.tradeBackIntox.innerHTML = '';
      var i1 = document.createElement('span'); i1.className = 'fools-tradeback-opt-ico'; i1.textContent = '💧';
      var i2 = document.createElement('span'); i2.className = 'fools-tradeback-opt-body';
      var i3 = document.createElement('b'); i3.textContent = 'Giảm Say của bạn: −' + fmtNum(offer.reduceAmount) + ' điểm';
      var i4 = document.createElement('span'); i4.className = 'fools-tradeback-opt-sub';
      i4.textContent = offer.canReduceIntox
        ? ('Say ' + fmtNum(offer.playerIntox) + ' → ' + fmtNum(offer.playerAfterReduce) + ' / ' + fmtNum(offer.playerMax))
        : 'Bạn đang tỉnh táo (Say = 0) — không cần giảm.';
      i2.appendChild(i3); i2.appendChild(i4);
      els.tradeBackIntox.appendChild(i1); els.tradeBackIntox.appendChild(i2);
      els.tradeBackIntox.title = offer.canReduceIntox ? ('Đổi món đồ đã chọn lấy giảm ' + fmtNum(offer.reduceAmount) + ' Say') : 'Say của bạn đang bằng 0';
    }
    if (els.tradeBackRules) {
      els.tradeBackRules.innerHTML = '';
      if (!rules.length) {
        var none = document.createElement('div'); none.className = 'fools-tradeback-rules-none';
        none.textContent = 'Không có luật nào đang áp dụng.';
        els.tradeBackRules.appendChild(none);
      }
      rules.forEach(function (r) {
        var rb = document.createElement('button');
        rb.type = 'button';
        rb.className = 'fools-tradeback-rule fools-rule-card--' + (r.tone || 'warn') + (state.tradeBackSelRule === r.id ? ' is-selected' : '');
        rb.setAttribute('data-tb-rule-id', r.id);
        rb.setAttribute('aria-pressed', state.tradeBackSelRule === r.id ? 'true' : 'false');
        rb.disabled = !choosing;
        var ric = document.createElement('span'); ric.className = 'fools-tradeback-rule-ico'; ric.textContent = r.icon || '📜';
        var rbody = document.createElement('span'); rbody.className = 'fools-tradeback-rule-body';
        var rn = document.createElement('b'); rn.textContent = r.name || r.id;
        var rd = document.createElement('span'); rd.className = 'fools-tradeback-rule-desc'; rd.textContent = r.desc || '';
        rbody.appendChild(rn); rbody.appendChild(rd);
        rb.appendChild(ric); rb.appendChild(rbody);
        els.tradeBackRules.appendChild(rb);
      });
    }
    if (els.tradeBackRemove) {
      var sel = rules.filter(function (r) { return r.id === state.tradeBackSelRule; })[0];
      els.tradeBackRemove.textContent = sel ? ('📜 Gỡ luật: ' + (sel.icon || '') + ' ' + sel.name) : '📜 Gỡ luật đã chọn';
      els.tradeBackRemove.disabled = !choosing || !sel;
    }
    if (els.tradeBackDecline) {
      els.tradeBackDecline.disabled = !choosing;
      els.tradeBackDecline.textContent = 'Từ chối (Giữ lại món đồ)';
    }
  }

  // Opens the Trade-Back Bargain modal when eligible: plays reflux_tease_lean.vmd
  // with Exp_05_WinkTease → Exp_14_Pout (Exp_08_Pout) + persuasive TTS, then
  // unlocks the choices and resolves when the player decides.
  async function openTradeBackOffer(token) {
    token = (token == null) ? state.runToken : token;
    if (!engine || !state.panelOpen || state.busy || state.flow !== 'pick' || engine.state !== 'PLAYER_PICK') return { ok: false, error: 'not_allowed' };
    if (state.garmentPickOpen || state.tradeBackOpen || state.hanabiMilkOpen || state.hanabiMilkBusy) return { ok: false, error: 'modal_open' };
    var offer = null;
    try { offer = engine.getTradeBackOffer(); } catch (_) { offer = null; }
    if (!offer || !offer.eligible) return { ok: false, error: 'not_eligible', reason: offer ? offer.reason : 'no_offer' };
    stopTipsyIdle('trade_back');
    if (state.targeting) cancelTargeting(true);
    state.tradeBackOffer = clone(offer);
    state.tradeBackSelGarment = 0;
    state.tradeBackSelRule = (offer.rules && offer.rules[0]) ? offer.rules[0].id : '';
    state.tradeBackOpen = true; state.tradeBackChoosing = false;
    state.tradeBackSig = '';
    state.cardSellMode = false; state.cardsSig = '';
    pushTail(state.qa.tradeBackEvents, {
      kind: 'offer', takenCount: offer.takenCount, playerIntox: offer.playerIntox, playerMax: offer.playerMax,
      reduceAmount: offer.reduceAmount, rules: (offer.rules || []).map(function (r) { return r.id; }), at: nowMs()
    }, 60);
    pushTail(state.qa.actions, { kind: 'trade_back_open', takenCount: offer.takenCount, reduceAmount: offer.reduceAmount, at: nowMs() }, 100);
    emit('sparkle:fools-trade-back', { phase: 'offer', offer: clone(offer), at: nowMs() });
    render();
    // Persuasive tease: reflux_tease_lean.vmd + Exp_05_WinkTease / Exp_14_Pout.
    enqueueLine('trade_back_offer', { isolateExpression: true });
    try {
      await playCelebration('refluxTeaseLean', {
        source: 'fools_tradeback',
        exprDefault: CFG.expr.smug /* Exp_05_WinkTease */,
        exprAlt: 'Exp_14_Pout' /* → Exp_08_Pout */
      }, token);
    } catch (err) {
      console.warn('[Fools] trade-back tease error:', err && err.message ? err.message : err);
      if (state.celebration && state.celebration.source === 'fools_tradeback') state.celebration = null;
    }
    if (!alive(token) || !state.tradeBackOpen) return { ok: false, error: 'aborted' };
    // Safety: never leave the Trade-Back modal locked if the tease failed early.
    state.tradeBackChoosing = true;
    state.busy = false;
    render();
    emit('sparkle:fools-trade-back', { phase: 'ready', offer: clone(state.tradeBackOffer || offer), at: nowMs() });
    return await new Promise(function (resolve) { tradeBackWaiter = { resolve: resolve }; });
  }

  function processPendingTradeBack(token) {
    if (!state.pendingTradeBack) return Promise.resolve({ ok: false, skipped: true });
    state.pendingTradeBack = false;
    if (!engine || !alive(token)) return Promise.resolve({ ok: false, skipped: true });
    if (state.flow !== 'pick' || state.busy || engine.state !== 'PLAYER_PICK' || state.preview || state.hanabiMilkOpen || state.hanabiMilkBusy) return Promise.resolve({ ok: false, skipped: true });
    var offer = null;
    try { offer = engine.getTradeBackOffer(); } catch (_) { offer = null; }
    if (!offer || !offer.eligible) return Promise.resolve({ ok: false, skipped: true, reason: offer ? offer.reason : 'no_offer' });
    return openTradeBackOffer(token);
  }

  // payload: { accept:false } / { choice:'decline' } to decline, or
  // { accept:true, garmentIndex, choice:'intox' } or
  // { accept:true, garmentIndex, choice:'rule', ruleId }. Missing garmentIndex /
  // ruleId fall back to the modal's current selections.
  function tradeBackAction(payload) {
    if (!engine || !state.tradeBackOpen || !state.tradeBackOffer) return { ok: false, error: 'no_trade_back' };
    if (!state.tradeBackChoosing || state.busy) {
      showToast('⏳ Đợi Sparxie nài nỉ xong đã~', { tone: 'info', durationMs: 1600 });
      return { ok: false, error: 'not_ready' };
    }
    payload = payload || {};
    var req;
    if (payload.accept === false || payload.choice === 'decline' || payload.action === 'decline') {
      req = { accept: false };
    } else {
      var gi = (payload.garmentIndex != null) ? Math.floor(Number(payload.garmentIndex)) : state.tradeBackSelGarment;
      var choice = payload.choice || (payload.ruleId ? 'rule' : 'intox');
      if (choice === 'decline') req = { accept: false };
      else if (choice === 'rule' || choice === 'remove_rule') req = { accept: true, garmentIndex: gi, choice: 'rule', ruleId: payload.ruleId || state.tradeBackSelRule };
      else if (choice === 'intox' || choice === 'reduce_intox' || payload.accept === true) req = { accept: true, garmentIndex: gi, choice: 'intox' };
      else return { ok: false, error: 'invalid_choice', choice: choice };
    }
    var res = engine.resolveTradeBack(req);
    if (!res.ok) {
      showToast('Không thể thương lượng như vậy — thử chọn món đồ / luật khác nhé.', { tone: 'warn', durationMs: 2200 });
      try { state.tradeBackOffer = clone(engine.getTradeBackOffer()); } catch (_) {}
      state.tradeBackSig = '';
      renderTradeBackModal();
      return res;
    }
    // Accept: immediately re-equip the returned garment on the 3D character and
    // sync the outfit panel toggles.
    var reequipped = false;
    if (res.accepted && res.garment && res.garment.piece) {
      reequipped = reequipPiece({ piece: res.garment.piece, family: res.garment.family });
    }
    state.tradeBackOpen = false; state.tradeBackChoosing = false; state.tradeBackOffer = null; state.tradeBackSig = '';
    if (els.tradeBackModal) els.tradeBackModal.classList.add('hidden');
    state.cardsSig = ''; state.takenSig = '';
    if (!res.accepted) {
      state.lastTradeBack = { accepted: false, declined: true, takenCount: res.takenCount, at: nowMs() };
      pushTail(state.qa.tradeBackEvents, { kind: 'declined', takenCount: res.takenCount, at: nowMs() }, 60);
      pushTail(state.qa.actions, { kind: 'trade_back_declined', takenCount: res.takenCount, at: nowMs() }, 100);
      showToast('🤝 Bạn từ chối lời đề nghị — giữ lại món đồ, Sparxie vẫn giữ đồ của bạn.', { tone: 'info', durationMs: 2800 });
      enqueueLine('trade_back_decline');
      applyFoolsExpression('Exp_14_Pout' /* → Exp_08_Pout */, { source: 'fools:tradeback:decline', fadeMs: 200 });
      emit('sparkle:fools-trade-back', { phase: 'resolved', accepted: false, declined: true, takenCount: res.takenCount, at: nowMs() });
    } else if (res.choice === 'intox') {
      state.lastTradeBack = {
        accepted: true, choice: 'intox', garment: res.garment, reduced: res.reduced,
        playerBefore: res.playerBefore, playerAfter: res.playerAfter, playerMax: res.playerMax,
        takenCount: res.takenCount, reequipped: reequipped, at: nowMs()
      };
      pushTail(state.qa.tradeBackEvents, {
        kind: 'accept_intox', piece: res.garment.piece, family: res.garment.family, reduced: res.reduced,
        playerBefore: res.playerBefore, playerAfter: res.playerAfter, playerMax: res.playerMax,
        takenCount: res.takenCount, reequipped: reequipped, at: nowMs()
      }, 60);
      pushTail(state.qa.actions, { kind: 'trade_back_intox', piece: res.garment.piece, reduced: res.reduced, playerAfter: res.playerAfter, reequipped: reequipped, at: nowMs() }, 100);
      showToast('💧 Đã trả ' + (res.garment.label || res.garment.piece) + ' cho Sparxie — Say của bạn giảm ' + fmtNum(res.reduced) +
        ' (còn ' + fmtNum(res.playerAfter) + '/' + fmtNum(res.playerMax) + ')!', { tone: 'good', durationMs: 3400 });
      enqueueLine('trade_back_intox');
      applyFoolsExpression(CFG.expr.playful /* Exp_01_Happy */, { source: 'fools:tradeback:intox', fadeMs: 200 });
      emit('sparkle:fools-trade-back', {
        phase: 'resolved', accepted: true, choice: 'intox', garment: res.garment, reduced: res.reduced,
        playerAfter: res.playerAfter, takenCount: res.takenCount, reequipped: reequipped, at: nowMs()
      });
    } else if (res.choice === 'rule') {
      state.lastTradeBack = {
        accepted: true, choice: 'rule', garment: res.garment, removedRule: res.removedRule,
        activeRules: (res.activeRules || []).slice(), takenCount: res.takenCount, reequipped: reequipped, at: nowMs()
      };
      pushTail(state.qa.tradeBackEvents, {
        kind: 'accept_rule', piece: res.garment.piece, family: res.garment.family, ruleId: res.removedRule ? res.removedRule.id : '',
        takenCount: res.takenCount, reequipped: reequipped, at: nowMs()
      }, 60);
      pushTail(state.qa.actions, { kind: 'trade_back_rule', piece: res.garment.piece, ruleId: res.removedRule ? res.removedRule.id : '', reequipped: reequipped, at: nowMs() }, 100);
      showToast('📜 Đã trả ' + (res.garment.label || res.garment.piece) + ' — gỡ luật ' + (res.removedRule ? res.removedRule.name : '') + '!', { tone: 'good', durationMs: 3400 });
      enqueueLine('trade_back_rule');
      applyFoolsExpression(CFG.expr.smug, { source: 'fools:tradeback:rule', fadeMs: 200 });
      emit('sparkle:fools-trade-back', {
        phase: 'resolved', accepted: true, choice: 'rule', garment: res.garment, removedRule: res.removedRule,
        takenCount: res.takenCount, reequipped: reequipped, at: nowMs()
      });
    }
    var w = tradeBackWaiter; tradeBackWaiter = null;
    if (w && typeof w.resolve === 'function') { try { w.resolve(res); } catch (_) {} }
    if (state.panelOpen) render();
    maybeStartTipsyIdle();
    return res;
  }

  // ─────────────────────────── v3.1: Sữa Hanabi (first-loss offer) ───────────────────────────

  function hanabiQa(kind, extra) {
    var rec = Object.assign({ kind: kind, at: nowMs() }, extra || {});
    pushTail(state.qa.hanabiMilkEvents, rec, 240);
    return rec;
  }
  function hanabiEmit(phase, extra) {
    var rec = Object.assign({ phase: phase, at: nowMs() }, extra || {});
    emit('sparkle:fools-hanabi-milk', rec);
    return rec;
  }
  function hanabiOutfitSnapshot() {
    var panel = getOutfitPanel();
    var st = null;
    try { st = panel && typeof panel.getState === 'function' ? panel.getState() : null; } catch (_) { st = null; }
    var fam = (st && st.family) || 'default';
    return { st: st, fam: fam, topOn: !!(st && st.pieces && st.pieces[fam] && st.pieces[fam].Top) };
  }
  function hanabiIsTopOn() { return !!hanabiOutfitSnapshot().topOn; }
  function getHanabiMilkOffer() {
    if (!state.hanabiMilkOpen) return null;
    return {
      open: true, choosing: !!state.hanabiMilkChoosing && !state.hanabiMilkBusy,
      busy: !!state.hanabiMilkBusy, phase: state.hanabiMilkPhase || '',
      last: state.lastHanabiMilk ? clone(state.lastHanabiMilk) : null
    };
  }
  function isHanabiMilkOpen() { return !!(state.hanabiMilkOpen || state.hanabiMilkBusy); }

  function renderHanabiMilkModal() {
    if (!els.hanabiModal) return;
    var choosing = !!state.hanabiMilkChoosing && !state.hanabiMilkBusy;
    var busy = !!state.hanabiMilkBusy;
    // Never cover the 3D serve animation: hide while serving / busy.
    if (busy || state.hanabiMilkPhase === 'serving') {
      els.hanabiModal.classList.add('hidden');
      state.hanabiMilkSig = '';
      return;
    }
    els.hanabiModal.classList.remove('hidden');
    var sig = 'h1|' + (choosing ? 'choose' : 'wait') + '#' + (busy ? 'busy' : 'idle') + '#' + (state.hanabiMilkPhase || '');
    if (state.hanabiMilkSig === sig) return;
    state.hanabiMilkSig = sig;
    if (els.hanabiSub) {
      els.hanabiSub.textContent = busy || state.hanabiMilkPhase === 'serving'
        ? 'Sparxie đang vắt Sữa Hanabi rót đầy ly rồi dâng cho bạn…'
        : 'Anh ơi... ván đầu tiên anh thua rồi, em thấy áy náy quá. Anh có muốn uống Sữa Hanabi của em không? Uống xong coi như ván thua đó chưa từng xảy ra nha~';
    }
    if (els.hanabiAccept) {
      els.hanabiAccept.disabled = !choosing;
      els.hanabiAccept.textContent = busy ? '⏳ Đang phục vụ Sữa Hanabi…' : '🥛 Uống Sữa Hanabi (-1 ván thua)';
    }
    if (els.hanabiDecline) {
      els.hanabiDecline.disabled = !choosing;
      els.hanabiDecline.textContent = busy ? '⏳ Đang phục vụ…' : 'Từ chối';
    }
    if (els.hanabiNote) {
      els.hanabiNote.textContent = busy
        ? 'Sparxie cởi tạm Áo để phục vụ bạn, rồi mặc lại ngay khi xong.'
        : 'Uống Sữa Hanabi: xóa ván thua vừa rồi (−1 ván thua), hồi Say của bạn về 0 và chơi tiếp ngay ván này. Từ chối: giữ nguyên ván thua và chơi tiếp bình thường.';
    }
  }

  // Opens the first-loss offer modal: Sparxie asks (TTS + subtitle) whether the
  // player wants to drink her milk, then unlocks the 2 choices. Resolves with
  // { ok, accepted } when the player picks (or { ok:false } when cancelled).
  async function openHanabiMilkOffer(token) {
    token = (token == null) ? state.runToken : token;
    if (!engine || !state.panelOpen || !alive(token)) return { ok: false, error: 'aborted' };
    if (state.hanabiMilkOpen || state.hanabiMilkBusy) return { ok: false, error: 'already_open' };
    var can = false;
    try { can = engine.shouldOfferHanabiMilk(); } catch (_) { can = false; }
    if (!can) return { ok: false, error: 'not_eligible' };
    // One-time flag: mark BEFORE showing the prompt so it can never be offered twice.
    state.hanabiMilkOfferedLocal = true;
    try { engine.markHanabiMilkOffered(); } catch (_) {}
    state.hanabiMilkOpen = true; state.hanabiMilkChoosing = false; state.hanabiMilkBusy = false;
    state.hanabiMilkPhase = 'offer'; state.hanabiMilkSig = '';
    state.targeting = null; state.cardSellMode = false; state.cardsSig = '';
    hanabiQa('offer_open', {
      round: engine.round, playerLosses: engine.playerLosses,
      roundWins: clone(engine.roundWins || {}), roundsPlayed: engine.roundsPlayed
    });
    hanabiEmit('offer', { round: engine.round, playerLosses: engine.playerLosses });
    pushTail(state.qa.actions, { kind: 'hanabi_milk_offer', round: engine.round, playerLosses: engine.playerLosses, at: nowMs() }, 100);
    try { applyFoolsExpression('Exp_08_ShyBlush', { source: 'fools:hanabi:offer', fadeMs: 180 }); } catch (_) {}
    try { enqueueLine('hanabi_milk_offer', { isolateExpression: true }); } catch (_) {}
    if (state.panelOpen) render();
    // Give the offer TTS/subtitle a beat (~0.85s) before unlocking the buttons.
    await sleep(850, token);
    if (!alive(token) || !state.hanabiMilkOpen) return { ok: false, accepted: false, reason: 'aborted' };
    state.hanabiMilkChoosing = true;
    state.hanabiMilkSig = '';
    if (state.panelOpen) render();
    hanabiQa('offer_ready', { playerLosses: engine ? engine.playerLosses : null });
    hanabiEmit('offer_ready', { playerLosses: engine ? engine.playerLosses : null });
    // Safety unlock: the modal can never stay locked even if the wait misbehaves.
    var readyTimer = setTimeout(function () {
      if (state.hanabiMilkOpen && !state.hanabiMilkChoosing && !state.hanabiMilkBusy) {
        state.hanabiMilkChoosing = true; state.hanabiMilkSig = ''; if (state.panelOpen) render();
      }
    }, 5000);
    try {
      return await new Promise(function (resolve) { hanabiMilkWaiter = { resolve: resolve }; });
    } finally {
      clearTimeout(readyTimer);
    }
  }

  // Accept / decline "Sữa Hanabi". Accept immediately undoes the counted loss
  // in the engine (playerLosses -1, Sparxie round win undone, player intox = 0)
  // and resolves the modal waiter; finishCheersSequence then plays the serve VMD.
  function hanabiMilkAction(action) {
    if (!engine || !state.hanabiMilkOpen) return { ok: false, error: 'no_offer' };
    if (!state.hanabiMilkChoosing || state.hanabiMilkBusy) {
      showToast('⏳ Đợi Sparxie hỏi xong đã~', { tone: 'info', durationMs: 1600 });
      return { ok: false, error: 'not_ready' };
    }
    action = String(action || '').toLowerCase();
    var accept = (action === 'accept' || action === 'uong' || action === 'drink' || action === 'yes' || action === 'true');
    var decline = (action === 'decline' || action === 'refuse' || action === 'tu_choi' || action === 'no' || action === 'false');
    if (!accept && !decline) return { ok: false, error: 'invalid_action', action: action };
    if (decline) {
      var resD = null;
      try { resD = engine.declineHanabiMilk(); } catch (_) { resD = null; }
      state.hanabiMilkChoosing = false; state.hanabiMilkBusy = false; state.hanabiMilkOpen = false;
      state.hanabiMilkPhase = ''; state.hanabiMilkSig = '';
      state.lastHanabiMilk = {
        accepted: false, declined: true, round: engine.round, playerLosses: engine.playerLosses, at: nowMs()
      };
      if (els.hanabiModal) els.hanabiModal.classList.add('hidden');
      hanabiQa('declined', { round: engine.round, playerLosses: engine.playerLosses });
      hanabiEmit('declined', { round: engine.round, playerLosses: engine.playerLosses });
      pushTail(state.qa.actions, { kind: 'hanabi_milk_declined', round: engine.round, playerLosses: engine.playerLosses, at: nowMs() }, 100);
      showToast('🙅 Bạn từ chối Sữa Hanabi — ván thua vẫn được tính như bình thường.', { tone: 'info', durationMs: 2600 });
      try { enqueueLine('hanabi_milk_decline', { isolateExpression: false }); } catch (_) {}
      try { applyFoolsExpression('Exp_14_Pout', { source: 'fools:hanabi:decline', fadeMs: 200 }); } catch (_) {}
      if (state.panelOpen) render();
      var wD = hanabiMilkWaiter; hanabiMilkWaiter = null;
      if (wD && typeof wD.resolve === 'function') { try { wD.resolve({ ok: true, accepted: false, declined: true, result: resD }); } catch (_) {} }
      return resD || { ok: true, declined: true, playerLosses: engine.playerLosses };
    }
    // Accept: undo the counted loss right now (engine stays in RESOLVE_CHEERS).
    var res = null;
    try { res = engine.acceptHanabiMilk(); } catch (_) { res = null; }
    if (!res || !res.ok) {
      showToast('Không thể nhận Sữa Hanabi lúc này — thử lại nhé.', { tone: 'warn', durationMs: 2000 });
      return { ok: false, error: (res && res.error) || 'accept_failed' };
    }
    state.hanabiMilkChoosing = false; state.hanabiMilkBusy = true; state.hanabiMilkPhase = 'serving'; state.hanabiMilkSig = '';
    state.lastHanabiMilk = {
      accepted: true, served: false, round: res.round,
      playerLossesBefore: res.playerLossesBefore, playerLosses: res.playerLosses,
      playerIntoxBefore: res.playerIntoxBefore, playerIntox: res.playerIntox,
      roundWins: clone(res.roundWins || {}), roundsPlayed: res.roundsPlayed, at: nowMs()
    };
    hanabiQa('accepted', {
      round: res.round, playerLossesBefore: res.playerLossesBefore, playerLosses: res.playerLosses,
      playerIntoxBefore: res.playerIntoxBefore, playerIntox: res.playerIntox,
      roundWins: clone(res.roundWins || {}), roundsPlayed: res.roundsPlayed
    });
    hanabiEmit('accepted', {
      round: res.round, playerLossesBefore: res.playerLossesBefore, playerLosses: res.playerLosses,
      playerIntoxBefore: res.playerIntoxBefore, playerIntox: res.playerIntox
    });
    pushTail(state.qa.actions, { kind: 'hanabi_milk_accepted', round: res.round, playerLossesBefore: res.playerLossesBefore, playerLosses: res.playerLosses, playerIntoxBefore: res.playerIntoxBefore, playerIntox: res.playerIntox, at: nowMs() }, 100);
    // Confirmation toast is shown AFTER the serve VMD completes (finishCheersSequence)
    // so the 3D milking/offering scene stays unobstructed and the toast is not
    // overwritten by completeCheers()'s bar-refill toast.
    try { applyFoolsExpression('Exp_08_ShyBlush', { source: 'fools:hanabi:accept', fadeMs: 160 }); } catch (_) {}
    if (state.panelOpen) render();
    var w = hanabiMilkWaiter; hanabiMilkWaiter = null;
    if (w && typeof w.resolve === 'function') { try { w.resolve({ ok: true, accepted: true, result: res }); } catch (_) {} }
    return res;
  }

  // Props timeline events for hanabi_milk_serve.vmd (glass_show @0.53,
  // pour_start @1.07, pour_end @2.67, offer @3.27, offer_peak @3.93,
  // release @4.05, complete @4.50). Applies the matching expressions + status.
  function onHanabiPropEvent(ev) {
    var d = (ev && ev.detail) || {};
    var evName = String(d.event || '');
    if (!evName) return;
    hanabiQa('prop_' + evName, {
      event: evName, t: d.t, time: Math.round((Number(d.time) || 0) * 1000) / 1000,
      motionId: d.motionId || '',
      glass: d.glass ? { ok: !!d.glass.ok, bone: d.glass.boneName || d.glass.boneJp || '' } : null,
      stream: d.stream ? { ok: !!d.stream.ok, bone: d.stream.boneName || d.stream.boneJp || '' } : null
    });
    hanabiEmit('timeline', {
      event: evName, t: d.t, time: d.time, motionId: d.motionId || '',
      glass: d.glass || null, stream: d.stream || null
    });
    pushTail(state.qa.timelineEvents, {
      event: evName, variant: 'hanabi_milk', motionId: d.motionId || '', t: d.t, time: d.time, at: nowMs(),
      handOk: null, handBone: '', handGlass: '', playerGlass: '', playerSub: '', wasAttached: undefined
    }, 160);
    try {
      if (evName === 'glass_show') {
        applyFoolsExpression('Exp_08_ShyBlush', { source: 'fools:hanabi:glass', fadeMs: 160 });
      } else if (evName === 'pour_start') {
        setStatus('🥛 Sữa Hanabi: Sparxie ôm nắm ngực trái vắt sữa rót đầy ly…');
        applyFoolsExpression('Exp_08_ShyBlush', { source: 'fools:hanabi:pour', fadeMs: 140 });
      } else if (evName === 'pour_end') {
        applyFoolsExpression(CFG.expr.smug /* Exp_05_WinkTease */, { source: 'fools:hanabi:pourEnd', fadeMs: 160 });
      } else if (evName === 'offer') {
        setStatus('🥛 Sữa Hanabi: Sparxie dâng ly Sữa Hanabi đầy ắp cho bạn…');
        applyFoolsExpression(CFG.expr.playfulAlt /* Exp_04_WinkL */, { source: 'fools:hanabi:offer', fadeMs: 160 });
      } else if (evName === 'offer_peak') {
        applyFoolsExpression('Exp_16_KissPucker', { source: 'fools:hanabi:offerPeak', fadeMs: 160 });
      } else if (evName === 'release') {
        setStatus('🥛 Sữa Hanabi: cất ly, trở lại bình thường…');
      } else if (evName === 'complete') {
        applyFoolsExpression(CFG.expr.playful /* Exp_01_Happy */, { source: 'fools:hanabi:complete', fadeMs: 180 });
      }
    } catch (_) {}
  }

  // Plays the Sữa Hanabi serve: temporarily removes "Áo" (Top) silently (no
  // drop physics), runs hanabi_milk_serve.vmd + the props timeline (glass on
  // right wrist, milk stream from left breast, liquid fill 0.001 → 1.0),
  // re-equips Top in finally, and hides the modal. Abort-safe.
  async function playHanabiMilkServe(token) {
    token = (token == null) ? state.runToken : token;
    if (!alive(token)) return { ok: false, error: 'aborted' };
    var props = getProps();
    var durMs = CFG.durations.hanabiMilk;
    var id = 'fools_hanabi_milk_' + (++state.seq);
    var ctx = {
      motionId: id, completed: false, why: '', topRemoved: false, topRestored: false,
      underwearRemoved: [], underwearRestored: false, coverHeld: false, coverReleased: false, startedAt: nowMs()
    };
    state.hanabiServeCtx = ctx;
    state.hanabiMilkOpen = true; state.hanabiMilkBusy = true; state.hanabiMilkChoosing = false;
    state.hanabiMilkPhase = 'serving'; state.hanabiMilkSig = '';
    state.busy = true; state.flow = 'cheers'; state.targeting = null; state.cheerCtx = null;
    state.lastMotion = { id: id, kind: 'hanabi_milk', vmd: CFG.vmd.hanabiMilk, durationMs: durMs, startedAt: nowMs() };
    state.lastMotionId = id;
    hanabiQa('serve_start', { motionId: id, vmd: CFG.vmd.hanabiMilk, round: engine ? engine.round : 0 });
    hanabiEmit('serve_start', { motionId: id, vmd: CFG.vmd.hanabiMilk });
    pushTail(state.qa.actions, { kind: 'hanabi_milk_serve_start', motionId: id, vmd: CFG.vmd.hanabiMilk, at: nowMs() }, 100);
    emit('sparkle:fools-timeline', { phase: 'start', kind: 'hanabi_milk', variant: 'hanabi_milk', motionId: id, vmd: CFG.vmd.hanabiMilk, at: nowMs() });
    setStatus('🥛 Sữa Hanabi: Sparxie chuẩn bị ly và sữa…');
    var why = 'no_3d';
    try {
      // 1) Condition BEFORE the animation:
      //    a) hold any active cover overlay (chest / womb / face shield) so the
      //       serve VMD is never fought by it; it resumes only after the serve;
      //    b) mark the garments about to be hidden as temporarily concealed in
      //       the reactions layer, so hiding them never triggers the cover
      //       gesture / speech / expression / reminders;
      //    c) silently remove "Áo" (Top) and every worn underwear piece (no drop
      //       physics, no outfit-change event, no persistence) and put them all
      //       back on in finally.
      try {
        var os = hanabiOutfitSnapshot();
        var topFam = os.fam || 'default';
        var topPiece = HANABI_TOP_BY_FAMILY[topFam] || 'Top';
        var topOn = hanabiPieceOn(os.st, topFam, topPiece);
        var undies = collectHanabiUnderwearItems(os.st);
        var concealItems = [];
        if (topOn) concealItems.push({ family: topFam, piece: topPiece, wasOn: true });
        undies.forEach(function (it) { concealItems.push({ family: it.family, piece: it.piece, wasOn: true }); });
        ctx.tempConceal = concealItems.map(function (it) { return { family: it.family, piece: it.piece }; });
        try { ctx.coverHeld = holdHanabiCover('hanabi_milk'); } catch (_) { state.hanabiCoverHeld = false; }
        if (concealItems.length) beginHanabiTempConceal(concealItems);
        if (topOn) {
          var removed = setPieceSilent({ piece: topPiece, family: topFam }, false);
          if (removed) {
            state.hanabiTopTempOff = true; state.hanabiTopFamily = topFam; state.hanabiTopPiece = topPiece;
            ctx.topRemoved = true; state.takenSig = ''; state.cardsSig = '';
          }
          hanabiQa('top_removed', { ok: removed, family: topFam, piece: topPiece });
          hanabiEmit('top_removed', { ok: removed, family: topFam, piece: topPiece });
        } else {
          hanabiQa('top_removed', { ok: false, skipped: true, reason: 'not_wearing_top', family: topFam, piece: topPiece });
        }
        // Hide every worn underwear piece for the duration of the serve VMD.
        var undieRemoved = [];
        undies.forEach(function (it) {
          var okU = setPieceSilent({ piece: it.piece, family: it.family }, false);
          if (okU) undieRemoved.push({ family: it.family, piece: it.piece });
        });
        if (undieRemoved.length) {
          state.hanabiUnderwearTempOff = true;
          state.hanabiUnderwearItems = undieRemoved.slice();
          ctx.underwearRemoved = undieRemoved.map(function (it) { return { family: it.family, piece: it.piece }; });
          state.takenSig = ''; state.cardsSig = '';
        }
        hanabiQa('underwear_removed', { ok: undieRemoved.length > 0, skipped: undies.length === 0, items: undieRemoved, attempted: undies });
        hanabiEmit('underwear_removed', { ok: undieRemoved.length > 0, skipped: undies.length === 0, items: undieRemoved, attempted: undies });
      } catch (err) {
        hanabiQa('top_removed', { ok: false, error: String(err && err.message ? err.message : err) });
      }

      // 2) Props timeline + pour line/expression, then VMD playback.
      try {
        if (props && typeof props.startHanabiTimeline === 'function') {
          props.startHanabiTimeline({ motionId: id, autoAdvance: false });
        }
      } catch (_) {}
      try { enqueueLine('hanabi_milk_pour', { isolateExpression: true }); } catch (_) {}
      if (state.panelOpen) render();
      var mmd = is3dLoaded();
      if (mmd) {
        try {
          var p = mmd.playAction({ id: id, name: 'Ly Rượu — Sữa Hanabi', vmd: CFG.vmd.hanabiMilk, loop: false, hold: false, fadeMs: 150 });
          if (p && typeof p.catch === 'function') p.catch(function () {});
        } catch (_) {}
        why = await waitForMotion(id, token, durMs, null);
      } else {
        // No 3D model: wall-clock fallback so the offer still resolves cleanly.
        var t0 = nowMs();
        while (alive(token) && (nowMs() - t0) < durMs) await sleep(100, token);
        why = 'wall';
      }
      if (!alive(token)) { ctx.why = 'aborted'; return { ok: false, error: 'aborted', motionId: id, why: 'aborted' }; }
      // Make sure the props timeline fired every beat (glass/stream/liquid) and
      // finished cleanly even when the VMD ended early or never started.
      var waited = 0;
      while (waited < 1100) {
        var hNow = null;
        try { hNow = props && typeof props.getHanabi === 'function' ? props.getHanabi() : null; } catch (_) { hNow = null; }
        if (!hNow || !hNow.running || hNow.finished) break;
        await sleep(70, token);
        if (!alive(token)) break;
        waited += 70;
      }
      try {
        var hFin = props && typeof props.getHanabi === 'function' ? props.getHanabi() : null;
        if (hFin && hFin.running && !hFin.finished && typeof props.debugAdvanceHanabi === 'function') props.debugAdvanceHanabi(99);
      } catch (_) {}
      ctx.completed = true; ctx.why = why;
      pushTail(state.qa.actions, { kind: 'hanabi_milk_serve_end', motionId: id, why: why, at: nowMs() }, 100);
      emit('sparkle:fools-timeline', { phase: 'complete', kind: 'hanabi_milk', variant: 'hanabi_milk', motionId: id, why: why, at: nowMs() });
      hanabiQa('serve_end', { motionId: id, why: why });
      hanabiEmit('serve_end', { motionId: id, why: why });
      if (state.lastHanabiMilk) {
        state.lastHanabiMilk.served = true;
        state.lastHanabiMilk.motionId = id;
        state.lastHanabiMilk.why = why;
      }
      return { ok: true, motionId: id, why: why };
    } catch (err) {
      console.warn('[Fools] hanabi serve error:', err && err.message ? err.message : err);
      ctx.why = 'error';
      return { ok: false, error: 'serve_error', motionId: id, why: 'error' };
    } finally {
      // 3) Put "Áo" + underwear back on no matter how the serve ended (success,
      //    error, cancel), then end temp conceal and release the cover hold so an
      //    active cover gesture/speech resumes only after the serve is over.
      var restoredInfo = { topRestored: !state.hanabiTopTempOff, underwearRestored: !state.hanabiUnderwearTempOff, coverReleased: !state.hanabiCoverHeld };
      try { restoredInfo = restoreHanabiTempGarments('hanabi_serve_done'); }
      catch (_) {
        state.hanabiTopTempOff = false; state.hanabiUnderwearTempOff = false; state.hanabiUnderwearItems = [];
        state.hanabiTempConcealHeld = false;
        try { releaseHanabiCover('hanabi_serve_done'); } catch (_) { state.hanabiCoverHeld = false; }
      }
      ctx.topRestored = !!restoredInfo.topRestored;
      ctx.underwearRestored = !!restoredInfo.underwearRestored;
      ctx.coverReleased = !!restoredInfo.coverReleased;
      if (state.lastHanabiMilk && state.lastHanabiMilk.accepted) {
        state.lastHanabiMilk.topRemoved = !!ctx.topRemoved;
        state.lastHanabiMilk.topRestored = !!restoredInfo.topRestored;
        state.lastHanabiMilk.underwearRemoved = (ctx.underwearRemoved || []).map(function (it) { return { family: it.family, piece: it.piece }; });
        state.lastHanabiMilk.underwearRestored = !!restoredInfo.underwearRestored;
        state.lastHanabiMilk.coverHeld = !!ctx.coverHeld;
        state.lastHanabiMilk.coverReleased = !!restoredInfo.coverReleased;
      }
      if (!ctx.completed) {
        // Aborted or errored: drop glass/stream and reset the liquid cleanly.
        try { if (props && typeof props.clearHanabiTimeline === 'function') props.clearHanabiTimeline(); } catch (_) {}
      }
      if (state.hanabiServeCtx === ctx) state.hanabiServeCtx = null;
      // Hide the offer/serve modal; the caller (finishCheersSequence) restores
      // flow='pick' / busy=false via engine.completeCheers() or cancelRun.
      state.hanabiMilkOpen = false; state.hanabiMilkChoosing = false; state.hanabiMilkBusy = false;
      state.hanabiMilkPhase = ''; state.hanabiMilkSig = '';
      if (els.hanabiModal) els.hanabiModal.classList.add('hidden');
      if (alive(token) && state.panelOpen) { try { render(); } catch (_) {} }
    }
  }

  // ─────────────────────────── Win celebrations (Sparxie) ───────────────────────────

  var CELEB_FALLBACK = {
    smugTease: { vmdUrl: '/assets/mmd/Sparxie/anim/celebrations/win_smug_tease.vmd', durationMs: 3000, defaultExpression: 'Exp_05_WinkTease', altExpression: 'Exp_03_Smug' },
    fistPump: { vmdUrl: '/assets/mmd/Sparxie/anim/celebrations/win_fist_pump.vmd', durationMs: 3000, defaultExpression: 'Exp_02_BigLaugh', altExpression: 'Exp_03_Smug' },
    blowKiss: {
      vmdUrl: '/assets/mmd/Sparxie/anim/celebrations/win_blow_kiss.vmd', durationMs: 3000,
      defaultExpression: 'Exp_04_WinkL', altExpression: 'Exp_16_KissPucker'
    }
  };

  function celebrationCfg(name) {
    if (name === 'refluxTeaseLean') {
      return {
        kind: 'v2', name: 'reflux_tease_lean', vmdUrl: CFG.vmd.teaseLean, durationMs: CFG.durations.teaseLean,
        defaultExpression: CFG.expr.tongue /* Exp_06_TongueBleh */, altExpression: CFG.expr.smugAlt /* Exp_03_Smug */,
        leanPeak: 0.67
      };
    }
    var c = null;
    try {
      var vc = window.SparkleVmdConfig;
      if (vc && typeof vc.getCelebration === 'function') c = vc.getCelebration(name);
    } catch (_) { c = null; }
    if (!c || !c.vmdUrl) c = CELEB_FALLBACK[name] || CELEB_FALLBACK.smugTease;
    return {
      kind: 'v1', name: name, vmdUrl: c.vmdUrl, durationMs: Number(c.durationMs) || 3000,
      defaultExpression: c.defaultExpression || c.kissExpression || CFG.expr.playful,
      altExpression: c.altExpression || c.kissExpression || c.winkExpression || CFG.expr.smug
    };
  }
  function nextCelebrationName() {
    var list = CFG.celebrations;
    var name = list[(state.celebrationIdx++) % list.length];
    return name;
  }

  // Plays one win celebration VMD. Rotates reflux_tease_lean with the three
  // classic win VMDs. Sets state.celebration so speech lines do not stomp on
  // the celebration's facial expressions while it runs.
  async function playCelebration(name, opts, token) {
    opts = opts || {};
    var cfg = celebrationCfg(name);
    var id = 'celebrate_' + String(name || 'celebr') + '_' + (++state.seq);
    var dur = Math.max(800, Number(cfg.durationMs) || 3000);
    state.celebration = {
      active: true, name: name, motionId: id, source: opts.source || 'fools', cfgName: name,
      cfg: cfg, startedAt: nowMs()
    };
    state.lastMotion = { id: id, kind: 'celebration', name: name, vmd: cfg.vmdUrl, durationMs: dur, startedAt: nowMs() };
    state.lastMotionId = id;
    pushTail(state.qa.actions, { kind: 'celebration_start', name: name, motionId: id, vmd: cfg.vmdUrl, at: nowMs() }, 100);
    emit('sparkle:fools-celebration', { phase: 'start', name: name, motionId: id, vmd: cfg.vmdUrl, source: state.celebration.source, at: nowMs() });
    var exprDefault = opts.exprDefault || cfg.defaultExpression || CFG.expr.smug;
    var exprAlt = opts.exprAlt || cfg.altExpression || exprDefault;
    applyCelebrationExpr(exprDefault);
    later(function () {
      if (!alive(token) || !state.celebration || state.celebration.motionId !== id) return;
      applyCelebrationExpr(exprAlt);
    }, Math.max(200, Math.round(dur * 0.5)), token);
    var why = 'wall';
    try {
      var mmd = is3dLoaded();
      if (mmd) {
        try {
          var p = mmd.playAction({ id: id, name: 'Chiến thắng — ' + name, vmd: cfg.vmdUrl, loop: false, hold: false, fadeMs: 170 });
          if (p && typeof p.catch === 'function') p.catch(function () {});
        } catch (_) {}
        why = await waitForMotion(id, token, dur, null);
      } else {
        await sleep(dur, token);
      }
    } finally {
      // Safety: the celebration guard must never stick if playback throws or is cancelled.
      if (state.celebration && state.celebration.motionId === id) state.celebration = null;
    }
    pushTail(state.qa.celebrations, { name: name, motionId: id, vmd: cfg.vmdUrl, why: why, at: nowMs() }, 30);
    pushTail(state.qa.actions, { kind: 'celebration_end', name: name, motionId: id, why: why, at: nowMs() }, 100);
    emit('sparkle:fools-celebration', { phase: 'complete', name: name, motionId: id, why: why, at: nowMs() });
    return { ok: true, name: name, motionId: id, why: why };
  }

  // ─────────────────────────── Rule Change phase ───────────────────────────

  // Plays reflux_rule_change.vmd (3.0s: point_peak @0.87, Exp_05_WinkTease →
  // Exp_03_Smug, emotion teasing_smug) and presents the 1–2 Rule Change cards
  // in the modal. Buttons unlock once the VMD finishes presenting.
  async function enterRuleChange(offer, reason, token) {
    if (!alive(token)) return { ok: false, error: 'aborted' };
    stopTipsyIdle('rule_change');
    try { var pr = getProps(); if (pr && pr.hidePlayerGlass) pr.hidePlayerGlass(); } catch (_) {}
    state.flow = 'rule_change'; state.busy = true; state.targeting = null; state.statusText = '';
    state.cardsSig = ''; state.cheerCtx = null;
    state.ruleModal = offer ? JSON.parse(JSON.stringify(offer)) : null;
    state.ruleReason = reason || (offer && offer.reason) || 'between_rounds';
    state.ruleModalOpen = !!offer;
    state.ruleChoosing = false;
    render();
    if (!offer) {
      state.ruleModalOpen = false; state.ruleModal = null; state.busy = false; state.flow = 'pick';
      render();
      return { ok: false, error: 'no_offer' };
    }
    var id = 'fools_rule_change_' + (++state.seq);
    var durMs = CFG.durations.ruleChange;
    var why = 'wall';
    var point = { fired: false };
    function onTick(t) {
      if (!point.fired && t >= 0.87) {
        point.fired = true;
        applyFoolsExpression(CFG.expr.smugAlt /* Exp_03_Smug */, { source: 'fools:rule_change:point', fadeMs: 140 });
        pushTail(state.qa.actions, { kind: 'rule_point_peak', motionId: id, time: Math.round(t * 1000) / 1000, expr: CFG.expr.smugAlt, at: nowMs() }, 100);
        emit('sparkle:fools-timeline', { phase: 'point', kind: 'rule_change', point: 'point_peak', motionId: id, time: t, expr: CFG.expr.smugAlt, at: nowMs() });
      }
    }
    // Safety: whatever happens during the presentation (TTS / expression / props /
    // motion throw), the Rule Change modal must end up interactive instead of
    // leaving busy=true (buttons disabled forever).
    try {
      showRuleModal(state.ruleModal, state.ruleReason);
      renderRuleModal();
      state.lastMotion = { id: id, kind: 'rule_change', vmd: CFG.vmd.ruleChange, durationMs: durMs, startedAt: nowMs() };
      state.lastMotionId = id;
      enqueueLine(state.ruleReason === 'tipsy_50' ? 'rule_tipsy50' : 'rule_between', { isolateExpression: true });
      pushTail(state.qa.actions, { kind: 'rule_change_start', motionId: id, reason: state.ruleReason, offered: (offer.offeredIds || []).slice(), rerollCost: offer.rerollCost, coins: offer.coins, at: nowMs() }, 100);
      emit('sparkle:fools-timeline', { phase: 'start', kind: 'rule_change', motionId: id, vmd: CFG.vmd.ruleChange, reason: state.ruleReason, at: nowMs() });
      applyFoolsExpression(CFG.expr.smug /* Exp_05_WinkTease */, { source: 'fools:rule_change:motion', fadeMs: 160 });
      var mmd = is3dLoaded();
      if (mmd) {
        try {
          var p = mmd.playAction({ id: id, name: 'Ly Rượu — Đổi luật', vmd: CFG.vmd.ruleChange, loop: false, hold: false, fadeMs: 150 });
          if (p && typeof p.catch === 'function') p.catch(function () {});
        } catch (_) {}
        why = await waitForMotion(id, token, durMs, onTick);
      } else {
        await sleep(durMs, token);
      }
    } catch (err) {
      why = 'error';
      console.warn('[Fools] rule_change error:', err && err.message ? err.message : err);
    } finally {
      if (!point.fired) { try { onTick(99); } catch (_) {} }
      pushTail(state.qa.actions, { kind: 'rule_change_motion_done', motionId: id, why: why, at: nowMs() }, 100);
      emit('sparkle:fools-timeline', { phase: 'complete', kind: 'rule_change', motionId: id, why: why, at: nowMs() });
      if (alive(token) && state.ruleModalOpen && state.flow === 'rule_change') {
        state.busy = false;
        state.ruleChoosing = true;
        try { renderRuleModal(); } catch (_) {}
      }
    }
    if (!alive(token) || !state.ruleModalOpen) return { ok: false, error: 'aborted' };
    state.busy = false;
    state.ruleChoosing = true;
    renderRuleModal();
    emit('sparkle:fools-rule-offer', { phase: 'ready', reason: state.ruleReason, offer: JSON.parse(JSON.stringify(state.ruleModal || offer)), at: nowMs() });
    return { ok: true, waiting: true };
  }

  async function ruleAction(action) {
    if (!engine || !state.panelOpen) return { ok: false, error: 'not_open' };
    if (state.flow !== 'rule_change' || !state.ruleModalOpen || engine.state !== 'RULE_CHANGE') {
      return { ok: false, error: 'not_rule_phase' };
    }
    if (!state.ruleChoosing || state.busy) {
      showToast('⏳ Đợi Sparxie công bố luật xong đã~', { tone: 'info', durationMs: 1600 });
      return { ok: false, error: 'rule_not_ready' };
    }
    action = String(action || '').toLowerCase();
    if (action === 'change') action = 'reroll';
    var res = engine.resolveRuleChange(action);
    if (!res.ok) {
      if (res.error === 'not_enough_coins') showToast('🪙 Không đủ Xu để đổi luật (cần ' + res.cost + ' Xu, bạn có ' + res.coins + ').', { tone: 'warn', durationMs: 2400 });
      else if (res.error === 'no_more_rules') showToast('Không còn luật nào khác để đổi.', { tone: 'info', durationMs: 2000 });
      pushTail(state.qa.ruleEvents, { action: action, ok: false, error: res.error || '', cost: res.cost || 0, coins: res.coins != null ? res.coins : null, at: nowMs() }, 60);
      renderRuleModal();
      return res;
    }
    var token = state.runToken;
    if (res.action === 'reroll') {
      var offer = JSON.parse(JSON.stringify(res.pendingRuleChange));
      state.ruleModal = offer;
      state.ruleChoosing = true; state.busy = false;
      state.lastRuleChange = {
        action: 'reroll', cost: res.cost, coins: res.coins, rerollsUsed: res.rerollsUsed,
        offered: (offer.offeredIds || []).slice(), nextCost: offer.rerollCost, reason: offer.reason, at: nowMs()
      };
      pushTail(state.qa.ruleEvents, {
        action: 'reroll', ok: true, cost: res.cost, coins: res.coins, rerollsUsed: res.rerollsUsed,
        offered: state.lastRuleChange.offered.slice(), nextCost: state.lastRuleChange.nextCost, at: nowMs()
      }, 60);
      showToast('🪙 Đổi luật: −' + res.cost + ' Xu (còn ' + res.coins + ' Xu) — luật mới: ' +
        (offer.offered || []).map(function (r) { return r.icon + ' ' + r.name; }).join(' • '), { tone: 'warn', durationMs: 2800 });
      enqueueLine('rule_reroll', { isolateExpression: true });
      applyFoolsExpression(CFG.expr.smug, { source: 'fools:rule:reroll', fadeMs: 160 });
      if (els.coins) { els.coins.classList.remove('is-flash'); void els.coins.offsetWidth; els.coins.classList.add('is-flash'); }
      render();
      emit('sparkle:fools-rule-action', {
        action: 'reroll', ok: true, cost: res.cost, coins: res.coins, rerollsUsed: res.rerollsUsed,
        offered: state.lastRuleChange.offered.slice(), rerollCost: offer.rerollCost, at: nowMs()
      });
      return res;
    }
    // Accept: the offered rule(s) become active.
    var accepted = res.accepted || [];
    state.ruleModalOpen = false; state.ruleModal = null; state.ruleChoosing = false; state.busy = true;
    hideRuleModal();
    state.lastRuleChange = {
      action: 'accept', accepted: accepted.map(function (r) { return r.id; }), reason: res.reason, next: res.next,
      hellspirytusSlot: res.hellspirytusSlot != null ? res.hellspirytusSlot : null, at: nowMs()
    };
    pushTail(state.qa.ruleEvents, {
      action: 'accept', ok: true, accepted: state.lastRuleChange.accepted.slice(), reason: res.reason,
      next: res.next, hellspirytusSlot: state.lastRuleChange.hellspirytusSlot, at: nowMs()
    }, 60);
    emit('sparkle:fools-rule-action', { action: 'accept', ok: true, accepted: accepted, next: res.next, reason: res.reason, at: nowMs() });
    enqueueLine('rule_accept', { isolateExpression: true });
    applyFoolsExpression(CFG.expr.smugAlt, { source: 'fools:rule:accept', fadeMs: 160 });
    if (accepted.length) {
      var extra = '';
      if (res.next === 'ROUND_LOAD') extra = ' — sang vòng ' + engine.round + '!';
      else if (accepted.some(function (r) { return r.id === 'hellspirytus'; })) {
        extra = res.hellspirytusSlot != null ? ' — ly Hellspirytus ABV 9 đã lên mâm!' : '';
      }
      showToast('📜 Luật mới: ' + accepted.map(function (r) { return r.icon + ' ' + r.name; }).join(' • ') + extra, { tone: 'warn', durationMs: 3200 });
    }
    // Safety: post-accept work (round load / milestones / trade-back) must never
    // leave the panel stuck on busy=true if anything throws.
    try {
      if (res.next === 'ROUND_LOAD' && res.roundInfo) {
        state.flow = 'round_load'; state.busy = true; state.statusText = ''; state.cardsSig = '';
        render();
        await runRoundLoad(res.roundInfo, token);
        return res;
      }
      state.flow = 'pick'; state.busy = false; state.statusText = ''; state.cardsSig = '';
      state.lastHellspirytusSlot = res.hellspirytusSlot != null ? res.hellspirytusSlot : null;
      render();
      pushTail(state.qa.actions, { kind: 'back_to_pick', round: engine.round, after: 'rule_accept', at: nowMs() }, 100);
      emit('sparkle:fools-turn-end', { next: 'PLAYER_PICK', round: engine.round, afterRule: true, at: nowMs() });
      // v3: a tipsy_50 Rule Change follows a drinking turn → run any pending
      // garment-stake milestones, the tipsy idle, and the Trade-Back offer now.
      await processTurnMilestones(token);
      if (!alive(token)) return res;
      maybeStartTipsyIdle();
      await processPendingTradeBack(token);
      return res;
    } catch (err) {
      console.warn('[Fools] rule accept post-processing error:', err && err.message ? err.message : err);
      if (alive(token)) {
        state.flow = 'pick'; state.busy = false; state.targeting = null; state.cardsSig = '';
        try { render(); } catch (_) {}
      }
      return res;
    }
  }

  // ─────────────────────────── v3: ABV reroll / sell cards / tray toggle ───────────────────────────

  function flashCoins() {
    if (!els.coins) return;
    try { els.coins.classList.remove('is-flash'); void els.coins.offsetWidth; els.coins.classList.add('is-flash'); } catch (_) {}
  }

  // "Đổi nồng độ (Tốn X Xu)": spends Coins to re-randomize ABV + Peach/Fire of
  // the remaining cups (peeked cups are re-hidden to Mystery), plays the 3D shake.
  async function rerollAbvAction() {
    if (!engine || !state.panelOpen || state.busy || state.flow !== 'pick' || engine.state !== 'PLAYER_PICK' || state.preview) {
      return { ok: false, error: 'not_allowed' };
    }
    if (state.abvRerolling) return { ok: false, error: 'rerolling' };
    if (state.ruleModalOpen || state.garmentPickOpen || state.tradeBackOpen || state.hanabiMilkOpen || state.hanabiMilkBusy) return { ok: false, error: 'modal_open' };
    if (state.targeting) cancelTargeting(true);
    var res = engine.rerollAbv();
    if (!res.ok) {
      if (res.error === 'not_enough_coins') {
        showToast('🪙 Không đủ Xu đổi nồng độ (cần ' + res.cost + ' Xu, bạn có ' + res.coins + ' Xu).', { tone: 'bad', durationMs: 2600 });
        enqueueLine('reroll_denied');
      }
      return res;
    }
    var token = state.runToken;
    state.abvRerolling = true;
    state.lastReroll = {
      cost: res.cost, coinsBefore: res.coinsBefore, coins: res.coins, rerollsThisRound: res.rerollsThisRound,
      nextCost: res.nextCost,
      changed: (res.changed || []).map(function (c) {
        return { slot: c.slot, glass: c.glass, abv: c.abv, effectiveAbv: c.effectiveAbv, wasGlass: c.wasGlass, wasAbv: c.wasAbv, wasRevealed: !!c.wasRevealed };
      }),
      at: nowMs()
    };
    state.cardsSig = '';
    pushTail(state.qa.rerolls, clone(state.lastReroll), 40);
    pushTail(state.qa.actions, {
      kind: 'abv_reroll_start', cost: res.cost, coins: res.coins, rerollsThisRound: res.rerollsThisRound,
      nextCost: res.nextCost, changed: clone(state.lastReroll.changed), at: nowMs()
    }, 100);
    emit('sparkle:fools-abv-reroll', { phase: 'start', cost: res.cost, coins: res.coins, nextCost: res.nextCost, changed: clone(state.lastReroll.changed), at: nowMs() });
    flashCoins();
    // 3D shake: the props defer the (already re-rolled) hidden Mystery view until the cups settle.
    var props = getProps();
    var shakeMs = CFG.abvReroll.shakeMs;
    var played = false;
    var rerollDone = false;
    // Safety: an unexpected throw must never leave state.abvRerolling stuck true
    // (which would disable every pick/card/reroll button for the rest of the match).
    try {
      try {
        if (props && typeof props.playShake === 'function') {
          var sh = props.playShake({ durationMs: shakeMs, seed: (state.seq + 1) * 7 + res.rerollsThisRound });
          played = !!(sh && sh.ok);
          if (played && sh.durationMs) shakeMs = sh.durationMs;
        }
      } catch (_) { played = false; }
      render(); // panel shows the rerolling state; props holds the deferred view while shaking
      showToast('🎲 Đổi nồng độ: −' + res.cost + ' Xu (còn ' + res.coins + ' Xu) — lần sau ' + res.nextCost + ' Xu.', { tone: 'warn', durationMs: 2400 });
      if (played) {
        await waitShakeDone(token, shakeMs + 4000);
        if (!alive(token)) return { ok: true, aborted: true, cost: res.cost, coins: res.coins, changed: clone(state.lastReroll.changed) };
        // Safety: release a frozen / timed-out shake so the props always restore the slot transforms.
        try { if (props && typeof props.isShaking === 'function' && props.isShaking() && typeof props.finishShake === 'function') props.finishShake(false); } catch (_) {}
      } else {
        await sleep(shakeMs, token);
        if (!alive(token)) return { ok: true, aborted: true, cost: res.cost, coins: res.coins, changed: clone(state.lastReroll.changed) };
      }
      state.abvRerolling = false;
      rerollDone = true;
      state.cardsSig = '';
      var labels = state.lastReroll.changed.map(function (c) {
        return 'Ly #' + (c.slot + 1) + ': ' + slotKindName(c.glass) + ' ABV ' + fmtNum(c.abv) + (c.wasRevealed ? ' (ẩn lại)' : '');
      });
      showToast('🎲 Nồng độ mới: ' + labels.join(' • '), { tone: 'info', durationMs: 3400 });
      enqueueLine('reroll_abv');
      applyFoolsExpression(CFG.expr.smug, { source: 'fools:reroll:done', fadeMs: 180 });
      pushTail(state.qa.actions, { kind: 'abv_reroll_done', cost: res.cost, coins: res.coins, at: nowMs() }, 100);
      emit('sparkle:fools-abv-reroll', { phase: 'done', cost: res.cost, coins: res.coins, nextCost: res.nextCost, changed: clone(state.lastReroll.changed), at: nowMs() });
      render();
      scheduleTipsyCheck(token, 120);
      return {
        ok: true, cost: res.cost, coins: res.coins, changed: clone(state.lastReroll.changed),
        nextCost: res.nextCost, rerollsThisRound: res.rerollsThisRound
      };
    } catch (err) {
      console.warn('[Fools] rerollAbv error:', err && err.message ? err.message : err);
      return { ok: false, error: 'reroll_error', cost: res.cost, coins: res.coins };
    } finally {
      if (!rerollDone) {
        try { if (props && typeof props.isShaking === 'function' && props.isShaking() && typeof props.finishShake === 'function') props.finishShake(false); } catch (_) {}
        if (alive(token)) {
          state.abvRerolling = false; state.cardsSig = '';
          if (state.panelOpen) { try { render(); } catch (_) {} }
        }
      }
    }
  }

  // "Bán (+X Xu)": sells one card from the unlimited hand for instant Coins.
  function sellCardAction(cardId) {
    if (!engine || !state.panelOpen || state.busy || state.abvRerolling || state.ruleModalOpen ||
        state.garmentPickOpen || state.tradeBackOpen || state.hanabiMilkOpen || state.hanabiMilkBusy ||
        state.flow !== 'pick' || engine.state !== 'PLAYER_PICK') {
      return { ok: false, error: 'not_allowed' };
    }
    cardId = String(cardId || '');
    if (state.targeting && state.targeting.cardId === cardId) cancelTargeting(true);
    var res = engine.sellCard(cardId);
    if (!res.ok) {
      if (res.error === 'card_not_in_hand') showToast('Thẻ này không còn trong tay.', { tone: 'info', durationMs: 1800 });
      else showToast('Không thể bán thẻ này.', { tone: 'warn', durationMs: 1800 });
      state.cardsSig = '';
      render();
      return res;
    }
    var def = cardDef(res.type);
    state.lastSale = {
      cardId: res.card.id, type: res.type, value: res.value, coinsBefore: res.coinsBefore,
      coins: res.coins, handCount: res.handCount, at: nowMs()
    };
    state.cardsSig = '';
    pushTail(state.qa.soldCards, { cardId: res.card.id, type: res.type, value: res.value, coinsBefore: res.coinsBefore, coinsAfter: res.coins, handCount: res.handCount, at: nowMs() }, 60);
    pushTail(state.qa.actions, { kind: 'card_sold', cardId: res.card.id, cardType: res.type, value: res.value, coins: res.coins, handCount: res.handCount, at: nowMs() }, 100);
    showToast('💰 Đã bán ' + (def.icon || '🃏') + ' ' + (def.name || res.type) + ' lấy +' + res.value + ' Xu (còn ' + res.coins + ' Xu).', { tone: 'good', durationMs: 2400 });
    flashCoins();
    applyFoolsExpression(CFG.expr.playfulAlt /* Exp_04_WinkL */, { source: 'fools:sell', fadeMs: 160 });
    if (nowMs() - (state.lastSellLineAt || 0) > 6000) {
      state.lastSellLineAt = nowMs();
      enqueueLine('sell_card');
    }
    emit('sparkle:fools-card', {
      phase: 'sold', cardId: res.card.id, cardType: res.type, value: res.value,
      coins: res.coins, handCount: res.handCount, at: nowMs()
    });
    render();
    return res;
  }

  // Optional Roulette_Tray_3Slot base toggle (mat ⇄ tray).
  function setTrayEnabled(on) {
    var want = !!on;
    var props = getProps();
    var ok = false;
    try {
      if (props && typeof props.setTrayEnabled === 'function') { props.setTrayEnabled(want); ok = true; }
    } catch (_) { ok = false; }
    var mode = want ? 'tray' : 'mat';
    try { if (props && typeof props.getBaseMode === 'function') mode = props.getBaseMode(); } catch (_) {}
    state.trayEnabled = (mode === 'tray');
    pushTail(state.qa.actions, { kind: 'tray_toggle', enabled: state.trayEnabled, propsOk: ok, at: nowMs() }, 80);
    emit('sparkle:fools-tray-toggle', { enabled: state.trayEnabled, at: nowMs() });
    if (state.panelOpen) {
      showToast(state.trayEnabled ? '🥃 Đã đổi sang khay roulette 3 ô (tùy chọn).' : '🍸 Đã quay lại thảm bar 3 ô.', { tone: 'info', durationMs: 1800 });
      render();
    }
    return { ok: true, trayEnabled: state.trayEnabled };
  }
  function toggleTray() {
    if (!state.panelOpen || state.busy || state.preview || state.abvRerolling || state.ruleModalOpen || state.garmentPickOpen || state.tradeBackOpen || state.hanabiMilkOpen || state.hanabiMilkBusy) {
      return { ok: false, error: 'not_allowed' };
    }
    return setTrayEnabled(!state.trayEnabled);
  }

  // "Bán thẻ" mode: clicking any card in the tray sells it immediately.
  function toggleSellMode(force) {
    if (!state.panelOpen) return { ok: false, error: 'not_open' };
    var want = (force === undefined) ? !state.cardSellMode : !!force;
    if (want && !canPickNow(engine ? engine.getSnapshot() : null)) {
      showToast('Chỉ có thể bán thẻ trong lượt chọn ly của bạn.', { tone: 'info', durationMs: 1800 });
      return { ok: false, error: 'not_pickable' };
    }
    state.cardSellMode = want;
    if (want && state.targeting) cancelTargeting(true);
    state.cardsSig = '';
    pushTail(state.qa.actions, { kind: 'sell_mode', on: want, at: nowMs() }, 80);
    render();
    return { ok: true, cardSellMode: want };
  }

  // ─────────────────────────── Round load ───────────────────────────

  function previewSlotsSnapshot() {
    if (!engine || !engine.slots) return [];
    return engine.slots.map(function (s) {
      return {
        slot: s.slot, glass: s.glass, abv: s.abv, effectiveAbv: engine.getGlassEffectiveAbv(s),
        fromRule: s.fromRule || '', name: slotKindName(s.glass), sub: 'ABV ' + fmtNum(engine.getGlassEffectiveAbv(s))
      };
    });
  }

  async function runRoundLoad(info, token) {
    if (!alive(token)) return { ok: false, error: 'aborted' };
    stopTipsyIdle('round_load');
    state.flow = 'round_load'; state.busy = true; state.targeting = null; state.statusText = '';
    state.cardsSig = ''; state.cheerCtx = null;
    state.ruleModalOpen = false; state.ruleModal = null; state.ruleChoosing = false;
    state.rewardWait = false; state.pickerItems = [];
    state.garmentPickOpen = false; state.garmentPickBusy = false; state.garmentPickItems = [];
    state.tradeBackOpen = false; state.tradeBackChoosing = false; state.tradeBackOffer = null;
    // v3.1: never carry a Sữa Hanabi modal/timeline into a new round.
    state.hanabiMilkOpen = false; state.hanabiMilkChoosing = false; state.hanabiMilkBusy = false; state.hanabiMilkPhase = ''; state.hanabiMilkSig = '';
    if (els.hanabiModal) els.hanabiModal.classList.add('hidden');
    if (hanabiTempGarmentsPending()) { try { restoreHanabiTempGarments('round_load'); } catch (_) { state.hanabiTopTempOff = false; state.hanabiUnderwearTempOff = false; state.hanabiUnderwearItems = []; state.hanabiTempConcealHeld = false; state.hanabiCoverHeld = false; } }
    state.abvRerolling = false; state.cardSellMode = false; state.extraCupArmed = false;
    state.pendingTradeBack = false; state.lastTurnMilestones = [];
    state.takenSig = ''; state.garmentSig = ''; state.tradeBackSig = '';
    if (els.garmentModal) els.garmentModal.classList.add('hidden');
    if (els.garmentList) els.garmentList.innerHTML = '';
    if (els.tradeBackModal) els.tradeBackModal.classList.add('hidden');
    hideRuleModal(); hideRewardPicker();
    try {
      var pr = getProps();
      if (pr) {
        if (pr.clearTimeline) pr.clearTimeline();
        if (pr.clearHanabiTimeline) pr.clearHanabiTimeline();
        if (pr.hidePlayerGlass) pr.hidePlayerGlass();
        if (pr.hideSpark) pr.hideSpark();
      }
    } catch (_) {}
    // Safety watchdog: if the preview/shuffle flow ever stalls (props promise
    // never resolving, TTS error…), unlock picking after 22s instead of leaving
    // the panel locked on round_load / busy forever.
    (function (tk) {
      var guard = setTimeout(function () {
        if (tk !== state.runToken || !state.panelOpen) return;
        if (state.flow !== 'round_load' && state.flow !== 'pick') return;
        if (!state.busy && !state.preview) return;
        try {
          state.preview = null;
          if (engine && engine.state === 'ROUND_LOAD' && typeof engine.completeRoundLoad === 'function') engine.completeRoundLoad();
          state.flow = 'pick'; state.busy = false; state.statusText = ''; state.cardsSig = '';
          pushTail(state.qa.actions, { kind: 'round_load_watchdog', round: engine ? engine.round : 0, at: nowMs() }, 100);
          if (state.panelOpen) render();
        } catch (_) {}
      }, 22000);
      later(function () { clearTimeout(guard); }, 26000, tk);
      pendingTimers.add(guard);
    })(token);

    // Safety: any unexpected throw during preview / shuffle must unlock picking
    // instead of leaving the panel stuck on round_load / busy forever.
    try {
    // 1) Preview: six glasses appear on the Reflux mat showing their TRUE
    //    kind + ABV number (display-only; engine revealed flags stay false).
    var showMs = CFG.preview.showMs;
    state.preview = {
      phase: 'preview', round: (info && info.round) || engine.round, at: nowMs(),
      changed: 0, moved: 0, slots: previewSlotsSnapshot()
    };
    render();
    preloadFoolsVmds();
    enqueueLine('preview_show');
    pushTail(state.qa.actions, { kind: 'preview_start', round: state.preview.round, durationMs: showMs, slots: clone(state.preview.slots), at: nowMs() }, 100);
    emit('sparkle:fools-round-load', { round: info && info.round, roundInfo: info || null, at: nowMs() });
    emit('sparkle:fools-preview', {
      phase: 'preview', round: state.preview.round, slots: clone(state.preview.slots),
      durationMs: showMs, at: nowMs()
    });
    if (debugPreviewHold) {
      // QA-only: hold on the preview frame until debugHoldPreview(false).
      await waitPreviewRelease(token);
      if (!alive(token)) return { ok: false, error: 'aborted' };
    }
    await sleep(showMs, token);
    if (!alive(token)) return { ok: false, error: 'aborted' };

    // 2) Shuffle: re-deal the same glasses into new hidden slots and animate
    //    them hopping/swapping places on the mat before hiding them again.
    var beforeOrder = previewSlotsSnapshot();
    var rr = engine.reshuffleSlots('preview');
    if (!rr.ok) {
      state.preview = null; state.busy = false; state.flow = 'pick'; render();
      return { ok: false, error: rr.error || 'shuffle_failed' };
    }
    var shuffleMs = CFG.preview.shuffleMs;
    state.preview = {
      phase: 'shuffle', round: engine.round, at: nowMs(),
      changed: rr.changed, moved: rr.moved, moves: clone(rr.moves),
      before: beforeOrder, slots: previewSlotsSnapshot()
    };
    // Start the 3D shuffle first so the game's hidden Mystery view is deferred
    // by the props until the flying glasses have landed.
    var shufflePlayed = false;
    try {
      var prs = getProps();
      if (prs && typeof prs.playShuffle === 'function') {
        var sh = prs.playShuffle(rr.moves, { durationMs: shuffleMs });
        shufflePlayed = !!(sh && sh.ok);
        if (shufflePlayed && sh.durationMs) shuffleMs = sh.durationMs;
      }
    } catch (_) { shufflePlayed = false; }
    state.cardsSig = '';
    render();
    pushTail(state.qa.actions, {
      kind: 'bar_shuffle', round: engine.round, changed: rr.changed, moved: rr.moved,
      durationMs: shuffleMs, animated: shufflePlayed, moves: clone(rr.moves), at: nowMs()
    }, 100);
    emit('sparkle:fools-preview', {
      phase: 'shuffle', round: engine.round, changed: rr.changed, moved: rr.moved,
      moves: clone(rr.moves), slots: clone(state.preview.slots),
      durationMs: shuffleMs, animated: shufflePlayed, at: nowMs()
    });
    enqueueLine('preview_shuffle');
    if (shufflePlayed) {
      // Wait for the glasses to actually land before unlocking picking.
      var landed = await waitShuffleDone(token, shuffleMs + 8000);
      if (!alive(token)) return { ok: false, error: 'aborted' };
      if (!landed) pushTail(state.qa.actions, { kind: 'shuffle_wait_fallback', round: engine.round, at: nowMs() }, 100);
    } else {
      await sleep(shuffleMs, token);
      if (!alive(token)) return { ok: false, error: 'aborted' };
    }

    // 3) Lock in: glasses are hidden again and only now does picking unlock.
    state.preview = null;
    var r = engine.completeRoundLoad();
    if (!r.ok) { state.busy = false; state.flow = 'pick'; render(); return r; }
    state.flow = 'pick'; state.busy = false; state.statusText = ''; state.cardsSig = '';
    pushTail(state.qa.actions, { kind: 'round_ready', round: engine.round, at: nowMs() }, 100);
    emit('sparkle:fools-round-ready', { round: engine.round, roundInfo: r.roundInfo || null, at: nowMs() });
    emit('sparkle:fools-preview', { phase: 'done', round: engine.round, at: nowMs() });
    render();
    maybeStartTipsyIdle();
    return r;
    } catch (err) {
      console.warn('[Fools] runRoundLoad error:', err && err.message ? err.message : err);
      if (alive(token)) {
        state.preview = null;
        try { if (engine && engine.state === 'ROUND_LOAD' && typeof engine.completeRoundLoad === 'function') engine.completeRoundLoad(); } catch (_) {}
        state.flow = 'pick'; state.busy = false; state.statusText = ''; state.cardsSig = '';
        pushTail(state.qa.actions, { kind: 'round_load_error', error: String(err && err.message ? err.message : err), at: nowMs() }, 100);
        if (state.panelOpen) { try { render(); } catch (_) {} }
      }
      return { ok: false, error: 'round_load_error' };
    }
  }

  // ─────────────────────────── Match end / reward picker ───────────────────────────

  async function handleMatchEnd(token, done) {
    var winner = (done && done.winner) || (engine ? engine.winner : '');
    state.flow = 'match_end'; state.busy = true; state.targeting = null; state.cheerCtx = null;
    state.preview = null;
    state.cardsSig = ''; state.statusText = ''; state.matchActive = false;
    stopTipsyIdle('match_end');
    render();
    if (winner === 'player') {
      enqueueLine('player_win', { isolateExpression: true });
      applyFoolsExpression(CFG.expr.shy, { source: 'fools:match_end:player_win', fadeMs: 220 });
      var live = getEquippedItems();
      if (live.length) {
        state.pickerItems = plainItems(live);
        state.rewardWait = true; state.rewardApplying = false;
        state.flow = 'reward'; state.busy = false;
        renderRewardPicker();
        render();
        emit('sparkle:fools-match-end', { winner: 'player', rewardOpen: true, items: state.pickerItems.slice(), at: nowMs() });
        emit('sparkle:fools-reward-open', { items: state.pickerItems.slice(), hearts: state.hearts, at: nowMs() });
        return;
      }
      state.busy = false; state.flow = 'match_end';
      render();
      enqueueLine('player_win_no_items');
      emit('sparkle:fools-match-end', { winner: 'player', rewardOpen: false, items: [], at: nowMs() });
      return;
    }
    // Sparxie wins the match: rotate reflux_tease_lean with the classic win VMDs.
    var name = nextCelebrationName();
    enqueueLine('sparxie_win', { isolateExpression: true });
    emit('sparkle:fools-match-end', { winner: 'sparxie', celebration: name, at: nowMs() });
    try {
      await playCelebration(name, { source: 'fools' }, token);
    } catch (err) {
      console.warn('[Fools] match_end celebration error:', err && err.message ? err.message : err);
      if (state.celebration && state.celebration.name === name) state.celebration = null;
    }
    if (!alive(token)) return;
    state.flow = 'match_end'; state.busy = false; state.statusText = ''; state.cardsSig = '';
    render();
    applyFoolsExpression(CFG.expr.playful, { source: 'fools:match_end:sparxie_win', fadeMs: 260 });
    return;
  }

  function pickReward(piece, family) {
    if (!state.panelOpen || state.flow !== 'reward' || !state.rewardWait || state.rewardApplying) {
      return { ok: false, error: 'no_reward_wait' };
    }
    var item = state.pickerItems.filter(function (x) { return x.piece === piece && (!family || x.family === family); })[0];
    if (!item) return { ok: false, error: 'item_not_found' };
    state.rewardApplying = true;
    var ok = unequipPiece(item);
    if (!ok) { state.rewardApplying = false; return { ok: false, error: 'unequip_failed' }; }
    addHearts(1);
    state.rewardApplying = false; state.rewardWait = false; state.pickerItems = [];
    state.flow = 'match_end'; state.busy = false;
    hideRewardPicker();
    try { if (engine && typeof engine.resolveReward === 'function') engine.resolveReward({ skipped: false, picked: item }); } catch (_) {}
    state.statusText = '';
    render();
    showToast('🎁 Đã trao ' + item.label + ' cho Sparxie! +1 ❤️', { tone: 'good', durationMs: 3000 });
    enqueueLine('reward_picked');
    emit('sparkle:fools-reward', { phase: 'picked', item: item, hearts: state.hearts, at: nowMs() });
    return { ok: true, item: item };
  }

  function skipReward() {
    if (!state.panelOpen || state.flow !== 'reward' || !state.rewardWait || state.rewardApplying) {
      return { ok: false, error: 'no_reward_wait' };
    }
    state.rewardWait = false; state.pickerItems = [];
    state.flow = 'match_end'; state.busy = false;
    hideRewardPicker();
    try { if (engine && typeof engine.resolveReward === 'function') engine.resolveReward({ skipped: true }); } catch (_) {}
    state.statusText = '';
    render();
    showToast('Tha cho Sparxie lần này — hẹn ván sau nhé!', { tone: 'info', durationMs: 2400 });
    enqueueLine('reward_skipped');
    emit('sparkle:fools-reward', { phase: 'skipped', hearts: state.hearts, at: nowMs() });
    return { ok: true, skipped: true };
  }

  // ─────────────────────────── Start / restart ───────────────────────────

  async function startMatch(opts) {
    if (!state.initialized) init();
    if (!engine) return { ok: false, error: 'not_ready' };
    if (!state.panelOpen) { if (!openPanel()) return { ok: false, error: 'cannot_open' }; }
    cancelRun('restart');
    hideRuleModal(); hideRewardPicker();
    state.rewardWait = false; state.rewardApplying = false; state.pickerItems = [];
    state.cardsSig = ''; state.statusText = ''; state.targeting = null; state.cheerCtx = null;
    state.lastResolution = null; state.lastRuleChange = null; state.lastDialogue = null;
    state.ruleModalOpen = false; state.ruleModal = null; state.ruleChoosing = false;
    state.lastHellspirytusSlot = null; state.tipsyIdleActive = false;
    state.preview = null;
    // v3 state cleanup for a fresh match
    state.abvRerolling = false; state.cardSellMode = false; state.extraCupArmed = false;
    state.garmentPickOpen = false; state.garmentPickBusy = false; state.garmentPickCause = ''; state.garmentPickItems = [];
    state.tradeBackOpen = false; state.tradeBackChoosing = false; state.tradeBackOffer = null; state.tradeBackSelGarment = 0; state.tradeBackSelRule = '';
    state.pendingTradeBack = false; state.lastTurnMilestones = [];
    state.lastGarmentPick = null; state.lastMilestone = null; state.lastTradeBack = null; state.lastReroll = null; state.lastSale = null; state.lastSellLineAt = 0;
    // v3.1: reset the Sữa Hanabi first-loss offer for a fresh match.
    state.hanabiMilkOpen = false; state.hanabiMilkChoosing = false; state.hanabiMilkBusy = false; state.hanabiMilkPhase = ''; state.hanabiMilkSig = '';
    state.hanabiMilkOfferedLocal = false; state.hanabiServeCtx = null; state.lastHanabiMilk = null;
    if (hanabiTempGarmentsPending()) { try { restoreHanabiTempGarments('start_match'); } catch (_) { state.hanabiTopTempOff = false; state.hanabiUnderwearTempOff = false; state.hanabiUnderwearItems = []; state.hanabiTempConcealHeld = false; state.hanabiCoverHeld = false; } }
    state.takenSig = ''; state.garmentSig = ''; state.tradeBackSig = '';
    garmentPickWaiter = null; tradeBackWaiter = null; hanabiMilkWaiter = null;
    if (els.garmentModal) els.garmentModal.classList.add('hidden');
    if (els.garmentList) els.garmentList.innerHTML = '';
    if (els.tradeBackModal) els.tradeBackModal.classList.add('hidden');
    if (els.hanabiModal) els.hanabiModal.classList.add('hidden');
    if (els.cards) els.cards.innerHTML = '';
    if (els.pickPills && !els.pickPills.children.length) buildChips();
    lastCoinsShown = 0;
    try {
      var pr = getProps();
      if (pr) {
        if (pr.clearTimeline) pr.clearTimeline();
        if (pr.clearHanabiTimeline) pr.clearHanabiTimeline();
        if (pr.hidePlayerGlass) pr.hidePlayerGlass();
        if (pr.hideSpark) pr.hideSpark();
      }
    } catch (_) {}
    // Stop any leftover Fools motion before the new match starts.
    try { stopMotionIfOurs(); } catch (_) {}
    var res = engine.startMatch();
    state.matchActive = true; state.lastStartAt = nowMs();
    state.flow = 'round_load'; state.busy = true;
    var token = state.runToken;
    pushTail(state.qa.actions, { kind: 'match_start', round: res.roundInfo && res.roundInfo.round, at: nowMs() }, 100);
    emit('sparkle:fools-match-start', { round: res.roundInfo && res.roundInfo.round, roundInfo: res.roundInfo || null, at: nowMs() });
    render();
    try {
      await runRoundLoad(res.roundInfo, token);
    } catch (err) {
      console.warn('[Fools] startMatch round_load error:', err && err.message ? err.message : err);
      if (alive(token)) {
        state.flow = 'pick'; state.busy = false; state.preview = null;
        try { if (engine.state === 'ROUND_LOAD') engine.completeRoundLoad(); } catch (_) {}
        try { render(); } catch (_) {}
      }
      return { ok: false, error: 'round_load_error', state: engine.state, round: engine.round };
    }
    return { ok: true, state: engine.state, round: engine.round };
  }

  // ─────────────────────────── DOM cache / bindings ───────────────────────────

  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }

  function cacheElements() {
    els.panel = $('fools-panel');
    els.toolbarBtn = $('btn-tb-fools');
    els.close = $('fools-close');
    els.roundPill = $('fools-round-pill');
    els.coins = $('fools-coins');
    els.coinsValue = $('fools-coins-value');
    els.sparxieIntox = $('fools-sparxie-intox');
    els.sparxieMax = $('fools-sparxie-max');
    els.playerIntox = $('fools-player-intox');
    els.playerMax = $('fools-player-max');
    els.sparxieFill = $('fools-sparxie-fill');
    els.playerFill = $('fools-player-fill');
    els.sparxieCol = els.panel ? els.panel.querySelector('.fools-chalk-col--sparxie') : null;
    els.playerCol = els.panel ? els.panel.querySelector('.fools-chalk-col--player') : null;
    els.winsPill = $('fools-wins-pill');
    els.statePill = $('fools-state-pill');
    els.rules = $('fools-rules');
    els.status = $('fools-status');
    els.startBtn = $('fools-start-btn');
    els.targetBar = $('fools-target-bar');
    els.targetText = $('fools-target-text');
    els.targetCancel = $('fools-target-cancel');
    els.pickPills = $('fools-pick-pills');
    els.cards = $('fools-cards');
    els.handCount = $('fools-hand-count');
    els.handHint = $('fools-hand-hint');
    els.reward = $('fools-reward');
    els.rewardList = $('fools-reward-list');
    els.rewardSkip = $('fools-reward-skip');
    els.ruleModal = $('fools-rule-modal');
    els.ruleReason = $('fools-rule-reason');
    els.ruleCards = $('fools-rule-cards');
    els.ruleCost = $('fools-rule-cost');
    els.ruleAccept = $('fools-rule-accept');
    els.ruleReroll = $('fools-rule-reroll');
    // v3 controls
    els.rerollBtn = $('fools-reroll-abv');
    els.trayToggle = $('fools-tray-toggle');
    els.sellToggle = $('fools-sell-toggle');
    els.extraBadge = $('fools-extra-badge');
    els.taken = $('fools-taken');
    els.takenCount = $('fools-taken-count');
    els.takenList = $('fools-taken-list');
    els.garmentModal = $('fools-garment-modal');
    els.garmentSub = $('fools-garment-sub');
    els.garmentNone = $('fools-garment-none');
    els.garmentList = $('fools-garment-list');
    els.garmentContinue = $('fools-garment-continue');
    els.tradeBackModal = $('fools-tradeback-modal');
    els.tradeBackGarmentCount = $('fools-tradeback-garment-count');
    els.tradeBackIntro = $('fools-tradeback-intro');
    els.tradeBackGarments = $('fools-tradeback-garments');
    els.tradeBackIntox = $('fools-tradeback-intox');
    els.tradeBackRules = $('fools-tradeback-rules');
    els.tradeBackRemove = $('fools-tradeback-remove');
    els.tradeBackDecline = $('fools-tradeback-decline');
    // v3.1 Sữa Hanabi offer modal
    els.hanabiModal = $('fools-hanabi-modal');
    els.hanabiSub = $('fools-hanabi-sub');
    els.hanabiAccept = $('fools-hanabi-accept');
    els.hanabiDecline = $('fools-hanabi-decline');
    els.hanabiNote = $('fools-hanabi-note');
    els.toast = $('fools-toast');
    els.hearts = $('rps-hearts-count');
    els.heartPill = $('rps-heart-pill');
  }

  function buildChips() {
    if (!els.pickPills) return;
    els.pickPills.innerHTML = '';
    var chipCount = getSlotCount();
    for (var i = 0; i < chipCount; i++) {
      (function (idx) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'fools-pick-pill is-mystery';
        b.setAttribute('data-slot', String(idx));
        b.innerHTML = '<span class="pill-q">?</span><span class="pill-name">Ly ' + (idx + 1) + '</span>';
        b.addEventListener('click', function (e) {
          e.preventDefault(); e.stopPropagation();
          if (!engine || !canPickNow(engine.getSnapshot())) return;
          pickGlass(idx, 'chip');
        });
        b.addEventListener('pointerenter', function () {
          if (!engine || !canPickNow(engine.getSnapshot())) return;
          var pr = getProps();
          if (pr && pr.setHoverSlot) pr.setHoverSlot(idx);
        });
        b.addEventListener('pointerleave', function () {
          var pr = getProps();
          if (pr && pr.setHoverSlot) pr.setHoverSlot(-1);
        });
        els.pickPills.appendChild(b);
      })(i);
    }
  }

  function bindUI() {
    if (els.toolbarBtn) els.toolbarBtn.addEventListener('click', function (e) {
      if (e && e.preventDefault) e.preventDefault();
      togglePanel();
    });
    if (els.close) els.close.addEventListener('click', function (e) { e.preventDefault(); closePanel('button'); });
    if (els.startBtn) els.startBtn.addEventListener('click', function (e) {
      e.preventDefault();
      if (els.startBtn.disabled) return;
      startMatch({ source: 'button' });
    });
    if (els.targetCancel) els.targetCancel.addEventListener('click', function (e) { e.preventDefault(); cancelTargeting(); });
    if (els.cards) els.cards.addEventListener('click', function (e) {
      // Per-card "Bán (+X Xu)" button always sells, even outside sell mode.
      var sb = e.target && e.target.closest ? e.target.closest('.fools-card-sell') : null;
      if (sb) {
        if (sb.disabled) return;
        e.preventDefault(); e.stopPropagation();
        sellCardAction(sb.getAttribute('data-card-sell-id'));
        return;
      }
      var b = e.target && e.target.closest ? e.target.closest('.fools-card') : null;
      if (!b || b.disabled) return;
      e.preventDefault(); e.stopPropagation();
      var cid = b.getAttribute('data-card-id');
      if (state.cardSellMode) sellCardAction(cid);
      else playCard(cid);
    });
    if (els.rerollBtn) els.rerollBtn.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (els.rerollBtn.disabled) return;
      rerollAbvAction();
    });
    if (els.trayToggle) els.trayToggle.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (els.trayToggle.disabled) return;
      toggleTray();
    });
    if (els.sellToggle) els.sellToggle.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (els.sellToggle.disabled) return;
      toggleSellMode();
    });
    if (els.garmentList) els.garmentList.addEventListener('click', function (e) {
      var gb = e.target && e.target.closest ? e.target.closest('[data-fools-piece]') : null;
      if (!gb || gb.disabled) return;
      e.preventDefault(); e.stopPropagation();
      chooseGarment(gb.getAttribute('data-fools-piece'), gb.getAttribute('data-fools-family'));
    });
    if (els.garmentContinue) els.garmentContinue.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      garmentContinue();
    });
    if (els.tradeBackGarments) els.tradeBackGarments.addEventListener('click', function (e) {
      var tb = e.target && e.target.closest ? e.target.closest('[data-tb-garment-index]') : null;
      if (!tb || tb.disabled) return;
      e.preventDefault(); e.stopPropagation();
      var idx = Math.floor(Number(tb.getAttribute('data-tb-garment-index')));
      if (!(idx >= 0)) return;
      state.tradeBackSelGarment = idx;
      state.tradeBackSig = '';
      renderTradeBackModal();
    });
    if (els.tradeBackRules) els.tradeBackRules.addEventListener('click', function (e) {
      var rb = e.target && e.target.closest ? e.target.closest('[data-tb-rule-id]') : null;
      if (!rb || rb.disabled) return;
      e.preventDefault(); e.stopPropagation();
      state.tradeBackSelRule = rb.getAttribute('data-tb-rule-id') || '';
      state.tradeBackSig = '';
      renderTradeBackModal();
    });
    if (els.tradeBackIntox) els.tradeBackIntox.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (els.tradeBackIntox.disabled) return;
      tradeBackAction({ accept: true, garmentIndex: state.tradeBackSelGarment, choice: 'intox' });
    });
    if (els.tradeBackRemove) els.tradeBackRemove.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (els.tradeBackRemove.disabled) return;
      if (!state.tradeBackSelRule) {
        showToast('Hãy chọn 1 luật đang áp dụng để gỡ trước đã.', { tone: 'info', durationMs: 1800 });
        return;
      }
      tradeBackAction({ accept: true, garmentIndex: state.tradeBackSelGarment, choice: 'rule', ruleId: state.tradeBackSelRule });
    });
    if (els.tradeBackDecline) els.tradeBackDecline.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (els.tradeBackDecline.disabled) return;
      tradeBackAction({ accept: false });
    });
    // v3.1 Sữa Hanabi offer buttons (accept = drink → -1 loss + serve VMD; decline = keep loss).
    if (els.hanabiAccept) els.hanabiAccept.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (els.hanabiAccept.disabled) return;
      hanabiMilkAction('accept');
    });
    if (els.hanabiDecline) els.hanabiDecline.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (els.hanabiDecline.disabled) return;
      hanabiMilkAction('decline');
    });
    if (els.ruleAccept) els.ruleAccept.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      ruleAction('accept');
    });
    if (els.ruleReroll) els.ruleReroll.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      ruleAction('reroll');
    });
    if (els.rewardList) els.rewardList.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-fools-piece]') : null;
      if (!b) return;
      e.preventDefault(); e.stopPropagation();
      pickReward(b.getAttribute('data-fools-piece'), b.getAttribute('data-fools-family'));
    });
    if (els.rewardSkip) els.rewardSkip.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      skipReward();
    });
    if (els.panel) {
      // Don't leak pointer / wheel events to the 3D canvas underneath.
      els.panel.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
      els.panel.addEventListener('click', function (e) { e.stopPropagation(); });
      els.panel.addEventListener('wheel', function (e) { e.stopPropagation(); }, { passive: true });
      bindDrag(els.panel);
    }
    if (els.ruleModal) {
      els.ruleModal.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
      els.ruleModal.addEventListener('click', function (e) { e.stopPropagation(); });
      els.ruleModal.addEventListener('wheel', function (e) { e.stopPropagation(); }, { passive: true });
    }
    if (els.garmentModal) {
      els.garmentModal.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
      els.garmentModal.addEventListener('click', function (e) { e.stopPropagation(); });
      els.garmentModal.addEventListener('wheel', function (e) { e.stopPropagation(); }, { passive: true });
    }
    if (els.tradeBackModal) {
      els.tradeBackModal.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
      els.tradeBackModal.addEventListener('click', function (e) { e.stopPropagation(); });
      els.tradeBackModal.addEventListener('wheel', function (e) { e.stopPropagation(); }, { passive: true });
    }
    if (els.hanabiModal) {
      els.hanabiModal.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
      els.hanabiModal.addEventListener('click', function (e) { e.stopPropagation(); });
      els.hanabiModal.addEventListener('wheel', function (e) { e.stopPropagation(); }, { passive: true });
    }
    window.addEventListener('resize', function () {
      if (!state.panelOpen) return;
      if (userPos) userPos = applyPanelPos(userPos.left, userPos.top); else positionPanel();
    });
    window.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape' || !state.panelOpen) return;
      var shot = $('screenshot-overlay');
      if (shot && !shot.classList.contains('hidden')) return;
      // The Rule Change modal is mandatory: choose "Chấp nhận" or "Đổi luật".
      if (state.ruleModalOpen) return;
      // v3 modals: garment pick (Trigger A) and Trade-Back Bargain require an
      // explicit button choice — don't let Escape close the whole panel.
      if (state.garmentPickOpen || (state.tradeBackOpen && state.tradeBackChoosing)) return;
      // v3.1: Sữa Hanabi offer / serve requires an explicit choice (or the close button).
      if (state.hanabiMilkOpen || state.hanabiMilkChoosing || state.hanabiMilkBusy) return;
      if (state.targeting) { cancelTargeting(); return; }
      if (!state.busy) closePanel('escape');
    });
  }

  function onPropsPick(ev) {
    var d = (ev && ev.detail) || {};
    if (!state.panelOpen || !engine) return;
    var slot = Math.floor(Number(d.slot));
    if (!(slot >= 0 && slot < getSlotCount())) return;
    if (!canPickNow(engine.getSnapshot())) return;
    pickGlass(slot, d.source === 'raycast' ? 'raycast' : String(d.source || 'pick'));
  }
  function onPropsHover(ev) {
    var d = (ev && ev.detail) || {};
    var slot = Math.floor(Number(d.slot));
    if (!(slot >= 0 && slot < getSlotCount())) slot = -1;
    state.hoverSlot = slot;
    if (!els.pickPills) return;
    var kids = els.pickPills.children;
    for (var i = 0; i < kids.length; i++) kids[i].classList.toggle('is-hover', i === slot);
  }
  function onGlobalMotion(ev) {
    var d = ev && ev.detail;
    if (!d) return;
    pushTail(state.qa.motionEvents, {
      status: d.status || '', id: d.id || '', kind: d.kind || '', loop: !!d.loop,
      duration: Number(d.duration) || 0, time: Number(d.time) || 0, at: nowMs()
    }, 100);
    if (state.celebration && state.celebration.active && d.id === state.celebration.motionId && d.status === 'playing') {
      state.celebration.seen = true;
    }
    // When one of our one-shot motions ends and the idle pose is restored, the
    // pick phase may already be back (fast timeline flush / motion-end race):
    // re-check the 50% Intoxication threshold so the tipsy idle loop reliably
    // starts instead of being missed by the single 120ms check.
    if (d.status === 'idle' && state.panelOpen && state.matchActive && state.flow === 'pick' && !state.busy) {
      scheduleTipsyCheck(state.runToken, 200);
    }
  }

  // ─────────────────────────── Open / close / toggle ───────────────────────────

  function isPanelOpen() { return !!(state.panelOpen && els.panel && !els.panel.classList.contains('hidden')); }
  function isBusy() { return !!state.busy; }
  function isBlockingAutoChat() {
    if (!state.panelOpen) return false;
    if (state.busy || state.matchActive) return true;
    if (state.flow === 'reward' || state.flow === 'rule_change') return true;
    if (state.garmentPickOpen || state.tradeBackOpen || state.abvRerolling) return true;
    if (state.hanabiMilkOpen || state.hanabiMilkChoosing || state.hanabiMilkBusy) return true;
    if (state.celebration && state.celebration.active) return true;
    return false;
  }

  // Release only expressions this game owns; never stomp on a wager/other owner.
  function releaseFoolsExpression(reason) {
    try {
      var ctl = getCtl();
      if (!ctl) return;
      var st = typeof ctl.getState === 'function' ? ctl.getState() : null;
      var src = st ? String(st.source || '') : '';
      if (st && st.activeId && /^(fools|celebrate:fools)/.test(src)) {
        if (typeof ctl.reset === 'function') ctl.reset({ fadeMs: 0, source: reason || 'fools:release' });
        else if (typeof ctl.setExpression === 'function') ctl.setExpression('neutral', { fadeMs: 0, source: reason || 'fools:release' });
      }
    } catch (_) {}
  }

  function openPanel() {
    if (!state.initialized) init();
    if (!els.panel) return false;
    // Another mini-game is mid-match → don't open on top of it.
    try {
      var rps = window.sparkleRPS, gh = window.sparkleGuessHand;
      if (rps && typeof rps.isBlockingAutoChat === 'function' && rps.isBlockingAutoChat()) {
        showSharedToast('Kéo – Búa – Bao đang chơi dở — hoàn tất ván đó trước nhé!');
        return false;
      }
      if (gh && typeof gh.isBlockingAutoChat === 'function' && gh.isBlockingAutoChat()) {
        showSharedToast('Đoán Tay đang chơi dở — hoàn tất ván đó trước nhé!');
        return false;
      }
      if (rps && typeof rps.isOpen === 'function' && rps.isOpen() && typeof rps.close === 'function') rps.close();
      if (gh && typeof gh.isOpen === 'function' && gh.isOpen() && typeof gh.close === 'function') gh.close();
    } catch (_) {}
    if (isPanelOpen()) return true;
    state.panelOpen = true;
    els.panel.classList.remove('hidden');
    if (els.toolbarBtn) {
      els.toolbarBtn.setAttribute('aria-expanded', 'true');
      els.toolbarBtn.classList.add('rps-active');
    }
    // Close overlapping quick-interaction popups / action panel.
    try {
      if (window.sparkleCharacters && typeof window.sparkleCharacters.togglePopup === 'function') {
        var cp = $('char-popup');
        if (cp && !cp.classList.contains('hidden')) window.sparkleCharacters.togglePopup(false);
      }
    } catch (_) {}
    try {
      if (window.sparkleActions && typeof window.sparkleActions.isOpen === 'function' &&
          window.sparkleActions.isOpen() && typeof window.sparkleActions.close === 'function') {
        window.sparkleActions.close();
      }
    } catch (_) {}
    try { if (window.sparkleHeartProp && typeof window.sparkleHeartProp.hide === 'function') window.sparkleHeartProp.hide('fools_panel'); } catch (_) {}
    positionPanel();

    // Load the 5 Reflux GLBs once and place the 3-slot bar mat (or tray) in the 3D scene.
    var props = getProps();
    state.propsReady = !!(props && props.isLoaded && props.isLoaded());
    try {
      if (props && typeof props.getBaseMode === 'function') state.trayEnabled = props.getBaseMode() === 'tray';
    } catch (_) {}
    if (props && typeof props.activate === 'function') {
      Promise.resolve(props.activate()).then(function () {
        state.propsReady = true;
        if (state.panelOpen) {
          try { if (props && typeof props.getBaseMode === 'function') state.trayEnabled = props.getBaseMode() === 'tray'; } catch (_) {}
          render();
          emit('sparkle:fools-ready', { ok: true, at: nowMs() });
        }
      }, function (err) {
        state.propsReady = false;
        state.lastError = String(err && err.message ? err.message : err);
        emit('sparkle:fools-ready', { ok: false, error: state.lastError, at: nowMs() });
      });
    }
    preloadFoolsVmds();
    if (els.pickPills && !els.pickPills.children.length) buildChips();
    render();
    // Returning to an open pick turn: restore the tipsy idle loop if due.
    if (state.flow === 'pick' && !state.busy) later(function () { if (alive(state.runToken)) maybeStartTipsyIdle(); }, 220, state.runToken);
    notifyIgnore();
    emit('sparkle:fools-panel', { open: true });
    return true;
  }

  function closePanel(reason) {
    if (!els.panel) return false;
    var wasOpen = !!state.panelOpen;
    // Closing mid Rule Change auto-accepts the offered rule(s) so the engine
    // never lingers in RULE_CHANGE with no UI.
    if (state.ruleModalOpen && engine && engine.state === 'RULE_CHANGE') {
      try { engine.resolveRuleChange('accept'); } catch (_) {}
    }
    // Closing while the reward picker is open skips the reward cleanly.
    var rewardWasPending = !!state.rewardWait;
    if (rewardWasPending) {
      state.rewardWait = false;
      try { if (engine && typeof engine.resolveReward === 'function') engine.resolveReward({ skipped: true }); } catch (_) {}
    }
    // Closing mid Trade-Back Bargain counts as declining the offer.
    if (state.tradeBackOpen) {
      pushTail(state.qa.tradeBackEvents, { kind: 'declined', reason: 'panel_closed', at: nowMs() }, 60);
      emit('sparkle:fools-trade-back', { phase: 'resolved', accepted: false, declined: true, reason: 'panel_closed', at: nowMs() });
    }
    state.panelOpen = false;
    state.ruleModalOpen = false; state.ruleModal = null; state.ruleChoosing = false;
    hideRuleModal();
    cancelRun('close');
    cancelTargeting(true);
    clearToasts();
    try { stopTipsyIdle('close'); } catch (_) {}
    try { stopMotionIfOurs(); } catch (_) {}
    // 3D props: hide the mat + all glasses, detach wrist glass, unbind pointer.
    var props = getProps();
    try { if (props && typeof props.deactivate === 'function') props.deactivate(reason || 'close'); } catch (_) {}
    if (rewardWasPending) emit('sparkle:fools-reward', { phase: 'skipped', reason: 'panel_closed', hearts: state.hearts, at: nowMs() });
    state.rewardApplying = false; state.rewardWait = false; state.pickerItems = [];
    hideRewardPicker();
    // Reset the engine back to a clean IDLE state.
    try { if (engine) engine.reset(); } catch (_) {}
    state.matchActive = false; state.flow = 'idle'; state.busy = false; state.targeting = null; state.cheerCtx = null;
    state.preview = null;
    state.statusText = ''; state.cardsSig = ''; state.lastResolution = null; state.lastRuleChange = null;
    state.lastHellspirytusSlot = null; state.tipsyIdleActive = false; state.lastMotion = null; state.lastMotionId = '';
    state.hoverSlot = -1; userPos = null; dragState = null;
    // v3 state cleanup
    state.abvRerolling = false; state.cardSellMode = false; state.extraCupArmed = false;
    state.garmentPickOpen = false; state.garmentPickBusy = false; state.garmentPickItems = []; state.garmentPickCause = '';
    state.tradeBackOpen = false; state.tradeBackChoosing = false; state.tradeBackOffer = null; state.tradeBackSelGarment = 0; state.tradeBackSelRule = '';
    // v3.1: Sữa Hanabi cleanup
    state.hanabiMilkOpen = false; state.hanabiMilkChoosing = false; state.hanabiMilkBusy = false; state.hanabiMilkPhase = ''; state.hanabiMilkSig = '';
    state.hanabiMilkOfferedLocal = false; state.hanabiServeCtx = null;
    if (hanabiTempGarmentsPending()) { try { restoreHanabiTempGarments('teardown'); } catch (_) { state.hanabiTopTempOff = false; state.hanabiUnderwearTempOff = false; state.hanabiUnderwearItems = []; state.hanabiTempConcealHeld = false; state.hanabiCoverHeld = false; } }
    state.pendingTradeBack = false; state.lastTurnMilestones = [];
    state.takenSig = ''; state.garmentSig = ''; state.tradeBackSig = ''; state.cardsSig = '';
    if (els.garmentModal) els.garmentModal.classList.add('hidden');
    if (els.garmentList) els.garmentList.innerHTML = '';
    if (els.tradeBackModal) els.tradeBackModal.classList.add('hidden');
    if (els.hanabiModal) els.hanabiModal.classList.add('hidden');
    if (els.cards) els.cards.innerHTML = '';
    if (els.pickPills) els.pickPills.innerHTML = '';
    if (els.extraBadge) els.extraBadge.classList.add('hidden');
    if (els.taken) els.taken.classList.add('hidden');
    lastCoinsShown = 0;
    if (els.panel) {
      els.panel.classList.add('hidden');
      els.panel.classList.remove('dragging', 'fools-count-flash', 'fools-spinning', 'fools-fever-flash', 'fools-fever', 'fools-match-over', 'fools-reward-open', 'fools-targeting', 'fools-previewing', 'fools-shuffling',
        'fools-rerolling', 'fools-sell-mode', 'fools-extra-armed');
    }
    if (els.toolbarBtn) {
      els.toolbarBtn.setAttribute('aria-expanded', 'false');
      els.toolbarBtn.classList.remove('rps-active');
    }
    try { releaseFoolsExpression('fools:close'); } catch (_) {}
    state.currentExpr = { id: null, source: '', at: 0 };
    renderHearts();
    notifyIgnore();
    emit('sparkle:fools-panel', { open: false });
    return wasOpen || true;
  }

  function togglePanel() {
    if (!state.initialized) init();
    if (isPanelOpen()) return closePanel('toggle');
    return openPanel();
  }

  function refresh() {
    if (!state.initialized) init();
    renderHearts();
    if (engine && els.panel) render();
    return true;
  }

  function say(text, opts) {
    opts = opts || {};
    var clean = stripMarkdownForSpeech(text);
    if (!clean) return null;
    return enqueueLine('say', {
      text: clean, speech: opts.speech != null ? stripMarkdownForSpeech(opts.speech) : clean,
      expression: opts.expression || CFG.expr.playful, emotion: opts.emotion || 'default_playful'
    });
  }

  function configure(opts) {
    opts = opts || {};
    if (opts.hearts !== undefined) setHearts(opts.hearts);
    if (opts.reducedMotion !== undefined) state.reducedMotion = !!opts.reducedMotion;
    if (opts.userPos === null) { userPos = null; positionPanel(); }
    return { hearts: state.hearts, reducedMotion: !!state.reducedMotion };
  }

  // ──────���──────────────────── QA / public state ───────────────────────────

  function getState() {
    var snap = engine ? engine.getSnapshot() : null;
    var props = getProps();
    var propsDbg = null;
    try { propsDbg = props && props.getDebugState ? props.getDebugState() : null; } catch (_) { propsDbg = null; }
    var cm = currentMotionSafe();
    var c = state.cheerCtx;
    return {
      panelOpen: !!state.panelOpen, initialized: !!state.initialized, busy: !!state.busy, flow: state.flow,
      state: snap ? snap.state : 'IDLE', round: snap ? snap.round : 0, roundIndex: snap ? snap.roundIndex : -1,
      runToken: state.runToken, matchActive: !!state.matchActive, blockingAutoChat: isBlockingAutoChat(),
      propsReady: !!state.propsReady, statusText: state.statusText, lastToast: state.lastToast,
      lastError: state.lastError || '',
      snapshot: snap,
      props: propsDbg,
      currentMotion: cm ? {
        id: cm.id || '', name: cm.name || '', kind: cm.kind || '', status: cm.status || '',
        loop: !!cm.loop, time: Number(cm.time) || 0, duration: Number(cm.duration) || 0
      } : null,
      speech: {
        active: speech.active ? { key: speech.active.key, text: speech.active.text, expression: speech.active.expression, emotion: speech.active.emotion } : null,
        queued: speech.queue.map(function (q) { return { key: q.key, text: q.text, expression: q.expression }; })
      },
      reward: { wait: !!state.rewardWait, applying: !!state.rewardApplying, items: state.pickerItems.slice() },
      hearts: state.hearts,
      targeting: state.targeting ? { cardId: state.targeting.cardId, type: state.targeting.type, need: state.targeting.need, chosen: state.targeting.chosen.slice() } : null,
      cheerCtx: c ? {
        variant: c.variant, stageIndex: c.stageIndex | 0, motionId: c.motionId, playerSlot: c.playerSlot, playerGlass: c.playerGlass, playerAbv: c.playerAbv,
        playerWasRevealed: c.playerWasRevealed, aiSlot: c.aiSlot, aiGlass: c.aiGlass, aiAbv: c.aiAbv,
        aiWasRevealed: c.aiWasRevealed, handGrabbed: c.handGrabbed, revealDone: c.revealDone,
        aiPicks: (c.aiPicks || []).map(function (p) { return { slot: p.slot, glass: p.glass, abv: p.abv, delta: p.delta, extra: !!p.extra, variant: p.variant }; }),
        grabbedSlots: (c.grabbedSlots || []).slice(),
        handRevealedKind: c.handRevealedKind || '', playerRevealedKind: c.playerRevealedKind || '',
        timelineComplete: !!c.timelineComplete
      } : null,
      // ── v3 state ──
      abvRerolling: !!state.abvRerolling,
      cardSellMode: !!state.cardSellMode,
      trayEnabled: !!state.trayEnabled,
      extraCupArmed: !!(snap && snap.extraCupArmed),
      garmentModal: {
        open: !!state.garmentPickOpen, busy: !!state.garmentPickBusy, cause: state.garmentPickCause || '',
        items: (state.garmentPickItems || []).slice()
      },
      tradeBackModal: {
        open: !!state.tradeBackOpen, choosing: !!state.tradeBackChoosing,
        offer: state.tradeBackOffer ? clone(state.tradeBackOffer) : null,
        selGarment: state.tradeBackSelGarment | 0, selRule: state.tradeBackSelRule || ''
      },
      // ── v3.1: Sữa Hanabi ──
      hanabiMilkModal: {
        open: !!state.hanabiMilkOpen, choosing: !!state.hanabiMilkChoosing && !state.hanabiMilkBusy,
        busy: !!state.hanabiMilkBusy, phase: state.hanabiMilkPhase || '',
        offeredLocal: !!state.hanabiMilkOfferedLocal, topTempOff: !!state.hanabiTopTempOff,
        topFamily: state.hanabiTopFamily || '', topPiece: state.hanabiTopPiece || '',
        underwearTempOff: !!state.hanabiUnderwearTempOff,
        underwearItems: (state.hanabiUnderwearItems || []).map(function (it) { return { family: it.family, piece: it.piece }; }),
        tempConcealHeld: !!state.hanabiTempConcealHeld, coverHold: !!state.hanabiCoverHeld
      },
      lastHanabiMilk: state.lastHanabiMilk ? clone(state.lastHanabiMilk) : null,
      hanabiMilkOfferedCount: snap ? snap.hanabiMilkOfferedCount : 0,
      hanabiServeCtx: state.hanabiServeCtx ? {
        motionId: state.hanabiServeCtx.motionId, completed: !!state.hanabiServeCtx.completed,
        why: state.hanabiServeCtx.why || '', topRemoved: !!state.hanabiServeCtx.topRemoved,
        topRestored: !!state.hanabiServeCtx.topRestored,
        underwearRemoved: (state.hanabiServeCtx.underwearRemoved || []).map(function (it) { return { family: it.family, piece: it.piece }; }),
        underwearRestored: !!state.hanabiServeCtx.underwearRestored,
        coverHeld: !!state.hanabiServeCtx.coverHeld, coverReleased: !!state.hanabiServeCtx.coverReleased,
        tempConceal: (state.hanabiServeCtx.tempConceal || []).map(function (it) { return { family: it.family, piece: it.piece }; })
      } : null,
      lastGarmentPick: state.lastGarmentPick ? clone(state.lastGarmentPick) : null,
      lastMilestone: state.lastMilestone ? clone(state.lastMilestone) : null,
      lastTradeBack: state.lastTradeBack ? clone(state.lastTradeBack) : null,
      lastReroll: state.lastReroll ? clone(state.lastReroll) : null,
      lastSale: state.lastSale ? clone(state.lastSale) : null,
      ruleModal: state.ruleModal ? clone(state.ruleModal) : null,
      ruleModalOpen: !!state.ruleModalOpen, ruleChoosing: !!state.ruleChoosing, ruleReason: state.ruleReason || '',
      celebration: state.celebration ? {
        name: state.celebration.name, motionId: state.celebration.motionId,
        active: !!state.celebration.active, source: state.celebration.source
      } : null,
      celebrationIdx: state.celebrationIdx,
      preview: state.preview ? clone(state.preview) : null,
      previewPhase: state.preview ? state.preview.phase : '',
      tipsyIdleActive: !!state.tipsyIdleActive, tipsyIdleMotionId: state.tipsyIdleMotionId || '',
      currentExpr: { id: state.currentExpr.id, source: state.currentExpr.source, at: state.currentExpr.at },
      lastMotion: state.lastMotion ? clone(state.lastMotion) : null,
      lastDialogue: state.lastDialogue ? clone(state.lastDialogue) : null,
      lastResolution: snap && snap.lastResolution ? clone(snap.lastResolution) : null,
      lastRuleChange: state.lastRuleChange ? clone(state.lastRuleChange) : null,
      lastHellspirytusSlot: state.lastHellspirytusSlot,
      hoverSlot: state.hoverSlot == null ? -1 : state.hoverSlot,
      qa: clone(state.qa)
    };
  }

  // ─────────────────────────── Init / boot ───────────────────────────

  function init() {
    if (state.initialized) return;
    cacheElements();
    if (!els.panel) return;
    if (!engine) {
      var E = getEngineClass();
      if (!E) { console.warn('[Fools] FoolsRouletteEngine chưa sẵn sàng'); return; }
      try { engine = new E({ onEvent: onEngineEvent }); } catch (err) { console.warn('[Fools] engine init error', err && err.message ? err.message : err); return; }
    }
    state.hearts = readHearts();
    buildChips();
    bindUI();
    window.addEventListener('sparkle:fools-v2-pick', onPropsPick);
    window.addEventListener('sparkle:fools-v2-hover', onPropsHover);
    window.addEventListener('sparkle:fools-v2-timeline', function (ev) { handleTimelineEvent(ev && ev.detail ? ev.detail : {}); });
    window.addEventListener('sparkle:fools-v2-props-hidden', function () { state.hoverSlot = -1; });
    window.addEventListener('sparkle:fools-v2-shuffle', function (ev) {
      var d = ev && ev.detail;
      if (d && d.phase === 'done') resolveShuffleWaiters(!d.cancelled, d.cancelled ? 'cancelled' : 'done');
    });
    // v3: 3D ABV-reroll shake lifecycle + optional tray/mat base swap.
    window.addEventListener('sparkle:fools-v2-shake', function (ev) {
      var d = (ev && ev.detail) || {};
      pushTail(state.qa.shakeEvents, { phase: d.phase || '', cancelled: !!d.cancelled, durationMs: d.durationMs || 0, at: d.at || nowMs() }, 40);
      if (d.phase === 'done') resolveShakeWaiters(!d.cancelled, d.cancelled ? 'cancelled' : 'done');
    });
    window.addEventListener('sparkle:fools-v2-base-changed', function (ev) {
      var d = (ev && ev.detail) || {};
      var mode = (d.base === 'tray' || d.trayEnabled === true) ? 'tray' : 'mat';
      state.trayEnabled = (mode === 'tray');
      if (state.panelOpen) {
        pushTail(state.qa.actions, { kind: 'base_mode_changed', mode: mode, at: nowMs() }, 60);
        render();
      }
    });
    // v3.1: props timeline events for hanabi_milk_serve.vmd (glass/stream/liquid beats).
    window.addEventListener('sparkle:fools-hanabi', onHanabiPropEvent);
    window.addEventListener('sparkle:motion', onGlobalMotion);
    state.initialized = true;
    renderHearts();
    render();
  }

  window.sparkleFools = {
    open: openPanel, close: closePanel, toggle: togglePanel, isOpen: isPanelOpen,
    isBlockingAutoChat: isBlockingAutoChat, isBusy: isBusy,
    startMatch: startMatch,
    restart: function () { return startMatch({ source: 'restart' }); },
    pickGlass: function (slot) { return pickGlass(slot, 'api'); },
    pickSlot: function (slot) { return pickGlass(slot, 'api'); },
    selectTarget: selectTarget, selectSlot: selectTarget, cancelCardTarget: cancelTargeting, cancelTargeting: cancelTargeting,
    playCard: playCard, ruleAction: ruleAction,
    acceptRule: function () { return ruleAction('accept'); }, rerollRule: function () { return ruleAction('reroll'); },
    getRuleOffer: function () { return state.ruleModal ? clone(state.ruleModal) : null; },
    pickReward: pickReward, skipReward: skipReward,
    getHearts: function () { return state.hearts; }, addHearts: addHearts, setHearts: setHearts, resetHearts: resetHearts,
    getEquippedItems: getEquippedItems,
    getState: getState, getSnapshot: function () { return engine ? engine.getSnapshot() : null; },
    refresh: refresh, configure: configure, say: say, stopSpeech: stopFoolsSpeech,
    getEngine: function () { return engine; }, getProps: function () { return getProps(); },
    // v3 API
    rerollAbv: rerollAbvAction, sellCard: sellCardAction,
    getTradeBackOffer: function () { try { return engine ? engine.getTradeBackOffer() : null; } catch (_) { return null; } },
    tradeBackAction: tradeBackAction, resolveTradeBack: tradeBackAction, openTradeBackOffer: openTradeBackOffer,
    chooseGarment: chooseGarment,
    toggleTray: toggleTray, setTrayEnabled: setTrayEnabled,
    toggleSellMode: toggleSellMode, setSellMode: toggleSellMode,
    debugHoldShake: function (flag) { var pr = getProps(); return pr && pr.debugHoldShake ? pr.debugHoldShake(!!flag) : false; },
    debugStepShake: function (p) { var pr = getProps(); return pr && pr.debugStepShake ? pr.debugStepShake(p) : null; },
    debugHoldPreview: debugHoldPreview,
    sayLine: say,
    // v3.1 Sữa Hanabi API
    hanabiMilkAction: hanabiMilkAction,
    acceptHanabiMilk: function () { return hanabiMilkAction('accept'); },
    declineHanabiMilk: function () { return hanabiMilkAction('decline'); },
    getHanabiMilkOffer: getHanabiMilkOffer,
    isHanabiMilkOpen: isHanabiMilkOpen,
    debugAdvanceHanabi: function (sec) { var pr = getProps(); return pr && pr.debugAdvanceHanabi ? pr.debugAdvanceHanabi(sec) : null; },
    debugHoldHanabi: function (flag) { var pr = getProps(); return pr && pr.debugHoldHanabi ? pr.debugHoldHanabi(!!flag) : false; },
    getHanabiTempState: function () {
      var rx = window.sparkleReactions;
      var conceal = null;
      try { conceal = rx && typeof rx.getTempConceal === 'function' ? rx.getTempConceal() : null; } catch (_) { conceal = null; }
      var mmdApi = window.sparkleMMD;
      var cover = null;
      try { cover = mmdApi && typeof mmdApi.getCoverHoldState === 'function' ? mmdApi.getCoverHoldState() : null; } catch (_) { cover = null; }
      return {
        topTempOff: !!state.hanabiTopTempOff, topFamily: state.hanabiTopFamily || '', topPiece: state.hanabiTopPiece || '',
        underwearTempOff: !!state.hanabiUnderwearTempOff,
        underwearItems: (state.hanabiUnderwearItems || []).map(function (it) { return { family: it.family, piece: it.piece }; }),
        coverHeld: !!state.hanabiCoverHeld, tempConceal: conceal, coverHold: cover
      };
    },
    restoreHanabiTemp: function (reason) { return restoreHanabiTempGarments(reason || 'api'); }
  };

  function boot() {
    if (state.initialized) return;
    init();
    // Safety: if the script ran before the panel markup existed, retry briefly.
    if (!state.initialized && !window.__sparkleFoolsBootRetry) {
      var tries = 0;
      window.__sparkleFoolsBootRetry = setInterval(function () {
        tries++;
        init();
        if (state.initialized || tries > 20) { clearInterval(window.__sparkleFoolsBootRetry); window.__sparkleFoolsBootRetry = 0; }
      }, 300);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

/* Sparkle — "Ly Rượu Của Kẻ Ngốc" v3: Reflux 3-Cup Drunken Goddess (pure engine, no DOM / THREE)
 * Free glass picking + Pick & Cheers on a 3-cup bar mat (exactly 3 cups on the
 * mat at every turn), chalkboard Intoxication/Max, three escalating rounds,
 * unlimited card hand with 9 tactical cards (incl. extra_cup_ai), card selling,
 * ABV rerolls with Coins, persistent Rule Change cards, garment stakes
 * (takenGarments, tipsy milestones 50/75%, trade-back bargains) and Overkill.
 * State: IDLE -> ROUND_LOAD -> PLAYER_PICK -> RESOLVE_CHEERS ->
 *   (RULE_CHANGE -> [ROUND_LOAD] | ROUND_LOAD | PLAYER_PICK | MATCH_END)
 * Pure JS: require()-able in Node; deterministic when options.rng is supplied.
 */
(function () {
  'use strict';

  var ROUNDS = [
    { round: 1, sparxieMax: 12, playerMax: 12 },
    { round: 2, sparxieMax: 24, playerMax: 20 },
    { round: 3, sparxieMax: 36, playerMax: 28 }
  ];
  var ROUND_WIN_TARGET = 2;
  var SLOT_COUNT = 3;
  var MAX_HAND = Infinity;
  var CARDS_PER_ROUND = 2;
  var COINS_PER_ABV = 10;
  var PEACH_COIN_BONUS = 2;
  var TRIPLE_MULT = 3;
  var DEMON_DECREE_REDUCE = 2;
  var FEMME_BLESSING_PENALTY = 3;
  var HELLSPIRYTUS_ABV = 9;
  var TRICK_TAX_COST = 15;
  var REROLL_BASE_COST = 20;
  var REROLL_STEP = 15;
  var ABV_REROLL_BASE_COST = 15;
  var ABV_REROLL_STEP = 10;
  var OVERKILL_MARGIN = 6;
  var ANTIDOTE_REDUCE = 4;
  var MIN_MAX_INTOX = 1;
  var TRADE_BACK_INTOX_PERCENT = 0.38;
  var TRADE_BACK_INTOX_MIN = 5;
  var TRADE_BACK_INTOX_MAX = 8;
  var TRADE_BACK_INTOX_TRIGGER = 0.45;
  var GARMENT_MILESTONES = [50, 75];
  var FIRE_VALUES = [3, 5, 8];
  var PEACH_VALUES = [0, 1];
  // Each round's bag holds 6 cups (the 3-slot mat is dealt 3 at a time and
  // topped back up to 3 after every turn, so the bag lasts ~3 turns).
  var BASE_PLAN = {
    1: { fire: [3, 5, 8], peach: [0, 1, 1] },
    2: { fire: [3, 5, 8, 5], peach: [0, 1] },
    3: { fire: [3, 5, 8, 8], peach: [1, 0] }
  };
  var RULE_ORDER = ['triple', 'demons_decree', 'femmes_blessing', 'last_call', 'trick_tax', 'hellspirytus'];
  var RULE_DEFS = {
    triple: { id: 'triple', name: 'Nhân Ba', icon: '✖️3', tone: 'danger',
      desc: 'Mọi ly có ABV ×3; Xu bạn nhận được cũng ×3.' },
    demons_decree: { id: 'demons_decree', name: 'Sắc Lệnh Quỷ Dữ', icon: '🍑', tone: 'good',
      desc: 'Khi Sparxie uống Trà Đào, cô ấy giảm 2 độ Say thay vì tăng.' },
    femmes_blessing: { id: 'femmes_blessing', name: 'Phúc Lành Phụ Nữ', icon: '⚖️', tone: 'warn',
      desc: 'Mỗi lần bạn uống nhẹ hơn Sparxie, Max Say của bạn giảm 3.' },
    last_call: { id: 'last_call', name: 'Lời Gọi Cuối', icon: '🔔', tone: 'danger',
      desc: 'Sparxie chỉ bị hạ khi vượt Max + 6 (Overkill); nếu không cô ấy hồi về Max − 1.' },
    trick_tax: { id: 'trick_tax', name: 'Thuế Trò Bịp', icon: '🪙', tone: 'warn',
      desc: 'Mỗi lá thẻ bạn đánh mất 15 Xu.' },
    hellspirytus: { id: 'hellspirytus', name: 'Hellspirytus', icon: '🔥', tone: 'danger',
      desc: 'Thêm một ly Hỏa Tinh đen ABV 9 vào mâm.' }
  };

  var CARD_DEFS = {
    peek: { id: 'peek', name: 'Soi Ly', icon: '🔍', target: 1, sell: 4, rarity: 'standard',
      desc: 'Chọn 1 ly trên mâm để lộ màu thật và ABV.' },
    invert: { id: 'invert', name: 'Đảo Cực', icon: '🔄', target: 1, sell: 6, rarity: 'standard',
      desc: 'Chọn 1 ly để đổi Trà Đào ↔ Hỏa Tinh (lộ màu mới).' },
    double_shot: { id: 'double_shot', name: 'Nhân Đôi', icon: '✖️2', target: 1, sell: 8, rarity: 'rare',
      desc: 'Chọn 1 ly để nhân đôi ABV và Xu của ly đó.' },
    discard: { id: 'discard', name: 'Hất Bỏ', icon: '🗑️', target: 1, sell: 4, rarity: 'standard',
      desc: 'Chọn 1 ly để hất khỏi mâm (hé lộ trước khi mất).' },
    swap: { id: 'swap', name: 'Tráo Mâm', icon: '🔀', target: 2, sell: 6, rarity: 'standard',
      desc: 'Chọn 2 ly để tráo nội dung cho nhau.' },
    skip_turn: { id: 'skip_turn', name: 'Khóa Lượt', icon: '⏭️', target: 0, sell: 6, rarity: 'standard',
      desc: 'Sparxie sẽ bỏ lượt chọn ly ở lần cạn ly kế tiếp.' },
    antidote: { id: 'antidote', name: 'Nước Giải Rượu', icon: '🧪', target: 0, sell: 5, rarity: 'standard',
      desc: 'Giảm 4 độ Say hiện tại của bạn.' },
    fools_mask: { id: 'fools_mask', name: 'Mặt Nạ Kẻ Ngốc', icon: '🎭', target: 0, sell: 12, rarity: 'rare',
      desc: 'Miễn nhiễm 1 lần vượt Max: Say của bạn về 0 và tiếp tục ván.' },
    extra_cup_ai: { id: 'extra_cup_ai', name: 'Ép Chọn Thêm 1 Ly', icon: '🍹', target: 0, sell: 10, rarity: 'rare',
      desc: 'Sparxie phải uống thêm 1 ly nữa trong cùng lượt — trên mâm 3 ly, cô ấy uống liền 2 ly còn lại!' }
  };
  var CARD_ORDER = ['peek', 'invert', 'double_shot', 'discard', 'swap', 'skip_turn', 'antidote', 'fools_mask', 'extra_cup_ai'];
  var CARD_WEIGHTS = { peek: 4, invert: 3, double_shot: 3, discard: 3, swap: 3, skip_turn: 3, antidote: 3, fools_mask: 1, extra_cup_ai: 2 };

  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
  function clampInt(v, lo, hi) { v = Math.floor(Number(v) || 0); return v < lo ? lo : (v > hi ? hi : v); }
  function round2(v) { return Math.round(Number(v || 0) * 100) / 100; }

  function FoolsRouletteEngine(options) {
    options = options || {};
    this._rng = (typeof options.rng === 'function') ? options.rng : Math.random;
    this.onEvent = (typeof options.onEvent === 'function') ? options.onEvent : null;
    this._events = [];
    this.reset();
  }

  FoolsRouletteEngine.prototype._emit = function (type, detail) {
    var ev = { type: type, at: Date.now() };
    if (detail) for (var k in detail) if (Object.prototype.hasOwnProperty.call(detail, k)) ev[k] = detail[k];
    this._events.push(ev);
    if (this._events.length > 400) this._events.splice(0, this._events.length - 400);
    try { if (this.onEvent) this.onEvent(clone(ev)); } catch (_) {}
    return ev;
  };

  FoolsRouletteEngine.prototype.drainEvents = function () {
    return this._events.splice(0);
  };

  FoolsRouletteEngine.prototype.reset = function () {
    this.state = 'IDLE';
    this.roundIndex = -1;
    this.round = 0;
    this.roundRefill = 0;
    this.roundSerial = 0;
    this.player = { intox: 0, max: ROUNDS[0].playerMax };
    this.sparxie = { intox: 0, max: ROUNDS[0].sparxieMax };
    this.coins = 0;
    this.roundCoinsEarned = 0;
    this.roundWins = { player: 0, sparxie: 0 };
    this.roundsPlayed = 0;
    this.roundHistory = [];
    this.slots = [];
    this._bag = [];
    this.glassSeq = 0;
    this.cardSeq = 0;
    this.hand = [];
    this.activeRules = [];
    this.rerollsUsed = 0;
    this.rerollsThisOffer = 0;
    this.abvRerollsThisRound = 0;
    this.abvRerollsUsed = 0;
    this.pendingRuleChange = null;
    this._pendingRound = null;
    this._pending = null;
    this.milestone50Done = false;
    this.tipsyMilestones = { 50: false, 75: false };
    this.barRefills = 0;
    this.barShuffles = 0;
    this.turnSeq = 0;
    this.lastResolution = null;
    this.lastRoundInfo = null;
    this.lastRoundResult = null;
    this.winner = null;
    this.rewardResolved = null;
    this.skipNextSparxie = false;
    this.maskWard = false;
    this.extraCupArmed = false;
    this.overkillCount = 0;
    this.lastOverkill = null;
    this.lastAiPick = null;
    this.takenGarments = [];
    this.garmentSeq = 0;
    this.lastTradeBack = null;
    this.tradeBackOffers = 0;
    // v3.1 — Sữa Hanabi (Hanabi's Milk): first-loss forgiveness item.
    this.playerLosses = 0;
    this.hanabiMilkOffered = false;
    this.hanabiMilkOfferedCount = 0;
    this.lastHanabiMilk = null;
    this._events.length = 0;
    return this.getSnapshot();
  };

  // ─────────────────────────── RNG / rules helpers ───────────────────────────

  FoolsRouletteEngine.prototype._shuffle = function (arr) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(this._rng() * (i + 1));
      if (j < 0) j = 0;
      if (j > i) j = i;
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  };

  FoolsRouletteEngine.prototype._pick = function (arr) {
    if (!arr || !arr.length) return null;
    var i = Math.floor(this._rng() * arr.length);
    if (i < 0) i = 0;
    if (i >= arr.length) i = arr.length - 1;
    return arr[i];
  };

  FoolsRouletteEngine.prototype.hasRule = function (id) {
    return this.activeRules.indexOf(id) !== -1;
  };

  FoolsRouletteEngine.prototype._tripleMult = function () {
    return this.hasRule('triple') ? TRIPLE_MULT : 1;
  };

  FoolsRouletteEngine.prototype._doubleMult = function (slot) {
    var s = slot && slot.doubleStacks ? Math.floor(slot.doubleStacks) : 0;
    return s > 0 ? Math.pow(2, Math.min(4, s)) : 1;
  };

  // Effective ABV shown on labels and used for intoxication (triple × double).
  FoolsRouletteEngine.prototype.getGlassEffectiveAbv = function (slot) {
    if (!slot) return 0;
    return round2(Number(slot.abv || 0) * this._doubleMult(slot) * this._tripleMult());
  };

  // Coins earned by the PLAYER when drinking this glass (0 for discarded/consumed).
  FoolsRouletteEngine.prototype.getGlassCoins = function (slot) {
    if (!slot) return 0;
    var normalAbv = Number(slot.abv || 0) * this._doubleMult(slot);
    var base = normalAbv * COINS_PER_ABV + (slot.glass === 'peach' ? PEACH_COIN_BONUS : 0);
    return Math.round(base * this._tripleMult());
  };

  // Intoxication change for Sparxie when she drinks this glass.
  FoolsRouletteEngine.prototype.getSparxieDeltaForSlot = function (slot) {
    if (!slot) return 0;
    if (slot.glass === 'peach' && this.hasRule('demons_decree')) return -DEMON_DECREE_REDUCE;
    return this.getGlassEffectiveAbv(slot);
  };

  // ─────────────────────────── Glass pool (3 cups on the mat) ───────────────────────────

  FoolsRouletteEngine.prototype._fillBag = function () {
    var cfg = ROUNDS[this.roundIndex] || ROUNDS[0];
    var bp = BASE_PLAN[cfg.round] || BASE_PLAN[1];
    var plan = [];
    var i;
    for (i = 0; i < bp.fire.length; i++) plan.push({ glass: 'fire', abv: bp.fire[i], fromRule: '' });
    for (i = 0; i < bp.peach.length; i++) plan.push({ glass: 'peach', abv: bp.peach[i], fromRule: '' });
    if (this.hasRule('hellspirytus')) {
      // Swap one Peach Tea for the extra ABV 9 pitch-black Hellspirytus shot.
      for (i = plan.length - 1; i >= 0; i--) {
        if (plan[i].glass === 'peach') { plan.splice(i, 1); break; }
      }
      plan.push({ glass: 'fire', abv: HELLSPIRYTUS_ABV, fromRule: 'hellspirytus' });
    }
    this._shuffle(plan);
    this._bag = plan;
    return plan;
  };

  FoolsRouletteEngine.prototype._drawFromBag = function () {
    if (!this._bag || !this._bag.length) this._fillBag();
    return this._bag.pop() || { glass: 'peach', abv: 0, fromRule: '' };
  };

  FoolsRouletteEngine.prototype._makeSlot = function (i, p) {
    p = p || { glass: 'peach', abv: 0, fromRule: '' };
    return {
      slot: i, uid: 'g' + (++this.glassSeq),
      glass: p.glass, abv: p.abv, fromRule: p.fromRule || '',
      revealed: false, consumed: false, discarded: false, pickedBy: null,
      doubleStacks: 0
    };
  };

  FoolsRouletteEngine.prototype._buildSlots = function () {
    this._bag = [];
    this._fillBag();
    this.slots = [];
    for (var i = 0; i < SLOT_COUNT; i++) this.slots.push(this._makeSlot(i, this._drawFromBag()));
    return this.slots;
  };

  FoolsRouletteEngine.prototype._activeSlots = function () {
    var out = [];
    for (var i = 0; i < this.slots.length; i++) {
      var s = this.slots[i];
      if (s && !s.consumed && !s.discarded) out.push(s);
    }
    return out;
  };

  FoolsRouletteEngine.prototype._slotAt = function (slot) {
    var i = Math.floor(Number(slot));
    if (!(i >= 0 && i < this.slots.length)) return null;
    return this.slots[i];
  };

  FoolsRouletteEngine.prototype._isPickable = function (slot) {
    var s = this._slotAt(slot);
    return !!(s && !s.consumed && !s.discarded);
  };

  // Top the 3-slot mat back up to SLOT_COUNT fresh hidden cups. Returns true
  // when at least one slot was (re)filled.
  FoolsRouletteEngine.prototype._refillBarToFull = function () {
    var filled = 0, i, s;
    for (i = 0; i < SLOT_COUNT; i++) {
      s = this.slots[i];
      if (!s || s.consumed || s.discarded) {
        this.slots[i] = this._makeSlot(i, this._drawFromBag());
        filled++;
      }
    }
    if (filled > 0) {
      this.roundRefill++;
      this.barRefills++;
      this._emit('bar_refilled', { round: this.round, refill: this.roundRefill, filled: filled, slots: clone(this.slots) });
      return true;
    }
    return false;
  };

  // Backwards-compatible alias (v2 name): refill whenever the mat is not full.
  FoolsRouletteEngine.prototype._refillBarIfEmpty = function () {
    return this._refillBarToFull();
  };

  // Replace a free slot or a Peach slot with the ABV 9 Hellspirytus glass.
  FoolsRouletteEngine.prototype._applyHellspirytusGlass = function () {
    var target = null, replaced = false, i;
    for (i = 0; i < this.slots.length; i++) {
      if (this.slots[i] && (this.slots[i].consumed || this.slots[i].discarded)) { target = this.slots[i]; break; }
    }
    if (!target) {
      for (i = this.slots.length - 1; i >= 0; i--) {
        if (this.slots[i] && !this.slots[i].consumed && this.slots[i].glass === 'peach') { target = this.slots[i]; replaced = true; break; }
      }
    }
    if (!target) {
      for (i = this.slots.length - 1; i >= 0; i--) {
        if (this.slots[i] && !this.slots[i].consumed) { target = this.slots[i]; replaced = true; break; }
      }
    }
    if (!target) return null;
    target.uid = 'g' + (++this.glassSeq);
    target.glass = 'fire';
    target.abv = HELLSPIRYTUS_ABV;
    target.fromRule = 'hellspirytus';
    target.doubleStacks = 0;
    target.revealed = false;
    target.consumed = false;
    target.discarded = false;
    target.pickedBy = null;
    this._emit('glass_added', {
      slot: target.slot, cause: 'hellspirytus', glass: 'fire', abv: HELLSPIRYTUS_ABV,
      effectiveAbv: this.getGlassEffectiveAbv(target), replaced: replaced
    });
    return target.slot;
  };

  // ─────────────────────────── ABV Reroll (Coins) ───────────────────────────

  FoolsRouletteEngine.prototype.getAbvRerollCost = function () {
    return ABV_REROLL_BASE_COST + ABV_REROLL_STEP * this.abvRerollsThisRound;
  };

  // Re-randomize ABV + Peach/Fire composition of the remaining cups, re-hide
  // every peeked cup back to Mystery. Costs Coins (escalates per round).
  FoolsRouletteEngine.prototype.rerollAbv = function () {
    if (this.state !== 'PLAYER_PICK') return { ok: false, error: 'not_player_pick' };
    var active = this._activeSlots();
    if (!active.length) return { ok: false, error: 'no_glass' };
    var cost = this.getAbvRerollCost();
    if (this.coins < cost) return { ok: false, error: 'not_enough_coins', cost: cost, coins: this.coins };
    var coinsBefore = this.coins;
    this.coins -= cost;
    this.abvRerollsThisRound++;
    this.abvRerollsUsed++;
    var fireChance = this.round <= 1 ? 0.5 : 0.6;
    var changed = [];
    for (var i = 0; i < active.length; i++) {
      var s = active[i];
      var was = { glass: s.glass, abv: s.abv, revealed: !!s.revealed };
      var newGlass = this._rng() < fireChance ? 'fire' : 'peach';
      var newAbv = newGlass === 'fire' ? this._pick(FIRE_VALUES) : this._pick(PEACH_VALUES);
      s.uid = 'g' + (++this.glassSeq);
      s.glass = newGlass;
      s.abv = newAbv;
      s.fromRule = 'abv_reroll';
      s.doubleStacks = 0;
      s.revealed = false;
      s.consumed = false;
      s.discarded = false;
      s.pickedBy = null;
      changed.push({
        slot: s.slot, glass: s.glass, abv: s.abv, effectiveAbv: this.getGlassEffectiveAbv(s),
        wasGlass: was.glass, wasAbv: was.abv, wasRevealed: was.revealed
      });
    }
    var nextCost = this.getAbvRerollCost();
    this._emit('bar_rerolled', {
      round: this.round, cost: cost, coinsBefore: coinsBefore, coins: this.coins,
      rerollsThisRound: this.abvRerollsThisRound, nextCost: nextCost,
      slots: changed, activeSlots: clone(active)
    });
    return {
      ok: true, cost: cost, coinsBefore: coinsBefore, coins: this.coins,
      rerollsThisRound: this.abvRerollsThisRound, nextCost: nextCost,
      changed: clone(changed), slots: clone(active), state: this.state
    };
  };

  // ─────────────────────────── Cards ───────────────────────────

  FoolsRouletteEngine.prototype._weightedCardType = function () {
    var total = 0, i, t;
    for (i = 0; i < CARD_ORDER.length; i++) total += CARD_WEIGHTS[CARD_ORDER[i]] || 1;
    var r = this._rng() * total;
    for (i = 0; i < CARD_ORDER.length; i++) {
      t = CARD_ORDER[i];
      r -= (CARD_WEIGHTS[t] || 1);
      if (r < 0) return t;
    }
    return 'peek';
  };

  FoolsRouletteEngine.prototype._drawCards = function (n, cause) {
    var drawn = [];
    for (var i = 0; i < n; i++) {
      var type = this._weightedCardType();
      var card = { id: 'card_' + (++this.cardSeq), type: type, copied: false };
      this.hand.push(card);
      drawn.push(clone(card));
    }
    if (drawn.length) this._emit('cards_drawn', { cards: clone(drawn), cause: cause || 'draw' });
    return drawn;
  };

  FoolsRouletteEngine.prototype.playerHasCardType = function (type) {
    return this.hand.some(function (c) { return c.type === type; });
  };

  FoolsRouletteEngine.prototype.cardCost = function () {
    return this.hasRule('trick_tax') ? TRICK_TAX_COST : 0;
  };

  FoolsRouletteEngine.prototype.getCardSellValue = function (cardOrType) {
    var type = (cardOrType && typeof cardOrType === 'object') ? cardOrType.type : cardOrType;
    var def = CARD_DEFS[type];
    return def ? (def.sell || 0) : 0;
  };

  // Sell one card from the hand during PLAYER_PICK for instant Coins.
  FoolsRouletteEngine.prototype.sellCard = function (cardId) {
    if (this.state !== 'PLAYER_PICK') return { ok: false, error: 'not_player_pick' };
    var idx = -1, i;
    for (i = 0; i < this.hand.length; i++) if (this.hand[i].id === cardId) { idx = i; break; }
    if (idx < 0) return { ok: false, error: 'card_not_in_hand' };
    var card = this.hand[idx];
    var value = this.getCardSellValue(card);
    if (!(value > 0)) return { ok: false, error: 'not_sellable', card: clone(card) };
    this.hand.splice(idx, 1);
    var coinsBefore = this.coins;
    this.coins += value;
    var res = {
      ok: true, card: clone(card), type: card.type, value: value,
      coinsBefore: coinsBefore, coinsAfter: this.coins, coins: this.coins, handCount: this.hand.length
    };
    this._emit('card_sold', {
      card: clone(card), type: card.type, value: value,
      coinsBefore: coinsBefore, coinsAfter: this.coins, handCount: this.hand.length
    });
    return res;
  };

  // targets: number | number[] (ignored for instant cards).
  FoolsRouletteEngine.prototype.playCard = function (cardId, targets) {
    if (this.state !== 'PLAYER_PICK') return { ok: false, error: 'not_player_pick' };
    var idx = -1, i;
    for (i = 0; i < this.hand.length; i++) if (this.hand[i].id === cardId) { idx = i; break; }
    if (idx < 0) return { ok: false, error: 'card_not_in_hand' };
    var card = this.hand[idx];
    var def = CARD_DEFS[card.type];
    if (!def) return { ok: false, error: 'unknown_card' };
    if (card.type === 'extra_cup_ai' && this.extraCupArmed) {
      return { ok: false, error: 'already_armed', card: clone(card) };
    }
    var tax = this.cardCost();
    if (tax > 0 && this.coins < tax) {
      return { ok: false, error: 'not_enough_coins', cost: tax, coins: this.coins, card: clone(card) };
    }
    var list = Array.isArray(targets) ? targets.slice() : (targets == null ? [] : [targets]);
    var ts = [];
    for (i = 0; i < list.length; i++) {
      var n = Math.floor(Number(list[i]));
      if (isFinite(n)) ts.push(n);
    }
    if (def.target > 0) {
      if (ts.length !== def.target) return { ok: false, error: 'invalid_target_count', need: def.target, card: clone(card) };
      for (i = 0; i < ts.length; i++) {
        if (!this._isPickable(ts[i])) return { ok: false, error: 'invalid_target', slot: ts[i], card: clone(card) };
        if (ts.indexOf(ts[i]) !== i) return { ok: false, error: 'duplicate_target', card: clone(card) };
      }
    } else {
      ts = [];
    }

    var coinsBefore = this.coins;
    if (tax > 0) this.coins -= tax;
    this.hand.splice(idx, 1);
    var res = { ok: true, card: clone(card), type: card.type, targets: ts.slice(), cost: tax, coinsBefore: coinsBefore, details: {} };
    var s, a, b, tmp, oldAbv, newGlass, newAbv;

    if (card.type === 'peek') {
      s = this._slotAt(ts[0]);
      s.revealed = true;
      res.details = { slot: s.slot, glass: s.glass, abv: this.getGlassEffectiveAbv(s), rawAbv: s.abv };
      this._emit('glass_revealed', { slot: s.slot, cause: 'peek', glass: s.glass, abv: this.getGlassEffectiveAbv(s) });
    } else if (card.type === 'invert') {
      s = this._slotAt(ts[0]);
      var was = { glass: s.glass, abv: s.abv };
      newGlass = s.glass === 'fire' ? 'peach' : 'fire';
      newAbv = newGlass === 'fire' ? this._pick(FIRE_VALUES) : this._pick(PEACH_VALUES);
      s.glass = newGlass; s.abv = newAbv; s.revealed = true; s.doubleStacks = 0; s.fromRule = 'invert';
      res.details = { slot: s.slot, fromGlass: was.glass, fromAbv: was.abv, glass: s.glass, abv: this.getGlassEffectiveAbv(s) };
      this._emit('glass_inverted', { slot: s.slot, cause: 'invert', fromGlass: was.glass, fromAbv: was.abv, glass: s.glass, abv: this.getGlassEffectiveAbv(s) });
    } else if (card.type === 'double_shot') {
      s = this._slotAt(ts[0]);
      s.doubleStacks = Math.min(4, (s.doubleStacks || 0) + 1);
      res.details = {
        slot: s.slot, glass: s.glass, doubleStacks: s.doubleStacks,
        mult: this._doubleMult(s), abv: this.getGlassEffectiveAbv(s), revealed: !!s.revealed
      };
      this._emit('glass_doubled', {
        slot: s.slot, cause: 'double_shot', mult: this._doubleMult(s),
        abv: this.getGlassEffectiveAbv(s), revealed: !!s.revealed
      });
    } else if (card.type === 'discard') {
      s = this._slotAt(ts[0]);
      s.revealed = true; s.discarded = true; s.consumed = true; s.pickedBy = 'discarded';
      res.details = {
        slot: s.slot, glass: s.glass, abv: this.getGlassEffectiveAbv(s), rawAbv: s.abv
      };
      this._emit('glass_discarded', {
        slot: s.slot, cause: 'discard', glass: s.glass, abv: this.getGlassEffectiveAbv(s)
      });
      res.barRefilled = this._refillBarIfEmpty();
    } else if (card.type === 'swap') {
      a = this._slotAt(ts[0]); b = this._slotAt(ts[1]);
      var keys = ['glass', 'abv', 'doubleStacks', 'fromRule', 'revealed'];
      for (i = 0; i < keys.length; i++) {
        tmp = a[keys[i]]; a[keys[i]] = b[keys[i]]; b[keys[i]] = tmp;
      }
      res.details = {
        a: a.slot, b: b.slot,
        aGlass: a.glass, aRevealed: !!a.revealed, aAbv: this.getGlassEffectiveAbv(a),
        bGlass: b.glass, bRevealed: !!b.revealed, bAbv: this.getGlassEffectiveAbv(b)
      };
      this._emit('glasses_swapped', {
        cause: 'swap', a: a.slot, b: b.slot,
        aGlass: a.glass, aRevealed: !!a.revealed, bGlass: b.glass, bRevealed: !!b.revealed
      });
    } else if (card.type === 'skip_turn') {
      this.skipNextSparxie = true;
      res.details = { skipNextSparxie: true };
      this._emit('sparxie_skip_armed', { cause: 'skip_turn' });
    } else if (card.type === 'antidote') {
      oldAbv = this.player.intox;
      this.player.intox = Math.max(0, oldAbv - ANTIDOTE_REDUCE);
      res.details = { before: oldAbv, after: this.player.intox, reduced: oldAbv - this.player.intox };
      this._emit('antidote_used', { before: oldAbv, after: this.player.intox, reduced: oldAbv - this.player.intox });
    } else if (card.type === 'fools_mask') {
      this.maskWard = true;
      res.details = { maskWard: true };
      this._emit('mask_armed', { cause: 'fools_mask' });
    } else if (card.type === 'extra_cup_ai') {
      this.extraCupArmed = true;
      var remaining = Math.max(0, this._activeSlots().length - 1);
      res.details = { extraCupArmed: true, extraDrinksEstimate: remaining };
      this._emit('extra_cup_armed', { cause: 'extra_cup_ai', extraDrinksEstimate: remaining });
    } else {
      this.hand.splice(idx, 0, card);
      if (tax > 0) this.coins += tax;
      return { ok: false, error: 'unknown_card' };
    }

    res.coinsAfter = this.coins;
    this._emit('card_played', {
      card: clone(card), type: card.type, targets: ts.slice(), cost: tax,
      coins: this.coins, details: clone(res.details)
    });
    return res;
  };

  // ─────────────────────────── AI pick ───────────────────────────

  // Public risk estimate: probability a still-hidden remaining glass is Fire.
  FoolsRouletteEngine.prototype.getAiLiveProbability = function (excludeSlot) {
    var hidden = 0, fire = 0;
    for (var i = 0; i < this.slots.length; i++) {
      var s = this.slots[i];
      if (!s || s.consumed || s.discarded) continue;
      if (excludeSlot != null && s.slot === Math.floor(Number(excludeSlot))) continue;
      if (s.revealed) continue;
      hidden++;
      if (s.glass === 'fire') fire++;
    }
    if (!hidden) return 0;
    return Math.round((fire / hidden) * 1000) / 1000;
  };

  // Sparxie minimizes expected intoxication: revealed glasses are known, hidden
  // glasses use the public hidden Fire/Peach ratio (biased by her tipsy risk).
  FoolsRouletteEngine.prototype._aiPickSlot = function (excludeSlot) {
    if (this.skipNextSparxie) {
      return { slot: null, skipped: true, reason: 'skip_turn', score: null, liveProb: this.getAiLiveProbability(excludeSlot) };
    }
    var cands = [], hidden = [], i, s;
    for (i = 0; i < this.slots.length; i++) {
      s = this.slots[i];
      if (!s || s.consumed || s.discarded) continue;
      if (s.slot === excludeSlot) continue;
      cands.push(s);
      if (!s.revealed) hidden.push(s);
    }
    var liveProb = this.getAiLiveProbability(excludeSlot);
    if (!cands.length) return { slot: null, skipped: true, reason: 'no_glass', score: null, liveProb: liveProb };

    // Tipsy Sparxie only reasons about what is publicly revealed; hidden
    // glasses all share a 55/45 Fire/Peach prior (with a widening noise band
    // as she gets drunker, so she is neither omniscient nor a pushover).
    var fireEst = 0, peachEst = 0;
    for (i = 0; i < this.slots.length; i++) {
      s = this.slots[i];
      if (!s || s.consumed || s.discarded) continue;
      if (s.glass === 'fire') fireEst += this.getGlassEffectiveAbv(s);
      else peachEst += this.getSparxieDeltaForSlot(s);
    }
    var totalSlots = Math.max(1, this.slots.length);
    var fireAvgAll = fireEst / totalSlots, peachAvgAll = peachEst / totalSlots;
    var hiddenEst = 0.55 * fireAvgAll + 0.45 * peachAvgAll + 1.2;
    var tipsyPct = this.sparxie.max > 0 ? (this.sparxie.intox / this.sparxie.max) : 0;
    var noise = 3.0 + Math.max(0, Math.min(1.5, tipsyPct)) * 4.0;
    // At high intoxication she sometimes just grabs a random remaining glass.
    var reckless = this._rng() < (tipsyPct > 0.5 ? 0.28 : 0.12);
    if (reckless) {
      var rs = cands[Math.floor(this._rng() * cands.length) % cands.length];
      this.lastAiPick = {
        slot: rs.slot, skipped: false, revealed: !!rs.revealed, est: null, reckless: true,
        score: null, liveProb: liveProb, tipsyPct: Math.round(tipsyPct * 1000) / 1000
      };
      return this.lastAiPick;
    }
    var best = null, second = null;
    for (i = 0; i < cands.length; i++) {
      s = cands[i];
      var est = s.revealed ? this.getSparxieDeltaForSlot(s) : hiddenEst;
      var score = est + (this._rng() - 0.5) * noise;
      var rec = { slot: s.slot, revealed: !!s.revealed, est: Math.round(est * 100) / 100, score: score };
      if (!best || rec.score < best.score) { second = best; best = rec; }
      else if (!second || rec.score < second.score) { second = rec; }
    }
    this.lastAiPick = {
      slot: best.slot, skipped: false, revealed: best.revealed, est: best.est,
      score: Math.round(best.score * 1000) / 1000, liveProb: liveProb, tipsyPct: Math.round(tipsyPct * 1000) / 1000
    };
    return this.lastAiPick;
  };

  // ─────────────────────────── Pick & Cheers resolution ───────────────────────────

  FoolsRouletteEngine.prototype.resolveCheers = function (playerSlot) {
    if (this.state !== 'PLAYER_PICK') return { ok: false, error: 'not_player_pick' };
    var pSlot = this._slotAt(playerSlot);
    if (!pSlot || pSlot.consumed || pSlot.discarded) return { ok: false, error: 'invalid_glass' };

    var playerKind = pSlot.glass;
    var playerDrinkAbv = this.getGlassEffectiveAbv(pSlot);
    var playerCoinsGain = this.getGlassCoins(pSlot);
    var playerWasRevealed = !!pSlot.revealed;
    var ai = this._aiPickSlot(pSlot.slot);
    this.lastAiPick = clone(ai);
    var sSlot = ai.slot != null ? this._slotAt(ai.slot) : null;
    var sparxieRevealed = sSlot ? !!sSlot.revealed : false;
    var usedSkipCard = !!this.skipNextSparxie;
    this.skipNextSparxie = false;
    var extraCupUsed = !!this.extraCupArmed;
    this.extraCupArmed = false;
    var extraSlots = [];
    var i, s;
    if (extraCupUsed) {
      for (i = 0; i < this.slots.length; i++) {
        s = this.slots[i];
        if (s && !s.consumed && !s.discarded && s.slot !== pSlot.slot && (!sSlot || s.slot !== sSlot.slot)) extraSlots.push(s);
      }
    }

    var coinsBefore = this.coins;
    var pBefore = this.player.intox;
    var sBefore = this.sparxie.intox;

    // 1. Player drinks.
    pSlot.revealed = true; pSlot.consumed = true; pSlot.pickedBy = 'player';
    this.player.intox = round2(pBefore + playerDrinkAbv);
    this.coins += playerCoinsGain;
    this.roundCoinsEarned += playerCoinsGain;
    this._emit('player_drink', {
      slot: pSlot.slot, glass: playerKind, abv: playerDrinkAbv, doubled: this._doubleMult(pSlot) > 1,
      before: pBefore, after: this.player.intox, coinsGain: playerCoinsGain, coins: this.coins
    });

    // 2. Sparxie drinks: her normal pick, then (if extra_cup_ai was played)
    // every remaining cup on the mat consecutively.
    var sparxieDrinks = [];
    var firstPick = null;
    var drinkOne = function (slot, extra) {
      if (!slot) return;
      var variant = slot.glass === 'peach' ? 'sip' : 'cheers';
      var rawAbv = round2(Number(slot.abv) * this._doubleMult(slot));
      var abvLabel = this.getGlassEffectiveAbv(slot);
      var delta = this.getSparxieDeltaForSlot(slot);
      var before = this.sparxie.intox;
      var after = Math.max(0, round2(before + delta));
      slot.revealed = true; slot.consumed = true; slot.pickedBy = 'sparxie';
      this.sparxie.intox = after;
      var rec = {
        slot: slot.slot, glass: slot.glass, baseAbv: slot.abv, abv: abvLabel, rawAbv: rawAbv,
        delta: delta, before: before, after: after, underDecree: delta < 0,
        variant: variant, extra: !!extra, forcedBy: extra ? 'extra_cup_ai' : '', index: sparxieDrinks.length
      };
      sparxieDrinks.push(rec);
      this._emit('sparxie_drink', {
        slot: rec.slot, glass: rec.glass, abv: rec.abv, delta: rec.delta,
        variant: rec.variant, before: rec.before, after: rec.after, underDecree: rec.underDecree,
        extra: rec.extra, forcedBy: rec.forcedBy, index: rec.index
      });
    }.bind(this);

    if (sSlot) {
      drinkOne(sSlot, false);
      firstPick = clone(sparxieDrinks[0]);
    } else {
      this._emit('sparxie_skipped', { reason: ai.reason || 'no_glass', skipCard: usedSkipCard });
    }
    if (extraCupUsed) {
      for (i = 0; i < extraSlots.length; i++) drinkOne(extraSlots[i], true);
      if (extraSlots.length) {
        var extraDelta = 0;
        for (i = 0; i < sparxieDrinks.length; i++) if (sparxieDrinks[i].extra) extraDelta += sparxieDrinks[i].delta;
        this._emit('extra_cup_drinks', {
          round: this.round, count: extraSlots.length,
          slots: extraSlots.map(function (x) { return x.slot; }),
          totalDelta: round2(extraDelta), sparxieAfter: this.sparxie.intox
        });
      }
    }
    var sDelta = 0;
    for (i = 0; i < sparxieDrinks.length; i++) sDelta += sparxieDrinks[i].delta;
    sDelta = round2(sDelta);
    var totalSparxieDrinks = sparxieDrinks.length;

    // 3. Femmes Blessing: player drank weaker than Sparxie → player Max - 3.
    var femmes = null;
    if (sparxieDrinks.length && this.hasRule('femmes_blessing') && playerDrinkAbv < sDelta) {
      var oldMax = this.player.max;
      this.player.max = Math.max(MIN_MAX_INTOX, oldMax - FEMME_BLESSING_PENALTY);
      femmes = {
        oldMax: oldMax, newMax: this.player.max, penalty: oldMax - this.player.max,
        playerAbv: playerDrinkAbv, sparxieAbv: sDelta
      };
      this._emit('femmes_blessing', clone(femmes));
    }

    // 4. Last Call: Sparxie at/above Max without Overkill resets to Max - 1.
    var lastCallReset = null;
    var sOver = this.sparxie.intox >= this.sparxie.max;
    var sOverkill = sOver && this.sparxie.intox >= (this.sparxie.max + OVERKILL_MARGIN);
    if (sOver && this.hasRule('last_call') && !sOverkill) {
      var resetTo = Math.max(0, this.sparxie.max - 1);
      lastCallReset = { before: this.sparxie.intox, after: resetTo, max: this.sparxie.max };
      this.sparxie.intox = resetTo;
      sOver = false; sOverkill = false;
      this._emit('last_call_reset', clone(lastCallReset));
    }

    // 5. Fools' Mask: absorb one knockout, reset to 0, continue.
    var maskSaved = null;
    if (this.player.intox >= this.player.max && this.maskWard) {
      maskSaved = { before: this.player.intox, after: 0, max: this.player.max };
      this.player.intox = 0;
      this.maskWard = false;
      this._emit('mask_saved', clone(maskSaved));
    }

    // 6. Round outcome. Simultaneous overflow larger loses; tie → player loses.
    var pOver = this.player.intox >= this.player.max;
    sOver = this.sparxie.intox >= this.sparxie.max;
    sOverkill = sOver && this.sparxie.intox >= (this.sparxie.max + OVERKILL_MARGIN);
    var pOverflow = pOver ? (this.player.intox - this.player.max) : -1;
    var sOverflow = sOver ? (this.sparxie.intox - this.sparxie.max) : -1;
    var loser = null;
    if (pOver && sOver) loser = (sOverflow > pOverflow) ? 'sparxie' : 'player';
    else if (pOver) loser = 'player';
    else if (sOver) loser = 'sparxie';

    var milestones = [];
    var overkill = false, overkillBonus = 0, roundResult = null, matchEnded = false;
    if (loser) {
      var winner = loser === 'sparxie' ? 'player' : 'sparxie';
      overkill = loser === 'sparxie' && sOverkill;
      if (overkill) {
        overkillBonus = this.roundCoinsEarned;
        this.coins += overkillBonus;
        this.roundCoinsEarned += overkillBonus;
        this.overkillCount++;
        this.lastOverkill = {
          round: this.round, sparxieIntox: this.sparxie.intox, sparxieMax: this.sparxie.max,
          bonus: overkillBonus, coinsAfter: this.coins, at: Date.now()
        };
        this._emit('overkill_bonus', {
          bonus: overkillBonus, coinsBefore: coinsBefore, coinsAfter: this.coins,
          sparxieIntox: this.sparxie.intox, sparxieMax: this.sparxie.max,
          overkillBy: this.sparxie.intox - this.sparxie.max
        });
      }
      this.roundWins[winner]++;
      this.roundsPlayed++;
      if (loser === 'player') this.playerLosses = (this.playerLosses || 0) + 1;
      roundResult = {
        round: this.round, loser: loser, winner: winner, overkill: overkill, overkillBonus: overkillBonus,
        playerIntox: this.player.intox, playerMax: this.player.max,
        sparxieIntox: this.sparxie.intox, sparxieMax: this.sparxie.max,
        coinsEarned: this.roundCoinsEarned, roundWins: { player: this.roundWins.player, sparxie: this.roundWins.sparxie }
      };
      this.lastRoundResult = clone(roundResult);
      this.roundHistory.push(clone(roundResult));
      this._emit('round_end', clone(roundResult));
      matchEnded = this.roundWins.player >= ROUND_WIN_TARGET || this.roundWins.sparxie >= ROUND_WIN_TARGET;
      if (matchEnded) this.winner = winner;
      this._pending = {
        type: 'round_end', roundResult: roundResult, matchEnded: matchEnded, winner: winner,
        sparxieLost: loser === 'sparxie', overkill: overkill
      };
    } else {
      // Garment stakes Trigger B: tipsy milestones (50% / 75% Max), once per round.
      for (var mi = 0; mi < GARMENT_MILESTONES.length; mi++) {
        var pct = GARMENT_MILESTONES[mi];
        if (!this.tipsyMilestones[pct] && this.sparxie.intox >= this.sparxie.max * (pct / 100)) {
          this.tipsyMilestones[pct] = true;
          milestones.push(pct);
          this._emit('sparxie_milestone', {
            percent: pct, round: this.round, spi: this.sparxie.intox, max: this.sparxie.max
          });
        }
      }
      if (!this.milestone50Done && this.sparxie.intox >= this.sparxie.max * 0.5) {
        this.milestone50Done = true;
        this._pending = { type: 'rule_change', reason: 'tipsy_50' };
      } else {
        this._pending = { type: 'continue' };
      }
    }

    var resolution = {
      seq: ++this.turnSeq,
      round: this.round,
      playerPick: {
        slot: pSlot.slot, glass: playerKind, baseAbv: pSlot.abv, abv: playerDrinkAbv,
        mult: this._doubleMult(pSlot), coins: playerCoinsGain, revealedBefore: playerWasRevealed
      },
      aiPick: firstPick,
      aiPicks: clone(sparxieDrinks),
      sparxieDrinkCount: totalSparxieDrinks,
      aiSkipped: !sSlot, aiSkipReason: ai.reason || (sSlot ? '' : 'no_glass'), usedSkipCard: usedSkipCard,
      extraCupUsed: extraCupUsed, extraCupCount: extraSlots.length,
      player: { before: pBefore, delta: playerDrinkAbv, after: this.player.intox, max: this.player.max },
      sparxie: { before: sBefore, delta: sDelta, after: this.sparxie.intox, max: this.sparxie.max },
      coins: { before: coinsBefore, gained: playerCoinsGain, overkillBonus: overkillBonus, after: this.coins },
      roundCoinsEarned: this.roundCoinsEarned,
      femmesBlessing: femmes, lastCallReset: lastCallReset, maskSaved: maskSaved,
      overkill: overkill, overkillBonus: overkillBonus,
      roundEnded: !!loser, sparxieLost: loser === 'sparxie', playerLost: loser === 'player',
      roundResult: roundResult ? clone(roundResult) : null, matchEnded: matchEnded,
      milestone50: !!this._pending && this._pending.type === 'rule_change',
      sparxieMilestones: milestones.slice(),
      barEmpty: this._activeSlots().length === 0,
      playerAllIn: playerDrinkAbv, sparxieVariant: firstPick ? firstPick.variant : ''
    };
    this.lastResolution = resolution;
    this.state = 'RESOLVE_CHEERS';
    return { ok: true, resolution: clone(resolution), state: this.state };
  };

  // ─────────────────────────── Garment stakes (takenGarments / trade-back) ───────────────────────────

  FoolsRouletteEngine.prototype.recordGarmentTaken = function (entry) {
    if (!entry || !entry.piece) return { ok: false, error: 'invalid_garment' };
    var rec = {
      id: 'tg' + (++this.garmentSeq),
      piece: String(entry.piece),
      family: String(entry.family || 'accessory'),
      label: String(entry.label || entry.piece),
      familyLabel: entry.familyLabel ? String(entry.familyLabel) : '',
      by: entry.by === 'sparxie' ? 'sparxie' : (entry.by === 'trade' ? 'trade' : 'player'),
      cause: String(entry.cause || ''),
      round: this.round,
      at: Date.now()
    };
    this.takenGarments.push(rec);
    this._emit('garment_taken', clone(rec));
    return { ok: true, garment: clone(rec), count: this.takenGarments.length };
  };

  FoolsRouletteEngine.prototype.getTradeBackIntoxReduce = function () {
    var m = Number(this.player && this.player.max) || 0;
    return Math.max(TRADE_BACK_INTOX_MIN, Math.min(TRADE_BACK_INTOX_MAX, Math.round(m * TRADE_BACK_INTOX_PERCENT)));
  };

  // Trade-Back Offer eligibility: after a drinking turn, when at least one
  // garment was taken AND (player Intoxication >= 45% Max OR any Active Rule).
  FoolsRouletteEngine.prototype.getTradeBackOffer = function () {
    var reduce = this.getTradeBackIntoxReduce();
    var activeDefs = [];
    for (var i = 0; i < this.activeRules.length; i++) {
      if (RULE_DEFS[this.activeRules[i]]) activeDefs.push(clone(RULE_DEFS[this.activeRules[i]]));
    }
    var playerPct = this.player.max > 0 ? (this.player.intox / this.player.max) : 0;
    var hasGarments = this.takenGarments.length > 0;
    var intoxHigh = playerPct >= TRADE_BACK_INTOX_TRIGGER;
    var hasRules = this.activeRules.length > 0;
    var offer = {
      eligible: this.state === 'PLAYER_PICK' && hasGarments && (intoxHigh || hasRules),
      state: this.state,
      takenCount: this.takenGarments.length,
      taken: clone(this.takenGarments),
      playerIntox: this.player.intox, playerMax: this.player.max, playerPercent: Math.round(playerPct * 100),
      intoxThresholdPercent: Math.round(TRADE_BACK_INTOX_TRIGGER * 100),
      reduceAmount: reduce,
      playerAfterReduce: round2(Math.max(0, this.player.intox - Math.min(reduce, this.player.intox))),
      rules: activeDefs,
      hasGarments: hasGarments, intoxHigh: intoxHigh, hasRules: hasRules,
      canReduceIntox: this.player.intox > 0,
      canRemoveRule: activeDefs.length > 0,
      reason: !hasGarments ? 'no_garments' : (!intoxHigh && !hasRules ? 'not_triggered' : 'ok')
    };
    return offer;
  };

  // payload: { accept:false } to decline, or
  // { accept:true, garmentIndex, choice:'intox' } or
  // { accept:true, garmentIndex, choice:'rule', ruleId }.
  FoolsRouletteEngine.prototype.resolveTradeBack = function (payload) {
    if (this.state !== 'PLAYER_PICK') return { ok: false, error: 'not_player_pick' };
    var offer = this.getTradeBackOffer();
    if (!offer.eligible) return { ok: false, error: 'not_eligible', reason: offer.reason };
    payload = payload || {};
    if (payload.accept === false || payload.accept === 'decline' || payload.choice === 'decline') {
      this.lastTradeBack = { accepted: false, round: this.round, at: Date.now() };
      var declined = {
        ok: true, accepted: false, declined: true, takenCount: this.takenGarments.length,
        coins: this.coins, state: this.state, lastTradeBack: clone(this.lastTradeBack)
      };
      this._emit('trade_back_resolved', { accepted: false, round: this.round, takenCount: this.takenGarments.length });
      return declined;
    }
    var gi = Math.floor(Number(payload.garmentIndex != null ? payload.garmentIndex : payload.index));
    if (!(gi >= 0 && gi < this.takenGarments.length)) return { ok: false, error: 'invalid_garment', takenCount: this.takenGarments.length };
    var choice = String(payload.choice || '').toLowerCase();
    var garment = this.takenGarments[gi];
    if (choice === 'intox' || choice === 'reduce_intox') {
      if (this.player.intox <= 0) return { ok: false, error: 'no_intox_to_reduce' };
      var before = this.player.intox;
      var amount = Math.min(before, this.getTradeBackIntoxReduce());
      this.takenGarments.splice(gi, 1);
      this.player.intox = round2(before - amount);
      var resI = {
        ok: true, accepted: true, choice: 'intox', garment: clone(garment),
        reduced: amount, playerBefore: before, playerAfter: this.player.intox,
        playerMax: this.player.max, coins: this.coins, takenCount: this.takenGarments.length,
        state: this.state
      };
      this.lastTradeBack = {
        accepted: true, choice: 'intox', garment: clone(garment), reduced: amount,
        playerBefore: before, playerAfter: this.player.intox, round: this.round, at: Date.now()
      };
      this._emit('trade_back_resolved', {
        accepted: true, choice: 'intox', garment: clone(garment), reduced: amount,
        playerBefore: before, playerAfter: this.player.intox, takenCount: this.takenGarments.length
      });
      return resI;
    }
    if (choice === 'rule' || choice === 'remove_rule') {
      var rid = String(payload.ruleId || '');
      var ri = this.activeRules.indexOf(rid);
      if (ri < 0) return { ok: false, error: 'invalid_rule', ruleId: rid };
      this.takenGarments.splice(gi, 1);
      this.activeRules.splice(ri, 1);
      var removedDef = RULE_DEFS[rid] ? clone(RULE_DEFS[rid]) : { id: rid, name: rid };
      var resR = {
        ok: true, accepted: true, choice: 'rule', garment: clone(garment),
        removedRule: removedDef, activeRules: this.activeRules.slice(),
        coins: this.coins, takenCount: this.takenGarments.length, state: this.state
      };
      this.lastTradeBack = {
        accepted: true, choice: 'rule', garment: clone(garment), removedRule: removedDef,
        round: this.round, at: Date.now()
      };
      this._emit('rule_removed', { id: rid, name: removedDef.name, cause: 'trade_back', remaining: this.activeRules.slice() });
      this._emit('trade_back_resolved', {
        accepted: true, choice: 'rule', garment: clone(garment), removedRule: removedDef,
        takenCount: this.takenGarments.length
      });
      return resR;
    }
    return { ok: false, error: 'invalid_choice', choice: choice };
  };

  // ─────────────────────────── Rule Change phase ───────────────────────────

  FoolsRouletteEngine.prototype._rerollCost = function () {
    return REROLL_BASE_COST + REROLL_STEP * this.rerollsUsed;
  };

  FoolsRouletteEngine.prototype._createRuleOffer = function (reason, count, excludeIds) {
    excludeIds = Array.isArray(excludeIds) ? excludeIds : [];
    var self = this;
    var pool = RULE_ORDER.filter(function (id) {
      return self.activeRules.indexOf(id) === -1 && excludeIds.indexOf(id) === -1;
    });
    if (pool.length < count) {
      // Not enough untouched rules: old offer cards may reappear to fill slots.
      for (var e = 0; e < excludeIds.length && pool.length < count; e++) {
        if (this.activeRules.indexOf(excludeIds[e]) === -1 && pool.indexOf(excludeIds[e]) === -1) pool.push(excludeIds[e]);
      }
    }
    this._shuffle(pool);
    var picks = pool.slice(0, Math.min(count, pool.length));
    if (!picks.length) return null;
    var cost = this._rerollCost();
    var offeredIds = picks.slice();
    var rerollable = RULE_ORDER.some(function (id) {
      return self.activeRules.indexOf(id) === -1 && offeredIds.indexOf(id) === -1;
    });
    return {
      reason: reason, count: picks.length,
      offered: picks.map(function (id) { return clone(RULE_DEFS[id]); }),
      offeredIds: offeredIds,
      rerollCost: cost, rerollsUsed: this.rerollsUsed,
      canReroll: rerollable && this.coins >= cost,
      rerollable: rerollable,
      coins: this.coins, at: Date.now()
    };
  };

  FoolsRouletteEngine.prototype.resolveRuleChange = function (action) {
    if (this.state !== 'RULE_CHANGE' || !this.pendingRuleChange) {
      return { ok: false, error: 'not_in_rule_change' };
    }
    var act = String(action || '').toLowerCase();
    var pending = this.pendingRuleChange;

    if (act === 'reroll' || act === 'change') {
      var cost = pending.rerollCost;
      if (!pending.rerollable) return { ok: false, error: 'no_more_rules', cost: cost, coins: this.coins };
      if (this.coins < cost) return { ok: false, error: 'not_enough_coins', cost: cost, coins: this.coins };
      var oldIds = pending.offeredIds.slice();
      var offer = this._createRuleOffer(pending.reason, pending.count, oldIds);
      if (!offer) return { ok: false, error: 'no_more_rules', cost: cost, coins: this.coins };
      this.coins -= cost;
      this.rerollsUsed++;
      offer.rerollCost = this._rerollCost();
      offer.rerollsUsed = this.rerollsUsed;
      offer.canReroll = offer.rerollable && this.coins >= offer.rerollCost;
      offer.coins = this.coins;
      this.pendingRuleChange = offer;
      this._emit('rule_rerolled', {
        cost: cost, coins: this.coins, oldOffered: oldIds, offered: offer.offeredIds.slice(),
        rerollsUsed: this.rerollsUsed, nextCost: offer.rerollCost, reason: offer.reason
      });
      return {
        ok: true, action: 'reroll', cost: cost, coins: this.coins,
        rerollsUsed: this.rerollsUsed, pendingRuleChange: clone(offer), state: this.state
      };
    }

    if (act === 'accept') {
      var self = this;
      var accepted = pending.offered.map(function (r) { return clone(r); });
      accepted.forEach(function (r) {
        if (self.activeRules.indexOf(r.id) === -1) self.activeRules.push(r.id);
        self._emit('rule_activated', { id: r.id, name: r.name, reason: pending.reason });
      });
      var isBetween = this._pendingRound != null;
      var addedSlot = null;
      this.pendingRuleChange = null;
      if (isBetween) {
        var nextIndex = this._pendingRound;
        this._pendingRound = null;
        var info = this._beginRound(nextIndex, 'rule_accept');
        return {
          ok: true, action: 'accept', accepted: accepted, next: 'ROUND_LOAD',
          roundInfo: info, hellspirytusSlot: null, state: this.state, reason: pending.reason
        };
      }
      // Milestone accept: stay in the current round / bar.
      if (accepted.some(function (r) { return r.id === 'hellspirytus'; })) addedSlot = this._applyHellspirytusGlass();
      this._refillBarToFull();
      this.state = 'PLAYER_PICK';
      return {
        ok: true, action: 'accept', accepted: accepted, next: 'PLAYER_PICK',
        hellspirytusSlot: addedSlot, state: this.state, reason: pending.reason
      };
    }

    return { ok: false, error: 'invalid_action' };
  };

  // ─────────────────────────── Round / match lifecycle ───────────────────────────

  FoolsRouletteEngine.prototype._beginRound = function (index, cause) {
    var idx = clampInt(index, 0, ROUNDS.length - 1);
    this.roundIndex = idx;
    this.round = idx + 1;
    var cfg = ROUNDS[idx];
    this.player = { intox: 0, max: cfg.playerMax };
    this.sparxie = { intox: 0, max: cfg.sparxieMax };
    this.milestone50Done = false;
    this.tipsyMilestones = { 50: false, 75: false };
    this.roundCoinsEarned = 0;
    this.skipNextSparxie = false;
    this.extraCupArmed = false;
    this.abvRerollsThisRound = 0;
    this.roundRefill = 0;
    this.lastRoundResult = null;
    this.lastAiPick = null;
    this.pendingRuleChange = null;
    this._pendingRound = null;
    this._pending = null;
    this._buildSlots();
    var drawn = this._drawCards(CARDS_PER_ROUND, 'round_start');
    this.state = 'ROUND_LOAD';
    var fireCount = 0, hellCount = 0;
    for (var i = 0; i < this.slots.length; i++) {
      if (this.slots[i].glass === 'fire') fireCount++;
      if (this.slots[i].fromRule === 'hellspirytus') hellCount++;
    }
    var info = {
      round: this.round, totalRounds: ROUNDS.length, cause: cause || 'start',
      playerMax: this.player.max, sparxieMax: this.sparxie.max,
      cardsDrawn: clone(drawn), handSize: this.hand.length,
      glassCount: this.slots.length, fireCount: fireCount, peachCount: this.slots.length - fireCount,
      hellspirytusCount: hellCount, activeRules: this.activeRules.slice(),
      roundWins: { player: this.roundWins.player, sparxie: this.roundWins.sparxie }
    };
    this.lastRoundInfo = clone(info);
    this._emit('round_start', clone(info));
    return clone(info);
  };

  FoolsRouletteEngine.prototype.startMatch = function () {
    this.reset();
    var info = this._beginRound(0, 'start');
    this._emit('match_start', { round: 1 });
    return { ok: true, state: this.state, roundInfo: info };
  };

  FoolsRouletteEngine.prototype.completeRoundLoad = function () {
    if (this.state !== 'ROUND_LOAD') return { ok: false, error: 'not_round_load' };
    this.state = 'PLAYER_PICK';
    this._emit('round_ready', { round: this.round });
    return { ok: true, state: this.state, round: this.round, roundInfo: clone(this.lastRoundInfo) };
  };

  // Preview-then-shuffle: re-deal the exact same glasses currently on the mat
  // into fresh, still-hidden slots (same multiset of glass/ABV/rule glasses),
  // returned with visual moves { from: oldSlot, to: newSlot } so the props can
  // animate the glasses swapping places after the preview reveal.
  FoolsRouletteEngine.prototype.reshuffleSlots = function (reason) {
    if (this.state !== 'ROUND_LOAD') return { ok: false, error: 'not_round_load' };
    var n = this.slots.length;
    if (!n) return { ok: false, error: 'no_slots' };
    var old = [], i;
    for (i = 0; i < n; i++) {
      var s = this.slots[i];
      old.push({
        uid: s.uid, glass: s.glass, abv: s.abv, fromRule: s.fromRule || '',
        sig: s.glass + ':' + s.abv + ':' + (s.fromRule || '')
      });
    }
    // Search for a permutation that visibly changes as many slots as possible
    // versus the preview layout, while still moving the actual glasses.
    var bestOrder = null, bestScore = -1, bestMoved = -1;
    for (var attempt = 0; attempt < 240; attempt++) {
      var order = [];
      for (i = 0; i < n; i++) order.push(i);
      this._shuffle(order);
      var score = 0, moved = 0;
      for (i = 0; i < n; i++) {
        if (old[order[i]].sig !== old[i].sig) score++;
        if (order[i] !== i) moved++;
      }
      if (score > bestScore || (score === bestScore && moved > bestMoved)) {
        bestScore = score; bestMoved = moved; bestOrder = order;
        if (score >= n - 1 && moved >= n - 1) break;
      }
    }
    var next = [], moves = [];
    for (i = 0; i < n; i++) {
      var src = old[bestOrder[i]];
      var ns = {
        slot: i, uid: 'g' + (++this.glassSeq),
        glass: src.glass, abv: src.abv, fromRule: src.fromRule,
        revealed: false, consumed: false, discarded: false, pickedBy: null,
        doubleStacks: 0
      };
      next.push(ns);
      moves.push({
        from: bestOrder[i], to: i, oldUid: src.uid, newUid: ns.uid,
        glass: src.glass, abv: src.abv, fromRule: src.fromRule
      });
    }
    this.slots = next;
    this.barShuffles = (this.barShuffles || 0) + 1;
    this._emit('bar_shuffled', {
      round: this.round, reason: reason || 'preview',
      changed: bestScore, moved: bestMoved, moves: clone(moves), slots: clone(next)
    });
    return {
      ok: true, round: this.round, reason: reason || 'preview',
      changed: bestScore, moved: bestMoved, moves: clone(moves), slots: clone(next)
    };
  };

  // ─────────────────────────── v3.1: Sữa Hanabi (Hanabi's Milk) ───────────────────────────

  // True right after the player loses their FIRST round of the match (and the
  // offer has not been made yet). Evaluated while RESOLVE_CHEERS still holds the
  // counted round loss in _pending.
  FoolsRouletteEngine.prototype.shouldOfferHanabiMilk = function () {
    if (this.hanabiMilkOffered) return false;
    if (this.playerLosses !== 1) return false;
    if (this.state !== 'RESOLVE_CHEERS' || !this._pending || this._pending.type !== 'round_end') return false;
    if (this._pending.matchEnded) return false;
    return !!(this._pending.roundResult && this._pending.roundResult.loser === 'player');
  };

  // Mark the one-time offer as made (called before the prompt is shown so it
  // can never be offered twice, even if the prompt is cancelled).
  FoolsRouletteEngine.prototype.markHanabiMilkOffered = function () {
    if (this.hanabiMilkOffered) return { ok: true, alreadyOffered: true, playerLosses: this.playerLosses };
    this.hanabiMilkOffered = true;
    this.hanabiMilkOfferedCount = (this.hanabiMilkOfferedCount || 0) + 1;
    this._emit('hanabi_milk_offered', { round: this.round, playerLosses: this.playerLosses });
    return { ok: true, alreadyOffered: false, playerLosses: this.playerLosses, hanabiMilkOffered: true };
  };

  // Accept "Sữa Hanabi": decrement playerLosses by 1, undo the counted round
  // loss and reset the player's intoxication so the SAME round continues.
  FoolsRouletteEngine.prototype.acceptHanabiMilk = function () {
    if (!this._pending || this._pending.type !== 'round_end' || !this._pending.roundResult ||
        this._pending.roundResult.loser !== 'player' || this._pending.matchEnded) {
      return { ok: false, error: 'no_offer' };
    }
    var before = this.playerLosses;
    this.playerLosses = Math.max(0, this.playerLosses - 1);
    var rr = this._pending.roundResult;
    if (this.roundWins.sparxie > 0) this.roundWins.sparxie = Math.max(0, this.roundWins.sparxie - 1);
    if (this.roundsPlayed > 0) this.roundsPlayed = Math.max(0, this.roundsPlayed - 1);
    if (this.roundHistory.length) {
      var last = this.roundHistory[this.roundHistory.length - 1];
      if (last && last.round === rr.round && last.loser === 'player') this.roundHistory.pop();
    }
    this.lastRoundResult = this.roundHistory.length ? clone(this.roundHistory[this.roundHistory.length - 1]) : null;
    var playerIntoxBefore = this.player.intox;
    this.player.intox = 0;
    if (this.lastResolution) {
      this.lastResolution.roundEnded = false;
      this.lastResolution.playerLost = false;
      this.lastResolution.roundResult = null;
      this.lastResolution.matchEnded = false;
      this.lastResolution.hanabiMilkUndone = true;
      if (this.lastResolution.player) { this.lastResolution.player.intox = this.player.intox; this.lastResolution.player.after = this.player.intox; }
    }
    this._pending = { type: 'continue' };
    this.hanabiMilkOffered = true;
    this.lastHanabiMilk = {
      accepted: true, round: this.round, playerLossesBefore: before, playerLosses: this.playerLosses,
      playerIntoxBefore: playerIntoxBefore, playerIntox: this.player.intox,
      roundWins: { player: this.roundWins.player, sparxie: this.roundWins.sparxie }, roundsPlayed: this.roundsPlayed,
      at: Date.now()
    };
    this._emit('hanabi_milk_accepted', clone(this.lastHanabiMilk));
    return {
      ok: true, accepted: true, round: this.round,
      playerLossesBefore: before, playerLosses: this.playerLosses,
      playerIntoxBefore: playerIntoxBefore, playerIntox: this.player.intox,
      roundWins: { player: this.roundWins.player, sparxie: this.roundWins.sparxie },
      roundsPlayed: this.roundsPlayed
    };
  };

  // Decline: keep playerLosses unchanged; the counted loss stays and
  // completeCheers() proceeds normally to the between-rounds flow.
  FoolsRouletteEngine.prototype.declineHanabiMilk = function () {
    if (!this._pending || this._pending.type !== 'round_end') return { ok: false, error: 'no_offer' };
    if (!this.hanabiMilkOffered) {
      this.hanabiMilkOffered = true;
      this.hanabiMilkOfferedCount = (this.hanabiMilkOfferedCount || 0) + 1;
    }
    this.lastHanabiMilk = {
      accepted: false, declined: true, round: this.round, playerLosses: this.playerLosses, at: Date.now()
    };
    this._emit('hanabi_milk_declined', clone(this.lastHanabiMilk));
    return { ok: true, declined: true, playerLosses: this.playerLosses };
  };

  // Called by the UI after the cheers / overdrunk VMD presentation completes.
  FoolsRouletteEngine.prototype.completeCheers = function () {
    if (this.state !== 'RESOLVE_CHEERS' || !this._pending) return { ok: false, error: 'not_resolving' };
    var pend = this._pending;
    this._pending = null;

    if (pend.type === 'round_end') {
      if (pend.matchEnded) {
        this.state = 'MATCH_END';
        this.winner = pend.winner;
        this._emit('match_end', { winner: this.winner, roundResult: clone(pend.roundResult) });
        return { ok: true, next: 'MATCH_END', winner: this.winner, roundResult: clone(pend.roundResult), state: this.state };
      }
      var nextIndex = this.roundIndex + 1;
      var offer = this._createRuleOffer('between_rounds', 2, []);
      if (offer) {
        this.pendingRuleChange = offer;
        this._pendingRound = nextIndex;
        this.state = 'RULE_CHANGE';
        this._emit('rule_change_enter', { reason: 'between_rounds', offer: clone(offer) });
        return { ok: true, next: 'RULE_CHANGE', reason: 'between_rounds', offer: clone(offer), state: this.state };
      }
      // Every rule already active → go straight to the next round.
      var info = this._beginRound(nextIndex, 'between_rounds');
      return { ok: true, next: 'ROUND_LOAD', roundInfo: info, state: this.state };
    }

    if (pend.type === 'rule_change') {
      var offer2 = this._createRuleOffer('tipsy_50', 1, []);
      if (offer2) {
        this.pendingRuleChange = offer2;
        this._pendingRound = null;
        this.state = 'RULE_CHANGE';
        this._emit('rule_change_enter', { reason: 'tipsy_50', offer: clone(offer2) });
        return { ok: true, next: 'RULE_CHANGE', reason: 'tipsy_50', offer: clone(offer2), state: this.state };
      }
      this._refillBarToFull();
      this.state = 'PLAYER_PICK';
      return { ok: true, next: 'PLAYER_PICK', reason: 'tipsy_50_no_offer', barRefilled: true, state: this.state };
    }

    var refilled = this._refillBarToFull();
    this.state = 'PLAYER_PICK';
    return { ok: true, next: 'PLAYER_PICK', barRefilled: refilled, state: this.state };
  };

  // ─────────────────────────── Reward picker (player match win) ───────────────────────────

  FoolsRouletteEngine.prototype.resolveReward = function (payload) {
    if (this.state !== 'MATCH_END' || this.winner !== 'player') return { ok: false, error: 'no_reward_pending' };
    payload = payload || {};
    this.rewardResolved = {
      skipped: !!payload.skipped,
      picked: payload.picked ? clone(payload.picked) : null,
      at: Date.now()
    };
    this._emit('reward_resolved', clone(this.rewardResolved));
    return { ok: true, rewardResolved: clone(this.rewardResolved) };
  };

  // ─────────────────────────── Snapshot / QA ───────────────────────────

  FoolsRouletteEngine.prototype.getTipsyPercent = function () {
    if (!this.sparxie || !this.sparxie.max) return 0;
    return Math.max(0, Math.min(100, Math.round((this.sparxie.intox / this.sparxie.max) * 100)));
  };

  FoolsRouletteEngine.prototype.getSnapshot = function () {
    var activeDefs = [];
    for (var i = 0; i < this.activeRules.length; i++) {
      if (RULE_DEFS[this.activeRules[i]]) activeDefs.push(clone(RULE_DEFS[this.activeRules[i]]));
    }
    var cfg = ROUNDS[this.roundIndex] || ROUNDS[0];
    var activeSlots = this._activeSlots();
    var self = this;
    var slotsSnap = this.slots.map(function (s) {
      var o = clone(s);
      o.effectiveAbv = self.getGlassEffectiveAbv(s);
      o.coins = self.getGlassCoins(s);
      o.mult = self._doubleMult(s);
      return o;
    });
    var hand = this.hand.map(function (c) {
      var def = CARD_DEFS[c.type];
      return {
        id: c.id, type: c.type, copied: !!c.copied,
        name: def ? def.name : c.type,
        icon: def ? def.icon : '🃏',
        target: def ? def.target : 0,
        desc: def ? def.desc : '',
        sell: def ? (def.sell || 0) : 0,
        rarity: def ? (def.rarity || 'standard') : 'standard'
      };
    });
    var tradeBack = this.getTradeBackOffer();
    return {
      state: this.state, round: this.round, roundIndex: this.roundIndex, totalRounds: ROUNDS.length,
      roundConfig: { playerMax: cfg.playerMax, sparxieMax: cfg.sparxieMax },
      player: { intox: this.player.intox, max: this.player.max },
      sparxie: { intox: this.sparxie.intox, max: this.sparxie.max },
      playerIntox: this.player.intox, playerMax: this.player.max,
      playerPercent: this.player.max > 0 ? Math.round((this.player.intox / this.player.max) * 100) : 0,
      sparxieIntox: this.sparxie.intox, sparxieMax: this.sparxie.max,
      sparxiePercent: this.getTipsyPercent(),
      roundWins: { player: this.roundWins.player, sparxie: this.roundWins.sparxie },
      roundsPlayed: this.roundsPlayed, roundWinTarget: ROUND_WIN_TARGET,
      matchWon: this.roundWins.player >= ROUND_WIN_TARGET || this.roundWins.sparxie >= ROUND_WIN_TARGET,
      coins: this.coins, roundCoinsEarned: this.roundCoinsEarned,
      hand: hand, handCount: hand.length, maxHand: MAX_HAND, handUnlimited: true,
      cardCost: this.cardCost(), trickTaxActive: this.hasRule('trick_tax'),
      activeRules: this.activeRules.slice(), activeRuleDefs: activeDefs,
      ruleDefs: clone(RULE_DEFS), ruleOrder: RULE_ORDER.slice(),
      cardDefs: clone(CARD_DEFS), cardOrder: CARD_ORDER.slice(),
      pendingRuleChange: this.pendingRuleChange ? clone(this.pendingRuleChange) : null,
      rerollsUsed: this.rerollsUsed, rerollBaseCost: REROLL_BASE_COST, rerollStep: REROLL_STEP,
      abvRerollCost: this.getAbvRerollCost(), abvRerollBaseCost: ABV_REROLL_BASE_COST, abvRerollStep: ABV_REROLL_STEP,
      abvRerollsThisRound: this.abvRerollsThisRound, abvRerollsUsed: this.abvRerollsUsed,
      skipNextSparxie: this.skipNextSparxie, maskWard: this.maskWard, extraCupArmed: this.extraCupArmed,
      activeSlotCount: activeSlots.length, cupCountPerRound: SLOT_COUNT,
      slots: slotsSnap,
      // Truthful QA / AI counts (never shown on unrevealed labels).
      hiddenFire: activeSlots.filter(function (s) { return !s.revealed && s.glass === 'fire'; }).length,
      hiddenPeach: activeSlots.filter(function (s) { return !s.revealed && s.glass === 'peach'; }).length,
      aiLiveProbability: this.getAiLiveProbability(null),
      lastAiPick: this.lastAiPick ? clone(this.lastAiPick) : null,
      lastResolution: this.lastResolution ? clone(this.lastResolution) : null,
      lastRoundResult: this.lastRoundResult ? clone(this.lastRoundResult) : null,
      roundHistory: clone(this.roundHistory),
      lastRoundInfo: this.lastRoundInfo ? clone(this.lastRoundInfo) : null,
      winner: this.winner, rewardResolved: this.rewardResolved,
      overkillCount: this.overkillCount, lastOverkill: this.lastOverkill ? clone(this.lastOverkill) : null,
      milestone50Done: this.milestone50Done, tipsyMilestones: clone(this.tipsyMilestones),
      garmentMilestones: GARMENT_MILESTONES.slice(),
      takenGarments: clone(this.takenGarments), takenGarmentCount: this.takenGarments.length,
      tradeBack: tradeBack, tradeBackOffers: this.tradeBackOffers,
      lastTradeBack: this.lastTradeBack ? clone(this.lastTradeBack) : null,
      playerLosses: this.playerLosses || 0,
      hanabiMilkOffered: !!this.hanabiMilkOffered,
      hanabiMilkOfferedCount: this.hanabiMilkOfferedCount || 0,
      hanabiMilkEligible: this.shouldOfferHanabiMilk(),
      lastHanabiMilk: this.lastHanabiMilk ? clone(this.lastHanabiMilk) : null,
      barRefills: this.barRefills, barShuffles: this.barShuffles,
      constants: {
        rounds: clone(ROUNDS), slotCount: SLOT_COUNT, cupCountPerRound: SLOT_COUNT,
        cardsPerRound: CARDS_PER_ROUND, maxHand: MAX_HAND, handUnlimited: true,
        coinsPerAbv: COINS_PER_ABV, peachCoinBonus: PEACH_COIN_BONUS,
        tripleMult: TRIPLE_MULT, demonDecreeReduce: DEMON_DECREE_REDUCE,
        femmeBlessingPenalty: FEMME_BLESSING_PENALTY, hellspirytusAbv: HELLSPIRYTUS_ABV,
        trickTaxCost: TRICK_TAX_COST, rerollBaseCost: REROLL_BASE_COST, rerollStep: REROLL_STEP,
        abvRerollBaseCost: ABV_REROLL_BASE_COST, abvRerollStep: ABV_REROLL_STEP,
        overkillMargin: OVERKILL_MARGIN, antidoteReduce: ANTIDOTE_REDUCE, minMaxIntox: MIN_MAX_INTOX,
        garmentMilestones: GARMENT_MILESTONES.slice(),
        tradeBackIntoxPercent: TRADE_BACK_INTOX_PERCENT,
        tradeBackIntoxMin: TRADE_BACK_INTOX_MIN, tradeBackIntoxMax: TRADE_BACK_INTOX_MAX,
        tradeBackIntoxTrigger: TRADE_BACK_INTOX_TRIGGER
      }
    };
  };

  FoolsRouletteEngine.ROUNDS = ROUNDS;
  FoolsRouletteEngine.RULE_DEFS = RULE_DEFS;
  FoolsRouletteEngine.RULE_ORDER = RULE_ORDER;
  FoolsRouletteEngine.CARD_DEFS = CARD_DEFS;
  FoolsRouletteEngine.CARD_ORDER = CARD_ORDER;
  FoolsRouletteEngine.STATES = ['IDLE', 'ROUND_LOAD', 'PLAYER_PICK', 'RESOLVE_CHEERS', 'RULE_CHANGE', 'MATCH_END'];
  FoolsRouletteEngine.ROUND_WIN_TARGET = ROUND_WIN_TARGET;
  FoolsRouletteEngine.SLOT_COUNT = SLOT_COUNT;
  FoolsRouletteEngine.CUP_COUNT_PER_ROUND = SLOT_COUNT;
  FoolsRouletteEngine.MAX_HAND = MAX_HAND;
  FoolsRouletteEngine.GARMENT_MILESTONES = GARMENT_MILESTONES;
  FoolsRouletteEngine.THRESHOLDS = {
    overkillMargin: OVERKILL_MARGIN, trickTaxCost: TRICK_TAX_COST,
    rerollBaseCost: REROLL_BASE_COST, rerollStep: REROLL_STEP,
    abvRerollBaseCost: ABV_REROLL_BASE_COST, abvRerollStep: ABV_REROLL_STEP,
    tradeBackIntoxTrigger: TRADE_BACK_INTOX_TRIGGER
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = FoolsRouletteEngine;
  if (typeof window !== 'undefined') window.FoolsRouletteEngine = FoolsRouletteEngine;
})();

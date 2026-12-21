(function () {
  const DEFAULT_ACCENT = '#fb7185';
  // Full 12-pose interaction set of the 2K Sparkle rig:
  // 8 facial expressions + Neutral + 3 lip-sync vowel mouth shapes (A / I/E / O/U).
  const EMOTIONS = [
    { key: 'happy', label: '😄 Vui vẻ' },
    { key: 'wink', label: '😉 Nháy mắt' },
    { key: 'smug', label: '😼 Tinh nghịch (:3)' },
    { key: 'starry', label: '🤩 Mắt sao ✨' },
    { key: 'surprised', label: '😮 Bất ngờ' },
    { key: 'shy', label: '😳 Ngại ngùng' },
    { key: 'angry', label: '💢 Giận dỗi' },
    { key: 'sad', label: '😢 Buồn rưng rưng' },
    { key: 'neutral', label: '🙂 Bình thường' },
    { key: 'mouth_a', label: '🗣 Khẩu hình A' },
    { key: 'mouth_ie', label: '🗣 Khẩu hình I/E' },
    { key: 'mouth_ou', label: '🗣 Khẩu hình O/U' },
  ];
  const CANONICAL_SPARKLE_EXPS = new Set([
    'happysmile', 'foxwink', 'smug', 'starry', 'surprised', 'shy',
    'angry', 'sad', 'neutral', 'lipsynca', 'lipsyncie', 'lipsyncou',
  ]);
  const FALLBACK_REACTIONS = [
    'Hì hì, nhột quá đi~',
    'Ơ kìa, cậu chạm vào mình à?',
    'Cẩn thận không, mình trêu lại đấy nhé~',
    'Mình luôn ở đây chơi cùng cậu mà!',
  ];
  const VOICE_LABELS = {
    vieneu_maianh_rvc: 'VieNeu → Sparkle RVC',
    vieneu_maianh: 'VieNeu 48 kHz',
    piper_rvc: 'Piper → Sparkle RVC',
  };

  // ── Built-in frontend-only 3D character: Evanescia ──
  // Không có bản ghi trong backend (/api/characters); thẻ được chèn ở client và
  // lựa chọn đang hoạt động được lưu trong localStorage.
  const EVANESCIA_ID = 'evanescia';
  const ACTIVE_CHAR_OVERRIDE_KEY = 'sparkle_rust_active_char_v1';
  const EVANESCIA_OVERRIDE_KEY = 'sparkle_rust_evanescia_card_v1';
  const EVANESCIA_CARD = {
    id: EVANESCIA_ID,
    name: 'Evanescia',
    title: 'Tinh linh hoa nguyệt quang',
    description: 'Nhân vật 3D thứ hai — trang phục Lunar Blossoming & Lingerie.',
    personality: 'Dịu dàng, bí ẩn và yêu ánh trăng.',
    greeting: 'Chào cậu~ Mình là Evanescia. Cùng mình ngắm hoa dưới ánh trăng nhé?',
    reaction_lines: [
      'Hì, nhột quá~',
      'Ánh trăng hôm nay đẹp thật đấy.',
      'Cậu muốn xem bộ trang phục mới của mình không?',
      'Đừng trêu mình nhiều quá nhé...',
    ],
    tags: ['3D', 'Evanescia', 'Lunar Blossoming', 'Lingerie'],
    accent: '#c084fc',
    model_url: '/assets/mmd/Evanescia/Evanescia.pmx',
    mmd_model: EVANESCIA_ID,
    is_3d_only: true,
    builtin: true,
    voice_engine: 'vieneu_maianh_rvc',
    vieneu_voice: 'Mai Anh',
  };

  function isEvanesciaCard(ch) {
    if (!ch) return false;
    return ch.id === EVANESCIA_ID || ch.mmd_model === EVANESCIA_ID || ch.is_3d_only === true;
  }

  // Nội dung/ảnh bìa thẻ Evanescia được thay thế giống thẻ Sparkle nhưng lưu ở
  // localStorage (thẻ 3D không có bản ghi trong backend /api/characters).
  function loadEvanesciaOverride() {
    try {
      const raw = window.localStorage && window.localStorage.getItem(EVANESCIA_OVERRIDE_KEY);
      if (!raw) return {};
      const p = JSON.parse(raw);
      if (!p || typeof p !== 'object') return {};
      const out = {};
      ['name', 'title', 'description', 'personality', 'greeting', 'accent', 'voice_engine', 'vieneu_voice'].forEach((k) => {
        if (typeof p[k] === 'string') out[k] = p[k];
      });
      if (typeof p.cover === 'string' && p.cover.length <= 1_900_000 &&
          (p.cover === '' || p.cover.startsWith('data:image/') || p.cover.startsWith('/assets/'))) {
        out.cover = p.cover;
      }
      if (Array.isArray(p.reaction_lines)) out.reaction_lines = p.reaction_lines.filter((s) => typeof s === 'string');
      if (Array.isArray(p.tags)) out.tags = p.tags.filter((s) => typeof s === 'string');
      return out;
    } catch (_) {
      return {};
    }
  }

  function evanesciaCard() {
    const ov = loadEvanesciaOverride();
    const base = EVANESCIA_CARD;
    const clean = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
    const name = clean(ov.name, 60);
    const lines = Array.isArray(ov.reaction_lines)
      ? ov.reaction_lines.map((s) => clean(s, 180)).filter(Boolean).slice(0, 12)
      : base.reaction_lines.slice();
    const tags = Array.isArray(ov.tags)
      ? ov.tags.map((s) => clean(s, 24).replace(/^#+/, '')).filter(Boolean).slice(0, 8)
      : base.tags.slice();
    return Object.assign({}, base, ov, {
      id: EVANESCIA_ID,
      name: name || base.name,
      title: (typeof ov.title === 'string' ? clean(ov.title, 80) : base.title),
      description: (typeof ov.description === 'string' ? ov.description.trim().slice(0, 1000) : base.description),
      personality: (typeof ov.personality === 'string' ? ov.personality.trim().slice(0, 8000) : base.personality),
      greeting: (typeof ov.greeting === 'string' ? clean(ov.greeting, 400) : base.greeting),
      reaction_lines: lines,
      tags: tags,
      accent: safeAccent(ov.accent || base.accent),
      cover: typeof ov.cover === 'string' ? ov.cover : '',
      voice_engine: VOICE_LABELS[ov.voice_engine] ? ov.voice_engine : base.voice_engine,
      vieneu_voice: clean(ov.vieneu_voice, 40) || base.vieneu_voice,
      model_url: base.model_url,
      mmd_model: EVANESCIA_ID,
      is_3d_only: true,
      builtin: true,
    });
  }

  function saveEvanesciaOverride(payload) {
    const name = String(payload.name || '').trim().slice(0, 60);
    if (!name) throw new Error('Tên nhân vật không được để trống.');
    const cover = String(payload.cover || '');
    if (cover && !(cover.startsWith('data:image/') || cover.startsWith('/assets/')) || cover.length > 1_900_000) {
      throw new Error('Ảnh bìa quá lớn hoặc không hợp lệ.');
    }
    const next = {
      name,
      title: String(payload.title || '').trim().slice(0, 80),
      description: String(payload.description || '').trim().slice(0, 1000),
      personality: String(payload.personality || '').trim().slice(0, 8000),
      greeting: String(payload.greeting || '').trim().slice(0, 400),
      reaction_lines: (Array.isArray(payload.reaction_lines) ? payload.reaction_lines : [])
        .map((s) => String(s || '').trim().slice(0, 180)).filter(Boolean).slice(0, 12),
      tags: (Array.isArray(payload.tags) ? payload.tags : [])
        .map((s) => String(s || '').trim().replace(/^#+/, '').slice(0, 24)).filter(Boolean).slice(0, 8),
      accent: safeAccent(payload.accent || DEFAULT_ACCENT),
      cover,
      voice_engine: VOICE_LABELS[payload.voice_engine] ? payload.voice_engine : 'vieneu_maianh_rvc',
      vieneu_voice: String(payload.vieneu_voice || '').trim().slice(0, 40) || 'Mai Anh',
    };
    try {
      window.localStorage.setItem(EVANESCIA_OVERRIDE_KEY, JSON.stringify(next));
    } catch (_) {
      throw new Error('Không lưu được thẻ Evanescia (bộ nhớ trình duyệt đã đầy). Hãy chọn ảnh bìa nhỏ hơn.');
    }
    return next;
  }

  function injectEvanesciaCard(list) {
    const arr = Array.isArray(list) ? list.filter((c) => c && c.id !== EVANESCIA_ID) : [];
    const card = evanesciaCard();
    const spIdx = arr.findIndex((c) => {
      const n = String(c && c.name || '').toLowerCase();
      const id = String(c && c.id || '').toLowerCase();
      return n.includes('sparkle') || id.includes('sparkle');
    });
    if (spIdx >= 0) arr.splice(spIdx + 1, 0, card);
    else arr.push(card);
    return arr;
  }

  function getActiveOverride() {
    try { return localStorage.getItem(ACTIVE_CHAR_OVERRIDE_KEY) || ''; } catch (_) { return ''; }
  }

  function setActiveOverride(id) {
    try {
      if (id) localStorage.setItem(ACTIVE_CHAR_OVERRIDE_KEY, id);
      else localStorage.removeItem(ACTIVE_CHAR_OVERRIDE_KEY);
    } catch (_) {}
  }

  function applyCharactersFromServer(list, activeId) {
    state.characters = injectEvanesciaCard(list);
    if (activeId) state.activeId = activeId;
    const ov = getActiveOverride();
    if (ov === EVANESCIA_ID && state.characters.some((c) => c.id === EVANESCIA_ID)) {
      state.activeId = EVANESCIA_ID;
    }
  }

  const state = {
    characters: [],
    activeId: '',
    models: [],
    loaded: false,
    bound: false,
    editingId: null,
    editingCover: '',
    search: '',
    emoteIndex: 0,
  };
  let toastTimer = null;
  let popupBound = false;

  function $(id) {
    return document.getElementById(id);
  }

  function initialOf(name) {
    const chars = Array.from(String(name || '').trim());
    return (chars[0] || '?').toUpperCase();
  }

  function safeAccent(raw) {
    const s = String(raw || '').trim();
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : DEFAULT_ACCENT;
  }

  function hexToRgb(hex) {
    const h = safeAccent(hex).slice(1);
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
    };
  }

  function rgba(hex, a) {
    const c = hexToRgb(hex);
    return `rgba(${c.r}, ${c.g}, ${c.b}, ${a})`;
  }

  function applyAccent(hex) {
    const accent = safeAccent(hex);
    const c = hexToRgb(accent);
    const root = document.documentElement.style;
    root.setProperty('--accent', accent);
    root.setProperty('--accent-rgb', `${c.r}, ${c.g}, ${c.b}`);
    root.setProperty('--accent-soft', `rgba(${c.r}, ${c.g}, ${c.b}, 0.16)`);
    root.setProperty('--accent-line', `rgba(${c.r}, ${c.g}, ${c.b}, 0.36)`);
  }

  function setAvatar(el, ch) {
    if (!el || !ch) return;
    if (ch.cover) {
      el.textContent = '';
      el.style.backgroundImage = `url("${String(ch.cover).replace(/"/g, '%22')}")`;
    } else {
      el.style.backgroundImage = '';
      el.textContent = initialOf(ch.name);
    }
  }

  function modelLabel(url) {
    const m = state.models.find((x) => x.url === url);
    if (m && m.name) return m.name;
    const file = String(url || '').split('/').pop() || 'Live2D';
    return file.replace(/\.model3\.json$/i, '');
  }

  function voiceLabel(engine) {
    return VOICE_LABELS[engine] || 'Giọng mặc định';
  }

  function activeChar() {
    return state.characters.find((c) => c.id === state.activeId) || state.characters[0] || null;
  }

  function toast(msg, ms = 2200) {
    const el = $('sparkle-toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.classList.add('hidden'), 220);
    }, ms);
  }

  async function api(url, opts) {
    const resp = await fetch(url, opts);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || (data && data.ok === false)) {
      throw new Error((data && data.error) || `Lỗi máy chủ (${resp.status})`);
    }
    return data;
  }

  function postJson(url, payload, method = 'POST') {
    return api(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  // ================= Active character -> UI =================
  function applyActiveToUi() {
    const ch = activeChar();
    if (!ch) return;
    const accent = safeAccent(ch.accent);
    applyAccent(accent);

    const avatar = $('chat-avatar');
    setAvatar(avatar, ch);
    const nameEl = $('chat-char-name');
    if (nameEl) nameEl.textContent = ch.name;
    const titleEl = $('chat-char-title');
    if (titleEl) titleEl.textContent = ch.title || 'Đồng hành AI';
    const input = $('chat-input');
    if (input) input.placeholder = `Nhắn cho ${ch.name}... (Enter để gửi)`;
    const speaker = $('subtitle-speaker');
    if (speaker) speaker.textContent = ch.name;
    const memLabel = $('mem-char-label');
    if (memLabel) memLabel.textContent = `• ${ch.name}`;
    document.title = `${ch.name} — AI Desktop Companion (100% Rust)`;

    // Popup header
    const cpAvatar = $('cp-avatar');
    setAvatar(cpAvatar, ch);
    const cpName = $('cp-popup-name');
    if (cpName) cpName.textContent = ch.name;
    const cpTitle = $('cp-popup-title');
    if (cpTitle) cpTitle.textContent = ch.title || 'Đồng hành AI';
    renderQuickChars();

    // Switch Live2D model (deferred automatically if renderer not initialized yet).
    // Ở chế độ 3D: giữ nguyên model MMD nếu nhân vật là Sparkle; nếu là nhân vật
    // khác (không có 3D) thì quay lại 2D rồi nạp Live2D của nhân vật đó.
    const viewMode = (window.sparkleApp && typeof window.sparkleApp.getViewMode === 'function')
      ? window.sparkleApp.getViewMode()
      : '2d';
    if (viewMode === '3d') {
      const can3d = !(window.sparkleApp && typeof window.sparkleApp.canUse3D === 'function') || window.sparkleApp.canUse3D();
      if (!can3d && window.sparkleApp && typeof window.sparkleApp.setViewMode === 'function') {
        if (ch.model_url && window.sparkleLive2D && typeof window.sparkleLive2D.setModel === 'function') {
          try { Promise.resolve(window.sparkleLive2D.setModel(ch.model_url)).catch(() => {}); } catch (_) {}
        }
        Promise.resolve(window.sparkleApp.setViewMode('2d')).catch(() => {});
      }
    } else if (isEvanesciaCard(ch)) {
      // Evanescia chỉ có model 3D → tự chuyển sang chế độ 3D.
      if (window.sparkleApp && typeof window.sparkleApp.setViewMode === 'function') {
        Promise.resolve(window.sparkleApp.setViewMode('3d')).catch(() => {});
      }
    } else if (ch.model_url && window.sparkleLive2D && typeof window.sparkleLive2D.setModel === 'function') {
      Promise.resolve(window.sparkleLive2D.setModel(ch.model_url)).catch(() => {});
    }

    // Let chat_app reload history / labels / config-dependent UI
    if (window.sparkleApp && typeof window.sparkleApp.onCharacterChanged === 'function') {
      try { window.sparkleApp.onCharacterChanged(ch); } catch (_) {}
    }
  }

  // ================= Character list / cards =================
  function updateCharCount() {
    const el = $('char-count');
    if (!el) return;
    const active = activeChar();
    el.textContent = `${active ? `${active.name} đang hoạt động • ` : ''}${state.characters.length} nhân vật • ${state.models.length} mẫu Live2D`;
  }

  function renderQuickChars() {
    const box = $('cp-quickchars');
    if (!box) return;
    box.innerHTML = '';
    for (const ch of state.characters) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cp-char-chip' + (ch.id === state.activeId ? ' active' : '');
      btn.title = ch.title || ch.name;
      const av = document.createElement('span');
      av.className = 'chip-av';
      av.style.background = `linear-gradient(135deg, ${safeAccent(ch.accent)}, rgba(255,255,255,0.18))`;
      if (ch.cover) {
        av.style.backgroundImage = `url("${String(ch.cover).replace(/"/g, '%22')}")`;
        av.style.backgroundSize = 'cover';
        av.style.backgroundPosition = 'center';
      } else {
        av.textContent = initialOf(ch.name);
      }
      const label = document.createElement('span');
      label.textContent = ch.name;
      btn.appendChild(av);
      btn.appendChild(label);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (ch.id === state.activeId) {
          toast(`${ch.name} đang là nhân vật hoạt động.`);
          return;
        }
        activate(ch.id);
      });
      box.appendChild(btn);
    }
  }

  function buildCard(ch) {
    const accent = safeAccent(ch.accent);
    const isActive = ch.id === state.activeId;
    const card = document.createElement('div');
    card.className = 'char-card' + (isActive ? ' active' : '');
    card.style.setProperty('--card-accent', accent);
    card.style.setProperty('--card-accent-line', rgba(accent, 0.55));
    card.dataset.id = ch.id;

    // Cover
    const cover = document.createElement('div');
    cover.className = 'cc-cover';
    cover.style.background = `linear-gradient(140deg, ${accent}, rgba(18, 13, 30, 0.92))`;
    if (ch.cover) {
      const img = document.createElement('img');
      img.src = ch.cover;
      img.alt = ch.name;
      img.draggable = false;
      img.addEventListener('error', () => {
        img.remove();
        const fb = document.createElement('div');
        fb.className = 'cc-cover-fallback';
        fb.textContent = initialOf(ch.name);
        cover.prepend(fb);
      });
      cover.appendChild(img);
    } else {
      const fb = document.createElement('div');
      fb.className = 'cc-cover-fallback';
      fb.textContent = initialOf(ch.name);
      cover.appendChild(fb);
    }
    if (isActive) {
      const badge = document.createElement('span');
      badge.className = 'cc-badge active';
      badge.textContent = '● Đang hoạt động';
      cover.appendChild(badge);
    }
    const modelBadge = document.createElement('span');
    modelBadge.className = 'cc-badge model';
    modelBadge.textContent = isEvanesciaCard(ch) ? '3D • Evanescia' : `Live2D • ${modelLabel(ch.model_url)}`;
    modelBadge.title = ch.model_url;
    cover.appendChild(modelBadge);
    card.appendChild(cover);

    // Body
    const body = document.createElement('div');
    body.className = 'cc-body';

    const name = document.createElement('div');
    name.className = 'cc-name';
    name.textContent = ch.name;
    body.appendChild(name);

    const title = document.createElement('div');
    title.className = 'cc-title';
    title.textContent = ch.title || 'Nhân vật đồng hành';
    body.appendChild(title);

    const desc = document.createElement('div');
    desc.className = 'cc-desc';
    desc.textContent = ch.description || 'Chưa có mô tả cho nhân vật này.';
    body.appendChild(desc);

    const tags = document.createElement('div');
    tags.className = 'cc-tags';
    const tagList = Array.isArray(ch.tags) ? ch.tags.slice(0, 4) : [];
    for (const t of tagList) {
      const tag = document.createElement('span');
      tag.className = 'cc-tag';
      tag.textContent = t;
      tags.appendChild(tag);
    }
    if (Array.isArray(ch.tags) && ch.tags.length > 4) {
      const more = document.createElement('span');
      more.className = 'cc-tag';
      more.textContent = `+${ch.tags.length - 4}`;
      tags.appendChild(more);
    }
    body.appendChild(tags);

    const meta = document.createElement('div');
    meta.className = 'cc-meta';
    const voice = document.createElement('span');
    voice.textContent = `🎙 ${voiceLabel(ch.voice_engine)}`;
    const react = document.createElement('span');
    const rCount = Array.isArray(ch.reaction_lines) ? ch.reaction_lines.length : 0;
    react.textContent = `✨ ${rCount} phản ứng`;
    meta.appendChild(voice);
    meta.appendChild(react);
    body.appendChild(meta);

    // Actions
    const actions = document.createElement('div');
    actions.className = 'cc-actions';

    const useBtn = document.createElement('button');
    useBtn.type = 'button';
    useBtn.className = 'cc-btn primary';
    useBtn.textContent = isActive ? 'Đang dùng' : 'Sử dụng';
    useBtn.disabled = isActive;
    useBtn.addEventListener('click', () => activate(ch.id));

    actions.appendChild(useBtn);

    // Mọi thẻ (kể cả Evanescia) đều có nút Sửa / Xuất; riêng thẻ 3D tích hợp
    // không có nút Xóa vì không nằm trong backend /api/characters.
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'cc-btn';
    editBtn.textContent = 'Sửa';
    editBtn.addEventListener('click', () => openEditor(ch.id));

    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'cc-btn';
    exportBtn.textContent = 'Xuất';
    exportBtn.title = 'Xuất thẻ nhân vật (.sparklecard.json)';
    exportBtn.addEventListener('click', () => exportCard(ch, exportBtn));

    actions.appendChild(editBtn);
    actions.appendChild(exportBtn);

    if (!isEvanesciaCard(ch)) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'cc-btn danger';
      delBtn.textContent = 'Xóa';
      if (isActive) {
        delBtn.disabled = true;
        delBtn.title = 'Không thể xóa nhân vật đang hoạt động';
      } else if (state.characters.length <= 1) {
        delBtn.disabled = true;
        delBtn.title = 'Không thể xóa nhân vật cuối cùng';
      } else {
        let confirmTimer = null;
        delBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (!delBtn.classList.contains('confirming')) {
            // Expand to a full-width inline confirmation row
            delBtn.classList.add('confirming');
            delBtn.textContent = `Chắc chắn xóa "${ch.name}"?`;
            confirmTimer = setTimeout(() => {
              delBtn.classList.remove('confirming');
              delBtn.textContent = 'Xóa';
            }, 2600);
            return;
          }
          clearTimeout(confirmTimer);
          delBtn.disabled = true;
          delBtn.textContent = 'Đang xóa...';
          try {
            const data = await api(`/api/characters/${encodeURIComponent(ch.id)}`, { method: 'DELETE' });
            if (Array.isArray(data.characters)) applyCharactersFromServer(data.characters, data.active_id);
            else if (data.active_id) state.activeId = data.active_id;
            toast(`Đã xóa thẻ "${ch.name}".`);
            renderGrid();
            renderQuickChars();
          } catch (err) {
            toast(`⚠ ${err.message}`, 3200);
            delBtn.disabled = false;
            delBtn.classList.remove('confirming');
            delBtn.textContent = 'Xóa';
          }
        });
      }
      actions.appendChild(delBtn);
    }
    body.appendChild(actions);

    card.appendChild(body);
    card.addEventListener('dblclick', (e) => {
      if (e.target.closest('button')) return;
      openEditor(ch.id);
    });
    return card;
  }

  function renderGrid() {
    const grid = $('char-grid');
    const empty = $('char-empty');
    if (!grid) return;
    const q = state.search.trim().toLowerCase();
    const list = state.characters.filter((ch) => {
      if (!q) return true;
      const hay = [ch.name, ch.title, ch.description, (ch.tags || []).join(' ')].join(' ').toLowerCase();
      return hay.includes(q);
    });
    grid.innerHTML = '';
    for (const ch of list) grid.appendChild(buildCard(ch));
    if (empty) empty.classList.toggle('hidden', list.length > 0);
    updateCharCount();
  }

  async function refresh(opts = {}) {
    const data = await api('/api/characters');
    const list = Array.isArray(data.characters) ? data.characters : [];
    const backendActive = data.active_id || (list[0] && list[0].id) || '';
    applyCharactersFromServer(list, backendActive);
    state.models = Array.isArray(data.models) ? data.models : [];
    state.loaded = true;
    renderGrid();
    applyActiveToUi();
    if (!opts.silent && !opts.skipPopup) {
      // no-op placeholder for future
    }
  }

  async function activate(id) {
    if (!id || id === state.activeId) {
      closePopup();
      return;
    }
    if (isEvanesciaCard({ id })) {
      state.activeId = EVANESCIA_ID;
      setActiveOverride(EVANESCIA_ID);
      renderGrid();
      applyActiveToUi();
      closePopup();
      const ch = activeChar();
      if (ch) {
        toast(`Đã chuyển sang ${ch.name}`);
        if (ch.greeting && window.sparkleApp && typeof window.sparkleApp.sayLine === 'function') {
          window.sparkleApp.sayLine(ch.greeting, { expression: 'happy', speak: true, forceShow: true });
        }
      }
      return;
    }
    try {
      const data = await api(`/api/characters/${encodeURIComponent(id)}/activate`, { method: 'POST' });
      setActiveOverride('');
      if (Array.isArray(data.characters)) applyCharactersFromServer(data.characters, data.active_id || id);
      else state.activeId = data.active_id || id;
      if (data.config && window.sparkleApp && typeof window.sparkleApp.applyConfigFromServer === 'function') {
        window.sparkleApp.applyConfigFromServer(data.config);
      }
      renderGrid();
      applyActiveToUi();
      closePopup();
      const ch = data.character || activeChar();
      if (ch) {
        toast(`Đã chuyển sang ${ch.name}`);
        if (ch.greeting && window.sparkleApp && typeof window.sparkleApp.sayLine === 'function') {
          window.sparkleApp.sayLine(ch.greeting, { expression: 'happy', speak: true, forceShow: true });
        }
      }
    } catch (err) {
      toast(`⚠ ${err.message}`, 3200);
    }
  }

  async function exportCard(ch, btn) {
    if (isEvanesciaCard(ch)) {
      try {
        if (btn) btn.disabled = true;
        const data = {
          format: 'sparkle-character-card',
          version: 1,
          exported_at: Math.floor(Date.now() / 1000),
          character: {
            name: ch.name || '',
            title: ch.title || '',
            description: ch.description || '',
            personality: ch.personality || '',
            greeting: ch.greeting || '',
            reaction_lines: Array.isArray(ch.reaction_lines) ? ch.reaction_lines.slice() : [],
            tags: Array.isArray(ch.tags) ? ch.tags.slice() : [],
            model_url: ch.model_url || EVANESCIA_CARD.model_url,
            voice_engine: ch.voice_engine || EVANESCIA_CARD.voice_engine,
            vieneu_voice: ch.vieneu_voice || 'Mai Anh',
            accent: safeAccent(ch.accent || EVANESCIA_CARD.accent),
            cover: ch.cover || '',
          },
        };
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const safeName = String(ch.name || 'character').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'character';
        a.href = url;
        a.download = `${safeName}.sparklecard.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 3000);
        toast(`Đã xuất thẻ "${ch.name}".`);
      } catch (err) {
        toast(`⚠ ${err.message}`, 3200);
      } finally {
        if (btn) btn.disabled = false;
      }
      return;
    }
    try {
      if (btn) btn.disabled = true;
      const resp = await fetch(`/api/characters/${encodeURIComponent(ch.id)}/export`);
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Không xuất được thẻ.');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName = String(ch.name || 'character').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'character';
      a.href = url;
      a.download = `${safeName}.sparklecard.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
      toast(`Đã xuất thẻ "${ch.name}".`);
    } catch (err) {
      toast(`⚠ ${err.message}`, 3200);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function importFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text); // client-side sanity check before upload
      const inner = parsed && parsed.character && typeof parsed.character === 'object' ? parsed.character : parsed;
      const innerUrl = String(inner && inner.model_url || '').toLowerCase();
      const innerMmd = String(inner && inner.mmd_model || '').toLowerCase();
      if (inner && typeof inner === 'object' &&
          (innerUrl.indexOf('/assets/mmd/evanescia/') !== -1 || innerMmd === EVANESCIA_ID || inner.id === EVANESCIA_ID)) {
        // Thẻ Evanescia xuất phía client: nhập lại bằng cách ghi đè nội dung/ảnh bìa cục bộ.
        saveEvanesciaOverride(inner);
        const saved = evanesciaCard();
        const idx = state.characters.findIndex((c) => c.id === EVANESCIA_ID);
        if (idx >= 0) state.characters[idx] = saved;
        if (state.activeId === EVANESCIA_ID) applyActiveToUi();
        renderGrid();
        renderQuickChars();
        toast(`Đã nhập thẻ "${saved.name}".`);
        return;
      }
      const data = await postJson('/api/characters/import', parsed);
      if (Array.isArray(data.characters)) applyCharactersFromServer(data.characters, data.active_id);
      else if (data.active_id) state.activeId = data.active_id;
      renderGrid();
      renderQuickChars();
      const ch = data.character;
      toast(ch ? `Đã nhập thẻ "${ch.name}".` : 'Đã nhập thẻ nhân vật.');
    } catch (err) {
      const msg = err instanceof SyntaxError ? 'Tệp không phải JSON thẻ nhân vật hợp lệ.' : err.message;
      toast(`⚠ ${msg}`, 3400);
    }
  }

  // ================= Manage modal =================
  function open() {
    if (window.sparkleApp && typeof window.sparkleApp.closeModals === 'function') {
      window.sparkleApp.closeModals();
    } else {
      document.querySelectorAll('.modal-backdrop').forEach((m) => m.classList.add('hidden'));
    }
    closePopup();
    const modal = $('modal-characters');
    if (!modal) return;
    modal.classList.remove('hidden');
    renderGrid();
    if (!state.loaded) {
      refresh().then(renderGrid).catch((e) => toast(`⚠ ${e.message}`, 3000));
    }
    const search = $('char-search-input');
    if (search) {
      state.search = '';
      search.value = '';
      setTimeout(() => { try { search.focus(); } catch (_) {} }, 30);
    }
  }

  function close() {
    const modal = $('modal-characters');
    if (modal) modal.classList.add('hidden');
    const editor = $('modal-character-edit');
    if (editor) editor.classList.add('hidden');
  }

  // ================= Editor modal =================
  function setEditorStatus(msg, isError = false) {
    const el = $('ce-status');
    if (!el) return;
    el.textContent = msg || '';
    el.style.color = isError ? '#fca5a5' : '';
  }

  function updateCoverPreview() {
    const box = $('ce-cover-preview');
    if (!box) return;
    if (state.editingCover) {
      box.classList.add('has-image');
      box.style.backgroundImage = `url("${String(state.editingCover).replace(/"/g, '%22')}")`;
    } else {
      box.classList.remove('has-image');
      box.style.backgroundImage = '';
    }
  }

  function populateModelSelect(selectedUrl) {
    const sel = $('ce-model');
    if (!sel) return;
    sel.innerHTML = '';
    const models = state.models.length
      ? state.models.slice()
      : [{ name: 'Sparkle v2 (mặc định)', url: '/assets/live2d/sparkle_v2_vts/sparkle_v2.model3.json', folder: 'sparkle_v2_vts' }];
    const exists = models.some((m) => m.url === selectedUrl);
    if (selectedUrl && !exists) {
      models.unshift({ name: `${modelLabel(selectedUrl)} (hiện tại)`, url: selectedUrl, folder: '' });
    }
    for (const m of models) {
      const opt = document.createElement('option');
      opt.value = m.url;
      opt.textContent = m.folder ? `${m.name} — ${m.folder}` : m.name;
      sel.appendChild(opt);
    }
    if (selectedUrl) sel.value = selectedUrl;
  }

  function openEditor(id) {
    const ch = id ? state.characters.find((c) => c.id === id) : null;
    const editingEva = isEvanesciaCard(ch);
    state.editingId = ch ? ch.id : null;
    state.editingCover = ch ? (ch.cover || '') : '';
    const title = $('ce-title');
    if (title) title.textContent = ch ? `Chỉnh sửa thẻ • ${ch.name}` : 'Tạo thẻ nhân vật mới';

    const setVal = (elId, v) => { const el = $(elId); if (el) el.value = v; };
    setVal('ce-name', ch ? ch.name : '');
    setVal('ce-title-input', ch ? (ch.title || '') : 'Nhân vật đồng hành');
    setVal('ce-description', ch ? (ch.description || '') : '');
    setVal('ce-tags', ch ? (ch.tags || []).join(', ') : '');
    setVal('ce-greeting', ch ? (ch.greeting || '') : '');
    setVal('ce-reactions', ch ? (ch.reaction_lines || []).join('\n') : '');
    setVal('ce-personality', ch ? (ch.personality || '') : '');
    setVal('ce-accent', safeAccent(ch ? ch.accent : DEFAULT_ACCENT));
    setVal('ce-voice-engine', ch && VOICE_LABELS[ch.voice_engine] ? ch.voice_engine : 'vieneu_maianh_rvc');
    const voiceSel = $('ce-vieneu-voice');
    if (voiceSel) {
      const v = ch && ch.vieneu_voice && !String(ch.vieneu_voice).startsWith('Sparkle') ? ch.vieneu_voice : 'Mai Anh';
      voiceSel.value = Array.from(voiceSel.options).some((o) => o.value === v) ? v : 'Mai Anh';
    }
    populateModelSelect(ch ? ch.model_url : '');
    const modelSel = $('ce-model');
    if (modelSel) {
      modelSel.disabled = editingEva;
      modelSel.title = editingEva ? 'Model 3D của Evanescia là cố định' : '';
    }
    const exportBtn = $('ce-export-btn');
    if (exportBtn) exportBtn.classList.toggle('hidden', !ch);
    const coverInput = $('ce-cover-input');
    if (coverInput) coverInput.value = '';
    setEditorStatus(ch
      ? (editingEva
        ? `Đang chỉnh sửa: ${ch.name} (thẻ 3D — lưu trong bộ nhớ ứng dụng)`
        : `Đang chỉnh sửa: ${ch.name}`)
      : 'Điền thông tin để tạo thẻ nhân vật mới.');
    updateCoverPreview();

    const modal = $('modal-character-edit');
    if (modal) modal.classList.remove('hidden');
    setTimeout(() => { try { const n = $('ce-name'); if (n) n.focus(); } catch (_) {} }, 30);
  }

  function closeEditor() {
    const modal = $('modal-character-edit');
    if (modal) modal.classList.add('hidden');
    const manager = $('modal-characters');
    if (manager) manager.classList.remove('hidden');
    renderGrid();
  }

  async function fileToCover(file) {
    if (!file) throw new Error('Chưa chọn ảnh.');
    if (!file.type || !file.type.startsWith('image/')) throw new Error('Tệp phải là ảnh (PNG/JPG/WebP/GIF).');
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Không đọc được tệp ảnh.'));
      reader.onload = () => resolve(String(reader.result || ''));
      reader.readAsDataURL(file);
    });
    // Resize/compress so the cover stays comfortably under the server's 2 MB data-URL limit.
    try {
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => reject(new Error('Ảnh không hợp lệ.'));
        im.src = dataUrl;
      });
      const maxSide = 720;
      const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round((img.width || 1) * scale));
      const h = Math.max(1, Math.round((img.height || 1) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      let out = canvas.toDataURL('image/webp', 0.82);
      if (!out.startsWith('data:image/')) out = canvas.toDataURL('image/jpeg', 0.82);
      if (out.length > 1_800_000) out = canvas.toDataURL('image/jpeg', 0.72);
      if (out.length <= 1_900_000) return out;
    } catch (_) {}
    if (dataUrl.length <= 1_900_000) return dataUrl;
    throw new Error('Ảnh quá lớn. Hãy chọn ảnh nhỏ hơn.');
  }

  async function saveEditor() {
    const name = ($('ce-name')?.value || '').trim();
    if (!name) {
      setEditorStatus('⚠ Tên nhân vật không được để trống.', true);
      try { $('ce-name').focus(); } catch (_) {}
      return;
    }
    const payload = {
      name,
      title: ($('ce-title-input')?.value || '').trim(),
      description: ($('ce-description')?.value || '').trim(),
      personality: ($('ce-personality')?.value || '').trim(),
      greeting: ($('ce-greeting')?.value || '').trim(),
      reaction_lines: ($('ce-reactions')?.value || '')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean),
      tags: ($('ce-tags')?.value || '')
        .split(/[,;]/)
        .map((s) => s.trim())
        .filter(Boolean),
      model_url: $('ce-model')?.value || '',
      voice_engine: $('ce-voice-engine')?.value || 'vieneu_maianh_rvc',
      vieneu_voice: $('ce-vieneu-voice')?.value || 'Mai Anh',
      accent: safeAccent($('ce-accent')?.value || DEFAULT_ACCENT),
      cover: state.editingCover || '',
    };
    const btn = $('ce-save-btn');
    if (btn) btn.disabled = true;
    setEditorStatus('Đang lưu thẻ nhân vật...');
    if (state.editingId === EVANESCIA_ID) {
      try {
        saveEvanesciaOverride(payload);
        const idx = state.characters.findIndex((c) => c.id === EVANESCIA_ID);
        const saved = evanesciaCard();
        if (idx >= 0) state.characters[idx] = saved;
        if (state.activeId === EVANESCIA_ID) applyActiveToUi();
        renderGrid();
        renderQuickChars();
        toast(`Đã lưu thẻ "${saved.name}".`);
        closeEditor();
      } catch (err) {
        setEditorStatus(`⚠ ${err.message}`, true);
        toast(`⚠ ${err.message}`, 3200);
      } finally {
        if (btn) btn.disabled = false;
      }
      return;
    }
    try {
      const data = state.editingId
        ? await postJson(`/api/characters/${encodeURIComponent(state.editingId)}`, payload, 'PUT')
        : await postJson('/api/characters', payload, 'POST');
      if (Array.isArray(data.characters)) applyCharactersFromServer(data.characters, data.active_id);
      else if (data.active_id) state.activeId = data.active_id;
      if (data.config && window.sparkleApp && typeof window.sparkleApp.applyConfigFromServer === 'function') {
        window.sparkleApp.applyConfigFromServer(data.config);
      }
      const saved = data.character;
      const wasActive = saved && saved.id === state.activeId;
      if (wasActive) applyActiveToUi();
      toast(saved ? `Đã lưu thẻ "${saved.name}".` : 'Đã lưu thẻ nhân vật.');
      closeEditor();
    } catch (err) {
      setEditorStatus(`⚠ ${err.message}`, true);
      toast(`⚠ ${err.message}`, 3200);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // ================= Quick interaction popup =================
  // Avatar đang hiển thị: Live2D (2D) hoặc MMD (3D) tuỳ chế độ xem hiện tại.
  function activeAvatarApi() {
    if (window.sparkleApp && typeof window.sparkleApp.getActiveAvatar === 'function') {
      try {
        const av = window.sparkleApp.getActiveAvatar();
        if (av) return av;
      } catch (_) {}
    }
    return window.sparkleLive2D;
  }

  function isPopupOpen() {
    const el = $('char-popup');
    return !!el && !el.classList.contains('hidden');
  }

  function positionPopup() {
    const popup = $('char-popup');
    if (!popup) return;
    const vw = window.innerWidth || 1920;
    const vh = window.innerHeight || 1080;
    const pw = popup.offsetWidth || 304;
    const ph = popup.offsetHeight || 280;
    let left = vw - pw - 24;
    let top = vh - ph - 160;
    const av = activeAvatarApi();
    const bounds = av && typeof av.isVisible === 'function' && av.isVisible() ? av.getBoundsRect() : null;
    if (bounds) {
      const gap = 16;
      const bodyTop = bounds.top + Math.min(84, Math.max(24, bounds.height * 0.18));
      const roomRight = vw - bounds.right;
      const roomLeft = bounds.left;
      if (roomRight >= pw + gap + 8) {
        // Prefer the side next to the character so the speech bubble above stays readable.
        left = bounds.right + gap;
        top = bodyTop;
      } else if (roomLeft >= pw + gap + 8) {
        left = bounds.left - pw - gap;
        top = bodyTop;
      } else {
        left = bounds.left + bounds.width / 2 - pw / 2;
        top = bounds.top - ph - 16;
        if (top < 12) top = Math.min(vh - ph - 12, bounds.top + 70);
      }
    }
    left = Math.min(Math.max(12, left), Math.max(12, vw - pw - 12));
    top = Math.min(Math.max(12, top), Math.max(12, vh - ph - 12));
    popup.style.left = `${Math.round(left)}px`;
    popup.style.top = `${Math.round(top)}px`;
  }

  function openPopup() {
    const ch = activeChar();
    const popup = $('char-popup');
    if (!popup || !ch) return;
    if (window.sparkleActions && typeof window.sparkleActions.close === 'function') window.sparkleActions.close();
    applyAccent(ch.accent);
    setAvatar($('cp-avatar'), ch);
    if ($('cp-popup-name')) $('cp-popup-name').textContent = ch.name;
    if ($('cp-popup-title')) $('cp-popup-title').textContent = ch.title || 'Đồng hành AI';
    renderQuickChars();
    renderPosePalette();
    popup.classList.remove('hidden');
    positionPopup();
  }

  function closePopup() {
    const popup = $('char-popup');
    if (popup) popup.classList.add('hidden');
  }

  function togglePopup(force) {
    if (force === false) { closePopup(); return; }
    if (force === true) { openPopup(); return; }
    if (isPopupOpen()) closePopup();
    else openPopup();
  }

  function poke() {
    const ch = activeChar();
    if (!ch) return;
    const lines = (Array.isArray(ch.reaction_lines) ? ch.reaction_lines : []).filter(Boolean);
    const pool = lines.length ? lines : FALLBACK_REACTIONS;
    const line = pool[Math.floor(Math.random() * pool.length)];
    const exprs = ['happy', 'wink', 'smug', 'starry', 'surprised', 'shy'];
    const expr = exprs[Math.floor(Math.random() * exprs.length)];
    const av = activeAvatarApi();
    if (av && typeof av.playBounce === 'function') {
      av.playBounce();
    }
    if (window.sparkleApp && typeof window.sparkleApp.sayLine === 'function') {
      window.sparkleApp.sayLine(line, { expression: expr, speak: true, forceShow: true });
    }
    const p = $('char-popup');
    if (p && !p.classList.contains('hidden')) setTimeout(positionPopup, 20);
  }

  function setActivePoseChip(key) {
    for (const id of ['cp-poses', 'cp-extra-poses']) {
      const box = $(id);
      if (!box) continue;
      box.querySelectorAll('.cp-pose-chip').forEach((chip) => {
        const on = chip.dataset.cpPose === key;
        chip.classList.toggle('active', on);
        chip.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
  }

  function syncHoldButtons() {
    const av = activeAvatarApi();
    const held = av && typeof av.isHoldExpression === 'function'
      ? av.isHoldExpression()
      : true;
    const btn = $('cp-hold-pose');
    if (btn) {
      btn.classList.toggle('active', held);
      btn.textContent = held ? '📌 Giữ' : '⏱ Tự tắt 6s';
    }
  }

  function toggleHoldPose() {
    const av = activeAvatarApi();
    if (!av || typeof av.setHoldExpression !== 'function') return;
    const next = !(typeof av.isHoldExpression === 'function' ? av.isHoldExpression() : true);
    av.setHoldExpression(next);
    syncHoldButtons();
    toast(next ? '📌 Đã bật giữ biểu cảm đã chọn' : '⏱ Biểu cảm sẽ tự về Bình thường sau 6 giây');
  }

  function fillPoseBoxes(mainBox, extraBox) {
    if (!mainBox) return;
    mainBox.innerHTML = '';
    for (const emo of EMOTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cp-pose-chip';
      btn.dataset.cpPose = emo.key;
      btn.textContent = emo.label;
      btn.title = `Biểu cảm: ${emo.label} (nhấn lại để về Bình thường)`;
      btn.setAttribute('aria-pressed', 'false');
      mainBox.appendChild(btn);
    }
    if (extraBox) {
      extraBox.innerHTML = '';
      const av = activeAvatarApi();
      const rawNames = (av && typeof av.getExpressionNames === 'function')
        ? av.getExpressionNames()
        : [];
      const extras = rawNames.filter((n) => n && !CANONICAL_SPARKLE_EXPS.has(String(n).toLowerCase()));
      extraBox.classList.toggle('hidden', extras.length === 0);
      for (const rawName of extras) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cp-pose-chip raw-chip';
        btn.dataset.cpPose = `raw:${rawName}`;
        btn.textContent = `🎭 ${rawName}`;
        btn.title = `Biểu cảm gốc của model: ${rawName}`;
        btn.setAttribute('aria-pressed', 'false');
        extraBox.appendChild(btn);
      }
    }
  }

  function renderPosePalette() {
    fillPoseBoxes($('cp-poses'), $('cp-extra-poses'));
    syncHoldButtons();
    const av = activeAvatarApi();
    const pose = av && typeof av.getCurrentPose === 'function'
      ? av.getCurrentPose()
      : 'neutral';
    setActivePoseChip(pose);
  }

  function applyPose(key, opts = {}) {
    if (!key) return null;
    const av = activeAvatarApi();
    const curPose = (av && typeof av.getCurrentPose === 'function')
      ? av.getCurrentPose()
      : 'neutral';
    // Clicking an active non-neutral chip a second time toggles cleanly back to Neutral!
    const effectiveKey = (opts.toggleOff !== false && key !== 'neutral' && curPose === key)
      ? 'neutral'
      : key;

    if (String(effectiveKey).startsWith('raw:')) {
      const rawName = String(effectiveKey).slice(4);
      if (av && typeof av.triggerExpression === 'function') {
        av.triggerExpression(effectiveKey, { manual: true });
        if (typeof av.playBounce === 'function') av.playBounce();
      }
      setActivePoseChip(effectiveKey);
      toast(`Biểu cảm: ${rawName}`);
      return { key: effectiveKey, label: rawName };
    }

    const idx = EMOTIONS.findIndex((e) => e.key === effectiveKey);
    if (idx < 0) return null;
    const emo = EMOTIONS[idx];
    state.emoteIndex = (idx + 1) % EMOTIONS.length;
    if (av && typeof av.triggerExpression === 'function') {
      av.triggerExpression(emo.key, { manual: true });
      if (typeof av.playBounce === 'function') av.playBounce();
    }
    setActivePoseChip(emo.key);
    toast(`Biểu cảm: ${emo.label}`);
    return emo;
  }

  function cycleEmote() {
    const emo = EMOTIONS[state.emoteIndex % EMOTIONS.length];
    return applyPose(emo.key, { toggleOff: false });
  }

  function handlePopupAction(action) {
    switch (action) {
      case 'chat':
        closePopup();
        if (window.sparkleApp && typeof window.sparkleApp.openChat === 'function') window.sparkleApp.openChat();
        break;
      case 'poke':
        poke();
        break;
      case 'emote':
        cycleEmote();
        break;
      case 'screenshot':
        closePopup();
        if (window.sparkleApp && typeof window.sparkleApp.startScreenshot === 'function') window.sparkleApp.startScreenshot();
        break;
      case 'characters':
        closePopup();
        open();
        break;
      default:
        break;
    }
  }

  // ================= Event binding =================
  function bindEditorEvents() {
    const coverBtn = $('ce-cover-btn');
    const coverInput = $('ce-cover-input');
    if (coverBtn && coverInput) {
      coverBtn.addEventListener('click', () => coverInput.click());
      coverInput.addEventListener('change', async () => {
        const file = coverInput.files && coverInput.files[0];
        coverInput.value = '';
        if (!file) return;
        try {
          state.editingCover = await fileToCover(file);
          updateCoverPreview();
          setEditorStatus('Đã chọn ảnh bìa mới (lưu thẻ để áp dụng).');
        } catch (err) {
          setEditorStatus(`⚠ ${err.message}`, true);
        }
      });
    }
    const clearBtn = $('ce-cover-clear');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        state.editingCover = '';
        updateCoverPreview();
        setEditorStatus('Đã xóa ảnh bìa (lưu thẻ để áp dụng).');
      });
    }
    const accent = $('ce-accent');
    if (accent) {
      accent.addEventListener('input', () => {
        const box = $('ce-cover-preview');
        if (box && !state.editingCover) {
          box.style.background = `linear-gradient(145deg, ${rgba(accent.value, 0.45)}, rgba(16, 12, 28, 0.92))`;
        }
      });
    }
    const saveBtn = $('ce-save-btn');
    if (saveBtn) saveBtn.addEventListener('click', saveEditor);
    const cancelBtn = $('ce-cancel-btn');
    if (cancelBtn) cancelBtn.addEventListener('click', closeEditor);
    const exportBtn = $('ce-export-btn');
    if (exportBtn) {
      exportBtn.addEventListener('click', () => {
        if (!state.editingId) return;
        const ch = state.characters.find((c) => c.id === state.editingId);
        if (ch) exportCard(ch, exportBtn);
      });
    }
    const closeBtn = document.querySelector('#modal-character-edit .modal-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeEditor();
      });
    }
    // Ctrl+Enter inside editor saves quickly
    const modal = $('modal-character-edit');
    if (modal) {
      modal.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          saveEditor();
        }
      });
    }
  }

  function bindPopupEvents() {
    if (popupBound) return;
    popupBound = true;
    const popup = $('char-popup');
    if (popup) {
      popup.addEventListener('click', (e) => {
        if (e.target.closest('#cp-hold-pose')) {
          e.stopPropagation();
          toggleHoldPose();
          return;
        }
        const poseBtn = e.target.closest('[data-cp-pose]');
        if (poseBtn) {
          e.stopPropagation();
          applyPose(poseBtn.dataset.cpPose);
          return;
        }
        const actBtn = e.target.closest('[data-cp-action]');
        if (actBtn) {
          e.stopPropagation();
          handlePopupAction(actBtn.dataset.cpAction);
          return;
        }
        if (e.target.closest('#cp-close')) {
          e.stopPropagation();
          closePopup();
        }
      });
    }
    window.addEventListener('sparkle:pose', (e) => {
      const key = e && e.detail && e.detail.key;
      if (key) setActivePoseChip(key);
    });
    window.addEventListener('sparkle:model-loaded', () => {
      renderPosePalette();
    });
    ['sparkle:mmd-loaded', 'sparkle:mmd-disposed', 'sparkle:view-mode'].forEach((evt) => {
      window.addEventListener(evt, () => {
        renderPosePalette();
        if (isPopupOpen()) positionPopup();
      });
    });
    renderPosePalette();
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isPopupOpen()) {
        // Let screenshot overlay handle its own Escape first
        const shot = $('screenshot-overlay');
        if (shot && !shot.classList.contains('hidden')) return;
        closePopup();
      }
    });
    window.addEventListener('resize', () => {
      if (isPopupOpen()) positionPopup();
    });
  }

  function bindUi() {
    if (state.bound) return;
    state.bound = true;

    const newBtn = $('char-new-btn');
    if (newBtn) newBtn.addEventListener('click', () => openEditor(null));
    const importBtn = $('char-import-btn');
    const importInput = $('char-import-input');
    if (importBtn && importInput) {
      importBtn.addEventListener('click', () => importInput.click());
      importInput.addEventListener('change', async () => {
        const file = importInput.files && importInput.files[0];
        importInput.value = '';
        await importFile(file);
      });
    }
    const searchInput = $('char-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        state.search = searchInput.value || '';
        renderGrid();
      });
    }
    const modal = $('modal-characters');
    if (modal) {
      modal.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close();
        }
      });
    }
    bindEditorEvents();
    bindPopupEvents();
  }

  async function init() {
    bindUi();
    bindPopupEvents();
    if (!document.getElementById('char-popup')) {
      // index.html should contain it; fail soft
      console.warn('[SparkleCharacters] #char-popup not found');
    }
    await refresh({ silent: true });
  }

  window.sparkleCharacters = {
    init,
    refresh,
    reload: () => refresh({ silent: true }),
    open,
    close,
    openEditor,
    closeEditor,
    togglePopup,
    closePopup,
    poke,
    cycleEmote,
    applyPose,
    renderPosePalette,
    poses: EMOTIONS,
    activate,
    getActive: activeChar,
    getState: () => ({
      activeId: state.activeId,
      characters: state.characters,
      models: state.models,
    }),
  };
})();

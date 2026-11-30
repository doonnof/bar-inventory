/* Инвентаризация бара — PWA. Чистый JavaScript (ES2020), без сборки и фреймворков. */
'use strict';

(function () {
  const APP_VERSION = '1.1.0';

  /* =====================================================================
   * 1. КАЛЬКУЛЯТОР: безопасный парсер выражений (без eval / new Function)
   *    Грамматика:
   *      expr   = term   (('+' | '-') term)*
   *      term   = factor (('*' | '/') factor)*
   *      factor = ('+' | '-') factor | number | '(' expr ')'
   *    Десятичный разделитель — запятая или точка.
   * ===================================================================== */
  const OPS = {
    '+': '+', '-': '-', '−': '-', '–': '-', '—': '-',
    '*': '*', '×': '*', '·': '*', 'x': '*', 'X': '*', 'х': '*', 'Х': '*',
    '/': '/', '÷': '/', ':': '/',
    '(': '(', ')': ')'
  };

  function calcError(message, incomplete) {
    const e = new Error(message);
    e.calc = true;
    e.incomplete = !!incomplete;
    return e;
  }

  function tokenize(s) {
    const tokens = [];
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (c === ' ' || c === ' ' || c === '\t') { i++; continue; }
      if ((c >= '0' && c <= '9') || c === '.' || c === ',') {
        let num = '';
        let sep = false;
        let j = i;
        while (j < s.length) {
          const d = s[j];
          if (d >= '0' && d <= '9') { num += d; j++; }
          else if ((d === '.' || d === ',') && !sep) { sep = true; num += '.'; j++; }
          else break;
        }
        if (num === '.') throw calcError('Неверное число');
        tokens.push({ type: 'num', v: parseFloat(num) });
        i = j;
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(OPS, c)) {
        tokens.push({ type: OPS[c] });
        i++;
        continue;
      }
      throw calcError('Недопустимый символ «' + c + '»');
    }
    return tokens;
  }

  function round6(v) {
    const r = Math.round(v * 1e6) / 1e6;
    return r === 0 ? 0 : r; // убираем -0
  }

  /** Разбирает строку бармена. Возвращает {ok, value, empty?, error?, incomplete?}. Никогда не бросает исключение. */
  function parseExpr(input) {
    const s = String(input == null ? '' : input).trim();
    if (!s) return { ok: true, empty: true, value: null };
    if (s.length > 200) return { ok: false, error: 'Слишком длинное выражение' };
    try {
      const toks = tokenize(s);
      let p = 0;
      let depth = 0;
      const peek = () => toks[p];
      const enter = () => { if (++depth > 50) throw calcError('Слишком сложное выражение'); };

      function expr() {
        let v = term();
        while (peek() && (peek().type === '+' || peek().type === '-')) {
          const op = toks[p++].type;
          const r = term();
          v = op === '+' ? v + r : v - r;
        }
        return v;
      }
      function term() {
        let v = factor();
        while (peek() && (peek().type === '*' || peek().type === '/')) {
          const op = toks[p++].type;
          const r = factor();
          if (op === '/') {
            if (r === 0) throw calcError('Деление на ноль');
            v = v / r;
          } else {
            v = v * r;
          }
        }
        return v;
      }
      function factor() {
        const t = toks[p];
        if (!t) throw calcError('Выражение не закончено', true);
        if (t.type === '-' || t.type === '+') {
          p++; enter();
          const v = factor();
          depth--;
          return t.type === '-' ? -v : v;
        }
        if (t.type === 'num') { p++; return t.v; }
        if (t.type === '(') {
          p++; enter();
          const v = expr();
          if (!toks[p]) throw calcError('Не закрыта скобка', true);
          if (toks[p].type !== ')') throw calcError('Ожидалась «)»');
          p++; depth--;
          return v;
        }
        if (t.type === ')') throw calcError('Лишняя «)»');
        throw calcError('Пропущено число');
      }

      const v = expr();
      if (p < toks.length) {
        throw calcError(toks[p].type === ')' ? 'Лишняя «)»' : 'Пропущен знак действия');
      }
      if (!Number.isFinite(v)) throw calcError('Некорректный результат');
      return { ok: true, value: round6(v) };
    } catch (e) {
      if (e && e.calc) return { ok: false, error: e.message, incomplete: e.incomplete };
      return { ok: false, error: 'Ошибка в выражении' };
    }
  }

  /** 1.55 → "1,55"; до 3 знаков после запятой. */
  function formatNum(n, maxDec) {
    if (n == null || !Number.isFinite(n)) return '';
    const k = Math.pow(10, maxDec == null ? 3 : maxDec);
    let r = Math.round(n * k) / k;
    if (r === 0) r = 0;
    return String(r).replace('.', ',');
  }

  /** Нормализация для поиска: регистр, ё=е, без кавычек. */
  function normalize(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/["'«»„“”‘’`]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function matchesQuery(normText, query) {
    const words = normalize(query).split(' ').filter(Boolean);
    for (const w of words) if (normText.indexOf(w) === -1) return false;
    return true;
  }

  window.InvCalc = { parseExpr, formatNum, normalize, matchesQuery };

  // В tests.html подключается только калькулятор — дальше не идём.
  if (!document.getElementById('app')) return;

  /* =====================================================================
   * 2. ХРАНЕНИЕ (localStorage, всё в try/catch)
   * ===================================================================== */
  const K = {
    template: 'barinv.template.v1',
    draft: 'barinv.draft.v1',
    history: 'barinv.history.v1',
    settings: 'barinv.settings.v1'
  };
  const UNITS = ['кг', 'л', 'шт', 'порц'];

  const store = {
    get(key, def) {
      try {
        const s = localStorage.getItem(key);
        return s == null ? def : JSON.parse(s);
      } catch (e) {
        return def;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
      } catch (e) {
        toast('Не удалось сохранить данные на телефоне (' + (e && e.name ? e.name : 'ошибка') + '). Сделайте резервную копию.');
        return false;
      }
    },
    bytes() {
      try {
        let n = 0;
        for (const k of Object.values(K)) n += (localStorage.getItem(k) || '').length;
        return n * 2;
      } catch (e) { return 0; }
    }
  };

  const clone = (o) => JSON.parse(JSON.stringify(o));
  const uid = (prefix) => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const DEFAULT_SETTINGS = {
    organization: 'Фирсов Владимир Иванович',
    warehouse: 'Miska Шаумяна (Бар)',
    author: '',
    syncUrl: ''
  };

  function defaultTemplate() {
    return Array.isArray(window.DEFAULT_ITEMS) ? clone(window.DEFAULT_ITEMS) : [];
  }

  function sanitizeItem(i) {
    if (!i || typeof i !== 'object' || !i.id || !i.name) return null;
    const out = {
      id: String(i.id),
      group: String(i.group || 'Без группы'),
      name: String(i.name),
      unit: UNITS.includes(i.unit) ? i.unit : 'шт',
      order: Number.isFinite(+i.order) ? +i.order : 0,
      active: i.active !== false
    };
    if (Number.isFinite(+i.tare) && +i.tare > 0) out.tare = +i.tare;
    return out;
  }

  function sanitizeCount(c) {
    if (!c || typeof c !== 'object' || !c.id) return null;
    return {
      id: String(c.id),
      date: /^\d{4}-\d{2}-\d{2}$/.test(c.date) ? c.date : todayISO(),
      organization: c.organization || '',
      warehouse: String(c.warehouse || ''),
      author: String(c.author || ''),
      status: c.status === 'done' ? 'done' : 'draft',
      values: c.values && typeof c.values === 'object' ? c.values : {},
      extraItems: Array.isArray(c.extraItems) ? c.extraItems.map(sanitizeItem).filter(Boolean) : [],
      hidden: Array.isArray(c.hidden) ? c.hidden.map(String) : [],
      snapshot: Array.isArray(c.snapshot) ? c.snapshot.map(sanitizeItem).filter(Boolean) : undefined,
      createdAt: c.createdAt || new Date().toISOString(),
      updatedAt: c.updatedAt || c.createdAt || new Date().toISOString(),
      finishedAt: c.finishedAt || undefined
    };
  }

  let template = (store.get(K.template, null) || defaultTemplate()).map(sanitizeItem).filter(Boolean);
  let draft = sanitizeCount(store.get(K.draft, null));
  let history = (store.get(K.history, []) || []).map(sanitizeCount).filter(Boolean);
  let settings = Object.assign({}, DEFAULT_SETTINGS, store.get(K.settings, {}) || {});
  if (!store.get(K.template, null)) store.set(K.template, template);

  const dirty = new Set();
  let saveTimer = null;
  function scheduleSave(...keys) {
    keys.forEach((k) => dirty.add(k));
    if (keys.includes('draft') && draft) draft.updatedAt = new Date().toISOString();
    setSaveState('…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 300);
  }
  function flushSave() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!dirty.size) return;
    const data = { template, draft, history, settings };
    let ok = true;
    for (const k of dirty) ok = store.set(K[k], data[k]) && ok;
    dirty.clear();
    setSaveState(ok ? 'Сохранено ✓' : 'Не сохранено!');
  }
  window.addEventListener('pagehide', flushSave);
  window.addEventListener('beforeunload', flushSave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSave();
  });

  /* =====================================================================
   * 3. ВСПОМОГАТЕЛЬНОЕ
   * ===================================================================== */
  const $ = (sel, root) => (root || document).querySelector(sel);

  /** Создание DOM-элементов без innerHTML (защита от XSS в названиях). */
  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else if (k === 'dataset') Object.assign(node.dataset, v);
        else if (v === true) node.setAttribute(k, '');
        else node.setAttribute(k, v);
      }
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      node.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  function todayISO() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function dmy(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    return m ? m[3] + '.' + m[2] + '.' + m[1] : String(iso || '');
  }
  function dateTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const p = (n) => String(n).padStart(2, '0');
    return p(d.getDate()) + '.' + p(d.getMonth() + 1) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function setSaveState(text) {
    const s = $('#save-state');
    if (s) s.textContent = text;
  }

  /* ----- Всплывающие сообщения (с кнопкой «Отменить») ----- */
  function toast(message, opts) {
    opts = opts || {};
    const root = $('#toast-root');
    const t = el('div', { class: 'toast', role: 'status' }, el('span', { class: 'toast-msg', text: message }));
    let timer = null;
    const close = () => { clearTimeout(timer); t.remove(); };
    if (opts.action) {
      t.append(el('button', {
        type: 'button', class: 'toast-btn', text: opts.action,
        onclick: () => { close(); opts.onAction && opts.onAction(); }
      }));
    }
    // одновременно держим не больше 3 сообщений
    while (root.children.length >= 3) root.firstChild.remove();
    root.append(t);
    timer = setTimeout(() => { close(); opts.onExpire && opts.onExpire(); }, opts.timeout || 3000);
    return close;
  }

  /* ----- Модальные окна (вместо confirm/alert/prompt) ----- */
  function openModal(build) {
    const root = $('#modal-root');
    const backdrop = el('div', { class: 'modal-backdrop' });
    const box = el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' });
    const close = () => { backdrop.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
    document.addEventListener('keydown', onKey);
    build(box, close);
    backdrop.append(box);
    root.append(backdrop);
    const first = box.querySelector('[autofocus]');
    if (first) setTimeout(() => first.focus(), 50);
    return close;
  }

  function confirmModal(title, text, okText, onOk, danger) {
    openModal((box, close) => {
      box.append(
        el('h2', { text: title }),
        text ? el('p', { text: text }) : null,
        el('div', { class: 'modal-actions' },
          el('button', {
            type: 'button', class: 'btn btn-big ' + (danger ? 'btn-danger' : 'btn-primary'), text: okText,
            onclick: () => { close(); onOk(); }
          }),
          el('button', { type: 'button', class: 'btn btn-big', text: 'Отмена', onclick: close })
        )
      );
    });
  }

  /* =====================================================================
   * 4. ПЕРЕСЧЁТ: модель
   * ===================================================================== */
  function newCount() {
    return {
      id: uid('c'),
      date: todayISO(),
      organization: settings.organization,
      warehouse: settings.warehouse,
      author: settings.author,
      status: 'draft',
      values: {},
      extraItems: [],
      hidden: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
  }

  /** Порядок групп определяется минимальным order позиции в группе. */
  function groupRank(list) {
    const rank = new Map();
    template.concat(list || []).slice().sort((a, b) => a.order - b.order)
      .forEach((i) => { if (!rank.has(i.group)) rank.set(i.group, rank.size); });
    return rank;
  }
  function sortItems(list) {
    const rank = groupRank(list);
    return list.slice().sort((a, b) =>
      (rank.get(a.group) - rank.get(b.group)) || (a.order - b.order) || a.name.localeCompare(b.name, 'ru'));
  }

  /** Позиции, участвующие в пересчёте. Для завершённого — «снимок» на момент завершения. */
  function countItems(c) {
    if (c.snapshot) return c.snapshot;
    const hidden = new Set(c.hidden || []);
    const list = template.filter((i) => i.active !== false && !hidden.has(i.id))
      .concat((c.extraItems || []).filter((i) => !hidden.has(i.id)));
    return sortItems(list);
  }

  function isFilled(entry) {
    return !!entry && entry.value != null && String(entry.input || '').trim() !== '';
  }

  function allGroups() {
    const groups = [];
    const seen = new Set();
    sortItems(template.concat(draft ? draft.extraItems : [])).forEach((i) => {
      if (!seen.has(i.group)) { seen.add(i.group); groups.push(i.group); }
    });
    return groups;
  }

  /* ----- «В прошлый раз» — последний завершённый пересчёт ----- */
  let lastCache = null;
  function lastValues() {
    if (lastCache) return lastCache;
    const done = history.filter((c) => c.status === 'done')
      .sort((a, b) => (b.date.localeCompare(a.date)) || String(b.finishedAt || '').localeCompare(String(a.finishedAt || '')));
    const byId = new Map();
    const byName = new Map();
    const last = done[0];
    if (last) {
      const items = countItems(last);
      for (const it of items) {
        const e = last.values[it.id];
        if (isFilled(e)) {
          byId.set(it.id, e.value);
          byName.set(normalize(it.name), e.value);
        }
      }
    }
    lastCache = { byId, byName };
    return lastCache;
  }
  function lastValueFor(item) {
    const lv = lastValues();
    if (lv.byId.has(item.id)) return lv.byId.get(item.id);
    const n = normalize(item.name);
    return lv.byName.has(n) ? lv.byName.get(n) : null;
  }

  /* =====================================================================
   * 5. ЭКРАН ПЕРЕСЧЁТА
   * ===================================================================== */
  const ui = {
    filter: 'all',     // 'all' | 'empty' | 'g:<группа>'
    query: '',
    rows: new Map(),   // id -> {item, row, input, info, tareBtn}
    countDirty: true,
    screen: 'count'
  };

  function itemById(id) {
    if (!draft) return null;
    return template.find((i) => i.id === id) || draft.extraItems.find((i) => i.id === id) || null;
  }

  function renderCount() {
    ui.countDirty = false;
    const list = $('#count-list');
    list.textContent = '';
    ui.rows.clear();
    const hasDraft = !!draft;
    $('#count-empty').hidden = hasDraft;
    $('#doc-head').hidden = !hasDraft;
    $('#sticky-bar').hidden = !hasDraft;
    $('#count-footer').hidden = !hasDraft;
    if (!hasDraft) { $('#no-results').hidden = true; return; }

    $('#f-date').value = draft.date;
    $('#f-warehouse').value = draft.warehouse;
    $('#f-author').value = draft.author;

    const items = countItems(draft);
    let curGroup = null;
    let section = null;
    const frag = document.createDocumentFragment();
    for (const it of items) {
      if (it.group !== curGroup) {
        curGroup = it.group;
        section = el('section', { class: 'group', dataset: { group: it.group } },
          el('h2', { class: 'group-h' }, el('span', { text: it.group }), el('span', { class: 'group-count' })));
        frag.append(section);
      }
      section.append(buildRow(it));
    }
    list.append(frag);
    renderChips();
    applyFilter();
    updateProgress();
  }

  function buildRow(it) {
    const entry = draft.values[it.id];
    const piece = it.unit === 'шт' || it.unit === 'порц';
    const isExtra = draft.extraItems.some((x) => x.id === it.id);
    const input = el('input', {
      class: 'qty', type: 'text', inputmode: 'decimal', enterkeyhint: 'next',
      autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false',
      placeholder: 'не считали', 'aria-label': it.name + ', ' + it.unit, dataset: { role: 'qty' }
    });
    input.value = entry ? entry.input : '';

    const ctrl = el('div', { class: 'item-ctrl' });
    if (piece) {
      ctrl.append(
        el('button', { type: 'button', class: 'qbtn', dataset: { act: 'dec' }, 'aria-label': 'Минус один', text: '−1' }),
        input,
        el('button', { type: 'button', class: 'qbtn', dataset: { act: 'inc' }, 'aria-label': 'Плюс один', text: '+1' })
      );
    } else {
      ctrl.append(
        input,
        el('button', { type: 'button', class: 'qbtn', dataset: { act: 'frac', v: '0.25' }, 'aria-label': 'Добавить четверть', text: '+¼' }),
        el('button', { type: 'button', class: 'qbtn', dataset: { act: 'frac', v: '0.5' }, 'aria-label': 'Добавить половину', text: '+½' }),
        el('button', { type: 'button', class: 'qbtn', dataset: { act: 'frac', v: '0.75' }, 'aria-label': 'Добавить три четверти', text: '+¾' })
      );
    }
    ctrl.append(el('button', { type: 'button', class: 'qbtn zero', dataset: { act: 'zero' }, 'aria-label': 'Ноль', text: '0' }));

    let tareBtn = null;
    let tareRow = null;
    if (it.tare > 0) {
      tareBtn = el('button', { type: 'button', class: 'qbtn', dataset: { act: 'tare' } });
      tareRow = el('div', { class: 'item-tare' }, tareBtn,
        el('span', { class: 'hint', text: 'тара ' + formatNum(it.tare) + ' кг' }));
    }

    const info = el('div', { class: 'item-info' });
    const inner = el('div', { class: 'item-inner' },
      el('div', { class: 'item-head' },
        el('div', { class: 'item-name' }, it.name, isExtra ? el('span', { class: 'item-tag', text: '· только в этом' }) : null),
        el('span', { class: 'item-unit', text: it.unit }),
        el('button', { type: 'button', class: 'item-del', dataset: { act: 'del' }, 'aria-label': 'Убрать из пересчёта', title: 'Убрать из пересчёта', text: '✕' })
      ),
      ctrl, tareRow, info
    );
    const row = el('div', { class: 'item', dataset: { id: it.id } },
      el('div', { class: 'item-swipe-bg', 'aria-hidden': 'true', text: 'Убрать' }), inner);
    ui.rows.set(it.id, { item: it, row, input, info, tareBtn, norm: normalize(it.name + ' ' + it.group) });
    updateRowInfo(it.id);
    return row;
  }

  function computeEntry(it, inputStr, tareMode) {
    const r = parseExpr(inputStr);
    if (r.ok && r.empty) return tareMode ? { input: '', value: null, tareMode: true } : null;
    const entry = { input: inputStr, value: null };
    if (tareMode) entry.tareMode = true;
    if (r.ok) {
      if (tareMode && it.tare > 0) {
        entry.gross = r.value;
        const net = round6(r.value - it.tare);
        entry.value = net >= 0 ? net : null;
      } else {
        entry.value = r.value >= 0 ? r.value : null;
      }
    }
    return entry;
  }

  function setValue(id, inputStr, opts) {
    const r = ui.rows.get(id);
    if (!r || !draft) return;
    const prev = draft.values[id];
    const tareMode = opts && 'tareMode' in opts ? opts.tareMode : !!(prev && prev.tareMode);
    const entry = computeEntry(r.item, inputStr, tareMode);
    if (entry) draft.values[id] = entry; else delete draft.values[id];
    if (r.input.value !== inputStr) r.input.value = inputStr;
    updateRowInfo(id);
    updateProgress();
    scheduleSave('draft');
  }

  function updateRowInfo(id) {
    const r = ui.rows.get(id);
    if (!r) return;
    const it = r.item;
    const entry = draft.values[id];
    const info = r.info;
    info.textContent = '';
    let hasError = false;
    const tareMode = !!(entry && entry.tareMode);

    if (r.tareBtn) {
      r.tareBtn.textContent = tareMode ? '✓ Брутто (с тарой)' : 'Брутто (с тарой)';
      r.tareBtn.classList.toggle('tare-on', tareMode);
      r.tareBtn.setAttribute('aria-pressed', tareMode ? 'true' : 'false');
      r.input.placeholder = tareMode ? 'вес с тарой' : 'не считали';
    }

    const inputStr = entry ? String(entry.input || '') : '';
    if (inputStr.trim()) {
      const p = parseExpr(inputStr);
      if (!p.ok) {
        if (p.incomplete) info.append(el('span', { text: '… ' + p.error.toLowerCase() }));
        else { hasError = true; info.append(el('span', { class: 'info-error', text: '⚠ ' + p.error })); }
      } else if (tareMode && it.tare > 0) {
        if (entry.value == null) {
          hasError = true;
          info.append(el('span', { class: 'info-error', text: '⚠ Брутто ' + formatNum(p.value) + ' меньше веса тары ' + formatNum(it.tare) }));
        } else {
          info.append(el('span', { class: 'info-result',
            text: 'брутто ' + formatNum(p.value) + ' − тара ' + formatNum(it.tare) + ' = нетто ' + formatNum(entry.value) + ' ' + it.unit }));
        }
      } else if (p.value < 0) {
        hasError = true;
        info.append(el('span', { class: 'info-error', text: '⚠ Остаток не может быть отрицательным' }));
      } else if (!/^\s*\d+([.,]\d*)?\s*$/.test(inputStr)) {
        info.append(el('span', { class: 'info-result', text: '= ' + formatNum(p.value) + ' ' + it.unit }));
      }
    }

    const last = lastValueFor(it);
    if (last != null) info.append(el('span', { text: 'в прошлый раз: ' + formatNum(last) + ' ' + it.unit }));
    if (last != null && isFilled(entry) && last > 0 && entry.value > 0) {
      const ratio = entry.value / last;
      if (ratio > 5 || ratio < 0.2) {
        info.append(el('span', { class: 'info-warn', text: 'Отличается от прошлого больше чем в 5 раз — проверьте, нет ли опечатки' }));
      }
    }

    r.row.classList.toggle('has-error', hasError);
    r.row.classList.toggle('filled', isFilled(entry));
  }

  function updateProgress() {
    if (!draft) return;
    let filled = 0;
    let total = 0;
    for (const [id] of ui.rows) {
      total++;
      if (isFilled(draft.values[id])) filled++;
    }
    $('#progress-text').textContent = 'Заполнено ' + filled + ' из ' + total;
    $('#progress-bar').style.width = (total ? Math.round(filled / total * 100) : 0) + '%';
    const emptyChip = $('#chips [data-filter="empty"]');
    if (emptyChip) emptyChip.textContent = 'Незаполненные (' + (total - filled) + ')';
    // счётчики в заголовках групп
    document.querySelectorAll('#count-list .group').forEach((sec) => {
      let t = 0; let f = 0;
      sec.querySelectorAll('.item').forEach((row) => { t++; if (isFilled(draft.values[row.dataset.id])) f++; });
      const c = sec.querySelector('.group-count');
      if (c) c.textContent = f + '/' + t;
    });
  }

  /* ----- Поиск и фильтры ----- */
  function renderChips() {
    const chips = $('#chips');
    chips.textContent = '';
    const groups = [];
    const seen = new Set();
    for (const [, r] of ui.rows) if (!seen.has(r.item.group)) { seen.add(r.item.group); groups.push(r.item.group); }
    if (ui.filter.startsWith('g:') && !seen.has(ui.filter.slice(2))) ui.filter = 'all';
    const mk = (filter, text) => el('button', {
      type: 'button', class: 'chip' + (ui.filter === filter ? ' active' : ''), dataset: { filter },
      'aria-pressed': ui.filter === filter ? 'true' : 'false', text
    });
    chips.append(mk('all', 'Все'), mk('empty', 'Незаполненные'));
    groups.forEach((g) => chips.append(mk('g:' + g, g)));
  }

  function applyFilter() {
    const q = ui.query;
    let any = false;
    const groupFilter = ui.filter.startsWith('g:') ? ui.filter.slice(2) : null;
    for (const [id, r] of ui.rows) {
      let show = !q || matchesQuery(r.norm, q);
      if (show && ui.filter === 'empty') show = !isFilled(draft.values[id]);
      if (show && groupFilter !== null) show = r.item.group === groupFilter;
      r.row.hidden = !show;
      if (show) any = true;
    }
    document.querySelectorAll('#count-list .group').forEach((sec) => {
      sec.hidden = !sec.querySelector('.item:not([hidden])');
    });
    $('#no-results').hidden = any || !draft;
    $('#search-clear').hidden = !q;
  }

  function focusNext(fromId) {
    const visible = [...ui.rows.values()].filter((r) => !r.row.hidden);
    const idx = visible.findIndex((r) => r.item.id === fromId);
    const order = visible.slice(idx + 1).concat(visible.slice(0, Math.max(idx, 0)));
    const target = order.find((r) => !isFilled(draft.values[r.item.id]));
    if (target) {
      target.input.focus({ preventScroll: true });
      target.row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } else {
      const cur = ui.rows.get(fromId);
      if (cur) cur.input.blur();
      toast('Все показанные позиции заполнены ✓');
    }
  }

  /* ----- Панель + − × ÷ ( ) «Далее» (на iPhone цифровая клавиатура без знаков) ----- */
  const opsbar = $('#opsbar');
  let opsTarget = null;
  function showOps(id) {
    const r = ui.rows.get(id);
    if (!r) return;
    opsTarget = id;
    r.row.querySelector('.item-inner').append(opsbar);
    opsbar.hidden = false;
  }
  function hideOps() {
    opsbar.hidden = true;
    opsTarget = null;
  }
  // не даём кнопкам панели забирать фокус у поля (иначе спрячется клавиатура)
  ['pointerdown', 'mousedown', 'touchstart'].forEach((ev) =>
    opsbar.addEventListener(ev, (e) => { if (e.target.closest('button')) e.preventDefault(); }, { passive: false }));
  opsbar.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !opsTarget) return;
    const r = ui.rows.get(opsTarget);
    if (!r) return;
    if (b.dataset.op === 'next') { focusNext(opsTarget); return; }
    const inp = r.input;
    const s = inp.value;
    const a = inp.selectionStart == null ? s.length : inp.selectionStart;
    const z = inp.selectionEnd == null ? s.length : inp.selectionEnd;
    const ins = b.dataset.op;
    const nv = s.slice(0, a) + ins + s.slice(z);
    setValue(opsTarget, nv);
    inp.focus();
    try { inp.setSelectionRange(a + ins.length, a + ins.length); } catch (err) { /* ignore */ }
  });

  /* ----- События списка (делегирование) ----- */
  const countList = $('#count-list');
  countList.addEventListener('input', (e) => {
    const inp = e.target.closest('input.qty');
    if (!inp) return;
    const id = inp.closest('.item').dataset.id;
    setValue(id, inp.value);
  });
  countList.addEventListener('keydown', (e) => {
    const inp = e.target.closest('input.qty');
    if (!inp) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      focusNext(inp.closest('.item').dataset.id);
    }
  });
  countList.addEventListener('focusin', (e) => {
    const inp = e.target.closest('input.qty');
    if (inp) showOps(inp.closest('.item').dataset.id);
  });
  countList.addEventListener('focusout', (e) => {
    const inp = e.target.closest('input.qty');
    if (!inp) return;
    setTimeout(() => {
      const a = document.activeElement;
      if (!a || !a.classList || !a.classList.contains('qty')) hideOps();
    }, 150);
  });
  countList.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const id = b.closest('.item').dataset.id;
    const r = ui.rows.get(id);
    if (!r) return;
    const entry = draft.values[id];
    const act = b.dataset.act;
    if (act === 'del') { removeFromCount(id); return; }
    if (act === 'zero') { setValue(id, '0', { tareMode: false }); return; }
    if (act === 'tare') { setValue(id, r.input.value, { tareMode: !(entry && entry.tareMode) }); return; }
    if (act === 'inc' || act === 'dec') {
      const cur = isFilled(entry) ? entry.value : 0;
      const p = parseExpr(r.input.value);
      if (r.input.value.trim() && !p.ok) { toast('Сначала исправьте значение в поле'); return; }
      const nv = Math.max(0, round6(cur + (act === 'inc' ? 1 : -1)));
      setValue(id, formatNum(nv), { tareMode: false });
      return;
    }
    if (act === 'frac') {
      const add = formatNum(parseFloat(b.dataset.v));
      const s = r.input.value.trim();
      if (!s) { setValue(id, add); return; }
      const p = parseExpr(s);
      if (!p.ok) { toast('Сначала исправьте значение в поле'); return; }
      setValue(id, s + '+' + add);
    }
  });

  /* ----- Свайп влево — убрать позицию из пересчёта ----- */
  (function setupSwipe() {
    let sx = 0; let sy = 0; let row = null; let inner = null; let dx = 0; let active = false;
    countList.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1 || e.target.closest('input, button')) { row = null; return; }
      row = e.target.closest('.item');
      if (!row) return;
      inner = row.querySelector('.item-inner');
      sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; active = false;
    }, { passive: true });
    countList.addEventListener('touchmove', (e) => {
      if (!row) return;
      const mx = e.touches[0].clientX - sx;
      const my = e.touches[0].clientY - sy;
      if (!active) {
        if (Math.abs(my) > 10) { row = null; return; }
        if (mx < -12 && Math.abs(mx) > Math.abs(my) * 1.5) { active = true; row.classList.add('swiping'); }
        else return;
      }
      dx = Math.min(0, mx);
      inner.style.transform = 'translateX(' + dx + 'px)';
    }, { passive: true });
    const end = () => {
      if (!row) return;
      const r = row; const i = inner;
      r.classList.remove('swiping');
      if (active && dx < -Math.min(120, r.offsetWidth * 0.35)) {
        i.style.transform = 'translateX(-100%)';
        setTimeout(() => removeFromCount(r.dataset.id), 120);
      } else {
        i.style.transform = '';
      }
      row = null; active = false;
    };
    countList.addEventListener('touchend', end);
    countList.addEventListener('touchcancel', end);
  })();

  /* ----- Удаление из пересчёта с «Отменить» (шаблон не трогаем) ----- */
  function removeFromCount(id) {
    const it = itemById(id);
    if (!it || !draft) return;
    const value = draft.values[id];
    const extraIdx = draft.extraItems.findIndex((x) => x.id === id);
    const extraItem = extraIdx >= 0 ? draft.extraItems[extraIdx] : null;
    if (extraItem) draft.extraItems.splice(extraIdx, 1);
    else if (!draft.hidden.includes(id)) draft.hidden.push(id);
    delete draft.values[id];
    scheduleSave('draft');

    const r = ui.rows.get(id);
    if (r) {
      if (opsTarget === id) { hideOps(); document.body.append(opsbar); }
      const sec = r.row.closest('.group');
      r.row.remove();
      ui.rows.delete(id);
      if (sec && !sec.querySelector('.item')) sec.remove();
    }
    renderChips();
    applyFilter();
    updateProgress();

    const draftId = draft.id;
    toast('«' + it.name + '» убрана из пересчёта', {
      action: 'Отменить',
      timeout: 5000,
      onAction: () => {
        if (!draft || draft.id !== draftId) return;
        if (extraItem) draft.extraItems.splice(Math.min(extraIdx, draft.extraItems.length), 0, extraItem);
        else draft.hidden = draft.hidden.filter((h) => h !== id);
        if (value) draft.values[id] = value;
        scheduleSave('draft');
        renderCount();
        const nr = ui.rows.get(id);
        if (nr) nr.row.scrollIntoView({ block: 'center' });
      }
    });
  }

  /* ----- Шапка документа ----- */
  $('#f-date').addEventListener('change', (e) => {
    if (!draft) return;
    draft.date = e.target.value || todayISO();
    scheduleSave('draft');
  });
  $('#f-warehouse').addEventListener('input', (e) => {
    if (!draft) return;
    draft.warehouse = e.target.value;
    scheduleSave('draft');
  });
  $('#f-author').addEventListener('input', (e) => {
    if (!draft) return;
    draft.author = e.target.value;
    settings.author = e.target.value; // запомним ФИО для следующих пересчётов
    scheduleSave('draft', 'settings');
  });

  $('#search').addEventListener('input', (e) => { ui.query = e.target.value; applyFilter(); });
  $('#search').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  $('#search-clear').addEventListener('click', () => {
    $('#search').value = ''; ui.query = ''; applyFilter(); $('#search').focus();
  });
  $('#chips').addEventListener('click', (e) => {
    const c = e.target.closest('.chip');
    if (!c) return;
    ui.filter = c.dataset.filter;
    $('#chips').querySelectorAll('.chip').forEach((x) => {
      x.classList.toggle('active', x === c);
      x.setAttribute('aria-pressed', x === c ? 'true' : 'false');
    });
    applyFilter();
    const head = $('#sticky-bar');
    const top = head.getBoundingClientRect().top + window.scrollY;
    if (window.scrollY > top) window.scrollTo({ top: top });
  });

  // высота закреплённой панели — отступ для липких заголовков групп
  const stickyBar = $('#sticky-bar');
  const setStick = () => document.documentElement.style.setProperty('--stick', stickyBar.offsetHeight + 'px');
  if ('ResizeObserver' in window) new ResizeObserver(setStick).observe(stickyBar);
  window.addEventListener('resize', setStick);

  /* ----- Начать / завершить пересчёт ----- */
  $('#btn-new-count').addEventListener('click', () => {
    draft = newCount();
    scheduleSave('draft');
    ui.filter = 'all'; ui.query = ''; $('#search').value = '';
    renderCount();
    window.scrollTo({ top: 0 });
  });

  $('#btn-finish').addEventListener('click', () => {
    if (!draft) return;
    flushSave();
    const items = countItems(draft);
    const empty = items.filter((i) => !isFilled(draft.values[i.id])).length;
    const errors = items.filter((i) => { const e = draft.values[i.id]; return e && String(e.input || '').trim() && e.value == null; }).length;
    let text = 'Пересчёт от ' + dmy(draft.date) + ' уйдёт в историю, его можно будет выгрузить.';
    if (empty) text += ' Не заполнено позиций: ' + empty + ' — в бланке они будут пустыми.';
    if (errors) text += ' С ошибкой ввода: ' + errors + '.';
    confirmModal('Завершить пересчёт?', text, 'Завершить', finishCount);
  });

  function finishCount() {
    if (!draft) return;
    const c = draft;
    c.snapshot = countItems(c).map((i) => clone(i));
    c.status = 'done';
    c.finishedAt = new Date().toISOString();
    c.organization = c.organization || settings.organization;
    if (c.warehouse) settings.warehouse = settings.warehouse || c.warehouse;
    history.push(c);
    draft = null;
    lastCache = null;
    scheduleSave('draft', 'history', 'settings');
    flushSave();
    hideOps();
    document.body.append(opsbar);
    renderCount();
    renderHistory();
    window.scrollTo({ top: 0 });
    toast('Пересчёт завершён и сохранён в истории', {
      action: 'Выгрузить', timeout: 6000, onAction: () => exportSheet(c)
    });
    syncToCloud(c).catch(() => { /* этап 2 */ });
  }

  /* ----- Добавление позиции ----- */
  function itemForm(box, opts) {
    // opts: {title, item?, showScope, defaultGroup, onSave(data), onDelete?}
    const it = opts.item || {};
    const groups = opts.groups || allGroups();
    let unit = it.unit || 'кг';
    const nameInput = el('input', { type: 'text', value: it.name || '', autocomplete: 'off', autofocus: !opts.item });
    const groupSel = el('select', null,
      groups.map((g) => el('option', { value: g, text: g })),
      el('option', { value: '__new__', text: '＋ Новая группа…' }));
    const defGroup = it.group || opts.defaultGroup;
    if (defGroup && groups.includes(defGroup)) groupSel.value = defGroup;
    else if (!groups.length) groupSel.value = '__new__';
    const newGroupInput = el('input', { type: 'text', placeholder: 'Название новой группы', autocomplete: 'off' });
    const newGroupFld = el('label', { class: 'fld' }, el('span', { text: 'Новая группа' }), newGroupInput);
    newGroupFld.hidden = groupSel.value !== '__new__';
    groupSel.addEventListener('change', () => {
      newGroupFld.hidden = groupSel.value !== '__new__';
      if (!newGroupFld.hidden) newGroupInput.focus();
    });
    const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Единица измерения' },
      UNITS.map((u) => el('button', {
        type: 'button', class: u === unit ? 'active' : '', text: u, dataset: { u },
        onclick: (e) => {
          unit = u;
          seg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === e.currentTarget));
        }
      })));
    const tareInput = el('input', { type: 'text', inputmode: 'decimal', placeholder: 'например 0,45', value: it.tare ? formatNum(it.tare) : '', autocomplete: 'off' });
    const activeCb = el('input', { type: 'checkbox' });
    activeCb.checked = it.active !== false;
    const err = el('div', { class: 'err-text', role: 'alert' });

    let scopeTpl = null;
    let scopeOnly = null;
    if (opts.showScope) {
      scopeOnly = el('input', { type: 'radio', name: 'scope', value: 'count' });
      scopeTpl = el('input', { type: 'radio', name: 'scope', value: 'template' });
      scopeOnly.checked = true;
    }

    box.append(
      el('h2', { text: opts.title }),
      el('label', { class: 'fld' }, el('span', { text: 'Название' }), nameInput),
      el('label', { class: 'fld' }, el('span', { text: 'Группа' }), groupSel),
      newGroupFld,
      el('div', { class: 'fld' }, el('span', { text: 'Ед. изм.' }), seg),
      opts.showTare ? el('label', { class: 'fld' }, el('span', { text: 'Вес тары, кг (необязательно)' }), tareInput) : null,
      opts.showActive ? el('label', { class: 'check' }, activeCb, el('span', { text: 'Показывать в пересчёте' })) : null,
      opts.showScope ? el('div', { class: 'fld' }, el('span', { text: 'Куда добавить?' }),
        el('div', { class: 'radio-list' },
          el('label', null, scopeOnly, el('span', { text: 'Только в этот пересчёт' })),
          el('label', null, scopeTpl, el('span', { text: 'В общий список (и в этот пересчёт)' })))) : null,
      err
    );

    const actions = el('div', { class: 'modal-actions' });
    actions.append(el('button', {
      type: 'button', class: 'btn btn-big btn-primary', text: opts.saveText || 'Сохранить',
      onclick: () => {
        const name = nameInput.value.trim().replace(/\s+/g, ' ');
        const group = groupSel.value === '__new__' ? newGroupInput.value.trim().replace(/\s+/g, ' ') : groupSel.value;
        if (!name) { err.textContent = 'Введите название'; nameInput.focus(); return; }
        if (!group) { err.textContent = 'Введите название группы'; newGroupInput.focus(); return; }
        let tare;
        if (opts.showTare && tareInput.value.trim()) {
          const p = parseExpr(tareInput.value);
          if (!p.ok || p.value < 0) { err.textContent = 'Вес тары: введите число, например 0,45'; tareInput.focus(); return; }
          tare = p.value || undefined;
        }
        const dup = (opts.existing || []).find((x) => x.id !== it.id && normalize(x.name) === normalize(name) && x.group === group);
        if (dup) { err.textContent = 'Такая позиция уже есть в группе «' + group + '»'; return; }
        opts.onSave({ name, group, unit, tare, active: activeCb.checked, scope: scopeTpl && scopeTpl.checked ? 'template' : 'count' });
      }
    }));
    if (opts.onDelete) actions.append(el('button', { type: 'button', class: 'btn btn-big btn-danger-outline', text: 'Удалить из списка', onclick: opts.onDelete }));
    actions.append(el('button', { type: 'button', class: 'btn btn-big', text: 'Отмена', onclick: opts.onCancel }));
    box.append(actions);
  }

  /** Порядок для новой позиции: в конец её группы (или новая группа — в конец списка). */
  function orderForNew(group, pool) {
    const inGroup = pool.filter((i) => i.group === group);
    if (inGroup.length) return Math.max(...inGroup.map((i) => i.order)) + 0.5;
    return (pool.length ? Math.max(...pool.map((i) => i.order)) : 0) + 10;
  }
  function renumberTemplate() {
    sortItems(template).forEach((i, idx) => { i.order = (idx + 1) * 10; });
  }

  $('#btn-add-item').addEventListener('click', () => {
    if (!draft) return;
    const defaultGroup = ui.filter.startsWith('g:') ? ui.filter.slice(2) : null;
    openModal((box, close) => itemForm(box, {
      title: 'Добавить позицию',
      showScope: true,
      defaultGroup,
      saveText: 'Добавить',
      existing: countItems(draft),
      onCancel: close,
      onSave: (d) => {
        let id;
        if (d.scope === 'template') {
          const item = { id: uid('t'), group: d.group, name: d.name, unit: d.unit, order: orderForNew(d.group, template), active: true };
          template.push(item);
          renumberTemplate();
          id = item.id;
          ui.tplDirty = true;
          scheduleSave('template');
        } else {
          const pool = template.concat(draft.extraItems);
          const item = { id: uid('x'), group: d.group, name: d.name, unit: d.unit, order: orderForNew(d.group, pool), active: true };
          draft.extraItems.push(item);
          id = item.id;
          scheduleSave('draft');
        }
        close();
        ui.query = ''; $('#search').value = '';
        if (ui.filter !== 'all' && ui.filter !== 'g:' + d.group) ui.filter = 'all';
        renderCount();
        const r = ui.rows.get(id);
        if (r) {
          r.row.scrollIntoView({ block: 'center' });
          r.input.focus({ preventScroll: true });
        }
        toast(d.scope === 'template' ? 'Добавлено в общий список' : 'Добавлено только в этот пересчёт');
      }
    }));
  });

  /* =====================================================================
   * 6. ЭКРАН «СПИСОК ПОЗИЦИЙ» (шаблон)
   * ===================================================================== */
  let tplQuery = '';
  function renderTemplate() {
    ui.tplDirty = false;
    const root = $('#tpl-list');
    root.textContent = '';
    const sorted = sortItems(template);
    const active = template.filter((i) => i.active !== false).length;
    $('#tpl-stats').textContent = 'Всего: ' + template.length + ' · в пересчёте: ' + active + ' · скрыто: ' + (template.length - active);

    const groups = [];
    const byGroup = new Map();
    sorted.forEach((i) => {
      if (!byGroup.has(i.group)) { byGroup.set(i.group, []); groups.push(i.group); }
      byGroup.get(i.group).push(i);
    });
    const frag = document.createDocumentFragment();
    groups.forEach((g, gi) => {
      const items = byGroup.get(g).filter((i) => !tplQuery || matchesQuery(normalize(i.name + ' ' + i.group), tplQuery));
      if (!items.length) return;
      const sec = el('section', { class: 'tpl-group card', dataset: { group: g } },
        el('div', { class: 'tpl-group-h' },
          el('span', { class: 'g-name', text: g }),
          el('button', { type: 'button', class: 'ibtn', 'aria-label': 'Группу выше', disabled: gi === 0 || !!tplQuery, dataset: { gact: 'up', g }, text: '↑' }),
          el('button', { type: 'button', class: 'ibtn', 'aria-label': 'Группу ниже', disabled: gi === groups.length - 1 || !!tplQuery, dataset: { gact: 'down', g }, text: '↓' })
        ));
      const all = byGroup.get(g);
      items.forEach((i) => {
        const idx = all.indexOf(i);
        const meta = [i.unit];
        if (i.tare) meta.push('тара ' + formatNum(i.tare) + ' кг');
        if (i.active === false) meta.push('скрыта');
        sec.append(el('div', { class: 'tpl-item' + (i.active === false ? ' inactive' : ''), dataset: { id: i.id } },
          el('button', { type: 'button', class: 'ibtn drag-handle', 'aria-label': 'Перетащить', title: 'Перетащить', disabled: !!tplQuery, dataset: { act: 'drag' }, text: '⠿' }),
          el('div', { class: 'tpl-main' }, el('div', { class: 'tpl-name', text: i.name }), el('div', { class: 'tpl-meta', text: meta.join(' · ') })),
          el('button', { type: 'button', class: 'ibtn', 'aria-label': 'Выше', disabled: idx === 0 || !!tplQuery, dataset: { act: 'up' }, text: '↑' }),
          el('button', { type: 'button', class: 'ibtn', 'aria-label': 'Ниже', disabled: idx === all.length - 1 || !!tplQuery, dataset: { act: 'down' }, text: '↓' }),
          el('button', { type: 'button', class: 'ibtn', 'aria-label': i.active === false ? 'Вернуть в пересчёт' : 'Скрыть', title: i.active === false ? 'Вернуть' : 'Скрыть', dataset: { act: 'toggle' }, text: i.active === false ? '↺' : '👁' }),
          el('button', { type: 'button', class: 'ibtn', 'aria-label': 'Изменить', dataset: { act: 'edit' }, text: '✎' })
        ));
      });
      frag.append(sec);
    });
    if (!frag.childNodes.length) frag.append(el('p', { class: 'no-results', text: 'Ничего не найдено' }));
    root.append(frag);
  }

  function templateChanged() {
    renumberTemplate();
    scheduleSave('template');
    ui.countDirty = true;
    renderTemplate();
  }

  function moveInGroup(id, dir) {
    const it = template.find((i) => i.id === id);
    if (!it) return;
    const inGroup = sortItems(template).filter((i) => i.group === it.group);
    const idx = inGroup.indexOf(it);
    const other = inGroup[idx + dir];
    if (!other) return;
    const t = it.order; it.order = other.order; other.order = t;
    templateChanged();
  }

  function moveGroup(g, dir) {
    const sorted = sortItems(template);
    const groups = [];
    sorted.forEach((i) => { if (!groups.includes(i.group)) groups.push(i.group); });
    const idx = groups.indexOf(g);
    const j = idx + dir;
    if (idx < 0 || j < 0 || j >= groups.length) return;
    [groups[idx], groups[j]] = [groups[j], groups[idx]];
    let n = 0;
    groups.forEach((gr) => sorted.filter((i) => i.group === gr).forEach((i) => { i.order = (++n) * 10; }));
    templateChanged();
  }

  function editTemplateItem(id) {
    const it = template.find((i) => i.id === id);
    if (!it) return;
    openModal((box, close) => itemForm(box, {
      title: 'Изменить позицию',
      item: it,
      showTare: true,
      showActive: true,
      existing: template,
      groups: [...new Set(sortItems(template).map((i) => i.group))],
      onCancel: close,
      onSave: (d) => {
        if (d.group !== it.group) it.order = orderForNew(d.group, template.filter((x) => x !== it));
        it.name = d.name; it.group = d.group; it.unit = d.unit; it.active = d.active;
        if (d.tare) it.tare = d.tare; else delete it.tare;
        close();
        templateChanged();
        toast('Сохранено');
      },
      onDelete: () => {
        close();
        const idx = template.indexOf(it);
        template.splice(idx, 1);
        templateChanged();
        toast('«' + it.name + '» удалена из списка', {
          action: 'Отменить', timeout: 5000,
          onAction: () => { template.splice(Math.min(idx, template.length), 0, it); templateChanged(); }
        });
      }
    }));
  }

  $('#tpl-list').addEventListener('click', (e) => {
    const gb = e.target.closest('button[data-gact]');
    if (gb) { moveGroup(gb.dataset.g, gb.dataset.gact === 'up' ? -1 : 1); return; }
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const id = b.closest('.tpl-item').dataset.id;
    const it = template.find((i) => i.id === id);
    if (!it) return;
    switch (b.dataset.act) {
      case 'up': moveInGroup(id, -1); break;
      case 'down': moveInGroup(id, 1); break;
      case 'edit': editTemplateItem(id); break;
      case 'toggle':
        it.active = it.active === false;
        templateChanged();
        toast(it.active ? '«' + it.name + '» снова в пересчёте' : '«' + it.name + '» скрыта', {
          action: 'Отменить', timeout: 5000,
          onAction: () => { it.active = !it.active; templateChanged(); }
        });
        break;
      default: break;
    }
  });

  // Перетаскивание за «⠿» (внутри группы)
  (function setupDrag() {
    const root = $('#tpl-list');
    let src = null; let over = null; let pid = null;
    root.addEventListener('pointerdown', (e) => {
      const h = e.target.closest('.drag-handle');
      if (!h || h.disabled) return;
      e.preventDefault();
      src = h.closest('.tpl-item');
      pid = e.pointerId;
      try { h.setPointerCapture(pid); } catch (err) { /* ignore */ }
      src.classList.add('drag-src');
    });
    root.addEventListener('pointermove', (e) => {
      if (!src || e.pointerId !== pid) return;
      e.preventDefault();
      const t = document.elementFromPoint(e.clientX, e.clientY);
      const row = t && t.closest('.tpl-item');
      if (over && over !== row) over.classList.remove('drag-over');
      over = null;
      if (row && row !== src && row.closest('.tpl-group') === src.closest('.tpl-group')) {
        over = row;
        row.classList.add('drag-over');
      }
      // автопрокрутка у краёв экрана
      if (e.clientY < 80) window.scrollBy(0, -12);
      else if (e.clientY > window.innerHeight - 100) window.scrollBy(0, 12);
    });
    const finish = () => {
      if (!src) return;
      src.classList.remove('drag-src');
      if (over) {
        over.classList.remove('drag-over');
        const a = template.find((i) => i.id === src.dataset.id);
        const b = template.find((i) => i.id === over.dataset.id);
        if (a && b) {
          const inGroup = sortItems(template).filter((i) => i.group === a.group && i !== a);
          inGroup.splice(inGroup.indexOf(b), 0, a);
          const orders = inGroup.map((i) => i.order).concat(a.order).sort((x, y) => x - y);
          inGroup.forEach((i, k) => { i.order = orders[k]; });
          templateChanged();
        }
      }
      src = null; over = null; pid = null;
    };
    root.addEventListener('pointerup', finish);
    root.addEventListener('pointercancel', finish);
  })();

  $('#tpl-search').addEventListener('input', (e) => { tplQuery = e.target.value; renderTemplate(); });
  $('#btn-tpl-add').addEventListener('click', () => {
    openModal((box, close) => itemForm(box, {
      title: 'Новая позиция в общем списке',
      showTare: true,
      existing: template,
      groups: [...new Set(sortItems(template).map((i) => i.group))],
      saveText: 'Добавить',
      onCancel: close,
      onSave: (d) => {
        const item = { id: uid('t'), group: d.group, name: d.name, unit: d.unit, order: orderForNew(d.group, template), active: true };
        if (d.tare) item.tare = d.tare;
        template.push(item);
        close();
        templateChanged();
        const row = document.querySelector('.tpl-item[data-id="' + item.id + '"]');
        if (row) row.scrollIntoView({ block: 'center' });
        toast('Добавлено в общий список');
      }
    }));
  });

  /* =====================================================================
   * 7. ИСТОРИЯ
   * ===================================================================== */
  function countStats(c) {
    const items = countItems(c);
    return { total: items.length, filled: items.filter((i) => isFilled(c.values[i.id])).length };
  }

  function renderHistory() {
    const root = $('#history-list');
    root.textContent = '';
    if (draft) {
      const s = countStats(draft);
      root.append(el('div', { class: 'card hist-card draft' },
        el('div', { class: 'hist-title' }, dmy(draft.date), el('span', { class: 'badge', text: 'черновик' })),
        el('div', { class: 'hist-meta', text: [draft.warehouse, draft.author].filter(Boolean).join(' · ') }),
        el('div', { class: 'hist-meta', text: 'Заполнено ' + s.filled + ' из ' + s.total }),
        el('div', { class: 'row-btns' },
          el('button', { type: 'button', class: 'btn btn-primary', text: 'Продолжить', onclick: () => showScreen('count') }),
          el('button', { type: 'button', class: 'btn', text: 'Выгрузить…', onclick: () => exportSheet(draft) }))
      ));
    }
    const list = history.slice().sort((a, b) => b.date.localeCompare(a.date) || String(b.finishedAt || '').localeCompare(String(a.finishedAt || '')));
    if (!list.length) {
      root.append(el('p', { class: 'no-results', text: 'Завершённых пересчётов пока нет' }));
      return;
    }
    list.forEach((c) => {
      const s = countStats(c);
      root.append(el('div', { class: 'card hist-card' },
        el('div', { class: 'hist-title', text: dmy(c.date) }),
        el('div', { class: 'hist-meta', text: [c.warehouse, c.author].filter(Boolean).join(' · ') }),
        el('div', { class: 'hist-meta', text: 'Заполнено ' + s.filled + ' из ' + s.total + (c.finishedAt ? ' · завершён ' + dateTime(c.finishedAt) : '') }),
        el('div', { class: 'row-btns' },
          el('button', { type: 'button', class: 'btn', text: 'Открыть', onclick: () => openView(c) }),
          el('button', { type: 'button', class: 'btn btn-primary', text: 'Выгрузить…', onclick: () => exportSheet(c) }),
          el('button', { type: 'button', class: 'btn btn-danger-outline', text: 'Удалить', onclick: () => deleteHistory(c) }))
      ));
    });
  }

  function deleteHistory(c) {
    const idx = history.indexOf(c);
    if (idx < 0) return;
    history.splice(idx, 1);
    lastCache = null; ui.countDirty = true;
    scheduleSave('history');
    renderHistory();
    toast('Пересчёт от ' + dmy(c.date) + ' удалён', {
      action: 'Отменить', timeout: 5000,
      onAction: () => {
        history.splice(Math.min(idx, history.length), 0, c);
        lastCache = null; ui.countDirty = true;
        scheduleSave('history');
        renderHistory();
      }
    });
  }

  let viewing = null;
  function openView(c) {
    viewing = c;
    $('#view-title').textContent = 'Пересчёт от ' + dmy(c.date);
    const s = countStats(c);
    $('#view-meta').textContent = [c.warehouse, c.author, 'заполнено ' + s.filled + ' из ' + s.total].filter(Boolean).join(' · ');
    const root = $('#view-list');
    root.textContent = '';
    let g = null; let sec = null;
    countItems(c).forEach((it) => {
      if (it.group !== g) {
        g = it.group;
        sec = el('section', { class: 'group' }, el('h2', { class: 'group-h', style: 'top:0' }, el('span', { text: g })));
        root.append(sec);
      }
      const e = c.values[it.id];
      const filled = isFilled(e);
      sec.append(el('div', { class: 'view-row' + (filled ? '' : ' empty') },
        el('span', { class: 'v-name', text: it.name }),
        el('span', { class: 'v-val', text: filled ? formatNum(e.value) + ' ' + it.unit : '—' })));
    });
    showScreen('view');
  }
  $('#btn-view-back').addEventListener('click', () => showScreen('history'));
  $('#btn-view-export').addEventListener('click', () => { if (viewing) exportSheet(viewing); });
  $('#btn-export-draft').addEventListener('click', () => { if (draft) { flushSave(); exportSheet(draft); } });

  /* =====================================================================
   * 8. ВЫГРУЗКА: XLSX (SheetJS, локально), CSV, «Поделиться»
   * ===================================================================== */
  const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  function sheetRows(c) {
    const rows = [
      ['Организация:', c.organization || settings.organization],
      [],
      ['Бланк инвентаризации'],
      ['На дату:', dmy(c.date)],
      ['Склад:', c.warehouse || ''],
      [],
      ['Группа', 'Наименование', 'Ед. изм.', 'Остаток фактический']
    ];
    countItems(c).forEach((it) => {
      const e = c.values[it.id];
      rows.push([it.group, it.name, it.unit, isFilled(e) ? e.value : null]);
    });
    rows.push([]);
    rows.push(['Инвентаризацию произвёл:', c.author || '', '', '____________________']);
    return rows;
  }

  function fileBase(c) {
    return 'Инвентаризация_Бар_' + (c.date || todayISO());
  }

  function buildXlsx(c) {
    if (!window.XLSX) throw new Error('Библиотека Excel не загрузилась');
    const rows = sheetRows(c);
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 30 }, { wch: 50 }, { wch: 9 }, { wch: 20 }];
    ws['!merges'] = [{ s: { r: 2, c: 0 }, e: { r: 2, c: 3 } }];
    const wb = XLSX.utils.book_new();
    wb.Props = { Title: 'Бланк инвентаризации', Author: c.author || '' };
    XLSX.utils.book_append_sheet(wb, ws, 'Инвентаризация');
    const data = XLSX.write(wb, { bookType: 'xlsx', type: 'array', compression: true });
    return new Blob([data], { type: XLSX_MIME });
  }

  function csvCell(v) {
    if (v == null) return '';
    const s = typeof v === 'number' ? formatNum(v, 6) : String(v);
    return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function buildCsv(c) {
    const text = sheetRows(c).map((r) => r.map(csvCell).join(';')).join('\r\n') + '\r\n';
    return new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' });
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: name, style: 'display:none' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  async function shareFile(blob, name, mime) {
    let file = null;
    try { file = new File([blob], name, { type: mime }); } catch (e) { file = null; }
    if (file && navigator.canShare && navigator.share) {
      let can = false;
      try { can = navigator.canShare({ files: [file] }); } catch (e) { can = false; }
      if (can) {
        try {
          await navigator.share({ files: [file], title: name });
          return;
        } catch (e) {
          if (e && e.name === 'AbortError') return; // пользователь закрыл меню
        }
      }
    }
    download(blob, name);
    toast('«Поделиться» недоступно на этом устройстве — файл скачан');
  }

  function exportSheet(c) {
    openModal((box, close) => {
      const run = (fn) => () => {
        close();
        try { fn(); } catch (e) { toast('Ошибка выгрузки: ' + (e && e.message ? e.message : e)); }
      };
      box.append(
        el('h2', { text: 'Выгрузка пересчёта от ' + dmy(c.date) }),
        el('p', { class: 'hint', text: 'Excel — в виде бумажного бланка. «Поделиться» — отправить в Telegram, WhatsApp или на почту.' }),
        el('div', { class: 'modal-actions' },
          el('button', { type: 'button', class: 'btn btn-big btn-primary', text: 'Поделиться Excel (.xlsx)',
            onclick: run(() => shareFile(buildXlsx(c), fileBase(c) + '.xlsx', XLSX_MIME)) }),
          el('button', { type: 'button', class: 'btn btn-big', text: 'Скачать Excel (.xlsx)',
            onclick: run(() => download(buildXlsx(c), fileBase(c) + '.xlsx')) }),
          el('button', { type: 'button', class: 'btn btn-big', text: 'Поделиться CSV',
            onclick: run(() => shareFile(buildCsv(c), fileBase(c) + '.csv', 'text/csv')) }),
          el('button', { type: 'button', class: 'btn btn-big', text: 'Скачать CSV',
            onclick: run(() => download(buildCsv(c), fileBase(c) + '.csv')) }),
          el('button', { type: 'button', class: 'btn btn-big', text: 'Отмена', onclick: close })
        )
      );
    });
  }

  /* =====================================================================
   * 9. РЕЗЕРВНАЯ КОПИЯ (JSON)
   * ===================================================================== */
  function backupBlob() {
    flushSave();
    const data = {
      app: 'bar-inventory',
      format: 1,
      exportedAt: new Date().toISOString(),
      settings, template, draft, history
    };
    return new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  }
  const backupName = () => 'Инвентаризация_Бар_резерв_' + todayISO() + '.json';
  $('#btn-backup-download').addEventListener('click', () => download(backupBlob(), backupName()));
  $('#btn-backup-share').addEventListener('click', () => shareFile(backupBlob(), backupName(), 'application/json'));
  $('#btn-backup-import').addEventListener('click', () => $('#backup-file').click());
  $('#backup-file').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const reader = new FileReader();
    reader.onerror = () => toast('Не удалось прочитать файл');
    reader.onload = () => {
      let data;
      try { data = JSON.parse(String(reader.result).replace(/^﻿/, '')); } catch (err) { toast('Это не файл резервной копии (ошибка JSON)'); return; }
      if (!data || data.app !== 'bar-inventory' || !Array.isArray(data.template)) { toast('Это не резервная копия «Инвентаризации бара»'); return; }
      const tpl = data.template.map(sanitizeItem).filter(Boolean);
      const hist = (Array.isArray(data.history) ? data.history : []).map(sanitizeCount).filter(Boolean);
      const dr = sanitizeCount(data.draft);
      confirmModal('Загрузить резервную копию?',
        'Копия от ' + dateTime(data.exportedAt) + ': позиций ' + tpl.length + ', пересчётов в истории ' + hist.length + (dr ? ', есть черновик' : '') +
        '. Текущие данные на этом телефоне будут заменены.',
        'Заменить данные', () => {
          template = tpl;
          history = hist;
          draft = dr;
          settings = Object.assign({}, DEFAULT_SETTINGS, data.settings || {});
          lastCache = null;
          scheduleSave('template', 'history', 'draft', 'settings');
          flushSave();
          renderAll();
          toast('Данные загружены из копии');
        }, true);
    };
    reader.readAsText(f);
  });

  $('#btn-reset-template').addEventListener('click', () => {
    confirmModal('Восстановить стартовый список?',
      'Ваш список позиций заменится исходным из бланка. Добавленные вами позиции, тара и порядок пропадут. История и текущие значения не затрагиваются.',
      'Восстановить', () => {
        const old = template;
        template = defaultTemplate().map(sanitizeItem).filter(Boolean);
        templateChanged();
        toast('Стартовый список восстановлен', {
          action: 'Отменить', timeout: 5000,
          onAction: () => { template = old; templateChanged(); }
        });
      }, true);
  });

  /* ----- Настройки ----- */
  function renderSettings() {
    $('#s-org').value = settings.organization;
    $('#s-warehouse').value = settings.warehouse;
    $('#s-author').value = settings.author;
    $('#s-sync-url').value = settings.syncUrl || '';
    const kb = Math.round(store.bytes() / 1024);
    $('#about-info').textContent = 'Версия ' + APP_VERSION + '. Данные хранятся только на этом телефоне (≈' + kb + ' КБ). ' +
      'Работает без интернета. Делайте резервную копию после каждого пересчёта.';
  }
  [['#s-org', 'organization'], ['#s-warehouse', 'warehouse'], ['#s-author', 'author'], ['#s-sync-url', 'syncUrl']].forEach(([sel, key]) => {
    $(sel).addEventListener('input', (e) => {
      settings[key] = e.target.value.trim();
      if (draft && key === 'organization') draft.organization = settings.organization;
      scheduleSave('settings', 'draft');
    });
  });

  /* =====================================================================
   * 10. ЭТАП 2 (заглушка): синхронизация с Google Таблицей через Apps Script
   * ===================================================================== */
  /**
   * Отправить завершённый пересчёт в Google Таблицу.
   * План: Google Apps Script, опубликованный как веб-приложение (doPost),
   * URL хранится в settings.syncUrl (экран «Ещё» → «Облако»).
   * Пример будущей реализации:
   *   await fetch(settings.syncUrl, { method: 'POST', mode: 'no-cors',
   *     headers: { 'Content-Type': 'text/plain;charset=utf-8' },
   *     body: JSON.stringify({ type: 'count', count, rows: sheetRows(count) }) });
   * Сейчас ничего не отправляет — в сеть запросов нет.
   */
  async function syncToCloud(count) {
    if (!settings.syncUrl) return { ok: false, skipped: true, reason: 'URL скрипта не задан' };
    void count;
    return { ok: false, skipped: true, reason: 'Синхронизация будет добавлена на этапе 2' };
  }
  /** Загрузить общий список позиций из Google Таблицы (этап 2). */
  async function loadTemplateFromCloud() {
    return { ok: false, skipped: true, reason: 'Будет добавлено на этапе 2' };
  }
  window.InvCloud = { syncToCloud, loadTemplateFromCloud };

  /* =====================================================================
   * 11. НАВИГАЦИЯ, клавиатура, запуск
   * ===================================================================== */
  const scrollPos = {};
  function showScreen(name) {
    scrollPos[ui.screen] = window.scrollY;
    ui.screen = name;
    ['count', 'items', 'history', 'view', 'more'].forEach((s) => {
      $('#screen-' + s).hidden = s !== name;
    });
    document.querySelectorAll('.tab').forEach((t) => {
      const on = t.dataset.screen === name || (name === 'view' && t.dataset.screen === 'history');
      t.classList.toggle('active', on);
      if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
    });
    if (name === 'count' && ui.countDirty) renderCount();
    if (name === 'count') setStick();
    if (name === 'items' && (ui.tplDirty || !$('#tpl-list').childNodes.length)) renderTemplate();
    if (name === 'history') renderHistory();
    if (name === 'more') renderSettings();
    window.scrollTo({ top: name === 'view' ? 0 : (scrollPos[name] || 0) });
  }
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
    if (t.dataset.screen === ui.screen) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    showScreen(t.dataset.screen);
  }));

  // прячем нижнюю панель, пока открыта клавиатура
  document.addEventListener('focusin', (e) => {
    if (e.target.matches('input:not([type=checkbox]):not([type=radio]):not([type=file]), textarea')) document.body.classList.add('kb-open');
  });
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      const a = document.activeElement;
      if (!a || !a.matches || !a.matches('input:not([type=checkbox]):not([type=radio]), textarea')) document.body.classList.remove('kb-open');
    }, 100);
  });

  function renderAll() {
    renderCount();
    ui.tplDirty = true;
    if (ui.screen === 'items') renderTemplate();
    if (ui.screen === 'history') renderHistory();
    if (ui.screen === 'more') renderSettings();
  }

  // Первый запуск — сразу создаём черновик
  if (!draft && !history.length) {
    draft = newCount();
    scheduleSave('draft');
  }
  renderCount();
  setStick();
  setSaveState(draft ? 'Сохранено ✓' : '');

  /* ----- Service worker (офлайн) ----- */
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => {
      const hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.register('sw.js').catch(() => { /* офлайн-режим недоступен */ });
      let shown = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || shown) return;
        shown = true;
        toast('Доступна новая версия приложения', {
          action: 'Обновить', timeout: 15000,
          onAction: () => { flushSave(); location.reload(); }
        });
      });
    });
  }

  // для отладки из консоли
  window.InvApp = {
    get template() { return template; },
    get draft() { return draft; },
    get history() { return history; },
    buildXlsx, buildCsv, sheetRows, flushSave
  };
})();

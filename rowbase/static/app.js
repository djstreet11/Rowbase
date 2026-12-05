'use strict';
// Rowbase UI — tabs, table browser with WHERE/ORDER BY autocomplete, SQL console, history. No dependencies.

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const enc = encodeURIComponent;
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
};

async function api(path, body) {
  const opts = body ? {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Rowbase': '1'}, body: JSON.stringify(body)}
                    : {headers: {'X-Rowbase': '1'}};
  const r = await fetch(path, opts);
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
function toast(msg, ok = false) {
  const t = document.createElement('div');
  t.className = 'toast' + (ok ? ' ok' : '');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ok ? 2500 : 7000);
}
function status(text, warn = '') { $('#st').textContent = text; $('#stWarn').textContent = warn; }
const plural = (n, w) => `${fmtN(n)} ${w}${+n === 1 ? '' : 's'}`;
const fmtN = n => Number(n).toLocaleString();
const dq = d => (d === 'mysql' ? '`' : '"');
const quoteId = (d, n) => dq(d) + String(n).split(dq(d)).join(dq(d) + dq(d)) + dq(d);
/** Identifier for suggestions: quoted only when needed ("schema.table" is quoted part by part on non-MySQL). */
const idRef = (d, n) => (d === 'mysql' ? (/^\w+$/.test(n) ? n : quoteId(d, n)) : n.split('.').map(p => (/^[a-z_][a-z0-9_]*$/.test(p) ? p : quoteId(d, p))).join('.'));
const READ_FIRST = /^(SELECT|SHOW|EXPLAIN|DESC|DESCRIBE|WITH|VALUES|TABLE|PRAGMA)$/i;

// ------------------------------------------------------------------ schema cache

const Schema = {
  tables: {}, meta: {}, metaSync: {},
  async loadTables(conn) {
    if (!this.tables[conn]) this.tables[conn] = api('/api/tables?conn=' + enc(conn)).catch(e => { delete this.tables[conn]; throw e; });
    return this.tables[conn];
  },
  table(conn, name) {
    const k = conn + '|' + name;
    if (!this.meta[k]) {
      this.meta[k] = api(`/api/table?conn=${enc(conn)}&name=${enc(name)}`)
        .then(m => (this.metaSync[k] = m))
        .catch(e => { delete this.meta[k]; throw e; });
    }
    return this.meta[k];
  },
  sync(conn, name) { return this.metaSync[conn + '|' + name]; },
  clear(conn) {  // clears every database of that connection
    if (!conn) { this.tables = {}; this.meta = {}; this.metaSync = {}; return; }
    const b = baseId(conn);
    for (const k of Object.keys(this.tables)) if (baseId(k) === b) delete this.tables[k];
    for (const m of [this.meta, this.metaSync]) for (const k of Object.keys(m)) if (baseId(k.split('|')[0]) === b) delete m[k];
  },
};
const enumValues = type => {
  const m = /^(?:enum|set)\((.*)\)$/s.exec(type || '');
  return m ? (m[1].match(/'((?:[^']|'')*)'/g) || []).map(x => x.slice(1, -1).replace(/''/g, "'")) : null;
};

// ------------------------------------------------------------------ SQL helpers

const KEYWORDS = ('SELECT FROM WHERE AND OR NOT IN IS NULL LIKE BETWEEN EXISTS JOIN LEFT RIGHT INNER OUTER CROSS STRAIGHT_JOIN ON USING AS ' +
  'ORDER GROUP BY HAVING LIMIT OFFSET DISTINCT UNION ALL CASE WHEN THEN ELSE END ASC DESC WITH SHOW TABLES COLUMNS DESCRIBE EXPLAIN ' +
  'ANALYZE FORMAT INTERVAL DAY HOUR MINUTE SECOND MONTH YEAR TRUE FALSE REGEXP COLLATE FORCE INDEX IGNORE ILIKE RETURNING LATERAL FILTER').split(' ');
const KW_SET = new Set(KEYWORDS);
const FUNCS = ['COUNT', 'SUM', 'MIN', 'MAX', 'AVG', 'NOW', 'CURDATE', 'DATE', 'DATE_FORMAT', 'DATE_SUB', 'DATE_ADD', 'TIMESTAMPDIFF',
  'CONCAT', 'CONCAT_WS', 'GROUP_CONCAT', 'IFNULL', 'COALESCE', 'IF', 'NULLIF', 'CAST', 'LENGTH', 'LOWER', 'UPPER', 'TRIM', 'SUBSTRING',
  'LEFT', 'RIGHT', 'REPLACE', 'HEX', 'UNHEX', 'ROUND', 'ABS', 'JSON_EXTRACT', 'JSON_UNQUOTE', 'FIND_IN_SET',
  'TO_CHAR', 'DATE_TRUNC', 'STRING_AGG', 'ARRAY_AGG', 'JSONB_EXTRACT_PATH_TEXT'];
const FN_SET = new Set(FUNCS);
const TOKEN_RE = /(--[^\n]*|#[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|('(?:[^'\\]|\\.|'')*'?)|("(?:[^"\\]|\\.)*"?)|(`[^`]*`?)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_]\w*)/g;

function highlightSql(src) {
  let out = '', last = 0, m;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(src))) {
    out += esc(src.slice(last, m.index));
    const t = m[0];
    let cls = '';
    if (m[1]) cls = 'c'; else if (m[2] || m[3]) cls = 's'; else if (m[4]) cls = 'q'; else if (m[5]) cls = 'n';
    else if (KW_SET.has(t.toUpperCase())) cls = 'k';
    else if (FN_SET.has(t.toUpperCase()) && src[TOKEN_RE.lastIndex] === '(') cls = 'f';
    out += cls ? `<span class="${cls}">${esc(t)}</span>` : esc(t);
    last = TOKEN_RE.lastIndex;
  }
  return out + esc(src.slice(last)) + '\n';
}
const stripLiterals = (s, ident) => s.replace(/--[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\//g, ' ').replace(ident ? /'(?:[^'\\]|\\.|'')*'/g : /'(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.)*"/g, "''");

/** Statement under the caret (statements split by ';' outside literals). */
function statementAt(text, pos) {
  let start = 0, inQ = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) { if (c === '\\') i++; else if (c === inQ) inQ = null; continue; }
    if (c === "'" || c === '"' || c === '`') { inQ = c; continue; }
    if (c === '-' && text[i + 1] === '-') { const e = text.indexOf('\n', i); i = e < 0 ? text.length : e; continue; }
    if (c === ';') {
      if (pos <= i) return text.slice(start, i).trim();
      start = i + 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail) return tail;
  // caret after the last ';' with nothing behind it: run the previous statement
  const parts = text.split(';').map(s => s.trim()).filter(Boolean);
  return parts[parts.length - 1] || '';
}

/** Tables referenced by FROM/JOIN with their aliases. */
function tableRefs(text, known, driver) {
  const out = [], re = /\b(?:FROM|JOIN)\s+((?:[`"]?\w+[`"]?\.)?[`"]?\w+[`"]?)(?:\s+(?:AS\s+)?[`"]?(\w+)[`"]?)?/gi;
  const clean = stripLiterals(text, driver !== 'mysql');
  let m;
  while ((m = re.exec(clean))) {
    const raw = m[1].replace(/[`"]/g, ''), name = known.has(raw) ? raw : raw.replace(/^public\./, '');
    if (!known.has(name)) continue;
    const alias = m[2] && !KW_SET.has(m[2].toUpperCase()) ? m[2] : null;
    out.push({table: name, alias});
  }
  return out;
}

// ------------------------------------------------------------------ autocomplete

function caretPoint(el) {
  const cs = getComputedStyle(el), m = document.createElement('div');
  for (const p of ['boxSizing', 'width', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'paddingTop',
    'paddingRight', 'paddingBottom', 'paddingLeft', 'fontStyle', 'fontWeight', 'fontSize', 'lineHeight', 'fontFamily', 'letterSpacing', 'tabSize']) {
    m.style[p] = cs[p];
  }
  Object.assign(m.style, {position: 'absolute', visibility: 'hidden', top: '0', left: '-9999px', whiteSpace: 'pre', overflow: 'hidden'});
  m.textContent = el.value.slice(0, el.selectionStart);
  const mark = document.createElement('span');
  mark.textContent = '​';
  m.appendChild(mark);
  document.body.appendChild(m);
  const r = el.getBoundingClientRect();
  const lh = parseFloat(cs.lineHeight) || 18;
  const pt = {x: r.left + mark.offsetLeft - el.scrollLeft, y: r.top + mark.offsetTop - el.scrollTop + lh + 2};
  m.remove();
  if (el.tagName === 'INPUT') pt.y = r.bottom + 2;
  return pt;
}

class AutoComplete {
  /** provider(ctx) -> Promise<[{label, kind, detail, insert, back}]>; ctx = {before, prefix, qual, start, pos, inString, text} */
  constructor(el, provider) {
    this.el = el; this.provider = provider; this.box = null; this.items = []; this.sel = 0; this.seq = 0;
    el.addEventListener('input', () => { if (this.skip) { this.skip = false; return; } this.update(false); });
    el.addEventListener('keydown', e => this.key(e));
    el.addEventListener('blur', () => setTimeout(() => this.close(), 120));
    el.addEventListener('mousedown', () => this.close());
  }
  get open() { return !!this.box; }
  context() {
    const pos = this.el.selectionStart, text = this.el.value, before = text.slice(0, pos);
    const m = /(?:[`"]?([A-Za-z_]\w*)[`"]?\.)?[`"]?(\w*)$/.exec(before);
    const prefix = m[2], qual = m[1] || null;
    const inString = /'[^']*$/.test(before.replace(/'(?:[^'\\]|\\.|'')*'/g, ''));
    return {pos, text, before, prefix, qual, start: pos - prefix.length, inString};
  }
  async update(force) {
    const ctx = this.context();
    const afterDot = !!ctx.qual && /\.\w*$/.test(ctx.before);
    if (!force && !ctx.prefix && !afterDot && !(ctx.inString && /'$/.test(ctx.before)) && !/[=(]\s*$/.test(ctx.before)) return this.close();
    const seq = ++this.seq;
    let items = [];
    try { items = await this.provider(ctx); } catch (e) { items = []; }
    if (seq !== this.seq) return;
    const p = ctx.prefix.toLowerCase();
    const starts = [], contains = [];
    for (const it of items) {
      const l = it.label.toLowerCase();
      if (!p || l.startsWith(p)) starts.push(it); else if (l.includes(p)) contains.push(it);
    }
    this.items = starts.concat(contains).slice(0, 80);
    if (!this.items.length || (this.items.length === 1 && this.items[0].label === ctx.prefix && !force)) return this.close();
    this.sel = 0;
    this.render(ctx);
  }
  render(ctx) {
    if (!this.box) {
      this.box = document.createElement('div');
      this.box.className = 'ac';
      this.box.addEventListener('mousedown', e => {
        e.preventDefault();
        const d = e.target.closest('[data-i]');
        if (d) this.accept(this.items[+d.dataset.i]);
      });
      document.body.appendChild(this.box);
    }
    const p = ctx.prefix;
    const kinds = {col: 'C', tbl: 'T', kw: 'K', fn: 'ƒ', val: 'V'};
    this.box.innerHTML = this.items.map((it, i) => {
      const l = esc(it.label);
      const lb = p && it.label.toLowerCase().startsWith(p.toLowerCase()) ? `<b>${esc(it.label.slice(0, p.length))}</b>${esc(it.label.slice(p.length))}` : l;
      return `<div data-i="${i}" class="${i === this.sel ? 'sel' : ''}"><span class="kd ${it.kind}">${kinds[it.kind] || ''}</span><span class="lb">${lb}</span><span class="dt">${esc(it.detail || '')}</span></div>`;
    }).join('');
    const pt = caretPoint(this.el);
    const w = Math.min(520, Math.max(240, this.box.offsetWidth));
    this.box.style.left = Math.max(4, Math.min(pt.x - 24, innerWidth - w - 8)) + 'px';
    this.box.style.top = Math.min(pt.y, innerHeight - 290) + 'px';
  }
  move(d) {
    this.sel = (this.sel + d + this.items.length) % this.items.length;
    $$('div', this.box).forEach((x, i) => x.classList.toggle('sel', i === this.sel));
    this.box.children[this.sel]?.scrollIntoView({block: 'nearest'});
  }
  accept(it) {
    const ctx = this.context(), v = this.el.value;
    let ins = it.insert ?? it.label;
    if (ctx.inString && it.kind === 'val' && v[ctx.pos] !== "'") ins += "'";
    const st = ctx.start - (/[`"]/.test(v[ctx.start - 1] || '') && /^[`"]/.test(ins) ? 1 : 0);
    this.el.value = v.slice(0, st) + ins + v.slice(ctx.pos);
    const caret = st + ins.length - (it.back || 0);
    this.el.setSelectionRange(caret, caret);
    this.close();
    this.skip = true;
    this.el.dispatchEvent(new Event('input'));
    this.el.focus();
  }
  key(e) {
    if (e.key === ' ' && e.ctrlKey) { e.preventDefault(); this.update(true); return; }
    if (!this.box) return;
    const keys = {ArrowDown: () => this.move(1), ArrowUp: () => this.move(-1), Enter: () => this.accept(this.items[this.sel]),
      Tab: () => this.accept(this.items[this.sel]), Escape: () => this.close()};
    if (keys[e.key] && !(e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
      e.preventDefault();
      e.stopImmediatePropagation();
      keys[e.key]();
    }
  }
  close() { this.seq++; this.box?.remove(); this.box = null; }
}

const colItem = (c, detail) => ({label: c.name, kind: 'col', detail: detail ?? c.type});
const kwItems = list => list.map(k => typeof k === 'string' ? {label: k, kind: 'kw'} : {kind: 'kw', ...k});
const fnItems = () => FUNCS.map(f => ({label: f, kind: 'fn', insert: f + '()', back: 1, detail: 'function'}));
const WHERE_KW = ['AND', 'OR', 'NOT', {label: 'IN ()', insert: 'IN ()', back: 1}, {label: 'NOT IN ()', insert: 'NOT IN ()', back: 1}, 'IS NULL',
  'IS NOT NULL', "LIKE ''", 'BETWEEN', 'NOW()', 'CURDATE()', 'INTERVAL', 'DAY', 'HOUR', 'REGEXP'];

/** Values for the column right before an operator: enum values, 0/1 for flags. */
function valueItems(before, columns, quoted) {
  const m = /[`"]?(\w+)[`"]?\s*(?:=|<>|!=|(?:NOT\s+)?IN\s*\((?:\s*'[^']*'\s*,)*)\s*'?\w*$/i.exec(before);
  if (!m) return null;
  const c = columns.find(x => x.name.toLowerCase() === m[1].toLowerCase());
  if (!c) return null;
  const q = v => (quoted ? v : `'${v}'`);
  const ev = enumValues(c.type);
  if (ev) return ev.map(v => ({label: q(v), insert: quoted ? v : `'${v}'`, kind: 'val', detail: c.name}));
  if (/^tinyint\(1\)/.test(c.type)) return quoted ? [] : ['0', '1'].map(v => ({label: v, kind: 'val', detail: c.name}));
  return null;
}

// ------------------------------------------------------------------ app state & tabs

const App = {conn: null, conns: [], tabs: [], active: null, seq: 1};
// Connection keys: '<id>' or '<id>::<database>' (database chosen in the header overrides the connection's default).
// Caches, tabs and API calls use the full key, so everything is database-aware; the server splits it.
const baseId = k => String(k || '').split('::')[0];
const dbOf = k => String(k || '').split('::')[1] || null;
const keyOf = (id, db) => (db ? `${id}::${db}` : id);
const connOf = id => App.conns.find(c => c.id === baseId(id));
const needsDatabase = () => { const c = curConn(); return !!c && c.driver === 'mysql' && !c.database && !dbOf(App.conn); };
const curConn = () => connOf(App.conn);
const driverOf = id => connOf(id)?.driver || 'mysql';
const connLabel = c => c.name + (c.env ? ` [${c.env}]` : '');
const activeTab = () => App.tabs.find(t => t.id === App.active);
const hiddenKey = t => t.type === 'table' ? `hide:${t.conn}:${t.table}` : null;
const getHidden = t => new Set(t.type === 'table' ? store.get(hiddenKey(t), []) : (t.hidden || []));
function setHidden(t, set) { if (t.type === 'table') store.set(hiddenKey(t), [...set]); else t.hidden = [...set]; saveTabs(); }

function saveTabs() {
  store.set('tabs', App.tabs.map(t => ({id: t.id, type: t.type, conn: t.conn, table: t.table, where: t.where, order: t.order,
    limit: t.limit, view: t.view, mode: t.mode, chain: t.chain, title: t.title, label: t.label, sql: t.sql, hidden: t.hidden, q: t.q,
    ...(t.type === 'table' && t.filters?.conds.length ? {filters: t.filters, fwhere: t.fwhere} : {})})));
  store.set('activeTab', App.active);
}

function newTab(props) {
  const t = Object.assign({id: 't' + Date.now().toString(36) + (App.seq++), type: 'table', conn: App.conn, where: '', order: null,
    limit: 100, offset: 0, view: 'data', mode: 'grid', chain: [], res: null, sort: null, sql: '', title: ''}, props);
  App.tabs.push(t);
  activate(t.id);
  return t;
}

function openTable(table, opts = {}) {
  const where = opts.where || '';
  const conn = opts.conn || App.conn;
  if (!connOf(conn)) { toast('Add a connection first'); return openManager(); }
  const ex = App.tabs.find(t => t.type === 'table' && t.conn === conn && t.table === table && (t.where || '') === where);
  if (ex) { if (opts.label && !ex.label) ex.label = opts.label; return activate(ex.id); }
  return newTab({type: 'table', conn, table, where, chain: opts.chain || [], label: opts.label || ''});
}

function openConsole(sql = '', opts = {}) {
  if (!connOf(opts.conn || App.conn)) { toast('Add a connection first'); return openManager(); }
  const n = App.tabs.filter(t => t.type === 'console').length + 1;
  return newTab({type: 'console', conn: opts.conn || App.conn, sql, title: 'SQL ' + n, chain: opts.chain || []});
}

function closeTab(id) {
  const i = App.tabs.findIndex(t => t.id === id);
  if (i < 0) return;
  if (pendCount(App.tabs[i]) && !confirm(`Discard ${plural(pendCount(App.tabs[i]), 'unsaved change')}?`)) return;
  App.tabs[i].el?.remove();
  App.tabs.splice(i, 1);
  if (App.active === id) App.active = (App.tabs[i] || App.tabs[i - 1])?.id || null;
  if (App.active) activate(App.active); else { renderTabbar(); $('#welcome').hidden = false; saveTabs(); }
}

function tabTitle(t) {
  if (t.type !== 'table') return t.title;
  let s = t.table;
  if (t.label) s += ' · ' + t.label;
  else if (t.where) s += ' · ' + (t.where.length > 40 ? t.where.slice(0, 38) + '…' : t.where);
  if (t.filters?.conds.length) s += ` · ${plural(t.filters.conds.length, 'filter')}`;
  return s;
}

function renderTabbar() {
  $('#tabbar').innerHTML = App.tabs.map(t => `<div class="tab${t.id === App.active ? ' on' : ''}" data-id="${t.id}" title="${esc(t.type === 'table' ? (t.table + (t.where ? '\nWHERE ' + t.where : '')) : t.title)}">
      <span class="ic">${t.type === 'console' ? 'SQL' : t.type === 'builder' ? 'QB' : '▦'}</span><span class="tt">${esc(tabTitle(t))}</span>${t.conn !== App.conn ? `<span class="ic">${esc([connOf(t.conn)?.name || '?', dbOf(t.conn)].filter(Boolean).join(' · '))}</span>` : ''}<button class="x" title="Close (middle click)">×</button></div>`).join('');
  $('#tabbar .tab.on')?.scrollIntoView({block: 'nearest', inline: 'nearest'});
}

function activate(id) {
  App.active = id;
  const t = activeTab();
  $('#welcome').hidden = true;
  App.tabs.forEach(x => { if (x.el) x.el.hidden = x.id !== id; });
  if (!t.el) buildPane(t);
  renderTabbar();
  if (t.type === 'table') { highlightSidebar(); if (!t.res && !t.loading) loadTable(t); }
  showStatus(t);
  saveTabs();
  closeDrawer('#rowDrawer');
  return t;
}

function showStatus(t) {
  const c = t ? connOf(t.conn) : curConn();
  $('#stConn').textContent = c ? [c.name, dbOf(t ? t.conn : App.conn) || c.database, c.driver].filter(Boolean).join(' · ') : '';
  if (t?.res) status(t.res.affected != null ? `${plural(t.res.affected, 'row')} affected · ${t.res.elapsed.toFixed(2)} s` : `${plural(t.res.rows.length, 'row')} · ${t.res.elapsed.toFixed(2)} s`,
    t.res.truncated ? `truncated to ${t.lastLimit} — add a WHERE or raise the limit` : '');
  else status('—');
}

function renderCrumbs(t) {
  const el = $('.crumbs', t.el);
  if (!t.chain.length) { el.innerHTML = ''; return; }
  el.innerHTML = t.chain.map((c, i) => `<a data-i="${i}">${esc(c.title)}</a>${c.via ? ` <span class="via">${esc(c.via)}</span>` : ''} ›`).join(' ')
    + ` <b>${esc(tabTitle(t))}</b>`;
  el.onclick = e => {
    const a = e.target.closest('a[data-i]');
    if (!a) return;
    const c = t.chain[+a.dataset.i];
    if (App.tabs.some(x => x.id === c.tabId)) activate(c.tabId);
    else if (c.table) openTable(c.table, {where: c.where, chain: t.chain.slice(0, +a.dataset.i), conn: t.conn});
  };
}

// ------------------------------------------------------------------ panes

function buildPane(t) {
  const tpl = $({table: '#tplTable', console: '#tplConsole', builder: '#tplBuilder'}[t.type]).content.firstElementChild.cloneNode(true);
  t.el = tpl;
  $('#panes').appendChild(tpl);
  renderCrumbs(t);
  $$('.seg.mode button', tpl).forEach(b => {
    b.classList.toggle('on', b.dataset.m === t.mode);
    b.onclick = () => { t.mode = b.dataset.m; $$('.seg.mode button', tpl).forEach(x => x.classList.toggle('on', x === b)); renderResult(t); saveTabs(); };
  });
  $('.cols', tpl).onclick = e => colPicker(t, e.currentTarget);
  $('.json', tpl).onclick = () => exportRes(t, 'json');
  $('.export', tpl).onclick = e => exportMenu(t, e.currentTarget);
  $('.result', tpl).addEventListener('dblclick', e => editCell(t, e));
  if (t.type === 'table') {
    $('.addrow', tpl).onclick = () => { if (canEdit(t, true)) { pend(t).ins.unshift({}); renderResult(t); } };
    $('.discard', tpl).onclick = () => { t.pend = null; renderResult(t); };
    $('.preview', tpl).onclick = e => previewEdits(t, e.currentTarget);
    $('.save', tpl).onclick = () => saveEdits(t);
  }
  $('.tsv', tpl).onclick = () => exportRes(t, 'tsv');
  $('.limit', tpl).value = String(t.limit);
  $('.result', tpl).addEventListener('click', e => gridClick(t, e));
  $('.result', tpl).addEventListener('auxclick', e => gridClick(t, e));
  $('.result', tpl).addEventListener('contextmenu', e => cellMenu(t, e));
  renderChips(t);
  updateColsBtn(t);
  if (t.type === 'table') buildTablePane(t, tpl); else if (t.type === 'builder') buildBuilderPane(t, tpl); else buildConsolePane(t, tpl);
}

function buildTablePane(t, el) {
  const where = $('.where', el), order = $('.order', el);
  where.value = t.where;
  const run = () => { t.where = where.value.trim(); t.order = order.value.trim(); t.offset = 0; renderTabbar(); saveTabs(); runTable(t); };
  $('.run', el).onclick = run;
  $('.limit', el).onchange = e => { t.limit = +e.target.value; t.offset = 0; saveTabs(); runTable(t); };
  $('.prev', el).onclick = () => { t.offset = Math.max(0, t.offset - t.limit); runTable(t); };
  $('.next', el).onclick = () => { t.offset += t.limit; runTable(t); };
  $('.count', el).onclick = () => countRows(t);
  $('.tosql', el).onclick = () => openConsole(tableSql(t), {conn: t.conn});
  $('.toqb', el).onclick = () => tableToBuilder(t);
  $$('.seg.view button', el).forEach(b => {
    b.classList.toggle('on', b.dataset.v === t.view);
    b.onclick = () => { t.view = b.dataset.v; applyView(t); saveTabs(); };
  });
  new AutoComplete(where, async ctx => {
    const c = (await Schema.table(t.conn, t.table)).columns;
    if (ctx.inString) return valueItems(ctx.before.slice(0, ctx.start), c, true) || [];
    const vals = valueItems(ctx.before.slice(0, ctx.start), c, false);
    if (vals && !ctx.prefix) return vals;
    return (vals || []).concat(c.map(x => colItem(x)), kwItems(WHERE_KW), fnItems());
  });
  new AutoComplete(order, async () => (await Schema.table(t.conn, t.table)).columns.map(x => colItem(x)).concat(kwItems(['ASC', 'DESC'])));
  // registered after the autocompletes: Enter with an open suggestion list accepts it instead of running
  [where, order].forEach(inp => inp.addEventListener('keydown', e => { if (e.key === 'Enter') run(); }));
  applyView(t);
}

function applyView(t) {
  const s = t.view === 'structure';
  $$('.seg.view button', t.el).forEach(b => b.classList.toggle('on', b.dataset.v === t.view));
  $('.result', t.el).hidden = s;
  $('.structure', t.el).hidden = !s;
  $('.sqlline', t.el).hidden = s;
  $$('.bar2 > *', t.el).forEach(x => { if (!x.classList.contains('mode') && !x.classList.contains('spacer')) x.disabled = s; });
  if (s) renderStructure(t);
}

const qTable = t => Schema.sync(t.conn, t.table)?.quoted || (driverOf(t.conn) === 'mysql' ? quoteId('mysql', t.table) : t.table.split('.').map(p => quoteId('postgres', p)).join('.'));
function tableSql(t) {
  let sql = 'SELECT *\nFROM ' + qTable(t);
  if (effWhere(t)) sql += '\nWHERE ' + effWhere(t);
  if (t.order) sql += '\nORDER BY ' + t.order;
  return sql + '\nLIMIT ' + t.limit + (t.offset ? ' OFFSET ' + t.offset : '');
}

async function loadTable(t) {
  t.loading = true;
  $('.result', t.el).innerHTML = '<div class="empty">Loading…</div>';
  try {
    const meta = await Schema.table(t.conn, t.table);
    if (t.order === null) {
      const pk = meta.columns.filter(c => c.key === 'PRI');
      t.order = !t.where && pk.length === 1 ? quoteId(meta.driver || driverOf(t.conn), pk[0].name) + ' DESC' : '';
    }
    $('.order', t.el).value = t.order;
    updateColsBtn(t);
    await runTable(t);
  } catch (e) {
    $('.result', t.el).innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  } finally { t.loading = false; }
}

async function runTable(t) {
  if (pendCount(t) && !confirm(`Discard ${plural(pendCount(t), 'unsaved change')}?`)) return false;
  t.pend = null;
  const sql = tableSql(t);
  $('.sqlline', t.el).textContent = sql.replace(/\n/g, ' ');
  const r = await execute(t, sql, t.limit, 'table');
  const p = $('.page', t.el);
  p.textContent = r ? (r.rows.length ? `${fmtN(t.offset + 1)}–${fmtN(t.offset + r.rows.length)}` : '0') : '';
  $('.prev', t.el).disabled = !t.offset;
  $('.next', t.el).disabled = !r || r.rows.length < t.limit;
}

async function countRows(t) {
  status('COUNT…');
  try {
    const sql = 'SELECT COUNT(*) AS cnt FROM ' + (await Schema.table(t.conn, t.table)).quoted + (effWhere(t) ? ' WHERE ' + effWhere(t) : '');
    const r = await api('/api/query', {conn: t.conn, sql, limit: 1, timeout: 60, source: 'count'});
    status(`COUNT = ${fmtN(r.rows[0][0])} · ${r.elapsed.toFixed(2)} s`);
  } catch (e) { status('Error'); toast(e.message); }
}

async function execute(t, sql, limit, source) {
  status('Running…');
  const box = $('.result', t.el);
  box.style.opacity = '.5';
  try {
    const r = await api('/api/query', {conn: t.conn, sql, limit, source});
    t.res = r; t.lastLimit = limit; t.sort = null; t.lastSql = sql;
    t.res.explain = /^\s*EXPLAIN\b/i.test(sql);
    if (r.affected != null) {
      Schema.clear(t.conn);
      api('/api/refresh', {conn: t.conn}).catch(() => {}).then(() => (t.conn === App.conn ? reloadTables() : 0));
    }
    renderResult(t);
    if (App.active === t.id) showStatus(t);
    return r;
  } catch (e) {
    status('Error');
    toast(e.message);
    return null;
  } finally { box.style.opacity = ''; }
}

// ------------------------------------------------------------------ console

function buildConsolePane(t, el) {
  const ta = $('textarea', el), pre = $('pre.hl', el);
  ta.value = t.sql;
  const paint = () => { pre.innerHTML = highlightSql(ta.value); pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft; };
  ta.addEventListener('input', () => { t.sql = ta.value; paint(); saveTabsSoon(); });
  ta.addEventListener('scroll', () => { pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft; });
  paint();
  const ac = new AutoComplete(ta, ctx => consoleSuggestions(t, ctx));
  ta.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); runConsole(t, ''); return; }
    if (e.key === 'Tab' && !ac.open) {
      e.preventDefault();
      const s = ta.selectionStart;
      ta.setRangeText('  ', s, ta.selectionEnd, 'end');
      ta.dispatchEvent(new Event('input'));
    }
  });
  $('.run', el).onclick = () => runConsole(t, '');
  const lite = driverOf(t.conn) === 'sqlite';
  $('.explain', el).onclick = () => runConsole(t, lite ? 'EXPLAIN QUERY PLAN ' : 'EXPLAIN ');
  $('.analyze', el).onclick = () => runConsole(t, 'EXPLAIN ANALYZE ');
  if (lite) { $('.explain', el).textContent = 'EXPLAIN QUERY PLAN'; $('.analyze', el).hidden = true; }
  $('.limit', el).onchange = e => { t.limit = +e.target.value; saveTabs(); };
  setTimeout(() => ta.focus(), 0);
}
let saveTimer = null;
const saveTabsSoon = () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveTabs, 400); };

function runConsole(t, prefix) {
  const ta = $('textarea', t.el);
  const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
  let sql = (sel || statementAt(ta.value, ta.selectionStart)).replace(/;\s*$/, '');
  if (!sql) return;
  if (prefix) sql = prefix + sql.replace(/^\s*EXPLAIN(\s+ANALYZE|\s+QUERY\s+PLAN)?\s+/i, '');
  const c = connOf(t.conn);
  if (!c) return toast('Connection no longer exists');
  const first = (/^\s*\(*\s*(\w+)/.exec(stripLiterals(sql.replace(/^\s*EXPLAIN\s+ANALYZE\s+/i, ''))) || [])[1] || '';
  // data-modifying CTEs (WITH x AS (DELETE …)) execute writes too
  const writes = !READ_FIRST.test(first) || (/^WITH$/i.test(first) && /\b(INSERT|UPDATE|DELETE|MERGE)\b/i.test(stripLiterals(sql)));
  if (!c.readOnly && writes && !confirm(`Run on READ-WRITE connection ${c.name}?\n\n${sql.slice(0, 300)}`)) return;
  $('.sqlline', t.el).textContent = sql.replace(/\s+/g, ' ');
  t.baseSql = prefix ? '' : sql;
  if (t.filters?.conds.length) { t.filters = null; t.fwhere = ''; renderChips(t); }  // a new statement starts unfiltered
  return execute(t, sql, t.limit, prefix ? prefix.trim().toLowerCase() : 'console');
}

async function consoleSuggestions(t, ctx) {
  const tables = await Schema.loadTables(t.conn), d = driverOf(t.conn);
  const known = new Set(tables.map(x => x.name));
  const refs = tableRefs(ctx.text, known, d);
  const metas = await Promise.all(refs.map(r => Schema.table(t.conn, r.table).catch(() => null)));
  const allCols = refs.flatMap((r, i) => (metas[i]?.columns || []).map(c => ({c, r})));
  const columnsOnly = allCols.map(x => x.c);
  if (ctx.inString) return valueItems(ctx.before.slice(0, ctx.start), columnsOnly, true) || [];
  if (ctx.qual) {
    const q = ctx.qual.toLowerCase();
    const r = refs.find(x => (x.alias || '').toLowerCase() === q) || refs.find(x => x.table.toLowerCase() === q)
      || (known.has(ctx.qual) ? {table: ctx.qual} : null);
    if (!r) return tables.filter(x => x.name.startsWith(ctx.qual + '.')).map(x => ({label: x.name.slice(ctx.qual.length + 1), kind: 'tbl', detail: x.kind === 'view' ? 'view' : ''}));
    return (await Schema.table(t.conn, r.table)).columns.map(c => colItem(c));
  }
  const prev = stripLiterals(ctx.before.slice(0, ctx.start)).trimEnd();
  const prevWord = (/(\w+|,)$/.exec(prev) || [])[1]?.toUpperCase() || '';
  const lastKw = ([...prev.matchAll(/\b(SELECT|FROM|JOIN|WHERE|ON|AND|OR|BY|HAVING|LIMIT|DESC|DESCRIBE|SHOW)\b/gi)].pop() || [])[1]?.toUpperCase();
  if (['FROM', 'JOIN', 'DESCRIBE', 'DESC'].includes(prevWord) || (prevWord === ',' && lastKw === 'FROM')) {
    return tables.map(x => ({label: x.name, insert: idRef(d, x.name), kind: 'tbl', detail: x.kind === 'view' ? 'view' : x.rows != null ? fmtN(x.rows) + ' rows' : ''}));
  }
  const vals = valueItems(ctx.before.slice(0, ctx.start), columnsOnly, false);
  if (vals && !ctx.prefix) return vals;
  const multi = refs.length > 1;
  const colItems = allCols.map(({c, r}) => ({label: multi ? `${r.alias || r.table}.${c.name}` : c.name, kind: 'col', detail: c.type}));
  // when an alias is typed as plain word (no dot yet) also offer aliases
  const aliasItems = refs.map(r => ({label: r.alias || r.table, kind: 'tbl', detail: r.alias ? r.table : 'table'}));
  const kws = kwItems(KEYWORDS.map(k => ({label: k}))).concat(kwItems(WHERE_KW.filter(k => typeof k !== 'string')));
  let out = (vals || []).concat(colItems, aliasItems, fnItems(), kws);
  if (!refs.length) out = out.concat(tables.map(x => ({label: x.name, insert: idRef(d, x.name), kind: 'tbl', detail: x.kind === 'view' ? 'view' : 'table'})));
  return out;
}

// ------------------------------------------------------------------ result rendering

function visibleCols(t) {
  const r = t.res, hidden = getHidden(t);
  return r.cols.map((c, i) => i).filter(i => !hidden.has(r.cols[i]));
}

function cellHtml(v, ci, ri, fk, uref) {
  if (v === null) return '<span class="null">NULL</span>';
  const s = String(v), h = esc(s.length > 300 ? s.slice(0, 300) + '…' : s);
  if (fk) return `<span class="ref" data-ci="${ci}" data-ri="${ri}" title="Open ${esc(fk.table)}.${esc(fk.column)} in a new tab">${h}</span>`;
  if (s === EMPTY_REF) return `<span class="eref" title="Empty reference">${h}</span>`;
  return uref && isUUID(s) ? `<span class="ref" data-ci="${ci}" data-ri="${ri}" title="Find the referenced object">${h}</span>` : h;
}

function renderResult(t) {
  const el = $('.result', t.el), r = t.res;
  updateColsBtn(t);
  if (!r) return;
  if (r.affected != null) { el.innerHTML = `<div class="empty">${plural(r.affected, 'row')} affected</div>`; return; }
  if (!r.cols.length) { el.innerHTML = '<div class="empty">Query executed, no columns returned</div>'; return; }
  if (r.explain && r.cols.length === 1) { el.innerHTML = `<pre class="plan">${r.rows.map(x => (/Seq Scan/.test(x[0]) ? `<span class="warnl">${esc(x[0])}</span>` : esc(x[0]))).join('\n')}</pre>`; return; }
  const idx = visibleCols(t);
  if (!idx.length) { el.innerHTML = '<div class="empty">All columns are hidden — use the Columns button</div>'; return; }
  const meta = t.type === 'table' ? Schema.sync(t.conn, t.table) : null;
  const fkOf = name => meta?.columns.find(c => c.name === name)?.fk || null;
  const typeOf = name => meta?.columns.find(c => c.name === name)?.type || '';
  const urefOf = urefCheck(t, meta);
  const off = t.type === 'table' ? t.offset : 0;
  const typeI = r.explain ? r.cols.indexOf('type') : -1, rowsI = r.explain ? r.cols.indexOf('rows') : -1;
  const badRow = row => typeI >= 0 && row[typeI] === 'ALL';
  const badCell = (row, i) => (i === typeI && row[i] === 'ALL') || (i === rowsI && +row[i] > 100000);
  if (t.mode === 'transpose') {
    const order = viewOrder(t);
    const head = '<th class="fld">Field</th>' + order.map((ri, k) => `<th class="rn" data-row="${ri}" title="All fields of the row">${off + k + 1}</th>`).join('');
    const body = idx.map(i => `<tr><th class="fld" title="${esc(typeOf(r.cols[i]))}">${esc(r.cols[i])}</th>${order.map(ri => [r.rows[ri], ri]).map(([row, ri]) =>
      `<td class="${badCell(row, i) ? 'bad' : ''}">${cellHtml(row[i], i, ri, fkOf(r.cols[i]), urefOf(r.cols[i]))}</td>`).join('')}</tr>`).join('');
    el.innerHTML = `<table class="grid tp"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>` + (r.rows.length ? '' : '<div class="empty">Empty</div>');
    return;
  }
  const p = t.pend, edits = p?.set || {}, del = new Set(p?.del || []), dirOf = i => sortDir(t, i);
  updatePendBar(t);
  const insRows = (p?.ins || []).map((v, k) => `<tr class="inserted"><td class="rn" title="New row">+</td>${idx.map(i =>
    `<td class="${r.cols[i] in v ? 'edited' : ''}" data-c="${i}" data-r="i${k}">${r.cols[i] in v ? cellHtml(v[r.cols[i]], i, -1) : '<span class="null">DEFAULT</span>'}</td>`).join('')}</tr>`).join('');
  const shown = (row, ri, i) => (edits[ri] && r.cols[i] in edits[ri] ? edits[ri][r.cols[i]] : row[i]);
  const filt = canFilter(t) && !r.explain;
  const head = '<th class="rn">#</th>' + idx.map(i => `<th data-sort="${i}" title="${esc(typeOf(r.cols[i]))}">${esc(r.cols[i])}${dirOf(i) ? (dirOf(i) > 0 ? ' ▲' : ' ▼') : ''}${filt ? `<span class="fb${fltCond(t, r.cols[i]) ? ' on' : ''}" data-fcol="${i}" title="Filter by ${esc(r.cols[i])}">${FUNNEL}</span>` : ''}</th>`).join('');
  const order = viewOrder(t);
  const rowHtml = k => {
    const ri = order[k], row = r.rows[ri];
    return `<tr class="${badRow(row) ? 'bad' : ''}${del.has(ri) ? ' deleted' : ''}"><td class="rn" data-row="${ri}" title="All fields of the row">${off + k + 1}</td>${idx.map(i => {
      const v = shown(row, ri, i), ed = edits[ri] && r.cols[i] in edits[ri];
      return `<td class="${badCell(row, i) ? 'bad' : ''}${ed ? ' edited' : ''}" data-c="${i}" data-r="${ri}" title="${v === null ? '' : esc(String(v).slice(0, 500))}">${cellHtml(v, i, ri, ed ? null : fkOf(r.cols[i]), !ed && urefOf(r.cols[i]))}</td>`;
    }).join('')}</tr>`;
  };
  t.virt = null;
  if (order.length <= VIRT_MIN) {
    el.innerHTML = `<table class="grid"><thead><tr>${head}</tr></thead><tbody>${insRows}${order.map((_, k) => rowHtml(k)).join('')}</tbody></table>` + (r.rows.length || insRows ? '' : '<div class="empty">Empty</div>');
    return;
  }
  // Large results: fixed column widths (monospace, so measured in ch over every row) and only the rows in view.
  const cols = idx.map(i => {
    let w = r.cols[i].length + (filt ? 3 : 0) + 2;
    for (const row of r.rows) { const v = row[i]; if (v !== null && v !== undefined) { const n = String(v).length; if (n > w) w = n; } }
    return `<col style="width:min(calc(${Math.min(w, 60)}ch + 21px),380px)">`;
  }).join('');
  const rnW = String(off + order.length).length;
  // full-height placeholder first, so a re-render (edit, hidden column) keeps the scroll position
  const top = el.scrollTop, rh = t.virtRh || 23;
  el.innerHTML = `<table class="grid virt"><colgroup><col style="width:calc(${rnW}ch + 21px)">${cols}</colgroup><thead><tr>${head}</tr></thead><tbody>${insRows}<tr class="sp"><td colspan="${idx.length + 1}" style="height:${order.length * rh}px"></td></tr></tbody></table>`;
  el.scrollTop = top;
  t.virt = {rowHtml, insRows, n: order.length, span: idx.length + 1, rh, start: -1};
  if (!el.virtBound) { el.virtBound = true; el.addEventListener('scroll', () => { if (t.virt && !t.virt.raf) t.virt.raf = requestAnimationFrame(() => { t.virt.raf = 0; virtPaint(t); }); }); }
  virtPaint(t);
}

const VIRT_MIN = 200, VIRT_PAD = 30;
// Paints the rows around the scroll position between two spacer rows; re-paints only after a real move.
function virtPaint(t, force) {
  const v = t.virt, el = $('.result', t.el);
  if (!v) return;
  const tb = $('tbody', el), insH = $('thead', el).offsetHeight + (v.insRows ? ($$('tr.inserted', tb).reduce((a, x) => a + x.offsetHeight, 0)) : 0);
  const vs = Math.max(0, Math.floor((el.scrollTop - insH) / v.rh)), ve = Math.min(v.n, vs + Math.ceil(el.clientHeight / v.rh) + 1);
  if (!force && v.start >= 0 && vs >= v.start && ve <= v.end) return;
  const start = Math.max(0, vs - VIRT_PAD), end = Math.min(v.n, ve + VIRT_PAD);
  const sp = h => (h ? `<tr class="sp"><td colspan="${v.span}" style="height:${h}px"></td></tr>` : '');
  let html = v.insRows + sp(start * v.rh);
  for (let k = start; k < end; k++) html += v.rowHtml(k);
  tb.innerHTML = html + sp((v.n - end) * v.rh);
  Object.assign(v, {start, end});
  const tr = $('tr:not(.sp):not(.inserted)', tb), h = tr?.offsetHeight;
  if (h && Math.abs(h - v.rh) > 0.5) { v.rh = t.virtRh = h; virtPaint(t, true); }
}

// Sorting permutes a view order and never reorders r.rows: staged edits/deletes are keyed by row index.
function viewOrder(t) {
  const r = t.res, s = t.sort;
  if (!s) return r.rows.map((_, ri) => ri);
  if (t.permOf === r && t.permKey === s.i * s.dir && t.perm.length === r.rows.length) return t.perm;
  const {i, dir} = s;
  t.perm = r.rows.map((_, ri) => ri).sort((ra, rb) => {
    const x = r.rows[ra][i], y = r.rows[rb][i];
    if (x === y) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    const nx = +x, ny = +y;
    return (!isNaN(nx) && !isNaN(ny) ? nx - ny : String(x).localeCompare(String(y))) * dir;
  });
  t.permOf = r; t.permKey = s.i * s.dir;
  return t.perm;
}

// Table tabs sort on the server (ORDER BY over the whole table, back to page 1); other results sort the loaded rows.
const serverSort = t => t.type === 'table' && !t.res?.explain;
function sortDir(t, i) {
  if (!serverSort(t)) return t.sort && t.sort.i === i ? t.sort.dir : 0;
  const m = (t.order || '').trim().match(/^(.*?)(?:\s+(ASC|DESC))?$/i);
  return m && m[1] === quoteId(driverOf(t.conn), t.res.cols[i]) ? (/^desc$/i.test(m[2] || '') ? -1 : 1) : 0;
}

async function sortBy(t, i) {
  if (!serverSort(t)) {
    const cur = t.sort;
    t.sort = {i, dir: cur && cur.i === i ? -cur.dir : 1};
    return renderResult(t);
  }
  const prev = [t.order, t.offset];
  t.order = quoteId(driverOf(t.conn), t.res.cols[i]) + (sortDir(t, i) > 0 ? ' DESC' : ' ASC');
  t.offset = 0;
  if (await runTable(t) === false) { [t.order, t.offset] = prev; return; }
  $('.order', t.el).value = t.order;
  saveTabs();
}

function gridClick(t, e) {
  const fb = e.target.closest('.fb');
  if (fb && e.button === 0) return filterPop(t, t.res.cols[+fb.dataset.fcol], fb);
  const th = e.target.closest('th[data-sort]');
  if (th && e.button === 0) return sortBy(t, +th.dataset.sort);
  const rn = e.target.closest('[data-row]');
  if (rn) return openRow(t, +rn.dataset.row);
  const ref = e.target.closest('.ref');
  if (ref) return followFk(t, +ref.dataset.ri, +ref.dataset.ci, ref);
}

function updateColsBtn(t) {
  const b = $('.cols', t.el);
  if (!b) return;
  const total = t.res?.cols.length ?? (t.type === 'table' ? Schema.sync(t.conn, t.table)?.columns.length : 0) ?? 0;
  const hidden = getHidden(t);
  const shown = t.res ? t.res.cols.filter(c => !hidden.has(c)).length : total - hidden.size;
  b.textContent = total ? `Columns ${shown}/${total}` : 'Columns';
  b.classList.toggle('primary', !!total && shown < total);
}

// ------------------------------------------------------------------ popovers

function closePops() { $$('.pop').forEach(p => p.remove()); }
function placePop(p, anchor) {
  document.body.appendChild(p);
  const b = anchor.getBoundingClientRect();
  p.style.left = Math.max(4, Math.min(b.left, innerWidth - p.offsetWidth - 8)) + 'px';
  p.style.top = Math.min(b.bottom + 4, innerHeight - p.offsetHeight - 8) + 'px';
  setTimeout(() => {
    const off = e => { if (!p.contains(e.target)) { p.remove(); document.removeEventListener('mousedown', off); } };
    document.addEventListener('mousedown', off);
  }, 0);
}

function colPicker(t, anchor) {
  closePops();
  const cols = t.res?.cols || Schema.sync(t.conn, t.table)?.columns.map(c => c.name) || [];
  if (!cols.length) return;
  const meta = t.type === 'table' ? Schema.sync(t.conn, t.table) : null;
  const hidden = getHidden(t);
  const p = document.createElement('div');
  p.className = 'pop colpick';
  p.innerHTML = `<div class="ch"><input placeholder="Find column"><button data-a="all">All</button><button data-a="none">None</button></div><div class="cl"></div>`;
  const list = $('.cl', p), q = $('input', p);
  const draw = () => {
    const f = q.value.trim().toLowerCase();
    list.innerHTML = cols.filter(c => !f || c.toLowerCase().includes(f)).map(c => {
      const ty = meta?.columns.find(x => x.name === c)?.type || '';
      return `<label><input type="checkbox" data-c="${esc(c)}"${hidden.has(c) ? '' : ' checked'}>${esc(c)}<i>${esc(ty.length > 24 ? ty.slice(0, 22) + '…' : ty)}</i></label>`;
    }).join('');
  };
  const apply = () => { setHidden(t, hidden); renderResult(t); updateColsBtn(t); };
  list.onchange = e => { const c = e.target.dataset.c; if (e.target.checked) hidden.delete(c); else hidden.add(c); apply(); };
  p.querySelector('.ch').onclick = e => {
    const a = e.target.dataset.a;
    if (!a) return;
    const f = q.value.trim().toLowerCase();
    cols.filter(c => !f || c.toLowerCase().includes(f)).forEach(c => (a === 'all' ? hidden.delete(c) : hidden.add(c)));
    draw(); apply();
  };
  q.oninput = draw;
  draw();
  placePop(p, anchor);
  q.focus();
}

// ------------------------------------------------------------------ column filters (contract: rowbase/query.py)

const FILTER_OPS = [
  ['Values', [['in', 'is one of'], ['not_in', 'is not one of']]],
  ['Compare', [['eq', '='], ['ne', '≠'], ['gt', '>'], ['ge', '≥'], ['lt', '<'], ['le', '≤'], ['between', 'between']]],
  ['Text', [['contains', 'contains'], ['not_contains', "doesn't contain"], ['starts', 'starts with'], ['ends', 'ends with'],
    ['like', 'LIKE pattern'], ['not_like', 'NOT LIKE pattern'], ['regex', 'matches regex']]],
  ['Empty', [['null', 'is NULL'], ['not_null', 'is not NULL'], ['empty', 'is empty'], ['not_empty', 'is not empty']]],
];
const OP_LABEL = Object.fromEntries(FILTER_OPS.flatMap(g => g[1]));
const OP_ARITY = op => (['in', 'not_in'].includes(op) ? 'n' : op === 'between' ? 2 : ['null', 'not_null', 'empty', 'not_empty'].includes(op) ? 0 : 1);
const OP_HINT = {contains: 'case-insensitive, no wildcards needed', not_contains: 'NULL rows are kept', ne: 'NULL rows are kept',
  not_in: 'NULL rows are kept unless NULL is selected', like: '% = any text, _ = one character', not_like: '% = any text, _ = one character',
  regex: 'e.g. ^ab.*z$ (not available on SQLite)', between: 'inclusive; leave one side empty for ≥ / ≤', empty: "empty string ''"};
const FUNNEL = '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M1.5 2h13l-5 6.2V13l-3 1.5V8.2z" fill="currentColor"/></svg>';
const fltOf = t => (t.filters ||= {match: 'all', conds: []});
const fltCond = (t, col) => t.filters?.conds.find(c => c.col === col);
const canFilter = t => t.type === 'table' || (t.type === 'console' && /^\s*\(*\s*(SELECT|WITH|VALUES|TABLE)\b/i.test(t.baseSql || ''));
const shortV = v => (v === null ? 'NULL' : v === '' ? "''" : String(v).length > 24 ? String(v).slice(0, 22) + '…' : String(v));
function condText(c) {
  const a = OP_ARITY(c.op);
  if (a === 0) return `${c.col} ${OP_LABEL[c.op]}`;
  if (a === 'n') return `${c.col} ${c.op === 'in' ? '∈' : '∉'} ${c.values.length > 3 ? c.values.slice(0, 3).map(shortV).join(', ') + ` +${c.values.length - 3}` : c.values.map(shortV).join(', ')}`;
  if (a === 2) return `${c.col} ${(c.value || '') && '≥ ' + shortV(c.value)}${c.value && c.value2 ? ' and ' : ''}${(c.value2 || '') && '≤ ' + shortV(c.value2)}`;
  return `${c.col} ${OP_LABEL[c.op]} ${shortV(c.value)}`;
}
/** Effective WHERE of a table tab: raw WHERE field AND column filters. */
function effWhere(t, without) {
  const fw = without === undefined ? t.fwhere : without;
  return t.where && fw ? `(${t.where}) AND (${fw})` : t.where || fw || '';
}
async function buildWhere(t, conds) {
  if (!conds.length) return '';
  return (await api('/api/build', {conn: t.conn, table: t.type === 'table' ? t.table : null, filters: {match: t.filters.match, conds}})).where;
}
async function setFilter(t, col, cond) {
  const f = fltOf(t), i = f.conds.findIndex(c => c.col === col);
  if (cond) { cond.col = col; if (i >= 0) f.conds[i] = cond; else f.conds.push(cond); } else if (i >= 0) f.conds.splice(i, 1);
  await applyFilters(t);
}
async function applyFilters(t) {
  try { t.fwhere = await buildWhere(t, fltOf(t).conds); } catch (e) { return toast(e.message); }
  renderChips(t); renderTabbar(); saveTabs();
  if (t.type === 'table') { t.offset = 0; await runTable(t); } else await runConsoleFiltered(t);
}
function renderChips(t) {
  const el = $('.fchips', t.el), f = t.filters;
  if (!el) return;
  el.hidden = !f?.conds.length;
  if (el.hidden) { el.innerHTML = ''; return; }
  el.innerHTML = `<span class="fl">${FUNNEL} Filters</span>` + (f.conds.length > 1 ? `<div class="seg fmatch"><button data-m="all" class="${f.match !== 'any' ? 'on' : ''}" title="Rows must match every filter">all</button><button data-m="any" class="${f.match === 'any' ? 'on' : ''}" title="Rows may match any filter">any</button></div>` : '')
    + f.conds.map((c, k) => `<span class="fchip" data-k="${k}" title="Edit filter">${esc(condText(c))}<button class="x" data-x="${k}" title="Remove">×</button></span>`).join('')
    + '<button class="ghost fclear">Clear all</button>';
  el.onclick = e => {
    const x = e.target.closest('[data-x]'), chip = e.target.closest('.fchip'), m = e.target.closest('[data-m]');
    if (x) { f.conds.splice(+x.dataset.x, 1); applyFilters(t); } else if (chip) filterPop(t, f.conds[+chip.dataset.k].col, chip);
    else if (m) { f.match = m.dataset.m; applyFilters(t); } else if (e.target.closest('.fclear')) { f.conds = []; applyFilters(t); }
  };
}
/** Distinct values (+counts) for the popover: server-side for table tabs, the loaded rows otherwise or on error. */
async function filterValues(t, col, search) {
  if (t.type === 'table') {
    try {
      const others = fltOf(t).conds.filter(c => c.col !== col);
      const where = effWhere(t, await buildWhere(t, others));
      const r = await api('/api/values', {conn: t.conn, table: t.table, column: col, where, search, limit: 300});
      return {values: r.values, truncated: r.truncated, note: r.truncated ? 'Top 300 values — search to narrow' : ''};
    } catch (e) { /* timeout on a huge table etc.: fall back to the page */ }
  }
  const ci = t.res?.cols.indexOf(col) ?? -1, cnt = new Map(), s = (search || '').toLowerCase();
  for (const row of ci >= 0 ? t.res.rows : []) {
    const v = row[ci];
    if (!s || String(v ?? '').toLowerCase().includes(s)) cnt.set(v, (cnt.get(v) || 0) + 1);
  }
  return {values: [...cnt].sort((a, b) => b[1] - a[1]).slice(0, 300), note: 'Values from the loaded rows only'};
}
function filterPop(t, col, anchor, preset) {
  closePops();
  const meta = t.type === 'table' ? Schema.sync(t.conn, t.table) : null, type = meta?.columns.find(c => c.name === col)?.type || '';
  const cur = preset || fltCond(t, col) || {op: 'in', values: []};
  const st = {op: cur.op, sel: new Map((cur.values || []).map(v => [v, true])), list: [], extra: []};
  const p = document.createElement('div');
  p.className = 'pop fpop';
  p.innerHTML = `<div class="fh"><b>${esc(col)}</b><small>${esc(type)}</small></div>
    <select class="fop">${FILTER_OPS.map(([g, ops]) => `<optgroup label="${g}">${ops.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</optgroup>`).join('')}</select>
    <div class="fv"><input class="v1 mono" placeholder="value"><input class="v2 mono" placeholder="and" hidden></div>
    <div class="fvals"><input class="fs" placeholder="Search values · Enter adds your own"><div class="flh"><label><input type="checkbox" class="fall"> <span>Value</span></label><span>Count</span></div><div class="fl2"></div><div class="fnote"></div></div>
    <div class="fhint"></div>
    <div class="ff"><button data-a="clear" title="Remove this filter">Clear</button><span class="spacer"></span><button data-a="cancel">Cancel</button><button class="primary" data-a="ok">Apply</button></div>`;
  const op = $('.fop', p), v1 = $('.v1', p), v2 = $('.v2', p), fs = $('.fs', p), list = $('.fl2', p);
  op.value = st.op; v1.value = cur.value ?? ''; v2.value = cur.value2 ?? '';
  const draw = () => {
    const items = [...st.extra.filter(v => !st.list.some(x => x[0] === v)).map(v => [v, null]), ...st.list];
    list.innerHTML = items.length ? items.map(([v, n], k) => `<label data-k="${k}"><input type="checkbox"${st.sel.has(v) ? ' checked' : ''}><span class="${v === null || v === '' ? 'null' : ''}">${esc(v === null ? 'NULL' : v === '' ? '(empty)' : String(v).length > 120 ? String(v).slice(0, 118) + '…' : v)}</span><i>${n == null ? 'custom' : fmtN(n)}</i></label>`).join('')
      : '<div class="empty">No values</div>';
    list._items = items;
    $('.fall', p).checked = items.length > 0 && items.every(([v]) => st.sel.has(v));
  };
  const mode = () => {
    const a = OP_ARITY(op.value);
    $('.fvals', p).hidden = a !== 'n'; $('.fv', p).hidden = a === 0 || a === 'n'; v2.hidden = a !== 2;
    v1.placeholder = a === 2 ? 'from' : op.value === 'like' || op.value === 'not_like' ? '%pattern%' : 'value';
    $('.fhint', p).textContent = OP_HINT[op.value] || '';
    if (a === 1 || a === 2) setTimeout(() => v1.focus(), 0); else if (a === 'n') setTimeout(() => fs.focus(), 0);
  };
  let seq = 0;
  const load = async () => {
    const my = ++seq;
    $('.fnote', p).textContent = 'Loading…';
    const r = await filterValues(t, col, fs.value.trim());
    if (my !== seq) return;
    st.list = r.values; $('.fnote', p).textContent = r.note || ''; draw();
  };
  let timer;
  fs.oninput = () => { clearTimeout(timer); timer = setTimeout(load, 250); };
  fs.onkeydown = e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const v = fs.value;
    if (v && !st.list.some(x => String(x[0]) === v)) { st.extra.unshift(v); st.sel.set(v, true); fs.value = ''; load(); } else apply();
  };
  list.onchange = e => {
    const lb = e.target.closest('label[data-k]'), v = list._items[+lb.dataset.k][0];
    if (e.target.checked) st.sel.set(v, true); else st.sel.delete(v);
    $('.fall', p).checked = list._items.every(([x]) => st.sel.has(x));
  };
  $('.fall', p).onchange = e => { list._items.forEach(([v]) => (e.target.checked ? st.sel.set(v, true) : st.sel.delete(v))); draw(); };
  op.onchange = mode;
  const apply = () => {
    const a = OP_ARITY(op.value), c = {op: op.value};
    if (a === 'n') { c.values = [...st.sel.keys()]; if (!c.values.length) return setFilter(t, col, null).then(() => p.remove()); }
    if (a === 1 || a === 2) { c.value = v1.value; if (a === 1 && v1.value === '' && !['eq', 'ne'].includes(op.value)) return v1.focus(); }
    if (a === 2) { c.value2 = v2.value; if (!v1.value && !v2.value) return v1.focus(); }
    p.remove();
    setFilter(t, col, c);
  };
  [v1, v2].forEach(i => (i.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); apply(); } }));
  p.onclick = e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'ok') apply(); else if (a === 'cancel') p.remove(); else if (a === 'clear') { p.remove(); setFilter(t, col, null); }
  };
  placePop(p, anchor);
  mode();
  load();
}
/** Right-click on a cell: one-click filters by that value. */
function cellMenu(t, e) {
  const td = e.target.closest('td[data-c]');
  if (!td || td.dataset.r[0] === 'i' || !canFilter(t)) return;
  e.preventDefault();
  const col = t.res.cols[+td.dataset.c], v = t.res.rows[+td.dataset.r][+td.dataset.c];
  const items = v === null ? [['null', 'is NULL'], ['not_null', 'is not NULL']]
    : [['eq', `= ${shortV(v)}`], ['ne', `≠ ${shortV(v)}`], ['contains', `contains ${shortV(v)}…`], ['gt', `> ${shortV(v)}`], ['lt', `< ${shortV(v)}`], ['null', 'is NULL']];
  closePops();
  const p = document.createElement('div');
  p.className = 'pop menu cmenu';
  p.innerHTML = `<div class="mh">Filter ${esc(col)}</div>` + items.map(([op, l]) => `<div data-op="${op}"><b>${esc(l)}</b></div>`).join('')
    + `<div data-op="more"><b>More filters…</b></div>` + (fltCond(t, col) ? '<div data-op="clear"><b>Clear filter</b></div>' : '')
    + `<div data-op="copy"><b>Copy value</b></div>`;
  p.onclick = ev => {
    const op = ev.target.closest('[data-op]')?.dataset.op;
    if (!op) return;
    p.remove();
    if (op === 'copy') return navigator.clipboard.writeText(v === null ? 'NULL' : String(v)).then(() => toast('Copied', true));
    if (op === 'clear') return setFilter(t, col, null);
    if (op === 'more') return filterPop(t, col, td);
    if (op === 'contains') return filterPop(t, col, td, {op, value: String(v)});
    setFilter(t, col, OP_ARITY(op) === 0 ? {op} : {op, value: String(v)});
  };
  placePop(p, {getBoundingClientRect: () => ({left: e.clientX, bottom: e.clientY - 4})});
}
async function runConsoleFiltered(t) {
  if (!t.baseSql) return;
  const sql = t.fwhere ? `SELECT *\nFROM (\n${t.baseSql}\n) AS rb_f\nWHERE ${t.fwhere}` : t.baseSql;
  $('.sqlline', t.el).textContent = sql.replace(/\s+/g, ' ');
  await execute(t, sql, t.limit, 'console');
}

// ------------------------------------------------------------------ visual query builder (contract: rowbase/query.py)

const AGGS = [['', '(value)'], ['count', 'count'], ['count_distinct', 'count distinct'], ['sum', 'sum'], ['avg', 'average'], ['min', 'min'], ['max', 'max']];
const JOIN_TYPES = [['inner', 'only rows that match'], ['left', 'all rows of the tables above'], ['right', 'all rows of this table']];
const SEP = '\t';
function openBuilder(opts = {}) {
  const conn = opts.conn || App.conn;
  if (!connOf(conn)) { toast('Add a connection first'); return openManager(); }
  if (!opts.conn && needsDatabase()) return toast('Choose a database first');
  const n = App.tabs.filter(t => t.type === 'builder').length + 1;
  const q = opts.q || {from: {id: 's0', table: opts.table || '', as: ''}, joins: [], columns: [], distinct: false, where: {match: 'all', conds: []}, orderBy: [], limit: 100};
  return newTab({type: 'builder', conn, title: 'Query ' + n, q});
}
const qbSources = q => [q.from, ...q.joins].filter(s => s.table);
const srcKey = s => s.as || s.table;
function nextAlias(q, table) {
  const base = (/[a-z]/i.exec(table.split('.').pop()) || ['t'])[0].toLowerCase(), used = new Set(qbSources(q).map(s => s.as));
  for (let i = 1; ; i++) if (!used.has(i === 1 ? base : base + i)) return i === 1 ? base : base + i;
}
/** UI state → the shared spec: source ids become aliases (only when there are joins). */
function specOut(q) {
  const srcs = qbSources(q), multi = srcs.length > 1;
  const key = id => (multi ? srcKey(srcs.find(s => s.id === id) || srcs[0]) : undefined);
  const ref = c => { const o = {...c, src: key(c.src)}; if (o.src === undefined) delete o.src; return o; };
  const src = s => (multi ? {table: s.table, as: s.as} : {table: s.table});
  return {from: src(q.from), joins: q.joins.filter(j => j.table).map(j => ({type: j.type, ...src(j), on: j.on.map(p => ({left: ref(p.left), right: ref(p.right)}))})),
    columns: q.columns.filter(c => c.col).map(ref), distinct: q.distinct, where: {match: q.where.match, conds: q.where.conds.filter(c => c.col).map(ref)},
    orderBy: q.orderBy.filter(o => o.col).map(ref), limit: q.limit || null};
}
async function qbMetas(t) {
  const srcs = qbSources(t.q);
  const metas = await Promise.all(srcs.map(s => Schema.table(t.conn, s.table).catch(() => ({columns: []}))));
  return {srcs, metas, multi: srcs.length > 1};
}
function colOpts(m, sel, {star = false, results = null} = {}) {
  const cur = sel && sel.col ? sel.src + SEP + sel.col : '';
  const o = (v, l, extra = '') => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}${extra}>${esc(l)}</option>`;
  let h = `<option value="" disabled${cur ? '' : ' selected'}>column…</option>`;
  if (star) h += o((m.srcs[0]?.id || 's0') + SEP + '*', 'all rows (*)');
  if (results?.length) h += `<optgroup label="Results">${results.join('')}</optgroup>`;
  return h + m.srcs.map((s, k) => `<optgroup label="${esc(s.table + (m.multi ? ` (${s.as})` : ''))}">${m.metas[k].columns.map(c => o(s.id + SEP + c.name, (m.multi ? s.as + '.' : '') + c.name)).join('')}</optgroup>`).join('');
}
const parseCol = v => { const i = v.indexOf(SEP); return {src: v.slice(0, i), col: v.slice(i + 1)}; };
const opOpts = cur => FILTER_OPS.map(([g, ops]) => `<optgroup label="${g}">${ops.map(([k, l]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(l)}</option>`).join('')}</optgroup>`).join('');

async function qbRender(t) {
  const q = t.q, el = t.el, tables = await Schema.loadTables(t.conn).catch(() => []), m = await qbMetas(t);
  const tblOpts = (cur, list) => `<option value="" disabled${cur ? '' : ' selected'}>choose a table…</option>` + list.map(x => `<option${x.name === cur ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
  const related = new Set(m.metas.flatMap(x => [...x.columns.filter(c => c.fk).map(c => c.fk.table), ...(x.referencedBy || []).map(r => r.table)]));
  const joinTables = cur => {
    const rel = tables.filter(x => related.has(x.name));
    return `<option value="" disabled${cur ? '' : ' selected'}>choose a table…</option>` + (rel.length ? `<optgroup label="Related (foreign keys)">${rel.map(x => `<option${x.name === cur ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</optgroup>` : '')
      + `<optgroup label="All tables">${tables.map(x => `<option${x.name === cur && !related.has(cur) ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</optgroup>`;
  };
  const multi = m.multi, x = '<button class="ghost x" data-del title="Remove">×</button>';
  $('.qb-from', el).innerHTML = `<div class="qr" data-k="from"><span class="qw">from</span><select class="qt">${tblOpts(q.from.table, tables)}</select>${multi ? `<span class="qa">as ${esc(q.from.as)}</span>` : ''}</div>`
    + q.joins.map((j, i) => {
      const jm = {srcs: m.srcs.filter(s => s.id === j.id), metas: m.metas.filter((_, k) => m.srcs[k].id === j.id), multi: true};
      const prev = {srcs: m.srcs.filter(s => s.id !== j.id), metas: m.metas.filter((_, k) => m.srcs[k].id !== j.id), multi: true};
      return `<div class="qr join" data-k="join" data-i="${i}"><span class="qw">join</span><select class="qt">${joinTables(j.table)}</select>${j.table ? `<span class="qa">as ${esc(j.as)}</span>` : ''}
        <select class="qj" title="Which rows to keep">${JOIN_TYPES.map(([k, l]) => `<option value="${k}"${k === j.type ? ' selected' : ''}>${l}</option>`).join('')}</select>${x}
        ${j.table ? `<div class="qon">${j.on.map((p, pi) => `<div class="qp" data-p="${pi}"><span class="qw">on</span><select class="ql">${colOpts(jm, p.left)}</select> = <select class="qr2">${colOpts(prev, p.right)}</select>${j.on.length > 1 ? '<button class="ghost x" data-delp title="Remove pair">×</button>' : ''}</div>`).join('')}<button class="ghost add sm" data-addp>+ match on another column</button></div>` : ''}</div>`;
    }).join('');
  const aggCols = q.columns.map((c, i) => [c, i]).filter(([c]) => c.agg && c.col);
  $('.qb-cols', el).innerHTML = (q.columns.length ? '' : '<div class="qhint">All columns (*) — add columns to pick only some, or count / sum / average per group</div>')
    + q.columns.map((c, i) => `<div class="qr" data-k="col" data-i="${i}"><select class="qagg" title="Value or summary">${AGGS.map(([k, l]) => `<option value="${k}"${k === (c.agg || '') ? ' selected' : ''}>${l}</option>`).join('')}</select>
      <select class="qc">${colOpts(m, c, {star: c.agg === 'count'})}</select><input class="qas mono" placeholder="name in result (optional)" value="${esc(c.as || '')}">${x}</div>`).join('')
    + (aggCols.length && q.columns.some(c => !c.agg) ? '<div class="qhint">Rows are grouped by the plain (value) columns.</div>' : '');
  $('.qb-distinct', el).checked = !!q.distinct;
  $('.qb-m', el).value = q.where.match;
  $('.qb-match', el).hidden = q.where.conds.length < 2;
  $('.qb-where', el).innerHTML = q.where.conds.map((c, i) => {
    const a = OP_ARITY(c.op), v = a === 'n' ? (c.values || []).map(z => (z === null ? 'NULL' : z)).join(', ') : c.value ?? '';
    return `<div class="qr" data-k="cond" data-i="${i}"><select class="qc">${colOpts(m, c)}</select><select class="qop">${opOpts(c.op)}</select>
      ${a === 0 ? '' : `<span class="qv"><input class="qv1 mono" value="${esc(v)}" placeholder="${a === 'n' ? 'values, comma separated' : a === 2 ? 'from' : 'value'}"><button class="ghost pick" data-pick title="Pick from the values in the table">▾</button></span>`}
      ${a === 2 ? `<span class="qw">and</span><input class="qv2 mono" value="${esc(c.value2 ?? '')}" placeholder="to">` : ''}${x}${OP_HINT[c.op] ? `<span class="qhint">${esc(OP_HINT[c.op])}</span>` : ''}</div>`;
  }).join('');
  const results = aggCols.map(([c, i]) => `<option value="agg${SEP}${i}">${esc(c.as || `${c.agg}(${c.col})`)}</option>`);
  $('.qb-order', el).innerHTML = q.orderBy.map((o, i) => {
    const ai = o.agg ? q.columns.findIndex(c => c.agg === o.agg && c.col === o.col && c.src === o.src) : -1;
    const res = results.map((r, k) => (aggCols[k][1] === ai ? r.replace('<option ', '<option selected ') : r));
    return `<div class="qr" data-k="order" data-i="${i}"><select class="qc">${colOpts(m, o.agg ? null : o, {results: res})}</select><select class="qdir"><option value="asc">A → Z, smallest first</option><option value="desc"${o.dir === 'desc' ? ' selected' : ''}>Z → A, largest first</option></select>${x}</div>`;
  }).join('');
  $('.qb-limit', el).value = q.limit || '';
  $$('.add[data-add]', el).forEach(b => (b.disabled = !q.from.table));
  qbPreview(t);
}
let qbTimer;
function qbPreview(t) {
  clearTimeout(qbTimer);
  qbTimer = setTimeout(async () => {
    const pre = $('.qb-sql pre', t.el), err = $('.qb-err', t.el);
    if (!t.q.from.table) { pre.innerHTML = ''; err.textContent = ''; t.qsql = ''; return; }
    try { t.qsql = (await api('/api/build', {conn: t.conn, query: specOut(t.q)})).sql; pre.innerHTML = highlightSql(t.qsql); err.textContent = ''; }
    catch (e) { t.qsql = ''; err.textContent = e.message; }
    saveTabsSoon();
  }, 150);
}
async function qbJoinPairs(t, j) {
  const jm = await Schema.table(t.conn, j.table).catch(() => ({columns: []}));
  for (const s of qbSources(t.q).filter(s => s !== j)) {
    const sm = await Schema.table(t.conn, s.table).catch(() => ({columns: []}));
    const a = sm.columns.find(c => c.fk?.table === j.table), b = jm.columns.find(c => c.fk?.table === s.table);
    if (a) return [{left: {src: j.id, col: a.fk.column}, right: {src: s.id, col: a.name}}];
    if (b) return [{left: {src: j.id, col: b.name}, right: {src: s.id, col: b.fk.column}}];
  }
  return [{left: {src: j.id, col: ''}, right: {src: t.q.from.id, col: ''}}];
}
function buildBuilderPane(t, el) {
  const q = t.q, item = e => { const r = e.target.closest('.qr'); return r && {k: r.dataset.k, i: +r.dataset.i, r}; };
  el.addEventListener('change', async e => {
    const it = item(e), tg = e.target;
    if (tg.matches('.qb-distinct')) { q.distinct = tg.checked; return qbPreview(t); }
    if (tg.matches('.qb-m')) { q.where.match = tg.value; return qbPreview(t); }
    if (tg.matches('.qb-limit')) { q.limit = +tg.value || null; return qbPreview(t); }
    if (!it) return;
    if (it.k === 'from' && tg.matches('.qt')) {
      if (q.from.table && !confirm('Start over with another table? Joins, columns and conditions are cleared.')) return qbRender(t);
      Object.assign(q, {from: {id: 's0', table: tg.value, as: ''}, joins: [], columns: [], where: {match: q.where.match, conds: []}, orderBy: []});
    } else if (it.k === 'join') {
      const j = q.joins[it.i];
      if (tg.matches('.qt')) { j.table = tg.value; j.as = nextAlias({...q, joins: q.joins.filter(x => x !== j)}, j.table); j.on = await qbJoinPairs(t, j); }
      else if (tg.matches('.qj')) j.type = tg.value;
      else if (tg.matches('.ql, .qr2')) { const p = j.on[+tg.closest('[data-p]').dataset.p]; p[tg.matches('.ql') ? 'left' : 'right'] = parseCol(tg.value); }
    } else if (it.k === 'col') {
      const c = q.columns[it.i];
      if (tg.matches('.qagg')) { c.agg = tg.value; if (c.col === '*' && c.agg !== 'count') c.col = ''; }
      else if (tg.matches('.qc')) Object.assign(c, parseCol(tg.value));
      else if (tg.matches('.qas')) { c.as = tg.value.trim(); return qbPreview(t); }
    } else if (it.k === 'cond') {
      const c = q.where.conds[it.i];
      if (tg.matches('.qc')) Object.assign(c, parseCol(tg.value));
      else if (tg.matches('.qop')) {
        const was = OP_ARITY(c.op); c.op = tg.value;
        if (was === 'n' && OP_ARITY(c.op) !== 'n') c.value = (c.values || [])[0] ?? ''; else if (was !== 'n' && OP_ARITY(c.op) === 'n') c.values = c.value ? [c.value] : [];
      } else return qbInput(t, it, tg);
    } else if (it.k === 'order') {
      const o = q.orderBy[it.i];
      if (tg.matches('.qdir')) o.dir = tg.value;
      else if (tg.value.startsWith('agg' + SEP)) { const c = q.columns[+tg.value.split(SEP)[1]]; Object.assign(o, {src: c.src, col: c.col, agg: c.agg}); }
      else { Object.assign(o, parseCol(tg.value)); delete o.agg; }
    }
    qbRender(t);
  });
  el.addEventListener('input', e => { const it = item(e); if (it?.k === 'cond' && e.target.matches('.qv1, .qv2')) qbInput(t, it, e.target); else if (it?.k === 'col' && e.target.matches('.qas')) { t.q.columns[it.i].as = e.target.value.trim(); qbPreview(t); } });
  el.addEventListener('click', async e => {
    const add = e.target.closest('[data-add]')?.dataset.add, it = item(e);
    const first = qbSources(q)[0];
    if (add) {
      if (!q.from.table) return toast('Choose a table first');
      if (add === 'join') {
        if (!q.from.as) q.from.as = nextAlias({...q, from: {}}, q.from.table);
        q.joins.push({id: 's' + Date.now().toString(36), type: 'left', table: '', as: '', on: []});
      } else if (add === 'col') q.columns.push({src: first.id, col: '', agg: ''});
      else if (add === 'agg') q.columns.push({src: first.id, col: '*', agg: 'count', as: q.columns.some(c => c.as === 'count') ? '' : 'count'});
      else if (add === 'cond') q.where.conds.push({src: first.id, col: '', op: 'eq', value: ''});
      else if (add === 'order') q.orderBy.push({src: first.id, col: '', dir: 'asc'});
      return qbRender(t);
    }
    if (e.target.closest('[data-addp]')) { const j = q.joins[it.i]; j.on.push({left: {src: j.id, col: ''}, right: {src: q.from.id, col: ''}}); return qbRender(t); }
    if (e.target.closest('[data-delp]')) { q.joins[it.i].on.splice(+e.target.closest('[data-p]').dataset.p, 1); return qbRender(t); }
    if (e.target.closest('[data-del]') && it) {
      if (it.k === 'join') {
        const id = q.joins[it.i].id, keep = c => c.src !== id;
        q.joins.splice(it.i, 1);
        q.columns = q.columns.filter(keep); q.where.conds = q.where.conds.filter(keep); q.orderBy = q.orderBy.filter(keep);
        q.joins.forEach(j => (j.on = j.on.filter(p => p.right.src !== id)));
        if (!q.joins.length) q.from.as = '';
      } else ({col: q.columns, cond: q.where.conds, order: q.orderBy})[it.k].splice(it.i, 1);
      return qbRender(t);
    }
    if (e.target.closest('[data-pick]') && it?.k === 'cond') return qbPick(t, q.where.conds[it.i], e.target.closest('[data-pick]'));
  });
  el.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); qbRun(t); } });
  $('.run', el).onclick = () => qbRun(t);
  $('.qb-tosql', el).onclick = () => (t.qsql ? openConsole(t.qsql, {conn: t.conn}) : toast('Choose a table first'));
  $('.qb-copy', el).onclick = () => (t.qsql ? copyText(t.qsql, 'SQL') : toast('Choose a table first'));
  qbRender(t);
}
function qbInput(t, it, tg) {
  const c = t.q.where.conds[it.i];
  if (tg.matches('.qv2')) c.value2 = tg.value;
  else if (OP_ARITY(c.op) === 'n') c.values = tg.value.split(',').map(s => s.trim()).filter(s => s !== '').map(s => (s === 'NULL' ? null : s));
  else c.value = tg.value;
  qbPreview(t);
}
/** Values list for a builder condition (search, counts); multi-select for "is one of". */
async function qbPick(t, c, anchor) {
  if (!c.col) return toast('Choose a column first');
  const s = qbSources(t.q).find(x => x.id === c.src) || t.q.from, multi = OP_ARITY(c.op) === 'n';
  closePops();
  const p = document.createElement('div');
  p.className = 'pop fpop';
  p.innerHTML = `<div class="fh"><b>${esc(c.col)}</b><small>${esc(s.table)}</small></div><input class="fs" placeholder="Search values"><div class="fl2"></div><div class="fnote"></div>`
    + (multi ? '<div class="ff"><span class="spacer"></span><button class="primary" data-a="ok">Done</button></div>' : '');
  const list = $('.fl2', p), sel = new Set(c.values || []);
  let items = [];
  const load = async () => {
    $('.fnote', p).textContent = 'Loading…';
    try {
      const r = await api('/api/values', {conn: t.conn, table: s.table, column: c.col, search: $('.fs', p).value.trim(), limit: 300});
      items = r.values; $('.fnote', p).textContent = r.truncated ? 'Top 300 values — search to narrow' : '';
    } catch (e) { items = []; $('.fnote', p).textContent = e.message; }
    list.innerHTML = items.map(([v, n], k) => `<label data-k="${k}">${multi ? `<input type="checkbox"${sel.has(v) ? ' checked' : ''}>` : ''}<span class="${v === null || v === '' ? 'null' : ''}">${esc(v === null ? 'NULL' : v === '' ? '(empty)' : v)}</span><i>${fmtN(n)}</i></label>`).join('') || '<div class="empty">No values</div>';
  };
  let timer;
  $('.fs', p).oninput = () => { clearTimeout(timer); timer = setTimeout(load, 250); };
  list.onclick = e => {
    const lb = e.target.closest('label[data-k]');
    if (!lb) return;
    const v = items[+lb.dataset.k][0];
    if (!multi) { c.value = v === null ? '' : String(v); if (v === null) c.op = 'null'; p.remove(); return qbRender(t); }
    if (e.target.matches('input')) { if (e.target.checked) sel.add(v); else sel.delete(v); }
  };
  p.onclick = e => { if (e.target.dataset.a === 'ok') { c.values = [...sel]; p.remove(); qbRender(t); } };
  placePop(p, anchor);
  $('.fs', p).focus();
  load();
}
async function qbRun(t) {
  if (!t.q.from.table) return toast('Choose a table first');
  try { t.qsql = (await api('/api/build', {conn: t.conn, query: specOut(t.q)})).sql; } catch (e) { return toast(e.message); }
  await execute(t, t.qsql, Math.min(t.q.limit || 5000, 5000), 'builder');
}
/** Table tab → builder with the same table and column filters. */
function tableToBuilder(t) {
  if (t.where) toast('The raw WHERE text is not carried over — only column filters', true);
  openBuilder({conn: t.conn, q: {from: {id: 's0', table: t.table, as: ''}, joins: [], columns: [], distinct: false,
    where: {match: t.filters?.match || 'all', conds: (t.filters?.conds || []).map(c => ({...c, src: 's0'}))}, orderBy: [], limit: t.limit}});
}

// ------------------------------------------------------------------ foreign keys

const crumbOf = (t, via) => ({tabId: t.id, table: t.type === 'table' ? t.table : null, where: t.where, title: tabTitle(t), via});
/** Open `table` filtered to `col = v`; the literal follows the target column's type (query.literal: UNHEX, quoted '00123'). */
async function followTo(t, table, col, v, via, label) {
  try {
    const {where} = await api('/api/build', {conn: t.conn, table, filters: {match: 'all', conds: [{col, op: 'eq', value: String(v)}]}});
    openTable(table, {where, chain: [...t.chain, crumbOf(t, via)], conn: t.conn, label});
  } catch (e) { toast(e.message); }
}
function followFk(t, ri, ci, anchor) {
  const r = t.res, col = r.cols[ci], v = r.rows[ri][ci];
  const fk = t.type === 'table' ? Schema.sync(t.conn, t.table)?.columns.find(c => c.name === col)?.fk : null;
  if (v === null) return;
  if (!fk) return isUUID(String(v)) && followRef(t, ri, ci, anchor);
  followTo(t, fk.table, fk.column, v, col);
}

// ------------------------------------------------------------------ implicit UUID references (contract: rowbase/refs.py)

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, EMPTY_REF = '00000000-0000-0000-0000-000000000000';
const isUUID = s => UUID_RE.test(s) && s !== EMPTY_REF;
const RefsOn = {};
/** Does the connection's database have UUID-keyed tables? Loads once, re-renders that connection's tabs when known. */
function refsOn(conn) {
  if (!(conn in RefsOn)) {
    RefsOn[conn] = false;
    api('/api/reftables?conn=' + enc(conn)).then(r => {
      if (!r.count) return;
      RefsOn[conn] = true;
      App.tabs.filter(x => x.conn === conn && x.res).forEach(renderResult);
    }).catch(() => {});
  }
  return RefsOn[conn];
}
/** name -> link UUID values of this column? (not the table's own single-column primary key) */
function urefCheck(t, meta) {
  if (!refsOn(t.conn)) return () => false;
  const pk = (meta?.columns || []).filter(c => c.key === 'PRI').map(c => c.name);
  return name => !(pk.length === 1 && pk[0] === name);
}
/** Sibling column naming the target type (Owner_Ref -> Owner_TRef, parent_id -> parent_type); see refs.hint_column. */
function hintColumn(col, cols) {
  const base = col.replace(/(_Ref|_ref|_REF|_id|_Id|_ID|_uuid)$/, '');
  for (const s of ['_TRef', '_Type', 'TRef', 'Type']) {
    const c = cols.find(x => x.toLowerCase() === (base + s).toLowerCase());
    if (c && c !== col) return c;
  }
  return null;
}
async function followRef(t, ri, ci, anchor) {
  const r = t.res, col = r.cols[ci], value = String(r.rows[ri][ci]).toLowerCase();
  const hc = hintColumn(col, r.cols), hint = hc ? r.rows[ri][r.cols.indexOf(hc)] : null;
  status('Looking up ' + value + '…');
  try {
    const res = await api('/api/resolve', {conn: t.conn, value, table: t.type === 'table' ? t.table : null, column: col, hint});
    if (!res.matches.length) { status('Not found'); return toast(`${value} not found in ${res.searched ?? 0} tables with a UUID key`); }
    status(`Found (${res.how})`);
    const open = m => followTo(t, m.table, m.pk, value, col, m.label);
    if (res.matches.length === 1) return open(res.matches[0]);
    closePops();
    const p = document.createElement('div');
    p.className = 'pop menu';
    p.innerHTML = res.matches.map((m, i) => `<div data-i="${i}"><b>${esc(m.table)}</b><small>${esc(m.label)}</small></div>`).join('');
    p.onclick = e => { const d = e.target.closest('[data-i]'); if (d) { p.remove(); open(res.matches[+d.dataset.i]); } };
    placePop(p, anchor || $('.result', t.el));
  } catch (e) { status('Error'); toast(e.message); }
}

// ------------------------------------------------------------------ editing (contract: rowbase/edit.py)

const BINARY_TYPE = /binary|blob|bytea/i;
/** {ok, reason, pk, meta} — editing needs a write-enabled connection and a primary key. */
function editInfo(t) {
  if (t.type !== 'table') return null;
  const c = connOf(t.conn), m = Schema.sync(t.conn, t.table);
  if (!c || !m) return null;
  const pk = m.columns.filter(x => x.key === 'PRI').map(x => x.name);
  const reason = c.readOnly ? 'Read-only connection — enable writes in Connections to edit' : !pk.length ? 'Table has no primary key — editing disabled' : '';
  return {ok: !reason, reason, pk, meta: m};
}
function canEdit(t, loud) {
  const i = editInfo(t);
  if (!i?.ok && loud) toast(i?.reason || 'Editing is available in table tabs');
  return !!i?.ok;
}
const pend = t => (t.pend ||= {set: {}, del: [], ins: []});
const pendCount = t => (t?.pend ? Object.values(t.pend.set).filter(o => Object.keys(o).length).length + t.pend.del.length + t.pend.ins.length : 0);

function updatePendBar(t) {
  if (t.type !== 'table') return;
  const n = pendCount(t), bar = $('.pendbar', t.el);
  bar.hidden = !n;
  $('.pendn', t.el).textContent = plural(n, 'change');
  $('.addrow', t.el).hidden = !editInfo(t)?.ok;
}

function editCell(t, e) {
  const td = e.target.closest('td[data-c]');
  if (!td || t.type !== 'table' || t.mode !== 'grid' || !canEdit(t, true)) return;
  const r = t.res, ci = +td.dataset.c, col = r.cols[ci], ins = td.dataset.r[0] === 'i', ri = ins ? +td.dataset.r.slice(1) : +td.dataset.r;
  const type = editInfo(t).meta.columns.find(x => x.name === col)?.type || '';
  if (BINARY_TYPE.test(type)) return toast(`${col} (${type}) is binary and can't be edited here`);
  const p = pend(t), cur = ins ? p.ins[ri][col] : (p.set[ri] && col in p.set[ri] ? p.set[ri][col] : r.rows[ri][ci]);
  closePops();
  const pop = document.createElement('div');
  pop.className = 'pop celled';
  pop.innerHTML = `<div class="ch"><b>${esc(col)}</b><small>${esc(type)}</small></div><textarea class="mono" spellcheck="false"></textarea>
    <div class="ch"><label><input type="checkbox" class="isnull"> NULL</label><span class="spacer"></span><button data-a="cancel">Cancel</button><button class="primary" data-a="ok">Apply</button></div>`;
  const ta = $('textarea', pop), nul = $('.isnull', pop);
  ta.value = cur ?? ''; nul.checked = cur === null && !ins;
  nul.onchange = () => (ta.disabled = nul.checked);
  ta.disabled = nul.checked;
  const apply = () => {
    const v = nul.checked ? null : ta.value;
    if (ins) p.ins[ri][col] = v;
    else {
      const orig = r.rows[ri][ci], same = v === orig || (v !== null && orig !== null && String(orig) === v);
      p.set[ri] ||= {};
      if (same) delete p.set[ri][col]; else p.set[ri][col] = v;
    }
    pop.remove(); renderResult(t);
  };
  pop.onclick = e2 => { const a = e2.target.dataset.a; if (a === 'ok') apply(); else if (a === 'cancel') pop.remove(); };
  ta.onkeydown = e2 => { if (e2.key === 'Enter' && (e2.metaKey || e2.ctrlKey)) { e2.preventDefault(); apply(); } if (e2.key === 'Escape') pop.remove(); };
  placePop(pop, td);
  ta.focus(); ta.select();
}

function changesOf(t) {
  const {pk} = editInfo(t), r = t.res, p = t.pend, out = [];
  const key = ri => Object.fromEntries(pk.map(k => [k, r.rows[ri][r.cols.indexOf(k)]]));
  for (const [ri, set] of Object.entries(p.set)) if (Object.keys(set).length && !p.del.includes(+ri)) out.push({op: 'update', key: key(+ri), set});
  for (const ri of p.del) out.push({op: 'delete', key: key(ri)});
  for (const v of [...p.ins].reverse()) out.push({op: 'insert', values: v});
  return out;
}

async function previewEdits(t, anchor) {
  try {
    const r = await api('/api/edit', {conn: t.conn, table: t.table, changes: changesOf(t), dryRun: true});
    closePops();
    const pop = document.createElement('div');
    pop.className = 'pop sqlprev';
    const text = r.statements.join(';\n') + ';';
    pop.innerHTML = `<div class="ch"><b>${plural(r.statements.length, 'statement')} · one transaction</b><span class="spacer"></span><button data-a="copy">Copy</button></div><pre class="mono">${highlightSql(text)}</pre>`;
    pop.onclick = e => { if (e.target.dataset.a === 'copy') navigator.clipboard.writeText(text).then(() => toast('SQL copied', true)); };
    placePop(pop, anchor);
  } catch (e) { toast(e.message); }
}

async function saveEdits(t) {
  const c = connOf(t.conn), changes = changesOf(t);
  if (!changes.length) return;
  if (c.env === 'prod' && !confirm(`Save ${plural(changes.length, 'change')} to PRODUCTION (${c.name})?`)) return;
  try {
    const r = await api('/api/edit', {conn: t.conn, table: t.table, changes});
    t.pend = null;
    toast(`Saved ${plural(r.statements.length, 'change')}`, true);
    Schema.clear(t.conn);
    await runTable(t);
  } catch (e) { toast(e.message); }  // nothing committed — pending changes stay
}

// ------------------------------------------------------------------ export (whole result, server-side)

const EXPORT_FORMATS = [['csv', 'CSV'], ['tsv', 'TSV'], ['json', 'JSON'], ['md', 'Markdown'], ['sql', 'SQL INSERT']];
function exportMenu(t, anchor) {
  closePops();
  const p = document.createElement('div');
  p.className = 'pop menu';
  p.innerHTML = EXPORT_FORMATS.map(([f, n]) => `<div data-f="${f}"><b>${n}</b><small>.${f}</small></div>`).join('');
  p.onclick = e => { const d = e.target.closest('[data-f]'); if (d) { p.remove(); exportTo(t, d.dataset.f); } };
  placePop(p, anchor);
}
async function exportTo(t, fmt) {
  let sql, table = t.type === 'table' ? t.table : null;
  if (t.type === 'table') sql = 'SELECT * FROM ' + qTable(t) + (effWhere(t) ? ' WHERE ' + effWhere(t) : '') + (t.order ? ' ORDER BY ' + t.order : '');
  else {
    sql = t.lastSql;
    if (!sql) return toast('Run a query first');
    if (fmt === 'sql') {
      table = prompt('Table name for the INSERT statements', (/\bFROM\s+[`"]?([\w.]+)/i.exec(sql) || [])[1] || '');
      if (!table) return;
    }
  }
  status('Exporting…');
  try {
    const r = await fetch('/api/export', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Rowbase': '1'},
      body: JSON.stringify({conn: t.conn, sql, format: fmt, table, limit: 1000000})});
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
    const name = (/filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '') || [])[1] || 'export.' + fmt;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await r.blob());
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    status(`Exported to ${name}`, r.headers.get('X-Rowbase-Rows-Truncated') === '1' ? 'truncated at 1,000,000 rows' : '');
  } catch (e) { status('Export failed'); toast(e.message); }
}

// ------------------------------------------------------------------ row drawer

let rowCtx = null;
function closeDrawer(sel) { $(sel).classList.remove('open'); }
function openRow(t, ri) {
  rowCtx = {t, ri};
  $('#rowTitle').textContent = `${tabTitle(t)} · #${(t.type === 'table' ? t.offset : 0) + ri + 1}`;
  $('#rowFilter').value = '';
  const ok = t.type === 'table' && editInfo(t)?.ok;
  $('#rowDel').hidden = !ok;
  if (ok) $('#rowDel').textContent = pend(t).del.includes(ri) ? 'Restore row' : 'Delete row';
  renderRow();
  closeDrawer('#histDrawer');
  $('#rowDrawer').classList.add('open');
}
function renderRow() {
  const {t, ri} = rowCtx, r = t.res, f = $('#rowFilter').value.trim().toLowerCase();
  const meta = t.type === 'table' ? Schema.sync(t.conn, t.table) : null;
  const fkOf = name => meta?.columns.find(x => x.name === name)?.fk || null;
  const urefOf = urefCheck(t, meta);
  const rb = (meta?.referencedBy || []).map((x, k) => ({x, k, v: r.rows[ri][r.cols.indexOf(x.refColumn)]})).filter(o => o.v != null);
  $('#rowBody').innerHTML = r.cols.map((c, i) => {
    const v = r.rows[ri][i];
    if (f && !c.toLowerCase().includes(f) && !String(v ?? '').toLowerCase().includes(f)) return '';
    const ty = meta?.columns.find(x => x.name === c)?.type || '';
    return `<div class="kv"><div class="k">${esc(c)}${ty ? `<small>${esc(ty.length > 40 ? ty.slice(0, 38) + '…' : ty)}</small>` : ''}</div><div class="v">${cellHtml(v, i, ri, fkOf(c), urefOf(c))}</div></div>`;
  }).join('') + (rb.length ? `<h3 class="sub">Referenced by</h3>` + rb.map(o => `<div class="kv rb"><div class="k"><span class="ref" data-rb="${o.k}">${esc(o.x.table)}</span></div><div class="v">${esc(o.x.column)} = ${esc(o.v)}</div></div>`).join('') : '');
}

// ------------------------------------------------------------------ structure

async function renderStructure(t) {
  const el = $('.structure', t.el);
  const m = await Schema.table(t.conn, t.table);
  const rows = m.columns.map((c, i) => {
    const ev = enumValues(c.type);
    const type = ev ? `enum <span class="null">(${ev.length})</span><div class="chips">${ev.map(v => `<span class="chip">${esc(v)}</span>`).join('')}</div>` : esc(c.type);
    return `<tr><td class="rn">${i + 1}</td><td><b>${esc(c.name)}</b></td><td>${type}</td><td>${c.nullable ? 'yes' : ''}</td><td>${esc(c.key || '')}</td>
      <td>${c.default === null || c.default === undefined ? '<span class="null">NULL</span>' : esc(c.default)}</td><td>${c.fk ? `<span class="ref" data-open="${esc(c.fk.table)}">${esc(c.fk.table)}.${esc(c.fk.column)}</span>` : ''}</td><td>${esc(c.comment || '')}</td></tr>`;
  }).join('');
  const idx = m.indexes.map(x => `<tr><td><b>${esc(x.name)}</b></td><td>${x.unique ? 'UNIQUE' : ''}</td><td>${esc([].concat(x.cols).join(', '))}</td></tr>`).join('');
  const rb = (m.referencedBy || []).map(x => `<tr><td><span class="ref" data-open="${esc(x.table)}">${esc(x.table)}</span></td><td>${esc(x.column)}</td><td>${esc(x.refColumn)}</td></tr>`).join('');
  el.innerHTML = `<table class="grid"><thead><tr><th class="rn">#</th><th>Column</th><th>Type</th><th>NULL</th><th>Key</th><th>Default</th><th>References</th><th>Comment</th></tr></thead><tbody>${rows}</tbody></table>
    <h3 class="sub">Indexes</h3><table class="grid"><thead><tr><th>Name</th><th></th><th>Columns</th></tr></thead><tbody>${idx}</tbody></table>`
    + (rb ? `<h3 class="sub">Referenced by</h3><table class="grid"><thead><tr><th>Table</th><th>Column</th><th>Refers to</th></tr></thead><tbody>${rb}</tbody></table>` : '');
  el.onclick = e => { const o = e.target.closest('[data-open]'); if (o) openTable(o.dataset.open, {conn: t.conn}); };
}

// ------------------------------------------------------------------ export

function exportRes(t, kind) {
  const r = t.res;
  if (!r) return;
  const idx = visibleCols(t), rows = viewOrder(t).map(ri => r.rows[ri]);
  const text = kind === 'json'
    ? JSON.stringify(rows.map(row => Object.fromEntries(idx.map(i => [r.cols[i], row[i]]))), null, 2)
    : [idx.map(i => r.cols[i]).join('\t'), ...rows.map(row => idx.map(i => row[i] === null ? '' : String(row[i]).replace(/[\t\n]/g, ' ')).join('\t'))].join('\n');
  navigator.clipboard.writeText(text).then(() => toast(`Copied ${r.rows.length} rows as ${kind.toUpperCase()}`, true), () => toast('Copy failed'));
}

// ------------------------------------------------------------------ history

let histData = [];
async function openHistory() {
  closeDrawer('#rowDrawer');
  $('#histDrawer').classList.add('open');
  $('#histBody').innerHTML = '<div class="empty">Loading…</div>';
  try { histData = await api('/api/history?limit=500'); } catch (e) { toast(e.message); histData = []; }
  renderHistory();
  $('#histFilter').focus();
}
function renderHistory() {
  const f = $('#histFilter').value.trim().toLowerCase(), errs = $('#histErrors').checked;
  const list = histData.map((h, i) => ({h, i})).filter(({h}) => (!f || h.sql.toLowerCase().includes(f)) && (!errs || h.error));
  $('#histBody').innerHTML = list.length ? list.slice(0, 300).map(({h, i}) => `<div class="hi" data-i="${i}" title="Open in a new SQL console">
      <div class="meta"><span>${esc(h.ts.replace('T', ' '))}</span><span>${esc(h.connName || h.conn)}</span>${h.source ? `<span class="src">${esc(h.source)}</span>` : ''}
      ${h.error ? `<span class="err">${esc(h.error.slice(0, 90))}</span>` : `<span>${h.affected != null ? plural(h.affected, 'row') + ' affected' : h.rows != null ? plural(h.rows, 'row') : ''}${h.elapsed != null ? ' · ' + h.elapsed + 's' : ''}</span>`}</div>
      <pre>${highlightSql(h.sql)}</pre></div>`).join('') : '<div class="empty">Nothing found</div>';
}

// ------------------------------------------------------------------ sidebar & connections

let tablesList = [];
function renderTables() {
  const f = $('#tableFilter').value.trim().toLowerCase(), k = $('#kindFilter').value;
  if (needsDatabase()) { $('#tableList').innerHTML = '<div class="empty">Choose a database above ↑</div>'; return; }
  const list = tablesList.filter(t => (k === 'all' || (t.kind === 'view') === (k === 'view')) && (!f || t.name.toLowerCase().includes(f)));
  $('#tableList').innerHTML = list.slice(0, 800).map(t => `<div class="t${t.kind === 'view' ? ' view' : ''}" data-t="${esc(t.name)}"><b>${esc(t.name)}</b><i>${t.kind === 'view' ? 'view' : t.rows != null ? fmtN(t.rows) : ''}</i></div>`).join('')
    + (list.length > 800 ? `<div class="empty">${list.length - 800} more… refine the search</div>` : '');
  highlightSidebar();
}
function highlightSidebar() {
  const t = activeTab(), name = t?.type === 'table' && t.conn === App.conn ? t.table : null;
  $$('#tableList .t').forEach(x => x.classList.toggle('active', x.dataset.t === name));
}
async function reloadTables() {
  try { tablesList = App.conn ? await Schema.loadTables(App.conn) : []; renderTables(); } catch (e) { toast(e.message); }
}
function renderConnSelect() {
  const groups = {}, none = [];
  App.conns.forEach(c => (c.group ? (groups[c.group] ||= []) : none).push(c));
  const opt = c => `<option value="${esc(c.id)}">${esc(connLabel(c))}</option>`;
  $('#conn').innerHTML = none.map(opt).join('') + Object.entries(groups).map(([g, l]) => `<optgroup label="${esc(g)}">${l.map(opt).join('')}</optgroup>`).join('');
  $('#conn').value = baseId(App.conn);
  $('#conn').hidden = !App.conns.length;
}
function renderConnBadge() {
  const c = curConn(), b = $('#connBadge');
  b.hidden = !c;
  if (c) { b.textContent = c.readOnly ? 'read-only' : 'READ-WRITE'; b.classList.toggle('rw', !c.readOnly); }
  $('header').style.setProperty('--envc', c?.env === 'prod' ? (c.color || 'var(--danger)') : 'transparent');
}
function renderWelcome() {
  const w = $('#welcome');
  w.classList.add('welcome');
  w.innerHTML = App.conns.length ? 'Pick a table on the left, build a query visually (+ Query builder) or write SQL (+ SQL).'
    : '<h2>Welcome to Row<span>base</span></h2><p>A small local client for MySQL, PostgreSQL and SQLite.<br>Add a connection to get started.</p><button class="primary" data-add>Add your first connection</button>';
}
async function switchConn(id) {
  const base = baseId(id) || null;
  App.conn = base && keyOf(base, dbOf(id) || store.get('db:' + base, null));
  store.set('conn', base);
  renderConnSelect(); renderConnBadge(); renderTabbar(); showStatus(activeTab());
  if (!id) { tablesList = []; renderTables(); renderDbSelect(); return; }
  renderDbSelect();
  if (needsDatabase()) { tablesList = []; renderTables(); status('Choose a database'); return; }
  status('Loading tables…');
  try {
    tablesList = await Schema.loadTables(App.conn);
    renderTables();
    status(tablesList.length + ' tables');
  } catch (e) { tablesList = []; renderTables(); toast(e.message); status('Connection error'); }
}
/** Database picker next to the connection: server databases; picking one overrides the connection's default. */
async function renderDbSelect() {
  const sel = $('#db'), c = curConn(), key = App.conn;
  sel.hidden = !c || c.driver === 'sqlite';
  if (sel.hidden) return;
  sel.innerHTML = `<option>${esc(dbOf(key) || c.database || '…')}</option>`;
  let d;
  try { d = await api('/api/databases?conn=' + enc(key)); } catch (e) { return; }
  if (key !== App.conn) return;
  const cur = dbOf(key) || d.current || '';
  const opt = n => `<option value="${esc(n)}">${esc(n)}${n === c.database ? ' (default)' : ''}</option>`;
  const user = d.databases.filter(n => !d.system.includes(n)), sys = d.databases.filter(n => d.system.includes(n));
  sel.innerHTML = (cur ? '' : '<option value="" selected disabled>Choose database…</option>') + user.map(opt).join('')
    + (sys.length ? `<optgroup label="System">${sys.map(opt).join('')}</optgroup>` : '');
  sel.value = cur;
  sel.classList.toggle('need', !cur);
}
async function loadConns(selectId) {
  App.conns = await api('/api/conns');
  const want = [selectId, App.conn, store.get('conn', null)].find(id => id && connOf(id));
  renderWelcome();
  await switchConn(want || App.conns[0]?.id || null);
}
function pruneTabs() {
  App.tabs.filter(t => !connOf(t.conn)).forEach(t => { t.el?.remove(); });
  App.tabs = App.tabs.filter(t => connOf(t.conn));
  if (!App.tabs.some(t => t.id === App.active)) App.active = App.tabs[0]?.id || null;
  if (App.active) activate(App.active); else { renderTabbar(); $('#welcome').hidden = false; saveTabs(); }
}

// ------------------------------------------------------------------ connection manager

const CM = {id: null};
const cf = n => $('#cf_' + n);
const CF_TEXT = ['name', 'host', 'socket', 'database', 'user', 'path', 'group'];
function cmList() {
  $('#cmList').innerHTML = App.conns.map(c => `<div class="cm-i${c.id === CM.id ? ' on' : ''}" data-id="${esc(c.id)}"><span class="dot"${c.color ? ` style="background:${esc(c.color)}"` : ''}></span><div><b>${esc(c.name)}</b><small>${esc(c.driver)}${c.env ? ' · ' + esc(c.env) : ''}${c.readOnly ? '' : ' · <span class="rw">read-write</span>'}</small></div></div>`).join('')
    || '<div class="empty">No connections yet</div>';
}
function cmDriver() {
  const d = cf('driver').value, lite = d === 'sqlite';
  $('#cmForm .net').hidden = lite;
  $('#cmForm .file').hidden = !lite;
  cf('port').placeholder = d === 'postgres' ? '5432' : '3306';
  cmTls();
}
// TLS picker over `options` (drivers.tls is the reference): reads any alias, writes sslmode/sslrootcert (accepted by both drivers)
const TLS_KEYS = {mysql: ['ssl-mode', 'sslmode'], postgres: ['sslmode']};
const TLS_MODES = {mysql: {disabled: 'disable', preferred: 'prefer', required: 'require', 'verify-identity': 'verify-full'}, postgres: {allow: 'prefer'}};
function cmTls() {
  const d = cf('driver').value, o = CM.options || {};
  const raw = (TLS_KEYS[d] || []).map(k => o[k]).find(v => v);
  const m = raw ? String(raw).toLowerCase().replace(/_/g, '-') : '';
  const mode = TLS_MODES[d]?.[m] || m;
  cf('tls').value = [...cf('tls').options].some(x => x.value === mode) ? mode : '';
  cf('tls').options[0].textContent = d === 'postgres' ? 'Default (off)' : 'Default (prefer)';
  cf('tlsCa').value = o['ssl-ca'] || o.sslrootcert || '';
  $('#cfCaRow').hidden = !cf('tls').value.startsWith('verify');
}
function cmSetOpt(drop, key, v) {
  const o = {...CM.options};
  [...drop, key].forEach(k => delete o[k]);
  if (v) o[key] = v;
  CM.options = Object.keys(o).length ? o : null;
}
function cmLoad(c) {
  CM.id = c?.id || null;
  CM.options = c?.options ? {...c.options} : null;
  const ssh = c?.ssh || {};
  cf('sshHost').value = ssh.host || ''; cf('sshPort').value = ssh.port || ''; cf('sshUser').value = ssh.user || ''; cf('sshKey').value = ssh.identityFile || '';
  $('#cfSsh').open = !!ssh.host;
  CF_TEXT.forEach(n => (cf(n).value = c?.[n] ?? ''));
  cf('driver').value = c?.driver || 'mysql';
  cf('port').value = c?.port ?? '';
  cf('password').value = '';
  cf('password').placeholder = c ? 'unchanged' : '';
  cf('url').value = '';
  cf('env').value = c?.env || '';
  cf('ro').checked = c ? !!c.readOnly : true;
  cf('color').value = c?.color || '#2f6fec';
  cf('color').toggleAttribute('data-on', !!c?.color);
  $('#cmTitle').textContent = c ? 'Edit connection' : 'New connection';
  $('#cmDel').hidden = !c;
  $('#cmRes').textContent = ''; $('#cmRes').className = 'cm-res';
  $('#cmWarn').hidden = cf('ro').checked;
  cmDriver(); cmList();
}
function openManager(id) {
  const dlg = $('#connDlg');
  cmLoad(connOf(id === undefined ? App.conn : id));
  if (!dlg.open) dlg.showModal();
  cf('name').focus();
}
function cmRead() {
  const d = cf('driver').value, o = {driver: d, readOnly: cf('ro').checked};
  if (CM.id) o.id = CM.id;
  CF_TEXT.forEach(n => (o[n] = cf(n).value.trim()));
  o.port = cf('port').value ? +cf('port').value : null;
  if (cf('env').value) o.env = cf('env').value;
  if (cf('color').hasAttribute('data-on')) o.color = cf('color').value;
  if (CM.options && d !== 'sqlite') o.options = CM.options;
  const sshHost = cf('sshHost').value.trim();
  if (sshHost && d !== 'sqlite') o.ssh = {host: sshHost, port: cf('sshPort').value ? +cf('sshPort').value : null, user: cf('sshUser').value.trim(), identityFile: cf('sshKey').value.trim()};
  if (d === 'sqlite') { o.host = ''; o.socket = ''; o.database = ''; o.user = ''; o.port = null; } else o.path = '';
  const pw = cf('password').value;
  return {conn: o, password: CM.id && pw === '' ? null : pw};
}
function parseConnUrl(str) {
  const m = /^\s*(mysql|mariadb|postgres(?:ql)?|sqlite):\/\/(.*)$/i.exec(str);
  if (!m) return null;
  const sc = m[1].toLowerCase(), dec = x => { try { return decodeURIComponent(x); } catch (e) { return x; } };
  if (sc === 'sqlite') return {driver: 'sqlite', path: dec(m[2].split('?')[0].replace(/^\/\//, '/'))};
  // manual parse: URL() rejects socket URLs with an empty host (mysql://user@/db?socket=…)
  const u = /^(?:([^:@/]*)(?::([^@/]*))?@)?([^:/?]*)(?::(\d+))?(?:\/([^?]*))?(?:\?(.*))?$/.exec(m[2].trim());
  if (!u) return null;
  const qs = Object.fromEntries(new URLSearchParams(u[6] || ''));
  const socket = qs.socket || '';
  delete qs.socket;
  let ssh = null;  // ?ssh=user@bastion:22
  if (qs.ssh) { const m = /^(?:([^@]+)@)?([^:]+)(?::(\d+))?$/.exec(qs.ssh); if (m) ssh = {user: m[1] || '', host: m[2], port: m[3] || ''}; delete qs.ssh; }
  return {driver: sc.startsWith('postgres') ? 'postgres' : 'mysql', host: dec(u[3] || ''), port: u[4] || '', user: dec(u[1] || ''),
    password: dec(u[2] || ''), database: dec(u[5] || ''), socket, options: Object.keys(qs).length ? qs : null, ssh};
}
function cmSay(msg, ok) { const el = $('#cmRes'); el.textContent = msg; el.className = 'cm-res ' + (ok ? 'ok' : 'err'); }
async function cmSave() {
  const b = cmRead();
  if (!b.conn.name) return cf('name').focus();
  try {
    const c = await api('/api/conns/save', b);
    Schema.clear(c.id);
    await loadConns(c.id);
    await api('/api/refresh', {conn: c.id}).catch(() => {});
    Schema.clear(c.id);
    await reloadTables();
    $('#connDlg').close();
    toast('Connection saved', true);
  } catch (e) { cmSay(e.message, false); }
}
async function cmDelete() {
  const c = connOf(CM.id);
  if (!c || !confirm(`Delete connection "${c.name}"?`)) return;
  try {
    await api('/api/conns/delete', {id: c.id});
    Schema.clear(c.id);
    await loadConns();
    pruneTabs();
    cmLoad(connOf(App.conn));
    toast('Connection deleted', true);
  } catch (e) { cmSay(e.message, false); }
}

// ------------------------------------------------------------------ AI / MCP

let aiCfg = null;
async function openAI() {
  const [st, cfg] = await Promise.all([api('/api/settings'), api('/api/mcp/config')]).catch(e => { toast(e.message); return []; });
  if (!st) return;
  aiCfg = cfg;
  const m = st.mcp;
  $('#aiPrompt').textContent = cfg.prompt;
  $('#aiWrites').checked = m.allowWrites; $('#aiWarn').hidden = !m.allowWrites;
  $('#aiFormat').value = m.format; $('#aiToolset').value = m.toolset; $('#aiRows').value = m.maxRows; $('#aiTimeout').value = m.timeout;
  const all = m.connections === '*';
  $('#aiConns').innerHTML = `<label class="chk2"><input type="checkbox" data-all ${all ? 'checked' : ''}> All connections</label>` +
    App.conns.map(c => `<label class="chk2"><input type="checkbox" data-c="${esc(c.name)}" ${all || m.connections.includes(c.name) || m.connections.includes(c.id) ? 'checked' : ''} ${all ? 'disabled' : ''}> ${esc(connLabel(c))} <small>${esc(c.driver)}${c.readOnly ? '' : ' · <span class="rw">read-write</span>'}</small></label>`).join('');
  showSnippet('claude_code');
  $('#aiRes').textContent = '';
  $('#aiDlg').showModal();
}
function showSnippet(k) {
  $$('#aiClients button').forEach(b => b.classList.toggle('on', b.dataset.k === k));
  $('#aiSnippet').textContent = aiCfg[k];
}
async function saveAI() {
  const all = $('#aiConns [data-all]').checked;
  const mcp = {allowWrites: $('#aiWrites').checked, format: $('#aiFormat').value, toolset: $('#aiToolset').value,
    maxRows: +$('#aiRows').value || 200, timeout: +$('#aiTimeout').value || 30,
    connections: all ? '*' : $$('#aiConns [data-c]').filter(x => x.checked).map(x => x.dataset.c)};
  try { await api('/api/settings', {mcp}); $('#aiRes').className = 'cm-res ok'; $('#aiRes').textContent = 'Saved · assistants pick it up on the next call'; }
  catch (e) { $('#aiRes').className = 'cm-res err'; $('#aiRes').textContent = e.message; }
}
const copyText = (text, what) => navigator.clipboard.writeText(text).then(() => toast(`${what} copied`, true), () => toast('Copy failed'));

// ------------------------------------------------------------------ wiring

$('#conn').onchange = e => switchConn(e.target.value);
$('#aiBtn').onclick = openAI;
$('#aiCopy').onclick = () => copyText($('#aiPrompt').textContent, 'Prompt');
$('#aiCopySnippet').onclick = () => copyText($('#aiSnippet').textContent, 'Snippet');
$('#aiClients').onclick = e => { const b = e.target.closest('[data-k]'); if (b) showSnippet(b.dataset.k); };
$('#aiSave').onclick = saveAI;
$('#aiWrites').onchange = e => ($('#aiWarn').hidden = !e.target.checked);
$('#aiConns').onchange = e => { if (e.target.matches('[data-all]')) $$('#aiConns [data-c]').forEach(x => { x.disabled = e.target.checked; if (e.target.checked) x.checked = true; }); };
$('#db').onchange = e => {
  const base = baseId(App.conn), c = connOf(base), db = e.target.value === (c.database || '') ? null : e.target.value;
  store.set('db:' + base, db);
  switchConn(keyOf(base, db));
};
$('#tableFilter').oninput = renderTables;
$('#kindFilter').onchange = renderTables;
$('#connBtn').onclick = () => openManager();
$('#welcome').onclick = e => { if (e.target.closest('[data-add]')) openManager(null); };
$('#cmNew').onclick = () => { cmLoad(null); cf('name').focus(); };
$('#cmList').onclick = e => { const d = e.target.closest('[data-id]'); if (d) { cmLoad(connOf(d.dataset.id)); cf('name').focus(); } };
$('#cmX').onclick = $('#cmCancel').onclick = () => $('#connDlg').close();
$('#cmForm').onsubmit = e => { e.preventDefault(); cmSave(); };
$('#cmDel').onclick = cmDelete;
cf('driver').onchange = cmDriver;
cf('tls').onchange = () => { cmSetOpt(['ssl-mode'], 'sslmode', cf('tls').value); cmTls(); };
cf('tlsCa').oninput = () => cmSetOpt(['ssl-ca'], 'sslrootcert', cf('tlsCa').value.trim());
cf('ro').onchange = () => ($('#cmWarn').hidden = cf('ro').checked);
cf('color').oninput = () => cf('color').setAttribute('data-on', '');
$('#cf_colorX').onclick = () => cf('color').removeAttribute('data-on');
cf('url').oninput = () => {
  const p = parseConnUrl(cf('url').value);
  if (!p) return;
  for (const [k, v] of Object.entries(p)) {
    if (k === 'options') CM.options = v;
    else if (k === 'ssh') { if (v) { cf('sshHost').value = v.host; cf('sshPort').value = v.port; cf('sshUser').value = v.user; $('#cfSsh').open = true; } }
    else cf(k).value = v ?? '';
  }
  cf('url').value = '';
  cmDriver();
};
$('#cmTest').onclick = async () => {
  cmSay('Testing…', true);
  try { const r = await api('/api/conns/test', cmRead()); cmSay(`OK · ${r.version} · ${Number(r.elapsed).toFixed(2)} s`, true); } catch (e) { cmSay(e.message, false); }
};
$('#tableList').onclick = e => { const t = e.target.closest('[data-t]'); if (t) openTable(t.dataset.t); };
$('#newConsole').onclick = () => openConsole();
$('#newBuilder').onclick = () => openBuilder();
$('#historyBtn').onclick = openHistory;
$('#histClose').onclick = () => closeDrawer('#histDrawer');
$('#histFilter').oninput = renderHistory;
$('#histErrors').onchange = renderHistory;
$('#histBody').onclick = e => { const d = e.target.closest('[data-i]'); if (d) { const h = histData[+d.dataset.i]; closeDrawer('#histDrawer'); openConsole(h.sql, {conn: connOf(h.conn) ? keyOf(h.conn, h.db) : App.conn}); } };
$('#rowClose').onclick = () => closeDrawer('#rowDrawer');
$('#rowDel').onclick = () => {
  const {t, ri} = rowCtx, d = pend(t).del, i = d.indexOf(ri);
  if (i >= 0) d.splice(i, 1); else d.push(ri);
  closeDrawer('#rowDrawer');
  renderResult(t);
};
document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key === 's') { const t = activeTab(); if (t && pendCount(t)) { e.preventDefault(); saveEdits(t); } }
});
$('#rowFilter').oninput = renderRow;
$('#rowBody').onclick = e => {
  const ref = e.target.closest('.ref');
  if (!ref || !rowCtx) return;
  const {t, ri} = rowCtx;
  if (ref.dataset.rb !== undefined) {
    const x = Schema.sync(t.conn, t.table).referencedBy[+ref.dataset.rb], v = t.res.rows[ri][t.res.cols.indexOf(x.refColumn)];
    closeDrawer('#rowDrawer');
    if (v !== null) followTo(t, x.table, x.column, v, x.refColumn);
  } else { closeDrawer('#rowDrawer'); followFk(t, ri, +ref.dataset.ci, null); }
};
$('#rowCopy').onclick = () => {
  const {t, ri} = rowCtx;
  navigator.clipboard.writeText(JSON.stringify(Object.fromEntries(t.res.cols.map((c, i) => [c, t.res.rows[ri][i]])), null, 2)).then(() => toast('Row copied as JSON', true));
};
$('#tabbar').addEventListener('click', e => {
  const tab = e.target.closest('.tab');
  if (!tab) return;
  if (e.target.closest('.x')) closeTab(tab.dataset.id); else activate(tab.dataset.id);
});
$('#tabbar').addEventListener('auxclick', e => { const tab = e.target.closest('.tab'); if (tab && e.button === 1) closeTab(tab.dataset.id); });
$('#refreshBtn').onclick = async () => {
  if (!App.conn) return;
  await api('/api/refresh', {conn: App.conn}).catch(e => toast(e.message));
  for (const k in RefsOn) delete RefsOn[k];
  Schema.clear(App.conn);
  await switchConn(App.conn);
  const t = activeTab();
  if (t?.type === 'table' && t.conn === App.conn) loadTable(t);
  toast('Schema cache reset', true);
};
document.addEventListener('keydown', e => {
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); $('#tableFilter').focus(); }
  if (e.key === 'Escape') { closeDrawer('#rowDrawer'); closeDrawer('#histDrawer'); closePops(); }
});

// ------------------------------------------------------------------ updates (GitHub releases, see docs/UPDATES.md)

async function checkUpdate() {
  const v = await api('/api/version').catch(() => null);
  const b = $('#updBtn');
  b.hidden = !v?.available;
  if (!v?.available) return;
  b.textContent = `Update to ${v.latest}`;
  b.title = `Rowbase ${v.latest} is available (you have ${v.current})`;
  b.onclick = async () => {
    if (!v.canSelfUpdate) {
      navigator.clipboard?.writeText(v.how).catch(() => {});
      return alert(`Rowbase ${v.latest} is available (you have ${v.current}).\n\nUpdate with:\n${v.how}\n\n(copied to the clipboard)`);
    }
    if (!confirm(`Update Rowbase ${v.current} → ${v.latest}?\n\nThe binary is replaced and this page reloads in a few seconds.\nRelease notes: ${v.notes_url || ''}`)) return;
    b.disabled = true;
    status(`Downloading Rowbase ${v.latest}…`);
    try { await api('/api/update', {}); } catch (e) { b.disabled = false; status('Update failed'); return toast(e.message); }
    status(`Updated to ${v.latest} — restarting…`);
    for (let i = 0; i < 120; i++) {  // the server re-execs itself on the same port
      await new Promise(r => setTimeout(r, 1000));
      const n = await api('/api/version').catch(() => null);
      if (n && n.current === v.latest) return location.reload();
    }
    status('Updated — restart Rowbase to finish');
  };
}

(async function init() {
  try { await loadConns(); } catch (e) { toast(e.message); }
  const saved = store.get('tabs', []);
  for (const s of saved) if (connOf(s.conn)) App.tabs.push(Object.assign({offset: 0, res: null, chain: [], order: null}, s));
  const act = store.get('activeTab', null);
  if (App.tabs.length) activate(App.tabs.some(t => t.id === act) ? act : App.tabs[0].id);
  else renderTabbar();
  checkUpdate();
})();

// ── Arcarum Route: окно планировщика ────────────────────────────────────────
// Состояние экспедиции собирает фон (arcarumState) из ответов игры — карта,
// где игрок, туман, HP. Здесь — схема карты, обстановка и настройки; сам поиск
// маршрута идёт в arcarum-worker.js, чтобы окно не замирало.
//
// Только чтение и совет: в игру ничего не отправляется и за игрока не ходит.
const A = window.ArcarumCore;
const $ = (id) => document.getElementById(id);

const STATE_KEY = 'arcarumState';
const LOG_KEY = 'arcarumMiasmaLog';
const SETTINGS_KEY = 'arcarumSettings';

const TYPE_COLORS = {
  0: '#6b7280', 1: '#991b1b', 2: '#f59e0b', 3: '#a855f7', 4: '#d946ef', 5: '#3b82f6',
  6: '#facc15', 7: '#22c55e', 8: '#14b8a6', 9: '#06b6d4', 10: '#ec4899', 11: '#ef4444',
};

const DEFAULTS = {
  steps: 20, beam: 15000, useAll: false, teleport: false, autoRun: true,
  mustEnd: true, hard: false, margin: 0, hpPerNode: 10,
  dmg: { 1: { shrinking: 10, closed: 20 }, 2: { shrinking: 15, closed: 30 } },
  weights: null, cost: null,
  // Цель маршрута, см. goalTargets в arcarum-worker.js
  goal: 'max', goalType: 7, goalNode: null, detour: 4,
  // Сколько ходов планировать: само по фазе забега (см. autoSteps) или руками
  stepsAuto: true,
  tab: 'search',
};
let settings = structuredClone(DEFAULTS);

const st = {
  live: null,          // состояние из фона
  state: null,         // то, что сейчас на экране: живое или из файла
  source: 'none',      // 'game' | 'file' | 'none'
  sourceLabel: '',
  replay: null,        // [{ ts, state }] — шаги загруженного лога
  G: null,
  zone: null,
  log: [],
  startOverride: null, // индекс узла, если старт выбран кликом
  manual: new Set(),   // узлы, которые игрок велел обходить
  mapKey: '',
  route: null,         // { res, sig }
  hl: null,            // подсвеченный узел (наведение на строку маршрута)
  busy: false,
};

const num = (v) => {
  if (v === '' || v === null || v === undefined) return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};
const typeName = (t) => A.TYPE_NAMES[t] || ('Type ' + t);
// Имя клетки для таблицы и подсказки: у особых — что именно там (Cultist...)
function spaceName(n) {
  const inc = n.t === 10 && n.sid != null && st.state && st.state.dungeon.incidents;
  return (inc && inc[n.sid]) || typeName(n.t);
}
const round1 = (x) => Math.round(x * 10) / 10;

// Подпись состояния: тот же ход, та же клетка, те же пройденные и туман.
// Игра присылает ответы и на действия без хода — пересчитывать их незачем
function sig(state) {
  if (!state || !state.dungeon) return '';
  const d = state.dungeon;
  const a = (d.miasma_info && d.miasma_info.after) || {};
  return [
    d.map_id, d.node_list.length, d.total_turn, d.current_node_id,
    d.node_list.filter((n) => n.is_visited).length,
    d.node_list.filter((n) => n.is_shrinking).length,
    a.is_miasmic, a.level, a.step,
  ].join('|');
}

// ── Настройки ───────────────────────────────────────────────────────────────
function saveSettings() {
  try { chrome.storage.local.set({ [SETTINGS_KEY]: settings }); } catch (e) { /* окно пережило расширение */ }
}

// Типы с бонусом путеводителя постоянные. hint.target_node_types в ответе —
// не они, а подсказка, которая меняется по ходу забега: «бои, события,
// сундуки», потом «зайди в белый круг» с пустым списком, «магазин», «готовься
// к боссу». Брать веса из неё значило бы на втором этапе ценить одного босса
function weights() {
  if (settings.weights) return settings.weights;
  const w = {};
  for (let t = 0; t <= 11; t++) w[t] = A.DEFAULT_TARGET_TYPES.includes(t) ? 1 : 0;
  return w;
}

function costs() {
  if (settings.cost) return settings.cost;
  const c = {};
  for (let t = 0; t <= 11; t++) c[t] = A.DEFAULT_COST[t] || 1;
  return c;
}

const pct = (id, fallback) => Math.max(0, Math.min(100, num($(id).value) ?? fallback));

function readControls() {
  settings.stepsAuto = $('steps-auto').checked;
  // В режиме «Auto» в поле стоит подсказанное число — ручное не затираем им
  if (!settings.stepsAuto && !$('steps').disabled) settings.steps = Math.max(1, Math.min(40, Math.round(num($('steps').value) || DEFAULTS.steps)));
  settings.beam = Number($('beam').value) || DEFAULTS.beam;
  settings.useAll = $('use-all').checked;
  settings.teleport = $('teleport').checked;
  settings.autoRun = $('auto-run').checked;
  settings.mustEnd = $('must-end').checked;
  settings.hard = $('hard').checked;
  settings.margin = Math.max(0, Math.min(3, Math.round(num($('margin').value) ?? 0)));
  settings.hpPerNode = Math.max(0, num($('hp-per-node').value) ?? DEFAULTS.hpPerNode);
  settings.dmg = {
    1: { shrinking: pct('dmg1s', 10), closed: pct('dmg1c', 20) },
    2: { shrinking: pct('dmg2s', 15), closed: pct('dmg2c', 30) },
  };
  settings.goal = $('goal').value;
  settings.goalType = Number($('goal-type').value);
  settings.detour = Math.max(0, Math.min(20, Math.round(num($('goal-detour').value) ?? 4)));
}

function writeControls() {
  $('steps-auto').checked = settings.stepsAuto;
  $('steps').value = settings.steps;
  $('beam').value = String(settings.beam);
  $('use-all').checked = settings.useAll;
  $('teleport').checked = settings.teleport;
  $('auto-run').checked = settings.autoRun;
  $('must-end').checked = settings.mustEnd;
  $('hard').checked = settings.hard;
  $('margin').value = settings.margin;
  $('hp-per-node').value = settings.hpPerNode;
  $('dmg1s').value = settings.dmg[1].shrinking;
  $('dmg1c').value = settings.dmg[1].closed;
  $('dmg2s').value = settings.dmg[2].shrinking;
  $('dmg2c').value = settings.dmg[2].closed;
  $('goal').value = settings.goal;
  $('goal-type').value = String(settings.goalType);
  $('goal-detour').value = settings.detour;
}

function renderWeights() {
  const w = weights(), c = costs();
  const box = $('weights');
  box.textContent = '';
  for (const h of ['Space', 'Points', 'Moves']) {
    const el = document.createElement('span');
    el.className = 'head';
    el.textContent = h;
    box.append(el);
  }
  const onChange = () => {
    const nw = {}, nc = {};
    box.querySelectorAll('input[data-kind=w]').forEach((i) => { nw[i.dataset.type] = num(i.value) ?? 0; });
    box.querySelectorAll('input[data-kind=c]').forEach((i) => {
      nc[i.dataset.type] = Math.max(1, Math.min(5, Math.round(num(i.value) ?? 1)));
    });
    settings.weights = nw;
    settings.cost = nc;
    saveSettings();
    st.route = null;
    changed();
  };
  for (let t = 0; t <= 11; t++) {
    const lbl = document.createElement('span');
    lbl.innerHTML = `<span class="dot" style="background:${TYPE_COLORS[t]}"></span>`;
    lbl.append(typeName(t));
    const wi = document.createElement('input');
    wi.type = 'number';
    wi.step = '0.5';
    wi.value = w[t] ?? 0;
    wi.dataset.type = t;
    wi.dataset.kind = 'w';
    const ci = document.createElement('input');
    ci.type = 'number';
    ci.step = '1';
    ci.min = '1';
    ci.max = '5';
    ci.value = c[t] ?? 1;
    ci.dataset.type = t;
    ci.dataset.kind = 'c';
    wi.addEventListener('change', onChange);
    ci.addEventListener('change', onChange);
    box.append(lbl, wi, ci);
  }
}

// Сколько ходов планировать сейчас. Забег идёт фазами одной длины — 9 ходов
// спокойно, 20 сужается круг, 9 он замкнут, снова 20 — и «Auto» берёт остаток
// текущей фазы, чтобы не вписывать каждый раз то 9, то 20
function planSteps() {
  if (settings.stepsAuto && st.state) return Math.min(40, A.autoSteps(st.state).steps);
  return settings.steps;
}

function renderSteps() {
  const auto = settings.stepsAuto;
  $('steps').disabled = auto;
  const src = $('steps-src');
  if (auto && st.state) {
    const a = A.autoSteps(st.state);
    $('steps').value = Math.min(40, a.steps);
    src.textContent = a.why;
  } else {
    $('steps').value = settings.steps;
    src.textContent = auto ? '' : 'set by hand';
  }
}

// ── Вкладки настроек ────────────────────────────────────────────────────────
function showTab(name) {
  document.querySelectorAll('.tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.tab === name);
    t.setAttribute('aria-selected', t.dataset.tab === name ? 'true' : 'false');
  });
  document.querySelectorAll('.pane').forEach((p) => { p.hidden = p.dataset.pane !== name; });
}
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
  settings.tab = t.dataset.tab;
  saveSettings();
  showTab(settings.tab);
}));

// ── Цель маршрута ───────────────────────────────────────────────────────────
function goalSpec() {
  if (settings.goal === 'node') return { kind: 'node', node: settings.goalNode };
  if (settings.goal === 'type') return { kind: 'type', type: settings.goalType };
  return { kind: settings.goal };
}

// Под выбором цели — куда именно она ведёт и как далеко, в переходах по связям
function renderGoal() {
  const goal = settings.goal;
  $('goal-type-field').hidden = goal !== 'type';
  $('goal-detour-field').hidden = goal !== 'type' && goal !== 'node';
  // «Где туман не достанет» имеет смысл только для «собрать максимум»: у
  // остальных целей конец задан самой целью
  $('must-end-row').hidden = goal !== 'max';
  document.querySelector('.goal').classList.toggle('with-type', goal === 'type');
  const info = $('goal-info');
  let text = '';
  if (st.G) {
    const start = startIndex();
    const dist = start != null ? A.bfs(A.adjacency(st.G, settings.teleport), [start]) : null;
    const away = (i) => dist && Number.isFinite(dist[i]) ? `${dist[i]} link${dist[i] === 1 ? '' : 's'} away` : 'unreachable';
    if (goal === 'node') {
      const i = settings.goalNode != null ? st.G.idx.get(settings.goalNode) : undefined;
      text = i === undefined
        ? 'Click a space on the map to set the destination.'
        : `Destination: #${st.G.nodes[i].id} ${typeName(st.G.nodes[i].t)}, ${away(i)}.`;
    } else if (goal === 'type') {
      let best = null;
      st.G.nodes.forEach((n, i) => {
        if (i === start || n.t !== settings.goalType || (n.visited && n.t !== 8 && n.t !== 9)) return;
        if (dist && (best === null || dist[i] < dist[best])) best = i;
      });
      text = best === null
        ? `No ${typeName(settings.goalType).toLowerCase()} spaces left on the map.`
        : `Closest: #${st.G.nodes[best].id}, ${away(best)}. The route may pick another one if the way there is richer.`;
    } else if (goal === 'circle') {
      text = st.zone && st.zone.end ? 'Ends inside the circle where this stage of miasma stops.' : 'No miasma circle yet.';
    }
  }
  info.textContent = text;
  info.hidden = !text;
}

// ── Состояние на экране ─────────────────────────────────────────────────────
function show(state, source, label) {
  let G;
  try { G = A.buildGraph(state.dungeon); } catch (e) { return showMsg('data-msg', 'err', 'Could not read the map: ' + e.message); }
  if (!G.nodes.length) return showMsg('data-msg', 'err', 'The map has no nodes.');

  const key = [state.dungeon.map_id, G.nodes.length].join('|');
  if (key !== st.mapKey) { st.manual.clear(); st.route = null; resetZoom(); }
  st.mapKey = key;
  const moved = sig(state) !== sig(st.state);
  st.state = state;
  st.source = source;
  st.sourceLabel = label;
  st.G = G;
  if (moved) st.startOverride = null;
  changed(moved);
}

// Что-то поменялось: карта, настройки, обойдённые узлы. Пересчёт маршрута —
// только если включён автопересчёт, иначе старый остаётся с пометкой
function changed(moved = false) {
  rebuildZone();
  renderAll();
  if (st.G && settings.autoRun && (moved || !st.route)) run();
}

function rebuildZone() {
  st.zone = st.G ? A.zoneModel(st.G, st.state, { margin: settings.margin, manual: st.manual }) : null;
}

function startIndex() {
  if (st.startOverride != null) return st.startOverride;
  const i = st.G.idx.get(st.state.dungeon.current_node_id);
  return i === undefined ? null : i;
}

// Самый слабый из тех, кто на ногах, и сколько выбыло: 0 HP — не «отряд при
// смерти», а павший в бою, лечение его поднимет
function partyHp(state) {
  const p = state && state.party;
  if (!p || !p.length) return null;
  const alive = p.map((m) => m.hp / m.max * 100).filter((v) => v > 0);
  return { lowest: alive.length ? Math.min(...alive) : 0, down: p.length - alive.length };
}

function fogDamage(level, closed) {
  const t = settings.dmg[level] || settings.dmg[2];
  return closed ? t.closed : t.shrinking;
}

function situation() {
  if (!st.zone) return 'none';
  const m = st.zone.m;
  if (!m.active) return 'none';
  return st.zone.shrinking ? 'shrinking' : 'closed';
}

function renderSituation() {
  const sit = situation();
  const badge = $('badge');
  badge.className = 'badge ' + ({ none: 'ok', shrinking: 'warn', closed: 'bad' }[sit] || '');
  const m = st.zone && st.zone.m;
  badge.textContent = !st.G ? '—' : ({
    none: 'No miasma',
    shrinking: `Stage ${m.level} · ${st.zone.movesLeft} moves left`,
    closed: `Stage ${m.level} closed`,
  }[sit]);

  const el = $('situation');
  el.textContent = '';
  if (!st.G) { el.textContent = 'No map loaded.'; return; }
  const z = st.zone;
  const start = startIndex();
  const lines = [];

  if (sit === 'none') {
    lines.push('No miasma on the map. The route collects as many bonus nodes as it can.');
  } else {
    const dmgNow = fogDamage(m.level, sit === 'closed');
    if (sit === 'shrinking') {
      lines.push(`Miasma stage ${m.level}: the circle closes in ${z.movesLeft} move${z.movesLeft === 1 ? '' : 's'}` +
        (z.end && z.end.node != null ? ` around node ${z.end.node}` : '') + '.');
    } else {
      lines.push(`Miasma stage ${m.level}: the circle has closed. Only what is inside is safe.`);
    }
    if (start != null) {
      if (z.danger(start, 0)) {
        lines.push('You are standing in the miasma.');
      } else if (sit === 'shrinking') {
        const k = z.fogMove(start, z.movesLeft);
        lines.push(k === null
          ? 'Your node stays clear until the circle closes.'
          : `Your node is covered after move ${k} — the route loots what it can and gets back in before that.`);
      }
    }
    lines.push(`A move that ends in miasma costs ${dmgNow}% of max HP` +
      (sit === 'shrinking' ? `, ${fogDamage(m.level, true)}% once the circle closes.` : '.'));
    if (z.start && z.start.guessed) lines.push('Where this stage started is estimated, so the first moves of the forecast are rough.');
  }
  const hp = partyHp(st.state);
  if (hp) {
    lines.push(`Lowest party HP: ${Math.round(hp.lowest)}%` +
      (hp.down ? `, ${hp.down} knocked out (a healing space revives them).` : '.'));
  }
  const hit = (st.state.hits || []).slice(-1)[0];
  if (hit && hit.inFog) lines.push(`Last miasma hit: ${round1(hit.pct)}% on turn ${hit.turn} (stage ${hit.level}).`);

  for (const t of lines) {
    const p = document.createElement('p');
    p.textContent = t;
    el.append(p);
  }
}

function renderSource() {
  const s = $('source');
  if (!st.state) {
    s.textContent = st.live ? 'Map available' : 'No map yet — open the expedition map in the game';
    return;
  }
  const d = st.state.dungeon;
  const bits = [];
  if (d.name) bits.push(d.name);
  if (d.total_turn != null) bits.push(`turn ${d.total_turn}`);
  if (d.current_node_id != null) bits.push(`at node ${d.current_node_id}`);
  bits.push(st.sourceLabel);
  s.textContent = bits.join(' · ');
  s.title = s.textContent;
  $('btn-live').disabled = !st.live || st.source === 'game';
}

// ── Магазины ────────────────────────────────────────────────────────────────
// Что в каком магазине, игра показывает только внутри, а ассортимент на весь
// забег один и тот же. Фон записывает его при каждом заходе (state.shops);
// здесь — список по удалённости, с тем, что продано и на что хватает монет
function shopItems(rec) {
  return Object.keys(rec.tabs).sort().flatMap((t) => rec.tabs[t]);
}

function shopStatus(item, coins) {
  if (item.stock <= 0) return 'sold';
  if (coins != null && item.price > coins) return 'short';
  return 'ok';
}

function shopSummary(rec, coins) {
  const items = shopItems(rec);
  const left = items.filter((it) => it.stock > 0);
  const can = left.filter((it) => shopStatus(it, coins) === 'ok');
  return { items, left: left.length, can: can.length };
}

function renderShops() {
  const card = $('shops-card');
  const box = $('shops');
  box.textContent = '';
  if (!st.G) { card.hidden = true; return; }
  const shops = st.state.shops || {};
  const coins = st.state.coins ?? null;
  const all = st.G.nodes.map((n, i) => ({ n, i })).filter(({ n }) => n.t === 8);
  if (!all.length) { card.hidden = true; return; }
  card.hidden = false;
  $('coins').textContent = coins != null ? `· ${coins} coin${coins === 1 ? '' : 's'}` : '';

  const start = startIndex();
  const dist = start != null ? A.bfs(A.adjacency(st.G, settings.teleport), [start]) : null;
  const far = (i) => dist && Number.isFinite(dist[i]) ? dist[i] : Infinity;
  all.sort((a, b) => far(a.i) - far(b.i));

  const unseen = [];
  for (const { n, i } of all) {
    const rec = shops[n.id];
    if (!rec) { unseen.push(n.id); continue; }
    const sum = shopSummary(rec, coins);
    const el = document.createElement('div');
    el.className = 'shop';
    const head = document.createElement('div');
    head.className = 'shop-head';
    const title = document.createElement('b');
    title.textContent = `#${n.id}`;
    const meta = document.createElement('span');
    meta.className = 'muted';
    meta.textContent = (i === start ? 'here' : Number.isFinite(far(i)) ? `${far(i)} link${far(i) === 1 ? '' : 's'} away` : '') +
      ` · ${sum.left ? `${sum.left} left` : 'sold out'}` +
      (rec.turn != null ? ` · seen on turn ${rec.turn}` : '');
    head.append(title, meta);
    if (i !== start && sum.left) {
      const go = document.createElement('button');
      go.className = 'btn';
      go.textContent = 'Go';
      go.title = 'Plan a route to this shop';
      go.addEventListener('click', () => {
        settings.goal = 'node';
        settings.goalNode = n.id;
        $('goal').value = 'node';
        saveSettings();
        st.route = null;
        changed();
        run();
      });
      head.append(go);
    }
    el.append(head);
    const ul = document.createElement('ul');
    for (const it of sum.items) {
      const li = document.createElement('li');
      const stt = shopStatus(it, coins);
      if (stt !== 'ok') li.className = stt;
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = it.name || `Item ${it.id}`;
      name.title = it.name;
      const price = document.createElement('span');
      price.className = 'price';
      price.textContent = stt === 'sold' ? 'sold' : `${it.price}`;
      if (stt === 'short') price.title = `${it.price - coins} coins short`;
      li.append(name, price);
      ul.append(li);
    }
    el.append(ul);
    box.append(el);
  }
  if (unseen.length) {
    const p = document.createElement('div');
    p.className = 'shop-none';
    p.textContent = `Not visited yet: ${unseen.map((id) => '#' + id).join(', ')} — what they sell shows up here after the first visit.`;
    box.append(p);
  }
}

function renderAll() {
  $('empty').hidden = !!st.G;
  $('btn-run').disabled = !st.G || st.busy;
  $('btn-clear-avoid').disabled = !st.manual.size;
  renderSteps();
  const steps = planSteps();
  $('preview').max = steps;
  if (+$('preview').value > steps) $('preview').value = steps;
  $('preview-label').textContent = $('preview').value;
  renderSource();
  renderGoal();
  renderSituation();
  renderShops();
  renderLegend();
  renderResult();
  draw();
}

function renderLegend() {
  const box = $('legend');
  box.textContent = '';
  if (!st.G) return;
  const present = [...new Set(st.G.nodes.map((n) => n.t))].sort((a, b) => a - b);
  for (const t of present) {
    const s = document.createElement('span');
    s.innerHTML = `<span class="dot" style="background:${TYPE_COLORS[t] || '#888'}"></span>`;
    s.append(typeName(t));
    box.append(s);
  }
  const extra = document.createElement('span');
  extra.textContent = 'Big = bonus · faded = visited · red halo = miasma after the chosen move · dashed = circle then · green = where it closes · ◇ = destination · dotted arc = teleport · coin = shop with a recorded stock · wheel zooms, drag moves the zoomed map';
  box.append(extra);
}

// ── Поиск ───────────────────────────────────────────────────────────────────
let worker = null;
let runId = 0;

function ensureWorker() {
  if (worker) return worker;
  worker = new Worker('arcarum-worker.js');
  worker.onmessage = (e) => {
    const { id, res } = e.data || {};
    if (id !== runId) return; // ответ на отменённый запуск
    st.busy = false;
    st.route = { ...st.pending, res };
    st.pending = null;
    renderAll();
  };
  worker.onerror = (e) => {
    st.busy = false;
    st.route = { ...st.pending, res: { error: 'Solver crashed: ' + (e.message || 'unknown error') } };
    worker = null;
    renderAll();
  };
  return worker;
}

function run() {
  if (!st.G) return;
  readControls();
  const start = startIndex();
  if (start == null) {
    st.route = { sig: sig(st.state), res: { error: 'The current node is not on the map — click “Start” and pick a node.' } };
    return renderAll();
  }
  // Новый запуск отменяет недосчитанный: старый ответ уже неактуален
  if (st.busy && worker) { worker.terminate(); worker = null; }
  const opts = {
    start, steps: planSteps(), stepsAuto: settings.stepsAuto, weights: weights(), beam: settings.beam,
    useAll: settings.useAll, teleport: settings.teleport, mustEnd: settings.mustEnd,
    hard: settings.hard, margin: settings.margin, hpPerNode: settings.hpPerNode,
    dmg: settings.dmg, manual: [...st.manual], cost: costs(), goal: goalSpec(), detour: settings.detour,
  };
  st.busy = true;
  const d = st.state.dungeon;
  st.pending = {
    sig: sig(st.state), start, turn: d.total_turn, node: st.G.nodes[start].id,
    override: st.startOverride != null,
  };
  ensureWorker().postMessage({ id: ++runId, state: st.state, opts });
  showMsg('run-msg', '', 'Calculating…');
  $('btn-run').disabled = true;
}

function showMsg(id, kind, text) {
  const el = $(id);
  if (!text) { el.hidden = true; return; }
  el.hidden = false;
  el.className = 'msg ' + kind;
  el.textContent = text;
}

const GOAL_TEXT = {
  final: 'ends where this stage of miasma never reaches',
  horizon: 'ends clear of the miasma at the last planned move, but the circle keeps closing after that',
  none: 'could not end in a safe spot within the planned moves',
};

function renderResult() {
  const box = $('result');
  box.textContent = '';
  $('result-actions').hidden = true;
  if (st.busy) return showMsg('run-msg', '', 'Calculating…');
  const r = st.route && st.route.res;
  if (!r) return showMsg('run-msg', '', '');
  if (r.error) {
    let text = r.error;
    if (r.minSteps) text += ` Set “Moves to plan” to at least ${r.minSteps}.`;
    return showMsg('run-msg', 'err', text);
  }

  const prog = routeProgress();
  const p = prog ? prog.p : 0;
  const notes = [];
  const end = r.steps.length ? st.G.nodes[r.steps[r.steps.length - 1].n] : null;
  if (r.goal === 'node' || r.goal === 'type') {
    if (end) notes.push(`Route ends at #${end.id} ${typeName(end.t)}.`);
  } else if (r.level != null) {
    notes.push(`Route ${GOAL_TEXT[r.goal] || ''}.`);
  }
  if (r.softened) notes.push('There is no way around the miasma — this is the least-damage route.');
  let warn = r.softened || r.goal === 'none' || r.goal === 'horizon';
  if (!prog) {
    notes.push('The map has changed since this route was calculated — recalculate.');
    warn = true;
  } else if (prog.off) {
    notes.push('You have left the route — recalculate.');
    warn = true;
  } else if (p >= r.steps.length) {
    notes.push('Route done — calculate the next one.');
  } else if (prog.miasmaChanged) {
    notes.push('The miasma has changed since this route was calculated — recalculate.');
    warn = true;
  } else if (prog.newFog != null) {
    notes.push(`The rest of the route now runs into miasma at #${st.G.nodes[r.steps[prog.newFog].n].id} — recalculate.`);
    warn = true;
  }
  const left = r.steps.slice(p);
  const gainLeft = left.reduce((a, x) => a + x.g, 0);
  showMsg('run-msg', warn ? 'warn' : 'ok',
    (p > 0 && prog && !prog.off
      ? `${movesAt(st.route, p)} of ${r.len} moves done · ${gainLeft} bonus node${gainLeft === 1 ? '' : 's'} ahead`
      : `${r.len} moves · ${r.gain} bonus node${r.gain === 1 ? '' : 's'}`) +
    (r.fog ? ` · ${r.fog} in miasma (−${round1(r.dmg)}% max HP to everyone)` : ' · no miasma') +
    (notes.length ? '. ' + notes.join(' ') : ''));

  const G = st.G;
  const table = document.createElement('table');
  table.innerHTML = '<thead><tr><th title="Move count when this space is done">Move</th><th>Node</th><th>Type</th><th class="num">+</th><th class="num">Miasma</th></tr></thead>';
  const tb = document.createElement('tbody');
  r.steps.forEach((s, k) => {
    const n = G.nodes[s.n];
    if (!n) return;
    const tr = document.createElement('tr');
    // Карта могла прийти из файла — её значения в разметку не подставляем
    tr.innerHTML = `<td></td><td></td><td><span class="dot" style="background:${TYPE_COLORS[n.t] || '#888'}"></span></td>` +
      `<td class="num">${s.g ? `<span class="gain">+${Number(s.g)}</span>` : ''}</td>` +
      `<td class="num">${s.d ? `<span class="fog">−${round1(s.dmg)}%</span>` : ''}</td>`;
    if (prog && !prog.off) {
      if (k < p) tr.className = 'done';
      else if (k === p) tr.className = 'next';
    }
    tr.children[0].textContent = s.t ?? k + 1;
    tr.children[1].textContent = n.id;
    tr.children[2].append(spaceName(n));
    const from = k === 0 ? r.start : r.steps[k - 1].n;
    if (isWarp(from, s.n)) {
      const em = document.createElement('span');
      em.className = 'pass';
      em.textContent = ` — teleport from #${G.nodes[from].id}`;
      tr.children[2].append(em);
    }
    // Клетку дороже хода маршрут иногда проходит насквозь, отказавшись от неё
    if (s.pass) {
      const em = document.createElement('span');
      em.className = 'pass';
      em.textContent = ' — leave';
      em.title = 'Pass through: refuse the offer (“Leave”) — one move, no bonus';
      tr.children[2].append(em);
    }
    tr.addEventListener('mouseenter', () => { st.hl = s.n; draw(); });
    tr.addEventListener('mouseleave', () => { st.hl = null; draw(); });
    tb.append(tr);
  });
  table.append(tb);
  box.append(table);
  $('result-actions').hidden = false;
}

// ── Схема карты ─────────────────────────────────────────────────────────────
const canvas = $('map');
const ctx = canvas.getContext('2d');
let view = null; // { s, ox, oy } — масштаб и сдвиг координат карты

function css(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

// ── Масштаб и сдвиг карты ───────────────────────────────────────────────────
// Колесо приближает к точке под курсором, перетаскивание двигает. Поверх
// «вписать карту в окно» лежат масштаб z и сдвиг (x, y) в пикселях экрана:
// точка экрана = точка вписанной карты × z + сдвиг
const ZOOM_MAX = 8;
const zoom = { z: 1, x: 0, y: 0 };

function resetZoom() {
  zoom.z = 1; zoom.x = 0; zoom.y = 0;
}

// Карту не уводим за край: приближённая, она всегда закрывает окно целиком
function clampPan() {
  const rect = canvas.getBoundingClientRect();
  zoom.x = Math.min(0, Math.max(rect.width * (1 - zoom.z), zoom.x));
  zoom.y = Math.min(0, Math.max(rect.height * (1 - zoom.z), zoom.y));
}

function fit() {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(rect.width * dpr));
  canvas.height = Math.max(1, Math.round(rect.height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (!st.G) { view = null; return; }
  // Окно могли сузить — сдвиг, годный для прежнего размера, проверяем заново
  if (zoom.z > 1) clampPan();
  const xs = st.G.nodes.map((n) => n.x), ys = st.G.nodes.map((n) => n.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const pad = 22;
  const s = Math.min((rect.width - 2 * pad) / Math.max(1, maxX - minX), (rect.height - 2 * pad) / Math.max(1, maxY - minY));
  // Окно ещё не разложено (или сжато в ноль) — рисовать некуда
  if (!(s > 0)) { view = null; return; }
  view = {
    s: s * zoom.z,
    ox: ((rect.width - (maxX - minX) * s) / 2 - minX * s) * zoom.z + zoom.x,
    oy: ((rect.height - (maxY - minY) * s) / 2 - minY * s) * zoom.z + zoom.y,
  };
  $('btn-fit').hidden = zoom.z === 1;
}

// Сколько ходов маршрута уже сделано. После хода маршрут не выбрасывается:
// игрок идёт по нему, и окно отмечает пройденное. Номер хода растёт на один
// за переход, но на клетке с боем — только после боя, а маршрут может
// заходить в одну клетку дважды, поэтому текущую клетку ищем среди шагов
// маршрута ближе всего к ожидаемому номеру.
// null — маршрут к этой карте не относится; off — игрок с него сошёл
//
// Шаг маршрута — клетка, а не ход: событие стоит два хода. movesAt(r, j) —
// сколько ходов израсходовано, когда маршрут закончил свой j-й шаг
function movesAt(r, j) {
  return j === 0 ? 0 : (r.res.steps[j - 1].t ?? j);
}

function routeProgress() {
  const r = st.route;
  if (!r || !r.res || r.res.error || !st.G) return null;
  if (r.sig === sig(st.state)) return r.start === startIndex() ? { p: 0, off: false } : null;
  // Маршрут от клетки, выбранной кликом, — прикидка, идти по нему некому
  if (r.override || r.node == null) return null;
  const d = st.state.dungeon;
  const ids = [r.node, ...r.res.steps.map((x) => st.G.nodes[x.n] && st.G.nodes[x.n].id)];
  const elapsed = d.total_turn != null && r.turn != null ? d.total_turn - r.turn : 0;
  let p = null;
  ids.forEach((id, j) => {
    if (id !== d.current_node_id) return;
    if (p === null || Math.abs(movesAt(r, j) - elapsed) < Math.abs(movesAt(r, p) - elapsed)) p = j;
  });
  if (p === null) return { p: 0, off: true };

  // Туман мог разойтись не так, как ждали: появился, сменил этап или
  // накрывает клетку остатка маршрута, которую план считал чистой
  const z = st.zone;
  const level = z && z.m.active ? z.m.level : null;
  const out = { p, off: false, miasmaChanged: (r.res.level ?? null) !== level, newFog: null };
  if (z) {
    for (let j = p; j < r.res.steps.length; j++) {
      const x = r.res.steps[j];
      if (!x.d && z.danger(x.n, (x.t ?? j + 1) - movesAt(r, p))) { out.newFog = j; break; }
    }
  }
  return out;
}

// Переход телепортом: из телепорта в телепорт без связи между ними
function isWarp(a, b) {
  const na = st.G.nodes[a], nb = st.G.nodes[b];
  return !!na && !!nb && na.t === 9 && nb.t === 9 && !na.adj.includes(b);
}

// Маршрут рисуем, пока он относится к этой карте и игрок с него не сошёл
function currentRoute() {
  const prog = routeProgress();
  return prog && !prog.off ? { ...st.route, p: prog.p } : null;
}

const P = (x, y) => [x * view.s + view.ox, y * view.s + view.oy];
const PN = (n) => P(n.x, n.y);

function draw() {
  fit();
  const rect = canvas.getBoundingClientRect();
  ctx.clearRect(0, 0, rect.width, rect.height);
  if (!st.G || !view) return;
  const G = st.G;
  const z = st.zone;
  const k = +$('preview').value;
  const bonus = weights();
  const cText = css('--text-hi', '#fff');
  const cEdge = css('--border-3', '#444');
  const cAccent = css('--accent', '#0288d1');
  const cDanger = css('--danger-strong', '#f44336');
  const cOk = css('--ok', '#4caf50');

  // Круги: каким он будет после выбранного хода и где этап закончится
  const ring = (c, color, dash, width) => {
    if (!c) return;
    const [x, y] = P(c.x, c.y);
    ctx.setLineDash(dash);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath(); ctx.arc(x, y, c.r * view.s, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  };
  if (z && z.m.active) {
    ring(z.end, cOk, [], 1.5);
    if (z.shrinking) ring(z.circleAt(k), cDanger, [6, 5], 1.5);
  }

  ctx.strokeStyle = cEdge;
  ctx.lineWidth = 1;
  ctx.beginPath();
  G.nodes.forEach((a, i) => a.adj.forEach((j) => {
    if (j < i) return;
    const [x1, y1] = PN(a), [x2, y2] = PN(G.nodes[j]);
    ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
  }));
  ctx.stroke();

  // Ореол тумана после выбранного хода
  if (z) {
    ctx.fillStyle = cDanger;
    G.nodes.forEach((n, i) => {
      if (!z.danger(i, k)) return;
      const [x, y] = PN(n);
      ctx.globalAlpha = n.shr ? 0.35 : 0.2;
      ctx.beginPath(); ctx.arc(x, y, 10, 0, Math.PI * 2); ctx.fill();
    });
    ctx.globalAlpha = 1;
  }

  // Маршрут (если считался для этой же карты)
  const route = currentRoute();
  const firstStep = new Map();
  if (route) {
    // Пройденная часть — бледнее, оставшаяся — как есть. Прыжок телепорта —
    // пунктирной дугой: прямая через полкарты выглядела бы связью, которой нет
    const ids = [route.start, ...route.res.steps.map((s) => s.n)];
    const pts = ids.map((i) => PN(G.nodes[i]));
    ctx.strokeStyle = cAccent;
    ctx.lineJoin = 'round';
    for (const done of [true, false]) {
      ctx.globalAlpha = done ? 0.3 : 1;
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let j = 0; j + 1 < pts.length; j++) {
        if ((j < route.p) !== done || isWarp(ids[j], ids[j + 1])) continue;
        ctx.moveTo(pts[j][0], pts[j][1]);
        ctx.lineTo(pts[j + 1][0], pts[j + 1][1]);
      }
      ctx.stroke();
      ctx.setLineDash([3, 6]);
      ctx.lineWidth = 2.5;
      for (let j = 0; j + 1 < pts.length; j++) {
        if ((j < route.p) !== done || !isWarp(ids[j], ids[j + 1])) continue;
        const [x1, y1] = pts[j], [x2, y2] = pts[j + 1];
        // Дуга выгибается вбок на четверть длины прыжка
        const cx = (x1 + x2) / 2 + (y1 - y2) * 0.25;
        const cy = (y1 + y2) / 2 + (x2 - x1) * 0.25;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.quadraticCurveTo(cx, cy, x2, y2);
        ctx.stroke();
        ctx.save();
        ctx.setLineDash([]);
        ctx.font = '600 10px Inter, -apple-system, "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const mx = (x1 + 2 * cx + x2) / 4, my = (y1 + 2 * cy + y2) / 4;
        ctx.lineWidth = 3;
        ctx.strokeStyle = css('--bg', '#000');
        ctx.strokeText('teleport', mx, my);
        ctx.fillStyle = cAccent;
        ctx.fillText('teleport', mx, my);
        ctx.restore();
      }
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = 1;
    route.res.steps.forEach((s, i) => {
      if (i >= route.p && !firstStep.has(s.n)) firstStep.set(s.n, i + 1);
    });
  }

  G.nodes.forEach((n, i) => {
    const [x, y] = PN(n);
    const big = (bonus[n.t] || 0) > 0 && !n.visited;
    ctx.globalAlpha = n.visited ? 0.35 : 1;
    ctx.fillStyle = TYPE_COLORS[n.t] || '#888';
    ctx.beginPath(); ctx.arc(x, y, big ? 6 : 4, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
    if (st.manual.has(i)) {
      ctx.strokeStyle = cDanger;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x - 6, y - 6); ctx.lineTo(x + 6, y + 6); ctx.moveTo(x + 6, y - 6); ctx.lineTo(x - 6, y + 6); ctx.stroke();
    }
  });

  // Номера шагов: где маршрут впервые приходит в узел
  if (route) {
    ctx.font = '600 10px Inter, -apple-system, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    route.res.steps.forEach((s, i) => {
      if (firstStep.get(s.n) !== i + 1) return;
      const [x, y] = PN(G.nodes[s.n]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = css('--bg', '#000');
      const label = String(s.t ?? i + 1);
      ctx.strokeText(label, x, y - 7);
      ctx.fillStyle = s.d ? cDanger : (s.g ? css('--ok-soft', '#6abf6e') : cText);
      ctx.fillText(label, x, y - 7);
    });
  }

  const halo = (i, color, r, w) => {
    if (i == null) return;
    const [x, y] = PN(G.nodes[i]);
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
  };
  halo(startIndex(), cText, 9, 2.5);
  halo(st.hl, cAccent, 11, 2.5);

  // Записанный магазин: монетка сверху справа — золотая, если там ещё есть
  // что купить, серая, если всё продано
  const shops = st.state.shops || {};
  G.nodes.forEach((n) => {
    const rec = n.t === 8 && shops[n.id];
    if (!rec) return;
    const [x, y] = PN(n);
    ctx.beginPath();
    ctx.arc(x + 7, y - 7, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = shopSummary(rec, st.state.coins ?? null).left ? '#facc15' : '#6b7280';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = css('--bg', '#000');
    ctx.stroke();
  });

  // Цель: выбранная клетка — ромб, клетки нужного типа — тонкие кольца
  const diamond = (i) => {
    const [x, y] = PN(G.nodes[i]);
    ctx.strokeStyle = cAccent;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(x, y - 12); ctx.lineTo(x + 12, y); ctx.lineTo(x, y + 12); ctx.lineTo(x - 12, y); ctx.closePath();
    ctx.stroke();
  };
  if (settings.goal === 'node' && settings.goalNode != null && G.idx.has(settings.goalNode)) {
    diamond(G.idx.get(settings.goalNode));
  } else if (settings.goal === 'type') {
    G.nodes.forEach((n, i) => {
      if (n.t === settings.goalType && (!n.visited || n.t === 8 || n.t === 9)) halo(i, cAccent, 10, 1.5);
    });
  }
}

// ── Наведение и клики по карте ──────────────────────────────────────────────
function nodeAt(ev) {
  if (!st.G || !view) return null;
  const rect = canvas.getBoundingClientRect();
  const mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
  let best = null, bd = 12 * 12;
  st.G.nodes.forEach((n, i) => {
    const [x, y] = PN(n);
    const d = (x - mx) ** 2 + (y - my) ** 2;
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}

canvas.addEventListener('wheel', (ev) => {
  if (!st.G || !view) return;
  ev.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
  const delta = ev.deltaY * (ev.deltaMode === 1 ? 16 : 1);
  const z2 = Math.min(ZOOM_MAX, Math.max(1, zoom.z * Math.exp(-delta * 0.0015)));
  if (z2 === zoom.z) return;
  // Точка под курсором остаётся на месте
  zoom.x = mx - (mx - zoom.x) * (z2 / zoom.z);
  zoom.y = my - (my - zoom.y) * (z2 / zoom.z);
  zoom.z = z2;
  clampPan();
  $('tip').hidden = true;
  draw();
}, { passive: false });

// Перетаскивание — только у приближённой карты; клик после него не считается
// кликом по клетке, иначе каждый сдвиг ставил бы цель или старт
let drag = null;
let dragged = false;
canvas.addEventListener('mousedown', (ev) => {
  if (ev.button !== 0) return;
  dragged = false;
  drag = { x: ev.clientX, y: ev.clientY, moved: false };
});
window.addEventListener('mousemove', (ev) => {
  if (!drag || zoom.z === 1) return;
  const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 4) return;
  drag.moved = true;
  drag.x = ev.clientX;
  drag.y = ev.clientY;
  zoom.x += dx;
  zoom.y += dy;
  clampPan();
  canvas.style.cursor = 'grabbing';
  $('tip').hidden = true;
  draw();
});
window.addEventListener('mouseup', () => {
  if (!drag) return;
  dragged = drag.moved;
  drag = null;
  canvas.style.cursor = '';
});
$('btn-fit').addEventListener('click', () => { resetZoom(); draw(); });

canvas.addEventListener('mousemove', (ev) => {
  if (drag && drag.moved) return;
  const i = nodeAt(ev);
  const tip = $('tip');
  if (i == null) { tip.hidden = true; return; }
  const n = st.G.nodes[i];
  const z = st.zone;
  const bits = [`#${n.id} ${spaceName(n)}`];
  if (n.visited) bits.push('visited');
  if (st.manual.has(i)) bits.push('avoided');
  if (z) {
    const k = z.fogMove(i, Math.max(z.movesLeft, planSteps()));
    if (k === 0) bits.push('in miasma');
    else if (k !== null) bits.push(`miasma after move ${k}`);
  }
  const route = currentRoute();
  if (route) {
    const at = route.res.steps.map((s, j) => s.n === i ? (s.t ?? j + 1) : null).filter((v) => v);
    if (at.length) bits.push('route move ' + at.join(', '));
  }
  let text = bits.join(' · ');
  const rec = n.t === 8 && st.state.shops && st.state.shops[n.id];
  if (n.t === 8) {
    if (!rec) text += '\nNot visited yet — stock unknown';
    else {
      const coins = st.state.coins ?? null;
      for (const it of shopItems(rec)) {
        const stt = shopStatus(it, coins);
        const label = it.name.length > 60 ? it.name.slice(0, 58) + '…' : it.name;
        text += `\n${stt === 'sold' ? '✗' : stt === 'short' ? '·' : '•'} ${label} — ${stt === 'sold' ? 'sold' : it.price}`;
      }
    }
  }
  tip.textContent = text;
  tip.classList.toggle('multi', text.includes('\n'));
  tip.hidden = false;
  const rect = canvas.getBoundingClientRect();
  const x = ev.clientX - rect.left, y = ev.clientY - rect.top;
  tip.style.left = Math.min(x + 12, rect.width - tip.offsetWidth - 4) + 'px';
  tip.style.top = Math.max(4, y - 28) + 'px';
});
canvas.addEventListener('mouseleave', () => { $('tip').hidden = true; });

canvas.addEventListener('click', (ev) => {
  if (dragged) { dragged = false; return; }
  const i = nodeAt(ev);
  if (i == null) return;
  const mode = document.querySelector('input[name=click]:checked').value;
  if (mode === 'dest') {
    settings.goal = 'node';
    settings.goalNode = st.G.nodes[i].id;
    $('goal').value = 'node';
    saveSettings();
  } else if (mode === 'start') {
    st.startOverride = i === st.G.idx.get(st.state.dungeon.current_node_id) ? null : i;
  } else if (mode === 'danger') {
    if (st.manual.has(i)) st.manual.delete(i); else st.manual.add(i);
  } else {
    return;
  }
  st.route = null;
  changed();
});

// ── Элементы управления ─────────────────────────────────────────────────────
['steps', 'steps-auto', 'beam', 'use-all', 'teleport', 'must-end', 'hard', 'margin', 'hp-per-node',
  'dmg1s', 'dmg1c', 'dmg2s', 'dmg2c'].forEach((id) => {
  $(id).addEventListener('change', () => { readControls(); saveSettings(); st.route = null; changed(); });
});
$('auto-run').addEventListener('change', () => { readControls(); saveSettings(); changed(); });
['goal', 'goal-type', 'goal-detour'].forEach((id) => {
  $(id).addEventListener('change', () => {
    readControls();
    // Цель-клетку выбирают кликом — сразу переключаем клик на неё
    if (id === 'goal' && settings.goal === 'node') document.querySelector('input[name=click][value=dest]').checked = true;
    saveSettings();
    st.route = null;
    changed();
  });
});

$('preview').addEventListener('input', () => { $('preview-label').textContent = $('preview').value; draw(); });
$('btn-run').addEventListener('click', run);
$('btn-clear-avoid').addEventListener('click', () => { st.manual.clear(); st.route = null; changed(); });
$('btn-weights-reset').addEventListener('click', () => { settings.weights = null; settings.cost = null; saveSettings(); renderWeights(); st.route = null; changed(); });

$('btn-copy').addEventListener('click', () => {
  const r = st.route && st.route.res;
  if (!r || r.error) return;
  const text = [st.G.nodes[r.start].id, ...r.steps.map((s) => st.G.nodes[s.n].id)].join(' → ');
  navigator.clipboard.writeText(text).then(
    () => { $('btn-copy').textContent = 'Copied'; setTimeout(() => { $('btn-copy').textContent = 'Copy route'; }, 1200); },
    () => { });
});

// ── Данные: из игры или из файла ────────────────────────────────────────────
// Лог отладки из Loot Tracker прогоняется через тот же разбор, что и живые
// ответы в фоне, — так можно отмотать забег к любому ходу и посмотреть, что
// планировщик посоветовал бы там
function replayCapture(entries) {
  const list = entries
    .filter((e) => e && typeof e.url === 'string' && A.endpointOf(e.url) && typeof e.response === 'string')
    .sort((a, b) => (a.ts || 0) - (b.ts || 0));
  const out = [];
  let state = null;
  for (const e of list) {
    let json;
    try { json = JSON.parse(e.response); } catch (err) { continue; }
    const next = A.reduce(state, A.extractUpdate(e.url, json), e.ts || 0);
    if (!next || next === state) continue;
    state = next;
    if (out.length && sig(out[out.length - 1].state) === sig(state)) out[out.length - 1] = { ts: e.ts, state };
    else out.push({ ts: e.ts, state });
  }
  return out;
}

function showReplay(i) {
  const r = st.replay[i];
  const d = r.state.dungeon;
  $('replay-label').textContent = `${i + 1}/${st.replay.length} · turn ${d.total_turn}`;
  show(r.state, 'file', `${st.replayName}, step ${i + 1}`);
}

function loadText(text, label) {
  let json;
  try { json = JSON.parse(text); } catch (e) { return showMsg('data-msg', 'err', 'Not valid JSON: ' + e.message); }
  st.replay = null;
  $('replay-row').hidden = true;
  if (json && Array.isArray(json.entries)) {
    const steps = replayCapture(json.entries);
    if (!steps.length) return showMsg('data-msg', 'err', 'This log has no expedition responses in it.');
    st.replay = steps;
    st.replayName = label;
    $('replay').max = steps.length - 1;
    $('replay').value = steps.length - 1;
    $('replay-row').hidden = false;
    showMsg('data-msg', 'ok', `Replayed ${steps.length} moves and map loads from ${label}. Drag the slider to go back in the run.`);
    return showReplay(steps.length - 1);
  }
  const upd = A.extractUpdate('/arcarum3/dungeon/content/index', json);
  if (!upd || !upd.dungeon) return showMsg('data-msg', 'err', 'No node_list in this file — it is neither a debug log nor an expedition map.');
  showMsg('data-msg', 'ok', `Loaded ${upd.dungeon.node_list.length} nodes from ${label}.`);
  show(A.reduce(null, upd, Date.now()), 'file', label);
}

$('replay').addEventListener('input', () => { if (st.replay) showReplay(+$('replay').value); });

$('file').addEventListener('change', (ev) => {
  const f = ev.target.files && ev.target.files[0];
  if (!f) return;
  f.text().then((t) => loadText(t, f.name));
  ev.target.value = '';
});
$('btn-live').addEventListener('click', () => {
  if (!st.live) return;
  showMsg('data-msg', '', '');
  st.replay = null;
  $('replay-row').hidden = true;
  show(st.live, 'game', liveLabel());
});

function liveLabel() {
  return st.live ? 'live, ' + new Date(st.live.ts).toLocaleTimeString() : '';
}

function onLive(state) {
  if (!state || !state.dungeon) return;
  st.live = state;
  // Файл, загруженный руками, не перебиваем — игрок вернётся к живым данным
  // кнопкой, когда захочет
  if (st.source === 'file') return renderSource();
  show(state, 'game', liveLabel());
}

function onLog(log) {
  st.log = Array.isArray(log) ? log : [];
  $('log-count').textContent = st.log.length;
  $('btn-log-export').disabled = !st.log.length;
  $('btn-log-clear').disabled = !st.log.length;
}

$('btn-log-export').addEventListener('click', () => {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const blob = new Blob([JSON.stringify({ exported_at: new Date().toISOString(), log: st.log }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `arcarum-miasma-log-${stamp}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

$('btn-log-clear').addEventListener('click', () => {
  if (!confirm(`Delete all ${st.log.length} miasma log entries?`)) return;
  chrome.runtime.sendMessage({ type: 'ARCARUM_LOG_CLEAR' });
});

new ResizeObserver(() => draw()).observe($('map-wrap'));
// Тема меняется на лету — цвета схемы берутся из её переменных
new MutationObserver(() => draw()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

chrome.storage.local.get({ [SETTINGS_KEY]: null, [STATE_KEY]: null, [LOG_KEY]: [] }, (res) => {
  const saved = res[SETTINGS_KEY] || {};
  settings = { ...structuredClone(DEFAULTS), ...saved, dmg: { ...DEFAULTS.dmg, ...(saved.dmg || {}) } };
  writeControls();
  showTab(settings.tab || 'search');
  renderWeights();
  onLog(res[LOG_KEY]);
  if (res[STATE_KEY]) onLive(res[STATE_KEY]);
  else renderAll();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes[LOG_KEY]) onLog(changes[LOG_KEY].newValue);
  if (changes[STATE_KEY]) onLive(changes[STATE_KEY].newValue);
});

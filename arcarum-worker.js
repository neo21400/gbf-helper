// ── Планировщик Arcarum: поиск в отдельном потоке ───────────────────────────
// Широкий луч считается секунду-другую — в потоке окна это замораживало бы
// карту и кнопки. Сюда приходит состояние экспедиции и настройки, обратно
// уходит маршрут.
importScripts('arcarum-core.js');

// Где разрешено закончить путь, если цель — безопасная зона. Сначала там, где
// туман этого этапа не достанет никогда, потом — где чисто хотя бы на последнем
// ходу плана, потом где угодно: маршрут нужен всегда, игроку всё равно куда-то
// идти
function safeTargets(G, z, steps) {
  const out = [];
  if (!z.end) return [{ kind: 'none', set: null }];
  const forGood = new Set(), atEnd = new Set();
  G.nodes.forEach((_, i) => {
    if (!z.danger(i, Math.max(z.movesLeft, steps))) forGood.add(i);
    if (!z.danger(i, steps)) atEnd.add(i);
  });
  if (forGood.size) out.push({ kind: 'final', set: forGood });
  if (atEnd.size && atEnd.size !== forGood.size) out.push({ kind: 'horizon', set: atEnd });
  out.push({ kind: 'none', set: null });
  return out;
}

// Пресеты цели. Во всех маршрут по пути собирает максимум — цель задаёт
// только, где он обязан закончиться:
//  max    — где угодно (или в безопасной зоне, если стоит галочка);
//  circle — в безопасной зоне, без запасного «где угодно»;
//  node   — в выбранной на карте клетке;
//  type   — в ближайшей (по пользе пути, а не по прямой) клетке типа:
//           лечение, магазин, событие... Пройденные клетки большинства типов
//           пусты, а магазин и телепорт работают и после захода
const REUSABLE_TYPES = [8, 9];

function goalTargets(G, z, o, start) {
  const g = o.goal || { kind: 'max' };
  if (g.kind === 'circle') {
    if (!z.end) return { error: 'There is no miasma circle yet — nothing to head for.' };
    return safeTargets(G, z, o.steps).filter((x) => x.set);
  }
  if (g.kind === 'node') {
    const i = G.idx.get(g.node);
    if (i === undefined) return { error: 'Pick the destination node on the map first.' };
    if (i === start) return { error: 'You are already at the chosen node.' };
    return [{ kind: 'node', set: new Set([i]) }];
  }
  if (g.kind === 'type') {
    const set = new Set();
    G.nodes.forEach((n, i) => {
      if (i !== start && n.t === g.type && (!n.visited || REUSABLE_TYPES.includes(n.t))) set.add(i);
    });
    if (!set.size) return { error: `No ${(self.ArcarumCore.TYPE_NAMES[g.type] || 'such').toLowerCase()} spaces left on the map.` };
    return [{ kind: 'type', set }];
  }
  return o.mustEnd ? safeTargets(G, z, o.steps) : [{ kind: 'none', set: null }];
}

function plan(state, o) {
  const A = self.ArcarumCore;
  const G = A.buildGraph(state.dungeon);
  const start = o.start != null ? o.start : G.idx.get(state.dungeon.current_node_id);
  if (start === undefined || start === null) return { error: 'The current node is not on the map.' };
  const z = A.zoneModel(G, state, { margin: o.margin, manual: new Set(o.manual || []) });
  // Урон зависит от этапа и от того, замкнулся ли круг: на втором этапе 15%
  // при сужении и 30% после. Ход, на котором step доходит до 100, уже считается
  // по замкнутому кругу
  const level = z.m.active ? z.m.level : null;
  const dmgTable = o.dmg[level] || o.dmg.later || { shrinking: 15, closed: 30 };
  const dmgAt = (k) => level === null ? 0
    : (z.stepAt(k + (o.margin || 0)) < 100 ? dmgTable.shrinking : dmgTable.closed);
  const party = state.party || [];
  // Туман снимает каждому одну и ту же долю максимального HP, так что отряд
  // гибнет, когда падает самый здоровый. Брать самого слабого нельзя: павший
  // в бою с 0 HP запрещал бы любой путь, хотя остальные на ногах
  const alive = party.map((p) => p.hp / p.max * 100).filter((v) => v > 0);
  const hp0 = alive.length ? Math.max(...alive) : 100;
  const visited = [];
  G.nodes.forEach((n, i) => { if (n.visited) visited.push(i); });

  const base = {
    start, steps: o.steps, weights: o.weights, cost: o.cost, visited, danger: z.danger,
    dmgAt, dmgCost: o.hpPerNode > 0 ? 1 / o.hpPerNode : 0, hp0,
    useAll: o.useAll, beam: o.beam, teleport: o.teleport,
  };
  const goals = goalTargets(G, z, o, start);
  if (goals.error) return goals;
  if (!goals.length) return { error: 'No space stays clear of the miasma within the planned moves.' };
  let res = null, goal = null, softened = false;
  for (const g of goals) {
    // Дойти до клетки — не значит нагулять у неё все ходы плана: бюджет —
    // самый быстрый путь плюс разрешённый крюк, и путь кончается на первом
    // заходе в цель
    const toPlace = g.kind === 'node' || g.kind === 'type';
    let steps = o.steps;
    if (toPlace) {
      const d = A.bfs(A.adjacency(G, o.teleport), g.set)[start];
      // Плюс заход в саму цель, если она дороже хода: событие, ради которого
      // идут, стоит два
      const extra = Math.max(0, ...[...g.set].map((i) => ((o.cost && o.cost[G.nodes[i].t]) || 1) - 1));
      // Остаток фазы («Auto») дорогу к цели не ограничивает: идти до лечения
      // надо, даже если до тумана остался ход
      const cap = o.stepsAuto ? 40 : o.steps;
      if (Number.isFinite(d)) steps = Math.min(cap, d + extra + Math.max(0, o.detour ?? 4));
    }
    const run = { ...base, steps, target: g.set, stopAtTarget: toPlace };
    res = A.solve(G, { ...run, hardAvoid: o.hard });
    // Обойти туман целиком не вышло — путь с наименьшим уроном лучше пустого
    if (res.error && o.hard) {
      const soft = A.solve(G, { ...run, hardAvoid: false });
      if (!soft.error) { res = soft; softened = true; }
    }
    goal = g.kind;
    if (!res.error) break;
  }
  if (!res.error) Object.assign(res, { goal, softened, start, hp0, level });
  return res;
}

self.onmessage = (e) => {
  const { id, state, opts } = e.data || {};
  try {
    self.postMessage({ id, res: plan(state, opts) });
  } catch (err) {
    self.postMessage({ id, res: { error: 'Solver failed: ' + (err && err.message || err) } });
  }
};

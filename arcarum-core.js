// ── Arcarum: ядро планировщика маршрута ─────────────────────────────────────
// Без DOM и без chrome.*: тот же файл грузят фон (собирает состояние карты из
// ответов игры), окно планировщика, воркер поиска и тесты в Node.
//
// Три части:
//  1. extractUpdate/reduce — из ответов /arcarum3/dungeon/* собирают текущее
//     состояние экспедиции. Полная карта приходит только при загрузке экрана
//     карты; ходы по пустым клеткам её не перезагружают, поэтому всё, что
//     меняется за ход (клетка, ход, туман, HP), берётся из ответов на сам ход.
//  2. zoneModel — где будет туман через k ходов.
//  3. solve — поиск маршрута лучом по слоям.
//
// Правила тумана выведены из записанного забега (Allotropic Microcosm, map 3):
//  - туман идёт этапами (miasma_info.after.level). Этап длится 20 ходов:
//    step растёт на 5 за ход от 0 до 100, miasma_stop_countdown убывает с 20;
//  - безопасная зона — круг, который за этап равномерно по step и сужается,
//    и сдвигается: от круга, где закончился прошлый этап, к новому центру.
//    Клетку накрывает на первом ходу, когда она оказывается вне круга;
//  - новый центр игра присылает в начале этапа: center_position_x/y (в них
//    сдвиг +44/+86 относительно координат узлов) или center_node_id;
//  - конечный радиус: 670 у первого этапа, около 70 у второго (только клетка
//    босса). Стартовый круг первого этапа игра не присылает — он подобран по
//    забегу и для другой карты оценивается грубо;
//  - ход, закончившийся в тумане, стоит процент от максимального HP каждому
//    в отряде. На втором этапе — 15%, пока круг сужается, и 30% после того,
//    как он замкнулся; для первого этапа урон в запись ещё не попадал;
//  - после победы над боссом туман снимается целиком (is_miasmic: false),
//    и цикл начинается заново.
// На записанном забеге модель с самого начала этапа угадывает ход накрытия у
// 118 клеток из 122, остальные 4 — с ошибкой в один ход в обе стороны.
(function (root) {
  'use strict';

  const TYPE_NAMES = {
    0: 'Empty', 1: 'Boss', 2: 'Battle', 3: 'Strong foe', 4: 'Ruler',
    5: 'Event', 6: 'Chest', 7: 'Healing', 8: 'Shop', 9: 'Teleporter',
    10: 'Special', 11: 'Terrifying foe',
  };
  // Бонус путеводителя: бой, событие, сундук. Из hint.target_node_types его не
  // взять — это подсказка, которая меняется по ходу забега (см. arcarum.js)
  const DEFAULT_TARGET_TYPES = [2, 5, 6];
  // Сколько ходов стоит первый заход в клетку. Событие — два, если брать его
  // предложение (см. solve); всё остальное — один
  const DEFAULT_COST = { 5: 2 };
  const HEAL_TYPE = 7;
  const HEAL_PCT = 30;

  // center_position_x/y приходят в координатах экрана, а узлы — в координатах
  // своих иконок: у центра-узла (27) это ровно +44/+86
  const CENTER_OFFSET_X = 44;
  const CENTER_OFFSET_Y = 86;
  const STEP_PER_MOVE = 5;
  const LEVEL_END_RADIUS = { 1: 670, 2: 70 };
  const LATER_END_RADIUS = 70;
  // Забег идёт фазами, и в обоих записанных забегах они одинаковой длины:
  // 9 ходов спокойно (от старта и после победы над боссом), 20 — сужается
  // первый круг, 9 — он замкнут, 20 — сужается второй, дальше — до босса
  const CALM_MOVES = 9;
  const CLOSED_GAP_MOVES = 9;
  const AFTER_LAST_MOVES = 10;
  // Стартовый круг первого этапа по картам. Для map 3 подобран по забегу
  const MAP_START = { 3: { x: 1315, y: 820, r: 1640 } };

  const int = (v) => {
    const n = typeof v === 'string' && /^-?\d{1,12}$/.test(v) ? Number(v) : v;
    return Number.isSafeInteger(n) ? n : null;
  };
  const bool = (v) => v === true || v === 1 || v === '1';

  // ── 1. Ответы игры → компактные обновления ─────────────────────────────────
  function findDungeon(o, depth = 0) {
    if (!o || typeof o !== 'object' || depth > 8) return null;
    if (Array.isArray(o.node_list)) return o;
    for (const k in o) {
      const v = o[k];
      if (v && typeof v === 'object') {
        const r = findDungeon(v, depth + 1);
        if (r) return r;
      }
    }
    return null;
  }

  // Только известные поля и только числа/флаги: ответ пришёл из мира страницы,
  // а рядом с картой лежат сведения об игроке, которые хранить незачем
  function cleanMiasmaSide(s) {
    if (!s || typeof s !== 'object') return null;
    return {
      is_miasmic: bool(s.is_miasmic),
      step: int(s.step),
      miasma_stop_countdown: int(s.miasma_stop_countdown),
      level: int(s.level),
      status: int(s.status),
      base_pattern_id: int(s.base_pattern_id),
      pattern_id: int(s.pattern_id),
      center_node_id: int(s.center_node_id),
      center_position_x: int(s.center_position_x),
      center_position_y: int(s.center_position_y),
    };
  }

  function cleanMiasma(mi) {
    if (!mi || typeof mi !== 'object') return null;
    return {
      before: cleanMiasmaSide(mi.before),
      after: cleanMiasmaSide(mi.after),
      shrink_node_ids: Array.isArray(mi.shrink_node_ids)
        ? mi.shrink_node_ids.slice(0, 500).map(int).filter((v) => v !== null) : [],
    };
  }

  function cleanParty(list) {
    if (!Array.isArray(list)) return null;
    const out = [];
    for (const p of list.slice(0, 12)) {
      if (!p || typeof p !== 'object') continue;
      const hp = int(p.hp), max = int(p.max_hp);
      if (hp === null || max === null || max <= 0) continue;
      out.push({ hp, max });
    }
    return out.length ? out : null;
  }

  function cleanDungeon(d) {
    if (!d || !Array.isArray(d.node_list) || !d.node_list.length || d.node_list.length > 500) return null;
    const nodes = [];
    for (const n of d.node_list) {
      if (!n || typeof n !== 'object') return null;
      const id = int(n.node_id), x = int(n.position_x), y = int(n.position_y), t = int(n.node_type);
      if (id === null || x === null || y === null || t === null) return null;
      nodes.push({
        node_id: id, position_x: x, position_y: y, node_type: t,
        adjacent_node_ids: Array.isArray(n.adjacent_node_ids)
          ? n.adjacent_node_ids.slice(0, 16).map(int).filter((v) => v !== null) : [],
        is_shrinking: bool(n.is_shrinking), is_visited: bool(n.is_visited),
        special_incident_id: int(n.special_incident_id),
      });
    }
    // Названия особых клеток (тип 10): Cultist, Cult Founder, портал... Игра
    // отдаёт их списком «название → номера», здесь — «номер → название»
    const incidents = {};
    for (const info of Array.isArray(d.node_icon_info) ? d.node_icon_info.slice(0, 40) : []) {
      if (!info || int(info.node_type) !== 10 || typeof info.name !== 'string') continue;
      for (const sid of Array.isArray(info.special_incident_ids) ? info.special_incident_ids.slice(0, 40) : []) {
        const k = int(sid);
        if (k !== null) incidents[k] = info.name.slice(0, 60);
      }
    }
    return {
      incidents,
      map_id: int(d.map_id),
      name: typeof d.name === 'string' ? d.name.slice(0, 80) : '',
      current_node_id: int(d.current_node_id),
      // Монеты Сефиры — ими платят в магазинах
      coins: int(d.possession_arcarum3_dungeon_point),
      total_turn: int(d.total_turn),
      node_list: nodes,
      miasma_info: cleanMiasma(d.miasma_info),
    };
  }

  // Имя эндпоинта: /rest/arcarum3/dungeon/move_node → move_node,
  // /arcarum3/dungeon/content/index/0 → content/index
  function endpointOf(url) {
    const m = /\/arcarum3\/dungeon\/([a-z0-9_\/]+)/i.exec(String(url || ''));
    return m ? m[1].replace(/\/\d+$/, '').slice(0, 60) : null;
  }

  // Товар магазина. Имена эффектов игра размечает «@@» на месте переносов строк
  function cleanShopItem(it) {
    if (!it || typeof it !== 'object') return null;
    const id = int(it.lineup_id), price = int(it.price);
    if (id === null || price === null) return null;
    const name = String(it.name || it.item_name || '').replace(/@@/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);
    return {
      id, price, name,
      stock: int(it.stock_num) ?? 0,
      kind: int(it.item_type),
      rarity: int(it.rarity),
    };
  }

  // Одно обновление из одного ответа. null — в ответе нет ничего для планировщика
  function extractUpdate(url, json) {
    const endpoint = endpointOf(url);
    if (!endpoint || !json || typeof json !== 'object') return null;
    if (Array.isArray(json)) {
      const party = endpoint === 'party_status' ? cleanParty(json) : null;
      return party ? { endpoint, party } : null;
    }
    const dg = findDungeon(json);
    if (dg) {
      const dungeon = cleanDungeon(dg);
      return dungeon ? { endpoint, dungeon } : null;
    }
    const upd = { endpoint };
    // Ассортимент магазина: вкладка 1 — эффекты путеводителя и стирание,
    // вкладка 2 — свитки и редкие предметы. Номер вкладки — в адресе
    const tab = /\/dungeon_shop_lineup\/(\d{1,2})/.exec(String(url || ''));
    if (tab && Array.isArray(json.item_list)) {
      upd.shop = { tab: Number(tab[1]), items: json.item_list.slice(0, 40).map(cleanShopItem).filter(Boolean) };
    }
    if (int(json.after_coin) !== null) upd.coins = int(json.after_coin);
    if (json.miasma_info) upd.miasma = cleanMiasma(json.miasma_info);
    if (int(json.total_turn) !== null) upd.total_turn = int(json.total_turn);
    if (int(json.after_current_node_id) !== null) upd.to = int(json.after_current_node_id);
    if (int(json.node_type) !== null) upd.node_type = int(json.node_type);
    if (json.is_visited_node !== undefined) upd.visited = bool(json.is_visited_node);
    // Урон (ловушка события, туман) приходит в сценарии хода: HP до и после
    for (const a of Array.isArray(json.action_scenario_list) ? json.action_scenario_list : []) {
      if (!a || typeof a !== 'object') continue;
      const before = cleanParty(a.before_party_status), after = cleanParty(a.after_party_status);
      if (after) {
        upd.party = after;
        if (before && before.length === after.length) upd.hit = { before, after };
      }
    }
    return Object.keys(upd).length > 1 ? upd : null;
  }

  // ── 1б. Обновления → состояние экспедиции ──────────────────────────────────
  // state: { ts, dungeon, party:[{hp,max}], zones:{ [level]: {x,y,node,turn} }, hits:[...],
  //          coins, shops:{ [node_id]: { turn, ts, tabs:{ [1|2]: [товар] } } } }
  // zones помнит центр каждого этапа: следующий этап начинается с круга, где
  // закончился прошлый, а игра его уже не присылает
  function markShrink(dungeon, ids) {
    if (!ids || !ids.length) return;
    const set = new Set(ids);
    for (const n of dungeon.node_list) if (set.has(n.node_id)) n.is_shrinking = true;
  }

  function rememberZone(state) {
    const a = state.dungeon.miasma_info && state.dungeon.miasma_info.after;
    if (!a || !a.is_miasmic || a.level === null) return;
    let x = null, y = null, node = a.center_node_id;
    const cn = node !== null ? state.dungeon.node_list.find((n) => n.node_id === node) : null;
    if (cn) { x = cn.position_x; y = cn.position_y; }
    else if (a.center_position_x !== null && a.center_position_y !== null) {
      x = a.center_position_x - CENTER_OFFSET_X;
      y = a.center_position_y - CENTER_OFFSET_Y;
    }
    if (x === null) return;
    const prev = state.zones[a.level];
    const turn = state.dungeon.total_turn !== null && a.step !== null
      ? state.dungeon.total_turn - a.step / STEP_PER_MOVE : null;
    state.zones[a.level] = { x, y, node, turn: prev && prev.turn !== null ? prev.turn : turn };
  }

  // Фаза забега и ход, с которого она идёт: по ней окно само решает, на
  // сколько ходов планировать. Ход начала верен, только если фазу застали с
  // самого начала; иначе — с первого хода, когда её увидели
  function phaseKey(dg) {
    const a = dg.miasma_info && dg.miasma_info.after;
    return a && a.is_miasmic ? `${a.level}:${a.status}` : 'calm';
  }
  function notePhase(state) {
    const key = phaseKey(state.dungeon);
    const turn = state.dungeon.total_turn;
    if (!state.phase || state.phase.key !== key) state.phase = { key, since: turn };
  }

  // Сколько ходов планировать сейчас и почему
  function autoSteps(state) {
    const dg = state.dungeon;
    const m = readMiasma(dg);
    const turn = dg.total_turn ?? 0;
    const since = state.phase && state.phase.key === phaseKey(dg) ? state.phase.since ?? turn : turn;
    const left = (n) => Math.max(1, n - Math.max(0, turn - since));
    if (!m.active) {
      return { steps: left(CALM_MOVES), why: 'until the miasma appears' };
    }
    if (m.step !== null && m.step < 100 && m.countdown !== null) {
      return { steps: Math.max(1, Math.ceil((100 - m.step) / STEP_PER_MOVE)), why: 'until the circle closes' };
    }
    if (m.level === 1) return { steps: left(CLOSED_GAP_MOVES), why: 'until the next stage starts' };
    return { steps: AFTER_LAST_MOVES, why: 'the circle has closed for good' };
  }

  function reduce(prev, upd, ts) {
    if (!upd) return prev;
    let state = prev ? {
      ...prev,
      zones: { ...(prev.zones || {}) },
      hits: (prev.hits || []).slice(-50),
    } : null;

    if (upd.dungeon) {
      const d = upd.dungeon;
      const pd = state && state.dungeon;
      // Та же экспедиция: та же карта, ход не убыл. Иначе начинаем с чистого
      // листа — центры этапов прошлого забега к этому отношения не имеют
      const sameRun = pd && pd.map_id === d.map_id && pd.node_list.length === d.node_list.length
        && (d.total_turn === null || pd.total_turn === null || d.total_turn >= pd.total_turn);
      state = sameRun
        ? { ...state, dungeon: d }
        : { dungeon: d, party: null, zones: {}, hits: [], shops: {} };
      if (d.coins !== null) state.coins = d.coins;
    } else {
      if (!state || !state.dungeon) return prev;
      // Узлы меняются по месту — копируем, чтобы прошлое состояние осталось целым
      const d = state.dungeon;
      state.dungeon = { ...d, node_list: d.node_list.map((n) => ({ ...n })) };
      const dg = state.dungeon;
      if (upd.to !== undefined && dg.node_list.some((n) => n.node_id === upd.to)) dg.current_node_id = upd.to;
      if (upd.total_turn !== undefined) dg.total_turn = upd.total_turn;
      if (upd.miasma) {
        dg.miasma_info = { ...upd.miasma, shrink_node_ids: [] };
        // После босса туман сходит в ответе на ход, а карта перезагрузится
        // позже — накрытые клетки снимаем сразу
        if (upd.miasma.after && !upd.miasma.after.is_miasmic) {
          for (const n of dg.node_list) n.is_shrinking = false;
        }
        markShrink(dg, upd.miasma.shrink_node_ids);
      }
      // Узел засчитан пройденным только по окончании его события; тип у
      // пройденного становится «пусто»
      if (upd.endpoint === 'finish_node_event' && upd.visited) {
        const cur = dg.node_list.find((n) => n.node_id === dg.current_node_id);
        if (cur) {
          cur.is_visited = true;
          if (upd.node_type !== undefined) cur.node_type = upd.node_type;
        }
      }
    }
    if (upd.party) state.party = upd.party;
    if (upd.coins !== undefined) state.coins = upd.coins;
    // Ассортимент магазина постоянный на весь забег — проданное остаётся
    // проданным, меняются только цены, — так что последний увиденный список и
    // есть то, что там сейчас. Записываем на клетку, где стоит игрок
    if (upd.shop) {
      const node = state.dungeon.current_node_id;
      const shops = { ...(state.shops || {}) };
      const prevShop = shops[node] || { tabs: {} };
      shops[node] = {
        turn: state.dungeon.total_turn, ts,
        tabs: { ...prevShop.tabs, [upd.shop.tab]: upd.shop.items },
      };
      state.shops = shops;
    }
    // Тот же сценарий хода приносит и лечение — в журнал урона идёт только урон
    const pct = upd.hit ? upd.hit.before.map((p, i) => (p.hp - upd.hit.after[i].hp) / p.max * 100) : [];
    if (pct.length && Math.max(...pct) > 0.5) {
      const a = state.dungeon.miasma_info && state.dungeon.miasma_info.after;
      state.hits.push({
        ts, turn: state.dungeon.total_turn, node: state.dungeon.current_node_id,
        level: a ? a.level : null, step: a ? a.step : null, status: a ? a.status : null,
        inFog: !!(state.dungeon.node_list.find((n) => n.node_id === state.dungeon.current_node_id) || {}).is_shrinking,
        pct: Math.round(Math.max(...pct) * 100) / 100,
      });
    }
    // Туман сошёл (босс побеждён) — следующий цикл начнёт этапы заново, и
    // центры прошлого цикла к нему не относятся
    const after = state.dungeon.miasma_info && state.dungeon.miasma_info.after;
    if (after && !after.is_miasmic && Object.keys(state.zones).length) state.zones = {};
    rememberZone(state);
    notePhase(state);
    state.ts = ts;
    return state;
  }

  // ── 2. Граф и туман ────────────────────────────────────────────────────────
  // «Пройдена» для планировщика — пройдена и пуста. is_visited игра не
  // сбрасывает, когда на пройденной клетке появляется новое: на 9-м ходу и
  // после убийства босса на пустых клетках возникают Cultist, Cult Founder,
  // особые события — с is_visited: true. А отработанную клетку игра сама
  // делает пустой (тип 0). Пройденный магазин, босс, правитель после
  // отступления из боя тоже остаются доступны
  function buildGraph(dg) {
    const nodes = dg.node_list.map((n) => ({
      id: n.node_id, x: n.position_x, y: n.position_y, t: n.node_type,
      visited: !!n.is_visited && n.node_type === 0, shr: !!n.is_shrinking, adj: [],
      sid: n.special_incident_id ?? null,
    }));
    const idx = new Map(nodes.map((n, i) => [n.id, i]));
    // Связи в ответе бывают односторонними — делаем симметричными
    dg.node_list.forEach((n, i) => {
      (n.adjacent_node_ids || []).forEach((a) => {
        const j = idx.get(a);
        if (j === undefined || j === i) return;
        if (!nodes[i].adj.includes(j)) nodes[i].adj.push(j);
        if (!nodes[j].adj.includes(i)) nodes[j].adj.push(i);
      });
    });
    return { nodes, idx };
  }

  function bfs(adj, sources) {
    const dist = new Array(adj.length).fill(Infinity);
    const q = [];
    for (const s of sources) { dist[s] = 0; q.push(s); }
    for (let h = 0; h < q.length; h++) {
      const u = q[h];
      for (const v of adj[u]) if (dist[v] === Infinity) { dist[v] = dist[u] + 1; q.push(v); }
    }
    return dist;
  }

  // Стартовый круг первого этапа, если для карты нет подобранного: середина
  // карты и радиус чуть больше её полудиагонали — на map 3 так выходит близко
  // к подобранному, но это всё равно догадка
  function guessMapStart(G) {
    const xs = G.nodes.map((n) => n.x), ys = G.nodes.map((n) => n.y);
    const x = (Math.min(...xs) + Math.max(...xs)) / 2, y = (Math.min(...ys) + Math.max(...ys)) / 2;
    return { x, y, r: Math.hypot(Math.max(...xs) - x, Math.max(...ys) - y) * 1.15, guessed: true };
  }

  // Круг, где закончился прошлый этап, когда его центр не запомнен (окно
  // открыли посреди забега): середина и охват всех ещё чистых клеток
  function guessPrevEnd(G, level) {
    const clean = G.nodes.filter((n) => !n.shr);
    if (!clean.length) return null;
    const xs = clean.map((n) => n.x), ys = clean.map((n) => n.y);
    const x = (Math.min(...xs) + Math.max(...xs)) / 2, y = (Math.min(...ys) + Math.max(...ys)) / 2;
    const r = Math.max(LEVEL_END_RADIUS[level] || LATER_END_RADIUS, ...clean.map((n) => Math.hypot(n.x - x, n.y - y)));
    return { x, y, r, guessed: true };
  }

  function readMiasma(dg) {
    const a = (dg && dg.miasma_info && dg.miasma_info.after) || {};
    return {
      active: !!a.is_miasmic,
      level: a.level ?? null,
      step: a.step ?? null,
      countdown: a.miasma_stop_countdown ?? null,
      status: a.status ?? null,
      pattern: a.pattern_id ?? null,
      basePattern: a.base_pattern_id ?? null,
    };
  }

  // Туман на горизонте планирования. danger(i, k): клетка i в тумане после k
  // ходов от текущего. Монотонно: накрытая клетка остаётся накрытой.
  // opts.margin — на сколько ходов раньше считать приход тумана (запас на
  // ошибку модели)
  function zoneModel(G, state, opts = {}) {
    const dg = state.dungeon;
    const m = readMiasma(dg);
    const flagged = new Set();
    G.nodes.forEach((n, i) => { if (n.shr) flagged.add(i); });
    const manual = opts.manual || new Set();
    const margin = opts.margin || 0;
    const out = { m, flagged, start: null, end: null, shrinking: false, movesLeft: 0, circleAt: () => null };

    const zones = state.zones || {};
    const z = m.active && m.level !== null ? zones[m.level] : null;
    if (z) {
      out.end = { x: z.x, y: z.y, r: LEVEL_END_RADIUS[m.level] ?? LATER_END_RADIUS, node: z.node };
      if (m.level === 1) {
        out.start = MAP_START[dg.map_id] ? { ...MAP_START[dg.map_id] } : guessMapStart(G);
      } else {
        const p = zones[m.level - 1];
        out.start = p ? { x: p.x, y: p.y, r: LEVEL_END_RADIUS[m.level - 1] ?? LATER_END_RADIUS }
          : guessPrevEnd(G, m.level - 1);
      }
      out.shrinking = m.step !== null && m.step < 100 && m.countdown !== null;
      out.movesLeft = out.shrinking ? Math.ceil((100 - m.step) / STEP_PER_MOVE) : 0;
    }

    const stepAt = (k) => out.shrinking ? Math.min(100, m.step + STEP_PER_MOVE * Math.max(0, k)) : 100;
    out.stepAt = stepAt;
    if (out.start && out.end) {
      out.circleAt = (k) => {
        const t = stepAt(k) / 100;
        return {
          x: out.start.x + (out.end.x - out.start.x) * t,
          y: out.start.y + (out.end.y - out.start.y) * t,
          r: out.start.r + (out.end.r - out.start.r) * t,
        };
      };
    }
    const circles = [];
    const circle = (k) => circles[k] || (circles[k] = out.circleAt(k));
    out.danger = (i, k) => {
      if (flagged.has(i) || manual.has(i)) return true;
      const c = circle(Math.max(0, k + margin));
      if (!c) return false;
      const n = G.nodes[i];
      return Math.hypot(n.x - c.x, n.y - c.y) > c.r;
    };
    // На каком ходу клетку накроет (0 — уже), null — не накроет до конца этапа
    out.fogMove = (i, horizon) => {
      for (let k = 0; k <= horizon; k++) if (out.danger(i, k)) return k;
      return null;
    };
    return out;
  }

  // ── 3. Поиск пути: beam search по слоям ────────────────────────────────────
  // Состояние — (узел, множество посещённых). Очки: веса типов за первый заход
  // минус урон тумана, переведённый в очки (dmgCost очков за 1% HP). HP
  // отслеживается, чтобы не предлагать путь, на котором отряд погибнет: туман
  // снимает процент максимального HP, лечение возвращает 30%.
  //
  // Слой — номер хода, а не число переходов: клетка может стоить больше хода.
  // Событие, если брать его предложение, стоит два: игра сама пишет "turn": 1
  // у таких вариантов, а «Fight» ведёт в бой, который тоже отнимает ход.
  // Обычный бой — один ход: на входе счётчик не растёт, растёт после боя.
  // Повторный заход стоит ход всегда — событие уже разыграно. Через клетку
  // дороже хода можно и пройти, отказавшись от предложения («Leave»): ход,
  // без бонуса, а клетка всё равно считается пройденной.
  //
  // stopAtTarget: путь кончается на первом же заходе в цель — «дойти до
  // лечения», а не «закончить у лечения, нагуляв ходы».
  //
  // Туман для клетки, где стоишь несколько ходов, проверяется на последнем из
  // них: опасность монотонна, так что накрыло на входе — накрыто и на выходе.
  //
  // o: { start, steps, weights, cost:{type: ходов}, visited, danger:(i,k)=>bool,
  //      dmgAt:(k)=>% HP, dmgCost, hp0, hardAvoid, target:Set|null,
  //      stopAtTarget, useAll, beam, teleport }
  // Связи карты; с teleport — ещё и телепорты между собой (это допущение:
  // как и за сколько ходов переносит телепорт, в записях не было)
  function adjacency(G, teleport) {
    return G.nodes.map((nd, i) => {
      const a = nd.adj.slice();
      if (teleport && nd.t === 9) {
        G.nodes.forEach((m2, j) => { if (j !== i && m2.t === 9 && !a.includes(j)) a.push(j); });
      }
      return a;
    });
  }

  function solve(G, o) {
    const n = G.nodes.length, W = Math.ceil(n / 32);
    const adj = adjacency(G, o.teleport);
    const target = o.target && o.target.size ? o.target : null;
    const dmgCost = +o.dmgCost || 0;
    const hp0 = Number.isFinite(o.hp0) ? o.hp0 : 100;
    const costOf = G.nodes.map((nd) => Math.max(1, Math.round((o.cost && o.cost[nd.t]) || 1)));
    const maxCost = Math.max(...costOf);

    // Расстояние до цели в переходах — нижняя граница в ходах, раз любой
    // переход стоит не меньше хода
    let distT = null;
    if (target) {
      distT = bfs(adj, target);
      if (distT[o.start] === Infinity) return { error: 'No path to the goal along the map links.' };
      if (distT[o.start] > o.steps) {
        return { error: `The goal is at least ${distT[o.start]} moves away, only ${o.steps} planned.`, minSteps: distT[o.start] };
      }
    }

    // Туман по ходам считаем один раз, а не на каждое расширение луча
    const fog = [];
    for (let k = 0; k <= o.steps; k++) {
      const row = new Uint8Array(n);
      if (o.danger) for (let i = 0; i < n; i++) row[i] = o.danger(i, k) ? 1 : 0;
      fog.push(row);
    }

    const vis0 = new Uint32Array(W);
    (o.visited || []).forEach((i) => { vis0[i >> 5] |= (1 << (i & 31)); });
    vis0[o.start >> 5] |= (1 << (o.start & 31));

    // Лучше = больше очков, при равенстве — меньше урона, потом больше HP
    const better = (a, b) => a.sc > b.sc + 1e-9 || (Math.abs(a.sc - b.sc) <= 1e-9 && (a.dmg < b.dmg || (a.dmg === b.dmg && a.hp > b.hp)));

    const layers = [];
    for (let t = 0; t <= o.steps; t++) layers.push(new Map());
    layers[0].set('start', { n: o.start, vis: vis0, sc: 0, dmg: 0, fog: 0, hp: hp0, par: null });
    let best = null;
    // С «тратить все ходы» ровно в o.steps можно и не попасть, если по пути
    // есть клетки дороже хода, — тогда годится и чуть раньше
    const answerFrom = o.useAll ? Math.max(1, o.steps - maxCost + 1) : 1;

    for (let t = 0; t <= o.steps; t++) {
      const all = [...layers[t].values()];
      layers[t] = null;
      if (!all.length) continue;
      // Претендентов на ответ берём до усечения луча
      if (t >= answerFrom) {
        for (const s of all) {
          if (target && !target.has(s.n)) continue;
          // При равенстве ранний ответ остаётся: лишние ходы не нужны
          if (!best || better(s, best)) best = { ...s, len: t };
        }
      }
      if (t === o.steps) break;
      if (o.stopAtTarget && target && t > 0) {
        for (let k = all.length - 1; k >= 0; k--) if (target.has(all[k].n)) all.splice(k, 1);
      }
      all.sort((a, b) => (b.sc - a.sc) || (a.dmg - b.dmg) || (b.hp - a.hp));
      if (all.length > o.beam) all.length = o.beam;

      for (const s of all) {
        for (const m2 of adj[s.n]) {
          const seen = (s.vis[m2 >> 5] >>> (m2 & 31)) & 1;
          // Первый заход: взять предложение клетки или, если она дороже хода,
          // пройти мимо за один ход
          // В клетку-цель идут ради неё самой — пройти её мимо не считается
          const opts = seen || costOf[m2] === 1 || (o.stopAtTarget && target && target.has(m2))
            ? [!seen] : [true, false];
          for (const take of opts) {
          const t2 = t + (take ? costOf[m2] : 1);
          if (t2 > o.steps) continue;
          if (distT && distT[m2] > o.steps - t2) continue; // к концу не успеем к цели
          const d = fog[t2][m2] === 1;
          if (d && o.hardAvoid) continue;
          const dmgPct = d && o.dmgAt ? +o.dmgAt(t2) || 0 : 0;
          const gain = take ? (o.weights[G.nodes[m2].t] || 0) : 0;
          let hp = s.hp - dmgPct;
          if (hp <= 0) continue; // отряд не переживёт этот путь
          if (take && G.nodes[m2].t === HEAL_TYPE) hp = Math.min(100, hp + HEAL_PCT);
          const vis = s.vis.slice();
          vis[m2 >> 5] |= (1 << (m2 & 31));
          const st = {
            n: m2, vis, hp,
            sc: s.sc + gain - dmgPct * dmgCost,
            dmg: s.dmg + dmgPct,
            fog: s.fog + (d ? 1 : 0),
            par: { p: s.par, n: m2, g: gain, d, hp, dmg: dmgPct, t: t2, pass: !seen && !take },
          };
          const key = m2 + ':' + vis.join(',');
          const layer = layers[t2];
          const ex = layer.get(key);
          if (!ex || better(st, ex)) layer.set(key, st);
          }
        }
      }
    }
    if (!best) {
      return {
        error: o.hardAvoid
          ? 'No route avoids the miasma completely.'
          : 'No suitable route found. Plan more moves or pick another goal.',
      };
    }
    const steps = [];
    for (let p = best.par; p; p = p.p) steps.push({ n: p.n, g: p.g, d: p.d, hp: p.hp, dmg: p.dmg, t: p.t, pass: p.pass });
    steps.reverse();
    const gain = steps.reduce((s, x) => s + x.g, 0);
    return { steps, score: best.sc, gain, dmg: best.dmg, fog: best.fog, hp: best.hp, len: best.len };
  }

  const api = {
    TYPE_NAMES, DEFAULT_TARGET_TYPES, DEFAULT_COST, HEAL_PCT, STEP_PER_MOVE, LEVEL_END_RADIUS,
    findDungeon, endpointOf, extractUpdate, reduce,
    buildGraph, bfs, adjacency, readMiasma, zoneModel, solve, autoSteps,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ArcarumCore = api;
})(typeof self !== 'undefined' ? self : this);

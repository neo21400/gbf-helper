// ─── Storage keys ────────────────────────────────────────────────────────────
const STORAGE_KEY = 'calcEvokerState2';
const AUTH_KEY    = 'calcEvokerAuth';

// ─── Sync server address ──────────────────────────────────────────────────────
const API_URL = 'https://gbf.keka312.com';

// ─── Runtime shim: same file runs as an extension page or a plain website ─────
const IS_EXTENSION = typeof chrome !== 'undefined' && !!chrome.storage && !!chrome.runtime?.getURL;

const storage = IS_EXTENSION ? chrome.storage.local : {
  get(keys, cb) {
    const result = {};
    for (const key of keys) {
      const raw = localStorage.getItem(key);
      if (raw !== null) { try { result[key] = JSON.parse(raw); } catch (e) { } }
    }
    Promise.resolve().then(() => cb(result));
  },
  set(obj) {
    for (const [key, value] of Object.entries(obj)) {
      localStorage.setItem(key, JSON.stringify(value));
    }
  },
};

function assetUrl(path) {
  return IS_EXTENSION ? chrome.runtime.getURL(path) : path;
}

// ─── Calculator data ──────────────────────────────────────────────────────────
// Items, Evokers and steps live in data/calc.json and are loaded through
// remote-data.js: a new stage or Evoker reaches users by uploading that file to
// the server, without a release.
//
// Saved progress is indexed by a step's "slot", not by its place in the list.
// A slot never changes and is never reused, so a step can be inserted anywhere
// without shifting what users have already filled in.
const CALC_DATA_SCHEMA = 1;
const ELEMENTS = ['fire', 'water', 'earth', 'wind', 'light', 'dark'];

// Categories
const CAT = { quest: 100, coop: 200, anima: 300, arcarum: 400 };

let ITEMS = {};
let ANIMATED = new Set();
let ITEMS_INFO = {};   // itemKey -> { cat }
let GROUPS = {};
let UNITS = {};
let MATERIALS = [];    // steps, in display order
let POS_BY_SLOT = {};  // slot -> position in MATERIALS

// The file may come from the network: anything that would break drawing, or
// put markup where text goes, rejects it and the previous copy stays in use
function validateCalcData(d) {
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const isStr = (v) => typeof v === 'string';
  const fail = (what) => { throw new Error(what); };

  if (!isObj(d.items) || !Object.values(d.items).every(isStr)) fail('items');
  if (d.animated !== undefined && !(Array.isArray(d.animated) && d.animated.every(isStr))) fail('animated');
  if (d.itemCategories !== undefined
      && !(isObj(d.itemCategories) && Object.values(d.itemCategories).every(isStr))) fail('itemCategories');

  if (!isObj(d.groups)) fail('groups');
  for (const [name, g] of Object.entries(d.groups)) {
    if (!isObj(g) || !['element', 'summon'].includes(g.type)) fail(`group ${name}`);
    for (const [k, v] of Object.entries(g)) {
      if (k === 'type' || k === 'cat') continue;
      if (!isStr(v) && !(Array.isArray(v) && v.length && v.every(isStr))) fail(`group ${name}.${k}`);
    }
  }

  if (!isObj(d.units) || !Object.keys(d.units).length) fail('units');
  for (const [id, u] of Object.entries(d.units)) {
    if (!/^\d+$/.test(id) || !isObj(u) || !isStr(u.name) || !ELEMENTS.includes(u.element)) fail(`unit ${id}`);
  }

  // Every Evoker needs at least one step it can take
  if (!Array.isArray(d.steps) || !d.steps.some(s => isObj(s) && !s.transcend)) fail('steps');
  const slots = new Set();
  for (const s of d.steps) {
    // The cap keeps a typo from growing every user's saved progress to a huge array
    if (!isObj(s) || !Number.isInteger(s.slot) || s.slot < 0 || s.slot > 999 || slots.has(s.slot)) {
      fail(`step slot ${isObj(s) ? s.slot : s}`);
    }
    slots.add(s.slot);
    if (!isStr(s.name) || !Array.isArray(s.items)) fail(`step ${s.slot}`);
    for (const spec of s.items) {
      const ok = isObj(spec) && Number.isFinite(spec.q) && spec.q > 0
        && (isStr(spec.item) || (isStr(spec.group) && isObj(d.groups[spec.group])));
      if (!ok) fail(`step ${s.slot} item`);
    }
  }
  return true;
}

function applyCalcData(d) {
  ITEMS = d.items;
  ANIMATED = new Set(d.animated || []);
  ITEMS_INFO = {};
  for (const [key, cat] of Object.entries(d.itemCategories || {})) {
    ITEMS_INFO[key] = { cat: CAT[cat] || CAT.quest };
  }
  GROUPS = {};
  for (const [name, g] of Object.entries(d.groups)) {
    GROUPS[name] = { ...g, cat: CAT[g.cat] || CAT.quest };
  }
  UNITS = d.units;
  MATERIALS = d.steps;
  POS_BY_SLOT = {};
  MATERIALS.forEach((s, pos) => { POS_BY_SLOT[s.slot] = pos; });
}

// ─── Application state ────────────────────────────────────────────────────────
const state = {
  // { unitKey: { from: -1, to: lastIdx, fold: false, materials: [{itemKey: owned, ...}, ...] } }
  progress: {},
  splitMats: true,
  hideCompleted: false,
  displayMode: 0,   // 0=grid, 1=list
  username: '',
  password: '',
  token: '',
};

// ─── Group resolution ─────────────────────────────────────────────────────────
/**
 * Resolve a group/item spec to an array of { itemKey, max } for a given unit.
 * When a group has multiple items (array), the quantity is split evenly.
 */
function resolveItemSpec(spec, unitKey) {
  const unit = UNITS[unitKey];
  const element = unit ? unit.element : 'fire';

  let refs;
  let category = CAT.quest;
  if (spec.item) {
    refs = [spec.item];
    category = ITEMS_INFO[spec.item]?.cat || CAT.quest;
  } else {
    const g = GROUPS[spec.group];
    if (!g) { console.warn('Unknown group:', spec.group); return []; }
    category = g.cat || CAT.quest;
    if (g.type === 'element') {
      refs = g[element];
    } else {
      refs = g[unitKey] || g[String(unitKey)];
    }
    if (!refs) { console.warn('No mapping for group', spec.group, 'unit', unitKey); return []; }
    if (!Array.isArray(refs)) refs = [refs];
  }

  return refs.map((itemKey) => {
    const divided = spec.q / refs.length;
    let max;
    if (Number.isInteger(divided)) {
      max = divided;
    } else {
      max = divided < 5 ? Math.ceil(divided) : Math.floor(divided);
    }
    return { itemKey, max, category };
  });
}

// ─── Image resolution ─────────────────────────────────────────────────────────
function imgUrl(key, ext) {
  return assetUrl(`assets/items/${key}.${ext}`);
}

function buildImgCandidates(itemKey) {
  // Keys can arrive with downloaded data: one must never shape a path
  if (!/^[a-z0-9_]+$/i.test(itemKey)) return [];
  const animated = ANIMATED.has(itemKey);
  const urls = [];
  if (animated) {
    urls.push(imgUrl(itemKey, 'gif'));
  }
  urls.push(imgUrl(itemKey, 'jpg'));
  urls.push(imgUrl(itemKey, 'png'));
  urls.push(imgUrl(itemKey, 'webp'));
  urls.push(imgUrl(itemKey, 'jpeg'));
  // An item added by a data update has no icon inside the extension yet;
  // the server keeps one next to the data file
  if (IS_EXTENSION) {
    urls.push(`${SHARED_DATA_ORIGIN}/assets/items/${itemKey}.jpg`);
    urls.push(`${SHARED_DATA_ORIGIN}/assets/items/${itemKey}.png`);
  }
  return urls;
}

function createImgEl(itemKey, size) {
  const candidates = buildImgCandidates(itemKey);
  const img = document.createElement('img');
  img.src = candidates[0];
  img.alt = ITEMS[itemKey] || itemKey;
  img.width = size; img.height = size;
  img.dataset.candidates = JSON.stringify(candidates);
  img.dataset.candidateIdx = '0';
  img.addEventListener('error', function onErr() {
    let list;
    try { list = JSON.parse(img.dataset.candidates || '[]'); } catch(e) { list = []; }
    const nextIdx = Number(img.dataset.candidateIdx || 0) + 1;
    if (nextIdx < list.length) {
      img.dataset.candidateIdx = String(nextIdx);
      img.src = list[nextIdx];
      return;
    }
    // All candidates exhausted — show placeholder
    const ph = document.createElement('div');
    ph.className = 'img-placeholder';
    ph.textContent = '🧱';
    img.replaceWith(ph);
  });
  return img;
}

// ─── Progress helpers ─────────────────────────────────────────────────────────
// Transcendence is only out for some Evokers: the rest don't get those steps.
function stepAvailable(unitKey, pos) {
  return !MATERIALS[pos].transcend || !!UNITS[unitKey]?.transcend;
}

// Positions in MATERIALS of the steps this Evoker can take, in display order
function availablePositions(unitKey) {
  return MATERIALS.map((s, pos) => pos).filter(pos => stepAvailable(unitKey, pos));
}

// -1 is "nothing completed yet"; undefined is a slot the data no longer has
function posOf(slot) {
  return slot === -1 ? -1 : POS_BY_SLOT[slot];
}

// The steps after the completed one, up to and including the target
function rangePositions(unitKey) {
  const p = state.progress[unitKey];
  const from = posOf(p.from), to = posOf(p.to);
  return availablePositions(unitKey).filter(pos => pos > from && pos <= to);
}

function ensureProgress(unitKey) {
  const avail = availablePositions(unitKey);
  const lastSlot = MATERIALS[avail[avail.length - 1]].slot;
  if (!state.progress[unitKey]) {
    state.progress[unitKey] = { from: -1, to: lastSlot, fold: false, materials: [] };
  }
  const p = state.progress[unitKey];
  if (!Array.isArray(p.materials)) p.materials = [];
  // Extend if steps were added
  const slotCount = Math.max(...MATERIALS.map(s => s.slot)) + 1;
  while (p.materials.length < slotCount) p.materials.push({});
  // The range may point at a step this Evoker can't take, or one the data no
  // longer has — saved before transcendence was hidden, or with another file
  if (!avail.includes(posOf(p.to))) p.to = lastSlot;
  if (p.from !== -1 && !(avail.includes(posOf(p.from)) && posOf(p.from) < posOf(p.to))) p.from = -1;
}

function getOwned(unitKey, slot, itemKey) {
  ensureProgress(unitKey);
  return Number(state.progress[unitKey].materials[slot]?.[itemKey] || 0);
}

function setOwned(unitKey, slot, itemKey, val) {
  ensureProgress(unitKey);
  if (!state.progress[unitKey].materials[slot]) state.progress[unitKey].materials[slot] = {};
  state.progress[unitKey].materials[slot][itemKey] = Math.max(0, val);
}

function setOwnedDistributed(unitKey, itemKey, totalVal) {
  ensureProgress(unitKey);
  const p = state.progress[unitKey];
  let remaining = Math.max(0, totalVal);

  // Fill the steps in order, each up to what it needs of this item
  for (const pos of rangePositions(unitKey)) {
    const step = MATERIALS[pos];
    const stepMax = step.items.reduce((acc, spec) => {
      const match = resolveItemSpec(spec, unitKey).find(r => r.itemKey === itemKey);
      return acc + (match ? match.max : 0);
    }, 0);
    if (!stepMax) continue;
    const assign = Math.min(stepMax, remaining);
    p.materials[step.slot][itemKey] = assign;
    remaining -= assign;
  }
}

// ─── Save / Load ──────────────────────────────────────────────────────────────
function saveState() {
  storage.set({
    [STORAGE_KEY]: {
      progress: state.progress,
      splitMats: state.splitMats,
      hideCompleted: state.hideCompleted,
      displayMode: state.displayMode,
    }
  });
}

// ─── Compute flat material list for a unit/step-range ─────────────────────────
/**
 * Returns an array of steps (when splitMats=true) or one merged step.
 * Each step = { name, items: [{ itemKey, max, owned, stepIdx }] },
 * stepIdx being the step's slot — where its progress is stored.
 */
function computeMaterials(unitKey) {
  ensureProgress(unitKey);
  const positions = rangePositions(unitKey);
  const steps = [];

  if (state.splitMats) {
    for (const pos of positions) {
      const step = MATERIALS[pos];
      const buffer = {};
      for (const spec of step.items) {
        const resolved = resolveItemSpec(spec, unitKey);
        for (const { itemKey, max, category } of resolved) {
          if (!buffer[itemKey]) buffer[itemKey] = { itemKey, max: 0, stepIdx: step.slot, category };
          buffer[itemKey].max += max;
        }
      }
      const items = Object.values(buffer).map(r => ({
        ...r,
        category: buffer[r.itemKey].category,
        owned: getOwned(unitKey, r.stepIdx, r.itemKey),
      }));
      items.sort((a, b) => {
        if (a.category !== b.category) return a.category - b.category;
        return a.max - b.max;
      });
      steps.push({ name: step.name, items });
    }
  } else {
    const buffer = {};
    for (const pos of positions) {
      const step = MATERIALS[pos];
      for (const spec of step.items) {
        const resolved = resolveItemSpec(spec, unitKey);
        for (const { itemKey, max, category } of resolved) {
          if (!buffer[itemKey]) buffer[itemKey] = { itemKey, max: 0, stepIdx: step.slot, category };
          buffer[itemKey].max += max;
        }
      }
    }
    // In merged mode, owned is sum across all steps
    const items = Object.values(buffer).map(r => {
      let totalOwned = 0;
      for (const pos of positions) {
        totalOwned += getOwned(unitKey, MATERIALS[pos].slot, r.itemKey);
      }
      return { ...r, category: r.category, owned: totalOwned };
    });
    items.sort((a, b) => {
      if (a.category !== b.category) return a.category - b.category;
      return a.max - b.max;
    });
    steps.push({ name: 'Materials', items });
  }

  return steps;
}

// ─── Rendering ────────────────────────────────────────────────────────────────
function renderAll() {
  renderAddDropdown();
  renderUnits();
}

function renderAddDropdown() {
  const sel = document.getElementById('evoker-select');
  const btn = document.getElementById('btn-add');
  sel.innerHTML = '<option value="-1" disabled selected>--- Select an Evoker ---</option>';
  Object.entries(UNITS).forEach(([id, u]) => {
    if (state.progress[id]) return; // already added
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = u.name;
    sel.appendChild(opt);
  });
  sel.value = '-1';
  btn.disabled = true;
  sel.addEventListener('change', () => {
    btn.disabled = sel.value === '-1';
  });
}

function renderUnits() {
  const container = document.getElementById('units-container');
  container.innerHTML = '';

  const keys = Object.keys(state.progress).filter(k => UNITS[k]);
  if (keys.length === 0) {
    container.innerHTML = '<div class="empty-state">Select an Evoker above and click Add to begin.</div>';
    return;
  }

  for (const unitKey of keys) {
    container.appendChild(buildUnitCard(unitKey));
  }
}

// Redraw only the unit cards, leaving the "add" dropdown alone, and rebind
// their events — used by the toolbar checkboxes, where the list of units
// itself doesn't change.
function renderUnitsOnly() {
  const container = document.getElementById('units-container');
  const keys = Object.keys(state.progress).filter(k => UNITS[k]);
  if (keys.length === 0) {
    container.innerHTML = '<div class="empty-state">Select an Evoker above and click Add to begin.</div>';
    return;
  }
  container.innerHTML = '';
  for (const unitKey of keys) {
    const card = buildUnitCard(unitKey);
    container.appendChild(card);
    bindUnitEvents(card, unitKey);
  }
}

function buildUnitCard(unitKey) {
  const unit = UNITS[unitKey];
  const p    = state.progress[unitKey];

  const card = document.createElement('div');
  card.className = 'unit-card';
  card.dataset.unit = unitKey;

  // Header. Built from nodes: the name comes from data that may have been downloaded
  const header = document.createElement('div');
  header.className = 'unit-header';
  const title = document.createElement('div');
  title.className = 'unit-title';
  title.dataset.fold = unitKey;
  const arrow = document.createElement('span');
  arrow.className = 'arrow';
  arrow.textContent = p.fold ? '▶' : '▼';
  title.append(unit.name, arrow);
  const removeBtn = document.createElement('button');
  removeBtn.className = 'btn btn-danger';
  removeBtn.dataset.remove = unitKey;
  removeBtn.title = 'Remove';
  removeBtn.textContent = '✕';
  header.append(document.createElement('div'), title, removeBtn);
  card.appendChild(header);

  if (p.fold) { return card; }

  // Controls
  const controls = document.createElement('div');
  controls.className = 'unit-controls';

  const fromSel = document.createElement('select');
  fromSel.id = `from-${unitKey}`;
  fromSel.innerHTML = '<option value="-1">-- Nothing --</option>';
  const avail = availablePositions(unitKey);
  avail.slice(0, -1).forEach(pos => {
    const o = document.createElement('option');
    o.value = MATERIALS[pos].slot; o.textContent = MATERIALS[pos].name;
    fromSel.appendChild(o);
  });
  fromSel.value = p.from;

  const toSel = document.createElement('select');
  toSel.id = `to-${unitKey}`;
  const fromPos = posOf(p.from);
  avail.forEach(pos => {
    const o = document.createElement('option');
    o.value = MATERIALS[pos].slot; o.textContent = MATERIALS[pos].name;
    o.disabled = pos <= fromPos;
    toSel.appendChild(o);
  });
  toSel.value = p.to;

  const lFrom = document.createElement('label'); lFrom.textContent = 'Completed step';
  const lTo   = document.createElement('label'); lTo.textContent = 'Target step';
  
  const g1 = document.createElement('div'); g1.className = 'ctrl-group';
  g1.append(lFrom, fromSel);
  
  const g2 = document.createElement('div'); g2.className = 'ctrl-group';
  g2.append(lTo, toSel);

  controls.append(g1, g2);

  card.appendChild(controls);

  // Materials sections
  const stepsData = computeMaterials(unitKey);
  for (const stepData of stepsData) {
    const section = buildStepSection(unitKey, stepData);
    card.appendChild(section);
  }

  return card;
}

function buildStepSection(unitKey, stepData) {
  const section = document.createElement('div');
  section.className = 'step-section';

  const nameEl = document.createElement('div');
  nameEl.className = 'step-name';
  nameEl.textContent = stepData.name;
  section.appendChild(nameEl);

  const grid = document.createElement('div');
  grid.className = state.displayMode === 0 ? 'mat-grid' : 'mat-list';
  section.appendChild(grid);

  for (const item of stepData.items) {
    if (state.hideCompleted && item.owned >= item.max) continue;
    const el = state.displayMode === 0
      ? buildGridItem(unitKey, stepData, item)
      : buildListItem(unitKey, stepData, item);
    grid.appendChild(el);
  }

  if (grid.children.length === 0) {
    const done = document.createElement('div');
    done.style.cssText = 'color:var(--ok); font-size:12px; padding:4px 0;';
    done.textContent = '✓ All completed';
    section.appendChild(done);
  }

  return section;
}

function buildGridItem(unitKey, stepData, item) {
  const completed = item.owned >= item.max;
  const div = document.createElement('div');
  div.className = 'mat-item' + (completed ? ' completed' : '');

  const img = createImgEl(item.itemKey, 64);
  div.appendChild(img);

  const name = document.createElement('div');
  name.className = 'mat-name';
  name.textContent = getItemName(item.itemKey);
  div.appendChild(name);

  const qty = document.createElement('div');
  qty.className = 'mat-qty';
  const inp = document.createElement('input');
  inp.type = 'number'; inp.min = '0'; inp.max = item.max;
  inp.value = item.owned;
  inp.addEventListener('change', () => {
    if (state.splitMats) setOwned(unitKey, item.stepIdx, item.itemKey, Number(inp.value));
    else setOwnedDistributed(unitKey, item.itemKey, Number(inp.value));
    saveState();
    rerenderUnit(unitKey);
  });
  const sep = document.createElement('span'); sep.className = 'sep'; sep.textContent = '/';
  const maxEl = document.createElement('span'); maxEl.className = 'max'; maxEl.textContent = item.max;
  qty.append(inp, sep, maxEl);
  div.appendChild(qty);

  if (!completed) {
    const check = document.createElement('span');
    check.className = 'check-icon'; check.title = 'Mark complete'; check.textContent = '✓';
    check.addEventListener('click', () => {
      if (state.splitMats) setOwned(unitKey, item.stepIdx, item.itemKey, item.max);
      else setOwnedDistributed(unitKey, item.itemKey, item.max); // Для общего списка max - это сумма всех шагов
      saveState();
      rerenderUnit(unitKey);
    });
    div.appendChild(check);
  }

  return div;
}

function buildListItem(unitKey, stepData, item) {
  const completed = item.owned >= item.max;
  const div = document.createElement('div');
  div.className = 'mat-list-item' + (completed ? ' completed' : '');

  const img = createImgEl(item.itemKey, 36);
  const nameEl = document.createElement('span');
  nameEl.className = 'li-name';
  nameEl.textContent = getItemName(item.itemKey);

  const qtyDiv = document.createElement('div');
  qtyDiv.className = 'li-qty';
  const inp = document.createElement('input');
  inp.type = 'number'; inp.min = '0'; inp.max = item.max;
  inp.value = item.owned;
  inp.addEventListener('change', () => {
    if (state.splitMats) setOwned(unitKey, item.stepIdx, item.itemKey, Number(inp.value));
    else setOwnedDistributed(unitKey, item.itemKey, Number(inp.value));
    saveState();
    rerenderUnit(unitKey);
  });
  qtyDiv.appendChild(inp);

  const maxEl = document.createElement('span');
  maxEl.className = 'li-max';
  maxEl.textContent = '/ ' + item.max;

  div.append(img, nameEl, qtyDiv, maxEl);
  return div;
}

function rerenderUnit(unitKey) {
  const container = document.getElementById('units-container');
  const existing = container.querySelector(`[data-unit="${unitKey}"]`);
  if (existing) {
    const fresh = buildUnitCard(unitKey);
    container.replaceChild(fresh, existing);
    bindUnitEvents(fresh, unitKey);
  }
}

function bindUnitEvents(card, unitKey) {
  card.querySelector(`[data-fold="${unitKey}"]`)?.addEventListener('click', () => {
    state.progress[unitKey].fold = !state.progress[unitKey].fold;
    saveState();
    rerenderUnit(unitKey);
  });
  card.querySelector(`[data-remove="${unitKey}"]`)?.addEventListener('click', () => {
    delete state.progress[unitKey];
    saveState();
    renderAll();
  });
  const fromSel = card.querySelector(`#from-${unitKey}`);
  const toSel   = card.querySelector(`#to-${unitKey}`);
  if (fromSel) {
    fromSel.addEventListener('change', () => {
      const p = state.progress[unitKey];
      p.from = Number(fromSel.value);
      // The target can't sit at or before the completed step: move it to the next one
      if (posOf(p.from) >= posOf(p.to)) {
        const next = availablePositions(unitKey).find(pos => pos > posOf(p.from));
        p.to = MATERIALS[next].slot;
      }
      saveState();
      rerenderUnit(unitKey);
    });
  }
  if (toSel) {
    toSel.addEventListener('change', () => {
      const v = Number(toSel.value);
      if (posOf(v) <= posOf(state.progress[unitKey].from)) return;
      state.progress[unitKey].to = v;
      saveState();
      rerenderUnit(unitKey);
    });
  }
}

// ─── Toolbar events ───────────────────────────────────────────────────────────
function bindToolbarEvents() {

  document.getElementById('btn-add').addEventListener('click', () => {
    const sel = document.getElementById('evoker-select');
    const key = sel.value;
    if (key === '-1') return;
    ensureProgress(key);
    saveState();
    renderAll();
    // Bind events to the new card
    const card = document.querySelector(`[data-unit="${key}"]`);
    if (card) bindUnitEvents(card, key);
  });

  document.getElementById('chk-split').addEventListener('change', (e) => {
    state.splitMats = e.target.checked;
    saveState();
    renderUnitsOnly();
  });
  document.getElementById('chk-hide').addEventListener('change', (e) => {
    state.hideCompleted = e.target.checked;
    saveState();
    renderUnitsOnly();
  });
  document.getElementById('display-mode').addEventListener('change', (e) => {
    state.displayMode = Number(e.target.value);
    saveState();
    renderUnitsOnly();
  });

}

function syncUiFromState() {
  document.getElementById('chk-split').checked = state.splitMats;
  document.getElementById('chk-hide').checked  = state.hideCompleted;
  document.getElementById('display-mode').value = String(state.displayMode);
}

function getItemName(key) {
  if (ITEMS[key]) return ITEMS[key];
  // Basic auto-formatting for unknown keys
  return key.replace(/borneastra/i, ' Astra')
            .replace(/idean/i, ' Idean')
            .replace(/veritas/i, ' Veritas')
            .replace(/fragment/i, ' Fragment')
            .replace(/anima/i, ' Anima')
            .split(/(?=[A-Z])|_/)
            .map(s => s.charAt(0).toUpperCase() + s.slice(1))
            .join(' ');
}

// ─── Data loading ─────────────────────────────────────────────────────────────
// Re-applies the progress range and redraws every card — after a data update
// the steps and Evokers on screen may have changed
function redrawAll() {
  Object.keys(state.progress).forEach(k => ensureProgress(k));
  renderAll();
  Object.keys(state.progress).forEach(k => {
    const card = document.querySelector(`[data-unit="${k}"]`);
    if (card) bindUnitEvents(card, k);
  });
}

// Nothing can be drawn before the tables are in
function whenCalcDataReady(fn) {
  loadSharedData('calc', {
    schema: CALC_DATA_SCHEMA,
    validate: validateCalcData,
    // A newer file turned up on the server while the page was open
    onUpdate: (d) => { applyCalcData(d); redrawAll(); },
  }).then((d) => {
    if (!d) {
      document.getElementById('units-container').innerHTML =
        '<div class="empty-state">Could not load the calculator data. Check the connection and reload.</div>';
      return;
    }
    applyCalcData(d);
    fn();
  });
}

// ─── Bootstrap ────────────────────────────────────────────────────────────────
// Подтягиваем свежие данные из облака при каждой перезагрузке страницы (F5).
// Результат придёт асинхронно через chrome.storage.onChanged ниже и сам
// обновит состояние — здесь просто инициируем запрос.
if (IS_EXTENSION) chrome.runtime.sendMessage({ type: 'SYNC_DOWNLOAD' });

whenCalcDataReady(() => storage.get([STORAGE_KEY], (res) => {
  const stored = res[STORAGE_KEY] || {};

  if (stored.progress)              state.progress    = stored.progress;
  if (stored.splitMats !== undefined) state.splitMats = stored.splitMats;
  if (stored.hideCompleted !== undefined) state.hideCompleted = stored.hideCompleted;
  if (stored.displayMode !== undefined)  state.displayMode  = stored.displayMode;

  // Ensure all loaded progress has correct length
  Object.keys(state.progress).forEach(k => ensureProgress(k));

  syncUiFromState();
  bindToolbarEvents();
  renderAll();

  // Bind events to pre-existing unit cards
  Object.keys(state.progress).forEach(k => {
    const card = document.querySelector(`[data-unit="${k}"]`);
    if (card) bindUnitEvents(card, k);
  });
}));

if (IS_EXTENSION) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[STORAGE_KEY]) {
      const d = changes[STORAGE_KEY].newValue;
      // Before the data is in, the bootstrap's own read picks the change up
      if (!d || !MATERIALS.length) return;
      if (d.progress)    state.progress    = d.progress;
      if (d.splitMats  !== undefined) state.splitMats  = d.splitMats;
      if (d.hideCompleted !== undefined) state.hideCompleted = d.hideCompleted;
      if (d.displayMode !== undefined) state.displayMode = d.displayMode;
      
      Object.keys(state.progress).forEach(k => ensureProgress(k));
      syncUiFromState();
      renderAll();
      Object.keys(state.progress).forEach(k => {
        const card = document.querySelector(`[data-unit="${k}"]`);
        if (card) bindUnitEvents(card, k);
      });
    }
  });
}

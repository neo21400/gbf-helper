// ── Список рейдов: data/raids.json ───────────────────────────────────────────
// Категории сайдбара Loot Tracker, имена solo-квестов и таблица «имя квеста →
// quest_id» для истории боёв. Файл грузится через remote-data.js, поэтому новый
// рейд попадает к пользователям загрузкой файла на сервер, без выпуска версии
// (README_FULL, «Game data that updates without a release»).
//
// questNames. История боёв (バトル履歴) отдаёт только chapter_name, а лут в
// трекере хранится по quest_id. Сопоставлять по именам боссов из categories
// нельзя: там имя босса, а в истории имя квеста — «Omen of the Broken Skies» и
// «Akasha» это один рейд. Пары сняты с самой игры: ответы
// /rest/quest/multi/stage_detail/* и /rest/quest/assist/search/quest_setting
// содержат quest_id ↔ chapter_name, это то же поле, что в истории, поэтому
// совпадение точное, без нормализации имён. (Hard)-версии рейдов Odious лежат
// в своей категории: её отдаёт /rest/quest/multi/stage_detail/2/7/12074.
//
// Как пополнить: включить Record raw log в Loot Tracker, пройти в игре по
// списку мультибоёв (Quests → Multiplayer), чтобы подгрузились категории,
// выгрузить лог и достать оттуда пары quest_id/chapter_name. Снято 2026-08-13
// (96 квестов), пополнено 2026-10-03 — 97.
//
// Подключается и в Loot Tracker (тегом script), и в service worker
// (importScripts) — после remote-data.js.

const RAIDS_DATA_SCHEMA = 1;

// Файл может прийти из сети: всё, что сломало бы сайдбар или подсунуло id не
// числом (id уходят в ключи storage и в запросы к игре), его отвергает —
// остаётся прежняя копия
function validateRaidsData(d) {
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const isStr = (v) => typeof v === 'string';
  const isId = (v) => Number.isInteger(v) && v > 0;
  const fail = (what) => { throw new Error(what); };

  const checkRaids = (list, where) => {
    if (!Array.isArray(list)) fail(where);
    for (const r of list) {
      if (!isObj(r) || !isId(r.id) || !isStr(r.name)) fail(`${where}: ${JSON.stringify(r)}`);
    }
  };

  if (!Array.isArray(d.categories) || !d.categories.length) fail('categories');
  for (const c of d.categories) {
    if (!isObj(c) || !isStr(c.name) || (c.raids === undefined && c.groups === undefined)) fail('category');
    if (c.raids !== undefined) checkRaids(c.raids, c.name);
    if (c.groups !== undefined) {
      if (!Array.isArray(c.groups)) fail(`${c.name} groups`);
      for (const g of c.groups) {
        if (!isObj(g) || !isStr(g.name)) fail(`${c.name} group`);
        checkRaids(g.raids, `${c.name} / ${g.name}`);
      }
    }
  }

  if (!Array.isArray(d.solo)) fail('solo');
  for (const s of d.solo) {
    if (!isObj(s) || !isStr(s.name) || !isObj(s.sections)) fail('solo category');
    for (const [section, fights] of Object.entries(s.sections)) {
      if (!isObj(fights)) fail(`solo ${s.name} / ${section}`);
      for (const [id, name] of Object.entries(fights)) {
        if (!/^\d+$/.test(id) || !isStr(name)) fail(`solo ${s.name} / ${section} / ${id}`);
      }
    }
  }

  if (!isObj(d.questNames) || !Object.values(d.questNames).every(isId)) fail('questNames');
  return true;
}

// Все рейды из категорий, в порядке сайдбара
function raidsInCategories(categories) {
  return categories.flatMap(c => [...(c.raids || []), ...(c.groups || []).flatMap(g => g.raids)]);
}

// Один раз за жизнь страницы или service worker. Копия, пришедшая с сервера
// позже, подменяет запомненную: её увидит следующий вызов
let raidsDataPromise = null;
function loadRaidsData() {
  if (!raidsDataPromise) {
    raidsDataPromise = loadSharedData('raids', {
      schema: RAIDS_DATA_SCHEMA,
      validate: validateRaidsData,
      onUpdate: (d) => { raidsDataPromise = Promise.resolve(d); },
    });
  }
  return raidsDataPromise;
}

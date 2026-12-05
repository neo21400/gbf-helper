// ── Защита от «Extension context invalidated» ────────────
// После обновления или перезагрузки расширения старый content-скрипт остаётся
// жить на уже открытой странице, но его chrome.runtime уже мёртв — любой вызов
// бросает исключение. Проверяем доступность контекста перед каждым обращением
// и корректно останавливаемся, если его больше нет.
let contextLost = false;

function isExtensionAlive() {
  if (contextLost) return false;
  try {
    return !!(chrome.runtime && chrome.runtime.id);
  } catch (e) {
    return false;
  }
}

// Опциональные модули (автокликер) регистрируют сюда свою остановку — ядро не
// знает про их переменные, поэтому глушим их через хуки, а не напрямую.
const contextLossHandlers = [];
function onContextLoss(fn) { contextLossHandlers.push(fn); }

// Тем же способом — оповещение о конце боя. Сообщение приходит из мира
// страницы, разбирать и проверять его должно ядро, а кликер (которого может и
// не быть в сборке) просто подписывается.
const battleWinHandlers = [];
function onBattleWin(fn) { battleWinHandlers.push(fn); }

function handleContextLoss() {
  if (contextLost) return;
  contextLost = true;
  for (const fn of contextLossHandlers) {
    try { fn(); } catch (e) { /* один сломанный модуль не должен мешать остальным */ }
  }
  console.warn('[GBF] Расширение было перезагружено — этот скрипт остановлен. Обновите страницу (F5), чтобы продолжить.');
}

// Отправка без ожидания ответа
function safeSend(msg) {
  if (!isExtensionAlive()) { handleContextLoss(); return false; }
  try {
    const p = chrome.runtime.sendMessage(msg);
    if (p && typeof p.catch === 'function') p.catch(() => { });
    return true;
  } catch (e) {
    handleContextLoss();
    return false;
  }
}

// Отправка с ответом — возвращает null при ошибке доставки
async function safeSendAsync(msg) {
  if (!isExtensionAlive()) { handleContextLoss(); return null; }
  try {
    return await chrome.runtime.sendMessage(msg);
  } catch (e) {
    if (!isExtensionAlive()) handleContextLoss();
    return null;
  }
}

// Отправка с колбэком (для GET_STATE и подобных)
function safeSendCallback(msg, cb) {
  if (!isExtensionAlive()) { handleContextLoss(); return; }
  try {
    chrome.runtime.sendMessage(msg, (resp) => {
      if (chrome.runtime.lastError) return; // канал закрылся — просто выходим
      cb(resp);
    });
  } catch (e) {
    handleContextLoss();
  }
}

function safeStorageSet(area, obj) {
  if (!isExtensionAlive()) { handleContextLoss(); return; }
  try {
    const p = chrome.storage[area].set(obj);
    if (p && typeof p.catch === 'function') p.catch(() => { });
  } catch (e) {
    handleContextLoss();
  }
}

// ── GBF Loot Extension Logic ────────────
// Строгая проверка ID: сообщения приходят из мира страницы (window.postMessage),
// поэтому любой скрипт на странице может их подделать. Без валидации ключей
// вредоносный код мог бы перезаписать произвольные ключи chrome.storage
// (например syncToken или patterns).
const GBF_ID_RE = /^\d{1,16}$/;

// Отметка в отладочном логе: по трафику не видно, дошёл ли лут до записи, а
// знать это надо вместе с временем запроса игры. Фон выбрасывает эти записи,
// когда захват выключен.
function dbgMark(what) {
    safeSend({
        type: 'DEBUG_CAPTURED',
        entry: { ts: Date.now(), via: 'loot', method: 'MARK', url: 'gbf-helper://' + what, status: 200 },
    });
}

const itemMap = item => {
    return {
        count: Number(item.count) || 0,
        id: String(item.id ?? '').slice(0, 32),
        name: String(item.name ?? '').slice(0, 120),
        type: String(item.type ?? '').slice(0, 32)
    };
};

window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    // Страница шлёт сообщения постоянно — без этой проверки после перезагрузки
    // расширения каждое из них сыпало бы «Extension context invalidated»
    if (!isExtensionAlive()) { handleContextLoss(); return; }

    if (data.command) {
        switch (data.command) {
            case "GACHA_CAPTURE": {
                // Сообщение пришло из мира страницы, доверять ему нельзя:
                // пропускаем только ожидаемые поля и ограничиваем размер.
                const e = data.entry;
                if (!e || typeof e !== 'object') return;
                const str = (v, max) => typeof v === 'string' ? v.slice(0, max) : null;
                safeSend({
                    type: 'GACHA_CAPTURED',
                    entry: {
                        ts: Number(e.ts) || Date.now(),
                        via: str(e.via, 8),
                        method: str(e.method, 8),
                        url: str(e.url, 500),
                        status: Number(e.status) || 0,
                        request: str(e.request, 100100),
                        response: str(e.response, 100100),
                    },
                });
                break;
            }
            case "DEBUG_CAPTURE": {
                // Тот же разбор, что и у GACHA_CAPTURE: сообщение пришло из мира
                // страницы, поэтому пропускаем только ожидаемые поля.
                const e = data.entry;
                if (!e || typeof e !== 'object') return;
                const str = (v, max) => typeof v === 'string' ? v.slice(0, max) : null;
                safeSend({
                    type: 'DEBUG_CAPTURED',
                    entry: {
                        ts: Number(e.ts) || Date.now(),
                        via: str(e.via, 8),
                        method: str(e.method, 8),
                        url: str(e.url, 500),
                        status: Number(e.status) || 0,
                        request: str(e.request, 200100),
                        // Экран результата хук пропускает целиком, до 2 МБ
                        response: str(e.response, 2000100),
                    },
                });
                break;
            }
            case "ARCARUM_CAPTURE": {
                // Ответ экспедиции из arcarum-hook.js. Разбирает фон и берёт
                // из него только числа и флаги, здесь — только адрес и размер
                const url = typeof data.url === 'string' ? data.url.slice(0, 300) : '';
                if (!/^https?:\/\/[^/]+\/(rest\/)?arcarum3\/dungeon\//.test(url)) return;
                if (typeof data.response !== 'string' || data.response.length > 1500000) return;
                safeSend({ type: 'ARCARUM_CAPTURED', url, response: data.response });
                break;
            }
            case "ADD_PENDING": {
                const raidId = String(data.raid_id ?? '');
                const questId = String(data.quest_id ?? '');
                if (!GBF_ID_RE.test(raidId) || !GBF_ID_RE.test(questId)) return;
                safeSend({ type: 'PENDING_ADD', raidId, questId });
                break;
            }
            case "UNCLAIMED_LIST": {
                // Сообщение из мира страницы — пропускаем только ожидаемые поля
                // и ограничиваем размеры, как у остальных
                if (!Array.isArray(data.entries)) return;
                const entries = [];
                for (const it of data.entries.slice(0, 100)) {
                    if (!it || typeof it !== 'object') continue;
                    const raidId = String(it.raidId ?? '');
                    if (!GBF_ID_RE.test(raidId)) continue;
                    entries.push({
                        raidId,
                        boss: String(it.boss ?? '').slice(0, 64),
                        chapter: String(it.chapter ?? '').slice(0, 120),
                    });
                }
                if (entries.length) safeSend({ type: 'PENDING_SEEN', entries });
                break;
            }
            case "QUEST_NAMES": {
                // Сообщение из мира страницы — пропускаем только ожидаемые поля
                if (!Array.isArray(data.entries)) return;
                const entries = [];
                for (const it of data.entries.slice(0, 100)) {
                    if (!it || typeof it !== 'object') continue;
                    const questId = String(it.questId ?? '');
                    const name = String(it.name ?? '').slice(0, 120);
                    if (!GBF_ID_RE.test(questId) || !name) continue;
                    entries.push({ questId, name });
                }
                if (entries.length) safeSend({ type: 'QUEST_NAMES_SEEN', entries });
                break;
            }
            case "LIVE_RAIDS": {
                // Сообщение из мира страницы — пропускаем только ожидаемые поля
                if (!Array.isArray(data.entries)) return;
                const entries = [];
                for (const it of data.entries.slice(0, 100)) {
                    if (!it || typeof it !== 'object') continue;
                    const raidId = String(it.raidId ?? '');
                    const questId = String(it.questId ?? '');
                    if (!GBF_ID_RE.test(raidId)) continue;
                    entries.push({ raidId, questId: GBF_ID_RE.test(questId) ? questId : '' });
                }
                if (entries.length) safeSend({ type: 'PENDING_ALIVE', entries });
                break;
            }
            case "RESULT_LOST": {
                // Экран результата был, а награды не пришли. Бой заведомо
                // окончен, значит он уже в истории — чинить можно сразу, а не
                // через десять минут.
                const raidId = String(data.raid_id ?? '');
                if (!GBF_ID_RE.test(raidId)) return;
                dbgMark("result-lost/" + raidId);
                safeSend({ type: 'PENDING_BROKEN', raidId });
                break;
            }
            case "RESOLVE_PENDING": {
                console.log("[GBF Loot] RESOLVE_PENDING", data);
                const raidId = String(data.raid_id ?? '');
                if (!GBF_ID_RE.test(raidId)) return;
                dbgMark("resolve-received/" + raidId);
                // Здесь только разбор: сообщение пришло из мира страницы, поэтому
                // пропускаем лишь ожидаемые поля. Квест боя и запись в корзину —
                // в фоне (LOOT_STORE): туда же пишут бэкафилл и синхронизация, и
                // запись мимо их общей очереди затирала бы чужие бои.
                const loot = {};
                for (let key in data.loot) {
                    if (!/^\d{1,3}$/.test(key)) continue;
                    if (data.loot[key] && typeof data.loot[key] === 'object' && Object.keys(data.loot[key]).length > 0) {
                        loot[key] = Object.values(data.loot[key])
                            .filter(item => item && typeof item === 'object')
                            .slice(0, 200)
                            .map(itemMap);
                    }
                }
                if (Array.isArray(data.artifacts)) {
                    data.artifacts.slice(0, 200).forEach((a) => {
                        if (!a || typeof a !== 'object') return;
                        if (!loot[90]) loot[90] = [];
                        loot[90].push({
                            name: String(a.name ?? '').slice(0, 120),
                            details: String(a.artifact_param ?? '').slice(0, 200)
                        });
                    });
                }
                safeSendAsync({ type: 'LOOT_STORE', raidId, loot }).then(res => {
                    if ((!res || res.error === 'write failed') && isExtensionAlive()) {
                        safeSend({ type: 'PENDING_BROKEN', raidId });
                    }
                });
                break;
            }
            case "BATTLE_WIN":
                // Полезной нагрузки нет — только сам факт, поэтому проверять
                // тут нечего: обработчики ничего из сообщения не читают
                for (const fn of battleWinHandlers) {
                    try { fn(); } catch (e) { /* один модуль не мешает другим */ }
                }
                break;
        }
    }
});

// ── Подгрузка модуля автокликера ──────────────────────────────────────────
// Фон сам решает, есть ли папка clicker/. Если нет — сообщение просто
// останется без ответа и страница продолжит работать без кликера.
if (isExtensionAlive()) {
  try {
    chrome.runtime.sendMessage({ type: 'INIT_CLICKER_CONTENT' }).catch(() => { });
  } catch (e) { /* контекст мёртв — не мешаем странице */ }
}

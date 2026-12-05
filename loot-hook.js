// Перехватывает начало и результат боя в мире страницы с document_start.
(() => {
  if (window.XMLHttpRequest.mutatedGbfLoot) return;
  window.XMLHttpRequest.mutatedGbfLoot = true;

  // ── Отметки в отладочном логе ────────────────────────────────────────
  // По самому трафику не понять, отработал ли хук: он ничего не запрашивает.
  // Поэтому свои шаги он пишет в тот же лог, рядом с запросами игры, — но
  // только когда захват включён: фон выбрасывает эти записи, если тумблер
  // выключен.
  const mark = (what) => {
    try {
      window.postMessage({
        command: 'DEBUG_CAPTURE',
        entry: { ts: Date.now(), via: 'loot', method: 'MARK', url: 'gbf-helper://' + what, status: 200 }
      }, '*');
    } catch (e) {}
  };
  mark('hook-installed');

  // ── Награды с экрана результата ──────────────────────────────────────
  // Основной путь — ответ сервера, см. ниже у XHR. Опрос
  // Game.view.resultJsonData остался запасным: это поле игра заводит,
  // только когда строит вью экрана результата, то есть уже после загрузки
  // его картинок. По логу захвата между приходом наград и следующим
  // запросом проходит 3–4 секунды, и всё это время лута у нас бы не было.
  let reportedData = null;    // объект resultJsonData, который уже отправлен
  let reportedRewards = null; // и его содержимое — на случай, если игра не
                              // заменяет объект, а правит его на месте
  let watchTimer = null;
  let watchChecks = 0;

  const resultRaidId = () => {
    const hash = window.location.hash;
    if (hash.indexOf('#result') !== 0) return null;
    let id = hash.replace("#result_multi/", "").replace("#result/", "");
    if (id.includes("detail")) id = id.replace("detail/", "").replace("/1", "");
    return id;
  };

  // Рейды, награды которых уже сняты из ответа сервера, и содержимое,
  // которое было отправлено
  const xhrReported = new Map(); // raid_id -> JSON.stringify(rewards)

  const reportResult = () => {
    const raidId = resultRaidId();
    if (raidId === null) return true; // ушли с экрана результата — ждать нечего
    const view = window.Game && window.Game.view;
    const data = view && view.resultJsonData;
    if (!data || !data.rewards) return false;
    // Между боями resultJsonData какое-то время держит прошлый результат:
    // хеш уже новый, данные ещё старые. Отправляем, только когда игра
    // положила туда новые награды, иначе лут прошлого боя записался бы на id
    // текущего рейда.
    const rewards = JSON.stringify(data.rewards);
    if (data === reportedData && rewards === reportedRewards) return false;
    if (xhrReported.has(raidId)) {
      // Этот бой уже отправлен из ответа сервера. Опрос продолжается
      // только затем, чтобы запомнить его объект: без этого на следующем
      // экране прошлый объект сошёл бы за новый. Ждём именно его данные.
      if (rewards !== xhrReported.get(raidId)) return false;
      reportedData = data;
      reportedRewards = rewards;
      return true;
    }
    reportedData = data;
    reportedRewards = rewards;
    pollReported.add(raidId);
    mark('resolve-poll/' + raidId);
    window.postMessage({
      command: "RESOLVE_PENDING",
      raid_id: raidId,
      loot: data.rewards.reward_list,
      artifacts: data.rewards.artifact_list || []
    }, '*');
    return true;
  };

  // Рейды, чьи награды дошли опросом (xhrReported — то же для ответа сервера)
  const pollReported = new Set();
  const sawRewards = (raid) => xhrReported.has(raid) || pollReported.has(raid);

  // Рейд, чей результат ждём прямо сейчас
  let watchRaid = null;

  const stopWatch = () => {
    clearInterval(watchTimer);
    watchTimer = null;
    const raid = watchRaid;
    watchRaid = null;
    if (!raid || sawRewards(raid)) return;
    // Экран результата был, а награды не пришли: ушли раньше, чем игра их
    // запросила, или награду уже забрали в другом месте. Ждать тут больше
    // нечего, и чинить такой бой можно сразу — он заведомо окончен.
    window.postMessage({ command: 'RESULT_LOST', raid_id: raid }, '*');
  };

  // 300 проверок по 100 мс = 30 с. Столько ждём на случай, если экран
  // результата открыт с нуля (F5) и игре ещё только предстоит загрузиться.
  const startWatch = () => {
    watchChecks = 0;
    watchRaid = resultRaidId();
    if (reportResult()) { watchRaid = null; return; }
    if (watchTimer) return;
    watchTimer = setInterval(() => {
      if (++watchChecks > 300 || reportResult()) stopWatch();
    }, 100);
  };

  const onNavigate = () => { if (resultRaidId() !== null) startWatch(); };
  window.addEventListener('hashchange', onNavigate);
  window.addEventListener('popstate', onNavigate);
  onNavigate(); // страница могла открыться сразу на экране результата

  // ── Конец боя ────────────────────────────────────────────────────────
  // Игра говорит о нём прямым текстом: в ответе на добивающее действие в
  // scenario приезжает {cmd:"win"}. Экран результата после этого грузится
  // ещё восемь секунд (замерено по логу захвата), и всё это время кликер
  // добивался бы кнопок боя, которых уже нет.
  //
  // Адреса боевых действий подтверждены логом захвата: бой заканчивается
  // через ability_result.json, normal_attack_result.json и
  // summon_result.json — какое действие оказалось добивающим, такой и
  // придёт. Шаблон нарочно шире этих трёх (под /rest/multiraid/ в
  // совместных боях): лишний ответ просто не найдёт в себе win.
  const BATTLE_RE = /\/rest\/[^/]*raid[^/]*\/[^/]*result[^/]*\.json/;

  const checkBattleEnd = (url, body) => {
    if (!BATTLE_RE.test(url) || typeof body !== 'string') return;
    // Разбирать каждый ответ боя целиком незачем — сначала дешёвая проверка
    if (body.indexOf('"win"') < 0) return;
    let j;
    try { j = JSON.parse(body); } catch (e) { return; }
    if (!Array.isArray(j.scenario)) return;
    const win = j.scenario.find((s) => s && s.cmd === 'win');
    if (!win) return;
    // Волна в многоволновом бою тоже заканчивается победой, но бой при этом
    // продолжается. Считаем боем оконченным только то, что заведомо оно:
    // ошибка в эту сторону всего лишь оставит запасной сигнал по экрану
    // результата, ошибка в другую — уведёт кликер на выход посреди квеста.
    if (win.is_last_raid === false || win.force_progress_wave) return;
    window.postMessage({ command: 'BATTLE_WIN' }, '*');
  };

  // ── Награды прямо из ответа сервера ──────────────────────────────────
  // Подтверждено логом захвата: награды приезжают в
  // /resultmulti/content/index/<raid_id> (в одиночных боях
  // /result/content/index/…) — в option.result_data.rewards, ровно в том
  // виде, в каком их потом отдаёт resultJsonData. Ответ приходит через
  // секунду после победы, а экран после него рисуется ещё 3–4 секунды;
  // именно эти секунды и стоили лута, если уйти пораньше. Id в адресе —
  // тот же raid_id, что пришёл в start.json.
  const RESULT_RE = /\/result(?:multi)?\/content\/index\/(\d+)/;
  // Экран «награда уже получена»: лут ушёл не сюда, и это видно сразу, без
  // тридцатисекундного ожидания
  const RESULT_EMPTY_RE = /\/result(?:multi)?\/content\/empty\/(\d+)/;

  // Путь к наградам внутри ответа не прописываем жёстко: ищем объект с
  // rewards.reward_list на пару уровней вглубь
  const findResultData = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 3) return null;
    if (node.rewards && typeof node.rewards === 'object' && node.rewards.reward_list) return node;
    for (const k in node) {
      const v = node[k];
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const found = findResultData(v, depth + 1);
        if (found) return found;
      }
    }
    return null;
  };

  // reward_list — объект вида {"1":[], "3":{…предметы…}}, ключ — сундук.
  // Если ответ вдруг окажется другим, лучше промолчать и оставить бой
  // запасному пути, чем записать на него пустоту и закрыть тему.
  const looksLikeRewardList = (list) => {
    if (!list || typeof list !== 'object' || Array.isArray(list)) return false;
    return Object.keys(list).some((k) => /^\d{1,3}$/.test(k));
  };

  // ── Список неполученных наград ───────────────────────────────────────
  // Бой, начатый на телефоне, расширение не видело, и квест ему взять
  // неоткуда. Но перед открытием результата игра запрашивает этот список, а
  // в нём у каждого боя есть boss_image и название главы — по ним квест
  // опознаётся так же, как в бэкафилле.
  const UNCLAIMED_RE = /\/quest\/unclaimed_reward\/\d+/;

  const checkUnclaimedList = (url, body) => {
    if (!UNCLAIMED_RE.test(url) || typeof body !== 'string') return;
    let j;
    try { j = JSON.parse(body); } catch (e) { return; }
    if (!Array.isArray(j.list) || !j.list.length) return;
    const entries = [];
    for (const it of j.list.slice(0, 100)) {
      if (!it || typeof it !== 'object') continue;
      entries.push({
        raidId: String(it.raid_id ?? ''),
        boss: String(it.boss_image ?? ''),
        chapter: String(it.chapter_name ?? '')
      });
    }
    if (entries.length) window.postMessage({ command: 'UNCLAIMED_LIST', entries }, '*');
  };

  // ── Названия квестов ────────────────────────────────────────────────
  // Игра сама называет свои рейды: /rest/quest/multi/stage_detail/… отдаёт
  // list[] с quest_id и quest_name. Это тот же источник, из которого снята
  // таблица questNames в data/raids.json, поэтому выученное ею и дополняется:
  // вышедший рейд получает имя от игры, не дожидаясь обновления файла.
  //
  // Своих запросов для этого не делаем — ответ приходит сам, когда игрок
  // открывает список мультибоёв.
  const STAGE_RE = /\/rest\/quest\/multi\/stage_detail\//;

  const checkStageDetail = (url, body) => {
    if (!STAGE_RE.test(url) || typeof body !== 'string') return;
    let j;
    try { j = JSON.parse(body); } catch (e) { return; }
    if (!Array.isArray(j.list) || !j.list.length) return;
    const entries = [];
    for (const it of j.list.slice(0, 100)) {
      if (!it || typeof it !== 'object') continue;
      // chapter_name — то же поле, что приходит в истории боёв; обычно оно
      // совпадает с quest_name, но берём оба, если разошлись
      for (const name of [it.quest_name, it.chapter_name]) {
        if (!name) continue;
        entries.push({ questId: String(it.quest_id ?? ''), name: String(name) });
      }
    }
    if (entries.length) window.postMessage({ command: 'QUEST_NAMES', entries }, '*');
  };

  // ── Живые рейды ──────────────────────────────────────────────────────
  // /rest/quest/assist_list/<n> — поток запросов о поддержке. У каждого
  // рейда там лежит raid.multi_raid_id и, что важнее, raid.quest_id: это
  // точная привязка боя к квесту от самой игры, без догадок по боссу. А
  // само присутствие рейда в списке означает, что бой ещё идёт, и лезть за
  // ним в историю рано — его там нет.
  const LIVE_RE = /\/quest\/assist_list\/\d+/;

  const checkLiveRaids = (url, body) => {
    if (!LIVE_RE.test(url) || typeof body !== 'string') return;
    let j;
    try { j = JSON.parse(body); } catch (e) { return; }
    const arr = j && j.assist_raids_data;
    if (!Array.isArray(arr) || !arr.length) return;
    const entries = [];
    for (const it of arr.slice(0, 100)) {
      const r = it && it.raid;
      if (!r || typeof r !== 'object') continue;
      entries.push({ raidId: String(r.multi_raid_id ?? ''), questId: String(r.quest_id ?? '') });
    }
    if (entries.length) window.postMessage({ command: 'LIVE_RAIDS', entries }, '*');
  };

  const checkResultResponse = (url, body) => {
    const empty = RESULT_EMPTY_RE.exec(url);
    if (empty) {
      window.postMessage({ command: 'RESULT_LOST', raid_id: empty[1] }, '*');
      return;
    }
    const m = RESULT_RE.exec(url);
    if (!m || typeof body !== 'string' || body.indexOf('reward_list') < 0) return;
    const raidId = m[1];
    if (xhrReported.has(raidId)) return;
    let j;
    try { j = JSON.parse(body); } catch (e) { return; }
    const data = findResultData(j, 0);
    if (!data || !looksLikeRewardList(data.rewards.reward_list)) {
      mark('result-unparsed/' + raidId);
      return;
    }
    xhrReported.set(raidId, JSON.stringify(data.rewards));
    mark('resolve-xhr/' + raidId);
    window.postMessage({
      command: "RESOLVE_PENDING",
      raid_id: raidId,
      loot: data.rewards.reward_list,
      artifacts: data.rewards.artifact_list || []
    }, '*');
  };

  // ── Пара quest_id/raid_id из start.json ──────────────────────────────
  const oldXHRSend = window.XMLHttpRequest.prototype.send;
  window.XMLHttpRequest.prototype.send = function() {
    this.addEventListener("load", function() {
      if (this.responseURL && this.responseURL.includes("start.json") && this.response) {
        try {
          const responseBody = JSON.parse(this.response);
          window.postMessage({command: "ADD_PENDING", quest_id: responseBody.quest_id, raid_id: responseBody.raid_id}, '*');
        } catch(e) {}
      }

      try { checkBattleEnd(this.responseURL || '', this.response); } catch (e) {}
      try { checkUnclaimedList(this.responseURL || '', this.response); } catch (e) {}
      try { checkLiveRaids(this.responseURL || '', this.response); } catch (e) {}
      try { checkStageDetail(this.responseURL || '', this.response); } catch (e) {}
      try { checkResultResponse(this.responseURL || '', this.response); } catch (e) {}
      // Ответ с результатом приходит по разным адресам, поэтому конкретный не
      // угадываем: пока ждём награды, проверяем после каждого ответа — так
      // они уходят в тот же тик, не дожидаясь следующего опроса.
      if (watchTimer && reportResult()) stopWatch();
    });
    return oldXHRSend.apply(this, arguments);
  };
})();

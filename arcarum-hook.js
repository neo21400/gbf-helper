// ── Хук Arcarum (MAIN world, document_start) ────────────────────────────────
// Регистрируется из background.js постоянно, как и хук гачи. Пересылает ответы
// /arcarum3/dungeon/* — карту экспедиции и ответы на каждый ход — планировщику
// маршрута. Только читает: запросов в игру не шлёт.
//
// Ответы на ходы важны не меньше карты: на пустых клетках игра карту не
// перезагружает, а туман, номер хода и HP меняются именно в них.
//
// Живёт в мире страницы, поэтому chrome.* здесь недоступен — данные уходят
// через window.postMessage, а content.js их валидирует и передаёт в фон.
(function () {
  if (window.__gbfArcarumHooked) return;
  window.__gbfArcarumHooked = true;

  const MATCH = (url) => /\/arcarum3\/dungeon\//.test(url || '');
  // Карта весит ~150 КБ: шаблоны HTML плюс сами узлы. Больше этого игре
  // присылать нечего, а обрезанный JSON фон всё равно не разберёт
  const LIMIT = 1500000;

  const post = (url, text) => {
    if (typeof text !== 'string' || text.length > LIMIT || text.charAt(0) === '<') return;
    try {
      // content.js пропускает только полный адрес, а fetch мог получить относительный
      const abs = new URL(String(url), location.href).href;
      window.postMessage({ command: 'ARCARUM_CAPTURE', url: abs.slice(0, 300), response: text }, '*');
    } catch (e) { }
  };

  const openOrig = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__gbfArcUrl = url;
    return openOrig.apply(this, arguments);
  };

  const sendOrig = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    const url = String(this.__gbfArcUrl || '');
    if (MATCH(url)) {
      this.addEventListener('load', () => {
        let text = null;
        // responseText бросает исключение при responseType='json'/'blob'
        try { text = this.responseText; }
        catch (e) { try { text = JSON.stringify(this.response); } catch (e2) { } }
        post(this.responseURL || url, text);
      });
    }
    return sendOrig.apply(this, arguments);
  };

  const fetchOrig = window.fetch;
  window.fetch = function (input) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const p = fetchOrig.apply(this, arguments);
    if (MATCH(url)) {
      p.then((res) => res.clone().text().then((text) => post(url, text))).catch(() => { });
    }
    return p;
  };
})();

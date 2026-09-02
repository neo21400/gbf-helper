// ── Тема окна ─────────────────────────────────────────────────────────────
// Подключается в <head> каждого окна расширения ДО стилей и разметки: ставит
// data-theme на <html> раньше первой отрисовки. Иначе окно успевает мигнуть
// прошлой темой — chrome.storage асинхронный, а первый кадр ждать не будет.
//
// Отсюда две копии выбора. localStorage читается синхронно и годится для
// первого кадра, но он локальный; chrome.storage.sync переезжает между
// машинами вместе с остальными настройками, но приходит с задержкой. Пишем в
// обе, показываем по локальной, поправляем по облачной, если разошлись.
(() => {
  const THEMES = [
    { id: 'midnight', name: 'Midnight', swatch: '#0288d1', bg: '#121212' },
    { id: 'slate',    name: 'Slate',    swatch: '#5aa9e6', bg: '#12161d' },
    { id: 'abyss',    name: 'Abyss',    swatch: '#2bb98c', bg: '#0c1416' },
    { id: 'pitch',    name: 'Pitch',    swatch: '#29a9e0', bg: '#000000' },
    { id: 'grimoire', name: 'Grimoire', swatch: '#a583f0', bg: '#14111c' },
    { id: 'daylight', name: 'Daylight', swatch: '#0277bd', bg: '#f3f5f8' },
  ];
  const DEFAULT = 'midnight';
  const KEY = 'gbfTheme';

  const known = (id) => THEMES.some((t) => t.id === id);

  // Приватное окно и запрет на сайтовые данные роняют доступ к localStorage —
  // тема тогда просто приедет из облака чуть позже
  const readLocal = () => { try { return localStorage.getItem(KEY); } catch (e) { return null; } };
  const writeLocal = (id) => { try { localStorage.setItem(KEY, id); } catch (e) { /* обойдёмся */ } };

  const apply = (id) => {
    document.documentElement.setAttribute('data-theme', known(id) ? id : DEFAULT);
  };

  const local = readLocal();
  apply(local || DEFAULT);

  // Дальше — только там, где расширение живо: theme.js подключают и страницы,
  // открытые после его перезагрузки, у них chrome.runtime уже мёртв
  const alive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; } };

  if (alive()) {
    try {
      chrome.storage.sync.get({ [KEY]: null }, (res) => {
        if (chrome.runtime.lastError) return;
        const id = res && res[KEY];
        if (!known(id)) return;
        if (id !== local) { writeLocal(id); apply(id); }
      });
    } catch (e) { /* нет доступа к sync — остаёмся на локальной */ }

    // Смена темы в меню на иконке перекрашивает уже открытые окна, не дожидаясь
    // их перезапуска
    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'sync' || !changes[KEY]) return;
        const id = changes[KEY].newValue;
        if (!known(id)) return;
        writeLocal(id);
        apply(id);
      });
    } catch (e) { /* контекст мёртв — окно останется в текущей теме */ }
  }

  // Для меню на иконке: список для отрисовки кружков и запись выбора
  window.GbfTheme = {
    list: THEMES,
    current: () => document.documentElement.getAttribute('data-theme') || DEFAULT,
    set(id) {
      if (!known(id)) return;
      writeLocal(id);
      apply(id);
      try { chrome.storage.sync.set({ [KEY]: id }); } catch (e) { /* сохранится хотя бы локально */ }
    },
  };
})();

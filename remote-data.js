// ─── Shared data, updatable without a release ─────────────────────────────────
// Tables that change with the game (calculator steps, and later the tracker's
// raids) live in data/<name>.json. The same file is published on the sync
// server, so new game content reaches users when that file is uploaded, with no
// new extension version.
//
// Three copies can exist: the one bundled with the extension, the last one
// downloaded (cached in storage) and the one on the server. The highest
// "version" wins; on a tie the server beats the cache, and the cache beats the
// bundled file, so an edit uploaded without bumping the version still arrives.
// Only data travels this way — the extension never runs code from the server.
//
// A file whose "schema" differs from what the caller understands is ignored:
// a format change needs new code, and that still ships as a release.
//
// Works in an extension page, the service worker, and the standalone website.

const SHARED_DATA_ORIGIN = 'https://gbf.keka312.com';
const SHARED_DATA_TIMEOUT = 8000;

const sharedDataEnv = (() => {
  const isExtension = typeof chrome !== 'undefined' && !!chrome.runtime?.getURL;
  const hasChromeStorage = isExtension && !!chrome.storage?.local;
  return {
    isExtension,
    // On the website the server's copy is the page's own file, so relative
    remoteUrl: (name) => (isExtension ? `${SHARED_DATA_ORIGIN}/data/` : 'data/') + `${name}.json`,
    bundledUrl: (name) => isExtension ? chrome.runtime.getURL(`data/${name}.json`) : null,
    async read(key) {
      if (hasChromeStorage) return (await chrome.storage.local.get(key))[key];
      try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return undefined; }
    },
    async write(key, value) {
      if (hasChromeStorage) return chrome.storage.local.set({ [key]: value });
      try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { }
    },
  };
})();

async function fetchSharedJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SHARED_DATA_TIMEOUT);
  try {
    // no-cache: revalidate with the server, so an upload shows up on the next open
    const res = await fetch(url, { cache: 'no-cache', signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Loads data/<name>.json.
 *
 * Resolves with the best copy available locally (bundled or cached) — or, when
 * there is none, the server's — so a page can draw right away. Then checks the
 * server, and if its copy wins, caches it and hands it to onUpdate.
 * Resolves with null when no usable copy exists anywhere.
 *
 * @param {string} name
 * @param {{ schema: number, validate: (data: any) => boolean, onUpdate?: (data: any) => void }} opts
 */
async function loadSharedData(name, { schema, validate, onUpdate }) {
  const cacheKey = `sharedData:${name}`;
  const usable = (d) => {
    if (!d || typeof d !== 'object' || d.schema !== schema || !Number.isFinite(d.version)) return false;
    try { return !!validate(d); } catch (e) { console.warn(`[${name}.json] invalid:`, e); return false; }
  };
  // Lower rank wins a version tie
  const better = (a, b) => !b || a.data.version > b.data.version
    || (a.data.version === b.data.version && a.rank < b.rank);

  let current = null;
  const consider = (data, rank, source) => {
    if (!usable(data)) {
      if (data) console.warn(`[${name}.json] ${source} copy rejected`);
      return false;
    }
    const cand = { data, rank, source };
    if (!better(cand, current)) return false;
    current = cand;
    return true;
  };

  const bundledUrl = sharedDataEnv.bundledUrl(name);
  const [bundled, cached] = await Promise.all([
    bundledUrl ? fetchSharedJson(bundledUrl).catch(() => null) : null,
    sharedDataEnv.read(cacheKey).catch(() => null),
  ]);
  consider(bundled, 2, 'bundled');
  consider(cached, 1, 'cached');

  const remote = fetchSharedJson(sharedDataEnv.remoteUrl(name)).catch((e) => {
    console.warn(`[${name}.json] server copy unavailable:`, e.message);
    return null;
  });

  const checkRemote = async () => {
    const data = await remote;
    const before = current && JSON.stringify(current.data);
    if (!consider(data, 0, 'server')) return false;
    if (before === JSON.stringify(data)) return false;
    await sharedDataEnv.write(cacheKey, data);
    return true;
  };

  if (!current) {
    // Nothing local yet (the website's first visit): the server's copy is all there is
    await checkRemote();
    return current ? current.data : null;
  }

  checkRemote().then((changed) => {
    if (changed && onUpdate) onUpdate(current.data);
  });
  return current.data;
}

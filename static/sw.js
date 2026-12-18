/* Sonara — service worker.
 * - Estáticos: cache-first.
 * - App shell (HTML de navegación): network-first con fallback a caché, para que
 *   la PWA instalada abra sin conexión y pueda reproducir el audio ya cacheado.
 * - Audio (/api/stream/): cachea SIEMPRE el fichero completo y sirve cualquier
 *   Range recortando el blob guardado, con tope de entradas (LRU) para no
 *   agotar la cuota de almacenamiento (especialmente ajustada en iOS).
 * - Carátulas de YouTube (ytimg.com): cache-first para artwork offline en la
 *   pantalla de bloqueo y la biblioteca.
 */
'use strict';

const STATIC_CACHE = 'sonara-static-v5';
const AUDIO_CACHE = 'sonara-audio-v3';
const THUMB_CACHE = 'sonara-thumbs-v1';
const MAX_AUDIO_ENTRIES = 150;
const MAX_THUMB_ENTRIES = 400;

// Solo assets sin versión en la URL (los .css/.js versionados ?v=N se cachean
// solos al primer fetch gracias a la estrategia cache-first de abajo; así no
// hay que acordarse de mantener esta lista sincronizada en cada despliegue).
const STATIC_ASSETS = [
  '/static/icons/icon.svg',
  '/static/images/logo.png',
  '/static/images/favicon-32.png',
  '/static/images/favicon-16.png',
  '/static/manifest.json',
  '/static/images/screenshots/biblioteca.jpg',
  '/static/images/screenshots/now-playing.jpg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(STATIC_CACHE).then((c) => c.addAll(STATIC_ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => ![STATIC_CACHE, AUDIO_CACHE, THUMB_CACHE].includes(k))
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'clear-audio-cache') {
    caches.delete(AUDIO_CACHE);
  }
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  if (url.pathname.startsWith('/api/stream/')) {
    event.respondWith(handleStream(event.request));
    return;
  }

  // API: siempre red (datos dinámicos).
  if (url.pathname.startsWith('/api/')) return;

  // App shell: la navegación a "/" (PWA instalada, recarga, apertura offline).
  if (event.request.mode === 'navigate') {
    event.respondWith(handleNavigation(event.request));
    return;
  }

  // Carátulas de YouTube: cache-first (offline = artwork en lock screen).
  if (url.hostname === 'i.ytimg.com' || url.hostname.endsWith('.ytimg.com')) {
    event.respondWith(handleThumbnail(event.request));
    return;
  }

  // Estáticos: cache-first.
  if (url.pathname.startsWith('/static/')) {
    event.respondWith(
      caches.match(event.request).then((cached) => cached || fetch(event.request))
    );
  }
});

/**
 * Navegación: network-first. Guardamos el HTML de "/" (solo respuestas 200
 * finales; los redirect a /login/ no se cachean) y, si no hay red, servimos
 * la última copia conocida para que la PWA arranque offline.
 */
async function handleNavigation(request) {
  const cache = await caches.open(STATIC_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok && response.type === 'basic' && new URL(response.url).pathname === '/') {
      cache.put('/', response.clone());
    }
    return response;
  } catch (err) {
    const cached = await cache.match('/');
    if (cached) return cached;
    throw err;
  }
}

async function handleThumbnail(request) {
  const cache = await caches.open(THUMB_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.type === 'opaque' || response.ok) {
      await cache.put(request, response.clone());
      trimCacheFifo(THUMB_CACHE, MAX_THUMB_ENTRIES);
    }
    return response;
  } catch (err) {
    const fallback = await cache.match(request);
    return fallback || Response.error();
  }
}

/**
 * Streaming de audio: cachea SIEMPRE el fichero completo (clave = la URL sin
 * query/Range) y, si ya está en caché, sirve cualquier petición con Range
 * recortando el blob guardado en el propio service worker. Así una canción
 * ya escuchada se puede volver a buscar (seek) sin red, con el byte-range
 * correcto — cachear directamente la respuesta 206 parcial del servidor
 * rompería el seek, porque Cache.match() solo compara por URL, no por el
 * header Range de cada petición.
 */
async function handleStream(request) {
  const cacheKey = new URL(request.url).pathname; // sin query ni Range
  const cache = await caches.open(AUDIO_CACHE);
  const cached = await cache.match(cacheKey);
  if (cached) return sliceCachedResponse(cached, request);

  const response = await fetch(request);
  const total = responseTotalSize(response);
  if (response.ok && total != null && isWholeFileResponse(response, total)) {
    const toCache = await toFullCacheableResponse(response.clone(), total);
    await cache.put(cacheKey, toCache);
    trimAudioCache(cache);
  }
  return response;
}

function responseTotalSize(response) {
  const contentRange = response.headers.get('content-range');
  if (contentRange) {
    const m = /\/(\d+)$/.exec(contentRange);
    return m ? parseInt(m[1], 10) : null;
  }
  const len = response.headers.get('content-length');
  return len ? parseInt(len, 10) : null;
}

function isWholeFileResponse(response, total) {
  if (response.status === 200) return true;
  if (response.status !== 206) return false;
  const contentRange = response.headers.get('content-range');
  const m = contentRange && /bytes (\d+)-(\d+)\//.exec(contentRange);
  return !!m && parseInt(m[1], 10) === 0 && parseInt(m[2], 10) === total - 1;
}

async function toFullCacheableResponse(response, total) {
  const blob = await response.blob();
  return new Response(blob, {
    status: 200,
    headers: {
      'Content-Type': 'audio/mpeg',
      'Content-Length': String(total),
      'Accept-Ranges': 'bytes',
      'X-Cached-At': String(Date.now()),
    },
  });
}

/**
 * LRU sencillo: cuando la caché de audio supera el tope, elimina primero las
 * canciones llevadas más tiempo sin escucharse (X-Cached-At). Sin esto, en
 * iOS Safari la cuota por origen se agota y el almacenamiento de la PWA
 * deja de crecer silenciosamente.
 */
async function trimAudioCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_AUDIO_ENTRIES) return;
  const entries = await Promise.all(
    keys.map(async (req) => {
      const res = await cache.match(req);
      const at = res ? parseInt(res.headers.get('x-cached-at') || '0', 10) : 0;
      return { req, at };
    })
  );
  entries.sort((a, b) => a.at - b.at);
  const toDelete = entries.slice(0, entries.length - MAX_AUDIO_ENTRIES);
  await Promise.all(toDelete.map(({ req }) => cache.delete(req)));
}

/** FIFO simple para cachés de imágenes pequeñas. */
async function trimCacheFifo(name, max) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  if (keys.length <= max) return;
  await Promise.all(keys.slice(0, keys.length - max).map((req) => cache.delete(req)));
}

async function sliceCachedResponse(cachedResponse, request) {
  const rangeHeader = request.headers.get('range');
  if (!rangeHeader) return cachedResponse.clone();

  const blob = await cachedResponse.clone().blob();
  const size = blob.size;
  const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
  const start = match && match[1] ? parseInt(match[1], 10) : 0;
  let end = match && match[2] ? parseInt(match[2], 10) : size - 1;
  end = Math.min(end, size - 1);
  if (Number.isNaN(start) || start > end || start >= size) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  }
  const sliced = blob.slice(start, end + 1);
  return new Response(sliced, {
    status: 206,
    headers: {
      'Content-Type': 'audio/mpeg',
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(end - start + 1),
    },
  });
}

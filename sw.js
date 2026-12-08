// Service worker: кэш для офлайна и быстрой загрузки.
// При каждом новом деплое меняем CACHE_NAME (v3 -> v4 ...).

const CACHE_NAME = 'deadline-v9';
const SUPABASE_SDK = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';

const ASSETS = [
    './',
    './index.html',
    './style.css?v=9',
    './sckript.js?v=9',
    './install-session.js?v=8',
    './supabase-config.js',
    './manifest.json?v=8',
    './icon-192.png?v=8',
    './icon-512.png?v=8',
    './apple-touch-icon.png?v=8',
    './favicon.png?v=8',
    './icon-maskable-512.png?v=8'
];

self.addEventListener('install', function (event) {
    event.waitUntil(
        caches.open(CACHE_NAME).then(function (cache) {
            return cache.addAll(ASSETS);
        }).then(function () {
            return self.skipWaiting();
        })
    );
});

self.addEventListener('activate', function (event) {
    event.waitUntil(
        caches.keys().then(function (keys) {
            return Promise.all(keys.map(function (key) {
                if (key !== CACHE_NAME) {
                    return caches.delete(key);
                }
                return null;
            }));
        }).then(function () {
            return self.clients.claim();
        })
    );
});

self.addEventListener('fetch', function (event) {
    const request = event.request;

    if (request.method !== 'GET') return;

    const url = new URL(request.url);

    // Кэшируем файлы сайта и библиотеку входа. Запросы аккаунта и дедлайнов идут в сеть.
    if (url.origin !== self.location.origin && url.href !== SUPABASE_SDK) return;

    // Сначала сеть (чтобы обновления приходили сразу),
    // если сети нет — берём из кэша
    event.respondWith(
        fetch(request).then(function (response) {
            if (response.ok || response.type === 'opaque') {
                const copy = response.clone();
                event.waitUntil(caches.open(CACHE_NAME).then(function (cache) {
                    return cache.put(request, copy);
                }).catch(function () {}));
            }
            return response;
        }).catch(function () {
            return caches.match(request).then(function (cached) {
                if (cached) return cached;
                if (request.mode === 'navigate') return caches.match('./index.html');
                return Response.error();
            });
        })
    );
});

/**
 * Analog Diary PWA Instant-Boot Service Worker (v2.0)
 * - 앱 셸(index.html): Stale-While-Revalidate -> 홈화면 실행 시 로컬 디스크에서 0ms 즉시 오픈 + 백그라운드 최신화
 * - 해시 정적 자산(/assets/*, 아이콘) & 웹폰트(jsdelivr/fonts.gstatic): Cache-First -> 네트워크 대기 제거
 * - Firebase 인증/Firestore API 요청은 절대 가로채지 않고 네트워크 직통 보장
 */

const SHELL_CACHE = 'analog-diary-shell-v2';
const ASSET_CACHE = 'analog-diary-assets-v2';
const FONT_CACHE = 'analog-diary-fonts-v2';
const ALLOWED_CACHES = new Set([SHELL_CACHE, ASSET_CACHE, FONT_CACHE]);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(['/', '/index.html', '/manifest.json'])).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.map((key) => {
          if (!ALLOWED_CACHES.has(key)) {
            return caches.delete(key);
          }
          return Promise.resolve();
        })
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Firebase Auth / Firestore / Storage API 요청은 절대 캐시하지 않음
  if (
    url.hostname.includes('firestore.googleapis.com') ||
    url.hostname.includes('identitytoolkit.googleapis.com') ||
    url.hostname.includes('securetoken.googleapis.com') ||
    url.hostname.includes('firebasestorage.googleapis.com') ||
    url.hostname.includes('firebaseapp.com') ||
    url.hostname.includes('accounts.google.com')
  ) {
    return;
  }

  // 1) 앱 진입 HTML (Navigation): 캐시에서 즉시 반환 + 백그라운드 최신 버전 갱신 (Stale-While-Revalidate)
  if (request.mode === 'navigate' || (url.origin === self.location.origin && (url.pathname === '/' || url.pathname === '/index.html'))) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const cached = await cache.match('/index.html') || await cache.match('/');
        const networkPromise = fetch(request)
          .then((res) => {
            if (res && res.ok) {
              cache.put('/index.html', res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() => null);

        return cached || (await networkPromise) || new Response('Offline', { status: 503 });
      })
    );
    return;
  }

  // 2) Vite 해시 정적 자산 (/assets/*) 및 로컬 아이콘/매니페스트: Cache-First
  if (
    url.origin === self.location.origin &&
    (url.pathname.startsWith('/assets/') ||
      url.pathname.endsWith('.png') ||
      url.pathname.endsWith('.svg') ||
      url.pathname.endsWith('.json'))
  ) {
    event.respondWith(
      caches.open(ASSET_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const res = await fetch(request);
        if (res && res.ok) {
          cache.put(request, res.clone()).catch(() => {});
        }
        return res;
      })
    );
    return;
  }

  // 3) 외부 웹폰트 (Paperlogy / Cafe24Ssukssuk / Google Fonts): Cache-First
  if (
    url.hostname === 'cdn.jsdelivr.net' ||
    url.hostname === 'fonts.gstatic.com' ||
    url.hostname === 'fonts.googleapis.com'
  ) {
    event.respondWith(
      caches.open(FONT_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const res = await fetch(request);
          if (res && (res.ok || res.type === 'opaque')) {
            cache.put(request, res.clone()).catch(() => {});
          }
          return res;
        } catch {
          return cached || Response.error();
        }
      })
    );
  }
});

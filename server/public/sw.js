// Service Worker for MusicX PWA.
// Never cache /api/* or session-dependent responses.

const CACHE_VERSION = "musicx-v15";
const OFFLINE_URL = "/offline.html";

const PRECACHE_ASSETS = [
	OFFLINE_URL,
	"/manifest.json",
	"/icons/icon-192.png",
	"/icons/icon-512.png",
	"/icons/icon-maskable-512.png",
	"/icons/apple-touch-icon.png",
	"/icons/user-avatar.jpeg",
	"/styles.css",
];

self.addEventListener("install", (event) => {
	event.waitUntil(
		caches.open(CACHE_VERSION).then((cache) => cache.addAll(PRECACHE_ASSETS)),
	);
	self.skipWaiting();
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(
					keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)),
				),
			),
	);
	self.clients.claim();
});

self.addEventListener("fetch", (event) => {
	const { request } = event;
	const url = new URL(request.url);

	if (request.method !== "GET") return;
	if (url.origin !== self.location.origin) return;

	if (
		url.pathname.startsWith("/api/") ||
		url.pathname.startsWith("/_next/") ||
		url.pathname.startsWith("/static/")
	) {
		return;
	}

	if (request.mode === "navigate") {
		event.respondWith(fetch(request).catch(() => caches.match(OFFLINE_URL)));
		return;
	}

	event.respondWith(
		caches.match(request).then((cached) => {
			if (cached) return cached;
			return fetch(request).then((response) => {
				const isAsset =
					/\.(png|jpg|jpeg|svg|gif|webp|ico|css|js|json|woff2?)$/i.test(
						url.pathname,
					);
				if (isAsset && response.ok && response.type === "basic") {
					const clone = response.clone();
					caches.open(CACHE_VERSION).then((cache) => cache.put(request, clone));
				}
				return response;
			});
		}),
	);
});

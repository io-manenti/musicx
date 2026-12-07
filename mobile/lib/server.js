// mobile/lib/server.js
// The Android app is a streaming client of the MusicX server: library, covers, progress,
// favorites and media all come from the server. Only downloads live on the device.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import { clearToken, getTokenSync, loadToken, saveToken } from "./token";

const IS_WEB = Platform.OS === "web";
export const DEFAULT_SERVER_URL = "https://musicx.artificialx.com.br";

const KEYS = {
	SERVER_URL: "musicx:serverUrl",
	LIBRARY: "musicx:server:library",
	STATS_CACHE: "musicx:stats:cache",
	STATS_QUEUE: "musicx:stats:pending",
};

let serverUrl = IS_WEB
	? process.env.NODE_ENV === "production"
		? ""
		: "http://localhost:8018"
	: DEFAULT_SERVER_URL;

export function normalizeServerUrl(input) {
	let url = String(input || "").trim();
	if (!url) return DEFAULT_SERVER_URL;
	if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
	return url.replace(/\/+$/, "");
}

export function getServerUrl() {
	return serverUrl;
}

export async function loadServerConfig() {
	await loadToken();
	if (IS_WEB) return { serverUrl, token: getTokenSync() };
	try {
		const saved = await AsyncStorage.getItem(KEYS.SERVER_URL);
		if (saved) serverUrl = saved;
	} catch {}
	return { serverUrl, token: getTokenSync() };
}

export function authHeaders() {
	const token = getTokenSync();
	return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function api(
	path,
	{ method = "GET", body, timeoutMs = 15000 } = {},
) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const res = await fetch(`${serverUrl}${path}`, {
			method,
			headers: {
				...(body ? { "Content-Type": "application/json" } : {}),
				...authHeaders(),
			},
			body: body ? JSON.stringify(body) : undefined,
			signal: controller.signal,
			...(IS_WEB ? { credentials: "include" } : {}),
		});
		if (res.status === 401) {
			const err = new Error("Unauthorized");
			err.status = 401;
			throw err;
		}
		if (!res.ok) {
			let msg = `HTTP ${res.status}`;
			try {
				const errBody = await res.json();
				if (errBody?.error) msg = errBody.error;
			} catch {}
			const err = new Error(msg);
			err.status = res.status;
			throw err;
		}
		const text = await res.text();
		return text ? JSON.parse(text) : null;
	} finally {
		clearTimeout(timer);
	}
}

export async function login(url, username, password) {
	const previousUrl = serverUrl;
	serverUrl = IS_WEB ? serverUrl : normalizeServerUrl(url);
	try {
		const data = await api("/api/login", {
			method: "POST",
			body: { username, password },
		});
		if (!data?.token) throw new Error("Login failed");
		await saveToken(data.token);
		if (!IS_WEB) await AsyncStorage.setItem(KEYS.SERVER_URL, serverUrl);
		return data.user;
	} catch (err) {
		serverUrl = previousUrl;
		throw err;
	}
}

export async function logout() {
	try {
		await api("/api/logout", { method: "POST", timeoutMs: 5000 });
	} catch {}
	await clearToken();
	try {
		await AsyncStorage.removeItem(KEYS.LIBRARY);
	} catch {}
}

export function isLoggedIn() {
	return IS_WEB || Boolean(getTokenSync());
}

// Server paths ("/api/cover/x.jpg", "/api/stream/id") -> absolute URLs
export function absoluteUrl(pathOrUrl) {
	if (!pathOrUrl) return pathOrUrl;
	if (/^(https?:|data:|file:|content:|blob:)/i.test(pathOrUrl))
		return pathOrUrl;
	return `${serverUrl}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;
}

export function streamUrl(track) {
	return absoluteUrl(track.streamUrl || `/api/stream/${track.id}`);
}

// Last library seen online, so the app opens instantly and downloads stay browsable offline
export async function loadCachedLibrary() {
	try {
		const raw = await AsyncStorage.getItem(KEYS.LIBRARY);
		return raw ? JSON.parse(raw) : null;
	} catch {
		return null;
	}
}

export async function fetchLibrary() {
	const data = await api("/api/library", { timeoutMs: 30000 });
	const tracks = Array.isArray(data?.tracks) ? data.tracks : [];
	try {
		await AsyncStorage.setItem(KEYS.LIBRARY, JSON.stringify(tracks));
	} catch {}
	return tracks;
}

export function saveProgressRemote(trackId, update) {
	return api(`/api/progress/${encodeURIComponent(trackId)}`, {
		method: "POST",
		body: update,
		timeoutMs: 8000,
	});
}

export function unlockVideoFolder(folder, pin) {
	return api(`/api/videos/folders/${encodeURIComponent(folder)}/unlock`, {
		method: "POST",
		body: { pin },
		timeoutMs: 15000,
	});
}

export function lockVideoFolder(folder) {
	return api(`/api/videos/folders/${encodeURIComponent(folder)}/lock`, {
		method: "POST",
		timeoutMs: 8000,
	});
}

async function queuePendingListenEvent(event) {
	try {
		const raw = await AsyncStorage.getItem(KEYS.STATS_QUEUE);
		const arr = raw ? JSON.parse(raw) : [];
		arr.push(event);
		await AsyncStorage.setItem(
			KEYS.STATS_QUEUE,
			JSON.stringify(arr.slice(-500)),
		);
	} catch {}
}

export async function flushPendingListenEvents() {
	if (!isLoggedIn()) return false;
	try {
		const raw = await AsyncStorage.getItem(KEYS.STATS_QUEUE);
		const pending = raw ? JSON.parse(raw) : [];
		if (!Array.isArray(pending) || pending.length === 0) return true;
		await api("/api/stats/listen", {
			method: "POST",
			body: { events: pending },
			timeoutMs: 12000,
		});
		await AsyncStorage.removeItem(KEYS.STATS_QUEUE);
		return true;
	} catch {
		return false;
	}
}

export async function recordListenEventRemote(event, online = true) {
	if (!event) return;
	const payload = { ...event, timestamp: event.timestamp || Date.now() };
	if (!online || !isLoggedIn()) {
		await queuePendingListenEvent(payload);
		return;
	}
	try {
		await api("/api/stats/listen", {
			method: "POST",
			body: payload,
			timeoutMs: 8000,
		});
	} catch {
		await queuePendingListenEvent(payload);
	}
}

export async function loadCachedListeningStats(
	requestedYear = new Date().getFullYear(),
) {
	const currentYear = new Date().getFullYear();
	const targetYear = Number(requestedYear) || currentYear;
	const empty = {
		year: targetYear,
		currentYear,
		isCurrentYear: targetYear === currentYear,
		resetDate: `${currentYear + 1}-01-01`,
		recentYears: [currentYear],
		olderYears: [],
		availableYears: [currentYear],
		musicMinutes: 0,
		musicSeconds: 0,
		musicPlays: 0,
		audiobookMinutes: 0,
		audiobookSeconds: 0,
		audiobookPlays: 0,
		topArtists: [],
	};
	try {
		const raw = await AsyncStorage.getItem(`${KEYS.STATS_CACHE}:${targetYear}`);
		if (!raw) return empty;
		const parsed = JSON.parse(raw);
		if (!parsed || Number(parsed.year) !== targetYear) return empty;
		return {
			...empty,
			...parsed,
			currentYear,
			isCurrentYear: targetYear === currentYear,
		};
	} catch {
		return empty;
	}
}

export async function fetchListeningStats(requestedYear = null) {
	await flushPendingListenEvents();
	const currentYear = new Date().getFullYear();
	const targetYear = Number(requestedYear) || currentYear;
	const data = await api(`/api/stats?year=${encodeURIComponent(targetYear)}`, {
		timeoutMs: 15000,
	});
	if (data && typeof data === "object") {
		try {
			await AsyncStorage.setItem(
				`${KEYS.STATS_CACHE}:${data.year || targetYear}`,
				JSON.stringify(data),
			);
		} catch {}
		return data;
	}
	return loadCachedListeningStats(targetYear);
}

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

// ============================================================================
// PLAYLISTS API (SYNCED WITH SERVER + GRACEFUL LOCAL FALLBACK)
// ============================================================================
export async function fetchPlaylists() {
	const data = await api("/api/playlists", { timeoutMs: 12000 });
	return Array.isArray(data?.playlists) ? data.playlists : [];
}

export async function createPlaylistRemote(name, trackIds = []) {
	return api("/api/playlists", {
		method: "POST",
		body: { name, trackIds },
		timeoutMs: 12000,
	});
}

export async function updatePlaylistRemote(playlistId, payload) {
	return api(`/api/playlists/${encodeURIComponent(playlistId)}`, {
		method: "PUT",
		body: payload,
		timeoutMs: 12000,
	});
}

export async function addTracksToPlaylistRemote(playlistId, trackIds = []) {
	return api(`/api/playlists/${encodeURIComponent(playlistId)}/tracks`, {
		method: "POST",
		body: { trackIds },
		timeoutMs: 12000,
	});
}

export async function removeTrackFromPlaylistRemote(playlistId, trackId) {
	return api(
		`/api/playlists/${encodeURIComponent(playlistId)}/tracks/${encodeURIComponent(trackId)}`,
		{
			method: "DELETE",
			timeoutMs: 12000,
		},
	);
}

export async function deletePlaylistRemote(playlistId) {
	return api(`/api/playlists/${encodeURIComponent(playlistId)}`, {
		method: "DELETE",
		timeoutMs: 12000,
	});
}

// ============================================================================
// LYRICS API (SERVER FIRST + DIRECT LRCLIB / LYRICS.OVH INTERNET FALLBACK)
// ============================================================================
function cleanLyricsField(raw = "", isTitle = false) {
	let s = String(raw || "").trim();
	if (isTitle) {
		s = s
			.replace(/^\d{1,2}\s*[-_.]\s*\d{1,3}\s+/, "")
			.replace(/^\d{1,3}\s*[-_.)]?\s+/, "");
	}
	return s
		.replace(
			/\s*[([](official\s*(music\s*)?video|official\s*audio|lyric\s*video|lyrics|audio|remaster(ed)?(\s*\d{4})?|explicit|clean|deluxe(\s*edition)?|bonus\s*track|radio\s*edit|hd|hq|4k|mono|stereo)[^)\]]*[)\]]/gi,
			"",
		)
		.replace(/[_]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

export function parseLrcClient(lrcText = "") {
	const rawLines = String(lrcText || "").split(/\r?\n/);
	let offsetMs = 0;
	const parsed = [];
	const timeTagRe = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

	for (const rawLine of rawLines) {
		const offsetMatch = rawLine.match(/^\[offset:\s*([+-]?\d+)\s*\]$/i);
		if (offsetMatch) {
			offsetMs = Number.parseInt(offsetMatch[1], 10) || 0;
			continue;
		}
		if (/^\[(ar|ti|al|by|re|ve|length):/i.test(rawLine.trim())) continue;

		const times = [];
		let match = timeTagRe.exec(rawLine);
		while (match !== null) {
			const min = Number.parseInt(match[1], 10) || 0;
			const sec = Number.parseInt(match[2], 10) || 0;
			const fracStr = match[3] || "0";
			const frac =
				fracStr.length === 1
					? Number.parseInt(fracStr, 10) / 10
					: fracStr.length === 2
						? Number.parseInt(fracStr, 10) / 100
						: Number.parseInt(fracStr.slice(0, 3), 10) / 1000;
			times.push(Math.max(0, min * 60 + sec + frac + offsetMs / 1000));
			match = timeTagRe.exec(rawLine);
		}
		timeTagRe.lastIndex = 0;
		if (times.length === 0) continue;
		const text = rawLine.replace(timeTagRe, "").trim();
		for (const timeSec of times) {
			parsed.push({ timeSec: Math.round(timeSec * 1000) / 1000, text });
		}
	}

	parsed.sort((a, b) => a.timeSec - b.timeSec);
	const cleaned = [];
	for (const line of parsed) {
		if (
			!line.text &&
			cleaned.length > 0 &&
			cleaned[cleaned.length - 1].text === ""
		) {
			continue;
		}
		cleaned.push(line);
	}
	return cleaned;
}

async function fetchLyricsDirectFromInternet(track, durationSec = 0) {
	const title = cleanLyricsField(track?.title || "", true);
	const artistRaw = String(track?.artist || "").trim();
	const artist = /^(unknown|local artist|musicx|various artists)/i.test(
		artistRaw,
	)
		? ""
		: cleanLyricsField(artistRaw, false);
	const album = cleanLyricsField(track?.album || "", false);
	if (!title) {
		return {
			found: false,
			synced: false,
			instrumental: false,
			source: "none",
			lines: [],
			plainLines: [],
			cachedAt: Date.now(),
		};
	}

	const primaryArtist = artist
		.split(/\s*(?:&|,|feat\.|ft\.|featuring|x)\s*/i)[0]
		.trim();
	const strippedTitle = title.replace(/\s*\([^)]*\)\s*/g, " ").trim();

	let best = null;
	if (artist) {
		try {
			const qs = new URLSearchParams({
				track_name: title,
				artist_name: artist,
			});
			if (album) qs.set("album_name", album);
			if (Number.isFinite(durationSec) && durationSec > 10) {
				qs.set("duration", String(Math.round(durationSec)));
			}
			const res = await fetch(`https://lrclib.net/api/get?${qs.toString()}`);
			if (res.ok) {
				const data = await res.json();
				if (data?.syncedLyrics || data?.plainLyrics || data?.instrumental) {
					best = data;
				}
			}
		} catch {}
	}

	if (!best?.syncedLyrics) {
		const queries = [];
		if (artist) {
			queries.push(
				`https://lrclib.net/api/search?${new URLSearchParams({
					track_name: strippedTitle || title,
					artist_name: primaryArtist || artist,
				}).toString()}`,
			);
		}
		queries.push(
			`https://lrclib.net/api/search?${new URLSearchParams({
				q: `${primaryArtist || artist} ${strippedTitle || title}`.trim(),
			}).toString()}`,
		);
		for (const url of queries) {
			try {
				const res = await fetch(url);
				if (!res.ok) continue;
				const arr = await res.json();
				if (!Array.isArray(arr) || arr.length === 0) continue;
				const syncedPick = arr.find(
					(x) => typeof x?.syncedLyrics === "string" && x.syncedLyrics.trim(),
				);
				const plainPick = arr.find(
					(x) => typeof x?.plainLyrics === "string" && x.plainLyrics.trim(),
				);
				if (syncedPick) {
					best = syncedPick;
					break;
				}
				if (!best && plainPick) best = plainPick;
			} catch {}
		}
	}

	if (best) {
		const lines = best.syncedLyrics ? parseLrcClient(best.syncedLyrics) : [];
		const plainLines = best.plainLyrics
			? String(best.plainLyrics)
					.split(/\r?\n/)
					.map((l) => l.trim())
			: lines.map((l) => l.text);
		return {
			found: Boolean(
				lines.length > 0 ||
					plainLines.some((l) => l.length > 0) ||
					best.instrumental,
			),
			synced: lines.length > 0,
			instrumental: Boolean(
				best.instrumental &&
					lines.length === 0 &&
					!plainLines.some((l) => l.length > 0),
			),
			source: "lrclib-direct",
			trackName: best.trackName || title,
			artistName: best.artistName || artist,
			lines,
			plainLines,
			cachedAt: Date.now(),
		};
	}

	if (primaryArtist || artist) {
		try {
			const res = await fetch(
				`https://api.lyrics.ovh/v1/${encodeURIComponent(primaryArtist || artist)}/${encodeURIComponent(strippedTitle || title)}`,
			);
			if (res.ok) {
				const data = await res.json();
				const plainLines = String(data?.lyrics || "")
					.split(/\r?\n/)
					.map((l) => l.trim());
				if (plainLines.some((l) => l.length > 0)) {
					return {
						found: true,
						synced: false,
						instrumental: false,
						source: "lyrics.ovh-direct",
						trackName: title,
						artistName: artist,
						lines: [],
						plainLines,
						cachedAt: Date.now(),
					};
				}
			}
		} catch {}
	}

	return {
		found: false,
		synced: false,
		instrumental: false,
		source: "none",
		trackName: title,
		artistName: artist,
		lines: [],
		plainLines: [],
		cachedAt: Date.now(),
	};
}

export async function fetchLyricsDbRemote() {
	const data = await api("/api/lyrics-db", { timeoutMs: 15000 });
	return data?.lyrics && typeof data.lyrics === "object" ? data.lyrics : {};
}

export async function saveLyricsRemote(trackId, lyricsData) {
	if (!trackId || !lyricsData?.found) return null;
	return api(`/api/lyrics/${encodeURIComponent(trackId)}`, {
		method: "POST",
		body: lyricsData,
		timeoutMs: 12000,
	});
}

export async function fetchLyrics(
	track,
	{ durationSec = 0, refresh = false } = {},
) {
	if (!track) return null;
	if (isLoggedIn()) {
		try {
			const qs = new URLSearchParams();
			if (track.title) qs.set("title", track.title);
			if (track.artist) qs.set("artist", track.artist);
			if (track.album) qs.set("album", track.album);
			if (Number.isFinite(durationSec) && durationSec > 0) {
				qs.set("duration", String(Math.round(durationSec)));
			}
			if (refresh) qs.set("refresh", "1");
			const data = await api(
				`/api/lyrics/${encodeURIComponent(track.id)}?${qs.toString()}`,
				{ timeoutMs: 18000 },
			);
			if (data && typeof data === "object") {
				return { ...data, savedOnServer: Boolean(data.found) };
			}
		} catch {
			// Fall through to direct internet lyrics lookup (e.g. if server hasn't been redeployed yet)
		}
	}
	const direct = await fetchLyricsDirectFromInternet(track, durationSec);
	if (direct?.found && isLoggedIn()) {
		try {
			await saveLyricsRemote(track.id, direct);
			return { ...direct, savedOnServer: true };
		} catch {
			return { ...direct, savedOnServer: false };
		}
	}
	return direct;
}

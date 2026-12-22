// mobile/lib/downloads.js
// Concurrent, background-safe offline download manager for albums, songs, audiobooks, and videos.
// - Supports downloading multiple albums and individual files simultaneously (round-robin across batches).
// - Runs an Android Foreground Service (dataSync + WakeLock + WifiLock) while downloads are active
//   so transfers continue uninterrupted in the background and with the screen off.
// - Tracks per-song evolution (queued, downloading %, bytesWritten/totalBytes, error, done).
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Directory, File, Paths } from "expo-file-system";
import {
	startOrUpdateDownloadService,
	stopDownloadService,
} from "../modules/musicx-background";
import { IS_ANDROID, IS_NATIVE } from "./platform";
import { absoluteUrl, authHeaders, streamUrl } from "./server";

const INDEX_KEY = "musicx:downloads:v1";
const MAX_CONCURRENT_DOWNLOADS = 4;
const MAX_RETRIES = 2;
const UI_PROGRESS_THROTTLE_MS = 200;
const NOTIFICATION_THROTTLE_MS = 500;

let index = {}; // trackId -> { fileUri, coverUri, sizeBytes, downloadedAt, track }
const active = {}; // trackId -> { status: "queued" | "downloading" | "error", progress, bytesWritten, totalBytes, title, artist, album, error }
const queuedByBatch = new Map(); // batchKey -> Track[]
const batchOrder = []; // string[] for round-robin across albums / file batches
const inFlight = new Map(); // trackId -> { cancel: () => void, track }
const failedTracks = new Map(); // trackId -> Track
const coverInFlight = new Map(); // coverFilename -> Promise<string | null>
const listeners = new Set();

let roundRobinCursor = 0;
let sessionCompleted = 0;
let sessionTotal = 0;
let lastNotificationUpdate = 0;
let serviceActive = false;
let persistChain = Promise.resolve();

function emit() {
	const snapshot = { index: { ...index }, active: { ...active } };
	for (const fn of listeners) fn(snapshot);
}

export function subscribeDownloads(fn) {
	listeners.add(fn);
	fn({ index: { ...index }, active: { ...active } });
	return () => listeners.delete(fn);
}

function downloadsDir() {
	const dir = new Directory(Paths.document, "downloads");
	if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
	return dir;
}

function coversDir() {
	const dir = new Directory(Paths.document, "downloads", "covers");
	if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
	return dir;
}

function persist() {
	const payload = JSON.stringify(index);
	persistChain = persistChain
		.then(() => AsyncStorage.setItem(INDEX_KEY, payload))
		.catch(() => {});
	return persistChain;
}

export async function loadDownloads() {
	if (!IS_NATIVE) return {};
	try {
		const raw = await AsyncStorage.getItem(INDEX_KEY);
		const parsed = raw ? JSON.parse(raw) : {};
		// Drop entries whose file was removed (e.g. app storage cleared)
		index = {};
		for (const [id, entry] of Object.entries(parsed)) {
			try {
				if (entry?.fileUri && new File(entry.fileUri).exists) index[id] = entry;
			} catch {}
		}
	} catch {
		index = {};
	}
	emit();
	return index;
}

export function getDownload(trackId) {
	return index[trackId] || null;
}

export function isDownloaded(trackId) {
	return Boolean(index[trackId]);
}

function safeName(str) {
	return String(str || "file")
		.replace(/[^a-zA-Z0-9._-]+/g, "_")
		.slice(0, 80);
}

export function formatBytesShort(bytes) {
	const val = Number(bytes) || 0;
	if (val <= 0) return "0 MB";
	if (val < 1024 * 1024) return `${Math.max(1, Math.round(val / 1024))} KB`;
	const mb = val / (1024 * 1024);
	if (mb < 100) return `${mb.toFixed(1)} MB`;
	return `${Math.round(mb)} MB`;
}

async function downloadCover(track) {
	const remote = track.coverUri;
	if (!remote || remote.startsWith("data:")) return remote || null;
	const name = `${safeName(track.albumKey || track.album || track.id)}${remote.match(/\.(png|webp|jpe?g)$/i)?.[0] || ".jpg"}`;
	const dest = new File(coversDir(), name);
	if (dest.exists) return dest.uri;

	if (coverInFlight.has(name)) {
		return coverInFlight.get(name);
	}

	const job = (async () => {
		try {
			const file = await File.downloadFileAsync(absoluteUrl(remote), dest, {
				idempotent: true,
			});
			return file.uri;
		} catch {
			return absoluteUrl(remote);
		} finally {
			coverInFlight.delete(name);
		}
	})();

	coverInFlight.set(name, job);
	return job;
}

function countPending() {
	let downloadingCount = 0;
	let queuedCount = 0;
	let progressSum = 0;
	let singleTitle = "";

	for (const entry of Object.values(active)) {
		if (entry.status === "downloading") {
			downloadingCount++;
			progressSum += entry.progress || 0;
			if (!singleTitle && entry.title) singleTitle = entry.title;
		} else if (entry.status === "queued") {
			queuedCount++;
		}
	}
	return { downloadingCount, queuedCount, progressSum, singleTitle };
}

function syncDownloadService(force = false) {
	if (!IS_ANDROID) return;
	const { downloadingCount, queuedCount, progressSum, singleTitle } =
		countPending();
	const remaining = downloadingCount + queuedCount;

	if (remaining === 0) {
		if (serviceActive) {
			serviceActive = false;
			sessionCompleted = 0;
			sessionTotal = 0;
			stopDownloadService();
		}
		return;
	}

	const now = Date.now();
	if (
		!force &&
		serviceActive &&
		now - lastNotificationUpdate < NOTIFICATION_THROTTLE_MS
	) {
		return;
	}
	lastNotificationUpdate = now;

	const total = Math.max(sessionTotal, sessionCompleted + remaining);
	const overallRatio =
		total > 0 ? Math.min(1, (sessionCompleted + progressSum) / total) : 0;
	const overallPct = Math.round(overallRatio * 100);

	const title =
		remaining === 1 && singleTitle
			? `Downloading ${singleTitle}`
			: `Downloading ${downloadingCount || 1} ${downloadingCount === 1 ? "file" : "files"} (${remaining} left)`;
	const text =
		total > 1
			? `${overallPct}% · ${sessionCompleted} of ${total} completed`
			: `${overallPct}%`;

	startOrUpdateDownloadService({
		title,
		text,
		progress: overallPct,
		max: 100,
		indeterminate: overallPct === 0 && downloadingCount === 0,
	});
	serviceActive = true;
}

function dequeueNextTrack() {
	while (batchOrder.length > 0) {
		if (roundRobinCursor >= batchOrder.length) roundRobinCursor = 0;
		const batchKey = batchOrder[roundRobinCursor];
		const items = queuedByBatch.get(batchKey);
		if (!items || items.length === 0) {
			queuedByBatch.delete(batchKey);
			batchOrder.splice(roundRobinCursor, 1);
			continue;
		}
		const track = items.shift();
		if (items.length === 0) {
			queuedByBatch.delete(batchKey);
			batchOrder.splice(roundRobinCursor, 1);
		} else {
			roundRobinCursor = (roundRobinCursor + 1) % batchOrder.length;
		}
		if (track && active[track.id]?.status === "queued") {
			return track;
		}
	}
	return null;
}

function pumpQueue() {
	while (inFlight.size < MAX_CONCURRENT_DOWNLOADS) {
		const nextTrack = dequeueNextTrack();
		if (!nextTrack) break;
		runTrackDownload(nextTrack);
	}
	syncDownloadService(false);
}

async function downloadFileOnce(track, dest, onProgress, registerCancel) {
	const url = streamUrl(track);
	const headers = authHeaders();

	if (typeof File.createDownloadTask === "function") {
		const task = File.createDownloadTask(url, dest, {
			headers,
			onProgress,
		});
		registerCancel(() => {
			try {
				task.cancel();
			} catch {}
		});
		try {
			const file = await task.downloadAsync();
			if (!file) throw new Error("Download paused unexpectedly");
			return file;
		} finally {
			try {
				task.release();
			} catch {}
		}
	}

	const abort = new AbortController();
	registerCancel(() => abort.abort());
	return File.downloadFileAsync(url, dest, {
		headers,
		idempotent: true,
		signal: abort.signal,
		onProgress,
	});
}

async function runTrackDownload(track) {
	const trackId = track.id;
	let cancelled = false;
	let cancelCurrent = () => {};

	const handle = {
		track,
		cancel: () => {
			cancelled = true;
			cancelCurrent();
		},
	};
	inFlight.set(trackId, handle);

	active[trackId] = {
		status: "downloading",
		progress: 0,
		bytesWritten: 0,
		totalBytes: track.sizeBytes || 0,
		title: track.title || "",
		artist: track.artist || "",
		album: track.album || "",
		error: null,
	};
	failedTracks.delete(trackId);
	emit();
	syncDownloadService(true);

	const dest = new File(
		downloadsDir(),
		`${safeName(trackId)}${track.ext || ".bin"}`,
	);

	try {
		let downloadedFile = null;
		let lastError = null;

		for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
			if (cancelled || !active[trackId]) {
				cancelled = true;
				break;
			}
			try {
				if (dest.exists) dest.delete();
			} catch {}

			let lastEmit = 0;
			try {
				downloadedFile = await downloadFileOnce(
					track,
					dest,
					({ bytesWritten, totalBytes }) => {
						if (cancelled || !active[trackId]) return;
						const total = totalBytes > 0 ? totalBytes : track.sizeBytes || 0;
						const progress = total > 0 ? Math.min(1, bytesWritten / total) : 0;
						const now = Date.now();
						if (now - lastEmit >= UI_PROGRESS_THROTTLE_MS || progress >= 1) {
							lastEmit = now;
							active[trackId] = {
								...active[trackId],
								status: "downloading",
								progress,
								bytesWritten,
								totalBytes: total,
							};
							emit();
							syncDownloadService(false);
						}
					},
					(fn) => {
						cancelCurrent = fn;
					},
				);
				lastError = null;
				break;
			} catch (err) {
				lastError = err;
				if (cancelled || !active[trackId] || err?.name === "AbortError") {
					cancelled = true;
					break;
				}
				if (attempt < MAX_RETRIES) {
					await new Promise((resolve) =>
						setTimeout(resolve, 1500 * (attempt + 1)),
					);
				}
			}
		}

		if (cancelled || !active[trackId]) {
			try {
				if (dest.exists) dest.delete();
			} catch {}
			delete active[trackId];
		} else if (downloadedFile) {
			const coverUri = await downloadCover(track);
			index[trackId] = {
				fileUri: downloadedFile.uri,
				coverUri,
				sizeBytes: downloadedFile.size || track.sizeBytes || 0,
				downloadedAt: Date.now(),
				track: { ...track, coverUri },
			};
			delete active[trackId];
			failedTracks.delete(trackId);
			sessionCompleted++;
			await persist();
		} else {
			throw lastError || new Error("Download failed");
		}
	} catch (err) {
		try {
			if (dest.exists) dest.delete();
		} catch {}
		if (!cancelled && active[trackId]) {
			failedTracks.set(trackId, track);
			active[trackId] = {
				...active[trackId],
				status: "error",
				progress: 0,
				error: err?.message || "Download failed",
			};
		}
	} finally {
		inFlight.delete(trackId);
		emit();
		pumpQueue();
		syncDownloadService(true);
	}
}

export function enqueueDownloads(tracks, batchKey = null) {
	if (!IS_NATIVE || !Array.isArray(tracks) || tracks.length === 0) return 0;
	let added = 0;

	for (const track of tracks) {
		if (!track?.id || index[track.id]) continue;
		const existing = active[track.id];
		if (existing && existing.status !== "error") continue;

		const key =
			batchKey ||
			(track.mediaType === "music" && track.album
				? `album::${String(track.album).toLowerCase()}`
				: `file::${track.id}`);

		if (!queuedByBatch.has(key)) {
			queuedByBatch.set(key, []);
			batchOrder.push(key);
		}
		queuedByBatch.get(key).push(track);

		active[track.id] = {
			status: "queued",
			progress: 0,
			bytesWritten: 0,
			totalBytes: track.sizeBytes || 0,
			title: track.title || "",
			artist: track.artist || "",
			album: track.album || "",
			error: null,
		};
		failedTracks.delete(track.id);
		added++;
	}

	if (added > 0) {
		sessionTotal += added;
		emit();
		// Start foreground service immediately while user is in foreground
		syncDownloadService(true);
		pumpQueue();
	}
	return added;
}

export function cancelDownload(trackId) {
	delete active[trackId];
	failedTracks.delete(trackId);
	const running = inFlight.get(trackId);
	if (running) {
		running.cancel();
	}
	emit();
	syncDownloadService(true);
}

export function cancelDownloads(trackIds = []) {
	for (const id of trackIds) {
		delete active[id];
		failedTracks.delete(id);
		const running = inFlight.get(id);
		if (running) running.cancel();
	}
	emit();
	syncDownloadService(true);
}

export function cancelAllDownloads() {
	queuedByBatch.clear();
	batchOrder.length = 0;
	roundRobinCursor = 0;
	for (const id of Object.keys(active)) {
		delete active[id];
	}
	failedTracks.clear();
	for (const handle of inFlight.values()) {
		handle.cancel();
	}
	emit();
	syncDownloadService(true);
}

export function retryFailedDownloads() {
	const toRetry = [...failedTracks.values()];
	if (toRetry.length === 0) return 0;
	return enqueueDownloads(toRetry);
}

export async function removeDownload(trackId) {
	cancelDownload(trackId);
	const entry = index[trackId];
	if (!entry) return;
	try {
		const f = new File(entry.fileUri);
		if (f.exists) f.delete();
	} catch {}
	delete index[trackId];
	await persist();
	emit();
}

export async function removeAllDownloads() {
	cancelAllDownloads();
	try {
		const dir = new Directory(Paths.document, "downloads");
		if (dir.exists) dir.delete();
	} catch {}
	index = {};
	await persist();
	emit();
}

export function downloadedBytes() {
	return Object.values(index).reduce((sum, e) => sum + (e.sizeBytes || 0), 0);
}

// Per-track download state for individual song/audiobook/video rows
export function trackDownloadState(trackId, state) {
	if (!trackId) {
		return {
			status: "none",
			progress: 0,
			bytesWritten: 0,
			totalBytes: 0,
			error: null,
		};
	}
	if (state.index[trackId]) {
		const size = state.index[trackId].sizeBytes || 0;
		return {
			status: "done",
			progress: 1,
			bytesWritten: size,
			totalBytes: size,
			error: null,
		};
	}
	const act = state.active[trackId];
	if (act) {
		return {
			status: act.status,
			progress: act.progress || 0,
			bytesWritten: act.bytesWritten || 0,
			totalBytes: act.totalBytes || 0,
			error: act.error || null,
		};
	}
	return {
		status: "none",
		progress: 0,
		bytesWritten: 0,
		totalBytes: 0,
		error: null,
	};
}

// Collective state for a group (album / single item): "none" | "partial" | "downloading" | "done" | "error"
export function groupDownloadState(tracks, state) {
	if (!tracks?.length) {
		return {
			status: "none",
			progress: 0,
			doneCount: 0,
			totalCount: 0,
			downloadingCount: 0,
			queuedCount: 0,
			errorCount: 0,
		};
	}
	let doneCount = 0;
	let downloadingCount = 0;
	let queuedCount = 0;
	let errorCount = 0;
	let progressSum = 0;

	for (const tr of tracks) {
		if (state.index[tr.id]) {
			doneCount++;
			progressSum += 1;
		} else if (state.active[tr.id]) {
			const st = state.active[tr.id];
			if (st.status === "downloading") {
				downloadingCount++;
				progressSum += st.progress || 0;
			} else if (st.status === "queued") {
				queuedCount++;
			} else if (st.status === "error") {
				errorCount++;
			}
		}
	}
	const totalCount = tracks.length;
	const progress = progressSum / totalCount;
	const inFlightCount = downloadingCount + queuedCount;
	let status = "none";
	if (doneCount === totalCount) status = "done";
	else if (inFlightCount > 0) status = "downloading";
	else if (doneCount > 0) status = "partial";
	else if (errorCount > 0) status = "error";

	return {
		status,
		progress,
		doneCount,
		totalCount,
		downloadingCount,
		queuedCount,
		errorCount,
	};
}

// Overall active download summary for banners / Options card
export function getDownloadSummary(state) {
	let downloadingCount = 0;
	let queuedCount = 0;
	let errorCount = 0;
	let progressSum = 0;

	for (const entry of Object.values(state.active || {})) {
		if (entry.status === "downloading") {
			downloadingCount++;
			progressSum += entry.progress || 0;
		} else if (entry.status === "queued") {
			queuedCount++;
		} else if (entry.status === "error") {
			errorCount++;
		}
	}

	const pendingCount = downloadingCount + queuedCount;
	const overallProgress = pendingCount > 0 ? progressSum / pendingCount : 0;

	return {
		downloadingCount,
		queuedCount,
		pendingCount,
		errorCount,
		overallProgress,
	};
}

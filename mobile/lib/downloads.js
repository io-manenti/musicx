// mobile/lib/downloads.js
// Offline downloads of server media (albums, audiobooks, videos) into app storage.
// Each finished download keeps a snapshot of its track (and a local cover) so it plays and
// shows correctly with no network at all. Downloads run one at a time, in order.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Directory, File, Paths } from "expo-file-system";
import { IS_NATIVE } from "./platform";
import { absoluteUrl, authHeaders, streamUrl } from "./server";

const INDEX_KEY = "musicx:downloads:v1";

let index = {}; // trackId -> { fileUri, coverUri, sizeBytes, downloadedAt, track }
const active = {}; // trackId -> { status: "queued" | "downloading" | "error", progress }
const queue = [];
const listeners = new Set();
let running = false;
let currentAbort = null;
let currentId = null;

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

async function persist() {
	try {
		await AsyncStorage.setItem(INDEX_KEY, JSON.stringify(index));
	} catch {}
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

async function downloadCover(track) {
	const remote = track.coverUri;
	if (!remote || remote.startsWith("data:")) return remote || null;
	const name = `${safeName(track.albumKey || track.id)}${remote.match(/\.(png|webp|jpe?g)$/i)?.[0] || ".jpg"}`;
	const dest = new File(coversDir(), name);
	if (dest.exists) return dest.uri;
	try {
		const file = await File.downloadFileAsync(absoluteUrl(remote), dest, {
			idempotent: true,
		});
		return file.uri;
	} catch {
		return absoluteUrl(remote);
	}
}

async function runQueue() {
	if (running) return;
	running = true;
	while (queue.length > 0) {
		const track = queue.shift();
		if (!active[track.id]) continue; // cancelled while queued
		currentId = track.id;
		currentAbort = new AbortController();
		active[track.id] = { status: "downloading", progress: 0 };
		emit();

		const dest = new File(
			downloadsDir(),
			`${safeName(track.id)}${track.ext || ".bin"}`,
		);
		try {
			if (dest.exists) dest.delete();
			let lastEmit = 0;
			const file = await File.downloadFileAsync(streamUrl(track), dest, {
				headers: authHeaders(),
				idempotent: true,
				signal: currentAbort.signal,
				onProgress: ({ bytesWritten, totalBytes }) => {
					const total = totalBytes > 0 ? totalBytes : track.sizeBytes || 0;
					const progress = total > 0 ? Math.min(1, bytesWritten / total) : 0;
					const now = Date.now();
					if (now - lastEmit > 400) {
						lastEmit = now;
						active[track.id] = { status: "downloading", progress };
						emit();
					}
				},
			});
			const coverUri = await downloadCover(track);
			index[track.id] = {
				fileUri: file.uri,
				coverUri,
				sizeBytes: file.size || track.sizeBytes || 0,
				downloadedAt: Date.now(),
				track: { ...track, coverUri },
			};
			delete active[track.id];
			await persist();
		} catch {
			try {
				if (dest.exists) dest.delete();
			} catch {}
			if (active[track.id]) {
				active[track.id] = { status: "error", progress: 0 };
			}
		}
		currentAbort = null;
		currentId = null;
		emit();
	}
	running = false;
}

export function enqueueDownloads(tracks) {
	if (!IS_NATIVE) return;
	for (const track of tracks) {
		if (!track?.id || index[track.id]) continue;
		if (active[track.id] && active[track.id].status !== "error") continue;
		active[track.id] = { status: "queued", progress: 0 };
		queue.push(track);
	}
	emit();
	runQueue();
}

export function cancelDownload(trackId) {
	delete active[trackId];
	if (currentId === trackId) currentAbort?.abort();
	emit();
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
	for (const id of Object.keys(active)) cancelDownload(id);
	queue.length = 0;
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

// Collective state for a group (album / single item): "none" | "partial" | "downloading" | "done"
export function groupDownloadState(tracks, state) {
	if (!tracks?.length) return { status: "none", progress: 0 };
	let done = 0;
	let inFlight = 0;
	let progressSum = 0;
	for (const tr of tracks) {
		if (state.index[tr.id]) {
			done++;
			progressSum += 1;
		} else if (state.active[tr.id] && state.active[tr.id].status !== "error") {
			inFlight++;
			progressSum += state.active[tr.id].progress || 0;
		}
	}
	const progress = progressSum / tracks.length;
	if (done === tracks.length) return { status: "done", progress: 1 };
	if (inFlight > 0) return { status: "downloading", progress };
	if (done > 0) return { status: "partial", progress };
	const failed = tracks.some((tr) => state.active[tr.id]?.status === "error");
	return { status: failed ? "error" : "none", progress: 0 };
}

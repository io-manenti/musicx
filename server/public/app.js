// ============================================================================
// MusicX Web App — Minimalist Material Design 3 (M3) + Google Sans
// 5-Item Floating Raised Dock (Musics, Albums, Audiobooks, Videos, Options) +
// Collapsible Album Tracklists + Books ONLY on Audiobooks Screen +
// Standard 0ms Gapless Playback + Authentic Album Track Order +
// Raw Streaming Upload for M4B Audiobooks, Songs, Videos & Folders
// ============================================================================

const state = {
	user: "iomanenti",
	activeTab: "musics", // "musics" | "albums" | "audiobooks" | "videos" | "options"
	expandedAlbumKeys: new Set(),
	searchQuery: "",
	tracks: [],
	localTracks: [],
	videoFolders: [{ name: "generali", pinProtected: true }],
	openVideoFolder: null,
	openVideoFolderTracks: [],
	uploadVideoSubfolder: "",
	playQueue: [], // Active playback queue (follows exact album song order when playing an album!)
	uploadStatusText: "",
	uploadTargetFolder: "Music",
	nanoDbStats: {
		totalTracks: 0,
		totalAlbums: 0,
		processedAlbums: 0,
		metadataCovers: 0,
		internetCovers: 0,
		pendingCount: 0,
	},
	settings: {
		scanMode: "all",
		directories: [],
		gaplessPlayback: true, // Standard & enabled from moment zero (0ms transition)
		eqPreset: "purple_studio",
		eqBands: [3, 2, 0, 2, 4],
		preamp: 1.5,
	},
	currentTrack: null,
	isPlaying: false,
	playbackRate: 1.0,
	playlists: [],
	musicsSubTab: "songs", // "songs" | "playlists"
	openPlaylistId: null,
	lyricsMode: false,
	lyricsCache: {},
	lyricsActiveIndex: -1,
	lyricsUserScrolling: false,
};

const EQ_PRESETS = {
	purple_studio: {
		name: "Purple Studio",
		preamp: 1.5,
		bands: [3.5, 2.0, 0.5, 2.5, 4.0],
	},
	lossless_flat: {
		name: "Lossless Flat",
		preamp: 0,
		bands: [0, 0, 0, 0, 0],
	},
	emerald_bass: {
		name: "Emerald Bass",
		preamp: 2.0,
		bands: [6.5, 4.5, 0.0, 1.5, 3.0],
	},
	m4b_audiobook: {
		name: "M4B Vocal",
		preamp: 2.0,
		bands: [-2.0, -1.0, 3.5, 4.5, 2.0],
	},
	cinema_4k: {
		name: "Cinema 4K",
		preamp: 2.5,
		bands: [5.0, 2.5, 1.0, 3.5, 5.0],
	},
};

const EQ_FREQS = [60, 230, 910, 3600, 14000];

const audioEl = document.getElementById("mainAudioPlayer");
const preloadAudioEl = document.getElementById("preloadAudioPlayer");
const videoEl = document.getElementById("mainVideoPlayer");
const videoStageSection = document.getElementById("videoStageSection");
const tabContentArea = document.getElementById("tabContentArea");
const viewTitle = document.getElementById("viewTitle");
const bgStatusChip = document.getElementById("bgStatusChip");

const PLAY_SVG_PATH = `<path d="M7 5.5L18.5 12L7 18.5V5.5Z" fill="currentColor"/>`;
const PAUSE_SVG_PATH = `<rect x="6.5" y="5" width="4" height="14" rx="1.5" fill="currentColor"/><rect x="13.5" y="5" width="4" height="14" rx="1.5" fill="currentColor"/>`;

// Standard A→Z order for album and audiobook lists (case/accent-insensitive, natural numbers)
const byTitleAZ = (a, b) =>
	String(a.title || "").localeCompare(String(b.title || ""), undefined, {
		sensitivity: "base",
		numeric: true,
	});

// Sort tracks in authentic album order (Disc -> Track Number -> Natural Filename/Title order)
function sortAlbumTracks(tracks = []) {
	return [...tracks].sort((a, b) => {
		const discA = Number(a.discNumber) || 1;
		const discB = Number(b.discNumber) || 1;
		if (discA !== discB) return discA - discB;

		const trkA = Number(a.trackNumber) || 0;
		const trkB = Number(b.trackNumber) || 0;
		if (trkA > 0 && trkB > 0 && trkA !== trkB) return trkA - trkB;
		if (trkA > 0 && trkB === 0) return -1;
		if (trkB > 0 && trkA === 0) return 1;

		const nameA = a.filename || a.title || "";
		const nameB = b.filename || b.title || "";
		return nameA.localeCompare(nameB, undefined, {
			numeric: true,
			sensitivity: "base",
		});
	});
}

function generateFallbackCoverSvg({
	title = "MusicX",
	artist = "Studio",
	album = "Album",
	mediaType = "music",
}) {
	const safeAlbum = (album || title).replace(/[<>&"']/g, "").slice(0, 20);
	const safeArtist = (artist || "MusicX").replace(/[<>&"']/g, "").slice(0, 24);
	const icon =
		mediaType === "audiobook"
			? `<path d="M150 135C150 128 156 122 163 122H195V215H163C156 215 150 209 150 202V135ZM250 135C250 128 244 122 237 122H205V215H237C244 215 250 209 250 202V135Z" stroke="#00E676" stroke-width="6" fill="none"/>`
			: mediaType === "video"
				? `<rect x="128" y="128" width="144" height="104" rx="22" stroke="#00E676" stroke-width="6" fill="none"/><path d="M184 156L226 180L184 204V156Z" fill="#00E676"/>`
				: `<circle cx="200" cy="172" r="56" stroke="#00E676" stroke-width="5" fill="none"/><circle cx="200" cy="172" r="14" fill="#00E676"/>`;
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400">
  <defs>
    <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#7B1FA2"/>
      <stop offset="100%" stop-color="#250D38"/>
    </linearGradient>
  </defs>
  <rect width="400" height="400" rx="32" fill="url(#g)"/>
  ${icon}
  <text x="36" y="330" fill="#FFFFFF" font-family="Google Sans, sans-serif" font-size="22" font-weight="600">${safeAlbum}</text>
  <text x="36" y="358" fill="#D9A8FF" font-family="Google Sans, sans-serif" font-size="14" font-weight="500">${safeArtist}</text>
</svg>`;
	return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

// Web Audio API DSP
let audioCtx = null;
let preampNode = null;
let eqFilterNodes = [];
const connectedElements = new WeakSet();

function initAudioEngine() {
	if (audioCtx) {
		if (audioCtx.state === "suspended") audioCtx.resume();
		return;
	}
	const AudioContextClass = window.AudioContext || window.webkitAudioContext;
	if (!AudioContextClass) return;

	audioCtx = new AudioContextClass({ latencyHint: "playback" });
	preampNode = audioCtx.createGain();

	eqFilterNodes = EQ_FREQS.map((freq, idx) => {
		const filter = audioCtx.createBiquadFilter();
		filter.type =
			idx === 0
				? "lowshelf"
				: idx === EQ_FREQS.length - 1
					? "highshelf"
					: "peaking";
		filter.frequency.value = freq;
		filter.Q.value = 1.1;
		filter.gain.value = state.settings.eqBands[idx] || 0;
		return filter;
	});

	let prev = preampNode;
	for (const node of eqFilterNodes) {
		prev.connect(node);
		prev = node;
	}
	prev.connect(audioCtx.destination);
	applyDspGains();

	// Connect only <audio> to the 5-band DSP so <video> keeps native hardware A/V sync
	if (!connectedElements.has(audioEl)) {
		try {
			const src = audioCtx.createMediaElementSource(audioEl);
			src.connect(preampNode);
			connectedElements.add(audioEl);
		} catch {}
	}
}

function applyDspGains() {
	if (!audioCtx || !preampNode) return;
	const db = Number(state.settings.preamp) || 0;
	preampNode.gain.value = 10 ** (db / 20);
	eqFilterNodes.forEach((node, idx) => {
		node.gain.value = Number(state.settings.eqBands[idx]) || 0;
	});
}

function activeMediaElement() {
	return state.currentTrack?.mediaType === "video" ? videoEl : audioEl;
}

function formatTime(sec) {
	if (!Number.isFinite(sec) || sec < 0) return "0:00";
	const total = Math.floor(sec);
	const hrs = Math.floor(total / 3600);
	const mins = Math.floor((total % 3600) / 60);
	const secs = total % 60;
	if (hrs > 0) {
		return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
	}
	return `${mins}:${String(secs).padStart(2, "0")}`;
}

function allCombinedTracks() {
	const combined = [...state.localTracks, ...state.tracks];
	const q = state.searchQuery.trim().toLowerCase();
	if (!q) return combined;
	return combined.filter(
		(t) =>
			t.title.toLowerCase().includes(q) ||
			t.artist.toLowerCase().includes(q) ||
			t.album.toLowerCase().includes(q),
	);
}

function isMusicOnlyTrack(t) {
	return (
		t &&
		t.mediaType === "music" &&
		t.ext !== ".m4b" &&
		t.ext !== ".aa" &&
		t.ext !== ".aax"
	);
}

// Group ONLY Music tracks into Albums (Books are kept ONLY on the Audiobooks screen!)
function buildMusicAlbumsFeed(tracks) {
	const map = new Map();
	for (const t of tracks) {
		if (!isMusicOnlyTrack(t)) continue;
		const key = `music::${String(t.album || t.title || "")
			.normalize("NFC")
			.trim()
			.toLowerCase()}`;
		if (!map.has(key)) {
			map.set(key, {
				key,
				title: t.album || t.title,
				artist: t.artist,
				mediaType: "music",
				coverUri:
					t.coverUri ||
					generateFallbackCoverSvg({
						title: t.title,
						artist: t.artist,
						album: t.album,
						mediaType: "music",
					}),
				coverSource: t.coverSource || "cached",
				tracks: [],
			});
		}
		const group = map.get(key);
		group.tracks.push(t);
		if (
			(t.coverSource === "metadata" || t.coverSource === "internet") &&
			t.coverUri
		) {
			group.coverUri = t.coverUri;
			group.coverSource = t.coverSource;
		}
	}

	const albums = [...map.values()];
	for (const alb of albums) {
		alb.tracks = sortAlbumTracks(alb.tracks);
	}
	return albums.sort(byTitleAZ);
}

async function api(path, options = {}) {
	const token = localStorage.getItem("musicx_token");
	const headers = { ...(options.headers || {}) };
	if (options.body) headers["Content-Type"] = "application/json";
	if (token) headers.Authorization = `Bearer ${token}`;

	const res = await fetch(path, {
		method: options.method || "GET",
		headers,
		body: options.body ? JSON.stringify(options.body) : undefined,
		credentials: "include",
	});
	if (res.status === 401) {
		window.location.href = "/login.html";
		throw new Error("Unauthorized");
	}
	return res.json();
}

async function loadInitialData() {
	try {
		const auth = await api("/api/auth/status");
		if (auth?.user) state.user = auth.user;

		const lib = await api("/api/library");
		if (lib?.tracks) state.tracks = lib.tracks;
		if (Array.isArray(lib?.videoFolders) && lib.videoFolders.length > 0) {
			state.videoFolders = lib.videoFolders;
		}
		if (lib?.settings) {
			state.settings = {
				...state.settings,
				...lib.settings,
				gaplessPlayback: lib.settings.gaplessPlayback ?? true,
			};
		}
		if (lib?.nanoDbStats) state.nanoDbStats = lib.nanoDbStats;

		try {
			const plData = await api("/api/playlists");
			if (Array.isArray(plData?.playlists)) state.playlists = plData.playlists;
		} catch {}

		// Hydrate local lyrics DB from localStorage & sync with server DB
		try {
			const rawLocal = localStorage.getItem("musicx:lyrics_db");
			if (rawLocal) {
				const parsed = JSON.parse(rawLocal);
				if (parsed && typeof parsed === "object") {
					Object.assign(state.lyricsCache, parsed);
				}
			}
		} catch {}
		try {
			const serverLyr = await api("/api/lyrics-db");
			if (serverLyr?.lyrics && typeof serverLyr.lyrics === "object") {
				for (const [k, v] of Object.entries(serverLyr.lyrics)) {
					if (v?.found) state.lyricsCache[k] = v;
				}
				try {
					localStorage.setItem(
						"musicx:lyrics_db",
						JSON.stringify(state.lyricsCache),
					);
				} catch {}
			}
		} catch {}

		renderActiveTab();
		const initialMusics = state.tracks.filter(isMusicOnlyTrack);
		if (initialMusics.length > 0 && !state.currentTrack) {
			selectTrack(initialMusics[0], false, initialMusics);
		} else if (state.tracks.length > 0 && !state.currentTrack) {
			selectTrack(state.tracks[0], false, state.tracks);
		}

		if (lib?.nanoDbStats?.pendingCount > 0) {
			bgStatusChip.classList.remove("hidden");
			setTimeout(async () => {
				try {
					const refreshed = await api("/api/library");
					if (refreshed?.tracks) state.tracks = refreshed.tracks;
					if (refreshed?.nanoDbStats) state.nanoDbStats = refreshed.nanoDbStats;
					bgStatusChip.classList.add("hidden");
					renderActiveTab();
					updatePlayerUI();
				} catch {}
			}, 2500);
		}
	} catch {}
}

// ============================================================================
// PLAYBACK ENGINE WITH 0ms GAPLESS PRELOAD & ALBUM QUEUE ORDER
// ============================================================================
let gaplessTriggeredForTrackId = null;

function getActiveQueue() {
	if (Array.isArray(state.playQueue) && state.playQueue.length > 0) {
		return state.playQueue;
	}
	return allCombinedTracks().filter(isMusicOnlyTrack);
}

function getNextTrackInQueue(direction = 1) {
	const queue = getActiveQueue();
	if (queue.length === 0) return null;
	const idx = queue.findIndex((t) => t.id === state.currentTrack?.id);
	if (idx === -1) return queue[0];
	const nextIdx = (idx + direction + queue.length) % queue.length;
	return queue[nextIdx];
}

// Pre-buffer the next track in the queue so gapless transition happens in 0ms
function preloadNextTrackInQueue() {
	if (!state.settings.gaplessPlayback || !preloadAudioEl) return;
	const nextTrack = getNextTrackInQueue(1);
	if (
		nextTrack &&
		nextTrack.id !== state.currentTrack?.id &&
		nextTrack.mediaType !== "video"
	) {
		if (preloadAudioEl.dataset.preloadedId !== nextTrack.id) {
			preloadAudioEl.dataset.preloadedId = nextTrack.id;
			preloadAudioEl.src = nextTrack.streamUrl;
			preloadAudioEl.load();
		}
	}
}

// ============================================================================
// ANNUAL LISTENING STATS TRACKER (SYNCED WITH NANODB, RESETS JAN 1)
// ============================================================================
const listenTracker = {
	track: null,
	startedAtMs: null,
	accumulatedMs: 0,
	lastPlayHitTrackId: null,
	lastPlayHitAtMs: 0,
};

function isTrackableMedia(track) {
	return (
		Boolean(track) &&
		(track.mediaType === "music" || track.mediaType === "audiobook")
	);
}

function sendListenEventPayload(payload, { keepalive = false } = {}) {
	const token = localStorage.getItem("musicx_token");
	const headers = { "Content-Type": "application/json" };
	if (token) headers.Authorization = `Bearer ${token}`;
	return fetch("/api/stats/listen", {
		method: "POST",
		headers,
		body: JSON.stringify(payload),
		credentials: "include",
		keepalive,
	}).catch(() => {});
}

function startListenClock(track) {
	if (!isTrackableMedia(track)) return;
	if (listenTracker.track?.id !== track.id) {
		listenTracker.track = track;
		listenTracker.accumulatedMs = 0;
	}
	if (!listenTracker.startedAtMs) {
		listenTracker.startedAtMs = Date.now();
	}
}

function pauseListenClock() {
	if (listenTracker.startedAtMs) {
		listenTracker.accumulatedMs += Math.max(
			0,
			Date.now() - listenTracker.startedAtMs,
		);
		listenTracker.startedAtMs = null;
	}
}

function flushListenStats({
	event = "progress",
	keepalive = false,
	minSec = 1,
} = {}) {
	const wasRunning = Boolean(listenTracker.startedAtMs);
	pauseListenClock();
	const tr = listenTracker.track;
	const deltaSec = Math.round(listenTracker.accumulatedMs / 1000);
	const shouldSend =
		isTrackableMedia(tr) &&
		(deltaSec >= minSec || event === "ended" || event === "play");

	if (shouldSend) {
		listenTracker.accumulatedMs = 0;
		if (wasRunning && event === "progress") {
			listenTracker.startedAtMs = Date.now();
		}
		return sendListenEventPayload(
			{
				mediaType: tr.mediaType,
				artist: tr.artist,
				trackId: tr.id,
				coverUri: tr.coverUri?.startsWith("/api/cover/") ? tr.coverUri : null,
				deltaSec: Math.min(300, Math.max(0, deltaSec)),
				event,
				timestamp: Date.now(),
			},
			{ keepalive },
		);
	}
	if (wasRunning && event === "progress") {
		listenTracker.startedAtMs = Date.now();
	}
	return Promise.resolve();
}

function recordPlayHit(track) {
	if (!isTrackableMedia(track)) return;
	const now = Date.now();
	if (
		listenTracker.lastPlayHitTrackId === track.id &&
		now - listenTracker.lastPlayHitAtMs < 3000
	) {
		return;
	}
	listenTracker.lastPlayHitTrackId = track.id;
	listenTracker.lastPlayHitAtMs = now;
	sendListenEventPayload({
		mediaType: track.mediaType,
		artist: track.artist,
		trackId: track.id,
		coverUri: track.coverUri?.startsWith("/api/cover/") ? track.coverUri : null,
		deltaSec: 0,
		event: "play",
		timestamp: now,
	});
}

const WEB_REMUX_EXTS = new Set([".mkv", ".avi", ".mov", ".3gp"]);

function selectTrack(track, autoPlay = true, customQueue = null) {
	if (!track) return;
	flushListenStats({ event: "progress", minSec: 1 });
	initAudioEngine();

	if (Array.isArray(customQueue) && customQueue.length > 0) {
		state.playQueue = customQueue;
	} else if (!state.playQueue || state.playQueue.length === 0) {
		// Default to sorting tracks of the same album if the track belongs to an album
		const allAlbums = buildMusicAlbumsFeed(allCombinedTracks());
		const matchingAlbum = allAlbums.find((a) =>
			a.tracks.some((tr) => tr.id === track.id),
		);
		state.playQueue = matchingAlbum
			? matchingAlbum.tracks
			: allCombinedTracks();
	}

	gaplessTriggeredForTrackId = null;
	audioEl.pause();
	videoEl.pause();

	state.currentTrack = track;
	const isVideo = track.mediaType === "video";
	const el = isVideo ? videoEl : audioEl;

	if (isVideo) {
		videoStageSection.classList.remove("hidden");
		document.getElementById("videoStageTitle").textContent = track.title;
	} else {
		videoStageSection.classList.add("hidden");
	}

	const savedSpeed = track.progress?.speed || state.playbackRate || 1.0;
	setPlaybackSpeed(savedSpeed, false);

	// For non-MP4/WebM server videos (MKV/AVI/MOV), stream browser-native H.264+AAC MP4
	const needsWebRemux =
		isVideo &&
		!track.isLocal &&
		WEB_REMUX_EXTS.has(String(track.ext || "").toLowerCase());
	el.src = needsWebRemux ? `${track.streamUrl}?web=1` : track.streamUrl;

	// For M4B audiobooks, restore saved position; for music in gapless album flow, start at 0:00
	const resumePos =
		track.mediaType === "audiobook"
			? Number(track.progress?.positionSec) || 0
			: 0;
	el.onloadedmetadata = () => {
		if (resumePos > 2 && resumePos < (el.duration || 999999) - 2) {
			el.currentTime = resumePos;
		}
		updatePlayerUI();
		preloadNextTrackInQueue();
	};

	if (autoPlay) {
		el.play()
			.then(() => {
				state.isPlaying = true;
				if (!isVideo) {
					recordPlayHit(track);
					startListenClock(track);
				}
				updatePlayerUI();
				preloadNextTrackInQueue();
			})
			.catch(() => {
				state.isPlaying = false;
				updatePlayerUI();
			});
	} else {
		state.isPlaying = false;
		updatePlayerUI();
	}
}

function togglePlayPause() {
	if (!state.currentTrack) {
		const list = allCombinedTracks().filter(isMusicOnlyTrack);
		if (list.length > 0) selectTrack(list[0], true, list);
		return;
	}
	initAudioEngine();
	const el = activeMediaElement();
	if (el.paused) {
		el.play()
			.then(() => {
				state.isPlaying = true;
				if (state.currentTrack?.mediaType !== "video") {
					if (listenTracker.track?.id !== state.currentTrack?.id) {
						recordPlayHit(state.currentTrack);
					}
					startListenClock(state.currentTrack);
				}
				updatePlayerUI();
			})
			.catch(() => {});
	} else {
		el.pause();
		state.isPlaying = false;
		flushListenStats({ event: "progress", minSec: 1 });
		saveCurrentProgress();
		updatePlayerUI();
	}
}

function playNext(direction = 1) {
	const nextTrack = getNextTrackInQueue(direction);
	if (nextTrack) {
		selectTrack(nextTrack, true, state.playQueue);
	}
}

function setPlaybackSpeed(rate, persist = true) {
	const cleanRate = Number(rate) || 1.0;
	state.playbackRate = cleanRate;
	audioEl.playbackRate = cleanRate;
	videoEl.playbackRate = cleanRate;

	document.querySelectorAll("#npSpeedChips button").forEach((btn) => {
		btn.classList.toggle("active", Number(btn.dataset.speed) === cleanRate);
	});

	if (state.currentTrack) {
		state.currentTrack.progress = {
			...(state.currentTrack.progress || {}),
			speed: cleanRate,
		};
		if (persist) saveCurrentProgress();
	}
}

async function saveCurrentProgress() {
	const t = state.currentTrack;
	if (!t) return;
	const el = activeMediaElement();
	const positionSec = Math.floor(el.currentTime || 0);
	const durationSec = Math.floor(el.duration || 0);

	t.progress = {
		...(t.progress || {}),
		positionSec,
		durationSec,
		speed: state.playbackRate,
	};

	if (t.isLocal) {
		localStorage.setItem(
			`musicx:localprog:${t.id}`,
			JSON.stringify(t.progress),
		);
		return;
	}

	try {
		await api(`/api/progress/${t.id}`, {
			method: "POST",
			body: {
				positionSec,
				durationSec,
				bookmarks: t.progress.bookmarks || [],
				speed: state.playbackRate,
				favorite: Boolean(t.favorite),
			},
		});
	} catch {}
}

async function toggleFavorite(track = state.currentTrack) {
	if (!track) return;
	track.favorite = !track.favorite;
	if (!track.isLocal) {
		try {
			await api(`/api/progress/${track.id}`, {
				method: "POST",
				body: { favorite: track.favorite },
			});
		} catch {}
	}
	updatePlayerUI();
	renderActiveTab();
}

for (const el of [audioEl, videoEl]) {
	el.addEventListener("timeupdate", () => {
		if (el !== activeMediaElement()) return;
		const cur = el.currentTime || 0;
		const dur = el.duration || 0;
		const pct = dur > 0 ? (cur / dur) * 100 : 0;

		document.getElementById("miniProgressFill").style.width = `${pct}%`;
		document.getElementById("npSeekSlider").value = pct;
		document.getElementById("npTimeCurrent").textContent = formatTime(cur);
		document.getElementById("npTimeRemaining").textContent =
			`-${formatTime(Math.max(0, dur - cur))}`;
		const lyricsSlider = document.getElementById("npLyricsSeekSlider");
		if (lyricsSlider) lyricsSlider.value = pct;
		const lyricsCurEl = document.getElementById("npLyricsTimeCurrent");
		if (lyricsCurEl) lyricsCurEl.textContent = formatTime(cur);
		const lyricsRemEl = document.getElementById("npLyricsTimeRemaining");
		if (lyricsRemEl) {
			lyricsRemEl.textContent = `-${formatTime(Math.max(0, dur - cur))}`;
		}
		updateNpActiveChapter(state.currentTrack);
		updateActiveLyricLine(cur);

		// Zero-delay Gapless transition: trigger next track right as track hits final 0.08s
		if (
			state.settings.gaplessPlayback &&
			dur > 1 &&
			dur - cur <= 0.08 &&
			gaplessTriggeredForTrackId !== state.currentTrack?.id
		) {
			gaplessTriggeredForTrackId = state.currentTrack?.id;
			flushListenStats({ event: "ended", minSec: 0 });
			playNext(1);
			return;
		}

		// Periodically flush listening stats every ~15s of real playback
		if (
			el === audioEl &&
			listenTracker.startedAtMs &&
			listenTracker.accumulatedMs + (Date.now() - listenTracker.startedAtMs) >=
				15000
		) {
			flushListenStats({ event: "progress", minSec: 1 });
		}

		if (Math.floor(cur) % 5 === 0 && cur > 1) {
			saveCurrentProgress();
		}
	});

	el.addEventListener("ended", () => {
		if (
			el === activeMediaElement() &&
			gaplessTriggeredForTrackId !== state.currentTrack?.id
		) {
			gaplessTriggeredForTrackId = state.currentTrack?.id;
			flushListenStats({ event: "ended", minSec: 0 });
			playNext(1);
		}
	});
}

audioEl.addEventListener("play", () => {
	if (isTrackableMedia(state.currentTrack)) {
		startListenClock(state.currentTrack);
	}
});

audioEl.addEventListener("pause", () => {
	flushListenStats({ event: "progress", minSec: 1 });
});

window.addEventListener("pagehide", () => {
	flushListenStats({ event: "progress", keepalive: true, minSec: 1 });
});

const escapeHtml = (str) =>
	String(str ?? "").replace(
		/[&<>"']/g,
		(c) =>
			({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
				c
			],
	);

function activeChapterIndex(chapters, curSec) {
	let idx = 0;
	for (let i = 0; i < chapters.length; i++) {
		if (curSec >= (chapters[i].startSec || 0)) idx = i;
	}
	return idx;
}

let npChaptersRenderedFor = null;

// Minimal chapter row: one tappable line ("3 / 29 · Title"); full list only when expanded
function renderNpChapters(t) {
	const section = document.getElementById("npChaptersSection");
	const label = document.getElementById("npChapterLabel");
	const list = document.getElementById("npChaptersList");
	const chapters = Array.isArray(t?.chapters) ? t.chapters : [];
	if (!section || !label || !list) return;
	if (chapters.length === 0) {
		section.classList.add("hidden");
		npChaptersRenderedFor = null;
		return;
	}
	section.classList.remove("hidden");

	const renderKey = `${t.id}:${chapters.length}`;
	if (npChaptersRenderedFor !== renderKey) {
		npChaptersRenderedFor = renderKey;
		list.innerHTML = chapters
			.map(
				(ch, idx) => `
			<button type="button" class="m3-chapter-item" data-idx="${idx}" data-seek="${Number(ch.startSec) || 0}">
				<span class="m3-chapter-name">${escapeHtml(ch.title)}</span>
				<span class="m3-chapter-time">${formatTime(ch.startSec)}</span>
			</button>`,
			)
			.join("");
	}
	updateNpActiveChapter(t);
}

function updateNpActiveChapter(t) {
	const chapters = Array.isArray(t?.chapters) ? t.chapters : [];
	if (chapters.length === 0) return;
	const idx = activeChapterIndex(
		chapters,
		activeMediaElement().currentTime || 0,
	);
	const label = document.getElementById("npChapterLabel");
	const text = `${idx + 1} / ${chapters.length} · ${chapters[idx]?.title || ""}`;
	if (label && label.textContent !== text) {
		label.textContent = text;
		document
			.querySelectorAll("#npChaptersList .m3-chapter-item")
			.forEach((el) => {
				el.classList.toggle("active", Number(el.dataset.idx) === idx);
			});
	}
}

function updatePlayerUI() {
	const t = state.currentTrack;
	const svgContent = state.isPlaying ? PAUSE_SVG_PATH : PLAY_SVG_PATH;
	document.getElementById("miniPlaySvg").innerHTML = svgContent;
	document.getElementById("npPlaySvg").innerHTML = svgContent;
	const lyricsPlaySvg = document.getElementById("npLyricsPlaySvg");
	if (lyricsPlaySvg) lyricsPlaySvg.innerHTML = svgContent;

	if (!t) return;

	const coverUri =
		t.coverUri ||
		generateFallbackCoverSvg({
			title: t.title,
			artist: t.artist,
			album: t.album,
			mediaType: t.mediaType,
		});

	document.getElementById("miniArtworkImg").src = coverUri;
	document.getElementById("npArtworkImg").src = coverUri;
	document.getElementById("miniTitle").textContent = t.title;
	document.getElementById("miniArtist").textContent =
		`${t.artist} • ${t.album}`;
	document.getElementById("npTitle").textContent = t.title;
	const artistText =
		t.artist && t.artist !== t.album ? t.artist : t.album || "";
	document.getElementById("npArtist").textContent = artistText;

	const lyricsBgImg = document.getElementById("npLyricsBgImg");
	if (lyricsBgImg) lyricsBgImg.src = coverUri;
	const lyricsThumb = document.getElementById("npLyricsCoverThumb");
	if (lyricsThumb) lyricsThumb.src = coverUri;
	const lyricsTitleEl = document.getElementById("npLyricsTitle");
	if (lyricsTitleEl) lyricsTitleEl.textContent = t.title;
	const lyricsArtistEl = document.getElementById("npLyricsArtist");
	if (lyricsArtistEl) lyricsArtistEl.textContent = artistText;

	const isMusic = isMusicOnlyTrack(t);
	const musicActionsEl = document.getElementById("npMusicActions");
	if (musicActionsEl) musicActionsEl.classList.toggle("hidden", !isMusic);
	if (!isMusic && state.lyricsMode) {
		setLyricsMode(false);
	} else if (isMusic && state.lyricsMode && lyricsLoadedTrackId !== t.id) {
		loadLyricsForCurrentTrack();
	}

	const heartPath = document.querySelector("#npHeartSvg path");
	if (heartPath) {
		heartPath.setAttribute("fill", t.favorite ? "#00E676" : "none");
	}
	const lyricsHeartPath = document.querySelector("#npLyricsHeartSvg path");
	if (lyricsHeartPath) {
		lyricsHeartPath.setAttribute("fill", t.favorite ? "#00E676" : "none");
	}

	renderNpChapters(t);

	document.querySelectorAll(".m3-track-item").forEach((row) => {
		row.classList.toggle("playing", row.dataset.id === t.id);
	});
}

// ============================================================================
// MINIMALIST M3 VIEWS FOR THE 4 DOCK TABS (MUSICS, ALBUMS, AUDIOBOOKS, OPTIONS)
// ============================================================================
function renderTrackFeedHtml(list, { showTrackNumbers = false } = {}) {
	return list
		.map((t, index) => {
			const isCurrent = state.currentTrack?.id === t.id;
			const coverUri =
				t.coverUri ||
				generateFallbackCoverSvg({
					title: t.title,
					artist: t.artist,
					album: t.album,
					mediaType: t.mediaType,
				});
			const resumeSec = Number(t.progress?.positionSec || 0);
			const chapterCount = Array.isArray(t.chapters) ? t.chapters.length : 0;
			const trkNum = t.trackNumber > 0 ? t.trackNumber : index + 1;
			const prefix = showTrackNumbers ? `${trkNum}. ` : "";
			return `
			<div class="m3-track-item ${isCurrent ? "playing" : ""}" data-id="${t.id}">
				<img src="${coverUri}" class="m3-track-cover" alt="${t.album}" loading="lazy" />
				<div style="min-width:0;">
					<div class="m3-track-title">${prefix}${t.title}</div>
					<div class="m3-track-sub">${t.artist} • ${t.album}</div>
					${
						t.mediaType === "audiobook" && (resumeSec > 2 || chapterCount > 0)
							? `<div class="m3-track-resume">${chapterCount > 0 ? `${chapterCount} chapters` : ""}${chapterCount > 0 && resumeSec > 2 ? " • " : ""}${resumeSec > 2 ? `Resume ${formatTime(resumeSec)}` : ""}</div>`
							: ""
					}
				</div>
				<span class="m3-chip">${t.format}</span>
			</div>
		`;
		})
		.join("");
}

function bindTrackItemClicks(queueList) {
	tabContentArea.querySelectorAll(".m3-track-item").forEach((row) => {
		row.addEventListener("click", () => {
			const found = queueList.find((t) => t.id === row.dataset.id);
			if (found) {
				// Pass queueList so playback continues in the exact order of the current album/feed!
				selectTrack(found, true, queueList);
			}
		});
	});
}

function renderActiveTab() {
	const titles = {
		musics: "Musics",
		albums: "Albums",
		audiobooks: "Audiobooks",
		videos: "Videos",
		options: "Options",
	};
	viewTitle.textContent = titles[state.activeTab] || "Musics";

	document.querySelectorAll(".m3-dock-item").forEach((btn) => {
		btn.classList.toggle("active", btn.dataset.tab === state.activeTab);
	});

	const tracks = allCombinedTracks();

	// 1. TAB: MUSICS (All Songs + Custom Playlists)
	if (state.activeTab === "musics") {
		const musicTracks = tracks.filter(isMusicOnlyTrack);
		const allTracksById = new Map(
			[...state.localTracks, ...state.tracks].map((tr) => [tr.id, tr]),
		);

		const subTabsHtml = `
			<div class="m3-subtab-row">
				<button type="button" class="m3-subtab-pill ${state.musicsSubTab === "songs" ? "active" : ""}" data-musics-subtab="songs">
					Songs (${musicTracks.length})
				</button>
				<button type="button" class="m3-subtab-pill ${state.musicsSubTab === "playlists" ? "active" : ""}" data-musics-subtab="playlists">
					<svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true">
						<line x1="4" y1="7" x2="15" y2="7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
						<line x1="4" y1="12" x2="15" y2="12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
						<line x1="4" y1="17" x2="11" y2="17" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
						<path d="M17.5 16.5V10.5L21 9.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
						<circle cx="15.8" cy="17" r="2.1" fill="currentColor"/>
					</svg>
					Playlists (${state.playlists.length})
				</button>
			</div>
		`;

		if (state.musicsSubTab === "songs") {
			tabContentArea.innerHTML = `
				${subTabsHtml}
				<div class="m3-feed-header">
					<span class="m3-feed-count">${musicTracks.length} musics • Gapless 0ms</span>
					<button type="button" id="btnPlayAll" class="m3-btn-tonal">Play All</button>
				</div>
				<div class="m3-list-feed">${renderTrackFeedHtml(musicTracks)}</div>
			`;
			document.getElementById("btnPlayAll")?.addEventListener("click", () => {
				if (musicTracks.length > 0)
					selectTrack(musicTracks[0], true, musicTracks);
			});
			bindTrackItemClicks(musicTracks);
		} else {
			const q = state.searchQuery.trim().toLowerCase();
			const resolvedPlaylists = state.playlists
				.map((pl) => {
					const plTracks = (pl.trackIds || [])
						.map((id) => allTracksById.get(id))
						.filter(Boolean);
					return { ...pl, tracks: plTracks };
				})
				.filter((pl) => {
					if (!q) return true;
					if (
						String(pl.name || "")
							.toLowerCase()
							.includes(q)
					)
						return true;
					return pl.tracks.some(
						(tr) =>
							tr.title.toLowerCase().includes(q) ||
							tr.artist.toLowerCase().includes(q) ||
							tr.album.toLowerCase().includes(q),
					);
				});

			const openedPl = resolvedPlaylists.find(
				(p) => p.id === state.openPlaylistId,
			);

			if (openedPl) {
				const rowsHtml = openedPl.tracks
					.map((tr, idx) => {
						const isCurrent = state.currentTrack?.id === tr.id;
						const coverUri =
							tr.coverUri ||
							generateFallbackCoverSvg({
								title: tr.title,
								artist: tr.artist,
								album: tr.album,
								mediaType: tr.mediaType,
							});
						return `
						<div class="m3-track-item ${isCurrent ? "playing" : ""}" data-id="${tr.id}">
							<img src="${coverUri}" class="m3-track-cover" alt="${escapeHtml(tr.album)}" loading="lazy" />
							<div style="min-width:0;">
								<div class="m3-track-title">${idx + 1}. ${escapeHtml(tr.title)}</div>
								<div class="m3-track-sub">${escapeHtml(tr.artist)} • ${escapeHtml(tr.album)}</div>
							</div>
							<button type="button" class="m3-playlist-row-remove" data-remove-pl-track="${tr.id}" title="Remove from playlist" aria-label="Remove song">
								<svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true">
									<path d="M6 6L18 18M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
								</svg>
							</button>
						</div>`;
					})
					.join("");

				tabContentArea.innerHTML = `
					${subTabsHtml}
					<div class="m3-feed-header">
						<button type="button" id="btnBackToPlaylists" class="m3-btn-tonal">← Playlists</button>
						<div style="display:flex;gap:8px;align-items:center;">
							<button type="button" id="btnRenamePlaylist" class="m3-btn-tonal">Rename</button>
							<button type="button" id="btnDeletePlaylist" class="m3-btn-text" style="color:#F2B8B5;">Delete</button>
						</div>
					</div>
					<div class="m3-playlist-hero">
						${renderPlaylistCoverHtml(openedPl.tracks, true)}
						<div style="min-width:0;flex:1;">
							<div class="m3-playlist-hero-title">${escapeHtml(openedPl.name)}</div>
							<div class="m3-playlist-hero-sub">${openedPl.tracks.length} ${openedPl.tracks.length === 1 ? "song" : "songs"}</div>
							<div class="m3-playlist-hero-actions">
								<button type="button" id="btnPlayOpenPlaylist" class="m3-btn-emerald" ${openedPl.tracks.length === 0 ? "disabled" : ""}>Play Playlist</button>
								<button type="button" id="btnAddSongsOpenPlaylist" class="m3-btn-tonal">+ Add Songs</button>
							</div>
						</div>
					</div>
					${
						openedPl.tracks.length === 0
							? `<div class="m3-playlist-empty-card"><div style="font-weight:600;">No songs yet</div><div style="font-size:13.5px;color:var(--md-sys-color-on-surface-variant);">Click "+ Add Songs" to add music to this playlist.</div></div>`
							: `<div class="m3-list-feed">${rowsHtml}</div>`
					}
				`;

				document
					.getElementById("btnBackToPlaylists")
					?.addEventListener("click", () => {
						state.openPlaylistId = null;
						renderActiveTab();
					});
				document
					.getElementById("btnPlayOpenPlaylist")
					?.addEventListener("click", () => {
						if (openedPl.tracks.length > 0) {
							selectTrack(openedPl.tracks[0], true, openedPl.tracks);
						}
					});
				document
					.getElementById("btnAddSongsOpenPlaylist")
					?.addEventListener("click", () => {
						openPlaylistModal({ mode: "addSongs", playlist: openedPl });
					});
				document
					.getElementById("btnRenamePlaylist")
					?.addEventListener("click", () => {
						openPlaylistModal({ mode: "edit", playlist: openedPl });
					});
				document
					.getElementById("btnDeletePlaylist")
					?.addEventListener("click", async () => {
						if (!confirm(`Delete playlist "${openedPl.name}"?`)) return;
						try {
							const res = await api(
								`/api/playlists/${encodeURIComponent(openedPl.id)}`,
								{ method: "DELETE" },
							);
							if (Array.isArray(res?.playlists)) {
								state.playlists = res.playlists;
							} else {
								state.playlists = state.playlists.filter(
									(p) => p.id !== openedPl.id,
								);
							}
							state.openPlaylistId = null;
							renderActiveTab();
						} catch {}
					});
				tabContentArea
					.querySelectorAll("[data-remove-pl-track]")
					.forEach((btn) => {
						btn.addEventListener("click", async (e) => {
							e.stopPropagation();
							const tid = btn.dataset.removePlTrack;
							try {
								const res = await api(
									`/api/playlists/${encodeURIComponent(openedPl.id)}/tracks/${encodeURIComponent(tid)}`,
									{ method: "DELETE" },
								);
								if (Array.isArray(res?.playlists)) {
									state.playlists = res.playlists;
								}
								renderActiveTab();
							} catch {}
						});
					});
				bindTrackItemClicks(openedPl.tracks);
			} else {
				const cardsHtml = resolvedPlaylists
					.map(
						(pl) => `
					<div class="m3-track-item" data-open-playlist="${pl.id}">
						${renderPlaylistCoverHtml(pl.tracks, false)}
						<div style="min-width:0;">
							<div class="m3-track-title">${escapeHtml(pl.name)}</div>
							<div class="m3-track-sub">${pl.tracks.length} ${pl.tracks.length === 1 ? "song" : "songs"}</div>
						</div>
						${
							pl.tracks.length > 0
								? `<button type="button" class="m3-playlist-row-action" data-quick-play-pl="${pl.id}" title="Play ${escapeHtml(pl.name)}" aria-label="Play playlist">
									<svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
										<path d="M7 5.5L18.5 12L7 18.5V5.5Z" fill="currentColor"/>
									</svg>
								</button>`
								: `<span class="m3-chip">Empty</span>`
						}
					</div>`,
					)
					.join("");

				tabContentArea.innerHTML = `
					${subTabsHtml}
					<div class="m3-feed-header">
						<span class="m3-feed-count">${resolvedPlaylists.length} ${resolvedPlaylists.length === 1 ? "playlist" : "playlists"}</span>
						<button type="button" id="btnNewPlaylist" class="m3-btn-emerald">+ New Playlist</button>
					</div>
					${
						resolvedPlaylists.length === 0
							? `<div class="m3-playlist-empty-card">
								<div class="m3-playlist-cover-empty large">
									<svg viewBox="0 0 24 24" width="34" height="34" fill="none" aria-hidden="true">
										<line x1="4" y1="7" x2="15" y2="7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
										<line x1="4" y1="12" x2="15" y2="12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
										<line x1="4" y1="17" x2="11" y2="17" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
										<path d="M17.5 16.5V10.5L21 9.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
										<circle cx="15.8" cy="17" r="2.1" fill="currentColor"/>
									</svg>
								</div>
								<div style="font-size:18px;font-weight:600;margin-top:6px;">Create your first playlist</div>
								<div style="font-size:13.5px;color:var(--md-sys-color-on-surface-variant);max-width:300px;">Give it a name and pick songs from your library to play anytime.</div>
								<button type="button" id="btnNewPlaylistEmpty" class="m3-btn-emerald" style="margin-top:6px;">+ Create Playlist</button>
							</div>`
							: `<div class="m3-list-feed">${cardsHtml}</div>`
					}
				`;

				const onNew = () => openPlaylistModal({ mode: "create" });
				document
					.getElementById("btnNewPlaylist")
					?.addEventListener("click", onNew);
				document
					.getElementById("btnNewPlaylistEmpty")
					?.addEventListener("click", onNew);

				tabContentArea
					.querySelectorAll("[data-open-playlist]")
					.forEach((row) => {
						row.addEventListener("click", () => {
							state.openPlaylistId = row.dataset.openPlaylist;
							renderActiveTab();
						});
					});
				tabContentArea
					.querySelectorAll("[data-quick-play-pl]")
					.forEach((btn) => {
						btn.addEventListener("click", (e) => {
							e.stopPropagation();
							const pl = resolvedPlaylists.find(
								(p) => p.id === btn.dataset.quickPlayPl,
							);
							if (pl?.tracks?.length) {
								selectTrack(pl.tracks[0], true, pl.tracks);
							}
						});
					});
			}
		}

		tabContentArea.querySelectorAll("[data-musics-subtab]").forEach((btn) => {
			btn.addEventListener("click", () => {
				state.musicsSubTab = btn.dataset.musicsSubtab;
				if (state.musicsSubTab === "songs") state.openPlaylistId = null;
				renderActiveTab();
			});
		});
		return;
	}

	// 2. TAB: ALBUMS (ONLY Music Albums, each album is a collapsible menu that opens/closes its music list on click)
	if (state.activeTab === "albums") {
		const musicAlbums = buildMusicAlbumsFeed(tracks);

		const gridHtml = musicAlbums
			.map((alb) => {
				const isExpanded = state.expandedAlbumKeys.has(alb.key);
				const chevronSvg = isExpanded
					? `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true"><path d="M6 15L12 9L18 15" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`
					: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true"><path d="M6 9L12 15L18 9" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

				const collapseBodyHtml = isExpanded
					? `
					<div class="m3-album-collapse-body">
						<div class="m3-album-collapse-actions">
							<span class="m3-chip m3-chip-emerald">${alb.tracks.length} songs in album order</span>
							<button type="button" class="m3-btn-emerald" data-play-album="${alb.key}">Play Album in Order</button>
						</div>
						<div class="m3-list-feed" data-album-tracklist="${alb.key}">
							${renderTrackFeedHtml(alb.tracks, { showTrackNumbers: true })}
						</div>
					</div>
				`
					: "";

				return `
				<div class="m3-album-card ${isExpanded ? "expanded" : ""}" data-album-card="${alb.key}">
					<div class="m3-album-header-toggle" data-toggle-album="${alb.key}">
						<div class="m3-album-cover-box">
							<img src="${alb.coverUri}" class="m3-album-cover-img" alt="${alb.title}" loading="lazy" />
						</div>
						<div class="m3-album-meta-row">
							<div style="min-width:0;flex:1;">
								<div class="m3-album-title">${alb.title}</div>
								<div class="m3-album-artist">${alb.artist} • ${alb.tracks.length} songs</div>
							</div>
							<div class="m3-album-chevron" title="${isExpanded ? "Collapse album tracks" : "Expand album tracks"}">
								${chevronSvg}
							</div>
						</div>
					</div>
					${collapseBodyHtml}
				</div>
			`;
			})
			.join("");

		tabContentArea.innerHTML = `
			<div class="m3-feed-header">
				<span class="m3-feed-count">${musicAlbums.length} music albums • Click an album to open or close its song list</span>
			</div>
			<div class="m3-albums-grid">${gridHtml}</div>
		`;

		// Click album header -> toggle collapse/expand of that album's music list!
		tabContentArea.querySelectorAll("[data-toggle-album]").forEach((header) => {
			header.addEventListener("click", () => {
				const key = header.dataset.toggleAlbum;
				// Only one album open at a time: opening one closes the others
				const wasOpen = state.expandedAlbumKeys.has(key);
				state.expandedAlbumKeys.clear();
				if (!wasOpen) state.expandedAlbumKeys.add(key);
				renderActiveTab();
			});
		});

		// Click "Play Album in Order" button inside expanded album
		tabContentArea.querySelectorAll("[data-play-album]").forEach((btn) => {
			btn.addEventListener("click", (e) => {
				e.stopPropagation();
				const alb = musicAlbums.find((a) => a.key === btn.dataset.playAlbum);
				if (alb?.tracks?.length) {
					selectTrack(alb.tracks[0], true, alb.tracks);
				}
			});
		});

		// Click any track inside an expanded album's collapsible tracklist
		tabContentArea
			.querySelectorAll("[data-album-tracklist]")
			.forEach((listEl) => {
				const alb = musicAlbums.find(
					(a) => a.key === listEl.dataset.albumTracklist,
				);
				if (!alb) return;
				listEl.querySelectorAll(".m3-track-item").forEach((row) => {
					row.addEventListener("click", (e) => {
						e.stopPropagation();
						const found = alb.tracks.find((t) => t.id === row.dataset.id);
						if (found) {
							selectTrack(found, true, alb.tracks);
						}
					});
				});
			});
		return;
	}

	// 3. TAB: AUDIOBOOKS (Books kept ONLY on Audiobooks screen + Direct Audiobook Upload)
	if (state.activeTab === "audiobooks") {
		const books = tracks
			.filter((t) => t.mediaType === "audiobook" || t.ext === ".m4b")
			.sort(byTitleAZ);
		tabContentArea.innerHTML = `
			<div class="m3-feed-header" style="flex-wrap:wrap;gap:10px;">
				<span class="m3-feed-count">${books.length} M4B audiobooks</span>
				<div style="display:flex;gap:8px;align-items:center;">
					<button type="button" id="btnUploadAudiobookDirect" class="m3-btn-emerald">+ Upload Audiobook (.m4b)</button>
				</div>
			</div>
			${state.uploadStatusText ? `<div style="font-size:12.5px;color:var(--md-sys-color-secondary);margin-bottom:12px;">${state.uploadStatusText}</div>` : ""}
			<div class="m3-list-feed">${renderTrackFeedHtml(books)}</div>
		`;
		document
			.getElementById("btnUploadAudiobookDirect")
			?.addEventListener("click", () => {
				document.getElementById("serverUploadAudiobookInput").click();
			});
		bindTrackItemClicks(books);
		return;
	}

	// 4. TAB: VIDEOS (Dedicated Video Player, Protected Video Folders & Video Library Feed)
	if (state.activeTab === "videos") {
		if (state.openVideoFolder) {
			const q = state.searchQuery.trim().toLowerCase();
			const folderVideos = sortAlbumTracks(
				(state.openVideoFolderTracks || []).filter(
					(t) =>
						!q ||
						t.title.toLowerCase().includes(q) ||
						t.artist.toLowerCase().includes(q) ||
						t.album.toLowerCase().includes(q),
				),
			);
			tabContentArea.innerHTML = `
				<div class="m3-feed-header" style="flex-wrap:wrap;gap:10px;">
					<div class="m3-folder-crumb">
						<button type="button" id="btnBackVideosRoot" class="m3-btn-tonal">← Videos</button>
						<span class="m3-folder-name-pill">${escapeHtml(state.openVideoFolder)}</span>
						<span class="m3-feed-count">${folderVideos.length} videos</span>
					</div>
					<div style="display:flex;gap:8px;align-items:center;">
						<button type="button" id="btnUploadVideoToFolder" class="m3-btn-emerald">+ Upload Video</button>
						<button type="button" id="btnLockVideoFolder" class="m3-btn-tonal">Lock</button>
					</div>
				</div>
				${state.uploadStatusText ? `<div style="font-size:12.5px;color:var(--md-sys-color-secondary);margin-bottom:12px;">${state.uploadStatusText}</div>` : ""}
				${
					folderVideos.length === 0
						? `<div class="m3-card" style="text-align:center;padding:36px 20px;">
							<div class="m3-card-title">${escapeHtml(state.openVideoFolder)}</div>
							<div class="m3-card-desc">No videos in this folder yet. Upload .mp4, .mkv, .webm, or .mov videos directly into "${escapeHtml(state.openVideoFolder)}".</div>
						</div>`
						: `<div class="m3-list-feed">${renderTrackFeedHtml(folderVideos)}</div>`
				}
			`;
			document
				.getElementById("btnBackVideosRoot")
				?.addEventListener("click", () => {
					state.openVideoFolder = null;
					state.openVideoFolderTracks = [];
					renderActiveTab();
				});
			document
				.getElementById("btnLockVideoFolder")
				?.addEventListener("click", async () => {
					const folderToLock = state.openVideoFolder;
					if (state.currentTrack?.videoFolder === folderToLock) {
						videoEl.pause();
						videoEl.removeAttribute("src");
						videoEl.load();
						videoStageSection.classList.add("hidden");
						state.isPlaying = false;
						updatePlayerUI();
					}
					state.openVideoFolder = null;
					state.openVideoFolderTracks = [];
					if (folderToLock) {
						await api(
							`/api/videos/folders/${encodeURIComponent(folderToLock)}/lock`,
							{ method: "POST" },
						).catch(() => {});
					}
					renderActiveTab();
				});
			document
				.getElementById("btnUploadVideoToFolder")
				?.addEventListener("click", () => {
					state.uploadVideoSubfolder = state.openVideoFolder || "";
					document.getElementById("serverUploadVideoInput").click();
				});
			bindTrackItemClicks(folderVideos);
			return;
		}

		const videos = sortAlbumTracks(
			tracks.filter((t) => t.mediaType === "video" && !t.videoFolder),
		);
		const q = state.searchQuery.trim().toLowerCase();
		const visibleFolders = (state.videoFolders || []).filter(
			(f) =>
				!q ||
				String(f.name || "")
					.toLowerCase()
					.includes(q),
		);
		const foldersHtml = visibleFolders
			.map(
				(f) => `
			<div class="m3-track-item m3-video-folder-row" data-video-folder="${escapeHtml(f.name)}">
				<div class="m3-video-folder-icon" aria-hidden="true">
					<svg viewBox="0 0 24 24" width="26" height="26" fill="none">
						<path d="M3.5 7C3.5 5.9 4.4 5 5.5 5H9.6L11.6 7H18.5C19.6 7 20.5 7.9 20.5 9V17C20.5 18.1 19.6 19 18.5 19H5.5C4.4 19 3.5 18.1 3.5 17V7Z" stroke="#00E676" stroke-width="2" stroke-linejoin="round"/>
					</svg>
				</div>
				<div style="min-width:0;">
					<div class="m3-track-title">${escapeHtml(f.name)}</div>
					<div class="m3-track-sub">Video folder${f.pinProtected ? " • PIN" : ""}</div>
				</div>
				<span class="m3-chip">FOLDER</span>
			</div>
		`,
			)
			.join("");

		tabContentArea.innerHTML = `
			<div class="m3-feed-header" style="flex-wrap:wrap;gap:10px;">
				<span class="m3-feed-count">${videos.length} videos</span>
				<div style="display:flex;gap:8px;align-items:center;">
					<button type="button" id="btnUploadVideoDirect" class="m3-btn-emerald">+ Upload Video</button>
					<button type="button" id="btnOpenLocalVideo" class="m3-btn-tonal">Play Local Video</button>
				</div>
			</div>
			${state.uploadStatusText ? `<div style="font-size:12.5px;color:var(--md-sys-color-secondary);margin-bottom:12px;">${state.uploadStatusText}</div>` : ""}
			<div class="m3-list-feed">
				${foldersHtml}
				${renderTrackFeedHtml(videos)}
			</div>
		`;
		document
			.getElementById("btnUploadVideoDirect")
			?.addEventListener("click", () => {
				state.uploadVideoSubfolder = "";
				document.getElementById("serverUploadVideoInput").click();
			});
		document
			.getElementById("btnOpenLocalVideo")
			?.addEventListener("click", () => {
				document.getElementById("hiddenFileInput").click();
			});
		tabContentArea.querySelectorAll("[data-video-folder]").forEach((row) => {
			row.addEventListener("click", () => {
				openPinModal(row.dataset.videoFolder);
			});
		});
		bindTrackItemClicks(videos);
		return;
	}

	// 5. TAB: OPTIONS
	if (state.activeTab === "options") {
		renderOptionsTab();
	}
}

async function renderOptionsTab() {
	let dirData = {
		scanMode: state.settings.scanMode,
		directories: state.settings.directories,
	};
	try {
		dirData = await api("/api/directories");
		state.settings.scanMode = dirData.scanMode;
		state.settings.directories = dirData.directories;
	} catch {}

	const presetsHtml = Object.entries(EQ_PRESETS)
		.map(
			([key, p]) => `
		<button type="button" class="m3-btn-tonal ${state.settings.eqPreset === key ? "active" : ""}" data-preset="${key}">
			${p.name}
		</button>
	`,
		)
		.join("");

	const bandLabels = ["60Hz", "230Hz", "910Hz", "3.6kHz", "14kHz"];
	const slidersHtml = bandLabels
		.map(
			(lbl, idx) => `
		<div class="m3-eq-col">
			<span style="font-size:11px;color:var(--md-sys-color-secondary);" id="eqVal-${idx}">${state.settings.eqBands[idx]}dB</span>
			<input type="range" min="-12" max="12" step="0.5" value="${state.settings.eqBands[idx]}" data-eq-band="${idx}" />
			<span style="font-size:11px;color:var(--md-sys-color-on-surface-variant);">${lbl}</span>
		</div>
	`,
		)
		.join("");

	const dirsHtml = (dirData.directories || [])
		.map(
			(d) => `
		<div class="m3-dir-row">
			<div style="min-width:0;padding-right:10px;">
				<div style="font-size:13.5px;font-weight:500;">${d.path}</div>
				<div style="font-size:11.5px;color:var(--md-sys-color-on-surface-variant);">${d.trackCount ?? 0} files</div>
			</div>
			<div style="display:flex;gap:8px;">
				<button type="button" class="m3-btn-tonal ${d.enabled ? "active" : ""}" data-toggle-dir="${d.path}">
					${d.enabled ? "Active" : "Off"}
				</button>
				<button type="button" class="m3-btn-text" data-remove-dir="${d.path}">Remove</button>
			</div>
		</div>
	`,
		)
		.join("");

	tabContentArea.innerHTML = `
		<div class="m3-options-stack">
			<!-- 1. Upload Musics, M4B Audiobooks, Videos & Folders to Server -->
			<div class="m3-card">
				<div class="m3-card-title">Upload Musics, Audiobooks (.m4b) &amp; Videos to Server</div>
				<div class="m3-card-desc">Upload individual songs, large M4B audiobooks (raw binary stream), videos, or an entire folder/album of songs directly to the server.</div>
				<div class="m3-dir-input-row" style="align-items:center;">
					<select id="optUploadTargetFolder" class="input-select" style="max-width:240px;height:40px;">
						<option value="Music" ${state.uploadTargetFolder === "Music" ? "selected" : ""}>Music Folder</option>
						<option value="Audiobooks" ${state.uploadTargetFolder === "Audiobooks" ? "selected" : ""}>Audiobooks (.m4b) Folder</option>
						<option value="Videos" ${state.uploadTargetFolder === "Videos" ? "selected" : ""}>Videos Folder</option>
					</select>
					<button type="button" id="btnUploadSongsServer" class="m3-btn-filled">Upload Song(s)</button>
					<button type="button" id="btnUploadAudiobooksServer" class="m3-btn-tonal active">Upload Audiobook (.m4b)</button>
					<button type="button" id="btnUploadFolderServer" class="m3-btn-emerald">Upload Folder of Songs</button>
				</div>
				<div id="uploadServerStatus" style="font-size:12.5px;color:var(--md-sys-color-secondary);margin-top:4px;">${state.uploadStatusText}</div>
			</div>

			<!-- 2. Gapless Playback (0ms Transition) & Sound Equalizer Tunes -->
			<div class="m3-card">
				<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
					<div>
						<div class="m3-card-title">Sound, Gapless Playback &amp; Equalizer Tunes</div>
						<div class="m3-card-desc" style="margin-bottom:0;">Zero-delay transition between songs (enabled from moment zero) + 24-Bit 5-band EQ.</div>
					</div>
					<button type="button" id="btnToggleGapless" class="m3-btn-tonal ${state.settings.gaplessPlayback ? "active" : ""}">
						Gapless (0ms Transition): ${state.settings.gaplessPlayback ? "ON" : "OFF"}
					</button>
				</div>
				<div class="m3-pill-row">${presetsHtml}</div>
				<div class="m3-eq-grid">
					<div class="m3-eq-col">
						<span style="font-size:11px;color:var(--md-sys-color-secondary);" id="preampVal">${state.settings.preamp}dB</span>
						<input type="range" id="preampSlider" min="-6" max="6" step="0.5" value="${state.settings.preamp}" />
						<span style="font-size:11px;color:var(--md-sys-color-primary-light);">Preamp</span>
					</div>
					${slidersHtml}
				</div>
			</div>

			<!-- 3. Memory & Specific Folders -->
			<div class="m3-card">
				<div class="m3-card-title">Memory &amp; Folders</div>
				<div class="m3-card-desc">Switch between all device memory or specific directories you choose.</div>
				<div class="m3-pill-row">
					<button type="button" class="m3-btn-tonal ${dirData.scanMode === "all" ? "active" : ""}" data-scan-mode="all">
						All Memory
					</button>
					<button type="button" class="m3-btn-tonal ${dirData.scanMode === "directories" ? "active" : ""}" data-scan-mode="directories">
						Specific Directories Only
					</button>
					<button type="button" id="optOpenFilesBtn" class="m3-btn-tonal">Play Local File(s)</button>
					<button type="button" id="optOpenFolderBtn" class="m3-btn-tonal">Play Local Folder</button>
				</div>
				<div class="m3-dir-input-row">
					<input type="text" id="newDirInput" placeholder="Add directory path (e.g. /app/server/media/Audiobooks)" />
					<button type="button" id="addDirBtn" class="m3-btn-filled">Add Folder</button>
				</div>
				<div>${dirsHtml}</div>
			</div>

			<!-- 4. NanoDB Offline Metadata & Internet Cover Downloader -->
			<div class="m3-card">
				<div class="m3-card-title">Offline NanoDB &amp; Internet Album Covers</div>
				<div class="m3-card-desc">
					Processed albums are saved in the internal NanoDB so startup is instant. Missing covers are automatically downloaded from the internet and cached offline.
				</div>
				<div class="m3-pill-row">
					<span class="m3-chip m3-chip-emerald">${state.nanoDbStats.processedAlbums} Albums Indexed</span>
					<span class="m3-chip">${state.nanoDbStats.metadataCovers} Metadata Covers</span>
					<span class="m3-chip">${state.nanoDbStats.internetCovers} Downloaded Offline</span>
				</div>
				<div style="display:flex;gap:10px;flex-wrap:wrap;">
					<button type="button" id="btnFetchInternetCovers" class="m3-btn-emerald">Download Missing Covers Offline</button>
					<button type="button" id="btnLogout" class="m3-btn-tonal">Sign Out (${state.user})</button>
				</div>
			</div>
		</div>
	`;

	// Bind Upload Song(s) & Upload Folder of Songs to Server
	document
		.getElementById("optUploadTargetFolder")
		?.addEventListener("change", (e) => {
			state.uploadTargetFolder = e.target.value;
		});
	document
		.getElementById("btnUploadSongsServer")
		?.addEventListener("click", () => {
			document.getElementById("serverUploadFilesInput").click();
		});
	document
		.getElementById("btnUploadAudiobooksServer")
		?.addEventListener("click", () => {
			document.getElementById("serverUploadAudiobookInput").click();
		});
	document
		.getElementById("btnUploadFolderServer")
		?.addEventListener("click", () => {
			document.getElementById("serverUploadFolderInput").click();
		});

	// Bind Gapless Toggle
	document
		.getElementById("btnToggleGapless")
		?.addEventListener("click", async () => {
			state.settings.gaplessPlayback = !state.settings.gaplessPlayback;
			renderOptionsTab();
			await api("/api/settings", {
				method: "PUT",
				body: { gaplessPlayback: state.settings.gaplessPlayback },
			}).catch(() => {});
		});

	// Bind Equalizer
	tabContentArea.querySelectorAll("[data-preset]").forEach((btn) => {
		btn.addEventListener("click", async () => {
			const key = btn.dataset.preset;
			const p = EQ_PRESETS[key];
			if (!p) return;
			state.settings.eqPreset = key;
			state.settings.preamp = p.preamp;
			state.settings.eqBands = [...p.bands];
			initAudioEngine();
			applyDspGains();
			renderOptionsTab();
			await api("/api/settings", {
				method: "PUT",
				body: { eqPreset: key, preamp: p.preamp, eqBands: p.bands },
			}).catch(() => {});
		});
	});

	document.getElementById("preampSlider")?.addEventListener("input", (e) => {
		state.settings.preamp = Number(e.target.value);
		document.getElementById("preampVal").textContent =
			`${state.settings.preamp}dB`;
		initAudioEngine();
		applyDspGains();
	});

	tabContentArea.querySelectorAll("[data-eq-band]").forEach((slider) => {
		slider.addEventListener("input", (e) => {
			const idx = Number(slider.dataset.eqBand);
			state.settings.eqBands[idx] = Number(e.target.value);
			document.getElementById(`eqVal-${idx}`).textContent =
				`${state.settings.eqBands[idx]}dB`;
			initAudioEngine();
			applyDspGains();
		});
	});

	// Bind Folders
	tabContentArea.querySelectorAll("[data-scan-mode]").forEach((btn) => {
		btn.addEventListener("click", async () => {
			const res = await api("/api/directories", {
				method: "POST",
				body: { scanMode: btn.dataset.scanMode },
			});
			if (res?.tracks) state.tracks = res.tracks;
			state.settings.scanMode = btn.dataset.scanMode;
			renderOptionsTab();
		});
	});

	document.getElementById("addDirBtn")?.addEventListener("click", async () => {
		const val = document.getElementById("newDirInput").value.trim();
		if (!val) return;
		const res = await api("/api/directories", {
			method: "POST",
			body: { action: "add", directoryPath: val },
		});
		if (res?.tracks) state.tracks = res.tracks;
		renderOptionsTab();
	});

	tabContentArea.querySelectorAll("[data-toggle-dir]").forEach((btn) => {
		btn.addEventListener("click", async () => {
			const res = await api("/api/directories", {
				method: "POST",
				body: { action: "toggle", directoryPath: btn.dataset.toggleDir },
			});
			if (res?.tracks) state.tracks = res.tracks;
			renderOptionsTab();
		});
	});

	tabContentArea.querySelectorAll("[data-remove-dir]").forEach((btn) => {
		btn.addEventListener("click", async () => {
			const res = await api("/api/directories", {
				method: "POST",
				body: { action: "remove", directoryPath: btn.dataset.removeDir },
			});
			if (res?.tracks) state.tracks = res.tracks;
			renderOptionsTab();
		});
	});

	document.getElementById("optOpenFilesBtn")?.addEventListener("click", () => {
		document.getElementById("hiddenFileInput").click();
	});
	document.getElementById("optOpenFolderBtn")?.addEventListener("click", () => {
		document.getElementById("hiddenFolderInput").click();
	});

	document
		.getElementById("btnFetchInternetCovers")
		?.addEventListener("click", async (e) => {
			e.currentTarget.textContent = "Downloading covers...";
			try {
				const res = await api("/api/nanodb/fetch-covers", { method: "POST" });
				if (res?.tracks) state.tracks = res.tracks;
				if (res?.nanoDbStats) state.nanoDbStats = res.nanoDbStats;
			} catch {}
			renderOptionsTab();
		});

	document.getElementById("btnLogout")?.addEventListener("click", async () => {
		await fetch("/api/logout", { method: "POST", credentials: "include" });
		localStorage.removeItem("musicx_token");
		window.location.href = "/login.html";
	});
}

// Stream raw binary File directly to /api/upload-stream with progress reporting
// (Handles multi-hundred-MB and multi-GB .m4b audiobooks and videos with zero base64 memory bloat!)
function streamUploadSingleFile(file, targetFolder, subfolder, onProgress) {
	return new Promise((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		xhr.open("POST", "/api/upload-stream", true);
		xhr.withCredentials = true;

		const token = localStorage.getItem("musicx_token");
		if (token) {
			xhr.setRequestHeader("Authorization", `Bearer ${token}`);
		}
		xhr.setRequestHeader("Content-Type", "application/octet-stream");
		xhr.setRequestHeader("x-filename", encodeURIComponent(file.name));
		xhr.setRequestHeader("x-folder", encodeURIComponent(targetFolder));
		xhr.setRequestHeader("x-subfolder", encodeURIComponent(subfolder || ""));

		xhr.upload.onprogress = (ev) => {
			if (ev.lengthComputable && onProgress) {
				onProgress(Math.round((ev.loaded / ev.total) * 100));
			}
		};

		xhr.onload = () => {
			if (xhr.status >= 200 && xhr.status < 300) {
				try {
					resolve(JSON.parse(xhr.responseText));
				} catch {
					resolve({ success: true });
				}
			} else {
				reject(new Error(`HTTP ${xhr.status}`));
			}
		};
		xhr.onerror = () => reject(new Error("Network error during upload"));
		xhr.send(file);
	});
}

// Upload Song-by-Song, M4B Audiobooks, Videos, OR an Entire Folder of Songs to the Server
async function uploadFilesToServer(
	fileList,
	forcedFolder = null,
	forcedSubfolder = null,
) {
	const validExts = new Set([
		".mp3",
		".m4a",
		".m4b",
		".aa",
		".aax",
		".flac",
		".wav",
		".ogg",
		".opus",
		".aac",
		".alac",
		".aiff",
		".mp4",
		".mkv",
		".webm",
		".mov",
		".m4v",
		".avi",
	]);
	const files = Array.from(fileList).filter((f) => {
		const ext = `.${f.name.split(".").pop().toLowerCase()}`;
		return (
			validExts.has(ext) ||
			f.type.startsWith("audio/") ||
			f.type.startsWith("video/")
		);
	});

	if (files.length === 0) {
		state.uploadStatusText = "No compatible audio, M4B, or video files found.";
		const statusEl = document.getElementById("uploadServerStatus");
		if (statusEl) statusEl.textContent = state.uploadStatusText;
		renderActiveTab();
		return;
	}

	let uploadedCount = 0;
	for (let i = 0; i < files.length; i++) {
		const file = files[i];
		const ext = `.${file.name.split(".").pop().toLowerCase()}`;
		const relPath = file.webkitRelativePath || "";
		const subfolder =
			forcedSubfolder !== null && forcedSubfolder !== ""
				? forcedSubfolder
				: relPath.includes("/")
					? relPath.split("/")[0]
					: "";

		let targetFolder = forcedFolder || state.uploadTargetFolder || "Music";
		if (ext === ".m4b" || ext === ".aa" || ext === ".aax") {
			targetFolder = "Audiobooks";
		} else if (
			[".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi"].includes(ext)
		) {
			targetFolder = "Videos";
		}

		const updateStatus = (pctText = "") => {
			state.uploadStatusText = `Uploading ${i + 1} / ${files.length}: ${file.name}${pctText}...`;
			const statusEl = document.getElementById("uploadServerStatus");
			if (statusEl) statusEl.textContent = state.uploadStatusText;
		};
		updateStatus(" (0%)");

		try {
			const res = await streamUploadSingleFile(
				file,
				targetFolder,
				subfolder,
				(pct) => updateStatus(` (${pct}%)`),
			);
			if (res?.track || res?.success) uploadedCount++;
		} catch (err) {
			state.uploadStatusText = `Upload error on ${file.name}: ${err.message}`;
		}
	}

	state.uploadStatusText = `Uploaded ${uploadedCount} of ${files.length} file(s) to server!`;
	try {
		const refreshed = await api("/api/library");
		if (refreshed?.tracks) state.tracks = refreshed.tracks;
		if (refreshed?.nanoDbStats) state.nanoDbStats = refreshed.nanoDbStats;
		if (state.openVideoFolder) {
			const folderRes = await api(
				`/api/videos/folders/${encodeURIComponent(state.openVideoFolder)}/tracks`,
			);
			if (Array.isArray(folderRes?.tracks)) {
				state.openVideoFolderTracks = folderRes.tracks;
			}
		}
	} catch {}
	renderActiveTab();
}

// Real M4B/MP4 chapter extraction for local browser files (Nero 'chpl' or QuickTime text track)
async function readLocalFileBytes(file, offset, length) {
	const end = Math.min(file.size, offset + length);
	return new Uint8Array(await file.slice(offset, end).arrayBuffer());
}

function mp4Boxes(bytes, start, end) {
	const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const boxes = [];
	let pos = start;
	while (pos + 8 <= end) {
		let size = dv.getUint32(pos);
		const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
		let header = 8;
		if (size === 1 && pos + 16 <= end) {
			size = dv.getUint32(pos + 8) * 4294967296 + dv.getUint32(pos + 12);
			header = 16;
		} else if (size === 0) {
			size = end - pos;
		}
		if (size < header || pos + size > end) break;
		boxes.push({ type, start: pos + header, end: pos + size });
		pos += size;
	}
	return boxes;
}

function mp4Child(bytes, box, path) {
	let cur = box;
	for (const type of path) {
		cur = mp4Boxes(bytes, cur.start, cur.end).find((b) => b.type === type);
		if (!cur) return null;
	}
	return cur;
}

function decodeChapterTitle(bytes) {
	const utf8 = new TextDecoder("utf-8").decode(bytes).replace(/\0/g, "").trim();
	if (!utf8.includes("�")) return utf8;
	return new TextDecoder("latin1").decode(bytes).replace(/\0/g, "").trim();
}

async function extractLocalMp4Chapters(file) {
	try {
		// 1. Walk top-level boxes to find 'moov' (often at the end of large .m4b files)
		let pos = 0;
		let moovInfo = null;
		while (pos + 8 <= file.size) {
			const hdr = await readLocalFileBytes(file, pos, 16);
			const dv = new DataView(hdr.buffer);
			let size = dv.getUint32(0);
			const type = String.fromCharCode(...hdr.subarray(4, 8));
			if (size === 1 && hdr.length >= 16) {
				size = dv.getUint32(8) * 4294967296 + dv.getUint32(12);
			} else if (size === 0) {
				size = file.size - pos;
			}
			if (type === "moov") {
				moovInfo = { offset: pos, size };
				break;
			}
			if (size < 8) break;
			pos += size;
		}
		if (!moovInfo || moovInfo.size > 32 * 1024 * 1024) return [];
		const moov = await readLocalFileBytes(file, moovInfo.offset, moovInfo.size);
		const dv = new DataView(moov.buffer);
		const root = mp4Boxes(moov, 0, moov.length).find((b) => b.type === "moov");
		if (!root) return [];

		// 2. Nero chapter list: moov/udta/chpl
		const chpl = mp4Child(moov, root, ["udta", "chpl"]);
		if (chpl) {
			const version = moov[chpl.start];
			let p = chpl.start + (version >= 1 ? 8 : 4);
			const count = moov[p++];
			const chapters = [];
			for (let i = 0; i < count && p + 9 <= chpl.end; i++) {
				const start100ns = dv.getUint32(p) * 4294967296 + dv.getUint32(p + 4);
				const len = moov[p + 8];
				p += 9;
				const title = decodeChapterTitle(moov.subarray(p, p + len));
				p += len;
				if (title) {
					chapters.push({
						index: chapters.length + 1,
						title,
						startSec: Math.max(0, Math.round(start100ns / 1e7)),
					});
				}
			}
			if (chapters.length > 0) return chapters;
		}

		// 3. QuickTime chapter text track: trak whose handler is 'text'
		for (const trak of mp4Boxes(moov, root.start, root.end)) {
			if (trak.type !== "trak") continue;
			const hdlr = mp4Child(moov, trak, ["mdia", "hdlr"]);
			if (!hdlr) continue;
			const handler = String.fromCharCode(
				...moov.subarray(hdlr.start + 8, hdlr.start + 12),
			);
			if (handler !== "text" && handler !== "sbtl") continue;
			const mdhd = mp4Child(moov, trak, ["mdia", "mdhd"]);
			const stbl = mp4Child(moov, trak, ["mdia", "minf", "stbl"]);
			if (!mdhd || !stbl) continue;
			const timescale = dv.getUint32(
				mdhd.start + (moov[mdhd.start] === 1 ? 20 : 12),
			);
			const kids = Object.fromEntries(
				mp4Boxes(moov, stbl.start, stbl.end).map((b) => [b.type, b]),
			);
			if (!kids.stts || !kids.stsz || !kids.stsc) continue;
			const durations = [];
			for (let i = 0, n = dv.getUint32(kids.stts.start + 4); i < n; i++) {
				const at = kids.stts.start + 8 + i * 8;
				const cnt = dv.getUint32(at);
				for (let k = 0; k < cnt && durations.length < 5000; k++) {
					durations.push(dv.getUint32(at + 4));
				}
			}
			const uniform = dv.getUint32(kids.stsz.start + 4);
			const sampleCount = dv.getUint32(kids.stsz.start + 8);
			const sizes = [];
			for (let i = 0; i < sampleCount && i < 5000; i++) {
				sizes.push(uniform || dv.getUint32(kids.stsz.start + 12 + i * 4));
			}
			const chunkOffsets = [];
			if (kids.stco) {
				for (let i = 0, n = dv.getUint32(kids.stco.start + 4); i < n; i++) {
					chunkOffsets.push(dv.getUint32(kids.stco.start + 8 + i * 4));
				}
			} else if (kids.co64) {
				for (let i = 0, n = dv.getUint32(kids.co64.start + 4); i < n; i++) {
					const at = kids.co64.start + 8 + i * 8;
					chunkOffsets.push(
						dv.getUint32(at) * 4294967296 + dv.getUint32(at + 4),
					);
				}
			}
			const stsc = [];
			for (let i = 0, n = dv.getUint32(kids.stsc.start + 4); i < n; i++) {
				const at = kids.stsc.start + 8 + i * 12;
				stsc.push({ first: dv.getUint32(at), spc: dv.getUint32(at + 4) });
			}
			const offsets = [];
			let si = 0;
			chunkOffsets.forEach((chunkOff, ci) => {
				let spc = 1;
				for (const e of stsc) if (ci + 1 >= e.first) spc = e.spc;
				let off = chunkOff;
				for (let k = 0; k < spc && si < sizes.length; k++) {
					offsets.push(off);
					off += sizes[si++];
				}
			});
			const chapters = [];
			let ticks = 0;
			for (let i = 0; i < offsets.length; i++) {
				const startSec = timescale ? Math.round(ticks / timescale) : 0;
				ticks += durations[i] || 0;
				const sample = await readLocalFileBytes(
					file,
					offsets[i],
					Math.min(sizes[i] || 256, 1024),
				);
				if (sample.length < 2) continue;
				const len = (sample[0] << 8) | sample[1];
				const title = decodeChapterTitle(sample.subarray(2, 2 + len));
				if (title)
					chapters.push({ index: chapters.length + 1, title, startSec });
			}
			if (chapters.length > 0) return chapters;
		}
	} catch (err) {
		console.warn("Chapter extraction failed:", err);
	}
	return [];
}

// Local browser playback without uploading
async function ingestLocalFiles(fileList) {
	const added = [];
	for (const file of Array.from(fileList)) {
		const ext = `.${file.name.split(".").pop().toLowerCase()}`;
		const isAudiobook = ext === ".m4b" || ext === ".aa" || ext === ".aax";
		const isVideo =
			file.type.startsWith("video/") ||
			[".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v"].includes(ext);
		const isAudio =
			file.type.startsWith("audio/") ||
			[
				".mp3",
				".m4a",
				".flac",
				".wav",
				".ogg",
				".opus",
				".aac",
				".alac",
				".aiff",
			].includes(ext);
		if (!isAudiobook && !isVideo && !isAudio) continue;

		const id = `local-${file.name}-${file.size}`;
		const title = file.name.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ");
		const relPath = file.webkitRelativePath || file.name;
		const folderName = relPath.includes("/")
			? relPath.split("/")[0]
			: "Local Memory";
		const mediaType = isAudiobook ? "audiobook" : isVideo ? "video" : "music";
		const leadingMatch = title.match(/^(\d{1,3})(?:\s*[-_.)]|\s+)/);
		const trackNumber = leadingMatch
			? Number.parseInt(leadingMatch[1], 10) || 0
			: 0;

		added.push({
			id,
			filename: file.name,
			title,
			artist: isAudiobook ? "M4B Audiobook" : "Local Memory",
			album: isAudiobook ? title : folderName,
			trackNumber,
			discNumber: 1,
			format: ext.replace(".", "").toUpperCase(),
			ext,
			mediaType,
			coverUri: generateFallbackCoverSvg({
				title,
				artist: folderName,
				album: title,
				mediaType,
			}),
			coverSource: "generated",
			folderName,
			streamUrl: URL.createObjectURL(file),
			isLocal: true,
			progress: { positionSec: 0, durationSec: 0, bookmarks: [], speed: 1 },
			chapters: isAudiobook ? await extractLocalMp4Chapters(file) : [],
		});
	}

	if (added.length > 0) {
		const sortedAdded = sortAlbumTracks(added);
		state.localTracks = [...sortedAdded, ...state.localTracks];
		state.activeTab = "musics";
		renderActiveTab();
		selectTrack(sortedAdded[0], true, sortedAdded);
	}
}

// ============================================================================
// USER ANNUAL LISTENING STATS MODAL (SYNCED WITH NANODB, MULTI-YEAR HISTORY)
// ============================================================================
const userStatsModalEl = document.getElementById("userStatsModal");
const statsModalState = {
	selectedYear: new Date().getFullYear(),
	moreOpen: false,
	lastStats: null,
};

function renderYearSelector(stats) {
	const currentYear = Number(stats?.currentYear) || new Date().getFullYear();
	const selectedYear = Number(stats?.year) || currentYear;
	const recentYears =
		Array.isArray(stats?.recentYears) && stats.recentYears.length > 0
			? stats.recentYears
			: [currentYear];
	const olderYears = Array.isArray(stats?.olderYears) ? stats.olderYears : [];

	const hasOlderYears = olderYears.length > 0;
	const selectedIsOlder = olderYears.includes(selectedYear);
	if (selectedIsOlder) statsModalState.moreOpen = true;
	if (!hasOlderYears) statsModalState.moreOpen = false;

	const pillsEl = document.getElementById("statsYearPills");
	const trayEl = document.getElementById("statsOlderYearsTray");

	if (pillsEl) {
		const pillsHtml = recentYears
			.map(
				(y) => `
			<button type="button" class="m3-year-pill ${y === selectedYear ? "active" : ""}" data-stats-year="${y}" role="tab" aria-selected="${y === selectedYear}">
				${y}
			</button>
		`,
			)
			.join("");
		const moreBtnHtml = hasOlderYears
			? `
			<button type="button" id="statsMoreYearsBtn" class="m3-year-pill m3-year-pill-more ${statsModalState.moreOpen || selectedIsOlder ? "open" : ""}" aria-expanded="${statsModalState.moreOpen}">
				More ${statsModalState.moreOpen ? "▴" : "▾"}
			</button>
		`
			: "";
		pillsEl.innerHTML = `${pillsHtml}${moreBtnHtml}`;

		pillsEl.querySelectorAll("[data-stats-year]").forEach((btn) => {
			btn.addEventListener("click", () => {
				const yr = Number(btn.dataset.statsYear);
				if (yr) selectStatsYear(yr);
			});
		});

		document
			.getElementById("statsMoreYearsBtn")
			?.addEventListener("click", () => {
				statsModalState.moreOpen = !statsModalState.moreOpen;
				renderYearSelector(statsModalState.lastStats || stats);
			});
	}

	if (trayEl) {
		trayEl.classList.toggle("hidden", !statsModalState.moreOpen);
		trayEl.innerHTML = olderYears
			.map(
				(y) => `
			<button type="button" class="m3-year-pill ${y === selectedYear ? "active" : ""}" data-stats-year="${y}" role="tab" aria-selected="${y === selectedYear}">
				${y}
			</button>
		`,
			)
			.join("");
		trayEl.querySelectorAll("[data-stats-year]").forEach((btn) => {
			btn.addEventListener("click", () => {
				const yr = Number(btn.dataset.statsYear);
				if (yr) selectStatsYear(yr);
			});
		});
	}
}

function renderUserStatsModal(stats) {
	statsModalState.lastStats = stats;
	const currentYear = Number(stats?.currentYear) || new Date().getFullYear();
	const year = Number(stats?.year) || currentYear;
	const isCurrentYear = year === currentYear;
	const musicMinutes = Number(stats?.musicMinutes || 0);
	const audiobookMinutes = Number(stats?.audiobookMinutes || 0);
	const musicPlays = Number(stats?.musicPlays || 0);
	const audiobookPlays = Number(stats?.audiobookPlays || 0);
	const topArtists = Array.isArray(stats?.topArtists) ? stats.topArtists : [];

	renderYearSelector(stats);

	const musicMinEl = document.getElementById("statsMusicMinutes");
	if (musicMinEl) musicMinEl.textContent = musicMinutes.toLocaleString();

	const musicPlaysEl = document.getElementById("statsMusicPlays");
	if (musicPlaysEl) {
		musicPlaysEl.textContent = `${musicPlays.toLocaleString()} ${musicPlays === 1 ? "play" : "plays"} in ${year}`;
	}

	const bookMinEl = document.getElementById("statsAudiobookMinutes");
	if (bookMinEl) bookMinEl.textContent = audiobookMinutes.toLocaleString();

	const bookPlaysEl = document.getElementById("statsAudiobookPlays");
	if (bookPlaysEl) {
		bookPlaysEl.textContent = `${audiobookPlays.toLocaleString()} ${audiobookPlays === 1 ? "play" : "plays"} in ${year}`;
	}

	const headingEl = document.getElementById("statsTopArtistsHeading");
	if (headingEl) headingEl.textContent = `Top 3 Artists · ${year}`;

	const listEl = document.getElementById("statsTopArtistsList");
	if (listEl) {
		if (topArtists.length === 0) {
			listEl.innerHTML = `<div class="m3-stats-empty">${isCurrentYear ? `Play some musics to see your Top 3 artists for ${year}.` : `No music listening history recorded for ${year}.`}</div>`;
		} else {
			listEl.innerHTML = topArtists
				.map(
					(a) => `
				<div class="m3-artist-rank-row">
					<span class="m3-artist-rank-num ${a.rank === 1 ? "top-one" : ""}">#${a.rank}</span>
					<img src="${a.imageUri}" class="m3-artist-avatar" alt="${escapeHtml(a.name)}" loading="lazy" />
					<div class="m3-artist-rank-info">
						<div class="m3-artist-rank-name">${escapeHtml(a.name)}</div>
						<div class="m3-artist-rank-meta">${Number(a.minutes || 0).toLocaleString()} min • ${Number(a.plays || 0).toLocaleString()} ${a.plays === 1 ? "play" : "plays"}</div>
					</div>
				</div>
			`,
				)
				.join("");
		}
	}

	const footerEl = document.getElementById("statsResetCaption");
	if (footerEl) {
		footerEl.textContent = isCurrentYear
			? `Since Jan 1, ${year} • Resets Jan 1, ${year + 1} • Synced`
			: `Jan 1 – Dec 31, ${year} • Historical archive • Synced`;
	}
}

async function selectStatsYear(year) {
	statsModalState.selectedYear = year;
	try {
		const stats = await api(`/api/stats?year=${encodeURIComponent(year)}`);
		if (statsModalState.selectedYear === year) {
			renderUserStatsModal(stats);
		}
	} catch {}
}

async function openUserStatsModal() {
	const currentYear = new Date().getFullYear();
	statsModalState.selectedYear = currentYear;
	statsModalState.moreOpen = false;
	userStatsModalEl?.classList.remove("hidden");
	try {
		await flushListenStats({ event: "progress", minSec: 1 });
		const stats = await api(`/api/stats?year=${currentYear}`);
		if (statsModalState.selectedYear === currentYear) {
			renderUserStatsModal(stats);
		}
	} catch {}
}

function closeUserStatsModal() {
	userStatsModalEl?.classList.add("hidden");
}

document
	.getElementById("userProfileBtn")
	?.addEventListener("click", openUserStatsModal);
document
	.getElementById("closeUserStatsBtn")
	?.addEventListener("click", closeUserStatsModal);
userStatsModalEl?.addEventListener("click", (e) => {
	if (e.target === userStatsModalEl) closeUserStatsModal();
});
document.addEventListener("keydown", (e) => {
	if (
		e.key === "Escape" &&
		userStatsModalEl &&
		!userStatsModalEl.classList.contains("hidden")
	) {
		closeUserStatsModal();
	}
});

// ============================================================================
// PIN PASSWORD MODAL FOR PROTECTED VIDEO FOLDERS
// ============================================================================
const pinModalEl = document.getElementById("pinModal");
const pinDotsEl = document.getElementById("pinDots");
const pinErrorEl = document.getElementById("pinError");
const pinTitleEl = document.getElementById("pinModalTitle");
const pinState = {
	folder: null,
	value: "",
	submitting: false,
};

function renderPinDots() {
	const dots = pinDotsEl?.querySelectorAll(".m3-pin-dot") || [];
	dots.forEach((dot, idx) => {
		dot.classList.toggle("filled", idx < pinState.value.length);
	});
}

function openPinModal(folderName) {
	pinState.folder = folderName;
	pinState.value = "";
	pinState.submitting = false;
	if (pinTitleEl) pinTitleEl.textContent = folderName;
	if (pinErrorEl) pinErrorEl.textContent = "";
	pinDotsEl?.classList.remove("error", "shake");
	renderPinDots();
	pinModalEl?.classList.remove("hidden");
}

function closePinModal() {
	pinState.folder = null;
	pinState.value = "";
	pinState.submitting = false;
	pinModalEl?.classList.add("hidden");
}

async function submitPinEntry() {
	if (pinState.submitting || !pinState.folder) return;
	pinState.submitting = true;
	const targetFolder = pinState.folder;
	const pin = pinState.value;
	try {
		const res = await api(
			`/api/videos/folders/${encodeURIComponent(targetFolder)}/unlock`,
			{
				method: "POST",
				body: { pin },
			},
		);
		if (res?.success) {
			closePinModal();
			state.openVideoFolder = res.folder || targetFolder;
			state.openVideoFolderTracks = Array.isArray(res.tracks) ? res.tracks : [];
			renderActiveTab();
			return;
		}
		throw new Error(res?.error || "Incorrect PIN");
	} catch (err) {
		if (pinErrorEl) pinErrorEl.textContent = err?.message || "Incorrect PIN";
		pinDotsEl?.classList.add("error", "shake");
		setTimeout(() => {
			pinState.value = "";
			pinState.submitting = false;
			pinDotsEl?.classList.remove("error", "shake");
			renderPinDots();
		}, 480);
	}
}

function appendPinDigit(digit) {
	if (pinState.submitting || !pinState.folder) return;
	if (pinState.value.length >= 4) return;
	pinState.value += String(digit);
	if (pinErrorEl) pinErrorEl.textContent = "";
	pinDotsEl?.classList.remove("error", "shake");
	renderPinDots();
	if (pinState.value.length === 4) {
		submitPinEntry();
	}
}

document.querySelectorAll("[data-pin-digit]").forEach((btn) => {
	btn.addEventListener("click", () => {
		appendPinDigit(btn.dataset.pinDigit);
	});
});
document.getElementById("pinClearBtn")?.addEventListener("click", () => {
	if (pinState.submitting) return;
	pinState.value = "";
	if (pinErrorEl) pinErrorEl.textContent = "";
	renderPinDots();
});
document.getElementById("pinBackspaceBtn")?.addEventListener("click", () => {
	if (pinState.submitting) return;
	pinState.value = pinState.value.slice(0, -1);
	if (pinErrorEl) pinErrorEl.textContent = "";
	renderPinDots();
});
document.getElementById("pinCancelBtn")?.addEventListener("click", () => {
	closePinModal();
});
pinModalEl?.addEventListener("click", (e) => {
	if (e.target === pinModalEl) closePinModal();
});
document.addEventListener("keydown", (e) => {
	if (!pinModalEl || pinModalEl.classList.contains("hidden")) return;
	if (e.key >= "0" && e.key <= "9") {
		e.preventDefault();
		appendPinDigit(e.key);
	} else if (e.key === "Backspace") {
		e.preventDefault();
		if (!pinState.submitting) {
			pinState.value = pinState.value.slice(0, -1);
			if (pinErrorEl) pinErrorEl.textContent = "";
			renderPinDots();
		}
	} else if (e.key === "Escape") {
		e.preventDefault();
		closePinModal();
	}
});

// ============================================================================
// UI EVENT BINDINGS
// ============================================================================
document.querySelectorAll(".m3-dock-item").forEach((btn) => {
	btn.addEventListener("click", () => {
		if (btn.dataset.tab !== "videos" && state.openVideoFolder) {
			state.openVideoFolder = null;
			state.openVideoFolderTracks = [];
		}
		state.activeTab = btn.dataset.tab;
		renderActiveTab();
	});
});

document.getElementById("searchInput").addEventListener("input", (e) => {
	state.searchQuery = e.target.value;
	renderActiveTab();
});

document
	.getElementById("btnPlayPause")
	.addEventListener("click", togglePlayPause);
document
	.getElementById("npPlayPauseBtn")
	.addEventListener("click", togglePlayPause);
document
	.getElementById("btnPrev")
	.addEventListener("click", () => playNext(-1));
document
	.getElementById("npPrevBtn")
	.addEventListener("click", () => playNext(-1));
document.getElementById("btnNext").addEventListener("click", () => playNext(1));
document
	.getElementById("npNextBtn")
	.addEventListener("click", () => playNext(1));

document.getElementById("npSeekSlider").addEventListener("input", (e) => {
	const el = activeMediaElement();
	const dur = el.duration || 0;
	if (dur > 0) el.currentTime = (Number(e.target.value) / 100) * dur;
});

document
	.getElementById("miniPlayerExpandArea")
	.addEventListener("click", () => {
		document.getElementById("nowPlayingModal").classList.remove("hidden");
	});
document.getElementById("closeNowPlayingBtn").addEventListener("click", () => {
	setLyricsMode(false);
	document.getElementById("nowPlayingModal").classList.add("hidden");
});
document
	.getElementById("npFavoriteBtn")
	.addEventListener("click", () => toggleFavorite(state.currentTrack));

// ============================================================================
// PLAYLIST MODALS & HELPERS (WEB)
// ============================================================================
function renderPlaylistCoverHtml(plTracks = [], large = false) {
	const sizeCls = large ? " large" : "";
	const unique = [];
	const seen = new Set();
	for (const tr of plTracks) {
		if (tr?.coverUri && !seen.has(tr.coverUri)) {
			seen.add(tr.coverUri);
			unique.push(tr.coverUri);
			if (unique.length === 4) break;
		}
	}
	if (unique.length === 0) {
		return `<div class="m3-playlist-cover-empty${sizeCls}">
			<svg viewBox="0 0 24 24" width="${large ? 34 : 22}" height="${large ? 34 : 22}" fill="none" aria-hidden="true">
				<line x1="4" y1="7" x2="15" y2="7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
				<line x1="4" y1="12" x2="15" y2="12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
				<line x1="4" y1="17" x2="11" y2="17" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
				<path d="M17.5 16.5V10.5L21 9.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
				<circle cx="15.8" cy="17" r="2.1" fill="currentColor"/>
			</svg>
		</div>`;
	}
	if (unique.length < 4) {
		return `<img src="${unique[0]}" class="m3-playlist-cover-single${sizeCls}" alt="Playlist cover" loading="lazy" />`;
	}
	return `<div class="m3-playlist-cover-collage${sizeCls}">${unique
		.map((u) => `<img src="${u}" alt="" loading="lazy" />`)
		.join("")}</div>`;
}

const playlistModalEl = document.getElementById("playlistModal");
const playlistModalState = {
	mode: "create", // "create" | "edit" | "addSongs"
	targetId: null,
	selectedIds: new Set(),
	search: "",
};

function renderPlaylistSongPicker() {
	const listEl = document.getElementById("playlistSongPickerList");
	const countEl = document.getElementById("playlistSelectedCount");
	if (!listEl) return;
	if (countEl) {
		countEl.textContent = `Select songs (${playlistModalState.selectedIds.size} selected)`;
	}
	const q = playlistModalState.search.trim().toLowerCase();
	const songs = [...state.localTracks, ...state.tracks]
		.filter(isMusicOnlyTrack)
		.filter(
			(tr) =>
				!q ||
				tr.title.toLowerCase().includes(q) ||
				tr.artist.toLowerCase().includes(q) ||
				tr.album.toLowerCase().includes(q),
		);

	if (songs.length === 0) {
		listEl.innerHTML = `<div style="text-align:center;padding:20px;color:var(--md-sys-color-on-surface-variant);font-size:13.5px;">No matching songs found.</div>`;
		return;
	}

	listEl.innerHTML = songs
		.map((tr) => {
			const checked = playlistModalState.selectedIds.has(tr.id);
			const coverUri =
				tr.coverUri ||
				generateFallbackCoverSvg({
					title: tr.title,
					artist: tr.artist,
					album: tr.album,
					mediaType: tr.mediaType,
				});
			return `
			<button type="button" class="m3-picker-row ${checked ? "checked" : ""}" data-pick-song="${tr.id}">
				<span class="m3-picker-check">${checked ? "✓" : ""}</span>
				<img src="${coverUri}" class="m3-picker-cover" alt="" loading="lazy" />
				<div style="min-width:0;flex:1;">
					<div class="m3-track-title" style="font-size:14px;">${escapeHtml(tr.title)}</div>
					<div class="m3-track-sub" style="font-size:12px;">${escapeHtml(tr.artist)} • ${escapeHtml(tr.album)}</div>
				</div>
			</button>`;
		})
		.join("");

	listEl.querySelectorAll("[data-pick-song]").forEach((btn) => {
		btn.addEventListener("click", () => {
			const id = btn.dataset.pickSong;
			if (playlistModalState.selectedIds.has(id)) {
				playlistModalState.selectedIds.delete(id);
			} else {
				playlistModalState.selectedIds.add(id);
			}
			renderPlaylistSongPicker();
		});
	});
}

function openPlaylistModal({
	mode = "create",
	playlist = null,
	initialTrackIds = [],
} = {}) {
	playlistModalState.mode = mode;
	playlistModalState.targetId = playlist?.id || null;
	playlistModalState.selectedIds = new Set(
		playlist ? playlist.trackIds || [] : initialTrackIds,
	);
	playlistModalState.search = "";

	const titleEl = document.getElementById("playlistModalTitle");
	const nameWrap = document.getElementById("playlistNameFieldWrap");
	const nameInput = document.getElementById("playlistNameInput");
	const searchInput = document.getElementById("playlistSongSearchInput");
	const saveBtn = document.getElementById("savePlaylistModalBtn");

	if (titleEl) {
		titleEl.textContent =
			mode === "create"
				? "Create Playlist"
				: mode === "edit"
					? "Edit Playlist"
					: "Add Songs";
	}
	if (nameWrap) nameWrap.classList.toggle("hidden", mode === "addSongs");
	if (nameInput) nameInput.value = playlist?.name || "";
	if (searchInput) searchInput.value = "";
	if (saveBtn) {
		saveBtn.textContent =
			mode === "create" ? "Create Playlist" : "Save Changes";
	}

	renderPlaylistSongPicker();
	playlistModalEl?.classList.remove("hidden");
	if (mode !== "addSongs") setTimeout(() => nameInput?.focus(), 60);
}

function closePlaylistModal() {
	playlistModalEl?.classList.add("hidden");
}

document
	.getElementById("closePlaylistModalBtn")
	?.addEventListener("click", closePlaylistModal);
document
	.getElementById("cancelPlaylistModalBtn")
	?.addEventListener("click", closePlaylistModal);
playlistModalEl?.addEventListener("click", (e) => {
	if (e.target === playlistModalEl) closePlaylistModal();
});
document
	.getElementById("playlistSongSearchInput")
	?.addEventListener("input", (e) => {
		playlistModalState.search = e.target.value || "";
		renderPlaylistSongPicker();
	});

document
	.getElementById("savePlaylistModalBtn")
	?.addEventListener("click", async () => {
		const nameInput = document.getElementById("playlistNameInput");
		const name = String(nameInput?.value || "").trim();
		if (playlistModalState.mode !== "addSongs" && !name) {
			nameInput?.focus();
			return;
		}
		const trackIds = [...playlistModalState.selectedIds];
		try {
			if (playlistModalState.mode === "create") {
				const res = await api("/api/playlists", {
					method: "POST",
					body: { name, trackIds },
				});
				if (Array.isArray(res?.playlists)) state.playlists = res.playlists;
				state.activeTab = "musics";
				state.musicsSubTab = "playlists";
				if (res?.playlist?.id) state.openPlaylistId = res.playlist.id;
			} else if (playlistModalState.targetId) {
				const body =
					playlistModalState.mode === "addSongs"
						? { trackIds }
						: { name, trackIds };
				const res = await api(
					`/api/playlists/${encodeURIComponent(playlistModalState.targetId)}`,
					{ method: "PUT", body },
				);
				if (Array.isArray(res?.playlists)) state.playlists = res.playlists;
			}
			closePlaylistModal();
			renderActiveTab();
		} catch (err) {
			alert(`Failed to save playlist: ${err.message}`);
		}
	});

const addToPlaylistModalEl = document.getElementById("addToPlaylistModal");
let addToPlaylistTargetTrack = null;

function openAddToPlaylistModal(track) {
	if (!track) return;
	addToPlaylistTargetTrack = track;
	renderAddToPlaylistList();
	addToPlaylistModalEl?.classList.remove("hidden");
}

function closeAddToPlaylistModal() {
	addToPlaylistModalEl?.classList.add("hidden");
	addToPlaylistTargetTrack = null;
}

function renderAddToPlaylistList() {
	const listEl = document.getElementById("addToPlaylistList");
	if (!listEl || !addToPlaylistTargetTrack) return;
	const allTracksById = new Map(
		[...state.localTracks, ...state.tracks].map((tr) => [tr.id, tr]),
	);
	if (state.playlists.length === 0) {
		listEl.innerHTML = `<div style="text-align:center;padding:22px;color:var(--md-sys-color-on-surface-variant);font-size:13.5px;">No playlists yet. Click "+ New Playlist with This Song" above.</div>`;
		return;
	}
	listEl.innerHTML = state.playlists
		.map((pl) => {
			const checked = (pl.trackIds || []).includes(addToPlaylistTargetTrack.id);
			const plTracks = (pl.trackIds || [])
				.map((id) => allTracksById.get(id))
				.filter(Boolean);
			return `
			<button type="button" class="m3-picker-row ${checked ? "checked" : ""}" data-toggle-track-pl="${pl.id}">
				<span class="m3-picker-check">${checked ? "✓" : ""}</span>
				<div style="min-width:0;flex:1;">
					<div class="m3-track-title" style="font-size:14.5px;">${escapeHtml(pl.name)}</div>
					<div class="m3-track-sub" style="font-size:12px;">${plTracks.length} ${plTracks.length === 1 ? "song" : "songs"}</div>
				</div>
			</button>`;
		})
		.join("");

	listEl.querySelectorAll("[data-toggle-track-pl]").forEach((btn) => {
		btn.addEventListener("click", async () => {
			const plId = btn.dataset.toggleTrackPl;
			const pl = state.playlists.find((p) => p.id === plId);
			if (!pl || !addToPlaylistTargetTrack) return;
			const inPl = (pl.trackIds || []).includes(addToPlaylistTargetTrack.id);
			try {
				const res = inPl
					? await api(
							`/api/playlists/${encodeURIComponent(plId)}/tracks/${encodeURIComponent(addToPlaylistTargetTrack.id)}`,
							{ method: "DELETE" },
						)
					: await api(`/api/playlists/${encodeURIComponent(plId)}/tracks`, {
							method: "POST",
							body: { trackIds: [addToPlaylistTargetTrack.id] },
						});
				if (Array.isArray(res?.playlists)) state.playlists = res.playlists;
				renderAddToPlaylistList();
				if (
					state.activeTab === "musics" &&
					state.musicsSubTab === "playlists"
				) {
					renderActiveTab();
				}
			} catch {}
		});
	});
}

document
	.getElementById("closeAddToPlaylistBtn")
	?.addEventListener("click", closeAddToPlaylistModal);
addToPlaylistModalEl?.addEventListener("click", (e) => {
	if (e.target === addToPlaylistModalEl) closeAddToPlaylistModal();
});
document
	.getElementById("newPlaylistFromTrackBtn")
	?.addEventListener("click", () => {
		const tid = addToPlaylistTargetTrack?.id;
		closeAddToPlaylistModal();
		setLyricsMode(false);
		document.getElementById("nowPlayingModal")?.classList.add("hidden");
		openPlaylistModal({ mode: "create", initialTrackIds: tid ? [tid] : [] });
	});

// ============================================================================
// APPLE MUSIC-STYLE LIVE LYRICS ENGINE (WEB)
// ============================================================================
let lyricsLoadedTrackId = null;
let lyricsScrollResumeTimer = null;

function setLyricsMode(enabled) {
	const modal = document.getElementById("nowPlayingModal");
	const lyricsView = document.getElementById("npLyricsView");
	const next = Boolean(enabled && isMusicOnlyTrack(state.currentTrack));
	state.lyricsMode = next;
	modal?.classList.toggle("lyrics-mode", next);
	lyricsView?.classList.toggle("hidden", !next);
	if (next) {
		state.lyricsActiveIndex = -1;
		state.lyricsUserScrolling = false;
		loadLyricsForCurrentTrack();
	}
}

function renderLyricsStage(data, { loading = false, error = false } = {}) {
	const scrollEl = document.getElementById("npLyricsScroll");
	if (!scrollEl) return;

	if (loading) {
		scrollEl.innerHTML = `<div class="m3-lyrics-state">
			<div class="m3-lyrics-dots"><span></span><span></span><span></span></div>
			<div class="m3-lyrics-state-sub">Downloading lyrics…</div>
		</div>`;
		return;
	}

	if (error || !data?.found) {
		scrollEl.innerHTML = `<div class="m3-lyrics-state">
			<div class="m3-lyrics-state-title">Lyrics Unavailable</div>
			<div class="m3-lyrics-state-sub">We couldn't find lyrics for "${escapeHtml(state.currentTrack?.title || "")}" right now.</div>
			<button type="button" id="npLyricsRetryBtn" class="m3-np-action-chip" style="margin-top:10px;">Try Again</button>
		</div>`;
		document
			.getElementById("npLyricsRetryBtn")
			?.addEventListener("click", () => loadLyricsForCurrentTrack(true));
		return;
	}

	if (data.instrumental) {
		scrollEl.innerHTML = `<div class="m3-lyrics-state">
			<div class="m3-lyrics-dots"><span></span><span></span><span></span></div>
			<div class="m3-lyrics-state-title">Instrumental</div>
			<div class="m3-lyrics-state-sub">Enjoy the music — this track has no vocals.</div>
		</div>`;
		return;
	}

	if (data.synced && Array.isArray(data.lines) && data.lines.length > 0) {
		const linesHtml = data.lines
			.map((line, idx) =>
				line.text
					? `<button type="button" class="m3-lyric-line" data-lyric-idx="${idx}" data-lyric-time="${line.timeSec}">${escapeHtml(line.text)}</button>`
					: `<div class="m3-lyric-line m3-lyric-break" data-lyric-idx="${idx}" data-lyric-time="${line.timeSec}"><div class="m3-lyrics-dots"><span></span><span></span><span></span></div></div>`,
			)
			.join("");
		scrollEl.innerHTML = `${linesHtml}<div class="m3-lyrics-credit">Synced lyrics · Click any line to jump</div>`;
		scrollEl.querySelectorAll("[data-lyric-time]").forEach((btn) => {
			btn.addEventListener("click", () => {
				const seekSec = Number(btn.dataset.lyricTime) || 0;
				const el = activeMediaElement();
				el.currentTime = seekSec;
				state.lyricsUserScrolling = false;
				state.lyricsActiveIndex = -1;
				if (el.paused) togglePlayPause();
				updateActiveLyricLine(seekSec);
			});
		});
		state.lyricsActiveIndex = -1;
		updateActiveLyricLine(activeMediaElement().currentTime || 0);
		return;
	}

	const plainHtml = (data.plainLines || [])
		.map((line) =>
			line
				? `<div class="m3-lyric-line plain">${escapeHtml(line)}</div>`
				: `<div class="m3-lyric-spacer"></div>`,
		)
		.join("");
	scrollEl.innerHTML = `${plainHtml}<div class="m3-lyrics-credit">Lyrics · Scroll to read</div>`;
}

async function loadLyricsForCurrentTrack(refresh = false) {
	const t = state.currentTrack;
	if (!t || !isMusicOnlyTrack(t)) return;
	lyricsLoadedTrackId = t.id;

	if (!refresh && state.lyricsCache[t.id]?.found) {
		renderLyricsStage(state.lyricsCache[t.id]);
		return;
	}

	renderLyricsStage(null, { loading: true });
	try {
		const qs = new URLSearchParams();
		if (t.title) qs.set("title", t.title);
		if (t.artist) qs.set("artist", t.artist);
		if (t.album) qs.set("album", t.album);
		const dur = audioEl.duration || t.progress?.durationSec || 0;
		if (Number.isFinite(dur) && dur > 0)
			qs.set("duration", String(Math.round(dur)));
		if (refresh) qs.set("refresh", "1");

		const data = await api(
			`/api/lyrics/${encodeURIComponent(t.id)}?${qs.toString()}`,
		);
		if (data?.found || !state.lyricsCache[t.id]?.found) {
			state.lyricsCache[t.id] = data;
			if (data?.found) {
				try {
					localStorage.setItem(
						"musicx:lyrics_db",
						JSON.stringify(state.lyricsCache),
					);
				} catch {}
			}
		}
		if (state.currentTrack?.id === t.id && state.lyricsMode) {
			renderLyricsStage(data);
		}
	} catch {
		if (state.currentTrack?.id === t.id && state.lyricsMode) {
			renderLyricsStage(null, { error: true });
		}
	}
}

function updateActiveLyricLine(curSec) {
	if (!state.lyricsMode || !state.currentTrack) return;
	const data = state.lyricsCache[state.currentTrack.id];
	if (!data?.synced || !Array.isArray(data.lines) || data.lines.length === 0) {
		return;
	}
	const tSec = curSec + 0.15;
	let nextIdx = -1;
	for (let i = 0; i < data.lines.length; i++) {
		if (tSec >= data.lines[i].timeSec) nextIdx = i;
		else break;
	}
	if (nextIdx === state.lyricsActiveIndex) return;
	state.lyricsActiveIndex = nextIdx;

	const scrollEl = document.getElementById("npLyricsScroll");
	if (!scrollEl) return;
	let activeEl = null;
	scrollEl.querySelectorAll("[data-lyric-idx]").forEach((el) => {
		const idx = Number(el.dataset.lyricIdx);
		const isActive = idx === nextIdx;
		const isPast = nextIdx >= 0 && idx < nextIdx;
		el.classList.toggle("active", isActive);
		el.classList.toggle("past", isPast);
		if (isActive) activeEl = el;
	});

	if (activeEl && !state.lyricsUserScrolling) {
		activeEl.scrollIntoView({ behavior: "smooth", block: "center" });
	}
}

document.getElementById("npLyricsScroll")?.addEventListener(
	"wheel",
	() => {
		state.lyricsUserScrolling = true;
		clearTimeout(lyricsScrollResumeTimer);
		lyricsScrollResumeTimer = setTimeout(() => {
			state.lyricsUserScrolling = false;
		}, 4000);
	},
	{ passive: true },
);
document.getElementById("npLyricsScroll")?.addEventListener(
	"touchstart",
	() => {
		state.lyricsUserScrolling = true;
		clearTimeout(lyricsScrollResumeTimer);
		lyricsScrollResumeTimer = setTimeout(() => {
			state.lyricsUserScrolling = false;
		}, 4000);
	},
	{ passive: true },
);

document
	.getElementById("npLyricsBtn")
	?.addEventListener("click", () => setLyricsMode(true));
document
	.getElementById("npLyricsToggleOffBtn")
	?.addEventListener("click", () => setLyricsMode(false));
document
	.getElementById("npLyricsCollapseBtn")
	?.addEventListener("click", () => {
		setLyricsMode(false);
		document.getElementById("nowPlayingModal")?.classList.add("hidden");
	});
document
	.getElementById("npLyricsFavBtn")
	?.addEventListener("click", () => toggleFavorite(state.currentTrack));
document
	.getElementById("npLyricsPlayPauseBtn")
	?.addEventListener("click", togglePlayPause);
document
	.getElementById("npLyricsPrevBtn")
	?.addEventListener("click", () => playNext(-1));
document
	.getElementById("npLyricsNextBtn")
	?.addEventListener("click", () => playNext(1));
document
	.getElementById("npLyricsSeekSlider")
	?.addEventListener("input", (e) => {
		const el = activeMediaElement();
		const dur = el.duration || 0;
		if (dur > 0) el.currentTime = (Number(e.target.value) / 100) * dur;
	});
document
	.getElementById("npAddToPlaylistBtn")
	?.addEventListener("click", () => openAddToPlaylistModal(state.currentTrack));
document
	.getElementById("npLyricsAddPlBtn")
	?.addEventListener("click", () => openAddToPlaylistModal(state.currentTrack));

document.getElementById("npChapterToggle").addEventListener("click", () => {
	const section = document.getElementById("npChaptersSection");
	const open = section.classList.toggle("open");
	document
		.getElementById("npChapterToggle")
		.setAttribute("aria-expanded", String(open));
	if (open) {
		section.querySelector(".m3-chapter-item.active")?.scrollIntoView({
			block: "center",
		});
	}
});

document.getElementById("npChaptersList").addEventListener("click", (e) => {
	const item = e.target.closest(".m3-chapter-item");
	if (!item) return;
	const el = activeMediaElement();
	el.currentTime = Number(item.dataset.seek) || 0;
	if (el.paused) togglePlayPause();
	updateNpActiveChapter(state.currentTrack);
});

document.getElementById("videoFullscreenBtn").addEventListener("click", () => {
	if (videoEl.requestFullscreen) videoEl.requestFullscreen();
});
document.getElementById("videoHideBtn").addEventListener("click", () => {
	videoStageSection.classList.add("hidden");
});

document.getElementById("hiddenFolderInput").addEventListener("change", (e) => {
	if (e.target.files?.length) ingestLocalFiles(e.target.files);
});
document.getElementById("hiddenFileInput").addEventListener("change", (e) => {
	if (e.target.files?.length) ingestLocalFiles(e.target.files);
});

document
	.getElementById("serverUploadFilesInput")
	.addEventListener("change", (e) => {
		if (e.target.files?.length) uploadFilesToServer(e.target.files);
		e.target.value = "";
	});
document
	.getElementById("serverUploadAudiobookInput")
	.addEventListener("change", (e) => {
		if (e.target.files?.length)
			uploadFilesToServer(e.target.files, "Audiobooks");
		e.target.value = "";
	});
document
	.getElementById("serverUploadVideoInput")
	.addEventListener("change", (e) => {
		if (e.target.files?.length) {
			const targetSub = state.uploadVideoSubfolder || null;
			state.uploadVideoSubfolder = "";
			uploadFilesToServer(e.target.files, "Videos", targetSub);
		}
		e.target.value = "";
	});
document
	.getElementById("serverUploadFolderInput")
	.addEventListener("change", (e) => {
		if (e.target.files?.length) uploadFilesToServer(e.target.files);
		e.target.value = "";
	});

loadInitialData();

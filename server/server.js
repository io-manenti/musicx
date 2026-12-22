const express = require("express");
const session = require("express-session");
const { RedisStore } = require("connect-redis");
const redis = require("redis");
const bcrypt = require("bcrypt");
const cors = require("cors");
const compression = require("compression");
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { execFile, spawn } = require("node:child_process");

const app = express();
const PORT = process.env.PORT || 8018;

const DEFAULT_MEDIA_ROOT = path.join(__dirname, "media");
const VIDEOS_DIR = path.join(DEFAULT_MEDIA_ROOT, "Videos");
const NANODB_DIR = path.join(DEFAULT_MEDIA_ROOT, ".nanodb");
const COVERS_DIR = path.join(NANODB_DIR, "covers");
const LYRICS_DIR = path.join(NANODB_DIR, "lyrics");
const WEB_VIDEO_CACHE_DIR = path.join(NANODB_DIR, "webcache");
const NANODB_FILE = path.join(NANODB_DIR, "nanodb_v5.json");
const PROTECTED_VIDEO_FOLDERS = {
	generali: {
		name: "generali",
		pin: String(process.env.VIDEO_GENERALI_PIN || "8246"),
	},
};
// Bump when chapter extraction changes so stale/placeholder chapters get re-extracted
const CHAPTERS_VERSION = 2;
const hasFreshChapters = (t) =>
	t?.mediaType !== "audiobook" || t?.chaptersVersion === CHAPTERS_VERSION;
// Bump when metadata text decoding changes so stale/mojibake tags get re-extracted
const METADATA_VERSION = 2;
const hasReplacementChar = (s) => typeof s === "string" && s.includes("\ufffd");
const hasFreshMetadata = (t) =>
	t?.metadataVersion === METADATA_VERSION &&
	!hasReplacementChar(t?.title) &&
	!hasReplacementChar(t?.artist) &&
	!hasReplacementChar(t?.album) &&
	!hasReplacementChar(t?.albumKey);

fs.mkdirSync(COVERS_DIR, { recursive: true });
fs.mkdirSync(LYRICS_DIR, { recursive: true });
fs.mkdirSync(WEB_VIDEO_CACHE_DIR, { recursive: true });

const AUDIO_EXTS = new Set([
	".mp3",
	".m4a",
	".aac",
	".flac",
	".wav",
	".ogg",
	".opus",
	".oga",
	".weba",
	".aiff",
	".alac",
	".wma",
]);
const AUDIOBOOK_EXTS = new Set([".m4b", ".aa", ".aax"]);
const VIDEO_EXTS = new Set([
	".mp4",
	".m4v",
	".mkv",
	".webm",
	".mov",
	".avi",
	".3gp",
]);
const WEB_REMUX_VIDEO_EXTS = new Set([".mkv", ".avi", ".mov", ".3gp"]);

const MIME_MAP = {
	".mp3": "audio/mpeg",
	".m4a": "audio/mp4",
	".m4b": "audio/mp4",
	".aac": "audio/aac",
	".flac": "audio/flac",
	".wav": "audio/wav",
	".ogg": "audio/ogg",
	".opus": "audio/ogg",
	".oga": "audio/ogg",
	".weba": "audio/webm",
	".aiff": "audio/aiff",
	".mp4": "video/mp4",
	".m4v": "video/mp4",
	".mkv": "video/x-matroska",
	".webm": "video/webm",
	".mov": "video/quicktime",
	".avi": "video/x-msvideo",
	".3gp": "video/3gpp",
};

// ============================================================================
// INTERNAL OFFLINE NANO DATABASE (TRACKS, ALBUMS, ARTISTS & ANNUAL STATS)
// ============================================================================
let serverNanoDb = {
	version: 2,
	tracks: {},
	albums: {},
	artists: {},
	listeningStats: {},
	playlists: {},
	lyrics: {},
};
try {
	if (fs.existsSync(NANODB_FILE)) {
		const loaded = JSON.parse(fs.readFileSync(NANODB_FILE, "utf8"));
		serverNanoDb = {
			version: 2,
			tracks: {},
			albums: {},
			artists: {},
			listeningStats: {},
			playlists: {},
			lyrics: {},
			...loaded,
		};
	}
} catch {}

function saveServerNanoDb() {
	try {
		fs.writeFileSync(NANODB_FILE, JSON.stringify(serverNanoDb, null, 2));
	} catch {}
}

// ============================================================================
// INITIAL DB SEED (AUTO-RESTORES db/musicx_db_dump.json WHEN DB IS EMPTY)
// ============================================================================
function findDbDumpFile() {
	const candidates = [
		process.env.MUSICX_DB_DUMP_PATH,
		path.join(__dirname, "db", "musicx_db_dump.json"),
		path.join(__dirname, "..", "db", "musicx_db_dump.json"),
	].filter(Boolean);
	for (const p of candidates) {
		try {
			if (fs.existsSync(p)) return p;
		} catch {}
	}
	return null;
}

function readDbDump() {
	const dumpPath = findDbDumpFile();
	if (!dumpPath) return null;
	try {
		const data = JSON.parse(fs.readFileSync(dumpPath, "utf8"));
		return { dumpPath, data };
	} catch (err) {
		console.error("Failed to parse DB dump:", err.message);
		return null;
	}
}

function isNanoDbEmpty(db) {
	if (!db || typeof db !== "object") return true;
	const count = (obj) =>
		obj && typeof obj === "object" ? Object.keys(obj).length : 0;
	return (
		count(db.tracks) === 0 &&
		count(db.albums) === 0 &&
		count(db.artists) === 0 &&
		count(db.listeningStats) === 0 &&
		count(db.playlists) === 0 &&
		count(db.lyrics) === 0
	);
}

function seedNanoDbFromDumpIfEmpty() {
	if (!isNanoDbEmpty(serverNanoDb)) return false;
	const loaded = readDbDump();
	if (!loaded?.data?.nanoDb) return false;
	const dumpNano = loaded.data.nanoDb;
	serverNanoDb = {
		version: 2,
		tracks: dumpNano.tracks || {},
		albums: dumpNano.albums || {},
		artists: dumpNano.artists || {},
		listeningStats: dumpNano.listeningStats || {},
		playlists: dumpNano.playlists || {},
		lyrics: dumpNano.lyrics || {},
	};
	saveServerNanoDb();
	// Also populate disk lyrics cache files from the restored dump
	for (const [key, lyr] of Object.entries(serverNanoDb.lyrics || {})) {
		if (!lyr?.found) continue;
		try {
			const cacheKey = key.startsWith("meta::") ? key : `track::${key}`;
			const hash = crypto
				.createHash("md5")
				.update(String(cacheKey))
				.digest("hex")
				.slice(0, 18);
			fs.writeFileSync(
				path.join(LYRICS_DIR, `${hash}.json`),
				JSON.stringify(lyr),
			);
		} catch {}
	}
	console.log(`[DB Seed] Empty NanoDB restored from ${loaded.dumpPath}`);
	return true;
}

seedNanoDbFromDumpIfEmpty();

async function seedRedisFromDumpIfEmpty(client) {
	const loaded = readDbDump();
	if (!loaded?.data?.redis) return false;
	try {
		// Check whether Redis already contains any persisted app data
		const existingAppKeys = [];
		for await (const entry of client.scanIterator({
			MATCH: "musicx:*",
			COUNT: 100,
		})) {
			const batch = Array.isArray(entry) ? entry : [entry];
			for (const k of batch) {
				const key = String(k);
				if (key !== "musicx:filemap") existingAppKeys.push(key);
			}
			if (existingAppKeys.length > 0) return false;
		}

		const r = loaded.data.redis;
		for (const [username, userObj] of Object.entries(r.users || {})) {
			if (!username || !userObj || typeof userObj !== "object") continue;
			const hashFields = { username: String(userObj.username || username) };
			if (userObj.passwordHash) {
				hashFields.passwordHash = String(userObj.passwordHash);
			}
			for (const [k, v] of Object.entries(userObj)) {
				if (k === "username" || k === "password" || k === "passwordHash") {
					continue;
				}
				if (v !== undefined && v !== null) hashFields[k] = String(v);
			}
			if (hashFields.passwordHash) {
				await client.hSet(`user:${username}`, hashFields);
			}
		}
		for (const [user, favs] of Object.entries(r.favorites || {})) {
			if (Array.isArray(favs) && favs.length > 0) {
				await client.sAdd(`musicx:favorites:${user}`, favs.map(String));
			}
		}
		for (const [user, progMap] of Object.entries(r.progress || {})) {
			for (const [tid, val] of Object.entries(progMap || {})) {
				await client.hSet(
					`musicx:progress:${user}`,
					tid,
					typeof val === "string" ? val : JSON.stringify(val),
				);
			}
		}
		for (const [user, settings] of Object.entries(r.settings || {})) {
			if (settings && typeof settings === "object") {
				await client.set(`musicx:settings:${user}`, JSON.stringify(settings));
			}
		}
		for (const [user, pls] of Object.entries(r.playlists || {})) {
			if (Array.isArray(pls)) {
				await client.set(`musicx:playlists:${user}`, JSON.stringify(pls));
			}
		}
		for (const [tid, lyr] of Object.entries(r.lyrics || {})) {
			if (lyr?.found) {
				await client.hSet("musicx:lyrics", tid, JSON.stringify(lyr));
			}
		}
		for (const [tid, fp] of Object.entries(r.filemap || {})) {
			if (fp) await client.hSet("musicx:filemap", tid, String(fp));
		}

		// Mirror NanoDB playlists/lyrics into Redis if Redis section didn't have them
		for (const [user, pls] of Object.entries(serverNanoDb.playlists || {})) {
			if (Array.isArray(pls) && pls.length > 0 && !r.playlists?.[user]) {
				await client.set(`musicx:playlists:${user}`, JSON.stringify(pls));
			}
		}
		for (const [tid, lyr] of Object.entries(serverNanoDb.lyrics || {})) {
			if (lyr?.found && !tid.startsWith("meta::") && !r.lyrics?.[tid]) {
				await client.hSet("musicx:lyrics", tid, JSON.stringify(lyr));
			}
		}

		console.log(`[DB Seed] Empty Redis restored from ${loaded.dumpPath}`);
		return true;
	} catch (err) {
		console.error("[DB Seed] Failed to seed Redis from dump:", err.message);
		return false;
	}
}

function albumHash(albumKey) {
	return crypto.createHash("md5").update(albumKey).digest("hex").slice(0, 14);
}

function makeAlbumKey(mediaType, album, title) {
	return `${mediaType}::${String(album || title || "unknown")
		.normalize("NFC")
		.trim()
		.toLowerCase()}`;
}

function saveCoverBufferOffline(albumKey, imgBuf, ext = "jpg") {
	const filename = `${albumHash(albumKey)}_v4.${ext}`;
	const outPath = path.join(COVERS_DIR, filename);
	fs.writeFileSync(outPath, imgBuf);
	return `/api/cover/${filename}`;
}

function generateArtistAvatarSvgDataUri(artistName = "Artist") {
	const words = String(artistName || "Artist")
		.trim()
		.split(/\s+/)
		.filter(Boolean);
	const initials = (
		words.length >= 2
			? `${words[0][0]}${words[1][0]}`
			: (words[0] || "A").slice(0, 2)
	)
		.toUpperCase()
		.replace(/[<>&"']/g, "");
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">
  <defs>
    <linearGradient id="ag" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#7B1FA2"/>
      <stop offset="100%" stop-color="#250D38"/>
    </linearGradient>
  </defs>
  <rect width="200" height="200" rx="100" fill="url(#ag)"/>
  <text x="100" y="116" text-anchor="middle" fill="#00E676" font-family="Google Sans, sans-serif" font-size="68" font-weight="700">${initials}</text>
</svg>`;
	return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}

function isLocalCoverValid(coverUri) {
	if (!coverUri?.startsWith("/api/cover/")) return false;
	return fs.existsSync(path.join(COVERS_DIR, path.basename(coverUri)));
}

function findAlbumCoverForArtist(artistName) {
	const targetNorm = normBasic(artistName);
	if (!targetNorm) return null;
	for (const alb of Object.values(serverNanoDb.albums || {})) {
		if (
			alb?.mediaType === "music" &&
			alb?.artist &&
			isLocalCoverValid(alb.coverUri) &&
			scoreArtist(artistName, alb.artist) >= 85
		) {
			return alb.coverUri;
		}
	}
	return null;
}

const artistImageInFlight = new Map();
async function resolveArtistImage(artistName, fallbackCoverUri = null) {
	const cleanName = String(artistName || "").trim();
	const artistKey = normBasic(cleanName);
	if (!artistKey) return generateArtistAvatarSvgDataUri(cleanName);

	if (!serverNanoDb.artists) serverNanoDb.artists = {};
	const cached = serverNanoDb.artists[artistKey];
	if (cached?.imageUri && isLocalCoverValid(cached.imageUri)) {
		return cached.imageUri;
	}
	// Avoid re-querying Deezer every time if we checked recently (< 6h)
	if (
		cached?.checkedAt &&
		Date.now() - cached.checkedAt < 6 * 60 * 60 * 1000 &&
		cached?.imageUri
	) {
		return cached.imageUri;
	}

	if (artistImageInFlight.has(artistKey)) {
		return artistImageInFlight.get(artistKey);
	}

	const promise = (async () => {
		const primaryArtist = cleanName
			.split(/&|,|feat\.|ft\./i)[0]
			.replace(/\$/g, "s")
			.trim();
		let imageUri = null;
		let source = "fallback";
		try {
			const res = await fetch(
				`https://api.deezer.com/search/artist?q=${encodeURIComponent(primaryArtist)}&limit=10`,
			);
			if (res.ok) {
				const data = await res.json();
				let best = null;
				for (const item of data?.data || []) {
					const s = scoreArtist(cleanName, item?.name || "");
					const pic =
						item?.picture_xl || item?.picture_big || item?.picture_medium;
					if (s >= 70 && pic && (!best || s > best.score)) {
						best = { score: s, url: pic };
					}
				}
				if (best?.url) {
					const imgRes = await fetch(best.url);
					if (imgRes.ok) {
						const buf = Buffer.from(await imgRes.arrayBuffer());
						if (buf.length > 128) {
							const filename = `artist_${albumHash(artistKey)}.jpg`;
							fs.writeFileSync(path.join(COVERS_DIR, filename), buf);
							imageUri = `/api/cover/${filename}`;
							source = "deezer";
						}
					}
				}
			}
		} catch {}

		if (!imageUri) {
			if (isLocalCoverValid(fallbackCoverUri)) {
				imageUri = fallbackCoverUri;
			} else {
				imageUri =
					findAlbumCoverForArtist(cleanName) ||
					generateArtistAvatarSvgDataUri(cleanName);
			}
		}

		serverNanoDb.artists[artistKey] = {
			name: cleanName,
			imageUri,
			source,
			checkedAt: Date.now(),
		};
		saveServerNanoDb();
		return imageUri;
	})().finally(() => {
		artistImageInFlight.delete(artistKey);
	});

	artistImageInFlight.set(artistKey, promise);
	return promise;
}

function getOrCreateUserYearStats(user, yearNum = new Date().getFullYear()) {
	const yearKey = String(yearNum);
	if (!serverNanoDb.listeningStats) serverNanoDb.listeningStats = {};
	if (!serverNanoDb.listeningStats[user]) {
		serverNanoDb.listeningStats[user] = {};
	}
	if (!serverNanoDb.listeningStats[user][yearKey]) {
		serverNanoDb.listeningStats[user][yearKey] = {
			year: Number(yearNum),
			musicSeconds: 0,
			audiobookSeconds: 0,
			musicPlays: 0,
			audiobookPlays: 0,
			artists: {},
			updatedAt: Date.now(),
		};
	}
	return serverNanoDb.listeningStats[user][yearKey];
}

function recordListenEvents(user, body) {
	const rawEvents = Array.isArray(body?.events) ? body.events : [body];
	const currentYear = new Date().getFullYear();
	let mutated = false;

	for (const ev of rawEvents) {
		if (!ev || typeof ev !== "object") continue;
		const mediaType =
			ev.mediaType === "audiobook"
				? "audiobook"
				: ev.mediaType === "music"
					? "music"
					: null;
		if (!mediaType) continue;

		let eventYear = currentYear;
		if (ev.timestamp) {
			const parsedYear = new Date(Number(ev.timestamp)).getFullYear();
			if (
				Number.isFinite(parsedYear) &&
				parsedYear >= 2020 &&
				parsedYear <= currentYear
			) {
				eventYear = parsedYear;
			}
		}

		const safeDelta = Math.max(0, Math.min(300, Number(ev.deltaSec) || 0));
		const isPlayHit = ev.event === "play";
		if (safeDelta <= 0 && !isPlayHit) continue;

		const bucket = getOrCreateUserYearStats(user, eventYear);
		if (mediaType === "music") {
			bucket.musicSeconds = Math.round((bucket.musicSeconds || 0) + safeDelta);
			if (isPlayHit) bucket.musicPlays = (bucket.musicPlays || 0) + 1;

			const cleanArtist = String(ev.artist || "").trim();
			const artistKey = normBasic(cleanArtist);
			if (cleanArtist && artistKey && !GENERIC_ARTIST_RE.test(cleanArtist)) {
				if (!bucket.artists) bucket.artists = {};
				const existing = bucket.artists[artistKey] || {
					name: cleanArtist,
					seconds: 0,
					plays: 0,
					fallbackCoverUri: null,
				};
				existing.name = cleanArtist;
				existing.seconds = Math.round((existing.seconds || 0) + safeDelta);
				if (isPlayHit) existing.plays = (existing.plays || 0) + 1;
				if (isLocalCoverValid(ev.coverUri)) {
					existing.fallbackCoverUri = ev.coverUri;
				}
				bucket.artists[artistKey] = existing;

				if (!serverNanoDb.artists?.[artistKey]) {
					setImmediate(() => {
						resolveArtistImage(cleanArtist, existing.fallbackCoverUri).catch(
							() => {},
						);
					});
				}
			}
		} else if (mediaType === "audiobook") {
			bucket.audiobookSeconds = Math.round(
				(bucket.audiobookSeconds || 0) + safeDelta,
			);
			if (isPlayHit) bucket.audiobookPlays = (bucket.audiobookPlays || 0) + 1;
		}
		bucket.updatedAt = Date.now();
		mutated = true;
	}

	if (mutated) saveServerNanoDb();
	return getOrCreateUserYearStats(user, currentYear);
}

async function buildUserYearlyStats(user, requestedYear = null) {
	const currentYear = new Date().getFullYear();
	const parsedYear = Number.parseInt(String(requestedYear ?? ""), 10);
	const targetYear =
		Number.isFinite(parsedYear) &&
		parsedYear >= 2000 &&
		parsedYear <= currentYear
			? parsedYear
			: currentYear;

	const userBuckets = serverNanoDb.listeningStats?.[user] || {};
	const bucket = userBuckets[String(targetYear)] || {
		year: targetYear,
		musicSeconds: 0,
		audiobookSeconds: 0,
		musicPlays: 0,
		audiobookPlays: 0,
		artists: {},
		updatedAt: null,
	};

	const rankedArtists = Object.values(bucket.artists || {})
		.filter((a) => (a.seconds || 0) > 0 || (a.plays || 0) > 0)
		.sort(
			(a, b) =>
				(b.seconds || 0) - (a.seconds || 0) || (b.plays || 0) - (a.plays || 0),
		)
		.slice(0, 3);

	const topArtists = await Promise.all(
		rankedArtists.map(async (artist, idx) => {
			const imageUri = await resolveArtistImage(
				artist.name,
				artist.fallbackCoverUri,
			);
			return {
				rank: idx + 1,
				name: artist.name,
				minutes: Math.round((artist.seconds || 0) / 60),
				seconds: Math.round(artist.seconds || 0),
				plays: artist.plays || 0,
				imageUri,
			};
		}),
	);

	// Only include the current year + past years that actually have recorded listening data.
	// Up to 5 most recent years show inline; any older years appear under "More".
	const recordedYears = Object.entries(userBuckets)
		.filter(([, b]) => {
			if (!b) return false;
			return (
				(b.musicSeconds || 0) > 0 ||
				(b.audiobookSeconds || 0) > 0 ||
				(b.musicPlays || 0) > 0 ||
				(b.audiobookPlays || 0) > 0
			);
		})
		.map(([k]) => Number.parseInt(k, 10))
		.filter((y) => Number.isFinite(y) && y >= 2000 && y <= currentYear);

	const availableYears = [...new Set([currentYear, ...recordedYears])].sort(
		(a, b) => b - a,
	);
	const recentYears = availableYears.slice(0, 5);
	const olderYears = availableYears.slice(5);

	return {
		year: targetYear,
		currentYear,
		isCurrentYear: targetYear === currentYear,
		resetDate: `${currentYear + 1}-01-01`,
		recentYears,
		olderYears,
		availableYears,
		musicMinutes: Math.round((bucket.musicSeconds || 0) / 60),
		musicSeconds: Math.round(bucket.musicSeconds || 0),
		musicPlays: bucket.musicPlays || 0,
		audiobookMinutes: Math.round((bucket.audiobookSeconds || 0) / 60),
		audiobookSeconds: Math.round(bucket.audiobookSeconds || 0),
		audiobookPlays: bucket.audiobookPlays || 0,
		topArtists,
		updatedAt: bucket.updatedAt || null,
	};
}

function normBasic(s = "") {
	return String(s)
		.toLowerCase()
		.replace(/\$/g, "s")
		.replace(/([a-z])!([a-z])/g, "$1i$2")
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
}

function normStripped(s = "") {
	return normBasic(String(s).replace(/\(.*?\)|\[.*?\]/g, " "))
		.replace(
			/\b(deluxe|edition|expanded|remastered|remaster|version|bonus|track|tracks|ep|single|unabridged|abridged|ultimate|anniversary|mix|mixes)\b/g,
			" ",
		)
		.replace(/\s+/g, " ")
		.trim();
}

function scoreSimilarity(target, candidate) {
	const tRaw = normBasic(target);
	const cRaw = normBasic(candidate);
	if (!tRaw || !cRaw) return 0;

	let score = 0;
	if (tRaw === cRaw) {
		score = 160;
	} else {
		const tStrip = normStripped(target);
		const cStrip = normStripped(candidate);
		if (tStrip && cStrip && tStrip === cStrip) {
			score = 135;
		} else if (tStrip && cStrip) {
			const tWords = tStrip.split(" ").filter(Boolean);
			const cWords = cStrip.split(" ").filter(Boolean);
			const cSet = new Set(cWords);
			let hit = 0;
			for (const w of tWords) {
				if (cSet.has(w)) hit++;
			}
			const coverage = tWords.length > 0 ? hit / tWords.length : 0;
			const extraWords = Math.max(0, cWords.length - hit);
			score = Math.round(coverage * 100) - extraWords * 15;
			if (cStrip.startsWith(tStrip)) score += 15;
		}
	}

	const badMods = [
		"tribute",
		"karaoke",
		"lullaby",
		"lofi",
		"piano instrumental",
		"made famous",
		"8 bit",
		"remix",
		"kygo",
		"radio theatre",
		"messiah",
		"chapterhouse",
		"prelude",
		"children of",
	];
	for (const mod of badMods) {
		if (cRaw.includes(mod) && !tRaw.includes(mod)) {
			score -= 120;
		}
	}
	return score;
}

function scoreArtist(targetArtist, candidateArtist) {
	const tNorm = normBasic(targetArtist);
	const cNorm = normBasic(candidateArtist);
	if (!tNorm || !cNorm) return 0;
	if (tNorm === cNorm) return 120;
	if (tNorm.includes(cNorm) || cNorm.includes(tNorm)) return 100;
	const tParts = targetArtist
		.split(/&|,|feat\.|ft\.|and/i)
		.map((s) => normBasic(s))
		.filter(Boolean);
	for (const p of tParts) {
		if (
			p.length > 2 &&
			(cNorm === p || cNorm.includes(p) || p.includes(cNorm))
		) {
			return 95;
		}
	}
	return scoreSimilarity(targetArtist, candidateArtist);
}

const GENERIC_ARTIST_RE =
	/^(musicx.*|local artist|local memory|unknown.*|narrator|audiobook narrator|video stream|android memory|compilations|various artists)$/i;
const GENERIC_ALBUM_RE =
	/^(purple sessions|android memory|local memory|compilations|music|download|downloads|audio|unknown.*|single)$/i;

function parseTrackNumberFromFilename(filename = "") {
	const base = filename.replace(/\.[^/.]+$/, "").trim();
	const discTrackMatch = base.match(
		/^(\d{1,2})\s*[-_.]\s*(\d{1,3})(?:\s|[-_.]|$)/,
	);
	if (discTrackMatch) {
		return {
			discNumber: Number.parseInt(discTrackMatch[1], 10) || 1,
			trackNumber: Number.parseInt(discTrackMatch[2], 10) || 0,
		};
	}
	const leadingMatch = base.match(/^(\d{1,3})(?:\s*[-_.)]|\s+)/);
	if (leadingMatch) {
		return {
			discNumber: 1,
			trackNumber: Number.parseInt(leadingMatch[1], 10) || 0,
		};
	}
	const wordMatch = base.match(/(?:track|chapter|part|pt)\s*(\d{1,3})/i);
	if (wordMatch) {
		return {
			discNumber: 1,
			trackNumber: Number.parseInt(wordMatch[1], 10) || 0,
		};
	}
	return { discNumber: 1, trackNumber: 0 };
}

async function fetchInternetCoverAndSaveOffline({
	albumKey,
	title,
	artist,
	album,
	mediaType,
}) {
	const cleanArtist =
		!artist || GENERIC_ARTIST_RE.test(artist.trim()) ? "" : artist.trim();
	const cleanAlbum =
		!album || GENERIC_ALBUM_RE.test(album.trim())
			? ""
			: album
					.replace(/\(\.m4b\)|\(m4b.*\)/gi, "")
					.replace(/[_-]+/g, " ")
					.trim();
	const cleanTitle = (title || "")
		.replace(/^\d+\s*[-_.]\s*\d+\s+/, "")
		.replace(/^\d+\s*[-_.)]?\s+/, "")
		.replace(/\(\.m4b\)|\(m4b.*\)|\(unabridged.*\)/gi, "")
		.replace(/[_-]+/g, " ")
		.trim();

	if (!cleanArtist && !cleanAlbum) return null;
	const primaryArtist = cleanArtist
		.split(/&|,|feat\.|ft\./i)[0]
		.replace(/\$/g, "s")
		.trim();
	const candidates = [];

	if (mediaType === "audiobook") {
		const q = `${primaryArtist} ${cleanAlbum || cleanTitle}`.trim();
		try {
			const res = await fetch(
				`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=audiobook&limit=15`,
			);
			if (res.ok) {
				const data = await res.json();
				for (const r of data?.results || []) {
					const albS = scoreSimilarity(
						cleanAlbum || cleanTitle,
						r.collectionName || "",
					);
					const artS = cleanArtist
						? scoreArtist(cleanArtist, r.artistName || "")
						: 60;
					if (albS >= 70 && artS >= 50 && r.artworkUrl100) {
						candidates.push({
							score: albS * 1.6 + artS,
							url: r.artworkUrl100.replace(/100x100bb/g, "1000x1000bb"),
						});
					}
				}
			}
		} catch {}

		if (candidates.length === 0) {
			try {
				const olRes = await fetch(
					`https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=5`,
				);
				if (olRes.ok) {
					const olData = await olRes.json();
					for (const doc of olData?.docs || []) {
						const titleS = scoreSimilarity(
							cleanAlbum || cleanTitle,
							doc.title || "",
						);
						if (titleS >= 70 && doc.cover_i) {
							candidates.push({
								score: titleS,
								url: `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg`,
							});
						}
					}
				}
			} catch {}
		}
	} else {
		const albumQueries = [];
		if (primaryArtist && cleanAlbum) {
			albumQueries.push(`${primaryArtist} ${cleanAlbum}`);
		}
		if (cleanAlbum && cleanAlbum.length > 3) {
			albumQueries.push(cleanAlbum);
		}

		for (const q of albumQueries) {
			try {
				const [itRes, dzRes] = await Promise.all([
					fetch(
						`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=album&limit=15`,
					)
						.then((r) => (r.ok ? r.json() : null))
						.catch(() => null),
					fetch(
						`https://api.deezer.com/search/album?q=${encodeURIComponent(q)}&limit=15`,
					)
						.then((r) => (r.ok ? r.json() : null))
						.catch(() => null),
				]);

				for (const r of itRes?.results || []) {
					const albS = cleanAlbum
						? scoreSimilarity(cleanAlbum, r.collectionName || "")
						: 0;
					const artS = cleanArtist
						? scoreArtist(cleanArtist, r.artistName || "")
						: 60;
					if (albS >= 65 && artS >= 55 && r.artworkUrl100) {
						candidates.push({
							score: albS * 1.6 + artS,
							url: r.artworkUrl100.replace(/100x100bb/g, "1000x1000bb"),
						});
					}
				}

				for (const r of dzRes?.data || []) {
					const albS = cleanAlbum
						? scoreSimilarity(cleanAlbum, r.title || "")
						: 0;
					const artS = cleanArtist
						? scoreArtist(cleanArtist, r.artist?.name || "")
						: 60;
					const img = r.cover_xl || r.cover_big || r.cover_medium;
					if (albS >= 65 && artS >= 55 && img) {
						candidates.push({
							score: albS * 1.6 + artS + 4,
							url: img,
						});
					}
				}
			} catch {}
		}

		// Strict Track Fallback: ONLY when we have both a real Artist and real Track Title, and BOTH match!
		if (candidates.length === 0 && cleanArtist && cleanTitle) {
			const songQ = `${primaryArtist} ${cleanTitle}`.trim();
			try {
				const [itSong, dzSong] = await Promise.all([
					fetch(
						`https://itunes.apple.com/search?term=${encodeURIComponent(songQ)}&entity=song&limit=15`,
					)
						.then((r) => (r.ok ? r.json() : null))
						.catch(() => null),
					fetch(
						`https://api.deezer.com/search/track?q=${encodeURIComponent(songQ)}&limit=15`,
					)
						.then((r) => (r.ok ? r.json() : null))
						.catch(() => null),
				]);

				for (const r of itSong?.results || []) {
					const artS = scoreArtist(cleanArtist, r.artistName || "");
					const trkS = scoreSimilarity(cleanTitle, r.trackName || "");
					if (artS >= 75 && trkS >= 70 && r.artworkUrl100) {
						candidates.push({
							score: artS + trkS,
							url: r.artworkUrl100.replace(/100x100bb/g, "1000x1000bb"),
						});
					}
				}

				for (const r of dzSong?.data || []) {
					const artS = scoreArtist(cleanArtist, r.artist?.name || "");
					const trkS = scoreSimilarity(cleanTitle, r.title || "");
					const img =
						r.album?.cover_xl || r.album?.cover_big || r.album?.cover_medium;
					if (artS >= 75 && trkS >= 70 && img) {
						candidates.push({
							score: artS + trkS + 4,
							url: img,
						});
					}
				}
			} catch {}
		}
	}

	if (candidates.length === 0) return null;
	candidates.sort((a, b) => b.score - a.score);
	const remoteUrl = candidates[0].url;
	if (!remoteUrl) return null;

	try {
		const imgRes = await fetch(remoteUrl);
		if (imgRes.ok) {
			const ab = await imgRes.arrayBuffer();
			const buf = Buffer.from(ab);
			if (buf.length > 128) {
				return saveCoverBufferOffline(albumKey, buf, "jpg");
			}
		}
	} catch {}

	return null;
}

// ============================================================================
// EMBEDDED METADATA, TRACK NUMBER & ALBUM COVER EXTRACTOR
// ============================================================================
function readSynchsafeInt32(buf, offset) {
	return (
		((buf[offset] & 0x7f) << 21) |
		((buf[offset + 1] & 0x7f) << 14) |
		((buf[offset + 2] & 0x7f) << 7) |
		(buf[offset + 3] & 0x7f)
	);
}

function extractImageSlice(buf) {
	const limit = Math.min(buf.length - 4, 256);
	for (let i = 0; i < limit; i++) {
		if (buf[i] === 0xff && buf[i + 1] === 0xd8 && buf[i + 2] === 0xff) {
			return { ext: "jpg", data: buf.subarray(i) };
		}
		if (
			buf[i] === 0x89 &&
			buf[i + 1] === 0x50 &&
			buf[i + 2] === 0x4e &&
			buf[i + 3] === 0x47
		) {
			return { ext: "png", data: buf.subarray(i) };
		}
	}
	return null;
}

function normalizeMetaText(str) {
	return String(str || "")
		.replace(/\0/g, "")
		.replace(/\uFEFF/g, "")
		.normalize("NFC")
		.trim();
}

function decodeWindows1252(buf) {
	try {
		return new TextDecoder("windows-1252").decode(buf);
	} catch {
		return buf.toString("latin1");
	}
}

function decodeUtf16Be(buf) {
	try {
		return new TextDecoder("utf-16be").decode(buf);
	} catch {
		const len = buf.length - (buf.length % 2);
		const swapped = Buffer.allocUnsafe(len);
		for (let i = 0; i < len; i += 2) {
			swapped[i] = buf[i + 1];
			swapped[i + 1] = buf[i];
		}
		return swapped.toString("utf16le");
	}
}

function decodeUtf8OrWin1252(buf) {
	let hasNonAscii = false;
	for (let i = 0; i < buf.length; i++) {
		if (buf[i] >= 0x80) {
			hasNonAscii = true;
			break;
		}
	}
	if (!hasNonAscii) {
		return normalizeMetaText(buf.toString("ascii"));
	}
	try {
		return normalizeMetaText(
			new TextDecoder("utf-8", { fatal: true }).decode(buf),
		);
	} catch {
		return normalizeMetaText(decodeWindows1252(buf));
	}
}

function decodeId3Text(buf) {
	if (buf.length <= 1) return "";
	const enc = buf[0];
	const payload = buf.subarray(1);
	if (enc === 1) {
		// UTF-16 with BOM (FE FF = BE, FF FE = LE)
		if (payload.length >= 2 && payload[0] === 0xfe && payload[1] === 0xff) {
			return normalizeMetaText(decodeUtf16Be(payload.subarray(2)));
		}
		if (payload.length >= 2 && payload[0] === 0xff && payload[1] === 0xfe) {
			return normalizeMetaText(payload.subarray(2).toString("utf16le"));
		}
		if (payload.length >= 2 && payload[0] === 0x00 && payload[1] !== 0x00) {
			return normalizeMetaText(decodeUtf16Be(payload));
		}
		return normalizeMetaText(payload.toString("utf16le"));
	}
	if (enc === 2) {
		// UTF-16BE without BOM (ID3v2.4)
		return normalizeMetaText(decodeUtf16Be(payload));
	}
	// enc === 0 (ISO-8859-1 / Windows-1252) or enc === 3 (UTF-8)
	return decodeUtf8OrWin1252(payload);
}

function parseID3Buffer(buf) {
	if (buf.length < 10 || buf.toString("ascii", 0, 3) !== "ID3") return null;
	const version = buf[3];
	const tagSize = readSynchsafeInt32(buf, 6);
	const end = Math.min(buf.length, 10 + tagSize);
	const meta = {
		title: null,
		artist: null,
		album: null,
		trackNumber: 0,
		discNumber: 1,
		imageBuf: null,
		imageExt: "jpg",
	};
	let offset = 10;

	while (offset + 10 <= end) {
		const frameId =
			version === 2
				? buf.toString("ascii", offset, offset + 3)
				: buf.toString("ascii", offset, offset + 4);
		if (!/^[A-Z0-9]{3,4}$/.test(frameId)) break;

		const headerLen = version === 2 ? 6 : 10;
		let frameSize = 0;
		if (version === 2) {
			frameSize =
				(buf[offset + 3] << 16) | (buf[offset + 4] << 8) | buf[offset + 5];
		} else if (version === 4) {
			frameSize = readSynchsafeInt32(buf, offset + 4);
		} else {
			frameSize = buf.readUInt32BE(offset + 4);
		}

		if (frameSize <= 0 || offset + headerLen + frameSize > buf.length) break;
		const frameBuf = buf.subarray(
			offset + headerLen,
			offset + headerLen + frameSize,
		);

		if (frameId === "TIT2" || frameId === "TT2") {
			meta.title = decodeId3Text(frameBuf) || meta.title;
		} else if (frameId === "TPE1" || frameId === "TP1") {
			meta.artist = decodeId3Text(frameBuf) || meta.artist;
		} else if ((frameId === "TPE2" || frameId === "TP2") && !meta.artist) {
			meta.artist = decodeId3Text(frameBuf) || meta.artist;
		} else if (frameId === "TALB" || frameId === "TAL") {
			meta.album = decodeId3Text(frameBuf) || meta.album;
		} else if (frameId === "TRCK" || frameId === "TRK") {
			const rawTrk = decodeId3Text(frameBuf);
			const num = Number.parseInt(String(rawTrk).split("/")[0], 10);
			if (num > 0) meta.trackNumber = num;
		} else if (frameId === "TPOS" || frameId === "TPA") {
			const rawDisc = decodeId3Text(frameBuf);
			const num = Number.parseInt(String(rawDisc).split("/")[0], 10);
			if (num > 0) meta.discNumber = num;
		} else if ((frameId === "APIC" || frameId === "PIC") && !meta.imageBuf) {
			const img = extractImageSlice(frameBuf);
			if (img && img.data.length > 32) {
				meta.imageBuf = img.data;
				meta.imageExt = img.ext;
			}
		}

		offset += headerLen + frameSize;
	}
	return meta;
}

function parseMP4Buffer(buf) {
	const meta = {
		title: null,
		artist: null,
		album: null,
		trackNumber: 0,
		discNumber: 1,
		imageBuf: null,
		imageExt: "jpg",
	};
	const len = buf.length;
	for (let i = 4; i < len - 16; i++) {
		if (
			!meta.imageBuf &&
			buf[i] === 0x63 &&
			buf[i + 1] === 0x6f &&
			buf[i + 2] === 0x76 &&
			buf[i + 3] === 0x72
		) {
			const atomSize = buf.readUInt32BE(i - 4);
			if (atomSize > 16 && atomSize <= len - (i - 4)) {
				const slice = buf.subarray(i + 4, i - 4 + atomSize);
				const img = extractImageSlice(slice);
				if (img && img.data.length > 32) {
					meta.imageBuf = img.data;
					meta.imageExt = img.ext;
				}
			}
		}
		// 'trkn' atom in MP4/M4A/M4B
		if (
			!meta.trackNumber &&
			buf[i] === 0x74 &&
			buf[i + 1] === 0x72 &&
			buf[i + 2] === 0x6b &&
			buf[i + 3] === 0x6e &&
			i + 24 < len
		) {
			if (buf.toString("ascii", i + 8, i + 12) === "data") {
				const trkNum = buf.readUInt16BE(i + 22);
				if (trkNum > 0 && trkNum < 1000) meta.trackNumber = trkNum;
			}
		}
		// 'disk' atom in MP4/M4A/M4B
		if (
			buf[i] === 0x64 &&
			buf[i + 1] === 0x69 &&
			buf[i + 2] === 0x73 &&
			buf[i + 3] === 0x6b &&
			i + 24 < len
		) {
			if (buf.toString("ascii", i + 8, i + 12) === "data") {
				const dskNum = buf.readUInt16BE(i + 22);
				if (dskNum > 0 && dskNum < 100) meta.discNumber = dskNum;
			}
		}
		// 'aART', 'soar', 'soaa', 'sonm', 'soal' atoms in MP4/M4A/M4B (fast byte check first!)
		if (
			(buf[i] === 0x61 &&
				buf[i + 1] === 0x41 &&
				buf[i + 2] === 0x52 &&
				buf[i + 3] === 0x54) ||
			(buf[i] === 0x73 && buf[i + 1] === 0x6f)
		) {
			const fourCC = buf.toString("ascii", i, i + 4);
			if (
				fourCC === "aART" ||
				fourCC === "soar" ||
				fourCC === "soaa" ||
				fourCC === "sonm" ||
				fourCC === "soal"
			) {
				const atomSize = buf.readUInt32BE(i - 4);
				if (atomSize > 24 && atomSize < 2048 && i - 4 + atomSize <= len) {
					if (buf.toString("ascii", i + 8, i + 12) === "data") {
						const dataSize = buf.readUInt32BE(i + 4);
						const textLen = Math.max(0, dataSize - 16);
						const text = decodeBufferTextClean(buf, i + 20, i + 20 + textLen);
						if (text) {
							if (fourCC === "sonm" && !meta.title) meta.title = text;
							if (
								(fourCC === "aART" || fourCC === "soar" || fourCC === "soaa") &&
								!meta.artist
							) {
								meta.artist = text;
							}
							if (fourCC === "soal" && !meta.album) meta.album = text;
						}
					}
				}
			}
		}
		if (buf[i] === 0xa9) {
			const tag = buf.toString("ascii", i + 1, i + 4);
			if (tag === "nam" || tag === "ART" || tag === "alb") {
				const atomSize = buf.readUInt32BE(i - 4);
				if (atomSize > 24 && atomSize < 2048 && i - 4 + atomSize <= len) {
					if (buf.toString("ascii", i + 8, i + 12) === "data") {
						const dataSize = buf.readUInt32BE(i + 4);
						const textLen = Math.max(0, dataSize - 16);
						const text = decodeBufferTextClean(buf, i + 20, i + 20 + textLen);
						if (text) {
							if (tag === "nam" && !meta.title) meta.title = text;
							if (tag === "ART" && !meta.artist) meta.artist = text;
							if (tag === "alb" && !meta.album) meta.album = text;
						}
					}
				}
			}
		}
	}
	if (
		meta.title ||
		meta.artist ||
		meta.album ||
		meta.trackNumber ||
		meta.imageBuf
	) {
		return meta;
	}
	return null;
}

function parseFlacBuffer(buf) {
	if (buf.length < 8 || buf.toString("ascii", 0, 4) !== "fLaC") return null;
	const meta = {
		title: null,
		artist: null,
		album: null,
		trackNumber: 0,
		discNumber: 1,
		imageBuf: null,
		imageExt: "jpg",
	};
	let offset = 4;
	while (offset + 4 <= buf.length) {
		const isLast = (buf[offset] & 0x80) !== 0;
		const blockType = buf[offset] & 0x7f;
		const blockLen =
			(buf[offset + 1] << 16) | (buf[offset + 2] << 8) | buf[offset + 3];
		const blockStart = offset + 4;
		if (blockStart + blockLen > buf.length) break;

		if (blockType === 4 && blockLen >= 8) {
			// VORBIS_COMMENT block (UTF-8 key=value tags)
			let p = blockStart;
			const blockEnd = blockStart + blockLen;
			const vendorLen = buf.readUInt32LE(p);
			p += 4 + vendorLen;
			if (p + 4 <= blockEnd) {
				const count = buf.readUInt32LE(p);
				p += 4;
				for (let i = 0; i < count && p + 4 <= blockEnd; i++) {
					const cLen = buf.readUInt32LE(p);
					p += 4;
					if (p + cLen > blockEnd) break;
					const comment = decodeBufferTextClean(buf, p, p + cLen);
					p += cLen;
					const eq = comment.indexOf("=");
					if (eq <= 0) continue;
					const key = comment.slice(0, eq).trim().toUpperCase();
					const val = comment.slice(eq + 1).trim();
					if (!val) continue;
					if (key === "TITLE" && !meta.title) meta.title = val;
					else if (key === "ARTIST") meta.artist = val;
					else if (key === "ALBUMARTIST" && !meta.artist) meta.artist = val;
					else if (key === "ALBUM" && !meta.album) meta.album = val;
					else if (key === "TRACKNUMBER" && !meta.trackNumber) {
						const num = Number.parseInt(val.split("/")[0], 10);
						if (num > 0) meta.trackNumber = num;
					} else if (key === "DISCNUMBER") {
						const num = Number.parseInt(val.split("/")[0], 10);
						if (num > 0) meta.discNumber = num;
					}
				}
			}
		} else if (blockType === 6 && !meta.imageBuf) {
			const img = extractImageSlice(
				buf.subarray(blockStart, blockStart + blockLen),
			);
			if (img && img.data.length > 32) {
				meta.imageBuf = img.data;
				meta.imageExt = img.ext;
			}
		}
		offset = blockStart + blockLen;
		if (isLast) break;
	}
	if (
		meta.title ||
		meta.artist ||
		meta.album ||
		meta.trackNumber ||
		meta.imageBuf
	) {
		return meta;
	}
	return null;
}

function decodeBufferTextClean(buf, start, end) {
	return decodeUtf8OrWin1252(buf.subarray(start, end));
}

function findMp4MoovAtom(fd, fileSize) {
	let pos = 0;
	const hdr = Buffer.alloc(16);
	while (pos + 8 <= fileSize) {
		const bytesRead = fs.readSync(
			fd,
			hdr,
			0,
			Math.min(16, fileSize - pos),
			pos,
		);
		if (bytesRead < 8) break;
		let sz = hdr.readUInt32BE(0);
		const type = hdr.toString("ascii", 4, 8);
		if (sz === 1 && bytesRead >= 16) {
			sz = Number(hdr.readBigUInt64BE(8));
		} else if (sz === 0) {
			sz = fileSize - pos;
		}
		if (type === "moov") {
			return { offset: pos, size: sz };
		}
		if (sz < 8) break;
		pos += sz;
	}
	return null;
}

function extractMp4ChaptersFromMoov(fd, fileSize, moov) {
	if (!moov || moov.length < 16) return [];

	// Method A: Nero / QuickTime 'chpl' chapter table atom inside moov -> udta
	const chplIdx = moov.indexOf("chpl");
	if (chplIdx >= 4) {
		const chplStart = chplIdx - 4;
		const chplSize = moov.readUInt32BE(chplStart);
		if (chplSize > 16 && chplStart + chplSize <= moov.length) {
			const chpl = moov.subarray(chplStart, chplStart + chplSize);
			// Layout (FFmpeg mov_read_chpl): version(1) flags(3) [v1: reserved(4)] count(1)
			const version = chpl[8];
			const countPos = version >= 1 ? 16 : 12;
			const count = chpl[countPos];
			let cPos = countPos + 1;
			const chapters = [];
			for (let idx = 0; idx < count && cPos + 9 <= chpl.length; idx++) {
				const start100ns = Number(chpl.readBigUInt64BE(cPos));
				const startSec = Math.max(0, Math.round(start100ns / 10000000));
				const titleLen = chpl[cPos + 8];
				cPos += 9;
				if (cPos + titleLen > chpl.length) break;
				const title = decodeBufferTextClean(chpl, cPos, cPos + titleLen);
				cPos += titleLen;
				if (title) {
					chapters.push({ index: chapters.length + 1, title, startSec });
				}
			}
			if (chapters.length > 0) return chapters;
		}
	}

	// Method B: QuickTime chapter text track ('trak' with 'text' / 'tx3g' samples in mdat)
	let searchPos = 8;
	while (searchPos + 8 <= moov.length) {
		const trakIdx = moov.indexOf("trak", searchPos);
		if (trakIdx < 4) break;
		const trakStart = trakIdx - 4;
		const trakSize = moov.readUInt32BE(trakStart);
		if (trakSize < 16 || trakStart + trakSize > moov.length) {
			searchPos = trakIdx + 4;
			continue;
		}
		const trak = moov.subarray(trakStart, trakStart + trakSize);
		searchPos = trakStart + trakSize;

		const isTextTrack = trak.indexOf("text") >= 0 || trak.indexOf("tx3g") >= 0;
		if (!isTextTrack) continue;

		let timescale = 1000;
		const mdhdIdx = trak.indexOf("mdhd");
		if (mdhdIdx >= 4) {
			const mdhdStart = mdhdIdx - 4;
			const ver = trak[mdhdStart + 8];
			timescale =
				ver === 1
					? trak.readUInt32BE(mdhdStart + 28)
					: trak.readUInt32BE(mdhdStart + 20);
		}

		const sampleDurations = [];
		const sttsIdx = trak.indexOf("stts");
		if (sttsIdx >= 4) {
			const sttsStart = sttsIdx - 4;
			const entryCount = trak.readUInt32BE(sttsStart + 12);
			let p = sttsStart + 16;
			for (let i = 0; i < entryCount && p + 8 <= trak.length; i++) {
				const sCount = trak.readUInt32BE(p);
				const sDelta = trak.readUInt32BE(p + 4);
				for (let k = 0; k < sCount && sampleDurations.length < 2000; k++) {
					sampleDurations.push(sDelta);
				}
				p += 8;
			}
		}

		const chunkOffsets = [];
		const stcoIdx = trak.indexOf("stco");
		const co64Idx = trak.indexOf("co64");
		if (stcoIdx >= 4) {
			const stcoStart = stcoIdx - 4;
			const entryCount = trak.readUInt32BE(stcoStart + 12);
			let p = stcoStart + 16;
			for (let i = 0; i < entryCount && p + 4 <= trak.length; i++) {
				chunkOffsets.push(trak.readUInt32BE(p));
				p += 4;
			}
		} else if (co64Idx >= 4) {
			const co64Start = co64Idx - 4;
			const entryCount = trak.readUInt32BE(co64Start + 12);
			let p = co64Start + 16;
			for (let i = 0; i < entryCount && p + 8 <= trak.length; i++) {
				chunkOffsets.push(Number(trak.readBigUInt64BE(p)));
				p += 8;
			}
		}

		const sampleSizes = [];
		const stszIdx = trak.indexOf("stsz");
		if (stszIdx >= 4) {
			const stszStart = stszIdx - 4;
			const uniformSize = trak.readUInt32BE(stszStart + 12);
			const sampleCount = trak.readUInt32BE(stszStart + 16);
			let p = stszStart + 20;
			for (let i = 0; i < sampleCount && i < 2000; i++) {
				if (uniformSize > 0) {
					sampleSizes.push(uniformSize);
				} else if (p + 4 <= trak.length) {
					sampleSizes.push(trak.readUInt32BE(p));
					p += 4;
				}
			}
		}

		const sampleOffsets = [];
		const stscIdx = trak.indexOf("stsc");
		if (stscIdx >= 4 && chunkOffsets.length > 0) {
			const stscStart = stscIdx - 4;
			const entryCount = trak.readUInt32BE(stscStart + 12);
			const stscEntries = [];
			let p = stscStart + 16;
			for (let i = 0; i < entryCount && p + 12 <= trak.length; i++) {
				stscEntries.push({
					firstChunk: trak.readUInt32BE(p),
					samplesPerChunk: trak.readUInt32BE(p + 4),
				});
				p += 12;
			}
			let sampleIdx = 0;
			for (let cIdx = 0; cIdx < chunkOffsets.length; cIdx++) {
				const chunkNum = cIdx + 1;
				let spc = 1;
				for (const e of stscEntries) {
					if (chunkNum >= e.firstChunk) spc = e.samplesPerChunk;
				}
				let curOffset = chunkOffsets[cIdx];
				for (let s = 0; s < spc && sampleIdx < sampleSizes.length; s++) {
					sampleOffsets.push(curOffset);
					curOffset += sampleSizes[sampleIdx] || 0;
					sampleIdx++;
				}
			}
		}

		if (sampleOffsets.length > 0) {
			const chapters = [];
			let accTicks = 0;
			const sBuf = Buffer.alloc(512);
			for (let i = 0; i < sampleOffsets.length; i++) {
				const startSec =
					timescale > 0 ? Math.max(0, Math.round(accTicks / timescale)) : 0;
				accTicks += sampleDurations[i] || 0;
				const off = sampleOffsets[i];
				const sz = Math.min(512, sampleSizes[i] || 256);
				if (off > 0 && off + 2 < fileSize && sz >= 2) {
					fs.readSync(fd, sBuf, 0, Math.min(sz, fileSize - off), off);
					const strLen = sBuf.readUInt16BE(0);
					if (strLen > 0 && 2 + strLen <= sz) {
						const title = decodeBufferTextClean(sBuf, 2, 2 + strLen);
						if (title) {
							chapters.push({ index: chapters.length + 1, title, startSec });
						}
					}
				}
			}
			if (chapters.length > 0) return chapters;
		}
	}

	return [];
}

function extractFileEmbeddedMetadata(filePath) {
	let fd = null;
	try {
		const stat = fs.statSync(filePath);
		const headSize = Math.min(stat.size, 2097152);
		fd = fs.openSync(filePath, "r");
		const buf = Buffer.alloc(headSize);
		fs.readSync(fd, buf, 0, headSize, 0);

		const id3 = parseID3Buffer(buf);
		if (
			id3 &&
			(id3.imageBuf || id3.title || id3.artist || id3.album || id3.trackNumber)
		) {
			fs.closeSync(fd);
			fd = null;
			return { ...id3, chapters: id3.chapters || [] };
		}
		const flac = parseFlacBuffer(buf);
		if (
			flac &&
			(flac.imageBuf ||
				flac.title ||
				flac.artist ||
				flac.album ||
				flac.trackNumber)
		) {
			fs.closeSync(fd);
			fd = null;
			return { ...flac, chapters: [] };
		}

		// Locate exact MP4/M4A/M4B moov atom (even at end of a 400MB .m4b audiobook!)
		const moovInfo = findMp4MoovAtom(fd, stat.size);
		let moovBuf = null;
		if (moovInfo && moovInfo.size > 8) {
			const readLen = Math.min(moovInfo.size, 12 * 1024 * 1024);
			moovBuf = Buffer.alloc(readLen);
			fs.readSync(fd, moovBuf, 0, readLen, moovInfo.offset);
		}

		const mp4Parsed = parseMP4Buffer(moovBuf || buf);
		const chapters = moovBuf
			? extractMp4ChaptersFromMoov(fd, stat.size, moovBuf)
			: [];

		fs.closeSync(fd);
		fd = null;

		if (mp4Parsed || chapters.length > 0) {
			return {
				title: mp4Parsed?.title || null,
				artist: mp4Parsed?.artist || null,
				album: mp4Parsed?.album || null,
				trackNumber: mp4Parsed?.trackNumber || 0,
				discNumber: mp4Parsed?.discNumber || 1,
				imageBuf: mp4Parsed?.imageBuf || null,
				imageExt: mp4Parsed?.imageExt || "jpg",
				chapters,
			};
		}

		const dir = path.dirname(filePath);
		for (const candidate of [
			"cover.jpg",
			"cover.png",
			"folder.jpg",
			"album.jpg",
		]) {
			const sidecar = path.join(dir, candidate);
			if (fs.existsSync(sidecar)) {
				return {
					title: null,
					artist: null,
					album: null,
					trackNumber: 0,
					discNumber: 1,
					imageBuf: fs.readFileSync(sidecar),
					imageExt: candidate.endsWith(".png") ? "png" : "jpg",
					chapters: [],
				};
			}
		}
	} catch {
		if (fd !== null) {
			try {
				fs.closeSync(fd);
			} catch {}
		}
	}
	return null;
}

function generateAlbumCoverSvgDataUri({
	title = "MusicX",
	artist = "Studio",
	album = "Album",
	mediaType = "music",
	seed = 0,
}) {
	const palettes = [
		["#7B1FA2", "#3B1054", "#00E676"],
		["#6A1B9A", "#250D38", "#69F0AE"],
		["#4A148C", "#1A1228", "#00C853"],
		["#8E24AA", "#2C1242", "#00E676"],
	];
	const idx =
		Math.abs(
			(title.charCodeAt(0) || 0) +
				(album.charCodeAt(0) || 0) +
				Number(seed || 0),
		) % palettes.length;
	const [c1, c2, accent] = palettes[idx];
	const safeAlbum = (album || title).replace(/[<>&"']/g, "").slice(0, 20);
	const safeArtist = (artist || "MusicX").replace(/[<>&"']/g, "").slice(0, 24);
	const iconPath =
		mediaType === "audiobook"
			? `<path d="M150 135C150 128 156 122 163 122H195V215H163C156 215 150 209 150 202V135ZM250 135C250 128 244 122 237 122H205V215H237C244 215 250 209 250 202V135Z" stroke="${accent}" stroke-width="6" fill="none"/>`
			: mediaType === "video"
				? `<rect x="128" y="128" width="144" height="104" rx="22" stroke="${accent}" stroke-width="6" fill="none"/><path d="M184 156L226 180L184 204V156Z" fill="${accent}"/>`
				: `<circle cx="200" cy="172" r="56" stroke="${accent}" stroke-width="5" fill="none"/><circle cx="200" cy="172" r="14" fill="${accent}"/>`;

	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400">
  <defs>
    <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${c1}"/>
      <stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
  </defs>
  <rect width="400" height="400" rx="32" fill="url(#g)"/>
  ${iconPath}
  <text x="36" y="330" fill="#FFFFFF" font-family="Google Sans, sans-serif" font-size="22" font-weight="600">${safeAlbum}</text>
  <text x="36" y="358" fill="#D9A8FF" font-family="Google Sans, sans-serif" font-size="14" font-weight="500">${safeArtist}</text>
</svg>`;

	return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}

// ============================================================================
// WEB-COMPATIBLE VIDEO REMUX CACHE (MKV/AVI -> FASTSTART H.264 + STEREO AAC MP4)
// Preserves 100% original H.264 video quality via -c:v copy while converting
// browser-incompatible AC3/DTS/multi-track MKV audio to universal stereo AAC.
// ============================================================================
const webVideoRemuxInFlight = new Map();

function getWebCachedMp4Path(trackId, filePath) {
	try {
		const st = fs.statSync(filePath);
		return path.join(WEB_VIDEO_CACHE_DIR, `${trackId}_${st.size}.mp4`);
	} catch {
		return path.join(WEB_VIDEO_CACHE_DIR, `${trackId}.mp4`);
	}
}

function isWebCachedMp4Ready(trackId, filePath) {
	const cachePath = getWebCachedMp4Path(trackId, filePath);
	try {
		return fs.existsSync(cachePath) && fs.statSync(cachePath).size > 1024;
	} catch {
		return false;
	}
}

function probeVideoStreamInfo(filePath) {
	return new Promise((resolve) => {
		execFile(
			"ffprobe",
			[
				"-v",
				"error",
				"-select_streams",
				"v:0",
				"-show_entries",
				"stream=codec_name,pix_fmt",
				"-of",
				"json",
				filePath,
			],
			{ timeout: 15000 },
			(err, stdout) => {
				if (err || !stdout) return resolve({ codec: null, pixFmt: null });
				try {
					const parsed = JSON.parse(stdout);
					const s = parsed?.streams?.[0] || {};
					resolve({
						codec: String(s.codec_name || "").toLowerCase(),
						pixFmt: String(s.pix_fmt || "").toLowerCase(),
					});
				} catch {
					resolve({ codec: null, pixFmt: null });
				}
			},
		);
	});
}

function runFfmpegWebRemux(trackId, filePath) {
	const cachePath = getWebCachedMp4Path(trackId, filePath);
	if (isWebCachedMp4Ready(trackId, filePath)) {
		return Promise.resolve(cachePath);
	}
	if (webVideoRemuxInFlight.has(cachePath)) {
		return webVideoRemuxInFlight.get(cachePath);
	}

	const promise = (async () => {
		const tmpPath = `${cachePath}.tmp.mp4`;
		try {
			if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
		} catch {}

		const info = await probeVideoStreamInfo(filePath);
		const canCopyVideo =
			info.codec === "h264" && (!info.pixFmt || info.pixFmt === "yuv420p");

		const args = [
			"-y",
			"-hide_banner",
			"-loglevel",
			"error",
			"-i",
			filePath,
			"-map",
			"0:v:0",
			"-map",
			"0:a:0?",
			...(canCopyVideo
				? ["-c:v", "copy"]
				: [
						"-c:v",
						"libx264",
						"-preset",
						"veryfast",
						"-crf",
						"21",
						"-pix_fmt",
						"yuv420p",
					]),
			"-c:a",
			"aac",
			"-ac",
			"2",
			"-ar",
			"48000",
			"-b:a",
			"192k",
			"-movflags",
			"+faststart",
			tmpPath,
		];

		await new Promise((resolve, reject) => {
			const child = spawn("ffmpeg", args, {
				stdio: ["ignore", "pipe", "pipe"],
			});
			let stderrText = "";
			child.stderr.on("data", (chunk) => {
				if (stderrText.length < 2000) stderrText += chunk.toString();
			});
			child.on("error", reject);
			child.on("close", (code) => {
				if (code === 0 && fs.existsSync(tmpPath)) {
					resolve();
				} else {
					reject(
						new Error(
							`ffmpeg exited with code ${code}: ${stderrText.trim().slice(0, 300)}`,
						),
					);
				}
			});
		});

		fs.renameSync(tmpPath, cachePath);

		// Remove stale cache files for the same trackId (e.g. if file size changed)
		try {
			const expectedBase = path.basename(cachePath);
			for (const entry of fs.readdirSync(WEB_VIDEO_CACHE_DIR)) {
				if (
					entry.startsWith(`${trackId}_`) &&
					entry.endsWith(".mp4") &&
					entry !== expectedBase
				) {
					fs.unlinkSync(path.join(WEB_VIDEO_CACHE_DIR, entry));
				}
			}
		} catch {}

		return cachePath;
	})()
		.catch((err) => {
			try {
				const tmpPath = `${cachePath}.tmp.mp4`;
				if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
			} catch {}
			console.error("Web video remux error:", err.message || err);
			throw err;
		})
		.finally(() => {
			webVideoRemuxInFlight.delete(cachePath);
		});

	webVideoRemuxInFlight.set(cachePath, promise);
	return promise;
}

function streamLiveFragmentedMp4(filePath, req, res) {
	probeVideoStreamInfo(filePath)
		.then((info) => {
			if (res.writableEnded || res.destroyed) return;
			const canCopyVideo =
				info.codec === "h264" && (!info.pixFmt || info.pixFmt === "yuv420p");

			const args = [
				"-hide_banner",
				"-loglevel",
				"error",
				"-i",
				filePath,
				"-map",
				"0:v:0",
				"-map",
				"0:a:0?",
				...(canCopyVideo
					? ["-c:v", "copy"]
					: [
							"-c:v",
							"libx264",
							"-preset",
							"veryfast",
							"-crf",
							"22",
							"-pix_fmt",
							"yuv420p",
						]),
				"-c:a",
				"aac",
				"-ac",
				"2",
				"-ar",
				"48000",
				"-b:a",
				"192k",
				"-f",
				"mp4",
				"-movflags",
				"frag_keyframe+empty_moov+default_base_moof",
				"pipe:1",
			];

			res.writeHead(200, {
				"Content-Type": "video/mp4",
				"Accept-Ranges": "none",
				"Cache-Control": "no-cache",
				"X-Accel-Buffering": "no",
			});

			const child = spawn("ffmpeg", args, {
				stdio: ["ignore", "pipe", "pipe"],
			});
			child.stdout.pipe(res);

			const cleanup = () => {
				if (!child.killed) {
					try {
						child.kill("SIGKILL");
					} catch {}
				}
			};
			req.on("close", cleanup);
			res.on("close", cleanup);
			child.on("error", () => {
				if (!res.writableEnded) res.end();
			});
		})
		.catch(() => {
			if (!res.headersSent) {
				res.status(500).json({ error: "Live video transcode failed" });
			}
		});
}

function ensureMediaDirectories() {
	const musicDir = path.join(DEFAULT_MEDIA_ROOT, "Music");
	const audiobookDir = path.join(DEFAULT_MEDIA_ROOT, "Audiobooks");
	const videoDir = path.join(DEFAULT_MEDIA_ROOT, "Videos");

	fs.mkdirSync(musicDir, { recursive: true });
	fs.mkdirSync(audiobookDir, { recursive: true });
	fs.mkdirSync(videoDir, { recursive: true });
	// Migrate old "general" folder to "generali" if present
	const oldGeneralDir = path.join(videoDir, "general");
	const newGeneraliDir = path.join(videoDir, "generali");
	try {
		if (fs.existsSync(oldGeneralDir) && !fs.existsSync(newGeneraliDir)) {
			fs.renameSync(oldGeneralDir, newGeneraliDir);
		}
	} catch {}
	for (const folderCfg of Object.values(PROTECTED_VIDEO_FOLDERS)) {
		fs.mkdirSync(path.join(videoDir, folderCfg.name), { recursive: true });
	}

	// Remove old synthesized starter demo files so only real user musics & audiobooks appear
	const oldPlaceholders = [
		path.join(musicDir, "Purple_Horizon_Lossless_Master.wav"),
		path.join(musicDir, "Emerald_Pulse_Bass_Session.wav"),
		path.join(musicDir, "Velvet_Nocturne_Spatial_Audio.wav"),
		path.join(audiobookDir, "The_Architecture_of_Sound_Unabridged.m4b"),
		path.join(audiobookDir, "Chronicles_of_Purple_Cosmos_Vol1.m4b"),
	];
	for (const p of oldPlaceholders) {
		try {
			if (fs.existsSync(p)) fs.unlinkSync(p);
		} catch {}
	}
}

ensureMediaDirectories();

// Redis client setup
const redisClient = redis.createClient({
	url: process.env.REDIS_URL || "redis://localhost:6379",
});

redisClient.on("error", (err) => {
	console.error("Redis error:", err);
});

const DEFAULT_USER = process.env.MUSICX_USER || "iomanenti";
const DEFAULT_PASSWORD = process.env.MUSICX_PASSWORD || "change-me";

redisClient.connect().then(async () => {
	console.log("Connected to Redis");

	await seedRedisFromDumpIfEmpty(redisClient);

	const existingDefaultUser = await redisClient
		.hGetAll(`user:${DEFAULT_USER}`)
		.catch(() => ({}));
	const hasExplicitEnvPassword = Boolean(process.env.MUSICX_PASSWORD);
	const hasRestoredUser = Boolean(
		existingDefaultUser?.passwordHash || existingDefaultUser?.password,
	);
	if (hasExplicitEnvPassword || !hasRestoredUser) {
		const passwordHash = await bcrypt.hash(DEFAULT_PASSWORD, 10);
		await redisClient
			.hSet(`user:${DEFAULT_USER}`, {
				username: DEFAULT_USER,
				passwordHash,
			})
			.catch(() => {});
		await redisClient.hDel(`user:${DEFAULT_USER}`, "password").catch(() => {});
	}
});

// Middleware
app.use(cors({ origin: true, credentials: true }));
app.use(compression());
app.use(express.json({ limit: "500mb" }));
app.use(express.urlencoded({ extended: true, limit: "500mb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use(express.static(path.join(__dirname, "web")));
app.use("/api/cover", express.static(COVERS_DIR));

app.use(
	session({
		store: new RedisStore({ client: redisClient }),
		secret: process.env.SESSION_SECRET || "musicx-purple-secret-key",
		resave: false,
		saveUninitialized: false,
		cookie: { secure: false, maxAge: 10 * 365 * 24 * 60 * 60 * 1000 },
	}),
);

const requireAuth = async (req, res, next) => {
	const authHeader = req.headers.authorization || "";
	const token = authHeader.startsWith("Bearer ")
		? authHeader.slice("Bearer ".length)
		: req.query.token || null;

	if (req.session?.user) {
		req.authUser = req.session.user;
		if (token) req.authToken = token;
		return next();
	}

	if (token) {
		try {
			const username = await redisClient.get(`token:${token}`);
			if (username) {
				req.authUser = username;
				req.authToken = token;
				return next();
			}
		} catch {}
	}

	res.status(401).json({ error: "Unauthorized" });
};

function getProtectedVideoFolderForPath(filePath) {
	if (!filePath) return null;
	const resolved = path.resolve(filePath);
	const videosRoot = path.resolve(VIDEOS_DIR);
	const rel = path.relative(videosRoot, resolved);
	if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
		const parts = rel.split(path.sep);
		if (parts.length >= 2) {
			const folder = parts[0].toLowerCase();
			if (PROTECTED_VIDEO_FOLDERS[folder]) return folder;
		}
	}
	const parentName = path.basename(path.dirname(resolved)).toLowerCase();
	const grandParentName = path
		.basename(path.dirname(path.dirname(resolved)))
		.toLowerCase();
	if (PROTECTED_VIDEO_FOLDERS[parentName] && grandParentName === "videos") {
		return parentName;
	}
	return null;
}

function verifyFolderPin(folderKey, candidatePin) {
	const cfg = PROTECTED_VIDEO_FOLDERS[folderKey];
	if (!cfg) return false;
	const a = Buffer.from(String(candidatePin || "").trim(), "utf8");
	const b = Buffer.from(cfg.pin, "utf8");
	if (a.length !== b.length) return false;
	return crypto.timingSafeEqual(a, b);
}

function folderUnlockRedisKey(token, folderKey) {
	return `musicx:video_unlock:${token}:${folderKey}`;
}

async function isFolderUnlocked(req, folderKey) {
	if (req.session?.unlockedVideoFolders?.[folderKey]) return true;
	if (req.authToken) {
		try {
			const val = await redisClient.get(
				folderUnlockRedisKey(req.authToken, folderKey),
			);
			if (val === "1") return true;
		} catch {}
	}
	return false;
}

async function markFolderUnlocked(req, folderKey) {
	if (req.session?.user) {
		req.session.unlockedVideoFolders = {
			...(req.session.unlockedVideoFolders || {}),
			[folderKey]: true,
		};
		await new Promise((resolve) => req.session.save(() => resolve()));
	}
	if (req.authToken) {
		await redisClient
			.set(folderUnlockRedisKey(req.authToken, folderKey), "1", {
				EX: 24 * 60 * 60,
			})
			.catch(() => {});
	}
}

async function markFolderLocked(req, folderKey) {
	if (req.session?.unlockedVideoFolders?.[folderKey]) {
		delete req.session.unlockedVideoFolders[folderKey];
		await new Promise((resolve) => req.session.save(() => resolve()));
	}
	if (req.authToken) {
		await redisClient
			.del(folderUnlockRedisKey(req.authToken, folderKey))
			.catch(() => {});
	}
}

function trackIdFromPath(filePath) {
	return crypto.createHash("md5").update(filePath).digest("hex").slice(0, 16);
}

const SAMPLE_ALBUM_MAPPING = {
	"Purple Horizon Lossless Master": {
		title: "01 - Midnight City (Studio Session)",
		artist: "M83",
		album: "Hurry Up, We're Dreaming",
		trackNumber: 1,
	},
	"Velvet Nocturne Spatial Audio": {
		title: "02 - Reunion (Spatial Master)",
		artist: "M83",
		album: "Hurry Up, We're Dreaming",
		trackNumber: 2,
	},
	"Emerald Pulse Bass Session": {
		title: "01 - Instant Crush (Emerald Mix)",
		artist: "Daft Punk",
		album: "Random Access Memories",
		trackNumber: 1,
	},
	"The Architecture of Sound Unabridged": {
		title: "Dune (Unabridged M4B)",
		artist: "Frank Herbert",
		album: "Dune",
		trackNumber: 1,
	},
	"Chronicles of Purple Cosmos Vol1": {
		title: "Foundation (M4B Audiobook)",
		artist: "Isaac Asimov",
		album: "Foundation",
		trackNumber: 1,
	},
};

function isAlbumCoverValidOnDisk(alb) {
	if (!alb?.processed || !alb.coverUri) return false;
	if (alb.coverUri.startsWith("/api/cover/")) {
		const fileOnDisk = path.join(COVERS_DIR, path.basename(alb.coverUri));
		return fs.existsSync(fileOnDisk);
	}
	return alb.coverSource === "metadata" || alb.coverSource === "internet";
}

function classifyMediaType(filePath, ext) {
	if (VIDEO_EXTS.has(ext)) return "video";
	if (AUDIOBOOK_EXTS.has(ext)) return "audiobook";

	const resolved = path.resolve(filePath);
	const musicRoot = path.resolve(DEFAULT_MEDIA_ROOT, "Music");
	const relMusic = path.relative(musicRoot, resolved);
	if (relMusic && !relMusic.startsWith("..") && !path.isAbsolute(relMusic)) {
		return "music";
	}

	const audiobooksRoot = path.resolve(DEFAULT_MEDIA_ROOT, "Audiobooks");
	const relBooks = path.relative(audiobooksRoot, resolved);
	if (relBooks && !relBooks.startsWith("..") && !path.isAbsolute(relBooks)) {
		return "audiobook";
	}

	const dirSegments = path.dirname(resolved).split(path.sep);
	if (
		dirSegments.some((seg) => /^(audiobooks?|audio[\s_-]*books?)$/i.test(seg))
	) {
		return "audiobook";
	}
	return "music";
}

function getOrBuildTrackEntryFast(filePath) {
	let statSize = 0;
	let mtimeMs = Date.now();
	try {
		const st = fs.statSync(filePath);
		statSize = st.size;
		mtimeMs = Math.floor(st.mtimeMs);
	} catch {}

	const ext = path.extname(filePath).toLowerCase();
	const mediaType = classifyMediaType(filePath, ext);
	const videoFolder = getProtectedVideoFolderForPath(filePath);
	const cached = serverNanoDb.tracks[filePath];
	if (
		cached?.processed &&
		cached.mediaType === mediaType &&
		hasFreshChapters(cached) &&
		hasFreshMetadata(cached) &&
		cached.sizeBytes === statSize
	) {
		const alb = serverNanoDb.albums[cached.albumKey];
		if (isAlbumCoverValidOnDisk(alb)) {
			return {
				...cached,
				videoFolder,
				coverUri: alb.coverUri,
				coverSource: alb.coverSource,
			};
		}
	}

	const filename = path.basename(filePath);
	const base = path.basename(filePath, ext);
	const dirPath = path.dirname(filePath);
	const folderName = path.basename(dirPath).normalize("NFC");

	const cleanBaseTitle = base.normalize("NFC").replace(/[_-]+/g, " ").trim();
	const samplePreset = SAMPLE_ALBUM_MAPPING[cleanBaseTitle];
	const parsedNums = parseTrackNumberFromFilename(filename);
	const isGenericFolder =
		/^(music|musics|audiobooks|videos|compilations|download|downloads|media)$/i.test(
			(folderName || "").trim(),
		);

	const safeCachedText = (val) =>
		typeof val === "string" && !hasReplacementChar(val) ? val : null;
	const title =
		safeCachedText(cached?.title) || samplePreset?.title || cleanBaseTitle;
	const artist =
		safeCachedText(cached?.artist) || samplePreset?.artist || "Unknown Artist";
	const album =
		safeCachedText(cached?.album) ||
		samplePreset?.album ||
		(mediaType === "audiobook"
			? title
			: folderName && !isGenericFolder
				? folderName
				: title);
	const trackNumber =
		cached?.trackNumber ||
		samplePreset?.trackNumber ||
		parsedNums.trackNumber ||
		0;
	const discNumber = cached?.discNumber || parsedNums.discNumber || 1;
	const albumKey = makeAlbumKey(mediaType, album, title);
	const existingAlb = serverNanoDb.albums[albumKey];
	const albValid = isAlbumCoverValidOnDisk(existingAlb);

	const id = trackIdFromPath(filePath);
	const coverUri = albValid
		? existingAlb.coverUri
		: generateAlbumCoverSvgDataUri({
				title,
				artist,
				album,
				mediaType,
				seed: title.length,
			});

	const chapters =
		hasFreshChapters(cached) && Array.isArray(cached?.chapters)
			? cached.chapters
			: [];

	return {
		id,
		filename,
		title,
		artist,
		album,
		albumKey,
		trackNumber,
		discNumber,
		format: ext.replace(".", "").toUpperCase(),
		ext,
		mediaType,
		coverUri,
		coverSource: albValid ? existingAlb.coverSource : "pending",
		// Only mark processed if THIS track was processed AND unchanged on disk AND its mediaType matches AND its album cover exists on disk
		processed: Boolean(
			cached?.processed &&
				cached.sizeBytes === statSize &&
				cached.mediaType === mediaType &&
				albValid &&
				hasFreshChapters(cached) &&
				hasFreshMetadata(cached),
		),
		filePath,
		directory: dirPath,
		folderName,
		videoFolder,
		sizeBytes: statSize,
		updatedAt: mtimeMs,
		chapters,
		streamUrl: `/api/stream/${id}`,
	};
}

let serverBgProcessing = false;
async function processUnprocessedServerTracksInBackground(tracks) {
	if (serverBgProcessing) return;
	serverBgProcessing = true;
	try {
		let changed = false;
		for (const cachedPath of Object.keys(serverNanoDb.tracks)) {
			if (!fs.existsSync(cachedPath)) {
				delete serverNanoDb.tracks[cachedPath];
				changed = true;
			}
		}
		for (const track of tracks) {
			const cachedTrack = serverNanoDb.tracks[track.filePath];
			if (
				cachedTrack?.processed &&
				cachedTrack.sizeBytes === track.sizeBytes &&
				cachedTrack.mediaType === track.mediaType &&
				hasFreshChapters(cachedTrack) &&
				hasFreshMetadata(cachedTrack) &&
				isAlbumCoverValidOnDisk(serverNanoDb.albums[cachedTrack.albumKey])
			) {
				continue;
			}
			let title = track.title;
			let artist = track.artist;
			let album = track.album;
			let trackNumber = track.trackNumber || 0;
			let discNumber = track.discNumber || 1;
			let albumKey = track.albumKey;
			let chapters = [];

			// 1. Always extract embedded file metadata (title, artist, album, trackNumber, embedded cover, real M4B chapters)
			const embedded = extractFileEmbeddedMetadata(track.filePath);
			if (embedded) {
				if (embedded.title) title = embedded.title;
				if (embedded.artist) artist = embedded.artist;
				if (embedded.album) album = embedded.album;
				// If an M4B file's ©nam tag holds the first chapter name ("Créditos Iniciais"), use its ©alb book title!
				if (
					track.mediaType === "audiobook" &&
					embedded.album &&
					(!embedded.title ||
						/^(cr[eé?\ufffd]ditos|cap[ií?\ufffd]tulo|abertura|introdu|chapter|part)\b/i.test(
							embedded.title,
						))
				) {
					title = embedded.album;
				}
				if (embedded.trackNumber > 0) trackNumber = embedded.trackNumber;
				if (embedded.discNumber > 0) discNumber = embedded.discNumber;
				if (Array.isArray(embedded.chapters) && embedded.chapters.length > 0) {
					chapters = embedded.chapters;
				}
				albumKey = makeAlbumKey(track.mediaType, album, title);
			}

			// 2. Check if this album's cover is already valid on disk in NanoDB
			const existingAlb = serverNanoDb.albums[albumKey];
			let coverUri = track.coverUri;
			let coverSource = "generated";

			if (isAlbumCoverValidOnDisk(existingAlb)) {
				coverUri = existingAlb.coverUri;
				coverSource = existingAlb.coverSource;
			} else {
				// 3. Save embedded cover if present, otherwise download cover from internet and save offline!
				if (embedded?.imageBuf) {
					coverUri = saveCoverBufferOffline(
						albumKey,
						embedded.imageBuf,
						embedded.imageExt || "jpg",
					);
					coverSource = "metadata";
				} else {
					const internetCover = await fetchInternetCoverAndSaveOffline({
						albumKey,
						title,
						artist,
						album,
						mediaType: track.mediaType,
					});
					if (internetCover) {
						coverUri = internetCover;
						coverSource = "internet";
					}
				}

				serverNanoDb.albums[albumKey] = {
					albumKey,
					title: album,
					artist,
					mediaType: track.mediaType,
					coverUri,
					coverSource,
					processed: true,
					updatedAt: Date.now(),
				};
			}

			serverNanoDb.tracks[track.filePath] = {
				...track,
				title,
				artist,
				album,
				trackNumber,
				discNumber,
				albumKey,
				coverUri,
				coverSource,
				chapters,
				chaptersVersion: CHAPTERS_VERSION,
				metadataVersion: METADATA_VERSION,
				processed: true,
			};
			changed = true;
		}
		// Prune orphaned album entries left behind after metadata re-extraction or file removal
		const activeAlbumKeys = new Set(
			Object.values(serverNanoDb.tracks)
				.map((t) => t?.albumKey)
				.filter(Boolean),
		);
		for (const albKey of Object.keys(serverNanoDb.albums)) {
			if (!activeAlbumKeys.has(albKey)) {
				delete serverNanoDb.albums[albKey];
				changed = true;
			}
		}
		if (changed) saveServerNanoDb();
	} catch (err) {
		console.error("Background NanoDB cover processor error:", err);
	} finally {
		serverBgProcessing = false;
	}
}

function scanDirectoryRecursive(dirPath, maxDepth = 4, currentDepth = 0) {
	const results = [];
	if (currentDepth > maxDepth || !fs.existsSync(dirPath)) return results;

	let entries = [];
	try {
		entries = fs.readdirSync(dirPath, { withFileTypes: true });
	} catch {
		return results;
	}

	for (const entry of entries) {
		if (entry.name.startsWith(".")) continue;
		const fullPath = path.join(dirPath, entry.name);
		if (entry.isDirectory()) {
			results.push(
				...scanDirectoryRecursive(fullPath, maxDepth, currentDepth + 1),
			);
		} else if (entry.isFile()) {
			const ext = path.extname(entry.name).toLowerCase();
			if (
				AUDIO_EXTS.has(ext) ||
				AUDIOBOOK_EXTS.has(ext) ||
				VIDEO_EXTS.has(ext)
			) {
				results.push(getOrBuildTrackEntryFast(fullPath));
			}
		}
	}
	return results;
}

async function getUserSettings(user) {
	const defaultDirs = [
		path.join(DEFAULT_MEDIA_ROOT, "Music"),
		path.join(DEFAULT_MEDIA_ROOT, "Audiobooks"),
		path.join(DEFAULT_MEDIA_ROOT, "Videos"),
	];

	try {
		const raw = await redisClient.get(`musicx:settings:${user}`);
		if (raw) {
			const parsed = JSON.parse(raw);
			return {
				scanMode: parsed.scanMode || "all",
				directories:
					Array.isArray(parsed.directories) && parsed.directories.length > 0
						? parsed.directories
						: defaultDirs.map((d) => ({ path: d, enabled: true })),
				gaplessPlayback: parsed.gaplessPlayback ?? true,
				eqPreset: parsed.eqPreset || "purple_studio",
				eqBands: parsed.eqBands || [3, 2, 0, 2, 4],
				preamp: parsed.preamp ?? 1.5,
			};
		}
	} catch {}

	return {
		scanMode: "all",
		directories: defaultDirs.map((d) => ({ path: d, enabled: true })),
		gaplessPlayback: true, // Standard & enabled from moment zero
		eqPreset: "purple_studio",
		eqBands: [3, 2, 0, 2, 4],
		preamp: 1.5,
	};
}

async function saveUserSettings(user, settings) {
	await redisClient.set(`musicx:settings:${user}`, JSON.stringify(settings));
}

async function discoverUserLibrary(user, { onlyVideoFolder = null } = {}) {
	const settings = await getUserSettings(user);
	const mapById = new Map();

	if (onlyVideoFolder) {
		const folderCfg = PROTECTED_VIDEO_FOLDERS[onlyVideoFolder];
		if (folderCfg) {
			const folderDir = path.join(VIDEOS_DIR, folderCfg.name);
			fs.mkdirSync(folderDir, { recursive: true });
			for (const t of scanDirectoryRecursive(folderDir)) {
				if (t.mediaType === "video") {
					mapById.set(t.id, { ...t, videoFolder: onlyVideoFolder });
				}
			}
			for (const dirObj of settings.directories) {
				if (dirObj?.path && fs.existsSync(dirObj.path)) {
					for (const t of scanDirectoryRecursive(dirObj.path)) {
						if (t.mediaType === "video" && t.videoFolder === onlyVideoFolder) {
							mapById.set(t.id, t);
						}
					}
				}
			}
		}
	} else if (settings.scanMode === "all") {
		for (const t of scanDirectoryRecursive(DEFAULT_MEDIA_ROOT)) {
			if (t.videoFolder && PROTECTED_VIDEO_FOLDERS[t.videoFolder]) continue;
			mapById.set(t.id, t);
		}
		for (const dirObj of settings.directories) {
			if (dirObj?.path && fs.existsSync(dirObj.path)) {
				for (const t of scanDirectoryRecursive(dirObj.path)) {
					if (t.videoFolder && PROTECTED_VIDEO_FOLDERS[t.videoFolder]) continue;
					mapById.set(t.id, t);
				}
			}
		}
	} else {
		for (const dirObj of settings.directories) {
			if (dirObj?.enabled && dirObj?.path && fs.existsSync(dirObj.path)) {
				for (const t of scanDirectoryRecursive(dirObj.path)) {
					if (t.videoFolder && PROTECTED_VIDEO_FOLDERS[t.videoFolder]) continue;
					mapById.set(t.id, t);
				}
			}
		}
	}

	const progressMap = await redisClient.hGetAll(`musicx:progress:${user}`);
	const favoritesSet = new Set(
		await redisClient.sMembers(`musicx:favorites:${user}`),
	);

	const tracks = [];
	const unprocessed = [];
	for (const track of mapById.values()) {
		let progress = { positionSec: 0, durationSec: 0, bookmarks: [], speed: 1 };
		if (progressMap?.[track.id]) {
			try {
				progress = { ...progress, ...JSON.parse(progressMap[track.id]) };
			} catch {}
		}
		if (!track.processed) unprocessed.push(track);
		tracks.push({
			...track,
			favorite: favoritesSet.has(track.id),
			progress,
		});
	}

	for (const t of tracks) {
		await redisClient.hSet("musicx:filemap", t.id, t.filePath).catch(() => {});
	}

	if (unprocessed.length > 0) {
		setImmediate(() => {
			processUnprocessedServerTracksInBackground(unprocessed);
		});
	}

	const albumList = Object.values(serverNanoDb.albums);
	const nanoDbStats = {
		totalTracks: Object.keys(serverNanoDb.tracks).length,
		totalAlbums: albumList.length,
		processedAlbums: albumList.filter((a) => a.processed).length,
		metadataCovers: albumList.filter((a) => a.coverSource === "metadata")
			.length,
		internetCovers: albumList.filter((a) => a.coverSource === "internet")
			.length,
		pendingCount: unprocessed.length,
	};

	const videoFolders = Object.values(PROTECTED_VIDEO_FOLDERS).map((f) => ({
		name: f.name,
		pinProtected: true,
	}));

	return { tracks, settings, nanoDbStats, videoFolders };
}

// ============================================================================
// AUTHENTICATION ENDPOINTS
// ============================================================================
app.post("/api/login", async (req, res) => {
	const { username, password } = req.body;
	if (!username || !password) {
		return res.status(400).json({ error: "Username and password required" });
	}
	try {
		const user = await redisClient.hGetAll(`user:${username}`);
		let validPassword = false;
		if (user?.passwordHash) {
			validPassword = await bcrypt.compare(password, user.passwordHash);
		}
		if (!validPassword && user?.password) {
			validPassword = user.password === password;
		}
		if (!validPassword) {
			return res.status(401).json({ error: "Invalid credentials" });
		}
		req.session.user = username;
		req.session.save();

		const token = crypto.randomBytes(32).toString("hex");
		await redisClient.set(`token:${token}`, username, {
			EX: 10 * 365 * 24 * 60 * 60,
		});
		res.json({ success: true, user: username, token });
	} catch (err) {
		console.error("Login error:", err);
		res.status(500).json({ error: "Server error" });
	}
});

app.post("/api/logout", async (req, res) => {
	if (req.session) req.session.destroy(() => {});
	const authHeader = req.headers.authorization || "";
	const token = authHeader.startsWith("Bearer ")
		? authHeader.slice("Bearer ".length)
		: null;
	if (token) {
		await redisClient.del(`token:${token}`);
		for (const folderKey of Object.keys(PROTECTED_VIDEO_FOLDERS)) {
			await redisClient
				.del(folderUnlockRedisKey(token, folderKey))
				.catch(() => {});
		}
	}
	res.json({ success: true });
});

app.get("/api/auth/status", async (req, res) => {
	if (req.session?.user) {
		return res.json({ authenticated: true, user: req.session.user });
	}
	const authHeader = req.headers.authorization || "";
	const token = authHeader.startsWith("Bearer ")
		? authHeader.slice("Bearer ".length)
		: null;
	if (token) {
		const username = await redisClient.get(`token:${token}`);
		if (username) {
			return res.json({ authenticated: true, user: username });
		}
	}
	res.json({ authenticated: false, user: null });
});

// ============================================================================
// LIBRARY, NANODB COVER FETCHER, DIRECTORIES, UPLOAD & STREAMING ENDPOINTS
// ============================================================================
app.get("/api/library", requireAuth, async (req, res) => {
	try {
		const data = await discoverUserLibrary(req.authUser);
		res.json(data);
	} catch (err) {
		console.error("Library error:", err);
		res.status(500).json({ error: "Failed to load media library" });
	}
});

app.post(
	"/api/videos/folders/:folder/unlock",
	requireAuth,
	async (req, res) => {
		try {
			const folderKey = String(req.params.folder || "").toLowerCase();
			const cfg = PROTECTED_VIDEO_FOLDERS[folderKey];
			if (!cfg) {
				return res.status(404).json({ error: "Video folder not found" });
			}
			const { pin } = req.body || {};
			if (!verifyFolderPin(folderKey, pin)) {
				return res.status(403).json({ error: "Incorrect PIN" });
			}
			await markFolderUnlocked(req, folderKey);
			const data = await discoverUserLibrary(req.authUser, {
				onlyVideoFolder: folderKey,
			});
			res.json({
				success: true,
				folder: cfg.name,
				tracks: data.tracks,
			});
		} catch (err) {
			console.error("Video folder unlock error:", err);
			res.status(500).json({ error: "Failed to unlock video folder" });
		}
	},
);

app.get("/api/videos/folders/:folder/tracks", requireAuth, async (req, res) => {
	try {
		const folderKey = String(req.params.folder || "").toLowerCase();
		const cfg = PROTECTED_VIDEO_FOLDERS[folderKey];
		if (!cfg) {
			return res.status(404).json({ error: "Video folder not found" });
		}
		if (!(await isFolderUnlocked(req, folderKey))) {
			return res.status(403).json({ error: "Folder locked", locked: true });
		}
		const data = await discoverUserLibrary(req.authUser, {
			onlyVideoFolder: folderKey,
		});
		res.json({
			folder: cfg.name,
			tracks: data.tracks,
		});
	} catch (err) {
		console.error("Video folder tracks error:", err);
		res.status(500).json({ error: "Failed to load folder videos" });
	}
});

app.post("/api/videos/folders/:folder/lock", requireAuth, async (req, res) => {
	try {
		const folderKey = String(req.params.folder || "").toLowerCase();
		if (!PROTECTED_VIDEO_FOLDERS[folderKey]) {
			return res.status(404).json({ error: "Video folder not found" });
		}
		await markFolderLocked(req, folderKey);
		res.json({ success: true, folder: folderKey, locked: true });
	} catch (err) {
		console.error("Video folder lock error:", err);
		res.status(500).json({ error: "Failed to lock video folder" });
	}
});

app.post("/api/nanodb/fetch-covers", requireAuth, async (req, res) => {
	try {
		const data = await discoverUserLibrary(req.authUser);
		await processUnprocessedServerTracksInBackground(data.tracks);
		const updated = await discoverUserLibrary(req.authUser);
		res.json({ success: true, ...updated });
	} catch (err) {
		console.error("Fetch covers error:", err);
		res.status(500).json({ error: "Failed to fetch covers" });
	}
});

app.get("/api/directories", requireAuth, async (req, res) => {
	try {
		const settings = await getUserSettings(req.authUser);
		const directoriesWithStatus = settings.directories.map((d) => ({
			...d,
			exists: fs.existsSync(d.path),
			trackCount: fs.existsSync(d.path)
				? scanDirectoryRecursive(d.path).length
				: 0,
		}));
		res.json({
			scanMode: settings.scanMode,
			defaultRoot: DEFAULT_MEDIA_ROOT,
			directories: directoriesWithStatus,
		});
	} catch (err) {
		console.error("Get directories error:", err);
		res.status(500).json({ error: "Failed to fetch directories" });
	}
});

app.post("/api/directories", requireAuth, async (req, res) => {
	try {
		const { action, directoryPath, scanMode, directories } = req.body || {};
		const settings = await getUserSettings(req.authUser);

		if (scanMode === "all" || scanMode === "directories") {
			settings.scanMode = scanMode;
		}

		if (Array.isArray(directories)) {
			settings.directories = directories;
		} else if (action === "add" && directoryPath) {
			const resolved = path.isAbsolute(directoryPath)
				? directoryPath
				: path.join(DEFAULT_MEDIA_ROOT, directoryPath);
			if (!fs.existsSync(resolved)) {
				try {
					fs.mkdirSync(resolved, { recursive: true });
				} catch {}
			}
			const exists = settings.directories.some((d) => d.path === resolved);
			if (!exists) {
				settings.directories.push({ path: resolved, enabled: true });
			}
		} else if (action === "toggle" && directoryPath) {
			settings.directories = settings.directories.map((d) =>
				d.path === directoryPath ? { ...d, enabled: !d.enabled } : d,
			);
		} else if (action === "remove" && directoryPath) {
			settings.directories = settings.directories.filter(
				(d) => d.path !== directoryPath,
			);
		}

		await saveUserSettings(req.authUser, settings);
		const data = await discoverUserLibrary(req.authUser);
		res.json({
			success: true,
			scanMode: settings.scanMode,
			directories: settings.directories,
			tracks: data.tracks,
			nanoDbStats: data.nanoDbStats,
		});
	} catch (err) {
		console.error("Update directories error:", err);
		res.status(500).json({ error: "Failed to update directories" });
	}
});

app.get("/api/video-web/:id", requireAuth, async (req, res) => {
	try {
		const { id } = req.params;
		let filePath = await redisClient.hGet("musicx:filemap", id);

		if (!filePath || !fs.existsSync(filePath)) {
			const allTracks = scanDirectoryRecursive(DEFAULT_MEDIA_ROOT);
			const found = allTracks.find((t) => t.id === id);
			if (found) {
				filePath = found.filePath;
				await redisClient.hSet("musicx:filemap", id, filePath).catch(() => {});
			}
		}

		if (!filePath || !fs.existsSync(filePath)) {
			return res.status(404).json({ error: "Media file not found" });
		}

		const protectedFolder = getProtectedVideoFolderForPath(filePath);
		if (protectedFolder && !(await isFolderUnlocked(req, protectedFolder))) {
			return res.status(403).json({ error: "Folder locked" });
		}

		const ext = path.extname(filePath).toLowerCase();
		if (!WEB_REMUX_VIDEO_EXTS.has(ext)) {
			return res.json({
				ready: true,
				streamUrl: `/api/stream/${id}`,
			});
		}

		if (isWebCachedMp4Ready(id, filePath)) {
			return res.json({
				ready: true,
				streamUrl: `/api/stream/${id}?web=1`,
			});
		}

		// Start remux immediately for the requested video (deduplicated in-flight)
		runFfmpegWebRemux(id, filePath).catch(() => {});
		res.json({
			ready: false,
			preparing: true,
			streamUrl: `/api/stream/${id}?web=1`,
		});
	} catch (err) {
		console.error("Video web prepare error:", err);
		res.status(500).json({ error: "Failed to prepare video for web" });
	}
});

app.get("/api/stream/:id", requireAuth, async (req, res) => {
	try {
		const { id } = req.params;
		let filePath = await redisClient.hGet("musicx:filemap", id);

		if (!filePath || !fs.existsSync(filePath)) {
			const allTracks = scanDirectoryRecursive(DEFAULT_MEDIA_ROOT);
			const found = allTracks.find((t) => t.id === id);
			if (found) {
				filePath = found.filePath;
				await redisClient.hSet("musicx:filemap", id, filePath).catch(() => {});
			}
		}

		if (!filePath || !fs.existsSync(filePath)) {
			return res.status(404).json({ error: "Media file not found" });
		}

		const protectedFolder = getProtectedVideoFolderForPath(filePath);
		if (protectedFolder && !(await isFolderUnlocked(req, protectedFolder))) {
			return res.status(403).json({ error: "Folder locked" });
		}

		let streamPath = filePath;
		let ext = path.extname(filePath).toLowerCase();
		if (req.query.web === "1" && WEB_REMUX_VIDEO_EXTS.has(ext)) {
			if (isWebCachedMp4Ready(id, filePath)) {
				streamPath = getWebCachedMp4Path(id, filePath);
				ext = ".mp4";
			} else {
				// Start background faststart MP4 cache for future instant-seek playback,
				// while streaming live fragmented MP4 immediately (<1s startup, zero wait!)
				runFfmpegWebRemux(id, filePath).catch(() => {});
				streamLiveFragmentedMp4(filePath, req, res);
				return;
			}
		}

		const stat = fs.statSync(streamPath);
		const fileSize = stat.size;
		const contentType = MIME_MAP[ext] || "application/octet-stream";
		const range = req.headers.range;

		if (range) {
			const parts = range.replace(/bytes=/, "").split("-");
			const start = Number.parseInt(parts[0], 10);
			const end = parts[1] ? Number.parseInt(parts[1], 10) : fileSize - 1;

			if (start >= fileSize || end >= fileSize) {
				res.writeHead(416, {
					"Content-Range": `bytes */${fileSize}`,
				});
				return res.end();
			}

			const chunkSize = end - start + 1;
			const fileStream = fs.createReadStream(streamPath, { start, end });
			res.writeHead(206, {
				"Content-Range": `bytes ${start}-${end}/${fileSize}`,
				"Accept-Ranges": "bytes",
				"Content-Length": chunkSize,
				"Content-Type": contentType,
				"Cache-Control": "no-cache",
			});
			fileStream.pipe(res);
		} else {
			res.writeHead(200, {
				"Content-Length": fileSize,
				"Content-Type": contentType,
				"Accept-Ranges": "bytes",
				"Cache-Control": "no-cache",
			});
			fs.createReadStream(streamPath).pipe(res);
		}
	} catch (err) {
		console.error("Stream error:", err);
		res.status(500).json({ error: "Streaming failed" });
	}
});

// Raw Binary Stream Upload (Supports multi-GB .m4b Audiobooks, Videos, and Music files without base64 bloat)
app.post("/api/upload-stream", requireAuth, async (req, res) => {
	try {
		const rawFilename = decodeURIComponent(
			String(req.headers["x-filename"] || req.query.filename || ""),
		);
		const rawFolder = decodeURIComponent(
			String(req.headers["x-folder"] || req.query.folder || "Music"),
		);
		const rawSubfolder = decodeURIComponent(
			String(req.headers["x-subfolder"] || req.query.subfolder || ""),
		);

		if (!rawFilename) {
			return res.status(400).json({ error: "x-filename header required" });
		}

		const safeName = path
			.basename(rawFilename)
			.replace(/[^a-zA-Z0-9._ ()[\]&'-]/g, "_");
		const ext = path.extname(safeName).toLowerCase();

		// Automatically route .m4b/.aa/.aax to Audiobooks and videos to Videos if folder was left as Music
		let resolvedFolder = rawFolder || "Music";
		if (AUDIOBOOK_EXTS.has(ext) && resolvedFolder === "Music") {
			resolvedFolder = "Audiobooks";
		} else if (VIDEO_EXTS.has(ext) && resolvedFolder === "Music") {
			resolvedFolder = "Videos";
		}

		const safeSub = rawSubfolder
			? path.basename(rawSubfolder).replace(/[^a-zA-Z0-9._ ()[\]&'-]/g, "_")
			: "";
		const baseDir = path.isAbsolute(resolvedFolder)
			? resolvedFolder
			: path.join(DEFAULT_MEDIA_ROOT, resolvedFolder);
		const targetDir = safeSub ? path.join(baseDir, safeSub) : baseDir;
		const targetPath = path.join(targetDir, safeName);
		const protectedFolder = getProtectedVideoFolderForPath(targetPath);
		if (protectedFolder && !(await isFolderUnlocked(req, protectedFolder))) {
			return res
				.status(403)
				.json({ error: "Unlock folder before uploading into it" });
		}
		fs.mkdirSync(targetDir, { recursive: true });
		await new Promise((resolve, reject) => {
			const writeStream = fs.createWriteStream(targetPath);
			req.pipe(writeStream);
			writeStream.on("finish", resolve);
			writeStream.on("error", reject);
			req.on("error", reject);
		});

		const track = getOrBuildTrackEntryFast(targetPath);
		await redisClient.hSet("musicx:filemap", track.id, targetPath);
		await processUnprocessedServerTracksInBackground([track]);
		const updatedTrack = getOrBuildTrackEntryFast(targetPath);

		res.json({ success: true, track: updatedTrack });
	} catch (err) {
		console.error("Stream upload error:", err);
		res.status(500).json({ error: "Failed to stream upload media file" });
	}
});

// Upload song-by-song OR an entire folder of songs (preserving album subfolder)
app.post("/api/upload", requireAuth, async (req, res) => {
	try {
		const {
			filename,
			folder = "Music",
			subfolder = "",
			dataBase64,
		} = req.body || {};
		if (!filename || !dataBase64) {
			return res
				.status(400)
				.json({ error: "filename and dataBase64 required" });
		}

		const safeName = path
			.basename(filename)
			.replace(/[^a-zA-Z0-9._ ()[\]&'-]/g, "_");
		const ext = path.extname(safeName).toLowerCase();

		let resolvedFolder = folder || "Music";
		if (AUDIOBOOK_EXTS.has(ext) && resolvedFolder === "Music") {
			resolvedFolder = "Audiobooks";
		} else if (VIDEO_EXTS.has(ext) && resolvedFolder === "Music") {
			resolvedFolder = "Videos";
		}

		const safeSub = subfolder
			? path.basename(subfolder).replace(/[^a-zA-Z0-9._ ()[\]&'-]/g, "_")
			: "";
		const baseDir = path.isAbsolute(resolvedFolder)
			? resolvedFolder
			: path.join(DEFAULT_MEDIA_ROOT, resolvedFolder);
		const targetDir = safeSub ? path.join(baseDir, safeSub) : baseDir;
		const targetPath = path.join(targetDir, safeName);
		const protectedFolder = getProtectedVideoFolderForPath(targetPath);
		if (protectedFolder && !(await isFolderUnlocked(req, protectedFolder))) {
			return res
				.status(403)
				.json({ error: "Unlock folder before uploading into it" });
		}
		fs.mkdirSync(targetDir, { recursive: true });
		const cleanBase64 = dataBase64.includes(",")
			? dataBase64.split(",")[1]
			: dataBase64;
		fs.writeFileSync(targetPath, Buffer.from(cleanBase64, "base64"));

		const track = getOrBuildTrackEntryFast(targetPath);
		await redisClient.hSet("musicx:filemap", track.id, targetPath);
		setImmediate(() => {
			processUnprocessedServerTracksInBackground([track]);
		});

		res.json({ success: true, track });
	} catch (err) {
		console.error("Upload error:", err);
		res.status(500).json({ error: "Failed to upload media file" });
	}
});

app.post("/api/progress/:id", requireAuth, async (req, res) => {
	try {
		const user = req.authUser;
		const { id } = req.params;
		const { positionSec, durationSec, bookmarks, speed, favorite } =
			req.body || {};

		if (typeof favorite === "boolean") {
			if (favorite) {
				await redisClient.sAdd(`musicx:favorites:${user}`, id);
			} else {
				await redisClient.sRem(`musicx:favorites:${user}`, id);
			}
		}

		const raw = await redisClient.hGet(`musicx:progress:${user}`, id);
		let current = {
			positionSec: 0,
			durationSec: 0,
			bookmarks: [],
			speed: 1.0,
			updatedAt: Date.now(),
		};
		if (raw) {
			try {
				current = { ...current, ...JSON.parse(raw) };
			} catch {}
		}

		if (Number.isFinite(Number(positionSec))) {
			current.positionSec = Number(positionSec);
		}
		if (Number.isFinite(Number(durationSec)) && Number(durationSec) > 0) {
			current.durationSec = Number(durationSec);
		}
		if (Array.isArray(bookmarks)) {
			current.bookmarks = bookmarks;
		}
		if (Number.isFinite(Number(speed))) {
			current.speed = Number(speed);
		}
		current.updatedAt = Date.now();

		await redisClient.hSet(
			`musicx:progress:${user}`,
			id,
			JSON.stringify(current),
		);

		res.json({ success: true, progress: current });
	} catch (err) {
		console.error("Progress save error:", err);
		res.status(500).json({ error: "Failed to save progress" });
	}
});

app.get("/api/stats", requireAuth, async (req, res) => {
	try {
		const stats = await buildUserYearlyStats(req.authUser, req.query.year);
		res.json(stats);
	} catch (err) {
		console.error("Get listening stats error:", err);
		res.status(500).json({ error: "Failed to get listening stats" });
	}
});

app.post("/api/stats/listen", requireAuth, async (req, res) => {
	try {
		const bucket = recordListenEvents(req.authUser, req.body || {});
		res.json({
			success: true,
			year: bucket.year,
			musicMinutes: Math.round((bucket.musicSeconds || 0) / 60),
			musicSeconds: Math.round(bucket.musicSeconds || 0),
			musicPlays: bucket.musicPlays || 0,
			audiobookMinutes: Math.round((bucket.audiobookSeconds || 0) / 60),
			audiobookSeconds: Math.round(bucket.audiobookSeconds || 0),
			audiobookPlays: bucket.audiobookPlays || 0,
		});
	} catch (err) {
		console.error("Record listening stats error:", err);
		res.status(500).json({ error: "Failed to record listening stats" });
	}
});

app.get("/api/settings", requireAuth, async (req, res) => {
	try {
		const settings = await getUserSettings(req.authUser);
		res.json(settings);
	} catch (err) {
		console.error("Get settings error:", err);
		res.status(500).json({ error: "Failed to get settings" });
	}
});

app.put("/api/settings", requireAuth, async (req, res) => {
	try {
		const current = await getUserSettings(req.authUser);
		const updated = { ...current, ...req.body };
		await saveUserSettings(req.authUser, updated);
		res.json({ success: true, settings: updated });
	} catch (err) {
		console.error("Save settings error:", err);
		res.status(500).json({ error: "Failed to save settings" });
	}
});

// ============================================================================
// PLAYLISTS (PERSISTED IN NANODB ON DISK + REDIS MIRROR)
// ============================================================================
function getUserPlaylists(user) {
	if (!serverNanoDb.playlists || typeof serverNanoDb.playlists !== "object") {
		serverNanoDb.playlists = {};
	}
	const list = serverNanoDb.playlists[user];
	return Array.isArray(list) ? list : [];
}

function saveUserPlaylists(user, playlists) {
	if (!serverNanoDb.playlists || typeof serverNanoDb.playlists !== "object") {
		serverNanoDb.playlists = {};
	}
	serverNanoDb.playlists[user] = playlists;
	saveServerNanoDb();
	redisClient
		.set(`musicx:playlists:${user}`, JSON.stringify(playlists))
		.catch(() => {});
}

function sanitizeTrackIds(rawIds) {
	if (!Array.isArray(rawIds)) return [];
	const seen = new Set();
	const out = [];
	for (const id of rawIds) {
		const s = String(id || "").trim();
		if (s && !seen.has(s)) {
			seen.add(s);
			out.push(s);
		}
	}
	return out;
}

app.get("/api/playlists", requireAuth, async (req, res) => {
	try {
		const playlists = getUserPlaylists(req.authUser);
		res.json({ playlists });
	} catch (err) {
		console.error("Get playlists error:", err);
		res.status(500).json({ error: "Failed to load playlists" });
	}
});

app.post("/api/playlists", requireAuth, async (req, res) => {
	try {
		const name = String(req.body?.name || "")
			.trim()
			.slice(0, 120);
		if (!name) {
			return res.status(400).json({ error: "Playlist name is required" });
		}
		const trackIds = sanitizeTrackIds(req.body?.trackIds);
		const now = Date.now();
		const playlist = {
			id: `pl_${crypto.randomBytes(6).toString("hex")}`,
			name,
			trackIds,
			createdAt: now,
			updatedAt: now,
		};
		const playlists = [playlist, ...getUserPlaylists(req.authUser)];
		saveUserPlaylists(req.authUser, playlists);
		res.status(201).json({ success: true, playlist, playlists });
	} catch (err) {
		console.error("Create playlist error:", err);
		res.status(500).json({ error: "Failed to create playlist" });
	}
});

app.put("/api/playlists/:id", requireAuth, async (req, res) => {
	try {
		const { id } = req.params;
		const playlists = [...getUserPlaylists(req.authUser)];
		const idx = playlists.findIndex((p) => p.id === id);
		if (idx < 0) {
			return res.status(404).json({ error: "Playlist not found" });
		}
		const current = playlists[idx];
		const nextName =
			req.body?.name !== undefined
				? String(req.body.name || "")
						.trim()
						.slice(0, 120)
				: current.name;
		if (!nextName) {
			return res.status(400).json({ error: "Playlist name is required" });
		}
		const nextTrackIds =
			req.body?.trackIds !== undefined
				? sanitizeTrackIds(req.body.trackIds)
				: current.trackIds;
		const updated = {
			...current,
			name: nextName,
			trackIds: nextTrackIds,
			updatedAt: Date.now(),
		};
		playlists[idx] = updated;
		saveUserPlaylists(req.authUser, playlists);
		res.json({ success: true, playlist: updated, playlists });
	} catch (err) {
		console.error("Update playlist error:", err);
		res.status(500).json({ error: "Failed to update playlist" });
	}
});

app.post("/api/playlists/:id/tracks", requireAuth, async (req, res) => {
	try {
		const { id } = req.params;
		const playlists = [...getUserPlaylists(req.authUser)];
		const idx = playlists.findIndex((p) => p.id === id);
		if (idx < 0) {
			return res.status(404).json({ error: "Playlist not found" });
		}
		const incoming = Array.isArray(req.body?.trackIds)
			? req.body.trackIds
			: req.body?.trackId
				? [req.body.trackId]
				: [];
		const merged = sanitizeTrackIds([
			...(playlists[idx].trackIds || []),
			...incoming,
		]);
		const updated = {
			...playlists[idx],
			trackIds: merged,
			updatedAt: Date.now(),
		};
		playlists[idx] = updated;
		saveUserPlaylists(req.authUser, playlists);
		res.json({ success: true, playlist: updated, playlists });
	} catch (err) {
		console.error("Add playlist tracks error:", err);
		res.status(500).json({ error: "Failed to add songs to playlist" });
	}
});

app.delete(
	"/api/playlists/:id/tracks/:trackId",
	requireAuth,
	async (req, res) => {
		try {
			const { id, trackId } = req.params;
			const playlists = [...getUserPlaylists(req.authUser)];
			const idx = playlists.findIndex((p) => p.id === id);
			if (idx < 0) {
				return res.status(404).json({ error: "Playlist not found" });
			}
			const updated = {
				...playlists[idx],
				trackIds: (playlists[idx].trackIds || []).filter(
					(tid) => tid !== trackId,
				),
				updatedAt: Date.now(),
			};
			playlists[idx] = updated;
			saveUserPlaylists(req.authUser, playlists);
			res.json({ success: true, playlist: updated, playlists });
		} catch (err) {
			console.error("Remove playlist track error:", err);
			res.status(500).json({ error: "Failed to remove song from playlist" });
		}
	},
);

app.delete("/api/playlists/:id", requireAuth, async (req, res) => {
	try {
		const { id } = req.params;
		const playlists = getUserPlaylists(req.authUser).filter((p) => p.id !== id);
		saveUserPlaylists(req.authUser, playlists);
		res.json({ success: true, playlists });
	} catch (err) {
		console.error("Delete playlist error:", err);
		res.status(500).json({ error: "Failed to delete playlist" });
	}
});

// ============================================================================
// SYNCED & PLAIN LYRICS ENGINE (LRCLIB + LYRICS.OVH + SIDECAR .LRC + CACHE)
// ============================================================================
function cleanLyricsQueryField(raw = "", { isTitle = false } = {}) {
	let s = String(raw || "")
		.normalize("NFC")
		.trim();
	if (isTitle) {
		s = s
			.replace(/^\d{1,2}\s*[-_.]\s*\d{1,3}\s+/, "")
			.replace(/^\d{1,3}\s*[-_.)]?\s+/, "");
	}
	s = s
		.replace(
			/\s*[([](official\s*(music\s*)?video|official\s*audio|lyric\s*video|lyrics|audio|remaster(ed)?(\s*\d{4})?|explicit|clean|deluxe(\s*edition)?|bonus\s*track|radio\s*edit|hd|hq|4k|mono|stereo)[^)\]]*[)\]]/gi,
			"",
		)
		.replace(/[_]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	return s;
}

function parseLrcLyrics(lrcText = "") {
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
		// Skip metadata headers like [ar:Artist], [ti:Title], [al:Album]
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
	// Collapse consecutive empty instrumental markers while preserving meaningful pauses
	const cleaned = [];
	for (const line of parsed) {
		if (!line.text) {
			if (cleaned.length > 0 && cleaned[cleaned.length - 1].text === "") {
				continue;
			}
		}
		cleaned.push(line);
	}
	return cleaned;
}

function parsePlainLyrics(plainText = "") {
	return String(plainText || "")
		.split(/\r?\n/)
		.map((l) => l.trim());
}

function lyricsCachePath(cacheKey) {
	const hash = crypto
		.createHash("md5")
		.update(String(cacheKey))
		.digest("hex")
		.slice(0, 18);
	return path.join(LYRICS_DIR, `${hash}.json`);
}

function scoreLrcCandidate(candidate, targetTitle, targetArtist, durationSec) {
	if (!candidate) return -999;
	const hasSynced =
		typeof candidate.syncedLyrics === "string" &&
		candidate.syncedLyrics.trim().length > 0;
	const hasPlain =
		typeof candidate.plainLyrics === "string" &&
		candidate.plainLyrics.trim().length > 0;
	if (!hasSynced && !hasPlain && !candidate.instrumental) return -999;

	const titleS = scoreSimilarity(targetTitle, candidate.trackName || "");
	const artistS = targetArtist
		? scoreArtist(targetArtist, candidate.artistName || "")
		: 60;
	if (titleS < 50 || (targetArtist && artistS < 45)) return -500;

	let score = titleS * 1.4 + artistS * 1.2;
	if (hasSynced) score += 60;
	if (
		Number.isFinite(durationSec) &&
		durationSec > 10 &&
		Number.isFinite(Number(candidate.duration))
	) {
		const diff = Math.abs(durationSec - Number(candidate.duration));
		if (diff <= 3) score += 35;
		else if (diff <= 8) score += 18;
		else if (diff > 25) score -= 45;
	}
	return score;
}

function makeLyricsMetaKey(artist = "", title = "") {
	const t = normBasic(cleanLyricsQueryField(title, { isTitle: true }));
	if (!t) return "";
	const a =
		!artist || GENERIC_ARTIST_RE.test(String(artist).trim())
			? ""
			: normBasic(cleanLyricsQueryField(artist));
	return `meta::${a}::${t}`;
}

function getLyricsFromServerDb(trackId, metaKey) {
	if (!serverNanoDb.lyrics || typeof serverNanoDb.lyrics !== "object") {
		serverNanoDb.lyrics = {};
	}
	if (trackId && serverNanoDb.lyrics[trackId]?.found) {
		return serverNanoDb.lyrics[trackId];
	}
	if (metaKey && serverNanoDb.lyrics[metaKey]?.found) {
		return serverNanoDb.lyrics[metaKey];
	}
	return null;
}

function saveLyricsToServerDb({ trackId = "", metaKey = "", data }) {
	if (!data?.found) return;
	if (!serverNanoDb.lyrics || typeof serverNanoDb.lyrics !== "object") {
		serverNanoDb.lyrics = {};
	}
	const record = {
		found: true,
		synced: Boolean(
			data.synced && Array.isArray(data.lines) && data.lines.length > 0,
		),
		instrumental: Boolean(data.instrumental),
		source: String(data.source || "saved"),
		trackName: String(data.trackName || ""),
		artistName: String(data.artistName || ""),
		lines: Array.isArray(data.lines) ? data.lines : [],
		plainLines: Array.isArray(data.plainLines) ? data.plainLines : [],
		cachedAt: Number(data.cachedAt) || Date.now(),
	};
	let changed = false;
	if (trackId) {
		serverNanoDb.lyrics[trackId] = record;
		try {
			fs.writeFileSync(
				lyricsCachePath(`track::${trackId}`),
				JSON.stringify(record),
			);
		} catch {}
		redisClient
			.hSet("musicx:lyrics", trackId, JSON.stringify(record))
			.catch(() => {});
		changed = true;
	}
	if (metaKey) {
		serverNanoDb.lyrics[metaKey] = record;
		try {
			fs.writeFileSync(lyricsCachePath(metaKey), JSON.stringify(record));
		} catch {}
		changed = true;
	}
	if (changed) saveServerNanoDb();
}

const lyricsInFlight = new Map();

async function fetchLyricsForTrack({
	trackId = "",
	filePath = "",
	title = "",
	artist = "",
	album = "",
	durationSec = 0,
	refresh = false,
}) {
	const cleanTitle = cleanLyricsQueryField(title, { isTitle: true });
	const cleanArtist =
		!artist || GENERIC_ARTIST_RE.test(String(artist).trim())
			? ""
			: cleanLyricsQueryField(artist);
	const cleanAlbum =
		!album || GENERIC_ALBUM_RE.test(String(album).trim())
			? ""
			: cleanLyricsQueryField(album);
	const metaKey = makeLyricsMetaKey(cleanArtist, cleanTitle);

	// 1. Check local .lrc sidecar file right next to the audio file
	if (filePath && fs.existsSync(filePath)) {
		const sidecarLrc = filePath.replace(/\.[^/.]+$/, ".lrc");
		if (fs.existsSync(sidecarLrc)) {
			try {
				const rawLrc = fs.readFileSync(sidecarLrc, "utf8");
				const lines = parseLrcLyrics(rawLrc);
				if (lines.length > 0) {
					const localRes = {
						found: true,
						synced: true,
						instrumental: false,
						source: "local-lrc",
						trackName: cleanTitle || title,
						artistName: cleanArtist || artist,
						lines,
						plainLines: lines.map((l) => l.text).filter(Boolean),
						cachedAt: Date.now(),
					};
					saveLyricsToServerDb({ trackId, metaKey, data: localRes });
					return localRes;
				}
			} catch {}
		}
	}

	// 2a. Check server NanoDB lyrics store first (instant, permanently persisted)
	if (!refresh) {
		const fromDb = getLyricsFromServerDb(trackId, metaKey);
		if (fromDb) {
			// Backfill trackId alias if matched by metaKey
			if (trackId && !serverNanoDb.lyrics?.[trackId]?.found) {
				saveLyricsToServerDb({ trackId, metaKey, data: fromDb });
			}
			return fromDb;
		}
	}

	const cacheKey = trackId
		? `track::${trackId}`
		: metaKey || `meta::${normBasic(cleanArtist)}::${normBasic(cleanTitle)}`;
	const cacheFile = lyricsCachePath(cacheKey);

	// 2b. Disk cache check (unless refresh requested)
	if (!refresh && fs.existsSync(cacheFile)) {
		try {
			const cached = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
			const ageMs = Date.now() - Number(cached?.cachedAt || 0);
			// Keep found lyrics forever (and promote into serverNanoDb.lyrics); retry not-found after 12 hours
			if (cached?.found) {
				saveLyricsToServerDb({ trackId, metaKey, data: cached });
				return cached;
			}
			if (ageMs < 12 * 60 * 60 * 1000) {
				return cached;
			}
		} catch {}
	}

	if (!cleanTitle) {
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

	if (lyricsInFlight.has(cacheKey)) {
		return lyricsInFlight.get(cacheKey);
	}

	const promise = (async () => {
		const headers = {
			"User-Agent": "MusicX/1.0 (https://github.com/io-manenti/musicx)",
		};
		const primaryArtist = cleanArtist
			.split(/\s*(?:&|,|feat\.|ft\.|featuring|x)\s*/i)[0]
			.trim();
		const strippedTitle = cleanTitle.replace(/\s*\([^)]*\)\s*/g, " ").trim();

		let bestMatch = null;
		let source = "none";

		// 3a. Exact lookup on LRCLIB
		if (cleanArtist) {
			try {
				const qs = new URLSearchParams({
					track_name: cleanTitle,
					artist_name: cleanArtist,
				});
				if (cleanAlbum) qs.set("album_name", cleanAlbum);
				if (Number.isFinite(durationSec) && durationSec > 10) {
					qs.set("duration", String(Math.round(durationSec)));
				}
				const res = await fetch(`https://lrclib.net/api/get?${qs.toString()}`, {
					headers,
					signal: AbortSignal.timeout(8000),
				});
				if (res.ok) {
					const data = await res.json();
					if (data?.syncedLyrics || data?.plainLyrics || data?.instrumental) {
						bestMatch = data;
						source = "lrclib";
					}
				}
			} catch {}
		}

		// 3b. Search LRCLIB with track + artist (and stripped title fallback)
		if (!bestMatch?.syncedLyrics) {
			const searchUrls = [];
			if (cleanArtist) {
				const p1 = new URLSearchParams({
					track_name: cleanTitle,
					artist_name: primaryArtist || cleanArtist,
				});
				searchUrls.push(`https://lrclib.net/api/search?${p1.toString()}`);
				if (strippedTitle && strippedTitle !== cleanTitle) {
					const p2 = new URLSearchParams({
						track_name: strippedTitle,
						artist_name: primaryArtist || cleanArtist,
					});
					searchUrls.push(`https://lrclib.net/api/search?${p2.toString()}`);
				}
			}
			const qStr =
				`${primaryArtist || cleanArtist} ${strippedTitle || cleanTitle}`.trim();
			searchUrls.push(
				`https://lrclib.net/api/search?${new URLSearchParams({ q: qStr }).toString()}`,
			);

			let bestScore = bestMatch
				? scoreLrcCandidate(bestMatch, cleanTitle, cleanArtist, durationSec)
				: -999;

			for (const url of searchUrls) {
				try {
					const res = await fetch(url, {
						headers,
						signal: AbortSignal.timeout(8000),
					});
					if (!res.ok) continue;
					const list = await res.json();
					if (!Array.isArray(list)) continue;
					for (const item of list) {
						const sc = scoreLrcCandidate(
							item,
							cleanTitle,
							cleanArtist,
							durationSec,
						);
						if (sc > bestScore) {
							bestScore = sc;
							bestMatch = item;
							source = "lrclib";
						}
					}
					if (bestMatch?.syncedLyrics && bestScore >= 240) break;
				} catch {}
			}
		}

		let result = null;
		if (bestMatch) {
			const syncedLines = bestMatch.syncedLyrics
				? parseLrcLyrics(bestMatch.syncedLyrics)
				: [];
			const plainLines = bestMatch.plainLyrics
				? parsePlainLyrics(bestMatch.plainLyrics)
				: syncedLines.map((l) => l.text);

			result = {
				found: Boolean(
					syncedLines.length > 0 ||
						plainLines.some((l) => l.length > 0) ||
						bestMatch.instrumental,
				),
				synced: syncedLines.length > 0,
				instrumental: Boolean(
					bestMatch.instrumental &&
						syncedLines.length === 0 &&
						!plainLines.some((l) => l.length > 0),
				),
				source,
				trackName: bestMatch.trackName || cleanTitle,
				artistName: bestMatch.artistName || cleanArtist,
				lines: syncedLines,
				plainLines,
				cachedAt: Date.now(),
			};
		}

		// 3c. Fallback to lyrics.ovh for plain lyrics
		if (!result?.found && (primaryArtist || cleanArtist)) {
			try {
				const ovhArtist = encodeURIComponent(primaryArtist || cleanArtist);
				const ovhTitle = encodeURIComponent(strippedTitle || cleanTitle);
				const res = await fetch(
					`https://api.lyrics.ovh/v1/${ovhArtist}/${ovhTitle}`,
					{
						headers,
						signal: AbortSignal.timeout(7000),
					},
				);
				if (res.ok) {
					const data = await res.json();
					const plainLines = parsePlainLyrics(data?.lyrics || "");
					if (plainLines.some((l) => l.length > 0)) {
						result = {
							found: true,
							synced: false,
							instrumental: false,
							source: "lyrics.ovh",
							trackName: cleanTitle,
							artistName: cleanArtist,
							lines: [],
							plainLines,
							cachedAt: Date.now(),
						};
					}
				}
			} catch {}
		}

		if (!result) {
			result = {
				found: false,
				synced: false,
				instrumental: false,
				source: "none",
				trackName: cleanTitle,
				artistName: cleanArtist,
				lines: [],
				plainLines: [],
				cachedAt: Date.now(),
			};
		}

		if (result.found) {
			saveLyricsToServerDb({ trackId, metaKey, data: result });
		} else {
			try {
				fs.writeFileSync(cacheFile, JSON.stringify(result));
			} catch {}
		}
		return result;
	})().finally(() => {
		lyricsInFlight.delete(cacheKey);
	});

	lyricsInFlight.set(cacheKey, promise);
	return promise;
}

async function handleLyricsRequest(req, res) {
	try {
		const trackId = String(req.params.id || req.query.trackId || "").trim();
		const refresh = req.query.refresh === "1" || req.query.refresh === "true";
		let title = String(req.query.title || "").trim();
		let artist = String(req.query.artist || "").trim();
		let album = String(req.query.album || "").trim();
		const durationSec = Number(req.query.duration || 0) || 0;
		let filePath = "";

		if (trackId) {
			filePath =
				(await redisClient.hGet("musicx:filemap", trackId).catch(() => "")) ||
				"";
			if (filePath && serverNanoDb.tracks?.[filePath]) {
				const tr = serverNanoDb.tracks[filePath];
				if (!title) title = tr.title || "";
				if (!artist) artist = tr.artist || "";
				if (!album) album = tr.album || "";
			} else {
				const found = Object.values(serverNanoDb.tracks || {}).find(
					(t) => t?.id === trackId,
				);
				if (found) {
					filePath = found.filePath || filePath;
					if (!title) title = found.title || "";
					if (!artist) artist = found.artist || "";
					if (!album) album = found.album || "";
				}
			}
		}

		const data = await fetchLyricsForTrack({
			trackId,
			filePath,
			title,
			artist,
			album,
			durationSec,
			refresh,
		});
		res.json(data);
	} catch (err) {
		console.error("Lyrics lookup error:", err);
		res.status(500).json({ error: "Failed to fetch lyrics" });
	}
}

app.get("/api/lyrics", requireAuth, handleLyricsRequest);
app.get("/api/lyrics/:id", requireAuth, handleLyricsRequest);

// Full synced lyrics DB export (for offline-first sync to Android & Web clients)
app.get("/api/lyrics-db", requireAuth, async (_req, res) => {
	try {
		const all = serverNanoDb.lyrics || {};
		const foundOnly = {};
		for (const [key, val] of Object.entries(all)) {
			if (val?.found) foundOnly[key] = val;
		}
		res.json({ lyrics: foundOnly });
	} catch (err) {
		console.error("Lyrics DB export error:", err);
		res.status(500).json({ error: "Failed to load lyrics DB" });
	}
});

// Save client-downloaded lyrics permanently into the server DB so all devices share them
app.post("/api/lyrics/:id", requireAuth, async (req, res) => {
	try {
		const trackId = String(req.params.id || "").trim();
		const body = req.body || {};
		if (!trackId || !body.found) {
			return res
				.status(400)
				.json({ error: "Valid trackId and found lyrics payload required" });
		}
		const metaKey = makeLyricsMetaKey(body.artistName, body.trackName);
		saveLyricsToServerDb({ trackId, metaKey, data: body });
		res.json({ success: true, lyrics: serverNanoDb.lyrics[trackId] });
	} catch (err) {
		console.error("Save lyrics error:", err);
		res.status(500).json({ error: "Failed to save lyrics" });
	}
});

const expoWebPath = path.join(__dirname, "web");
const expoIndex = path.join(expoWebPath, "index.html");

app.get(/.*/, (req, res) => {
	if (
		req.path.startsWith("/api/") ||
		req.path.startsWith("/_next/") ||
		req.path.startsWith("/static/")
	) {
		return;
	}

	const useExpoWeb = fs.existsSync(expoIndex);
	if (useExpoWeb && fs.existsSync(path.join(expoWebPath, req.path))) {
		if (req.path === "/" || !req.path.includes(".")) {
			res.sendFile(expoIndex);
		} else {
			res.sendFile(path.join(expoWebPath, req.path));
		}
	} else {
		if (req.session?.user) {
			res.sendFile(path.join(__dirname, "public", "index.html"));
		} else {
			res.sendFile(path.join(__dirname, "public", "login.html"));
		}
	}
});

app.listen(PORT, () => {
	console.log(`MusicX Server running on http://localhost:${PORT}`);
	setImmediate(() => {
		try {
			const pending = scanDirectoryRecursive(DEFAULT_MEDIA_ROOT).filter(
				(t) => !t.processed,
			);
			if (pending.length > 0) {
				processUnprocessedServerTracksInBackground(pending);
			}
		} catch (err) {
			console.error("Startup NanoDB refresh error:", err);
		}
	});
});

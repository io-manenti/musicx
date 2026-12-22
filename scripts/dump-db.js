#!/usr/bin/env node
// scripts/dump-db.js
// Creates a Git-safe dump of MusicX's current NanoDB + Redis application data
// (favorites, progress/bookmarks, settings, playlists, lyrics, listening stats,
// and library metadata) into db/musicx_db_dump.json — excluding secrets,
// passwords, sessions, and auth tokens.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT_DIR = path.resolve(__dirname, "..");
const MEDIA_NANODB_DIR = path.join(ROOT_DIR, "media", ".nanodb");
const NANODB_FILE = path.join(MEDIA_NANODB_DIR, "nanodb_v5.json");
const LYRICS_DIR = path.join(MEDIA_NANODB_DIR, "lyrics");
const DB_DIR = path.join(ROOT_DIR, "db");
const OUT_FILE = path.join(DB_DIR, "musicx_db_dump.json");

function loadNanoDb() {
	const base = {
		version: 2,
		tracks: {},
		albums: {},
		artists: {},
		listeningStats: {},
		playlists: {},
		lyrics: {},
	};
	if (fs.existsSync(NANODB_FILE)) {
		try {
			const parsed = JSON.parse(fs.readFileSync(NANODB_FILE, "utf8"));
			Object.assign(base, parsed);
		} catch (err) {
			console.warn("Warning: failed to read nanodb_v5.json:", err.message);
		}
	}
	if (!base.lyrics || typeof base.lyrics !== "object") base.lyrics = {};
	if (!base.playlists || typeof base.playlists !== "object")
		base.playlists = {};

	// Also fold any found lyrics files in media/.nanodb/lyrics/*.json if not already indexed
	if (fs.existsSync(LYRICS_DIR)) {
		for (const file of fs.readdirSync(LYRICS_DIR)) {
			if (!file.endsWith(".json")) continue;
			try {
				const lyr = JSON.parse(
					fs.readFileSync(path.join(LYRICS_DIR, file), "utf8"),
				);
				if (lyr?.found && lyr.trackName) {
					const norm = (s) =>
						String(s || "")
							.toLowerCase()
							.normalize("NFD")
							.replace(/[\u0300-\u036f]/g, "")
							.replace(/[^a-z0-9]+/g, " ")
							.trim();
					const metaKey = `meta::${norm(lyr.artistName)}::${norm(lyr.trackName)}`;
					if (!base.lyrics[metaKey]?.found) {
						base.lyrics[metaKey] = lyr;
					}
				}
			} catch {}
		}
	}
	return base;
}

async function dumpRedisDirect(redisUrl) {
	const redis = require(path.join(ROOT_DIR, "server", "node_modules", "redis"));
	const bcrypt = require(
		path.join(ROOT_DIR, "server", "node_modules", "bcrypt"),
	);
	const client = redis.createClient({ url: redisUrl });
	await client.connect();
	try {
		const out = {
			users: {},
			favorites: {},
			progress: {},
			settings: {},
			playlists: {},
			lyrics: {},
			filemap: {},
		};
		const userKeys = [];
		for await (const entry of client.scanIterator({
			MATCH: "user:*",
			COUNT: 100,
		})) {
			if (Array.isArray(entry)) userKeys.push(...entry.map(String));
			else userKeys.push(String(entry));
		}
		for (const key of userKeys) {
			const username = key.slice("user:".length);
			const rawUser = await client.hGetAll(key);
			if (!rawUser || (!rawUser.passwordHash && !rawUser.password)) continue;
			const passwordHash = rawUser.passwordHash
				? String(rawUser.passwordHash)
				: await bcrypt.hash(String(rawUser.password), 10);
			const safeUser = { username: rawUser.username || username, passwordHash };
			for (const [k, v] of Object.entries(rawUser)) {
				if (k !== "username" && k !== "password" && k !== "passwordHash") {
					safeUser[k] = v;
				}
			}
			out.users[username] = safeUser;
		}
		const keys = [];
		for await (const entry of client.scanIterator({
			MATCH: "musicx:*",
			COUNT: 200,
		})) {
			if (Array.isArray(entry)) keys.push(...entry.map(String));
			else keys.push(String(entry));
		}
		for (const key of keys) {
			if (key.startsWith("musicx:favorites:")) {
				const user = key.slice("musicx:favorites:".length);
				const members = await client.sMembers(key);
				if (members.length > 0) out.favorites[user] = members.sort();
			} else if (key.startsWith("musicx:progress:")) {
				const user = key.slice("musicx:progress:".length);
				const rawMap = await client.hGetAll(key);
				const parsedMap = {};
				for (const [tid, rawVal] of Object.entries(rawMap || {})) {
					try {
						parsedMap[tid] = JSON.parse(rawVal);
					} catch {}
				}
				if (Object.keys(parsedMap).length > 0) out.progress[user] = parsedMap;
			} else if (key.startsWith("musicx:settings:")) {
				const user = key.slice("musicx:settings:".length);
				const rawVal = await client.get(key);
				if (rawVal) {
					try {
						out.settings[user] = JSON.parse(rawVal);
					} catch {}
				}
			} else if (key.startsWith("musicx:playlists:")) {
				const user = key.slice("musicx:playlists:".length);
				const rawVal = await client.get(key);
				if (rawVal) {
					try {
						out.playlists[user] = JSON.parse(rawVal);
					} catch {}
				}
			} else if (key === "musicx:lyrics") {
				const rawMap = await client.hGetAll(key);
				for (const [tid, rawVal] of Object.entries(rawMap || {})) {
					try {
						const parsed = JSON.parse(rawVal);
						if (parsed?.found) out.lyrics[tid] = parsed;
					} catch {}
				}
			} else if (key === "musicx:filemap") {
				const rawMap = await client.hGetAll(key);
				if (rawMap && Object.keys(rawMap).length > 0) out.filemap = rawMap;
			}
		}
		return out;
	} finally {
		await client.quit().catch(() => {});
	}
}

function dumpRedisViaDocker() {
	const script = `
const redis = require("redis");
const bcrypt = require("bcrypt");
(async () => {
  const client = redis.createClient({ url: process.env.REDIS_URL || "redis://redis:6379" });
  await client.connect();
  const out = { users: {}, favorites: {}, progress: {}, settings: {}, playlists: {}, lyrics: {}, filemap: {} };
  const userKeys = [];
  for await (const k of client.scanIterator({ MATCH: "user:*", COUNT: 100 })) {
    if (Array.isArray(k)) userKeys.push(...k.map(String));
    else userKeys.push(String(k));
  }
  for (const key of userKeys) {
    const username = key.slice("user:".length);
    const rawUser = await client.hGetAll(key);
    if (!rawUser || (!rawUser.passwordHash && !rawUser.password)) continue;
    const passwordHash = rawUser.passwordHash
      ? String(rawUser.passwordHash)
      : await bcrypt.hash(String(rawUser.password), 10);
    const safeUser = { username: rawUser.username || username, passwordHash };
    for (const [k, v] of Object.entries(rawUser)) {
      if (k !== "username" && k !== "password" && k !== "passwordHash") safeUser[k] = v;
    }
    out.users[username] = safeUser;
  }
  const keys = [];
  for await (const k of client.scanIterator({ MATCH: "musicx:*", COUNT: 200 })) {
    if (Array.isArray(k)) keys.push(...k.map(String));
    else keys.push(String(k));
  }
  for (const key of keys) {
    if (key.startsWith("musicx:favorites:")) {
      const user = key.slice("musicx:favorites:".length);
      const members = await client.sMembers(key);
      if (members.length > 0) out.favorites[user] = members.sort();
    } else if (key.startsWith("musicx:progress:")) {
      const user = key.slice("musicx:progress:".length);
      const rawMap = await client.hGetAll(key);
      const parsedMap = {};
      for (const [tid, rawVal] of Object.entries(rawMap || {})) {
        try { parsedMap[tid] = JSON.parse(rawVal); } catch {}
      }
      if (Object.keys(parsedMap).length > 0) out.progress[user] = parsedMap;
    } else if (key.startsWith("musicx:settings:")) {
      const user = key.slice("musicx:settings:".length);
      const rawVal = await client.get(key);
      if (rawVal) { try { out.settings[user] = JSON.parse(rawVal); } catch {} }
    } else if (key.startsWith("musicx:playlists:")) {
      const user = key.slice("musicx:playlists:".length);
      const rawVal = await client.get(key);
      if (rawVal) { try { out.playlists[user] = JSON.parse(rawVal); } catch {} }
    } else if (key === "musicx:lyrics") {
      const rawMap = await client.hGetAll(key);
      for (const [tid, rawVal] of Object.entries(rawMap || {})) {
        try {
          const parsed = JSON.parse(rawVal);
          if (parsed?.found) out.lyrics[tid] = parsed;
        } catch {}
      }
    } else if (key === "musicx:filemap") {
      const rawMap = await client.hGetAll(key);
      if (rawMap && Object.keys(rawMap).length > 0) out.filemap = rawMap;
    }
  }
  await client.quit();
  process.stdout.write(JSON.stringify(out));
})().catch((err) => { console.error(err); process.exit(1); });
`;
	const raw = execFileSync(
		"docker",
		["exec", "musicx-app", "node", "-e", script],
		{ encoding: "utf8", maxBuffer: 50 * 1024 * 1024 },
	);
	return JSON.parse(raw);
}

async function main() {
	const nanoDb = loadNanoDb();
	let redisDump = {
		users: {},
		favorites: {},
		progress: {},
		settings: {},
		playlists: {},
		lyrics: {},
		filemap: {},
	};

	const redisUrl = process.env.REDIS_URL || "redis://127.0.0.1:6381";
	try {
		redisDump = await dumpRedisDirect(redisUrl);
	} catch {
		try {
			redisDump = dumpRedisViaDocker();
		} catch (err) {
			console.warn("Warning: could not dump Redis:", err.message);
		}
	}

	const payload = {
		schemaVersion: 1,
		dumpedAt: new Date().toISOString(),
		nanoDb,
		redis: redisDump,
	};

	fs.mkdirSync(DB_DIR, { recursive: true });
	fs.writeFileSync(OUT_FILE, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
	console.log(`DB dump saved to ${OUT_FILE}`);
	console.log(
		JSON.stringify({
			tracks: Object.keys(nanoDb.tracks || {}).length,
			albums: Object.keys(nanoDb.albums || {}).length,
			artists: Object.keys(nanoDb.artists || {}).length,
			playlists: Object.values(nanoDb.playlists || {}).reduce(
				(s, arr) => s + (Array.isArray(arr) ? arr.length : 0),
				0,
			),
			lyrics: Object.keys(nanoDb.lyrics || {}).length,
			redisUsers: Object.keys(redisDump.users || {}),
			redisFavoritesUsers: Object.keys(redisDump.favorites || {}).length,
			redisProgressUsers: Object.keys(redisDump.progress || {}).length,
			redisFilemapCount: Object.keys(redisDump.filemap || {}).length,
		}),
	);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});

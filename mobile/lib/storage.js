// mobile/lib/storage.js
// Offline-first persistence for MusicX Android & Web:
// Includes standard Gapless Playback (0ms transition) enabled from moment zero.
import AsyncStorage from "@react-native-async-storage/async-storage";

const KEYS = {
	LIBRARY: "musicx:offline:library",
	SETTINGS: "musicx:offline:settings",
	PROGRESS: "musicx:offline:progress",
	FAVORITES: "musicx:offline:favorites",
	PLAYLISTS: "musicx:offline:playlists",
};

export const DEFAULT_ANDROID_DIRECTORIES = [
	{
		path: "file:///storage/emulated/0/Music",
		label: "Internal Storage / Music",
		enabled: true,
	},
	{
		path: "file:///storage/emulated/0/Audiobooks",
		label: "Internal Storage / Audiobooks (.m4b)",
		enabled: true,
	},
	{
		path: "file:///storage/emulated/0/Download",
		label: "Internal Storage / Download",
		enabled: true,
	},
	{
		path: "file:///storage/emulated/0/Movies",
		label: "Internal Storage / Movies & Videos",
		enabled: true,
	},
	{
		path: "file:///storage/emulated/0/Podcasts",
		label: "Internal Storage / Podcasts",
		enabled: false,
	},
];

export const DEFAULT_SETTINGS = {
	scanMode: "all", // "all" (entire Android memory) | "directories" (specific folders only)
	directories: DEFAULT_ANDROID_DIRECTORIES,
	gaplessPlayback: true, // Standard & enabled from moment zero: 0ms transition between tracks
	eqPreset: "purple_studio",
	eqBands: [3.5, 2.0, 0.5, 2.5, 4.0], // 60Hz, 230Hz, 910Hz, 3.6kHz, 14kHz
	preamp: 1.5,
	spatialAudio: true,
	losslessMode: true,
	videoQuality: "ultra_4k",
};

export async function loadSettings() {
	try {
		const raw = await AsyncStorage.getItem(KEYS.SETTINGS);
		if (!raw) return DEFAULT_SETTINGS;
		const parsed = JSON.parse(raw);
		return {
			...DEFAULT_SETTINGS,
			...parsed,
			gaplessPlayback: parsed.gaplessPlayback ?? true,
			directories:
				Array.isArray(parsed.directories) && parsed.directories.length > 0
					? parsed.directories
					: DEFAULT_ANDROID_DIRECTORIES,
		};
	} catch {
		return DEFAULT_SETTINGS;
	}
}

export async function saveSettings(settings) {
	try {
		await AsyncStorage.setItem(KEYS.SETTINGS, JSON.stringify(settings));
	} catch {}
}

export async function loadCachedLibrary() {
	try {
		const raw = await AsyncStorage.getItem(KEYS.LIBRARY);
		return raw ? JSON.parse(raw) : [];
	} catch {
		return [];
	}
}

export async function saveCachedLibrary(tracks) {
	try {
		await AsyncStorage.setItem(KEYS.LIBRARY, JSON.stringify(tracks || []));
	} catch {}
}

export async function loadProgressMap() {
	try {
		const raw = await AsyncStorage.getItem(KEYS.PROGRESS);
		return raw ? JSON.parse(raw) : {};
	} catch {
		return {};
	}
}

export async function saveTrackProgress(trackId, progressUpdate) {
	try {
		const map = await loadProgressMap();
		const current = map[trackId] || {
			positionSec: 0,
			durationSec: 0,
			bookmarks: [],
			speed: 1.0,
		};
		map[trackId] = {
			...current,
			...progressUpdate,
			updatedAt: Date.now(),
		};
		await AsyncStorage.setItem(KEYS.PROGRESS, JSON.stringify(map));
		return map[trackId];
	} catch {
		return null;
	}
}

export async function loadFavoritesSet() {
	try {
		const raw = await AsyncStorage.getItem(KEYS.FAVORITES);
		const arr = raw ? JSON.parse(raw) : [];
		return new Set(arr);
	} catch {
		return new Set();
	}
}

export async function toggleFavoriteTrack(trackId) {
	try {
		const set = await loadFavoritesSet();
		if (set.has(trackId)) {
			set.delete(trackId);
		} else {
			set.add(trackId);
		}
		await AsyncStorage.setItem(KEYS.FAVORITES, JSON.stringify([...set]));
		return set.has(trackId);
	} catch {
		return false;
	}
}

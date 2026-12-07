import {
	GoogleSansFlex_400Regular,
	useFonts,
} from "@expo-google-fonts/google-sans-flex";
import NetInfo from "@react-native-community/netinfo";
import { Asset } from "expo-asset";
import {
	setAudioModeAsync,
	useAudioPlayer,
	useAudioPlayerStatus,
} from "expo-audio";
import { BlurTargetView } from "expo-blur";
import { Image } from "expo-image";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useVideoPlayer, VideoView } from "expo-video";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	ActivityIndicator,
	Alert,
	Modal,
	Pressable,
	ScrollView,
	StyleSheet,
	Text,
	TextInput,
	useWindowDimensions,
	View,
} from "react-native";
import {
	SafeAreaProvider,
	SafeAreaView,
	useSafeAreaInsets,
} from "react-native-safe-area-context";
import Svg, {
	Defs,
	RadialGradient,
	Rect,
	Stop,
	SvgXml,
} from "react-native-svg";
import {
	enqueueDownloads,
	groupDownloadState,
	loadDownloads,
	removeAllDownloads,
	removeDownload,
	subscribeDownloads,
} from "./lib/downloads";
import { GlassPill, GlassSurface } from "./lib/glass";
import {
	IconAlbums,
	IconAudiobooks,
	IconChevronDown,
	IconChevronUp,
	IconDownload,
	IconDownloadProgress,
	IconFolder,
	IconHeart,
	IconLock,
	IconMusics,
	IconNext,
	IconOptions,
	IconPause,
	IconPlay,
	IconPrev,
	IconSearch,
	IconVideos,
} from "./lib/icons";
import { sortAlbumTracks } from "./lib/metadata";
import { IS_NATIVE } from "./lib/platform";
import {
	absoluteUrl,
	authHeaders,
	DEFAULT_SERVER_URL,
	fetchLibrary,
	fetchListeningStats,
	flushPendingListenEvents,
	getServerUrl,
	isLoggedIn,
	loadCachedLibrary,
	loadCachedListeningStats,
	loadServerConfig,
	lockVideoFolder,
	login,
	logout,
	recordListenEventRemote,
	saveProgressRemote,
	streamUrl,
	unlockVideoFolder,
} from "./lib/server";
import {
	DEFAULT_SETTINGS,
	loadProgressMap,
	loadSettings,
	saveSettings,
	saveTrackProgress,
} from "./lib/storage";
import { FONT, useTheme } from "./lib/theme";

SplashScreen.preventAutoHideAsync().catch(() => {});

const EQ_PRESETS = {
	purple_studio: {
		name: "Purple Studio",
		preamp: 1.5,
		bands: [3.5, 2.0, 0.5, 2.5, 4.0],
	},
	lossless_flat: {
		name: "Lossless Flat",
		preamp: 0.0,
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

const EQ_BAND_LABELS = ["60Hz", "230Hz", "910Hz", "3.6kHz", "14kHz"];

// Standard A→Z order for album and audiobook lists (case/accent-insensitive, natural numbers)
const byTitleAZ = (a, b) =>
	String(a.title || "").localeCompare(String(b.title || ""), undefined, {
		sensitivity: "base",
		numeric: true,
	});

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

function decodeSvgDataUri(uri) {
	try {
		const payload = uri.slice(uri.indexOf(",") + 1);
		if (uri.includes(";base64,")) {
			if (typeof atob !== "function") return null;
			// base64 -> bytes -> UTF-8 text (keeps accented titles intact)
			const bin = atob(payload);
			let pct = "";
			for (let i = 0; i < bin.length; i++) {
				pct += `%${bin.charCodeAt(i).toString(16).padStart(2, "0")}`;
			}
			return decodeURIComponent(pct);
		}
		return decodeURIComponent(payload);
	} catch {
		return null;
	}
}

function CoverImage({ uri, size = 50, borderRadius = 12, t }) {
	const box = {
		width: size,
		height: size,
		borderRadius,
		overflow: "hidden",
		backgroundColor: t.colors.surfaceContainerHigh,
	};
	if (uri?.startsWith("data:image/svg")) {
		const xml = decodeSvgDataUri(uri);
		return (
			<View style={box}>
				{xml ? <SvgXml xml={xml} width={size} height={size} /> : null}
			</View>
		);
	}
	return (
		<Image
			source={uri ? { uri: absoluteUrl(uri) } : undefined}
			style={box}
			contentFit="cover"
			cachePolicy="memory-disk"
			recyclingKey={uri}
			transition={0}
		/>
	);
}

// Cover that fills its parent box (album grid): server path, local file or SVG placeholder
function FillCover({ uri }) {
	if (uri?.startsWith("data:image/svg")) {
		const xml = decodeSvgDataUri(uri);
		return xml ? (
			<SvgXml
				xml={xml}
				width="100%"
				height="100%"
				preserveAspectRatio="xMidYMid slice"
			/>
		) : null;
	}
	if (!uri) return null;
	return (
		<Image
			source={{ uri: absoluteUrl(uri) }}
			style={styles.albumCoverImg}
			contentFit="cover"
			cachePolicy="memory-disk"
			recyclingKey={uri}
			transition={120}
		/>
	);
}

// Small download control. Disappears entirely once everything is downloaded.
function DownloadButton({ state, onPress, color }) {
	if (state.status === "done") return null;
	return (
		<Pressable onPress={onPress} hitSlop={10} style={styles.downloadBtn}>
			{state.status === "downloading" ? (
				<IconDownloadProgress
					size={22}
					color={color}
					progress={state.progress}
				/>
			) : (
				<IconDownload size={22} color={color} />
			)}
		</Pressable>
	);
}

// Same purple glow as the web now-playing screen:
// radial-gradient(90% 60% at 50% 18%, rgba(123,31,162,0.32) 0%, transparent 70%) over #120F17
function NowPlayingGradient() {
	return (
		<Svg
			pointerEvents="none"
			width="100%"
			height="100%"
			viewBox="0 0 100 100"
			preserveAspectRatio="none"
			style={StyleSheet.absoluteFill}
		>
			<Defs>
				<RadialGradient
					id="npGlow"
					gradientUnits="userSpaceOnUse"
					cx="50"
					cy="18"
					r="90"
					gradientTransform="translate(50 18) scale(1 0.6667) translate(-50 -18)"
				>
					<Stop offset="0" stopColor="#7B1FA2" stopOpacity={0.32} />
					<Stop offset="0.7" stopColor="#7B1FA2" stopOpacity={0} />
				</RadialGradient>
			</Defs>
			<Rect x="0" y="0" width="100" height="100" fill="url(#npGlow)" />
		</Svg>
	);
}

const FALLBACK_ARTWORK = require("./assets/icon.png");
const USER_AVATAR = require("./assets/user-avatar.jpeg");
let fallbackArtworkUri = null;
async function getFallbackArtworkUri() {
	if (fallbackArtworkUri) return fallbackArtworkUri;
	try {
		const [asset] = await Asset.loadAsync(FALLBACK_ARTWORK);
		fallbackArtworkUri = asset.localUri || asset.uri || null;
	} catch {}
	return fallbackArtworkUri;
}

export default function App() {
	return (
		<SafeAreaProvider>
			<MusicXApp />
		</SafeAreaProvider>
	);
}

function MusicXApp() {
	useFonts({
		GoogleSansFlex: GoogleSansFlex_400Regular,
	});
	const [darkMode, setDarkMode] = useState(true);
	const t = useTheme(darkMode);

	// Minimalist M3 5-Tab Dock State: "musics" | "albums" | "audiobooks" | "videos" | "options"
	const [activeTab, setActiveTab] = useState("musics");
	const [expandedAlbumKeys, setExpandedAlbumKeys] = useState([]);
	const [searchQuery, setSearchQuery] = useState("");
	const [tracks, setTracks] = useState([]);
	const [playQueue, setPlayQueue] = useState([]); // Scoped queue preserving album song order
	const [settings, setSettings] = useState(DEFAULT_SETTINGS);

	// Server connection, connectivity & downloads
	const insets = useSafeAreaInsets();
	const [loggedIn, setLoggedIn] = useState(isLoggedIn());
	const [serverUrlInput, setServerUrlInput] = useState(DEFAULT_SERVER_URL);
	const [loginUser, setLoginUser] = useState("");
	const [loginPassword, setLoginPassword] = useState("");
	const [loginBusy, setLoginBusy] = useState(false);
	const [loginError, setLoginError] = useState("");
	const [libraryStatus, setLibraryStatus] = useState("idle"); // idle | loading | ready | error
	const [isOnline, setIsOnline] = useState(true);
	const [downloadState, setDownloadState] = useState({ index: {}, active: {} });
	const isOnlineRef = useRef(true);
	const glassTargetRef = useRef(null);
	const loadedTrackIdRef = useRef(null);
	const gaplessAdvancedTrackIdRef = useRef(null);

	// Protected video folder ("generali", PIN 8246)
	const [openVideoFolder, setOpenVideoFolder] = useState(null);
	const [openVideoFolderTracks, setOpenVideoFolderTracks] = useState([]);
	const [pinModalFolder, setPinModalFolder] = useState(null);
	const [pinInput, setPinInput] = useState("");
	const [pinError, setPinError] = useState("");
	const [pinBusy, setPinBusy] = useState(false);

	// Annual listening stats modal (synced with server NanoDB, multi-year archive)
	const [statsModalOpen, setStatsModalOpen] = useState(false);
	const [selectedStatsYear, setSelectedStatsYear] = useState(() =>
		new Date().getFullYear(),
	);
	const [moreYearsOpen, setMoreYearsOpen] = useState(false);
	const [yearlyStats, setYearlyStats] = useState(null);
	const [statsLoading, setStatsLoading] = useState(false);
	const selectedStatsYearRef = useRef(new Date().getFullYear());
	const listenClockRef = useRef({
		track: null,
		startedAtMs: null,
		accumulatedMs: 0,
		lastPlayHitTrackId: null,
		lastPlayHitAtMs: 0,
	});

	// Playback state
	const [currentTrack, setCurrentTrack] = useState(null);
	const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
	const [chaptersOpen, setChaptersOpen] = useState(false);
	const [playbackRate, setPlaybackRate] = useState(1.0);
	const [scrubberWidth, setScrubberWidth] = useState(280);

	useEffect(() => {
		setAudioModeAsync({
			playsInSilentMode: true,
			shouldPlayInBackground: true,
			interruptionMode: "doNotMix",
		}).catch(() => {});
	}, []);

	// Update interval 100ms for tight 0ms gapless end-of-track transition
	const audioPlayer = useAudioPlayer(null, { updateInterval: 100 });
	const audioStatus = useAudioPlayerStatus(audioPlayer);

	const videoPlayer = useVideoPlayer(null, (player) => {
		player.loop = false;
		player.staysActiveInBackground = true;
		player.preservesPitch = true;
		player.timeUpdateEventInterval = 0.2;
		player.showNowPlayingNotification = true;
	});

	const [videoStatus, setVideoStatus] = useState({
		playing: false,
		currentTime: 0,
		duration: 0,
	});

	useEffect(() => {
		if (!videoPlayer) return;
		const subPlay = videoPlayer.addListener("playingChange", (ev) => {
			setVideoStatus((prev) => ({ ...prev, playing: Boolean(ev.isPlaying) }));
		});
		const subTime = videoPlayer.addListener("timeUpdate", (ev) => {
			setVideoStatus((prev) => ({
				...prev,
				currentTime: ev.currentTime || 0,
				duration: videoPlayer.duration || prev.duration || 0,
			}));
		});
		return () => {
			subPlay?.remove?.();
			subTime?.remove?.();
		};
	}, [videoPlayer]);

	const isVideoTrack = currentTrack?.mediaType === "video";
	const isPlaying = isVideoTrack
		? videoStatus.playing
		: Boolean(audioStatus?.playing);
	const currentTimeSec = isVideoTrack
		? videoStatus.currentTime
		: Number(audioStatus?.currentTime || 0);
	const durationSec = isVideoTrack
		? videoStatus.duration || currentTrack?.durationSec || 0
		: Number(audioStatus?.duration || currentTrack?.durationSec || 0);

	// Downloaded tracks are playable offline; everything else streams from the server
	const isTrackAvailable = useCallback(
		(tr) => isOnline || Boolean(downloadState.index[tr.id]),
		[isOnline, downloadState.index],
	);

	// Server library + local progress (newest wins) + downloads that are no longer listed
	const mergeLibrary = useCallback(async (serverTracks) => {
		const localProgress = await loadProgressMap();
		const merged = (serverTracks || []).map((tr) => {
			const local = localProgress[tr.id];
			const remote = tr.progress;
			const progress =
				local && (!remote?.updatedAt || local.updatedAt > remote.updatedAt)
					? { ...remote, ...local }
					: remote || local || { positionSec: 0, durationSec: 0, speed: 1 };
			return { ...tr, progress };
		});
		const known = new Set(merged.map((tr) => tr.id));
		for (const entry of Object.values((await loadDownloads()) || {})) {
			if (
				entry?.track &&
				!entry.track.videoFolder &&
				!known.has(entry.track.id)
			) {
				merged.push(entry.track);
			}
		}
		return merged;
	}, []);

	const mergeFolderTracks = useCallback(async (serverTracks, folderName) => {
		const localProgress = await loadProgressMap();
		const merged = (serverTracks || []).map((tr) => {
			const local = localProgress[tr.id];
			const remote = tr.progress;
			const progress =
				local && (!remote?.updatedAt || local.updatedAt > remote.updatedAt)
					? { ...remote, ...local }
					: remote || local || { positionSec: 0, durationSec: 0, speed: 1 };
			return { ...tr, videoFolder: folderName, progress };
		});
		const known = new Set(merged.map((tr) => tr.id));
		for (const entry of Object.values((await loadDownloads()) || {})) {
			if (
				entry?.track?.videoFolder === folderName &&
				!known.has(entry.track.id)
			) {
				merged.push(entry.track);
			}
		}
		return merged;
	}, []);

	const pickInitialTrack = useCallback((list) => {
		return list.find((tr) => tr.mediaType === "music") || list[0] || null;
	}, []);

	const refreshLibrary = useCallback(async () => {
		if (!isLoggedIn()) return;
		setLibraryStatus("loading");
		try {
			const serverTracks = await fetchLibrary();
			const merged = await mergeLibrary(serverTracks);
			setTracks(merged);
			setCurrentTrack((prev) => prev || pickInitialTrack(merged));
			setLibraryStatus("ready");
		} catch (err) {
			if (err?.status === 401) {
				await logout();
				setLoggedIn(false);
				setActiveTab("options");
				setLoginError("Session expired. Please sign in again.");
			}
			setLibraryStatus("error");
		}
	}, [mergeLibrary, pickInitialTrack]);

	// Startup: cached library first (instant, works offline), then refresh from the server
	useEffect(() => {
		let mounted = true;
		SplashScreen.hideAsync().catch(() => {});
		const unsubscribeDownloads = subscribeDownloads(setDownloadState);

		(async () => {
			const [{ serverUrl }, savedSettings, cached] = await Promise.all([
				loadServerConfig(),
				loadSettings(),
				loadCachedLibrary(),
			]);
			if (!mounted) return;
			setSettings(savedSettings);
			setServerUrlInput(serverUrl || DEFAULT_SERVER_URL);
			const signedIn = isLoggedIn();
			setLoggedIn(signedIn);

			const merged = await mergeLibrary(cached || []);
			if (!mounted) return;
			setTracks(merged);
			setCurrentTrack((prev) => prev || pickInitialTrack(merged));

			if (signedIn) {
				flushPendingListenEvents().catch(() => {});
				refreshLibrary();
			} else if (merged.length === 0) setActiveTab("options");
		})();

		const unsubscribeNet = NetInfo.addEventListener((net) => {
			const online = Boolean(
				net.isConnected && net.isInternetReachable !== false,
			);
			const cameBack = online && !isOnlineRef.current;
			isOnlineRef.current = online;
			setIsOnline(online);
			if (cameBack) {
				flushPendingListenEvents().catch(() => {});
				refreshLibrary();
			}
		});

		return () => {
			mounted = false;
			unsubscribeNet();
			unsubscribeDownloads();
		};
	}, [mergeLibrary, pickInitialTrack, refreshLibrary]);

	const handleLogin = useCallback(async () => {
		setLoginBusy(true);
		setLoginError("");
		try {
			await login(serverUrlInput, loginUser.trim(), loginPassword);
			setLoginPassword("");
			setLoggedIn(true);
			setServerUrlInput(getServerUrl());
			await refreshLibrary();
			setActiveTab("musics");
		} catch (err) {
			setLoginError(
				err?.status === 401
					? "Wrong username or password."
					: "Could not reach the server. Check the address and your connection.",
			);
		} finally {
			setLoginBusy(false);
		}
	}, [serverUrlInput, loginUser, loginPassword, refreshLibrary]);

	const handleLogout = useCallback(() => {
		Alert.alert("Sign out?", "Your downloads stay on this device.", [
			{ text: "Cancel", style: "cancel" },
			{
				text: "Sign out",
				style: "destructive",
				onPress: async () => {
					await logout();
					setLoggedIn(false);
					setTracks(await mergeLibrary([]));
				},
			},
		]);
	}, [mergeLibrary]);

	// Flush listening minutes & play hits to server NanoDB (queued offline automatically)
	const flushMobileListenStats = useCallback(
		async ({ event = "progress", minSec = 1 } = {}) => {
			const clk = listenClockRef.current;
			const wasRunning = Boolean(clk.startedAtMs);
			if (clk.startedAtMs) {
				clk.accumulatedMs += Math.max(0, Date.now() - clk.startedAtMs);
				clk.startedAtMs = null;
			}
			const tr = clk.track;
			const trackable =
				tr && (tr.mediaType === "music" || tr.mediaType === "audiobook");
			const deltaSec = Math.round(clk.accumulatedMs / 1000);
			if (
				trackable &&
				(deltaSec >= minSec || event === "ended" || event === "play")
			) {
				clk.accumulatedMs = 0;
				if (wasRunning && event === "progress") clk.startedAtMs = Date.now();
				await recordListenEventRemote(
					{
						mediaType: tr.mediaType,
						artist: tr.artist,
						trackId: tr.id,
						coverUri: tr.coverUri?.startsWith("/api/cover/")
							? tr.coverUri
							: null,
						deltaSec: Math.min(300, Math.max(0, deltaSec)),
						event,
						timestamp: Date.now(),
					},
					isOnlineRef.current,
				);
				return;
			}
			if (wasRunning && event === "progress") clk.startedAtMs = Date.now();
		},
		[],
	);

	// Track play hits, running listening clock, and periodic 15s flushes
	useEffect(() => {
		const clk = listenClockRef.current;
		const trackable =
			currentTrack &&
			(currentTrack.mediaType === "music" ||
				currentTrack.mediaType === "audiobook");

		if (clk.track && clk.track.id !== currentTrack?.id) {
			flushMobileListenStats({ event: "progress", minSec: 1 }).catch(() => {});
			clk.track = null;
			clk.accumulatedMs = 0;
			clk.startedAtMs = null;
		}

		if (isPlaying && trackable) {
			const now = Date.now();
			const isNewPlayHit =
				clk.track?.id !== currentTrack.id &&
				(clk.lastPlayHitTrackId !== currentTrack.id ||
					now - clk.lastPlayHitAtMs > 3000);
			clk.track = currentTrack;
			if (!clk.startedAtMs) clk.startedAtMs = now;
			if (isNewPlayHit) {
				clk.lastPlayHitTrackId = currentTrack.id;
				clk.lastPlayHitAtMs = now;
				recordListenEventRemote(
					{
						mediaType: currentTrack.mediaType,
						artist: currentTrack.artist,
						trackId: currentTrack.id,
						coverUri: currentTrack.coverUri?.startsWith("/api/cover/")
							? currentTrack.coverUri
							: null,
						deltaSec: 0,
						event: "play",
						timestamp: now,
					},
					isOnlineRef.current,
				).catch(() => {});
			}
		} else if (!isPlaying && clk.startedAtMs) {
			flushMobileListenStats({ event: "progress", minSec: 1 }).catch(() => {});
		}
	}, [isPlaying, currentTrack, flushMobileListenStats]);

	useEffect(() => {
		if (!isPlaying) return;
		const timer = setInterval(() => {
			flushMobileListenStats({ event: "progress", minSec: 1 }).catch(() => {});
		}, 15000);
		return () => clearInterval(timer);
	}, [isPlaying, flushMobileListenStats]);

	const selectStatsYear = useCallback(async (year) => {
		selectedStatsYearRef.current = year;
		setSelectedStatsYear(year);
		setStatsLoading(true);
		try {
			const cached = await loadCachedListeningStats(year);
			if (selectedStatsYearRef.current === year) setYearlyStats(cached);
			if (isOnlineRef.current && isLoggedIn()) {
				const fresh = await fetchListeningStats(year);
				if (selectedStatsYearRef.current === year) setYearlyStats(fresh);
			}
		} catch {
		} finally {
			if (selectedStatsYearRef.current === year) setStatsLoading(false);
		}
	}, []);

	const openStatsModal = useCallback(async () => {
		const currentYear = new Date().getFullYear();
		selectedStatsYearRef.current = currentYear;
		setSelectedStatsYear(currentYear);
		setMoreYearsOpen(false);
		setStatsModalOpen(true);
		setStatsLoading(true);
		try {
			const cached = await loadCachedListeningStats(currentYear);
			if (selectedStatsYearRef.current === currentYear) {
				setYearlyStats(cached);
			}
			await flushMobileListenStats({ event: "progress", minSec: 1 });
			if (isOnlineRef.current && isLoggedIn()) {
				const fresh = await fetchListeningStats(currentYear);
				if (selectedStatsYearRef.current === currentYear) {
					setYearlyStats(fresh);
				}
			}
		} catch {
		} finally {
			if (selectedStatsYearRef.current === currentYear) setStatsLoading(false);
		}
	}, [flushMobileListenStats]);

	// Save progress locally every few seconds and sync it to the server
	const lastSavedSecRef = useRef(0);
	const lastRemoteSaveRef = useRef(0);
	useEffect(() => {
		if (!currentTrack || !isPlaying) return;
		const floored = Math.floor(currentTimeSec);
		if (floored > 1 && Math.abs(floored - lastSavedSecRef.current) >= 4) {
			lastSavedSecRef.current = floored;
			const update = {
				positionSec: floored,
				durationSec: Math.floor(durationSec),
				speed: playbackRate,
			};
			saveTrackProgress(currentTrack.id, update).then((updatedProg) => {
				if (updatedProg) {
					setTracks((prev) =>
						prev.map((tr) =>
							tr.id === currentTrack.id ? { ...tr, progress: updatedProg } : tr,
						),
					);
				}
			});
			const now = Date.now();
			if (isOnlineRef.current && now - lastRemoteSaveRef.current > 15000) {
				lastRemoteSaveRef.current = now;
				saveProgressRemote(currentTrack.id, update).catch(() => {});
			}
		}
	}, [currentTimeSec, durationSec, isPlaying, currentTrack, playbackRate]);

	const searchedTracks = useMemo(() => {
		const q = searchQuery.trim().toLowerCase();
		if (!q) return tracks;
		return tracks.filter(
			(tr) =>
				tr.title.toLowerCase().includes(q) ||
				tr.artist.toLowerCase().includes(q) ||
				tr.album.toLowerCase().includes(q),
		);
	}, [tracks, searchQuery]);

	// Group ONLY Music tracks into Albums (Books are kept ONLY on the Audiobooks screen!)
	const musicAlbumsFeed = useMemo(() => {
		const map = new Map();
		for (const tr of searchedTracks) {
			if (
				tr.mediaType !== "music" ||
				tr.ext === ".m4b" ||
				tr.ext === ".aa" ||
				tr.ext === ".aax"
			) {
				continue;
			}
			const key = `music::${(tr.album || tr.title).toLowerCase()}`;
			if (!map.has(key)) {
				map.set(key, {
					key,
					title: tr.album || tr.title,
					artist: tr.artist,
					mediaType: "music",
					coverUri: tr.coverUri,
					coverSource: tr.coverSource,
					tracks: [],
				});
			}
			const entry = map.get(key);
			entry.tracks.push(tr);
			if (
				(tr.coverSource === "metadata" || tr.coverSource === "internet") &&
				tr.coverUri
			) {
				entry.coverUri = tr.coverUri;
				entry.coverSource = tr.coverSource;
			}
		}
		const list = [...map.values()];
		for (const alb of list) {
			alb.tracks = sortAlbumTracks(alb.tracks);
		}
		return list.sort(byTitleAZ);
	}, [searchedTracks]);

	const toggleAlbumExpand = useCallback((albumKey) => {
		// Only one album open at a time: opening one closes the others
		setExpandedAlbumKeys((prev) => (prev.includes(albumKey) ? [] : [albumKey]));
	}, []);

	const selectAndPlayTrack = useCallback(
		async (track, autoPlay = true, customQueue = null) => {
			if (!track) return;
			if (!isOnlineRef.current && !downloadState.index[track.id]) {
				Alert.alert(
					"Not downloaded",
					"You're offline. Download this to play it without a connection.",
				);
				return;
			}

			// Maintain exact album song order in the active playback queue
			if (Array.isArray(customQueue) && customQueue.length > 0) {
				setPlayQueue(customQueue);
			} else if (playQueue.length === 0) {
				const matchingAlb = musicAlbumsFeed.find((a) =>
					a.tracks.some((tr) => tr.id === track.id),
				);
				setPlayQueue(matchingAlb ? matchingAlb.tracks : tracks);
			}

			gaplessAdvancedTrackIdRef.current = null;

			try {
				audioPlayer.pause();
			} catch {}
			try {
				videoPlayer.pause();
			} catch {}

			setCurrentTrack(track);
			loadedTrackIdRef.current = track.id;
			const savedRate = Number(track.progress?.speed) || playbackRate || 1.0;
			setPlaybackRate(savedRate);
			// Restore resume position for M4B audiobooks; start at 0:00 for gapless music flow
			const resumeSec =
				track.mediaType === "audiobook"
					? Number(track.progress?.positionSec) || 0
					: 0;

			// Downloaded copy first; otherwise stream from the server with the auth token
			const download = downloadState.index[track.id];
			const source = download
				? { uri: download.fileUri }
				: { uri: streamUrl(track), headers: authHeaders() };

			// Lock-screen artwork must be a real image (http or file), not an SVG placeholder
			const cover = download?.coverUri || track.coverUri;
			const artworkUrl =
				cover && !cover.startsWith("data:")
					? absoluteUrl(cover)
					: await getFallbackArtworkUri();
			const isBook = track.mediaType === "audiobook";

			if (track.mediaType === "video") {
				try {
					await videoPlayer.replaceAsync({
						...source,
						metadata: {
							title: track.title,
							artist: track.artist,
							artwork: artworkUrl || undefined,
						},
					});
					videoPlayer.playbackRate = savedRate;
					if (resumeSec > 2) videoPlayer.currentTime = resumeSec;
					if (autoPlay) videoPlayer.play();
				} catch {}
			} else {
				try {
					audioPlayer.replace(source);
					audioPlayer.setPlaybackRate(savedRate, "high");
					if (resumeSec > 2) await audioPlayer.seekTo(resumeSec);
					audioPlayer.setActiveForLockScreen?.(
						true,
						{
							title: track.title,
							artist: track.artist,
							albumTitle: isBook ? "Audiobook" : track.album,
							artworkUrl: artworkUrl || undefined,
						},
						// Audiobooks get ±10s jumps on the lock screen; music stays clean
						{ showSeekBackward: isBook, showSeekForward: isBook },
					);
					if (autoPlay) audioPlayer.play();
				} catch {}
			}
		},
		[
			audioPlayer,
			videoPlayer,
			playbackRate,
			playQueue.length,
			musicAlbumsFeed,
			tracks,
			downloadState.index,
		],
	);

	const togglePlayPause = useCallback(() => {
		if (!currentTrack) {
			if (tracks.length > 0) selectAndPlayTrack(tracks[0], true, tracks);
			return;
		}
		// Shown at startup but never loaded into the player yet
		if (loadedTrackIdRef.current !== currentTrack.id) {
			selectAndPlayTrack(currentTrack, true);
			return;
		}
		const wasPlaying =
			currentTrack.mediaType === "video"
				? videoPlayer.playing
				: audioStatus?.playing;
		if (currentTrack.mediaType === "video") {
			if (wasPlaying) videoPlayer.pause();
			else videoPlayer.play();
		} else {
			if (wasPlaying) audioPlayer.pause();
			else audioPlayer.play();
		}
		// Sync position to the server when pausing, so the web player resumes from here
		if (wasPlaying && isOnlineRef.current) {
			saveProgressRemote(currentTrack.id, {
				positionSec: Math.floor(currentTimeSec),
				durationSec: Math.floor(durationSec),
			}).catch(() => {});
		}
	}, [
		currentTimeSec,
		durationSec,
		currentTrack,
		tracks,
		selectAndPlayTrack,
		videoPlayer,
		audioPlayer,
		audioStatus?.playing,
	]);

	const seekToSeconds = useCallback(
		async (targetSec) => {
			if (!currentTrack) return;
			const clamped = Math.max(
				0,
				Math.min(durationSec || 99999, Number(targetSec) || 0),
			);
			if (currentTrack.mediaType === "video") {
				videoPlayer.currentTime = clamped;
			} else {
				try {
					await audioPlayer.seekTo(clamped);
				} catch {}
			}
			await saveTrackProgress(currentTrack.id, { positionSec: clamped });
		},
		[currentTrack, durationSec, videoPlayer, audioPlayer],
	);

	const playNextTrack = useCallback(
		(dir = 1) => {
			const activeQueue = playQueue.length > 0 ? playQueue : tracks;
			if (activeQueue.length === 0) return;
			const idx = activeQueue.findIndex((tr) => tr.id === currentTrack?.id);
			const nextIdx =
				idx === -1 ? 0 : (idx + dir + activeQueue.length) % activeQueue.length;
			selectAndPlayTrack(activeQueue[nextIdx], true, activeQueue);
		},
		[playQueue, tracks, currentTrack, selectAndPlayTrack],
	);

	// Standard 0ms Gapless transition: immediately start next song in queue with zero wait!
	useEffect(() => {
		if (!currentTrack) return;
		const gaplessOn = settings.gaplessPlayback !== false;
		if (
			gaplessOn &&
			isPlaying &&
			durationSec > 1 &&
			durationSec - currentTimeSec <= 0.12 &&
			gaplessAdvancedTrackIdRef.current !== currentTrack.id
		) {
			gaplessAdvancedTrackIdRef.current = currentTrack.id;
			flushMobileListenStats({ event: "ended", minSec: 0 }).catch(() => {});
			playNextTrack(1);
			return;
		}
		if (
			audioStatus?.didJustFinish &&
			gaplessAdvancedTrackIdRef.current !== currentTrack.id
		) {
			gaplessAdvancedTrackIdRef.current = currentTrack.id;
			flushMobileListenStats({ event: "ended", minSec: 0 }).catch(() => {});
			playNextTrack(1);
		}
	}, [
		currentTrack,
		settings.gaplessPlayback,
		isPlaying,
		durationSec,
		currentTimeSec,
		audioStatus?.didJustFinish,
		flushMobileListenStats,
		playNextTrack,
	]);

	const handleToggleFavorite = useCallback(
		async (track = currentTrack) => {
			if (!track) return;
			const setFav = (fav) => {
				setTracks((prev) =>
					prev.map((tr) =>
						tr.id === track.id ? { ...tr, favorite: fav } : tr,
					),
				);
				setCurrentTrack((prev) =>
					prev?.id === track.id ? { ...prev, favorite: fav } : prev,
				);
			};
			const next = !track.favorite;
			setFav(next);
			try {
				await saveProgressRemote(track.id, { favorite: next });
			} catch {
				setFav(!next);
			}
		},
		[currentTrack],
	);

	// Downloads: albums (all tracks), audiobooks and videos (single item)
	const startDownload = useCallback(
		(items) => {
			if (!isOnlineRef.current) {
				Alert.alert("Offline", "Connect to the internet to download.");
				return;
			}
			const state = groupDownloadState(items, downloadState);
			if (state.status === "downloading") {
				Alert.alert("Downloading", "This download is already in progress.");
				return;
			}
			enqueueDownloads(items);
		},
		[downloadState],
	);

	const confirmRemoveDownload = useCallback((items, label) => {
		const ids = items.map((tr) => tr.id);
		Alert.alert(
			"Remove download?",
			`${label} will no longer be available offline.`,
			[
				{ text: "Cancel", style: "cancel" },
				{
					text: "Remove",
					style: "destructive",
					onPress: async () => {
						for (const id of ids) await removeDownload(id);
					},
				},
			],
		);
	}, []);

	const downloadedCount = Object.keys(downloadState.index).length;
	const downloadedSizeMb = Math.round(
		Object.values(downloadState.index).reduce(
			(sum, e) => sum + (e.sizeBytes || 0),
			0,
		) /
			(1024 * 1024),
	);

	const handleToggleGapless = useCallback(async () => {
		const updated = {
			...settings,
			gaplessPlayback: settings.gaplessPlayback === false,
		};
		setSettings(updated);
		await saveSettings(updated);
	}, [settings]);

	const musicTracks = useMemo(() => {
		return searchedTracks.filter(
			(tr) =>
				tr.mediaType === "music" &&
				tr.ext !== ".m4b" &&
				tr.ext !== ".aa" &&
				tr.ext !== ".aax",
		);
	}, [searchedTracks]);

	const audiobookTracks = useMemo(() => {
		return searchedTracks
			.filter((tr) => tr.mediaType === "audiobook" || tr.ext === ".m4b")
			.sort(byTitleAZ);
	}, [searchedTracks]);

	const videoTracks = useMemo(() => {
		return sortAlbumTracks(
			searchedTracks.filter(
				(tr) => tr.mediaType === "video" && !tr.videoFolder,
			),
		);
	}, [searchedTracks]);

	const openFolderVideoTracks = useMemo(() => {
		const q = searchQuery.trim().toLowerCase();
		return sortAlbumTracks(
			openVideoFolderTracks.filter(
				(tr) =>
					!q ||
					tr.title.toLowerCase().includes(q) ||
					tr.artist.toLowerCase().includes(q) ||
					tr.album.toLowerCase().includes(q),
			),
		);
	}, [openVideoFolderTracks, searchQuery]);

	const openPinPrompt = useCallback((folderName) => {
		setPinModalFolder(folderName);
		setPinInput("");
		setPinError("");
		setPinBusy(false);
	}, []);

	const closePinPrompt = useCallback(() => {
		setPinModalFolder(null);
		setPinInput("");
		setPinError("");
		setPinBusy(false);
	}, []);

	const handlePinDigit = useCallback(
		async (digit) => {
			if (pinBusy || !pinModalFolder || pinInput.length >= 4) return;
			const nextPin = `${pinInput}${digit}`;
			setPinInput(nextPin);
			setPinError("");
			if (nextPin.length < 4) return;

			setPinBusy(true);
			const targetFolder = pinModalFolder;
			const failPin = (msg = "Incorrect PIN") => {
				setPinError(msg);
				setTimeout(() => {
					setPinInput("");
					setPinBusy(false);
				}, 450);
			};

			try {
				if (isOnlineRef.current && isLoggedIn()) {
					const res = await unlockVideoFolder(targetFolder, nextPin);
					if (res?.success) {
						const merged = await mergeFolderTracks(
							res.tracks || [],
							res.folder || targetFolder,
						);
						setOpenVideoFolder(res.folder || targetFolder);
						setOpenVideoFolderTracks(merged);
						closePinPrompt();
						return;
					}
					failPin("Incorrect PIN");
					return;
				}
			} catch (err) {
				if (err?.status === 403) {
					failPin("Incorrect PIN");
					return;
				}
				// Network failure -> fall through to offline check for downloaded videos
			}

			if (targetFolder === "generali" && nextPin === "8246") {
				const merged = await mergeFolderTracks([], targetFolder);
				setOpenVideoFolder(targetFolder);
				setOpenVideoFolderTracks(merged);
				closePinPrompt();
			} else {
				failPin("Incorrect PIN");
			}
		},
		[pinBusy, pinModalFolder, pinInput, mergeFolderTracks, closePinPrompt],
	);

	const handleLockVideoFolder = useCallback(async () => {
		const folderToLock = openVideoFolder;
		if (currentTrack?.videoFolder === folderToLock) {
			try {
				videoPlayer.pause();
			} catch {}
		}
		setOpenVideoFolder(null);
		setOpenVideoFolderTracks([]);
		if (folderToLock && isOnlineRef.current && isLoggedIn()) {
			lockVideoFolder(folderToLock).catch(() => {});
		}
	}, [openVideoFolder, currentTrack, videoPlayer]);

	const progressPct =
		durationSec > 0 ? Math.min(100, (currentTimeSec / durationSec) * 100) : 0;

	// Floating dock & play bar: a small even gap from every screen edge, above the nav bar
	const EDGE_GAP = 10;
	const DOCK_PADDING_H = 6;
	const DOCK_HEIGHT = 76;
	const MINI_HEIGHT = 66;
	const dockBottom = insets.bottom + EDGE_GAP;
	const dockSide = {
		left: insets.left + EDGE_GAP,
		right: insets.right + EDGE_GAP,
	};
	const miniBottom = dockBottom + DOCK_HEIGHT + 8;

	const { width: windowWidth, height: windowHeight } = useWindowDimensions();

	// Each of the 5 tabs gets 1/5 of the dock; icon, pill and label scale to that slot so the
	// longest label ("Audiobooks") fits on any screen width (and ignores system font scale).
	const dockMetrics = useMemo(() => {
		const inner =
			windowWidth - dockSide.left - dockSide.right - 2 * DOCK_PADDING_H;
		const itemWidth = inner / 5;
		return {
			itemWidth,
			pillWidth: Math.max(36, Math.min(54, itemWidth - 10)),
			iconSize: Math.round(Math.max(18, Math.min(23, itemWidth * 0.34))),
			// "Audiobooks" is ~5.6 em wide in Google Sans
			labelSize: Math.max(
				8,
				Math.min(12, Math.floor(((itemWidth - 6) / 5.6) * 10) / 10),
			),
		};
	}, [windowWidth, dockSide.left, dockSide.right]);
	const npCoverSize = Math.round(
		Math.min(windowWidth - 56, windowHeight * 0.42, 360),
	);

	const activeChapter = useMemo(() => {
		const chapters = currentTrack?.chapters || [];
		if (chapters.length === 0) return null;
		let idx = 0;
		for (let i = 0; i < chapters.length; i++) {
			if (currentTimeSec >= (chapters[i].startSec || 0)) idx = i;
		}
		return { idx, title: chapters[idx]?.title || "" };
	}, [currentTrack?.chapters, currentTimeSec]);

	const renderTrackRow = (
		tr,
		index = 0,
		queueContext = searchedTracks,
		showTrackNumber = false,
	) => {
		const isCurrent = currentTrack?.id === tr.id;
		const savedSec = Number(tr.progress?.positionSec || 0);
		const available = isTrackAvailable(tr);
		const isDownloaded = Boolean(downloadState.index[tr.id]);
		const canDownloadSingly =
			IS_NATIVE && (tr.mediaType === "audiobook" || tr.mediaType === "video");
		const dlState = groupDownloadState([tr], downloadState);
		const trkNum = tr.trackNumber > 0 ? tr.trackNumber : index + 1;
		const displayTitle = showTrackNumber ? `${trkNum}. ${tr.title}` : tr.title;
		return (
			<Pressable
				key={tr.id}
				onPress={() => selectAndPlayTrack(tr, true, queueContext)}
				onLongPress={
					isDownloaded ? () => confirmRemoveDownload([tr], tr.title) : undefined
				}
				style={[
					styles.trackRow,
					{
						backgroundColor: isCurrent
							? t.colors.primaryContainer
							: t.colors.surfaceContainerLow,
						opacity: available ? 1 : 0.38,
					},
				]}
			>
				<CoverImage uri={tr.coverUri} size={50} borderRadius={12} t={t} />
				<View style={{ flex: 1, paddingHorizontal: 14 }}>
					<Text
						style={[
							t.type.titleMedium,
							{
								color: isCurrent
									? t.colors.onPrimaryContainer
									: t.colors.onSurface,
							},
						]}
						numberOfLines={1}
					>
						{displayTitle}
					</Text>
					<Text
						style={[
							t.type.bodyMedium,
							{ color: t.colors.onSurfaceVariant, marginTop: 2 },
						]}
						numberOfLines={1}
					>
						{tr.artist} • {tr.album}
					</Text>
					{tr.mediaType === "audiobook" &&
						(savedSec > 2 || (tr.chapters?.length || 0) > 0) && (
							<Text
								style={[
									t.type.labelSmall,
									{ color: t.colors.secondary, marginTop: 2 },
								]}
							>
								{(tr.chapters?.length || 0) > 0
									? `${tr.chapters.length} chapters`
									: ""}
								{(tr.chapters?.length || 0) > 0 && savedSec > 2 ? " • " : ""}
								{savedSec > 2 ? `Resume ${formatTime(savedSec)}` : ""}
							</Text>
						)}
				</View>
				{canDownloadSingly && dlState.status !== "done" ? (
					<DownloadButton
						state={dlState}
						color={t.colors.secondary}
						onPress={() => startDownload([tr])}
					/>
				) : (
					<View
						style={[
							styles.formatChip,
							{ backgroundColor: t.colors.surfaceContainerHigh },
						]}
					>
						<Text
							style={[t.type.labelSmall, { color: t.colors.onSurfaceVariant }]}
						>
							{tr.format}
						</Text>
					</View>
				)}
			</Pressable>
		);
	};

	return (
		<SafeAreaView
			edges={["top"]}
			style={[styles.container, { backgroundColor: t.colors.background }]}
		>
			<StatusBar style={t.isDark ? "light" : "dark"} />

			{/* Minimalist Material Design 3 Top App Bar */}
			<View style={styles.topBar}>
				<View style={styles.brandRow}>
					<View style={styles.logoCircle}>
						<IconMusics size={19} color="#FFFFFF" />
					</View>
					<Text
						style={[t.type.headlineSmall, { color: t.colors.onBackground }]}
					>
						{activeTab === "musics"
							? "Musics"
							: activeTab === "albums"
								? "Albums"
								: activeTab === "audiobooks"
									? "Audiobooks"
									: activeTab === "videos"
										? "Videos"
										: "Options"}
					</Text>
				</View>

				<View style={styles.topBarRight}>
					{!isOnline ? (
						<View
							style={[
								styles.bgStatusPill,
								{ backgroundColor: t.colors.surfaceContainerHigh },
							]}
						>
							<Text
								style={[
									t.type.labelSmall,
									{ color: t.colors.onSurfaceVariant },
								]}
							>
								Offline
							</Text>
						</View>
					) : libraryStatus === "loading" ? (
						<ActivityIndicator size="small" color={t.colors.secondary} />
					) : null}
					<Pressable
						onPress={openStatsModal}
						hitSlop={8}
						style={styles.avatarBtn}
						accessibilityLabel="Listening Stats"
					>
						<Image
							source={USER_AVATAR}
							style={styles.avatarImg}
							contentFit="cover"
						/>
					</Pressable>
				</View>
			</View>

			{/* Minimalist M3 Pill Search Bar */}
			<View style={styles.searchWrap}>
				<View
					style={[
						styles.searchBar,
						{ backgroundColor: t.colors.surfaceContainer },
					]}
				>
					<IconSearch size={18} color={t.colors.onSurfaceVariant} />
					<TextInput
						value={searchQuery}
						onChangeText={setSearchQuery}
						placeholder="Search musics, albums, audiobooks..."
						placeholderTextColor={t.colors.onSurfaceVariant}
						style={[
							t.type.bodyLarge,
							styles.searchInput,
							{ color: t.colors.onSurface },
						]}
					/>
				</View>
			</View>

			{/* Inline Video Stage when a video file is active */}
			{isVideoTrack && (
				<View
					style={[
						styles.videoStage,
						{ backgroundColor: t.colors.surfaceContainer },
					]}
				>
					<VideoView
						player={videoPlayer}
						style={styles.videoViewport}
						contentFit="contain"
						nativeControls
						allowsFullscreen
						allowsPictureInPicture
					/>
				</View>
			)}

			{/* Main Scrollable Content Feed (blur source for the glass dock & play bar) */}
			<BlurTargetView
				ref={glassTargetRef}
				style={{ flex: 1, backgroundColor: t.colors.background }}
			>
				<ScrollView
					style={styles.mainScroll}
					contentContainerStyle={{
						paddingBottom: miniBottom + MINI_HEIGHT + 24,
						paddingHorizontal: 16,
					}}
				>
					{tracks.length === 0 &&
						activeTab !== "options" &&
						activeTab !== "videos" && (
							<View
								style={[
									styles.m3Card,
									{
										backgroundColor: t.colors.surfaceContainerLow,
										alignItems: "center",
										paddingVertical: 32,
										marginTop: 8,
									},
								]}
							>
								{libraryStatus === "loading" ? (
									<ActivityIndicator color={t.colors.secondary} />
								) : (
									<>
										<Text
											style={[t.type.titleLarge, { color: t.colors.onSurface }]}
										>
											{loggedIn
												? "Your library is empty"
												: "Connect to your server"}
										</Text>
										<Text
											style={[
												t.type.bodyMedium,
												{
													color: t.colors.onSurfaceVariant,
													marginTop: 6,
													textAlign: "center",
												},
											]}
										>
											{loggedIn
												? "Upload music, audiobooks and videos from the MusicX web player."
												: "Sign in under Options to stream your library."}
										</Text>
										{!loggedIn && (
											<Pressable
												onPress={() => setActiveTab("options")}
												style={[
													styles.tonalBtn,
													{
														backgroundColor: t.colors.secondary,
														marginTop: 16,
													},
												]}
											>
												<Text
													style={[
														t.type.labelLarge,
														{ color: t.colors.onSecondary },
													]}
												>
													Open Options
												</Text>
											</Pressable>
										)}
									</>
								)}
							</View>
						)}

					{/* 1. DOCK TAB: MUSICS (Full list scroll feed of music tracks) */}
					{activeTab === "musics" && (
						<View>
							<View style={styles.feedHeader}>
								<Text
									style={[
										t.type.bodyMedium,
										{ color: t.colors.onSurfaceVariant },
									]}
								>
									{musicTracks.length} musics • Gapless 0ms
								</Text>
								<Pressable
									onPress={() => {
										if (musicTracks.length > 0) {
											selectAndPlayTrack(musicTracks[0], true, musicTracks);
										}
									}}
									style={[
										styles.tonalBtn,
										{ backgroundColor: t.colors.surfaceContainerHigh },
									]}
								>
									<Text
										style={[t.type.labelLarge, { color: t.colors.onSurface }]}
									>
										Play All
									</Text>
								</Pressable>
							</View>
							{musicTracks.map((tr, i) =>
								renderTrackRow(tr, i, musicTracks, false),
							)}
						</View>
					)}

					{/* 2. DOCK TAB: ALBUMS (ONLY Music Albums, each album is a collapsible menu that opens/closes its music list on click) */}
					{activeTab === "albums" && (
						<View>
							<View style={styles.feedHeader}>
								<Text
									style={[
										t.type.bodyMedium,
										{ color: t.colors.onSurfaceVariant },
									]}
								>
									{musicAlbumsFeed.length} music albums • Tap an album to
									open/close its songs
								</Text>
							</View>

							<View style={styles.albumsGrid}>
								{musicAlbumsFeed.map((alb) => {
									const isExpanded = expandedAlbumKeys.includes(alb.key);
									const albDl = groupDownloadState(alb.tracks, downloadState);
									const albumAvailable = alb.tracks.some(isTrackAvailable);
									return (
										<View
											key={alb.key}
											style={[
												styles.albumCard,
												isExpanded && styles.albumCardExpanded,
												{
													backgroundColor: isExpanded
														? t.colors.surfaceContainer
														: t.colors.surfaceContainerLow,
													borderColor: isExpanded ? "#7B1FA2" : "transparent",
													borderWidth: 1,
												},
											]}
										>
											<Pressable
												onPress={() => toggleAlbumExpand(alb.key)}
												onLongPress={
													albDl.status === "done" || albDl.status === "partial"
														? () =>
																confirmRemoveDownload(
																	alb.tracks.filter(
																		(tr) => downloadState.index[tr.id],
																	),
																	alb.title,
																)
														: undefined
												}
												style={[
													isExpanded
														? styles.albumHeaderExpandedRow
														: undefined,
													{ opacity: albumAvailable ? 1 : 0.38 },
												]}
											>
												<View
													style={
														isExpanded
															? styles.albumCoverWrapExpanded
															: styles.albumCoverWrap
													}
												>
													<FillCover uri={alb.coverUri} />
												</View>
												<View
													style={{
														flex: isExpanded ? 1 : 0,
														flexDirection: "row",
														alignItems: "center",
														justifyContent: "space-between",
														marginTop: isExpanded ? 0 : 8,
														marginLeft: isExpanded ? 14 : 0,
													}}
												>
													<View style={{ flex: 1, paddingRight: 6 }}>
														<Text
															style={[
																isExpanded
																	? t.type.titleLarge
																	: t.type.titleMedium,
																{ color: t.colors.onSurface },
															]}
															numberOfLines={1}
														>
															{alb.title}
														</Text>
														<Text
															style={[
																t.type.bodyMedium,
																{
																	color: t.colors.onSurfaceVariant,
																	marginTop: 2,
																},
															]}
															numberOfLines={1}
														>
															{alb.artist} • {alb.tracks.length} songs
														</Text>
													</View>
													{IS_NATIVE && (
														<DownloadButton
															state={albDl}
															color={t.colors.secondary}
															onPress={() => startDownload(alb.tracks)}
														/>
													)}
													<View
														style={[
															styles.albumChevronCircle,
															{
																backgroundColor: t.colors.surfaceContainerHigh,
															},
														]}
													>
														{isExpanded ? (
															<IconChevronUp
																size={18}
																color={t.colors.secondary}
															/>
														) : (
															<IconChevronDown
																size={18}
																color={t.colors.onSurfaceVariant}
															/>
														)}
													</View>
												</View>
											</Pressable>

											{isExpanded && (
												<View
													style={[
														styles.albumCollapseBody,
														{ borderTopColor: t.colors.outlineVariant },
													]}
												>
													<View style={styles.albumCollapseActions}>
														<Text
															style={[
																t.type.labelSmall,
																{ color: t.colors.secondary },
															]}
														>
															{alb.tracks.length} tracks in album order
														</Text>
														<Pressable
															onPress={() => {
																if (alb.tracks.length > 0) {
																	selectAndPlayTrack(
																		alb.tracks[0],
																		true,
																		alb.tracks,
																	);
																}
															}}
															style={[
																styles.tonalBtn,
																{ backgroundColor: t.colors.secondary },
															]}
														>
															<Text
																style={[
																	t.type.labelLarge,
																	{ color: t.colors.onSecondary },
																]}
															>
																Play Album in Order
															</Text>
														</Pressable>
													</View>
													{alb.tracks.map((tr, idx) =>
														renderTrackRow(tr, idx, alb.tracks, true),
													)}
												</View>
											)}
										</View>
									);
								})}
							</View>
						</View>
					)}

					{/* 3. DOCK TAB: AUDIOBOOKS (Books kept ONLY on Audiobooks screen) */}
					{activeTab === "audiobooks" && (
						<View>
							<View style={styles.feedHeader}>
								<Text
									style={[
										t.type.bodyMedium,
										{ color: t.colors.onSurfaceVariant },
									]}
								>
									{audiobookTracks.length} audiobooks
								</Text>
							</View>
							{audiobookTracks.map((tr, i) =>
								renderTrackRow(tr, i, audiobookTracks, false),
							)}
						</View>
					)}

					{/* 4. DOCK TAB: VIDEOS (Dedicated Video Player, Protected Video Folder & Video Library Feed) */}
					{activeTab === "videos" && (
						<View>
							{openVideoFolder ? (
								<>
									<View style={styles.feedHeader}>
										<View style={styles.folderCrumbRow}>
											<Pressable
												onPress={() => {
													setOpenVideoFolder(null);
													setOpenVideoFolderTracks([]);
												}}
												style={[
													styles.tonalBtn,
													{ backgroundColor: t.colors.surfaceContainerHigh },
												]}
											>
												<Text
													style={[
														t.type.labelLarge,
														{ color: t.colors.onSurface },
													]}
												>
													← Videos
												</Text>
											</Pressable>
											<Text
												style={[
													t.type.titleMedium,
													{ color: t.colors.onSurface },
												]}
											>
												{openVideoFolder}
											</Text>
											<Text
												style={[
													t.type.bodyMedium,
													{ color: t.colors.onSurfaceVariant },
												]}
											>
												{openFolderVideoTracks.length} videos
											</Text>
										</View>
										<Pressable
											onPress={handleLockVideoFolder}
											style={[
												styles.tonalBtn,
												{ backgroundColor: t.colors.surfaceContainerHigh },
											]}
										>
											<Text
												style={[
													t.type.labelLarge,
													{ color: t.colors.secondary },
												]}
											>
												Lock
											</Text>
										</Pressable>
									</View>
									{openFolderVideoTracks.length === 0 ? (
										<View
											style={[
												styles.m3Card,
												{
													backgroundColor: t.colors.surfaceContainerLow,
													alignItems: "center",
													paddingVertical: 32,
												},
											]}
										>
											<IconVideos size={36} color={t.colors.secondary} />
											<Text
												style={[
													t.type.titleLarge,
													{ color: t.colors.onSurface, marginTop: 12 },
												]}
											>
												{openVideoFolder}
											</Text>
											<Text
												style={[
													t.type.bodyMedium,
													{
														color: t.colors.onSurfaceVariant,
														marginTop: 6,
														textAlign: "center",
													},
												]}
											>
												Videos uploaded into the "{openVideoFolder}" folder from
												the web player show up here.
											</Text>
										</View>
									) : (
										openFolderVideoTracks.map((tr, i) =>
											renderTrackRow(tr, i, openFolderVideoTracks, false),
										)
									)}
								</>
							) : (
								<>
									<View style={styles.feedHeader}>
										<Text
											style={[
												t.type.bodyMedium,
												{ color: t.colors.onSurfaceVariant },
											]}
										>
											{videoTracks.length} videos
										</Text>
									</View>
									{(!searchQuery.trim() ||
										"generali".includes(searchQuery.trim().toLowerCase())) && (
										<Pressable
											onPress={() => openPinPrompt("generali")}
											style={[
												styles.trackRow,
												{ backgroundColor: t.colors.surfaceContainerLow },
											]}
										>
											<View style={styles.videoFolderThumb}>
												<IconFolder size={24} color="#00E676" />
											</View>
											<View style={{ flex: 1, paddingHorizontal: 14 }}>
												<Text
													style={[
														t.type.titleMedium,
														{ color: t.colors.onSurface },
													]}
													numberOfLines={1}
												>
													generali
												</Text>
												<Text
													style={[
														t.type.bodyMedium,
														{ color: t.colors.onSurfaceVariant, marginTop: 2 },
													]}
													numberOfLines={1}
												>
													Video folder • PIN
												</Text>
											</View>
											<View
												style={[
													styles.formatChip,
													{ backgroundColor: t.colors.surfaceContainerHigh },
												]}
											>
												<Text
													style={[
														t.type.labelSmall,
														{ color: t.colors.onSurfaceVariant },
													]}
												>
													FOLDER
												</Text>
											</View>
										</Pressable>
									)}
									{videoTracks.map((tr, i) =>
										renderTrackRow(tr, i, videoTracks, false),
									)}
								</>
							)}
						</View>
					)}

					{/* 4. DOCK TAB: OPTIONS (Gapless + Tunes/EQ + Folders + NanoDB & Internet Covers) */}
					{activeTab === "options" && (
						<View style={{ gap: 16 }}>
							{/* MusicX server: sign in / connection */}
							{IS_NATIVE && (
								<View
									style={[
										styles.m3Card,
										{ backgroundColor: t.colors.surfaceContainerLow },
									]}
								>
									<Text
										style={[t.type.titleLarge, { color: t.colors.onSurface }]}
									>
										MusicX Server
									</Text>
									{loggedIn ? (
										<>
											<Text
												style={[
													t.type.bodyMedium,
													{
														color: t.colors.onSurfaceVariant,
														marginTop: 4,
														marginBottom: 14,
													},
												]}
											>
												{isOnline
													? "Connected to"
													: "Offline · last synced with"}{" "}
												{getServerUrl().replace(/^https?:\/\//, "")} ·{" "}
												{tracks.length} items
											</Text>
											<View style={styles.wrapRow}>
												<Pressable
													onPress={refreshLibrary}
													style={[
														styles.tonalBtn,
														{ backgroundColor: t.colors.secondary },
													]}
												>
													<Text
														style={[
															t.type.labelLarge,
															{ color: t.colors.onSecondary },
														]}
													>
														{libraryStatus === "loading"
															? "Refreshing…"
															: "Refresh library"}
													</Text>
												</Pressable>
												<Pressable
													onPress={handleLogout}
													style={[
														styles.tonalBtn,
														{
															backgroundColor: t.colors.surfaceContainerHigh,
														},
													]}
												>
													<Text
														style={[
															t.type.labelLarge,
															{ color: t.colors.onSurface },
														]}
													>
														Sign out
													</Text>
												</Pressable>
											</View>
										</>
									) : (
										<>
											<Text
												style={[
													t.type.bodyMedium,
													{
														color: t.colors.onSurfaceVariant,
														marginTop: 4,
														marginBottom: 14,
													},
												]}
											>
												Sign in to stream your music, audiobooks and videos.
												Uploads are done from the web player.
											</Text>
											{[
												{
													value: serverUrlInput,
													onChange: setServerUrlInput,
													placeholder: "Server address",
													keyboardType: "url",
												},
												{
													value: loginUser,
													onChange: setLoginUser,
													placeholder: "Username",
												},
												{
													value: loginPassword,
													onChange: setLoginPassword,
													placeholder: "Password",
													secure: true,
												},
											].map((field) => (
												<TextInput
													key={field.placeholder}
													value={field.value}
													onChangeText={field.onChange}
													placeholder={field.placeholder}
													placeholderTextColor={t.colors.onSurfaceVariant}
													autoCapitalize="none"
													autoCorrect={false}
													keyboardType={field.keyboardType || "default"}
													secureTextEntry={Boolean(field.secure)}
													onSubmitEditing={
														field.secure ? handleLogin : undefined
													}
													style={[
														t.type.bodyLarge,
														styles.loginInput,
														{
															backgroundColor: t.colors.surfaceContainer,
															color: t.colors.onSurface,
														},
													]}
												/>
											))}
											{loginError ? (
												<Text
													style={[
														t.type.bodyMedium,
														{ color: t.colors.error, marginBottom: 10 },
													]}
												>
													{loginError}
												</Text>
											) : null}
											<Pressable
												onPress={handleLogin}
												disabled={loginBusy || !loginUser || !loginPassword}
												style={[
													styles.tonalBtn,
													{
														backgroundColor: t.colors.secondary,
														alignSelf: "flex-start",
														opacity:
															loginBusy || !loginUser || !loginPassword
																? 0.5
																: 1,
													},
												]}
											>
												<Text
													style={[
														t.type.labelLarge,
														{ color: t.colors.onSecondary },
													]}
												>
													{loginBusy ? "Signing in…" : "Sign in"}
												</Text>
											</Pressable>
										</>
									)}
								</View>
							)}

							{/* Sound, Gapless (0ms Transition) & Equalizer Tunes Card */}
							<View
								style={[
									styles.m3Card,
									{ backgroundColor: t.colors.surfaceContainerLow },
								]}
							>
								<View
									style={{
										flexDirection: "row",
										justifyContent: "space-between",
										alignItems: "center",
										flexWrap: "wrap",
										gap: 8,
									}}
								>
									<Text
										style={[t.type.titleLarge, { color: t.colors.onSurface }]}
									>
										Sound &amp; Equalizer Tunes
									</Text>
									<Pressable
										onPress={handleToggleGapless}
										style={[
											styles.tonalBtn,
											{
												backgroundColor:
													settings.gaplessPlayback !== false
														? t.colors.secondary
														: t.colors.surfaceContainerHigh,
											},
										]}
									>
										<Text
											style={[
												t.type.labelSmall,
												{
													color:
														settings.gaplessPlayback !== false
															? t.colors.onSecondary
															: t.colors.onSurface,
												},
											]}
										>
											Gapless (0ms):{" "}
											{settings.gaplessPlayback !== false ? "ON" : "OFF"}
										</Text>
									</Pressable>
								</View>
								<Text
									style={[
										t.type.bodyMedium,
										{
											color: t.colors.onSurfaceVariant,
											marginTop: 4,
											marginBottom: 14,
										},
									]}
								>
									Zero-delay transition between songs + 5-band parametric tuning
								</Text>

								<View style={styles.wrapRow}>
									{Object.entries(EQ_PRESETS).map(([key, preset]) => {
										const active = settings.eqPreset === key;
										return (
											<Pressable
												key={key}
												onPress={async () => {
													const next = {
														...settings,
														eqPreset: key,
														preamp: preset.preamp,
														eqBands: [...preset.bands],
													};
													setSettings(next);
													await saveSettings(next);
												}}
												style={[
													styles.tonalBtn,
													{
														backgroundColor: active
															? t.colors.secondary
															: t.colors.surfaceContainerHigh,
													},
												]}
											>
												<Text
													style={[
														t.type.labelLarge,
														{
															color: active
																? t.colors.onSecondary
																: t.colors.onSurface,
														},
													]}
												>
													{preset.name}
												</Text>
											</Pressable>
										);
									})}
								</View>

								<View style={{ marginTop: 14, gap: 10 }}>
									{EQ_BAND_LABELS.map((freqLabel, idx) => {
										const gain = Number(settings.eqBands?.[idx] || 0);
										const fillPct = Math.round(((gain + 12) / 24) * 100);
										return (
											<View key={freqLabel} style={styles.eqRow}>
												<Text
													style={[
														t.type.labelLarge,
														{ width: 54, color: t.colors.onSurface },
													]}
												>
													{freqLabel}
												</Text>
												<Pressable
													onPress={async () => {
														const nextBands = [
															...(settings.eqBands || [0, 0, 0, 0, 0]),
														];
														nextBands[idx] = Math.max(-12, gain - 1.5);
														const next = { ...settings, eqBands: nextBands };
														setSettings(next);
														await saveSettings(next);
													}}
													style={[
														styles.eqStepBtn,
														{
															backgroundColor: t.colors.surfaceContainerHigh,
														},
													]}
												>
													<Text
														style={{
															color: t.colors.onSurface,
															fontSize: 16,
														}}
													>
														-
													</Text>
												</Pressable>
												<View
													style={[
														styles.eqTrack,
														{
															backgroundColor: t.colors.surfaceContainerHigh,
														},
													]}
												>
													<View
														style={{
															width: `${fillPct}%`,
															height: "100%",
															backgroundColor: t.colors.secondary,
															borderRadius: 4,
														}}
													/>
												</View>
												<Pressable
													onPress={async () => {
														const nextBands = [
															...(settings.eqBands || [0, 0, 0, 0, 0]),
														];
														nextBands[idx] = Math.min(12, gain + 1.5);
														const next = { ...settings, eqBands: nextBands };
														setSettings(next);
														await saveSettings(next);
													}}
													style={[
														styles.eqStepBtn,
														{
															backgroundColor: t.colors.surfaceContainerHigh,
														},
													]}
												>
													<Text
														style={{
															color: t.colors.onSurface,
															fontSize: 16,
														}}
													>
														+
													</Text>
												</Pressable>
												<Text
													style={[
														t.type.labelSmall,
														{
															width: 46,
															textAlign: "right",
															color: t.colors.secondary,
														},
													]}
												>
													{gain > 0 ? `+${gain}` : gain}dB
												</Text>
											</View>
										);
									})}
								</View>
							</View>

							{/* Offline downloads */}
							{IS_NATIVE && (
								<View
									style={[
										styles.m3Card,
										{ backgroundColor: t.colors.surfaceContainerLow },
									]}
								>
									<Text
										style={[t.type.titleLarge, { color: t.colors.onSurface }]}
									>
										Downloads
									</Text>
									<Text
										style={[
											t.type.bodyMedium,
											{
												color: t.colors.onSurfaceVariant,
												marginTop: 4,
												marginBottom: 14,
											},
										]}
									>
										{downloadedCount === 0
											? "Nothing downloaded yet. Use the download button on an album, audiobook or video to keep it offline."
											: `${downloadedCount} ${downloadedCount === 1 ? "item" : "items"} · ${downloadedSizeMb} MB on this device. Long-press an album, audiobook or video to remove it.`}
									</Text>
									<View style={styles.wrapRow}>
										{downloadedCount > 0 && (
											<Pressable
												onPress={() =>
													Alert.alert(
														"Remove all downloads?",
														"Everything downloaded will be deleted from this device.",
														[
															{ text: "Cancel", style: "cancel" },
															{
																text: "Remove all",
																style: "destructive",
																onPress: () => removeAllDownloads(),
															},
														],
													)
												}
												style={[
													styles.tonalBtn,
													{ backgroundColor: t.colors.surfaceContainerHigh },
												]}
											>
												<Text
													style={[t.type.labelLarge, { color: t.colors.error }]}
												>
													Remove all downloads
												</Text>
											</Pressable>
										)}
										<Pressable
											onPress={() => setDarkMode((d) => !d)}
											style={[
												styles.tonalBtn,
												{ backgroundColor: t.colors.surfaceContainerHigh },
											]}
										>
											<Text
												style={[
													t.type.labelLarge,
													{ color: t.colors.onSurface },
												]}
											>
												{darkMode ? "Light Theme" : "Dark Theme"}
											</Text>
										</Pressable>
									</View>
								</View>
							)}
						</View>
					)}
				</ScrollView>
			</BlurTargetView>

			{/* Liquid-glass mini player (floats above the dock) */}
			<View
				style={[
					styles.miniPlayer,
					{ bottom: miniBottom, left: dockSide.left, right: dockSide.right },
				]}
			>
				<GlassSurface blurTarget={glassTargetRef} radius={24} />
				<View style={styles.miniProgressTrack}>
					<View
						style={{
							width: `${progressPct}%`,
							height: "100%",
							backgroundColor: t.colors.secondary,
						}}
					/>
				</View>

				<View style={styles.miniRow}>
					<Pressable
						style={styles.miniInfoTouch}
						onPress={() => setNowPlayingOpen(true)}
					>
						<CoverImage
							uri={currentTrack?.coverUri}
							size={44}
							borderRadius={10}
							t={t}
						/>
						<View style={{ flex: 1 }}>
							<Text
								style={[t.type.titleMedium, { color: "#FFFFFF" }]}
								numberOfLines={1}
							>
								{currentTrack ? currentTrack.title : "Select a track"}
							</Text>
							<Text
								style={[t.type.bodyMedium, { color: "#FFFFFF" }]}
								numberOfLines={1}
							>
								{currentTrack
									? `${currentTrack.artist} • ${formatTime(currentTimeSec)}`
									: "MusicX"}
							</Text>
						</View>
					</Pressable>

					<View style={styles.miniControls}>
						<Pressable
							onPress={() => playNextTrack(-1)}
							style={styles.iconTouch}
						>
							<IconPrev size={20} color="#FFFFFF" />
						</Pressable>
						<Pressable onPress={togglePlayPause} style={styles.miniPlayFab}>
							{isPlaying ? (
								<IconPause size={20} color="#FFFFFF" />
							) : (
								<IconPlay size={20} color="#FFFFFF" />
							)}
						</Pressable>
						<Pressable
							onPress={() => playNextTrack(1)}
							style={styles.iconTouch}
						>
							<IconNext size={20} color="#FFFFFF" />
						</Pressable>
					</View>
				</View>
			</View>

			{/* Liquid-glass floating dock (Musics, Albums, Audiobooks, Videos, Options) */}
			<View
				style={[
					styles.dockContainer,
					{ bottom: dockBottom, left: dockSide.left, right: dockSide.right },
				]}
			>
				<GlassSurface blurTarget={glassTargetRef} radius={30} />
				{[
					{ key: "musics", label: "Musics", Icon: IconMusics },
					{ key: "albums", label: "Albums", Icon: IconAlbums },
					{ key: "audiobooks", label: "Audiobooks", Icon: IconAudiobooks },
					{ key: "videos", label: "Videos", Icon: IconVideos },
					{ key: "options", label: "Options", Icon: IconOptions },
				].map((item) => {
					const active = activeTab === item.key;
					const IconComp = item.Icon;
					return (
						<Pressable
							key={item.key}
							onPress={() => {
								if (item.key !== "videos" && openVideoFolder) {
									setOpenVideoFolder(null);
									setOpenVideoFolderTracks([]);
								}
								setActiveTab(item.key);
							}}
							android_ripple={null}
							style={styles.dockItem}
						>
							<View
								style={[
									styles.dockPill,
									{ width: dockMetrics.pillWidth },
									active && styles.dockPillActive,
								]}
							>
								{active && <GlassPill radius={17} />}
								<IconComp
									size={dockMetrics.iconSize}
									color={active ? "#00E676" : "#FFFFFF"}
								/>
							</View>
							<Text
								style={[
									t.type.labelSmall,
									{
										color: active ? "#00E676" : "#FFFFFF",
										fontWeight: active ? "600" : "500",
										fontSize: dockMetrics.labelSize,
										lineHeight: Math.round(dockMetrics.labelSize * 1.3),
										marginTop: 4,
										maxWidth: dockMetrics.itemWidth - 4,
										textAlign: "center",
									},
								]}
								numberOfLines={1}
								allowFontScaling={false}
								adjustsFontSizeToFit
								minimumFontScale={0.7}
							>
								{item.label}
							</Text>
						</Pressable>
					);
				})}
			</View>

			{/* Ultra-Minimalist M3 Full Now Playing Modal */}
			<Modal
				visible={nowPlayingOpen}
				animationType="slide"
				transparent={false}
				onRequestClose={() => setNowPlayingOpen(false)}
			>
				<SafeAreaView
					style={[styles.npContainer, { backgroundColor: t.colors.background }]}
				>
					<NowPlayingGradient />
					<View style={styles.npTopBar}>
						<Pressable
							onPress={() => setNowPlayingOpen(false)}
							style={styles.iconTouch}
						>
							<IconChevronDown size={28} color={t.colors.onSurface} />
						</Pressable>
					</View>

					<View style={styles.npBody}>
						<View style={styles.npCoverWrap}>
							<CoverImage
								uri={currentTrack?.coverUri}
								size={npCoverSize}
								borderRadius={24}
								t={t}
							/>
						</View>

						<View style={styles.npMetaRow}>
							<View style={{ flex: 1, paddingRight: 12 }}>
								<Text
									style={[
										t.type.headlineSmall,
										{ color: t.colors.onSurface, fontWeight: "600" },
									]}
									numberOfLines={1}
								>
									{currentTrack?.title || "No Track Selected"}
								</Text>
								<Text
									style={[
										t.type.bodyLarge,
										{ color: t.colors.onSurfaceVariant, marginTop: 2 },
									]}
									numberOfLines={1}
								>
									{currentTrack?.artist || currentTrack?.album || ""}
								</Text>
							</View>
							<Pressable
								onPress={() => handleToggleFavorite(currentTrack)}
								style={styles.iconTouch}
								hitSlop={8}
							>
								<IconHeart
									size={26}
									color={
										currentTrack?.favorite
											? t.colors.secondary
											: t.colors.onSurfaceVariant
									}
									filled={Boolean(currentTrack?.favorite)}
								/>
							</Pressable>
						</View>

						{/* Hairline scrubber: tap anywhere on the bar to seek */}
						<View style={{ marginTop: 22 }}>
							<Pressable
								onLayout={(e) => {
									const w = e.nativeEvent.layout.width;
									if (w > 10) setScrubberWidth(w);
								}}
								onPress={(e) => {
									const locX = e.nativeEvent.locationX;
									if (
										Number.isFinite(locX) &&
										scrubberWidth > 10 &&
										durationSec > 0
									) {
										const ratio = Math.max(
											0,
											Math.min(1, locX / scrubberWidth),
										);
										seekToSeconds(durationSec * ratio);
									}
								}}
								style={styles.npScrubberHitbox}
							>
								<View style={styles.npProgressTrack}>
									<View
										style={{
											width: `${progressPct}%`,
											height: "100%",
											backgroundColor: t.colors.secondary,
										}}
									/>
								</View>
								<View
									pointerEvents="none"
									style={[
										styles.npProgressThumb,
										{
											left: `${progressPct}%`,
											backgroundColor: t.colors.secondary,
										},
									]}
								/>
							</Pressable>
							<View style={styles.npTimeRow}>
								<Text
									style={[
										t.type.labelSmall,
										{ color: t.colors.onSurfaceVariant },
									]}
								>
									{formatTime(currentTimeSec)}
								</Text>
								<Text
									style={[
										t.type.labelSmall,
										{ color: t.colors.onSurfaceVariant },
									]}
								>
									-{formatTime(Math.max(0, durationSec - currentTimeSec))}
								</Text>
							</View>
						</View>

						{/* Three controls only */}
						<View style={styles.npTransport}>
							<Pressable
								onPress={() => playNextTrack(-1)}
								style={styles.npSkip}
								hitSlop={8}
							>
								<IconPrev size={28} color={t.colors.onSurfaceVariant} />
							</Pressable>
							<Pressable
								onPress={togglePlayPause}
								style={({ pressed }) => [
									styles.npHeroPlay,
									{
										backgroundColor: t.colors.onSurface,
										transform: [{ scale: pressed ? 0.94 : 1 }],
									},
								]}
							>
								{isPlaying ? (
									<IconPause size={30} color={t.colors.background} />
								) : (
									<IconPlay size={30} color={t.colors.background} />
								)}
							</Pressable>
							<Pressable
								onPress={() => playNextTrack(1)}
								style={styles.npSkip}
								hitSlop={8}
							>
								<IconNext size={28} color={t.colors.onSurfaceVariant} />
							</Pressable>
						</View>

						{/* Audiobook: one quiet line with the current real chapter; list on demand */}
						{activeChapter && (
							<Pressable
								onPress={() => setChaptersOpen(true)}
								style={styles.npChapterPill}
							>
								<Text
									style={[
										t.type.bodyMedium,
										{ color: t.colors.onSurfaceVariant, flexShrink: 1 },
									]}
									numberOfLines={1}
								>
									{activeChapter.idx + 1} / {currentTrack.chapters.length} ·{" "}
									{activeChapter.title}
								</Text>
								<IconChevronUp size={16} color={t.colors.onSurfaceVariant} />
							</Pressable>
						)}
					</View>

					{/* Chapter list sheet (only opened on demand) */}
					<Modal
						visible={chaptersOpen}
						transparent
						animationType="slide"
						onRequestClose={() => setChaptersOpen(false)}
					>
						<Pressable
							style={styles.sheetScrim}
							onPress={() => setChaptersOpen(false)}
						/>
						<View
							style={[
								styles.chapterSheet,
								{ backgroundColor: t.colors.surfaceContainer },
							]}
						>
							<View style={styles.sheetHandle} />
							<ScrollView>
								{(currentTrack?.chapters || []).map((ch, idx) => {
									const isActive = activeChapter?.idx === idx;
									return (
										<Pressable
											key={`${ch.index}-${ch.startSec}`}
											onPress={() => {
												seekToSeconds(ch.startSec);
												setChaptersOpen(false);
											}}
											style={styles.chapterItem}
										>
											<Text
												style={[
													t.type.bodyMedium,
													{
														color: isActive
															? t.colors.secondary
															: t.colors.onSurface,
														fontWeight: isActive ? "600" : "400",
														flex: 1,
														paddingRight: 12,
													},
												]}
												numberOfLines={1}
											>
												{ch.title}
											</Text>
											<Text
												style={[
													t.type.labelSmall,
													{ color: t.colors.onSurfaceVariant },
												]}
											>
												{formatTime(ch.startSec)}
											</Text>
										</Pressable>
									);
								})}
							</ScrollView>
						</View>
					</Modal>
				</SafeAreaView>
			</Modal>
			{/* PIN Modal for Protected Video Folders */}
			<Modal
				visible={Boolean(pinModalFolder)}
				transparent
				animationType="fade"
				onRequestClose={closePinPrompt}
			>
				<View style={styles.pinBackdrop}>
					<Pressable style={StyleSheet.absoluteFill} onPress={closePinPrompt} />
					<View
						style={[
							styles.pinCard,
							{
								backgroundColor: t.colors.surfaceContainer,
								borderColor: t.colors.outlineVariant,
							},
						]}
					>
						<View style={styles.pinBadge}>
							<IconLock size={22} color="#00E676" />
						</View>
						<Text
							style={[
								t.type.titleLarge,
								{ color: t.colors.onSurface, marginTop: 8 },
							]}
						>
							{pinModalFolder || "generali"}
						</Text>
						<Text
							style={[
								t.type.bodyMedium,
								{ color: t.colors.onSurfaceVariant, marginTop: 4 },
							]}
						>
							Enter 4-digit PIN to open folder
						</Text>

						<View style={styles.pinDotsRow}>
							{[0, 1, 2, 3].map((idx) => {
								const filled = idx < pinInput.length;
								return (
									<View
										key={idx}
										style={[
											styles.pinDot,
											{
												borderColor: pinError
													? "#F2B8B5"
													: filled
														? t.colors.secondary
														: t.colors.outline,
												backgroundColor: pinError
													? "#F2B8B5"
													: filled
														? t.colors.secondary
														: "transparent",
											},
										]}
									/>
								);
							})}
						</View>

						<Text style={styles.pinErrorText}>{pinError || " "}</Text>

						<View style={styles.pinKeypad}>
							{[
								"1",
								"2",
								"3",
								"4",
								"5",
								"6",
								"7",
								"8",
								"9",
								"Clear",
								"0",
								"⌫",
							].map((key) => {
								const isAction = key === "Clear" || key === "⌫";
								return (
									<Pressable
										key={key}
										onPress={() => {
											if (pinBusy) return;
											if (key === "Clear") {
												setPinInput("");
												setPinError("");
											} else if (key === "⌫") {
												setPinInput((p) => p.slice(0, -1));
												setPinError("");
											} else {
												handlePinDigit(key);
											}
										}}
										style={[
											styles.pinKey,
											{ backgroundColor: t.colors.surfaceContainerHigh },
										]}
									>
										<Text
											style={[
												isAction ? t.type.labelLarge : t.type.titleLarge,
												{
													color: isAction
														? t.colors.onSurfaceVariant
														: t.colors.onSurface,
												},
											]}
										>
											{key}
										</Text>
									</Pressable>
								);
							})}
						</View>

						<Pressable onPress={closePinPrompt} style={styles.pinCancelBtn}>
							<Text
								style={[
									t.type.labelLarge,
									{ color: t.colors.onSurfaceVariant },
								]}
							>
								Cancel
							</Text>
						</Pressable>
					</View>
				</View>
			</Modal>

			{/* User Annual Listening Stats Modal (Big Google Sans Numbers + Top 3 Artists) */}
			<Modal
				visible={statsModalOpen}
				transparent
				animationType="fade"
				onRequestClose={() => setStatsModalOpen(false)}
			>
				<View style={styles.statsBackdrop}>
					<Pressable
						style={StyleSheet.absoluteFill}
						onPress={() => setStatsModalOpen(false)}
					/>
					<View
						style={[
							styles.statsCard,
							{
								backgroundColor: t.colors.surfaceContainer,
								borderColor: t.colors.outlineVariant,
							},
						]}
					>
						<ScrollView
							showsVerticalScrollIndicator={false}
							contentContainerStyle={{ paddingBottom: 4 }}
						>
							<View style={styles.statsHeader}>
								<View style={styles.statsUserRow}>
									<Image
										source={USER_AVATAR}
										style={styles.statsAvatarLarge}
										contentFit="cover"
									/>
									<View>
										<Text
											style={[
												t.type.titleLarge,
												{ color: t.colors.onSurface, fontWeight: "700" },
											]}
										>
											Listening Stats
										</Text>
									</View>
								</View>
								<Pressable
									onPress={() => setStatsModalOpen(false)}
									hitSlop={10}
									style={styles.statsCloseBtn}
								>
									<Text
										style={{
											color: t.colors.onSurfaceVariant,
											fontSize: 18,
											fontWeight: "600",
										}}
									>
										✕
									</Text>
								</Pressable>
							</View>

							{(() => {
								const curYr =
									yearlyStats?.currentYear || new Date().getFullYear();
								const recentYrs =
									Array.isArray(yearlyStats?.recentYears) &&
									yearlyStats.recentYears.length > 0
										? yearlyStats.recentYears
										: [curYr];
								const olderYrs = Array.isArray(yearlyStats?.olderYears)
									? yearlyStats.olderYears
									: [];
								const hasOlderYrs = olderYrs.length > 0;
								const activeYr = selectedStatsYear || curYr;
								const isOlderSelected = olderYrs.includes(activeYr);
								return (
									<>
										<View style={styles.statsYearPillsRow}>
											{recentYrs.map((yr) => {
												const active = yr === activeYr;
												return (
													<Pressable
														key={yr}
														onPress={() => selectStatsYear(yr)}
														style={[
															styles.statsYearSelectPill,
															{
																backgroundColor: active
																	? "rgba(0, 230, 118, 0.15)"
																	: t.colors.surfaceContainerHigh,
																borderColor: active
																	? "rgba(0, 230, 118, 0.45)"
																	: "transparent",
															},
														]}
													>
														<Text
															style={[
																styles.statsYearSelectText,
																{
																	color: active
																		? t.colors.secondary
																		: t.colors.onSurfaceVariant,
																},
															]}
														>
															{yr}
														</Text>
													</Pressable>
												);
											})}
											{hasOlderYrs && (
												<Pressable
													onPress={() => setMoreYearsOpen((prev) => !prev)}
													style={[
														styles.statsYearSelectPill,
														{
															backgroundColor:
																moreYearsOpen || isOlderSelected
																	? t.colors.primaryContainer
																	: "transparent",
															borderColor:
																moreYearsOpen || isOlderSelected
																	? "#7B1FA2"
																	: t.colors.outlineVariant,
														},
													]}
												>
													<Text
														style={[
															styles.statsYearSelectText,
															{
																color:
																	moreYearsOpen || isOlderSelected
																		? t.colors.onPrimaryContainer
																		: "#D9A8FF",
															},
														]}
													>
														More {moreYearsOpen ? "▴" : "▾"}
													</Text>
												</Pressable>
											)}
										</View>
										{hasOlderYrs && moreYearsOpen && (
											<View
												style={[
													styles.statsOlderTray,
													{
														backgroundColor: t.colors.surfaceContainerLow,
														borderColor: t.colors.outlineVariant,
													},
												]}
											>
												{olderYrs.map((yr) => {
													const active = yr === activeYr;
													return (
														<Pressable
															key={yr}
															onPress={() => selectStatsYear(yr)}
															style={[
																styles.statsYearSelectPill,
																{
																	backgroundColor: active
																		? "rgba(0, 230, 118, 0.15)"
																		: t.colors.surfaceContainerHigh,
																	borderColor: active
																		? "rgba(0, 230, 118, 0.45)"
																		: "transparent",
																},
															]}
														>
															<Text
																style={[
																	styles.statsYearSelectText,
																	{
																		color: active
																			? t.colors.secondary
																			: t.colors.onSurfaceVariant,
																	},
																]}
															>
																{yr}
															</Text>
														</Pressable>
													);
												})}
											</View>
										)}
									</>
								);
							})()}

							<View style={styles.statsGrid}>
								<View
									style={[
										styles.statMetricCard,
										{
											backgroundColor: t.colors.surfaceContainerLow,
											borderColor: t.colors.outlineVariant,
										},
									]}
								>
									<Text
										style={[
											styles.statBigNumber,
											{ color: t.colors.secondary },
										]}
										numberOfLines={1}
										adjustsFontSizeToFit
									>
										{Number(yearlyStats?.musicMinutes || 0).toLocaleString()}
									</Text>
									<Text
										style={[
											t.type.labelLarge,
											{ color: t.colors.onSurface, marginTop: 4 },
										]}
									>
										minutes of musics
									</Text>
									<Text
										style={[
											t.type.labelSmall,
											{ color: t.colors.onSurfaceVariant, marginTop: 2 },
										]}
									>
										{Number(yearlyStats?.musicPlays || 0).toLocaleString()}{" "}
										{yearlyStats?.musicPlays === 1 ? "play" : "plays"}
									</Text>
								</View>

								<View
									style={[
										styles.statMetricCard,
										{
											backgroundColor: t.colors.surfaceContainerLow,
											borderColor: t.colors.outlineVariant,
										},
									]}
								>
									<Text
										style={[styles.statBigNumber, { color: "#D9A8FF" }]}
										numberOfLines={1}
										adjustsFontSizeToFit
									>
										{Number(
											yearlyStats?.audiobookMinutes || 0,
										).toLocaleString()}
									</Text>
									<Text
										style={[
											t.type.labelLarge,
											{ color: t.colors.onSurface, marginTop: 4 },
										]}
									>
										minutes of audiobooks
									</Text>
									<Text
										style={[
											t.type.labelSmall,
											{ color: t.colors.onSurfaceVariant, marginTop: 2 },
										]}
									>
										{Number(yearlyStats?.audiobookPlays || 0).toLocaleString()}{" "}
										{yearlyStats?.audiobookPlays === 1 ? "play" : "plays"}
									</Text>
								</View>
							</View>

							<Text
								style={[
									t.type.labelSmall,
									styles.statsSectionTitle,
									{ color: t.colors.onSurfaceVariant },
								]}
							>
								TOP 3 ARTISTS · {yearlyStats?.year || selectedStatsYear}
							</Text>

							{statsLoading && !yearlyStats?.topArtists?.length ? (
								<ActivityIndicator
									color={t.colors.secondary}
									style={{ marginVertical: 20 }}
								/>
							) : (yearlyStats?.topArtists || []).length === 0 ? (
								<View
									style={[
										styles.statsEmptyBox,
										{ backgroundColor: t.colors.surfaceContainerLow },
									]}
								>
									<Text
										style={[
											t.type.bodyMedium,
											{
												color: t.colors.onSurfaceVariant,
												textAlign: "center",
											},
										]}
									>
										{(yearlyStats?.year || selectedStatsYear) ===
										(yearlyStats?.currentYear || new Date().getFullYear())
											? `Play some musics to see your Top 3 artists for ${yearlyStats?.year || selectedStatsYear}.`
											: `No music listening history recorded for ${yearlyStats?.year || selectedStatsYear}.`}
									</Text>
								</View>
							) : (
								(yearlyStats?.topArtists || []).map((artist) => (
									<View
										key={`${artist.rank}-${artist.name}`}
										style={[
											styles.artistRankRow,
											{ backgroundColor: t.colors.surfaceContainerLow },
										]}
									>
										<Text
											style={[
												styles.artistRankNum,
												{
													color:
														artist.rank === 1
															? t.colors.secondary
															: t.colors.onSurfaceVariant,
												},
											]}
										>
											#{artist.rank}
										</Text>
										<CoverImage
											uri={artist.imageUri}
											size={48}
											borderRadius={24}
											t={t}
										/>
										<View style={{ flex: 1, marginLeft: 12 }}>
											<Text
												style={[
													t.type.titleMedium,
													{ color: t.colors.onSurface },
												]}
												numberOfLines={1}
											>
												{artist.name}
											</Text>
											<Text
												style={[
													t.type.bodyMedium,
													{ color: t.colors.onSurfaceVariant, marginTop: 2 },
												]}
												numberOfLines={1}
											>
												{Number(artist.minutes || 0).toLocaleString()} min •{" "}
												{Number(artist.plays || 0).toLocaleString()}{" "}
												{artist.plays === 1 ? "play" : "plays"}
											</Text>
										</View>
									</View>
								))
							)}

							<Text
								style={[
									t.type.labelSmall,
									styles.statsFooter,
									{
										color: t.colors.onSurfaceVariant,
										borderTopColor: t.colors.outlineVariant,
									},
								]}
							>
								{(yearlyStats?.year || selectedStatsYear) ===
								(yearlyStats?.currentYear || new Date().getFullYear())
									? `Since Jan 1, ${yearlyStats?.year || selectedStatsYear} • Resets Jan 1, ${(yearlyStats?.year || selectedStatsYear) + 1} • Synced`
									: `Jan 1 – Dec 31, ${yearlyStats?.year || selectedStatsYear} • Historical archive • Synced`}
							</Text>
						</ScrollView>
					</View>
				</View>
			</Modal>
		</SafeAreaView>
	);
}

const styles = StyleSheet.create({
	container: {
		flex: 1,
	},
	topBar: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		paddingHorizontal: 20,
		paddingTop: 12,
		paddingBottom: 8,
	},
	brandRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: 12,
	},
	logoCircle: {
		width: 36,
		height: 36,
		borderRadius: 18,
		backgroundColor: "#7B1FA2",
		alignItems: "center",
		justifyContent: "center",
	},
	bgStatusPill: {
		paddingHorizontal: 10,
		paddingVertical: 4,
		borderRadius: 999,
	},
	searchWrap: {
		paddingHorizontal: 16,
		paddingBottom: 10,
	},
	searchBar: {
		height: 46,
		borderRadius: 999,
		paddingHorizontal: 16,
		flexDirection: "row",
		alignItems: "center",
		gap: 10,
	},
	searchInput: {
		flex: 1,
		height: "100%",
		fontFamily: FONT,
	},
	videoStage: {
		marginHorizontal: 16,
		marginBottom: 12,
		borderRadius: 20,
		padding: 10,
	},
	videoViewport: {
		width: "100%",
		height: 190,
		borderRadius: 14,
		backgroundColor: "#000",
	},
	mainScroll: {
		flex: 1,
	},
	feedHeader: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		marginVertical: 10,
	},
	trackRow: {
		flexDirection: "row",
		alignItems: "center",
		padding: 10,
		borderRadius: 16,
		marginBottom: 6,
	},
	formatChip: {
		paddingHorizontal: 10,
		paddingVertical: 4,
		borderRadius: 8,
	},
	tonalBtn: {
		paddingHorizontal: 14,
		paddingVertical: 8,
		borderRadius: 999,
	},
	albumsGrid: {
		flexDirection: "row",
		flexWrap: "wrap",
		justifyContent: "space-between",
		gap: 12,
	},
	albumCard: {
		width: "48%",
		borderRadius: 20,
		padding: 12,
		marginBottom: 4,
	},
	albumCardExpanded: {
		width: "100%",
		padding: 16,
	},
	albumHeaderExpandedRow: {
		flexDirection: "row",
		alignItems: "center",
	},
	albumCoverWrap: {
		width: "100%",
		aspectRatio: 1,
		borderRadius: 14,
		overflow: "hidden",
	},
	albumCoverWrapExpanded: {
		width: 84,
		height: 84,
		borderRadius: 14,
		overflow: "hidden",
	},
	albumCoverImg: {
		width: "100%",
		height: "100%",
	},
	albumChevronCircle: {
		width: 28,
		height: 28,
		borderRadius: 14,
		alignItems: "center",
		justifyContent: "center",
	},
	albumCollapseBody: {
		marginTop: 14,
		paddingTop: 12,
		borderTopWidth: 1,
	},
	albumCollapseActions: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		marginBottom: 10,
	},
	m3Card: {
		borderRadius: 24,
		padding: 20,
	},
	wrapRow: {
		flexDirection: "row",
		flexWrap: "wrap",
		gap: 8,
	},
	eqRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: 8,
	},
	eqStepBtn: {
		width: 32,
		height: 32,
		borderRadius: 10,
		alignItems: "center",
		justifyContent: "center",
	},
	eqTrack: {
		flex: 1,
		height: 8,
		borderRadius: 4,
		overflow: "hidden",
	},
	dirAddRow: {
		flexDirection: "row",
		gap: 8,
		marginVertical: 12,
	},
	dirInput: {
		flex: 1,
		height: 40,
		borderRadius: 12,
		paddingHorizontal: 14,
	},
	dirRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		padding: 12,
		borderRadius: 14,
		marginTop: 6,
	},
	miniPlayer: {
		position: "absolute",
		borderRadius: 24,
		overflow: "hidden",
	},
	miniProgressTrack: {
		position: "absolute",
		left: 20,
		right: 20,
		bottom: 0,
		height: 2,
		borderRadius: 1,
		overflow: "hidden",
		backgroundColor: "rgba(255,255,255,0.08)",
	},
	miniRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		paddingHorizontal: 12,
		paddingVertical: 10,
	},
	miniInfoTouch: {
		flex: 1,
		flexDirection: "row",
		alignItems: "center",
		gap: 12,
		paddingRight: 8,
	},
	miniControls: {
		flexDirection: "row",
		alignItems: "center",
		gap: 4,
	},
	iconTouch: {
		width: 44,
		height: 44,
		borderRadius: 22,
		alignItems: "center",
		justifyContent: "center",
	},
	miniPlayFab: {
		width: 44,
		height: 44,
		borderRadius: 22,
		borderWidth: 1,
		borderColor: "rgba(255, 255, 255, 0.14)",
		borderTopColor: "rgba(255, 255, 255, 0.4)",
		backgroundColor: "rgba(123, 31, 162, 0.72)",
		alignItems: "center",
		justifyContent: "center",
	},
	dockContainer: {
		position: "absolute",
		height: 76,
		borderRadius: 30,
		overflow: "hidden",
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-around",
		paddingHorizontal: 6,
	},
	dockItem: {
		flex: 1,
		minWidth: 0,
		alignItems: "center",
		justifyContent: "center",
		paddingVertical: 6,
	},
	dockPill: {
		width: 54,
		height: 34,
		borderRadius: 17,
		borderWidth: 1,
		borderColor: "transparent",
		overflow: "hidden",
		alignItems: "center",
		justifyContent: "center",
	},
	dockPillActive: {
		borderRadius: 17,
	},
	npContainer: {
		flex: 1,
	},
	npTopBar: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "center",
		paddingHorizontal: 18,
		paddingTop: 8,
	},
	npBody: {
		flex: 1,
		justifyContent: "center",
		paddingHorizontal: 28,
		paddingBottom: 32,
	},
	npCoverWrap: {
		alignItems: "center",
		marginBottom: 28,
		elevation: 18,
	},
	npMetaRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
	},
	npScrubberHitbox: {
		paddingVertical: 12,
		justifyContent: "center",
	},
	npProgressTrack: {
		height: 3,
		borderRadius: 2,
		overflow: "hidden",
		backgroundColor: "rgba(255,255,255,0.14)",
	},
	npProgressThumb: {
		position: "absolute",
		width: 12,
		height: 12,
		borderRadius: 6,
		marginLeft: -6,
		top: 7.5,
	},
	npTimeRow: {
		flexDirection: "row",
		justifyContent: "space-between",
	},
	npTransport: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "center",
		gap: 40,
		marginTop: 22,
	},
	npSkip: {
		width: 52,
		height: 52,
		borderRadius: 26,
		alignItems: "center",
		justifyContent: "center",
	},
	npHeroPlay: {
		width: 72,
		height: 72,
		borderRadius: 36,
		alignItems: "center",
		justifyContent: "center",
	},
	npChapterPill: {
		alignSelf: "center",
		maxWidth: "100%",
		flexDirection: "row",
		alignItems: "center",
		gap: 6,
		marginTop: 28,
		paddingHorizontal: 14,
		paddingVertical: 8,
		borderRadius: 999,
		backgroundColor: "rgba(255,255,255,0.06)",
	},
	sheetScrim: {
		flex: 1,
		backgroundColor: "rgba(0,0,0,0.45)",
	},
	chapterSheet: {
		maxHeight: "60%",
		borderTopLeftRadius: 28,
		borderTopRightRadius: 28,
		paddingHorizontal: 24,
		paddingBottom: 24,
	},
	sheetHandle: {
		alignSelf: "center",
		width: 32,
		height: 4,
		borderRadius: 2,
		marginVertical: 14,
		backgroundColor: "rgba(255,255,255,0.24)",
	},
	downloadBtn: {
		width: 40,
		height: 40,
		alignItems: "center",
		justifyContent: "center",
	},
	loginInput: {
		height: 48,
		borderRadius: 14,
		paddingHorizontal: 16,
		marginBottom: 10,
	},
	chapterItem: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		paddingVertical: 10,
	},
	videoFolderThumb: {
		width: 50,
		height: 50,
		borderRadius: 12,
		backgroundColor: "#4A148C",
		alignItems: "center",
		justifyContent: "center",
	},
	folderCrumbRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: 8,
		flexWrap: "wrap",
		flex: 1,
	},
	pinBackdrop: {
		flex: 1,
		backgroundColor: "rgba(10, 8, 14, 0.72)",
		alignItems: "center",
		justifyContent: "center",
		padding: 20,
	},
	pinCard: {
		width: "100%",
		maxWidth: 340,
		borderRadius: 28,
		borderWidth: 1,
		paddingTop: 26,
		paddingHorizontal: 22,
		paddingBottom: 16,
		alignItems: "center",
	},
	pinBadge: {
		width: 48,
		height: 48,
		borderRadius: 16,
		backgroundColor: "#4A148C",
		alignItems: "center",
		justifyContent: "center",
	},
	pinDotsRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "center",
		gap: 14,
		marginTop: 20,
		marginBottom: 8,
	},
	pinDot: {
		width: 14,
		height: 14,
		borderRadius: 7,
		borderWidth: 2,
	},
	pinErrorText: {
		color: "#F2B8B5",
		fontSize: 12.5,
		minHeight: 18,
		marginBottom: 12,
	},
	pinKeypad: {
		width: "100%",
		flexDirection: "row",
		flexWrap: "wrap",
		justifyContent: "space-between",
		rowGap: 10,
		marginBottom: 10,
	},
	pinKey: {
		width: "31%",
		height: 52,
		borderRadius: 16,
		alignItems: "center",
		justifyContent: "center",
	},
	pinCancelBtn: {
		width: "100%",
		height: 40,
		alignItems: "center",
		justifyContent: "center",
	},
	topBarRight: {
		flexDirection: "row",
		alignItems: "center",
		gap: 10,
	},
	avatarBtn: {
		width: 36,
		height: 36,
		borderRadius: 18,
		borderWidth: 2,
		borderColor: "rgba(0, 230, 118, 0.55)",
		overflow: "hidden",
		backgroundColor: "#2B2436",
	},
	avatarImg: {
		width: "100%",
		height: "100%",
	},
	statsBackdrop: {
		flex: 1,
		backgroundColor: "rgba(10, 8, 14, 0.74)",
		alignItems: "center",
		justifyContent: "center",
		padding: 18,
	},
	statsCard: {
		width: "100%",
		maxWidth: 420,
		maxHeight: "86%",
		borderRadius: 28,
		borderWidth: 1,
		padding: 22,
	},
	statsHeader: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		marginBottom: 14,
	},
	statsYearPillsRow: {
		flexDirection: "row",
		flexWrap: "wrap",
		alignItems: "center",
		gap: 6,
		marginBottom: 14,
	},
	statsOlderTray: {
		flexDirection: "row",
		flexWrap: "wrap",
		alignItems: "center",
		gap: 6,
		padding: 10,
		marginTop: -6,
		marginBottom: 14,
		borderRadius: 16,
		borderWidth: 1,
	},
	statsYearSelectPill: {
		paddingHorizontal: 11,
		paddingVertical: 5,
		borderRadius: 999,
		borderWidth: 1,
	},
	statsYearSelectText: {
		fontFamily: FONT,
		fontSize: 12,
		fontWeight: "600",
		fontVariant: ["tabular-nums"],
	},
	statsUserRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: 12,
	},
	statsAvatarLarge: {
		width: 52,
		height: 52,
		borderRadius: 26,
		borderWidth: 2,
		borderColor: "#00E676",
	},
	statsYearPill: {
		alignSelf: "flex-start",
		paddingHorizontal: 10,
		paddingVertical: 3,
		borderRadius: 999,
		backgroundColor: "rgba(0, 230, 118, 0.15)",
		marginTop: 4,
	},
	statsYearText: {
		fontFamily: FONT,
		fontSize: 11,
		fontWeight: "600",
		color: "#00E676",
	},
	statsCloseBtn: {
		width: 36,
		height: 36,
		borderRadius: 18,
		alignItems: "center",
		justifyContent: "center",
	},
	statsGrid: {
		flexDirection: "row",
		gap: 10,
		marginBottom: 20,
	},
	statMetricCard: {
		flex: 1,
		borderRadius: 20,
		borderWidth: 1,
		paddingVertical: 16,
		paddingHorizontal: 14,
	},
	statBigNumber: {
		fontFamily: FONT,
		fontSize: 42,
		fontWeight: "700",
		lineHeight: 46,
		letterSpacing: -1,
		fontVariant: ["tabular-nums"],
	},
	statsSectionTitle: {
		letterSpacing: 0.8,
		fontWeight: "600",
		marginBottom: 10,
	},
	statsEmptyBox: {
		borderRadius: 16,
		paddingVertical: 18,
		paddingHorizontal: 14,
		marginBottom: 14,
	},
	artistRankRow: {
		flexDirection: "row",
		alignItems: "center",
		padding: 10,
		borderRadius: 18,
		marginBottom: 8,
	},
	artistRankNum: {
		fontFamily: FONT,
		fontSize: 17,
		fontWeight: "700",
		width: 28,
		textAlign: "center",
		fontVariant: ["tabular-nums"],
	},
	statsFooter: {
		textAlign: "center",
		paddingTop: 10,
		marginTop: 6,
		borderTopWidth: 1,
	},
});

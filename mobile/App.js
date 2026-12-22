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
	Animated,
	AppState,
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
	cancelAllDownloads,
	cancelDownload,
	cancelDownloads,
	enqueueDownloads,
	formatBytesShort,
	getDownloadSummary,
	groupDownloadState,
	loadDownloads,
	removeAllDownloads,
	removeDownload,
	retryFailedDownloads,
	subscribeDownloads,
	trackDownloadState,
} from "./lib/downloads";
import { GlassPill, GlassSurface } from "./lib/glass";
import {
	IconAlbums,
	IconAudiobooks,
	IconChevronDown,
	IconChevronUp,
	IconClose,
	IconDownload,
	IconDownloadProgress,
	IconEdit,
	IconFolder,
	IconHeart,
	IconLock,
	IconLyrics,
	IconMusics,
	IconNext,
	IconOptions,
	IconPause,
	IconPlay,
	IconPlaylist,
	IconPlaylistAdd,
	IconPlus,
	IconPrev,
	IconSearch,
	IconTrash,
	IconVideos,
} from "./lib/icons";
import { sortAlbumTracks } from "./lib/metadata";
import {
	DEFAULT_PERMISSION_STATUS,
	getBackgroundPermissionsStatus,
	hasDismissedBackgroundPrompt,
	openAppNotificationSettings,
	openBackgroundAppSettings,
	requestAllBackgroundPermissions,
	requestBatteryOptimizationExemption,
	requestNotificationPermission,
	setBackgroundPromptDismissed,
} from "./lib/permissions";
import { IS_ANDROID, IS_NATIVE } from "./lib/platform";
import {
	absoluteUrl,
	addTracksToPlaylistRemote,
	authHeaders,
	createPlaylistRemote,
	DEFAULT_SERVER_URL,
	deletePlaylistRemote,
	fetchLibrary,
	fetchListeningStats,
	fetchLyrics,
	fetchLyricsDbRemote,
	fetchPlaylists,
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
	removeTrackFromPlaylistRemote,
	saveLyricsRemote,
	saveProgressRemote,
	streamUrl,
	unlockVideoFolder,
	updatePlaylistRemote,
} from "./lib/server";
import {
	clearPendingLyricsSync,
	DEFAULT_SETTINGS,
	loadCachedLyrics,
	loadCachedPlaylists,
	loadLocalLyricsDb,
	loadPendingLyricsSync,
	loadProgressMap,
	loadSettings,
	mergeServerLyricsIntoLocalDb,
	queueLyricsForServerSync,
	saveCachedLyrics,
	saveCachedPlaylists,
	saveLyricsToLocalDb,
	saveSettings,
	saveTrackProgress,
} from "./lib/storage";
import { FONT, useTheme } from "./lib/theme";
import { setPlaybackKeepAlive } from "./modules/musicx-background";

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

// Small download control: tap to download/retry, or tap progress ring to cancel.
function DownloadButton({ state, onPress, color, errorColor = "#F2B8B5" }) {
	if (state.status === "done") return null;
	const inProgress =
		state.status === "downloading" || state.status === "queued";
	return (
		<Pressable onPress={onPress} hitSlop={10} style={styles.downloadBtn}>
			{inProgress ? (
				<IconDownloadProgress
					size={22}
					color={color}
					progress={state.status === "queued" ? 0.04 : state.progress}
				/>
			) : (
				<IconDownload
					size={22}
					color={state.status === "error" ? errorColor : color}
				/>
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

// 2x2 Mosaic Collage or Single Artwork for a Playlist
function PlaylistCover({ tracks = [], size = 56, borderRadius = 14, t }) {
	const uniqueCovers = [];
	const seen = new Set();
	for (const tr of tracks) {
		if (tr?.coverUri && !seen.has(tr.coverUri)) {
			seen.add(tr.coverUri);
			uniqueCovers.push(tr.coverUri);
			if (uniqueCovers.length === 4) break;
		}
	}
	if (uniqueCovers.length === 0) {
		return (
			<View
				style={{
					width: size,
					height: size,
					borderRadius,
					backgroundColor: "#4A148C",
					alignItems: "center",
					justifyContent: "center",
				}}
			>
				<IconPlaylist size={Math.round(size * 0.46)} color="#00E676" />
			</View>
		);
	}
	if (uniqueCovers.length < 4) {
		return (
			<CoverImage
				uri={uniqueCovers[0]}
				size={size}
				borderRadius={borderRadius}
				t={t}
			/>
		);
	}
	const half = Math.floor(size / 2);
	return (
		<View
			style={{
				width: size,
				height: size,
				borderRadius,
				overflow: "hidden",
				flexDirection: "row",
				flexWrap: "wrap",
				backgroundColor: t.colors.surfaceContainerHigh,
			}}
		>
			{uniqueCovers.map((uri) => (
				<View
					key={uri}
					style={{ width: half, height: half, overflow: "hidden" }}
				>
					<CoverImage uri={uri} size={half} borderRadius={0} t={t} />
				</View>
			))}
		</View>
	);
}

// Apple Music-style pulsing three-dot instrumental indicator
function InstrumentalDots() {
	const dot1 = useRef(new Animated.Value(0.3)).current;
	const dot2 = useRef(new Animated.Value(0.3)).current;
	const dot3 = useRef(new Animated.Value(0.3)).current;

	useEffect(() => {
		const pulse = (val, delay) =>
			Animated.loop(
				Animated.sequence([
					Animated.delay(delay),
					Animated.timing(val, {
						toValue: 1,
						duration: 520,
						useNativeDriver: true,
					}),
					Animated.timing(val, {
						toValue: 0.28,
						duration: 520,
						useNativeDriver: true,
					}),
					Animated.delay(Math.max(0, 480 - delay)),
				]),
			);
		const a1 = pulse(dot1, 0);
		const a2 = pulse(dot2, 200);
		const a3 = pulse(dot3, 400);
		a1.start();
		a2.start();
		a3.start();
		return () => {
			a1.stop();
			a2.stop();
			a3.stop();
		};
	}, [dot1, dot2, dot3]);

	return (
		<View style={styles.lyricsDotsRow}>
			{[
				{ id: "d1", anim: dot1 },
				{ id: "d2", anim: dot2 },
				{ id: "d3", anim: dot3 },
			].map(({ id, anim }) => (
				<Animated.View
					key={id}
					style={[
						styles.lyricsDot,
						{
							opacity: anim,
							transform: [
								{
									scale: anim.interpolate({
										inputRange: [0.28, 1],
										outputRange: [0.85, 1.15],
									}),
								},
							],
						},
					]}
				/>
			))}
		</View>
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
	const [bgPermissions, setBgPermissions] = useState(DEFAULT_PERMISSION_STATUS);
	const [bgPermModalOpen, setBgPermModalOpen] = useState(false);
	const [selectMode, setSelectMode] = useState(false);
	const [selectedAlbumKeys, setSelectedAlbumKeys] = useState([]);
	const [selectedTrackIds, setSelectedTrackIds] = useState([]);
	const isOnlineRef = useRef(true);
	const glassTargetRef = useRef(null);
	const loadedTrackIdRef = useRef(null);
	const gaplessAdvancedTrackIdRef = useRef(null);
	const lockScreenStateRef = useRef({ active: false, isBook: false });
	const audioModeReadyRef = useRef(false);
	const playbackKeepAliveTimerRef = useRef(null);
	const streamRetryRef = useRef({ trackId: null, attempts: 0 });
	const currentTrackRef = useRef(null);
	const playQueueRef = useRef([]);
	const tracksRef = useRef([]);
	const settingsRef = useRef(DEFAULT_SETTINGS);
	const downloadIndexRef = useRef({});
	const playNextTrackRef = useRef(null);
	const flushMobileListenStatsRef = useRef(null);
	const selectAndPlayTrackRef = useRef(null);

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

	// Playlists state (offline-first cached + server synced)
	const [playlists, setPlaylists] = useState([]);
	const [musicsSubTab, setMusicsSubTab] = useState("songs"); // "songs" | "playlists"
	const [openPlaylistId, setOpenPlaylistId] = useState(null);
	const [playlistModal, setPlaylistModal] = useState({
		open: false,
		mode: "create", // "create" | "edit" | "addSongs"
		targetId: null,
		name: "",
		selectedIds: [],
		search: "",
		busy: false,
	});
	const [addToPlaylistTrack, setAddToPlaylistTrack] = useState(null);

	// Apple Music-style Lyrics state
	const [lyricsMode, setLyricsMode] = useState(false);
	const [lyricsState, setLyricsState] = useState({
		status: "idle", // "idle" | "loading" | "ready" | "error"
		trackId: null,
		data: null,
	});
	const lyricsCacheRef = useRef({});
	const lyricsScrollRef = useRef(null);
	const lyricsLineOffsetsRef = useRef({});
	const lyricsViewportHeightRef = useRef(360);
	const lyricsUserScrollingRef = useRef(false);
	const lyricsScrollResumeTimerRef = useRef(null);
	const lastScrolledLyricRef = useRef(-1);

	const ensureAudioMode = useCallback(async () => {
		try {
			await setAudioModeAsync({
				playsInSilentMode: true,
				shouldPlayInBackground: true,
				interruptionMode: "doNotMix",
			});
			audioModeReadyRef.current = true;
		} catch {}
	}, []);

	const refreshBgPermissions = useCallback(async () => {
		if (!IS_ANDROID) return DEFAULT_PERMISSION_STATUS;
		const status = await getBackgroundPermissionsStatus();
		setBgPermissions(status);
		return status;
	}, []);

	const handleRequestAllBgPermissions = useCallback(async () => {
		if (!IS_ANDROID) return;
		const status = await requestAllBackgroundPermissions();
		setBgPermissions(status);
		if (status.allGranted) {
			setBgPermModalOpen(false);
		}
	}, []);

	useEffect(() => {
		ensureAudioMode();
		getFallbackArtworkUri().catch(() => {});

		if (!IS_ANDROID) return undefined;

		let active = true;
		(async () => {
			// Prompt POST_NOTIFICATIONS right away on Android 13+ so foreground playback & download notifications work
			const initial = await getBackgroundPermissionsStatus();
			if (!active) return;
			if (!initial.notificationsGranted) {
				await requestNotificationPermission();
			}
			const updated = await getBackgroundPermissionsStatus();
			if (!active) return;
			setBgPermissions(updated);
			if (!updated.allGranted) {
				const dismissed = await hasDismissedBackgroundPrompt();
				if (active && !dismissed) {
					setBgPermModalOpen(true);
				}
			}
		})();

		const appStateSub = AppState.addEventListener("change", (nextState) => {
			if (nextState === "active") {
				ensureAudioMode();
				getBackgroundPermissionsStatus().then((st) => {
					setBgPermissions(st);
					if (st.allGranted) setBgPermModalOpen(false);
				});
			}
		});

		return () => {
			active = false;
			appStateSub?.remove?.();
		};
	}, [ensureAudioMode]);

	// Keep audio session active + generous forward buffer so background streaming never stalls
	const audioPlayer = useAudioPlayer(null, {
		updateInterval: 100,
		keepAudioSessionActive: true,
		preferredForwardBufferDuration: 60,
	});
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

	// Keep refs synchronized for native background listeners (no stale closures when screen is off)
	currentTrackRef.current = currentTrack;
	playQueueRef.current = playQueue;
	tracksRef.current = tracks;
	settingsRef.current = settings;
	downloadIndexRef.current = downloadState.index;

	// Hold native CPU WakeLock + WifiLock while playing (with 12s grace window across track switches)
	useEffect(() => {
		if (!IS_ANDROID) return undefined;
		if (playbackKeepAliveTimerRef.current) {
			clearTimeout(playbackKeepAliveTimerRef.current);
			playbackKeepAliveTimerRef.current = null;
		}
		if (isPlaying) {
			setPlaybackKeepAlive(true);
		} else {
			playbackKeepAliveTimerRef.current = setTimeout(() => {
				setPlaybackKeepAlive(false);
				playbackKeepAliveTimerRef.current = null;
			}, 12000);
		}
		return () => {
			if (playbackKeepAliveTimerRef.current) {
				clearTimeout(playbackKeepAliveTimerRef.current);
				playbackKeepAliveTimerRef.current = null;
			}
		};
	}, [isPlaying]);

	useEffect(() => {
		return () => {
			if (IS_ANDROID) setPlaybackKeepAlive(false);
		};
	}, []);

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

	const refreshPlaylistsFromServer = useCallback(async () => {
		if (!isLoggedIn()) return;
		try {
			const remote = await fetchPlaylists();
			setPlaylists((prev) => {
				// Merge so locally created playlists (e.g., offline) are preserved until synced
				const byId = new Map();
				for (const pl of remote) {
					if (pl?.id) byId.set(pl.id, pl);
				}
				for (const pl of prev) {
					if (pl?.id?.startsWith("local_pl_") && !byId.has(pl.id)) {
						byId.set(pl.id, pl);
					}
				}
				const next = Array.from(byId.values()).sort(
					(a, b) => (b.updatedAt || 0) - (a.updatedAt || 0),
				);
				saveCachedPlaylists(next).catch(() => {});
				return next;
			});
		} catch {}
	}, []);

	const syncLyricsDb = useCallback(async () => {
		if (!isLoggedIn() || !isOnlineRef.current) return;
		try {
			// 1. Push any locally-downloaded lyrics queued while offline/before server update
			const pending = await loadPendingLyricsSync();
			for (const [tid, lyr] of Object.entries(pending)) {
				if (!lyr?.found) {
					await clearPendingLyricsSync(tid);
					continue;
				}
				try {
					await saveLyricsRemote(tid, lyr);
					await clearPendingLyricsSync(tid);
				} catch {}
			}

			// 2. Pull full server lyrics DB and merge into local device DB
			const serverMap = await fetchLyricsDbRemote();
			const mergedLocal = await mergeServerLyricsIntoLocalDb(serverMap);
			Object.assign(lyricsCacheRef.current, mergedLocal);

			// 3. Push any local found lyrics missing from server DB
			for (const [key, val] of Object.entries(mergedLocal)) {
				if (!key || key.startsWith("meta::") || !val?.found) continue;
				if (!serverMap[key]?.found) {
					saveLyricsRemote(key, val).catch(() => {});
				}
			}
		} catch {}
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
			refreshPlaylistsFromServer();
			syncLyricsDb();
		} catch (err) {
			if (err?.status === 401) {
				await logout();
				setLoggedIn(false);
				setActiveTab("options");
				setLoginError("Session expired. Please sign in again.");
			}
			setLibraryStatus("error");
		}
	}, [
		mergeLibrary,
		pickInitialTrack,
		refreshPlaylistsFromServer,
		syncLyricsDb,
	]);

	// Startup: cached library first (instant, works offline), then refresh from the server
	useEffect(() => {
		let mounted = true;
		SplashScreen.hideAsync().catch(() => {});
		const unsubscribeDownloads = subscribeDownloads(setDownloadState);

		(async () => {
			const [
				{ serverUrl },
				savedSettings,
				cached,
				cachedPlaylists,
				cachedLyricsDb,
			] = await Promise.all([
				loadServerConfig(),
				loadSettings(),
				loadCachedLibrary(),
				loadCachedPlaylists(),
				loadLocalLyricsDb(),
			]);
			if (!mounted) return;
			setSettings(savedSettings);
			setServerUrlInput(serverUrl || DEFAULT_SERVER_URL);
			if (Array.isArray(cachedPlaylists) && cachedPlaylists.length > 0) {
				setPlaylists(cachedPlaylists);
			}
			if (cachedLyricsDb && typeof cachedLyricsDb === "object") {
				Object.assign(lyricsCacheRef.current, cachedLyricsDb);
			}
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
			const key = `music::${String(tr.album || tr.title || "")
				.normalize("NFC")
				.trim()
				.toLowerCase()}`;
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
			const currentDownloads = downloadIndexRef.current;
			if (!isOnlineRef.current && !currentDownloads[track.id]) {
				Alert.alert(
					"Not downloaded",
					"You're offline. Download this to play it without a connection.",
				);
				return;
			}

			// Maintain exact album song order in the active playback queue
			if (Array.isArray(customQueue) && customQueue.length > 0) {
				setPlayQueue(customQueue);
				playQueueRef.current = customQueue;
			} else if (playQueueRef.current.length === 0) {
				const matchingAlb = musicAlbumsFeed.find((a) =>
					a.tracks.some((tr) => tr.id === track.id),
				);
				const nextQ = matchingAlb ? matchingAlb.tracks : tracksRef.current;
				setPlayQueue(nextQ);
				playQueueRef.current = nextQ;
			}

			gaplessAdvancedTrackIdRef.current = null;
			streamRetryRef.current = { trackId: track.id, attempts: 0 };

			if (!audioModeReadyRef.current) {
				await ensureAudioMode();
			}

			const isVideo = track.mediaType === "video";
			// Only pause the OTHER player! Pausing audioPlayer between two audio tracks
			// releases Android audio focus and can cause background playback to stop.
			if (isVideo) {
				try {
					audioPlayer.pause();
					audioPlayer.clearLockScreenControls?.();
				} catch {}
				lockScreenStateRef.current = { active: false, isBook: false };
			} else {
				try {
					videoPlayer.pause();
				} catch {}
			}

			setCurrentTrack(track);
			currentTrackRef.current = track;
			loadedTrackIdRef.current = track.id;
			const savedRate = Number(track.progress?.speed) || playbackRate || 1.0;
			setPlaybackRate(savedRate);
			// Restore resume position for M4B audiobooks; start at 0:00 for gapless music flow
			const resumeSec =
				track.mediaType === "audiobook"
					? Number(track.progress?.positionSec) || 0
					: 0;

			// Downloaded copy first; otherwise stream from the server with the auth token
			const download = currentDownloads[track.id];
			const source = download
				? { uri: download.fileUri }
				: { uri: streamUrl(track), headers: authHeaders() };

			// Lock-screen artwork must be a real image (http or file), not an SVG placeholder
			const cover = download?.coverUri || track.coverUri;
			const artworkUrl =
				cover && !cover.startsWith("data:")
					? absoluteUrl(cover)
					: fallbackArtworkUri || (await getFallbackArtworkUri());
			const isBook = track.mediaType === "audiobook";

			if (IS_ANDROID && autoPlay) {
				setPlaybackKeepAlive(true);
			}

			if (isVideo) {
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
					const lockMetadata = {
						title: track.title,
						artist: track.artist,
						albumTitle: isBook ? "Audiobook" : track.album,
						artworkUrl: artworkUrl || undefined,
					};
					audioPlayer.replace(source);
					audioPlayer.setPlaybackRate(savedRate, "high");
					if (resumeSec > 2) await audioPlayer.seekTo(resumeSec);
					// Reuse the active MediaSession across tracks so background playback never drops!
					if (
						lockScreenStateRef.current.active &&
						lockScreenStateRef.current.isBook === isBook &&
						typeof audioPlayer.updateLockScreenMetadata === "function"
					) {
						audioPlayer.updateLockScreenMetadata(lockMetadata);
					} else {
						audioPlayer.setActiveForLockScreen?.(
							true,
							lockMetadata,
							// Audiobooks get ±10s jumps on the lock screen; music stays clean
							{ showSeekBackward: isBook, showSeekForward: isBook },
						);
						lockScreenStateRef.current = { active: true, isBook };
					}
					if (autoPlay) audioPlayer.play();
				} catch {}
			}
		},
		[audioPlayer, videoPlayer, playbackRate, musicAlbumsFeed, ensureAudioMode],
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
			const activeQueue =
				playQueueRef.current.length > 0
					? playQueueRef.current
					: tracksRef.current;
			if (activeQueue.length === 0) return;
			const cur = currentTrackRef.current;
			const idx = activeQueue.findIndex((tr) => tr.id === cur?.id);
			const nextIdx =
				idx === -1 ? 0 : (idx + dir + activeQueue.length) % activeQueue.length;
			selectAndPlayTrack(activeQueue[nextIdx], true, activeQueue);
		},
		[selectAndPlayTrack],
	);

	playNextTrackRef.current = playNextTrack;
	flushMobileListenStatsRef.current = flushMobileListenStats;
	selectAndPlayTrackRef.current = selectAndPlayTrack;

	// Direct native playbackStatusUpdate listener so end-of-track & gapless transitions
	// execute immediately in the background without waiting on React render cycles.
	useEffect(() => {
		if (!audioPlayer?.addListener) return undefined;
		const sub = audioPlayer.addListener("playbackStatusUpdate", (status) => {
			const cur = currentTrackRef.current;
			if (!cur || cur.mediaType === "video") return;

			// Transient streaming error recovery when online (e.g. Wi-Fi -> mobile handoff)
			if (
				status?.error &&
				isOnlineRef.current &&
				!downloadIndexRef.current[cur.id]
			) {
				if (
					streamRetryRef.current.trackId === cur.id &&
					streamRetryRef.current.attempts < 1
				) {
					streamRetryRef.current.attempts += 1;
					const resumePos = Number(status.currentTime || 0);
					setTimeout(() => {
						if (currentTrackRef.current?.id !== cur.id) return;
						try {
							audioPlayer.replace({
								uri: streamUrl(cur),
								headers: authHeaders(),
							});
							if (resumePos > 1) {
								audioPlayer.seekTo(resumePos).catch(() => {});
							}
							audioPlayer.play();
						} catch {}
					}, 1200);
				}
				return;
			}

			const gaplessOn = settingsRef.current?.gaplessPlayback !== false;
			const dur = Number(status?.duration || cur.durationSec || 0);
			const pos = Number(status?.currentTime || 0);

			if (
				gaplessOn &&
				status?.playing &&
				dur > 1 &&
				dur - pos <= 0.15 &&
				gaplessAdvancedTrackIdRef.current !== cur.id
			) {
				gaplessAdvancedTrackIdRef.current = cur.id;
				flushMobileListenStatsRef
					.current?.({
						event: "ended",
						minSec: 0,
					})
					.catch(() => {});
				playNextTrackRef.current?.(1);
				return;
			}

			if (
				status?.didJustFinish &&
				gaplessAdvancedTrackIdRef.current !== cur.id
			) {
				gaplessAdvancedTrackIdRef.current = cur.id;
				flushMobileListenStatsRef
					.current?.({
						event: "ended",
						minSec: 0,
					})
					.catch(() => {});
				playNextTrackRef.current?.(1);
			}
		});
		return () => sub?.remove?.();
	}, [audioPlayer]);

	// Fallback gapless / end-of-track effect (also covers web & video)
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

	// Downloads: multiple albums, individual songs, audiobooks and videos concurrently
	const ensureDownloadPermissions = useCallback(() => {
		if (!IS_ANDROID) return;
		if (!bgPermissions.notificationsGranted) {
			requestNotificationPermission()
				.then(() => refreshBgPermissions())
				.catch(() => {});
		}
	}, [bgPermissions.notificationsGranted, refreshBgPermissions]);

	const startDownload = useCallback(
		(items, { batchKey = null, label = null } = {}) => {
			if (!items?.length) return;
			const state = groupDownloadState(items, downloadState);
			if (state.status === "downloading") {
				const ids = items.map((tr) => tr.id);
				if (items.length === 1) {
					cancelDownload(items[0].id);
				} else {
					Alert.alert(
						"Cancel download?",
						`Stop downloading ${label || "this album"}?`,
						[
							{ text: "Keep downloading", style: "cancel" },
							{
								text: "Cancel",
								style: "destructive",
								onPress: () => cancelDownloads(ids),
							},
						],
					);
				}
				return;
			}
			if (!isOnlineRef.current) {
				Alert.alert("Offline", "Connect to the internet to download.");
				return;
			}
			ensureDownloadPermissions();
			enqueueDownloads(items, batchKey);
		},
		[downloadState, ensureDownloadPermissions],
	);

	const exitSelectMode = useCallback(() => {
		setSelectMode(false);
		setSelectedAlbumKeys([]);
		setSelectedTrackIds([]);
	}, []);

	const toggleSelectAlbum = useCallback((albumKey) => {
		setSelectedAlbumKeys((prev) =>
			prev.includes(albumKey)
				? prev.filter((k) => k !== albumKey)
				: [...prev, albumKey],
		);
	}, []);

	const toggleSelectTrack = useCallback((trackId) => {
		setSelectedTrackIds((prev) =>
			prev.includes(trackId)
				? prev.filter((id) => id !== trackId)
				: [...prev, trackId],
		);
	}, []);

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

	const downloadSummary = useMemo(
		() => getDownloadSummary(downloadState),
		[downloadState],
	);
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

	// ============================================================================
	// PLAYLISTS: HELPERS & CRUD (OFFLINE-FIRST + SERVER SYNC)
	// ============================================================================
	const allMusicTracks = useMemo(() => {
		return tracks.filter(
			(tr) =>
				tr.mediaType === "music" &&
				tr.ext !== ".m4b" &&
				tr.ext !== ".aa" &&
				tr.ext !== ".aax",
		);
	}, [tracks]);

	const tracksById = useMemo(() => {
		const map = new Map();
		for (const tr of tracks) map.set(tr.id, tr);
		return map;
	}, [tracks]);

	const resolvedPlaylists = useMemo(() => {
		const q = searchQuery.trim().toLowerCase();
		return playlists
			.map((pl) => {
				const plTracks = (pl.trackIds || [])
					.map((id) => tracksById.get(id))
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
	}, [playlists, tracksById, searchQuery]);

	const openPlaylist = useMemo(
		() => resolvedPlaylists.find((p) => p.id === openPlaylistId) || null,
		[resolvedPlaylists, openPlaylistId],
	);

	const persistPlaylists = useCallback((nextList) => {
		setPlaylists(nextList);
		saveCachedPlaylists(nextList).catch(() => {});
	}, []);

	const openCreatePlaylistModal = useCallback((initialTrackIds = []) => {
		setPlaylistModal({
			open: true,
			mode: "create",
			targetId: null,
			name: "",
			selectedIds: Array.isArray(initialTrackIds) ? [...initialTrackIds] : [],
			search: "",
			busy: false,
		});
	}, []);

	const openEditPlaylistModal = useCallback((pl, mode = "addSongs") => {
		if (!pl) return;
		setPlaylistModal({
			open: true,
			mode,
			targetId: pl.id,
			name: pl.name || "",
			selectedIds: Array.isArray(pl.trackIds) ? [...pl.trackIds] : [],
			search: "",
			busy: false,
		});
	}, []);

	const closePlaylistModal = useCallback(() => {
		setPlaylistModal((prev) => ({ ...prev, open: false, busy: false }));
	}, []);

	const togglePlaylistModalSong = useCallback((trackId) => {
		setPlaylistModal((prev) => {
			const exists = prev.selectedIds.includes(trackId);
			return {
				...prev,
				selectedIds: exists
					? prev.selectedIds.filter((id) => id !== trackId)
					: [...prev.selectedIds, trackId],
			};
		});
	}, []);

	const submitPlaylistModal = useCallback(async () => {
		const trimmedName = playlistModal.name.trim();
		if (playlistModal.mode !== "addSongs" && !trimmedName) {
			Alert.alert("Playlist name", "Please give your playlist a name.");
			return;
		}
		setPlaylistModal((prev) => ({ ...prev, busy: true }));
		try {
			if (playlistModal.mode === "create") {
				const now = Date.now();
				let created = null;
				if (isOnlineRef.current && isLoggedIn()) {
					try {
						const res = await createPlaylistRemote(
							trimmedName,
							playlistModal.selectedIds,
						);
						if (Array.isArray(res?.playlists)) {
							persistPlaylists(res.playlists);
							created = res.playlist || res.playlists[0];
						}
					} catch {}
				}
				if (!created) {
					created = {
						id: `local_pl_${now}_${Math.random().toString(36).slice(2, 7)}`,
						name: trimmedName,
						trackIds: [...playlistModal.selectedIds],
						createdAt: now,
						updatedAt: now,
					};
					persistPlaylists([created, ...playlists]);
				}
				setMusicsSubTab("playlists");
				if (created?.id) setOpenPlaylistId(created.id);
				closePlaylistModal();
			} else if (playlistModal.targetId) {
				const targetId = playlistModal.targetId;
				const payload =
					playlistModal.mode === "addSongs"
						? { trackIds: playlistModal.selectedIds }
						: { name: trimmedName, trackIds: playlistModal.selectedIds };
				let synced = false;
				if (
					isOnlineRef.current &&
					isLoggedIn() &&
					!targetId.startsWith("local_pl_")
				) {
					try {
						const res = await updatePlaylistRemote(targetId, payload);
						if (Array.isArray(res?.playlists)) {
							persistPlaylists(res.playlists);
							synced = true;
						}
					} catch {}
				}
				if (!synced) {
					const next = playlists.map((p) =>
						p.id === targetId
							? {
									...p,
									...(payload.name ? { name: payload.name } : {}),
									trackIds: [...playlistModal.selectedIds],
									updatedAt: Date.now(),
								}
							: p,
					);
					persistPlaylists(next);
				}
				closePlaylistModal();
			}
		} finally {
			setPlaylistModal((prev) => ({ ...prev, busy: false }));
		}
	}, [playlistModal, playlists, persistPlaylists, closePlaylistModal]);

	const handleRemoveTrackFromPlaylist = useCallback(
		async (playlistId, trackId) => {
			const nextLocal = playlists.map((p) =>
				p.id === playlistId
					? {
							...p,
							trackIds: (p.trackIds || []).filter((id) => id !== trackId),
							updatedAt: Date.now(),
						}
					: p,
			);
			persistPlaylists(nextLocal);
			if (
				isOnlineRef.current &&
				isLoggedIn() &&
				!playlistId.startsWith("local_pl_")
			) {
				try {
					const res = await removeTrackFromPlaylistRemote(playlistId, trackId);
					if (Array.isArray(res?.playlists)) persistPlaylists(res.playlists);
				} catch {}
			}
		},
		[playlists, persistPlaylists],
	);

	const handleToggleTrackInPlaylist = useCallback(
		async (playlist, track) => {
			if (!playlist || !track) return;
			const exists = (playlist.trackIds || []).includes(track.id);
			if (exists) {
				await handleRemoveTrackFromPlaylist(playlist.id, track.id);
				return;
			}
			const nextLocal = playlists.map((p) =>
				p.id === playlist.id
					? {
							...p,
							trackIds: [...(p.trackIds || []), track.id],
							updatedAt: Date.now(),
						}
					: p,
			);
			persistPlaylists(nextLocal);
			if (
				isOnlineRef.current &&
				isLoggedIn() &&
				!playlist.id.startsWith("local_pl_")
			) {
				try {
					const res = await addTracksToPlaylistRemote(playlist.id, [track.id]);
					if (Array.isArray(res?.playlists)) persistPlaylists(res.playlists);
				} catch {}
			}
		},
		[playlists, persistPlaylists, handleRemoveTrackFromPlaylist],
	);

	const confirmDeletePlaylist = useCallback(
		(pl) => {
			if (!pl) return;
			Alert.alert(
				"Delete playlist?",
				`Delete "${pl.name}"? Your songs will stay in your library.`,
				[
					{ text: "Cancel", style: "cancel" },
					{
						text: "Delete",
						style: "destructive",
						onPress: async () => {
							const nextLocal = playlists.filter((p) => p.id !== pl.id);
							persistPlaylists(nextLocal);
							if (openPlaylistId === pl.id) setOpenPlaylistId(null);
							if (
								isOnlineRef.current &&
								isLoggedIn() &&
								!pl.id.startsWith("local_pl_")
							) {
								try {
									const res = await deletePlaylistRemote(pl.id);
									if (Array.isArray(res?.playlists)) {
										persistPlaylists(res.playlists);
									}
								} catch {}
							}
						},
					},
				],
			);
		},
		[playlists, persistPlaylists, openPlaylistId],
	);

	const playlistModalFilteredSongs = useMemo(() => {
		const q = playlistModal.search.trim().toLowerCase();
		if (!q) return allMusicTracks;
		return allMusicTracks.filter(
			(tr) =>
				tr.title.toLowerCase().includes(q) ||
				tr.artist.toLowerCase().includes(q) ||
				tr.album.toLowerCase().includes(q),
		);
	}, [allMusicTracks, playlistModal.search]);

	// ============================================================================
	// APPLE MUSIC-STYLE LYRICS: DOWNLOAD, CACHE & LIVE SYNCED AUTO-SCROLL
	// ============================================================================
	const isCurrentTrackMusic =
		currentTrack &&
		currentTrack.mediaType === "music" &&
		currentTrack.ext !== ".m4b" &&
		currentTrack.ext !== ".aa" &&
		currentTrack.ext !== ".aax";

	const makeClientLyricsMetaKey = useCallback((track) => {
		const norm = (s) =>
			String(s || "")
				.toLowerCase()
				.normalize("NFD")
				.replace(/[\u0300-\u036f]/g, "")
				.replace(/[^a-z0-9]+/g, " ")
				.trim();
		const t = norm(track?.title || "");
		if (!t) return "";
		const a = norm(track?.artist || "");
		return `meta::${a}::${t}`;
	}, []);

	const loadLyricsForTrack = useCallback(
		async (track, { refresh = false } = {}) => {
			if (track?.mediaType !== "music") return;
			const trackId = track.id;
			const metaKey = makeClientLyricsMetaKey(track);

			if (!refresh) {
				const mem =
					lyricsCacheRef.current[trackId] ||
					(metaKey ? lyricsCacheRef.current[metaKey] : null);
				if (mem?.found) {
					lyricsCacheRef.current[trackId] = mem;
					setLyricsState({ status: "ready", trackId, data: mem });
					return;
				}
			}

			if (!refresh) {
				const stored =
					(await loadCachedLyrics(trackId)) ||
					(metaKey ? await loadCachedLyrics(metaKey) : null);
				if (stored?.found) {
					lyricsCacheRef.current[trackId] = stored;
					if (metaKey) lyricsCacheRef.current[metaKey] = stored;
					if (currentTrackRef.current?.id === trackId) {
						setLyricsState({ status: "ready", trackId, data: stored });
					}
					return;
				}
			}

			setLyricsState({ status: "loading", trackId, data: null });
			try {
				const data = await fetchLyrics(track, {
					durationSec: durationSec || track.durationSec || 0,
					refresh,
				});
				if (data) {
					if (data.found) {
						const cleanRecord = {
							found: true,
							synced: Boolean(data.synced),
							instrumental: Boolean(data.instrumental),
							source: data.source || "saved",
							trackName: data.trackName || track.title || "",
							artistName: data.artistName || track.artist || "",
							lines: Array.isArray(data.lines) ? data.lines : [],
							plainLines: Array.isArray(data.plainLines) ? data.plainLines : [],
							cachedAt: data.cachedAt || Date.now(),
						};
						lyricsCacheRef.current[trackId] = cleanRecord;
						if (metaKey) lyricsCacheRef.current[metaKey] = cleanRecord;
						// Always persist permanently in local DB
						saveLyricsToLocalDb(trackId, cleanRecord, metaKey).catch(() => {});
						// Ensure it is also persisted in server DB (if not already saved there)
						if (!data.savedOnServer) {
							if (isOnlineRef.current && isLoggedIn()) {
								saveLyricsRemote(trackId, cleanRecord).catch(() => {
									queueLyricsForServerSync(trackId, cleanRecord).catch(
										() => {},
									);
								});
							} else {
								queueLyricsForServerSync(trackId, cleanRecord).catch(() => {});
							}
						}
					} else if (!lyricsCacheRef.current[trackId]?.found) {
						saveCachedLyrics(trackId, data, metaKey).catch(() => {});
					}
				}
				if (currentTrackRef.current?.id === trackId) {
					setLyricsState({
						status: "ready",
						trackId,
						data: data || {
							found: false,
							synced: false,
							instrumental: false,
							lines: [],
							plainLines: [],
						},
					});
				}
			} catch {
				if (currentTrackRef.current?.id === trackId) {
					setLyricsState({ status: "error", trackId, data: null });
				}
			}
		},
		[durationSec, makeClientLyricsMetaKey],
	);

	// Load lyrics whenever lyrics mode is active or track changes while lyrics mode is open
	useEffect(() => {
		if (!nowPlayingOpen) {
			setLyricsMode(false);
			return;
		}
		if (!isCurrentTrackMusic) {
			setLyricsMode(false);
			return;
		}
		if (lyricsMode && currentTrack) {
			lyricsLineOffsetsRef.current = {};
			lastScrolledLyricRef.current = -1;
			lyricsUserScrollingRef.current = false;
			lyricsScrollRef.current?.scrollTo?.({ y: 0, animated: false });
			loadLyricsForTrack(currentTrack);
		}
	}, [
		nowPlayingOpen,
		lyricsMode,
		currentTrack?.id,
		isCurrentTrackMusic,
		loadLyricsForTrack,
		currentTrack,
	]);

	const activeLyricIndex = useMemo(() => {
		const data = lyricsState.data;
		if (
			!lyricsMode ||
			lyricsState.trackId !== currentTrack?.id ||
			!data?.synced ||
			!Array.isArray(data.lines) ||
			data.lines.length === 0
		) {
			return -1;
		}
		const tSec = currentTimeSec + 0.15;
		let idx = -1;
		for (let i = 0; i < data.lines.length; i++) {
			if (tSec >= data.lines[i].timeSec) {
				idx = i;
			} else {
				break;
			}
		}
		return idx;
	}, [
		lyricsMode,
		lyricsState.data,
		lyricsState.trackId,
		currentTrack?.id,
		currentTimeSec,
	]);

	const syncedLyricItems = useMemo(() => {
		const raw = lyricsState.data?.lines;
		if (!Array.isArray(raw)) return [];
		const tid = lyricsState.trackId || "t";
		return raw.map((line, i) => ({
			...line,
			idx: i,
			key: `${tid}-s-${i}-${line.timeSec}`,
		}));
	}, [lyricsState.data?.lines, lyricsState.trackId]);

	const plainLyricItems = useMemo(() => {
		const raw = lyricsState.data?.plainLines;
		if (!Array.isArray(raw)) return [];
		const tid = lyricsState.trackId || "t";
		return raw.map((text, i) => ({
			text,
			key: `${tid}-p-${i}`,
		}));
	}, [lyricsState.data?.plainLines, lyricsState.trackId]);

	const showPreSongDots = useMemo(() => {
		const data = lyricsState.data;
		if (
			!lyricsMode ||
			!data?.synced ||
			!Array.isArray(data.lines) ||
			data.lines.length === 0
		) {
			return false;
		}
		const firstVocal = data.lines.find((l) => l.text);
		return Boolean(firstVocal && currentTimeSec < firstVocal.timeSec - 0.8);
	}, [lyricsMode, lyricsState.data, currentTimeSec]);

	// Smoothly scroll the active synced lyric line into Apple Music's upper-center focal zone
	useEffect(() => {
		if (!lyricsMode || activeLyricIndex < 0) return;
		if (lastScrolledLyricRef.current === activeLyricIndex) return;
		if (lyricsUserScrollingRef.current) return;
		const pos = lyricsLineOffsetsRef.current[activeLyricIndex];
		if (!pos) return;
		lastScrolledLyricRef.current = activeLyricIndex;
		const viewportH = lyricsViewportHeightRef.current || 360;
		const targetY = Math.max(0, pos.y - viewportH * 0.28);
		lyricsScrollRef.current?.scrollTo?.({ y: targetY, animated: true });
	}, [lyricsMode, activeLyricIndex]);

	const handleLyricsUserScrollBegin = useCallback(() => {
		lyricsUserScrollingRef.current = true;
		if (lyricsScrollResumeTimerRef.current) {
			clearTimeout(lyricsScrollResumeTimerRef.current);
		}
	}, []);

	const handleLyricsUserScrollEnd = useCallback(() => {
		if (lyricsScrollResumeTimerRef.current) {
			clearTimeout(lyricsScrollResumeTimerRef.current);
		}
		lyricsScrollResumeTimerRef.current = setTimeout(() => {
			lyricsUserScrollingRef.current = false;
			lyricsScrollResumeTimerRef.current = null;
		}, 4000);
	}, []);

	const activeTracksForSelect = useMemo(() => {
		if (activeTab === "musics") return musicTracks;
		if (activeTab === "audiobooks") return audiobookTracks;
		if (activeTab === "videos") {
			return openVideoFolder ? openFolderVideoTracks : videoTracks;
		}
		return [];
	}, [
		activeTab,
		musicTracks,
		audiobookTracks,
		openVideoFolder,
		openFolderVideoTracks,
		videoTracks,
	]);

	const selectedDownloadBatch = useMemo(() => {
		if (!selectMode) return { count: 0, trackCount: 0, batches: [] };
		if (activeTab === "albums") {
			const batches = [];
			let trackCount = 0;
			for (const alb of musicAlbumsFeed) {
				if (!selectedAlbumKeys.includes(alb.key)) continue;
				const missing = alb.tracks.filter((tr) => !downloadState.index[tr.id]);
				if (missing.length > 0) {
					batches.push({ key: alb.key, tracks: missing });
					trackCount += missing.length;
				}
			}
			return {
				count: selectedAlbumKeys.length,
				trackCount,
				batches,
			};
		}
		const chosen = activeTracksForSelect.filter(
			(tr) => selectedTrackIds.includes(tr.id) && !downloadState.index[tr.id],
		);
		return {
			count: selectedTrackIds.length,
			trackCount: chosen.length,
			batches: chosen.map((tr) => ({ key: `file::${tr.id}`, tracks: [tr] })),
		};
	}, [
		selectMode,
		activeTab,
		musicAlbumsFeed,
		selectedAlbumKeys,
		activeTracksForSelect,
		selectedTrackIds,
		downloadState.index,
	]);

	const startSelectedDownloads = useCallback(() => {
		if (!isOnlineRef.current) {
			Alert.alert("Offline", "Connect to the internet to download.");
			return;
		}
		if (selectedDownloadBatch.trackCount === 0) {
			exitSelectMode();
			return;
		}
		ensureDownloadPermissions();
		for (const batch of selectedDownloadBatch.batches) {
			enqueueDownloads(batch.tracks, batch.key);
		}
		exitSelectMode();
	}, [selectedDownloadBatch, ensureDownloadPermissions, exitSelectMode]);

	const renderTrackRow = (
		tr,
		index = 0,
		queueContext = searchedTracks,
		showTrackNumber = false,
	) => {
		const isCurrent = currentTrack?.id === tr.id;
		const savedSec = Number(tr.progress?.positionSec || 0);
		const available = isTrackAvailable(tr);
		const dlState = trackDownloadState(tr.id, downloadState);
		const isDownloaded = dlState.status === "done";
		const isDownloading = dlState.status === "downloading";
		const isQueued = dlState.status === "queued";
		const isFailed = dlState.status === "error";
		const pct = Math.round((dlState.progress || 0) * 100);
		const selectableRow = selectMode && activeTab !== "albums";
		const isSelected = selectableRow && selectedTrackIds.includes(tr.id);
		const trkNum = tr.trackNumber > 0 ? tr.trackNumber : index + 1;
		const displayTitle = showTrackNumber ? `${trkNum}. ${tr.title}` : tr.title;
		return (
			<Pressable
				key={tr.id}
				onPress={() => {
					if (selectableRow) {
						toggleSelectTrack(tr.id);
						return;
					}
					selectAndPlayTrack(tr, true, queueContext);
				}}
				onLongPress={
					isDownloaded && !selectableRow
						? () => confirmRemoveDownload([tr], tr.title)
						: undefined
				}
				style={[
					styles.trackRow,
					{
						backgroundColor: isCurrent
							? t.colors.primaryContainer
							: t.colors.surfaceContainerLow,
						borderColor: isSelected ? t.colors.secondary : "transparent",
						borderWidth: 1,
						opacity: available || selectableRow ? 1 : 0.38,
					},
				]}
			>
				{selectableRow && (
					<View
						style={[
							styles.selectCheckbox,
							{
								borderColor: isSelected ? t.colors.secondary : t.colors.outline,
								backgroundColor: isSelected
									? t.colors.secondary
									: "transparent",
							},
						]}
					>
						{isSelected && (
							<Text
								style={{
									color: t.colors.onSecondary,
									fontSize: 12,
									fontWeight: "700",
								}}
							>
								✓
							</Text>
						)}
					</View>
				)}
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
					{IS_NATIVE && (isDownloading || isQueued || isFailed) && (
						<View style={styles.trackDlEvolutionWrap}>
							<Text
								style={[
									t.type.labelSmall,
									styles.tabularText,
									{
										color: isFailed
											? t.colors.error
											: isQueued
												? t.colors.onSurfaceVariant
												: t.colors.secondary,
									},
								]}
								numberOfLines={1}
							>
								{isDownloading
									? dlState.totalBytes > 0
										? `Downloading ${pct}% · ${formatBytesShort(dlState.bytesWritten)} / ${formatBytesShort(dlState.totalBytes)}`
										: `Downloading ${pct}%`
									: isQueued
										? "Queued for download…"
										: "Download failed · Tap icon to retry"}
							</Text>
							{!isFailed && (
								<View
									style={[
										styles.trackDlBarTrack,
										{ backgroundColor: t.colors.surfaceContainerHighest },
									]}
								>
									<View
										style={[
											styles.trackDlBarFill,
											{
												width: `${isQueued ? 8 : Math.max(3, pct)}%`,
												backgroundColor: isQueued
													? t.colors.outline
													: t.colors.secondary,
											},
										]}
									/>
								</View>
							)}
						</View>
					)}
				</View>
				{IS_NATIVE && !selectableRow ? (
					!isDownloaded ? (
						<View style={styles.trackRightActions}>
							<DownloadButton
								state={dlState}
								color={t.colors.secondary}
								errorColor={t.colors.error}
								onPress={() =>
									startDownload([tr], {
										batchKey: `file::${tr.id}`,
										label: tr.title,
									})
								}
							/>
						</View>
					) : null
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

			{/* Live concurrent downloads banner (Android & iOS) */}
			{IS_NATIVE &&
				(downloadSummary.pendingCount > 0 ||
					downloadSummary.errorCount > 0) && (
					<View style={styles.dlBannerWrap}>
						<View
							style={[
								styles.dlBannerCard,
								{
									backgroundColor: t.colors.surfaceContainer,
									borderColor:
										downloadSummary.pendingCount > 0
											? "rgba(0, 230, 118, 0.35)"
											: "rgba(242, 184, 181, 0.35)",
								},
							]}
						>
							<View style={{ flex: 1, paddingRight: 10 }}>
								<Text
									style={[
										t.type.labelLarge,
										styles.tabularText,
										{
											color:
												downloadSummary.pendingCount > 0
													? t.colors.secondary
													: t.colors.error,
										},
									]}
									numberOfLines={1}
								>
									{downloadSummary.pendingCount > 0
										? `Downloading ${downloadSummary.downloadingCount} ${downloadSummary.downloadingCount === 1 ? "file" : "files"}${downloadSummary.queuedCount > 0 ? ` · ${downloadSummary.queuedCount} queued` : ""} · ${Math.round(downloadSummary.overallProgress * 100)}%`
										: `${downloadSummary.errorCount} ${downloadSummary.errorCount === 1 ? "download" : "downloads"} failed`}
								</Text>
								{downloadSummary.pendingCount > 0 && (
									<View
										style={[
											styles.trackDlBarTrack,
											{
												backgroundColor: t.colors.surfaceContainerHighest,
												marginTop: 6,
											},
										]}
									>
										<View
											style={[
												styles.trackDlBarFill,
												{
													width: `${Math.max(4, Math.round(downloadSummary.overallProgress * 100))}%`,
													backgroundColor: t.colors.secondary,
												},
											]}
										/>
									</View>
								)}
							</View>
							<View style={styles.dlBannerActions}>
								{downloadSummary.errorCount > 0 && (
									<Pressable
										onPress={() => {
											ensureDownloadPermissions();
											retryFailedDownloads();
										}}
										style={[
											styles.dlBannerBtn,
											{ backgroundColor: t.colors.secondary },
										]}
									>
										<Text
											style={[
												t.type.labelSmall,
												{ color: t.colors.onSecondary, fontWeight: "600" },
											]}
										>
											Retry
										</Text>
									</Pressable>
								)}
								<Pressable
									onPress={() => cancelAllDownloads()}
									style={[
										styles.dlBannerBtn,
										{ backgroundColor: t.colors.surfaceContainerHigh },
									]}
								>
									<Text
										style={[
											t.type.labelSmall,
											{ color: t.colors.onSurfaceVariant },
										]}
									>
										{downloadSummary.pendingCount > 0 ? "Cancel all" : "Clear"}
									</Text>
								</Pressable>
							</View>
						</View>
					</View>
				)}

			{/* Multi-select batch download action bar */}
			{IS_NATIVE && selectMode && activeTab !== "options" && (
				<View style={styles.dlBannerWrap}>
					<View
						style={[
							styles.dlBannerCard,
							{
								backgroundColor: t.colors.primaryContainer,
								borderColor: "#7B1FA2",
							},
						]}
					>
						<Text
							style={[
								t.type.labelLarge,
								{ color: t.colors.onPrimaryContainer, flex: 1 },
							]}
							numberOfLines={1}
						>
							{activeTab === "albums"
								? `${selectedDownloadBatch.count} ${selectedDownloadBatch.count === 1 ? "album" : "albums"} (${selectedDownloadBatch.trackCount} new songs)`
								: `${selectedDownloadBatch.count} ${selectedDownloadBatch.count === 1 ? "file" : "files"} selected`}
						</Text>
						<View style={styles.dlBannerActions}>
							<Pressable
								onPress={() => {
									if (activeTab === "albums") {
										const allPending = musicAlbumsFeed
											.filter(
												(alb) =>
													groupDownloadState(alb.tracks, downloadState)
														.status !== "done",
											)
											.map((alb) => alb.key);
										setSelectedAlbumKeys(
											selectedAlbumKeys.length === allPending.length
												? []
												: allPending,
										);
									} else {
										const allPending = activeTracksForSelect
											.filter((tr) => !downloadState.index[tr.id])
											.map((tr) => tr.id);
										setSelectedTrackIds(
											selectedTrackIds.length === allPending.length
												? []
												: allPending,
										);
									}
								}}
								style={[
									styles.dlBannerBtn,
									{ backgroundColor: t.colors.surfaceContainerHigh },
								]}
							>
								<Text
									style={[t.type.labelSmall, { color: t.colors.onSurface }]}
								>
									All
								</Text>
							</Pressable>
							<Pressable
								onPress={startSelectedDownloads}
								disabled={selectedDownloadBatch.trackCount === 0}
								style={[
									styles.dlBannerBtn,
									{
										backgroundColor: t.colors.secondary,
										opacity: selectedDownloadBatch.trackCount === 0 ? 0.45 : 1,
									},
								]}
							>
								<Text
									style={[
										t.type.labelSmall,
										{ color: t.colors.onSecondary, fontWeight: "600" },
									]}
								>
									Download
								</Text>
							</Pressable>
							<Pressable
								onPress={exitSelectMode}
								style={[
									styles.dlBannerBtn,
									{ backgroundColor: t.colors.surfaceContainerHigh },
								]}
							>
								<Text
									style={[
										t.type.labelSmall,
										{ color: t.colors.onSurfaceVariant },
									]}
								>
									Done
								</Text>
							</Pressable>
						</View>
					</View>
				</View>
			)}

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

					{/* 1. DOCK TAB: MUSICS (All Songs + Custom Playlists) */}
					{activeTab === "musics" && (
						<View>
							{/* M3 Segmented Sub-Tab Switcher: All Songs | Playlists */}
							<View style={styles.subTabRow}>
								<Pressable
									onPress={() => {
										setMusicsSubTab("songs");
										setOpenPlaylistId(null);
									}}
									style={[
										styles.subTabPill,
										{
											backgroundColor:
												musicsSubTab === "songs"
													? t.colors.primaryContainer
													: t.colors.surfaceContainerLow,
											borderColor:
												musicsSubTab === "songs"
													? "rgba(0, 230, 118, 0.35)"
													: t.colors.outlineVariant,
										},
									]}
								>
									<Text
										style={[
											t.type.labelLarge,
											{
												color:
													musicsSubTab === "songs"
														? t.colors.secondary
														: t.colors.onSurfaceVariant,
												fontWeight: musicsSubTab === "songs" ? "600" : "500",
											},
										]}
									>
										Songs ({musicTracks.length})
									</Text>
								</Pressable>

								<Pressable
									onPress={() => {
										if (selectMode) exitSelectMode();
										setMusicsSubTab("playlists");
									}}
									style={[
										styles.subTabPill,
										{
											backgroundColor:
												musicsSubTab === "playlists"
													? t.colors.primaryContainer
													: t.colors.surfaceContainerLow,
											borderColor:
												musicsSubTab === "playlists"
													? "rgba(0, 230, 118, 0.35)"
													: t.colors.outlineVariant,
										},
									]}
								>
									<IconPlaylist
										size={16}
										color={
											musicsSubTab === "playlists"
												? t.colors.secondary
												: t.colors.onSurfaceVariant
										}
									/>
									<Text
										style={[
											t.type.labelLarge,
											{
												color:
													musicsSubTab === "playlists"
														? t.colors.secondary
														: t.colors.onSurfaceVariant,
												fontWeight:
													musicsSubTab === "playlists" ? "600" : "500",
											},
										]}
									>
										Playlists ({playlists.length})
									</Text>
								</Pressable>
							</View>

							{musicsSubTab === "songs" ? (
								<>
									<View style={styles.feedHeader}>
										<Text
											style={[
												t.type.bodyMedium,
												{ color: t.colors.onSurfaceVariant, flex: 1 },
											]}
										>
											{musicTracks.length} musics • Gapless 0ms
										</Text>
										<View style={styles.feedHeaderActions}>
											{IS_NATIVE && musicTracks.length > 0 && (
												<Pressable
													onPress={() => {
														if (selectMode) exitSelectMode();
														else setSelectMode(true);
													}}
													style={[
														styles.tonalBtn,
														{
															backgroundColor: selectMode
																? t.colors.secondary
																: t.colors.surfaceContainerHigh,
														},
													]}
												>
													<Text
														style={[
															t.type.labelLarge,
															{
																color: selectMode
																	? t.colors.onSecondary
																	: t.colors.onSurface,
															},
														]}
													>
														{selectMode ? "Cancel" : "Select"}
													</Text>
												</Pressable>
											)}
											<Pressable
												onPress={() => {
													if (musicTracks.length > 0) {
														selectAndPlayTrack(
															musicTracks[0],
															true,
															musicTracks,
														);
													}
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
													Play All
												</Text>
											</Pressable>
										</View>
									</View>
									{musicTracks.map((tr, i) =>
										renderTrackRow(tr, i, musicTracks, false),
									)}
								</>
							) : openPlaylist ? (
								<View>
									{/* Opened Playlist Detail View */}
									<View style={styles.feedHeader}>
										<Pressable
											onPress={() => setOpenPlaylistId(null)}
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
												← Playlists
											</Text>
										</Pressable>
										<View style={styles.feedHeaderActions}>
											<Pressable
												onPress={() =>
													openEditPlaylistModal(openPlaylist, "edit")
												}
												style={[
													styles.playlistIconActionBtn,
													{ backgroundColor: t.colors.surfaceContainerHigh },
												]}
												accessibilityLabel="Rename playlist"
											>
												<IconEdit size={18} color={t.colors.onSurface} />
											</Pressable>
											<Pressable
												onPress={() => confirmDeletePlaylist(openPlaylist)}
												style={[
													styles.playlistIconActionBtn,
													{ backgroundColor: t.colors.surfaceContainerHigh },
												]}
												accessibilityLabel="Delete playlist"
											>
												<IconTrash size={18} color={t.colors.error} />
											</Pressable>
										</View>
									</View>

									<View
										style={[
											styles.playlistHeroCard,
											{ backgroundColor: t.colors.surfaceContainerLow },
										]}
									>
										<PlaylistCover
											tracks={openPlaylist.tracks}
											size={82}
											borderRadius={18}
											t={t}
										/>
										<View style={{ flex: 1, marginLeft: 16 }}>
											<Text
												style={[
													t.type.titleLarge,
													{ color: t.colors.onSurface },
												]}
												numberOfLines={2}
											>
												{openPlaylist.name}
											</Text>
											<Text
												style={[
													t.type.bodyMedium,
													{ color: t.colors.onSurfaceVariant, marginTop: 4 },
												]}
											>
												{openPlaylist.tracks.length}{" "}
												{openPlaylist.tracks.length === 1 ? "song" : "songs"}
											</Text>
											<View style={styles.playlistHeroActions}>
												<Pressable
													onPress={() => {
														if (openPlaylist.tracks.length > 0) {
															selectAndPlayTrack(
																openPlaylist.tracks[0],
																true,
																openPlaylist.tracks,
															);
														}
													}}
													disabled={openPlaylist.tracks.length === 0}
													style={[
														styles.tonalBtn,
														{
															backgroundColor:
																openPlaylist.tracks.length > 0
																	? t.colors.secondary
																	: t.colors.surfaceContainerHighest,
															opacity: openPlaylist.tracks.length > 0 ? 1 : 0.5,
														},
													]}
												>
													<Text
														style={[
															t.type.labelLarge,
															{
																color:
																	openPlaylist.tracks.length > 0
																		? t.colors.onSecondary
																		: t.colors.onSurfaceVariant,
																fontWeight: "600",
															},
														]}
													>
														Play
													</Text>
												</Pressable>
												<Pressable
													onPress={() =>
														openEditPlaylistModal(openPlaylist, "addSongs")
													}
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
														+ Add Songs
													</Text>
												</Pressable>
											</View>
										</View>
									</View>

									{openPlaylist.tracks.length === 0 ? (
										<View
											style={[
												styles.m3Card,
												{
													backgroundColor: t.colors.surfaceContainerLow,
													alignItems: "center",
													paddingVertical: 28,
												},
											]}
										>
											<Text
												style={[
													t.type.titleMedium,
													{ color: t.colors.onSurface },
												]}
											>
												No songs in this playlist yet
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
												Tap "+ Add Songs" to build your mix.
											</Text>
										</View>
									) : (
										openPlaylist.tracks.map((tr, idx) => {
											const isCurrent = currentTrack?.id === tr.id;
											return (
												<Pressable
													key={`${openPlaylist.id}-${tr.id}`}
													onPress={() =>
														selectAndPlayTrack(tr, true, openPlaylist.tracks)
													}
													style={[
														styles.trackRow,
														{
															backgroundColor: isCurrent
																? t.colors.primaryContainer
																: t.colors.surfaceContainerLow,
														},
													]}
												>
													<CoverImage
														uri={tr.coverUri}
														size={48}
														borderRadius={12}
														t={t}
													/>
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
															{idx + 1}. {tr.title}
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
															{tr.artist} • {tr.album}
														</Text>
													</View>
													<Pressable
														onPress={(e) => {
															e.stopPropagation?.();
															handleRemoveTrackFromPlaylist(
																openPlaylist.id,
																tr.id,
															);
														}}
														hitSlop={10}
														style={styles.playlistRemoveBtn}
														accessibilityLabel="Remove from playlist"
													>
														<IconClose
															size={17}
															color={t.colors.onSurfaceVariant}
														/>
													</Pressable>
												</Pressable>
											);
										})
									)}
								</View>
							) : (
								<View>
									{/* Playlists Overview */}
									<View style={styles.feedHeader}>
										<Text
											style={[
												t.type.bodyMedium,
												{ color: t.colors.onSurfaceVariant, flex: 1 },
											]}
										>
											{resolvedPlaylists.length}{" "}
											{resolvedPlaylists.length === 1
												? "playlist"
												: "playlists"}
										</Text>
										<Pressable
											onPress={() => openCreatePlaylistModal([])}
											style={[
												styles.tonalBtn,
												styles.newPlaylistCta,
												{ backgroundColor: t.colors.secondary },
											]}
										>
											<IconPlus size={16} color={t.colors.onSecondary} />
											<Text
												style={[
													t.type.labelLarge,
													{
														color: t.colors.onSecondary,
														fontWeight: "600",
													},
												]}
											>
												New Playlist
											</Text>
										</Pressable>
									</View>

									{resolvedPlaylists.length === 0 ? (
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
											<View style={styles.playlistEmptyIcon}>
												<IconPlaylist size={28} color="#00E676" />
											</View>
											<Text
												style={[
													t.type.titleLarge,
													{ color: t.colors.onSurface, marginTop: 14 },
												]}
											>
												Create your first playlist
											</Text>
											<Text
												style={[
													t.type.bodyMedium,
													{
														color: t.colors.onSurfaceVariant,
														marginTop: 6,
														textAlign: "center",
														maxWidth: 280,
													},
												]}
											>
												Give it a name and pick your favorite songs to play
												anytime.
											</Text>
											<Pressable
												onPress={() => openCreatePlaylistModal([])}
												style={[
													styles.tonalBtn,
													{
														backgroundColor: t.colors.secondary,
														marginTop: 18,
													},
												]}
											>
												<Text
													style={[
														t.type.labelLarge,
														{
															color: t.colors.onSecondary,
															fontWeight: "600",
														},
													]}
												>
													+ Create Playlist
												</Text>
											</Pressable>
										</View>
									) : (
										resolvedPlaylists.map((pl) => (
											<Pressable
												key={pl.id}
												onPress={() => setOpenPlaylistId(pl.id)}
												style={[
													styles.trackRow,
													{ backgroundColor: t.colors.surfaceContainerLow },
												]}
											>
												<PlaylistCover
													tracks={pl.tracks}
													size={54}
													borderRadius={14}
													t={t}
												/>
												<View style={{ flex: 1, paddingHorizontal: 14 }}>
													<Text
														style={[
															t.type.titleMedium,
															{ color: t.colors.onSurface, fontWeight: "600" },
														]}
														numberOfLines={1}
													>
														{pl.name}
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
														{pl.tracks.length}{" "}
														{pl.tracks.length === 1 ? "song" : "songs"}
													</Text>
												</View>
												{pl.tracks.length > 0 && (
													<Pressable
														onPress={(e) => {
															e.stopPropagation?.();
															selectAndPlayTrack(pl.tracks[0], true, pl.tracks);
														}}
														hitSlop={8}
														style={[
															styles.playlistQuickPlayBtn,
															{
																backgroundColor: t.colors.surfaceContainerHigh,
															},
														]}
														accessibilityLabel={`Play ${pl.name}`}
													>
														<IconPlay size={18} color={t.colors.secondary} />
													</Pressable>
												)}
											</Pressable>
										))
									)}
								</View>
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
										{ color: t.colors.onSurfaceVariant, flex: 1 },
									]}
								>
									{musicAlbumsFeed.length} albums
									{selectMode
										? " • Tap albums to select"
										: " • Tap to open songs"}
								</Text>
								{IS_NATIVE && musicAlbumsFeed.length > 0 && (
									<Pressable
										onPress={() => {
											if (selectMode) exitSelectMode();
											else setSelectMode(true);
										}}
										style={[
											styles.tonalBtn,
											{
												backgroundColor: selectMode
													? t.colors.secondary
													: t.colors.surfaceContainerHigh,
											},
										]}
									>
										<Text
											style={[
												t.type.labelLarge,
												{
													color: selectMode
														? t.colors.onSecondary
														: t.colors.onSurface,
												},
											]}
										>
											{selectMode ? "Cancel" : "Select multiple"}
										</Text>
									</Pressable>
								)}
							</View>

							<View style={styles.albumsGrid}>
								{musicAlbumsFeed.map((alb) => {
									const isExpanded =
										!selectMode && expandedAlbumKeys.includes(alb.key);
									const isSelected =
										selectMode && selectedAlbumKeys.includes(alb.key);
									const albDl = groupDownloadState(alb.tracks, downloadState);
									const albumAvailable = alb.tracks.some(isTrackAvailable);
									const albPct = Math.round((albDl.progress || 0) * 100);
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
													borderColor: isSelected
														? t.colors.secondary
														: isExpanded
															? "#7B1FA2"
															: "transparent",
													borderWidth: isSelected ? 2 : 1,
												},
											]}
										>
											<Pressable
												onPress={() => {
													if (selectMode) {
														toggleSelectAlbum(alb.key);
														return;
													}
													toggleAlbumExpand(alb.key);
												}}
												onLongPress={
													!selectMode &&
													(albDl.status === "done" ||
														albDl.status === "partial")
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
													{ opacity: albumAvailable || selectMode ? 1 : 0.38 },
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
													{selectMode && (
														<View
															style={[
																styles.albumSelectBadge,
																{
																	borderColor: isSelected
																		? t.colors.secondary
																		: "#FFFFFF",
																	backgroundColor: isSelected
																		? t.colors.secondary
																		: "rgba(18,15,23,0.7)",
																},
															]}
														>
															{isSelected && (
																<Text
																	style={{
																		color: t.colors.onSecondary,
																		fontSize: 13,
																		fontWeight: "700",
																	}}
																>
																	✓
																</Text>
															)}
														</View>
													)}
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
													{IS_NATIVE &&
														!selectMode &&
														albDl.status !== "done" && (
															<DownloadButton
																state={albDl}
																color={t.colors.secondary}
																errorColor={t.colors.error}
																onPress={() =>
																	startDownload(alb.tracks, {
																		batchKey: alb.key,
																		label: alb.title,
																	})
																}
															/>
														)}
													{!selectMode && (
														<View
															style={[
																styles.albumChevronCircle,
																{
																	backgroundColor:
																		t.colors.surfaceContainerHigh,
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
													)}
												</View>
											</Pressable>

											{IS_NATIVE &&
												(albDl.status === "downloading" ||
													albDl.status === "partial" ||
													albDl.status === "error") && (
													<View style={styles.albumDlEvolutionWrap}>
														<Text
															style={[
																t.type.labelSmall,
																styles.tabularText,
																{
																	color:
																		albDl.status === "error"
																			? t.colors.error
																			: t.colors.secondary,
																},
															]}
															numberOfLines={1}
														>
															{albDl.status === "downloading"
																? `Downloading ${albDl.doneCount}/${albDl.totalCount} · ${albPct}%`
																: albDl.status === "partial"
																	? `${albDl.doneCount}/${albDl.totalCount} offline`
																	: "Some songs failed · Tap to retry"}
														</Text>
														{albDl.status !== "error" && (
															<View
																style={[
																	styles.trackDlBarTrack,
																	{
																		backgroundColor:
																			t.colors.surfaceContainerHighest,
																	},
																]}
															>
																<View
																	style={[
																		styles.trackDlBarFill,
																		{
																			width: `${Math.max(4, albPct)}%`,
																			backgroundColor: t.colors.secondary,
																		},
																	]}
																/>
															</View>
														)}
													</View>
												)}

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
										{ color: t.colors.onSurfaceVariant, flex: 1 },
									]}
								>
									{audiobookTracks.length} audiobooks
								</Text>
								{IS_NATIVE && audiobookTracks.length > 0 && (
									<Pressable
										onPress={() => {
											if (selectMode) exitSelectMode();
											else setSelectMode(true);
										}}
										style={[
											styles.tonalBtn,
											{
												backgroundColor: selectMode
													? t.colors.secondary
													: t.colors.surfaceContainerHigh,
											},
										]}
									>
										<Text
											style={[
												t.type.labelLarge,
												{
													color: selectMode
														? t.colors.onSecondary
														: t.colors.onSurface,
												},
											]}
										>
											{selectMode ? "Cancel" : "Select multiple"}
										</Text>
									</Pressable>
								)}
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
												{ color: t.colors.onSurfaceVariant, flex: 1 },
											]}
										>
											{videoTracks.length} videos
										</Text>
										{IS_NATIVE && videoTracks.length > 0 && (
											<Pressable
												onPress={() => {
													if (selectMode) exitSelectMode();
													else setSelectMode(true);
												}}
												style={[
													styles.tonalBtn,
													{
														backgroundColor: selectMode
															? t.colors.secondary
															: t.colors.surfaceContainerHigh,
													},
												]}
											>
												<Text
													style={[
														t.type.labelLarge,
														{
															color: selectMode
																? t.colors.onSecondary
																: t.colors.onSurface,
														},
													]}
												>
													{selectMode ? "Cancel" : "Select multiple"}
												</Text>
											</Pressable>
										)}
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

							{/* Background Playback & Downloads Permissions (Android) */}
							{IS_ANDROID && (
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
											gap: 8,
										}}
									>
										<Text
											style={[t.type.titleLarge, { color: t.colors.onSurface }]}
										>
											Background Playback &amp; Downloads
										</Text>
										<View
											style={[
												styles.permBadge,
												{
													backgroundColor: bgPermissions.allGranted
														? "rgba(0, 230, 118, 0.16)"
														: "rgba(242, 184, 181, 0.16)",
												},
											]}
										>
											<Text
												style={[
													t.type.labelSmall,
													{
														color: bgPermissions.allGranted
															? t.colors.secondary
															: t.colors.error,
														fontWeight: "600",
													},
												]}
											>
												{bgPermissions.allGranted ? "Ready" : "Action needed"}
											</Text>
										</View>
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
										Allow notifications and unrestricted battery so songs keep
										playing and albums keep downloading when the screen is off
										or MusicX is in the background.
									</Text>

									<View style={{ gap: 8, marginBottom: 14 }}>
										<Pressable
											onPress={async () => {
												const ok = await requestNotificationPermission();
												if (!ok) await openAppNotificationSettings();
												await refreshBgPermissions();
											}}
											style={[
												styles.permRow,
												{ backgroundColor: t.colors.surfaceContainer },
											]}
										>
											<View style={{ flex: 1, paddingRight: 10 }}>
												<Text
													style={[
														t.type.titleMedium,
														{ color: t.colors.onSurface },
													]}
												>
													Notifications
												</Text>
												<Text
													style={[
														t.type.bodyMedium,
														{ color: t.colors.onSurfaceVariant },
													]}
												>
													Keeps media controls &amp; background download service
													active
												</Text>
											</View>
											<Text
												style={[
													t.type.labelLarge,
													{
														color: bgPermissions.notificationsGranted
															? t.colors.secondary
															: t.colors.error,
													},
												]}
											>
												{bgPermissions.notificationsGranted
													? "Granted"
													: "Allow"}
											</Text>
										</Pressable>

										<Pressable
											onPress={async () => {
												await requestBatteryOptimizationExemption();
												await refreshBgPermissions();
											}}
											style={[
												styles.permRow,
												{ backgroundColor: t.colors.surfaceContainer },
											]}
										>
											<View style={{ flex: 1, paddingRight: 10 }}>
												<Text
													style={[
														t.type.titleMedium,
														{ color: t.colors.onSurface },
													]}
												>
													Unrestricted Battery
												</Text>
												<Text
													style={[
														t.type.bodyMedium,
														{ color: t.colors.onSurfaceVariant },
													]}
												>
													Prevents Android from stopping audio or downloads in
													background
												</Text>
											</View>
											<Text
												style={[
													t.type.labelLarge,
													{
														color: bgPermissions.batteryOptimizationIgnored
															? t.colors.secondary
															: t.colors.error,
													},
												]}
											>
												{bgPermissions.batteryOptimizationIgnored
													? "Unrestricted"
													: "Allow"}
											</Text>
										</Pressable>

										{bgPermissions.backgroundRestricted && (
											<Pressable
												onPress={openBackgroundAppSettings}
												style={[
													styles.permRow,
													{ backgroundColor: t.colors.surfaceContainer },
												]}
											>
												<View style={{ flex: 1, paddingRight: 10 }}>
													<Text
														style={[
															t.type.titleMedium,
															{ color: t.colors.onSurface },
														]}
													>
														Background Activity Restricted
													</Text>
													<Text
														style={[
															t.type.bodyMedium,
															{ color: t.colors.onSurfaceVariant },
														]}
													>
														Android is restricting MusicX in the background. Tap
														to open App Settings.
													</Text>
												</View>
												<Text
													style={[t.type.labelLarge, { color: t.colors.error }]}
												>
													Fix
												</Text>
											</Pressable>
										)}
									</View>

									<View style={styles.wrapRow}>
										{!bgPermissions.allGranted && (
											<Pressable
												onPress={handleRequestAllBgPermissions}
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
													Allow All Background Permissions
												</Text>
											</Pressable>
										)}
										<Pressable
											onPress={openBackgroundAppSettings}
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
												App Settings
											</Text>
										</Pressable>
									</View>
								</View>
							)}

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
											? "Nothing downloaded yet. Use the download button on any album, song, audiobook or video, or use Select to download multiple at once."
											: `${downloadedCount} ${downloadedCount === 1 ? "item" : "items"} · ${downloadedSizeMb} MB on this device. Long-press an album, song, audiobook or video to remove it.`}
										{downloadSummary.pendingCount > 0
											? `\nActive: ${downloadSummary.downloadingCount} downloading, ${downloadSummary.queuedCount} queued.`
											: ""}
									</Text>
									<View style={styles.wrapRow}>
										{downloadSummary.errorCount > 0 && (
											<Pressable
												onPress={() => {
													ensureDownloadPermissions();
													retryFailedDownloads();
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
													Retry failed ({downloadSummary.errorCount})
												</Text>
											</Pressable>
										)}
										{downloadSummary.pendingCount > 0 && (
											<Pressable
												onPress={() => cancelAllDownloads()}
												style={[
													styles.tonalBtn,
													{ backgroundColor: t.colors.surfaceContainerHigh },
												]}
											>
												<Text
													style={[t.type.labelLarge, { color: t.colors.error }]}
												>
													Cancel active downloads
												</Text>
											</Pressable>
										)}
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
								if (selectMode) exitSelectMode();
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

			{/* Ultra-Minimalist M3 Full Now Playing Modal (with Apple Music-style Live Lyrics) */}
			<Modal
				visible={nowPlayingOpen}
				animationType="slide"
				transparent={false}
				statusBarTranslucent
				navigationBarTranslucent
				onRequestClose={() => {
					if (lyricsMode) setLyricsMode(false);
					else setNowPlayingOpen(false);
				}}
			>
				<View
					style={[styles.npContainer, { backgroundColor: t.colors.background }]}
				>
					{/* Ambient Backdrop: Blurred Album Art in Apple Music Lyrics Mode, M3 Purple Glow otherwise */}
					{lyricsMode &&
					currentTrack?.coverUri &&
					!currentTrack.coverUri.startsWith("data:") ? (
						<View pointerEvents="none" style={StyleSheet.absoluteFill}>
							<Image
								source={{ uri: absoluteUrl(currentTrack.coverUri) }}
								style={StyleSheet.absoluteFill}
								contentFit="cover"
								blurRadius={55}
								cachePolicy="memory-disk"
							/>
							<View style={styles.lyricsAmbientScrim} />
						</View>
					) : (
						<NowPlayingGradient />
					)}

					{lyricsMode ? (
						/* ==============================================================
						   APPLE MUSIC-STYLE LIVE LYRICS EXPERIENCE
						   ============================================================== */
						<View style={styles.lyricsScreen}>
							{/* Compact Top Header with Cover, Track Title, Artist, Heart & Close */}
							<View
								style={[
									styles.lyricsTopHeader,
									{ paddingTop: insets.top + 10 },
								]}
							>
								<CoverImage
									uri={currentTrack?.coverUri}
									size={46}
									borderRadius={10}
									t={t}
								/>
								<View style={{ flex: 1, marginHorizontal: 12 }}>
									<Text
										style={[
											t.type.titleMedium,
											{ color: "#FFFFFF", fontWeight: "700" },
										]}
										numberOfLines={1}
									>
										{currentTrack?.title || "No Track Selected"}
									</Text>
									<Text
										style={[
											t.type.bodyMedium,
											{ color: "rgba(255, 255, 255, 0.68)", marginTop: 1 },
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
										size={22}
										color={
											currentTrack?.favorite
												? t.colors.secondary
												: "rgba(255, 255, 255, 0.72)"
										}
										filled={Boolean(currentTrack?.favorite)}
									/>
								</Pressable>
								<Pressable
									onPress={() => {
										setLyricsMode(false);
										setNowPlayingOpen(false);
									}}
									style={styles.iconTouch}
									hitSlop={8}
								>
									<IconChevronDown
										size={26}
										color="rgba(255, 255, 255, 0.85)"
									/>
								</Pressable>
							</View>

							{/* Kinetic Lyrics Stage */}
							<View
								style={styles.lyricsStage}
								onLayout={(e) => {
									const h = e.nativeEvent.layout.height;
									if (h > 40) lyricsViewportHeightRef.current = h;
								}}
							>
								{lyricsState.status === "loading" ? (
									<View style={styles.lyricsCenterState}>
										<ActivityIndicator size="large" color="#FFFFFF" />
										<Text style={styles.lyricsStateText}>
											Downloading lyrics…
										</Text>
									</View>
								) : lyricsState.status === "error" ||
									!lyricsState.data?.found ? (
									<View style={styles.lyricsCenterState}>
										<IconLyrics size={44} color="rgba(255, 255, 255, 0.45)" />
										<Text style={styles.lyricsStateTitle}>
											Lyrics Unavailable
										</Text>
										<Text style={styles.lyricsStateSub}>
											We couldn't find lyrics for "{currentTrack?.title}" right
											now.
										</Text>
										<Pressable
											onPress={() =>
												loadLyricsForTrack(currentTrack, { refresh: true })
											}
											style={styles.lyricsRetryBtn}
										>
											<Text style={styles.lyricsRetryText}>Try Again</Text>
										</Pressable>
									</View>
								) : lyricsState.data.instrumental ? (
									<View style={styles.lyricsCenterState}>
										<InstrumentalDots />
										<Text style={styles.lyricsStateTitle}>Instrumental</Text>
										<Text style={styles.lyricsStateSub}>
											Enjoy the music — this track has no vocals.
										</Text>
									</View>
								) : lyricsState.data.synced &&
									lyricsState.data.lines.length > 0 ? (
									<ScrollView
										ref={lyricsScrollRef}
										showsVerticalScrollIndicator={false}
										contentContainerStyle={styles.lyricsScrollContent}
										onScrollBeginDrag={handleLyricsUserScrollBegin}
										onScrollEndDrag={handleLyricsUserScrollEnd}
										onMomentumScrollEnd={handleLyricsUserScrollEnd}
									>
										{showPreSongDots && (
											<View style={styles.lyricsLineWrap}>
												<InstrumentalDots />
											</View>
										)}
										{syncedLyricItems.map((line) => {
											const idx = line.idx;
											const isActive = idx === activeLyricIndex;
											const isPast =
												activeLyricIndex >= 0 && idx < activeLyricIndex;
											const isInstrumentalBreak = !line.text;
											return (
												<Pressable
													key={line.key}
													onLayout={(e) => {
														lyricsLineOffsetsRef.current[idx] = {
															y: e.nativeEvent.layout.y,
															height: e.nativeEvent.layout.height,
														};
													}}
													onPress={() => {
														lyricsUserScrollingRef.current = false;
														lastScrolledLyricRef.current = -1;
														seekToSeconds(line.timeSec);
														if (!isPlaying) togglePlayPause();
													}}
													style={({ pressed }) => [
														styles.lyricsLineWrap,
														pressed && { opacity: 0.75 },
													]}
												>
													{isInstrumentalBreak ? (
														isActive ? (
															<InstrumentalDots />
														) : (
															<View style={{ height: 14 }} />
														)
													) : (
														<Text
															style={[
																styles.lyricLineText,
																isActive
																	? styles.lyricLineActive
																	: isPast
																		? styles.lyricLinePast
																		: styles.lyricLineUpcoming,
															]}
														>
															{line.text}
														</Text>
													)}
												</Pressable>
											);
										})}
										<Text style={styles.lyricsSourceCredit}>
											Synced lyrics · Tap any line to jump
										</Text>
									</ScrollView>
								) : (
									<ScrollView
										ref={lyricsScrollRef}
										showsVerticalScrollIndicator={false}
										contentContainerStyle={styles.lyricsScrollContent}
									>
										{plainLyricItems.map((item) =>
											item.text ? (
												<View key={item.key} style={styles.lyricsLineWrap}>
													<Text style={styles.lyricLinePlain}>{item.text}</Text>
												</View>
											) : (
												<View key={item.key} style={{ height: 18 }} />
											),
										)}
										<Text style={styles.lyricsSourceCredit}>
											Lyrics · Scroll to read
										</Text>
									</ScrollView>
								)}
							</View>

							{/* Compact Floating Bottom Controls — fills all the way to phone bottom edge */}
							<View
								style={[
									styles.lyricsBottomBar,
									{ paddingBottom: Math.max(insets.bottom, 12) + 14 },
								]}
							>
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
												backgroundColor: "#FFFFFF",
											}}
										/>
									</View>
									<View
										pointerEvents="none"
										style={[
											styles.npProgressThumb,
											{
												left: `${progressPct}%`,
												backgroundColor: "#FFFFFF",
											},
										]}
									/>
								</Pressable>
								<View style={styles.npTimeRow}>
									<Text
										style={[
											t.type.labelSmall,
											{ color: "rgba(255, 255, 255, 0.65)" },
										]}
									>
										{formatTime(currentTimeSec)}
									</Text>
									<Text
										style={[
											t.type.labelSmall,
											{ color: "rgba(255, 255, 255, 0.65)" },
										]}
									>
										-{formatTime(Math.max(0, durationSec - currentTimeSec))}
									</Text>
								</View>

								<View style={styles.lyricsTransportRow}>
									<Pressable
										onPress={() => setLyricsMode(false)}
										style={[styles.npBottomPillBtn, styles.npBottomPillActive]}
										hitSlop={8}
										accessibilityLabel="Hide lyrics"
									>
										<IconLyrics size={20} color="#120F17" filled />
									</Pressable>

									<View style={styles.lyricsTransportCenter}>
										<Pressable
											onPress={() => playNextTrack(-1)}
											style={styles.npSkip}
											hitSlop={8}
										>
											<IconPrev size={26} color="rgba(255, 255, 255, 0.88)" />
										</Pressable>
										<Pressable
											onPress={togglePlayPause}
											style={({ pressed }) => [
												styles.lyricsPlayBtn,
												{ transform: [{ scale: pressed ? 0.94 : 1 }] },
											]}
										>
											{isPlaying ? (
												<IconPause size={26} color="#120F17" />
											) : (
												<IconPlay size={26} color="#120F17" />
											)}
										</Pressable>
										<Pressable
											onPress={() => playNextTrack(1)}
											style={styles.npSkip}
											hitSlop={8}
										>
											<IconNext size={26} color="rgba(255, 255, 255, 0.88)" />
										</Pressable>
									</View>

									<Pressable
										onPress={() => setAddToPlaylistTrack(currentTrack)}
										style={styles.npBottomPillBtn}
										hitSlop={8}
										accessibilityLabel="Add to playlist"
									>
										<IconPlaylistAdd
											size={20}
											color="rgba(255, 255, 255, 0.85)"
										/>
									</Pressable>
								</View>
							</View>
						</View>
					) : (
						/* ==============================================================
						   STANDARD MINIMALIST NOW PLAYING SCREEN
						   ============================================================== */
						<>
							<View style={[styles.npTopBar, { paddingTop: insets.top + 8 }]}>
								<Pressable
									onPress={() => setNowPlayingOpen(false)}
									style={styles.iconTouch}
								>
									<IconChevronDown size={28} color={t.colors.onSurface} />
								</Pressable>
							</View>

							<View
								style={[
									styles.npBody,
									{ paddingBottom: Math.max(insets.bottom, 16) + 20 },
								]}
							>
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

								{/* Transport controls */}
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

								{/* Music actions: Apple Music-style Lyrics button + Add to Playlist */}
								{isCurrentTrackMusic && (
									<View style={styles.npBottomActions}>
										<Pressable
											onPress={() => setLyricsMode(true)}
											style={({ pressed }) => [
												styles.npActionChip,
												{ opacity: pressed ? 0.75 : 1 },
											]}
											accessibilityLabel="Show Lyrics"
										>
											<IconLyrics size={19} color={t.colors.onSurface} />
											<Text
												style={[
													t.type.labelLarge,
													{ color: t.colors.onSurface },
												]}
											>
												Lyrics
											</Text>
										</Pressable>

										<Pressable
											onPress={() => setAddToPlaylistTrack(currentTrack)}
											style={({ pressed }) => [
												styles.npActionChip,
												{ opacity: pressed ? 0.75 : 1 },
											]}
											accessibilityLabel="Add to Playlist"
										>
											<IconPlaylistAdd size={19} color={t.colors.onSurface} />
											<Text
												style={[
													t.type.labelLarge,
													{ color: t.colors.onSurface },
												]}
											>
												Add to Playlist
											</Text>
										</Pressable>
									</View>
								)}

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
										<IconChevronUp
											size={16}
											color={t.colors.onSurfaceVariant}
										/>
									</Pressable>
								)}
							</View>
						</>
					)}

					{/* Quick "Add to Playlist" Bottom Sheet (nested inside Now Playing so it opens on top) */}
					<Modal
						visible={Boolean(addToPlaylistTrack)}
						transparent
						animationType="slide"
						onRequestClose={() => setAddToPlaylistTrack(null)}
					>
						<Pressable
							style={styles.sheetScrim}
							onPress={() => setAddToPlaylistTrack(null)}
						/>
						<View
							style={[
								styles.chapterSheet,
								{ backgroundColor: t.colors.surfaceContainer },
							]}
						>
							<View style={styles.sheetHandle} />
							<View style={styles.addSheetHeader}>
								<Text
									style={[t.type.titleLarge, { color: t.colors.onSurface }]}
								>
									Add to Playlist
								</Text>
								<Pressable
									onPress={() => {
										const trackId = addToPlaylistTrack?.id;
										setAddToPlaylistTrack(null);
										setNowPlayingOpen(false);
										setLyricsMode(false);
										setActiveTab("musics");
										setMusicsSubTab("playlists");
										openCreatePlaylistModal(trackId ? [trackId] : []);
									}}
									style={[
										styles.tonalBtn,
										{ backgroundColor: t.colors.secondary },
									]}
								>
									<Text
										style={[
											t.type.labelLarge,
											{ color: t.colors.onSecondary, fontWeight: "600" },
										]}
									>
										+ New Playlist
									</Text>
								</Pressable>
							</View>
							<ScrollView style={{ maxHeight: 340 }}>
								{playlists.length === 0 ? (
									<Text
										style={[
											t.type.bodyMedium,
											{
												color: t.colors.onSurfaceVariant,
												textAlign: "center",
												paddingVertical: 24,
											},
										]}
									>
										No playlists yet. Tap "+ New Playlist" to create one with
										this song.
									</Text>
								) : (
									playlists.map((pl) => {
										const inPl =
											addToPlaylistTrack &&
											(pl.trackIds || []).includes(addToPlaylistTrack.id);
										const plTracks = (pl.trackIds || [])
											.map((id) => tracksById.get(id))
											.filter(Boolean);
										return (
											<Pressable
												key={pl.id}
												onPress={() =>
													handleToggleTrackInPlaylist(pl, addToPlaylistTrack)
												}
												style={styles.addSheetRow}
											>
												<PlaylistCover
													tracks={plTracks}
													size={44}
													borderRadius={10}
													t={t}
												/>
												<View style={{ flex: 1, paddingHorizontal: 12 }}>
													<Text
														style={[
															t.type.titleMedium,
															{ color: t.colors.onSurface },
														]}
														numberOfLines={1}
													>
														{pl.name}
													</Text>
													<Text
														style={[
															t.type.labelSmall,
															{ color: t.colors.onSurfaceVariant },
														]}
													>
														{plTracks.length}{" "}
														{plTracks.length === 1 ? "song" : "songs"}
													</Text>
												</View>
												<View
													style={[
														styles.selectCheckbox,
														{
															marginRight: 0,
															borderColor: inPl
																? t.colors.secondary
																: t.colors.outline,
															backgroundColor: inPl
																? t.colors.secondary
																: "transparent",
														},
													]}
												>
													{inPl && (
														<Text
															style={{
																color: t.colors.onSecondary,
																fontSize: 12,
																fontWeight: "700",
															}}
														>
															✓
														</Text>
													)}
												</View>
											</Pressable>
										);
									})
								)}
							</ScrollView>
						</View>
					</Modal>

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
				</View>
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

			{/* Android Background Permissions Modal */}
			{IS_ANDROID && (
				<Modal
					visible={bgPermModalOpen}
					transparent
					animationType="fade"
					onRequestClose={() => {
						setBgPermModalOpen(false);
						setBackgroundPromptDismissed(true);
					}}
				>
					<View style={styles.pinBackdrop}>
						<View
							style={[
								styles.bgPermCard,
								{
									backgroundColor: t.colors.surfaceContainer,
									borderColor: t.colors.outlineVariant,
								},
							]}
						>
							<View style={styles.pinBadge}>
								<IconMusics size={22} color="#00E676" />
							</View>
							<Text
								style={[
									t.type.titleLarge,
									{
										color: t.colors.onSurface,
										marginTop: 12,
										textAlign: "center",
									},
								]}
							>
								Enable Background Playback &amp; Downloads
							</Text>
							<Text
								style={[
									t.type.bodyMedium,
									{
										color: t.colors.onSurfaceVariant,
										marginTop: 8,
										textAlign: "center",
									},
								]}
							>
								To keep songs playing with the screen off and let albums
								download in the background, allow MusicX to post notifications
								and run without battery restrictions.
							</Text>

							<View style={{ width: "100%", gap: 8, marginTop: 18 }}>
								<View
									style={[
										styles.permRow,
										{ backgroundColor: t.colors.surfaceContainerLow },
									]}
								>
									<Text
										style={[
											t.type.bodyMedium,
											{ color: t.colors.onSurface, flex: 1 },
										]}
									>
										Notifications (media &amp; downloads)
									</Text>
									<Text
										style={[
											t.type.labelLarge,
											{
												color: bgPermissions.notificationsGranted
													? t.colors.secondary
													: t.colors.error,
											},
										]}
									>
										{bgPermissions.notificationsGranted
											? "✓ Granted"
											: "Needed"}
									</Text>
								</View>
								<View
									style={[
										styles.permRow,
										{ backgroundColor: t.colors.surfaceContainerLow },
									]}
								>
									<Text
										style={[
											t.type.bodyMedium,
											{ color: t.colors.onSurface, flex: 1 },
										]}
									>
										Unrestricted background battery
									</Text>
									<Text
										style={[
											t.type.labelLarge,
											{
												color: bgPermissions.batteryOptimizationIgnored
													? t.colors.secondary
													: t.colors.error,
											},
										]}
									>
										{bgPermissions.batteryOptimizationIgnored
											? "✓ Granted"
											: "Needed"}
									</Text>
								</View>
							</View>

							<Pressable
								onPress={handleRequestAllBgPermissions}
								style={[
									styles.tonalBtn,
									{
										backgroundColor: t.colors.secondary,
										width: "100%",
										alignItems: "center",
										paddingVertical: 12,
										marginTop: 20,
									},
								]}
							>
								<Text
									style={[
										t.type.labelLarge,
										{ color: t.colors.onSecondary, fontWeight: "600" },
									]}
								>
									Allow Background Running
								</Text>
							</Pressable>
							<Pressable
								onPress={() => {
									setBgPermModalOpen(false);
									setBackgroundPromptDismissed(true);
								}}
								style={styles.pinCancelBtn}
							>
								<Text
									style={[
										t.type.labelLarge,
										{ color: t.colors.onSurfaceVariant },
									]}
								>
									Not now
								</Text>
							</Pressable>
						</View>
					</View>
				</Modal>
			)}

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

			{/* Create / Edit Playlist & Add Songs Modal */}
			<Modal
				visible={playlistModal.open}
				transparent
				animationType="slide"
				onRequestClose={closePlaylistModal}
			>
				<View style={styles.statsBackdrop}>
					<Pressable
						style={StyleSheet.absoluteFill}
						onPress={closePlaylistModal}
					/>
					<View
						style={[
							styles.playlistModalCard,
							{
								backgroundColor: t.colors.surfaceContainer,
								borderColor: t.colors.outlineVariant,
							},
						]}
					>
						<View style={styles.statsHeader}>
							<Text style={[t.type.titleLarge, { color: t.colors.onSurface }]}>
								{playlistModal.mode === "create"
									? "Create Playlist"
									: playlistModal.mode === "edit"
										? "Edit Playlist"
										: "Add Songs"}
							</Text>
							<Pressable
								onPress={closePlaylistModal}
								hitSlop={10}
								style={[
									styles.statsCloseBtn,
									{ backgroundColor: t.colors.surfaceContainerHigh },
								]}
							>
								<IconClose size={18} color={t.colors.onSurface} />
							</Pressable>
						</View>

						{playlistModal.mode !== "addSongs" && (
							<TextInput
								value={playlistModal.name}
								onChangeText={(txt) =>
									setPlaylistModal((prev) => ({ ...prev, name: txt }))
								}
								placeholder="Playlist name (e.g. Road Trip)"
								placeholderTextColor={t.colors.onSurfaceVariant}
								maxLength={120}
								style={[
									t.type.bodyLarge,
									styles.loginInput,
									{
										backgroundColor: t.colors.surfaceContainerHigh,
										color: t.colors.onSurface,
									},
								]}
							/>
						)}

						<View style={styles.playlistPickerHeader}>
							<Text
								style={[
									t.type.labelLarge,
									{ color: t.colors.onSurfaceVariant },
								]}
							>
								Select songs ({playlistModal.selectedIds.length} selected)
							</Text>
						</View>

						<View
							style={[
								styles.searchBar,
								{
									backgroundColor: t.colors.surfaceContainerHigh,
									height: 42,
									marginBottom: 10,
								},
							]}
						>
							<IconSearch size={16} color={t.colors.onSurfaceVariant} />
							<TextInput
								value={playlistModal.search}
								onChangeText={(txt) =>
									setPlaylistModal((prev) => ({ ...prev, search: txt }))
								}
								placeholder="Filter songs by title, artist, album..."
								placeholderTextColor={t.colors.onSurfaceVariant}
								style={[
									t.type.bodyMedium,
									{ flex: 1, color: t.colors.onSurface, marginLeft: 8 },
								]}
							/>
						</View>

						<ScrollView style={styles.playlistSongPickerList}>
							{playlistModalFilteredSongs.length === 0 ? (
								<Text
									style={[
										t.type.bodyMedium,
										{
											color: t.colors.onSurfaceVariant,
											textAlign: "center",
											paddingVertical: 20,
										},
									]}
								>
									No matching songs found.
								</Text>
							) : (
								playlistModalFilteredSongs.map((tr) => {
									const checked = playlistModal.selectedIds.includes(tr.id);
									return (
										<Pressable
											key={tr.id}
											onPress={() => togglePlaylistModalSong(tr.id)}
											style={[
												styles.playlistPickerRow,
												{
													backgroundColor: checked
														? "rgba(0, 230, 118, 0.1)"
														: "transparent",
												},
											]}
										>
											<View
												style={[
													styles.selectCheckbox,
													{
														borderColor: checked
															? t.colors.secondary
															: t.colors.outline,
														backgroundColor: checked
															? t.colors.secondary
															: "transparent",
													},
												]}
											>
												{checked && (
													<Text
														style={{
															color: t.colors.onSecondary,
															fontSize: 12,
															fontWeight: "700",
														}}
													>
														✓
													</Text>
												)}
											</View>
											<CoverImage
												uri={tr.coverUri}
												size={40}
												borderRadius={8}
												t={t}
											/>
											<View style={{ flex: 1, marginLeft: 10 }}>
												<Text
													style={[
														t.type.bodyLarge,
														{ color: t.colors.onSurface, fontWeight: "500" },
													]}
													numberOfLines={1}
												>
													{tr.title}
												</Text>
												<Text
													style={[
														t.type.labelSmall,
														{ color: t.colors.onSurfaceVariant },
													]}
													numberOfLines={1}
												>
													{tr.artist} • {tr.album}
												</Text>
											</View>
										</Pressable>
									);
								})
							)}
						</ScrollView>

						<View style={styles.playlistModalFooter}>
							<Pressable
								onPress={closePlaylistModal}
								style={[
									styles.tonalBtn,
									{ backgroundColor: t.colors.surfaceContainerHigh },
								]}
							>
								<Text
									style={[t.type.labelLarge, { color: t.colors.onSurface }]}
								>
									Cancel
								</Text>
							</Pressable>
							<Pressable
								onPress={submitPlaylistModal}
								disabled={playlistModal.busy}
								style={[
									styles.tonalBtn,
									{
										backgroundColor: t.colors.secondary,
										opacity: playlistModal.busy ? 0.6 : 1,
									},
								]}
							>
								<Text
									style={[
										t.type.labelLarge,
										{ color: t.colors.onSecondary, fontWeight: "700" },
									]}
								>
									{playlistModal.busy
										? "Saving…"
										: playlistModal.mode === "create"
											? "Create Playlist"
											: "Save Changes"}
								</Text>
							</Pressable>
						</View>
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
	tabularText: {
		fontVariant: ["tabular-nums"],
	},
	selectCheckbox: {
		width: 22,
		height: 22,
		borderRadius: 11,
		borderWidth: 2,
		alignItems: "center",
		justifyContent: "center",
		marginRight: 10,
	},
	trackDlEvolutionWrap: {
		marginTop: 5,
		gap: 4,
	},
	trackDlBarTrack: {
		width: "100%",
		height: 4,
		borderRadius: 2,
		overflow: "hidden",
	},
	trackDlBarFill: {
		height: "100%",
		borderRadius: 2,
	},
	trackRightActions: {
		flexDirection: "row",
		alignItems: "center",
		gap: 6,
	},
	dlBannerWrap: {
		paddingHorizontal: 16,
		paddingBottom: 10,
	},
	dlBannerCard: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		borderRadius: 16,
		borderWidth: 1,
		paddingHorizontal: 14,
		paddingVertical: 10,
		gap: 8,
	},
	dlBannerActions: {
		flexDirection: "row",
		alignItems: "center",
		gap: 6,
	},
	dlBannerBtn: {
		paddingHorizontal: 10,
		paddingVertical: 6,
		borderRadius: 999,
	},
	feedHeaderActions: {
		flexDirection: "row",
		alignItems: "center",
		gap: 8,
	},
	albumSelectBadge: {
		position: "absolute",
		top: 8,
		right: 8,
		width: 26,
		height: 26,
		borderRadius: 13,
		borderWidth: 2,
		alignItems: "center",
		justifyContent: "center",
	},
	albumDlEvolutionWrap: {
		marginTop: 8,
		gap: 4,
	},
	permRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		paddingHorizontal: 14,
		paddingVertical: 12,
		borderRadius: 14,
	},
	permBadge: {
		paddingHorizontal: 10,
		paddingVertical: 4,
		borderRadius: 999,
	},
	bgPermCard: {
		width: "100%",
		maxWidth: 360,
		borderRadius: 28,
		borderWidth: 1,
		paddingTop: 24,
		paddingHorizontal: 22,
		paddingBottom: 12,
		alignItems: "center",
	},
	subTabRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: 8,
		marginBottom: 12,
	},
	subTabPill: {
		flexDirection: "row",
		alignItems: "center",
		gap: 6,
		paddingHorizontal: 14,
		paddingVertical: 8,
		borderRadius: 999,
		borderWidth: 1,
	},
	newPlaylistCta: {
		flexDirection: "row",
		alignItems: "center",
		gap: 6,
	},
	playlistEmptyIcon: {
		width: 56,
		height: 56,
		borderRadius: 18,
		backgroundColor: "#4A148C",
		alignItems: "center",
		justifyContent: "center",
	},
	playlistHeroCard: {
		flexDirection: "row",
		alignItems: "center",
		borderRadius: 22,
		padding: 16,
		marginBottom: 14,
	},
	playlistHeroActions: {
		flexDirection: "row",
		alignItems: "center",
		gap: 8,
		marginTop: 12,
	},
	playlistIconActionBtn: {
		width: 38,
		height: 38,
		borderRadius: 19,
		alignItems: "center",
		justifyContent: "center",
	},
	playlistQuickPlayBtn: {
		width: 38,
		height: 38,
		borderRadius: 19,
		alignItems: "center",
		justifyContent: "center",
	},
	playlistRemoveBtn: {
		width: 34,
		height: 34,
		borderRadius: 17,
		alignItems: "center",
		justifyContent: "center",
	},
	playlistModalCard: {
		width: "100%",
		maxWidth: 440,
		maxHeight: "86%",
		borderRadius: 28,
		borderWidth: 1,
		padding: 20,
	},
	playlistPickerHeader: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		marginBottom: 8,
	},
	playlistSongPickerList: {
		maxHeight: 290,
		marginBottom: 14,
	},
	playlistPickerRow: {
		flexDirection: "row",
		alignItems: "center",
		paddingVertical: 8,
		paddingHorizontal: 8,
		borderRadius: 12,
		marginBottom: 2,
	},
	playlistModalFooter: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "flex-end",
		gap: 10,
	},
	addSheetHeader: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		marginBottom: 14,
	},
	addSheetRow: {
		flexDirection: "row",
		alignItems: "center",
		paddingVertical: 10,
	},
	npBottomActions: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "center",
		gap: 12,
		marginTop: 26,
	},
	npActionChip: {
		flexDirection: "row",
		alignItems: "center",
		gap: 8,
		paddingHorizontal: 16,
		paddingVertical: 10,
		borderRadius: 999,
		backgroundColor: "rgba(255, 255, 255, 0.08)",
		borderWidth: 1,
		borderColor: "rgba(255, 255, 255, 0.1)",
	},
	lyricsAmbientScrim: {
		...StyleSheet.absoluteFillObject,
		backgroundColor: "rgba(12, 8, 20, 0.64)",
	},
	lyricsScreen: {
		flex: 1,
	},
	lyricsTopHeader: {
		flexDirection: "row",
		alignItems: "center",
		paddingHorizontal: 20,
		paddingTop: 10,
		paddingBottom: 14,
		borderBottomWidth: StyleSheet.hairlineWidth,
		borderBottomColor: "rgba(255, 255, 255, 0.1)",
	},
	lyricsStage: {
		flex: 1,
		paddingHorizontal: 26,
	},
	lyricsScrollContent: {
		paddingTop: 32,
		paddingBottom: 150,
	},
	lyricsLineWrap: {
		paddingVertical: 10,
	},
	lyricLineText: {
		fontFamily: FONT,
		letterSpacing: -0.4,
	},
	lyricLineActive: {
		fontSize: 29,
		lineHeight: 38,
		fontWeight: "700",
		color: "#FFFFFF",
		textShadowColor: "rgba(255, 255, 255, 0.34)",
		textShadowOffset: { width: 0, height: 0 },
		textShadowRadius: 16,
	},
	lyricLinePast: {
		fontSize: 25,
		lineHeight: 34,
		fontWeight: "700",
		color: "rgba(255, 255, 255, 0.25)",
	},
	lyricLineUpcoming: {
		fontSize: 25,
		lineHeight: 34,
		fontWeight: "700",
		color: "rgba(255, 255, 255, 0.45)",
	},
	lyricLinePlain: {
		fontFamily: FONT,
		fontSize: 24,
		lineHeight: 34,
		fontWeight: "600",
		letterSpacing: -0.3,
		color: "rgba(255, 255, 255, 0.88)",
	},
	lyricsSourceCredit: {
		fontFamily: FONT,
		fontSize: 12,
		color: "rgba(255, 255, 255, 0.4)",
		marginTop: 28,
		textAlign: "left",
	},
	lyricsCenterState: {
		flex: 1,
		alignItems: "center",
		justifyContent: "center",
		paddingHorizontal: 24,
	},
	lyricsStateText: {
		fontFamily: FONT,
		fontSize: 15,
		color: "rgba(255, 255, 255, 0.78)",
		marginTop: 14,
	},
	lyricsStateTitle: {
		fontFamily: FONT,
		fontSize: 22,
		fontWeight: "700",
		color: "#FFFFFF",
		marginTop: 14,
		textAlign: "center",
	},
	lyricsStateSub: {
		fontFamily: FONT,
		fontSize: 14,
		lineHeight: 20,
		color: "rgba(255, 255, 255, 0.6)",
		marginTop: 6,
		textAlign: "center",
	},
	lyricsRetryBtn: {
		marginTop: 20,
		paddingHorizontal: 20,
		paddingVertical: 10,
		borderRadius: 999,
		backgroundColor: "rgba(255, 255, 255, 0.16)",
	},
	lyricsRetryText: {
		fontFamily: FONT,
		fontSize: 14,
		fontWeight: "600",
		color: "#FFFFFF",
	},
	lyricsDotsRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: 10,
		paddingVertical: 10,
	},
	lyricsDot: {
		width: 11,
		height: 11,
		borderRadius: 5.5,
		backgroundColor: "#FFFFFF",
	},
	lyricsBottomBar: {
		width: "100%",
		paddingHorizontal: 24,
		paddingTop: 10,
		paddingBottom: 18,
		backgroundColor: "rgba(12, 8, 20, 0.72)",
		borderTopWidth: StyleSheet.hairlineWidth,
		borderTopColor: "rgba(255, 255, 255, 0.1)",
	},
	lyricsTransportRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		marginTop: 8,
	},
	lyricsTransportCenter: {
		flexDirection: "row",
		alignItems: "center",
		gap: 24,
	},
	lyricsPlayBtn: {
		width: 58,
		height: 58,
		borderRadius: 29,
		backgroundColor: "#FFFFFF",
		alignItems: "center",
		justifyContent: "center",
	},
	npBottomPillBtn: {
		width: 42,
		height: 42,
		borderRadius: 21,
		backgroundColor: "rgba(255, 255, 255, 0.12)",
		alignItems: "center",
		justifyContent: "center",
	},
	npBottomPillActive: {
		backgroundColor: "#FFFFFF",
	},
});

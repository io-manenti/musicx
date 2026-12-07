// mobile/lib/icons.js
// Custom Hand-Drawn Minimalist Flat Vector Icons for Material Design 3 Dock & Player
import Svg, { Circle, Ellipse, Line, Path, Rect } from "react-native-svg";

// 1. DOCK & APP ICON: MUSICS (Flat solid single-beam double eighth note matching app icon)
export function IconMusics({ size = 24, color = "#EAE3F2" }) {
	return (
		<Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
			<Path
				d="M8.5 5.6L19.2 3.5C19.8 3.4 20.3 3.8 20.3 4.4V7.1L8.5 9.2V5.6Z"
				fill={color}
			/>
			<Rect x="8.5" y="5.6" width="1.7" height="12.6" rx="0.5" fill={color} />
			<Rect x="18.6" y="3.7" width="1.7" height="12.6" rx="0.5" fill={color} />
			<Ellipse
				cx="7.1"
				cy="18.5"
				rx="2.9"
				ry="2.2"
				rotation={-18}
				originX={7.1}
				originY={18.5}
				fill={color}
			/>
			<Ellipse
				cx="17.2"
				cy="16.5"
				rx="2.9"
				ry="2.2"
				rotation={-18}
				originX={17.2}
				originY={16.5}
				fill={color}
			/>
		</Svg>
	);
}

// 2. DOCK ICON: ALBUMS (Minimalist flat vinyl disc with inner groove & center dot)
export function IconAlbums({ size = 24, color = "#EAE3F2" }) {
	return (
		<Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
			<Circle cx="12" cy="12" r="9" stroke={color} strokeWidth="2" />
			<Path
				d="M12 6.5A5.5 5.5 0 0 1 17.5 12"
				stroke={color}
				strokeWidth="1.6"
				strokeLinecap="round"
			/>
			<Circle cx="12" cy="12" r="2.3" fill={color} />
		</Svg>
	);
}

// 3. DOCK ICON: AUDIOBOOKS (Minimalist flat open book with bookmark ribbon)
export function IconAudiobooks({ size = 24, color = "#EAE3F2" }) {
	return (
		<Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
			<Path
				d="M4 6.5C4 5.4 4.9 4.5 6 4.5H11C11.6 4.5 12 4.9 12 5.5V18.5C12 17.9 11.5 17.5 11 17.5H6C4.9 17.5 4 16.6 4 15.5V6.5Z"
				stroke={color}
				strokeWidth="2"
				strokeLinejoin="round"
			/>
			<Path
				d="M20 6.5C20 5.4 19.1 4.5 18 4.5H13C12.4 4.5 12 4.9 12 5.5V18.5C12 17.9 12.5 17.5 13 17.5H18C19.1 17.5 20 16.6 20 15.5V6.5Z"
				stroke={color}
				strokeWidth="2"
				strokeLinejoin="round"
			/>
			<Path d="M16 4.5V11L17.5 9.8L19 11V4.5" fill={color} />
		</Svg>
	);
}

// 4. DOCK ICON: VIDEOS (Minimalist flat rounded video display with play triangle)
export function IconVideos({ size = 24, color = "#EAE3F2" }) {
	return (
		<Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
			<Rect
				x="3"
				y="5"
				width="18"
				height="14"
				rx="3.5"
				stroke={color}
				strokeWidth="2"
			/>
			<Path d="M10 9L15.5 12L10 15V9Z" fill={color} />
		</Svg>
	);
}

// 5. DOCK ICON: OPTIONS (Minimalist flat M3 tuning sliders)
export function IconOptions({ size = 24, color = "#EAE3F2" }) {
	return (
		<Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
			<Line
				x1="4"
				y1="7"
				x2="20"
				y2="7"
				stroke={color}
				strokeWidth="2"
				strokeLinecap="round"
			/>
			<Line
				x1="4"
				y1="12"
				x2="20"
				y2="12"
				stroke={color}
				strokeWidth="2"
				strokeLinecap="round"
			/>
			<Line
				x1="4"
				y1="17"
				x2="20"
				y2="17"
				stroke={color}
				strokeWidth="2"
				strokeLinecap="round"
			/>
			<Circle cx="9" cy="7" r="2.4" fill={color} />
			<Circle cx="15" cy="12" r="2.4" fill={color} />
			<Circle cx="10" cy="17" r="2.4" fill={color} />
		</Svg>
	);
}

// Flat Transport & UI Icons
export function IconPlay({ size = 22, color = "#FFFFFF" }) {
	return (
		<Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
			<Path d="M7 5.5L18.5 12L7 18.5V5.5Z" fill={color} />
		</Svg>
	);
}

export function IconPause({ size = 22, color = "#FFFFFF" }) {
	return (
		<Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
			<Rect x="6.5" y="5" width="4" height="14" rx="1.5" fill={color} />
			<Rect x="13.5" y="5" width="4" height="14" rx="1.5" fill={color} />
		</Svg>
	);
}

export function IconNext({ size = 22, color = "#EAE3F2" }) {
	return (
		<Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
			<Path d="M6 6L14.5 12L6 18V6Z" fill={color} />
			<Rect x="16" y="6" width="2.2" height="12" rx="1" fill={color} />
		</Svg>
	);
}

export function IconPrev({ size = 22, color = "#EAE3F2" }) {
	return (
		<Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
			<Path d="M18 6L9.5 12L18 18V6Z" fill={color} />
			<Rect x="5.8" y="6" width="2.2" height="12" rx="1" fill={color} />
		</Svg>
	);
}

export function IconSearch({ size = 18, color = "#B0A5BC" }) {
	return (
		<Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
			<Circle cx="11" cy="11" r="6.5" stroke={color} strokeWidth="2" />
			<Line
				x1="16"
				y1="16"
				x2="20"
				y2="20"
				stroke={color}
				strokeWidth="2"
				strokeLinecap="round"
			/>
		</Svg>
	);
}

export function IconFolder({ size = 20, color = "#00E676" }) {
	return (
		<Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
			<Path
				d="M3.5 7C3.5 5.9 4.4 5 5.5 5H9.6L11.6 7H18.5C19.6 7 20.5 7.9 20.5 9V17C20.5 18.1 19.6 19 18.5 19H5.5C4.4 19 3.5 18.1 3.5 17V7Z"
				stroke={color}
				strokeWidth="2"
				strokeLinejoin="round"
			/>
		</Svg>
	);
}

export function IconLock({ size = 22, color = "#00E676" }) {
	return (
		<Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
			<Rect
				x="5"
				y="11"
				width="14"
				height="9"
				rx="2.5"
				stroke={color}
				strokeWidth="2"
			/>
			<Path
				d="M8.5 11V8.5A3.5 3.5 0 0 1 15.5 8.5V11"
				stroke={color}
				strokeWidth="2"
				strokeLinecap="round"
			/>
			<Circle cx="12" cy="15.5" r="1.4" fill={color} />
		</Svg>
	);
}

// Mathematically 100% Symmetrical Geometric Heart Icon around x = 12
export function IconHeart({ size = 22, color = "#00E676", filled = false }) {
	return (
		<Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
			<Path
				d="M12 19.8L4.93 12.73A5 5 0 0 1 12 5.66A5 5 0 0 1 19.07 12.73Z"
				stroke={color}
				strokeWidth="2"
				fill={filled ? color : "none"}
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</Svg>
	);
}

export function IconBookmark({ size = 18, color = "#00E676" }) {
	return (
		<Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
			<Path
				d="M6.5 4.5H17.5V19.5L12 15.5L6.5 19.5V4.5Z"
				stroke={color}
				strokeWidth="2"
				strokeLinejoin="round"
			/>
		</Svg>
	);
}

export function IconChevronDown({ size = 22, color = "#EAE3F2" }) {
	return (
		<Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
			<Path
				d="M6 9L12 15L18 9"
				stroke={color}
				strokeWidth="2.2"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</Svg>
	);
}

export function IconChevronUp({ size = 22, color = "#EAE3F2" }) {
	return (
		<Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
			<Path
				d="M6 15L12 9L18 15"
				stroke={color}
				strokeWidth="2.2"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</Svg>
	);
}

// Download: arrow into a tray
export function IconDownload({ size = 22, color = "#EAE3F2" }) {
	return (
		<Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
			<Path
				d="M12 4V14.5M12 14.5L7.5 10M12 14.5L16.5 10"
				stroke={color}
				strokeWidth="2"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
			<Path
				d="M5 15.5V17.5C5 18.6 5.9 19.5 7 19.5H17C18.1 19.5 19 18.6 19 17.5V15.5"
				stroke={color}
				strokeWidth="2"
				strokeLinecap="round"
			/>
		</Svg>
	);
}

// Downloaded: check inside a circle
export function IconDownloaded({ size = 22, color = "#00E676" }) {
	return (
		<Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
			<Circle cx="12" cy="12" r="9" stroke={color} strokeWidth="2" />
			<Path
				d="M8 12.2L10.8 15L16 9.5"
				stroke={color}
				strokeWidth="2"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</Svg>
	);
}

// Ring showing download progress (0..1) with a stop square in the middle
export function IconDownloadProgress({
	size = 22,
	color = "#00E676",
	progress = 0,
}) {
	const r = 9;
	const c = 2 * Math.PI * r;
	return (
		<Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
			<Circle
				cx="12"
				cy="12"
				r={r}
				stroke={color}
				strokeOpacity={0.25}
				strokeWidth="2"
			/>
			<Circle
				cx="12"
				cy="12"
				r={r}
				stroke={color}
				strokeWidth="2"
				strokeLinecap="round"
				strokeDasharray={`${c} ${c}`}
				strokeDashoffset={c * (1 - Math.max(0.03, Math.min(1, progress)))}
				transform="rotate(-90 12 12)"
			/>
			<Rect x="9.5" y="9.5" width="5" height="5" rx="1" fill={color} />
		</Svg>
	);
}

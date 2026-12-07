// mobile/lib/theme.js
// Latest Google Material Design 3 (M3) Theme System + Google Sans Typography
// Harmonized with #7B1FA2 (Primary Purple), #00E676 (Secondary/Accent Emerald), and their M3 tonal shades.
import { Platform, useColorScheme } from "react-native";

const lightColors = {
	primary: "#7B1FA2",
	onPrimary: "#FFFFFF",
	primaryContainer: "#F3E5F5",
	onPrimaryContainer: "#2C0540",
	secondary: "#00A854",
	onSecondary: "#FFFFFF",
	secondaryContainer: "#C8FCE0",
	onSecondaryContainer: "#003819",
	accent: "#00C853",
	accentBright: "#00E676",
	background: "#FCF8FF",
	onBackground: "#1C1A22",
	surface: "#FCF8FF",
	onSurface: "#1C1A22",
	onSurfaceVariant: "#4C4454",
	surfaceContainerLowest: "#FFFFFF",
	surfaceContainerLow: "#F7F1FC",
	surfaceContainer: "#F1EBF8",
	surfaceContainerHigh: "#EBE4F3",
	surfaceContainerHighest: "#E4DCEE",
	outline: "#7D7486",
	outlineVariant: "#CFC3DA",
	error: "#B3261E",
	onError: "#FFFFFF",
	errorContainer: "#F9DEDC",
	onErrorContainer: "#410E0B",
	scrim: "rgba(15, 10, 24, 0.45)",
};

const darkColors = {
	primary: "#D9A8FF",
	primarySeed: "#7B1FA2",
	onPrimary: "#430062",
	primaryContainer: "#7B1FA2",
	onPrimaryContainer: "#F9EBFF",
	secondary: "#00E676",
	onSecondary: "#003919",
	secondaryContainer: "rgba(0, 230, 118, 0.16)",
	onSecondaryContainer: "#72F7AE",
	accent: "#00E676",
	accentBright: "#69F0AE",
	background: "#120F17",
	onBackground: "#EAE3F2",
	surface: "#120F17",
	onSurface: "#EAE3F2",
	onSurfaceVariant: "#B0A5BC",
	surfaceContainerLowest: "#0D0A11",
	surfaceContainerLow: "#1A1621",
	surfaceContainer: "#201B29",
	surfaceContainerHigh: "#2B2436",
	surfaceContainerHighest: "#362E44",
	outline: "#494056",
	outlineVariant: "#312A3C",
	error: "#F2B8B5",
	onError: "#601410",
	errorContainer: "#8C1D18",
	onErrorContainer: "#F9DEDC",
	scrim: "rgba(8, 5, 14, 0.68)",
};

export const shape = {
	xs: 4,
	sm: 8,
	md: 12,
	lg: 16,
	xl: 28,
	full: 9999,
};

export const space = {
	1: 4,
	2: 8,
	3: 12,
	4: 16,
	5: 20,
	6: 24,
	8: 32,
};

export const elevation = {
	level1: Platform.select({
		ios: {
			shadowColor: "#000",
			shadowOffset: { width: 0, height: 1 },
			shadowOpacity: 0.15,
			shadowRadius: 3,
		},
		android: { elevation: 2 },
		default: { boxShadow: "0 1px 3px rgba(0,0,0,0.16)" },
	}),
	level2: Platform.select({
		ios: {
			shadowColor: "#000",
			shadowOffset: { width: 0, height: 4 },
			shadowOpacity: 0.2,
			shadowRadius: 8,
		},
		android: { elevation: 4 },
		default: { boxShadow: "0 4px 12px rgba(0,0,0,0.22)" },
	}),
	level3: Platform.select({
		ios: {
			shadowColor: "#000",
			shadowOffset: { width: 0, height: 8 },
			shadowOpacity: 0.25,
			shadowRadius: 16,
		},
		android: { elevation: 8 },
		default: { boxShadow: "0 8px 24px rgba(0,0,0,0.28)" },
	}),
};

export const FONT = "GoogleSansFlex";

export const type = {
	headlineMedium: {
		fontFamily: FONT,
		fontSize: 26,
		lineHeight: 34,
		fontWeight: "600",
	},
	headlineSmall: {
		fontFamily: FONT,
		fontSize: 22,
		lineHeight: 28,
		fontWeight: "600",
	},
	titleLarge: {
		fontFamily: FONT,
		fontSize: 19,
		lineHeight: 26,
		fontWeight: "600",
	},
	titleMedium: {
		fontFamily: FONT,
		fontSize: 15,
		lineHeight: 22,
		fontWeight: "500",
	},
	bodyLarge: {
		fontFamily: FONT,
		fontSize: 15,
		lineHeight: 22,
		fontWeight: "400",
	},
	bodyMedium: {
		fontFamily: FONT,
		fontSize: 13,
		lineHeight: 18,
		fontWeight: "400",
	},
	labelLarge: {
		fontFamily: FONT,
		fontSize: 13,
		lineHeight: 18,
		fontWeight: "500",
	},
	labelSmall: {
		fontFamily: FONT,
		fontSize: 11,
		lineHeight: 15,
		fontWeight: "500",
	},
};

export function useTheme(forceDark = true) {
	const scheme = useColorScheme();
	const isDark = forceDark !== null ? forceDark : scheme !== "light";
	return {
		isDark,
		colors: isDark ? darkColors : lightColors,
		shape,
		space,
		elevation,
		type,
	};
}

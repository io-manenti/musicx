// mobile/lib/glass.js
// Liquid-glass surface: real blur of the content behind (expo-blur), an almost clear tint,
// a specular rim along the top edge and a faint inner glow. No textures, no motion.
import { BlurView } from "expo-blur";
import { useId } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

export function GlassSurface({ blurTarget, radius = 28, intensity = 38 }) {
	const uid = useId().replace(/:/g, "");
	return (
		<View
			pointerEvents="none"
			style={[
				StyleSheet.absoluteFill,
				{ borderRadius: radius, overflow: "hidden" },
			]}
		>
			<BlurView
				blurTarget={blurTarget}
				blurMethod="dimezisBlurViewSdk31Plus"
				intensity={intensity}
				tint="dark"
				style={StyleSheet.absoluteFill}
			/>
			{/* Near-clear tint so the content behind stays readable */}
			<View
				style={[
					StyleSheet.absoluteFill,
					{ backgroundColor: "rgba(28, 22, 38, 0.32)" },
				]}
			/>
			<Svg
				width="100%"
				height="100%"
				preserveAspectRatio="none"
				viewBox="0 0 100 100"
				style={StyleSheet.absoluteFill}
			>
				<Defs>
					{/* Light hitting the top of the glass, fading quickly */}
					<LinearGradient id={`spec${uid}`} x1="0" y1="0" x2="0" y2="1">
						<Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.14} />
						<Stop offset="0.28" stopColor="#FFFFFF" stopOpacity={0.03} />
						<Stop offset="0.75" stopColor="#FFFFFF" stopOpacity={0} />
						<Stop offset="1" stopColor="#FFFFFF" stopOpacity={0.04} />
					</LinearGradient>
				</Defs>
				<Rect width="100" height="100" fill={`url(#spec${uid})`} />
			</Svg>
			{/* Rim: bright hairline on top, softer on the sides and bottom */}
			<View
				style={[
					StyleSheet.absoluteFill,
					{
						borderRadius: radius,
						borderWidth: StyleSheet.hairlineWidth * 2,
						borderColor: "rgba(255, 255, 255, 0.12)",
						borderTopColor: "rgba(255, 255, 255, 0.38)",
					},
				]}
			/>
		</View>
	);
}

// Small glass capsule for the active tab and the play button
export function GlassPill({ radius = 17, tint = "rgba(255, 255, 255, 0.14)" }) {
	return (
		<View
			pointerEvents="none"
			style={[
				StyleSheet.absoluteFill,
				{
					borderRadius: radius,
					backgroundColor: tint,
					borderWidth: StyleSheet.hairlineWidth * 2,
					borderColor: "rgba(255, 255, 255, 0.16)",
					borderTopColor: "rgba(255, 255, 255, 0.42)",
				},
			]}
		/>
	);
}

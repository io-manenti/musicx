// mobile/modules/musicx-background/index.js
// Safe cross-platform wrapper around the native Android MusicXBackground module.
import { requireOptionalNativeModule } from "expo-modules-core";
import { Platform } from "react-native";

const NativeMusicXBackground =
	Platform.OS === "android"
		? requireOptionalNativeModule("MusicXBackground")
		: null;

const DEFAULT_STATUS = {
	notificationsGranted: true,
	batteryOptimizationIgnored: true,
	backgroundRestricted: false,
	androidSdk: 0,
	allGranted: true,
};

export async function getBackgroundPermissionsStatusAsync() {
	if (!NativeMusicXBackground?.getBackgroundPermissionsStatusAsync) {
		return DEFAULT_STATUS;
	}
	try {
		return await NativeMusicXBackground.getBackgroundPermissionsStatusAsync();
	} catch {
		return DEFAULT_STATUS;
	}
}

export async function requestIgnoreBatteryOptimizationsAsync() {
	if (!NativeMusicXBackground?.requestIgnoreBatteryOptimizationsAsync) {
		return false;
	}
	try {
		return Boolean(
			await NativeMusicXBackground.requestIgnoreBatteryOptimizationsAsync(),
		);
	} catch {
		return false;
	}
}

export async function openNotificationSettingsAsync() {
	if (!NativeMusicXBackground?.openNotificationSettingsAsync) {
		return false;
	}
	try {
		return Boolean(
			await NativeMusicXBackground.openNotificationSettingsAsync(),
		);
	} catch {
		return false;
	}
}

export async function openAppSettingsAsync() {
	if (!NativeMusicXBackground?.openAppSettingsAsync) {
		return false;
	}
	try {
		return Boolean(await NativeMusicXBackground.openAppSettingsAsync());
	} catch {
		return false;
	}
}

export function setPlaybackKeepAlive(active) {
	try {
		NativeMusicXBackground?.setPlaybackKeepAlive?.(Boolean(active));
	} catch {}
}

export function startOrUpdateDownloadService({
	title = "Downloading offline media",
	text = "Downloads running in background",
	progress = 0,
	max = 100,
	indeterminate = false,
} = {}) {
	try {
		return Boolean(
			NativeMusicXBackground?.startOrUpdateDownloadService?.(
				String(title),
				String(text),
				Math.round(Number(progress) || 0),
				Math.max(1, Math.round(Number(max) || 100)),
				Boolean(indeterminate),
			),
		);
	} catch {
		return false;
	}
}

export function stopDownloadService() {
	try {
		return Boolean(NativeMusicXBackground?.stopDownloadService?.());
	} catch {
		return false;
	}
}

// mobile/lib/permissions.js
// Requests and tracks all Android permissions required for uninterrupted background
// music/audiobook playback and background offline downloads:
// 1. POST_NOTIFICATIONS (Android 13+) — required for media & download foreground service notifications
// 2. REQUEST_IGNORE_BATTERY_OPTIMIZATIONS — prevents Doze/OEM battery killers from stopping
//    background playback or cutting off background downloads
// 3. Background restriction detection — guides user to App Settings if Android restricted the app
import AsyncStorage from "@react-native-async-storage/async-storage";
import { requestNotificationPermissionsAsync } from "expo-audio";
import { PermissionsAndroid, Platform } from "react-native";
import {
	getBackgroundPermissionsStatusAsync,
	openAppSettingsAsync,
	openNotificationSettingsAsync,
	requestIgnoreBatteryOptimizationsAsync,
} from "../modules/musicx-background";
import { IS_ANDROID } from "./platform";

const PROMPT_DISMISSED_KEY = "musicx:bgPermissionsPromptDismissed:v1";

export const DEFAULT_PERMISSION_STATUS = {
	notificationsGranted: true,
	batteryOptimizationIgnored: true,
	backgroundRestricted: false,
	androidSdk: 0,
	allGranted: true,
};

export async function getBackgroundPermissionsStatus() {
	if (!IS_ANDROID) return DEFAULT_PERMISSION_STATUS;
	const nativeStatus = await getBackgroundPermissionsStatusAsync();
	// Also verify POST_NOTIFICATIONS through React Native PermissionsAndroid when API >= 33
	let notificationsGranted = nativeStatus.notificationsGranted;
	if (
		Platform.Version >= 33 &&
		PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
	) {
		try {
			notificationsGranted = await PermissionsAndroid.check(
				PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
			);
		} catch {}
	}
	return {
		...nativeStatus,
		notificationsGranted,
		allGranted: Boolean(
			notificationsGranted &&
				nativeStatus.batteryOptimizationIgnored &&
				!nativeStatus.backgroundRestricted,
		),
	};
}

export async function requestNotificationPermission() {
	if (!IS_ANDROID) return true;
	if (Platform.Version < 33) return true;

	try {
		const res = await requestNotificationPermissionsAsync();
		if (res?.granted) return true;
	} catch {}

	try {
		const perm = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
		if (perm) {
			const result = await PermissionsAndroid.request(perm, {
				title: "Allow MusicX notifications",
				message:
					"MusicX needs notification permission to keep music playing and downloads running in the background.",
				buttonPositive: "Allow",
				buttonNegative: "Not now",
			});
			return result === PermissionsAndroid.RESULTS.GRANTED;
		}
	} catch {}

	const status = await getBackgroundPermissionsStatus();
	return status.notificationsGranted;
}

export async function requestBatteryOptimizationExemption() {
	if (!IS_ANDROID) return true;
	return requestIgnoreBatteryOptimizationsAsync();
}

export async function requestAllBackgroundPermissions() {
	if (!IS_ANDROID) return DEFAULT_PERMISSION_STATUS;
	const current = await getBackgroundPermissionsStatus();

	if (!current.notificationsGranted) {
		const granted = await requestNotificationPermission();
		// If still denied (e.g. "Don't ask again" on Android 13+), open notification settings only if
		// battery optimization is already ok; otherwise proceed to request battery exemption too.
		if (!granted && current.batteryOptimizationIgnored) {
			await openNotificationSettingsAsync();
		}
	}

	const afterNotif = await getBackgroundPermissionsStatus();
	if (!afterNotif.batteryOptimizationIgnored) {
		await requestIgnoreBatteryOptimizationsAsync();
	} else if (afterNotif.backgroundRestricted) {
		await openAppSettingsAsync();
	}

	return getBackgroundPermissionsStatus();
}

export async function openBackgroundAppSettings() {
	if (!IS_ANDROID) return false;
	return openAppSettingsAsync();
}

export async function openAppNotificationSettings() {
	if (!IS_ANDROID) return false;
	return openNotificationSettingsAsync();
}

export async function hasDismissedBackgroundPrompt() {
	try {
		return (await AsyncStorage.getItem(PROMPT_DISMISSED_KEY)) === "1";
	} catch {
		return false;
	}
}

export async function setBackgroundPromptDismissed(dismissed = true) {
	try {
		if (dismissed) {
			await AsyncStorage.setItem(PROMPT_DISMISSED_KEY, "1");
		} else {
			await AsyncStorage.removeItem(PROMPT_DISMISSED_KEY);
		}
	} catch {}
}

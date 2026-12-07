// mobile/lib/token.js
import AsyncStorage from "@react-native-async-storage/async-storage";

const TOKEN_KEY = "musicx:authToken";
let memoryToken = null;

export async function loadToken() {
	try {
		const t = await AsyncStorage.getItem(TOKEN_KEY);
		memoryToken = t || null;
		return memoryToken;
	} catch {
		return null;
	}
}

export function getTokenSync() {
	return memoryToken;
}

export async function saveToken(token) {
	memoryToken = token || null;
	try {
		if (token) {
			await AsyncStorage.setItem(TOKEN_KEY, token);
		} else {
			await AsyncStorage.removeItem(TOKEN_KEY);
		}
	} catch {}
}

export async function clearToken() {
	memoryToken = null;
	try {
		await AsyncStorage.removeItem(TOKEN_KEY);
	} catch {}
}

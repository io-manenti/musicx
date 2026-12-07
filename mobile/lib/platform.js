// mobile/lib/platform.js
import { Platform } from "react-native";

export const IS_NATIVE = Platform.OS === "ios" || Platform.OS === "android";
export const IS_ANDROID = Platform.OS === "android";
export const IS_WEB = Platform.OS === "web";

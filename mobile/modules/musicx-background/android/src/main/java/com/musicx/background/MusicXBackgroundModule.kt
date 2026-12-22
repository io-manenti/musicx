package com.musicx.background

import android.Manifest
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import androidx.core.content.ContextCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class MusicXBackgroundModule : Module() {
  private var playbackWakeLock: PowerManager.WakeLock? = null
  private var playbackWifiLock: WifiManager.WifiLock? = null

  override fun definition() = ModuleDefinition {
    Name("MusicXBackground")

    AsyncFunction("getBackgroundPermissionsStatusAsync") {
      val ctx = appContext.reactContext ?: return@AsyncFunction mapOf(
        "notificationsGranted" to true,
        "batteryOptimizationIgnored" to true,
        "backgroundRestricted" to false,
        "androidSdk" to Build.VERSION.SDK_INT,
        "allGranted" to true
      )

      val notificationsGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        ContextCompat.checkSelfPermission(
          ctx,
          Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
      } else {
        true
      }

      val batteryOptimizationIgnored = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
        pm.isIgnoringBatteryOptimizations(ctx.packageName)
      } else {
        true
      }

      val backgroundRestricted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        am.isBackgroundRestricted
      } else {
        false
      }

      mapOf(
        "notificationsGranted" to notificationsGranted,
        "batteryOptimizationIgnored" to batteryOptimizationIgnored,
        "backgroundRestricted" to backgroundRestricted,
        "androidSdk" to Build.VERSION.SDK_INT,
        "allGranted" to (notificationsGranted && batteryOptimizationIgnored && !backgroundRestricted)
      )
    }

    AsyncFunction("requestIgnoreBatteryOptimizationsAsync") {
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
        return@AsyncFunction true
      }

      val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
      if (pm.isIgnoringBatteryOptimizations(ctx.packageName)) {
        return@AsyncFunction true
      }

      val packageUri = Uri.parse("package:${ctx.packageName}")
      val directIntent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, packageUri)
      if (launchSettingsIntent(ctx, directIntent)) {
        return@AsyncFunction true
      }

      val listIntent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
      if (launchSettingsIntent(ctx, listIntent)) {
        return@AsyncFunction true
      }

      val detailsIntent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri)
      return@AsyncFunction launchSettingsIntent(ctx, detailsIntent)
    }

    AsyncFunction("openNotificationSettingsAsync") {
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
          putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
        }
      } else {
        Intent(
          Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
          Uri.parse("package:${ctx.packageName}")
        )
      }
      launchSettingsIntent(ctx, intent)
    }

    AsyncFunction("openAppSettingsAsync") {
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      val intent = Intent(
        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
        Uri.parse("package:${ctx.packageName}")
      )
      launchSettingsIntent(ctx, intent)
    }

    Function("setPlaybackKeepAlive") { active: Boolean ->
      updatePlaybackLocks(active)
    }

    Function("startOrUpdateDownloadService") { title: String, text: String, progress: Int, max: Int, indeterminate: Boolean ->
      val ctx = appContext.reactContext ?: return@Function false
      try {
        if (MusicXDownloadService.isRunning) {
          MusicXDownloadService.updateNotificationInPlace(ctx, title, text, progress, max, indeterminate)
          return@Function true
        }
        val intent = Intent(ctx, MusicXDownloadService::class.java).apply {
          action = MusicXDownloadService.ACTION_START_OR_UPDATE
          putExtra(MusicXDownloadService.EXTRA_TITLE, title)
          putExtra(MusicXDownloadService.EXTRA_TEXT, text)
          putExtra(MusicXDownloadService.EXTRA_PROGRESS, progress)
          putExtra(MusicXDownloadService.EXTRA_MAX, max)
          putExtra(MusicXDownloadService.EXTRA_INDETERMINATE, indeterminate)
        }
        ContextCompat.startForegroundService(ctx, intent)
        true
      } catch (e: Exception) {
        Log.e(TAG, "Could not start/update MusicXDownloadService", e)
        false
      }
    }

    Function("stopDownloadService") {
      val ctx = appContext.reactContext ?: return@Function false
      try {
        val intent = Intent(ctx, MusicXDownloadService::class.java).apply {
          action = MusicXDownloadService.ACTION_STOP
        }
        ctx.stopService(intent)
        true
      } catch (e: Exception) {
        Log.e(TAG, "Could not stop MusicXDownloadService", e)
        false
      }
    }

    OnDestroy {
      updatePlaybackLocks(false)
    }
  }

  private fun launchSettingsIntent(ctx: Context, intent: Intent): Boolean {
    return try {
      val activity = appContext.currentActivity
      if (activity != null) {
        activity.startActivity(intent)
      } else {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(intent)
      }
      true
    } catch (e: Exception) {
      Log.w(TAG, "Failed to launch settings intent: ${intent.action}", e)
      false
    }
  }

  @Synchronized
  private fun updatePlaybackLocks(active: Boolean) {
    if (!active) {
      try {
        if (playbackWakeLock?.isHeld == true) {
          playbackWakeLock?.release()
        }
      } catch (_: Exception) {
      }
      try {
        if (playbackWifiLock?.isHeld == true) {
          playbackWifiLock?.release()
        }
      } catch (_: Exception) {
      }
      return
    }

    val ctx = appContext.reactContext ?: return
    try {
      if (playbackWakeLock == null) {
        val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
        playbackWakeLock = pm.newWakeLock(
          PowerManager.PARTIAL_WAKE_LOCK,
          "MusicX::PlaybackWakeLock"
        ).apply {
          setReferenceCounted(false)
        }
      }
      if (playbackWakeLock?.isHeld == false) {
        // 6-hour safety timeout, refreshed whenever playback starts/resumes
        playbackWakeLock?.acquire(6 * 60 * 60 * 1000L)
      }
    } catch (e: Exception) {
      Log.w(TAG, "Failed to acquire playback WakeLock", e)
    }

    try {
      if (playbackWifiLock == null) {
        val wm = ctx.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          WifiManager.WIFI_MODE_FULL_LOW_LATENCY
        } else {
          @Suppress("DEPRECATION")
          WifiManager.WIFI_MODE_FULL_HIGH_PERF
        }
        playbackWifiLock = wm.createWifiLock(mode, "MusicX::PlaybackWifiLock").apply {
          setReferenceCounted(false)
        }
      }
      if (playbackWifiLock?.isHeld == false) {
        playbackWifiLock?.acquire()
      }
    } catch (e: Exception) {
      Log.w(TAG, "Failed to acquire playback WifiLock", e)
    }
  }

  companion object {
    private const val TAG = "MusicXBackgroundModule"
  }
}

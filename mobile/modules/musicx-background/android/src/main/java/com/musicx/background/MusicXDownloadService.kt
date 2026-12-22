package com.musicx.background

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat

/**
 * Foreground service (dataSync) that keeps MusicX alive and unthrottled while downloading
 * multiple albums, songs, audiobooks, or videos in the background or with the screen off.
 */
class MusicXDownloadService : Service() {
  private var wakeLock: PowerManager.WakeLock? = null
  private var wifiLock: WifiManager.WifiLock? = null
  private var isForeground = false

  override fun onCreate() {
    super.onCreate()
    createNotificationChannelIfNeeded(this)
    acquireLocks()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopServiceCleanly()
      return START_NOT_STICKY
    }

    val title = intent?.getStringExtra(EXTRA_TITLE) ?: "Downloading offline media"
    val text = intent?.getStringExtra(EXTRA_TEXT) ?: "Preparing downloads…"
    val progress = intent?.getIntExtra(EXTRA_PROGRESS, 0) ?: 0
    val max = intent?.getIntExtra(EXTRA_MAX, 100) ?: 100
    val indeterminate = intent?.getBooleanExtra(EXTRA_INDETERMINATE, max <= 0) ?: (max <= 0)

    val notification = buildNotification(this, title, text, progress, max, indeterminate)

    if (!isForeground) {
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          startForeground(
            NOTIFICATION_ID,
            notification,
            ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
          )
        } else {
          startForeground(NOTIFICATION_ID, notification)
        }
        isForeground = true
        isRunning = true
      } catch (e: Exception) {
        Log.e(TAG, "Failed to start download foreground service", e)
        postNotification(this, notification)
      }
    } else {
      postNotification(this, notification)
    }

    acquireLocks()
    return START_NOT_STICKY
  }

  override fun onTimeout(startId: Int, fgsType: Int) {
    Log.w(TAG, "Download foreground service reached system timeout; stopping cleanly")
    stopServiceCleanly()
  }

  override fun onDestroy() {
    releaseLocks()
    try {
      val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      manager.cancel(NOTIFICATION_ID)
    } catch (_: Exception) {
    }
    isForeground = false
    isRunning = false
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  private fun stopServiceCleanly() {
    releaseLocks()
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        stopForeground(STOP_FOREGROUND_REMOVE)
      } else {
        @Suppress("DEPRECATION")
        stopForeground(true)
      }
    } catch (_: Exception) {
    }
    try {
      val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      manager.cancel(NOTIFICATION_ID)
    } catch (_: Exception) {
    }
    isForeground = false
    isRunning = false
    stopSelf()
  }

  private fun acquireLocks() {
    try {
      if (wakeLock == null) {
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MusicX::DownloadWakeLock").apply {
          setReferenceCounted(false)
        }
      }
      if (wakeLock?.isHeld == false) {
        // Safety cap: 4 hours max per acquire, refreshed on each progress update
        wakeLock?.acquire(4 * 60 * 60 * 1000L)
      }
    } catch (e: Exception) {
      Log.w(TAG, "Unable to acquire download WakeLock", e)
    }

    try {
      if (wifiLock == null) {
        val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        val lockMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          WifiManager.WIFI_MODE_FULL_LOW_LATENCY
        } else {
          @Suppress("DEPRECATION")
          WifiManager.WIFI_MODE_FULL_HIGH_PERF
        }
        wifiLock = wm.createWifiLock(lockMode, "MusicX::DownloadWifiLock").apply {
          setReferenceCounted(false)
        }
      }
      if (wifiLock?.isHeld == false) {
        wifiLock?.acquire()
      }
    } catch (e: Exception) {
      Log.w(TAG, "Unable to acquire download WifiLock", e)
    }
  }

  private fun releaseLocks() {
    try {
      if (wakeLock?.isHeld == true) {
        wakeLock?.release()
      }
    } catch (_: Exception) {
    }
    try {
      if (wifiLock?.isHeld == true) {
        wifiLock?.release()
      }
    } catch (_: Exception) {
    }
  }

  companion object {
    private const val TAG = "MusicXDownloadService"
    const val CHANNEL_ID = "musicx_downloads_channel"
    const val NOTIFICATION_ID = 41002
    const val ACTION_START_OR_UPDATE = "com.musicx.background.ACTION_START_OR_UPDATE"
    const val ACTION_STOP = "com.musicx.background.ACTION_STOP"
    const val EXTRA_TITLE = "title"
    const val EXTRA_TEXT = "text"
    const val EXTRA_PROGRESS = "progress"
    const val EXTRA_MAX = "max"
    const val EXTRA_INDETERMINATE = "indeterminate"

    @Volatile
    var isRunning: Boolean = false

    fun createNotificationChannelIfNeeded(context: Context) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (manager.getNotificationChannel(CHANNEL_ID) == null) {
          val channel = NotificationChannel(
            CHANNEL_ID,
            "Offline Downloads",
            NotificationManager.IMPORTANCE_LOW
          ).apply {
            description = "Shows progress while MusicX downloads albums and files in the background"
            setShowBadge(false)
            enableVibration(false)
            setSound(null, null)
          }
          manager.createNotificationChannel(channel)
        }
      }
    }

    fun buildNotification(
      context: Context,
      title: String,
      text: String,
      progress: Int,
      max: Int,
      indeterminate: Boolean
    ): Notification {
      val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
      val contentIntent = launchIntent?.let {
        PendingIntent.getActivity(
          context,
          0,
          it,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
      }

      val builder = NotificationCompat.Builder(context, CHANNEL_ID)
        .setSmallIcon(android.R.drawable.stat_sys_download)
        .setContentTitle(title)
        .setContentText(text)
        .setCategory(NotificationCompat.CATEGORY_PROGRESS)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setSilent(true)
        .setShowWhen(false)
        .setProgress(max.coerceAtLeast(1), progress.coerceIn(0, max.coerceAtLeast(1)), indeterminate)

      contentIntent?.let { builder.setContentIntent(it) }
      return builder.build()
    }

    fun postNotification(context: Context, notification: Notification) {
      try {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.notify(NOTIFICATION_ID, notification)
      } catch (_: Exception) {
      }
    }

    fun updateNotificationInPlace(
      context: Context,
      title: String,
      text: String,
      progress: Int,
      max: Int,
      indeterminate: Boolean
    ) {
      createNotificationChannelIfNeeded(context)
      postNotification(context, buildNotification(context, title, text, progress, max, indeterminate))
    }
  }
}

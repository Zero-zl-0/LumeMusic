package com.lumemusic.player

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import android.webkit.WebView
import androidx.core.content.ContextCompat
import app.tauri.plugin.Invoke
import org.json.JSONObject
import java.lang.ref.WeakReference

/** Runs in the app process. No Activity, WebView or plugin is owned by the service. */
class PlaybackService : Service() {
  companion object {
    private const val CHANNEL_ID = "lume_playback"
    private const val NOTIFICATION_ID = 1001
    private const val BEGIN = "com.lumemusic.player.BEGIN"
    private const val PLAY = "com.lumemusic.player.PLAY"
    private const val PAUSE = "com.lumemusic.player.PAUSE"
    private const val NEXT = "com.lumemusic.player.NEXT"
    private const val PREVIOUS = "com.lumemusic.player.PREVIOUS"
    private const val DISMISS = "com.lumemusic.player.DISMISS"
    private const val STOP = "com.lumemusic.player.STOP"
    private val main = Handler(Looper.getMainLooper())
    private val waiting = mutableListOf<Pair<AudioCommandArgs, Invoke>>()
    private var web = WeakReference<WebView>(null)
    private var service: PlaybackService? = null

    fun attach(view: WebView) { web = WeakReference(view) }

    fun detach(view: WebView?) {
      if (web.get() === view) web.clear()
    }

    fun updateLyrics(value: String) {
      service?.let {
        if (it.lyric != value) {
          it.lyric = value
          it.refresh()
        }
      }
    }

    fun artwork(id: String, encoded: String) {
      val owner = service ?: return
      if (owner.audio.track?.id != id || encoded.length > 524288) return
      val bytes = Base64.decode(encoded, Base64.DEFAULT)
      val dimensions = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeByteArray(bytes, 0, bytes.size, dimensions)
      if (dimensions.outWidth !in 1..512 || dimensions.outHeight !in 1..512) return
      val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return
      owner.art = if (bitmap.width > 256) Bitmap.createScaledBitmap(bitmap, 256, 256, true) else bitmap
      owner.refresh()
    }

    // All entry points are dispatched on the main looper. A pending start
    // holds the invocation only until Android creates the service.
    fun command(context: Context, args: AudioCommandArgs, invoke: Invoke) {
      val active = service
      if (active != null) {
        active.execute(args, invoke)
        return
      }
      if (args.action != "begin" && args.action != "prepare" &&
        !(args.action == "idle" && waiting.isNotEmpty())) {
        if (args.action == "resume" || args.action == "start") invoke.reject("原生音频恢复失败")
        else invoke.resolveObject("null")
        return
      }
      val request = args to invoke
      if (waiting.isEmpty()) {
        ContextCompat.startForegroundService(context, Intent(context, PlaybackService::class.java).setAction(BEGIN))
      }
      waiting.add(request)
      main.postDelayed({
        if (waiting.remove(request)) invoke.reject("播放服务启动超时")
      }, 4000L)
    }

    private fun event(name: String, detail: JSONObject) {
      val view = web.get()?.takeIf { it.isAttachedToWindow } ?: return
      // Only fixed action names, native state and opaque playback IDs are sent.
      runCatching {
        view.evaluateJavascript(
          "window.dispatchEvent(new CustomEvent('$name',{detail:$detail}))", null,
        )
      }
    }
  }

  private val handler = Handler(Looper.getMainLooper())
  private lateinit var session: MediaSession
  private lateinit var audio: AndroidAudio
  private lateinit var launch: PendingIntent
  private lateinit var manager: NotificationManager
  private lateinit var sound: AudioManager
  private val attributes = AudioAttributes.Builder()
    .setUsage(AudioAttributes.USAGE_MEDIA)
    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
    .build()
  private var foreground = false
  private var focused = false
  private var resumeId: String? = null
  private var title = "LumeMusic"
  private var displayedId: String? = null
  private var art: Bitmap? = null
  private var lyric = ""
  private var queue = ""
  private var pendingPlay = false
  private var closed = false
  private val retire = Runnable {
    if (!audio.playing && resumeId == null) {
      stopForeground(STOP_FOREGROUND_DETACH)
      foreground = false
      if (audio.track == null) stopSelf()
    }
  }
  private val noisy = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (intent.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) {
        interruption("unplug")
        transport(PAUSE)
      }
    }
  }
  private fun interruption(reason: String) {
    event("lume-audio-interruption", JSONObject().put("reason", reason))
  }

  private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
    if (!closed && focused) {
      when (change) {
        AudioManager.AUDIOFOCUS_GAIN -> {
          audio.duck(false)
          val id = resumeId
          resumeId = null
          if (id != null && id == audio.track?.id) {
            interruption("gain")
            transport(PLAY)
          }
        }
        // Android 8+ normally handles this itself. Older systems and some
        // devices call us directly when a notification only needs ducking.
        AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> audio.duck(true)
        AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> {
          if (audio.playing) {
            interruption("transient")
            resumeId = audio.track?.id
            runCatching { audio.pause() }.onFailure { resumeId = null }
          }
        }
        AudioManager.AUDIOFOCUS_LOSS -> {
          interruption("loss")
          transport(PAUSE)
        }
      }
    }
  }

  private val focusRequest by lazy {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
      AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
        .setAudioAttributes(attributes)
        .setWillPauseWhenDucked(false)
        .setOnAudioFocusChangeListener(focusListener, handler)
        .build()
    else null
  }

  @Suppress("DEPRECATION")
  override fun onCreate() {
    super.onCreate()
    manager = requireNotNull(getSystemService(NotificationManager::class.java))
    sound = requireNotNull(getSystemService(AudioManager::class.java))
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(CHANNEL_ID, "音乐播放", NotificationManager.IMPORTANCE_LOW)
      channel.description = "控制音乐播放，显示专辑封面和歌词"
      channel.setShowBadge(false)
      manager.createNotificationChannel(channel)
    }
    launch = PendingIntent.getActivity(
      this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    audio = AndroidAudio(this, attributes, ::beforePlay, ::changed)
    session = MediaSession(this, "LumeMusic").apply {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
        setFlags(MediaSession.FLAG_HANDLES_MEDIA_BUTTONS or MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS)
      }
      setSessionActivity(launch)
      setPlaybackToLocal(attributes)
      setCallback(object : MediaSession.Callback() {
        override fun onPlay() = transport(PLAY)
        override fun onPause() = transport(PAUSE)
        override fun onStop() = transport(STOP)
        override fun onSkipToNext() = transport(NEXT)
        override fun onSkipToPrevious() = transport(PREVIOUS)
        override fun onSeekTo(pos: Long) = transport("seek", pos)
      }, handler)
    }
    ContextCompat.registerReceiver(this, noisy, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
      ContextCompat.RECEIVER_NOT_EXPORTED)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val action = intent?.action
    if (action == BEGIN) {
      val pending = waiting.toList()
      waiting.clear()
      try {
        promote()
      } catch (error: RuntimeException) {
        pending.forEach { it.second.reject("无法启动前台播放服务") }
        Log.w("LumeMusic", "Media foreground service unavailable", error)
        stopSelf()
        return START_NOT_STICKY
      }
      service = this
      scheduleIdle()
      pending.forEach { execute(it.first, it.second) }
    } else if (service !== this) {
      // A stale PendingIntent after process death must never start music.
      stopSelf()
    } else if (action != null) transport(action)
    return START_NOT_STICKY
  }

  private fun execute(args: AudioCommandArgs, invoke: Invoke) {
    try {
      when (args.action) {
        "prepare" -> {
          scheduleIdle()
          audio.prepare(args, invoke)
          return
        }
        "release" -> audio.release(args.id)
        "idle" -> {
          pendingPlay = false
          if (audio.track == null) {
            handler.removeCallbacks(retire)
            handler.postDelayed(retire, 1000L)
          }
        }
        "begin" -> {
          pendingPlay = true
          if (audio.track == null) title = args.title?.takeIf { it.isNotBlank() } ?: "LumeMusic"
          promote()
          scheduleIdle()
          refresh()
        }
        "restore" -> {
          val info = audio.snapshot()
          val json = audio.track?.trackJson
          // A new WebView has no references to the old prefetch requests.
          // It will schedule its own once it adopts the current decoder.
          if (info != null) audio.clearPrepared()
          invoke.resolveObject(if (info == null || json == null) "null"
            else JSONObject().put("state", info).put("track", json).put("queue", queue).toString())
          return
        }
        "queue" -> queue = args.trackJson?.takeIf { it.length <= 1_500_000 }.orEmpty()
        "start" -> {
          pendingPlay = false
          audio.start(args.id, ((args.position ?: 0.0) * 1000).toInt(),
            ((args.fade ?: 0.0) * 1000).toLong(), (args.volume ?: 1.0).toFloat().coerceIn(0f, 1f))
        }
        "status" -> Unit
        "pause" -> if (args.id == audio.track?.id || args.id == audio.track?.after) pause()
        else -> if (args.id == audio.track?.id) {
          when (args.action) {
            "resume" -> audio.resume()
            "seek" -> audio.seek(((args.position ?: 0.0) * 1000).toInt())
            "volume" -> audio.volume((args.volume ?: 1.0).toFloat().coerceIn(0f, 1f))
            "loop" -> audio.loop(args.looping == true)
            else -> error("不支持的音频操作")
          }
        }
      }
      invoke.resolveObject(audio.snapshot()?.toString() ?: "null")
    } catch (error: Exception) {
      if (!audio.playing) {
        abandonFocus()
        scheduleIdle()
      }
      invoke.reject(error.message ?: "原生音频操作失败")
    }
  }

  private fun transport(action: String, position: Long = 0) {
    if (closed) return
    try {
      when (action) {
        PLAY -> audio.resume()
        PAUSE -> {
          pause()
          // Cancel an in-flight track switch as well as the live decoder.
          if (pendingPlay) remote("pause")
        }
        NEXT -> if (!audio.playing || !audio.advance(120)) remote("next")
        PREVIOUS -> remote("previous")
        "seek" -> audio.seek(position.coerceIn(0L, audio.duration.toLong()).toInt())
        DISMISS -> if (!audio.playing) stopSelf()
        STOP -> {
          pause()
          remote("pause")
          stopSelf()
        }
      }
    } catch (_: Exception) {
      if (action == PLAY) remote("play")
      if (!audio.playing) scheduleIdle()
    }
  }

  private fun remote(action: String) {
    event("lume-media-command", JSONObject().put("action", action))
  }

  private fun pause() {
    resumeId = null
    audio.pause()
    abandonFocus()
    scheduleIdle()
  }

  @Suppress("DEPRECATION")
  private fun beforePlay() {
    promote()
    resumeId = null
    if (focused) return
    val result = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
      sound.requestAudioFocus(requireNotNull(focusRequest))
    else sound.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
    check(result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) { "未取得音频焦点" }
    focused = true
  }

  @Suppress("DEPRECATION")
  private fun abandonFocus() {
    if (!focused) return
    focused = false
    resumeId = null
    audio.duck(false)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
      sound.abandonAudioFocusRequest(requireNotNull(focusRequest))
    else sound.abandonAudioFocus(focusListener)
  }

  private fun changed() {
    val id = audio.track?.id
    if (audio.failed || resumeId != id) resumeId = null
    if (id != displayedId) {
      displayedId = id
      art = null
      lyric = ""
    }
    if (!audio.playing && resumeId == null) abandonFocus()
    scheduleIdle()
    refresh()
    audio.snapshot()?.let { event("lume-audio-state", it) }
  }

  private fun scheduleIdle() {
    handler.removeCallbacks(retire)
    if (!audio.playing && resumeId == null) handler.postDelayed(retire, 60_000)
  }

  private fun promote() {
    if (foreground) return
    val notification = notification()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
      startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
    else startForeground(NOTIFICATION_ID, notification)
    foreground = true
  }

  private fun refresh() {
    if (closed) return
    val item = audio.track
    val state = when {
      item == null -> PlaybackState.STATE_BUFFERING
      audio.playing -> PlaybackState.STATE_PLAYING
      else -> PlaybackState.STATE_PAUSED
    }
    val actions = PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or
      PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_SKIP_TO_NEXT or
      PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_SEEK_TO or PlaybackState.ACTION_STOP
    session.setPlaybackState(PlaybackState.Builder()
      .setState(state, audio.position.toLong(), if (audio.playing) 1f else 0f, SystemClock.elapsedRealtime())
      .setActions(if (item == null) PlaybackState.ACTION_STOP else actions)
      .build())
    val meta = MediaMetadata.Builder()
      .putString(MediaMetadata.METADATA_KEY_TITLE, item?.title ?: title)
      .putString(MediaMetadata.METADATA_KEY_ARTIST, item?.artist.orEmpty())
      .putString(MediaMetadata.METADATA_KEY_ALBUM, item?.album.orEmpty())
      .putString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE, item?.title ?: title)
      .putString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE, subtitle())
      .putLong(MediaMetadata.METADATA_KEY_DURATION, audio.duration.toLong())
    art?.let { meta.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, it) }
    session.setMetadata(meta.build())
    session.isActive = item != null
    try {
      manager.notify(NOTIFICATION_ID, notification())
    } catch (_: SecurityException) {
      Log.w("LumeMusic", "System blocked the media notification update")
    }
  }

  private fun subtitle() = lyric.ifBlank { audio.track?.artist ?: "正在加载音乐" }

  private fun pending(action: String): PendingIntent = PendingIntent.getService(
    this, 0, Intent(this, PlaybackService::class.java).setAction(action),
    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
  )

  @Suppress("DEPRECATION")
  private fun notification(): Notification {
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
      Notification.Builder(this, CHANNEL_ID) else Notification.Builder(this)
    builder.setSmallIcon(R.drawable.ic_stat_music)
      .setContentTitle(audio.track?.title ?: title)
      .setContentText(subtitle())
      .setContentIntent(launch)
      .setDeleteIntent(pending(DISMISS))
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setOnlyAlertOnce(true)
      .setCategory(Notification.CATEGORY_TRANSPORT)
      .setOngoing(audio.playing)
      .setShowWhen(false)
    art?.let { builder.setLargeIcon(it) }
    val style = Notification.MediaStyle().setMediaSession(session.sessionToken)
    if (audio.track != null) {
      builder.addAction(android.R.drawable.ic_media_previous, "上一首", pending(PREVIOUS))
      if (audio.playing) builder.addAction(android.R.drawable.ic_media_pause, "暂停", pending(PAUSE))
      else builder.addAction(android.R.drawable.ic_media_play, "播放", pending(PLAY))
      builder.addAction(android.R.drawable.ic_media_next, "下一首", pending(NEXT))
      style.setShowActionsInCompactView(0, 1, 2)
    }
    return builder.setStyle(style).build()
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    if (!audio.playing && resumeId == null) stopSelf()
    super.onTaskRemoved(rootIntent)
  }

  override fun onDestroy() {
    closed = true
    if (service === this) service = null
    handler.removeCallbacksAndMessages(null)
    unregisterReceiver(noisy)
    abandonFocus()
    session.isActive = false
    session.release()
    audio.destroy()
    stopForeground(STOP_FOREGROUND_REMOVE)
    manager.cancel(NOTIFICATION_ID)
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null
}

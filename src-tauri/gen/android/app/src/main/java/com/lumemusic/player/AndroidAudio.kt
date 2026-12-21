package com.lumemusic.player

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import app.tauri.annotation.InvokeArg
import app.tauri.plugin.Invoke
import org.json.JSONObject
import java.io.FileInputStream

@InvokeArg
class AudioCommandArgs {
  lateinit var action: String
  lateinit var id: String
  var path: String? = null
  var size: Long? = null
  var title: String? = null
  var artist: String? = null
  var album: String? = null
  var trackJson: String? = null
  var after: String? = null
  var expected: Double? = null
  var preview: Boolean? = null
  var position: Double? = null
  var volume: Double? = null
  var fade: Double? = null
  var looping: Boolean? = null
}

// All player transitions and callbacks run on the main looper. StreamSource
// performs network reads only on the media extractor's threads.
internal class AndroidAudio(
  private val context: Context,
  private val attributes: AudioAttributes,
  private val beforePlay: () -> Unit,
  private val changed: () -> Unit,
) {
  private class Item(val args: AudioCommandArgs, val player: MediaPlayer) {
    var source: StreamSource? = null
    var duration = 0
    var preparing: Invoke? = null
    var timeout: Runnable? = null

    fun release() {
      // Unblock any in-flight read before releasing the decoder.
      source?.close()
      player.release()
    }
  }

  private val handler = Handler(Looper.getMainLooper())
  private val prepared = mutableMapOf<String, Item>()
  private var current: Item? = null
  private var outgoing: Item? = null
  private var queued: Item? = null
  private var fadeStart = 0L
  private var fadeLength = 0L
  private var volume = 1f
  private var ducked = false
  private var ended = false
  private var problem = ""
  private var revision = 0L
  private var lastPosition = 0
  private var seeking: Int? = null
  private var looping = false
  var playing = false
    private set
  val track get() = current?.args
  val failed get() = problem.isNotEmpty()
  val duration get() = current?.duration ?: 0
  val position: Int get() {
    if (ended) return duration
    seeking?.let { return it }
    rememberPosition()
    return lastPosition
  }

  private fun rememberPosition() {
    if (problem.isEmpty() && seeking == null && !ended) {
      current?.let { item ->
        val ms = runCatching { item.player.currentPosition }.getOrNull()
        if (ms != null && ms in 0..duration) lastPosition = ms
      }
    }
  }

  // Background WebViews stop polling. Keep a recent recovery point even if
  // the next MediaPlayer callback puts the decoder into its error state.
  private val checkpoint = object : Runnable {
    override fun run() {
      if (!playing) return
      rememberPosition()
      handler.postDelayed(this, 1000L)
    }
  }

  private fun setRunning(value: Boolean) {
    playing = value
    handler.removeCallbacks(checkpoint)
    if (value) handler.postDelayed(checkpoint, 1000L)
  }

  private fun interrupted(failure: String) {
    problem = failure
    setRunning(false)
    stopFade()
    handler.removeCallbacks(transition)
    changed()
  }

  private fun discard(item: Item, reason: String) {
    prepared.remove(item.args.id)
    if (queued === item) {
      queued = null
      handler.removeCallbacks(transition)
    }
    item.timeout?.let { handler.removeCallbacks(it) }
    item.preparing?.reject(reason)
    item.preparing = null
    item.release()
  }

  fun prepare(args: AudioCommandArgs, invoke: Invoke) {
    check(prepared.size < 4 && !prepared.containsKey(args.id) && track?.id != args.id) {
      "原生音频缓存不可用"
    }
    val player = MediaPlayer()
    val item = Item(args, player)
    item.preparing = invoke
    prepared[args.id] = item
    try {
      player.setAudioAttributes(attributes)
      player.setWakeMode(context, PowerManager.PARTIAL_WAKE_LOCK)
      val path = args.path
      if (path != null) {
        FileInputStream(path).use { player.setDataSource(it.fd) }
      } else {
        val source = StreamSource(args.id, requireNotNull(args.size))
        item.source = source
        player.setDataSource(source)
      }
      player.setOnErrorListener { _, what, extra ->
        val failure = when {
          what == MediaPlayer.MEDIA_ERROR_SERVER_DIED -> "reset"
          item.source?.failed == true || (item.source != null &&
            (extra == MediaPlayer.MEDIA_ERROR_IO || extra == MediaPlayer.MEDIA_ERROR_TIMED_OUT)) -> "stream"
          else -> "decode"
        }
        when {
          current === item -> interrupted(failure)
          prepared[args.id] === item -> discard(item, when (failure) {
            "stream" -> "音频分段读取失败"
            "reset" -> "系统音频服务已重置"
            else -> "原生音频解码失败"
          })
          outgoing === item -> stopFade()
        }
        true
      }
      player.setOnSeekCompleteListener {
        if (current === item && problem.isEmpty()) {
          seeking = null
          schedule()
          changed()
        }
      }
      player.setOnCompletionListener {
        if (current === item && playing && problem.isEmpty()) {
          // Some extractors translate a failed read into an early EOF.
          if (item.source?.failed == true && lastPosition + 3000 < duration) {
            interrupted("stream")
            return@setOnCompletionListener
          }
          setRunning(false)
          ended = true
          stopFade()
          if (!advance()) changed()
        }
      }
      player.setOnPreparedListener {
        if (prepared[args.id] !== item) return@setOnPreparedListener
        item.timeout?.let { handler.removeCallbacks(it) }
        item.timeout = null
        item.duration = runCatching { player.duration }.getOrDefault(0)
        val expected = args.expected ?: 0.0
        if (item.duration <= 0) {
          discard(item, "音频时长无效")
        } else if (args.preview != true && expected > 35 && item.duration < (expected - 3) * 1000) {
          discard(item, "音频仅含试听片段")
        } else {
          if (args.after != null && args.after == track?.id && !ended) {
            queued = item
            schedule()
          }
          item.preparing?.resolveObject("null")
          item.preparing = null
        }
      }
      val timeout = Runnable {
        if (prepared[args.id] === item && item.preparing != null) discard(item, "原生音频响应超时")
      }
      item.timeout = timeout
      handler.postDelayed(timeout, 12000)
      player.prepareAsync()
    } catch (_: Exception) {
      discard(item, "原生音频解码准备失败")
    }
  }

  fun release(id: String) {
    prepared[id]?.let { discard(it, "已取消预载") }
  }

  fun clearPrepared() {
    prepared.values.toList().forEach { discard(it, "已取消预载") }
  }

  private fun setGain(item: Item?, gain: Float) {
    val level = if (ducked) gain * 0.2f else gain
    runCatching { item?.player?.setVolume(level, level) }
  }

  fun duck(enabled: Boolean) {
    if (ducked == enabled) return
    ducked = enabled
    if (outgoing == null && problem.isEmpty()) setGain(current, volume)
  }

  private val fadeStep = object : Runnable {
    override fun run() {
      val progress = ((SystemClock.elapsedRealtime() - fadeStart).toFloat() / fadeLength).coerceIn(0f, 1f)
      setGain(current, volume * progress)
      setGain(outgoing, volume * (1f - progress))
      if (progress >= 1f) stopFade() else handler.postDelayed(this, 32L)
    }
  }

  private fun stopFade() {
    handler.removeCallbacks(fadeStep)
    outgoing?.release()
    outgoing = null
    if (problem.isEmpty()) setGain(current, volume)
  }

  private val transition = Runnable {
    if (playing && !looping && queued != null) {
      val left = duration - position
      if (left > fadeMillis() + 100) schedule() else advance(left.coerceAtLeast(0).toLong())
    }
  }

  private fun fadeMillis() = ((queued?.args?.fade ?: 0.0).coerceIn(0.0, 6.0) * 1000).toLong()

  private fun schedule() {
    handler.removeCallbacks(transition)
    val fade = fadeMillis()
    if (playing && !looping && fade > 0 && duration > 2 * fade) {
      handler.postDelayed(transition, (duration - position - fade).coerceAtLeast(1L))
    }
  }

  fun advance(fade: Long = 0): Boolean {
    val next = queued ?: return false
    return runCatching { start(next.args.id, 0, fade, volume) }.isSuccess
  }

  fun start(id: String, offset: Int, fade: Long, level: Float) {
    if (track?.id == id) return // WebView acknowledging a native transition
    val item = prepared[id]?.takeIf { it.preparing == null } ?: error("预载音频已释放")
    beforePlay()
    val old = current
    val overlap = if (playing) fade.coerceIn(0, 6000) else 0L
    val start = offset.coerceIn(0, item.duration - 1)
    setGain(item, if (overlap > 0) 0f else level)
    if (start > 0) seekPlayer(item, start)
    item.player.start()
    stopFade()
    handler.removeCallbacks(transition)
    prepared.remove(id)
    current = item
    queued = null
    volume = level
    looping = false
    problem = ""
    ended = false
    lastPosition = start
    seeking = start.takeIf { it > 0 }
    setRunning(true)
    if (overlap > 0 && old != null) {
      outgoing = old
      fadeLength = overlap
      fadeStart = SystemClock.elapsedRealtime()
      fadeStep.run()
    } else old?.release()
    changed()
  }

  fun pause() {
    handler.removeCallbacks(transition)
    stopFade()
    if (!playing) return
    current?.player?.pause()
    setRunning(false)
    changed()
  }

  fun resume() {
    if (playing) return
    val item = current ?: error("预载音频已释放")
    check(problem.isEmpty()) { "原生音频恢复失败" }
    beforePlay()
    if (ended) seekPlayer(item, 0)
    item.player.start()
    ended = false
    setRunning(true)
    schedule()
    changed()
  }

  private fun seekPlayer(item: Item, target: Int) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
      item.player.seekTo(target.toLong(), MediaPlayer.SEEK_CLOSEST)
    else item.player.seekTo(target)
  }

  fun seek(ms: Int) {
    val item = current ?: return
    if (problem.isNotEmpty()) return
    val target = ms.coerceIn(0, item.duration - 1)
    seekPlayer(item, target)
    ended = false
    seeking = target
    stopFade()
    schedule()
    changed()
  }

  fun loop(enabled: Boolean) {
    looping = enabled
    current?.player?.isLooping = enabled
    schedule()
  }

  fun volume(level: Float) {
    volume = level
    if (outgoing == null) setGain(current, level)
  }

  fun snapshot(): JSONObject? {
    val args = track ?: return null
    return JSONObject()
      .put("id", args.id).put("after", args.after.orEmpty()).put("revision", ++revision)
      .put("duration", duration / 1000.0).put("position", position / 1000.0)
      .put("playing", playing).put("ended", ended).put("problem", problem)
  }

  fun destroy() {
    handler.removeCallbacksAndMessages(null)
    clearPrepared()
    outgoing?.release()
    current?.release()
    outgoing = null
    current = null
    playing = false
  }
}

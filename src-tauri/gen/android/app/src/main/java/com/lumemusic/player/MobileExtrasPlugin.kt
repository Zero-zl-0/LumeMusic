package com.lumemusic.player

import android.Manifest
import android.app.Activity
import android.app.DownloadManager
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import org.json.JSONObject
import org.json.JSONTokener
import java.io.File
import java.io.FileInputStream

@InvokeArg
class PlatformOpenArgs {
  lateinit var platform: String
  lateinit var url: String
  var title: String = "LumeMusic"
  var home: String = ""
  var host: String = ""
  var domains: List<String> = emptyList()
}

@InvokeArg
class PlatformLoginArgs {
  lateinit var platform: String
  var home: String = ""
  var host: String = ""
  var domains: List<String> = emptyList()
  var title: String = "LumeMusic"
  var script: String = ""
  var poll: String = ""
  var timeoutMs: Int = 15000
  var restore: Boolean = false
}

@InvokeArg
class PlatformDailyArgs {
  lateinit var platform: String
  var home: String = ""
  var host: String = ""
  var domains: List<String> = emptyList()
  var title: String = "LumeMusic"
  var script: String = ""
  var poll: String = ""
  var timeoutMs: Int = 25000
}

@InvokeArg
class PlatformListsArgs {
  lateinit var platform: String
  var script: String = ""
}

@InvokeArg
class PublishFileArgs {
  lateinit var path: String
  lateinit var name: String
  var mime: String = "application/octet-stream"
}

@InvokeArg
class InstallApkArgs {
  lateinit var path: String
}

@InvokeArg
class ArtworkArgs {
  var trackId: String = ""
  var album: String = ""
  var duration: Double = 0.0
  var elapsed: Double = 0.0
  var rate: Double = 1.0
  var artwork: String? = null
}

@InvokeArg
class PlaybackStateArgs {
  var playing: Boolean = false
  var title: String = ""
  var artist: String = ""
  var details: ArtworkArgs? = null
}

@InvokeArg
class LyricStateArgs {
  var text: String = ""
}

@TauriPlugin
class MobileExtrasPlugin(private val activity: Activity) : Plugin(activity) {
  private val handler = Handler(Looper.getMainLooper())
  private val views = mutableMapOf<String, PlatformView>()
  private var shown: String? = null

  private class PlatformView(
    val platform: String,
    val container: FrameLayout,
    val title: TextView,
    val web: WebView,
    var home: String,
    var host: String,
    var domains: List<String>,
  ) {
    var readyHost: String? = null
    var loginPrompted = false
  }

  private var player: WebView? = null
  private var previousInsets = ""

  // Older Android WebViews don't expose CSS safe-area-insets. Pass only the
  // overlap with the player, so insets already applied by its parent aren't doubled.
  private fun updatePlayerInsets(web: WebView) {
    if (web.width == 0 || web.height == 0) return
    val insets = ViewCompat.getRootWindowInsets(web) ?: return
    val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
    val loc = IntArray(2)
    web.getLocationInWindow(loc)
    val density = web.resources.displayMetrics.density
    val values = listOf(
      bars.top - loc[1],
      bars.right - (web.rootView.width - web.width - loc[0]),
      bars.bottom - (web.rootView.height - web.height - loc[1]),
      bars.left - loc[0],
    ).map { (it.coerceAtLeast(0) / density).toInt() }
    val signature = values.joinToString(",")
    if (previousInsets == signature) return
    previousInsets = signature
    web.evaluateJavascript(
      "['top','right','bottom','left'].forEach((side,i)=>document.documentElement.style.setProperty('--inset-'+side,[$signature][i]+'px'))",
      null,
    )
  }

  override fun load(webView: WebView) {
    player = webView
    webView.post {
      PlaybackService.attach(webView)
      backCallback.isEnabled = true
      webView.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> updatePlayerInsets(webView) }
      updatePlayerInsets(webView)
    }
  }

  override fun onWebViewHistoryChanged(webView: WebView) {
    previousInsets = ""
    webView.post { updatePlayerInsets(webView) }
  }

  private val backCallback =
    object : OnBackPressedCallback(false) {
      override fun handleOnBackPressed() {
        val overlay = shown
        if (overlay != null) {
          hide(overlay)
          return
        }
        val web = player ?: return
        web.evaluateJavascript(
          "window.dispatchEvent(new Event('lume-back',{cancelable:true}))"
        ) { unhandled ->
          if (unhandled == "true" && shown == null && !activity.isFinishing) {
            activity.moveTaskToBack(true)
          }
        }
      }
    }

  init {
    (activity as? AppCompatActivity)?.onBackPressedDispatcher?.addCallback(backCallback)
  }

  private fun dp(value: Int): Int = (value * activity.resources.displayMetrics.density).toInt()

  private fun hostOf(url: String?): String? {
    if (url.isNullOrBlank()) return null
    return try {
      Uri.parse(url).host
    } catch (_: Exception) {
      null
    }
  }

  private fun allowedHost(host: String?, domains: List<String>): Boolean {
    if (host.isNullOrBlank()) return false
    return domains.any { host == it || host.endsWith(".$it") }
  }

  private fun ensure(
    platform: String,
    title: String,
    home: String,
    host: String,
    domains: List<String>,
  ): PlatformView {
    views[platform]?.let { existing ->
      existing.home = home
      existing.host = host
      existing.domains = domains
      existing.title.text = title
      return existing
    }
    val container = FrameLayout(activity)
    val bar = LinearLayout(activity).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setBackgroundColor(0xff17192c.toInt())
    }
    val back = TextView(activity).apply {
      text = "‹ 返回"
      textSize = 17f
      setTextColor(0xffffffff.toInt())
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(16), 0, dp(16), 0)
      setOnClickListener { hide(platform) }
    }
    val titleView = TextView(activity).apply {
      text = title
      textSize = 15f
      setTextColor(0xffffffff.toInt())
      gravity = Gravity.CENTER_VERTICAL
      maxLines = 1
      ellipsize = android.text.TextUtils.TruncateAt.END
    }
    bar.addView(back, LinearLayout.LayoutParams(dp(76), LinearLayout.LayoutParams.MATCH_PARENT))
    bar.addView(titleView, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f))

    val web = WebView(activity)
    val viewport = PlatformView(platform, container, titleView, web, home, host, domains)
    web.settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      databaseEnabled = true
      loadsImagesAutomatically = true
      mediaPlaybackRequiresUserGesture = false
      javaScriptCanOpenWindowsAutomatically = true
      setSupportMultipleWindows(false)
      userAgentString =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36"
      mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
      cacheMode = WebSettings.LOAD_DEFAULT
    }
    CookieManager.getInstance().apply {
      setAcceptCookie(true)
      setAcceptThirdPartyCookies(web, true)
    }
    web.webChromeClient = WebChromeClient()
    web.webViewClient =
      object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
          val url = request?.url ?: return true
          if (url.scheme != "https") return true
          return !allowedHost(url.host, viewport.domains)
        }

        override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
          viewport.readyHost = null
        }

        override fun onPageFinished(view: WebView?, url: String?) {
          viewport.readyHost = hostOf(url)
        }
      }

    container.addView(bar, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, dp(52)))
    container.addView(
      web,
      FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.MATCH_PARENT,
      ).apply { topMargin = dp(52) },
    )
    ViewCompat.setOnApplyWindowInsetsListener(container) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
      view.setPadding(0, bars.top, 0, bars.bottom)
      insets
    }
    container.visibility = View.INVISIBLE
    activity.addContentView(
      container,
      FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.MATCH_PARENT,
      ),
    )
    views[platform] = viewport
    return viewport
  }

  private fun show(platform: String) {
    val viewport = views[platform] ?: return
    viewport.container.visibility = View.VISIBLE
    viewport.container.bringToFront()
    shown = platform
    backCallback.isEnabled = true
  }

  private fun hide(platform: String) {
    views[platform]?.container?.visibility = View.INVISIBLE
    if (shown == platform) {
      shown = null
      backCallback.isEnabled = player != null
    }
  }

  private fun waitReady(
    viewport: PlatformView,
    host: String,
    timeoutMs: Long,
    onReady: () -> Unit,
    onError: (String) -> Unit,
  ) {
    val deadline = SystemClock.uptimeMillis() + timeoutMs
    fun check() {
      if (hostOf(viewport.web.url) == host && viewport.readyHost == host) {
        onReady()
        return
      }
      if (SystemClock.uptimeMillis() >= deadline) {
        onError("平台网页加载超时，请检查网络后重试")
        return
      }
      handler.postDelayed({ check() }, 200)
    }
    check()
  }

  private fun unwrap(raw: String?): String? {
    if (raw == null || raw == "null" || raw == "undefined") return null
    return try {
      val value = JSONTokener(raw).nextValue()
      if (value is String) value else raw
    } catch (_: Exception) {
      raw
    }
  }

  private fun poll(
    viewport: PlatformView,
    expression: String,
    timeoutMs: Long,
    invoke: Invoke,
    login: Boolean = false,
  ) {
    val deadline = SystemClock.uptimeMillis() + timeoutMs.coerceIn(1000L, 60000L)
    var finished = false
    fun tick() {
      if (finished) return
      viewport.web.evaluateJavascript(expression) { raw ->
        if (finished) return@evaluateJavascript
        val text = unwrap(raw)
        if (!text.isNullOrEmpty()) {
          finished = true
          if (login) notifyLogin(viewport, text)
          invoke.resolveObject(text)
        } else if (SystemClock.uptimeMillis() >= deadline) {
          finished = true
          invoke.reject("平台网页响应超时，请检查登录状态后重试")
        } else {
          handler.postDelayed({ tick() }, 250)
        }
      }
    }
    handler.postDelayed({ tick() }, 250)
  }

  private fun notifyLogin(viewport: PlatformView, text: String) {
    val logged = try {
      (JSONTokener(text).nextValue() as? JSONObject)?.optBoolean("logged")
    } catch (_: Exception) {
      null
    } ?: return
    if (!logged) {
      viewport.loginPrompted = false
      return
    }
    if (viewport.loginPrompted) return
    viewport.loginPrompted = true
    if (shown != viewport.platform || viewport.container.visibility != View.VISIBLE) return
    Toast.makeText(activity, "登录成功，可返回 LumeMusic", Toast.LENGTH_LONG).show()
  }

  private fun maybeLoggedIn(platform: String, host: String): Boolean {
    val cookies = CookieManager.getInstance().getCookie("https://$host/") ?: return false
    return when (platform) {
      "netease" -> Regex("(?:^|;\\s*)MUSIC_U=[^;]+").containsMatchIn(cookies)
      "qq" ->
        Regex("(?:^|;\\s*)(?:qm_keyst|qqmusic_key|musickey|uin|musicid)=[^;]+")
          .containsMatchIn(cookies)
      "kugou", "kuwo" -> cookies.isNotBlank()
      else -> false
    }
  }

  @Command
  fun openPlatform(invoke: Invoke) {
    activity.runOnUiThread {
      try {
        val args = invoke.parseArgs(PlatformOpenArgs::class.java)
        val viewport = ensure(args.platform, args.title, args.home, args.host, args.domains)
        viewport.web.loadUrl(args.url)
        show(args.platform)
        invoke.resolve()
      } catch (error: Exception) {
        invoke.reject(error.message ?: "无法打开平台网页")
      }
    }
  }

  @Command
  fun platformLogin(invoke: Invoke) {
    activity.runOnUiThread {
      try {
        val args = invoke.parseArgs(PlatformLoginArgs::class.java)
        val existing = views[args.platform]
        if (existing == null) {
          if (!args.restore || !maybeLoggedIn(args.platform, args.host)) {
            invoke.resolveObject("{\"logged\":false}")
            return@runOnUiThread
          }
          val viewport = ensure(args.platform, args.title, args.home, args.host, args.domains)
          viewport.web.loadUrl(args.home)
          waitReady(viewport, args.host, args.timeoutMs.toLong(), {
            viewport.web.evaluateJavascript("window.__lumeNativeToast = true; " + args.script) {}
            poll(viewport, args.poll, args.timeoutMs.toLong(), invoke, login = true)
          }, { invoke.reject(it) })
          return@runOnUiThread
        }
        if (hostOf(existing.web.url) != args.host) {
          invoke.reject("等待返回平台主页")
          return@runOnUiThread
        }
        existing.home = args.home
        existing.host = args.host
        existing.domains = args.domains
        existing.title.text = args.title
        waitReady(existing, args.host, args.timeoutMs.toLong(), {
          existing.web.evaluateJavascript("window.__lumeNativeToast = true; " + args.script) {}
          poll(existing, args.poll, args.timeoutMs.toLong(), invoke, login = true)
        }, { invoke.reject(it) })
      } catch (error: Exception) {
        invoke.reject(error.message ?: "暂时无法确认平台登录状态")
      }
    }
  }

  @Command
  fun platformDaily(invoke: Invoke) {
    activity.runOnUiThread {
      try {
        val args = invoke.parseArgs(PlatformDailyArgs::class.java)
        val existing = views[args.platform]
        var viewport = existing
        if (viewport == null) {
          viewport = ensure(args.platform, args.title, args.home, args.host, args.domains)
          viewport.web.loadUrl(args.home)
        } else {
          if (hostOf(viewport.web.url) != args.host) {
            invoke.reject("请先在平台网页完成登录并返回音乐页面")
            return@runOnUiThread
          }
          viewport.home = args.home
          viewport.host = args.host
          viewport.domains = args.domains
          viewport.title.text = args.title
        }
        val target = viewport!!
        waitReady(target, args.host, args.timeoutMs.toLong(), {
          target.web.evaluateJavascript(args.script) {}
          poll(target, args.poll, args.timeoutMs.toLong(), invoke)
        }, { invoke.reject(it) })
      } catch (error: Exception) {
        invoke.reject(error.message ?: "读取平台每日推荐失败")
      }
    }
  }

  @Command
  fun platformLists(invoke: Invoke) {
    activity.runOnUiThread {
      try {
        val args = invoke.parseArgs(PlatformListsArgs::class.java)
        val viewport = views[args.platform]
        if (viewport == null) {
          invoke.resolveObject("null")
          return@runOnUiThread
        }
        viewport.web.evaluateJavascript(args.script) { raw ->
          val text = unwrap(raw)
          if (text == null) invoke.reject("暂时无法读取当前页面") else invoke.resolveObject(text)
        }
      } catch (error: Exception) {
        invoke.reject(error.message ?: "暂时无法读取当前页面")
      }
    }
  }

  @Command
  fun publishFile(invoke: Invoke) {
    val source: String
    val name: String
    val mime: String
    try {
      val args = invoke.parseArgs(PublishFileArgs::class.java)
      source = args.path
      name = File(args.name).name
      mime = args.mime
    } catch (error: Exception) {
      invoke.reject(error.message ?: "文件参数无效")
      return
    }
    Thread {
      try {
        val target = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          val relative = Environment.DIRECTORY_DOWNLOADS + "/LumeMusic"
          val resolver = activity.contentResolver
          val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, name)
            put(MediaStore.Downloads.MIME_TYPE, mime)
            put(MediaStore.Downloads.RELATIVE_PATH, relative)
            put(MediaStore.Downloads.IS_PENDING, 1)
          }
          val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: throw IllegalStateException("无法创建下载文件")
          resolver.openOutputStream(uri)?.use { output ->
            FileInputStream(source).use { input -> input.copyTo(output) }
          } ?: throw IllegalStateException("无法写入下载文件")
          values.clear()
          values.put(MediaStore.Downloads.IS_PENDING, 0)
          resolver.update(uri, values, null, null)
          relative + "/" + name
        } else {
          val directory = File(
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
            "LumeMusic",
          )
          if (!directory.exists() && !directory.mkdirs()) throw IllegalStateException("无法创建下载目录")
          val file = File(directory, name)
          FileInputStream(source).use { input -> file.outputStream().use { input.copyTo(it) } }
          file.absolutePath
        }
        activity.runOnUiThread { invoke.resolveObject(target) }
      } catch (error: Exception) {
        activity.runOnUiThread { invoke.reject(error.message ?: "保存文件失败") }
      }
    }.start()
  }

  @Command
  fun openDownloads(invoke: Invoke) {
    activity.runOnUiThread {
      try {
        val intent = Intent(DownloadManager.ACTION_VIEW_DOWNLOADS)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        activity.startActivity(intent)
        invoke.resolve()
      } catch (error: Exception) {
        invoke.reject(error.message ?: "无法打开下载目录")
      }
    }
  }

  @Command
  fun installApk(invoke: Invoke) {
    activity.runOnUiThread {
      try {
        val args = invoke.parseArgs(InstallApkArgs::class.java)
        val file = File(args.path)
        if (!file.isFile) throw IllegalStateException("安装包已不存在，请重新下载")
        val uri = FileProvider.getUriForFile(
          activity,
          activity.packageName + ".fileprovider",
          file,
        )
        val intent = Intent(Intent.ACTION_VIEW)
          .setDataAndType(uri, "application/vnd.android.package-archive")
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        activity.startActivity(intent)
        invoke.resolve()
      } catch (error: Exception) {
        invoke.reject(error.message ?: "无法启动安装程序")
      }
    }
  }

  @Command
  fun openPlaybackSettings(invoke: Invoke) {
    activity.runOnUiThread {
      try {
        val uri = Uri.fromParts("package", activity.packageName, null)
        activity.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, uri))
        invoke.resolve()
      } catch (_: Exception) {
        invoke.reject("请在系统设置的应用管理中选择 LumeMusic")
      }
    }
  }

  @Command
  fun audioCommand(invoke: Invoke) {
    activity.runOnUiThread {
      try {
        val args = invoke.parseArgs(AudioCommandArgs::class.java)
        PlaybackService.command(activity.applicationContext, args, invoke)
        if (args.action == "begin" && activity.hasWindowFocus()) {
          runCatching { requestNotificationPermission() }
        }
      } catch (error: Exception) {
        invoke.reject(error.message ?: "无法启动后台播放")
      }
    }
  }

  @Command
  fun playbackState(invoke: Invoke) {
    activity.runOnUiThread {
      try {
        val args = invoke.parseArgs(PlaybackStateArgs::class.java)
        args.details?.let { details ->
          details.artwork?.let { PlaybackService.artwork(details.trackId, it) }
        }
        invoke.resolve()
      } catch (error: Exception) {
        invoke.reject(error.message ?: "无法设置后台播放")
      }
    }
  }

  @Command
  fun lyricState(invoke: Invoke) {
    activity.runOnUiThread {
      try {
        val args = invoke.parseArgs(LyricStateArgs::class.java)
        PlaybackService.updateLyrics(args.text)
        invoke.resolve()
      } catch (error: Exception) {
        invoke.reject(error.message ?: "无法更新歌词")
      }
    }
  }

  private fun requestNotificationPermission() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
    if (ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS) ==
      PackageManager.PERMISSION_GRANTED
    ) return
    val preferences = activity.getSharedPreferences("lume_mobile", 0)
    if (preferences.getBoolean("notification_asked", false)) return
    preferences.edit().putBoolean("notification_asked", true).apply()
    activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 4301)
  }

  override fun onDestroy(activity: AppCompatActivity) {
    CookieManager.getInstance().flush()
    views.values.forEach { viewport ->
      (viewport.container.parent as? android.view.ViewGroup)?.removeView(viewport.container)
      viewport.web.destroy()
    }
    views.clear()
    PlaybackService.detach(player)
    player = null
    backCallback.remove()
  }

  override fun onPause(activity: AppCompatActivity) {
    CookieManager.getInstance().flush()
    super.onPause(activity)
  }
}

import AVFoundation
import Foundation
import MediaPlayer
import SwiftRs
import Tauri
import UIKit
import WebKit

private let desktopUserAgent =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36"

class PlatformOpenArgs: Decodable {
  let platform: String
  let url: String
  let title: String?
  let home: String
  let host: String
  let domains: [String]?
}

class PlatformLoginArgs: Decodable {
  let platform: String
  let home: String
  let host: String
  let domains: [String]?
  let title: String?
  let script: String
  let poll: String
  let timeoutMs: Int?
  let restore: Bool?
}

class PlatformListsArgs: Decodable {
  let platform: String
  let script: String
}

class PlatformDailyArgs: Decodable {
  let platform: String
  let home: String
  let host: String
  let domains: [String]?
  let title: String?
  let script: String
  let poll: String
  let timeoutMs: Int?
}

class PublishFileArgs: Decodable {
  let path: String
  let name: String
  let mime: String?
}

class PlaybackStateArgs: Decodable {
  let playing: Bool
  let title: String
  let artist: String
}

class LyricStateArgs: Decodable {
  let text: String
}

final class PlatformOverlayController: UIViewController {
  private let webView: WKWebView
  private var titleText: String
  private let platformItem = UINavigationItem()
  private var toastView: UIView?

  init(webView: WKWebView, title: String) {
    self.webView = webView
    self.titleText = title
    super.init(nibName: nil, bundle: nil)
    modalPresentationStyle = .fullScreen
    modalPresentationCapturesStatusBarAppearance = true
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  func updateTitle(_ title: String) {
    titleText = title
    platformItem.title = title
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    let bar = UINavigationBar()
    platformItem.title = titleText
    platformItem.leftBarButtonItem = UIBarButtonItem(
      barButtonSystemItem: .close, target: self, action: #selector(closeTapped))
    platformItem.leftBarButtonItem?.accessibilityLabel = "返回 LumeMusic"
    bar.setItems([platformItem], animated: false)
    bar.translatesAutoresizingMaskIntoConstraints = false
    webView.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(webView)
    view.addSubview(bar)
    let safe = view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      bar.topAnchor.constraint(equalTo: safe.topAnchor),
      bar.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
      bar.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
      bar.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
      webView.topAnchor.constraint(equalTo: bar.bottomAnchor),
      webView.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
      webView.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
      webView.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
    ])
  }

  @objc private func closeTapped() {
    dismiss(animated: true)
  }

  func showToast(_ message: String) {
    toastView?.removeFromSuperview()
    let container = UIView()
    container.backgroundColor = UIColor(red: 23 / 255, green: 25 / 255, blue: 44 / 255, alpha: 0.94)
    container.layer.cornerRadius = 20
    container.translatesAutoresizingMaskIntoConstraints = false
    let label = UILabel()
    label.text = message
    label.textColor = .white
    label.font = .systemFont(ofSize: 14, weight: .medium)
    label.textAlignment = .center
    label.numberOfLines = 0
    label.translatesAutoresizingMaskIntoConstraints = false
    container.addSubview(label)
    view.addSubview(container)
    NSLayoutConstraint.activate([
      label.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: 16),
      label.trailingAnchor.constraint(equalTo: container.trailingAnchor, constant: -16),
      label.topAnchor.constraint(equalTo: container.topAnchor, constant: 10),
      label.bottomAnchor.constraint(equalTo: container.bottomAnchor, constant: -10),
      container.centerXAnchor.constraint(equalTo: view.centerXAnchor),
      container.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 24),
      container.trailingAnchor.constraint(lessThanOrEqualTo: view.trailingAnchor, constant: -24),
      container.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -24),
    ])
    toastView = container
    container.alpha = 0
    view.layoutIfNeeded()
    UINotificationFeedbackGenerator().notificationOccurred(.success)
    UIView.animate(withDuration: 0.2) {
      container.alpha = 1
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 3.8) { [weak self, weak container] in
      guard let self = self, let container = container, self.toastView === container else { return }
      UIView.animate(
        withDuration: 0.25,
        animations: { container.alpha = 0 },
        completion: { _ in
          container.removeFromSuperview()
          if self.toastView === container {
            self.toastView = nil
          }
        })
    }
  }
}

final class PlatformSession: NSObject, WKNavigationDelegate, WKUIDelegate {
  let platform: String
  let webView: WKWebView
  var home: String
  var host: String
  var domains: [String]
  var title: String
  private var ready = false
  private var waiters: [(id: UUID, completion: (Bool) -> Void)] = []
  private var overlay: PlatformOverlayController?
  private var loginPrompted = false

  init(platform: String, title: String, home: String, host: String, domains: [String]) {
    self.platform = platform
    self.title = title
    self.home = home
    self.host = host
    self.domains = domains

    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .default()
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
    configuration.defaultWebpagePreferences.allowsContentJavaScript = true
    self.webView = WKWebView(frame: UIScreen.main.bounds, configuration: configuration)

    super.init()
    webView.customUserAgent = desktopUserAgent
    webView.navigationDelegate = self
    webView.uiDelegate = self
  }

  func update(home: String, host: String, domains: [String], title: String) {
    self.home = home
    self.host = host
    self.domains = domains
    self.title = title
    overlay?.updateTitle(title)
  }

  func currentHost() -> String {
    return webView.url?.host ?? ""
  }

  func handleLoginState(_ logged: Bool) {
    if !logged {
      loginPrompted = false
      return
    }
    if loginPrompted {
      return
    }
    loginPrompted = true
    guard let overlay = overlay, overlay.presentingViewController != nil else { return }
    overlay.showToast("登录成功，可返回 LumeMusic")
  }

  func navigate(to value: String) {
    guard let url = URL(string: value) else { return }
    ready = false
    let pending = waiters
    waiters.removeAll()
    pending.forEach { $0.completion(false) }
    webView.load(URLRequest(url: url))
  }

  func whenReady(timeoutMs: Int, completion: @escaping (Bool) -> Void) {
    if ready {
      completion(currentHost() == host)
      return
    }
    let id = UUID()
    waiters.append((id: id, completion: completion))
    let seconds = Double(max(1000, min(timeoutMs, 60000))) / 1000.0
    DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [weak self] in
      guard let self = self else { return }
      if let index = self.waiters.firstIndex(where: { $0.id == id }) {
        let waiter = self.waiters.remove(at: index)
        waiter.completion(false)
      }
    }
  }

  func present(from root: UIViewController?) -> Bool {
    guard let root = root else { return false }
    if overlay == nil {
      overlay = PlatformOverlayController(webView: webView, title: title)
    }
    guard let overlay = overlay else { return false }
    overlay.updateTitle(title)
    if overlay.presentingViewController != nil {
      return true
    }
    var top = root
    while let presented = top.presentedViewController, !presented.isBeingDismissed {
      top = presented
    }
    top.present(overlay, animated: true)
    return true
  }

  private func allowedHost(_ candidate: String) -> Bool {
    let value = candidate.lowercased()
    if value == host.lowercased() {
      return true
    }
    return domains.contains { domain in
      let item = domain.lowercased()
      return value == item || value.hasSuffix("." + item)
    }
  }

  private func finishLoading(_ ok: Bool) {
    ready = true
    let pending = waiters
    waiters.removeAll()
    pending.forEach { $0.completion(ok) }
  }

  func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
    ready = false
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    finishLoading(webView.url?.host == host)
  }

  func webView(
    _ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error
  ) {
    finishLoading(false)
  }

  func webView(
    _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) {
    finishLoading(false)
  }

  func webView(
    _ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = navigationAction.request.url else {
      decisionHandler(.allow)
      return
    }
    if let scheme = url.scheme?.lowercased(), ["about", "blob", "data"].contains(scheme) {
      decisionHandler(.allow)
      return
    }
    // Login widgets such as QQ's xlogin QR are embedded iframes. Android's
    // WebView only intercepts top-level navigations, so keep iframe loads open
    // here as well instead of rejecting their third-party CDN/login hosts.
    if let target = navigationAction.targetFrame, !target.isMainFrame {
      decisionHandler(.allow)
      return
    }
    if let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http",
      let candidate = url.host, allowedHost(candidate)
    {
      decisionHandler(.allow)
      return
    }
    decisionHandler(.cancel)
  }

  func webView(
    _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if navigationAction.targetFrame == nil {
      webView.load(navigationAction.request)
    }
    return nil
  }
}

class MobileExtrasPlugin: Plugin {
  override func load(webview: WKWebView) {
    // The page scrolls inside <main>. Keep the root view and player aligned
    // when the software keyboard opens or the device rotates.
    DispatchQueue.main.async {
      // Configure the playback category before the first WKWebView media
      // element starts, so background audio is not suspended by iOS.
      let audio = AVAudioSession.sharedInstance()
      try? audio.setCategory(.playback, mode: .default, options: [])
      webview.scrollView.bounces = false
      webview.scrollView.keyboardDismissMode = .interactive
      webview.scrollView.contentInsetAdjustmentBehavior = .never
      webview.allowsBackForwardNavigationGestures = false
    }
  }

  private var sessions: [String: PlatformSession] = [:]

  private func rootController() -> UIViewController? {
    if let controller = manager.viewController {
      return controller
    }
    return UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap { $0.windows }
      .first { $0.isKeyWindow }?
      .rootViewController
  }

  private func ensureSession(
    platform: String, title: String, home: String, host: String, domains: [String]
  ) -> PlatformSession {
    if let session = sessions[platform] {
      session.update(home: home, host: host, domains: domains, title: title)
      return session
    }
    let session = PlatformSession(
      platform: platform, title: title, home: home, host: host, domains: domains)
    sessions[platform] = session
    return session
  }

  private func cookieMatches(_ cookie: HTTPCookie, host: String) -> Bool {
    let domain = cookie.domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
    let target = host.lowercased()
    return target == domain || target.hasSuffix("." + domain)
  }

  private func maybeLoggedIn(
    platform: String, host: String, completion: @escaping (Bool) -> Void
  ) {
    WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
      let usable = cookies.filter { self.cookieMatches($0, host: host) }
      let names = Set(usable.map { $0.name })
      var ok = false
      switch platform {
      case "netease":
        ok = names.contains("MUSIC_U")
      case "qq":
        ok = !names.isDisjoint(with: Set([
          "qm_keyst", "qqmusic_key", "musickey", "uin", "musicid", "qqmusic_uin",
        ]))
      case "kugou", "kuwo":
        ok = !usable.isEmpty
      default:
        ok = false
      }
      DispatchQueue.main.async { completion(ok) }
    }
  }

  private func normalizeJS(_ value: Any?) -> String? {
    guard let value = value, !(value is NSNull) else { return nil }
    if let text = value as? String { return text }
    if JSONSerialization.isValidJSONObject(value),
      let data = try? JSONSerialization.data(withJSONObject: value),
      let text = String(data: data, encoding: .utf8)
    {
      return text
    }
    return String(describing: value)
  }

  private func evaluateLogin(
    session: PlatformSession, script: String, poll: String, timeoutMs: Int, invoke: Invoke,
    login: Bool = false
  ) {
    let code = login ? "window.__lumeNativeToast = true; " + script : script
    session.webView.evaluateJavaScript(code) { _, _ in
      self.poll(
        session: session, expression: poll, timeoutMs: timeoutMs, invoke: invoke, login: login)
    }
  }

  private func poll(
    session: PlatformSession, expression: String, timeoutMs: Int, invoke: Invoke,
    login: Bool = false
  ) {
    let deadline = Date().addingTimeInterval(
      Double(max(1000, min(timeoutMs, 60000))) / 1000.0)
    func tick() {
      session.webView.evaluateJavaScript(expression) { value, _ in
        if let text = self.normalizeJS(value), !text.isEmpty {
          if login {
            self.notifyLogin(session: session, text: text)
          }
          invoke.resolve(text)
          return
        }
        if Date() >= deadline {
          invoke.reject("平台网页响应超时，请检查登录状态后重试")
          return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { tick() }
      }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { tick() }
  }

  private func notifyLogin(session: PlatformSession, text: String) {
    guard let data = text.data(using: .utf8),
      let raw = try? JSONSerialization.jsonObject(with: data),
      let object = raw as? [String: Any],
      let logged = object["logged"] as? Bool
    else { return }
    DispatchQueue.main.async {
      session.handleLoginState(logged)
    }
  }

  @objc func openPlatform(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(PlatformOpenArgs.self)
    DispatchQueue.main.async {
      let session = self.ensureSession(
        platform: args.platform,
        title: args.title ?? "LumeMusic",
        home: args.home,
        host: args.host,
        domains: args.domains ?? []
      )
      session.navigate(to: args.url)
      if session.present(from: self.rootController()) {
        invoke.resolve()
      } else {
        invoke.reject("无法打开平台网页")
      }
    }
  }

  @objc func platformLogin(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(PlatformLoginArgs.self)
    let restore = args.restore ?? false
    let timeoutMs = args.timeoutMs ?? 15000
    DispatchQueue.main.async {
      let falseResult = "{\"logged\":false}"
      if let session = self.sessions[args.platform] {
        if session.currentHost() != args.host {
          if restore {
            invoke.resolve(falseResult)
          } else {
            invoke.reject("等待返回平台主页")
          }
          return
        }
        session.update(
          home: args.home, host: args.host, domains: args.domains ?? [], title: args.title ?? "LumeMusic")
        session.whenReady(timeoutMs: timeoutMs) { ready in
          if !ready {
            if restore {
              invoke.resolve(falseResult)
            } else {
              invoke.reject("等待返回平台主页")
            }
            return
          }
          self.evaluateLogin(
            session: session, script: args.script, poll: args.poll, timeoutMs: timeoutMs,
            invoke: invoke, login: true)
        }
        return
      }
      if !restore {
        invoke.resolve(falseResult)
        return
      }
      self.maybeLoggedIn(platform: args.platform, host: args.host) { possible in
        guard possible else {
          invoke.resolve(falseResult)
          return
        }
        let session = self.ensureSession(
          platform: args.platform,
          title: args.title ?? "LumeMusic",
          home: args.home,
          host: args.host,
          domains: args.domains ?? []
        )
        session.navigate(to: args.home)
        session.whenReady(timeoutMs: timeoutMs) { ready in
          if !ready {
            invoke.resolve(falseResult)
            return
          }
          self.evaluateLogin(
            session: session, script: args.script, poll: args.poll, timeoutMs: timeoutMs,
            invoke: invoke, login: true)
        }
      }
    }
  }

  @objc func platformLists(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(PlatformListsArgs.self)
    DispatchQueue.main.async {
      guard let session = self.sessions[args.platform] else {
        invoke.resolve("null")
        return
      }
      session.webView.evaluateJavaScript(args.script) { value, error in
        if error != nil {
          invoke.reject("暂时无法读取当前页面")
          return
        }
        if let text = self.normalizeJS(value) {
          invoke.resolve(text)
        } else {
          invoke.reject("暂时无法读取当前页面")
        }
      }
    }
  }

  @objc func platformDaily(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(PlatformDailyArgs.self)
    let timeoutMs = args.timeoutMs ?? 25000
    DispatchQueue.main.async {
      let session: PlatformSession
      if let existing = self.sessions[args.platform] {
        if existing.currentHost() != args.host {
          invoke.reject("请先在平台网页完成登录并返回音乐页面")
          return
        }
        existing.update(
          home: args.home, host: args.host, domains: args.domains ?? [],
          title: args.title ?? "LumeMusic")
        session = existing
      } else {
        session = self.ensureSession(
          platform: args.platform,
          title: args.title ?? "LumeMusic",
          home: args.home,
          host: args.host,
          domains: args.domains ?? []
        )
        session.navigate(to: args.home)
      }
      session.whenReady(timeoutMs: timeoutMs) { ready in
        if !ready {
          invoke.reject("请先在平台网页完成登录并返回音乐页面")
          return
        }
        self.evaluateLogin(
          session: session, script: args.script, poll: args.poll, timeoutMs: timeoutMs,
          invoke: invoke)
      }
    }
  }

  @objc func publishFile(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(PublishFileArgs.self)
    DispatchQueue.global(qos: .userInitiated).async {
      do {
        let manager = FileManager.default
        let documents = try manager.url(
          for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        let folder = documents.appendingPathComponent("LumeMusic", isDirectory: true)
        try manager.createDirectory(at: folder, withIntermediateDirectories: true)
        let name = (args.name as NSString).lastPathComponent
        let destination = folder.appendingPathComponent(name)
        if manager.fileExists(atPath: destination.path) {
          try manager.removeItem(at: destination)
        }
        try manager.copyItem(at: URL(fileURLWithPath: args.path), to: destination)
        DispatchQueue.main.async {
          invoke.resolve("文件 App / LumeMusic / " + name)
        }
      } catch {
        DispatchQueue.main.async {
          invoke.reject("保存文件失败：" + error.localizedDescription)
        }
      }
    }
  }

  @objc func openDownloads(_ invoke: Invoke) throws {
    DispatchQueue.main.async {
      if let url = URL(string: "shareddocuments://") {
        UIApplication.shared.open(url, options: [:]) { _ in
          invoke.resolve()
        }
      } else {
        invoke.resolve()
      }
    }
  }

  @objc func installApk(_ invoke: Invoke) throws {
    invoke.reject("iOS 版请前往发布页下载新版本")
  }

  @objc func playbackState(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(PlaybackStateArgs.self)
    DispatchQueue.main.async {
      let audio = AVAudioSession.sharedInstance()
      do {
        try audio.setCategory(.playback, mode: .default, options: [])
        if args.playing {
          try audio.setActive(true)
        } else {
          try audio.setActive(false, options: .notifyOthersOnDeactivation)
        }
      } catch {}
      var info = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
      info[MPMediaItemPropertyTitle] = args.title
      info[MPMediaItemPropertyArtist] = args.artist
      info[MPNowPlayingInfoPropertyPlaybackRate] = args.playing ? 1.0 : 0.0
      MPNowPlayingInfoCenter.default().nowPlayingInfo = info
      invoke.resolve()
    }
  }

  @objc func lyricState(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(LyricStateArgs.self)
    DispatchQueue.main.async {
      var info = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
      info[MPMediaItemPropertyLyrics] = args.text
      MPNowPlayingInfoCenter.default().nowPlayingInfo = info
      invoke.resolve()
    }
  }
}

@_cdecl("init_plugin_mobileextras")
public func initPluginMobileExtras() -> Plugin {
  return MobileExtrasPlugin()
}

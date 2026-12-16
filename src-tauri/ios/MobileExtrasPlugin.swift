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
  private let titleLabel = UILabel()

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

  override var preferredStatusBarStyle: UIStatusBarStyle {
    .lightContent
  }

  func updateTitle(_ title: String) {
    titleText = title
    if isViewLoaded {
      titleLabel.text = title
    }
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(red: 23 / 255, green: 25 / 255, blue: 44 / 255, alpha: 1)

    let topBar = UIView()
    topBar.backgroundColor = UIColor(red: 23 / 255, green: 25 / 255, blue: 44 / 255, alpha: 1)
    let closeButton = UIButton(type: .system)
    closeButton.setTitle("‹ 返回", for: .normal)
    closeButton.setTitleColor(.white, for: .normal)
    closeButton.titleLabel?.font = .systemFont(ofSize: 16, weight: .medium)
    closeButton.addTarget(self, action: #selector(closeTapped), for: .touchUpInside)

    titleLabel.text = titleText
    titleLabel.textColor = .white
    titleLabel.font = .systemFont(ofSize: 16, weight: .semibold)
    titleLabel.textAlignment = .center
    titleLabel.lineBreakMode = .byTruncatingTail
    titleLabel.numberOfLines = 1

    topBar.addSubview(closeButton)
    topBar.addSubview(titleLabel)
    view.addSubview(topBar)
    view.addSubview(webView)
    topBar.translatesAutoresizingMaskIntoConstraints = false
    closeButton.translatesAutoresizingMaskIntoConstraints = false
    titleLabel.translatesAutoresizingMaskIntoConstraints = false
    webView.translatesAutoresizingMaskIntoConstraints = false

    NSLayoutConstraint.activate([
      topBar.topAnchor.constraint(equalTo: view.topAnchor),
      topBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      topBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      topBar.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 48),
      closeButton.leadingAnchor.constraint(equalTo: topBar.leadingAnchor),
      closeButton.widthAnchor.constraint(equalToConstant: 88),
      closeButton.heightAnchor.constraint(equalToConstant: 48),
      closeButton.bottomAnchor.constraint(equalTo: topBar.bottomAnchor),
      titleLabel.leadingAnchor.constraint(equalTo: topBar.leadingAnchor, constant: 92),
      titleLabel.trailingAnchor.constraint(equalTo: topBar.trailingAnchor, constant: -92),
      titleLabel.centerYAnchor.constraint(equalTo: closeButton.centerYAnchor),
      webView.topAnchor.constraint(equalTo: topBar.bottomAnchor),
      webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])
  }

  @objc private func closeTapped() {
    dismiss(animated: true)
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
    session: PlatformSession, script: String, poll: String, timeoutMs: Int, invoke: Invoke
  ) {
    session.webView.evaluateJavaScript(script) { _, _ in
      self.poll(
        session: session, expression: poll, timeoutMs: timeoutMs, invoke: invoke)
    }
  }

  private func poll(session: PlatformSession, expression: String, timeoutMs: Int, invoke: Invoke) {
    let deadline = Date().addingTimeInterval(
      Double(max(1000, min(timeoutMs, 60000))) / 1000.0)
    func tick() {
      session.webView.evaluateJavaScript(expression) { value, _ in
        if let text = self.normalizeJS(value), !text.isEmpty {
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
            invoke: invoke)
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
            invoke: invoke)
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

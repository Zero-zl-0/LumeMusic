import AVFoundation
import Foundation
import UIKit
import WebKit

struct AudioCommandArgs: Decodable {
  let action: String
  let id: String
  let path: String?
  let after: String?
  let title: String?
  let artist: String?
  let album: String?
  let expected: Double?
  let preview: Bool?
  let position: Double?
  let volume: Double?
  let fade: Double?
  let looping: Bool?
}

// Playback and the handoff to an already decoded track must outlive suspended
// WebKit timers. The web view only reconciles queue and presentation state.
final class NativeAudioPlayer: NSObject, AVAudioPlayerDelegate {
  private struct Item {
    let args: AudioCommandArgs
    let player: AVAudioPlayer
  }

  private let nowPlaying: NowPlayingController
  private var current: Item?
  private var prepared: [String: Item] = [:]
  private var queued: String?
  private var outgoing: AVAudioPlayer?
  private var transition: Timer?
  private var progressCheck: Timer?
  private var volume: Float = 1
  private var ended = false
  private enum Problem: String { case decode, stalled, reset }
  private var problem: Problem?
  private var failed: Bool { problem != nil }
  private var wantsPlayback = false
  private var interrupted: String?
  private var revision = 0

  init(nowPlaying: NowPlayingController) {
    self.nowPlaying = nowPlaying
    super.init()
    nowPlaying.control = { [weak self] action, position in
      self?.remote(action, position) ?? false
    }
    let center = NotificationCenter.default
    center.addObserver(self, selector: #selector(interruption(_:)),
      name: AVAudioSession.interruptionNotification, object: AVAudioSession.sharedInstance())
    center.addObserver(self, selector: #selector(routeChanged(_:)),
      name: AVAudioSession.routeChangeNotification, object: AVAudioSession.sharedInstance())
    center.addObserver(self, selector: #selector(resetAudio(_:)),
      name: AVAudioSession.mediaServicesWereResetNotification, object: nil)
  }

  deinit {
    transition?.invalidate()
    progressCheck?.invalidate()
    NotificationCenter.default.removeObserver(self)
  }

  private func failure(_ text: String) -> NSError {
    NSError(domain: "LumeAudio", code: 1, userInfo: [NSLocalizedDescriptionKey: text])
  }

  func execute(_ args: AudioCommandArgs) throws -> String {
    switch args.action {
    case "prepare":
      guard let path = args.path, prepared.count < 4 else { throw failure("原生音频缓存不可用") }
      let player: AVAudioPlayer
      do {
        // Rust unlinks the file after this call. The decoder retains the mapped data.
        let data = try Data(contentsOf: URL(fileURLWithPath: path), options: .mappedIfSafe)
        player = try AVAudioPlayer(data: data)
      } catch {
        throw failure("原生音频解码失败")
      }
      guard player.duration.isFinite, player.duration > 0 else { throw failure("音频时长无效") }
      if let expected = args.expected, expected > 35, args.preview != true,
        player.duration < expected - 3 { throw failure("音频仅含试听片段") }
      guard player.prepareToPlay() else { throw failure("原生音频解码准备失败") }
      player.delegate = self
      prepared[args.id] = Item(args: args, player: player)
      if let parent = args.after, parent == current?.args.id, !ended {
        queued = args.id
        scheduleTransition()
      }
      return "null"
    case "release":
      prepared.removeValue(forKey: args.id)?.player.stop()
      if queued == args.id {
        queued = nil
        transition?.invalidate()
      }
      return "null"
    case "start":
      // JS may wake long after the native delegate has started this item.
      // Acknowledge that transition without seeking back or restarting it.
      if current?.args.id != args.id {
        volume = Float(min(1, max(0, args.volume ?? 1)))
        try start(args.id, position: args.position ?? 0, fade: args.fade ?? 0)
      }
    case "status":
      break
    default:
      guard args.id == current?.args.id ||
        (args.action == "pause" && args.id == current?.args.after) else { return snapshot() }
      switch args.action {
      case "pause": pause()
      case "resume": try resume()
      case "seek": seek(args.position ?? 0)
      case "loop":
        current?.player.numberOfLoops = args.looping == true ? -1 : 0
        scheduleTransition()
      case "volume":
        volume = Float(min(1, max(0, args.volume ?? 1)))
        current?.player.volume = volume
      default: throw failure("不支持的音频操作")
      }
    }
    return snapshot()
  }

  private func activate() throws {
    let session = AVAudioSession.sharedInstance()
    if session.category != .playback { try session.setCategory(.playback, mode: .default, options: []) }
    try session.setActive(true)
  }

  private func start(_ id: String, position: Double, fade: Double) throws {
    guard let item = prepared[id] else { throw failure("预载音频已释放") }
    try activate()
    let player = item.player
    let old = current?.player
    let duration = old?.isPlaying == true ? min(6, max(0, fade)) : 0
    player.currentTime = min(max(0, player.duration - 0.05), max(0, position))
    player.volume = duration > 0 ? 0 : volume
    guard player.play() else { throw failure("原生音频启动失败") }
    transition?.invalidate()
    outgoing?.stop()
    outgoing = nil
    if let old = old, duration > 0 {
      outgoing = old
      old.setVolume(0, fadeDuration: duration)
      player.setVolume(volume, fadeDuration: duration)
      DispatchQueue.main.asyncAfter(deadline: .now() + duration) { [weak self, weak old] in
        guard let self = self, let old = old, self.outgoing === old else { return }
        old.stop()
        self.outgoing = nil
      }
    } else {
      old?.stop()
    }
    current = item
    prepared.removeValue(forKey: id)
    queued = nil
    ended = false
    problem = nil
    wantsPlayback = true
    interrupted = nil
    publish()
    checkProgress()
  }

  private func pause() {
    wantsPlayback = false
    interrupted = nil
    transition?.invalidate()
    progressCheck?.invalidate()
    outgoing?.stop()
    outgoing = nil
    current?.player.pause()
    publish()
  }

  private func resume() throws {
    guard let player = current?.player, !failed else { throw failure("原生音频解码器不可用") }
    try activate()
    if ended { player.currentTime = 0 }
    player.volume = volume
    guard player.play() else { throw failure("原生音频恢复失败") }
    wantsPlayback = true
    interrupted = nil
    ended = false
    scheduleTransition()
    publish()
    checkProgress()
  }

  private func seek(_ seconds: Double) {
    guard let player = current?.player else { return }
    player.currentTime = min(player.duration, max(0, seconds))
    ended = false
    scheduleTransition()
    publish()
    checkProgress()
  }

  private func checkProgress(retry: Bool = true) {
    progressCheck?.invalidate()
    guard wantsPlayback, let player = current?.player else { return }
    let start = player.currentTime
    progressCheck = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: false) { [weak self, weak player] _ in
      guard let self = self, let player = player, self.wantsPlayback, self.current?.player === player,
        abs(player.currentTime - start) < 0.02, !self.failed, !self.ended else { return }
      if retry {
        player.pause()
        if player.prepareToPlay() && player.play() {
          self.scheduleTransition()
          self.publish()
          self.checkProgress(retry: false)
          return
        }
      }
      player.stop()
      self.wantsPlayback = false
      self.transition?.invalidate()
      self.problem = .stalled
      self.publish()
    }
  }

  private func scheduleTransition() {
    transition?.invalidate()
    guard let id = queued, let next = prepared[id], let player = current?.player,
      player.isPlaying, player.numberOfLoops == 0,
      let fade = next.args.fade, fade > 0, player.duration > 2 * fade else { return }
    let remaining = player.duration - player.currentTime
    transition = Timer.scheduledTimer(withTimeInterval: max(0.01, remaining - fade), repeats: false) {
      [weak self, weak player] _ in
      guard let self = self, let player = player, self.queued == id,
        self.current?.player === player, self.wantsPlayback, player.isPlaying else { return }
      let left = player.duration - player.currentTime
      if left > fade + 0.1 { self.scheduleTransition(); return }
      try? self.start(id, position: 0, fade: min(left, fade))
    }
  }

  func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    guard wantsPlayback, current?.player === player else { return }
    if flag, let next = queued, (try? start(next, position: 0, fade: 0)) != nil { return }
    wantsPlayback = false
    ended = flag
    problem = flag ? nil : .decode
    publish()
  }

  func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
    guard current?.player === player else { return }
    wantsPlayback = false
    transition?.invalidate()
    problem = .decode
    publish()
  }

  private func snapshot() -> String {
    guard let item = current else { return "null" }
    revision += 1
    let player = item.player
    let state: [String: Any] = [
      "id": item.args.id, "after": item.args.after ?? "", "revision": revision,
      "position": ended ? player.duration : player.currentTime, "duration": player.duration,
      "playing": player.isPlaying && !failed && !ended, "ended": ended, "problem": problem?.rawValue ?? "",
    ]
    guard let data = try? JSONSerialization.data(withJSONObject: state) else { return "null" }
    return String(decoding: data, as: UTF8.self)
  }

  func updateArtwork(_ args: PlaybackStateArgs) {
    guard args.details.trackId == current?.args.id else { return }
    updateMetadata(artwork: args.details.artwork)
  }

  private func updateMetadata(artwork: String? = nil) {
    guard let item = current else { return }
    let player = item.player
    let details = PlaybackStateArgs.Details(trackId: item.args.id, album: item.args.album ?? "",
      duration: player.duration, elapsed: ended ? player.duration : player.currentTime,
      rate: 1, artwork: artwork)
    nowPlaying.update(PlaybackStateArgs(title: item.args.title ?? "", artist: item.args.artist ?? "",
      playing: player.isPlaying && !failed && !ended, details: details))
  }

  private func publish() {
    updateMetadata()
    nowPlaying.webView?.callAsyncJavaScript(
      "window.dispatchEvent(new CustomEvent('lume-audio-state', {detail: JSON.parse(state)}))",
      arguments: ["state": snapshot()], in: nil, in: .page, completionHandler: nil)
  }

  private func remote(_ action: String, _ position: Double) -> Bool {
    do {
      switch action {
      case "pause": pause()
      case "play": try resume()
      case "toggle":
        if current?.player.isPlaying == true { pause() } else { try resume() }
      case "seek": seek(position)
      case "next":
        guard let id = queued else { return false }
        try start(id, position: 0, fade: 0.12)
      default: return false
      }
      return true
    } catch { return false }
  }

  @objc private func interruption(_ notification: Notification) {
    guard let type = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt else { return }
    if type == AVAudioSession.InterruptionType.began.rawValue {
      guard wantsPlayback else { return }
      let id = current?.args.id
      pause()
      interrupted = id
    } else if let id = interrupted, id == current?.args.id {
      interrupted = nil
      let options = notification.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
      if AVAudioSession.InterruptionOptions(rawValue: options).contains(.shouldResume) { try? resume() }
    }
  }

  @objc private func routeChanged(_ notification: Notification) {
    guard let reason = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
      reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue else { return }
    DispatchQueue.main.async { [weak self] in self?.pause() }
  }

  @objc private func resetAudio(_ notification: Notification) {
    DispatchQueue.main.async { [weak self] in
      guard let self = self else { return }
      self.prepared.removeAll()
      self.queued = nil
      self.transition?.invalidate()
      self.progressCheck?.invalidate()
      self.interrupted = nil
      self.outgoing = nil
      self.wantsPlayback = false
      self.problem = .reset
      self.publish()
    }
  }
}

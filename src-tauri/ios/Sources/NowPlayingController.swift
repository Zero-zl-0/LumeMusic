import AVFoundation
import Foundation
import MediaPlayer
import UIKit
import WebKit

struct PlaybackStateArgs: Decodable {
  struct Details: Decodable {
    let trackId: String
    let album: String
    let duration: Double
    let elapsed: Double
    let rate: Double
    let artwork: String?
  }

  let title: String
  let artist: String
  let playing: Bool
  let details: Details
}

// All changes to the snapshot and the WKWebView are made on the main queue.
// Keep the clock in native code while WebKit throttles background timers.
final class NowPlayingController {
  weak var webView: WKWebView?
  private var targets: [(MPRemoteCommand, Any)] = []
  private var observers: [NSObjectProtocol] = []
  private var trackId: String?
  private var info: [String: Any] = [:]
  private var elapsed = 0.0
  private var duration = 0.0
  private var rate = 0.0
  private var anchor = 0.0

  deinit {
    for (command, target) in targets { command.removeTarget(target) }
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
  }

  func update(_ args: PlaybackStateArgs) throws {
    let details = args.details
    let changed = trackId != details.trackId
    if args.playing && (changed || rate == 0) {
      let audio = AVAudioSession.sharedInstance()
      if audio.category != .playback || audio.mode != .default || audio.categoryOptions.contains(.mixWithOthers) {
        try audio.setCategory(.playback, mode: .default, options: [])
      }
      try audio.setActive(true)
    }
    if targets.isEmpty { registerControls() }
    if changed {
      info.removeAll()
      trackId = details.trackId
    }
    elapsed = details.elapsed
    duration = details.duration
    anchor = ProcessInfo.processInfo.systemUptime
    rate = args.playing ? details.rate : 0
    info[MPMediaItemPropertyTitle] = args.title
    info[MPMediaItemPropertyArtist] = args.artist
    info[MPMediaItemPropertyAlbumTitle] = details.album
    info[MPMediaItemPropertyPlaybackDuration] = duration
    info[MPNowPlayingInfoPropertyDefaultPlaybackRate] = 1.0
    info[MPNowPlayingInfoPropertyIsLiveStream] = false
    info[MPNowPlayingInfoPropertyMediaType] = MPNowPlayingInfoMediaType.audio.rawValue
    if let encoded = details.artwork, let data = Data(base64Encoded: encoded),
      let image = UIImage(data: data) {
      info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
    }
    publish()
  }

  func updateLyrics(_ text: String) {
    guard trackId != nil else { return }
    info[MPMediaItemPropertyLyrics] = text.isEmpty ? nil : text
    publish()
  }

  private var position: Double {
    let delta = max(0, ProcessInfo.processInfo.systemUptime - anchor)
    return min(duration, elapsed + rate * delta)
  }

  private func publish() {
    info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = position
    info[MPNowPlayingInfoPropertyPlaybackRate] = rate
    MPNowPlayingInfoCenter.default().nowPlayingInfo = info
  }

  private func registerControls() {
    let center = MPRemoteCommandCenter.shared()
    bind(center.playCommand, "play")
    bind(center.pauseCommand, "pause")
    bind(center.togglePlayPauseCommand, "toggle")
    bind(center.nextTrackCommand, "next")
    bind(center.previousTrackCommand, "previous")
    bind(center.changePlaybackPositionCommand, "seek")

    let notifications = NotificationCenter.default
    for name in [UIApplication.didEnterBackgroundNotification, UIApplication.didBecomeActiveNotification] {
      observers.append(notifications.addObserver(forName: name, object: nil, queue: .main) {
        [weak self] _ in
        guard let self = self, self.rate > 0 else { return }
        self.publish()
      })
    }
    observers.append(notifications.addObserver(
      forName: AVAudioSession.interruptionNotification, object: AVAudioSession.sharedInstance(),
      queue: .main
    ) { [weak self] note in
      guard let self = self, self.rate > 0,
        let kind = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
        kind == AVAudioSession.InterruptionType.began.rawValue else { return }
      self.elapsed = self.position
      self.rate = 0
      self.publish()
      self.send("pause", seconds: 0)
    })
  }

  private func bind(_ command: MPRemoteCommand, _ action: String) {
    command.isEnabled = true
    let target = command.addTarget { [weak self] event in
      guard let self = self else { return .commandFailed }
      let position = (event as? MPChangePlaybackPositionCommandEvent)?.positionTime
      if action == "seek" && position?.isFinite != true { return .commandFailed }
      DispatchQueue.main.async { self.send(action, seconds: position ?? 0) }
      return .success
    }
    targets.append((command, target))
  }

  private func send(_ action: String, seconds: Double) {
    webView?.callAsyncJavaScript(
      "window.dispatchEvent(new CustomEvent('lume-media-command', {detail: {action, seconds}}))",
      arguments: ["action": action, "seconds": seconds], in: nil, in: .page
    ) { result in
      if case .failure(let error) = result {
        NSLog("LumeMusic media command failed: %@", error.localizedDescription)
      }
    }
  }
}

import AVFoundation
import Flutter
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    let messenger = engineBridge.pluginRegistry.registrar(forPlugin: "MeetingRecorder")!.messenger()
    let channel = FlutterMethodChannel(name: "meeting_docs/native", binaryMessenger: messenger)
    channel.setMethodCallHandler { call, result in MeetingRecorder.shared.handle(call, result) }
  }
}

// 안드로이드 RecordingService와 같은 명령(start/pause/resume/stop/status/dir/recover).
// 백그라운드 오디오 모드(Info.plist UIBackgroundModes=audio)라 화면이 꺼져도 계속 녹음된다.
// .aac(ADTS)로 저장해 앱이 죽어도 그때까지 녹음은 읽힌다.
final class MeetingRecorder: NSObject {
  static let shared = MeetingRecorder()
  private var recorder: AVAudioRecorder?
  private var state = "idle"
  private var accumulated: TimeInterval = 0
  private var resumedAt = Date()
  private var lastFile: String?
  private var lastError: String?

  private var dir: URL {
    let d = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("recordings")
    try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
    return d
  }

  private var elapsedMs: Int {
    Int((accumulated + (state == "recording" ? Date().timeIntervalSince(resumedAt) : 0)) * 1000)
  }

  func handle(_ call: FlutterMethodCall, _ result: @escaping FlutterResult) {
    switch call.method {
    case "start": start(result)
    case "pause":
      if state == "recording" { recorder?.pause(); accumulated = Double(elapsedMs) / 1000; state = "paused" }
      result(nil)
    case "resume":
      if state == "paused" { recorder?.record(); resumedAt = Date(); state = "recording" }
      result(nil)
    case "stop": stop(); result(nil)
    case "status":
      result(["state": state, "elapsedMs": elapsedMs, "lastFile": lastFile as Any, "error": lastError as Any])
    case "dir": result(dir.path)
    case "recover": result([String]())
    case "moveToBack": result(nil)
    default: result(FlutterMethodNotImplemented)
    }
  }

  private func start(_ result: @escaping FlutterResult) {
    guard state == "idle" else { return result(nil) }
    AVAudioSession.sharedInstance().requestRecordPermission { granted in
      DispatchQueue.main.async {
        guard granted else {
          self.lastError = "마이크 권한이 필요합니다. 설정에서 허용해 주세요."
          return result(nil)
        }
        do {
          let session = AVAudioSession.sharedInstance()
          try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetooth, .mixWithOthers])
          try session.setActive(true)
          let f = DateFormatter()
          f.dateFormat = "yyyyMMdd_HHmmss"
          let url = self.dir.appendingPathComponent("회의_\(f.string(from: Date())).aac")
          let r = try AVAudioRecorder(url: url, settings: [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVSampleRateKey: 16000,
            AVNumberOfChannelsKey: 1,
            AVEncoderBitRateKey: 32000,
          ])
          guard r.record() else { throw NSError(domain: "rec", code: 1, userInfo: [NSLocalizedDescriptionKey: "녹음을 시작하지 못했습니다."]) }
          self.recorder = r
          self.accumulated = 0
          self.resumedAt = Date()
          self.state = "recording"
          self.lastFile = nil
          self.lastError = nil
          NotificationCenter.default.addObserver(self, selector: #selector(self.interrupted(_:)), name: AVAudioSession.interruptionNotification, object: nil)
        } catch {
          self.lastError = error.localizedDescription
        }
        result(nil)
      }
    }
  }

  // 전화 등으로 끊겼다가 끝나면 이어서 녹음
  @objc private func interrupted(_ n: Notification) {
    guard let raw = n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
          let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
    if type == .began, state == "recording" {
      accumulated = Double(elapsedMs) / 1000
      state = "paused"
    } else if type == .ended, state == "paused", recorder != nil {
      try? AVAudioSession.sharedInstance().setActive(true)
      if recorder?.record() == true { resumedAt = Date(); state = "recording" }
    }
  }

  private func stop() {
    guard let r = recorder else { return }
    if state == "recording" { accumulated = Double(elapsedMs) / 1000 }
    r.stop()
    lastFile = r.url.path
    recorder = nil
    state = "idle"
    NotificationCenter.default.removeObserver(self, name: AVAudioSession.interruptionNotification, object: nil)
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
}

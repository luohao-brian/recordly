import AVFoundation
import AppKit
import ScreenCaptureKit

// Keep the camera stream independent and silent so its position can be
// edited later without muxing the face into the screen recording.
final class CameraEvents: NSObject, AVCaptureFileOutputRecordingDelegate {
  enum Event { case started(Double), finished, failed }
  let stream = AsyncStream<Event>.makeStream()

  func fileOutput(_ output: AVCaptureFileOutput, didStartRecordingTo url: URL,
                  from connections: [AVCaptureConnection]) {
    stream.continuation.yield(.started(CACurrentMediaTime()))
  }

  func fileOutput(_ output: AVCaptureFileOutput, didFinishRecordingTo url: URL,
                  from connections: [AVCaptureConnection], error: Error?) {
    let completed = (error as NSError?)?.userInfo[AVErrorRecordingSuccessfullyFinishedKey] as? Bool
    stream.continuation.yield(error == nil || completed == true ? .finished : .failed)
    stream.continuation.finish()
  }
}

@MainActor
final class Camera {
  private let session = AVCaptureSession()
  private let movie = AVCaptureMovieFileOutput()
  private let callbacks = CameraEvents()
  private let url: URL

  init(url: URL) throws {
    self.url = url
    guard let device = AVCaptureDevice.default(for: .video) else {
      throw WindowCapture.Failure.unavailable
    }
    let input = try AVCaptureDeviceInput(device: device)
    if session.canSetSessionPreset(.hd1280x720) { session.sessionPreset = .hd1280x720 }
    guard session.canAddInput(input) else { throw WindowCapture.Failure.unavailable }
    session.addInput(input)
    guard session.canAddOutput(movie) else { throw WindowCapture.Failure.unavailable }
    session.addOutput(movie)
    session.startRunning()
  }

  func start() async throws -> Double {
    movie.startRecording(to: url, recordingDelegate: callbacks)
    var events = callbacks.stream.stream.makeAsyncIterator()
    guard case .started(let timestamp) = await events.next() else {
      throw WindowCapture.Failure.recordingFailed
    }
    return timestamp
  }

  func finish() async throws {
    if movie.isRecording { movie.stopRecording() }
    var events = callbacks.stream.stream.makeAsyncIterator()
    guard case .finished = await events.next() else { throw WindowCapture.Failure.recordingFailed }
  }

  func close() { session.stopRunning() }
}

struct CaptureReceipt: Encodable {
  let autoZoom: Bool
  let durationMs: Int
  let webcamOffsetMs: Int?
  let audioTracks: Int
  let microphone: Bool
  let systemAudio: Bool
}

final class Recorder: NSObject, SCRecordingOutputDelegate, SCStreamDelegate, SCStreamOutput {
  let events = AsyncStream<String>.makeStream()

  // Delivered on the main queue. The recording delegate may announce readiness
  // several frames after the first sample. Keep only its clock, never the image.
  private(set) var firstVideoTime: Double?
  func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer,
              of type: SCStreamOutputType) {
    guard firstVideoTime == nil, type == .screen, sample.isValid,
      let info = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false)
        as? [[SCStreamFrameInfo: Any]],
      info.first?[.status] as? Int == SCFrameStatus.complete.rawValue
    else { return }
    firstVideoTime = sample.presentationTimeStamp.seconds
  }

  func recordingOutputDidStartRecording(_ output: SCRecordingOutput) {
    events.continuation.yield("started")
  }
  func recordingOutputDidFinishRecording(_ output: SCRecordingOutput) {
    events.continuation.yield("finished")
  }
  func recordingOutput(_ output: SCRecordingOutput, didFailWithError error: Error) {
    events.continuation.yield("failed")
  }
  func stream(_ stream: SCStream, didStopWithError error: Error) {
    events.continuation.yield("failed")
  }
}

@main
struct WindowCapture {
  enum Failure: Error { case unavailable, recordingFailed }

  @MainActor static func main() async {
    do {
      try await run()
    } catch {
      FileHandle.standardError.write(
        Data("Window capture failed: \(error.localizedDescription)\n".utf8))
      exit(EXIT_FAILURE)
    }
  }

  static func requireAccess(_ type: AVMediaType) async throws {
    switch AVCaptureDevice.authorizationStatus(for: type) {
    case .authorized: return
    case .notDetermined:
      if await AVCaptureDevice.requestAccess(for: type) { return }
    default: break
    }
    throw Failure.unavailable
  }

  @MainActor static func run() async throws {
    umask(0o077)
    NSApplication.shared.setActivationPolicy(.prohibited)
    var args = CommandLine.arguments
    var flags = Set<String>()
    while args.count > 1 && args[1].hasPrefix("--") {
      let flag = args.remove(at: 1)
      guard ["--background", "--microphone", "--system-audio", "--webcam", "--no-auto-zoom"].contains(flag)
      else { throw Failure.unavailable }
      flags.insert(flag)
    }
    let background = flags.contains("--background")
    if args.count == 3 && args[1] == "list" {
      let content = try await SCShareableContent.excludingDesktopWindows(
        true, onScreenWindowsOnly: !background)
      let windows: [[String: Any]] = content.windows.compactMap { window in
        guard let app = window.owningApplication, app.applicationName == args[2],
          window.windowLayer == 0, window.frame.width > 100, window.frame.height > 60
        else { return nil }
        return ["id": window.windowID, "pid": app.processID, "title": window.title ?? ""]
      }
      FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: windows))
      return
    }
    guard args.count == 5, let id = UInt32(args[1]), let pid = Int32(args[2]),
      let seconds = Int(args[3]), (1...300).contains(seconds)
    else { throw Failure.unavailable }
    let content = try await SCShareableContent.excludingDesktopWindows(
      true, onScreenWindowsOnly: !background)
    guard
      let window = content.windows.first(where: {
        $0.windowID == id && $0.owningApplication?.processID == pid && $0.windowLayer == 0
      })
    else { throw Failure.unavailable }
    let filter = SCContentFilter(desktopIndependentWindow: window)
    let config = SCStreamConfiguration()
    let frame = window.frame
    let scale = min(CGFloat(filter.pointPixelScale), 3840 / frame.width, 2160 / frame.height)
    config.width = Int(frame.width * scale) / 2 * 2
    config.height = Int(frame.height * scale) / 2 * 2
    // Match the desktop recorder for foreground interaction. Background
    // captures have no pointer track and retain the lower resource budget.
    config.minimumFrameInterval = CMTime(value: 1, timescale: background ? 30 : 60)
    config.showsCursor = false
    let microphone = flags.contains("--microphone")
    let systemAudio = flags.contains("--system-audio")
    if microphone {
      try await requireAccess(.audio)
      guard let mic = AVCaptureDevice.default(for: .audio) else { throw Failure.unavailable }
      config.microphoneCaptureDeviceID = mic.uniqueID
    }
    config.capturesAudio = systemAudio
    config.captureMicrophone = microphone
    config.ignoreShadowsSingleWindow = true
    let file = SCRecordingOutputConfiguration()
    file.outputURL = URL(fileURLWithPath: args[4])
    file.outputFileType = .mp4
    file.videoCodecType = .h264
    let recorder = Recorder()
    let stream = SCStream(filter: filter, configuration: config, delegate: recorder)
    let output = SCRecordingOutput(configuration: file, delegate: recorder)
    if !background || flags.contains("--webcam") {
      try stream.addStreamOutput(recorder, type: .screen, sampleHandlerQueue: .main)
    }
    try stream.addRecordingOutput(output)
    var camera: Camera?
    if flags.contains("--webcam") {
      try await requireAccess(.video)
      camera = try Camera(url: URL(fileURLWithPath: args[4] + ".webcam.mov"))
    }
    defer { camera?.close() }
    try await stream.startCapture()
    var events = recorder.events.stream.makeAsyncIterator()
    guard await events.next() == "started" else { throw Failure.recordingFailed }
    let start = CACurrentMediaTime()
    let pointer = background ? nil : WindowPointer(pid: pid, id: id, frame: frame, start: start)
    defer { pointer?.stop() }
    let cameraStart = try await camera?.start()
    FileHandle.standardOutput.write(Data("ready\n".utf8))
    // Closing the parent pipe also ends a capture if the MCP client disconnects.
    let stop = recorder.events.continuation
    FileHandle.standardInput.readabilityHandler = { handle in
      handle.readabilityHandler = nil
      stop.yield("stop")
    }
    let sampler = Task { @MainActor in
      while !Task.isCancelled {
        let elapsed = CACurrentMediaTime() - start
        if elapsed >= Double(seconds) {
          stop.yield("stop")
          break
        }
        pointer?.poll()
        try? await Task.sleep(for: .milliseconds(16))
      }
    }
    let reason = await events.next()
    FileHandle.standardInput.readabilityHandler = nil
    sampler.cancel()
    await sampler.value
    pointer?.stop()
    guard reason == "stop" else { throw Failure.recordingFailed }
    try await stream.stopCapture()
    try await camera?.finish()
    while let event = await events.next() {
      if event == "failed" { throw Failure.recordingFailed }
      if event == "finished" { break }
    }
    let asset = AVURLAsset(url: file.outputURL)
    let duration = try await asset.load(.duration).seconds
    let audioTracks = try await asset.loadTracks(withMediaType: .audio).count
    guard duration.isFinite && duration > 0 else { throw Failure.recordingFailed }
    let leadMs = videoLeadMs(firstFrame: recorder.firstVideoTime, ready: start, duration: duration)
    if let pointer {
      try JSONEncoder().encode(pointer.track.samples.map { $0.shifted(by: leadMs) }).write(
        to: URL(fileURLWithPath: args[4] + ".cursor.json"), options: .withoutOverwriting)
    }
    // A disconnected MCP client may no longer be listening to stdout.
    // Leave a receipt only once both video files have been finalized.
    let receipt = CaptureReceipt(
      autoZoom: !background && !flags.contains("--no-auto-zoom"),
      durationMs: Int(duration * 1000),
      webcamOffsetMs: cameraStart.map { Int(($0 - start) * 1000) + leadMs },
      audioTracks: audioTracks, microphone: microphone, systemAudio: systemAudio)
    try JSONEncoder().encode(receipt).write(
      to: URL(fileURLWithPath: args[4] + ".capture.json"), options: .withoutOverwriting)
    print(receipt.durationMs)
  }
}

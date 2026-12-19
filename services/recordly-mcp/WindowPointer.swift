import AppKit
import CoreGraphics

func videoLeadMs(firstFrame: Double?, ready: Double, duration: Double) -> Int {
  guard let firstFrame else { return 0 }
  let lead = ready - firstFrame
  // Fall back to the old origin for invalid or unrelated time bases.
  guard lead.isFinite, lead > 0, lead < duration, lead < 12 else { return 0 }
  return Int((lead * 1000).rounded())
}

struct Sample: Codable {
  let timeMs: Int
  let cx: Double
  let cy: Double
  let interactionType: String
  let cursorVisible: Bool

  func shifted(by offset: Int) -> Sample {
    Sample(timeMs: timeMs + offset, cx: cx, cy: cy,
           interactionType: interactionType, cursorVisible: cursorVisible)
  }
}

// A window-directed click can leave both the global cursor and button state
// unchanged. Keep its last observed location until the physical mouse moves.
struct WindowPointerTrack {
  let id: CGWindowID
  let frame: CGRect
  private(set) var samples = [Sample]()
  private var routedPoint: CGPoint?
  private var previousPoint: CGPoint?
  private var down = false

  init(id: CGWindowID, frame: CGRect) {
    self.id = id
    self.frame = frame
  }

  private mutating func append(_ ms: Int, _ point: CGPoint?, _ action: String) {
    samples.append(Sample(
      timeMs: ms, cx: point.map { ($0.x - frame.minX) / frame.width } ?? 0.5,
      cy: point.map { ($0.y - frame.minY) / frame.height } ?? 0.5,
      interactionType: action, cursorVisible: point != nil))
  }

  mutating func receive(ms: Int, target: Int64, front: Bool, point: CGPoint, type: CGEventType) {
    guard front, target == Int64(id), frame.contains(point) else { return }
    let action: String
    switch type {
    case .leftMouseDown:
      guard !down else { return }
      down = true
      action = "click"
    case .leftMouseUp:
      guard down else { return }
      down = false
      action = "mouseup"
    case .leftMouseDragged, .mouseMoved:
      action = "move"
    default: return
    }
    routedPoint = point
    // Keep button edges even if both occur between two sampling ticks.
    if action == "move", let last = samples.last, last.cursorVisible,
       ms - last.timeMs < 8 { return }
    append(ms, point, action)
  }

  mutating func poll(ms: Int, point: CGPoint, front: Bool, pressed: Bool?) {
    if !front || (previousPoint != nil && previousPoint != point) { routedPoint = nil }
    previousPoint = point
    let position = routedPoint ?? point
    let visible = front && frame.contains(position)
    var action = "move"
    if let pressed {
      // No event access. Retain the existing polling path, without prompting.
      if visible && samples.last?.cursorVisible == true && pressed != down {
        action = pressed ? "click" : "mouseup"
      }
      down = pressed
    } else if !visible {
      down = false
    }
    append(ms, visible ? position : nil, action)
  }
}

@MainActor
final class WindowPointer {
  private let pid: pid_t
  private let start: Double
  private var tap: CFMachPort?
  private(set) var track: WindowPointerTrack
  private var front: Bool { NSWorkspace.shared.frontmostApplication?.processIdentifier == pid }
  private var ms: Int { Int((CACurrentMediaTime() - start) * 1000) }

  init(pid: pid_t, id: CGWindowID, frame: CGRect, start: Double) {
    self.pid = pid
    self.start = start
    track = WindowPointerTrack(id: id, frame: frame)
    guard CGPreflightListenEventAccess() || AXIsProcessTrusted() else { return }
    let types: [CGEventType] = [.leftMouseDown, .leftMouseUp, .mouseMoved, .leftMouseDragged]
    let mask = types.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << $1.rawValue) }
    guard let port = CGEvent.tapCreateForPid(
      pid: pid, place: .tailAppendEventTap, options: .listenOnly, eventsOfInterest: mask,
      callback: { _, type, event, context in
        if let context {
          // This tap is installed exclusively on the main run loop.
          MainActor.assumeIsolated {
            let owner = Unmanaged<WindowPointer>.fromOpaque(context).takeUnretainedValue()
            owner.track.receive(ms: owner.ms,
              target: event.getIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent),
              front: owner.front, point: event.location, type: type)
          }
        }
        return .passUnretained(event)
      }, userInfo: Unmanaged.passUnretained(self).toOpaque()),
      let source = CFMachPortCreateRunLoopSource(nil, port, 0) else { return }
    tap = port
    CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
    CGEvent.tapEnable(tap: port, enable: true)
  }

  func poll() {
    guard let point = CGEvent(source: nil)?.location else { return }
    let listening = tap.map { CGEvent.tapIsEnabled(tap: $0) } ?? false
    let pressed = listening ? nil : CGEventSource.buttonState(.combinedSessionState, button: .left)
    track.poll(ms: ms, point: point, front: front, pressed: pressed)
  }

  func stop() {
    if let tap { CFMachPortInvalidate(tap) }
    tap = nil
  }
}

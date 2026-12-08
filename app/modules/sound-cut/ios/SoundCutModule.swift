// Says when something takes the sound away: a call or Siri (an interruption), or headphones taken out.
import AVFAudio
import ExpoModulesCore

public class SoundCutModule: Module {
  private var watching: [NSObjectProtocol] = []

  public func definition() -> ModuleDefinition {
    Name("SoundCut")
    Events("cut")

    OnCreate {
      self.watch(AVAudioSession.interruptionNotification, AVAudioSessionInterruptionTypeKey, AVAudioSession.InterruptionType.began.rawValue)
      self.watch(AVAudioSession.routeChangeNotification, AVAudioSessionRouteChangeReasonKey, AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue)
    }

    OnDestroy {
      self.watching.forEach { NotificationCenter.default.removeObserver($0) }
    }
  }

  private func watch(_ name: Notification.Name, _ key: String, _ value: UInt) {
    watching.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { [weak self] note in
      if note.userInfo?[key] as? UInt == value { self?.sendEvent("cut") }
    })
  }
}

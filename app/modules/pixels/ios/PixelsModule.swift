// A picture enlarged by repeating its pixels. React Native's own Image always smooths, and has no setting for it.
import ExpoModulesCore
import UIKit

public class PixelsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("Pixels")
    View(PixelsView.self) {
      Prop("uri") { (view: PixelsView, uri: URL?) in view.show(uri) }
    }
  }
}

class PixelsView: ExpoView {
  private static let kept = NSCache<NSURL, UIImage>()
  private let picture = UIImageView()
  private var uri: URL?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    picture.contentMode = .scaleAspectFit
    picture.layer.magnificationFilter = .nearest
    addSubview(picture)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    picture.frame = bounds
  }

  func show(_ new: URL?) {
    if new == uri { return }
    uri = new
    picture.image = new.flatMap { PixelsView.kept.object(forKey: $0 as NSURL) }
    guard let new, picture.image == nil else { return }
    // Not URLSession alone: in a build that carries its own pictures, this is a file.
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      guard let data = try? Data(contentsOf: new), let image = UIImage(data: data) else { return }
      PixelsView.kept.setObject(image, forKey: new as NSURL)
      DispatchQueue.main.async {
        if self?.uri == new { self?.picture.image = image }
      }
    }
  }
}

Pod::Spec.new do |s|
  s.name            = 'PhoneMind'
  s.version         = '1.0.0'
  s.summary         = "This iPhone's own AI: Apple's on-device model"
  s.author          = 'CodeMusic'
  s.homepage        = 'https://github.com/CodeMusic/the-tiiny-daemons'
  s.license         = 'UNLICENSED'
  s.platforms       = { :ios => '16.4' }
  s.source          = { :git => 'https://github.com/CodeMusic/the-tiiny-daemons.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.weak_frameworks = 'FoundationModels' # iOS 26 and later only
  s.source_files    = '**/*.swift'
end

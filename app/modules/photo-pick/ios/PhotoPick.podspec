Pod::Spec.new do |s|
  s.name            = 'PhotoPick'
  s.version         = '1.0.0'
  s.summary         = 'One photo, picked in the picker iOS provides and made small'
  s.author          = 'CodeMusic'
  s.homepage        = 'https://github.com/CodeMusic/the-tiiny-daemons'
  s.license         = 'UNLICENSED'
  s.platforms       = { :ios => '16.4' }
  s.source          = { :git => 'https://github.com/CodeMusic/the-tiiny-daemons.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files    = '**/*.swift'
end

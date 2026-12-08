Pod::Spec.new do |s|
  s.name            = 'SoundCut'
  s.version         = '1.0.0'
  s.summary         = 'Says when something takes the sound away from the app'
  s.author          = 'CodeMusic'
  s.homepage        = 'https://github.com/CodeMusic/the-tiiny-daemons'
  s.license         = 'UNLICENSED'
  s.platforms       = { :ios => '16.4' }
  s.source          = { :git => 'https://github.com/CodeMusic/the-tiiny-daemons.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files    = '**/*.swift'
end

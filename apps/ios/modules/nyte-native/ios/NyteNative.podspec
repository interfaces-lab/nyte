Pod::Spec.new do |s|
  s.name = 'NyteNative'
  s.version = '1.0.0'
  s.summary = 'Haptics and hardware keyboard commands for Nyte.'
  s.description = 'Plays system haptics and reports hardware keyboard commands to JavaScript.'
  s.license = 'MIT'
  s.author = 'Nyte'
  s.homepage = 'https://github.com/interfaces-lab/nyte'
  s.source = { git: 'https://github.com/interfaces-lab/nyte.git' }
  s.platforms = { ios: '17.0' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = ['ImageIO', 'UIKit', 'UniformTypeIdentifiers']
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end

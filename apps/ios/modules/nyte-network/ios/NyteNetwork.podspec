Pod::Spec.new do |s|
  s.name = 'NyteNetwork'
  s.version = '1.0.0'
  s.summary = 'Network path changes for Nyte.'
  s.description = 'Reports when the network path changes, so Nyte can reconnect to its host at once.'
  s.license = 'MIT'
  s.author = 'Nyte'
  s.homepage = 'https://github.com/interfaces-lab/nyte'
  s.source = { git: 'https://github.com/interfaces-lab/nyte.git' }
  s.platforms = { ios: '17.0' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = ['Network']
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end

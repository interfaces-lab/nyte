Pod::Spec.new do |s|
  s.name = 'NyteForward'
  s.version = '1.0.0'
  s.summary = 'Loopback listeners for Nyte port forwarding.'
  s.description = 'Listens on the phone loopback for a port the host serves, and shows the page in an in-app browser.'
  s.license = 'MIT'
  s.author = 'Nyte'
  s.homepage = 'https://github.com/interfaces-lab/nyte'
  s.source = { git: 'https://github.com/interfaces-lab/nyte.git' }
  s.platforms = { ios: '17.0' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = ['Network', 'SafariServices']
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end

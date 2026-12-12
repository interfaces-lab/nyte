vt = File.join(__dir__, 'Frameworks', 'GhosttyVt.xcframework')

unless File.directory?(vt)
  script = File.join(__dir__, '..', 'scripts', 'link-vt.sh')
  system('sh', script, exception: true)
end

Pod::Spec.new do |s|
  s.name = 'NyteTerminal'
  s.version = '1.0.0'
  s.summary = 'A terminal on the Nyte host, drawn with libghostty.'
  s.description = "Restores the host's libghostty snapshot, feeds it the terminal's raw bytes, draws it with CoreText and takes typing."
  s.license = 'MIT'
  s.author = 'Nyte'
  s.homepage = 'https://github.com/interfaces-lab/nyte'
  s.source = { git: 'https://github.com/interfaces-lab/nyte.git' }
  s.platforms = { ios: '26.0' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = ['UIKit', 'CoreText']
  s.source_files = '*.swift'
  s.vendored_frameworks = 'Frameworks/GhosttyVt.xcframework'
  # libghostty-vt is built for arm64 only: the iPhone and the Simulator on Apple silicon.
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'EXCLUDED_ARCHS[sdk=iphonesimulator*]' => 'x86_64' }
  s.user_target_xcconfig = { 'EXCLUDED_ARCHS[sdk=iphonesimulator*]' => 'x86_64' }
end

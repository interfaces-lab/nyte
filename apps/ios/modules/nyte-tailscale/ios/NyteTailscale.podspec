core = File.join(__dir__, 'Frameworks', 'NyteTailscaleCore.xcframework')

unless File.directory?(core)
  raise "nyte-tailscale: #{core} isn't built. Run `sh modules/nyte-tailscale/scripts/build-core.sh` " \
        'from apps/ios; the with-tailscale-core config plugin does it on every prebuild.'
end

Pod::Spec.new do |s|
  s.name = 'NyteTailscale'
  s.version = '1.0.0'
  s.summary = "Nyte's own device on the tailnet."
  s.description = 'Runs Tailscale inside Nyte, signs it in, and dials the tailnet for the host connection.'
  s.license = 'MIT'
  s.author = 'Nyte'
  s.homepage = 'https://github.com/interfaces-lab/nyte'
  s.source = { git: 'https://github.com/interfaces-lab/nyte.git' }
  s.platforms = { ios: '26.0' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = ['AuthenticationServices', 'CoreFoundation', 'Network', 'Security']
  s.libraries = ['resolv']
  s.source_files = '*.swift'
  s.vendored_frameworks = 'Frameworks/NyteTailscaleCore.xcframework'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end

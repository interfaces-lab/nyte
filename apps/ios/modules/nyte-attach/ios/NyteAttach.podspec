Pod::Spec.new do |s|
  s.name = 'NyteAttach'
  s.version = '1.0.0'
  s.summary = 'Paste, drop and video export for the Nyte composer.'
  s.description = 'Takes images, videos and files the composer field pastes or a drop brings, and exports videos as MP4s under the upload limit.'
  s.license = 'MIT'
  s.author = 'Nyte'
  s.homepage = 'https://github.com/interfaces-lab/nyte'
  s.source = { git: 'https://github.com/interfaces-lab/nyte.git' }
  s.platforms = { ios: '18.0' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = ['AVFoundation', 'Photos', 'UniformTypeIdentifiers']
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end

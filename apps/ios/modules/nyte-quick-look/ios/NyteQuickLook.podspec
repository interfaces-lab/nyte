Pod::Spec.new do |s|
  s.name = 'NyteQuickLook'
  s.version = '1.0.0'
  s.summary = 'Quick Look and the Files picker for Nyte.'
  s.description = 'Previews a file the app wrote with QLPreviewController and picks files with UIDocumentPickerViewController.'
  s.license = 'MIT'
  s.author = 'Nyte'
  s.homepage = 'https://github.com/interfaces-lab/nyte'
  s.source = { git: 'https://github.com/interfaces-lab/nyte.git' }
  s.platforms = { ios: '17.0' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = ['QuickLook', 'UniformTypeIdentifiers']
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end

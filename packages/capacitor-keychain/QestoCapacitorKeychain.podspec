require 'json'

package = JSON.parse(File.read(File.join(__dir__, 'package.json')))

# CocoaPods fallback for projects created with `npx cap add ios --packagemanager CocoaPods`.
# Swift Package Manager (the Capacitor 9 default) uses Package.swift instead.
Pod::Spec.new do |s|
  s.name = 'QestoCapacitorKeychain'
  s.version = package['version']
  s.summary = package['description']
  s.license = { :type => 'Proprietary' }
  s.homepage = 'https://qesto.cc'
  s.author = package['author']
  s.source = { :git => 'https://github.com/SolarnodeCC/Qesto.git', :tag => s.version.to_s }
  s.source_files = 'ios/Sources/QestoKeychainPlugin/**/*.swift'
  s.ios.deployment_target = '16.0'
  s.dependency 'Capacitor'
  s.frameworks = 'Security'
  s.swift_version = '5.9'
end

import Foundation
import Security
import ServiceManagement
import SwiftUI

// Serialize Keychain access away from the UI. Keep the band code out of
// preferences, the login item's arguments and the app bundle.
actor BandKeychain {
    private let service: String

    init(service: String = "com.gathermesh.monitor-mixer.bridge") {
        self.service = service
    }

    private var item: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: "paired-band",
            kSecAttrSynchronizable as String: false
        ]
    }

    private func check(_ result: OSStatus) throws {
        guard result == errSecSuccess else {
            throw NSError(domain: NSOSStatusErrorDomain, code: Int(result))
        }
    }

    func read() throws -> String? {
        var query = item
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        try check(status)
        guard let data = result as? Data, let value = String(data: data, encoding: .utf8) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        return value
    }

    func save(_ code: String) throws {
        let values: [String: Any] = [
            kSecAttrLabel as String: "MonitorPilot Bridge band code",
            kSecValueData as String: Data(code.utf8)
        ]
        let status = SecItemAdd(item.merging(values) { _, new in new } as CFDictionary, nil)
        if status == errSecDuplicateItem {
            try check(SecItemUpdate(item as CFDictionary, values as CFDictionary))
        } else {
            try check(status)
        }
    }

    func remove() throws {
        let status = SecItemDelete(item as CFDictionary)
        if status != errSecItemNotFound { try check(status) }
    }
}

@MainActor
final class LoginItem: ObservableObject {
    @Published private(set) var status = SMAppService.mainApp.status
    @Published var error: String?
    var enabled: Bool { status == .enabled }
    var needsApproval: Bool { status == .requiresApproval }

    func refresh() {
        status = SMAppService.mainApp.status
    }

    func setEnabled(_ enable: Bool) {
        refresh()
        if enable && needsApproval {
            openSettings()
            return
        }
        guard enabled != enable else { return }
        do {
            if enable {
                try SMAppService.mainApp.register()
            } else {
                try SMAppService.mainApp.unregister()
            }
        } catch {
            refresh()
            if !needsApproval && enabled != enable {
                self.error = error.localizedDescription
            }
            return
        }
        refresh()
    }

    func openSettings() {
        SMAppService.openSystemSettingsLoginItems()
    }
}

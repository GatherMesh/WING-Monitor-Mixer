import Foundation

@main
@MainActor
struct BridgePreferencesTests {
    enum Failure: Error { case timeout(String), unexpectedStorage }

    static func main() async throws {
        // Act as the desktop worker, exercising the real pipe in both directions.
        if CommandLine.arguments.dropFirst().first == "--desktop" {
            let phase: String
            switch readLine() {
            case "ABCDEF": phase = "waiting"
            case "ABCDEF234567": phase = "ready"
            case "XYZXYZ": phase = "offline"
            default: phase = "invalid"
            }
            let line = #"{"phase":"\#(phase)","status":{"ip":"","clients":0,"mixes":5}}"#
            FileHandle.standardOutput.write(Data((line + "\n").utf8))
            if phase != "invalid" { _ = readLine() }
            return
        }

        let store = BandKeychain(service: "com.gathermesh.monitor-mixer.bridge.test." + UUID().uuidString)
        do {
            try await checkPairing(store)
            try await store.remove()
        } catch {
            try? await store.remove()
            throw error
        }
        print("Bridge pairing, startup, disconnect, offline, revocation and forget passed.")
    }

    static func checkPairing(_ store: BandKeychain) async throws {
        func freshApp() -> Bridge {
            Bridge(keychain: store, executable: Bundle.main.executableURL!)
        }
        func checkStored(_ expected: String?) async throws {
            guard try await store.read() == expected else { throw Failure.unexpectedStorage }
        }
        func waitFor(_ phase: String, on bridge: Bridge) async throws {
            for _ in 0..<200 {
                if bridge.report.phase == phase && !bridge.storageBusy { return }
                try await Task.sleep(for: .milliseconds(25))
            }
            throw Failure.timeout(phase)
        }

        let first = freshApp()
        await first.restore()
        precondition(!first.running && !first.paired)
        for (input, phase) in [("ZZZZZZ", "invalid"), ("XYZXYZ", "offline")] {
            first.input = input
            first.connect()
            try await waitFor(phase, on: first)
            first.stop()
            try await checkStored(nil)
        }
        for (input, phase) in [("abc-def", "waiting"), ("ABCDEF234567", "ready")] {
            first.input = input
            first.connect()
            try await waitFor(phase, on: first)
            first.stop()
            precondition(first.paired && !first.running)
            try await checkStored(input.uppercased().replacingOccurrences(of: "-", with: ""))

            let restarted = freshApp()
            await restarted.restore()
            try await waitFor(phase, on: restarted)
            precondition(restarted.running && restarted.input.isEmpty)
            await restarted.forget()
            precondition(!restarted.running && !restarted.paired)
            try await checkStored(nil)
            await first.restore()
            precondition(!first.running && !first.paired)
        }

        try await store.save("XYZXYZ")
        await first.restore()
        try await waitFor("offline", on: first)
        try await checkStored("XYZXYZ")
        first.stop()

        try await store.save("ZZZZZZ")
        await first.restore()
        try await waitFor("invalid", on: first)
        precondition(!first.paired && !first.running)
        try await checkStored(nil)
    }
}

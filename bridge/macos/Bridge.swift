import AppKit
import SwiftUI

private let gold = Color(red: 1, green: 0.81, blue: 0.28)
private let canvas = Color(red: 0.072, green: 0.08, blue: 0.094)
private let adminURL = URL(string: "https://monitorpilot.org/admin/")!

struct Report: Decodable {
    struct Status: Decodable {
        var revision: Int?
        var ip = ""
        var mixes = 0
        var clients = 0
        var issue: String?
    }
    var phase = "idle"
    var status = Status()

    var title: String {
        switch phase {
        case "idle": return "Pair with a band"
        case "invalid": return "Check the band code"
        case "failed": return "Bridge stopped"
        case "waiting": return status.ip.isEmpty ? "Waiting for mixer IP" : "No enabled mixes"
        case "ready": return status.clients > 0 ? "Bridge active" : "Ready for musicians"
        case "updating": return "Updating mixes"
        case "offline": return "Reconnecting"
        default: return "Connecting…"
        }
    }

    var note: String {
        switch phase {
        case "invalid": return "Use the current band code. Personal mix codes can’t pair a bridge."
        case "failed": return "The local bridge closed. Try connecting again."
        case "waiting": return status.ip.isEmpty ? "Publish the WING address under Network in the admin portal." : "Enable a mix in the admin portal and publish your changes."
        case "ready": return status.issue ?? (status.clients > 0 ? "Each musician controls their assigned mix." : "The first musician to join will read the desk.")
        case "updating": return "Loading the latest published settings."
        case "offline": return "Check your internet connection and make sure another bridge isn’t running."
        case "idle": return "Enter the band code from the admin portal to load the mixer and enabled mixes."
        default: return "Checking the band and loading mixer settings."
        }
    }
}

@MainActor
final class Bridge: ObservableObject {
    @Published private(set) var report = Report() {
        didSet { onUpdate?() }
    }
    @Published var input = ""
    @Published private var savedCode: String?
    @Published private(set) var storageBusy = false
    @Published var storageError: String?
    private let keychain: BandKeychain
    private let executable: URL

    init(keychain: BandKeychain = BandKeychain(),
         executable: URL = Bundle.main.executableURL!.deletingLastPathComponent()
            .appendingPathComponent("monitorpilot-bridge-core")) {
        self.keychain = keychain
        self.executable = executable
    }

    var paired: Bool { savedCode != nil }

    func restore() async {
        guard !running, !storageBusy else { return }
        storageBusy = true
        do {
            savedCode = try await keychain.read()
        } catch {
            storageError = "Couldn’t read the band code from Keychain. You can still pair manually."
        }
        storageBusy = false
        if paired && valid { connect() }
    }

    func forget(phase: String = "idle") async {
        guard !storageBusy else { return }
        stop(phase: phase)
        storageBusy = true
        defer { storageBusy = false }
        do {
            try await keychain.remove()
            savedCode = nil
        } catch {
            storageError = "Keychain couldn’t remove the saved code. Unlock your login keychain and try again."
        }
    }

    private func remember(_ code: String) async {
        storageBusy = true
        defer { storageBusy = false }
        do {
            try await keychain.save(code)
            savedCode = code
        } catch {
            storageError = "Keychain couldn’t save the code. You’ll need to pair again next time."
        }
    }

    var onUpdate: (() -> Void)?
    private var child: Process?
    private var commandPipe: Pipe?
    var running: Bool { child != nil }
    var code: String {
        savedCode ?? input.uppercased().filter { !$0.isWhitespace && $0 != "-" }
    }
    var valid: Bool {
        [6, 12].contains(code.count) && code.allSatisfy { "ABCDEFGHJKLMNPQRSTUVWXYZ23456789".contains($0) }
    }

    func connect() {
        guard !running && valid && !storageBusy else { return }
        let pairing = code
        let worker = Process()
        worker.executableURL = executable
        worker.arguments = ["--desktop"]
        let inputPipe = Pipe()
        let events = Pipe()
        worker.standardInput = inputPipe
        worker.standardOutput = events
        worker.standardError = FileHandle.nullDevice
        do {
            try worker.run()
            child = worker
            commandPipe = inputPipe
            report = Report(phase: "connecting")
            try inputPipe.fileHandleForWriting.write(contentsOf: Data((pairing + "\n").utf8))
            input = ""
        } catch {
            stop(phase: "failed")
            return
        }
        Task {
            var shouldSave = !paired
            do {
                for try await line in events.fileHandleForReading.bytes.lines {
                    guard child === worker else { return }
                    let next = try JSONDecoder().decode(Report.self, from: Data(line.utf8))
                    if next.phase == "invalid" {
                        if savedCode == pairing {
                            await forget(phase: "invalid")
                        } else {
                            stop(phase: "invalid")
                        }
                        return
                    }
                    report = next
                    // Both phases mean the band snapshot was verified. Going
                    // offline or starting a connection alone is not enough.
                    if shouldSave && ["waiting", "ready"].contains(next.phase) {
                        shouldSave = false
                        await remember(pairing)
                    }
                }
            } catch { /* Malformed or interrupted status stream. Stop control. */ }
            if child === worker { stop(phase: "failed") }
        }
    }

    func stop(phase: String = "idle") {
        let worker = child
        child = nil
        try? commandPipe?.fileHandleForWriting.close()
        commandPipe = nil
        if let worker, worker.isRunning { worker.terminate() }
        input = ""
        report = Report(phase: phase)
    }
}

struct Mark: View {
    var body: some View {
        HStack(spacing: 3) {
            ForEach([6, 17, 26, 13, 5], id: \.self) { height in
                Capsule().frame(width: 4, height: CGFloat(height))
            }
        }.foregroundStyle(gold).accessibilityHidden(true)
    }
}

struct Panel: View {
    @ObservedObject var bridge: Bridge
    @ObservedObject var login: LoginItem
    @State private var confirmForget = false
    @FocusState private var focused: Bool
    private var report: Report { bridge.report }
    private var route: Report.Status { report.status }
    private var warning: Bool { ["failed", "invalid", "offline"].contains(report.phase) || route.issue != nil }

    private var paused: Bool { bridge.paired && !bridge.running && report.phase == "idle" }
    private var canAct: Bool { bridge.running || (bridge.valid && !bridge.storageBusy) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 11) {
                Mark()
                Text("MonitorPilot Bridge").font(.system(size: 17, weight: .semibold))
                Spacer()
                Circle().fill(warning ? Color.orange : report.phase == "ready" ? .green : bridge.running ? gold : .gray)
                    .frame(width: 8, height: 8)
                Text(bridge.running ? route.revision == nil ? "Connecting" : "Rev. \(route.revision!)" : "Disconnected")
                    .font(.system(size: 12, weight: .medium)).foregroundStyle(.secondary)
            }
            Divider().padding(.vertical, 18)
            Text(paused ? "Band saved" : report.title).font(.system(size: 23, weight: .semibold))
            Text(paused ? "Reconnect now or open MonitorPilot Bridge again to reconnect automatically." : report.note).font(.system(size: 14)).lineSpacing(2)
                .foregroundStyle(warning ? .orange : .secondary)
                .fixedSize(horizontal: false, vertical: true).padding(.top, 6)
            if bridge.running {
                VStack(spacing: 12) {
                    row("network", "Mixer IP", route.revision == nil ? "—" : route.ip.isEmpty ? "Not set" : route.ip)
                    Divider()
                    row("slider.horizontal.3", "Enabled mixes", route.revision == nil ? "—" : String(route.mixes))
                    Divider()
                    row("person.2", "Connected clients", String(route.clients))
                }.padding(15).background(.white.opacity(0.055), in: RoundedRectangle(cornerRadius: 12))
                .padding(.top, 18)
            } else if bridge.paired {
                Label("Band code saved in Keychain", systemImage: "lock.fill")
                    .font(.system(size: 13, weight: .medium))
                    .padding(15).frame(maxWidth: .infinity, alignment: .leading)
                    .background(.white.opacity(0.055), in: RoundedRectangle(cornerRadius: 12))
                    .padding(.top, 20)
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Band code").font(.system(size: 13, weight: .medium))
                    HStack {
                        SecureField("AAA-AAA", text: $bridge.input)
                            .textFieldStyle(.plain).font(.system(size: 16, design: .monospaced))
                            .focused($focused).onSubmit { bridge.connect() }
                        Button {
                            if let pasted = NSPasteboard.general.string(forType: .string) {
                                bridge.input = pasted
                                focused = true
                            }
                        } label: {
                            Label("Paste", systemImage: "doc.on.clipboard").font(.system(size: 12, weight: .medium))
                        }.buttonStyle(.plain).foregroundStyle(gold).help("Paste band code")
                    }
                    .padding(.horizontal, 12).frame(height: 46)
                    .background(Color.black.opacity(0.28), in: RoundedRectangle(cornerRadius: 9))
                    .overlay(RoundedRectangle(cornerRadius: 9).stroke(focused ? gold : .white.opacity(0.22), lineWidth: 1))
                    if !bridge.input.isEmpty && !bridge.valid {
                        Text("Copy the full band code. Spaces and dashes are optional.").font(.caption).foregroundStyle(.secondary)
                    } else {
                        Text("Saved in Keychain to reconnect when the app opens.")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }.padding(.top, 20).disabled(bridge.storageBusy).onAppear { focused = true }
            }
            Spacer(minLength: 14)
            HStack {
                Toggle("Launch at Login", isOn: Binding(get: { login.enabled }, set: { login.setEnabled($0) }))
                    .toggleStyle(.checkbox).tint(gold)
                if login.needsApproval {
                    Button("Settings…") { login.openSettings() }
                        .buttonStyle(.plain).foregroundStyle(gold)
                }
                Spacer()
                if bridge.paired {
                    Button("Forget band…") { confirmForget = true }
                        .buttonStyle(.plain).foregroundStyle(.secondary)
                        .disabled(bridge.storageBusy)
                }
            }.font(.system(size: 13))
            Divider().padding(.vertical, 16)
            HStack {
                Button { NSWorkspace.shared.open(adminURL) } label: {
                    HStack(spacing: 5) { Text("Admin portal"); Image(systemName: "arrow.up.right").font(.caption) }
                }.buttonStyle(.plain).foregroundStyle(.secondary)
                Spacer()
                Button {
                    if bridge.running { bridge.stop() } else { bridge.connect() }
                } label: {
                    Text(bridge.running ? "Disconnect" : bridge.paired ? "Reconnect" : "Connect")
                        .font(.system(size: 14, weight: .semibold))
                        .frame(width: 122, height: 36)
                        .foregroundStyle(bridge.running ? .white : .black)
                        .background(bridge.running ? .white.opacity(0.12) : gold, in: RoundedRectangle(cornerRadius: 9))
                        .contentShape(Rectangle())
                }.buttonStyle(.plain).disabled(!canAct)
                .opacity(canAct ? 1 : 0.55)
            }
        }.padding(.horizontal, 24).padding(.top, 6).padding(.bottom, 24)
            .frame(width: 394, height: 422).background(canvas).preferredColorScheme(.dark)
            .alert("Forget this band?", isPresented: $confirmForget) {
                Button("Cancel", role: .cancel) {}
                Button("Forget band", role: .destructive) { Task { await bridge.forget() } }
            } message: {
                Text("This disconnects the bridge and removes the code from Keychain on this Mac.")
            }
            .alert("Band code storage", isPresented: Binding(
                get: { bridge.storageError != nil }, set: { if !$0 { bridge.storageError = nil } }
            )) { Button("OK") {} } message: { Text(bridge.storageError ?? "") }
            .alert("Couldn’t update Launch at Login", isPresented: Binding(
                get: { login.error != nil }, set: { if !$0 { login.error = nil } }
            )) {
                Button("Open Login Items") { login.openSettings() }
                Button("OK", role: .cancel) {}
            } message: { Text(login.error ?? "") }
    }

    private func row(_ icon: String, _ name: String, _ value: String) -> some View {
        HStack(spacing: 10) {
            Image(systemName: icon).foregroundStyle(.secondary).frame(width: 18)
            Text(name)
            Spacer()
            Text(value).monospacedDigit().fontWeight(.medium)
        }.font(.system(size: 13))
    }
}

#if !BRIDGE_TESTS
@main
@MainActor
final class App: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let login = LoginItem()
    private let launch = NSMenuItem(title: "Launch at Login", action: #selector(toggleLogin), keyEquivalent: "")
    private let bridge = Bridge()
    private var window: NSWindow!
    private var item: NSStatusItem!
    private let summary = NSMenuItem()
    private let disconnect = NSMenuItem(title: "Disconnect", action: #selector(stop), keyEquivalent: "")

    static func main() {
        let app = NSApplication.shared
        let delegate = App()
        app.setActivationPolicy(.accessory)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 394, height: 422),
            styleMask: [.titled,.closable,.miniaturizable], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.title = "MonitorPilot Bridge"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = NSColor(canvas)
        window.contentView = NSHostingView(rootView: Panel(bridge: bridge, login: login))
        window.center()
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        let symbol = NSImage(size: NSSize(width: 18, height: 18), flipped: false) { _ in
            NSColor.black.setStroke()
            let path = NSBezierPath()
            path.lineWidth = 2.1
            path.lineCapStyle = .round
            for (i,h) in [3,8,14,7,3].enumerated() {
                let x = 2 + CGFloat(i)*3.5
                path.move(to: NSPoint(x:x,y:9-CGFloat(h)/2))
                path.line(to: NSPoint(x:x,y:9+CGFloat(h)/2))
            }
            path.stroke()
            return true
        }
        symbol.isTemplate = true
        item.button?.image = symbol
        item.button?.setAccessibilityLabel("MonitorPilot Bridge")
        let menu = NSMenu()
        menu.addItem(summary)
        menu.addItem(withTitle:"Show MonitorPilot Bridge", action:#selector(show), keyEquivalent:"").target = self
        disconnect.target = self
        menu.addItem(disconnect)
        menu.delegate = self
        launch.target = self
        menu.addItem(launch)
        menu.addItem(withTitle:"Open Admin Portal…", action:#selector(admin), keyEquivalent:"").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle:"Quit MonitorPilot Bridge", action:#selector(quit),keyEquivalent:"q").target = self
        item.menu = menu
        bridge.onUpdate = { [weak self] in self?.refresh() }
        refresh()
        let appMenu = NSMenu()
        let application = appMenu.addItem(withTitle:"MonitorPilot Bridge",action:nil,keyEquivalent:"")
        let commands = NSMenu(title:"MonitorPilot Bridge")
        commands.addItem(withTitle:"Show MonitorPilot Bridge", action:#selector(show),keyEquivalent:"").target = self
        commands.addItem(withTitle:"Close Window", action:#selector(NSWindow.performClose(_:)), keyEquivalent:"w")
        commands.addItem(.separator())
        commands.addItem(withTitle:"Quit MonitorPilot Bridge", action:#selector(quit),keyEquivalent:"q").target = self
        application.submenu = commands
        let edit = appMenu.addItem(withTitle:"Edit", action:nil, keyEquivalent:"")
        let editMenu = NSMenu(title:"Edit")
        editMenu.addItem(withTitle:"Paste",action:#selector(NSText.paste(_:)),keyEquivalent:"v")
        editMenu.addItem(withTitle:"Select All",action:#selector(NSText.selectAll(_:)),keyEquivalent:"a")
        edit.submenu = editMenu
        NSApp.mainMenu = appMenu
        show()
        Task { await bridge.restore() }
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        login.refresh()
    }

    func menuWillOpen(_ menu: NSMenu) {
        login.refresh()
        launch.state = login.enabled ? .on : .off
        launch.title = login.needsApproval ? "Allow Launch at Login…" : "Launch at Login"
    }

    @objc func toggleLogin() {
        login.setEnabled(!login.enabled)
        if login.error != nil { show() }
    }

    func refresh() {
        let report = bridge.report
        let title = bridge.running ? report.title : "Disconnected"
        summary.title = report.phase == "ready" ? "\(title) · \(report.status.clients) connected" : title
        disconnect.isHidden = !bridge.running
        item.button?.toolTip = "MonitorPilot Bridge · " + summary.title
    }

    @objc func show() {
        NSApp.activate(ignoringOtherApps:true)
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
    }
    @objc func stop() { bridge.stop() }
    @objc func admin() { NSWorkspace.shared.open(adminURL) }
    @objc func quit() { NSApp.terminate(nil) }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        show()
        return true
    }
    func applicationWillTerminate(_ notification: Notification) { bridge.stop() }
}
#endif

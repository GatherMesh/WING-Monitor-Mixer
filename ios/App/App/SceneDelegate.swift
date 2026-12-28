import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = MixerController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

import Network

final class MixerController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(WingLink())
    }
}

@objc(WingLink)
final class WingLink: CAPPlugin, CAPBridgedPlugin {
    let identifier = "WingLink"
    let jsName = "WingLink"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "close", returnType: CAPPluginReturnPromise)
    ]
    private var socket: NWConnection?
    private let queue = DispatchQueue(label: "com.gathermesh.wing")

    @objc func open(_ call: CAPPluginCall) {
        guard let ip = call.getString("ip"), let address = IPv4Address(ip) else {
            call.reject("Missing mixer address")
            return
        }
        let a = Array(address.rawValue)
        guard a[0] == 10 || (a[0] == 172 && (16...31).contains(a[1])) ||
                (a[0] == 192 && a[1] == 168) || (a[0] == 169 && a[1] == 254) else {
            call.reject("Expected a local address")
            return
        }
        queue.async {
            self.socket?.cancel()
            let connection = NWConnection(host: .ipv4(address), port: 2223, using: .udp)
            self.socket = connection
            connection.start(queue: self.queue)
            self.receive(connection)
            call.resolve()
        }
    }

    private func receive(_ connection: NWConnection) {
        connection.receiveMessage { [weak self] data, _, _, error in
            guard let self, self.socket === connection, error == nil else { return }
            if let data, data.count <= 512 {
                self.notifyListeners("packet", data: ["data": data.base64EncodedString()])
            }
            self.receive(connection)
        }
    }

    @objc func send(_ call: CAPPluginCall) {
        guard let packets = call.getArray("packets", String.self), packets.count <= 128 else {
            call.reject("Invalid batch")
            return
        }
        queue.async {
            guard let connection = self.socket else { call.reject("Disconnected"); return }
            for packet in packets {
                guard let data = Data(base64Encoded: packet), data.count <= 96 else {
                    call.reject("Invalid command")
                    return
                }
                connection.send(content: data, completion: .contentProcessed { _ in })
            }
            call.resolve()
        }
    }

    @objc func close(_ call: CAPPluginCall) {
        queue.async {
            self.socket?.cancel()
            self.socket = nil
            call.resolve()
        }
    }
}

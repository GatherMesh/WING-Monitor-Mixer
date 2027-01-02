# MonitorPilot Bridge

## Pair on a Mac

1. Keep the Mac awake on the WING network with internet access. Enable OSC on the desk and allow UDP 2223 locally. No inbound internet port is needed.
2. In the [show portal](https://monitorpilot.org/admin/), select the show and check the enabled mixes, bus assignments and inputs. Under **Network**, set the private WING address and **Publish changes**. Click the displayed band code to copy it.
3. Open **MonitorPilot Bridge.app** in this folder. Paste the published band code and click **Connect**. Both `AAA-AAA` and existing 12-character band codes work until replaced. You can also launch the app using **Start MonitorPilot Bridge.command**. It builds the app if missing.
4. Close the window to keep the bridge running. Use the waveform icon in the Mac menu bar to show the window, open the portal, disconnect or quit.
5. Optionally turn on **Launch at Login** in the window or waveform menu. If macOS asks for approval, open **Settings…** and allow MonitorPilot Bridge in Login Items. Keep the app in its chosen location.

After the first successful pairing, the app stores the band code in this Mac’s login Keychain and automatically reconnects each time the app starts. **Disconnect** stops the current session and keeps the code. Select **Reconnect** to resume. To switch bands or remove the code from this Mac, select **Forget band…**. A revoked code is removed when the bridge detects it. Temporary network outages keep the pairing and the bridge retries automatically.

The app requires no operator account or local configuration file. Firebase assigns an anonymous session to identify the connection. The app passes the band code to the Rust process through a private pipe. The bridge follows the published address and all enabled mixes, up to 16. It waits when no address or no mixes are published. **Ready for musicians** means the cloud rooms are open. The first musician to join tests the actual connection to the desk.

**Anyone with the band code can pair a bridge.** Share it only with trusted people. Use individual codes for musicians who need just one mix. The full band message includes the personal codes as well. Replacing the band code and publishing disconnects paired bridges. Rotate personal codes separately if shared. If the portal reports a bridge sync failure, disconnect the bridge until a successful sync.

The bridge opens no OSC connection on startup. A musician’s first request reads their mix. A change affects only controls on that same bus. The bridge cancels pending work when it sees a disconnect. It cannot recall packets already sent. Publication closes the previous rooms and loads the updated settings. Musicians must reconnect after a layout change. The app retries temporary outages automatically.

## Builds and command line

On macOS 14 or newer with Xcode tools and a current Rust toolchain, run `bridge/macos/build.sh` from the repository root. Quit the running app before rebuilding. This packages the Rust client, native SwiftUI window and menu bar item in an ad hoc signed app for the build machine’s architecture. The app runs without Node or Cargo.

For a terminal-only build, run `cargo build --release --locked --manifest-path bridge/rust/Cargo.toml`. The commands below accept the code from standard input or `WING_BAND_CODE`. Terminal input can be visible. The first verifies the band without opening rooms or contacting a desk. The second runs the bridge.

```sh
bridge/rust/target/release/monitorpilot-bridge --check
bridge/rust/target/release/monitorpilot-bridge
```

## Firebase setup

The project uses Authentication, Cloud Firestore in Sydney and Realtime Database in Singapore. Public settings are in `public/design/firebase-public.json`. Keep Google sign-in enabled for show creators and Anonymous enabled for musicians and bridge sessions.

Anyone signed in with Google can publish routes for their own shows. The original shared stage retains its editor grants, described in the root README. A bridge only needs the band code. The older Node reference implementation uses separate operator credentials for development and is not used by the Mac app.

The show portal commits the selected show and its invitations to Firestore, then updates only that show’s encrypted band route and room permissions under `published` in RTDB. Opening the show retries a missing or older routing revision. Publishing another show leaves connected musicians on this bridge alone. Verify the sync after publishing. The databases do not share an atomic transaction.

The Rust process listens to the encrypted route for the supplied band code. It obtains the private IP, allowed bus and channel assignments and per-mix transport keys. The routing snapshot excludes Wi-Fi credentials and personal invitation codes. The ordinary band invitation can still reveal a Wi-Fi password shared by the organiser. RTDB checks the current room grant and anonymous connection owner. A server-side disconnect action removes each temporary room. The Rust client uses the RTDB v5 WebSocket protocol, an internal Firebase protocol. Run integration tests after changing Firebase dependencies.

## At soundcheck

Start at low volume. Open a personal link in the web or mobile app and select **Connect via cloud**. Check that joining leaves the desk untouched. Verify that a small change affects only the intended send, then check pan, mute and groups. Open **Channels**, move a send at the desk and check that its fader follows automatically. Repeat with the master. Stop the bridge and check that the app shows **Mixer offline**. Restart it and check that the app reads the mix again without replaying any edits.

A drag sends its final position on release. If the phone cancels a drag before release, the app rolls back the unsent moves, including any simultaneous drags, and keeps the room open.

The Rust bridge checks each subscribed mix about every 850 ms. It shares one desk read across listeners and sends an encrypted update to each listener whose settings changed. A musician’s command takes priority over a background read. Older bridges and the Node reference bridge use automatic client reads every 1.5 seconds instead. There is no meter stream or command history.

Before writing, the bridge checks the affected controls against the desk settings the client has seen. It checks them again after writing. If the WING still reports a previous position, the Rust bridge can check twice more within the original deadline. It never repeats the write. After ten idle seconds, a client receiving automatic bridge updates checks the assigned master fader with a read-only request.

A busy mix, a conflicting edit, a timeout or an incomplete reply can require reconnecting. Check the bridge window for the reason when it rejects a request. An unconfirmed command may already have affected the console. Check the desk before trying again. OSC batches are not atomic.

### Master EQ

New clients request the six numbered bands and bypass state on the assigned WING bus. The bridge checks for the STD model before reading EQ and again before changing EQ. It appends EQ to a snapshot only when every value is available. Older clients and unsupported EQ models keep the original control list. The client cannot change the model or target another bus.

At soundcheck, verify a small cut on one band and undo it. The on/bypass switch affects the full bus EQ, including filters configured on the console.

## RTDB capacity and cost

Blaze supports [200,000 simultaneous connections per database](https://firebase.google.com/docs/database/usage/limits). Count one connection per bridge process and per cloud client, including extra tabs. For example, 5,000 musicians across 500 bridges use about 5,500 connections.

Each join, refresh, idle check or completed adjustment normally writes one request and one reply. Each automatic bridge update adds one write per affected listener. Unchanged background samples add no writes. Older bridges incur a request and reply per automatic read. Firebase may throttle sustained traffic above 1,000 writes per second per database. At 5,000 connected musicians, one adjustment each every 10 seconds on average would reach that rate before joins and cleanup. Measure peaks during soundcheck.

Check [Blaze pricing](https://firebase.google.com/pricing) and [monitor downloads](https://firebase.google.com/docs/database/usage/monitor-usage) during a representative rehearsal. Connection and protocol overhead count toward the bill. Set budget alerts for the project and track Hosting, Firestore and Authentication usage separately.

## Local tests

Run `bridge/macos/test.sh` on a Mac to check pairing and automatic reconnection with a temporary Keychain entry and a simulated Rust process. This leaves the app’s pairing and Login Items unchanged.

Use the Firebase CLI and Java 21+ with the Auth, Firestore and RTDB emulators. These tests do not use the live project or a physical console.

- `npm run test:bridge` builds Rust, starts a loopback UDP console and exercises show publication, multiple musician clients, permissions, cancellation during a desk read, routing updates and shutdown. Rust emulator mode requires `WING_TEST_PORT` and uses loopback exclusively.
- `npm test` runs the JavaScript protocol and UDP tests.
- `npm run test:rooms` tests the Node reference bridge with 125 clients. `WING_TEST_CLIENTS=5000 npm run test:rooms` raises this to 5,000 staggered clients with one active controller. It does not benchmark the Rust bridge or production quotas.

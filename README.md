# MonitorPilot

[Website](https://monitorpilot.org/) · [Try the demo](https://monitorpilot.org/mixer/#demo) · [Downloads](https://monitorpilot.org/#downloads) · [Show portal](https://monitorpilot.org/admin/)

## Set up a rehearsal

1. Open the [show portal](https://monitorpilot.org/admin/) and sign in with any Google account. Choose a show from **Show**, or use **New show** to start with five example mixes. Replace the examples with your desk assignments.
2. Under **Channels**, label the inputs by their WING channel numbers, choose groups and use the arrows to order them. Under **Groups**, set names, colours, icons and visibility. Hiding a group leaves its channels available individually. Hide a channel to remove it from both views.
3. Under **Mixes**, assign the correct bus and stereo setting. Expand **Sources in this mix** to limit what a particular musician sees. Disable unused mixes.
4. Under **Network**, enter the private IPv4 address of the WING and the dedicated Wi-Fi name. Share a password only if everyone with a code should know it. The portal does not discover your desk or change its routing.
5. **Publish changes** saves a revision of the selected show. Use **Copy band link** for a shared name picker, or **Copy link** under one person for direct access. **Copy band message** includes install instructions, the band link and every enabled mix’s name, link and code. Paste it only into a trusted band chat. The [musician page](https://monitorpilot.org/mixer/) needs no login. Show setup is available on the web.

## Manage multiple shows

Each Google account can publish multiple shows. **Rename** changes the selected show’s name. **Duplicate** copies the current layout and network settings, including any Wi-Fi password, with fresh band and personal codes. Presets stay with the original show. Use **Publish changes** to save a new or edited show before switching. The portal remembers the last published show you opened on this browser.

Publishing only updates the selected show. Other shows keep their own links, presets and bridge connections. To use the same bridge for a different show, disconnect it and pair with that show’s band code. Changing the portal selection alone leaves the bridge connected to its current show.

New shows are private to the Google account that creates them. The original stage appears as **Main show (shared)** only for its existing editors. Its invitations and presets carry over. Duplicate it to create a personal copy.

## Join from a link

Use **Copy link** beside a musician in the [show portal](https://monitorpilot.org/admin/). Tapping that link opens their assigned mix in MonitorPilot on a device with app links enabled, or in the [web mixer](https://monitorpilot.org/mixer/) otherwise. **Copy band link** opens the name picker instead. If two invitations arrive while the first is loading, the latest valid code takes precedence.

For cloud control, pair [MonitorPilot Bridge](https://monitorpilot.org/#downloads) on the mixer network with the band code. Each musician opens their **personal** link and taps **Connect via cloud** in the browser or app. Opening a link alone never writes to the desk.

## On the phone

Open the invitation or enter the 6-character code (`AAA-AAA`) while online. Pick your name when using the shared code. Join the indicated Wi-Fi in phone settings, allow local network access and tap **Connect to mixer**. Tap the mix name to reopen connection details. The native apps support direct Wi-Fi control. A computer on the mixer network can also run the [Rust cloud bridge](bridge/README.md). Open **MonitorPilot Bridge.app** and pair with the band code. It follows the published mixer IP and serves every enabled mix. Enable OSC and allow UDP 2223 on the local network. Guest-network device isolation can block replies. Start with headphone volume low and verify the bus assignment at soundcheck.

The app remembers the last code and selected mix on this device. On launch it opens that mix and retries the last successful Wi-Fi or cloud connection. A new invitation takes priority. **Disconnect** or **Stop retrying** keeps the mix for offline editing and stops automatic connection. **Leave session** clears the saved code and cached layout. Use it before handing a device to someone else.

If the mixer stops responding, **Mixer offline** stays visible and controls pause. The app retries with increasing delays of up to 15 seconds. **Retry now** skips the wait. The app pauses control while in the background and reconnects on return. After any interruption, check the desk levels. An unconfirmed move may have reached the desk.

- **Offline** edits a local mix. Use **Settings → Mix preset** to save or load a shared plan. Anyone with the code can replace the shared preset.
- **Live** reads the current console state before enabling writes. Connecting replaces unsaved edits. No preset or offline edit is replayed. A new published layout requires a manual connection.
- **Wi-Fi and cloud** both follow changes made at the desk or on another controller. Check **Channels** for individual send levels, mutes and pans. Group faders remain relative offsets. The master and supported bus EQ also update automatically. If you’re dragging a fader, the display catches up after release.
- **Cloud** is available on web and mobile when configured. Use a personal code and choose **Connect via cloud**. Dragging sends one update on release. For an immediate reread, tap the mix name and **Refresh from desk**. No meters stream. Anyone given a personal link can control its mix while that room is open. The full band message contains every personal link.
- **Demo** is a practice mix with simulated meters. It works offline and saves on this device.
- Tap **Undo** repeatedly to step back through up to 50 changes. Each drag, group move, rebalance or applied EQ edit counts as one step. Switching mixes, reconnecting or receiving new desk settings clears the history.
- On iOS and Android, use **Settings → Check & apply updates** while online to install the latest compatible update immediately. Save your plan first. Installing restarts the mixer. Automatic updates download while you use the app and install when you put it in the background.
- **Groups** adjusts the assigned channels together. You can keep lowering a group when a channel reaches silence (−∞). Bringing the group back to its starting level restores the original balance. **Channels** adjusts individual sends. Swipe horizontally or use **Prev** and **Next**. Tap the centre picker to filter by group.
- **Rebalance** by holding a group or channel fader for half a second until the caps turn red. The held fader and Master stay fixed. Drag up to lower the others or down to raise them. A 3 dB upward drag lowers each other fader by 3 dB, up to its limit. The volume drag speed in Settings applies here too. This includes offscreen faders in the current view and skips muted faders and silent channels. Release to finish. **Undo** restores the whole move.
- Double-tap a fader for 0 dB or the open pan slider to centre it. Volume drag speed defaults to 0.25× on phones and 0.75× when the shorter side of the mixer window is at least 600 CSS pixels. Pan defaults to 0.25×. **Settings** remembers your choices independently. Use the lock before pocketing your phone.

## Adjust the master EQ

Tap **EQ** above **Master** to edit your assigned monitor bus. Drag any numbered point horizontally for frequency and vertically for gain. Use the Q slider to change the width. If points overlap, pick the band below the graph before dragging. **Zero gain** flattens the selected band. The curve estimates the six bands only. The EQ on/bypass switch affects the entire bus EQ, including any filters set by the engineer. Anyone listening to that bus hears the change.

In Demo or Offline mode, **Apply** stores the edit locally and presets can include EQ. With a live connection, **Apply to bus** sends the changes. **Cancel** discards the draft. **Undo** restores the previous settings. Connecting never sends your plan to the desk.

Live EQ needs the WING **STD** bus EQ model and a complete read. Cloud EQ also needs an updated bridge. Other models and older bridges keep the regular mix controls. The app never changes the EQ model, shelf or filter parameters, wet/dry mix or main outputs.

## Access and limits

Firebase project `gathermesh-mixer-au` uses Firebase Authentication, Cloud Firestore in Sydney, Realtime Database in Singapore and Hosting. Anyone signed in with Google can create, publish and share their own shows without an access grant. Only the original shared stage uses the legacy Firestore `admins/<verified Google email>` and Realtime Database `publishers/<uid>` grants. Remove both together to revoke shared-stage access.

Each show document is private and contains the codes and optional Wi-Fi credentials. Each enabled mix gets its own encrypted snapshot containing only its bus and allowed inputs. A shared preset is separate from the show. Publishing checks the show’s current revision. If another tab or editor has published first, reload before editing again.

The encrypted band snapshot contains all enabled layouts and permission to edit their presets. Treat links and codes as keys. Anyone with the band code can pair a bridge. Replacing it and publishing revokes the shared link and disconnects paired bridges. Rotate individual codes separately if you shared the full message. On an individual mix, **New code** revokes the previous code and deletes that preset on publish. Online clients react to changes. A previously joined device can reopen an encrypted cached layout with the code for up to 12 hours during an outage. Revocation cannot erase a copied password or immediately reach an offline device. Rotate Wi-Fi credentials separately when needed. OSC itself is unauthenticated. Isolate the mixer network and only admit trusted devices. The app's visibility settings cannot restrict other OSC clients.

## WING routing

The [WING 3.1 protocol](https://cdn-media.empowertribe.com/2106004e217b8eb2639d93672823eef5/WING_Remote-Protocols-3.1-03.pdf) exposes 40 channels, eight aux channels and sends from the other 15 buses. Main outputs feed matrices, not monitor buses. Send-level and on/off controls are available for all three source types. Pan is available for inputs and aux sends on stereo mixes. Route other signals into an input or aux on the console. Check the routing for feedback before enabling bus sends. New auxiliary and bus sources start hidden.

## Development and release

Use Node 22.12+, Yarn Classic and the Firebase CLI. Run the Hosting emulator with `npm run dev`. This preview connects to live Firebase services. Rebuild after editing standalone assets.

```sh
yarn install
npm run dev
npm test
npm run lint:check
npm run typecheck
npm run build
```

`npm run build` and `npm run build:mixer` generate the website in `dist/hosting` and a musician-only bundle in `dist/musician` for Capacitor and OTA updates. The public site is static HTML generated from `site/` and `portal/`. Firebase rewrites `/join` to the mixer and preserves the invitation fragment. The mixer, invitation and admin pages opt out of indexing. The older Quasar wrapper is available through `npm run dev:quasar` and `npm run build:quasar`.

For isolated testing start `firebase emulators:start --project demo-gathermesh --only auth,firestore,database`, run `node scripts/build.mjs --emulator`, and serve `dist/test` instead. Use an emulator-only Google account.

Run `npm run test:shows` to verify show isolation and shared-stage migration with the Firebase emulators. Deploy the database rules and portal together with `npm run build:mixer && firebase deploy --only database,firestore:rules,hosting`. Reload any open portal tabs after deployment. The first bridge sync upgrades the original routing index automatically. Run `npm run sync:mobile` before native builds. Use JDK 21 and Android SDK 36 with `cd android && ./gradlew bundleRelease assembleRelease`. Sign with the existing upload key stored outside this repository. Open `ios/App/App.xcodeproj` in Xcode to archive and distribute. Increment the build number for subsequent uploads. The application ID on both platforms is `com.gathermesh.monitormixer`.

Before live use, verify with the actual console at low levels. Confirm that connecting makes no writes, moving one send changes only its assigned bus, mute and pan match the desk, group levels maintain relative balance and losing the connection stops control. The automated tests and simulated UDP peer do not establish physical console compatibility.

Invitations use `https://monitorpilot.org/join` with the code in the URL fragment. Keep the original Firebase Hosting domain active for previously shared links. Both hosts serve the iOS and Android association files. Android verification covers Google Play and directly signed builds. Keep `monitorpilot.org` in Firebase Authentication’s authorized domains for Google sign-in.

### Automated website and desktop releases

[Website and desktop releases](.github/workflows/desktop.yml) runs on pull requests and pushes to `master`. A successful check on `master` deploys only Firebase Hosting. The deployment service account uses GitHub OIDC restricted to this repository, workflow and branch. Firebase rules and native store builds are separate.

Changes to the bridge, desktop icon or Firebase public configuration on `master` also publish MonitorPilot Bridge. Use **Run workflow** on `master` to request a fresh release without changing the source. The workflow uses the run number as the patch version in `desktop-v1.0.N`. Each OS has a stable filename linked through GitHub’s latest release. All three archives must pass verification before the draft goes live with `SHA256SUMS`. Keep other GitHub releases out of the Latest slot.

The macOS job reads secrets from the `desktop-signing` environment, restricted to the `master` branch. For rotation, replace `MAC_CERTIFICATE_BASE64` with the base64-encoded PKCS#12 export of one Developer ID Application identity and update `MAC_CERTIFICATE_PASSWORD`. For notarization, update `NOTARY_KEY_BASE64` (the base64-encoded App Store Connect .p8), `NOTARY_KEY_ID` and `NOTARY_ISSUER_ID` together. Omit the issuer only for an individual API key. Keep keys outside the repository. The build signs the helper and app with hardened runtime and timestamps, waits for Apple acceptance, staples the ticket and checks Gatekeeper.

The website and band messages share the store URLs in [portal/stores.js](portal/stores.js). The public download pages are `/download/ios/`, `/download/android/`, `/download/macos/`, `/download/windows/` and `/download/linux/`.

### Capgo updates

Ship a native build with the updater on each platform first. The built-in bundle starts at `1.0.0` in `capacitor.config.json`. Keep `plugins.CapacitorUpdater.version` aligned with the bundled web code when shipping new native builds. Native code, plugin and Capacitor configuration changes require new store builds.

For a compatible web change, sign in with the Capgo CLI and restore the matching private signing key to `.capgo_key_v2` in the project root. Back up this ignored file securely. The public key is embedded in the native apps. Replacing it requires shipping new native builds.

Run `npm run release:ota -- 1.0.1` with a fresh, increasing version for each release. This builds and publishes only `dist/musician` to the [production channel](https://console.capgo.app/app/com.gathermesh.monitormixer/channels). Keep the same major version for compatible updates. Test that Settings shows the new version after restart. Every bundle must call `notifyAppReady()` after startup so Capgo can roll back a failed launch.

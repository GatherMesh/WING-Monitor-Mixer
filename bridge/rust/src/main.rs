mod firebase;
mod protocol;
mod rtdb;
mod status;
mod wing;

use anyhow::{Context, Result, ensure};
use firebase::{Config, Login};
use futures_util::{
    StreamExt,
    future::{AbortHandle, Abortable},
    stream::FuturesUnordered,
};
use protocol::{Mix, Peer, session_id, token};
use rtdb::Database;
use serde_json::{Value, json};
use status::Status;
use std::{
    collections::{HashMap, HashSet},
    env,
    net::{Ipv4Addr, SocketAddr},
};
use tokio::time::{Duration, interval, timeout};

#[tokio::main]
async fn main() -> Result<()> {
    let config = Config::load()?;
    let arg = env::args().nth(1);
    let desktop = arg.as_deref() == Some("--desktop");
    let check = arg.as_deref() == Some("--check");
    ensure!(
        desktop || check || arg.is_none(),
        "Usage: monitorpilot-bridge [--check]"
    );
    let mut raw = if desktop {
        String::new()
    } else {
        env::var("WING_BAND_CODE").unwrap_or_default()
    };
    if raw.is_empty() {
        if !desktop {
            eprintln!("Enter your band code");
        }
        std::io::stdin().read_line(&mut raw)?;
    }
    let band = raw.replace([' ', '-'], "").trim().to_ascii_uppercase();
    ensure!(
        // Older published bands retain their original length until rotation.
        matches!(band.len(), 6 | 12)
            && band
                .bytes()
                .all(|b| b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789".contains(&b)),
        "Invalid band code"
    );
    let mut session = None;
    if check {
        run(&config, &band, true, &mut Status::default(), &mut session).await?;
        return Ok(());
    }
    if desktop {
        // The app retains the only writer. A crashed UI must not leave remote
        // control running in the background. RTDB cleans rooms on socket loss.
        std::thread::spawn(|| {
            let mut line = String::new();
            let _ = std::io::stdin().read_line(&mut line);
            std::process::exit(0);
        });
    }
    tokio::select! {
        _ = shutdown() => Ok(()),
        result = supervise(&config, desktop,&band) => result,
    }
}

async fn supervise(config: &Config, desktop: bool, band: &str) -> Result<()> {
    let mut session = None;
    let mut delay = 1;
    loop {
        let mut status = Status {
            desktop,
            ..Default::default()
        };
        status.report("connecting", "Connecting to Firebase…");
        match run(config, band, false, &mut status, &mut session).await {
            Ok(()) => {
                status.clients = 0;
                status.report("updating", "Routing changed. Closing all sessions.");
                delay = 1;
            }
            Err(e) if e.is::<InvalidBand>() => {
                status.report("invalid", "Band code not found or revoked.");
                if desktop {
                    return Ok(());
                }
                return Err(e);
            }
            Err(e) => {
                status.clients = 0;
                if desktop {
                    status.report("offline", "");
                } else {
                    eprintln!("Bridge offline: {e}. Retrying in {delay}s.");
                }
            }
        }
        tokio::time::sleep(Duration::from_secs(delay)).await;
        delay = (delay * 2).min(60);
    }
}

#[derive(Debug)]
struct InvalidBand;
impl std::fmt::Display for InvalidBand {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Use the current band code, not a personal code.")
    }
}
impl std::error::Error for InvalidBand {}

async fn run(
    config: &Config,
    band: &str,
    check: bool,
    status: &mut Status,
    session: &mut Option<Login>,
) -> Result<()> {
    if session.is_none() {
        *session = Some(config.login(None).await?);
    }
    let login = session.as_mut().unwrap();
    let mut db = match timeout(Duration::from_secs(15), Database::connect(config, login)).await? {
        Ok(db) => db,
        Err(e) => {
            if let Ok(fresh) = config.login(Some(&login.refresh_token)).await {
                *login = fresh
            };
            return Err(e);
        }
    };
    let path = format!(
        "/published/bands/{}",
        session_id(&format!("wing-band:{band}"))
    );
    let payload = timeout(Duration::from_secs(10), db.watch_band(&path))
        .await??
        .ok_or(InvalidBand)?;
    let settings = protocol::open(band, "bridge", &payload).map_err(|_| InvalidBand)?;
    let version = settings["version"].as_u64().context("Missing revision")?;
    let proof = settings["proof"].as_str().context("Missing grant")?;
    let mixes = settings["mixes"].as_array().context("Invalid mixes")?;
    ensure!(mixes.len() <= 16, "Too many mixes");
    let address = settings["ip"].as_str().context("Invalid mixer address")?;
    status.revision = Some(version);
    status.mixes = mixes.len();
    status.ip = address.into();
    status.report(
        "publishing",
        &format!(
            "Published revision {version}, {} enabled mixes.",
            mixes.len()
        ),
    );
    if check {
        println!("Band pairing verified. No rooms opened or mixer contacted.");
        return Ok(());
    }
    if address.is_empty() || mixes.is_empty() {
        status.report(
            "waiting",
            "Waiting for the admin to publish a mixer IP and enabled mixes.",
        );
        return serve(config, login, &mut db, &HashMap::new(), status).await;
    }
    let ip = address
        .parse::<Ipv4Addr>()
        .context("Expected private WING IP")?;
    ensure!(
        (ip.is_private() || ip.is_link_local()) && ip.octets()[3] != 255,
        "Use a private WING address"
    );
    let desk = if config.emulator {
        // Emulator tests must never reach a real console.
        SocketAddr::from((
            [127, 0, 0, 1],
            env::var("WING_TEST_PORT")
                .context("Set WING_TEST_PORT for the local UDP simulator")?
                .parse()?,
        ))
    } else {
        SocketAddr::from((ip, 2223))
    };
    let mut rooms = HashMap::new();
    let mut buses = HashSet::new();
    for layout in mixes {
        let code = layout["secret"].as_str().context("Missing room key")?;
        let room = layout["room"].as_str().context("Missing room")?;
        ensure!(
            [code, room, proof]
                .iter()
                .all(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())),
            "Invalid room"
        );
        let mix = Mix {
            code: code.into(),
            epoch: token(),
            version,
            params: wing::parameters(layout)?,
            desk,
        };
        let bus = layout["bus"]["number"].as_str().unwrap().parse::<u8>()?;
        ensure!(buses.insert(bus), "Duplicate bus");
        ensure!(
            rooms.insert(room.to_owned(), mix).is_none(),
            "Duplicate code"
        );
    }
    for (room, mix) in &rooms {
        timeout(
            Duration::from_secs(10),
            db.claim(
                &format!("/rooms/{room}"),
                &login.local_id,
                &mix.epoch,
                proof,
            ),
        )
        .await??;
    }
    serve(config, login, &mut db, &rooms, status).await
}
async fn shutdown() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let mut term = signal(SignalKind::terminate()).expect("signal handler");
        tokio::select! {_=tokio::signal::ctrl_c()=>(),_=term.recv()=>()}
    }
    #[cfg(not(unix))]
    let _ = tokio::signal::ctrl_c().await;
}

fn rejection_reason(error: &anyhow::Error) -> &'static str {
    // Only fixed, operator-facing messages may enter the desktop pipe.
    match error.to_string().as_str() {
        "No WING reply" => "Incomplete WING reply. Check the mixer network and OSC.",
        "Desk changed" => "A control changed at the desk. Reconnect to read the mix.",
        "EQ model changed" => "The EQ model changed. Reconnect to read the mix.",
        "Expired" => "A request expired. Check the connection and reconnect.",
        "Unconfirmed change" => "The WING didn’t confirm a change. Check the mix before retrying.",
        _ => "Request rejected. Reconnect to read the desk.",
    }
}

async fn serve(
    config: &Config,
    login: &mut Login,
    db: &mut Database,
    rooms: &HashMap<String, Mix>,
    status: &mut Status,
) -> Result<()> {
    let mut pending = HashSet::new();
    for room in rooms.keys() {
        pending.insert(
            db.request("q", json!({"p":format!("/rooms/{room}/requests"),"h":""}))
                .await?,
        );
    }
    let mut peers: HashMap<(String, String), Peer> = HashMap::new();
    let mut busy: HashMap<String, (String, AbortHandle)> = HashMap::new();
    let mut tasks = FuturesUnordered::new();
    // Stagger bus reads and share one sample across listeners on the same mix.
    let mut buses = rooms.iter().cycle();
    let mut poll = interval(Duration::from_millis(850 / rooms.len().max(1) as u64));
    poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut sampling = HashMap::new();
    let mut samples = FuturesUnordered::new();
    let mut connected = HashSet::new();
    let mut heartbeat = interval(Duration::from_secs(15));
    let mut renewal = Box::pin(renew(config, login.refresh_token.clone()));
    let mut replies = HashSet::new();
    loop {
        let msg = tokio::select! {
            _ = poll.tick(), if !rooms.is_empty() => {
                let (room, mix) = buses.next().unwrap();
                if busy.contains_key(room) || sampling.contains_key(room) {
                    continue;
                }
                let mut listeners = peers.iter().filter(|((r, _), p)| r == room && p.feedback).peekable();
                if listeners.peek().is_none() {
                    continue;
                }
                let eq = listeners.any(|(_, peer)| peer.has_eq(mix));
                let (handle, registration) = AbortHandle::new_pair();
                sampling.insert(room, handle);
                samples.push(async move {
                    (room, mix, Abortable::new(mix.snapshot(eq), registration).await)
                });
                continue;
            }
            Some((room, mix, result)) = samples.next(), if !samples.is_empty() => {
                sampling.remove(room);
                let Ok(sample) = result else {continue};
                // An incomplete sample makes subscribers reconnect for a fresh read.
                let values = sample.unwrap_or_default();
                for ((r, uid), peer) in &mut peers {
                    if r == room && peer.feedback
                        && let Some(reply) = mix.feedback(uid, peer, &values)?
                    {
                        let path = format!("/rooms/{room}/replies/{uid}");
                        replies.insert(db.request("p",json!({"p":path,"d":reply})).await?);
                    }
                }
                continue;
            }
            _ = heartbeat.tick() => {
                db.ping().await?;
                continue;
            }
            result = &mut renewal => {
                let renewed = result?;
                ensure!(renewed.local_id == login.local_id, "Account changed");
                db.request("auth", json!({"cred":renewed.id_token})).await?;
                *login=renewed;
                renewal = Box::pin(renew(config,login.refresh_token.clone()));
                continue;
            }
            incoming = db.next() => incoming?,
            Some((key, outcome)) = tasks.next(), if !tasks.is_empty() => {
                let (room,uid) = &key;
                busy.remove(room);
                let Ok(result) = outcome else {continue};
                let path = format!("/rooms/{room}/replies/{uid}");
                let reply = match result {
                    Ok((payload,peer)) => {
                        connected.insert(key.clone());
                        peers.insert(key,peer);
                        status.client_count(connected.len());
                        payload
                    }
                    Err(error) => {
                        connected.remove(&key);
                        status.rejected(connected.len(), rejection_reason(&error));
                        "rejected".into()
                    }
                };
                replies.insert(db.request("p",json!({"p":path,"d":reply})).await?);
                continue;
            }
        };
        if msg.is_null() {
            continue;
        }
        let b = &msg["b"];
        if let Some(id) = msg["r"].as_u64() {
            // A departing musician can remove the request before the reply arrives.
            if replies.remove(&id) {
                continue;
            }
            ensure!(b["s"] == "ok", "RTDB permission lost");
            if pending.remove(&id) && pending.is_empty() {
                status.report("ready", &format!("Cloud rooms ready: {}", rooms.len()));
            }
            continue;
        }
        ensure!(msg["a"] == "d" || msg["a"] == "m", "RTDB subscription lost");
        let path = b["p"].as_str().context("Missing path")?.trim_matches('/');
        if path.starts_with("published/") {
            return Ok(());
        }
        let parts: Vec<_> = path.split('/').collect();
        let ["rooms", room, "requests", rest @ ..] = parts.as_slice() else {
            continue;
        };
        let (room, mix) = rooms.get_key_value(*room).context("Unknown room")?;
        let updates: Vec<(&str, &Value)> = match rest {
            [uid] => vec![(*uid, &b["d"])],
            [] => b["d"]
                .as_object()
                .into_iter()
                .flatten()
                .map(|(k, v)| (k.as_str(), v))
                .collect(),
            _ => continue,
        };
        for (uid, env) in updates {
            if uid.is_empty() || uid.contains('/') {
                continue;
            }
            let key = (room.clone(), uid.to_string());
            // Commands take priority. Never deliver a read started before a write.
            if let Some(sample) = sampling.get(room) {
                sample.abort();
            }
            let peer = peers.remove(&key);
            if (env.is_null() || busy.contains_key(room)) && connected.remove(&key) {
                status.client_count(connected.len());
            }
            if let Some((owner, abort)) = busy.get(room) {
                if owner == uid {
                    abort.abort();
                }
                if !env.is_null() {
                    status.rejected(
                        connected.len(),
                        "Mix busy. Reconnect after the current move finishes.",
                    );
                    let path = format!("/rooms/{room}/replies/{uid}");
                    replies.insert(db.request("p", json!({"p":path,"d":"rejected"})).await?);
                }
                continue;
            }
            if env.is_null() {
                continue;
            }
            // Only poll desk work while both the layout and RTDB streams are live.
            let (handle, registration) = AbortHandle::new_pair();
            busy.insert(room.clone(), (uid.into(), handle));
            let received = tokio::time::Instant::now();
            let now = db.now();
            let envelope = env.clone();
            tasks.push(async move {
                let start = now + received.elapsed().as_millis() as i64;
                let result =
                    Abortable::new(mix.handle(&key.1, envelope, peer, start), registration).await;
                (key, result)
            });
        }
    }
}
async fn renew(config: &Config, token: String) -> Result<Login> {
    tokio::time::sleep(Duration::from_secs(50 * 60)).await;
    config.login(Some(&token)).await
}

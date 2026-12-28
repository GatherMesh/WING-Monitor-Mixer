// Firebase RTDB WebSocket protocol v5, isolated here so we can use server-side
// onDisconnect cleanup and a single authenticated connection across all buses.
use crate::firebase::{Config, Login};
use anyhow::{Context, Result, bail, ensure};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::{
    net::TcpStream,
    time::{Duration, Instant, timeout},
};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async, tungstenite::Message};

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;
pub struct Database {
    socket: Socket,
    serial: u64,
    server_time: i64,
    connected: Instant,
    last_seen: Instant,
    frames: Frames,
}
async fn send(socket: &mut Socket, data: Value) -> Result<()> {
    timeout(
        Duration::from_secs(3),
        socket.send(Message::Text(data.to_string().into())),
    )
    .await??;
    Ok(())
}
// A heartbeat or a desk response can interrupt next() between WebSocket
// frames. Keep the partially assembled message across select! iterations.
#[derive(Default)]
struct Frames {
    remaining: usize,
    data: String,
}
impl Frames {
    async fn receive(&mut self, socket: &mut Socket) -> Result<Value> {
        loop {
            let msg = socket.next().await.context("RTDB closed")??;
            match msg {
                Message::Text(s) => {
                    if self.remaining == 0 {
                        if let Ok(n) = s.parse::<usize>() {
                            ensure!(n <= 32, "Too many frames");
                            self.remaining = n;
                            continue;
                        }
                        self.remaining = 1;
                    }
                    self.data.push_str(&s);
                    ensure!(self.data.len() <= 512 * 1024, "Frame too large");
                    self.remaining -= 1;
                    if self.remaining == 0 {
                        let data = serde_json::from_str(&self.data)?;
                        self.data.clear();
                        return Ok(data);
                    }
                }
                Message::Ping(_) | Message::Pong(_) => continue,
                _ => bail!("RTDB disconnected"),
            }
        }
    }
}
impl Database {
    pub async fn connect(config: &Config, login: &Login) -> Result<Self> {
        let mut host = config
            .database_url
            .split_once("://")
            .context("Invalid RTDB URL")?
            .1
            .to_string();
        let scheme = if config.emulator { "ws" } else { "wss" };
        let ns = format!("{}-default-rtdb", config.project_id);
        for _ in 0..3 {
            let (mut socket, _) =
                connect_async(format!("{scheme}://{host}/.ws?v=5&ns={ns}")).await?;
            let packet = Frames::default().receive(&mut socket).await?;
            let ctrl = &packet["d"];
            if ctrl["t"] == "r" && !config.emulator {
                host = ctrl["d"].as_str().context("Missing host")?.to_string();
                ensure!(
                    host.ends_with(".asia-southeast1.firebasedatabase.app")
                        && host
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b"-.".contains(&b)),
                    "Unexpected RTDB redirect"
                );
                continue;
            }
            ensure!(ctrl["t"] == "h", "Missing RTDB handshake");
            let now = Instant::now();
            let mut db = Self {
                socket,
                frames: Frames::default(),
                serial: 0,
                connected: now,
                last_seen: now,
                server_time: ctrl["d"]["ts"].as_i64().context("Missing server clock")?,
            };
            db.request("auth", json!({"cred":login.id_token})).await?;
            db.ack().await?;
            return Ok(db);
        }
        bail!("Too many redirects")
    }
    pub fn now(&self) -> i64 {
        self.server_time + self.connected.elapsed().as_millis() as i64
    }
    pub async fn request(&mut self, action: &str, body: Value) -> Result<u64> {
        self.serial += 1;
        send(
            &mut self.socket,
            json!({"t":"d","d":{"r":self.serial,"a":action,"b":body}}),
        )
        .await?;
        Ok(self.serial)
    }
    pub async fn next(&mut self) -> Result<Value> {
        let mut packet = self.frames.receive(&mut self.socket).await?;
        self.last_seen = Instant::now();
        if packet["t"] == "c" {
            ensure!(packet["d"]["t"] == "o", "RTDB control connection lost");
            return Ok(Value::Null);
        }
        ensure!(packet["t"] == "d", "Unknown RTDB packet");
        Ok(packet["d"].take())
    }
    async fn ack(&mut self) -> Result<()> {
        let msg = self.next().await?;
        ensure!(
            msg["r"] == self.serial && msg["b"]["s"] == "ok",
            "RTDB rejected bridge operation. Check for another running bridge."
        );
        Ok(())
    }
    pub async fn watch_band(&mut self, path: &str) -> Result<Option<String>> {
        let id = self.request("q", json!({"p":path,"h":""})).await?;
        let mut payload = None;
        loop {
            let msg = self.next().await?;
            if msg["r"] == id {
                ensure!(msg["b"]["s"] == "ok", "Cannot read band settings");
                return Ok(payload);
            }
            if msg["a"] == "d"
                && msg["b"]["p"]
                    .as_str()
                    .is_some_and(|p| p.trim_matches('/') == path.trim_matches('/'))
            {
                payload = msg["b"]["d"].as_str().map(str::to_owned);
            }
        }
    }
    pub async fn claim(&mut self, path: &str, uid: &str, epoch: &str, proof: &str) -> Result<()> {
        self.request(
            "p",
            json!({"p":path,"d":{"owner":uid,"epoch":epoch,"proof":proof}}),
        )
        .await?;
        self.ack().await?;
        self.request("o", json!({"p":path,"d":null})).await?;
        self.ack().await
    }
    pub async fn ping(&mut self) -> Result<()> {
        ensure!(
            self.last_seen.elapsed() < Duration::from_secs(45),
            "RTDB heartbeat lost"
        );
        send(&mut self.socket, json!({"t":"c","d":{"t":"p","d":{}}})).await
    }
}

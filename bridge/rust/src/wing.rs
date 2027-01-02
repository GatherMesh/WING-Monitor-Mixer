use anyhow::{Context, Result, bail, ensure};
use serde_json::Value;
use std::{net::SocketAddr, time::Duration};
use tokio::{
    net::UdpSocket,
    time::{Instant, timeout_at},
};

#[derive(Debug)]
pub struct Parameter {
    path: String,
    min: f64,
    max: f64,
}
impl Parameter {
    pub fn accepts(&self, v: f64) -> bool {
        (self.min..=self.max).contains(&v) && (self.max != 1. || v.fract() == 0.)
    }
    fn confirmed(&self, target: f64, actual: f64) -> bool {
        // Frequency and Q use logarithmic steps on the console.
        let tolerance = if self.max == 20000. {
            target * 0.005
        } else if self.min == 0.44 {
            target * 0.015
        } else {
            0.11
        };
        (target - actual).abs() < tolerance
    }
}

pub struct BusParameters {
    pub mix: Vec<Parameter>,
    pub eq: Vec<Parameter>,
    pub model: Parameter,
}

// Order is part of the encrypted room protocol. Never accept paths from a phone.
pub fn parameters(layout: &Value) -> Result<BusParameters> {
    let bus = layout["bus"]["number"]
        .as_str()
        .context("Personal code required")?
        .parse::<u8>()?;
    ensure!((1..=16).contains(&bus), "Invalid bus");
    let stereo = layout["bus"]["stereo"]
        .as_bool()
        .context("Missing stereo setting")?;
    let mut params = vec![];
    let mut strip = |base: String, master: bool, pan: bool| {
        let mut add = |s: &str, min, max| {
            params.push(Parameter {
                path: format!("{base}/{s}"),
                min,
                max,
            })
        };
        add(if master { "fdr" } else { "lvl" }, -144., 10.);
        add(if master { "mute" } else { "on" }, 0., 1.);
        if stereo && pan {
            add("pan", -100., 100.);
        }
    };
    strip(format!("/bus/{bus}"), true, true);
    let mut seen = std::collections::HashSet::new();
    for c in layout["channels"].as_array().context("Missing channels")? {
        let id = &c["id"];
        let (kind, n) = if let Some(n @ 1..=40) = id.as_u64() {
            ("ch", n)
        } else {
            let s = id.as_str().context("Invalid source")?;
            let (kind, n, max) = if let Some(n) = s.strip_prefix("aux") {
                ("aux", n, 8)
            } else if let Some(n) = s.strip_prefix("bus") {
                ("bus", n, 16)
            } else {
                bail!("Unknown source")
            };
            let n = n.parse::<u64>()?;
            ensure!(
                (1..=max).contains(&n) && !(kind == "bus" && n == u64::from(bus)),
                "Invalid send"
            );
            (kind, n)
        };
        ensure!(seen.insert((kind, n)), "Duplicate source");
        strip(format!("/{kind}/{n}/send/{bus}"), false, kind != "bus");
    }
    let field = |name: &str, min, max| Parameter {
        path: format!("/bus/{bus}/eq/{name}"),
        min,
        max,
    };
    let mut eq = vec![field("on", 0., 1.)];
    for band in 1..=6 {
        eq.push(field(&format!("{band}g"), -15., 15.));
        eq.push(field(&format!("{band}f"), 20., 20000.));
        eq.push(field(&format!("{band}q"), 0.44, 10.));
    }
    Ok(BusParameters {
        mix: params,
        eq,
        model: field("mdl", 0., 1.),
    })
}

fn string(bytes: &mut Vec<u8>, s: &str) {
    bytes.extend(s.as_bytes());
    bytes.resize((bytes.len() + 4) & !3, 0);
}
fn packet(param: &Parameter, value: Option<f64>) -> Vec<u8> {
    let mut buf = vec![];
    string(&mut buf, &param.path);
    if let Some(v) = value {
        string(&mut buf, ",s");
        string(&mut buf, &v.to_string());
    }
    buf
}
fn reply(buf: &[u8]) -> Option<(&str, f64)> {
    let end = buf.iter().position(|&b| b == 0)?;
    let path = std::str::from_utf8(&buf[..end]).ok()?;
    let tags = (end + 4) & !3;
    if path.ends_with("/eq/mdl") {
        let value = buf.get(tags..)?.strip_prefix(b",s\0\0")?;
        return Some((path, if value == b"STD\0" { 1. } else { 0. }));
    }
    let text = buf.get(tags + 8..)?;
    let len = text.iter().position(|&b| b == 0)?;
    if text.len() != ((len + 4) & !3) + 8 {
        return None;
    }
    let bytes = text[text.len() - 4..].try_into().ok()?;
    let v = match &buf[tags..tags + 4] {
        b",sff" => f32::from_be_bytes(bytes) as f64,
        b",sfi" => i32::from_be_bytes(bytes) as f64,
        _ => return None,
    };
    // OSC float32 rounds the lower Q limit slightly below 0.44.
    let v = if path.ends_with('q') && v == f64::from(0.44_f32) {
        0.44
    } else {
        v
    };
    Some((path, v))
}
pub async fn read_eq(desk: SocketAddr, params: &BusParameters) -> Result<Vec<f64>> {
    ensure!(
        read(desk, &[&params.model]).await?[0] == 1.,
        "Expected STD EQ"
    );
    read(desk, &params.eq.iter().collect::<Vec<_>>()).await
}
async fn socket(desk: SocketAddr) -> Result<UdpSocket> {
    let socket = UdpSocket::bind("0.0.0.0:0").await?;
    socket.connect(desk).await?;
    Ok(socket)
}
pub async fn read(desk: SocketAddr, params: &[&Parameter]) -> Result<Vec<f64>> {
    let socket = socket(desk).await?;
    let mut values = vec![f64::NAN; params.len()];
    let mut buf = [0u8; 2048];
    let deadline = Instant::now() + Duration::from_millis(1100);
    while values.iter().any(|v| v.is_nan()) {
        ensure!(Instant::now() < deadline, "No WING reply");
        for (p, v) in params.iter().zip(&values) {
            if v.is_nan() {
                socket.send(&packet(p, None)).await?;
            }
        }
        let retry = deadline.min(Instant::now() + Duration::from_millis(250));
        while Instant::now() < retry {
            let Ok(n) = timeout_at(retry, socket.recv(&mut buf)).await else {
                break;
            };
            if let Some((path, v)) = reply(&buf[..n?])
                && let Some(i) = params.iter().position(|p| p.path == path)
                && params[i].accepts(v)
            {
                values[i] = v;
                if values.iter().all(|v| v.is_finite()) {
                    break;
                }
            }
        }
    }
    Ok(values)
}
// The WING may answer a query before it has applied the preceding UDP write.
// Allow a short settling period only for values still at their preflight
// positions. Never resend the write or extend the original command deadline.
pub async fn confirm(
    desk: SocketAddr,
    params: &[&Parameter],
    before: &[f64],
    targets: &[f64],
    expires: Instant,
) -> Result<Vec<f64>> {
    let mut delays = [30, 80].into_iter();
    loop {
        let actual = timeout_at(expires, read(desk, params))
            .await
            .context("Expired")??;
        let mut stale = false;
        for (i, param) in params.iter().enumerate() {
            if !param.confirmed(targets[i], actual[i]) {
                ensure!(actual[i] == before[i], "Unconfirmed change");
                stale = true;
            }
        }
        if !stale {
            return Ok(actual);
        }
        let delay = Duration::from_millis(delays.next().context("Unconfirmed change")?);
        ensure!(Instant::now() + delay < expires, "Expired");
        tokio::time::sleep(delay).await;
    }
}

pub async fn write(
    desk: SocketAddr,
    params: &[&Parameter],
    values: &[f64],
    expires: Instant,
) -> Result<()> {
    let socket = socket(desk).await?;
    for (param, &v) in params.iter().zip(values) {
        // No retries or queued sends after expiry.
        let bytes = packet(param, Some(v));
        socket.writable().await?;
        ensure!(Instant::now() < expires, "Expired");
        socket.try_send(&bytes)?;
    }
    Ok(())
}

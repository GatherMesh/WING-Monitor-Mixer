use crate::wing;
use anyhow::{Context, Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use ring::{
    aead, digest,
    rand::{SecureRandom, SystemRandom},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::net::SocketAddr;
use tokio::time::{Duration, Instant};

pub fn session_id(code: &str) -> String {
    digest::digest(&digest::SHA256, format!("session:{code}").as_bytes())
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
fn random<const N: usize>() -> [u8; N] {
    let mut bytes = [0; N];
    SystemRandom::new()
        .fill(&mut bytes)
        .expect("OS randomness unavailable");
    bytes
}
pub fn token() -> String {
    STANDARD.encode(random::<18>())
}
fn cipher(code: &str, purpose: &str) -> aead::LessSafeKey {
    let key = digest::digest(&digest::SHA256, format!("{purpose}:{code}").as_bytes());
    aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_256_GCM, key.as_ref()).unwrap())
}
pub fn open(code: &str, purpose: &str, payload: &str) -> Result<Value> {
    let mut raw = STANDARD.decode(payload)?;
    ensure!(raw.len() >= 28, "Short message");
    let nonce = aead::Nonce::try_assume_unique_for_key(&raw[..12]).unwrap();
    let plain = cipher(code, purpose)
        .open_in_place(nonce, aead::Aad::empty(), &mut raw[12..])
        .ok()
        .context("Invalid code or payload")?;
    Ok(serde_json::from_slice(plain)?)
}
fn seal(code: &str, purpose: &str, value: &Value) -> Result<String> {
    let nonce = random::<12>();
    let mut raw = serde_json::to_vec(value)?;
    cipher(code, purpose)
        .seal_in_place_append_tag(
            aead::Nonce::assume_unique_for_key(nonce),
            aead::Aad::empty(),
            &mut raw,
        )
        .ok()
        .context("Cannot encrypt")?;
    Ok(STANDARD.encode([&nonce[..], &raw].concat()))
}

pub struct Mix {
    pub code: String,
    pub epoch: String,
    pub version: u64,
    pub params: wing::BusParameters,
    pub desk: SocketAddr,
}
pub struct Peer {
    token: String,
    values: Vec<f64>,
    pub feedback: bool,
    revision: u64,
    offered: Option<Vec<f64>>,
}
impl Peer {
    pub fn has_eq(&self, mix: &Mix) -> bool {
        self.values.len() > mix.params.mix.len()
    }
}
#[derive(Deserialize)]
struct Request {
    #[serde(default)]
    eq: bool,
    #[serde(default)]
    feedback: bool,
    #[serde(default)]
    revision: u64,
    at: i64,
    id: String,
    version: u64,
    token: Option<String>,
    changes: Value,
}
impl Mix {
    pub async fn snapshot(&self, eq: bool) -> Result<Vec<f64>> {
        let base = self.params.mix.iter().collect::<Vec<_>>();
        let optional_eq = async {
            if eq {
                wing::read_eq(self.desk, &self.params)
                    .await
                    .unwrap_or_default()
            } else {
                vec![]
            }
        };
        let (mix, extra) = tokio::join!(wing::read(self.desk, &base), optional_eq);
        let mut values = mix?;
        values.extend(extra);
        Ok(values)
    }

    pub fn feedback(&self, uid: &str, peer: &mut Peer, values: &[f64]) -> Result<Option<String>> {
        let values = &values[..values.len().min(peer.values.len())];
        let current = peer.offered.as_ref().unwrap_or(&peer.values);
        if values == current {
            return Ok(None);
        }
        // Only a request acknowledging this revision can use it for preflight.
        // A move already in transit still has its original baseline.
        peer.revision += 1;
        peer.offered = Some(values.to_vec());
        let payload = seal(
            &self.code,
            &format!("wing-room-v1:feedback:{}:{uid}", self.epoch),
            &json!({"token":peer.token, "revision":peer.revision, "values":values}),
        )?;
        Ok(Some(format!("feedback:{payload}")))
    }

    pub async fn handle(
        &self,
        uid: &str,
        env: Value,
        peer: Option<Peer>,
        now: i64,
    ) -> Result<(String, Peer)> {
        let at = env["at"].as_i64().context("Missing timestamp")?;
        ensure!(
            (now - 2999..now + 1000).contains(&at) && env["epoch"] == self.epoch,
            "Expired"
        );
        let expires = Instant::now() + Duration::from_millis((at + 3000 - now) as u64);
        let suffix = format!("{}:{uid}", self.epoch);
        let req: Request = serde_json::from_value(open(
            &self.code,
            &format!("wing-room-v1:request:{suffix}"),
            env["payload"].as_str().context("Missing payload")?,
        )?)?;
        ensure!(
            req.version == self.version && req.at == at && req.id.len() <= 128,
            "Invalid request"
        );
        let mut response = json!({"id":req.id, "token":token()});
        let mut peer = peer;
        if !req.changes.is_null() {
            let previous = peer.as_mut().context("Read the desk first")?;
            ensure!(req.token.as_ref() == Some(&previous.token), "Stale token");
            if req.revision != 0 {
                ensure!(req.revision == previous.revision, "Desk changed");
                let values = previous.offered.take().context("Missing feedback")?;
                ensure!(values.len() == previous.values.len(), "Incomplete feedback");
                previous.values = values;
            }
        }
        let values = if req.changes.is_null() {
            let values = self.snapshot(req.eq).await?;
            response["values"] = json!(values);
            response["probe"] = json!(true);
            response["feedback"] = json!(req.feedback);
            values
        } else if req.changes == "probe" {
            let peer = peer.context("Read the desk first")?;
            // Check the assigned master only. Preserve the last confirmed
            // positions so an external edit still fails the next preflight.
            wing::read(self.desk, &[&self.params.mix[0]]).await?;
            peer.values
        } else {
            let mut peer = peer.context("Read the desk first")?;
            let changes: Vec<(usize, f64)> = serde_json::from_value(req.changes)?;
            ensure!(
                !changes.is_empty() && changes.len() <= peer.values.len(),
                "Invalid batch"
            );
            let mut seen = std::collections::HashSet::new();
            let mut params = vec![];
            let base = self.params.mix.len();
            for &(i, v) in &changes {
                ensure!(i < peer.values.len(), "Control not read");
                let p = if i < base {
                    &self.params.mix[i]
                } else {
                    &self.params.eq[i - base]
                };
                ensure!(seen.insert(i) && p.accepts(v), "Invalid parameter");
                params.push(p);
            }
            if changes.iter().any(|&(i, _)| i >= base) {
                ensure!(
                    wing::read(self.desk, &[&self.params.model]).await?[0] == 1.,
                    "EQ model changed"
                );
            }
            let before = wing::read(self.desk, &params).await?;
            ensure!(
                changes
                    .iter()
                    .zip(&before)
                    .all(|(&(i, _), &v)| peer.values[i] == v),
                "Desk changed"
            );
            let requested: Vec<_> = changes.iter().map(|&(_, v)| v).collect();
            wing::write(self.desk, &params, &requested, expires).await?;
            let after = wing::confirm(self.desk, &params, &before, &requested, expires).await?;
            for (&(i, _), actual) in changes.iter().zip(after) {
                peer.values[i] = actual;
            }
            peer.values
        };
        ensure!(Instant::now() < expires, "Expired");
        let encrypted = seal(
            &self.code,
            &format!("wing-room-v1:reply:{suffix}"),
            &response,
        )?;
        Ok((
            encrypted,
            Peer {
                values,
                feedback: req.feedback,
                revision: 0,
                offered: None,
                token: response["token"].as_str().unwrap().into(),
            },
        ))
    }
}

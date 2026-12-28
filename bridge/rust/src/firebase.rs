use anyhow::{Result, ensure};
use serde::Deserialize;
use serde_json::json;
use std::{env, time::Duration};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub project_id: String,
    api_key: String,
    #[serde(rename = "databaseURL")]
    pub database_url: String,
    #[serde(default)]
    pub emulator: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Login {
    #[serde(alias = "user_id")]
    pub local_id: String,
    #[serde(alias = "id_token")]
    pub id_token: String,
    #[serde(alias = "refresh_token")]
    pub refresh_token: String,
}
impl Config {
    pub fn load() -> Result<Self> {
        let mut config: Self =
            serde_json::from_str(include_str!("../../../public/design/firebase-public.json"))?;
        config.emulator = env::var("WING_EMULATOR").as_deref() == Ok("1");
        if config.emulator {
            config.project_id = "demo-gathermesh".into();
            config.database_url = "http://127.0.0.1:9014".into();
        }
        Ok(config)
    }

    // An anonymous Firebase session isolates socket ownership. The band code
    // stays local. Only the encrypted routing snapshot proves band membership.
    pub async fn login(&self, refresh: Option<&str>) -> Result<Login> {
        let origin = if self.emulator {
            let addr: std::net::SocketAddr = env::var("FIREBASE_AUTH_EMULATOR_HOST")
                .unwrap_or_else(|_| "127.0.0.1:9296".into())
                .parse()?;
            ensure!(addr.ip().is_loopback(), "Expected local emulator");
            format!("http://{addr}/")
        } else {
            "https://".into()
        };
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        let request = if let Some(token) = refresh {
            client
                .post(format!(
                    "{origin}securetoken.googleapis.com/v1/token?key={}",
                    self.api_key
                ))
                .form(&[("grant_type", "refresh_token"), ("refresh_token", token)])
        } else {
            client
                .post(format!(
                    "{origin}identitytoolkit.googleapis.com/v1/accounts:signUp?key={}",
                    self.api_key
                ))
                .json(&json!({"returnSecureToken":true}))
        };
        let res = request.send().await.map_err(|e| e.without_url())?;
        ensure!(
            res.status().is_success(),
            "Firebase session failed ({})",
            res.status()
        );
        Ok(res.json().await?)
    }
}

use serde::Serialize;

// The desktop pipe carries only these fields. Never forward session data,
// invite codes, account details or raw errors to the window.
#[derive(Default, Serialize)]
pub struct Status {
    #[serde(skip)]
    pub desktop: bool,
    pub revision: Option<u64>,
    pub ip: String,
    pub mixes: usize,
    pub clients: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issue: Option<&'static str>,
}

impl Status {
    pub fn report(&self, phase: &str, message: &str) {
        if self.desktop {
            println!("{}", serde_json::json!({"phase":phase,"status":self}));
        } else {
            println!("{message}");
        }
    }

    pub fn client_count(&mut self, count: usize) {
        if self.clients != count || self.issue.is_some() {
            self.clients = count;
            self.issue = None;
            self.report("ready", &format!("Connected clients: {count}"));
        }
    }

    pub fn rejected(&mut self, count: usize, reason: &'static str) {
        self.clients = count;
        self.issue = Some(reason);
        self.report("ready", reason);
    }
}

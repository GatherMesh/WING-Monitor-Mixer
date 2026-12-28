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
        if self.clients != count {
            self.clients = count;
            self.report("ready", &format!("Connected clients: {count}"));
        }
    }
}

use std::collections::HashMap;

use serde_json::{Map, Value as Json, json};

use crate::compile::{chips_json, diag_json, find_top};
use crate::design::{Design, NamedNets};
use crate::elab::{Elaborated, elaborate};
use crate::error::Diag;
use crate::hex::{bits_from_hex, bits_from_u64, hex_from_bits};
use crate::history::History;
use crate::lang::{Lang, Translation, remap, to_phdl, translate};
use crate::parser::parse;
use crate::sim::Sim;
use crate::view::ViewContext;

pub struct Traced {
    pub name: String,
    pub nets: Vec<u32>,
}

pub struct Session {
    pub design: Design,
    pub sim: Sim,
    pub raw_to_sim: Vec<u32>,
    pub history: History,
    pub traced: Vec<Traced>,
    inputs: HashMap<String, Vec<u32>>,
    clock: Option<String>,
    paths: HashMap<String, usize>,
}

#[derive(Default)]
pub struct Engine {
    pub session: Option<Session>,
    gate_delay: bool,
}

fn error_json(msg: &str) -> String {
    json!({"ok": false, "error": msg}).to_string()
}

fn ok_json() -> String {
    json!({"ok": true}).to_string()
}

fn ports_json(ports: &[NamedNets]) -> Vec<Json> {
    ports
        .iter()
        .map(|port| json!({"name": port.name, "width": port.nets.len()}))
        .collect()
}

fn failure_json(errors: &[Diag]) -> String {
    let errors: Vec<Json> = errors.iter().map(diag_json).collect();
    json!({"ok": false, "errors": errors, "warnings": []}).to_string()
}

impl Session {
    fn new(design: Design) -> Session {
        let (sim, raw_to_sim) = Sim::build(&design);
        let to_sim = |nets: &[u32]| nets.iter().map(|&net| raw_to_sim[net as usize]).collect::<Vec<u32>>();
        let traced: Vec<Traced> = design
            .signals
            .iter()
            .map(|signal| Traced {
                name: signal.name.clone(),
                nets: to_sim(&signal.nets),
            })
            .collect();
        let inputs = design
            .inputs
            .iter()
            .map(|port| (port.name.clone(), to_sim(&port.nets)))
            .collect();
        let paths = design
            .instances
            .iter()
            .enumerate()
            .map(|(index, instance)| (instance.path.clone(), index))
            .collect();
        let history = History::new(
            traced
                .iter()
                .map(|signal| (signal.name.clone(), signal.nets.clone()))
                .collect(),
        );
        let clock = design.clock.as_ref().map(|port| port.name.clone());
        let mut session = Session {
            design,
            sim,
            raw_to_sim,
            history,
            traced,
            inputs,
            clock,
            paths,
        };
        session.record();
        session
    }

    fn record(&mut self) {
        self.history.record(&self.sim.values, self.sim.cycle_count);
    }

    fn signal_hex(&self, nets: &[u32]) -> String {
        let bits: Vec<u8> = nets.iter().map(|&net| self.sim.values[net as usize]).collect();
        hex_from_bits(&bits)
    }

    pub fn value_of(&self, name: &str) -> Option<String> {
        self.traced
            .iter()
            .find(|signal| signal.name == name)
            .map(|signal| self.signal_hex(&signal.nets))
    }

    fn compile_json(&self, program_chips: Vec<Json>, warnings: &[Diag]) -> String {
        let signals: Vec<Json> = self
            .design
            .signals
            .iter()
            .map(|signal| json!({"name": signal.name, "width": signal.nets.len(), "kind": signal.kind}))
            .collect();
        let stats = self.sim.stats;
        let warnings: Vec<Json> = warnings.iter().map(diag_json).collect();
        json!({
            "ok": true,
            "top": self.design.top,
            "chips": program_chips,
            "inputs": ports_json(&self.design.inputs),
            "outputs": ports_json(&self.design.outputs),
            "clock": self.clock,
            "signals": signals,
            "stats": {
                "gates": stats.gates, "regs": stats.regs, "mem_bits": stats.mem_bits, "nets": stats.nets,
                "depth": stats.depth, "instances": self.design.instances.len(), "cyclic_sccs": stats.cyclic_sccs,
            },
            "warnings": warnings,
        })
        .to_string()
    }

    fn set_bits(&mut self, name: &str, bits: impl FnOnce(usize) -> Option<Vec<u8>>) -> Result<(), String> {
        if self.clock.as_deref() == Some(name) {
            return Err(format!("'{name}' is the clock; it is driven by cycle()"));
        }
        let Some(nets) = self.inputs.get(name).cloned() else {
            return Err(format!("unknown input '{name}'"));
        };
        let Some(bits) = bits(nets.len()) else {
            return Err(format!("invalid value for input '{name}'"));
        };
        self.sim.set_nets(&nets, &bits);
        self.record();
        Ok(())
    }

    fn state_json(&self) -> String {
        let mut values = Map::new();
        for signal in &self.traced {
            values.insert(signal.name.clone(), Json::String(self.signal_hex(&signal.nets)));
        }
        json!({
            "cycle": self.sim.cycle_count,
            "oscillating": self.sim.oscillating,
            "values": values,
            "settle_iters": self.sim.settle_iters,
        })
        .to_string()
    }

    fn run_cycles(&mut self, count: u32) -> bool {
        for _ in 0..count {
            self.sim.cycle();
            self.record();
        }
        !self.sim.oscillating
    }
}

fn shifted_map(map: Option<&Translation>, lines: usize) -> Translation {
    let original: Vec<u32> = match map {
        Some(map) => map.lines.clone(),
        None => (1..=lines.max(1) as u32).collect(),
    };
    let mut shifted = vec![original.first().copied().unwrap_or(1)];
    shifted.extend(original);
    let text = if map.is_some() { "mapped" } else { "" };
    Translation {
        text: text.to_string(),
        lines: shifted,
    }
}

fn remap_opt(diag: Diag, map: Option<&Translation>) -> Diag {
    let Some(map) = map else { return diag };
    if map.text.is_empty() {
        let mut moved = diag;
        moved.span.line = map.source_line(moved.span.line);
        return moved;
    }
    remap(diag, map)
}

fn remap_chip_lines(chips: &mut [Json], map: &Translation) {
    for chip in chips {
        if let Some(line) = chip["line"].as_u64() {
            chip["line"] = json!(map.source_line(line as u32));
        }
    }
}

pub fn translate_json(src: &str, from: Lang, to: Lang) -> (bool, String) {
    match translate(src, from, to) {
        Ok(text) => (true, json!({"ok": true, "text": text}).to_string()),
        Err(diag) => (false, failure_json(&[diag])),
    }
}

pub fn compile_design(src: &str) -> Result<(Elaborated, Vec<Json>), Diag> {
    let program = parse(src)?;
    let top = find_top(src, &program)?;
    let elaborated = elaborate(&program, &top)?;
    Ok((elaborated, chips_json(&program)))
}

impl Engine {
    pub fn new() -> Engine {
        Engine::default()
    }

    pub fn compile(&mut self, src: &str) -> (bool, String) {
        self.compile_mapped(src, None)
    }

    pub fn compile_lang(&mut self, lang: Lang, src: &str, top: Option<&str>) -> (bool, String) {
        let translation = match to_phdl(lang, src) {
            Ok(translation) => translation,
            Err(diag) => return (false, failure_json(&[diag])),
        };
        let mapped = (lang != Lang::Phdl).then_some(&translation);
        match top.filter(|name| !name.is_empty()) {
            Some(name) => {
                let shifted = shifted_map(mapped, translation.lines.len());
                let text = format!("# top: {name}\n{}", translation.text);
                self.compile_mapped(&text, Some(&shifted))
            }
            None => self.compile_mapped(&translation.text, mapped),
        }
    }

    fn compile_mapped(&mut self, src: &str, map: Option<&Translation>) -> (bool, String) {
        match compile_design(src) {
            Ok((elaborated, mut chips)) => {
                let mut session = Session::new(elaborated.design);
                session.sim.set_gate_delay(self.gate_delay);
                let warnings: Vec<Diag> = elaborated.warnings.into_iter().map(|diag| remap_opt(diag, map)).collect();
                if let Some(map) = map {
                    remap_chip_lines(&mut chips, map);
                }
                let text = session.compile_json(chips, &warnings);
                self.session = Some(session);
                (true, text)
            }
            Err(diag) => (false, failure_json(&[remap_opt(diag, map)])),
        }
    }

    fn with_session<T>(&mut self, fallback: T, action: impl FnOnce(&mut Session) -> T) -> T {
        match self.session.as_mut() {
            Some(session) => action(session),
            None => fallback,
        }
    }

    pub fn set_input(&mut self, name: &str, value: u64) -> (bool, String) {
        self.set_with(name, |width| Some(bits_from_u64(value, width)))
    }

    pub fn set_input_hex(&mut self, name: &str, hex: &str) -> (bool, String) {
        self.set_with(name, |width| bits_from_hex(hex, width))
    }

    fn set_with(&mut self, name: &str, bits: impl FnOnce(usize) -> Option<Vec<u8>>) -> (bool, String) {
        let fallback = (false, error_json("nothing compiled"));
        self.with_session(fallback, |session| match session.set_bits(name, bits) {
            Ok(()) => (true, ok_json()),
            Err(msg) => (false, error_json(&msg)),
        })
    }

    pub fn cycle(&mut self, count: u32) -> bool {
        self.with_session(false, |session| session.run_cycles(count))
    }

    pub fn set_gate_delay(&mut self, on: bool) {
        self.gate_delay = on;
        self.with_session((), |session| {
            session.sim.set_gate_delay(on);
            session.record();
        })
    }

    pub fn reset(&mut self) {
        self.with_session((), |session| {
            session.sim.reset();
            session.history.clear();
            session.record();
        })
    }

    pub fn state(&mut self) -> String {
        self.with_session(error_json("nothing compiled"), |session| session.state_json())
    }

    pub fn view(&mut self, path: &str) -> (bool, String) {
        let fallback = (false, error_json("nothing compiled"));
        self.with_session(fallback, |session| {
            let Some(&index) = session.paths.get(path) else {
                return (false, error_json(&format!("unknown hierarchy path '{path}'")));
            };
            let ctx = ViewContext {
                design: &session.design,
                raw_to_sim: &session.raw_to_sim,
                values: &session.sim.values,
            };
            (true, ctx.view(index).to_string())
        })
    }

    pub fn history(&mut self, from: u32) -> String {
        self.with_session(error_json("nothing compiled"), |session| {
            session.history.to_json(from as u64)
        })
    }

    pub fn bench(&mut self, cycles: u32) -> String {
        self.with_session(error_json("nothing compiled"), |session| {
            let before = session.sim.gate_evals;
            session.run_cycles(cycles);
            json!({"cycles": cycles, "gate_evals": session.sim.gate_evals - before}).to_string()
        })
    }

    pub fn value(&self, name: &str) -> Option<String> {
        self.session.as_ref().and_then(|session| session.value_of(name))
    }
}

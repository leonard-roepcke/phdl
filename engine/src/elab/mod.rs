mod builtins;
mod expr;
mod frame;
mod instance;
pub mod ints;
mod loops;
mod lower;
mod stmt;
mod value;

use std::collections::{HashMap, HashSet};

use crate::ast::{ChipDef, Program};
use crate::design::{Design, GraphItem, NamedNets, OpNode, Signal};
use crate::error::{Diag, Res, Span, fail};
use frame::Frame;
pub use value::Value;

pub const MAX_WIDTH: usize = 4096;
pub const MAX_DEPTH: usize = 64;
pub const MAX_WORK: u64 = 10_000_000;
pub const MAX_NETS: usize = 40_000_000;
pub const MAX_MEM_BITS: usize = 1 << 24;
pub const MAX_ADDR_BITS: usize = 20;
pub const OPEN: &str = "_";

pub struct Elaborated {
    pub design: Design,
    pub warnings: Vec<Diag>,
}

pub struct Elaborator<'p> {
    chips: HashMap<&'p str, &'p ChipDef>,
    globals: HashMap<String, i128>,
    design: Design,
    reg_nets: HashSet<u32>,
    warnings: Vec<Diag>,
    depth: usize,
    work: u64,
    used_chips: HashSet<String>,
}

pub fn elaborate(program: &Program, top: &str) -> Res<Elaborated> {
    let mut elab = Elaborator::new(program)?;
    let Some(chip) = elab.chips.get(top).copied() else {
        return fail(Span::new(1, 1, 2), format!("top chip '{top}' is not defined"));
    };
    let frame = elab.run_top(chip)?;
    loops::check_loops(&elab.design, program)?;
    elab.design.signals = elab.signals_of(&frame);
    elab.used_chips.insert(top.to_string());
    let extra = check_unused(program, &elab.used_chips)?;
    elab.warnings.extend(extra);
    Ok(Elaborated {
        design: elab.design,
        warnings: dedupe(elab.warnings),
    })
}

fn check_unused(program: &Program, used: &HashSet<String>) -> Res<Vec<Diag>> {
    let mut checked = used.clone();
    let mut warnings = Vec::new();
    for chip in &program.chips {
        if checked.contains(&chip.name) || chip.params.iter().any(|param| param.default.is_none()) {
            continue;
        }
        let mut scratch = Elaborator::new(program)?;
        scratch.run_top(chip)?;
        loops::check_loops(&scratch.design, program)?;
        checked.extend(scratch.used_chips);
        warnings.extend(scratch.warnings);
    }
    Ok(warnings)
}

fn dedupe(warnings: Vec<Diag>) -> Vec<Diag> {
    let mut seen = HashSet::new();
    warnings
        .into_iter()
        .filter(|diag| seen.insert((diag.span.line, diag.span.col, diag.msg.clone())))
        .collect()
}

impl<'p> Elaborator<'p> {
    fn new(program: &'p Program) -> Res<Elaborator<'p>> {
        let mut chips = HashMap::new();
        for chip in &program.chips {
            if chips.insert(chip.name.as_str(), chip).is_some() {
                return fail(chip.span, format!("chip '{}' is defined twice", chip.name));
            }
            check_chip_names(chip)?;
        }
        let mut elab = Elaborator {
            chips,
            globals: HashMap::new(),
            design: Design::default(),
            reg_nets: HashSet::new(),
            warnings: Vec::new(),
            depth: 0,
            work: 0,
            used_chips: HashSet::new(),
        };
        elab.eval_globals(program)?;
        Ok(elab)
    }

    fn eval_globals(&mut self, program: &Program) -> Res<()> {
        let mut frame = Frame::new(String::new(), 0);
        for constant in &program.consts {
            let value = self.eval_int(&mut frame, &constant.value, "a top-level constant")?;
            self.globals.insert(constant.name.clone(), value);
        }
        Ok(())
    }

    fn signals_of(&self, frame: &Frame) -> Vec<Signal> {
        let mut signals = Vec::new();
        for name in frame.order.iter().filter(|name| !name.starts_with('_')) {
            match &frame.scope[name] {
                Value::Bus(nets) => signals.push(Signal {
                    name: name.clone(),
                    kind: self.signal_kind(frame, name, nets),
                    nets: nets.clone(),
                }),
                Value::Tuple(fields) => signals.extend(self.tuple_signals(frame, name, fields)),
                _ => {}
            }
        }
        signals
    }

    fn tuple_signals(&self, frame: &Frame, name: &str, fields: &[(String, Value)]) -> Vec<Signal> {
        fields
            .iter()
            .filter(|(field, _)| !field.is_empty())
            .filter_map(|(field, value)| match value {
                Value::Bus(nets) => Some(Signal {
                    name: format!("{name}.{field}"),
                    kind: self.signal_kind(frame, field, nets),
                    nets: nets.clone(),
                }),
                _ => None,
            })
            .collect()
    }

    fn signal_kind(&self, frame: &Frame, name: &str, nets: &[u32]) -> &'static str {
        if frame.inputs.contains(name) {
            "input"
        } else if frame.outputs.iter().any(|output| output == name) {
            "output"
        } else if frame.wires.contains_key(name) {
            "wire"
        } else if nets
            .iter()
            .all(|net| self.reg_nets.contains(&self.design.resolve(*net)))
        {
            "reg"
        } else {
            "local"
        }
    }

    fn record(&mut self, frame: &Frame, node: OpNode) {
        self.design.instances[frame.instance].items.push(GraphItem::Op(node));
    }

    fn name_node(&mut self, frame: &Frame, name: &str, nets: &[u32]) {
        self.design.instances[frame.instance]
            .locals
            .push(NamedNets::new(name, nets.to_vec()));
        let items = &mut self.design.instances[frame.instance].items;
        if let Some(GraphItem::Op(node)) = items.last_mut()
            && node.name.is_none()
            && node.outputs.len() == 1
            && node.outputs[0].nets == nets
        {
            node.name = Some(name.to_string());
        }
    }

    fn charge(&mut self, span: Span) -> Res<()> {
        self.work += 1;
        if self.work > MAX_WORK || self.design.alias.len() > MAX_NETS {
            return fail(
                span,
                "design is too large to elaborate (check for runaway loops or recursion)",
            );
        }
        Ok(())
    }

    fn locate(&self, mut diag: Diag, path: &str) -> Diag {
        if !diag.located && !path.is_empty() {
            diag.msg = format!("in {}/{}: {}", self.design.top, path, diag.msg);
            diag.located = true;
        }
        diag
    }

    fn warn(&mut self, span: Span, msg: String) {
        self.warnings.push(Diag::new(span, msg));
    }
}

fn check_chip_names(chip: &ChipDef) -> Res<()> {
    let mut seen = HashSet::new();
    let params = chip.params.iter().map(|param| (&param.name, param.span));
    let ports = chip
        .inputs
        .iter()
        .chain(&chip.outputs)
        .map(|port| (&port.name, port.span));
    for (name, span) in params.chain(ports) {
        if !seen.insert(name.as_str()) {
            return fail(span, format!("'{name}' is declared twice in chip '{}'", chip.name));
        }
    }
    Ok(())
}

pub fn op_node(kind: &'static str, label: &str, inputs: Vec<NamedNets>, outputs: Vec<NamedNets>) -> OpNode {
    OpNode {
        kind,
        op: label.to_string(),
        label: label.to_string(),
        name: None,
        inputs,
        outputs,
    }
}

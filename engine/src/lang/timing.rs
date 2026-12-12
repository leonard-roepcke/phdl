use std::collections::{HashMap, HashSet};

use crate::design::{Design, NamedNets, Op, OpNode};
use crate::sim::Sim;

pub struct TimedGate {
    pub op: Op,
    pub ins: Vec<u32>,
    pub out: u32,
    pub init: u8,
}

pub struct Timing {
    gate_of: HashMap<u32, usize>,
    timed: Vec<bool>,
    init: Vec<u8>,
}

impl Timing {
    pub fn build(design: &Design) -> Option<Timing> {
        let gate_of: HashMap<u32, usize> = design
            .gates
            .iter()
            .enumerate()
            .map(|(index, gate)| (gate.out, index))
            .collect();
        let timed = loop_fanin(design, &gate_of);
        if !timed.contains(&true) {
            return None;
        }
        let (sim, raw_to_sim) = Sim::build(design);
        let init = design
            .gates
            .iter()
            .map(|gate| sim.values[raw_to_sim[gate.out as usize] as usize])
            .collect();
        Some(Timing { gate_of, timed, init })
    }

    pub fn touches(&self, design: &Design, node: &OpNode) -> bool {
        self.op_gates(design, node).iter().any(|&gate| self.timed[gate])
    }

    pub fn expand(&self, design: &Design, node: &OpNode) -> Vec<TimedGate> {
        self.op_gates(design, node)
            .into_iter()
            .map(|index| {
                let gate = &design.gates[index];
                TimedGate {
                    op: gate.op,
                    ins: gate.ins[..gate.op.arity()].to_vec(),
                    out: gate.out,
                    init: self.init[index],
                }
            })
            .collect()
    }

    fn op_gates(&self, design: &Design, node: &OpNode) -> Vec<usize> {
        let stops: HashSet<u32> = nets_of(&node.inputs).map(|net| design.resolve(net)).collect();
        let mut walk = Walk {
            design,
            gate_of: &self.gate_of,
            stops,
            seen: HashSet::new(),
            order: Vec::new(),
        };
        for net in nets_of(&node.outputs) {
            if let Some(&gate) = self.gate_of.get(&net) {
                walk.visit_inplace(gate);
            }
        }
        walk.order
    }
}

fn nets_of(ports: &[NamedNets]) -> impl Iterator<Item = u32> + '_ {
    ports.iter().flat_map(|port| port.nets.iter().copied())
}

struct Walk<'a> {
    design: &'a Design,
    gate_of: &'a HashMap<u32, usize>,
    stops: HashSet<u32>,
    seen: HashSet<usize>,
    order: Vec<usize>,
}

impl Walk<'_> {
    fn visit_inplace(&mut self, gate: usize) {
        if !self.seen.insert(gate) {
            return;
        }
        let design = self.design;
        let found = &design.gates[gate];
        for &net in &found.ins[..found.op.arity()] {
            let resolved = design.resolve(net);
            if self.stops.contains(&resolved) {
                continue;
            }
            if let Some(&source) = self.gate_of.get(&resolved) {
                self.visit_inplace(source);
            }
        }
        self.order.push(gate);
    }
}

fn loop_fanin(design: &Design, gate_of: &HashMap<u32, usize>) -> Vec<bool> {
    let count = design.gates.len();
    let mut fanin = vec![Vec::new(); count];
    let mut fanout_left = vec![0usize; count];
    for (index, gate) in design.gates.iter().enumerate() {
        for &net in &gate.ins[..gate.op.arity()] {
            if let Some(&source) = gate_of.get(&design.resolve(net)) {
                fanin[index].push(source);
                fanout_left[source] += 1;
            }
        }
    }
    let mut timed = vec![true; count];
    let mut free: Vec<usize> = (0..count).filter(|&index| fanout_left[index] == 0).collect();
    while let Some(index) = free.pop() {
        timed[index] = false;
        for &source in &fanin[index] {
            fanout_left[source] -= 1;
            if fanout_left[source] == 0 {
                free.push(source);
            }
        }
    }
    timed
}

pub fn gate_shape(op: Op) -> (&'static str, &'static str, &'static [&'static str]) {
    match op {
        Op::Not => ("gate", "not_", &["a"]),
        Op::Buf => ("gate", "buf", &["a"]),
        Op::Nand => ("gate", "nand", &["a", "b"]),
        Op::And => ("gate", "and_", &["a", "b"]),
        Op::Or => ("gate", "or_", &["a", "b"]),
        Op::Xor => ("gate", "xor", &["a", "b"]),
        Op::Nor => ("gate", "nor", &["a", "b"]),
        Op::Xnor => ("gate", "xnor", &["a", "b"]),
        Op::Mux => ("mux", "mux", &["sel", "then", "else"]),
    }
}

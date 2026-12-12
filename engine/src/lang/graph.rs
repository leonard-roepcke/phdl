use std::collections::{HashMap, HashSet};

use super::timing::{TimedGate, Timing, gate_shape};
use super::{LIBRARY_BEGIN, LIBRARY_END};
use crate::ast::Program;
use crate::compile::find_top;
use crate::design::{Design, Driver, GraphItem, Instance, NO_NET, NamedNets, OpNode};
use crate::elab::elaborate;
use crate::error::Res;
use crate::parser::parse;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Bit {
    Zero,
    One,
    From { source: usize, bit: usize },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Owner {
    Input(usize),
    Part { part: usize, port: usize },
}

#[derive(Clone, Debug, PartialEq)]
pub struct Source {
    pub owner: Owner,
    pub width: usize,
    pub name: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PortSpec {
    pub name: String,
    pub width: usize,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Connection {
    pub port: String,
    pub bits: Vec<Bit>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct OpPart {
    pub kind: String,
    pub op: String,
    pub label: String,
    pub init: i128,
    pub rom: Vec<i128>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum PartKind {
    Op(OpPart),
    Chip { chip: String, label: String },
}

#[derive(Clone, Debug, PartialEq)]
pub struct Part {
    pub kind: PartKind,
    pub inputs: Vec<Connection>,
    pub outputs: Vec<(PortSpec, usize)>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ChipGraph {
    pub name: String,
    pub base: String,
    pub params: Vec<(String, i128)>,
    pub line: u32,
    pub library: bool,
    pub clocked: bool,
    pub inputs: Vec<PortSpec>,
    pub outputs: Vec<Connection>,
    pub output_ports: Vec<PortSpec>,
    pub sources: Vec<Source>,
    pub parts: Vec<Part>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DesignGraph {
    pub top: String,
    pub chips: Vec<ChipGraph>,
}

impl ChipGraph {
    pub fn source_names(&self, reserved: impl Fn(&str) -> bool) -> Vec<String> {
        let mut taken: HashSet<String> = self
            .inputs
            .iter()
            .chain(&self.output_ports)
            .map(|port| port.name.to_lowercase())
            .collect();
        let mut counter = 0;
        let mut names = Vec::with_capacity(self.sources.len());
        for source in &self.sources {
            if let Owner::Input(index) = source.owner {
                names.push(self.inputs[index].name.clone());
                continue;
            }
            let base = source
                .name
                .clone()
                .filter(|name| !name.starts_with('_'))
                .unwrap_or_default();
            let name = if base.is_empty() {
                fresh(&mut taken, &mut counter, "t", &reserved)
            } else {
                suffixed(&mut taken, &base, &reserved)
            };
            names.push(name);
        }
        names
    }
}

fn fresh(taken: &mut HashSet<String>, counter: &mut usize, prefix: &str, reserved: &impl Fn(&str) -> bool) -> String {
    loop {
        *counter += 1;
        let name = format!("{prefix}{counter}");
        if !reserved(&name) && taken.insert(name.to_lowercase()) {
            return name;
        }
    }
}

fn suffixed(taken: &mut HashSet<String>, base: &str, reserved: &impl Fn(&str) -> bool) -> String {
    if !reserved(base) && taken.insert(base.to_lowercase()) {
        return base.to_string();
    }
    for i in 1.. {
        let name = format!("{base}_{i}");
        if !reserved(&name) && taken.insert(name.to_lowercase()) {
            return name;
        }
    }
    unreachable!()
}

pub fn design_graph(src: &str) -> Res<DesignGraph> {
    let program = parse(src)?;
    let top = find_top(src, &program)?;
    let library = library_lines(src);
    let mut designs = vec![elaborate(&program, &top)?.design];
    let covered: HashSet<String> = designs[0].instances.iter().map(|inst| inst.chip.clone()).collect();
    for chip in &program.chips {
        let all_defaults = chip.params.iter().all(|param| param.default.is_some());
        if !covered.contains(&chip.name) && all_defaults {
            designs.push(elaborate(&program, &chip.name)?.design);
        }
    }
    let specs = collect_specs(&designs);
    let keys: Vec<SpecKey> = specs
        .iter()
        .map(|spec| {
            let instance = &designs[spec.design].instances[spec.instance];
            (instance.chip.clone(), instance.params.clone())
        })
        .collect();
    let names = spec_names(&keys);
    let timings: Vec<Option<Timing>> = designs.iter().map(Timing::build).collect();
    let timed = timed_specs(&designs, &timings);
    let mut chips: Vec<ChipGraph> = specs
        .iter()
        .zip(&keys)
        .map(|(spec, key)| {
            let design = &designs[spec.design];
            let instance = &design.instances[spec.instance];
            let line = chip_line(&program, &instance.chip);
            let timing = timings[spec.design].as_ref().filter(|_| timed.contains(key));
            let mut graph = build_chip(design, instance, &names, timing);
            graph.name = names[&(instance.chip.clone(), instance.params.clone())].clone();
            graph.line = line;
            graph.library = library.iter().any(|(from, to)| (*from..=*to).contains(&line));
            graph
        })
        .collect();
    mark_clocked(&mut chips);
    order_chips(&mut chips, &top);
    Ok(DesignGraph { top, chips })
}

fn timed_specs(designs: &[Design], timings: &[Option<Timing>]) -> HashSet<SpecKey> {
    let mut timed = HashSet::new();
    for (design, timing) in designs.iter().zip(timings) {
        let Some(timing) = timing else { continue };
        for instance in &design.instances {
            let touched = instance.items.iter().any(|item| match item {
                GraphItem::Op(node) => timing.touches(design, node),
                GraphItem::Child(_) => false,
            });
            if touched {
                timed.insert((instance.chip.clone(), instance.params.clone()));
            }
        }
    }
    timed
}

fn library_lines(src: &str) -> Vec<(u32, u32)> {
    let mut ranges = Vec::new();
    let mut start = None;
    for (index, line) in src.lines().enumerate() {
        let number = index as u32 + 1;
        if line.trim() == LIBRARY_BEGIN {
            start = Some(number);
        } else if line.trim() == LIBRARY_END
            && let Some(from) = start.take()
        {
            ranges.push((from, number));
        }
    }
    if let Some(from) = start {
        ranges.push((from, u32::MAX));
    }
    ranges
}

fn chip_line(program: &Program, name: &str) -> u32 {
    program
        .chips
        .iter()
        .find(|chip| chip.name == name)
        .map_or(1, |chip| chip.span.line)
}

struct Spec {
    design: usize,
    instance: usize,
}

fn collect_specs(designs: &[Design]) -> Vec<Spec> {
    let mut seen = HashSet::new();
    let mut specs = Vec::new();
    for (design_index, design) in designs.iter().enumerate() {
        for (index, instance) in design.instances.iter().enumerate() {
            if seen.insert((instance.chip.clone(), instance.params.clone())) {
                specs.push(Spec {
                    design: design_index,
                    instance: index,
                });
            }
        }
    }
    specs
}

type SpecKey = (String, Vec<(String, i128)>);

fn spec_names(keys: &[SpecKey]) -> HashMap<SpecKey, String> {
    let mut counts: HashMap<&str, usize> = HashMap::new();
    for (chip, _) in keys {
        *counts.entry(chip.as_str()).or_insert(0) += 1;
    }
    keys.iter()
        .map(|key| {
            let (chip, params) = key;
            let name = if counts[chip.as_str()] > 1 {
                let values: Vec<String> = params
                    .iter()
                    .map(|(_, value)| value.to_string().replace('-', "m"))
                    .collect();
                format!("{chip}_{}", values.join("_"))
            } else {
                chip.clone()
            };
            (key.clone(), name)
        })
        .collect()
}

enum Pending {
    Nets(NamedNets),
    Ready(Connection),
}

type PendingPart = (PartKind, Vec<Pending>, Vec<(PortSpec, usize)>);

fn build_chip(
    design: &Design,
    instance: &Instance,
    names: &HashMap<SpecKey, String>,
    timing: Option<&Timing>,
) -> ChipGraph {
    let mut builder = ChipBuilder {
        design,
        instance,
        origins: HashMap::new(),
        sources: Vec::new(),
    };
    for (index, port) in instance.inputs.iter().enumerate() {
        builder.add_source(Owner::Input(index), &port.nets, Some(port.name.clone()));
    }
    let mut parts: Vec<PendingPart> = Vec::new();
    for item in &instance.items {
        let gates = match (item, timing) {
            (GraphItem::Op(node), Some(timing)) => timing.expand(design, node),
            _ => Vec::new(),
        };
        if let (GraphItem::Op(node), false) = (item, gates.is_empty()) {
            builder.add_timed_inplace(node, &gates, &mut parts);
            continue;
        }
        let Some((kind, inputs, outputs)) = builder.part_shape(item, names) else {
            continue;
        };
        let part = parts.len();
        let mut part_outputs = Vec::new();
        for (port_index, port) in outputs.iter().enumerate() {
            let name = builder.local_name(port, &kind);
            let source = builder.add_source(Owner::Part { part, port: port_index }, &port.nets, name);
            part_outputs.push((spec_of(port), source));
        }
        let pending = inputs.iter().cloned().map(Pending::Nets).collect();
        parts.push((kind, pending, part_outputs));
    }
    let parts = parts
        .into_iter()
        .map(|(kind, inputs, outputs)| Part {
            kind,
            inputs: inputs.into_iter().map(|input| builder.resolve_pending(input)).collect(),
            outputs,
        })
        .collect();
    ChipGraph {
        name: instance.chip.clone(),
        base: instance.chip.clone(),
        params: instance.params.clone(),
        line: 1,
        library: false,
        clocked: false,
        inputs: port_specs(&instance.inputs),
        outputs: instance.outputs.iter().map(|port| builder.connection(port)).collect(),
        output_ports: port_specs(&instance.outputs),
        sources: builder.sources,
        parts,
    }
}

fn spec_of(port: &NamedNets) -> PortSpec {
    PortSpec {
        name: port.name.clone(),
        width: port.nets.len(),
    }
}

fn op_kind(kind: &str, op: &str, init: i128) -> PartKind {
    PartKind::Op(OpPart {
        kind: kind.to_string(),
        op: op.to_string(),
        label: if init == 0 {
            op.to_string()
        } else {
            format!("{op} init={init}")
        },
        init,
        rom: Vec::new(),
    })
}

fn port_specs(ports: &[NamedNets]) -> Vec<PortSpec> {
    ports
        .iter()
        .map(|port| PortSpec {
            name: port.name.clone(),
            width: port.nets.len(),
        })
        .collect()
}

struct ChipBuilder<'a> {
    design: &'a Design,
    instance: &'a Instance,
    origins: HashMap<u32, (usize, usize)>,
    sources: Vec<Source>,
}

type Shape<'a> = (PartKind, &'a [NamedNets], &'a [NamedNets]);

impl<'a> ChipBuilder<'a> {
    fn add_source(&mut self, owner: Owner, nets: &[u32], name: Option<String>) -> usize {
        let index = self.sources.len();
        self.sources.push(Source {
            owner,
            width: nets.len(),
            name,
        });
        for (bit, &net) in nets.iter().enumerate() {
            self.origins.entry(net).or_insert((index, bit));
        }
        index
    }

    fn part_shape(&self, item: &'a GraphItem, names: &HashMap<SpecKey, String>) -> Option<Shape<'a>> {
        match item {
            GraphItem::Op(node) if matches!(node.kind, "const" | "shl" | "shr") => None,
            GraphItem::Op(node) => Some((PartKind::Op(self.op_part(node)), &node.inputs, &node.outputs)),
            GraphItem::Child(child) => {
                let child = &self.design.instances[*child];
                let key = (child.chip.clone(), child.params.clone());
                let chip = names.get(&key).cloned().unwrap_or_else(|| child.chip.clone());
                let kind = PartKind::Chip {
                    chip,
                    label: child.label.clone(),
                };
                Some((kind, &child.inputs, &child.outputs))
            }
        }
    }

    fn op_part(&self, node: &OpNode) -> OpPart {
        let init = node
            .label
            .strip_prefix("reg init=")
            .and_then(|value| value.parse().ok())
            .unwrap_or(0);
        let rom = if node.kind == "rom" {
            self.rom_data(&node.outputs[0].nets)
        } else {
            Vec::new()
        };
        OpPart {
            kind: node.kind.to_string(),
            op: node.op.clone(),
            label: node.label.clone(),
            init,
            rom,
        }
    }

    fn rom_data(&self, dout: &[u32]) -> Vec<i128> {
        let Some(memory) = self.design.memories.iter().find(|memory| memory.dout == dout) else {
            return Vec::new();
        };
        let width = dout.len().max(1);
        memory
            .init
            .chunks(width)
            .map(|bits| {
                bits.iter()
                    .enumerate()
                    .fold(0i128, |value, (i, &bit)| value | (i128::from(bit) << i))
            })
            .collect()
    }

    fn local_name(&self, port: &NamedNets, kind: &PartKind) -> Option<String> {
        let resolved: Vec<u32> = port.nets.iter().map(|&net| self.design.resolve(net)).collect();
        let local = self.instance.locals.iter().find(|local| {
            local.nets.len() == resolved.len()
                && local
                    .nets
                    .iter()
                    .zip(&resolved)
                    .all(|(&net, &target)| self.design.resolve(net) == target)
        });
        if let Some(local) = local {
            return Some(local.name.clone());
        }
        match kind {
            PartKind::Chip { label, .. } if !is_auto_label(label) => Some(label.clone()),
            _ => None,
        }
    }

    fn add_timed_inplace(&mut self, node: &OpNode, gates: &[TimedGate], parts: &mut Vec<PendingPart>) {
        let named: HashMap<u32, String> = node
            .outputs
            .iter()
            .filter(|port| port.nets.len() == 1)
            .filter_map(|port| Some((port.nets[0], self.local_name(port, &op_kind("gate", "gate", 0))?)))
            .collect();
        for gate in gates {
            let (kind, op, ports) = gate_shape(gate.op);
            let combined = self.sources.len();
            self.sources.push(Source {
                owner: Owner::Part {
                    part: parts.len(),
                    port: 0,
                },
                width: 1,
                name: None,
            });
            let inputs = ports
                .iter()
                .zip(&gate.ins)
                .map(|(port, &net)| {
                    Pending::Nets(NamedNets {
                        name: port.to_string(),
                        nets: vec![net],
                    })
                })
                .collect();
            let out = PortSpec {
                name: "out".to_string(),
                width: 1,
            };
            parts.push((op_kind(kind, op, 0), inputs, vec![(out, combined)]));
            let owner = Owner::Part {
                part: parts.len(),
                port: 0,
            };
            let stored = self.add_source(owner, &[gate.out], named.get(&gate.out).cloned());
            let data = Connection {
                port: "d".to_string(),
                bits: vec![Bit::From {
                    source: combined,
                    bit: 0,
                }],
            };
            let q = PortSpec {
                name: "q".to_string(),
                width: 1,
            };
            parts.push((
                op_kind("reg", "reg", i128::from(gate.init)),
                vec![Pending::Ready(data)],
                vec![(q, stored)],
            ));
        }
    }

    fn resolve_pending(&self, input: Pending) -> Connection {
        match input {
            Pending::Nets(port) => self.connection(&port),
            Pending::Ready(connection) => connection,
        }
    }

    fn origin_of(&self, net: u32) -> Option<(usize, usize)> {
        let mut current = net;
        for _ in 0..1_000_000 {
            if let Some(origin) = self.origins.get(&current) {
                return Some(*origin);
            }
            current = self.design.alias[current as usize];
            if current == NO_NET {
                return None;
            }
        }
        None
    }

    fn bit_of(&self, net: u32) -> Bit {
        if let Some((source, bit)) = self.origin_of(net) {
            return Bit::From { source, bit };
        }
        match self.design.drivers[self.design.resolve(net) as usize] {
            Driver::Const(1) => Bit::One,
            _ => Bit::Zero,
        }
    }

    fn connection(&self, port: &NamedNets) -> Connection {
        Connection {
            port: port.name.clone(),
            bits: port.nets.iter().map(|&net| self.bit_of(net)).collect(),
        }
    }
}

fn is_auto_label(label: &str) -> bool {
    label
        .rsplit_once('_')
        .is_some_and(|(_, count)| !count.is_empty() && count.chars().all(|c| c.is_ascii_digit()))
}

fn mark_clocked(chips: &mut [ChipGraph]) {
    let mut clocked: HashSet<String> = chips
        .iter()
        .filter(|chip| {
            chip.parts
                .iter()
                .any(|part| matches!(&part.kind, PartKind::Op(op) if op.kind == "reg" || op.kind == "ram"))
        })
        .map(|chip| chip.name.clone())
        .collect();
    loop {
        let before = clocked.len();
        for chip in chips.iter() {
            let uses = chip
                .parts
                .iter()
                .any(|part| matches!(&part.kind, PartKind::Chip { chip, .. } if clocked.contains(chip)));
            if uses {
                clocked.insert(chip.name.clone());
            }
        }
        if clocked.len() == before {
            break;
        }
    }
    for chip in chips.iter_mut() {
        chip.clocked = clocked.contains(&chip.name);
    }
}

fn order_chips(chips: &mut [ChipGraph], top: &str) {
    chips.sort_by_key(|chip| (!chip.library, chip.base == top, chip.line));
}

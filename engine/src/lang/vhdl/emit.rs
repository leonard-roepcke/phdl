use std::collections::{HashMap, HashSet};

use super::emit_bits::{Arch, int_bits, literal, signal_type};
use super::emit_ops::emit_part_inplace;
use super::names::{ident, is_reserved};
use crate::error::Res;
use crate::lang::graph::{Bit, ChipGraph, DesignGraph, Owner, PartKind};

const HEADER: &str = "library ieee;\nuse ieee.std_logic_1164.all;\nuse ieee.numeric_std.all;";

pub type Clocks = HashMap<String, String>;

pub fn from_graph(graph: &DesignGraph) -> Res<String> {
    let clocks: Clocks = graph
        .chips
        .iter()
        .filter(|chip| chip.clocked)
        .map(|chip| (chip.name.clone(), clock_name(chip)))
        .collect();
    let mut blocks = vec![HEADER.to_string()];
    for chip in &graph.chips {
        blocks.push(entity(chip, clocks.get(&chip.name)));
        blocks.push(architecture(chip, &clocks)?);
    }
    Ok(blocks.join("\n\n") + "\n")
}

fn clock_name(chip: &ChipGraph) -> String {
    let taken: HashSet<String> = chip
        .inputs
        .iter()
        .chain(&chip.output_ports)
        .map(|port| port.name.to_lowercase())
        .collect();
    ["clk".to_string(), "sys_clk".to_string()]
        .into_iter()
        .chain((1..).map(|i| format!("sys_clk_{i}")))
        .find(|name| !taken.contains(name))
        .unwrap_or_default()
}

fn entity(chip: &ChipGraph, clock: Option<&String>) -> String {
    let name = ident(&chip.name);
    let inputs = chip.inputs.iter().map(|port| (port, "in"));
    let outputs = chip.output_ports.iter().map(|port| (port, "out"));
    let mut ports: Vec<String> = inputs
        .map(|(port, dir)| format!("{} : {dir} {}", ident(&port.name), signal_type(port.width)))
        .collect();
    if let Some(clock) = clock {
        ports.push(format!("{clock} : in std_logic"));
    }
    ports.extend(outputs.map(|(port, dir)| format!("{} : {dir} {}", ident(&port.name), signal_type(port.width))));
    if ports.is_empty() {
        return format!("entity {name} is\nend entity;");
    }
    format!(
        "entity {name} is\n  port (\n    {}\n  );\nend entity;",
        ports.join(";\n    ")
    )
}

fn used_sources(chip: &ChipGraph) -> HashSet<usize> {
    chip.parts
        .iter()
        .flat_map(|part| &part.inputs)
        .chain(&chip.outputs)
        .flat_map(|connection| &connection.bits)
        .filter_map(|bit| match bit {
            Bit::From { source, .. } => Some(*source),
            _ => None,
        })
        .collect()
}

fn new_arch(chip: &ChipGraph, clock: Option<&String>) -> Arch {
    let names = chip.source_names(|name| is_reserved(name) || clock.is_some_and(|clk| clk.eq_ignore_ascii_case(name)));
    let taken = names
        .iter()
        .map(|name| name.to_lowercase())
        .chain(chip.output_ports.iter().map(|port| port.name.to_lowercase()))
        .chain(clock.map(|clk| clk.to_lowercase()))
        .collect();
    Arch {
        names,
        widths: chip.sources.iter().map(|source| source.width).collect(),
        taken,
        decls: Vec::new(),
        temps: Vec::new(),
        body: Vec::new(),
    }
}

fn architecture(chip: &ChipGraph, clocks: &Clocks) -> Res<String> {
    let clock = clocks.get(&chip.name);
    let mut arch = new_arch(chip, clock);
    let used = used_sources(chip);
    let aliases = port_aliases(chip);
    for (&source, &port) in &aliases {
        arch.names[source] = chip.output_ports[port].name.clone();
    }
    let mut unused = HashSet::new();
    for (index, source) in chip.sources.iter().enumerate() {
        let Owner::Part { part, .. } = source.owner else {
            continue;
        };
        if aliases.contains_key(&index) {
            continue;
        }
        let is_chip = matches!(chip.parts[part].kind, PartKind::Chip { .. });
        if is_chip && !used.contains(&index) {
            unused.insert(index);
            continue;
        }
        arch.decls.push(signal_decl(&arch, chip, index));
    }
    for part in &chip.parts {
        emit_part_inplace(&mut arch, part, clock.map(String::as_str), clocks, &unused, chip.line)?;
    }
    for (index, (port, connection)) in chip.output_ports.iter().zip(&chip.outputs).enumerate() {
        if aliases.values().any(|&port| port == index) {
            continue;
        }
        let value = arch.value(&connection.bits);
        arch.body.push(format!("{} <= {value};", ident(&port.name)));
    }
    Ok(arch_text(chip, &arch))
}

fn port_aliases(chip: &ChipGraph) -> HashMap<usize, usize> {
    let mut aliases = HashMap::new();
    for (port, connection) in chip.outputs.iter().enumerate() {
        let Some(Bit::From { source, .. }) = connection.bits.first() else {
            continue;
        };
        let whole = connection.bits.len() == chip.sources[*source].width
            && connection.bits.iter().enumerate().all(|(i, bit)| {
                *bit == Bit::From {
                    source: *source,
                    bit: i,
                }
            });
        let Owner::Part { part, .. } = chip.sources[*source].owner else {
            continue;
        };
        let has_init = matches!(&chip.parts[part].kind, PartKind::Op(op) if op.kind == "reg" && op.init != 0);
        if whole && !has_init && !aliases.contains_key(source) {
            aliases.insert(*source, port);
        }
    }
    aliases
}

fn signal_decl(arch: &Arch, chip: &ChipGraph, index: usize) -> String {
    let source = &chip.sources[index];
    let kind = signal_type(source.width);
    let init = match source.owner {
        Owner::Part { part, .. } => match &chip.parts[part].kind {
            PartKind::Op(op) if op.kind == "reg" => op.init,
            _ => 0,
        },
        Owner::Input(_) => 0,
    };
    let name = arch.name(index);
    if init == 0 {
        return format!("signal {name} : {kind};");
    }
    format!("signal {name} : {kind} := {};", literal(&int_bits(init, source.width)))
}

fn arch_text(chip: &ChipGraph, arch: &Arch) -> String {
    let indent = |line: &String| {
        line.split('\n')
            .map(|part| format!("  {part}"))
            .collect::<Vec<_>>()
            .join("\n")
    };
    let decls: Vec<String> = arch.decls.iter().chain(&arch.temps).map(indent).collect();
    let body: Vec<String> = arch.body.iter().map(indent).collect();
    let mut text = format!("architecture rtl of {} is\n", ident(&chip.name));
    for line in decls {
        text.push_str(&line);
        text.push('\n');
    }
    text.push_str("begin\n");
    for line in body {
        text.push_str(&line);
        text.push('\n');
    }
    text.push_str("end architecture;");
    text
}

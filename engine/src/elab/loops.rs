use std::collections::HashSet;

use crate::ast::Program;
use crate::design::{Design, Instance, NamedNets};
use crate::error::{Res, Span, fail};
use crate::schedule::{find_loop, flatten};

pub fn check_loops(design: &Design, program: &Program) -> Res<()> {
    let netlist = flatten(design);
    let to_sim = |nets: &[u32]| -> Vec<u32> { nets.iter().map(|&net| netlist.raw_to_sim[net as usize]).collect() };
    let addrs: Vec<Vec<u32>> = design.memories.iter().map(|memory| to_sim(&memory.addr)).collect();
    let outs: Vec<Vec<u32>> = design.memories.iter().map(|memory| to_sim(&memory.dout)).collect();
    let Some(looped) = find_loop(&netlist.gates, &addrs, &outs, netlist.net_count) else {
        return Ok(());
    };
    let looped: HashSet<u32> = looped.into_iter().collect();
    let in_loop = |port: &NamedNets| to_sim(&port.nets).iter().any(|net| looped.contains(net));
    let owner = design
        .instances
        .iter()
        .rev()
        .find(|instance| instance.locals.iter().chain(&instance.outputs).any(in_loop));
    let names = owner.map(|instance| loop_names(instance, &in_loop)).unwrap_or_default();
    let chip = owner.map_or(design.top.as_str(), |instance| instance.chip.as_str());
    let span = program
        .chips
        .iter()
        .find(|def| def.name == chip)
        .map_or(Span::new(1, 1, 2), |def| def.span);
    let through = if names.is_empty() {
        String::new()
    } else {
        format!(" through {}", names.join(", "))
    };
    fail(
        span,
        format!(
            "chip '{chip}' has a loop of gates{through}; feedback must go through reg(), like a DFF in Nand2Tetris HDL"
        ),
    )
}

fn loop_names(instance: &Instance, in_loop: &impl Fn(&NamedNets) -> bool) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for port in instance.locals.iter().chain(&instance.outputs) {
        if in_loop(port) && !port.name.starts_with('_') && !names.contains(&port.name) {
            names.push(port.name.clone());
        }
    }
    names
}

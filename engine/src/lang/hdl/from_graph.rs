use std::collections::{HashMap, HashSet};

use super::builtins::{BUILTINS, OTHER_N2T_CHIPS, hdl_ident, is_n2t_chip};
use super::lower::{Ctx, Helpers, bits_of, lower_part};
use super::netlist::{Netlist, Sig};
use super::render::render;
use crate::error::Res;
use crate::lang::graph::{ChipGraph, DesignGraph, Owner, PartKind};

pub fn from_graph(graph: &DesignGraph) -> Res<String> {
    let names = chip_names(graph);
    let mut taken: HashSet<String> = names.values().cloned().collect();
    taken.extend(BUILTINS.iter().map(|builtin| builtin.name.to_string()));
    taken.extend(OTHER_N2T_CHIPS.iter().map(|name| name.to_string()));
    let mut helpers = Helpers::new(taken);
    let mut netlists = graph
        .chips
        .iter()
        .filter(|chip| !is_library_builtin(chip))
        .map(|chip| lower_chip(chip, &names, &mut helpers))
        .collect::<Res<Vec<Netlist>>>()?;
    let known = known_helpers(&helpers.chips, &netlists);
    let chips = helpers
        .chips
        .iter()
        .filter(|chip| !known.contains_key(&chip.name))
        .cloned();
    netlists = chips
        .chain(netlists)
        .map(|net| with_renamed_parts(net, &known))
        .collect();
    let texts: Vec<String> = netlists.iter().map(render).collect();
    Ok(texts.join("\n"))
}

fn body_text(net: &Netlist) -> String {
    let text = render(net);
    text.split_once('\n')
        .map_or(String::new(), |(_, body)| body.to_string())
}

fn known_helpers(helpers: &[Netlist], chips: &[Netlist]) -> HashMap<String, String> {
    let bodies: HashMap<String, &str> = chips.iter().map(|chip| (body_text(chip), chip.name.as_str())).collect();
    helpers
        .iter()
        .filter_map(|helper| {
            let same = bodies.get(&body_text(helper))?;
            Some((helper.name.clone(), same.to_string()))
        })
        .collect()
}

fn with_renamed_parts(mut net: Netlist, names: &HashMap<String, String>) -> Netlist {
    for part in &mut net.parts {
        if let Some(name) = names.get(&part.chip) {
            part.chip = name.clone();
        }
    }
    net
}

fn is_library_builtin(chip: &ChipGraph) -> bool {
    chip.library && is_n2t_chip(&chip.name)
}

fn chip_names(graph: &DesignGraph) -> HashMap<String, String> {
    let mut taken: HashSet<String> = graph.chips.iter().map(|chip| chip.name.clone()).collect();
    graph
        .chips
        .iter()
        .map(|chip| {
            let name = if is_library_builtin(chip) || !is_n2t_chip(&chip.name) {
                chip.name.clone()
            } else {
                let base = format!("My{}", chip.name);
                let name = (1..)
                    .map(|i| if i == 1 { base.clone() } else { format!("{base}{i}") })
                    .find(|name| !taken.contains(name))
                    .unwrap_or(base);
                taken.insert(name.clone());
                name
            };
            (chip.name.clone(), name)
        })
        .collect()
}

fn sanitize(name: &str) -> String {
    name.chars()
        .map(|current| {
            if current.is_ascii_alphanumeric() || current == '_' {
                current
            } else {
                '_'
            }
        })
        .collect()
}

fn source_hints(chip: &ChipGraph) -> Vec<Option<String>> {
    chip.sources
        .iter()
        .map(|source| {
            let name = source.name.as_ref().filter(|name| !name.starts_with('_'))?;
            let Owner::Part { part, port } = source.owner else {
                return None;
            };
            let found = &chip.parts[part];
            let renamed = match &found.kind {
                PartKind::Chip { label, .. } if label == name && found.outputs.len() > 1 => {
                    format!("{name}_{}", found.outputs[port].0.name)
                }
                _ => name.clone(),
            };
            Some(sanitize(&renamed))
        })
        .collect()
}

fn resolve(sig: Sig, map: &[Vec<Sig>]) -> Sig {
    let mut current = sig;
    for _ in 0..64 {
        let Sig::Phdl { source, bit } = current else {
            return current;
        };
        current = map[source].get(bit).copied().unwrap_or(Sig::Zero);
    }
    Sig::Zero
}

fn lower_chip(chip: &ChipGraph, names: &HashMap<String, String>, helpers: &mut Helpers) -> Res<Netlist> {
    let inputs = chip
        .inputs
        .iter()
        .map(|port| (hdl_ident(&port.name), port.width))
        .collect();
    let mut ctx = Ctx::new(Netlist::new(&names[&chip.name], inputs), helpers);
    let mut map: Vec<Vec<Sig>> = chip
        .sources
        .iter()
        .map(|source| match source.owner {
            Owner::Input(index) => ctx.net.input_bits(index),
            Owner::Part { .. } => Vec::new(),
        })
        .collect();
    for part in &chip.parts {
        let outputs = lower_part(&mut ctx, part, names)?;
        for ((_, source), bits) in part.outputs.iter().zip(outputs) {
            map[*source] = bits;
        }
    }
    let named = with_hints(ctx.net, chip, &map);
    Ok(resolved(named, chip, &map))
}

fn with_hints(mut net: Netlist, chip: &ChipGraph, map: &[Vec<Sig>]) -> Netlist {
    for (source, hint) in source_hints(chip).into_iter().enumerate() {
        let Some(name) = hint else { continue };
        for sig in &map[source] {
            if let Sig::Net { signal, .. } = sig
                && net.signals[*signal].hint.is_none()
            {
                net.signals[*signal].hint = Some(name.clone());
            }
        }
    }
    net
}

fn resolved(mut net: Netlist, chip: &ChipGraph, map: &[Vec<Sig>]) -> Netlist {
    for part in &mut net.parts {
        for input in &mut part.inputs {
            input.bits = input.bits.iter().map(|sig| resolve(*sig, map)).collect();
        }
    }
    net.outputs = chip
        .output_ports
        .iter()
        .zip(&chip.outputs)
        .map(|(port, conn)| {
            let bits = bits_of(&conn.bits).iter().map(|sig| resolve(*sig, map)).collect();
            (hdl_ident(&port.name), bits)
        })
        .collect();
    net
}

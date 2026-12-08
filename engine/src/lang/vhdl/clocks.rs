use std::collections::{HashMap, HashSet};

use super::ast::{Architecture, Choice, Dir, Element, Expr, ExprKind, Instance, Seq, SeqKind, Stmt, StmtKind};
use super::process::clock_split;
use super::scope::Unit;

#[derive(Default)]
struct Usage {
    edges: HashSet<String>,
    other: HashSet<String>,
    maps: Vec<(String, usize, String)>,
}

pub fn implicit_clocks(units: &[Unit], by_key: &HashMap<String, usize>) -> Vec<HashSet<String>> {
    let usages: Vec<Usage> = units.iter().map(|unit| usage(unit.arch, units, by_key)).collect();
    let mut clocks: Vec<HashSet<String>> = units
        .iter()
        .zip(&usages)
        .map(|(unit, usage)| candidates(unit, usage))
        .collect();
    loop {
        let next = refine(&clocks, &usages);
        if next == clocks {
            return clocks;
        }
        clocks = next;
    }
}

fn candidates(unit: &Unit, usage: &Usage) -> HashSet<String> {
    unit.entity
        .ports
        .iter()
        .filter(|port| port.dir == Dir::In && port.ty.range.is_none())
        .map(|port| port.name.key())
        .filter(|key| !usage.other.contains(key))
        .filter(|key| usage.edges.contains(key) || usage.maps.iter().any(|(actual, _, _)| actual == key))
        .collect()
}

fn refine(clocks: &[HashSet<String>], usages: &[Usage]) -> Vec<HashSet<String>> {
    clocks
        .iter()
        .zip(usages)
        .map(|(ports, usage)| {
            ports
                .iter()
                .filter(|port| {
                    usage
                        .maps
                        .iter()
                        .filter(|(actual, _, _)| actual == *port)
                        .all(|(_, unit, formal)| clocks[*unit].contains(formal))
                })
                .cloned()
                .collect()
        })
        .collect()
}

fn usage(arch: &Architecture, units: &[Unit], by_key: &HashMap<String, usize>) -> Usage {
    let mut usage = Usage::default();
    collect_stmts_inplace(&mut usage, &arch.stmts, units, by_key);
    usage
}

fn names_inplace(found: &mut HashSet<String>, expr: &Expr) {
    match &expr.kind {
        ExprKind::Name(ident) => {
            found.insert(ident.key());
        }
        ExprKind::Call(base, args) => {
            names_inplace(found, base);
            args.iter().for_each(|arg| names_inplace(found, arg));
        }
        ExprKind::Slice(base, range) => {
            names_inplace(found, base);
            names_inplace(found, &range.left);
            names_inplace(found, &range.right);
        }
        ExprKind::Attr(base, _) | ExprKind::Unary(_, base) | ExprKind::Paren(base) => names_inplace(found, base),
        ExprKind::Binary(_, left, right) => {
            names_inplace(found, left);
            names_inplace(found, right);
        }
        ExprKind::Aggregate(elements) => elements
            .iter()
            .for_each(|element| element_names_inplace(found, element)),
        ExprKind::Int(_) | ExprKind::Char(_) | ExprKind::Bits(_) => {}
    }
}

fn element_names_inplace(found: &mut HashSet<String>, element: &Element) {
    if let Some(Choice::Value(choice)) = &element.choice {
        names_inplace(found, choice);
    }
    names_inplace(found, &element.value);
}

fn collect_stmts_inplace(usage: &mut Usage, stmts: &[Stmt], units: &[Unit], by_key: &HashMap<String, usize>) {
    for stmt in stmts {
        match &stmt.kind {
            StmtKind::Assign { target, alternatives } => {
                names_inplace(&mut usage.other, target);
                for alternative in alternatives {
                    names_inplace(&mut usage.other, &alternative.value);
                    alternative
                        .cond
                        .iter()
                        .for_each(|cond| names_inplace(&mut usage.other, cond));
                }
            }
            StmtKind::Select { selector, target, arms } => {
                names_inplace(&mut usage.other, selector);
                names_inplace(&mut usage.other, target);
                arms.iter().for_each(|arm| names_inplace(&mut usage.other, &arm.value));
            }
            StmtKind::Instance(instance) => collect_instance_inplace(usage, instance, units, by_key),
            StmtKind::Process { body } => collect_process_inplace(usage, body),
            StmtKind::For { range, body, .. } => {
                names_inplace(&mut usage.other, &range.left);
                names_inplace(&mut usage.other, &range.right);
                collect_stmts_inplace(usage, &body.stmts, units, by_key);
            }
            StmtKind::If { branches, otherwise } => {
                for (cond, body) in branches {
                    names_inplace(&mut usage.other, cond);
                    collect_stmts_inplace(usage, &body.stmts, units, by_key);
                }
                if let Some(body) = otherwise {
                    collect_stmts_inplace(usage, &body.stmts, units, by_key);
                }
            }
        }
    }
}

fn collect_instance_inplace(usage: &mut Usage, instance: &Instance, units: &[Unit], by_key: &HashMap<String, usize>) {
    instance
        .generics
        .iter()
        .filter_map(|assoc| assoc.actual.as_ref())
        .for_each(|actual| names_inplace(&mut usage.other, actual));
    let unit = by_key.get(&instance.unit.key()).copied();
    for (position, assoc) in instance.ports.iter().enumerate() {
        let Some(actual) = &assoc.actual else { continue };
        let formal = unit.and_then(|index| {
            let ports = &units[index].entity.ports;
            match &assoc.formal {
                Some(formal) => ports.iter().find(|port| port.name.key() == formal.key()),
                None => ports.get(position),
            }
            .map(|port| (index, port.name.key()))
        });
        match (&actual.kind, formal) {
            (ExprKind::Name(name), Some((index, formal))) => usage.maps.push((name.key(), index, formal)),
            _ => names_inplace(&mut usage.other, actual),
        }
    }
}

fn collect_process_inplace(usage: &mut Usage, body: &[Seq]) {
    match clock_split(body) {
        Ok(Some((clock, inner))) => {
            usage.edges.insert(clock.key());
            collect_seqs_inplace(&mut usage.other, inner);
        }
        _ => collect_seqs_inplace(&mut usage.other, body),
    }
}

fn collect_seqs_inplace(found: &mut HashSet<String>, seqs: &[Seq]) {
    for seq in seqs {
        match &seq.kind {
            SeqKind::Assign { target, alternatives } => {
                names_inplace(found, target);
                for alternative in alternatives {
                    names_inplace(found, &alternative.value);
                    alternative.cond.iter().for_each(|cond| names_inplace(found, cond));
                }
            }
            SeqKind::If { branches, otherwise } => {
                for (cond, body) in branches {
                    names_inplace(found, cond);
                    collect_seqs_inplace(found, body);
                }
                collect_seqs_inplace(found, otherwise);
            }
            SeqKind::Case { selector, arms } => {
                names_inplace(found, selector);
                arms.iter().for_each(|arm| collect_seqs_inplace(found, &arm.body));
            }
            SeqKind::Null => {}
        }
    }
}

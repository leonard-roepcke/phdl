use std::collections::{HashMap, HashSet};

use super::builtins::hdl_ident;
use super::netlist::{Netlist, Sig, pin};
use crate::error::{Res, Span, fail};
use crate::lang::graph::{Bit, OpPart, Part, PartKind};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Gate {
    And,
    Or,
    Xor,
}

pub struct Helpers {
    pub chips: Vec<Netlist>,
    pub taken: HashSet<String>,
    pub xor16: Option<String>,
}

impl Helpers {
    pub fn new(taken: HashSet<String>) -> Helpers {
        Helpers {
            chips: Vec::new(),
            taken,
            xor16: None,
        }
    }

    pub fn unique(&mut self, base: &str) -> String {
        let mut name = base.to_string();
        let mut counter = 1;
        while self.taken.contains(&name) {
            counter += 1;
            name = format!("{base}_{counter}");
        }
        self.taken.insert(name.clone());
        name
    }
}

pub struct Ctx<'a> {
    pub net: Netlist,
    pub helpers: &'a mut Helpers,
    inverted: HashMap<Sig, Sig>,
}

fn gate_names(gate: Gate) -> (&'static str, &'static str) {
    match gate {
        Gate::And => ("And", "And16"),
        Gate::Or => ("Or", "Or16"),
        Gate::Xor => ("Xor", ""),
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Fold {
    Done(Sig),
    Invert(Sig),
    Compute(Sig, Sig),
}

fn fold_binary(gate: Gate, left: Sig, right: Sig) -> Fold {
    let (constant, other) = match (left, right) {
        (Sig::Zero | Sig::One, _) => (left, right),
        (_, Sig::Zero | Sig::One) => (right, left),
        _ if left == right && gate != Gate::Xor => return Fold::Done(left),
        _ => return Fold::Compute(left, right),
    };
    match (gate, constant) {
        (Gate::And, Sig::Zero) | (Gate::Or, Sig::One) => Fold::Done(constant),
        (Gate::Xor, Sig::One) => Fold::Invert(other),
        _ => Fold::Done(other),
    }
}

fn fold_mux(sel: Sig, yes: Sig, no: Sig) -> Fold {
    match (yes, no) {
        _ if yes == no => Fold::Done(yes),
        (Sig::One, Sig::Zero) => Fold::Done(sel),
        (Sig::Zero, Sig::One) => Fold::Invert(sel),
        _ => Fold::Compute(yes, no),
    }
}

fn not_constant(sig: Sig) -> Option<Sig> {
    match sig {
        Sig::Zero => Some(Sig::One),
        Sig::One => Some(Sig::Zero),
        _ => None,
    }
}

impl<'a> Ctx<'a> {
    pub fn new(net: Netlist, helpers: &'a mut Helpers) -> Ctx<'a> {
        Ctx {
            net,
            helpers,
            inverted: HashMap::new(),
        }
    }

    fn invert_each(&mut self, sigs: &[Sig]) -> Vec<Sig> {
        let mut missing: Vec<Sig> = Vec::new();
        for sig in sigs {
            if !self.inverted.contains_key(sig) && !missing.contains(sig) {
                missing.push(*sig);
            }
        }
        let computed = self.not_bits(&missing);
        self.inverted.extend(missing.into_iter().zip(computed));
        sigs.iter().map(|sig| self.inverted[sig]).collect()
    }

    fn apply(&mut self, plan: &[Fold], compute: impl FnOnce(&mut Self, &[Sig], &[Sig]) -> Vec<Sig>) -> Vec<Sig> {
        let wanted: Vec<Sig> = plan
            .iter()
            .filter_map(|fold| match fold {
                Fold::Invert(sig) => Some(*sig),
                _ => None,
            })
            .collect();
        let inverted: HashMap<Sig, Sig> = wanted.iter().copied().zip(self.invert_each(&wanted)).collect();
        let (lefts, rights): (Vec<Sig>, Vec<Sig>) = plan
            .iter()
            .filter_map(|fold| match fold {
                Fold::Compute(left, right) => Some((*left, *right)),
                _ => None,
            })
            .unzip();
        let mut computed = if lefts.is_empty() {
            Vec::new()
        } else {
            compute(self, &lefts, &rights)
        }
        .into_iter();
        plan.iter()
            .map(|fold| match fold {
                Fold::Done(sig) => *sig,
                Fold::Invert(sig) => inverted[sig],
                Fold::Compute(..) => computed.next().unwrap_or(Sig::Zero),
            })
            .collect()
    }

    pub fn not_bits(&mut self, bits: &[Sig]) -> Vec<Sig> {
        let signals: Vec<Sig> = bits
            .iter()
            .copied()
            .filter(|sig| not_constant(*sig).is_none())
            .collect();
        let mut inverted = self.not_parts(&signals).into_iter();
        bits.iter()
            .map(|sig| not_constant(*sig).unwrap_or_else(|| inverted.next().unwrap_or(Sig::Zero)))
            .collect()
    }

    pub fn not_parts(&mut self, bits: &[Sig]) -> Vec<Sig> {
        bits.chunks(16)
            .flat_map(|chunk| match chunk {
                [single] => self.net.add_one("Not", vec![pin("in", 1, &[*single])], 1, 1),
                _ => self.net.add_one("Not16", vec![pin("in", 16, chunk)], 16, chunk.len()),
            })
            .collect()
    }

    pub fn binary(&mut self, gate: Gate, left: &[Sig], right: &[Sig]) -> Vec<Sig> {
        let plan: Vec<Fold> = left
            .iter()
            .zip(right)
            .map(|(first, second)| fold_binary(gate, *first, *second))
            .collect();
        self.apply(&plan, |ctx, lefts, rights| ctx.binary_parts(gate, lefts, rights))
    }

    pub fn binary_parts(&mut self, gate: Gate, left: &[Sig], right: &[Sig]) -> Vec<Sig> {
        let (one_bit, wide) = gate_names(gate);
        let wide = if gate == Gate::Xor && left.len() > 1 {
            self.xor16()
        } else {
            wide.to_string()
        };
        left.chunks(16)
            .zip(right.chunks(16))
            .flat_map(|(first, second)| {
                if first.len() == 1 {
                    let inputs = vec![pin("a", 1, first), pin("b", 1, second)];
                    return self.net.add_one(one_bit, inputs, 1, 1);
                }
                let inputs = vec![pin("a", 16, first), pin("b", 16, second)];
                self.net.add_one(&wide, inputs, 16, first.len())
            })
            .collect()
    }

    fn xor16(&mut self) -> String {
        if let Some(name) = &self.helpers.xor16 {
            return name.clone();
        }
        let name = self.helpers.unique("Xor16");
        let mut net = Netlist::new(&name, vec![("a".to_string(), 16), ("b".to_string(), 16)]);
        let (left, right) = (net.input_bits(0), net.input_bits(1));
        let bits: Vec<Sig> = (0..16)
            .flat_map(|i| net.add_one("Xor", vec![pin("a", 1, &[left[i]]), pin("b", 1, &[right[i]])], 1, 1))
            .collect();
        net.outputs.push(("out".to_string(), bits));
        self.helpers.chips.push(net);
        self.helpers.xor16 = Some(name.clone());
        name
    }

    pub fn mux(&mut self, sel: Sig, then: &[Sig], otherwise: &[Sig]) -> Vec<Sig> {
        let plan: Vec<Fold> = then
            .iter()
            .zip(otherwise)
            .map(|(yes, no)| fold_mux(sel, *yes, *no))
            .collect();
        self.apply(&plan, |ctx, yes, no| ctx.mux_parts(sel, yes, no))
    }

    fn mux_parts(&mut self, sel: Sig, then: &[Sig], otherwise: &[Sig]) -> Vec<Sig> {
        then.chunks(16)
            .zip(otherwise.chunks(16))
            .flat_map(|(yes, no)| {
                let (chip, width) = if yes.len() == 1 { ("Mux", 1) } else { ("Mux16", 16) };
                let inputs = vec![pin("a", width, no), pin("b", width, yes), pin("sel", 1, &[sel])];
                self.net.add_one(chip, inputs, width, yes.len())
            })
            .collect()
    }

    pub fn tree(&mut self, gate: Gate, bits: &[Sig]) -> Sig {
        let mut layer = bits.to_vec();
        while layer.len() > 1 {
            layer = layer
                .chunks(2)
                .flat_map(|pair| match pair {
                    [first, second] => self.binary(gate, &[*first], &[*second]),
                    _ => pair.to_vec(),
                })
                .collect();
        }
        layer.first().copied().unwrap_or(Sig::Zero)
    }

    pub fn any(&mut self, bits: &[Sig]) -> Sig {
        if bits.contains(&Sig::One) {
            return Sig::One;
        }
        let mut layer: Vec<Sig> = bits.iter().copied().filter(|sig| *sig != Sig::Zero).collect();
        while layer.len() > 1 {
            layer = layer
                .chunks(8)
                .flat_map(|chunk| match chunk {
                    [single] => vec![*single],
                    [first, second] => self.binary(Gate::Or, &[*first], &[*second]),
                    _ => self.net.add_one("Or8Way", vec![pin("in", 8, chunk)], 1, 1),
                })
                .collect();
        }
        layer.first().copied().unwrap_or(Sig::Zero)
    }

    fn ripple(&mut self, left: &[Sig], right: &[Sig], carry_in: Sig) -> (Vec<Sig>, Sig) {
        let mut carry = carry_in;
        let mut sum = Vec::with_capacity(left.len());
        for (first, second) in left.iter().zip(right) {
            let outputs = if carry == Sig::Zero {
                let inputs = vec![pin("a", 1, &[*first]), pin("b", 1, &[*second])];
                self.net.add("HalfAdder", inputs, &[("sum", 1, 1), ("carry", 1, 1)])
            } else {
                let inputs = vec![pin("a", 1, &[*first]), pin("b", 1, &[*second]), pin("c", 1, &[carry])];
                self.net.add("FullAdder", inputs, &[("sum", 1, 1), ("carry", 1, 1)])
            };
            sum.push(outputs[0][0]);
            carry = outputs[1][0];
        }
        (sum, carry)
    }

    pub fn add(&mut self, left: &[Sig], right: &[Sig]) -> Vec<Sig> {
        if is_one(right) {
            return self.inc(left);
        }
        if is_one(left) {
            return self.inc(right);
        }
        if left.len() > 16 {
            return self.ripple(left, right, Sig::Zero).0;
        }
        let inputs = vec![pin("a", 16, left), pin("b", 16, right)];
        self.net.add_one("Add16", inputs, 16, left.len())
    }

    pub fn inc(&mut self, bits: &[Sig]) -> Vec<Sig> {
        if bits.len() > 16 {
            let zeros = vec![Sig::Zero; bits.len()];
            return self.ripple(bits, &zeros, Sig::One).0;
        }
        self.net.add_one("Inc16", vec![pin("in", 16, bits)], 16, bits.len())
    }

    pub fn sub(&mut self, left: &[Sig], right: &[Sig]) -> Vec<Sig> {
        let inverted = self.not_bits(right);
        if left.len() > 16 {
            return self.ripple(left, &inverted, Sig::One).0;
        }
        let sum = self.add(left, &inverted);
        self.inc(&sum)
    }

    pub fn at_least(&mut self, left: &[Sig], right: &[Sig]) -> Sig {
        let inverted = self.not_bits(right);
        self.ripple(left, &inverted, Sig::One).1
    }

    pub fn not_one(&mut self, sig: Sig) -> Sig {
        self.invert_each(&[sig])[0]
    }
}

fn is_one(bits: &[Sig]) -> bool {
    bits.first() == Some(&Sig::One) && bits[1..].iter().all(|sig| *sig == Sig::Zero)
}

pub fn bits_of(bits: &[Bit]) -> Vec<Sig> {
    bits.iter()
        .map(|bit| match bit {
            Bit::Zero => Sig::Zero,
            Bit::One => Sig::One,
            Bit::From { source, bit } => Sig::Phdl {
                source: *source,
                bit: *bit,
            },
        })
        .collect()
}

pub fn port(part: &Part, name: &str) -> Vec<Sig> {
    part.inputs
        .iter()
        .find(|conn| conn.port == name)
        .map_or_else(Vec::new, |conn| bits_of(&conn.bits))
}

pub fn lower_part(ctx: &mut Ctx, part: &Part, names: &HashMap<String, String>) -> Res<Vec<Vec<Sig>>> {
    match &part.kind {
        PartKind::Chip { chip, .. } => {
            let inputs = part
                .inputs
                .iter()
                .map(|conn| (hdl_ident(&conn.port), bits_of(&conn.bits)))
                .collect::<Vec<_>>();
            let pins = inputs.iter().map(|(name, bits)| pin(name, bits.len(), bits)).collect();
            let outputs: Vec<(String, usize)> = part
                .outputs
                .iter()
                .map(|(spec, _)| (hdl_ident(&spec.name), spec.width))
                .collect();
            let shape: Vec<(&str, usize, usize)> = outputs
                .iter()
                .map(|(name, width)| (name.as_str(), *width, *width))
                .collect();
            let callee = names.get(chip).cloned().unwrap_or_else(|| chip.clone());
            Ok(ctx.net.add(&callee, pins, &shape))
        }
        PartKind::Op(op) => {
            let width = part.outputs.first().map_or(1, |(spec, _)| spec.width);
            Ok(vec![super::ops::lower_op(ctx, op, part, width)?])
        }
    }
}

pub fn unsupported<T>(op: &OpPart) -> Res<T> {
    fail(
        Span::new(1, 1, 2),
        format!("'{}' cannot be translated to Nand2Tetris HDL", op.label),
    )
}

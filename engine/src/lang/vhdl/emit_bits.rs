use std::collections::HashSet;

use super::names::{ident, is_reserved};
use crate::lang::graph::Bit;

pub struct Arch {
    pub names: Vec<String>,
    pub widths: Vec<usize>,
    pub taken: HashSet<String>,
    pub decls: Vec<String>,
    pub temps: Vec<String>,
    pub body: Vec<String>,
}

#[derive(Clone, Debug, PartialEq)]
enum Run {
    Literal(Vec<bool>),
    Slice { source: usize, lo: usize, hi: usize },
}

pub fn signal_type(width: usize) -> String {
    if width == 1 {
        "std_logic".to_string()
    } else {
        format!("std_logic_vector({} downto 0)", width - 1)
    }
}

pub fn literal(bits: &[bool]) -> String {
    let msb_first: String = bits.iter().rev().map(|&bit| if bit { '1' } else { '0' }).collect();
    if bits.len() == 1 {
        return format!("'{msb_first}'");
    }
    if !bits.len().is_multiple_of(4) {
        return format!("\"{msb_first}\"");
    }
    let hex: String = bits
        .chunks(4)
        .rev()
        .map(|nibble| {
            let value = nibble
                .iter()
                .enumerate()
                .fold(0u32, |acc, (i, &bit)| acc | (u32::from(bit) << i));
            char::from_digit(value, 16).unwrap_or('0').to_ascii_uppercase()
        })
        .collect();
    format!("x\"{hex}\"")
}

pub fn int_bits(value: i128, width: usize) -> Vec<bool> {
    (0..width).map(|i| i < 128 && (value >> i) & 1 == 1).collect()
}

fn runs(bits: &[Bit]) -> Vec<Run> {
    let mut runs: Vec<Run> = Vec::new();
    for bit in bits {
        let extended = match (runs.last_mut(), bit) {
            (Some(Run::Literal(values)), Bit::Zero | Bit::One) => {
                values.push(*bit == Bit::One);
                true
            }
            (Some(Run::Slice { source, hi, .. }), Bit::From { source: from, bit })
                if source == from && *hi + 1 == *bit =>
            {
                *hi = *bit;
                true
            }
            _ => false,
        };
        if extended {
            continue;
        }
        runs.push(match bit {
            Bit::Zero => Run::Literal(vec![false]),
            Bit::One => Run::Literal(vec![true]),
            Bit::From { source, bit } => Run::Slice {
                source: *source,
                lo: *bit,
                hi: *bit,
            },
        });
    }
    runs
}

pub fn constant(bits: &[Bit]) -> Option<Vec<bool>> {
    bits.iter()
        .map(|bit| match bit {
            Bit::Zero => Some(false),
            Bit::One => Some(true),
            Bit::From { .. } => None,
        })
        .collect()
}

impl Arch {
    pub fn name(&self, source: usize) -> String {
        ident(&self.names[source])
    }

    pub fn fresh(&mut self, prefix: &str) -> String {
        (1..)
            .map(|i| format!("{prefix}{i}"))
            .find(|name| !is_reserved(name) && self.taken.insert(name.to_lowercase()))
            .unwrap_or_default()
    }

    pub fn unique(&mut self, base: &str) -> String {
        if !is_reserved(base) && self.taken.insert(base.to_lowercase()) {
            return base.to_string();
        }
        self.fresh(&format!("{base}_"))
    }

    fn render(&self, run: &Run) -> String {
        match run {
            Run::Literal(values) => literal(values),
            Run::Slice { source, lo, hi } => {
                let name = self.name(*source);
                let width = self.widths[*source];
                if width == 1 || (*lo == 0 && *hi == width - 1) {
                    name
                } else if lo == hi {
                    format!("{name}({lo})")
                } else {
                    format!("{name}({hi} downto {lo})")
                }
            }
        }
    }

    pub fn value(&self, bits: &[Bit]) -> String {
        let parts: Vec<String> = runs(bits).iter().rev().map(|run| self.render(run)).collect();
        parts.join(" & ")
    }

    pub fn temp(&mut self, bits: &[Bit]) -> String {
        let name = self.fresh("t");
        self.temps.push(format!("signal {name} : {};", signal_type(bits.len())));
        let value = self.value(bits);
        self.body.push(format!("{name} <= {value};"));
        name
    }

    pub fn operand(&mut self, bits: &[Bit]) -> String {
        if runs(bits).len() == 1 {
            self.value(bits)
        } else {
            self.temp(bits)
        }
    }

    pub fn named(&mut self, bits: &[Bit]) -> String {
        if runs(bits).len() == 1 && constant(bits).is_none() {
            self.value(bits)
        } else {
            self.temp(bits)
        }
    }

    pub fn vector(&mut self, bits: &[Bit]) -> String {
        if bits.len() > 1 {
            return self.named(bits);
        }
        if let Bit::From { source, bit } = bits[0]
            && self.widths[source] > 1
        {
            return format!("{}({bit} downto {bit})", self.name(source));
        }
        let name = self.fresh("t");
        self.temps
            .push(format!("signal {name} : std_logic_vector(0 downto 0);"));
        let value = self.value(bits);
        self.body.push(format!("{name}(0) <= {value};"));
        name
    }

    pub fn numeric(&mut self, bits: &[Bit], other: &[Bit]) -> String {
        let other_constant = constant(other).is_some();
        if let Some(values) = constant(bits)
            && !other_constant
            && bits.len() <= 31
        {
            let number = values
                .iter()
                .enumerate()
                .fold(0u64, |acc, (i, &bit)| acc | (u64::from(bit) << i));
            return number.to_string();
        }
        format!("unsigned({})", self.vector(bits))
    }

    pub fn index(&mut self, bits: &[Bit]) -> String {
        format!("to_integer(unsigned({}))", self.vector(bits))
    }
}

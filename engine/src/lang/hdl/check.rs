use std::collections::HashMap;

use super::builtins::{Builtin, Form, builtin};
use super::parser::{ChipAst, Conn, FileAst, PartAst, Pin, Sub, Value};
use crate::error::{Res, Span, fail};

#[derive(Clone, Debug, PartialEq)]
pub struct Signature {
    pub inputs: Vec<(String, usize)>,
    pub outputs: Vec<(String, usize)>,
}

impl Signature {
    pub fn input(&self, name: &str) -> Option<usize> {
        self.inputs.iter().find(|(pin, _)| pin == name).map(|(_, width)| *width)
    }

    pub fn output(&self, name: &str) -> Option<usize> {
        self.outputs
            .iter()
            .find(|(pin, _)| pin == name)
            .map(|(_, width)| *width)
    }
}

#[derive(Clone, Copy, Debug)]
pub enum Callee {
    Inline(&'static Builtin),
    Chip,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PinKind {
    Input,
    Output,
    Internal,
}

pub type Pins = HashMap<String, (PinKind, usize)>;

pub struct PartModel<'a> {
    pub ast: &'a PartAst,
    pub callee: Callee,
    pub sig: Signature,
}

pub struct ChipModel<'a> {
    pub ast: &'a ChipAst,
    pub pins: Pins,
    pub internal: Vec<(String, usize, Span)>,
    pub parts: Vec<PartModel<'a>>,
}

pub type Sigs = HashMap<String, Signature>;

fn pin_sig(pins: &[Pin]) -> Vec<(String, usize)> {
    pins.iter().map(|pin| (pin.name.clone(), pin.width)).collect()
}

pub fn builtin_sig(builtin: &Builtin) -> Signature {
    Signature {
        inputs: builtin
            .inputs
            .iter()
            .map(|(name, width, _)| (name.to_string(), *width))
            .collect(),
        outputs: builtin
            .outputs
            .iter()
            .map(|(name, width)| (name.to_string(), *width))
            .collect(),
    }
}

pub fn user_chips(file: &FileAst) -> Res<Vec<&ChipAst>> {
    let mut seen: HashMap<&str, Span> = HashMap::new();
    let mut chips = Vec::new();
    for chip in &file.chips {
        if seen.insert(chip.name.as_str(), chip.span).is_some() {
            return fail(chip.span, format!("chip '{}' is defined twice", chip.name));
        }
        if !chip.builtin {
            chips.push(chip);
        } else if builtin(&chip.name).is_none() {
            return fail(chip.span, format!("'{}' is not a supported built-in chip", chip.name));
        }
    }
    if chips.is_empty() {
        return fail(Span::new(1, 1, 2), "the file contains no CHIP with PARTS");
    }
    Ok(chips)
}

pub fn signatures(chips: &[&ChipAst]) -> Sigs {
    chips
        .iter()
        .map(|chip| {
            let sig = Signature {
                inputs: pin_sig(&chip.inputs),
                outputs: pin_sig(&chip.outputs),
            };
            (chip.name.clone(), sig)
        })
        .collect()
}

fn resolve_part<'a>(part: &'a PartAst, sigs: &Sigs) -> Res<PartModel<'a>> {
    if let Some(sig) = sigs.get(&part.chip) {
        return Ok(PartModel {
            ast: part,
            callee: Callee::Chip,
            sig: sig.clone(),
        });
    }
    let Some(found) = builtin(&part.chip) else {
        return fail(part.span, format!("unknown chip '{}'", part.chip));
    };
    let callee = match found.form {
        Form::Inline { .. } => Callee::Inline(found),
        Form::Library { .. } => Callee::Chip,
    };
    Ok(PartModel {
        ast: part,
        callee,
        sig: builtin_sig(found),
    })
}

fn declared_pins(chip: &ChipAst) -> Res<Pins> {
    let mut pins = Pins::new();
    let tagged = chip
        .inputs
        .iter()
        .map(|pin| (pin, PinKind::Input))
        .chain(chip.outputs.iter().map(|pin| (pin, PinKind::Output)));
    for (pin, kind) in tagged {
        if pins.insert(pin.name.clone(), (kind, pin.width)).is_some() {
            return fail(pin.span, format!("pin '{}' is declared twice", pin.name));
        }
    }
    if chip.outputs.is_empty() {
        return fail(chip.span, format!("chip '{}' needs at least one OUT pin", chip.name));
    }
    Ok(pins)
}

pub fn check_chip<'a>(chip: &'a ChipAst, sigs: &Sigs) -> Res<ChipModel<'a>> {
    let mut pins = declared_pins(chip)?;
    let parts: Vec<PartModel> = chip
        .parts
        .iter()
        .map(|part| resolve_part(part, sigs))
        .collect::<Res<_>>()?;
    let internal = internal_pins(&parts, &pins)?;
    for (name, width, _) in &internal {
        pins.insert(name.clone(), (PinKind::Internal, *width));
    }
    for part in &parts {
        check_conns(part, &pins)?;
    }
    Ok(ChipModel {
        ast: chip,
        pins,
        internal,
        parts,
    })
}

pub fn portion(conn: &Conn, width: usize) -> Sub {
    conn.sub.unwrap_or(Sub { lo: 0, hi: width - 1 })
}

fn pin_width(part: &PartModel, conn: &Conn) -> Res<(usize, bool)> {
    if let Some(width) = part.sig.input(&conn.pin) {
        return Ok((width, true));
    }
    if let Some(width) = part.sig.output(&conn.pin) {
        return Ok((width, false));
    }
    let names: Vec<&str> = part
        .sig
        .inputs
        .iter()
        .chain(&part.sig.outputs)
        .map(|(name, _)| name.as_str())
        .collect();
    fail(
        conn.pin_span,
        format!(
            "chip '{}' has no pin named '{}'; its pins are: {}",
            part.ast.chip,
            conn.pin,
            names.join(", ")
        ),
    )
}

fn check_range(sub: Option<Sub>, width: usize, name: &str, span: Span) -> Res<()> {
    match sub {
        Some(sub) if sub.hi >= width => fail(
            span,
            format!("bit {} is out of range: '{name}' has {width} bit(s)", sub.hi),
        ),
        _ => Ok(()),
    }
}

fn internal_pins(parts: &[PartModel], pins: &Pins) -> Res<Vec<(String, usize, Span)>> {
    let mut internal: Vec<(String, usize, Span)> = Vec::new();
    for part in parts {
        for conn in &part.ast.conns {
            let (width, is_input) = pin_width(part, conn)?;
            check_range(conn.sub, width, &conn.pin, conn.pin_span)?;
            let Value::Name { name, sub } = &conn.value else {
                continue;
            };
            if is_input || pins.contains_key(name) {
                continue;
            }
            let needed = sub.map_or(portion(conn, width).width(), |sub| sub.hi + 1);
            match internal.iter_mut().find(|(known, _, _)| known == name) {
                Some(entry) => entry.1 = entry.1.max(needed),
                None => internal.push((name.clone(), needed, part.ast.span)),
            }
        }
    }
    Ok(internal)
}

fn check_conns(part: &PartModel, pins: &Pins) -> Res<()> {
    let mut used: HashMap<&str, Vec<bool>> = HashMap::new();
    for conn in &part.ast.conns {
        let (width, is_input) = pin_width(part, conn)?;
        let range = portion(conn, width);
        if is_input {
            let bits = used.entry(conn.pin.as_str()).or_insert_with(|| vec![false; width]);
            if (range.lo..=range.hi).any(|bit| bits[bit]) {
                return fail(conn.pin_span, format!("pin '{}' is connected twice", conn.pin));
            }
            (range.lo..=range.hi).for_each(|bit| bits[bit] = true);
        }
        check_value(conn, range.width(), is_input, pins)?;
    }
    Ok(())
}

fn check_value(conn: &Conn, width: usize, is_input: bool, pins: &Pins) -> Res<()> {
    let (name, sub) = match &conn.value {
        Value::Const(_) if is_input => return Ok(()),
        Value::Const(_) => {
            return fail(
                conn.value_span,
                format!("output pin '{}' cannot be connected to a constant", conn.pin),
            );
        }
        Value::Name { name, sub } => (name, *sub),
    };
    let Some(&(kind, pin_width)) = pins.get(name) else {
        return fail(conn.value_span, format!("unknown pin '{name}'"));
    };
    if !is_input && kind == PinKind::Input {
        return fail(
            conn.value_span,
            format!("'{name}' is an input pin of this chip and cannot be driven by a part"),
        );
    }
    check_range(sub, pin_width, name, conn.value_span)?;
    let value_width = sub.map_or(pin_width, Sub::width);
    if value_width != width {
        return fail(
            conn.value_span,
            format!(
                "width mismatch: '{}' is {width} bit(s) but '{name}' is {value_width} bit(s)",
                conn.pin
            ),
        );
    }
    Ok(())
}

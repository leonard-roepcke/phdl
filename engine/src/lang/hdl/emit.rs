use super::builtins::{Builtin, Form, Role, phdl_ident};
use super::check::{Callee, PartModel, PinKind, Pins, portion};
use super::parser::{Conn, Sub, Value};

pub struct Operand {
    pub text: String,
    pub konst: bool,
    pub width: usize,
}

impl Operand {
    fn sized(&self) -> String {
        if self.konst && !self.text.starts_with('~') {
            format!("zext({}, {})", self.text, self.width)
        } else {
            self.text.clone()
        }
    }
}

fn bits_text(bits: &[bool]) -> String {
    if bits.iter().all(|bit| !bit) {
        return "0".to_string();
    }
    if bits.iter().all(|bit| *bit) {
        return const_text(true, bits.len());
    }
    let value = bits
        .iter()
        .enumerate()
        .fold(0u128, |value, (i, bit)| value | (u128::from(*bit) << i.min(127)));
    if value < 10 {
        value.to_string()
    } else {
        format!("{value:#x}")
    }
}

fn const_text(ones: bool, width: usize) -> String {
    match (ones, width) {
        (false, _) => "0".to_string(),
        (true, 1) => "1".to_string(),
        (true, 2..128) => format!("{:#x}", (1u128 << width) - 1),
        (true, _) => format!("~zext(0, {width})"),
    }
}

fn slice_text(lo: usize, hi: usize, width: usize) -> String {
    if lo == 0 && hi + 1 == width {
        String::new()
    } else if lo == hi {
        format!("[{lo}]")
    } else {
        format!("[{lo}:{}]", hi + 1)
    }
}

#[derive(Clone, Debug, PartialEq)]
enum Seg {
    Name { name: String, lo: usize, hi: usize },
    Const(Vec<bool>),
}

fn segments(conns: &[&Conn], pin_width: usize, window: usize) -> Vec<(usize, usize, Seg)> {
    let mut found: Vec<(usize, usize, Seg)> = conns
        .iter()
        .filter_map(|conn| {
            let range = portion(conn, pin_width);
            if range.lo >= window {
                return None;
            }
            let hi = range.hi.min(window - 1);
            let seg = match &conn.value {
                Value::Const(ones) => Seg::Const(vec![*ones; hi - range.lo + 1]),
                Value::Name { name, sub } => {
                    let start = sub.map_or(0, |sub| sub.lo);
                    Seg::Name {
                        name: name.clone(),
                        lo: start,
                        hi: start + hi - range.lo,
                    }
                }
            };
            Some((range.lo, hi, seg))
        })
        .collect();
    found.sort_by_key(|(lo, _, _)| *lo);
    let mut filled: Vec<(usize, usize, Seg)> = Vec::new();
    let mut next = 0;
    for (lo, hi, seg) in found.into_iter().chain([(window, window, Seg::Const(Vec::new()))]) {
        if lo > next {
            push_const_inplace(&mut filled, next, vec![false; lo - next]);
        }
        if lo < window {
            match seg {
                Seg::Const(bits) => push_const_inplace(&mut filled, lo, bits),
                named => filled.push((lo, hi, named)),
            }
        }
        next = hi + 1;
    }
    filled
}

fn push_const_inplace(segments: &mut Vec<(usize, usize, Seg)>, lo: usize, bits: Vec<bool>) {
    let hi = lo + bits.len() - 1;
    if let Some((_, last_hi, Seg::Const(previous))) = segments.last_mut()
        && *last_hi + 1 == lo
    {
        let uniform = previous.iter().chain(&bits).all(|bit| *bit == bits[0]);
        if uniform || previous.len() + bits.len() < 128 {
            previous.extend(bits);
            *last_hi = hi;
            return;
        }
    }
    segments.push((lo, hi, Seg::Const(bits)));
}

fn seg_text(seg: &Seg, width: usize, pins: &Pins, sized: bool) -> String {
    match seg {
        Seg::Const(bits) => {
            let text = bits_text(bits);
            if sized && !text.starts_with('~') {
                format!("zext({text}, {width})")
            } else {
                text
            }
        }
        Seg::Name { name, lo, hi } => {
            let full = pins.get(name).map_or(0, |(_, width)| *width);
            format!("{}{}", phdl_ident(name), slice_text(*lo, *hi, full))
        }
    }
}

pub fn operand(conns: &[&Conn], pin_width: usize, window: usize, pins: &Pins) -> Operand {
    let parts = segments(conns, pin_width, window);
    if let [(lo, hi, seg)] = parts.as_slice() {
        let konst = matches!(seg, Seg::Const(_));
        return Operand {
            text: seg_text(seg, hi - lo + 1, pins, false),
            konst,
            width: window,
        };
    }
    let items: Vec<String> = parts
        .iter()
        .map(|(lo, hi, seg)| seg_text(seg, hi - lo + 1, pins, true))
        .collect();
    Operand {
        text: format!("cat({})", items.join(", ")),
        konst: false,
        width: window,
    }
}

fn target_text(conn: &Conn, pins: &Pins) -> String {
    let Value::Name { name, sub } = &conn.value else {
        return "_".to_string();
    };
    let width = pins.get(name).map_or(1, |(_, width)| *width);
    let range = sub.unwrap_or(Sub { lo: 0, hi: width - 1 });
    format!("{}{}", phdl_ident(name), slice_text(range.lo, range.hi, width))
}

fn conns_on<'a>(part: &'a PartModel, pin: &str) -> Vec<&'a Conn> {
    part.ast.conns.iter().filter(|conn| conn.pin == pin).collect()
}

pub fn part_lines(part: &PartModel, index: usize, pins: &Pins) -> Vec<String> {
    match part.callee {
        Callee::Inline(builtin) => inline_lines(part, builtin, index, pins),
        Callee::Chip => call_lines(part, index, pins),
    }
}

fn inline_lines(part: &PartModel, builtin: &Builtin, index: usize, pins: &Pins) -> Vec<String> {
    let Form::Inline { template, narrow } = builtin.form else {
        return Vec::new();
    };
    let (out_pin, out_width) = builtin.outputs[0];
    let outs = conns_on(part, out_pin);
    if outs.is_empty() {
        return Vec::new();
    }
    let window = if narrow {
        outs.iter()
            .map(|conn| portion(conn, out_width).hi + 1)
            .max()
            .unwrap_or(out_width)
    } else {
        out_width
    };
    let operands: Vec<(Role, Operand)> = builtin
        .inputs
        .iter()
        .map(|(pin, width, role)| {
            let used = if *width == out_width { window } else { *width };
            (*role, operand(&conns_on(part, pin), *width, used, pins))
        })
        .collect();
    if let Some(call) = open_gate_text(builtin.name, &operands, &outs, window, pins) {
        return assign_lines(&call, &outs, window, index, pins);
    }
    let any_signal = operands
        .iter()
        .any(|(role, operand)| *role == Role::Pair && !operand.konst);
    let expr =
        builtin
            .inputs
            .iter()
            .zip(&operands)
            .fold(template.to_string(), |text, ((pin, _, _), (role, operand))| {
                let loose = *role == Role::Ctrl || (*role == Role::Pair && any_signal);
                let value = if loose { operand.text.clone() } else { operand.sized() };
                text.replace(&format!("{{{pin}}}"), &value)
            });
    assign_lines(&expr, &outs, window, index, pins)
}

fn drives_output(conn: &Conn, pins: &Pins) -> bool {
    matches!(&conn.value, Value::Name { name, .. } if matches!(pins.get(name), Some((PinKind::Output, _))))
}

fn gate_callee(chip: &str) -> Option<&'static str> {
    match chip {
        "And" | "And16" => Some("and_"),
        "Or" | "Or16" => Some("or_"),
        "Xor" => Some("xor"),
        "Not" | "Not16" => Some("not_"),
        "Nand" => Some("nand"),
        _ => None,
    }
}

fn open_gate_text(
    chip: &str,
    operands: &[(Role, Operand)],
    outs: &[&Conn],
    width: usize,
    pins: &Pins,
) -> Option<String> {
    let callee = gate_callee(chip)?;
    let is_open = |operand: &Operand| operand.konst && operand.text == "0";
    let open = operands.iter().filter(|(_, operand)| is_open(operand)).count();
    let all_open = open == operands.len();
    let buffers_output = callee == "or_" && !all_open && outs.iter().all(|conn| drives_output(conn, pins));
    if open == 0 || buffers_output || (all_open && width > 1) {
        return None;
    }
    let args: Vec<&str> = operands
        .iter()
        .map(|(_, operand)| if is_open(operand) { "_" } else { operand.text.as_str() })
        .collect();
    Some(format!("{callee}({})", args.join(", ")))
}

fn assign_lines(expr: &str, outs: &[&Conn], width: usize, index: usize, pins: &Pins) -> Vec<String> {
    let whole = Sub { lo: 0, hi: width - 1 };
    let anchor = outs
        .iter()
        .position(|conn| portion(conn, width) == whole && !target_text(conn, pins).contains('['));
    let (source, mut lines) = match anchor {
        Some(found) => {
            let name = target_text(outs[found], pins);
            (name.clone(), vec![format!("{name} = {expr}")])
        }
        None if outs.len() == 1 && portion(outs[0], width) == whole => {
            return vec![format!("{} = {expr}", target_text(outs[0], pins))];
        }
        None => {
            let bound = format!("_u{}", index + 1);
            (bound.clone(), vec![format!("{bound} = {expr}")])
        }
    };
    for (position, conn) in outs.iter().enumerate() {
        if Some(position) == anchor {
            continue;
        }
        let range = portion(conn, width);
        let slice = slice_text(range.lo, range.hi, width);
        lines.push(format!("{} = {source}{slice}", target_text(conn, pins)));
    }
    lines
}

fn call_lines(part: &PartModel, index: usize, pins: &Pins) -> Vec<String> {
    let args: Vec<String> = part
        .sig
        .inputs
        .iter()
        .map(|(pin, width)| {
            let conns = conns_on(part, pin);
            let value = if conns.is_empty() {
                "_".to_string()
            } else {
                let value = operand(&conns, *width, *width, pins);
                if value.konst && value.text == "0" {
                    "_".to_string()
                } else {
                    value.text
                }
            };
            format!("{}={value}", phdl_ident(pin))
        })
        .collect();
    let call = format!("{}({})", phdl_ident(&part.ast.chip), args.join(", "));
    let outputs: Vec<(usize, Vec<&Conn>)> = part
        .sig
        .outputs
        .iter()
        .map(|(pin, width)| (*width, conns_on(part, pin)))
        .collect();
    let simple = outputs.iter().all(|(width, conns)| match conns.as_slice() {
        [] => true,
        [only] => portion(only, *width) == (Sub { lo: 0, hi: width - 1 }),
        _ => false,
    });
    if simple {
        let targets: Vec<String> = outputs
            .iter()
            .map(|(_, conns)| conns.first().map_or("_".to_string(), |conn| target_text(conn, pins)))
            .collect();
        return vec![format!("{} = {call}", targets.join(", "))];
    }
    split_call_lines(part, &call, &outputs, index, pins)
}

fn split_call_lines(
    part: &PartModel,
    call: &str,
    outputs: &[(usize, Vec<&Conn>)],
    index: usize,
    pins: &Pins,
) -> Vec<String> {
    if let [(width, conns)] = outputs {
        return assign_lines(call, conns, *width, index, pins);
    }
    let bound = format!("_u{}", index + 1);
    let mut lines = vec![format!("{bound} = {call}")];
    for ((pin, _), (width, conns)) in part.sig.outputs.iter().zip(outputs) {
        for conn in conns {
            let range = portion(conn, *width);
            let access = format!(".{}", phdl_ident(pin));
            lines.push(format!(
                "{} = {bound}{access}{}",
                target_text(conn, pins),
                slice_text(range.lo, range.hi, *width)
            ));
        }
    }
    lines
}

pub fn undriven_lines(outputs: &[(String, usize)], parts: &[PartModel]) -> Vec<String> {
    outputs
        .iter()
        .flat_map(|(name, width)| {
            let mut driven = vec![false; *width];
            for conn in parts.iter().flat_map(|part| {
                part.ast
                    .conns
                    .iter()
                    .filter(|conn| part.sig.output(&conn.pin).is_some())
            }) {
                if let Value::Name { name: target, sub } = &conn.value
                    && target == name
                {
                    let range = sub.unwrap_or(Sub { lo: 0, hi: width - 1 });
                    (range.lo..=range.hi).for_each(|bit| driven[bit] = true);
                }
            }
            gaps(&driven)
                .into_iter()
                .map(|(lo, hi)| {
                    let slice = slice_text(lo, hi, *width);
                    let value = if slice.is_empty() { "_" } else { "0" };
                    format!("{}{slice} = {value}", phdl_ident(name))
                })
                .collect::<Vec<_>>()
        })
        .collect()
}

fn gaps(driven: &[bool]) -> Vec<(usize, usize)> {
    let mut found = Vec::new();
    let mut start = None;
    for (bit, &done) in driven.iter().chain([&true]).enumerate() {
        match (done, start) {
            (false, None) => start = Some(bit),
            (true, Some(from)) => {
                found.push((from, bit - 1));
                start = None;
            }
            _ => {}
        }
    }
    found
}

pub fn wire_line(name: &str, width: usize) -> String {
    if width == 1 {
        format!("{}: Wire", phdl_ident(name))
    } else {
        format!("{}: Wire[{width}]", phdl_ident(name))
    }
}

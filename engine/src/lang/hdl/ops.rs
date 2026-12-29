use super::lower::{Ctx, Gate, Helpers, bits_of, port, unsupported};
use super::netlist::{Netlist, Sig, pin};
use crate::error::{Res, Span, fail};
use crate::lang::graph::{OpPart, Part};

const RAMS: &[(usize, &str)] = &[(3, "RAM8"), (6, "RAM64"), (9, "RAM512"), (12, "RAM4K"), (14, "RAM16K")];

pub fn lower_op(ctx: &mut Ctx, op: &OpPart, part: &Part, width: usize) -> Res<Vec<Sig>> {
    let first = port(part, "a");
    let second = port(part, "b");
    let bits = match op.kind.as_str() {
        "gate" => gate(ctx, &op.op, part),
        "and" => ctx.binary(Gate::And, &first, &second),
        "or" => ctx.binary(Gate::Or, &first, &second),
        "xor" => ctx.binary(Gate::Xor, &first, &second),
        "not" => ctx.not_bits(&first),
        "neg" => {
            let inverted = ctx.not_bits(&first);
            ctx.inc(&inverted)
        }
        "add" => ctx.add(&first, &second),
        "sub" => ctx.sub(&first, &second),
        "eq" => vec![equal(ctx, &op.op, &first, &second)],
        "cmp" => vec![compare(ctx, &op.op, &first, &second)],
        "mux" => {
            let sel = port(part, "sel").first().copied().unwrap_or(Sig::Zero);
            ctx.mux(sel, &port(part, "then"), &port(part, "else"))
        }
        "reduce" => vec![reduce(ctx, &op.op, &first)],
        "reg" => register(ctx, op, part),
        "ram" => ram(ctx, part)?,
        "rom" => rom(ctx, op, part, width),
        _ => return unsupported(op),
    };
    Ok(bits)
}

fn gate(ctx: &mut Ctx, name: &str, part: &Part) -> Vec<Sig> {
    let inputs: Vec<Vec<Sig>> = part.inputs.iter().map(|conn| bits_of(&conn.bits)).collect();
    match name {
        "not_" => return ctx.not_parts(&inputs[0]),
        "buf" => return ctx.binary(Gate::And, &inputs[0], &inputs[0]),
        "nand" if inputs.len() == 2 && inputs[0].len() == 1 => {
            let pins = vec![pin("a", 1, &inputs[0]), pin("b", 1, &inputs[1])];
            return ctx.net.add_one("Nand", pins, 1, 1);
        }
        _ => {}
    }
    let (kind, invert) = match name {
        "nand" => (Gate::And, true),
        "nor" => (Gate::Or, true),
        "and_" => (Gate::And, false),
        "or_" => (Gate::Or, false),
        "xor" => (Gate::Xor, false),
        _ => (Gate::Xor, true),
    };
    let mut layer = inputs;
    while layer.len() > 1 {
        layer = layer
            .chunks(2)
            .map(|pair| match pair {
                [first, second] => ctx.binary_parts(kind, first, second),
                _ => pair[0].clone(),
            })
            .collect();
    }
    let joined = layer.pop().unwrap_or_default();
    if invert { ctx.not_bits(&joined) } else { joined }
}

fn equal(ctx: &mut Ctx, op: &str, first: &[Sig], second: &[Sig]) -> Sig {
    let diff = ctx.binary(Gate::Xor, first, second);
    let any = ctx.any(&diff);
    if op == "!=" { any } else { ctx.not_one(any) }
}

fn compare(ctx: &mut Ctx, op: &str, first: &[Sig], second: &[Sig]) -> Sig {
    match op {
        "<" => {
            let at_least = ctx.at_least(first, second);
            ctx.not_one(at_least)
        }
        ">" => {
            let at_least = ctx.at_least(second, first);
            ctx.not_one(at_least)
        }
        ">=" => ctx.at_least(first, second),
        _ => ctx.at_least(second, first),
    }
}

fn reduce(ctx: &mut Ctx, op: &str, bits: &[Sig]) -> Sig {
    match op {
        "|/" => ctx.any(bits),
        "&/" => ctx.tree(Gate::And, bits),
        _ => ctx.tree(Gate::Xor, bits),
    }
}

fn flip(ctx: &mut Ctx, bits: &[Sig], mask: &[bool]) -> Vec<Sig> {
    let selected: Vec<Sig> = bits
        .iter()
        .zip(mask)
        .filter(|(_, flag)| **flag)
        .map(|(sig, _)| *sig)
        .collect();
    let mut inverted = ctx.not_bits(&selected).into_iter();
    bits.iter()
        .zip(mask)
        .map(|(sig, flag)| if *flag { inverted.next().unwrap_or(*sig) } else { *sig })
        .collect()
}

fn init_bit(init: i128, index: usize) -> bool {
    (init >> index.min(127)) & 1 == 1
}

fn register(ctx: &mut Ctx, op: &OpPart, part: &Part) -> Vec<Sig> {
    let data = port(part, "d");
    let enable = part
        .inputs
        .iter()
        .any(|conn| conn.port == "en")
        .then(|| port(part, "en").first().copied().unwrap_or(Sig::One));
    let mask: Vec<bool> = (0..data.len()).map(|i| init_bit(op.init, i)).collect();
    let stored = flip(ctx, &data, &mask);
    let outputs: Vec<Sig> = stored
        .chunks(16)
        .flat_map(|chunk| match (chunk, enable) {
            ([single], None) => ctx.net.add_one("DFF", vec![pin("in", 1, &[*single])], 1, 1),
            ([single], Some(load)) => {
                let pins = vec![pin("in", 1, &[*single]), pin("load", 1, &[load])];
                ctx.net.add_one("Bit", pins, 1, 1)
            }
            (_, load) => {
                let pins = vec![pin("in", 16, chunk), pin("load", 1, &[load.unwrap_or(Sig::One)])];
                ctx.net.add_one("Register", pins, 16, chunk.len())
            }
        })
        .collect();
    flip(ctx, &outputs, &mask)
}

fn ram(ctx: &mut Ctx, part: &Part) -> Res<Vec<Sig>> {
    let address = port(part, "addr");
    let data = port(part, "din");
    let write = port(part, "we");
    let Some((width, chip)) = RAMS.iter().find(|(width, _)| *width >= address.len()) else {
        return fail(
            Span::new(1, 1, 2),
            format!(
                "a ram with {} address bits is too large for Nand2Tetris HDL (at most 14)",
                address.len()
            ),
        );
    };
    Ok(data
        .chunks(16)
        .flat_map(|chunk| {
            let pins = vec![
                pin("in", 16, chunk),
                pin("load", 1, &write),
                pin("address", *width, &address),
            ];
            ctx.net.add_one(chip, pins, 16, chunk.len())
        })
        .collect())
}

fn rom(ctx: &mut Ctx, op: &OpPart, part: &Part, width: usize) -> Vec<Sig> {
    let address = port(part, "addr");
    let name = rom_chip(ctx.helpers, &op.rom, address.len(), width);
    ctx.net
        .add_one(&name, vec![pin("address", address.len(), &address)], width, width)
}

fn rom_chip(helpers: &mut Helpers, data: &[i128], address_width: usize, width: usize) -> String {
    let name = helpers.unique(&format!("Rom{}x{width}", data.len()));
    let net = Netlist::new(&name, vec![("address".to_string(), address_width)]);
    let address = net.input_bits(0);
    let zero = vec![Sig::Zero; width];
    let mut layer: Vec<Vec<Sig>> = data
        .iter()
        .map(|value| (0..width).map(|i| Sig::konst(init_bit(*value, i))).collect())
        .collect();
    if layer.is_empty() {
        layer.push(zero.clone());
    }
    let mut ctx = Ctx::new(net, &mut *helpers);
    for sel in address {
        layer = layer
            .chunks(2)
            .map(|pair| {
                let low = &pair[0];
                let high = pair.get(1).unwrap_or(&zero);
                ctx.mux(sel, high, low)
            })
            .collect();
    }
    let mut net = ctx.net;
    net.outputs.push(("out".to_string(), layer.swap_remove(0)));
    helpers.chips.push(net);
    name
}

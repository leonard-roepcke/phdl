use std::collections::HashSet;

use super::emit::Clocks;
use super::emit_bits::{Arch, constant, int_bits, literal, signal_type};
use super::names::ident;
use crate::error::{Res, Span, fail};
use crate::lang::graph::{Bit, OpPart, Part, PartKind};

pub fn emit_part_inplace(
    arch: &mut Arch,
    part: &Part,
    clock: Option<&str>,
    clocks: &Clocks,
    unused: &HashSet<usize>,
    line: u32,
) -> Res<()> {
    match &part.kind {
        PartKind::Chip { chip, label } => {
            let clock = clock.unwrap_or("clk");
            emit_instance_inplace(arch, part, (chip, label), (clock, clocks), unused);
            Ok(())
        }
        PartKind::Op(op) => emit_op_inplace(arch, part, op, clock, line),
    }
}

fn input<'a>(part: &'a Part, port: &str) -> &'a [Bit] {
    part.inputs
        .iter()
        .find(|connection| connection.port == port)
        .map_or(&[], |connection| connection.bits.as_slice())
}

fn emit_op_inplace(arch: &mut Arch, part: &Part, op: &OpPart, clock: Option<&str>, line: u32) -> Res<()> {
    let Some((_, source)) = part.outputs.first() else {
        return Ok(());
    };
    let target = arch.name(*source);
    let width = arch.widths[*source];
    let clock = clock.unwrap_or("clk");
    let expr = match op.kind.as_str() {
        "gate" => gate(arch, part, &op.op),
        "and" | "or" | "xor" => {
            let (left, right) = (arch.operand(input(part, "a")), arch.operand(input(part, "b")));
            format!("{left} {} {right}", op.kind)
        }
        "not" => format!("not {}", arch.operand(input(part, "a"))),
        "neg" if width == 1 => arch.operand(input(part, "a")),
        "neg" => format!("std_logic_vector(0 - {})", arch.numeric(input(part, "a"), &[])),
        "add" | "sub" => arith(arch, part, &op.kind, width),
        "eq" | "cmp" => compare(arch, part, &op.op),
        "mux" => mux(arch, part),
        "reduce" => reduce(arch, part, &op.op),
        "reg" => {
            emit_reg_inplace(arch, part, &target, clock);
            return Ok(());
        }
        "ram" => {
            emit_ram_inplace(arch, part, &target, clock);
            return Ok(());
        }
        "rom" => {
            emit_rom_inplace(arch, part, &target, &op.rom);
            return Ok(());
        }
        other => return fail(Span::new(line, 1, 2), format!("cannot translate '{other}' to VHDL")),
    };
    arch.body.push(format!("{target} <= {expr};"));
    Ok(())
}

fn gate(arch: &mut Arch, part: &Part, name: &str) -> String {
    let operands: Vec<String> = part
        .inputs
        .iter()
        .map(|connection| arch.operand(&connection.bits))
        .collect();
    let (base, invert) = match name {
        "nand" => ("and", true),
        "nor" => ("or", true),
        "xnor" => ("xor", true),
        "and_" => ("and", false),
        "or_" => ("or", false),
        "xor" => ("xor", false),
        "not_" => return format!("not {}", operands[0]),
        _ => return operands[0].clone(),
    };
    let joined = operands.join(&format!(" {base} "));
    if invert { format!("not ({joined})") } else { joined }
}

fn arith(arch: &mut Arch, part: &Part, kind: &str, width: usize) -> String {
    let (left, right) = (input(part, "a"), input(part, "b"));
    if width == 1 {
        return format!("{} xor {}", arch.operand(left), arch.operand(right));
    }
    let symbol = if kind == "add" { "+" } else { "-" };
    let left_text = arch.numeric(left, right);
    let right_text = arch.numeric(right, left);
    format!("std_logic_vector({left_text} {symbol} {right_text})")
}

fn compare(arch: &mut Arch, part: &Part, op: &str) -> String {
    let (left, right) = (input(part, "a"), input(part, "b"));
    let symbol = match op {
        "==" => "=",
        "!=" => "/=",
        other => other,
    };
    let both_constant = constant(left).is_some() && constant(right).is_some();
    let ordered = !matches!(op, "==" | "!=");
    let (left_text, right_text) = if ordered && left.len() > 1 {
        (arch.numeric(left, right), arch.numeric(right, left))
    } else if both_constant {
        (arch.temp(left), arch.operand(right))
    } else {
        (arch.operand(left), arch.operand(right))
    };
    format!("'1' when {left_text} {symbol} {right_text} else '0'")
}

fn mux(arch: &mut Arch, part: &Part) -> String {
    let sel = arch.value(input(part, "sel"));
    let then = arch.value(input(part, "then"));
    let otherwise = arch.value(input(part, "else"));
    format!("{then} when {sel} = '1' else {otherwise}")
}

fn reduce(arch: &mut Arch, part: &Part, op: &str) -> String {
    let bits = input(part, "a");
    if bits.len() == 1 {
        return arch.operand(bits);
    }
    let name = match op {
        "&/" => "and",
        "|/" => "or",
        _ => "xor",
    };
    format!("{name} {}", arch.named(bits))
}

fn clocked_process(clock: &str, enable: Option<String>, statement: String) -> String {
    let mut lines = vec![
        format!("process ({clock})"),
        "begin".to_string(),
        format!("  if rising_edge({clock}) then"),
    ];
    match enable {
        Some(enable) => {
            lines.push(format!("    if {enable} = '1' then"));
            lines.push(format!("      {statement}"));
            lines.push("    end if;".to_string());
        }
        None => lines.push(format!("    {statement}")),
    }
    lines.push("  end if;".to_string());
    lines.push("end process;".to_string());
    lines.join("\n")
}

fn emit_reg_inplace(arch: &mut Arch, part: &Part, target: &str, clock: &str) {
    let data = arch.value(input(part, "d"));
    let enable_bits = input(part, "en");
    let enable = match enable_bits {
        [] | [Bit::One] => None,
        bits => Some(arch.value(bits)),
    };
    arch.body
        .push(clocked_process(clock, enable, format!("{target} <= {data};")));
}

fn memory_type_inplace(arch: &mut Arch, target: &str, rows: usize, width: usize) -> (String, String) {
    let memory = arch.unique(&format!("{target}_mem"));
    let kind = arch.unique(&format!("{target}_mem_t"));
    arch.decls.push(format!(
        "type {kind} is array (0 to {}) of {};",
        rows.saturating_sub(1),
        signal_type(width)
    ));
    (memory, kind)
}

fn zero(width: usize) -> String {
    if width == 1 {
        "'0'".to_string()
    } else {
        "(others => '0')".to_string()
    }
}

fn emit_ram_inplace(arch: &mut Arch, part: &Part, target: &str, clock: &str) {
    let addr = input(part, "addr");
    let din = input(part, "din");
    let rows = 1usize << addr.len().min(30);
    let (memory, kind) = memory_type_inplace(arch, target, rows, din.len());
    arch.decls
        .push(format!("signal {memory} : {kind} := (others => {});", zero(din.len())));
    let index = arch.index(addr);
    let data = arch.value(din);
    let enable = arch.value(input(part, "we"));
    let statement = format!("{memory}({index}) <= {data};");
    arch.body.push(clocked_process(clock, Some(enable), statement));
    arch.body.push(format!("{target} <= {memory}({index});"));
}

fn emit_rom_inplace(arch: &mut Arch, part: &Part, target: &str, data: &[i128]) {
    let addr = input(part, "addr");
    let width = part.outputs.first().map_or(1, |(spec, _)| spec.width);
    let rows = 1usize << addr.len().min(30);
    let (memory, kind) = memory_type_inplace(arch, target, rows, width);
    let mut items: Vec<String> = data.iter().map(|value| literal(&int_bits(*value, width))).collect();
    if items.len() < rows {
        items.push(format!("others => {}", zero(width)));
    }
    let rows_text: Vec<String> = items.chunks(8).map(|chunk| format!("  {}", chunk.join(", "))).collect();
    arch.decls.push(format!(
        "constant {memory} : {kind} := (\n{}\n);",
        rows_text.join(",\n")
    ));
    let index = arch.index(addr);
    arch.body.push(format!("{target} <= {memory}({index});"));
}

fn emit_instance_inplace(
    arch: &mut Arch,
    part: &Part,
    chip: (&str, &str),
    clock: (&str, &Clocks),
    unused: &HashSet<usize>,
) {
    let (name, label) = chip;
    let (own_clock, clocks) = clock;
    let instance = arch.unique(&format!("u_{label}"));
    let mut maps: Vec<String> = part
        .inputs
        .iter()
        .map(|connection| format!("{} => {}", ident(&connection.port), arch.operand(&connection.bits)))
        .collect();
    if let Some(child_clock) = clocks.get(name) {
        maps.push(format!("{child_clock} => {own_clock}"));
    }
    for (spec, source) in &part.outputs {
        let actual = if unused.contains(source) {
            "open".to_string()
        } else {
            arch.name(*source)
        };
        maps.push(format!("{} => {actual}", ident(&spec.name)));
    }
    arch.body.push(format!(
        "{instance}: entity work.{} port map (\n  {}\n);",
        ident(name),
        maps.join(",\n  ")
    ));
}

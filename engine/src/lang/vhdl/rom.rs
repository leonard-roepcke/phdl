use super::ast::{Choice, Decl, DeclAt, Element, Expr, ExprKind, Ident, Range, Seq, SeqKind};
use super::lower_expr::{bits_value, char_bit, lower, width};
use super::lower_stmt::{Line, line};
use super::scope::{Kind, Scope};
use crate::error::{Res, fail};

const MAX_ROM_ROWS: i128 = 1 << 20;

fn const_int(expr: &Expr) -> Res<i128> {
    match &expr.kind {
        ExprKind::Int(value) => Ok(*value),
        ExprKind::Char(value) => char_bit(*value, expr.span).map(i128::from),
        ExprKind::Bits(text) => {
            let (bits, _) = bits_value(text, expr.span)?;
            let trimmed = bits.trim_start_matches('0');
            if trimmed.len() > 120 {
                return fail(expr.span, "value is too large");
            }
            Ok(i128::from_str_radix(if trimmed.is_empty() { "0" } else { trimmed }, 2).unwrap_or(0))
        }
        ExprKind::Paren(inner) => const_int(inner),
        ExprKind::Call(_, args) if !args.is_empty() => const_int(&args[0]),
        ExprKind::Aggregate(elements) => match elements.as_slice() {
            [
                Element {
                    choice: Some(Choice::Others),
                    value,
                },
            ] => match const_int(value)? {
                0 => Ok(0),
                _ => fail(expr.span, "use an explicit value instead of (others => '1') in a ROM"),
            },
            _ => fail(expr.span, "ROM contents must be constants"),
        },
        _ => fail(expr.span, "ROM contents must be constants"),
    }
}

fn rows(scope: &Scope, depth: &Range, expr: &Expr) -> Res<usize> {
    let count = width(scope, depth)?
        .as_int()
        .filter(|count| (1..=MAX_ROM_ROWS).contains(count));
    match count {
        Some(count) => Ok(count as usize),
        None => fail(expr.span, "a ROM filled with 'others' needs a constant size"),
    }
}

pub fn rom_data(scope: &Scope, expr: &Expr, depth: &Range) -> Res<Vec<i128>> {
    let ExprKind::Aggregate(elements) = &expr.kind else {
        return fail(
            expr.span,
            "a memory initial value must be an aggregate like (x\"01\", x\"02\", others => x\"00\")",
        );
    };
    let mut data: Vec<i128> = Vec::new();
    let mut fill = 0;
    for (position, element) in elements.iter().enumerate() {
        let value = const_int(&element.value)?;
        let index = match &element.choice {
            None => position,
            Some(Choice::Value(choice)) => const_int(choice)? as usize,
            Some(Choice::Others) => {
                fill = value;
                continue;
            }
        };
        if index as i128 >= MAX_ROM_ROWS {
            return fail(element.value.span, "ROM is too large");
        }
        if data.len() <= index {
            data.resize(index + 1, i128::MIN);
        }
        data[index] = value;
    }
    if fill != 0 {
        data.resize(rows(scope, depth, expr)?, i128::MIN);
    }
    let mut data: Vec<i128> = data
        .into_iter()
        .map(|value| if value == i128::MIN { fill } else { value })
        .collect();
    while data.last() == Some(&0) {
        data.pop();
    }
    Ok(data)
}

pub fn memory_writes(seqs: &[Seq]) -> Vec<(Ident, Expr)> {
    let mut found = Vec::new();
    for seq in seqs {
        match &seq.kind {
            SeqKind::Assign { target, .. } => {
                if let ExprKind::Call(base, args) = &target.kind
                    && let (ExprKind::Name(ident), [index]) = (&base.kind, args.as_slice())
                {
                    found.push((ident.clone(), index.clone()));
                }
            }
            SeqKind::If { branches, otherwise } => {
                branches.iter().for_each(|(_, body)| found.extend(memory_writes(body)));
                found.extend(memory_writes(otherwise));
            }
            SeqKind::Case { arms, .. } => arms.iter().for_each(|arm| found.extend(memory_writes(&arm.body))),
            SeqKind::Null => {}
        }
    }
    found
}

fn wire(scope: &Scope, range: Option<&Range>) -> Res<String> {
    match range {
        Some(range) => Ok(format!("Wire[{}]", width(scope, range)?.render())),
        None => Ok("Wire".to_string()),
    }
}

fn object_line(scope: &Scope, name: &Ident, value: Option<&Expr>, source: u32) -> Res<Option<Line>> {
    let Some(entry) = scope.get(name) else {
        return Ok(None);
    };
    let text = match (&entry.kind, value) {
        (Kind::Int, Some(value)) => format!("{} = {}", entry.phdl, lower(scope, value, None)?.text),
        (Kind::Signal { range, .. }, Some(value)) => {
            let kind = wire(scope, range.as_ref())?;
            let size = range.as_ref().map_or(Ok("1".to_string()), |range| {
                Ok::<_, crate::error::Diag>(width(scope, range)?.render())
            })?;
            format!("{}: {kind} = {}", entry.phdl, lower(scope, value, Some(&size))?.text)
        }
        (Kind::Signal { range, .. }, None) => format!("{}: {}", entry.phdl, wire(scope, range.as_ref())?),
        (Kind::Memory(memory), None) if memory.write_addr.is_some() => {
            format!("{}: {}", entry.phdl, wire(scope, memory.element.as_ref())?)
        }
        _ => return Ok(None),
    };
    Ok(Some(line(1, text, source)))
}

pub fn decl_lines(scope: &Scope, decls: &[DeclAt]) -> Res<Vec<Line>> {
    let mut lines = Vec::new();
    for DeclAt { decl, line: source } in decls {
        match decl {
            Decl::Signal { names, .. } => {
                for name in names {
                    lines.extend(object_line(scope, name, None, *source)?);
                }
            }
            Decl::Constant { name, value, .. } => lines.extend(object_line(scope, name, Some(value), *source)?),
            Decl::Type { .. } => {}
        }
    }
    Ok(lines)
}

use super::affine::Affine;
use super::ast::{Expr, ExprKind, Ident};
use super::lower_expr::{Low, P_CMP, affine, bits_literal, bits_value, char_bit, infix, lower, not, prec_of};
use super::scope::Scope;
use crate::error::{Res, Span, fail};

type Operands<'a> = (&'a Expr, &'a Expr);

pub fn binary(scope: &Scope, op: &str, operands: Operands, width: Option<&str>, span: Span) -> Res<Low> {
    let (left, right) = operands;
    match op {
        "and" | "or" | "xor" => {
            let symbol = match op {
                "and" => "&",
                "or" => "|",
                _ => "^",
            };
            let (left, right) = (lower(scope, left, width)?, lower(scope, right, width)?);
            Ok(infix(&left, symbol, &right, prec_of(symbol)))
        }
        "nand" | "nor" | "xnor" => {
            let (left, right) = (lower(scope, left, width)?, lower(scope, right, width)?);
            Ok(Low::atom(format!("{op}({}, {})", left.text, right.text)))
        }
        "=" | "/=" => equality(scope, op == "=", left, right),
        "<" | "<=" | ">" | ">=" => {
            let (left, right) = (lower(scope, left, None)?, lower(scope, right, None)?);
            Ok(infix(&left, op, &right, P_CMP + 1).with_prec(P_CMP))
        }
        "&" => concat(scope, &chain(left, right)),
        "+" | "-" | "*" | "/" | "mod" | "rem" | "**" | "sll" | "srl" => arithmetic(scope, op, operands, width),
        _ => fail(span, format!("operator '{op}' is not supported")),
    }
}

fn arithmetic(scope: &Scope, op: &str, operands: Operands, width: Option<&str>) -> Res<Low> {
    let symbol = match op {
        "/" => "//",
        "mod" | "rem" => "%",
        "sll" => "<<",
        "srl" => ">>",
        other => other,
    };
    let (left, right) = operands;
    let shift = symbol == "<<" || symbol == ">>";
    let left = lower(scope, left, width)?;
    let right = if shift {
        lower(scope, right, None)?
    } else {
        lower(scope, right, width)?
    };
    let prec = prec_of(symbol);
    if symbol == "**" {
        return Ok(Low::new(
            format!("{} ** {}", left.wrap(prec + 1), right.wrap(prec)),
            prec,
        ));
    }
    Ok(infix(&left, symbol, &right, prec))
}

trait WithPrec {
    fn with_prec(self, prec: u8) -> Low;
}

impl WithPrec for Low {
    fn with_prec(self, prec: u8) -> Low {
        Low::new(self.text, prec)
    }
}

fn bit_literal(expr: &Expr) -> Option<u8> {
    match &expr.kind {
        ExprKind::Char(value) => char_bit(*value, expr.span).ok(),
        ExprKind::Paren(inner) => bit_literal(inner),
        _ => None,
    }
}

fn equality(scope: &Scope, equal: bool, left: &Expr, right: &Expr) -> Res<Low> {
    let literal = bit_literal(right)
        .map(|bit| (left, bit))
        .or_else(|| bit_literal(left).map(|bit| (right, bit)));
    if let Some((other, bit)) = literal
        && bit_literal(other).is_none()
    {
        let value = lower(scope, other, Some("1"))?;
        return Ok(if (bit == 1) == equal { value } else { not(&value) });
    }
    let (left, right) = (lower(scope, left, None)?, lower(scope, right, None)?);
    let symbol = if equal { "==" } else { "!=" };
    Ok(infix(&left, symbol, &right, P_CMP + 1).with_prec(P_CMP))
}

fn chain<'a>(left: &'a Expr, right: &'a Expr) -> Vec<&'a Expr> {
    same_op(left, right, "&")
}

pub fn same_op<'a>(left: &'a Expr, right: &'a Expr, op: &str) -> Vec<&'a Expr> {
    let mut items = match &left.kind {
        ExprKind::Binary(inner_op, inner_left, inner_right) if inner_op == op => same_op(inner_left, inner_right, op),
        _ => vec![left],
    };
    items.push(right);
    items
}

pub fn inverted_gate(scope: &Scope, operand: &Expr, width: Option<&str>) -> Res<Option<Low>> {
    let inner = match &operand.kind {
        ExprKind::Paren(inner) => inner,
        _ => operand,
    };
    let ExprKind::Binary(op, left, right) = &inner.kind else {
        return Ok(None);
    };
    let gate = match op.as_str() {
        "and" => "nand",
        "or" => "nor",
        "xor" => "xnor",
        _ => return Ok(None),
    };
    let items: Vec<String> = same_op(left, right, op)
        .into_iter()
        .map(|item| lower(scope, item, width).map(|low| low.text))
        .collect::<Res<_>>()?;
    Ok(Some(Low::atom(format!("{gate}({})", items.join(", ")))))
}

fn concat_item(scope: &Scope, item: &Expr) -> Res<String> {
    match &item.kind {
        ExprKind::Char(value) => Ok(format!("zext({}, 1)", char_bit(*value, item.span)?)),
        ExprKind::Bits(text) => {
            let (bits, length) = bits_value(text, item.span)?;
            Ok(format!("zext({}, {length})", bits_literal(&bits)))
        }
        _ => Ok(lower(scope, item, None)?.text),
    }
}

pub fn concat(scope: &Scope, items: &[&Expr]) -> Res<Low> {
    let parts: Vec<String> = items
        .iter()
        .rev()
        .map(|item| concat_item(scope, item))
        .collect::<Res<_>>()?;
    Ok(Low::atom(format!("cat({})", parts.join(", "))))
}

fn arg_count(ident: &Ident, args: &[Expr], count: usize) -> Res<()> {
    if args.len() != count {
        return fail(ident.span, format!("'{}' takes {count} argument(s)", ident.text));
    }
    Ok(())
}

fn int_text(scope: &Scope, expr: &Expr) -> Res<String> {
    let value: Affine = affine(scope, expr)?;
    Ok(value.render())
}

pub fn function(scope: &Scope, ident: &Ident, args: &[Expr], width: Option<&str>) -> Res<Low> {
    let name = ident.text.to_ascii_lowercase();
    match name.as_str() {
        "unsigned" | "signed" | "std_logic_vector" | "std_ulogic_vector" | "to_stdlogicvector" | "to_bitvector"
        | "to_stdulogicvector" | "std_logic" | "std_ulogic" | "to_integer" => {
            arg_count(ident, args, 1)?;
            lower(scope, &args[0], width)
        }
        "resize" | "to_unsigned" | "to_signed" => {
            arg_count(ident, args, 2)?;
            let value = lower(scope, &args[0], None)?;
            let size = int_text(scope, &args[1])?;
            let extend = if name == "to_signed" { "sext" } else { "zext" };
            Ok(Low::atom(format!("{extend}({}, {size})", value.text)))
        }
        "shift_left" | "shift_right" => {
            arg_count(ident, args, 2)?;
            let value = lower(scope, &args[0], width)?;
            let amount = lower(scope, &args[1], None)?;
            let symbol = if name == "shift_left" { "<<" } else { ">>" };
            Ok(infix(&value, symbol, &amount, prec_of(symbol)))
        }
        "rising_edge" | "falling_edge" => fail(
            ident.span,
            format!("'{}' is only allowed as the condition of a clocked process", ident.text),
        ),
        _ => fail(ident.span, format!("unknown function or signal '{}'", ident.text)),
    }
}

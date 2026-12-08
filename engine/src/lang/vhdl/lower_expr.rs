use super::affine::Affine;
use super::ast::{Choice, Element, Expr, ExprKind, Ident, Range};
use super::scope::{Kind, Memory, Scope};
use crate::error::{Res, Span, fail};

pub const P_TERNARY: u8 = 1;
pub const P_OR: u8 = 2;
pub const P_AND: u8 = 3;
pub const P_NOT: u8 = 4;
pub const P_CMP: u8 = 5;
const P_BOR: u8 = 6;
const P_BXOR: u8 = 7;
const P_BAND: u8 = 8;
const P_SHIFT: u8 = 9;
const P_ADD: u8 = 10;
const P_MUL: u8 = 11;
pub const P_UNARY: u8 = 12;
const P_POW: u8 = 13;
pub const P_ATOM: u8 = 14;

#[derive(Clone, Debug, PartialEq)]
pub struct Low {
    pub text: String,
    pub prec: u8,
    pub literal: Option<String>,
}

impl Low {
    pub fn new(text: impl Into<String>, prec: u8) -> Low {
        Low {
            text: text.into(),
            prec,
            literal: None,
        }
    }

    pub fn literal(text: impl Into<String>, width: impl Into<String>) -> Low {
        Low {
            literal: Some(width.into()),
            ..Low::atom(text)
        }
    }

    pub fn sized(&self) -> Low {
        match &self.literal {
            Some(width) => Low::atom(format!("zext({}, {width})", self.text)),
            None => self.clone(),
        }
    }

    pub fn atom(text: impl Into<String>) -> Low {
        Low::new(text, P_ATOM)
    }

    pub fn wrap(&self, min: u8) -> String {
        if self.prec < min {
            format!("({})", self.text)
        } else {
            self.text.clone()
        }
    }
}

pub fn affine_low(value: &Affine) -> Low {
    let text = value.render();
    if value.is_compound() {
        Low::new(text, P_ADD)
    } else if text.starts_with('-') {
        Low::new(text, P_UNARY)
    } else {
        Low::atom(text)
    }
}

pub fn not(low: &Low) -> Low {
    if let Some(inner) = low.text.strip_prefix('~')
        && low.prec == P_UNARY
        && !inner.starts_with('(')
    {
        return Low::atom(inner);
    }
    Low::new(format!("~{}", low.wrap(P_UNARY)), P_UNARY)
}

pub fn ternary(then: &Low, cond: &Low, otherwise: &Low) -> Low {
    let then = if otherwise.literal.is_some() {
        then.sized()
    } else {
        then.clone()
    };
    let text = format!(
        "{} if {} else {}",
        then.wrap(P_TERNARY + 1),
        cond.wrap(P_TERNARY + 1),
        otherwise.wrap(P_TERNARY)
    );
    Low::new(text, P_TERNARY)
}

pub fn infix(left: &Low, op: &str, right: &Low, prec: u8) -> Low {
    Low::new(format!("{} {op} {}", left.wrap(prec), right.wrap(prec + 1)), prec)
}

pub fn affine(scope: &Scope, expr: &Expr) -> Res<Affine> {
    match &expr.kind {
        ExprKind::Int(value) => Ok(Affine::int(*value)),
        ExprKind::Paren(inner) => affine(scope, inner),
        ExprKind::Unary(op, inner) if op == "-" => Ok(affine(scope, inner)?.scale(-1)),
        ExprKind::Unary(op, inner) if op == "+" => affine(scope, inner),
        ExprKind::Binary(op, left, right) if op == "+" || op == "-" => {
            let (left, right) = (affine(scope, left)?, affine(scope, right)?);
            Ok(if op == "+" { left.add(&right) } else { left.sub(&right) })
        }
        ExprKind::Binary(op, left, right) if op == "*" => {
            let (left, right) = (affine(scope, left)?, affine(scope, right)?);
            match (left.as_int(), right.as_int()) {
                (Some(factor), _) => Ok(right.scale(factor)),
                (_, Some(factor)) => Ok(left.scale(factor)),
                _ => Ok(Affine::atom(&format!("{} * {}", left.render(), right.render()))),
            }
        }
        ExprKind::Name(ident) => match scope.get(ident) {
            Some(entry) if entry.kind == Kind::Int => Ok(Affine::atom(&entry.phdl)),
            Some(_) => fail(
                ident.span,
                format!("'{}' is a signal; a constant is needed here", ident.text),
            ),
            None => fail(ident.span, format!("unknown name '{}'", ident.text)),
        },
        _ => Ok(Affine::atom(&lower(scope, expr, None)?.text)),
    }
}

pub fn width(scope: &Scope, range: &Range) -> Res<Affine> {
    let (left, right) = (affine(scope, &range.left)?, affine(scope, &range.right)?);
    let span = if range.downto {
        left.sub(&right)
    } else {
        right.sub(&left)
    };
    Ok(span.plus(1))
}

fn bit_index(scope: &Scope, range: &Range, index: &Expr) -> Res<Affine> {
    let position = affine(scope, index)?;
    let right = affine(scope, &range.right)?;
    Ok(if range.downto {
        position.sub(&right)
    } else {
        right.sub(&position)
    })
}

pub fn signal_range<'a>(scope: &'a Scope, ident: &Ident) -> Res<Option<&'a Range>> {
    match scope.get(ident).map(|entry| &entry.kind) {
        Some(Kind::Signal { range, .. }) => Ok(range.as_ref()),
        Some(_) => fail(ident.span, format!("'{}' is not a signal", ident.text)),
        None => fail(ident.span, format!("unknown name '{}'", ident.text)),
    }
}

pub fn index_text(scope: &Scope, ident: &Ident, index: &Expr) -> Res<String> {
    let Some(range) = signal_range(scope, ident)? else {
        return fail(
            ident.span,
            format!("'{}' is a single bit and cannot be indexed", ident.text),
        );
    };
    let name = &scope.get(ident).map(|entry| entry.phdl.clone()).unwrap_or_default();
    Ok(format!("{name}[{}]", bit_index(scope, range, index)?.render()))
}

pub fn slice_text(scope: &Scope, ident: &Ident, slice: &Range) -> Res<(String, Affine)> {
    let Some(range) = signal_range(scope, ident)? else {
        return fail(
            ident.span,
            format!("'{}' is a single bit and cannot be sliced", ident.text),
        );
    };
    let name = &scope.get(ident).map(|entry| entry.phdl.clone()).unwrap_or_default();
    let low = bit_index(scope, range, &slice.right)?;
    let high = bit_index(scope, range, &slice.left)?.plus(1);
    let size = high.sub(&low);
    Ok((format!("{name}[{}:{}]", low.render(), high.render()), size))
}

pub fn lower(scope: &Scope, expr: &Expr, width: Option<&str>) -> Res<Low> {
    match &expr.kind {
        ExprKind::Name(ident) => name(scope, ident),
        ExprKind::Int(value) => Ok(Low::atom(value.to_string())),
        ExprKind::Char(value) => char_bit(*value, expr.span).map(|bit| Low::literal(bit.to_string(), "1")),
        ExprKind::Bits(text) => {
            let (bits, length) = bits_value(text, expr.span)?;
            Ok(Low::literal(bits_literal(&bits), length.to_string()))
        }
        ExprKind::Paren(inner) => {
            let inner = lower(scope, inner, width)?;
            if inner.prec == P_ATOM {
                return Ok(inner);
            }
            Ok(Low::atom(format!("({})", inner.text)))
        }
        ExprKind::Call(base, args) => call(scope, base, args, width),
        ExprKind::Slice(base, range) => {
            let ExprKind::Name(ident) = &base.kind else {
                return fail(expr.span, "only signals can be sliced");
            };
            Ok(Low::atom(slice_text(scope, ident, range)?.0))
        }
        ExprKind::Attr(base, attr) => attribute(scope, base, attr),
        ExprKind::Unary(op, operand) => unary(scope, op, operand, width),
        ExprKind::Binary(op, left, right) => super::lower_ops::binary(scope, op, (left, right), width, expr.span),
        ExprKind::Aggregate(elements) => aggregate(scope, elements, width, expr.span),
    }
}

pub fn bits_literal(bits: &str) -> String {
    if !bits.len().is_multiple_of(4) {
        return format!("0b{bits}");
    }
    let digits: String = bits
        .as_bytes()
        .chunks(4)
        .map(|nibble| {
            let value = nibble
                .iter()
                .fold(0u32, |acc, byte| (acc << 1) | u32::from(*byte == b'1'));
            char::from_digit(value, 16).unwrap_or('0')
        })
        .collect();
    format!("0x{digits}")
}

fn name(scope: &Scope, ident: &Ident) -> Res<Low> {
    if ident.is("true") || ident.is("false") {
        return Ok(Low::atom(if ident.is("true") { "1" } else { "0" }));
    }
    match scope.get(ident) {
        Some(entry) if matches!(entry.kind, Kind::Memory(_)) => {
            fail(ident.span, format!("memory '{}' must be indexed", ident.text))
        }
        Some(entry) => Ok(Low::atom(entry.phdl.clone())),
        None => fail(ident.span, format!("unknown name '{}'", ident.text)),
    }
}

pub fn char_bit(value: char, span: Span) -> Res<u8> {
    match value.to_ascii_uppercase() {
        '0' | 'L' | '-' => Ok(0),
        '1' | 'H' => Ok(1),
        other => fail(span, format!("'{other}' is not supported: phdl signals are 0 or 1")),
    }
}

pub fn bits_value(text: &str, span: Span) -> Res<(String, usize)> {
    if text.is_empty() {
        return fail(span, "empty bit string");
    }
    let mut bits = String::new();
    for value in text.chars() {
        bits.push(if char_bit(value, span)? == 1 { '1' } else { '0' });
    }
    let length = bits.len();
    Ok((bits, length))
}

fn strip_conversions(expr: &Expr) -> &Expr {
    match &expr.kind {
        ExprKind::Paren(inner) => strip_conversions(inner),
        ExprKind::Call(base, args) if args.len() == 1 => match &base.kind {
            ExprKind::Name(ident)
                if [
                    "to_integer",
                    "unsigned",
                    "signed",
                    "std_logic_vector",
                    "std_ulogic_vector",
                ]
                .iter()
                .any(|word| ident.is(word)) =>
            {
                strip_conversions(&args[0])
            }
            _ => expr,
        },
        _ => expr,
    }
}

pub fn address(scope: &Scope, index: &Expr) -> Res<Low> {
    lower(scope, strip_conversions(index), None)
}

fn memory_read(scope: &Scope, ident: &Ident, memory: &Memory, phdl: &str, index: &Expr) -> Res<Low> {
    let addr = address(scope, index)?;
    if let Some(data) = &memory.rom {
        let values: Vec<String> = data.iter().map(|value| value.to_string()).collect();
        let width = memory
            .element
            .as_ref()
            .map_or(Ok(Affine::int(1)), |range| self::width(scope, range))?;
        return Ok(Low::atom(format!(
            "rom({}, [{}], width={})",
            addr.text,
            values.join(", "),
            width.render()
        )));
    }
    match &memory.write_addr {
        Some(written) if *written == addr.text => Ok(Low::atom(phdl)),
        Some(written) => fail(
            index.span,
            format!(
                "'{}' is read at '{}' but written at '{written}'; phdl RAM has one address",
                ident.text, addr.text
            ),
        ),
        None => fail(
            ident.span,
            format!("memory '{}' is never written; use a constant for a ROM", ident.text),
        ),
    }
}

fn call(scope: &Scope, base: &Expr, args: &[Expr], width: Option<&str>) -> Res<Low> {
    let ExprKind::Name(ident) = &base.kind else {
        return fail(base.span, "unsupported call");
    };
    if let Some(entry) = scope.get(ident) {
        if args.len() != 1 {
            return fail(base.span, format!("'{}' takes exactly one index", ident.text));
        }
        return match &entry.kind {
            Kind::Memory(memory) => memory_read(scope, ident, memory, &entry.phdl, &args[0]),
            _ => index_text(scope, ident, &args[0]).map(Low::atom),
        };
    }
    super::lower_ops::function(scope, ident, args, width)
}

fn attribute(scope: &Scope, base: &Expr, attr: &Ident) -> Res<Low> {
    let ExprKind::Name(ident) = &base.kind else {
        return fail(attr.span, "unsupported attribute");
    };
    let range = signal_range(scope, ident)?;
    let Some(range) = range else {
        return fail(attr.span, format!("'{}' of a single bit is not supported", attr.text));
    };
    let (low, high) = if range.downto {
        (&range.right, &range.left)
    } else {
        (&range.left, &range.right)
    };
    let value = match attr.text.to_ascii_lowercase().as_str() {
        "length" => width(scope, range)?,
        "high" => affine(scope, high)?,
        "low" => affine(scope, low)?,
        "left" => affine(scope, &range.left)?,
        "right" => affine(scope, &range.right)?,
        _ => return fail(attr.span, format!("attribute '{}' is not supported here", attr.text)),
    };
    Ok(affine_low(&value))
}

fn unary(scope: &Scope, op: &str, operand: &Expr, width: Option<&str>) -> Res<Low> {
    if op == "not"
        && let Some(gate) = super::lower_ops::inverted_gate(scope, operand, width)?
    {
        return Ok(gate);
    }
    let inner = lower(scope, operand, width)?;
    let reduce = |name: &str| Low::atom(format!("reduce_{name}({})", inner.text));
    Ok(match op {
        "not" => not(&inner),
        "-" => Low::new(format!("-{}", inner.wrap(P_UNARY)), P_UNARY),
        "+" | "??" => inner,
        "abs" => Low::atom(format!("abs({})", inner.text)),
        "and" | "or" | "xor" => reduce(op),
        "nand" => not(&reduce("and")),
        "nor" => not(&reduce("or")),
        _ => not(&reduce("xor")),
    })
}

fn needs_width(width: Option<&str>, span: Span) -> Res<&str> {
    width.ok_or_else(|| crate::error::Diag::new(span, "cannot tell the width of '(others => ...)' here"))
}

fn aggregate(scope: &Scope, elements: &[Element], width: Option<&str>, span: Span) -> Res<Low> {
    if let [
        Element {
            choice: Some(Choice::Others),
            value,
        },
    ] = elements
    {
        return match &value.kind {
            ExprKind::Char(bit) if char_bit(*bit, value.span)? == 0 => match width {
                Some(width) => Ok(Low::literal("0", width)),
                None => Ok(Low::atom("0")),
            },
            ExprKind::Char(_) => {
                let width = needs_width(width, span)?;
                let text = format!("2 ** {} - 1", wrap_text(width));
                Ok(Low {
                    literal: Some(width.to_string()),
                    ..Low::new(text, P_ADD)
                })
            }
            _ => {
                let width = needs_width(width, span)?;
                let item = lower(scope, value, Some("1"))?;
                Ok(Low::atom(format!("rep({}, {width})", item.text)))
            }
        };
    }
    if elements.iter().any(|element| element.choice.is_some()) {
        return fail(span, "only '(others => x)' and positional aggregates are supported");
    }
    let items: Vec<&Expr> = elements.iter().map(|element| &element.value).collect();
    super::lower_ops::concat(scope, &items)
}

fn wrap_text(text: &str) -> String {
    if text.contains(' ') {
        format!("({text})")
    } else {
        text.to_string()
    }
}

pub fn prec_of(op: &str) -> u8 {
    match op {
        "&" => P_BAND,
        "|" => P_BOR,
        "^" => P_BXOR,
        "<<" | ">>" => P_SHIFT,
        "+" | "-" => P_ADD,
        "**" => P_POW,
        "and" => P_AND,
        "or" => P_OR,
        _ => P_MUL,
    }
}

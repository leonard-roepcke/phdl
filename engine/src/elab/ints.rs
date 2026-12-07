use crate::ast::BinOp;
use crate::error::{Diag, Res, Span, fail};

pub fn int_binary(op: BinOp, lhs: i128, rhs: i128, span: Span) -> Res<i128> {
    let overflow = || Diag::new(span, format!("integer overflow in compile-time '{}'", op.symbol()));
    match op {
        BinOp::Add => lhs.checked_add(rhs).ok_or_else(overflow),
        BinOp::Sub => lhs.checked_sub(rhs).ok_or_else(overflow),
        BinOp::Mul => lhs.checked_mul(rhs).ok_or_else(overflow),
        BinOp::FloorDiv => floor_div(lhs, rhs, span),
        BinOp::Mod => floor_div(lhs, rhs, span).map(|quotient| lhs - quotient * rhs),
        BinOp::Pow => power(lhs, rhs, span),
        BinOp::Shl => shift_left(lhs, rhs, span),
        BinOp::Shr => shift_right(lhs, rhs, span),
        BinOp::BitAnd => Ok(lhs & rhs),
        BinOp::BitOr => Ok(lhs | rhs),
        BinOp::BitXor => Ok(lhs ^ rhs),
        BinOp::Eq => Ok((lhs == rhs) as i128),
        BinOp::Ne => Ok((lhs != rhs) as i128),
        BinOp::Lt => Ok((lhs < rhs) as i128),
        BinOp::Le => Ok((lhs <= rhs) as i128),
        BinOp::Gt => Ok((lhs > rhs) as i128),
        BinOp::Ge => Ok((lhs >= rhs) as i128),
        BinOp::And => Ok(if lhs == 0 { lhs } else { rhs }),
        BinOp::Or => Ok(if lhs != 0 { lhs } else { rhs }),
    }
}

fn floor_div(lhs: i128, rhs: i128, span: Span) -> Res<i128> {
    if rhs == 0 {
        return fail(span, "division by zero");
    }
    let Some(quotient) = lhs.checked_div(rhs) else {
        return fail(span, "integer overflow in compile-time division");
    };
    let inexact = lhs % rhs != 0;
    Ok(if inexact && ((lhs < 0) != (rhs < 0)) {
        quotient - 1
    } else {
        quotient
    })
}

fn power(base: i128, exponent: i128, span: Span) -> Res<i128> {
    if exponent < 0 {
        return fail(span, "negative exponents are not supported");
    }
    u32::try_from(exponent)
        .ok()
        .and_then(|exponent| base.checked_pow(exponent))
        .ok_or_else(|| Diag::new(span, "integer overflow in compile-time '**'"))
}

fn shift_left(value: i128, amount: i128, span: Span) -> Res<i128> {
    if !(0..127).contains(&amount) {
        return fail(span, format!("shift amount {amount} is out of range"));
    }
    value
        .checked_mul(1i128 << amount)
        .ok_or_else(|| Diag::new(span, "integer overflow in compile-time '<<'"))
}

fn shift_right(value: i128, amount: i128, span: Span) -> Res<i128> {
    if amount < 0 {
        return fail(span, "negative shift amount");
    }
    Ok(value >> amount.min(127))
}

pub fn min_width(value: i128) -> usize {
    let magnitude_bits = if value < 0 {
        128 - (!value).leading_zeros() as usize + 1
    } else {
        128 - value.leading_zeros() as usize
    };
    magnitude_bits.max(1)
}

pub fn fits(value: i128, width: usize) -> bool {
    if width >= 127 {
        return true;
    }
    let limit = 1i128 << width;
    value < limit && value >= -(limit >> 1)
}

pub fn to_bits(value: i128, width: usize) -> Vec<u8> {
    (0..width)
        .map(|i| {
            if i >= 127 {
                (value < 0) as u8
            } else {
                ((value >> i) & 1) as u8
            }
        })
        .collect()
}

pub fn clog2(value: i128) -> i128 {
    let mut bits = 0;
    while bits < 127 && (1i128 << bits) < value {
        bits += 1;
    }
    bits
}

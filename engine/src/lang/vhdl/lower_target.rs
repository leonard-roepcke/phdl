use super::affine::Affine;
use super::ast::{Expr, ExprKind, Ident};
use super::lower_expr::{index_text, slice_text, width};
use super::scope::{Kind, Scope};
use crate::error::{Res, fail};

#[derive(Clone, Debug, PartialEq)]
pub struct Target {
    pub text: String,
    pub width: String,
    pub memory_index: Option<Expr>,
    pub whole: Option<Ident>,
    pub line: u32,
}

fn signal_target(scope: &Scope, ident: &Ident, line: u32) -> Res<Target> {
    let Some(entry) = scope.get(ident) else {
        return fail(ident.span, format!("unknown signal '{}'", ident.text));
    };
    let Kind::Signal { range, input, .. } = &entry.kind else {
        return fail(ident.span, format!("cannot assign to '{}'", ident.text));
    };
    if *input {
        return fail(ident.span, format!("cannot assign to input port '{}'", ident.text));
    }
    let size = match range {
        Some(range) => width(scope, range)?,
        None => Affine::int(1),
    };
    Ok(Target {
        text: entry.phdl.clone(),
        width: size.render(),
        memory_index: None,
        whole: Some(ident.clone()),
        line,
    })
}

pub fn target(scope: &Scope, expr: &Expr, line: u32) -> Res<Target> {
    let base_ident = match &expr.kind {
        ExprKind::Name(ident) => return signal_target(scope, ident, line),
        ExprKind::Call(base, _) | ExprKind::Slice(base, _) => match &base.kind {
            ExprKind::Name(ident) => ident,
            _ => return fail(expr.span, "unsupported assignment target"),
        },
        _ => return fail(expr.span, "unsupported assignment target"),
    };
    let whole = signal_target(scope, base_ident, line);
    if let (ExprKind::Call(_, args), Some(entry)) = (&expr.kind, scope.get(base_ident))
        && let Kind::Memory(memory) = &entry.kind
    {
        let element = match &memory.element {
            Some(range) => width(scope, range)?,
            None => Affine::int(1),
        };
        return Ok(Target {
            text: entry.phdl.clone(),
            width: element.render(),
            memory_index: args.first().cloned(),
            whole: None,
            line,
        });
    }
    whole?;
    let (text, size) = match &expr.kind {
        ExprKind::Call(_, args) if args.len() == 1 => (index_text(scope, base_ident, &args[0])?, Affine::int(1)),
        ExprKind::Slice(_, range) => slice_text(scope, base_ident, range)?,
        _ => return fail(expr.span, "unsupported assignment target"),
    };
    Ok(Target {
        text,
        width: size.render(),
        memory_index: None,
        whole: None,
        line,
    })
}

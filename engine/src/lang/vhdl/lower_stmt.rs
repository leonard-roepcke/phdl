use super::ast::{
    Alternative, Assoc, Body, Choice, Dir, Expr, ExprKind, Ident, Instance, Range, SelectArm, Stmt, StmtKind,
};
use super::lower_expr::{Low, P_AND, P_NOT, P_OR, affine, infix, lower, not, ternary};
use super::lower_target::target;
use super::process::choices_cond;
use super::scope::{Design, Entry, Kind, Scope, phdl_name};
use crate::error::{Res, Span, fail};

#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    pub indent: usize,
    pub text: String,
    pub source: u32,
}

pub fn line(indent: usize, text: impl Into<String>, source: u32) -> Line {
    Line {
        indent,
        text: text.into(),
        source,
    }
}

pub fn lower_stmts(design: &Design, scope: &Scope, stmts: &[Stmt], indent: usize) -> Res<Vec<Line>> {
    let mut lines = Vec::new();
    for stmt in stmts {
        lines.extend(lower_stmt(design, scope, stmt, indent)?);
    }
    Ok(lines)
}

fn lower_stmt(design: &Design, scope: &Scope, stmt: &Stmt, indent: usize) -> Res<Vec<Line>> {
    let source = stmt.span.line;
    match &stmt.kind {
        StmtKind::Assign {
            target: expr,
            alternatives,
        } => {
            let target = target(scope, expr, source)?;
            if target.memory_index.is_some() {
                return fail(expr.span, "memories can only be written in a clocked process");
            }
            let value = conditional(scope, alternatives, &target.width)?;
            Ok(vec![line(indent, format!("{} = {}", target.text, value.text), source)])
        }
        StmtKind::Select {
            selector,
            target: expr,
            arms,
        } => {
            let target = target(scope, expr, source)?;
            let value = selected(scope, selector, arms, &target.width, stmt.span)?;
            Ok(vec![line(indent, format!("{} = {}", target.text, value.text), source)])
        }
        StmtKind::Instance(instance) => instance_lines(design, scope, instance, indent, source),
        StmtKind::Process { body } => super::lower_process::process_lines(scope, body, indent, source),
        StmtKind::For { var, range, body } => for_lines(design, scope, (var, range), body, (indent, source)),
        StmtKind::If { branches, otherwise } => if_lines(design, scope, branches, otherwise.as_ref(), (indent, source)),
    }
}

fn bit_of(expr: &Expr) -> Option<char> {
    match &expr.kind {
        ExprKind::Char(value) if matches!(value, '0' | '1') => Some(*value),
        _ => None,
    }
}

pub fn conditional(scope: &Scope, alternatives: &[Alternative], width: &str) -> Res<Low> {
    let Some(last) = alternatives.last() else {
        return Ok(Low::atom("0"));
    };
    if let Some(cond) = &last.cond {
        return fail(cond.span, "a conditional assignment needs a final 'else' value");
    }
    if let [first, second] = alternatives
        && let (Some(yes), Some(no), Some(cond)) = (bit_of(&first.value), bit_of(&second.value), &first.cond)
        && yes != no
    {
        let cond = lower(scope, cond, Some("1"))?;
        return Ok(if yes == '1' { cond } else { not(&cond) });
    }
    let mut result = lower(scope, &last.value, Some(width))?;
    for alternative in alternatives.iter().rev().skip(1) {
        let then = lower(scope, &alternative.value, Some(width))?;
        let cond = alternative
            .cond
            .as_ref()
            .map_or(Ok(Low::atom("1")), |cond| lower(scope, cond, Some("1")))?;
        result = ternary(&then, &cond, &result);
    }
    Ok(result)
}

fn selected(scope: &Scope, selector: &Expr, arms: &[SelectArm], width: &str, span: Span) -> Res<Low> {
    let others = arms
        .iter()
        .position(|arm| arm.choices.contains(&Choice::Others))
        .or(arms.len().checked_sub(1));
    let Some(default) = others else {
        return fail(span, "empty selected assignment");
    };
    let mut result = lower(scope, &arms[default].value, Some(width))?;
    for (index, arm) in arms.iter().enumerate().rev() {
        if index == default {
            continue;
        }
        let cond = choices_cond(scope, selector, &arm.choices)?;
        let then = lower(scope, &arm.value, Some(width))?;
        result = ternary(&then, &cond, &result);
    }
    Ok(result)
}

fn resolve<'a>(assocs: &'a [Assoc], names: &[&Ident], what: &str) -> Res<Vec<(usize, &'a Assoc)>> {
    let mut resolved = Vec::new();
    for (position, assoc) in assocs.iter().enumerate() {
        let index = match &assoc.formal {
            Some(formal) => names.iter().position(|name| name.key() == formal.key()),
            None => (position < names.len()).then_some(position),
        };
        let Some(index) = index else {
            let name = assoc
                .formal
                .as_ref()
                .map_or(String::new(), |formal| format!(" '{}'", formal.text));
            return fail(assoc.span, format!("unknown {what}{name}"));
        };
        resolved.push((index, assoc));
    }
    Ok(resolved)
}

fn instance_lines(design: &Design, scope: &Scope, instance: &Instance, indent: usize, source: u32) -> Res<Vec<Line>> {
    let Some((unit_index, unit)) = design.unit(&instance.unit) else {
        return fail(instance.unit.span, format!("unknown entity '{}'", instance.unit.text));
    };
    let entity = unit.entity;
    let generic_names: Vec<&Ident> = entity.generics.iter().map(|generic| &generic.name).collect();
    let mut params = Vec::new();
    for (index, assoc) in resolve(&instance.generics, &generic_names, "generic")? {
        if let Some(actual) = &assoc.actual {
            let value = lower(scope, actual, None)?;
            params.push(format!("{}={}", phdl_name(generic_names[index]), value.text));
        }
    }
    let port_names: Vec<&Ident> = entity.ports.iter().map(|port| &port.name).collect();
    let resolved = resolve(&instance.ports, &port_names, "port")?;
    let implicit = &design.clocks[unit_index];
    let label = phdl_name(&instance.label);
    let outputs = entity.ports.iter().filter(|port| port.dir == Dir::Out).count();
    let mut args = Vec::new();
    let mut reads = Vec::new();
    for (index, port) in entity.ports.iter().enumerate() {
        if implicit.contains(&port.name.key()) {
            continue;
        }
        let actual = resolved
            .iter()
            .find(|(found, _)| *found == index)
            .and_then(|(_, assoc)| assoc.actual.as_ref());
        let name = phdl_name(&port.name);
        match (port.dir, actual) {
            (Dir::Inout, _) => return fail(port.name.span, "inout ports are not supported"),
            (Dir::In, Some(actual)) => args.push(format!("{name}={}", lower(scope, actual, None)?.text)),
            (Dir::In, None) => args.push(format!("{name}=_")),
            (Dir::Out, Some(actual)) => {
                let target = target(scope, actual, source)?;
                let value = if outputs == 1 {
                    label.clone()
                } else {
                    format!("{label}.{name}")
                };
                reads.push(line(indent, format!("{} = {value}", target.text), source));
            }
            (Dir::Out, None) => {}
        }
    }
    let params = if params.is_empty() {
        String::new()
    } else {
        format!("[{}]", params.join(", "))
    };
    let call = format!("{label} = {}{params}({})", unit.name, args.join(", "));
    let mut lines = vec![line(indent, call, source)];
    lines.extend(reads);
    Ok(lines)
}

fn range_call(scope: &Scope, range: &Range) -> Res<String> {
    let (left, right) = (affine(scope, &range.left)?, affine(scope, &range.right)?);
    if range.downto {
        return Ok(format!("range({}, {}, -1)", left.render(), right.plus(-1).render()));
    }
    let stop = right.plus(1);
    if left.as_int() == Some(0) {
        return Ok(format!("range({})", stop.render()));
    }
    Ok(format!("range({}, {})", left.render(), stop.render()))
}

fn body_lines(design: &Design, scope: &Scope, body: &Body, indent: usize, source: u32) -> Res<Vec<Line>> {
    let scope = super::lower::scope_with_decls(scope, &body.decls)?;
    let lines = lower_stmts(design, &scope, &body.stmts, indent)?;
    if lines.is_empty() {
        return Ok(vec![line(indent, "pass", source)]);
    }
    Ok(lines)
}

fn for_lines(
    design: &Design,
    scope: &Scope,
    header: (&Ident, &Range),
    body: &Body,
    at: (usize, u32),
) -> Res<Vec<Line>> {
    let (var, range) = header;
    let (indent, source) = at;
    let name = phdl_name(var);
    let mut lines = vec![line(
        indent,
        format!("for {name} in {}:", range_call(scope, range)?),
        source,
    )];
    let entry = Entry {
        phdl: name,
        kind: Kind::Int,
    };
    let inner = scope.with(var, entry);
    lines.extend(body_lines(design, &inner, body, indent + 1, source)?);
    Ok(lines)
}

fn static_cond(scope: &Scope, expr: &Expr) -> Res<Low> {
    match &expr.kind {
        ExprKind::Paren(inner) => static_cond(scope, inner),
        ExprKind::Binary(op, left, right) if op == "and" || op == "or" => {
            let (left, right) = (static_cond(scope, left)?, static_cond(scope, right)?);
            let prec = if op == "and" { P_AND } else { P_OR };
            Ok(infix(&left, op, &right, prec))
        }
        ExprKind::Unary(op, inner) if op == "not" => {
            let inner = static_cond(scope, inner)?;
            Ok(Low::new(format!("not {}", inner.wrap(P_NOT)), P_NOT))
        }
        _ => lower(scope, expr, None),
    }
}

fn if_lines(
    design: &Design,
    scope: &Scope,
    branches: &[(Expr, Body)],
    otherwise: Option<&Body>,
    at: (usize, u32),
) -> Res<Vec<Line>> {
    let (indent, source) = at;
    let mut lines = Vec::new();
    for (index, (cond, body)) in branches.iter().enumerate() {
        let keyword = if index == 0 { "if" } else { "elif" };
        let cond = static_cond(scope, cond)?;
        lines.push(line(
            indent,
            format!("{keyword} {}:", cond.text),
            cond_line(branches, index, source),
        ));
        lines.extend(body_lines(design, scope, body, indent + 1, source)?);
    }
    if let Some(body) = otherwise {
        lines.push(line(indent, "else:", source));
        lines.extend(body_lines(design, scope, body, indent + 1, source)?);
    }
    Ok(lines)
}

fn cond_line(branches: &[(Expr, Body)], index: usize, source: u32) -> u32 {
    branches.get(index).map_or(source, |(cond, _)| cond.span.line)
}

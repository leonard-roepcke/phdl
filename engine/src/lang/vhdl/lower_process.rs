use super::ast::Seq;
use super::lower_expr::lower;
use super::lower_stmt::{Line, line};
use super::process::{Enable, Slot, clock_split, data, enable, exec, single_address};
use super::scope::{Kind, Scope};
use crate::error::{Res, Span, fail};

pub fn process_lines(scope: &Scope, body: &[Seq], indent: usize, source: u32) -> Res<Vec<Line>> {
    match clock_split(body)? {
        Some((_, inner)) => clocked_lines(scope, inner, indent, source),
        None => combinational_lines(scope, body, indent, source),
    }
}

fn clocked_lines(scope: &Scope, body: &[Seq], indent: usize, source: u32) -> Res<Vec<Line>> {
    let state = exec(scope, body, Vec::new())?;
    let mut lines = Vec::new();
    for slot in &state {
        let text = if slot.target.memory_index.is_some() {
            ram_text(slot)?
        } else {
            reg_text(scope, slot)?
        };
        if let Some(text) = text {
            lines.push(line(indent, text, slot.target.line.max(source)));
        }
    }
    Ok(lines)
}

fn ram_text(slot: &Slot) -> Res<Option<String>> {
    let span = Span::new(slot.target.line, 1, 2);
    let we = match enable(&slot.tree) {
        Enable::Never => return Ok(None),
        Enable::Always => "1".to_string(),
        Enable::When(cond) => cond.text,
    };
    let Some(din) = data(&slot.tree) else {
        return Ok(None);
    };
    let addr = single_address(&slot.tree, span)?;
    Ok(Some(format!(
        "{} = ram({addr}, {}, {we})",
        slot.target.text,
        din.sized().text
    )))
}

fn init_text(scope: &Scope, slot: &Slot) -> Res<String> {
    let Some(ident) = &slot.target.whole else {
        return Ok(String::new());
    };
    let Some(Kind::Signal { init: Some(init), .. }) = scope.get(ident).map(|entry| &entry.kind) else {
        return Ok(String::new());
    };
    let value = lower(scope, init, Some(&slot.target.width))?;
    if value.text == "0"
        || value
            .text
            .trim_start_matches("0b")
            .trim_start_matches("0x")
            .chars()
            .all(|digit| digit == '0')
    {
        return Ok(String::new());
    }
    Ok(format!(", init={}", value.text))
}

fn reg_text(scope: &Scope, slot: &Slot) -> Res<Option<String>> {
    let Some(next) = data(&slot.tree) else {
        return Ok(None);
    };
    let en = match enable(&slot.tree) {
        Enable::Never => return Ok(None),
        Enable::Always => String::new(),
        Enable::When(cond) => format!(", en={}", cond.text),
    };
    let init = init_text(scope, slot)?;
    Ok(Some(format!(
        "{} = reg({}{en}{init})",
        slot.target.text,
        next.sized().text
    )))
}

fn combinational_lines(scope: &Scope, body: &[Seq], indent: usize, source: u32) -> Res<Vec<Line>> {
    let state = exec(scope, body, Vec::new())?;
    let mut lines = Vec::new();
    for slot in &state {
        let span = Span::new(slot.target.line, 1, 2);
        if slot.target.memory_index.is_some() {
            return fail(span, "memories can only be written in a clocked process");
        }
        if enable(&slot.tree) != Enable::Always {
            let msg = format!(
                "'{}' is not assigned in every branch (this would be a latch)",
                slot.target.text
            );
            return fail(span, msg);
        }
        if let Some(value) = data(&slot.tree) {
            lines.push(line(
                indent,
                format!("{} = {}", slot.target.text, value.text),
                slot.target.line.max(source),
            ));
        }
    }
    Ok(lines)
}

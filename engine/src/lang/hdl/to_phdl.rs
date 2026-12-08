use std::collections::HashSet;

use super::super::{LIBRARY_BEGIN, LIBRARY_END, Translation, Writer};
use super::builtins::{BUILTINS, Form, builtin, phdl_ident};
use super::check::{Callee, ChipModel, Sigs, check_chip, signatures, user_chips};
use super::emit::{part_lines, undriven_lines, wire_line};
use super::lexer::Comment;
use super::parser::{Pin, parse};
use crate::error::Res;

type Lines = Vec<(String, u32)>;

const INDENT: &str = "    ";

pub fn to_phdl(src: &str) -> Res<Translation> {
    let file = parse(src)?;
    let chips = user_chips(&file)?;
    let sigs = signatures(&chips);
    let models: Vec<ChipModel> = chips.iter().map(|chip| check_chip(chip, &sigs)).collect::<Res<_>>()?;
    let mut lines = library_lines(&used_library(&models, &sigs));
    let mut previous_end = 0;
    for model in &models {
        let start = (model.ast.span.line, model.ast.span.col);
        let before = file
            .comments
            .iter()
            .filter(|comment| comment.line > previous_end && (comment.line, comment.col) < start);
        lines.extend(comment_lines(before, ""));
        lines.extend(chip_lines(model, &file.comments));
        lines.push((String::new(), model.ast.end_line));
        previous_end = model.ast.end_line;
    }
    let after = file.comments.iter().filter(|comment| comment.line > previous_end);
    lines.extend(comment_lines(after, ""));
    let mut writer = Writer::new();
    for (line, source) in lines {
        writer.push(line, source);
    }
    Ok(writer.finish())
}

fn used_library(models: &[ChipModel], sigs: &Sigs) -> Vec<&'static str> {
    let mut used: HashSet<&'static str> = HashSet::new();
    let mut pending: Vec<&'static str> = models
        .iter()
        .flat_map(|model| &model.parts)
        .filter(|part| matches!(part.callee, Callee::Chip) && !sigs.contains_key(&part.ast.chip))
        .filter_map(|part| builtin(&part.ast.chip).map(|found| found.name))
        .collect();
    while let Some(name) = pending.pop() {
        if !used.insert(name) {
            continue;
        }
        if let Some(Form::Library { deps, .. }) = builtin(name).map(|found| found.form) {
            pending.extend(deps.iter().filter(|dep| !sigs.contains_key(**dep)));
        }
    }
    BUILTINS
        .iter()
        .map(|found| found.name)
        .filter(|name| used.contains(name))
        .collect()
}

fn library_lines(used: &[&str]) -> Lines {
    if used.is_empty() {
        return Vec::new();
    }
    let mut lines = vec![(LIBRARY_BEGIN.to_string(), 1)];
    for name in used {
        if let Some(Form::Library { phdl, .. }) = builtin(name).map(|found| found.form) {
            lines.extend(phdl.lines().map(|line| (line.to_string(), 1)));
            lines.push((String::new(), 1));
        }
    }
    lines.push((LIBRARY_END.to_string(), 1));
    lines.push((String::new(), 1));
    lines
}

fn comment_lines<'a>(comments: impl Iterator<Item = &'a Comment>, indent: &str) -> Lines {
    comments
        .flat_map(|comment| {
            comment.lines.iter().enumerate().map(move |(offset, text)| {
                let line = if text.is_empty() {
                    format!("{indent}#")
                } else {
                    format!("{indent}# {text}")
                };
                (line, comment.line + offset as u32)
            })
        })
        .collect()
}

fn port_text(pin: &Pin) -> String {
    if pin.width == 1 {
        phdl_ident(&pin.name)
    } else {
        format!("{}[{}]", phdl_ident(&pin.name), pin.width)
    }
}

fn header(model: &ChipModel) -> String {
    let chip = model.ast;
    let inputs: Vec<String> = chip.inputs.iter().map(port_text).collect();
    let outputs: Vec<String> = chip.outputs.iter().map(port_text).collect();
    let outs = match outputs.as_slice() {
        [only] => only.clone(),
        _ => format!("({})", outputs.join(", ")),
    };
    format!("chip {}({}) -> {outs}:", phdl_ident(&chip.name), inputs.join(", "))
}

fn chip_lines(model: &ChipModel, comments: &[Comment]) -> Lines {
    let chip = model.ast;
    let start = (chip.span.line, chip.span.col);
    let inside: Vec<&Comment> = comments
        .iter()
        .filter(|comment| (comment.line, comment.col) > start && comment.line <= chip.end_line)
        .collect();
    let first_part = chip
        .parts
        .first()
        .map_or((u32::MAX, 0), |part| (part.span.line, part.span.col));
    let mut lines = vec![(header(model), chip.span.line)];
    let head = inside
        .iter()
        .copied()
        .filter(|comment| (comment.line, comment.col) < first_part);
    lines.extend(comment_lines(head, INDENT));
    lines.extend(
        model
            .internal
            .iter()
            .map(|(name, width, span)| (format!("{INDENT}{}", wire_line(name, *width)), span.line)),
    );
    lines.extend(body_lines(model, &inside, first_part));
    let fill = undriven_lines(
        &model
            .ast
            .outputs
            .iter()
            .map(|pin| (pin.name.clone(), pin.width))
            .collect::<Vec<_>>(),
        &model.parts,
    );
    lines.extend(fill.into_iter().map(|line| (format!("{INDENT}{line}"), chip.span.line)));
    if lines.len() == 1 {
        lines.push((format!("{INDENT}pass"), chip.span.line));
    }
    lines
}

fn body_lines(model: &ChipModel, inside: &[&Comment], first_part: (u32, u32)) -> Lines {
    let mut lines = Vec::new();
    let mut pending = inside
        .iter()
        .copied()
        .filter(|comment| (comment.line, comment.col) >= first_part)
        .peekable();
    for (index, part) in model.parts.iter().enumerate() {
        let position = (part.ast.span.line, part.ast.span.col);
        let mut before = Vec::new();
        while let Some(comment) = pending.next_if(|comment| (comment.line, comment.col) < position) {
            before.push(comment);
        }
        lines.extend(comment_lines(before.into_iter(), INDENT));
        let line = part.ast.span.line;
        lines.extend(
            part_lines(part, index, &model.pins)
                .into_iter()
                .map(|text| (format!("{INDENT}{text}"), line)),
        );
    }
    lines.extend(comment_lines(pending, INDENT));
    lines
}

use std::collections::HashMap;

use serde_json::{Value as Json, json};

use crate::ast::{ChipDef, Expr, ExprKind, Port, Program, UnOp, render};
use crate::elab::ints::int_binary;
use crate::error::{Diag, Res, Span, fail};

pub fn diag_json(diag: &Diag) -> Json {
    json!({"line": diag.span.line, "col": diag.span.col, "end_col": diag.span.end_col, "msg": diag.msg})
}

pub fn find_top(src: &str, program: &Program) -> Res<String> {
    for (index, line) in src.lines().enumerate() {
        let Some(comment) = line.trim_start().strip_prefix('#') else {
            continue;
        };
        let Some(name) = comment.trim_start().strip_prefix("top:") else {
            continue;
        };
        let name = name.trim();
        if program.chips.iter().any(|chip| chip.name == name) {
            return Ok(name.to_string());
        }
        let col = (line.len() - line.trim_start().len()) as u32 + 1;
        return fail(
            Span::new(index as u32 + 1, col, line.len() as u32 + 1),
            format!("top chip '{name}' is not defined"),
        );
    }
    match program.chips.last() {
        Some(chip) => Ok(chip.name.clone()),
        None => fail(
            Span::new(1, 1, 2),
            "no chips defined; start with 'chip Name(a, b) -> out:'",
        ),
    }
}

fn static_eval(expr: &Expr, env: &HashMap<String, i128>) -> Option<i128> {
    match &expr.kind {
        ExprKind::Int(value) => Some(*value),
        ExprKind::Name(name) => env.get(name).copied(),
        ExprKind::Unary(UnOp::Neg, inner) => static_eval(inner, env)?.checked_neg(),
        ExprKind::Binary(op, lhs, rhs) => {
            int_binary(*op, static_eval(lhs, env)?, static_eval(rhs, env)?, expr.span).ok()
        }
        _ => None,
    }
}

fn globals_env(program: &Program) -> HashMap<String, i128> {
    let mut env = HashMap::new();
    for constant in &program.consts {
        if let Some(value) = static_eval(&constant.value, &env) {
            env.insert(constant.name.clone(), value);
        }
    }
    env
}

fn port_json(port: &Port, env: &HashMap<String, i128>) -> Json {
    let width = match &port.width {
        None => json!(1),
        Some(expr) => match static_eval(expr, env) {
            Some(value) => json!(value),
            None => json!(render(expr)),
        },
    };
    json!({"name": port.name, "width": width})
}

fn chip_json(chip: &ChipDef, globals: &HashMap<String, i128>) -> Json {
    let mut env = globals.clone();
    let mut params = Vec::new();
    for param in &chip.params {
        let default = param.default.as_ref().and_then(|expr| static_eval(expr, &env));
        if let Some(value) = default {
            env.insert(param.name.clone(), value);
        }
        params.push(json!({"name": param.name, "default": default}));
    }
    let inputs: Vec<Json> = chip.inputs.iter().map(|port| port_json(port, &env)).collect();
    let outputs: Vec<Json> = chip.outputs.iter().map(|port| port_json(port, &env)).collect();
    json!({"name": chip.name, "line": chip.span.line, "params": params, "inputs": inputs, "outputs": outputs})
}

pub fn chips_json(program: &Program) -> Vec<Json> {
    let globals = globals_env(program);
    program.chips.iter().map(|chip| chip_json(chip, &globals)).collect()
}

use super::builtins::range_params;
use super::expr::normalize_index;
use super::frame::{Frame, Wire};
use super::value::Value;
use super::{Elaborator, MAX_WIDTH, OPEN};
use crate::ast::{Expr, ExprKind, Stmt, StmtKind, Subscript};
use crate::design::Driver;
use crate::error::{Res, Span, fail};

enum Iteration {
    Range(i128, i128, i128),
    Values(Vec<Value>),
}

fn unpack(value: Value, count: usize, span: Span) -> Res<Vec<Value>> {
    let values: Vec<Value> = match value {
        Value::Tuple(items) => items.into_iter().map(|(_, item)| item).collect(),
        Value::List(items) => items,
        other => return fail(span, format!("cannot unpack {} into {count} targets", other.describe())),
    };
    if values.len() != count {
        return fail(
            span,
            format!("cannot unpack {} values into {count} targets", values.len()),
        );
    }
    Ok(values)
}

impl Elaborator<'_> {
    pub(super) fn exec_block(&mut self, frame: &mut Frame, body: &[Stmt]) -> Res<()> {
        for stmt in body {
            if frame.returned {
                break;
            }
            self.exec_stmt(frame, stmt)?;
        }
        Ok(())
    }

    fn exec_stmt(&mut self, frame: &mut Frame, stmt: &Stmt) -> Res<()> {
        self.charge(stmt.span)?;
        match &stmt.kind {
            StmtKind::Assign { target, value } => self.exec_assign(frame, target, value),
            StmtKind::Declare { name, width, value } => {
                self.exec_declare(frame, name, width.as_ref(), value.as_ref(), stmt.span)
            }
            StmtKind::Expr(expr) => self.eval(frame, expr).map(|_| ()),
            StmtKind::For { var, iter, body } => self.exec_for(frame, var, iter, body, stmt.span),
            StmtKind::If { branches, otherwise } => self.exec_if(frame, branches, otherwise),
            StmtKind::Assert { cond, msg } => self.exec_assert(frame, cond, msg.as_ref(), stmt.span),
            StmtKind::Return(value) => self.exec_return(frame, value, stmt.span),
            StmtKind::Pass => Ok(()),
        }
    }

    fn exec_assign(&mut self, frame: &mut Frame, target: &Expr, value: &Expr) -> Res<()> {
        let result = match (&target.kind, &value.kind) {
            (ExprKind::Name(name), ExprKind::Call { callee, args }) => {
                self.eval_call(frame, callee, args, value.span, Some(name))?
            }
            _ => self.eval(frame, value)?,
        };
        self.assign(frame, target, result)
    }

    fn assign(&mut self, frame: &mut Frame, target: &Expr, value: Value) -> Res<()> {
        match &target.kind {
            ExprKind::Name(name) => self.assign_name(frame, name, value, target.span),
            ExprKind::Index { base, items } => self.assign_bits(frame, base, items, value, target.span),
            ExprKind::Tuple(targets) => {
                let values = unpack(value, targets.len(), target.span)?;
                targets
                    .iter()
                    .zip(values)
                    .try_for_each(|(item, value)| self.assign(frame, item, value))
            }
            _ => fail(target.span, "cannot assign to this expression"),
        }
    }

    fn assign_name(&mut self, frame: &mut Frame, name: &str, value: Value, span: Span) -> Res<()> {
        if name == OPEN {
            return Ok(());
        }
        if let Some(wire) = frame.wires.get(name) {
            let width = wire.nets.len();
            return self.drive(frame, name, (0, width), value, span);
        }
        if frame.inputs.contains(name) {
            return fail(span, format!("cannot assign to input port '{name}'"));
        }
        if frame.params.contains(name) {
            return fail(span, format!("cannot assign to parameter '{name}'"));
        }
        if let Value::Bus(nets) = &value {
            self.name_node(frame, name, nets);
        }
        frame.bind(name, value);
        Ok(())
    }

    fn assign_bits(
        &mut self,
        frame: &mut Frame,
        base: &Expr,
        items: &[Subscript],
        value: Value,
        span: Span,
    ) -> Res<()> {
        let ExprKind::Name(name) = &base.kind else {
            return fail(span, "cannot assign to this expression");
        };
        let Some(width) = frame.wires.get(name).map(|wire| wire.nets.len()) else {
            let msg = format!(
                "cannot assign to bits of '{name}': it is not a wire; declare it first with '{name}: Wire[W]' or make it an output"
            );
            return fail(span, msg);
        };
        let range = match items {
            [Subscript::Single(expr)] => {
                let index = self.eval_int(frame, expr, "a bit index")?;
                let pos = normalize_index(index, width, expr.span)?;
                (pos, pos + 1)
            }
            [Subscript::Slice(lo, hi)] => self.slice_bounds(frame, lo.as_ref(), hi.as_ref(), width, span)?,
            _ => return fail(span, "expected a single bit index or slice"),
        };
        self.drive(frame, name, range, value, span)
    }

    fn drive(&mut self, frame: &mut Frame, name: &str, range: (usize, usize), value: Value, span: Span) -> Res<()> {
        let (lo, hi) = range;
        let full = frame.wires.get(name).is_some_and(|wire| wire.nets.len() == hi - lo);
        let label = if full {
            format!("'{name}'")
        } else {
            format!("'{name}[{lo}:{hi}]'")
        };
        let nets = self.coerce_bus(frame, value, hi - lo, span, &format!("when driving {label}"))?;
        let Some(wire) = frame.wires.get_mut(name) else {
            return fail(span, format!("'{name}' is not a wire"));
        };
        for (offset, &source) in nets.iter().enumerate() {
            let bit = lo + offset;
            let target = wire.nets[bit];
            if let Some(first) = wire.driven[bit] {
                let msg = format!(
                    "'{name}' bit {bit} is driven twice (first driven on line {})",
                    first.line
                );
                return fail(span, msg);
            }
            if self.design.resolve(source) == target {
                return fail(
                    span,
                    format!("'{name}' is driven by itself; a feedback loop needs at least one gate"),
                );
            }
            self.design.alias[target as usize] = source;
            wire.driven[bit] = Some(span);
        }
        if full {
            self.name_node(frame, name, &nets);
        }
        Ok(())
    }

    fn exec_declare(
        &mut self,
        frame: &mut Frame,
        name: &str,
        width: Option<&Expr>,
        value: Option<&Expr>,
        span: Span,
    ) -> Res<()> {
        if frame.scope.contains_key(name) {
            return fail(
                span,
                format!("'{name}' is already defined; declare wires before using the name"),
            );
        }
        let width = match width {
            Some(expr) => self.wire_width(frame, expr)?,
            None => 1,
        };
        let nets = self.new_nets(width, Driver::Undriven);
        frame.add_wire(
            name,
            Wire {
                nets,
                driven: vec![None; width],
                output: false,
                span,
            },
        );
        let Some(expr) = value else { return Ok(()) };
        let result = self.eval(frame, expr)?;
        self.drive(frame, name, (0, width), result, span)
    }

    fn wire_width(&mut self, frame: &mut Frame, expr: &Expr) -> Res<usize> {
        let width = self.eval_int(frame, expr, "a wire width")?;
        if !(1..=MAX_WIDTH as i128).contains(&width) {
            return fail(
                expr.span,
                format!("wire width must be between 1 and {MAX_WIDTH}, got {width}"),
            );
        }
        Ok(width as usize)
    }

    fn exec_for(&mut self, frame: &mut Frame, var: &str, iter: &Expr, body: &[Stmt], span: Span) -> Res<()> {
        if frame.wires.contains_key(var) || frame.inputs.contains(var) || frame.params.contains(var) {
            return fail(
                span,
                format!("loop variable '{var}' clashes with a port, wire or parameter"),
            );
        }
        match self.iteration(frame, iter)? {
            Iteration::Range(start, stop, step) => self.loop_range(frame, var, (start, stop, step), body, span),
            Iteration::Values(values) => {
                for value in values {
                    frame.bind(var, value);
                    self.charge(span)?;
                    self.exec_block(frame, body)?;
                    if frame.returned {
                        break;
                    }
                }
                Ok(())
            }
        }
    }

    fn loop_range(
        &mut self,
        frame: &mut Frame,
        var: &str,
        range: (i128, i128, i128),
        body: &[Stmt],
        span: Span,
    ) -> Res<()> {
        let (start, stop, step) = range;
        let mut current = start;
        while (step > 0 && current < stop) || (step < 0 && current > stop) {
            frame.bind(var, Value::Int(current));
            self.charge(span)?;
            self.exec_block(frame, body)?;
            if frame.returned {
                break;
            }
            let Some(next) = current.checked_add(step) else { break };
            current = next;
        }
        Ok(())
    }

    fn iteration(&mut self, frame: &mut Frame, iter: &Expr) -> Res<Iteration> {
        if let ExprKind::Call { callee, args } = &iter.kind
            && matches!(&callee.kind, ExprKind::Name(name) if name == "range" && !frame.scope.contains_key(name))
        {
            let mut numbers = Vec::new();
            for arg in args {
                numbers.push(self.eval_int(frame, &arg.value, "a range() argument")?);
            }
            let (start, stop, step) = range_params(&numbers, iter.span)?;
            return Ok(Iteration::Range(start, stop, step));
        }
        match self.eval(frame, iter)? {
            Value::List(items) => Ok(Iteration::Values(items)),
            Value::Tuple(items) => Ok(Iteration::Values(items.into_iter().map(|(_, item)| item).collect())),
            Value::Bus(nets) => Ok(Iteration::Values(
                nets.into_iter().map(|net| Value::Bus(vec![net])).collect(),
            )),
            other => fail(
                iter.span,
                format!("cannot iterate over {}; use range(n)", other.describe()),
            ),
        }
    }

    fn exec_if(&mut self, frame: &mut Frame, branches: &[(Expr, Vec<Stmt>)], otherwise: &[Stmt]) -> Res<()> {
        for (cond, body) in branches {
            if self.condition(frame, cond)? {
                return self.exec_block(frame, body);
            }
        }
        self.exec_block(frame, otherwise)
    }

    fn condition(&mut self, frame: &mut Frame, cond: &Expr) -> Res<bool> {
        match self.eval(frame, cond)? {
            Value::Int(number) => Ok(number != 0),
            Value::Str(text) => Ok(!text.is_empty()),
            Value::List(items) => Ok(!items.is_empty()),
            Value::Tuple(items) => Ok(!items.is_empty()),
            Value::Bus(_) => fail(
                cond.span,
                "this condition must be known at compile time; to choose between signals in hardware use 'a if sel else b'",
            ),
            other => fail(cond.span, format!("cannot use {} as a condition", other.describe())),
        }
    }

    fn exec_assert(&mut self, frame: &mut Frame, cond: &Expr, msg: Option<&Expr>, span: Span) -> Res<()> {
        if self.condition(frame, cond)? {
            return Ok(());
        }
        let text = match msg {
            Some(expr) => match self.eval(frame, expr)? {
                Value::Str(text) => text,
                Value::Int(number) => number.to_string(),
                other => other.describe(),
            },
            None => "condition is false".to_string(),
        };
        fail(span, format!("assertion failed: {text}"))
    }

    fn exec_return(&mut self, frame: &mut Frame, value: &Expr, span: Span) -> Res<()> {
        let result = self.eval(frame, value)?;
        let outputs = frame.outputs.clone();
        if let [single] = outputs.as_slice() {
            self.assign_name(frame, single, result, span)?;
        } else {
            let values = unpack(result, outputs.len(), span)?;
            for (name, item) in outputs.iter().zip(values) {
                self.assign_name(frame, name, item, span)?;
            }
        }
        frame.returned = true;
        Ok(())
    }
}

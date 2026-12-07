use super::builtins::BUILTINS;
use super::frame::Frame;
use super::ints::{int_binary, min_width};
use super::value::{ArgValue, ChipRef, ParamArg, Value};
use super::{Elaborator, OPEN, op_node};
use crate::ast::{Arg, BinOp, Expr, ExprKind, Subscript, UnOp};
use crate::design::{NamedNets, Op};
use crate::error::{Diag, Res, Span, fail};

fn named(name: &str, nets: &[u32]) -> NamedNets {
    NamedNets::new(name, nets.to_vec())
}

pub fn normalize_index(index: i128, len: usize, span: Span) -> Res<usize> {
    let adjusted = if index < 0 { index + len as i128 } else { index };
    if adjusted < 0 || adjusted >= len as i128 {
        return fail(span, format!("index {index} is out of range for width {len}"));
    }
    Ok(adjusted as usize)
}

fn levenshtein(left: &str, right: &str) -> usize {
    let right: Vec<char> = right.chars().collect();
    let mut previous: Vec<usize> = (0..=right.len()).collect();
    for (row, left_char) in left.chars().enumerate() {
        let mut current = vec![row + 1];
        for (col, right_char) in right.iter().enumerate() {
            let cost = usize::from(left_char != *right_char);
            current.push((previous[col] + cost).min(previous[col + 1] + 1).min(current[col] + 1));
        }
        previous = current;
    }
    previous[right.len()]
}

pub fn suggestion<'a>(name: &str, candidates: impl Iterator<Item = &'a str>) -> String {
    let best = candidates
        .map(|candidate| (levenshtein(name, candidate), candidate))
        .filter(|(distance, candidate)| *distance <= 2 && *distance < candidate.len().max(2))
        .min();
    match best {
        Some((_, candidate)) => format!("; did you mean '{candidate}'?"),
        None => String::new(),
    }
}

fn short_circuits(op: BinOp, value: i128) -> bool {
    (op == BinOp::And && value == 0) || (op == BinOp::Or && value != 0)
}

impl Elaborator<'_> {
    pub(super) fn eval(&mut self, frame: &mut Frame, expr: &Expr) -> Res<Value> {
        match &expr.kind {
            ExprKind::Int(value) => Ok(Value::Int(*value)),
            ExprKind::Str(text) => Ok(Value::Str(text.clone())),
            ExprKind::Name(name) => self.lookup(frame, name, expr.span),
            ExprKind::Tuple(items) => {
                let values = self.eval_items(frame, items)?;
                Ok(Value::Tuple(
                    values.into_iter().map(|value| (String::new(), value)).collect(),
                ))
            }
            ExprKind::List(items) => Ok(Value::List(self.eval_items(frame, items)?)),
            ExprKind::Unary(op, inner) => self.eval_unary(frame, *op, inner, expr.span),
            ExprKind::Binary(op, lhs, rhs) => self.eval_binary(frame, *op, lhs, rhs, expr.span),
            ExprKind::Ternary { then, cond, otherwise } => self.eval_ternary(frame, then, cond, otherwise, expr.span),
            ExprKind::Call { callee, args } => self.eval_call(frame, callee, args, expr.span, None),
            ExprKind::Index { base, items } => self.eval_index(frame, base, items, expr.span),
            ExprKind::Attr { base, name } => self.eval_attr(frame, base, name, expr.span),
        }
    }

    pub(super) fn eval_int(&mut self, frame: &mut Frame, expr: &Expr, what: &str) -> Res<i128> {
        match self.eval(frame, expr)? {
            Value::Int(value) => Ok(value),
            other => fail(
                expr.span,
                format!("{what} must be a compile-time integer, got {}", other.describe()),
            ),
        }
    }

    fn eval_items(&mut self, frame: &mut Frame, items: &[Expr]) -> Res<Vec<Value>> {
        items.iter().map(|item| self.eval(frame, item)).collect()
    }

    fn lookup(&mut self, frame: &Frame, name: &str, span: Span) -> Res<Value> {
        if let Some(value) = frame.scope.get(name) {
            return Ok(value.clone());
        }
        if name == OPEN {
            return Ok(Value::Open);
        }
        if let Some(value) = self.globals.get(name) {
            return Ok(Value::Int(*value));
        }
        if self.chips.contains_key(name) {
            return Ok(Value::Chip(ChipRef {
                name: name.to_string(),
                params: Vec::new(),
            }));
        }
        if BUILTINS.contains(&name) {
            return fail(
                span,
                format!("'{name}' is a builtin function; call it like {name}(...)"),
            );
        }
        let hint = self.name_hint(frame, name);
        fail(span, format!("unknown name '{name}'{hint}"))
    }

    pub(super) fn name_hint(&self, frame: &Frame, name: &str) -> String {
        let locals = frame.scope.keys().map(String::as_str);
        let globals = self.globals.keys().map(String::as_str);
        let chips = self.chips.keys().copied();
        suggestion(name, locals.chain(globals).chain(chips).chain(BUILTINS.iter().copied()))
    }

    fn eval_unary(&mut self, frame: &mut Frame, op: UnOp, inner: &Expr, span: Span) -> Res<Value> {
        let value = self.eval(frame, inner)?;
        match (op, value) {
            (UnOp::Pos, Value::Int(number)) => Ok(Value::Int(number)),
            (UnOp::Neg, Value::Int(number)) => number
                .checked_neg()
                .map(Value::Int)
                .ok_or_else(|| Diag::new(span, "integer overflow in negation")),
            (UnOp::Invert, Value::Int(number)) => Ok(Value::Int(!number)),
            (UnOp::Not, Value::Int(number)) => Ok(Value::Int((number == 0) as i128)),
            (UnOp::Pos, Value::Bus(nets)) => Ok(Value::Bus(nets)),
            (UnOp::Invert, Value::Bus(nets)) => Ok(Value::Bus(self.invert(frame, &nets, "~"))),
            (UnOp::Not, Value::Bus(nets)) if nets.len() == 1 => Ok(Value::Bus(self.invert(frame, &nets, "not"))),
            (UnOp::Not, Value::Bus(nets)) => fail(
                span,
                format!(
                    "'not' needs a 1-bit value, got {} bits; use '~' to invert every bit",
                    nets.len()
                ),
            ),
            (UnOp::Neg, Value::Bus(nets)) => Ok(Value::Bus(self.negate(frame, &nets))),
            (_, other) => fail(span, format!("cannot apply '{}' to {}", op.symbol(), other.describe())),
        }
    }

    fn invert(&mut self, frame: &Frame, nets: &[u32], label: &str) -> Vec<u32> {
        let out = self.map_unary(Op::Not, nets);
        self.record(
            frame,
            op_node("not", label, vec![named("a", nets)], vec![named("out", &out)]),
        );
        out
    }

    fn negate(&mut self, frame: &Frame, nets: &[u32]) -> Vec<u32> {
        let zeros: Vec<u32> = (0..nets.len()).map(|_| self.const_net(0)).collect();
        let out = self.sub_bus(&zeros, nets);
        self.record(
            frame,
            op_node("neg", "-", vec![named("a", nets)], vec![named("out", &out)]),
        );
        out
    }

    fn eval_binary(&mut self, frame: &mut Frame, op: BinOp, lhs: &Expr, rhs: &Expr, span: Span) -> Res<Value> {
        let left = self.eval(frame, lhs)?;
        if let Value::Int(number) = left
            && short_circuits(op, number)
        {
            return Ok(Value::Int(number));
        }
        let right = self.eval(frame, rhs)?;
        match (left, right) {
            (Value::Int(first), Value::Int(second)) => int_binary(op, first, second, span).map(Value::Int),
            (Value::List(mut first), Value::List(second)) if op == BinOp::Add => {
                first.extend(second);
                Ok(Value::List(first))
            }
            (left @ (Value::Int(_) | Value::Bus(_)), right @ (Value::Int(_) | Value::Bus(_))) => {
                self.bus_binary(frame, op, left, right, span)
            }
            (left, right) => fail(
                span,
                format!(
                    "cannot apply '{}' to {} and {}",
                    op.symbol(),
                    left.describe(),
                    right.describe()
                ),
            ),
        }
    }

    fn bus_binary(&mut self, frame: &Frame, op: BinOp, lhs: Value, rhs: Value, span: Span) -> Res<Value> {
        match op {
            BinOp::Shl | BinOp::Shr => self.shift(frame, op, lhs, rhs, span),
            BinOp::BitAnd | BinOp::BitOr | BinOp::BitXor | BinOp::And | BinOp::Or => {
                self.bitwise(frame, op, lhs, rhs, span)
            }
            BinOp::Add | BinOp::Sub => self.arith(frame, op, lhs, rhs, span),
            BinOp::Eq | BinOp::Ne | BinOp::Lt | BinOp::Le | BinOp::Gt | BinOp::Ge => {
                self.compare(frame, op, lhs, rhs, span)
            }
            _ => fail(
                span,
                format!("'{}' only works on compile-time integers, not on signals", op.symbol()),
            ),
        }
    }

    pub(super) fn sized_operands(
        &mut self,
        frame: &Frame,
        lhs: Value,
        rhs: Value,
        symbol: &str,
        span: Span,
        extend: bool,
    ) -> Res<(Vec<u32>, Vec<u32>)> {
        let width = match (&lhs, &rhs) {
            (Value::Bus(left), Value::Bus(right)) if left.len() != right.len() && !extend => {
                let msg = format!(
                    "width mismatch in '{symbol}': {} bits vs {} bits",
                    left.len(),
                    right.len()
                );
                return fail(span, msg);
            }
            (Value::Bus(left), Value::Bus(right)) => left.len().max(right.len()),
            (Value::Bus(bus), _) | (_, Value::Bus(bus)) => bus.len(),
            (Value::Int(left), Value::Int(right)) => min_width(*left).max(min_width(*right)),
            _ => 1,
        };
        let left = self.widen(frame, lhs, width, span)?;
        let right = self.widen(frame, rhs, width, span)?;
        Ok((left, right))
    }

    fn widen(&mut self, frame: &Frame, value: Value, width: usize, span: Span) -> Res<Vec<u32>> {
        match value {
            Value::Int(number) => self.int_bus(frame, number, width, span),
            Value::Open => Ok(self.open_bus(width)),
            Value::Bus(mut nets) => {
                while nets.len() < width {
                    nets.push(self.const_net(0));
                }
                Ok(nets)
            }
            other => fail(span, format!("expected a signal, got {}", other.describe())),
        }
    }

    fn bitwise(&mut self, frame: &Frame, op: BinOp, lhs: Value, rhs: Value, span: Span) -> Res<Value> {
        let (left, right) = self.sized_operands(frame, lhs, rhs, op.symbol(), span, false)?;
        let logical = matches!(op, BinOp::And | BinOp::Or);
        if logical && left.len() != 1 {
            let hint = if op == BinOp::And { "&" } else { "|" };
            let msg = format!(
                "'{}' needs 1-bit values, got {} bits; use '{hint}' for buses",
                op.symbol(),
                left.len()
            );
            return fail(span, msg);
        }
        let (gate, kind) = match op {
            BinOp::BitAnd | BinOp::And => (Op::And, "and"),
            BinOp::BitOr | BinOp::Or => (Op::Or, "or"),
            _ => (Op::Xor, "xor"),
        };
        let out = self.map_binary(gate, &left, &right);
        self.record_binary(frame, kind, op.symbol(), &left, &right, &out);
        Ok(Value::Bus(out))
    }

    fn record_binary(
        &mut self,
        frame: &Frame,
        kind: &'static str,
        label: &str,
        left: &[u32],
        right: &[u32],
        out: &[u32],
    ) {
        let node = op_node(
            kind,
            label,
            vec![named("a", left), named("b", right)],
            vec![named("out", out)],
        );
        self.record(frame, node);
    }

    fn arith(&mut self, frame: &Frame, op: BinOp, lhs: Value, rhs: Value, span: Span) -> Res<Value> {
        let (left, right) = self.sized_operands(frame, lhs, rhs, op.symbol(), span, true)?;
        let (out, kind) = if op == BinOp::Add {
            let zero = self.const_net(0);
            (self.add_bus(&left, &right, zero).0, "add")
        } else {
            (self.sub_bus(&left, &right), "sub")
        };
        self.record_binary(frame, kind, op.symbol(), &left, &right, &out);
        Ok(Value::Bus(out))
    }

    fn compare(&mut self, frame: &Frame, op: BinOp, lhs: Value, rhs: Value, span: Span) -> Res<Value> {
        let (left, right) = self.sized_operands(frame, lhs, rhs, op.symbol(), span, true)?;
        let out = match op {
            BinOp::Eq => self.equal_bus(&left, &right),
            BinOp::Ne => {
                let equal = self.equal_bus(&left, &right);
                self.gate(Op::Not, [equal, equal, equal])
            }
            BinOp::Lt => self.less_than(&left, &right),
            BinOp::Gt => self.less_than(&right, &left),
            BinOp::Le => {
                let greater = self.less_than(&right, &left);
                self.gate(Op::Not, [greater, greater, greater])
            }
            _ => {
                let less = self.less_than(&left, &right);
                self.gate(Op::Not, [less, less, less])
            }
        };
        let kind = if matches!(op, BinOp::Eq | BinOp::Ne) {
            "eq"
        } else {
            "cmp"
        };
        self.record_binary(frame, kind, op.symbol(), &left, &right, &[out]);
        Ok(Value::Bus(vec![out]))
    }

    fn shift(&mut self, frame: &Frame, op: BinOp, lhs: Value, rhs: Value, span: Span) -> Res<Value> {
        let Value::Int(amount) = rhs else {
            return fail(
                span,
                "shift amount must be a compile-time integer (shifting by a signal is not supported)",
            );
        };
        let Value::Bus(nets) = lhs else {
            return fail(span, "cannot shift an integer by a signal");
        };
        if amount < 0 {
            return fail(span, format!("negative shift amount {amount}"));
        }
        let width = nets.len();
        let amount = amount.min(width as i128) as usize;
        let left = op == BinOp::Shl;
        let out: Vec<u32> = (0..width)
            .map(|i| {
                let source = if left {
                    i.checked_sub(amount)
                } else {
                    Some(i + amount).filter(|pos| *pos < width)
                };
                match source {
                    Some(pos) => self.alias_net(nets[pos]),
                    None => self.const_net(0),
                }
            })
            .collect();
        let (kind, symbol) = if left { ("shl", "<<") } else { ("shr", ">>") };
        let label = format!("{symbol} {amount}");
        self.record(
            frame,
            op_node(kind, &label, vec![named("a", &nets)], vec![named("out", &out)]),
        );
        Ok(Value::Bus(out))
    }

    fn eval_ternary(
        &mut self,
        frame: &mut Frame,
        then: &Expr,
        cond: &Expr,
        otherwise: &Expr,
        span: Span,
    ) -> Res<Value> {
        match self.eval(frame, cond)? {
            Value::Int(number) => self.eval(frame, if number != 0 { then } else { otherwise }),
            Value::Bus(nets) if nets.len() == 1 => self.mux(frame, nets[0], then, otherwise, span),
            Value::Bus(nets) => fail(cond.span, format!("mux select must be 1 bit, got {} bits", nets.len())),
            other => fail(
                cond.span,
                format!(
                    "condition must be an integer or a 1-bit signal, got {}",
                    other.describe()
                ),
            ),
        }
    }

    fn mux(&mut self, frame: &mut Frame, sel: u32, then: &Expr, otherwise: &Expr, span: Span) -> Res<Value> {
        let then_value = self.eval(frame, then)?;
        let else_value = self.eval(frame, otherwise)?;
        let (yes, no) = self.sized_operands(frame, then_value, else_value, "mux", span, false)?;
        let out = self.mux_bus(sel, &yes, &no);
        let inputs = vec![named("sel", &[sel]), named("then", &yes), named("else", &no)];
        self.record(frame, op_node("mux", "mux", inputs, vec![named("out", &out)]));
        Ok(Value::Bus(out))
    }

    fn eval_index(&mut self, frame: &mut Frame, base: &Expr, items: &[Subscript], span: Span) -> Res<Value> {
        if let Some(chip) = self.chip_name_of(frame, base) {
            return self.chip_with_params(frame, chip, items, span).map(Value::Chip);
        }
        let value = self.eval(frame, base)?;
        let [item] = items else {
            return fail(span, "expected a single index or slice");
        };
        match item {
            Subscript::Single(index) => self.index_value(frame, value, index),
            Subscript::Slice(lo, hi) => self.slice_value(frame, value, lo.as_ref(), hi.as_ref(), span),
            Subscript::Keyword(..) => fail(span, "keyword items are only allowed in chip parameters like Add[N=8]"),
        }
    }

    fn chip_name_of(&self, frame: &Frame, expr: &Expr) -> Option<String> {
        match &expr.kind {
            ExprKind::Name(name) if !frame.scope.contains_key(name) && self.chips.contains_key(name.as_str()) => {
                Some(name.clone())
            }
            _ => None,
        }
    }

    fn chip_with_params(&mut self, frame: &mut Frame, name: String, items: &[Subscript], span: Span) -> Res<ChipRef> {
        let mut params = Vec::new();
        for item in items {
            let (param, expr) = match item {
                Subscript::Single(expr) => (None, expr),
                Subscript::Keyword(param, expr) => (Some(param.clone()), expr),
                Subscript::Slice(..) => return fail(span, "slices are not valid chip parameters"),
            };
            let value = self.eval_int(frame, expr, "a chip parameter")?;
            params.push(ParamArg {
                name: param,
                value,
                span: expr.span,
            });
        }
        Ok(ChipRef { name, params })
    }

    fn index_value(&mut self, frame: &mut Frame, value: Value, index_expr: &Expr) -> Res<Value> {
        let index = self.eval_int(frame, index_expr, "an index")?;
        let span = index_expr.span;
        match value {
            Value::Bus(nets) => Ok(Value::Bus(vec![nets[normalize_index(index, nets.len(), span)?]])),
            Value::Tuple(mut items) => {
                let pos = normalize_index(index, items.len(), span)?;
                Ok(items.swap_remove(pos).1)
            }
            Value::List(mut items) => {
                let pos = normalize_index(index, items.len(), span)?;
                Ok(items.swap_remove(pos))
            }
            Value::Int(number) if (0..127).contains(&index) => Ok(Value::Int((number >> index) & 1)),
            other => fail(span, format!("cannot index {} with {index}", other.describe())),
        }
    }

    pub(super) fn slice_bounds(
        &mut self,
        frame: &mut Frame,
        lo: Option<&Expr>,
        hi: Option<&Expr>,
        len: usize,
        span: Span,
    ) -> Res<(usize, usize)> {
        let lo_value = match lo {
            Some(expr) => self.eval_int(frame, expr, "a slice bound")?,
            None => 0,
        };
        let hi_value = match hi {
            Some(expr) => self.eval_int(frame, expr, "a slice bound")?,
            None => len as i128,
        };
        let normalize = |bound: i128| if bound < 0 { bound + len as i128 } else { bound };
        let (start, end) = (normalize(lo_value), normalize(hi_value));
        if start < 0 || end > len as i128 || start >= end {
            let msg = format!("slice [{lo_value}:{hi_value}] is empty or out of range for width {len}");
            return fail(span, msg);
        }
        Ok((start as usize, end as usize))
    }

    fn slice_value(
        &mut self,
        frame: &mut Frame,
        value: Value,
        lo: Option<&Expr>,
        hi: Option<&Expr>,
        span: Span,
    ) -> Res<Value> {
        match value {
            Value::Bus(nets) => {
                let (start, end) = self.slice_bounds(frame, lo, hi, nets.len(), span)?;
                Ok(Value::Bus(nets[start..end].to_vec()))
            }
            Value::List(items) => {
                let (start, end) = self.slice_bounds(frame, lo, hi, items.len(), span)?;
                Ok(Value::List(items[start..end].to_vec()))
            }
            other => fail(span, format!("cannot slice {}", other.describe())),
        }
    }

    fn eval_attr(&mut self, frame: &mut Frame, base: &Expr, name: &str, span: Span) -> Res<Value> {
        let value = self.eval(frame, base)?;
        let Value::Tuple(fields) = value else {
            return fail(span, format!("{} has no attribute '{name}'", value.describe()));
        };
        let available: Vec<String> = fields.iter().map(|(field, _)| field.clone()).collect();
        match fields.into_iter().find(|(field, _)| field == name) {
            Some((_, found)) => Ok(found),
            None => fail(
                span,
                format!("no output named '{name}'; available: {}", available.join(", ")),
            ),
        }
    }

    pub(super) fn eval_call(
        &mut self,
        frame: &mut Frame,
        callee: &Expr,
        args: &[Arg],
        span: Span,
        bind_name: Option<&str>,
    ) -> Res<Value> {
        if let ExprKind::Name(name) = &callee.kind
            && !frame.scope.contains_key(name)
            && !self.chips.contains_key(name.as_str())
        {
            return self.call_builtin(frame, name, args, span, callee.span);
        }
        let target = self.eval(frame, callee)?;
        let Value::Chip(chip) = target else {
            return fail(callee.span, format!("{} is not callable", target.describe()));
        };
        let values = self.eval_args(frame, args)?;
        self.instantiate(frame, chip, values, span, bind_name)
    }

    pub(super) fn eval_args(&mut self, frame: &mut Frame, args: &[Arg]) -> Res<Vec<ArgValue>> {
        args.iter()
            .map(|arg| {
                let value = self.eval(frame, &arg.value)?;
                Ok(ArgValue {
                    name: arg.name.clone(),
                    value,
                    span: arg.value.span,
                })
            })
            .collect()
    }
}

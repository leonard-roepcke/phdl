use super::frame::Frame;
use super::ints::{clog2, fits, min_width, to_bits};
use super::value::{ArgValue, Value};
use super::{Elaborator, MAX_ADDR_BITS, MAX_MEM_BITS, MAX_WIDTH, op_node};
use crate::ast::Arg;
use crate::design::{Driver, Memory, NO_NET, NamedNets, Op, RegBit};
use crate::error::{Diag, Res, Span, fail};

pub const BUILTINS: &[&str] = &[
    "nand",
    "nor",
    "and_",
    "or_",
    "xor",
    "xnor",
    "not_",
    "buf",
    "reg",
    "ram",
    "rom",
    "cat",
    "rep",
    "len",
    "zext",
    "sext",
    "reduce_and",
    "reduce_or",
    "reduce_xor",
    "range",
    "min",
    "max",
    "abs",
    "clog2",
];

const MAX_RANGE_ITEMS: i128 = 1_000_000;

type Slots = Vec<Option<ArgValue>>;

fn input_name(index: usize) -> String {
    if index < 26 {
        ((b'a' + index as u8) as char).to_string()
    } else {
        format!("in{index}")
    }
}

fn named(name: &str, nets: &[u32]) -> NamedNets {
    NamedNets::new(name, nets.to_vec())
}

pub fn bind_args(values: Vec<ArgValue>, names: &[&str], required: usize, func: &str, span: Span) -> Res<Slots> {
    let mut slots: Slots = (0..names.len()).map(|_| None).collect();
    let mut position = 0;
    for arg in values {
        let slot = match &arg.name {
            Some(name) => names.iter().position(|candidate| candidate == name).ok_or_else(|| {
                Diag::new(
                    arg.span,
                    format!(
                        "{func} has no argument named '{name}'; expected one of: {}",
                        names.join(", ")
                    ),
                )
            })?,
            None => {
                position += 1;
                if position > names.len() {
                    return fail(arg.span, format!("{func} takes at most {} arguments", names.len()));
                }
                position - 1
            }
        };
        if slots[slot].is_some() {
            return fail(arg.span, format!("argument '{}' of {func} is given twice", names[slot]));
        }
        slots[slot] = Some(arg);
    }
    if let Some(missing) = (0..required).find(|&i| slots[i].is_none()) {
        return fail(span, format!("{func} is missing argument '{}'", names[missing]));
    }
    Ok(slots)
}

fn take(slots: &mut Slots, index: usize, span: Span) -> Res<ArgValue> {
    slots[index].take().ok_or_else(|| Diag::new(span, "missing argument"))
}

fn expect_int(arg: &ArgValue, what: &str) -> Res<i128> {
    match arg.value {
        Value::Int(number) => Ok(number),
        ref other => fail(
            arg.span,
            format!("{what} must be a compile-time integer, got {}", other.describe()),
        ),
    }
}

fn expect_width(arg: &ArgValue, what: &str) -> Res<usize> {
    let width = expect_int(arg, what)?;
    if !(1..=MAX_WIDTH as i128).contains(&width) {
        return fail(
            arg.span,
            format!("{what} must be between 1 and {MAX_WIDTH}, got {width}"),
        );
    }
    Ok(width as usize)
}

fn int_args(values: &[ArgValue], func: &str) -> Res<Vec<i128>> {
    let items: Vec<&ArgValue> = values.iter().collect();
    if let [single] = items.as_slice()
        && let Value::List(list) = &single.value
    {
        return list
            .iter()
            .map(|value| match value {
                Value::Int(number) => Ok(*number),
                other => fail(
                    single.span,
                    format!("{func}() needs integers, got {}", other.describe()),
                ),
            })
            .collect();
    }
    values
        .iter()
        .map(|arg| expect_int(arg, &format!("argument of {func}()")))
        .collect()
}

pub fn range_params(values: &[i128], span: Span) -> Res<(i128, i128, i128)> {
    let (start, stop, step) = match values {
        [stop] => (0, *stop, 1),
        [start, stop] => (*start, *stop, 1),
        [start, stop, step] => (*start, *stop, *step),
        _ => return fail(span, "range() takes 1 to 3 integer arguments"),
    };
    if step == 0 {
        return fail(span, "range() step must not be zero");
    }
    Ok((start, stop, step))
}

fn range_list(values: &[ArgValue], span: Span) -> Res<Value> {
    let (start, stop, step) = range_params(&int_args(values, "range")?, span)?;
    let span_len = if step > 0 {
        stop.saturating_sub(start)
    } else {
        start.saturating_sub(stop)
    };
    let stride = step.checked_abs().unwrap_or(i128::MAX);
    let count = span_len.saturating_add(stride - 1) / stride;
    if count > MAX_RANGE_ITEMS {
        return fail(
            span,
            format!("range() would produce {count} items (limit {MAX_RANGE_ITEMS})"),
        );
    }
    let items = (0..count.max(0)).map(|i| Value::Int(start + i * step)).collect();
    Ok(Value::List(items))
}

fn gate_ops(name: &str) -> (Op, Op, bool) {
    match name {
        "nand" => (Op::Nand, Op::And, true),
        "nor" => (Op::Nor, Op::Or, true),
        "and_" => (Op::And, Op::And, false),
        "or_" => (Op::Or, Op::Or, false),
        "xor" => (Op::Xor, Op::Xor, false),
        _ => (Op::Xnor, Op::Xor, true),
    }
}

impl Elaborator<'_> {
    pub(super) fn call_builtin(
        &mut self,
        frame: &mut Frame,
        name: &str,
        args: &[Arg],
        span: Span,
        callee: Span,
    ) -> Res<Value> {
        if !BUILTINS.contains(&name) {
            let hint = self.name_hint(frame, name);
            return fail(callee, format!("unknown function or chip '{name}'{hint}"));
        }
        let values = self.eval_args(frame, args)?;
        match name {
            "nand" | "nor" | "and_" | "or_" | "xor" | "xnor" => self.builtin_gate(frame, name, values, span),
            "not_" | "buf" => self.builtin_unary_gate(frame, name, values, span),
            "reg" => self.builtin_reg(frame, values, span),
            "ram" => self.builtin_ram(frame, values, span),
            "rom" => self.builtin_rom(frame, values, span),
            "cat" => self.builtin_cat(values, span),
            "rep" => self.builtin_rep(values, span),
            "len" => builtin_len(values, span),
            "zext" | "sext" => self.builtin_extend(frame, name, values, span),
            "reduce_and" | "reduce_or" | "reduce_xor" => self.builtin_reduce(frame, name, values, span),
            "range" => range_list(&values, span),
            _ => builtin_int_function(name, &values, span),
        }
    }

    fn builtin_gate(&mut self, frame: &Frame, name: &str, values: Vec<ArgValue>, span: Span) -> Res<Value> {
        if values.len() < 2 {
            return fail(span, format!("{name}() needs at least 2 inputs"));
        }
        if let Some(arg) = values.iter().find(|arg| arg.name.is_some()) {
            return fail(arg.span, format!("{name}() takes positional inputs only"));
        }
        let width = values.iter().find_map(|arg| arg.value.bus_width()).unwrap_or(1);
        let mut inputs = Vec::new();
        for (index, arg) in values.into_iter().enumerate() {
            let what = format!("for input {} of {name}()", index + 1);
            inputs.push(self.coerce_bus(frame, arg.value, width, arg.span, &what)?);
        }
        let out = self.gate_tree(name, &inputs);
        let ports = inputs
            .iter()
            .enumerate()
            .map(|(i, nets)| named(&input_name(i), nets))
            .collect();
        let mut node = op_node("gate", name, ports, vec![named("out", &out)]);
        node.label = name.to_string();
        self.record(frame, node);
        Ok(Value::Bus(out))
    }

    fn gate_tree(&mut self, name: &str, inputs: &[Vec<u32>]) -> Vec<u32> {
        let (direct, base, invert) = gate_ops(name);
        if let [first, second] = inputs {
            return self.map_binary(direct, first, second);
        }
        (0..inputs[0].len())
            .map(|bit| {
                let column: Vec<u32> = inputs.iter().map(|bus| bus[bit]).collect();
                let reduced = self.reduce(base, &column);
                if invert {
                    self.gate(Op::Not, [reduced, reduced, reduced])
                } else {
                    reduced
                }
            })
            .collect()
    }

    fn builtin_unary_gate(&mut self, frame: &Frame, name: &str, values: Vec<ArgValue>, span: Span) -> Res<Value> {
        let mut slots = bind_args(values, &["a"], 1, &format!("{name}()"), span)?;
        let arg = take(&mut slots, 0, span)?;
        let width = arg.value.bus_width().unwrap_or(1);
        let nets = self.coerce_bus(frame, arg.value, width, arg.span, &format!("for {name}()"))?;
        let op = if name == "buf" { Op::Buf } else { Op::Not };
        let out = self.map_unary(op, &nets);
        self.record(
            frame,
            op_node("gate", name, vec![named("a", &nets)], vec![named("out", &out)]),
        );
        Ok(Value::Bus(out))
    }

    fn builtin_reg(&mut self, frame: &Frame, values: Vec<ArgValue>, span: Span) -> Res<Value> {
        let mut slots = bind_args(values, &["d", "init", "en"], 1, "reg()", span)?;
        let data_arg = take(&mut slots, 0, span)?;
        let data = self.expect_bus(data_arg.value, data_arg.span, "reg() input 'd'")?;
        let init = match slots[1].take() {
            Some(arg) => (expect_int(&arg, "reg() 'init'")?, arg.span),
            None => (0, span),
        };
        if !fits(init.0, data.len()) {
            return fail(
                init.1,
                format!("reg() init value {} does not fit in {} bits", init.0, data.len()),
            );
        }
        let explicit_en = slots[2].is_some();
        let en = match slots[2].take() {
            Some(arg) => self.coerce_bus(frame, arg.value, 1, arg.span, "for reg() 'en'")?[0],
            None => self.const_net(1),
        };
        let outs = self.make_reg(&data, en, init.0);
        let mut inputs = vec![named("d", &data)];
        if explicit_en {
            inputs.push(named("en", &[en]));
        }
        let label = if init.0 == 0 {
            "reg".to_string()
        } else {
            format!("reg init={}", init.0)
        };
        let mut node = op_node("reg", "reg", inputs, vec![named("q", &outs)]);
        node.label = label;
        self.record(frame, node);
        Ok(Value::Bus(outs))
    }

    fn make_reg(&mut self, data: &[u32], enable: u32, init: i128) -> Vec<u32> {
        let bits = to_bits(init, data.len());
        let mut outs = Vec::with_capacity(data.len());
        for (&input, bit) in data.iter().zip(bits) {
            let out = self.new_net(Driver::Reg);
            self.design.regs.push(RegBit {
                data: input,
                enable,
                out,
                init: bit,
            });
            self.reg_nets.insert(out);
            outs.push(out);
        }
        outs
    }

    fn address(&self, arg: ArgValue, func: &str) -> Res<Vec<u32>> {
        let span = arg.span;
        let addr = self.expect_bus(arg.value, span, &format!("{func} 'addr'"))?;
        if addr.len() > MAX_ADDR_BITS {
            return fail(
                span,
                format!("{func} address is {} bits wide (limit {MAX_ADDR_BITS})", addr.len()),
            );
        }
        Ok(addr)
    }

    fn builtin_ram(&mut self, frame: &Frame, values: Vec<ArgValue>, span: Span) -> Res<Value> {
        let mut slots = bind_args(values, &["addr", "din", "we"], 3, "ram()", span)?;
        let addr = self.address(take(&mut slots, 0, span)?, "ram()")?;
        let din_arg = take(&mut slots, 1, span)?;
        let din = self.expect_bus(din_arg.value, din_arg.span, "ram() 'din'")?;
        let we_arg = take(&mut slots, 2, span)?;
        let we = self.coerce_bus(frame, we_arg.value, 1, we_arg.span, "for ram() 'we'")?[0];
        let rows = 1usize << addr.len();
        if rows * din.len() > MAX_MEM_BITS {
            return fail(
                span,
                format!(
                    "ram of {rows}x{} bits is too large (limit {MAX_MEM_BITS} bits)",
                    din.len()
                ),
            );
        }
        let dout = self.new_nets(din.len(), Driver::Memory);
        let memory = Memory {
            addr: addr.clone(),
            din: din.clone(),
            we,
            dout: dout.clone(),
            rows,
            init: Vec::new(),
            writable: true,
        };
        self.design.memories.push(memory);
        let inputs = vec![named("addr", &addr), named("din", &din), named("we", &[we])];
        let mut node = op_node("ram", "ram", inputs, vec![named("dout", &dout)]);
        node.label = format!("ram {rows}x{}", din.len());
        self.record(frame, node);
        Ok(Value::Bus(dout))
    }

    fn rom_data(arg: &ArgValue) -> Res<Vec<i128>> {
        let items = match &arg.value {
            Value::List(items) => items.clone(),
            Value::Tuple(items) => items.iter().map(|(_, value)| value.clone()).collect(),
            other => {
                return fail(
                    arg.span,
                    format!("rom() data must be a list of integers, got {}", other.describe()),
                );
            }
        };
        items
            .iter()
            .map(|item| match item {
                Value::Int(number) => Ok(*number),
                other => fail(
                    arg.span,
                    format!("rom() data must contain only integers, found {}", other.describe()),
                ),
            })
            .collect()
    }

    fn builtin_rom(&mut self, frame: &Frame, values: Vec<ArgValue>, span: Span) -> Res<Value> {
        let mut slots = bind_args(values, &["addr", "data", "width"], 2, "rom()", span)?;
        let addr = self.address(take(&mut slots, 0, span)?, "rom()")?;
        let data_arg = take(&mut slots, 1, span)?;
        let data = Self::rom_data(&data_arg)?;
        let width = match slots[2].take() {
            Some(arg) => expect_width(&arg, "rom() 'width'")?,
            None => data.iter().map(|value| min_width(*value)).max().unwrap_or(1),
        };
        let depth = 1usize << addr.len();
        if data.len() > depth {
            let msg = format!(
                "rom() has {} entries but a {}-bit address reaches only {depth}",
                data.len(),
                addr.len()
            );
            return fail(data_arg.span, msg);
        }
        if data.len() * width > MAX_MEM_BITS {
            return fail(span, "rom() is too large");
        }
        if let Some(bad) = data.iter().find(|value| !fits(**value, width)) {
            return fail(data_arg.span, format!("rom() value {bad} does not fit in {width} bits"));
        }
        let init: Vec<u8> = data.iter().flat_map(|value| to_bits(*value, width)).collect();
        let dout = self.new_nets(width, Driver::Memory);
        let memory = Memory {
            addr: addr.clone(),
            din: Vec::new(),
            we: NO_NET,
            dout: dout.clone(),
            rows: data.len(),
            init,
            writable: false,
        };
        self.design.memories.push(memory);
        let mut node = op_node("rom", "rom", vec![named("addr", &addr)], vec![named("dout", &dout)]);
        node.label = format!("rom {}x{width}", data.len());
        self.record(frame, node);
        Ok(Value::Bus(dout))
    }

    fn builtin_cat(&mut self, values: Vec<ArgValue>, span: Span) -> Res<Value> {
        if values.is_empty() {
            return fail(span, "cat() needs at least one argument");
        }
        let mut nets = Vec::new();
        for arg in values {
            nets.extend(self.expect_bus(arg.value, arg.span, "cat() argument")?);
        }
        if nets.len() > MAX_WIDTH {
            return fail(
                span,
                format!("cat() result is {} bits wide (limit {MAX_WIDTH})", nets.len()),
            );
        }
        Ok(Value::Bus(nets))
    }

    fn builtin_rep(&mut self, values: Vec<ArgValue>, span: Span) -> Res<Value> {
        let mut slots = bind_args(values, &["x", "n"], 2, "rep()", span)?;
        let x_arg = take(&mut slots, 0, span)?;
        let nets = self.expect_bus(x_arg.value, x_arg.span, "rep() argument 'x'")?;
        let count_arg = take(&mut slots, 1, span)?;
        let count = expect_int(&count_arg, "rep() count")?;
        if count < 1 || count.saturating_mul(nets.len() as i128) > MAX_WIDTH as i128 {
            return fail(count_arg.span, format!("rep() count {count} gives an invalid width"));
        }
        Ok(Value::Bus(
            nets.iter().copied().cycle().take(nets.len() * count as usize).collect(),
        ))
    }

    fn builtin_extend(&mut self, frame: &Frame, name: &str, values: Vec<ArgValue>, span: Span) -> Res<Value> {
        let func = format!("{name}()");
        let mut slots = bind_args(values, &["x", "width"], 2, &func, span)?;
        let x_arg = take(&mut slots, 0, span)?;
        let width = expect_width(&take(&mut slots, 1, span)?, &format!("{func} width"))?;
        let nets = match x_arg.value {
            Value::Int(number) => return self.int_bus(frame, number, width, x_arg.span).map(Value::Bus),
            other => self.expect_bus(other, x_arg.span, &format!("{func} argument"))?,
        };
        if width < nets.len() {
            return fail(
                span,
                format!(
                    "{func} target width {width} is smaller than the input width {}",
                    nets.len()
                ),
            );
        }
        let mut out = nets.clone();
        let msb = nets[nets.len() - 1];
        while out.len() < width {
            out.push(if name == "sext" { msb } else { self.const_net(0) });
        }
        Ok(Value::Bus(out))
    }

    fn builtin_reduce(&mut self, frame: &Frame, name: &str, values: Vec<ArgValue>, span: Span) -> Res<Value> {
        let func = format!("{name}()");
        let mut slots = bind_args(values, &["x"], 1, &func, span)?;
        let arg = take(&mut slots, 0, span)?;
        let nets = self.expect_bus(arg.value, arg.span, &func)?;
        let (op, symbol) = match name {
            "reduce_and" => (Op::And, "&/"),
            "reduce_or" => (Op::Or, "|/"),
            _ => (Op::Xor, "^/"),
        };
        let out = if nets.len() == 1 {
            self.alias_net(nets[0])
        } else {
            self.reduce(op, &nets)
        };
        self.record(
            frame,
            op_node("reduce", symbol, vec![named("a", &nets)], vec![named("out", &[out])]),
        );
        Ok(Value::Bus(vec![out]))
    }
}

fn builtin_len(values: Vec<ArgValue>, span: Span) -> Res<Value> {
    let [arg] = values.as_slice() else {
        return fail(span, "len() takes exactly one argument");
    };
    let length = match &arg.value {
        Value::Bus(nets) => nets.len(),
        Value::Tuple(items) => items.len(),
        Value::List(items) => items.len(),
        Value::Str(text) => text.chars().count(),
        other => return fail(arg.span, format!("len() of {} is not defined", other.describe())),
    };
    Ok(Value::Int(length as i128))
}

fn builtin_int_function(name: &str, values: &[ArgValue], span: Span) -> Res<Value> {
    let numbers = int_args(values, name)?;
    let result = match name {
        "min" => numbers.iter().copied().min(),
        "max" => numbers.iter().copied().max(),
        "abs" if numbers.len() == 1 => numbers[0].checked_abs(),
        "clog2" if numbers.len() == 1 && numbers[0] >= 1 => Some(clog2(numbers[0])),
        _ => None,
    };
    result
        .map(Value::Int)
        .ok_or_else(|| Diag::new(span, format!("invalid arguments for {name}()")))
}

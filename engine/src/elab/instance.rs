use super::builtins::bind_args;
use super::frame::{Frame, Wire};
use super::value::{ArgValue, ChipRef, ParamArg, Value};
use super::{Elaborator, MAX_DEPTH, MAX_WIDTH};
use crate::ast::{ChipDef, ExprKind, Port};
use crate::design::{Driver, GraphItem, Instance, NamedNets};
use crate::error::{Diag, Res, Span, fail};

type Params = Vec<(String, i128)>;

fn join_path(parent: &str, label: &str) -> String {
    if parent.is_empty() {
        label.to_string()
    } else {
        format!("{parent}/{label}")
    }
}

fn param_frame(params: &Params) -> Frame {
    let mut frame = Frame::new(String::new(), 0);
    for (name, value) in params {
        frame.bind(name, Value::Int(*value));
    }
    frame
}

fn is_clock(name: &str, width: usize) -> bool {
    width == 1 && (name == "clk" || name == "clock")
}

fn explicit_params(chip: &ChipDef, explicit: &[ParamArg]) -> Res<Vec<Option<i128>>> {
    let mut bound = vec![None; chip.params.len()];
    for (position, param) in explicit.iter().enumerate() {
        let index = match &param.name {
            Some(name) => chip
                .params
                .iter()
                .position(|candidate| &candidate.name == name)
                .ok_or_else(|| {
                    Diag::new(
                        param.span,
                        format!("chip '{}' has no parameter named '{name}'", chip.name),
                    )
                })?,
            None if position < chip.params.len() => position,
            None => {
                let msg = format!("chip '{}' takes {} parameter(s)", chip.name, chip.params.len());
                return fail(param.span, msg);
            }
        };
        if bound[index].is_some() {
            return fail(
                param.span,
                format!("parameter '{}' is given twice", chip.params[index].name),
            );
        }
        bound[index] = Some(param.value);
    }
    Ok(bound)
}

fn infer_params(chip: &ChipDef, actuals: &[ArgValue], mut bound: Vec<Option<i128>>) -> Vec<Option<i128>> {
    for (port, arg) in chip.inputs.iter().zip(actuals) {
        let Some(ExprKind::Name(param)) = port.width.as_ref().map(|width| &width.kind) else {
            continue;
        };
        let Some(index) = chip.params.iter().position(|candidate| &candidate.name == param) else {
            continue;
        };
        if let (None, Value::Bus(nets)) = (bound[index], &arg.value) {
            bound[index] = Some(nets.len() as i128);
        }
    }
    bound
}

impl<'p> Elaborator<'p> {
    pub(super) fn run_top(&mut self, chip: &'p ChipDef) -> Res<Frame> {
        if let Some(param) = chip.params.iter().find(|param| param.default.is_none()) {
            let msg = format!(
                "top chip '{}' has parameter '{}' without a default value",
                chip.name, param.name
            );
            return fail(param.span, msg);
        }
        self.design.top = chip.name.clone();
        let params = self.complete_params(chip, vec![None; chip.params.len()], chip.span)?;
        self.run_chip(chip, &params, None, String::new(), chip.name.clone())
    }

    pub(super) fn instantiate(
        &mut self,
        frame: &mut Frame,
        chip_ref: ChipRef,
        args: Vec<ArgValue>,
        span: Span,
        bind_name: Option<&str>,
    ) -> Res<Value> {
        let chip = self.chips[chip_ref.name.as_str()];
        let names: Vec<&str> = chip.inputs.iter().map(|port| port.name.as_str()).collect();
        let actuals: Vec<ArgValue> = bind_args(args, &names, names.len(), &chip.name, span)?
            .into_iter()
            .flatten()
            .collect();
        let bound = infer_params(chip, &actuals, explicit_params(chip, &chip_ref.params)?);
        let params = self.complete_params(chip, bound, span)?;
        let nets = self.coerce_inputs(frame, chip, &params, actuals)?;
        let label = frame.child_label(&chip.name, bind_name);
        let path = join_path(&frame.path, &label);
        self.used_chips.insert(chip.name.clone());
        let child = self
            .run_chip(chip, &params, Some(nets), path.clone(), label)
            .map_err(|diag| self.locate(diag, &path))?;
        self.design.instances[frame.instance]
            .items
            .push(GraphItem::Child(child.instance));
        Ok(outputs_value(chip, &child))
    }

    fn complete_params(&mut self, chip: &ChipDef, bound: Vec<Option<i128>>, span: Span) -> Res<Params> {
        let mut params = Params::new();
        for (param, value) in chip.params.iter().zip(bound) {
            let resolved = match (value, &param.default) {
                (Some(number), _) => number,
                (None, Some(default)) => self.eval_int(&mut param_frame(&params), default, "a parameter default")?,
                (None, None) => {
                    let msg = format!(
                        "cannot infer parameter '{0}' of {1}; pass it explicitly, e.g. {1}[{0}=8](...)",
                        param.name, chip.name
                    );
                    return fail(span, msg);
                }
            };
            params.push((param.name.clone(), resolved));
        }
        Ok(params)
    }

    fn port_width(&mut self, frame: &mut Frame, port: &Port) -> Res<usize> {
        let Some(expr) = &port.width else { return Ok(1) };
        let width = self.eval_int(frame, expr, "a port width")?;
        if !(1..=MAX_WIDTH as i128).contains(&width) {
            return fail(
                expr.span,
                format!(
                    "width of port '{}' must be between 1 and {MAX_WIDTH}, got {width}",
                    port.name
                ),
            );
        }
        Ok(width as usize)
    }

    fn coerce_inputs(
        &mut self,
        frame: &Frame,
        chip: &ChipDef,
        params: &Params,
        actuals: Vec<ArgValue>,
    ) -> Res<Vec<Vec<u32>>> {
        let mut widths_frame = param_frame(params);
        let mut nets = Vec::new();
        for (port, arg) in chip.inputs.iter().zip(actuals) {
            let width = self.port_width(&mut widths_frame, port)?;
            let what = format!("for input '{}' of {}", port.name, chip.name);
            nets.push(self.coerce_bus(frame, arg.value, width, arg.span, &what)?);
        }
        Ok(nets)
    }

    fn run_chip(
        &mut self,
        chip: &'p ChipDef,
        params: &Params,
        inputs: Option<Vec<Vec<u32>>>,
        path: String,
        label: String,
    ) -> Res<Frame> {
        if self.depth >= MAX_DEPTH {
            return fail(
                chip.span,
                format!("chip instances are nested more than {MAX_DEPTH} levels deep (unbounded recursion?)"),
            );
        }
        let instance = self.design.instances.len();
        let record = Instance {
            path: path.clone(),
            label,
            chip: chip.name.clone(),
            params: params.clone(),
            inputs: Vec::new(),
            outputs: Vec::new(),
            items: Vec::new(),
            locals: Vec::new(),
        };
        self.design.instances.push(record);
        let mut frame = Frame::new(path, instance);
        for (name, value) in params {
            frame.params.insert(name.clone());
            frame.bind(name, Value::Int(*value));
        }
        self.bind_inputs(&mut frame, chip, inputs)?;
        self.bind_outputs(&mut frame, chip)?;
        self.depth += 1;
        let result = self
            .exec_block(&mut frame, &chip.body)
            .and_then(|_| self.check_wires(&mut frame));
        self.depth -= 1;
        result?;
        Ok(frame)
    }

    fn bind_inputs(&mut self, frame: &mut Frame, chip: &ChipDef, inputs: Option<Vec<Vec<u32>>>) -> Res<()> {
        let top = inputs.is_none();
        let mut actuals = inputs.unwrap_or_default().into_iter();
        for port in &chip.inputs {
            let width = self.port_width(frame, port)?;
            let nets = match actuals.next() {
                Some(args) => args.into_iter().map(|net| self.alias_net(net)).collect(),
                None => self.new_nets(width, Driver::Input),
            };
            if top {
                self.register_top_input(&port.name, &nets);
            }
            frame.inputs.insert(port.name.clone());
            frame.bind(&port.name, Value::Bus(nets.clone()));
            self.design.instances[frame.instance]
                .inputs
                .push(NamedNets::new(port.name.clone(), nets));
        }
        Ok(())
    }

    fn register_top_input(&mut self, name: &str, nets: &[u32]) {
        let port = NamedNets::new(name, nets.to_vec());
        if is_clock(name, nets.len()) && self.design.clock.is_none() {
            self.design.clock = Some(port);
        } else {
            self.design.inputs.push(port);
        }
    }

    fn bind_outputs(&mut self, frame: &mut Frame, chip: &ChipDef) -> Res<()> {
        for port in &chip.outputs {
            let width = self.port_width(frame, port)?;
            let nets = self.new_nets(width, Driver::Undriven);
            frame.outputs.push(port.name.clone());
            let wire = Wire {
                nets: nets.clone(),
                driven: vec![None; width],
                output: true,
                span: port.span,
            };
            frame.add_wire(&port.name, wire);
            let named = NamedNets::new(port.name.clone(), nets.clone());
            self.design.instances[frame.instance].outputs.push(named.clone());
            if frame.path.is_empty() && self.depth == 0 {
                self.design.outputs.push(named);
            }
        }
        Ok(())
    }

    fn check_wires(&mut self, frame: &mut Frame) -> Res<()> {
        for name in &frame.wire_order {
            let wire = &frame.wires[name];
            let undriven: Vec<usize> = (0..wire.nets.len()).filter(|&i| wire.driven[i].is_none()).collect();
            if undriven.is_empty() {
                continue;
            }
            let what = describe_bits(name, &undriven, wire.nets.len());
            if wire.output {
                return fail(wire.span, format!("output {what} never driven"));
            }
            self.warn(wire.span, format!("wire {what} never driven and will read as 0"));
            for &bit in &undriven {
                self.design.drivers[wire.nets[bit] as usize] = Driver::Const(0);
            }
        }
        Ok(())
    }
}

fn describe_bits(name: &str, bits: &[usize], width: usize) -> String {
    if bits.len() == width {
        return format!("'{name}' is");
    }
    let listed: Vec<String> = bits.iter().take(8).map(|bit| bit.to_string()).collect();
    let more = if bits.len() > 8 { ", ..." } else { "" };
    format!("'{name}' bit(s) {}{more} are", listed.join(", "))
}

fn outputs_value(chip: &ChipDef, child: &Frame) -> Value {
    if let [single] = chip.outputs.as_slice() {
        return child.scope[&single.name].clone();
    }
    let fields = chip
        .outputs
        .iter()
        .map(|port| (port.name.clone(), child.scope[&port.name].clone()))
        .collect();
    Value::Tuple(fields)
}

use super::frame::Frame;
use super::ints::{fits, to_bits};
use super::value::Value;
use super::{Elaborator, op_node};
use crate::design::{Driver, Gate, NO_NET, NamedNets, Op};
use crate::error::{Res, Span, fail};

enum Folded {
    Const(u8),
    Alias(u32),
    Invert(u32),
}

fn fold_with_const(op: Op, bit: u8, other: u32) -> Option<Folded> {
    match (op, bit) {
        (Op::And, 0) | (Op::Nor, 1) => Some(Folded::Const(0)),
        (Op::Or, 1) | (Op::Nand, 0) => Some(Folded::Const(1)),
        (Op::And, 1) | (Op::Or, 0) | (Op::Xor, 0) | (Op::Xnor, 1) => Some(Folded::Alias(other)),
        (Op::Nand, 1) | (Op::Nor, 0) | (Op::Xor, 1) | (Op::Xnor, 0) => Some(Folded::Invert(other)),
        _ => None,
    }
}

fn fold_same(op: Op, net: u32) -> Option<Folded> {
    match op {
        Op::And | Op::Or => Some(Folded::Alias(net)),
        Op::Nand | Op::Nor => Some(Folded::Invert(net)),
        Op::Xor => Some(Folded::Const(0)),
        Op::Xnor => Some(Folded::Const(1)),
        _ => None,
    }
}

impl Elaborator<'_> {
    pub(super) fn new_net(&mut self, driver: Driver) -> u32 {
        let id = self.design.alias.len() as u32;
        self.design.alias.push(NO_NET);
        self.design.drivers.push(driver);
        id
    }

    pub(super) fn new_nets(&mut self, width: usize, driver: Driver) -> Vec<u32> {
        (0..width).map(|_| self.new_net(driver)).collect()
    }

    pub(super) fn alias_net(&mut self, target: u32) -> u32 {
        let id = self.new_net(Driver::Undriven);
        self.design.alias[id as usize] = target;
        id
    }

    pub(super) fn const_net(&mut self, bit: u8) -> u32 {
        self.new_net(Driver::Const(bit))
    }

    fn const_of(&self, net: u32) -> Option<u8> {
        match self.design.drivers[self.design.resolve(net) as usize] {
            Driver::Const(bit) => Some(bit),
            _ => None,
        }
    }

    pub(super) fn gate(&mut self, op: Op, ins: [u32; 3]) -> u32 {
        self.work += 1;
        match self.fold(op, ins) {
            Some(Folded::Const(bit)) => self.const_net(bit),
            Some(Folded::Alias(net)) => self.alias_net(net),
            Some(Folded::Invert(net)) => self.raw_gate(Op::Not, [net, net, net]),
            None => self.raw_gate(op, ins),
        }
    }

    fn raw_gate(&mut self, op: Op, ins: [u32; 3]) -> u32 {
        let out = self.new_net(Driver::Gate);
        self.design.gates.push(Gate { op, ins, out });
        out
    }

    fn fold(&self, op: Op, ins: [u32; 3]) -> Option<Folded> {
        match op {
            Op::Buf => Some(Folded::Alias(ins[0])),
            Op::Not => self.const_of(ins[0]).map(|bit| Folded::Const(1 ^ bit)),
            Op::Mux => self.fold_mux(ins),
            _ => self.fold_binary(op, ins[0], ins[1]),
        }
    }

    fn fold_mux(&self, ins: [u32; 3]) -> Option<Folded> {
        if let Some(sel) = self.const_of(ins[0]) {
            return Some(Folded::Alias(if sel == 1 { ins[1] } else { ins[2] }));
        }
        if self.design.resolve(ins[1]) == self.design.resolve(ins[2]) {
            return Some(Folded::Alias(ins[1]));
        }
        match (self.const_of(ins[1]), self.const_of(ins[2])) {
            (Some(1), Some(0)) => Some(Folded::Alias(ins[0])),
            (Some(0), Some(1)) => Some(Folded::Invert(ins[0])),
            _ => None,
        }
    }

    fn fold_binary(&self, op: Op, first: u32, second: u32) -> Option<Folded> {
        match (self.const_of(first), self.const_of(second)) {
            (Some(left), Some(right)) => Some(Folded::Const(op.eval(left, right, 0))),
            (Some(bit), None) => fold_with_const(op, bit, second),
            (None, Some(bit)) => fold_with_const(op, bit, first),
            (None, None) if self.design.resolve(first) == self.design.resolve(second) => fold_same(op, first),
            _ => None,
        }
    }

    pub(super) fn map_unary(&mut self, op: Op, bus: &[u32]) -> Vec<u32> {
        bus.iter().map(|&net| self.gate(op, [net, net, net])).collect()
    }

    pub(super) fn map_binary(&mut self, op: Op, lhs: &[u32], rhs: &[u32]) -> Vec<u32> {
        lhs.iter()
            .zip(rhs)
            .map(|(&left, &right)| self.gate(op, [left, right, left]))
            .collect()
    }

    pub(super) fn mux_bus(&mut self, sel: u32, then: &[u32], otherwise: &[u32]) -> Vec<u32> {
        then.iter()
            .zip(otherwise)
            .map(|(&yes, &no)| self.gate(Op::Mux, [sel, yes, no]))
            .collect()
    }

    pub(super) fn add_bus(&mut self, lhs: &[u32], rhs: &[u32], carry_in: u32) -> (Vec<u32>, u32) {
        let mut carry = carry_in;
        let mut sum = Vec::with_capacity(lhs.len());
        for (&left, &right) in lhs.iter().zip(rhs) {
            let half = self.gate(Op::Xor, [left, right, left]);
            sum.push(self.gate(Op::Xor, [half, carry, half]));
            let generate = self.gate(Op::And, [left, right, left]);
            let propagate = self.gate(Op::And, [half, carry, half]);
            carry = self.gate(Op::Or, [generate, propagate, generate]);
        }
        (sum, carry)
    }

    pub(super) fn sub_bus(&mut self, lhs: &[u32], rhs: &[u32]) -> Vec<u32> {
        let inverted = self.map_unary(Op::Not, rhs);
        let one = self.const_net(1);
        self.add_bus(lhs, &inverted, one).0
    }

    pub(super) fn less_than(&mut self, lhs: &[u32], rhs: &[u32]) -> u32 {
        let mut carry = self.const_net(1);
        for (&left, &right) in lhs.iter().zip(rhs) {
            let inverted = self.gate(Op::Not, [right, right, right]);
            let half = self.gate(Op::Xor, [left, inverted, left]);
            let generate = self.gate(Op::And, [left, inverted, left]);
            let propagate = self.gate(Op::And, [half, carry, half]);
            carry = self.gate(Op::Or, [generate, propagate, generate]);
        }
        self.gate(Op::Not, [carry, carry, carry])
    }

    pub(super) fn equal_bus(&mut self, lhs: &[u32], rhs: &[u32]) -> u32 {
        let same = self.map_binary(Op::Xnor, lhs, rhs);
        self.reduce(Op::And, &same)
    }

    pub(super) fn reduce(&mut self, op: Op, bits: &[u32]) -> u32 {
        let mut layer = bits.to_vec();
        while layer.len() > 1 {
            layer = layer
                .chunks(2)
                .map(|pair| match pair {
                    [first, second] => self.gate(op, [*first, *second, *first]),
                    _ => pair[0],
                })
                .collect();
        }
        layer.first().copied().unwrap_or(NO_NET)
    }

    pub(super) fn open_bus(&mut self, width: usize) -> Vec<u32> {
        (0..width).map(|_| self.const_net(0)).collect()
    }

    pub(super) fn int_bus(&mut self, frame: &Frame, value: i128, width: usize, span: Span) -> Res<Vec<u32>> {
        if !fits(value, width) {
            let plural = if width == 1 { "" } else { "s" };
            return fail(span, format!("value {value} does not fit in {width} bit{plural}"));
        }
        let nets: Vec<u32> = to_bits(value, width)
            .into_iter()
            .map(|bit| self.const_net(bit))
            .collect();
        let node = op_node(
            "const",
            &value.to_string(),
            Vec::new(),
            vec![NamedNets::new("out", nets.clone())],
        );
        self.record(frame, node);
        Ok(nets)
    }

    pub(super) fn coerce_bus(
        &mut self,
        frame: &Frame,
        value: Value,
        width: usize,
        span: Span,
        what: &str,
    ) -> Res<Vec<u32>> {
        match value {
            Value::Int(number) => self.int_bus(frame, number, width, span),
            Value::Open => Ok(self.open_bus(width)),
            Value::Bus(nets) if nets.len() == width => Ok(nets),
            Value::Bus(nets) => fail(
                span,
                format!("width mismatch {what}: expected {width} bits, got {}", nets.len()),
            ),
            other => fail(span, format!("expected a signal {what}, got {}", other.describe())),
        }
    }

    pub(super) fn expect_bus(&self, value: Value, span: Span, what: &str) -> Res<Vec<u32>> {
        match value {
            Value::Bus(nets) => Ok(nets),
            Value::Int(number) => fail(
                span,
                format!(
                    "{what} needs a signal with a known width, got integer {number}; use zext({number}, W) to size it"
                ),
            ),
            other => fail(span, format!("{what} must be a signal, got {}", other.describe())),
        }
    }
}

pub const NO_NET: u32 = u32::MAX;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Op {
    Nand,
    And,
    Or,
    Xor,
    Not,
    Nor,
    Xnor,
    Buf,
    Mux,
}

impl Op {
    pub fn eval(self, first: u8, second: u8, third: u8) -> u8 {
        match self {
            Op::Nand => 1 ^ (first & second),
            Op::And => first & second,
            Op::Or => first | second,
            Op::Xor => first ^ second,
            Op::Not => 1 ^ first,
            Op::Nor => 1 ^ (first | second),
            Op::Xnor => 1 ^ first ^ second,
            Op::Buf => first,
            Op::Mux => (first & second) | ((1 ^ first) & third),
        }
    }

    pub fn arity(self) -> usize {
        match self {
            Op::Not | Op::Buf => 1,
            Op::Mux => 3,
            _ => 2,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Driver {
    Undriven,
    Gate,
    Const(u8),
    Input,
    Reg,
    Memory,
}

#[derive(Clone, Copy, Debug)]
pub struct Gate {
    pub op: Op,
    pub ins: [u32; 3],
    pub out: u32,
}

#[derive(Clone, Copy, Debug)]
pub struct RegBit {
    pub data: u32,
    pub enable: u32,
    pub out: u32,
    pub init: u8,
}

#[derive(Clone, Debug)]
pub struct Memory {
    pub addr: Vec<u32>,
    pub din: Vec<u32>,
    pub we: u32,
    pub dout: Vec<u32>,
    pub rows: usize,
    pub init: Vec<u8>,
    pub writable: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct NamedNets {
    pub name: String,
    pub nets: Vec<u32>,
}

impl NamedNets {
    pub fn new(name: impl Into<String>, nets: Vec<u32>) -> NamedNets {
        NamedNets {
            name: name.into(),
            nets,
        }
    }
}

#[derive(Clone, Debug)]
pub struct Signal {
    pub name: String,
    pub kind: &'static str,
    pub nets: Vec<u32>,
}

#[derive(Clone, Debug)]
pub struct OpNode {
    pub kind: &'static str,
    pub op: String,
    pub label: String,
    pub name: Option<String>,
    pub inputs: Vec<NamedNets>,
    pub outputs: Vec<NamedNets>,
}

#[derive(Clone, Debug)]
pub enum GraphItem {
    Op(OpNode),
    Child(usize),
}

#[derive(Clone, Debug)]
pub struct Instance {
    pub path: String,
    pub label: String,
    pub chip: String,
    pub params: Vec<(String, i128)>,
    pub inputs: Vec<NamedNets>,
    pub outputs: Vec<NamedNets>,
    pub items: Vec<GraphItem>,
    pub locals: Vec<NamedNets>,
}

#[derive(Clone, Debug, Default)]
pub struct Design {
    pub alias: Vec<u32>,
    pub drivers: Vec<Driver>,
    pub gates: Vec<Gate>,
    pub regs: Vec<RegBit>,
    pub memories: Vec<Memory>,
    pub inputs: Vec<NamedNets>,
    pub outputs: Vec<NamedNets>,
    pub clock: Option<NamedNets>,
    pub signals: Vec<Signal>,
    pub instances: Vec<Instance>,
    pub top: String,
}

impl Design {
    pub fn resolve(&self, net: u32) -> u32 {
        let mut current = net;
        while self.alias[current as usize] != NO_NET {
            current = self.alias[current as usize];
        }
        current
    }
}

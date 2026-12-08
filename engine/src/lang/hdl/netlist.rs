#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Sig {
    Zero,
    One,
    Net { signal: usize, bit: usize },
    Phdl { source: usize, bit: usize },
}

impl Sig {
    pub fn konst(ones: bool) -> Sig {
        if ones { Sig::One } else { Sig::Zero }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Owner {
    Input(usize),
    Part { part: usize, pin: usize },
}

#[derive(Clone, Debug, PartialEq)]
pub struct Signal {
    pub owner: Owner,
    pub width: usize,
    pub hint: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PinUse {
    pub pin: String,
    pub width: usize,
    pub bits: Vec<Sig>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct HdlPart {
    pub chip: String,
    pub inputs: Vec<PinUse>,
    pub outputs: Vec<(String, usize, usize)>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Netlist {
    pub name: String,
    pub inputs: Vec<(String, usize)>,
    pub outputs: Vec<(String, Vec<Sig>)>,
    pub signals: Vec<Signal>,
    pub parts: Vec<HdlPart>,
}

pub struct PinIn<'a> {
    pub pin: &'a str,
    pub width: usize,
    pub bits: Vec<Sig>,
}

pub fn pin<'a>(pin: &'a str, width: usize, bits: &[Sig]) -> PinIn<'a> {
    PinIn {
        pin,
        width,
        bits: bits.to_vec(),
    }
}

impl Netlist {
    pub fn new(name: &str, inputs: Vec<(String, usize)>) -> Netlist {
        let signals = inputs
            .iter()
            .enumerate()
            .map(|(index, (_, width))| Signal {
                owner: Owner::Input(index),
                width: *width,
                hint: None,
            })
            .collect();
        Netlist {
            name: name.to_string(),
            inputs,
            outputs: Vec::new(),
            signals,
            parts: Vec::new(),
        }
    }

    pub fn input_bits(&self, index: usize) -> Vec<Sig> {
        (0..self.inputs[index].1)
            .map(|bit| Sig::Net { signal: index, bit })
            .collect()
    }

    pub fn add(&mut self, chip: &str, inputs: Vec<PinIn>, outputs: &[(&str, usize, usize)]) -> Vec<Vec<Sig>> {
        let part = self.parts.len();
        let mut result = Vec::new();
        let mut pins = Vec::new();
        for (index, (name, pin_width, used)) in outputs.iter().enumerate() {
            let signal = self.signals.len();
            self.signals.push(Signal {
                owner: Owner::Part { part, pin: index },
                width: *used,
                hint: None,
            });
            pins.push((name.to_string(), *pin_width, signal));
            result.push((0..*used).map(|bit| Sig::Net { signal, bit }).collect());
        }
        let inputs = inputs
            .into_iter()
            .filter(|input| !input.bits.is_empty())
            .map(|input| PinUse {
                pin: input.pin.to_string(),
                width: input.width,
                bits: input.bits,
            })
            .collect();
        self.parts.push(HdlPart {
            chip: chip.to_string(),
            inputs,
            outputs: pins,
        });
        result
    }

    pub fn add_one(&mut self, chip: &str, inputs: Vec<PinIn>, out_width: usize, used: usize) -> Vec<Sig> {
        self.add(chip, inputs, &[("out", out_width, used)]).remove(0)
    }
}

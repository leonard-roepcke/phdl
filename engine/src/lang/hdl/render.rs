use std::collections::{BTreeSet, HashMap, HashSet};

use super::netlist::{HdlPart, Netlist, Owner, Sig};

const HDL_KEYWORDS: &[&str] = &["chip", "in", "out", "parts", "builtin", "clocked", "true", "false"];

#[derive(Clone, Copy, Debug)]
struct Run {
    lo: usize,
    len: usize,
    start: Sig,
}

impl Run {
    fn hi(&self) -> usize {
        self.lo + self.len - 1
    }
}

#[derive(Clone, Debug, Default)]
struct Uses {
    whole: bool,
    ranges: BTreeSet<(usize, usize)>,
    drives: Vec<(usize, usize, String)>,
}

struct Names {
    main: Vec<String>,
    ranges: HashMap<(usize, usize, usize), String>,
}

fn continues(run: &Run, sig: Sig) -> bool {
    match (run.start, sig) {
        (Sig::Zero, Sig::Zero) | (Sig::One, Sig::One) => true,
        (
            Sig::Net { signal, bit },
            Sig::Net {
                signal: next,
                bit: next_bit,
            },
        ) => signal == next && next_bit == bit + run.len,
        _ => false,
    }
}

fn runs(bits: &[Sig]) -> Vec<Run> {
    let mut found: Vec<Run> = Vec::new();
    for (index, &sig) in bits.iter().enumerate() {
        match found.last_mut() {
            Some(last) if continues(last, sig) => last.len += 1,
            _ => found.push(Run {
                lo: index,
                len: 1,
                start: sig,
            }),
        }
    }
    found
}

pub fn pin_ref(pin: &str, lo: usize, hi: usize, width: usize) -> String {
    if lo == 0 && hi + 1 == width {
        pin.to_string()
    } else if lo == hi {
        format!("{pin}[{lo}]")
    } else {
        format!("{pin}[{lo}..{hi}]")
    }
}

fn part_signal(net: &Netlist, sig: Sig) -> Option<(usize, usize)> {
    match sig {
        Sig::Net { signal, bit } if matches!(net.signals[signal].owner, Owner::Part { .. }) => Some((signal, bit)),
        _ => None,
    }
}

fn collect_uses(net: &Netlist) -> Vec<Uses> {
    let mut uses = vec![Uses::default(); net.signals.len()];
    let consumed = net
        .parts
        .iter()
        .flat_map(|part| &part.inputs)
        .flat_map(|input| runs(&input.bits));
    for run in consumed {
        let Some((signal, bit)) = part_signal(net, run.start) else {
            continue;
        };
        if bit == 0 && run.len == net.signals[signal].width {
            uses[signal].whole = true;
        } else {
            uses[signal].ranges.insert((bit, bit + run.len - 1));
        }
    }
    for (name, bits) in &net.outputs {
        for run in runs(bits) {
            let Some((signal, bit)) = part_signal(net, run.start) else {
                continue;
            };
            let target = pin_ref(name, run.lo, run.hi(), bits.len());
            uses[signal].drives.push((bit, bit + run.len - 1, target));
        }
    }
    uses
}

struct Namer {
    taken: HashSet<String>,
    counter: usize,
}

impl Namer {
    fn claim(&mut self, name: &str) -> bool {
        self.taken.insert(name.to_lowercase())
    }

    fn fresh(&mut self) -> String {
        loop {
            self.counter += 1;
            let name = format!("t{}", self.counter);
            if self.claim(&name) {
                return name;
            }
        }
    }

    fn suffixed(&mut self, base: &str) -> String {
        if self.claim(base) {
            return base.to_string();
        }
        (1..)
            .map(|i| format!("{base}_{i}"))
            .find(|name| self.claim(name))
            .unwrap_or_default()
    }
}

fn is_idle(net: &Netlist, uses: &[Uses], signal: usize) -> bool {
    let Owner::Part { part, .. } = net.signals[signal].owner else {
        return false;
    };
    let idle = |used: &Uses| !used.whole && used.ranges.is_empty() && used.drives.is_empty();
    net.signals[signal].hint.is_some()
        && net.parts[part]
            .outputs
            .iter()
            .all(|(_, _, output)| idle(&uses[*output]))
}

fn allocate(net: &Netlist, uses: &[Uses]) -> Names {
    let ports = net
        .inputs
        .iter()
        .map(|(name, _)| name)
        .chain(net.outputs.iter().map(|(name, _)| name));
    let mut namer = Namer {
        taken: ports
            .map(|name| name.to_lowercase())
            .chain(HDL_KEYWORDS.iter().map(|word| word.to_string()))
            .collect(),
        counter: 0,
    };
    let mut main = vec![String::new(); net.signals.len()];
    let mut ranges = HashMap::new();
    for (signal, used) in uses.iter().enumerate() {
        if !used.whole && used.ranges.is_empty() && !is_idle(net, uses, signal) {
            continue;
        }
        main[signal] = match &net.signals[signal].hint {
            Some(hint) => namer.suffixed(hint),
            None => namer.fresh(),
        };
        for &(lo, hi) in &used.ranges {
            let base = if lo == hi {
                format!("{}_{lo}", main[signal])
            } else {
                format!("{}_{lo}to{hi}", main[signal])
            };
            ranges.insert((signal, lo, hi), namer.suffixed(&base));
        }
    }
    Names { main, ranges }
}

fn source_text(net: &Netlist, names: &Names, run: &Run) -> String {
    match run.start {
        Sig::Zero => "false".to_string(),
        Sig::One => "true".to_string(),
        Sig::Net { signal, bit } => match net.signals[signal].owner {
            Owner::Input(index) => {
                let (name, width) = &net.inputs[index];
                pin_ref(name, bit, bit + run.len - 1, *width)
            }
            Owner::Part { .. } if bit == 0 && run.len == net.signals[signal].width => names.main[signal].clone(),
            Owner::Part { .. } => names.ranges[&(signal, bit, bit + run.len - 1)].clone(),
        },
        Sig::Phdl { .. } => "false".to_string(),
    }
}

fn part_line(net: &Netlist, part: &HdlPart, uses: &[Uses], names: &Names) -> String {
    let mut conns = Vec::new();
    for input in &part.inputs {
        for run in runs(&input.bits) {
            let pin = pin_ref(&input.pin, run.lo, run.hi(), input.width);
            conns.push(format!("{pin}={}", source_text(net, names, &run)));
        }
    }
    for (pin, pin_width, signal) in &part.outputs {
        let used = &uses[*signal];
        let width = net.signals[*signal].width;
        if used.whole || is_idle(net, uses, *signal) {
            conns.push(format!(
                "{}={}",
                pin_ref(pin, 0, width - 1, *pin_width),
                names.main[*signal]
            ));
        }
        for &(lo, hi) in &used.ranges {
            let name = &names.ranges[&(*signal, lo, hi)];
            conns.push(format!("{}={name}", pin_ref(pin, lo, hi, *pin_width)));
        }
        for (lo, hi, target) in &used.drives {
            conns.push(format!("{}={target}", pin_ref(pin, *lo, *hi, *pin_width)));
        }
    }
    format!("    {}({});", part.chip, conns.join(", "))
}

fn advance(sig: Sig, offset: usize) -> Sig {
    match sig {
        Sig::Net { signal, bit } => Sig::Net {
            signal,
            bit: bit + offset,
        },
        other => other,
    }
}

fn buffer_lines(net: &Netlist, names: &Names) -> Vec<String> {
    let mut lines = Vec::new();
    let driven = net
        .outputs
        .iter()
        .filter(|(_, bits)| bits.iter().any(|sig| *sig != Sig::Zero));
    for (name, bits) in driven {
        for run in runs(bits)
            .into_iter()
            .filter(|run| part_signal(net, run.start).is_none())
        {
            for offset in (0..run.len).step_by(16) {
                let piece = Run {
                    lo: run.lo + offset,
                    len: (run.len - offset).min(16),
                    start: advance(run.start, offset),
                };
                let source = source_text(net, names, &piece);
                let target = pin_ref(name, piece.lo, piece.hi(), bits.len());
                lines.push(if piece.len == 1 {
                    format!("    Or(a={source}, b=false, out={target});")
                } else {
                    let last = piece.len - 1;
                    format!("    Or16(a[0..{last}]={source}, b=false, out[0..{last}]={target});")
                });
            }
        }
    }
    lines
}

fn port_list(ports: &[(String, usize)]) -> String {
    let items: Vec<String> = ports
        .iter()
        .map(|(name, width)| {
            if *width == 1 {
                name.clone()
            } else {
                format!("{name}[{width}]")
            }
        })
        .collect();
    items.join(", ")
}

pub fn render(net: &Netlist) -> String {
    let uses = collect_uses(net);
    let names = allocate(net, &uses);
    let outputs: Vec<(String, usize)> = net
        .outputs
        .iter()
        .map(|(name, bits)| (name.clone(), bits.len()))
        .collect();
    let mut lines = vec![format!("CHIP {} {{", net.name)];
    if !net.inputs.is_empty() {
        lines.push(format!("    IN {};", port_list(&net.inputs)));
    }
    lines.push(format!("    OUT {};", port_list(&outputs)));
    lines.push(String::new());
    lines.push("    PARTS:".to_string());
    lines.extend(net.parts.iter().map(|part| part_line(net, part, &uses, &names)));
    lines.extend(buffer_lines(net, &names));
    lines.push("}".to_string());
    lines.join("\n") + "\n"
}

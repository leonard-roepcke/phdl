use crate::design::{Design, NO_NET, Op};
use crate::metastable::LoopWatch;
use crate::schedule::{Schedule, SimGate, Step, build_schedule, flatten};
use crate::timed::{Node, Timed};

pub struct SimMemory {
    pub addr: Vec<u32>,
    pub din: Vec<u32>,
    pub we: u32,
    pub dout: Vec<u32>,
    pub rows: usize,
    pub width: usize,
    pub init: Vec<u8>,
    pub data: Vec<u8>,
    pub writable: bool,
    pending: Option<usize>,
    pending_bits: Vec<u8>,
}

#[derive(Default)]
struct Regs {
    data: Vec<u32>,
    enable: Vec<u32>,
    out: Vec<u32>,
    init: Vec<u8>,
    next: Vec<u8>,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct SimStats {
    pub gates: usize,
    pub nets: usize,
    pub depth: u32,
    pub cyclic_sccs: usize,
    pub regs: usize,
    pub mem_bits: usize,
}

pub struct Sim {
    pub values: Vec<u8>,
    schedule: Schedule,
    timed: Option<Timed>,
    all_gates: Vec<SimGate>,
    gate_delay: bool,
    loop_watch: LoopWatch,
    clock_high: bool,
    memories: Vec<SimMemory>,
    regs: Regs,
    consts: Vec<(u32, u8)>,
    clock: Option<u32>,
    clock_used: bool,
    dirty: bool,
    pub cycle_count: u64,
    pub oscillating: bool,
    pub settle_iters: u32,
    pub gate_evals: u64,
    pub stats: SimStats,
}

fn eval2_inplace(values: &mut [u8], firsts: &[u32], seconds: &[u32], outs: &[u32], func: impl Fn(u8, u8) -> u8) {
    for ((&first, &second), &out) in firsts.iter().zip(seconds).zip(outs) {
        values[out as usize] = func(values[first as usize], values[second as usize]);
    }
}

fn eval1_inplace(values: &mut [u8], firsts: &[u32], outs: &[u32], func: impl Fn(u8) -> u8) {
    for (&first, &out) in firsts.iter().zip(outs) {
        values[out as usize] = func(values[first as usize]);
    }
}

fn eval_mux_inplace(values: &mut [u8], sels: &[u32], thens: &[u32], elses: &[u32], outs: &[u32]) {
    for (((&sel, &then), &other), &out) in sels.iter().zip(thens).zip(elses).zip(outs) {
        values[out as usize] = if values[sel as usize] != 0 {
            values[then as usize]
        } else {
            values[other as usize]
        };
    }
}

fn read_address(values: &[u8], addr: &[u32]) -> usize {
    addr.iter()
        .enumerate()
        .fold(0, |acc, (i, &net)| acc | ((values[net as usize] as usize) << i))
}

fn sim_nets(nets: &[u32], raw_to_sim: &[u32]) -> Vec<u32> {
    nets.iter().map(|&net| raw_to_sim[net as usize]).collect()
}

fn build_memory(memory: &crate::design::Memory, raw_to_sim: &[u32]) -> SimMemory {
    let width = memory.dout.len();
    let data = if memory.writable {
        vec![0; memory.rows * width]
    } else {
        memory.init.clone()
    };
    SimMemory {
        addr: sim_nets(&memory.addr, raw_to_sim),
        din: sim_nets(&memory.din, raw_to_sim),
        we: if memory.writable {
            raw_to_sim[memory.we as usize]
        } else {
            NO_NET
        },
        dout: sim_nets(&memory.dout, raw_to_sim),
        rows: memory.rows,
        width,
        init: memory.init.clone(),
        data,
        writable: memory.writable,
        pending: None,
        pending_bits: vec![0; width],
    }
}

fn build_regs(design: &Design, raw_to_sim: &[u32]) -> Regs {
    let mut regs = Regs::default();
    for reg in &design.regs {
        regs.data.push(raw_to_sim[reg.data as usize]);
        regs.enable.push(raw_to_sim[reg.enable as usize]);
        regs.out.push(raw_to_sim[reg.out as usize]);
        regs.init.push(reg.init);
        regs.next.push(reg.init);
    }
    regs
}

impl Sim {
    pub fn build(design: &Design) -> (Sim, Vec<u32>) {
        let netlist = flatten(design);
        let raw_to_sim = netlist.raw_to_sim;
        let memories: Vec<SimMemory> = design
            .memories
            .iter()
            .map(|memory| build_memory(memory, &raw_to_sim))
            .collect();
        let addrs: Vec<Vec<u32>> = memories.iter().map(|memory| memory.addr.clone()).collect();
        let outs: Vec<Vec<u32>> = memories.iter().map(|memory| memory.dout.clone()).collect();
        let (schedule, cyclic_sccs) = build_schedule(&netlist.gates, &addrs, &outs, netlist.net_count);
        let clock = design.clock.as_ref().map(|port| raw_to_sim[port.nets[0] as usize]);
        let clock_used = clock.is_some_and(|net| {
            netlist
                .gates
                .iter()
                .any(|gate| gate.ins[..gate.op.arity()].contains(&net))
                || addrs.iter().any(|addr| addr.contains(&net))
        });
        let gates = netlist.gates.clone();
        let stats = SimStats {
            gates: gates.len(),
            nets: netlist.net_count,
            depth: schedule.depth,
            cyclic_sccs,
            regs: design.regs.len(),
            mem_bits: memories.iter().map(|memory| memory.data.len()).sum(),
        };
        let timed = (cyclic_sccs > 0).then(|| Timed::build(&schedule, &addrs, netlist.net_count));
        let mut sim = Sim {
            values: vec![0; netlist.net_count],
            schedule,
            timed,
            all_gates: gates,
            gate_delay: false,
            loop_watch: LoopWatch::default(),
            clock_high: false,
            memories,
            regs: build_regs(design, &raw_to_sim),
            consts: netlist.consts,
            clock,
            clock_used,
            dirty: true,
            cycle_count: 0,
            oscillating: false,
            settle_iters: 0,
            gate_evals: 0,
            stats,
        };
        sim.reset();
        sim.loop_watch = LoopWatch::build(&sim.schedule, &sim.values);
        (sim, raw_to_sim)
    }

    pub fn reset(&mut self) {
        self.values.fill(0);
        for &(net, bit) in &self.consts {
            self.values[net as usize] = bit;
        }
        for (&out, &init) in self.regs.out.iter().zip(&self.regs.init) {
            self.values[out as usize] = init;
        }
        for memory in &mut self.memories {
            reset_memory_inplace(memory);
        }
        self.cycle_count = 0;
        self.oscillating = false;
        self.clock_high = false;
        self.dirty = false;
        self.settle_levelized();
        self.oscillating &= !self.gate_delay;
    }

    pub fn set_gate_delay(&mut self, on: bool) {
        if self.gate_delay == on {
            return;
        }
        self.gate_delay = on;
        self.oscillating = false;
        if on {
            return;
        }
        if self.clock_high {
            self.set_clock(0);
            self.clock_high = false;
        }
        self.dirty = true;
        if let Some(timed) = &mut self.timed {
            timed.mark_all_inplace();
        }
        self.settle();
    }

    fn tick(&mut self) {
        if !self.gate_step() {
            self.clock_edge();
        }
        for group in self.loop_watch.stuck_loops_inplace(&self.values) {
            self.resolve_metastable_inplace(group);
        }
        self.cycle_count += 1;
    }

    fn resolve_metastable_inplace(&mut self, group: usize) {
        let outputs = self.loop_watch.outputs(group).to_vec();
        let saved: Vec<u8> = outputs.iter().map(|&net| self.values[net as usize]).collect();
        self.settle_group(group);
        if !self.oscillating {
            return;
        }
        self.oscillating = false;
        for (&net, &bit) in outputs.iter().zip(&saved) {
            self.values[net as usize] = bit;
        }
    }

    fn gate_step(&mut self) -> bool {
        let next: Vec<u8> = self
            .all_gates
            .iter()
            .map(|gate| {
                let [first, second, third] = gate.ins.map(|net| self.values[net as usize]);
                gate.op.eval(first, second, third)
            })
            .collect();
        self.gate_evals += next.len() as u64;
        let mut changed = Vec::new();
        for (gate, bit) in self.all_gates.iter().zip(next) {
            if self.values[gate.out as usize] != bit {
                self.values[gate.out as usize] = bit;
                changed.push(gate.out);
            }
        }
        for index in 0..self.memories.len() {
            self.read_memory(index, &mut changed);
        }
        !changed.is_empty()
    }

    fn clock_edge(&mut self) {
        self.clock_high = !self.clock_high;
        if !self.clock_high {
            self.set_clock(0);
            return;
        }
        self.sample_regs();
        self.sample_memories();
        self.set_clock(1);
        self.apply_regs();
        self.apply_memory_writes();
    }

    pub fn set_nets(&mut self, nets: &[u32], bits: &[u8]) {
        for (&net, &bit) in nets.iter().zip(bits) {
            if self.values[net as usize] != bit {
                self.values[net as usize] = bit;
                self.mark_changed_inplace(net);
            }
        }
        if !self.gate_delay {
            self.settle();
        }
    }

    pub fn cycle(&mut self) {
        if self.gate_delay {
            self.tick();
            return;
        }
        self.settle();
        self.sample_regs();
        self.sample_memories();
        self.set_clock(1);
        self.apply_regs();
        self.apply_memory_writes();
        self.settle();
        self.set_clock(0);
        self.settle();
        self.cycle_count += 1;
    }

    fn set_clock(&mut self, level: u8) {
        let Some(net) = self.clock else { return };
        if self.values[net as usize] != level && self.clock_used {
            self.values[net as usize] = level;
            self.mark_changed_inplace(net);
        } else {
            self.values[net as usize] = level;
        }
    }

    fn mark_changed_inplace(&mut self, net: u32) {
        self.dirty = true;
        if let Some(timed) = &mut self.timed {
            timed.mark_net_inplace(net);
        }
    }

    fn sample_regs(&mut self) {
        let values = &self.values;
        let regs = &mut self.regs;
        for i in 0..regs.out.len() {
            let enabled = values[regs.enable[i] as usize] != 0;
            regs.next[i] = values[if enabled { regs.data[i] } else { regs.out[i] } as usize];
        }
    }

    fn apply_regs(&mut self) {
        for i in 0..self.regs.out.len() {
            let out = self.regs.out[i];
            if self.values[out as usize] != self.regs.next[i] {
                self.values[out as usize] = self.regs.next[i];
                self.mark_changed_inplace(out);
            }
        }
    }

    fn sample_memories(&mut self) {
        let values = &self.values;
        for memory in self.memories.iter_mut().filter(|memory| memory.writable) {
            if values[memory.we as usize] == 0 {
                memory.pending = None;
                continue;
            }
            memory.pending = Some(read_address(values, &memory.addr));
            for (bit, &net) in memory.pending_bits.iter_mut().zip(&memory.din) {
                *bit = values[net as usize];
            }
        }
    }

    fn apply_memory_writes(&mut self) {
        for (index, memory) in self.memories.iter_mut().enumerate() {
            let Some(row) = memory.pending.take() else { continue };
            let start = row * memory.width;
            let target = &mut memory.data[start..start + memory.width];
            if target != memory.pending_bits.as_slice() {
                target.copy_from_slice(&memory.pending_bits);
                self.dirty = true;
                if let Some(timed) = &mut self.timed {
                    timed.mark_node_inplace(timed.memory_node[index]);
                }
            }
        }
    }

    pub fn settle(&mut self) {
        if !self.dirty {
            return;
        }
        self.dirty = false;
        self.oscillating = false;
        match self.timed.take() {
            Some(timed) => self.timed = Some(self.settle_timed(timed)),
            None => self.settle_levelized(),
        }
    }

    fn settle_levelized(&mut self) {
        self.settle_iters = 1;
        for index in 0..self.schedule.steps.len() {
            match self.schedule.steps[index] {
                Step::Run { op, start, end } => self.eval_run(op, start as usize, end as usize),
                Step::Memory(memory) => {
                    self.read_memory(memory as usize, &mut Vec::new());
                }
                Step::Group(group) => self.settle_group(group as usize),
            }
        }
    }

    fn eval_run(&mut self, op: Op, start: usize, end: usize) {
        self.gate_evals += (end - start) as u64;
        let values = &mut self.values;
        let firsts = &self.schedule.firsts[start..end];
        let seconds = &self.schedule.seconds[start..end];
        let outs = &self.schedule.outs[start..end];
        match op {
            Op::Nand => eval2_inplace(values, firsts, seconds, outs, |left, right| 1 ^ (left & right)),
            Op::And => eval2_inplace(values, firsts, seconds, outs, |left, right| left & right),
            Op::Or => eval2_inplace(values, firsts, seconds, outs, |left, right| left | right),
            Op::Xor => eval2_inplace(values, firsts, seconds, outs, |left, right| left ^ right),
            Op::Nor => eval2_inplace(values, firsts, seconds, outs, |left, right| 1 ^ (left | right)),
            Op::Xnor => eval2_inplace(values, firsts, seconds, outs, |left, right| 1 ^ left ^ right),
            Op::Not => eval1_inplace(values, firsts, outs, |input| 1 ^ input),
            Op::Buf => eval1_inplace(values, firsts, outs, |input| input),
            Op::Mux => eval_mux_inplace(values, firsts, seconds, &self.schedule.thirds[start..end], outs),
        }
    }

    fn read_memory(&mut self, index: usize, changed: &mut Vec<u32>) -> bool {
        let values = &mut self.values;
        let memory = &self.memories[index];
        let row = read_address(values, &memory.addr);
        let before = changed.len();
        for (i, &net) in memory.dout.iter().enumerate() {
            let bit = if row < memory.rows {
                memory.data[row * memory.width + i]
            } else {
                0
            };
            if values[net as usize] != bit {
                values[net as usize] = bit;
                changed.push(net);
            }
        }
        changed.len() > before
    }

    fn settle_group(&mut self, group: usize) {
        let start = self.schedule.groups[group].start as usize;
        let end = self.schedule.groups[group].end as usize;
        let size = end - start + self.schedule.groups[group].memories.len();
        let limit = 2 * size + 8;
        let mut changed = Vec::new();
        for iteration in 1..=limit {
            changed.clear();
            if !self.sweep_group(group, start..end, false, &mut changed) {
                self.settle_iters = self.settle_iters.max(iteration as u32);
                return;
            }
        }
        self.settle_iters = self.settle_iters.max(limit as u32);
        self.oscillating = true;
    }

    fn sweep_group(
        &mut self,
        group: usize,
        range: std::ops::Range<usize>,
        entry_first: bool,
        changed: &mut Vec<u32>,
    ) -> bool {
        let before = changed.len();
        for position in 0..self.schedule.groups[group].memories.len() {
            let memory = self.schedule.groups[group].memories[position];
            self.read_memory(memory as usize, changed);
        }
        self.gate_evals += range.len() as u64;
        let values = &mut self.values;
        let gates = if entry_first {
            &self.schedule.entry_first_gates[range]
        } else {
            &self.schedule.group_gates[range]
        };
        for gate in gates {
            let [first, second, third] = gate.ins.map(|net| values[net as usize]);
            let value = gate.op.eval(first, second, third);
            if values[gate.out as usize] != value {
                values[gate.out as usize] = value;
                changed.push(gate.out);
            }
        }
        changed.len() > before
    }

    fn settle_timed(&mut self, mut timed: Timed) -> Timed {
        let limit = 2 * timed.nodes.len() + 64;
        let mut steps = 0;
        let mut writes: Vec<(u32, u8)> = Vec::new();
        let mut groups: Vec<u32> = Vec::new();
        let mut changed: Vec<u32> = Vec::new();
        while !timed.pending.is_empty() {
            if steps == limit {
                self.oscillating = true;
                timed.take_pending();
                break;
            }
            steps += 1;
            writes.clear();
            groups.clear();
            changed.clear();
            for node in timed.take_pending() {
                match timed.nodes[node as usize] {
                    Node::Gate(gate) => {
                        let [first, second, third] = gate.ins.map(|net| self.values[net as usize]);
                        writes.push((gate.out, gate.op.eval(first, second, third)));
                    }
                    Node::Memory(memory) => {
                        self.read_memory(memory as usize, &mut changed);
                    }
                    Node::Group(group) => groups.push(group),
                }
            }
            self.gate_evals += writes.len() as u64;
            groups.sort_unstable_by(|left, right| right.cmp(left));
            for &group in &groups {
                let bounds = &self.schedule.groups[group as usize];
                let (start, end) = (bounds.start as usize, bounds.end as usize);
                self.sweep_group(group as usize, start..end, true, &mut changed);
            }
            for &(net, bit) in &writes {
                if self.values[net as usize] != bit {
                    self.values[net as usize] = bit;
                    changed.push(net);
                }
            }
            for &net in &changed {
                timed.mark_net_inplace(net);
            }
        }
        self.settle_iters = steps as u32;
        timed
    }
}

fn reset_memory_inplace(memory: &mut SimMemory) {
    memory.pending = None;
    if memory.writable {
        memory.data.fill(0);
    } else {
        memory.data.copy_from_slice(&memory.init);
    }
}

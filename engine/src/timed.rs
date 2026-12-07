use crate::schedule::{Schedule, SimGate, Step};

#[derive(Clone, Copy, Debug)]
pub enum Node {
    Gate(SimGate),
    Memory(u32),
    Group(u32),
}

#[derive(Default)]
pub struct Timed {
    pub nodes: Vec<Node>,
    fanout_starts: Vec<u32>,
    fanout: Vec<u32>,
    pub memory_node: Vec<u32>,
    queued: Vec<bool>,
    pub pending: Vec<u32>,
}

fn schedule_nodes(schedule: &Schedule) -> Vec<Node> {
    let mut nodes = Vec::new();
    for step in &schedule.steps {
        match *step {
            Step::Run { op, start, end } => nodes.extend((start as usize..end as usize).map(|position| {
                Node::Gate(SimGate {
                    op,
                    ins: [
                        schedule.firsts[position],
                        schedule.seconds[position],
                        schedule.thirds[position],
                    ],
                    out: schedule.outs[position],
                })
            })),
            Step::Memory(memory) => nodes.push(Node::Memory(memory)),
            Step::Group(group) => nodes.push(Node::Group(group)),
        }
    }
    nodes
}

fn node_inputs(node: &Node, schedule: &Schedule, memory_addrs: &[Vec<u32>]) -> Vec<u32> {
    match node {
        Node::Gate(gate) => gate.ins[..gate.op.arity()].to_vec(),
        Node::Memory(memory) => memory_addrs[*memory as usize].clone(),
        Node::Group(group) => {
            let group = &schedule.groups[*group as usize];
            let gates = &schedule.group_gates[group.start as usize..group.end as usize];
            gates
                .iter()
                .flat_map(|gate| gate.ins[..gate.op.arity()].iter().copied())
                .chain(
                    group
                        .memories
                        .iter()
                        .flat_map(|&memory| memory_addrs[memory as usize].iter().copied()),
                )
                .collect()
        }
    }
}

impl Timed {
    pub fn build(schedule: &Schedule, memory_addrs: &[Vec<u32>], net_count: usize) -> Timed {
        let nodes = schedule_nodes(schedule);
        let mut pairs: Vec<(u32, u32)> = Vec::new();
        let mut memory_node = vec![0; memory_addrs.len()];
        for (index, node) in nodes.iter().enumerate() {
            pairs.extend(
                node_inputs(node, schedule, memory_addrs)
                    .into_iter()
                    .map(|net| (net, index as u32)),
            );
            match node {
                Node::Memory(memory) => memory_node[*memory as usize] = index as u32,
                Node::Group(group) => {
                    for &memory in &schedule.groups[*group as usize].memories {
                        memory_node[memory as usize] = index as u32;
                    }
                }
                Node::Gate(_) => {}
            }
        }
        pairs.sort_unstable();
        pairs.dedup();
        let mut fanout_starts = vec![0u32; net_count + 1];
        for &(net, _) in &pairs {
            fanout_starts[net as usize + 1] += 1;
        }
        for net in 0..net_count {
            fanout_starts[net + 1] += fanout_starts[net];
        }
        Timed {
            queued: vec![false; nodes.len()],
            nodes,
            fanout_starts,
            fanout: pairs.into_iter().map(|(_, node)| node).collect(),
            memory_node,
            pending: Vec::new(),
        }
    }

    pub fn mark_node_inplace(&mut self, node: u32) {
        if !self.queued[node as usize] {
            self.queued[node as usize] = true;
            self.pending.push(node);
        }
    }

    pub fn mark_net_inplace(&mut self, net: u32) {
        let start = self.fanout_starts[net as usize] as usize;
        let end = self.fanout_starts[net as usize + 1] as usize;
        for position in start..end {
            self.mark_node_inplace(self.fanout[position]);
        }
    }

    pub fn mark_all_inplace(&mut self) {
        for node in 0..self.nodes.len() as u32 {
            self.mark_node_inplace(node);
        }
    }

    pub fn take_pending(&mut self) -> Vec<u32> {
        let current = std::mem::take(&mut self.pending);
        for &node in &current {
            self.queued[node as usize] = false;
        }
        current
    }
}

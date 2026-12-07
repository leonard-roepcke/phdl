use crate::design::{Design, Driver, NO_NET, Op};

#[derive(Clone, Copy, Debug)]
pub struct SimGate {
    pub op: Op,
    pub ins: [u32; 3],
    pub out: u32,
}

#[derive(Clone, Copy, Debug)]
pub enum Step {
    Run { op: Op, start: u32, end: u32 },
    Memory(u32),
    Group(u32),
}

#[derive(Clone, Debug, Default)]
pub struct CycleGroup {
    pub start: u32,
    pub end: u32,
    pub memories: Vec<u32>,
}

#[derive(Clone, Debug, Default)]
pub struct Schedule {
    pub steps: Vec<Step>,
    pub firsts: Vec<u32>,
    pub seconds: Vec<u32>,
    pub thirds: Vec<u32>,
    pub outs: Vec<u32>,
    pub group_gates: Vec<SimGate>,
    pub entry_first_gates: Vec<SimGate>,
    pub groups: Vec<CycleGroup>,
    pub depth: u32,
}

pub struct Netlist {
    pub raw_to_sim: Vec<u32>,
    pub net_count: usize,
    pub gates: Vec<SimGate>,
    pub consts: Vec<(u32, u8)>,
}

struct Graph {
    starts: Vec<u32>,
    edges: Vec<u32>,
}

impl Graph {
    fn preds(&self, node: usize) -> &[u32] {
        &self.edges[self.starts[node] as usize..self.starts[node + 1] as usize]
    }
}

struct Components {
    of_node: Vec<u32>,
    members: Vec<Vec<u32>>,
}

fn canonicalize(alias: &[u32]) -> Vec<u32> {
    let mut canon = vec![NO_NET; alias.len()];
    let mut chain = Vec::new();
    for raw in 0..alias.len() as u32 {
        let mut current = raw;
        chain.clear();
        while canon[current as usize] == NO_NET && alias[current as usize] != NO_NET {
            chain.push(current);
            current = alias[current as usize];
        }
        let root = if canon[current as usize] == NO_NET {
            current
        } else {
            canon[current as usize]
        };
        canon[current as usize] = root;
        for &net in &chain {
            canon[net as usize] = root;
        }
    }
    canon
}

pub fn flatten(design: &Design) -> Netlist {
    let canon = canonicalize(&design.alias);
    let mut dense = vec![NO_NET; canon.len()];
    let mut net_count = 0u32;
    let mut raw_to_sim = Vec::with_capacity(canon.len());
    for &root in &canon {
        if dense[root as usize] == NO_NET {
            dense[root as usize] = net_count;
            net_count += 1;
        }
        raw_to_sim.push(dense[root as usize]);
    }
    let gates = design
        .gates
        .iter()
        .map(|gate| SimGate {
            op: gate.op,
            ins: gate.ins.map(|net| raw_to_sim[net as usize]),
            out: raw_to_sim[gate.out as usize],
        })
        .collect();
    let consts = (0..canon.len())
        .filter(|&raw| canon[raw] == raw as u32)
        .filter_map(|raw| match design.drivers[raw] {
            Driver::Const(bit) => Some((raw_to_sim[raw], bit)),
            _ => None,
        })
        .collect();
    Netlist {
        raw_to_sim,
        net_count: net_count as usize,
        gates,
        consts,
    }
}

fn predecessor_graph(
    gates: &[SimGate],
    memory_addrs: &[Vec<u32>],
    memory_outs: &[Vec<u32>],
    net_count: usize,
) -> Graph {
    let mut producer = vec![NO_NET; net_count];
    for (index, gate) in gates.iter().enumerate() {
        producer[gate.out as usize] = index as u32;
    }
    for (index, outs) in memory_outs.iter().enumerate() {
        for &net in outs {
            producer[net as usize] = (gates.len() + index) as u32;
        }
    }
    let mut starts = vec![0u32];
    let mut edges = Vec::new();
    let inputs = gates
        .iter()
        .map(|gate| &gate.ins[..gate.op.arity()])
        .chain(memory_addrs.iter().map(Vec::as_slice));
    for nets in inputs {
        edges.extend(
            nets.iter()
                .map(|&net| producer[net as usize])
                .filter(|&node| node != NO_NET),
        );
        starts.push(edges.len() as u32);
    }
    Graph { starts, edges }
}

struct Tarjan<'g> {
    graph: &'g Graph,
    index: Vec<u32>,
    low: Vec<u32>,
    on_stack: Vec<bool>,
    stack: Vec<u32>,
    calls: Vec<(u32, u32)>,
    counter: u32,
    result: Components,
}

impl<'g> Tarjan<'g> {
    fn run(graph: &'g Graph, count: usize) -> Components {
        let mut tarjan = Tarjan {
            graph,
            index: vec![NO_NET; count],
            low: vec![0; count],
            on_stack: vec![false; count],
            stack: Vec::new(),
            calls: Vec::new(),
            counter: 0,
            result: Components {
                of_node: vec![NO_NET; count],
                members: Vec::new(),
            },
        };
        for root in 0..count as u32 {
            if tarjan.index[root as usize] == NO_NET {
                tarjan.visit(root);
            }
        }
        tarjan.result
    }

    fn enter(&mut self, node: u32) {
        self.index[node as usize] = self.counter;
        self.low[node as usize] = self.counter;
        self.counter += 1;
        self.stack.push(node);
        self.on_stack[node as usize] = true;
        self.calls.push((node, self.graph.starts[node as usize]));
    }

    fn visit(&mut self, root: u32) {
        self.enter(root);
        while let Some(&(node, pos)) = self.calls.last() {
            if pos < self.graph.starts[node as usize + 1] {
                if let Some(call) = self.calls.last_mut() {
                    call.1 += 1;
                }
                self.follow(node, self.graph.edges[pos as usize]);
            } else {
                self.calls.pop();
                self.finish(node);
            }
        }
    }

    fn follow(&mut self, node: u32, next: u32) {
        if self.index[next as usize] == NO_NET {
            self.enter(next);
        } else if self.on_stack[next as usize] {
            self.low[node as usize] = self.low[node as usize].min(self.index[next as usize]);
        }
    }

    fn finish(&mut self, node: u32) {
        if let Some(&(parent, _)) = self.calls.last() {
            self.low[parent as usize] = self.low[parent as usize].min(self.low[node as usize]);
        }
        if self.low[node as usize] != self.index[node as usize] {
            return;
        }
        let component = self.result.members.len() as u32;
        let mut members = Vec::new();
        while let Some(member) = self.stack.pop() {
            self.on_stack[member as usize] = false;
            self.result.of_node[member as usize] = component;
            members.push(member);
            if member == node {
                break;
            }
        }
        members.reverse();
        self.result.members.push(members);
    }
}

fn component_level(graph: &Graph, components: &Components, levels: &[u32], component: usize) -> u32 {
    let mut level = 0;
    for &node in &components.members[component] {
        for &pred in graph.preds(node as usize) {
            let source = components.of_node[pred as usize] as usize;
            if source != component {
                level = level.max(levels[source] + 1);
            }
        }
    }
    level
}

fn is_cyclic(graph: &Graph, members: &[u32]) -> bool {
    members.len() > 1 || graph.preds(members[0] as usize).contains(&members[0])
}

pub fn build_schedule(
    gates: &[SimGate],
    memory_addrs: &[Vec<u32>],
    memory_outs: &[Vec<u32>],
    net_count: usize,
) -> (Schedule, usize) {
    let graph = predecessor_graph(gates, memory_addrs, memory_outs, net_count);
    let node_count = gates.len() + memory_addrs.len();
    let components = Tarjan::run(&graph, node_count);
    let mut levels = Vec::with_capacity(components.members.len());
    for component in 0..components.members.len() {
        let level = component_level(&graph, &components, &levels, component);
        levels.push(level);
    }
    let depth = levels.iter().copied().max().map_or(0, |level| level + 1);
    let mut by_level: Vec<Vec<u32>> = vec![Vec::new(); depth as usize];
    for (component, &level) in levels.iter().enumerate() {
        by_level[level as usize].push(component as u32);
    }
    let mut builder = ScheduleBuilder {
        gates,
        graph: &graph,
        components: &components,
        visited: vec![false; node_count],
        schedule: Schedule {
            depth,
            ..Schedule::default()
        },
    };
    for level in &by_level {
        builder.add_level(level);
    }
    let cyclic = builder.schedule.groups.len();
    (builder.schedule, cyclic)
}

struct ScheduleBuilder<'a> {
    gates: &'a [SimGate],
    graph: &'a Graph,
    components: &'a Components,
    visited: Vec<bool>,
    schedule: Schedule,
}

impl ScheduleBuilder<'_> {
    fn add_level(&mut self, level: &[u32]) {
        let mut acyclic_gates = Vec::new();
        let mut memories = Vec::new();
        let mut cyclic = Vec::new();
        for &component in level {
            let members = &self.components.members[component as usize];
            if is_cyclic(self.graph, members) {
                cyclic.push(component);
            } else if (members[0] as usize) < self.gates.len() {
                acyclic_gates.push(members[0]);
            } else {
                memories.push(members[0] - self.gates.len() as u32);
            }
        }
        acyclic_gates.sort_by_key(|&node| self.gates[node as usize].op);
        self.add_runs(&acyclic_gates);
        self.schedule.steps.extend(memories.into_iter().map(Step::Memory));
        for component in cyclic {
            self.add_group(component);
        }
    }

    fn add_runs(&mut self, nodes: &[u32]) {
        for &node in nodes {
            let gate = self.gates[node as usize];
            let position = self.schedule.outs.len() as u32;
            self.schedule.firsts.push(gate.ins[0]);
            self.schedule.seconds.push(gate.ins[1]);
            self.schedule.thirds.push(gate.ins[2]);
            self.schedule.outs.push(gate.out);
            match self.schedule.steps.last_mut() {
                Some(Step::Run { op, end, .. }) if *op == gate.op && *end == position => *end += 1,
                _ => self.schedule.steps.push(Step::Run {
                    op: gate.op,
                    start: position,
                    end: position + 1,
                }),
            }
        }
    }

    fn producers_first(&mut self, component: u32) -> Vec<u32> {
        let mut order = Vec::new();
        let mut stack: Vec<(u32, usize)> = Vec::new();
        for &root in &self.components.members[component as usize] {
            if self.visited[root as usize] {
                continue;
            }
            self.visited[root as usize] = true;
            stack.push((root, 0));
            while let Some((node, pos)) = stack.pop() {
                self.descend_inplace(&mut stack, &mut order, component, (node, pos));
            }
        }
        order
    }

    fn descend_inplace(
        &mut self,
        stack: &mut Vec<(u32, usize)>,
        order: &mut Vec<u32>,
        component: u32,
        frame: (u32, usize),
    ) {
        let (node, pos) = frame;
        let preds = self.graph.preds(node as usize);
        let Some(&next) = preds.get(pos) else {
            order.push(node);
            return;
        };
        stack.push((node, pos + 1));
        if self.components.of_node[next as usize] == component && !self.visited[next as usize] {
            self.visited[next as usize] = true;
            stack.push((next, 0));
        }
    }

    fn is_entry(&self, component: u32, node: u32) -> bool {
        let Some(gate) = self.gates.get(node as usize) else {
            return true;
        };
        let internal = self
            .graph
            .preds(node as usize)
            .iter()
            .filter(|&&pred| self.components.of_node[pred as usize] == component)
            .count();
        internal < gate.op.arity()
    }

    fn add_group(&mut self, component: u32) {
        let start = self.schedule.group_gates.len() as u32;
        let mut memories = Vec::new();
        let order = self.producers_first(component);
        for &node in &order {
            match self.gates.get(node as usize) {
                Some(gate) => self.schedule.group_gates.push(*gate),
                None => memories.push(node - self.gates.len() as u32),
            }
        }
        let (entries, inner): (Vec<u32>, Vec<u32>) = order
            .into_iter()
            .filter(|&node| (node as usize) < self.gates.len())
            .partition(|&node| self.is_entry(component, node));
        let gates = self.gates;
        self.schedule
            .entry_first_gates
            .extend(entries.into_iter().chain(inner).map(|node| gates[node as usize]));
        let end = self.schedule.group_gates.len() as u32;
        let index = self.schedule.groups.len() as u32;
        self.schedule.groups.push(CycleGroup { start, end, memories });
        self.schedule.steps.push(Step::Group(index));
    }
}

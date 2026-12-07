use crate::schedule::Schedule;

struct WatchedLoop {
    inputs: Vec<u32>,
    outputs: Vec<u32>,
    last_inputs: Vec<u8>,
    last_outputs: Vec<u8>,
    busy_ticks: u32,
    patience: u32,
}

#[derive(Default)]
pub struct LoopWatch {
    loops: Vec<WatchedLoop>,
}

fn sample(values: &[u8], nets: &[u32]) -> Vec<u8> {
    nets.iter().map(|&net| values[net as usize]).collect()
}

fn watched_loop(schedule: &Schedule, group: usize, values: &[u8]) -> WatchedLoop {
    let bounds = &schedule.groups[group];
    let gates = &schedule.group_gates[bounds.start as usize..bounds.end as usize];
    let outputs: Vec<u32> = gates.iter().map(|gate| gate.out).collect();
    let mut inputs: Vec<u32> = gates
        .iter()
        .flat_map(|gate| gate.ins[..gate.op.arity()].iter().copied())
        .filter(|net| !outputs.contains(net))
        .collect();
    inputs.sort_unstable();
    inputs.dedup();
    WatchedLoop {
        last_inputs: sample(values, &inputs),
        last_outputs: sample(values, &outputs),
        inputs,
        patience: outputs.len() as u32 + 2,
        outputs,
        busy_ticks: 0,
    }
}

impl LoopWatch {
    pub fn build(schedule: &Schedule, values: &[u8]) -> LoopWatch {
        LoopWatch {
            loops: (0..schedule.groups.len())
                .map(|group| watched_loop(schedule, group, values))
                .collect(),
        }
    }

    pub fn stuck_loops_inplace(&mut self, values: &[u8]) -> Vec<usize> {
        let mut stuck = Vec::new();
        for (group, watched) in self.loops.iter_mut().enumerate() {
            let inputs = sample(values, &watched.inputs);
            let outputs = sample(values, &watched.outputs);
            let inputs_moved = inputs != watched.last_inputs;
            let outputs_moved = outputs != watched.last_outputs;
            watched.last_inputs = inputs;
            watched.last_outputs = outputs;
            watched.busy_ticks = if outputs_moved && !inputs_moved {
                watched.busy_ticks + 1
            } else {
                0
            };
            if watched.busy_ticks > watched.patience {
                watched.busy_ticks = 0;
                stuck.push(group);
            }
        }
        stuck
    }

    pub fn outputs(&self, group: usize) -> &[u32] {
        &self.loops[group].outputs
    }
}

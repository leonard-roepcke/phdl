mod common;

use common::{compiled, compiled_lang, example, get, set};
use phdl_engine::Engine;
use phdl_engine::lang::{Lang, from_phdl};

const PULSE_JK: &str = "
chip SR_Latch(s, r) -> (q, nq):
    q = nor(r, nq)
    nq = nor(s, q)

chip JK_Latch(j, k, c) -> (q, nq):
    q_in = j and c and nq
    nq_in = k and c and q
    q, nq = SR_Latch(q_in, nq_in)

chip Flank(inp) -> out:
    out = not not not inp and inp

chip JK_Flip_Flop(j, k, c) -> (q, nq):
    q, nq = JK_Latch(j, k, Flank(c))
";

const JK_STEPS: [(u64, u64); 8] = [(0, 1), (1, 0), (1, 1), (1, 1), (1, 1), (0, 1), (1, 0), (0, 0)];

fn jk_trace(engine: &mut Engine) -> Vec<u128> {
    JK_STEPS
        .iter()
        .map(|&(j, k)| {
            set(engine, "j", j);
            set(engine, "k", k);
            engine.cycle(20);
            set(engine, "c", 1);
            engine.cycle(40);
            set(engine, "c", 0);
            engine.cycle(40);
            get(engine, "q")
        })
        .collect()
}

fn translated(lang: Lang, phdl: &str) -> Engine {
    let code = from_phdl(lang, phdl).expect("translates");
    compiled_lang(lang, &code)
}

#[test]
fn pulse_jk_keeps_its_timing_in_hdl_and_vhdl() {
    let mut original = compiled(PULSE_JK);
    original.set_gate_delay(true);
    let expected = jk_trace(&mut original);
    assert_eq!(expected, [0, 1, 0, 1, 0, 0, 1, 1]);
    for lang in [Lang::Hdl, Lang::Vhdl] {
        assert_eq!(jk_trace(&mut translated(lang, PULSE_JK)), expected, "{lang:?}");
    }
}

#[test]
fn gate_loops_become_dffs_in_hdl() {
    let hdl = from_phdl(Lang::Hdl, PULSE_JK).expect("hdl");
    assert!(hdl.contains("DFF("), "{hdl}");
    let latch = hdl.split("CHIP SR_Latch").nth(1).expect("latch chip");
    assert!(latch.contains("DFF("), "{hdl}");
}

#[test]
fn loop_free_designs_get_no_extra_dffs() {
    for name in ["02_full_adder.phdl", "09_alu.phdl", "10_cpu8.phdl"] {
        let src = example(name);
        let hdl = from_phdl(Lang::Hdl, &src).expect("hdl");
        let plain_regs = src.matches("reg(").count();
        assert!(hdl.matches("DFF(").count() <= plain_regs, "{name}\n{hdl}");
    }
}

fn settled_outputs(engine: &mut Engine, names: &[&str]) -> Vec<u128> {
    engine.cycle(60);
    names.iter().map(|name| get(engine, name)).collect()
}

fn random_bits(count: usize, seed: &mut u64) -> Vec<u64> {
    (0..count)
        .map(|_| {
            *seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (*seed >> 33) & 1
        })
        .collect()
}

fn assert_settles_the_same(src: &str, inputs: &[&str], outputs: &[&str], steps: &[Vec<u64>]) {
    let mut original = compiled(src);
    original.set_gate_delay(true);
    let mut copies = [translated(Lang::Hdl, src), translated(Lang::Vhdl, src)];
    for (index, values) in steps.iter().enumerate() {
        for (input, &bit) in inputs.iter().zip(values) {
            set(&mut original, input, bit);
            for copy in &mut copies {
                set(copy, input, bit);
            }
        }
        let expected = settled_outputs(&mut original, outputs);
        for copy in &mut copies {
            assert_eq!(settled_outputs(copy, outputs), expected, "step {index}\n{src}");
        }
    }
}

#[test]
fn sr_latch_example_settles_the_same_after_translation() {
    let steps: Vec<Vec<u64>> = [
        (1, 0),
        (0, 0),
        (0, 1),
        (0, 0),
        (1, 0),
        (1, 0),
        (0, 0),
        (0, 1),
        (0, 1),
        (0, 0),
    ]
    .iter()
    .map(|&(set, reset)| vec![set, reset])
    .collect();
    let src = example("05_sr_latch.phdl");
    assert_settles_the_same(&src, &["set", "reset"], &["q", "q_n", "q_nor"], &steps);
}

fn data_then_clock(data_inputs: usize, count: usize, seed: &mut u64) -> Vec<Vec<u64>> {
    let mut steps = Vec::new();
    for _ in 0..count {
        let data = random_bits(data_inputs, seed);
        for clock in [0, 1] {
            let mut step = data.clone();
            step.push(clock);
            steps.push(step);
        }
    }
    steps
}

#[test]
fn jk_example_settles_the_same_after_translation() {
    let mut seed = 11;
    let mut steps = vec![vec![0, 0, 1, 0], vec![0, 0, 1, 1], vec![0, 0, 0, 0]];
    steps.extend(data_then_clock(3, 30, &mut seed));
    let src = example("07_jk_flipflop.phdl").replace("clk", "c");
    assert_settles_the_same(&src, &["j", "k", "clr", "c"], &["q", "q_n", "count"], &steps);
}

#[test]
fn d_flipflop_example_settles_the_same_after_translation() {
    let mut seed = 5;
    let steps = data_then_clock(3, 30, &mut seed);
    let src = example("06_d_latch_and_flipflop.phdl").replace("clk", "c");
    assert_settles_the_same(&src, &["d", "en", "word_in", "c"], &["latch_q", "ff_q", "word"], &steps);
}

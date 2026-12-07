mod common;

use common::{compiled, example, get, set};

const CHAIN: &str = "
chip Chain(inp) -> out:
    out = not not not inp
";

#[test]
fn not_chain_switches_one_gate_per_tick() {
    let mut engine = compiled(CHAIN);
    assert_eq!(get(&engine, "out"), 1);
    engine.set_gate_delay(true);
    set(&mut engine, "inp", 1);
    assert_eq!(get(&engine, "out"), 1, "no instant change");
    assert!(engine.cycle(2));
    assert_eq!(get(&engine, "out"), 1, "after two gate delays");
    assert!(engine.cycle(1));
    assert_eq!(get(&engine, "out"), 0, "after three gate delays");
}

#[test]
fn edge_detector_pulse_is_visible() {
    let mut engine = compiled(
        "
chip Flank(inp) -> out:
    out = (not inp) and inp
",
    );
    engine.set_gate_delay(true);
    set(&mut engine, "inp", 1);
    engine.cycle(1);
    assert_eq!(get(&engine, "out"), 1, "pulse");
    engine.cycle(1);
    assert_eq!(get(&engine, "out"), 0, "pulse ends");
}

#[test]
fn ring_oscillator_runs_without_stopping() {
    let mut engine = compiled(
        "
chip Takt() -> out:
    out = not out
",
    );
    engine.set_gate_delay(true);
    let first = get(&engine, "out");
    assert!(engine.cycle(1));
    assert_eq!(get(&engine, "out"), 1 - first);
    assert!(engine.cycle(1));
    assert_eq!(get(&engine, "out"), first);
}

#[test]
fn quiet_ticks_advance_the_clock() {
    let mut engine = compiled(
        "
chip Toggle() -> q:
    q = reg(~q)
",
    );
    engine.set_gate_delay(true);
    engine.cycle(1);
    assert_eq!(get(&engine, "q"), 1, "rising edge");
    engine.cycle(3);
    assert_eq!(get(&engine, "q"), 0, "gate step, falling edge, rising edge");
}

#[test]
fn turning_delay_off_settles_instantly() {
    let mut engine = compiled(CHAIN);
    engine.set_gate_delay(true);
    set(&mut engine, "inp", 1);
    engine.set_gate_delay(false);
    assert_eq!(get(&engine, "out"), 0);
    set(&mut engine, "inp", 0);
    assert_eq!(get(&engine, "out"), 1);
}

#[test]
fn three_inverters_into_and_pulse_for_three_ticks() {
    let mut engine = compiled(
        "
chip Main(a) -> out:
    out = not not not a and a
",
    );
    engine.set_gate_delay(true);
    set(&mut engine, "a", 1);
    let mut trace = Vec::new();
    for _ in 0..5 {
        engine.cycle(1);
        trace.push(get(&engine, "out"));
    }
    assert_eq!(trace, [1, 1, 1, 0, 0]);
}

#[test]
fn nor_latch_released_from_forbidden_state_settles() {
    let mut engine = compiled(
        "
chip SR_Latch(s, r) -> (q, nq):
    q = not (r or nq)
    nq = not (s or q)
",
    );
    engine.set_gate_delay(true);
    set(&mut engine, "s", 1);
    set(&mut engine, "r", 1);
    engine.cycle(10);
    set(&mut engine, "s", 0);
    set(&mut engine, "r", 0);
    engine.cycle(30);
    let settled = (get(&engine, "q"), get(&engine, "nq"));
    assert_eq!(settled.0, 1 - settled.1, "complementary outputs");
    engine.cycle(10);
    assert_eq!((get(&engine, "q"), get(&engine, "nq")), settled, "stays put");
}

#[test]
fn ring_oscillator_keeps_running_for_many_ticks() {
    let mut engine = compiled(
        "
chip Takt() -> out:
    out = not out
",
    );
    engine.set_gate_delay(true);
    for _ in 0..50 {
        let before = get(&engine, "out");
        engine.cycle(1);
        assert_eq!(get(&engine, "out"), 1 - before);
    }
}

#[test]
fn master_slave_jk_counts_with_gate_delay() {
    let mut engine = compiled(&example("07_jk_flipflop.phdl"));
    engine.set_gate_delay(true);
    set(&mut engine, "clr", 1);
    engine.cycle(40);
    set(&mut engine, "clr", 0);
    set(&mut engine, "j", 1);
    set(&mut engine, "k", 1);
    let mut edges = 0;
    let mut last = get(&engine, "q");
    for _ in 0..200 {
        engine.cycle(1);
        let now = get(&engine, "q");
        edges += u32::from(now != last);
        last = now;
    }
    assert!(edges >= 4, "q toggled {edges} times");
    assert!(get(&engine, "count") > 0);
}

#[test]
fn pulse_triggered_jk_works_with_nor_latch_and_three_inverter_flank() {
    let mut engine = compiled("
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
");
    engine.set_gate_delay(true);
    let mut trace = Vec::new();
    for (j, k) in [(0, 1), (1, 0), (1, 1), (1, 1), (1, 1), (0, 1), (1, 0), (0, 0)] {
        set(&mut engine, "j", j);
        set(&mut engine, "k", k);
        engine.cycle(20);
        set(&mut engine, "c", 1);
        engine.cycle(40);
        set(&mut engine, "c", 0);
        engine.cycle(40);
        trace.push(get(&engine, "q"));
    }
    assert_eq!(trace, [0, 1, 0, 1, 0, 0, 1, 1]);
}

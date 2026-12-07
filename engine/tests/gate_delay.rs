mod common;

use common::{compiled, get, set};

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
    let mut engine = compiled("
chip Main(a) -> out:
    out = not not not a and a
");
    engine.set_gate_delay(true);
    set(&mut engine, "a", 1);
    let mut trace = Vec::new();
    for _ in 0..5 {
        engine.cycle(1);
        trace.push(get(&engine, "out"));
    }
    assert_eq!(trace, [1, 1, 1, 0, 0]);
}

mod common;

use common::{compiled, example, get, set, state};

const SR: &str = "
chip SRLatch(s_n, r_n) -> (q, q_n):
    q = nand(s_n, q_n)
    q_n = nand(r_n, q)
";

#[test]
fn sr_latch_set_reset_hold() {
    let mut engine = compiled(SR);
    set(&mut engine, "s_n", 1);
    set(&mut engine, "r_n", 1);
    set(&mut engine, "s_n", 0);
    assert_eq!((get(&engine, "q"), get(&engine, "q_n")), (1, 0), "set");
    set(&mut engine, "s_n", 1);
    assert_eq!((get(&engine, "q"), get(&engine, "q_n")), (1, 0), "hold after set");
    set(&mut engine, "r_n", 0);
    assert_eq!((get(&engine, "q"), get(&engine, "q_n")), (0, 1), "reset");
    set(&mut engine, "r_n", 1);
    assert_eq!((get(&engine, "q"), get(&engine, "q_n")), (0, 1), "hold after reset");
    set(&mut engine, "s_n", 0);
    set(&mut engine, "r_n", 0);
    assert_eq!((get(&engine, "q"), get(&engine, "q_n")), (1, 1), "forbidden state");
    assert_eq!(state(&mut engine)["oscillating"], false);
}

#[test]
fn sr_latch_example_with_nor_variant() {
    let mut engine = compiled(&example("05_sr_latch.phdl"));
    for (set_value, reset_value, expected) in [(1, 0, 1), (0, 0, 1), (0, 1, 0), (0, 0, 0), (1, 0, 1)] {
        set(&mut engine, "set", set_value);
        set(&mut engine, "reset", reset_value);
        assert_eq!(get(&engine, "q"), expected);
        assert_eq!(get(&engine, "q_nor"), expected);
    }
}

#[test]
fn gate_level_jk_flipflop_toggles_once_per_clock() {
    let mut engine = compiled(&example("07_jk_flipflop.phdl"));
    set(&mut engine, "clr", 1);
    engine.cycle(1);
    assert_eq!(get(&engine, "q"), 0);
    assert_eq!(get(&engine, "count"), 0);
    set(&mut engine, "clr", 0);
    set(&mut engine, "j", 1);
    set(&mut engine, "k", 1);
    for step in 1..=8u128 {
        assert!(engine.cycle(1));
        assert_eq!(get(&engine, "q"), step % 2, "toggle at cycle {step}");
        assert_eq!(get(&engine, "q_n"), 1 - step % 2);
        assert_eq!(get(&engine, "count"), step % 16);
    }
    set(&mut engine, "k", 0);
    engine.cycle(1);
    assert_eq!(get(&engine, "q"), 1, "set");
    engine.cycle(3);
    assert_eq!(get(&engine, "q"), 1, "set holds");
    set(&mut engine, "j", 0);
    engine.cycle(2);
    assert_eq!(get(&engine, "q"), 1, "hold");
    set(&mut engine, "k", 1);
    engine.cycle(1);
    assert_eq!(get(&engine, "q"), 0, "reset");
    assert_eq!(get(&engine, "count"), 15);
    assert_eq!(state(&mut engine)["oscillating"], false);
}

#[test]
fn d_latch_is_transparent_and_flipflop_is_edge_triggered() {
    let mut engine = compiled(&example("06_d_latch_and_flipflop.phdl"));
    set(&mut engine, "en", 1);
    set(&mut engine, "d", 1);
    assert_eq!(get(&engine, "latch_q"), 1);
    let before = get(&engine, "ff_q");
    assert_eq!(before, 0);
    engine.cycle(1);
    assert_eq!(get(&engine, "ff_q"), 1);
    set(&mut engine, "en", 0);
    set(&mut engine, "d", 0);
    assert_eq!(get(&engine, "latch_q"), 1, "latch holds while en = 0");
    assert_eq!(get(&engine, "ff_q"), 1, "flip-flop holds between edges");
    engine.cycle(1);
    assert_eq!(get(&engine, "ff_q"), 0);
    set(&mut engine, "word_in", 0xa);
    assert_eq!(get(&engine, "word"), 0);
    engine.cycle(1);
    assert_eq!(get(&engine, "word"), 0xa);
}

#[test]
fn ring_oscillator_is_detected() {
    let single = "chip Ring(en) -> out:\n    x: Wire\n    x = ~x\n    out = x & en\n";
    let mut engine = compiled(single);
    assert_eq!(state(&mut engine)["oscillating"], true);
    assert!(!engine.cycle(1));
    let three = "
chip Ring3(en) -> out:
    a: Wire
    b = nand(a, en)
    c = not_(b)
    a = not_(c)
    out = a
";
    let mut engine = compiled(three);
    assert_eq!(state(&mut engine)["oscillating"], false);
    set(&mut engine, "en", 1);
    assert_eq!(state(&mut engine)["oscillating"], true);
    engine.reset();
    assert_eq!(state(&mut engine)["oscillating"], false);
}

#[test]
fn reg_counter_counts_with_enable() {
    let src = "chip Counter(en) -> count[4]:\n    count = reg(count + 1, en=en)\n";
    let mut engine = compiled(src);
    engine.cycle(3);
    assert_eq!(get(&engine, "count"), 0);
    set(&mut engine, "en", 1);
    engine.cycle(5);
    assert_eq!(get(&engine, "count"), 5);
    engine.cycle(12);
    assert_eq!(get(&engine, "count"), 1, "wraps at 16");
    engine.reset();
    assert_eq!(get(&engine, "count"), 0);
    assert_eq!(state(&mut engine)["cycle"], 0);
}

#[test]
fn counter_example() {
    let mut engine = compiled(&example("08_counter.phdl"));
    set(&mut engine, "en", 1);
    engine.cycle(23);
    assert_eq!(get(&engine, "fast"), 23 % 16);
    assert_eq!(get(&engine, "decade"), 3);
    assert_eq!(get(&engine, "slow"), 0);
    engine.cycle(1);
    assert_eq!(get(&engine, "slow"), 0);
    engine.cycle(6);
    assert_eq!(get(&engine, "decade"), 0);
    assert_eq!(get(&engine, "slow"), 1);
    set(&mut engine, "load", 1);
    set(&mut engine, "value", 7);
    engine.cycle(1);
    set(&mut engine, "load", 0);
    assert_eq!(get(&engine, "decade"), 7);
    assert_eq!(get(&engine, "wrap"), 0);
    engine.cycle(2);
    assert_eq!(get(&engine, "wrap"), 1);
}

#[test]
fn reg_init_and_feedback_shift_register() {
    let src = "
chip Lfsr() -> state[4]:
    feedback = state[3] ^ state[2]
    state = reg(cat(feedback, state[0:3]), init=1)
";
    let mut engine = compiled(src);
    let mut seen = std::collections::HashSet::new();
    for _ in 0..15 {
        assert!(seen.insert(get(&engine, "state")));
        engine.cycle(1);
    }
    assert_eq!(get(&engine, "state"), 1, "maximal-length LFSR has period 15");
}

#[test]
fn ram_writes_on_clock_and_reads_async() {
    let src = "
chip Mem(addr[3], din[8], we) -> dout[8]:
    dout = ram(addr, din, we)
";
    let mut engine = compiled(src);
    for addr in 0..8u64 {
        set(&mut engine, "addr", addr);
        set(&mut engine, "din", addr * 3 + 1);
        set(&mut engine, "we", 1);
        assert_eq!(get(&engine, "dout"), 0, "write happens only on the clock edge");
        engine.cycle(1);
        assert_eq!(get(&engine, "dout"), (addr * 3 + 1) as u128);
    }
    set(&mut engine, "we", 0);
    for addr in (0..8u64).rev() {
        set(&mut engine, "addr", addr);
        assert_eq!(get(&engine, "dout"), (addr * 3 + 1) as u128);
    }
    set(&mut engine, "din", 99);
    engine.cycle(1);
    assert_eq!(get(&engine, "dout"), 1, "no write while we = 0");
    engine.reset();
    assert_eq!(get(&engine, "dout"), 0, "reset clears ram");
}

#[test]
fn rom_reads_table_and_missing_entries_are_zero() {
    let src = "
chip Table(addr[3]) -> (value[8], squares[8]):
    value = rom(addr, [5, 10, 15], width=8)
    table = []
    for i in range(8):
        table = table + [i * i]
    squares = rom(addr, table, width=8)
";
    let mut engine = compiled(src);
    for (addr, expected) in [(0u64, 5u128), (1, 10), (2, 15), (3, 0), (7, 0)] {
        set(&mut engine, "addr", addr);
        assert_eq!(get(&engine, "value"), expected);
        assert_eq!(get(&engine, "squares"), (addr * addr) as u128);
    }
}

#[test]
fn clock_input_is_driven_by_cycle_and_not_settable() {
    let src = "
chip Toggle(clk) -> q:
    q_n: Wire
    master = nand(nand(q_n, ~clk), nand(q_n, ~clk))
    q = reg(~q)
    q_n = ~q
";
    let mut engine = compiled(src);
    let (ok, json) = engine.set_input("clk", 1);
    assert!(!ok);
    assert!(json.contains("clock"));
    engine.cycle(3);
    assert_eq!(get(&engine, "q"), 1);
    assert_eq!(get(&engine, "clk"), 0);
}

const PULSE_JK: &str = "
chip SR_Latch(s, r) -> (q, nq):
    q = not (r or nq)
    nq = not (s or q)

chip JK_Latch(j, k, c) -> (q, nq):
    q_in = j and c and nq
    nq_in = k and c and q
    q, nq = SR_Latch(q_in, nq_in)

chip Flank(inp) -> (c, out):
    out = c and inp
    c = not inp

chip JK_Flip_Flop(j, k, c) -> (q, nq):
    q, nq = JK_Latch(j, k, Flank(c)[1])
";

fn pulse(engine: &mut phdl_engine::Engine) {
    set(engine, "c", 1);
    set(engine, "c", 0);
}

#[test]
fn edge_detector_pulse_drives_jk_latch() {
    let mut engine = compiled(PULSE_JK);
    set(&mut engine, "j", 0);
    set(&mut engine, "k", 1);
    pulse(&mut engine);
    assert_eq!((get(&engine, "q"), get(&engine, "nq")), (0, 1), "reset");
    set(&mut engine, "j", 1);
    set(&mut engine, "k", 0);
    pulse(&mut engine);
    assert_eq!((get(&engine, "q"), get(&engine, "nq")), (1, 0), "set");
    set(&mut engine, "k", 1);
    for expected in [0, 1, 0, 1] {
        pulse(&mut engine);
        assert_eq!(
            (get(&engine, "q"), get(&engine, "nq")),
            (expected, 1 - expected),
            "toggle"
        );
    }
    set(&mut engine, "c", 1);
    let before = get(&engine, "q");
    set(&mut engine, "j", 0);
    set(&mut engine, "j", 1);
    assert_eq!(get(&engine, "q"), before, "no change while c stays high");
    assert_eq!(state(&mut engine)["oscillating"], false);
}

#[test]
fn oscillating_flag_clears_once_the_circuit_settles_again() {
    let mut engine = compiled(PULSE_JK.replace("JK_Latch(j, k, Flank(c)[1])", "JK_Latch(j, k, c)").as_str());
    set(&mut engine, "j", 1);
    set(&mut engine, "k", 1);
    set(&mut engine, "c", 1);
    assert_eq!(state(&mut engine)["oscillating"], true, "j = k = c = 1 races");
    set(&mut engine, "c", 0);
    assert_eq!(state(&mut engine)["oscillating"], false, "stable again");
    assert!(engine.cycle(1));
}

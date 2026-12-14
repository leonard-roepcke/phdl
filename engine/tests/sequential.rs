mod common;

use common::{compiled, example, get, set, state};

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
    q = reg(~q)
    seen = q & clk
";
    let mut engine = compiled(src);
    let (ok, json) = engine.set_input("clk", 1);
    assert!(!ok);
    assert!(json.contains("clock"));
    engine.cycle(3);
    assert_eq!(get(&engine, "q"), 1);
    assert_eq!(get(&engine, "clk"), 0);
}

#[test]
fn sr_flipflop_example_sets_resets_and_holds() {
    let mut engine = compiled(&example("05_sr_latch.phdl"));
    for (set_value, reset_value, expected) in [(1, 0, 1), (0, 0, 1), (0, 1, 0), (0, 0, 0), (1, 1, 0), (1, 0, 1)] {
        set(&mut engine, "set", set_value);
        set(&mut engine, "reset", reset_value);
        engine.cycle(1);
        assert_eq!((get(&engine, "q"), get(&engine, "q_n")), (expected, 1 - expected));
    }
}

#[test]
fn d_flipflop_and_bit_example() {
    let mut engine = compiled(&example("06_d_latch_and_flipflop.phdl"));
    set(&mut engine, "d", 1);
    assert_eq!(get(&engine, "ff_q"), 0, "no change before the clock");
    engine.cycle(1);
    assert_eq!((get(&engine, "ff_q"), get(&engine, "bit_q")), (1, 0), "bit holds without load");
    set(&mut engine, "load", 1);
    set(&mut engine, "word_in", 0xa);
    engine.cycle(1);
    assert_eq!((get(&engine, "bit_q"), get(&engine, "word")), (1, 0xa));
    set(&mut engine, "load", 0);
    set(&mut engine, "d", 0);
    set(&mut engine, "word_in", 0x3);
    engine.cycle(1);
    assert_eq!((get(&engine, "ff_q"), get(&engine, "bit_q"), get(&engine, "word")), (0, 1, 0xa));
}

#[test]
fn jk_flipflop_example_toggles_once_per_clock() {
    let mut engine = compiled(&example("07_jk_flipflop.phdl"));
    set(&mut engine, "clr", 1);
    engine.cycle(1);
    assert_eq!((get(&engine, "q"), get(&engine, "count")), (0, 0));
    set(&mut engine, "clr", 0);
    set(&mut engine, "j", 1);
    set(&mut engine, "k", 1);
    for step in 1..=8u128 {
        engine.cycle(1);
        assert_eq!(get(&engine, "q"), step % 2, "toggle at cycle {step}");
        assert_eq!(get(&engine, "q_n"), 1 - step % 2);
        assert_eq!(get(&engine, "count"), step);
    }
    set(&mut engine, "k", 0);
    engine.cycle(3);
    assert_eq!(get(&engine, "q"), 1, "set holds");
    set(&mut engine, "j", 0);
    engine.cycle(2);
    assert_eq!(get(&engine, "q"), 1, "hold");
    set(&mut engine, "k", 1);
    engine.cycle(1);
    assert_eq!(get(&engine, "q"), 0, "reset");
    assert_eq!(get(&engine, "count"), 14);
}

const USER_JK: &str = "
chip SR_Latch(s, r) -> (q, nq):
    q = reg(0 if r else (1 if s else q))
    nq = not q

chip JK_Latch(j, k, c) -> (q, nq):
    q_in = j and c and nq
    nq_in = k and c and q
    q, nq = SR_Latch(q_in, nq_in)

chip Flank(inp) -> out:
    prev = reg(inp)
    out = inp and not prev

chip JK_Flip_Flop(j, k, c) -> (q, nq):
    q, nq = JK_Latch(j, k, Flank(c))
";

fn press_c(engine: &mut phdl_engine::engine::Engine, cycles_high: u32) {
    set(engine, "c", 1);
    engine.cycle(cycles_high);
    set(engine, "c", 0);
    engine.cycle(1);
}

#[test]
fn user_jk_flipflop_toggles_once_per_rising_edge_of_c() {
    let mut engine = compiled(USER_JK);
    assert_eq!((get(&engine, "q"), get(&engine, "nq")), (0, 1));
    set(&mut engine, "j", 1);
    set(&mut engine, "k", 1);
    engine.cycle(3);
    assert_eq!(get(&engine, "q"), 0, "no toggle without an edge on c");
    press_c(&mut engine, 5);
    assert_eq!(get(&engine, "q"), 1, "one toggle even if c stays high");
    press_c(&mut engine, 1);
    assert_eq!(get(&engine, "q"), 0);
    set(&mut engine, "j", 0);
    press_c(&mut engine, 2);
    assert_eq!(get(&engine, "q"), 0, "k resets");
    set(&mut engine, "j", 1);
    set(&mut engine, "k", 0);
    press_c(&mut engine, 2);
    assert_eq!((get(&engine, "q"), get(&engine, "nq")), (1, 0), "j sets");
    set(&mut engine, "j", 0);
    press_c(&mut engine, 2);
    assert_eq!(get(&engine, "q"), 1, "j=k=0 holds");
}

#[test]
fn user_jk_flipflop_translates_to_equivalent_hdl_and_vhdl() {
    use phdl_engine::lang::{Lang, from_phdl};
    for lang in [Lang::Hdl, Lang::Vhdl] {
        let translated = from_phdl(lang, USER_JK).expect("translates");
        common::assert_equivalent((Lang::Phdl, USER_JK), (lang, &translated), 60);
    }
}

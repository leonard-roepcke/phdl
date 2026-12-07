mod common;

use common::{compiled, example, get, set};

#[test]
fn gates_from_nand_truth_tables() {
    let mut engine = compiled(&example("01_gates_from_nand.phdl"));
    for lhs in 0..2u64 {
        for rhs in 0..2u64 {
            set(&mut engine, "a", lhs);
            set(&mut engine, "b", rhs);
            let expected = [
                ("not_a", 1 - lhs),
                ("a_and_b", lhs & rhs),
                ("a_or_b", lhs | rhs),
                ("a_nor_b", 1 - (lhs | rhs)),
                ("a_xor_b", lhs ^ rhs),
                ("a_xnor_b", 1 - (lhs ^ rhs)),
            ];
            for (name, value) in expected {
                assert_eq!(get(&engine, name), value as u128, "{name} for a={lhs} b={rhs}");
            }
        }
    }
}

#[test]
fn builtin_gate_functions_are_bitwise_and_variadic() {
    let src = "
chip Top(a[4], b[4], c[4]) -> (n3[4], x[4], xn[4], o[4], inv[4], copy[4]):
    n3 = nand(a, b, c)
    x = xor(a, b)
    xn = xnor(a, b)
    o = or_(a, b, c)
    inv = not_(a)
    copy = buf(a)
";
    let mut engine = compiled(src);
    for (lhs, rhs, third) in [(0b1100, 0b1010, 0b1111), (0b0110, 0b0011, 0b0101), (15, 15, 15)] {
        set(&mut engine, "a", lhs);
        set(&mut engine, "b", rhs);
        set(&mut engine, "c", third);
        assert_eq!(get(&engine, "n3"), (!(lhs & rhs & third) & 15) as u128);
        assert_eq!(get(&engine, "x"), (lhs ^ rhs) as u128);
        assert_eq!(get(&engine, "xn"), (!(lhs ^ rhs) & 15) as u128);
        assert_eq!(get(&engine, "o"), (lhs | rhs | third) as u128);
        assert_eq!(get(&engine, "inv"), (!lhs & 15) as u128);
        assert_eq!(get(&engine, "copy"), lhs as u128);
    }
}

#[test]
fn mux_and_decoder_example() {
    let mut engine = compiled(&example("04_mux_and_decoder.phdl"));
    let data = [0x3, 0xa, 0x5, 0xc];
    for (i, value) in data.iter().enumerate() {
        set(&mut engine, &format!("d{i}"), *value);
    }
    for sel in 0..4u64 {
        set(&mut engine, "sel", sel);
        assert_eq!(get(&engine, "out"), data[sel as usize] as u128);
        assert_eq!(get(&engine, "bit"), (data[sel as usize] & 1) as u128);
        assert_eq!(get(&engine, "onehot"), 1 << sel);
    }
}

#[test]
fn operators_compare_and_shift() {
    let src = "
chip Top(a[8], b[8]) -> (lt, le, gt, ge, eq, ne, shl[8], shr[8], diff[8], neg[8], any, all, parity):
    lt = a < b
    le = a <= b
    gt = a > b
    ge = a >= b
    eq = a == b
    ne = a != b
    shl = a << 3
    shr = a >> 2
    diff = a - b
    neg = -a
    any = reduce_or(a)
    all = reduce_and(a)
    parity = reduce_xor(a)
";
    let mut engine = compiled(src);
    for (lhs, rhs) in [(0u64, 0u64), (5, 9), (200, 17), (255, 255), (128, 127), (1, 0)] {
        set(&mut engine, "a", lhs);
        set(&mut engine, "b", rhs);
        let checks = [
            ("lt", (lhs < rhs) as u64),
            ("le", (lhs <= rhs) as u64),
            ("gt", (lhs > rhs) as u64),
            ("ge", (lhs >= rhs) as u64),
            ("eq", (lhs == rhs) as u64),
            ("ne", (lhs != rhs) as u64),
            ("shl", (lhs << 3) & 255),
            ("shr", lhs >> 2),
            ("diff", lhs.wrapping_sub(rhs) & 255),
            ("neg", lhs.wrapping_neg() & 255),
            ("any", (lhs != 0) as u64),
            ("all", (lhs == 255) as u64),
            ("parity", (lhs.count_ones() % 2) as u64),
        ];
        for (name, value) in checks {
            assert_eq!(get(&engine, name), value as u128, "{name} for a={lhs} b={rhs}");
        }
    }
}

#[test]
fn slices_cat_rep_and_extension() {
    let src = "
chip Top(a[8]) -> (low[4], high[4], swapped[8], top2[2], twice[16], wide[12], signed[12], last):
    low = a[0:4]
    high = a[4:]
    swapped = cat(high, low)
    top2 = a[-2:]
    twice = rep(a, 2)
    wide = zext(a, 12)
    signed = sext(a, len(a) + 4)
    last = a[-1]
";
    let mut engine = compiled(src);
    set(&mut engine, "a", 0xb5);
    assert_eq!(get(&engine, "low"), 0x5);
    assert_eq!(get(&engine, "high"), 0xb);
    assert_eq!(get(&engine, "swapped"), 0x5b);
    assert_eq!(get(&engine, "top2"), 0b10);
    assert_eq!(get(&engine, "twice"), 0xb5b5);
    assert_eq!(get(&engine, "wide"), 0x0b5);
    assert_eq!(get(&engine, "signed"), 0xfb5);
    assert_eq!(get(&engine, "last"), 1);
}

#[test]
fn open_inputs_read_as_zero_without_const_nodes() {
    let src = "chip Half(a, b) -> (s, c):\n    s = a ^ b\n    c = a & b\n\n\
chip M(a, b) -> (out, idle, sum):\n    x = or_(_, a)\n    y = not_(_)\n    h = Half(_, b)\n    sum, carry, _ = (h.s, h.c, y)\n    out = x\n    idle = _\n";
    let mut engine = compiled(&format!("# top: M\n{src}"));
    set(&mut engine, "a", 1);
    set(&mut engine, "b", 1);
    assert_eq!(get(&engine, "out"), 1);
    assert_eq!(get(&engine, "idle"), 0);
    assert_eq!(get(&engine, "sum"), 1);
    let (_, view) = engine.view("");
    assert!(
        !view.contains("\"kind\":\"const\""),
        "open inputs must not draw const nodes: {view}"
    );
}

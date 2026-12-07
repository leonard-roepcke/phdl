mod common;

use common::{compiled, example, get, set};

const ADDER: &str = "
chip FullAdder(a, b, cin) -> (sum, cout):
    sum = a ^ b ^ cin
    cout = (a & b) | (cin & (a ^ b))

chip Add[N](a[N], b[N], cin) -> (sum[N], cout):
    carry = cin
    for i in range(N):
        sum[i], carry = FullAdder(a[i], b[i], carry)
    cout = carry
";

#[test]
fn ripple_adder_4bit_exhaustive() {
    let src = format!("{ADDER}\nchip Top(a[4], b[4], cin) -> (sum[4], cout):\n    sum, cout = Add(a, b, cin)\n");
    let mut engine = compiled(&src);
    for lhs in 0..16u64 {
        for rhs in 0..16u64 {
            for cin in 0..2u64 {
                set(&mut engine, "a", lhs);
                set(&mut engine, "b", rhs);
                set(&mut engine, "cin", cin);
                let total = lhs + rhs + cin;
                assert_eq!(get(&engine, "sum"), (total & 15) as u128, "{lhs}+{rhs}+{cin}");
                assert_eq!(get(&engine, "cout"), (total >> 4) as u128, "{lhs}+{rhs}+{cin}");
            }
        }
    }
}

#[test]
fn operator_adder_4bit_exhaustive() {
    let mut engine = compiled("chip Top(a[4], b[4]) -> s[4]:\n    s = a + b\n");
    for lhs in 0..16u64 {
        for rhs in 0..16u64 {
            set(&mut engine, "a", lhs);
            set(&mut engine, "b", rhs);
            assert_eq!(get(&engine, "s"), ((lhs + rhs) & 15) as u128);
        }
    }
}

#[test]
fn full_adder_example_matches_nand_version() {
    let mut engine = compiled(&example("02_full_adder.phdl"));
    for bits in 0..8u64 {
        set(&mut engine, "a", bits & 1);
        set(&mut engine, "b", (bits >> 1) & 1);
        set(&mut engine, "cin", bits >> 2);
        let total = (bits & 1) + ((bits >> 1) & 1) + (bits >> 2);
        assert_eq!(get(&engine, "sum"), (total & 1) as u128);
        assert_eq!(get(&engine, "cout"), (total >> 1) as u128);
        assert_eq!(get(&engine, "match"), 1);
    }
}

#[test]
fn generic_params_are_inferred_explicit_or_defaulted() {
    let src = format!(
        "{ADDER}
chip Wrap[W=6](x[W]) -> y[W]:
    y, _ = Add(x, x, 0)

chip Top(a[4], b[8], c[16]) -> (s4[4], s8[8], s16[16], k[12], d[6]):
    s4, _ = Add(a, a, 0)
    s8, _ = Add[8](b, b, 1)
    s16, _ = Add[N=16](c, 1, 0)
    k, _ = Add[12](0, 5, 0)
    d = Wrap(0b111)
"
    );
    let mut engine = compiled(&src);
    set(&mut engine, "a", 7);
    set(&mut engine, "b", 100);
    set(&mut engine, "c", 0xffff);
    assert_eq!(get(&engine, "s4"), 14);
    assert_eq!(get(&engine, "s8"), 201);
    assert_eq!(get(&engine, "s16"), 0);
    assert_eq!(get(&engine, "k"), 5);
    assert_eq!(get(&engine, "d"), 14);
}

#[test]
fn calculator_example_adds_and_subtracts() {
    let mut engine = compiled(&example("03_ripple_adder_generic.phdl"));
    for (lhs, rhs) in [(10u64, 3u64), (3, 10), (200, 100), (127, 1)] {
        set(&mut engine, "a", lhs);
        set(&mut engine, "b", rhs);
        set(&mut engine, "sub", 0);
        assert_eq!(get(&engine, "result"), ((lhs + rhs) & 255) as u128);
        assert_eq!(get(&engine, "carry"), ((lhs + rhs) >> 8) as u128);
        set(&mut engine, "sub", 1);
        assert_eq!(get(&engine, "result"), (lhs.wrapping_sub(rhs) & 255) as u128);
        assert_eq!(get(&engine, "carry"), (lhs >= rhs) as u128);
    }
    set(&mut engine, "sub", 0);
    set(&mut engine, "a", 127);
    set(&mut engine, "b", 1);
    assert_eq!(get(&engine, "overflow"), 1);
}

#[test]
fn alu_example_all_operations() {
    let mut engine = compiled(&example("09_alu.phdl"));
    for (lhs, rhs) in [(200u64, 100u64), (5, 9), (0, 0), (0x81, 0x7f)] {
        set(&mut engine, "a", lhs);
        set(&mut engine, "b", rhs);
        let expected = [
            (lhs + rhs) & 255,
            lhs.wrapping_sub(rhs) & 255,
            lhs & rhs,
            lhs | rhs,
            lhs ^ rhs,
            !lhs & 255,
            (lhs << 1) & 255,
            lhs >> 1,
        ];
        for (op, value) in expected.iter().enumerate() {
            set(&mut engine, "op", op as u64);
            assert_eq!(get(&engine, "result"), *value as u128, "op {op} a={lhs} b={rhs}");
            assert_eq!(get(&engine, "zero"), (*value == 0) as u128);
            assert_eq!(get(&engine, "negative"), (*value >> 7) as u128);
        }
        set(&mut engine, "op", 0);
        assert_eq!(get(&engine, "carry"), ((lhs + rhs) >> 8) as u128);
        set(&mut engine, "op", 1);
        assert_eq!(get(&engine, "carry"), (lhs >= rhs) as u128);
    }
}

#[test]
fn recursion_with_params_builds_a_tree() {
    let src = "
chip OrTree[N](x[N]) -> out:
    if N == 1:
        out = x[0]
    else:
        half = N // 2
        out = OrTree(x[0:half]) | OrTree(x[half:N])

chip Top(x[13]) -> any:
    any = OrTree(x)
";
    let mut engine = compiled(src);
    assert_eq!(get(&engine, "any"), 0);
    set(&mut engine, "x", 1 << 12);
    assert_eq!(get(&engine, "any"), 1);
}

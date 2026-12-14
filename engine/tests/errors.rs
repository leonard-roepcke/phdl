mod common;

use common::{compile_error, example};
use phdl_engine::Engine;

fn assert_error(src: &str, line: u64, col: u64, needle: &str) {
    let error = compile_error(src);
    let msg = error["msg"].as_str().unwrap();
    assert!(msg.contains(needle), "message {msg:?} does not contain {needle:?}");
    assert_eq!(
        (error["line"].as_u64().unwrap(), error["col"].as_u64().unwrap()),
        (line, col),
        "location of {msg:?}"
    );
    assert!(error["end_col"].as_u64().unwrap() > col);
}

#[test]
fn width_mismatch_reports_both_widths() {
    assert_error(
        "chip Top(a[8], b[4]) -> out[8]:\n    out = a & b\n",
        2,
        11,
        "width mismatch in '&': 8 bits vs 4 bits",
    );
    assert_error(
        "chip Top(a[8]) -> out[4]:\n    out = a\n",
        2,
        5,
        "expected 4 bits, got 8",
    );
    let src = "chip Inner(x[4]) -> y[4]:\n    y = x\n\nchip Top(a[8]) -> out[4]:\n    out = Inner(a)\n";
    assert_error(
        src,
        5,
        17,
        "width mismatch for input 'x' of Inner: expected 4 bits, got 8",
    );
    assert_error(
        "chip Top(a[2]) -> out[2]:\n    out = a + 7\n",
        2,
        11,
        "value 7 does not fit in 2 bits",
    );
}

#[test]
fn undriven_output_is_an_error_and_undriven_wire_a_warning() {
    assert_error(
        "chip Top(a) -> (x, y):\n    x = a\n",
        1,
        20,
        "output 'y' is never driven",
    );
    assert_error(
        "chip Top(a) -> y[4]:\n    y[0] = a\n    y[2] = a\n",
        1,
        16,
        "bit(s) 1, 3 are never driven",
    );
    let mut engine = Engine::new();
    let (ok, json) = engine.compile("chip Top(a) -> y:\n    w: Wire[2]\n    y = a | w[1]\n");
    assert!(ok, "{json}");
    assert!(json.contains("wire 'w' is never driven"), "{json}");
}

#[test]
fn double_drive_is_an_error() {
    assert_error(
        "chip Top(a, b) -> y:\n    y = a\n    y = b\n",
        3,
        5,
        "'y' bit 0 is driven twice (first driven on line 2)",
    );
    assert_error(
        "chip Top(a) -> y[2]:\n    y = cat(a, a)\n    y[1] = a\n",
        3,
        5,
        "driven twice",
    );
}

#[test]
fn unknown_names_suggest_alternatives() {
    assert_error(
        "chip Top(carry) -> y:\n    y = cary\n",
        2,
        9,
        "unknown name 'cary'; did you mean 'carry'?",
    );
    assert_error(
        "chip Top(a) -> y:\n    y = nan(a, a)\n",
        2,
        9,
        "unknown function or chip 'nan'; did you mean 'nand'?",
    );
    assert_error(
        "chip Top(a) -> y:\n    y = FullAdder(a)\n",
        2,
        9,
        "unknown function or chip 'FullAdder'",
    );
}

#[test]
fn errors_inside_instances_carry_the_instance_path() {
    let src = "
chip Leaf(a) -> y:
    y = a & missing

chip Mid(a) -> y:
    y = Leaf(a)

chip Top(a) -> y:
    inner = Mid(a)
    y = inner
";
    assert_error(src, 3, 13, "in Top/inner/y: unknown name 'missing'");
}

#[test]
fn parse_errors_have_locations() {
    assert_error(
        "chip Top(a) -> y\n    y = a\n",
        1,
        17,
        "expected ':' at the end of the chip header",
    );
    assert_error("chip Top(a) -> y:\n    y = (a & \n", 2, 9, "'(' was never closed");
    assert_error("chip Top(a) -> y:\n    y = a $ a\n", 2, 11, "unexpected character '$'");
    assert_error(
        "chip Top(a) -> y:\n        y = a\n      z = a\n",
        3,
        7,
        "unindent does not match",
    );
    assert_error("chip Top(a) -> y:\ny = a\n", 2, 1, "expected an indented block");
    assert_error(
        "chip Top(a) -> y:\n    a + 1 = y\n",
        2,
        5,
        "cannot assign to this expression",
    );
    assert_error("chip Top(a) -> y:\n    y = 0b102\n", 2, 9, "invalid number literal");
}

#[test]
fn semantic_errors() {
    assert_error(
        "chip Top(a) -> y:\n    a = 1\n    y = a\n",
        2,
        5,
        "cannot assign to input port 'a'",
    );
    assert_error(
        "chip Top(a[4]) -> y:\n    y = a[4]\n",
        2,
        11,
        "index 4 is out of range for width 4",
    );
    assert_error("chip Top(a[4]) -> y:\n    if a:\n        y = 1\n", 2, 8, "compile time");
    assert_error(
        "chip Top(a) -> y:\n    assert 1 == 2, \"math is broken\"\n    y = a\n",
        2,
        5,
        "assertion failed: math is broken",
    );
    assert_error(
        "chip Top(a[4]) -> y:\n    y = not a\n",
        2,
        9,
        "'not' needs a 1-bit value",
    );
    assert_error(
        "chip Add[N](a[N]) -> y[N]:\n    y = a\n\nchip Top(a) -> y:\n    y = Add(1)\n",
        5,
        9,
        "cannot infer parameter 'N' of Add",
    );
    assert_error(
        "chip Top(a) -> y:\n    y = a\n    x: Wire\n    x = x\n",
        4,
        5,
        "driven by itself",
    );
    assert_error(
        "chip R[N](a) -> y:\n    y = R[N + 1](a)\n\nchip Top(a) -> y:\n    y = R[0](a)\n",
        1,
        6,
        "nested more than 64 levels",
    );
    assert_error(
        "chip Top(a) -> y:\n    for i in range(100000000):\n        y = a\n",
        3,
        9,
        "driven twice",
    );
    assert_error(
        "chip Top(a) -> y:\n    for i in range(100000000):\n        pass\n    y = a\n",
        3,
        9,
        "too large",
    );
    assert_error(
        "chip A(a) -> y:\n    y = a\nchip A(b) -> y:\n    y = b\n",
        3,
        6,
        "defined twice",
    );
    assert_error("chip Top(a, a) -> y:\n    y = a\n", 1, 13, "declared twice");
    assert_error("chip Top[N](a) -> y:\n    y = a\n", 1, 10, "without a default");
    assert_error(
        "# top: Nope\nchip Top(a) -> y:\n    y = a\n",
        1,
        1,
        "top chip 'Nope' is not defined",
    );
    assert_error("", 1, 1, "no chips defined");
}

#[test]
fn unused_chips_are_checked_too() {
    let src = "chip Broken(a) -> y:\n    y = a + b\n\nchip Top(a) -> y:\n    y = a\n";
    assert_error(src, 2, 13, "unknown name 'b'");
}

fn mutations(src: &str) -> Vec<String> {
    let chars: Vec<char> = src.chars().collect();
    let mut variants = Vec::new();
    let mut seed: u64 = 0x2545_f491_4f6c_dd1d;
    let junk = [
        '(', ')', '[', ']', ':', '=', ' ', '\n', '\t', '#', 'x', '0', '9', '-', '*', '"', ',', '.', '~',
    ];
    for round in 0..60 {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        let pos = (seed as usize) % chars.len().max(1);
        let mut variant = chars.clone();
        match round % 3 {
            0 => {
                variant.remove(pos.min(variant.len().saturating_sub(1)));
            }
            1 => variant.insert(pos, junk[(seed >> 20) as usize % junk.len()]),
            _ => {
                let last = variant.len() - 1;
                variant[pos.min(last)] = junk[(seed >> 30) as usize % junk.len()];
            }
        }
        variants.push(variant.into_iter().collect());
    }
    variants
}

#[test]
fn garbage_and_truncated_inputs_never_panic() {
    let mut inputs: Vec<String> = vec![
        "".into(),
        "\n\n\n".into(),
        "chip".into(),
        "chip X".into(),
        "chip X(".into(),
        "chip X(a) ->".into(),
        "chip X(a) -> y:".into(),
        "((((((((((((((((((((((((((((((((((((".into(),
        format!("chip T(a) -> y:\n    y = {}a{}\n", "(".repeat(500), ")".repeat(500)),
        format!("chip T(a) -> y:\n    y = {}a\n", "~".repeat(5000)),
        format!("chip T(a) -> y:\n    y = {}a\n", "not ".repeat(5000)),
        "chip T(a) -> y:\n    y = 99999999999999999999999999999999999999999999999\n".into(),
        "chip T(a) -> y:\n    y = 2 ** 200\n".into(),
        "chip T(a) -> y:\n    y = 1 << 1000\n".into(),
        "chip T(a) -> y:\n    y = 1 // 0\n".into(),
        "chip T(a) -> y:\n    y = rep(a, 170141183460469231731687303715884105727)\n".into(),
        "chip T(a) -> y:\n    y = a[0:-170141183460469231731687303715884105727]\n".into(),
        "chip T(a) -> y:\n    for i in range(0, 10, -170141183460469231731687303715884105727 - 1):\n        pass\n    y = a\n".into(),
        "chip T(a) -> y[5000]:\n    y = 0\n".into(),
        "chip T(a[20]) -> y:\n    y = ram(a, a, 1)[0]\n".into(),
        "chip T(a) -> y:\n    y = rom(a, [1, 2, 3])\n".into(),
        "\u{feff}chip T(a) -> y:\n    y = a ü\n".into(),
        "chip T(a) -> y:\n\ty = a\n".into(),
        "chip T(a) -> y: y = a\n".into(),
        "chip T(a) -> y:\n    y = a \\\n        & a\n".into(),
    ];
    for name in std::fs::read_dir(format!("{}/../examples", env!("CARGO_MANIFEST_DIR"))).unwrap() {
        let file = name.unwrap().file_name().into_string().unwrap();
        let src = example(&file);
        for cut in (0..src.len()).step_by(97) {
            if src.is_char_boundary(cut) {
                inputs.push(src[..cut].to_string());
            }
        }
        inputs.extend(mutations(&src));
    }
    for input in &inputs {
        let mut engine = Engine::new();
        let (ok, json) = engine.compile(input);
        let parsed: serde_json::Value = serde_json::from_str(&json).expect("json");
        assert_eq!(parsed["ok"], ok);
        if ok {
            engine.cycle(3);
            let _ = engine.view("");
            let _ = engine.state();
            let _ = engine.history(0);
        } else {
            assert!(parsed["errors"][0]["line"].as_u64().unwrap() >= 1);
        }
    }
}

#[test]
fn loop_of_gates_is_an_error_like_in_nand2tetris() {
    let latch = "chip Top(s, r) -> (q, nq):\n    q = nor(r, nq)\n    nq = nor(s, q)\n";
    assert_error(latch, 1, 6, "loop of gates through q, nq; feedback must go through reg()");
    let nested = "chip Ring(en) -> out:\n    x: Wire\n    x = ~(x & en)\n    out = x\n\nchip Top(en) -> y:\n    y = Ring(en)\n";
    assert_error(nested, 1, 6, "chip 'Ring' has a loop of gates through x");
}

#[test]
fn feedback_through_reg_compiles() {
    let mut engine = phdl_engine::Engine::new();
    let (ok, json) = engine.compile("chip Top(en) -> q:\n    q = reg(~q, en=en)\n");
    assert!(ok, "{json}");
}

#[test]
fn unused_chip_with_a_gate_loop_is_an_error() {
    let src = "chip Latch(s, r) -> q:\n    nq: Wire\n    q = nor(r, nq)\n    nq = nor(s, q)\n\nchip Top(a) -> y:\n    y = a\n";
    assert_error(src, 1, 6, "chip 'Latch' has a loop of gates");
}

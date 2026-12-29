mod common;

use common::{assert_equivalent, compiled_lang, example, get, set};
use phdl_engine::Engine;
use phdl_engine::lang::{LIBRARY_BEGIN, Lang, from_phdl, to_phdl};
use serde_json::Value;

fn phdl_of(hdl: &str) -> String {
    to_phdl(Lang::Hdl, hdl).expect("translates").text
}

fn hdl_error(hdl: &str) -> Value {
    let mut engine = Engine::new();
    let (ok, json) = engine.compile_lang(Lang::Hdl, hdl, None);
    assert!(!ok, "expected an error, got {json}");
    let parsed: Value = serde_json::from_str(&json).expect("json");
    parsed["errors"][0].clone()
}

const AND: &str = "\
/** And gate built from Nand. */
CHIP And {
    IN a, b;
    OUT out;

    PARTS:
    // invert the nand
    Nand(a=a, b=b, out=nab);
    Nand(a=nab, b=nab, out=out);
}
";

#[test]
fn and_from_nand_matches_phdl_and() {
    let phdl = phdl_of(AND);
    assert!(phdl.contains("chip And(a, b) -> out:"), "{phdl}");
    assert!(phdl.contains("nab = nand(a, b)"), "{phdl}");
    let reference = "chip And(a, b) -> out:\n    out = a & b\n";
    assert_equivalent((Lang::Phdl, reference), (Lang::Hdl, AND), 16);
}

#[test]
fn comments_become_hash_lines_with_source_lines() {
    let translation = to_phdl(Lang::Hdl, AND).expect("translates");
    let lines: Vec<&str> = translation.text.lines().collect();
    let doc = lines
        .iter()
        .position(|line| *line == "# And gate built from Nand.")
        .expect("doc comment");
    assert!(lines[doc + 1].starts_with("chip And"));
    let body = lines
        .iter()
        .position(|line| *line == "    # invert the nand")
        .expect("body comment");
    assert_eq!(translation.lines[body], 7);
    let part = lines
        .iter()
        .position(|line| line.contains("out = nand(nab, nab)"))
        .expect("part");
    assert_eq!(translation.lines[part], 9);
}

#[test]
fn not16_with_subscripted_outputs() {
    let hdl = "\
CHIP Swap {
    IN in[16];
    OUT out[16], low[8], top;
    PARTS:
    Not16(in=in, out[0..7]=low, out[8..15]=hi, out[15]=top);
    Not16(in[0..7]=hi, in[8..15]=low, out=out);
}
";
    let reference = "chip Swap(in_[16]) -> (out[16], low[8], top):\n    low = ~in_[0:8]\n    top = ~in_[15]\n    out = cat(~~in_[8:16], ~~in_[0:8])\n";
    assert_equivalent((Lang::Phdl, reference), (Lang::Hdl, hdl), 30);
}

#[test]
fn mux4way16_from_mux16_parts_in_any_order() {
    let hdl = "\
CHIP Pick {
    IN a[16], b[16], c[16], d[16], sel[2];
    OUT out[16];
    PARTS:
    Mux16(a=ab, b=cd, sel=sel[1], out=out);
    Mux16(a=a, b=b, sel=sel[0], out=ab);
    Mux16(a=c, b=d, sel=sel[0], out=cd);
}
";
    let reference = "chip Pick(a[16], b[16], c[16], d[16], sel[2]) -> out[16]:\n    out = (d if sel[0] else c) if sel[1] else (b if sel[0] else a)\n";
    assert_equivalent((Lang::Phdl, reference), (Lang::Hdl, hdl), 40);
}

#[test]
fn library_chips_are_emitted_only_when_used() {
    let hdl = "CHIP Top { IN in, sel[3]; OUT a, h; PARTS: DMux8Way(in=in, sel=sel, a=a, h=h); }";
    let phdl = phdl_of(hdl);
    assert!(phdl.starts_with(LIBRARY_BEGIN), "{phdl}");
    assert!(phdl.contains("chip DMux8Way"));
    assert!(!phdl.contains("chip ALU"));
    let engine = compiled_lang(Lang::Hdl, hdl);
    let _ = engine;
}

#[test]
fn user_chip_overrides_builtin() {
    let hdl = "\
CHIP Not { IN in; OUT out; PARTS: Nand(a=in, b=true, out=out); }
CHIP Top { IN x; OUT y; PARTS: Not(in=x, out=y); }
";
    let phdl = phdl_of(hdl);
    assert!(phdl.contains("y = Not(in_=x)"), "{phdl}");
    assert_equivalent((Lang::Phdl, "chip Top(x) -> y:\n    y = ~x\n"), (Lang::Hdl, hdl), 8);
}

#[test]
fn true_false_constants_fill_the_pin() {
    let hdl = "\
CHIP Consts {
    IN a[4];
    OUT out[16], one;
    PARTS:
    Or16(a[0..3]=a, a[4..7]=true, b=false, out=out);
    And(a=true, b=true, out=one);
}
";
    let reference = "chip Consts(a[4]) -> (out[16], one):\n    out = cat(a, zext(0xf, 4), zext(0, 8))\n    one = 1\n";
    assert_equivalent((Lang::Phdl, reference), (Lang::Hdl, hdl), 20);
}

#[test]
fn undriven_output_bits_read_zero() {
    let hdl = "CHIP Half { IN a[4]; OUT out[8]; PARTS: Not16(in[0..3]=a, out[0..3]=out[0..3]); }";
    let mut engine = compiled_lang(Lang::Hdl, hdl);
    set(&mut engine, "a", 0b0101);
    assert_eq!(get(&engine, "out"), 0b1010);
}

#[test]
fn dff_and_bit_counter() {
    let hdl = "\
CHIP Count {
    IN en;
    OUT count[16], toggle;
    PARTS:
    Inc16(in=count, out=next);
    Register(in=next, load=en, out=count);
    Not(in=t, out=nt);
    DFF(in=nt, out=t, out=toggle);
    Bit(in=en, load=true, out=unused);
}
";
    let mut engine = compiled_lang(Lang::Hdl, hdl);
    set(&mut engine, "en", 1);
    engine.cycle(5);
    assert_eq!(get(&engine, "count"), 5);
    assert_eq!(get(&engine, "toggle"), 1);
    let reference =
        "chip Count(en) -> (count[16], toggle):\n    count = reg(count + 1, en=en)\n    toggle = reg(~toggle)\n";
    assert_equivalent((Lang::Phdl, reference), (Lang::Hdl, hdl), 40);
}

#[test]
fn ram_and_alu_builtins() {
    let hdl = "\
CHIP Mem {
    IN in[16], load, address[3], zx, nx, zy, ny, f, no;
    OUT out[16], zr, ng;
    PARTS:
    RAM8(in=in, load=load, address=address, out=m);
    ALU(x=m, y=in, zx=zx, nx=nx, zy=zy, ny=ny, f=f, no=no, out=out, zr=zr, ng=ng);
}
";
    let mut engine = compiled_lang(Lang::Hdl, hdl);
    set(&mut engine, "in_", 7);
    set(&mut engine, "load", 1);
    set(&mut engine, "address", 2);
    engine.cycle(1);
    set(&mut engine, "load", 0);
    set(&mut engine, "in_", 5);
    set(&mut engine, "f", 1);
    assert_eq!(get(&engine, "out"), 12);
}

#[test]
fn unknown_chip_error_points_at_hdl_line() {
    let error = hdl_error("CHIP A {\n    IN a;\n    OUT out;\n    PARTS:\n    Nope(a=a, out=out);\n}\n");
    assert_eq!(error["line"], 5);
    assert!(error["msg"].as_str().unwrap().contains("unknown chip 'Nope'"));
}

#[test]
fn syntax_error_points_at_hdl_line() {
    let error = hdl_error("CHIP A {\n    IN a;\n    OUT out;\n    PARTS:\n    Not(in=a, out=out)\n}\n");
    assert_eq!(error["line"], 6);
    let error = hdl_error("CHIP A {\n    IN a;\n    OUT out;\n    PARTS:\n    Not(in=a, nope=out);\n}\n");
    assert_eq!(error["line"], 5);
    let error = hdl_error("CHIP A {\n    IN a[4];\n    OUT out;\n    PARTS:\n    Not(in=a, out=out);\n}\n");
    assert_eq!(error["line"], 5);
}

#[test]
fn phdl_errors_map_back_to_hdl_lines() {
    let error = hdl_error(
        "CHIP A {\n    IN a;\n    OUT out;\n    PARTS:\n    Not(in=a, out=out);\n    Not(in=a, out=out);\n}\n",
    );
    assert_eq!(error["line"], 6);
}

const EXAMPLES: &[(&str, usize)] = &[
    ("01_gates_from_nand.phdl", 200),
    ("02_full_adder.phdl", 200),
    ("03_ripple_adder_generic.phdl", 200),
    ("04_mux_and_decoder.phdl", 200),
    ("05_sr_latch.phdl", 200),
    ("06_d_latch_and_flipflop.phdl", 200),
    ("07_jk_flipflop.phdl", 200),
    ("08_counter.phdl", 200),
    ("09_alu.phdl", 200),
    ("10_cpu8.phdl", 200),
];

#[test]
fn every_example_translates_to_equivalent_hdl() {
    for (name, steps) in EXAMPLES {
        let src = example(name);
        let hdl = from_phdl(Lang::Hdl, &src).unwrap_or_else(|err| panic!("{name}: {err:?}"));
        assert_equivalent((Lang::Phdl, &src), (Lang::Hdl, &hdl), *steps);
    }
}

#[test]
fn round_trip_is_stable() {
    for (name, _) in EXAMPLES {
        let hdl = from_phdl(Lang::Hdl, &example(name)).expect("hdl");
        let phdl = phdl_of(&hdl);
        let again = from_phdl(Lang::Hdl, &phdl).unwrap_or_else(|err| panic!("{name}: {err:?}\n{phdl}"));
        assert_equivalent((Lang::Hdl, &hdl), (Lang::Hdl, &again), 20);
    }
}

const ALL_OPS: &str = "\
chip Ops(a[20], b[20], c[6], d[6], s) -> (sum[20], diff[20], neg[6], lt, le, gt, ge, eq, ne, red[3], gates[6], muxed[20], q[20], r[6], wide_ram[18], rom_out[18], bits[3]):
    sum = a + b
    diff = a - b
    neg = -c
    lt = c < d
    le = a <= b
    gt = c > d
    ge = c >= d
    eq = c == d
    ne = a != b
    red = cat(reduce_and(c), reduce_or(d), reduce_xor(c))
    gates = cat(nand(c[0], d[0], s), nor(c[1], d[1], s), xnor(c[2], d[2], s), and_(c[3], d[3], s), or_(c[4], d[4]), buf(c[5]))
    muxed = a if s else b
    q = reg(a ^ b, init=0x5a5a5)
    r = reg(c, init=0b101101, en=s)
    wide_ram = ram(c[0:4], cat(a[0:16], b[0:2]), s)
    rom_out = rom(c[0:3], [0x3ffff, 1, 0, 0x20000, 7], width=18)
    bits = cat(nor(c[0], d[0]), xnor(c[1], d[1]), nand(c[2:4], d[2:4])[1])
";

#[test]
fn every_operator_translates() {
    let hdl = from_phdl(Lang::Hdl, ALL_OPS).expect("hdl");
    assert_equivalent((Lang::Phdl, ALL_OPS), (Lang::Hdl, &hdl), 80);
}

#[test]
fn oversized_ram_is_reported() {
    let src = "chip Big(addr[15], din[16], we) -> dout[16]:\n    dout = ram(addr, din, we)\n";
    assert!(from_phdl(Lang::Hdl, src).is_err());
}

const STUDENT_ALU: &str = "\
// Project 2 style ALU
CHIP MyALU {
    IN x[16], y[16], zx, nx, zy, ny, f, no;
    OUT out[16], zr, ng;
    PARTS:
    Mux16(a=x, b=false, sel=zx, out=x1);
    Not16(in=x1, out=nx1);
    Mux16(a=x1, b=nx1, sel=nx, out=x2);
    Mux16(a=y, b=false, sel=zy, out=y1);
    Not16(in=y1, out=ny1);
    Mux16(a=y1, b=ny1, sel=ny, out=y2);
    And16(a=x2, b=y2, out=xandy);
    Add16(a=x2, b=y2, out=xplusy);
    Mux16(a=xandy, b=xplusy, sel=f, out=fout);
    Not16(in=fout, out=nfout);
    Mux16(a=fout, b=nfout, sel=no, out=out, out[15]=ng, out[0..7]=low, out[8..15]=high);
    Or8Way(in=low, out=orlow);
    Or8Way(in=high, out=orhigh);
    Or(a=orlow, b=orhigh, out=nzr);
    Not(in=nzr, out=zr);
}
";

const BUILTIN_ALU: &str = "\
CHIP ALU {
    IN x[16], y[16], zx, nx, zy, ny, f, no;
    OUT out[16], zr, ng;
    BUILTIN ALU;
    CLOCKED x;
}
CHIP UsesAlu {
    IN x[16], y[16], zx, nx, zy, ny, f, no;
    OUT out[16], zr, ng;
    PARTS:
    ALU(x=x, y=y, zx=zx, nx=nx, zy=zy, ny=ny, f=f, no=no, out=out, zr=zr, ng=ng);
}
";

#[test]
fn student_alu_matches_builtin_alu() {
    assert_equivalent((Lang::Hdl, STUDENT_ALU), (Lang::Hdl, BUILTIN_ALU), 200);
}

#[test]
fn builtin_parts_survive_a_round_trip() {
    let hdl = "\
CHIP Top {
    IN in[16], load, inc, reset, sel[2], bit;
    OUT pc[16], a, d;
    PARTS:
    PC(in=in, load=load, inc=inc, reset=reset, out=pc);
    DMux4Way(in=bit, sel=sel, a=a, d=d);
}
";
    let phdl = phdl_of(hdl);
    let back = from_phdl(Lang::Hdl, &phdl).expect("hdl");
    assert!(
        back.contains("PC(in=in, load=load, inc=inc, reset=reset, out=pc)"),
        "{back}"
    );
    assert!(back.contains("DMux4Way(in=bit, sel=sel, a=a, d=d)"), "{back}");
    assert!(!back.contains("CHIP PC"), "{back}");
    assert_equivalent((Lang::Hdl, hdl), (Lang::Hdl, &back), 100);
}

fn hdl_of(phdl: &str) -> String {
    from_phdl(Lang::Hdl, phdl).expect("translates")
}

#[test]
fn one_bit_xor_needs_no_helper_chip() {
    assert!(!hdl_of("chip Main(a, b) -> out:\n    out = a ^ b\n").contains("Xor16"));
}

#[test]
fn helper_chips_are_not_duplicated_by_repeated_translation() {
    let sources = [
        "chip Main(a[8], b[8]) -> out[8]:\n    out = a ^ b\n",
        "chip Main(a[2]) -> out[4]:\n    out = rom(a, [1, 2, 7, 9], width=4)\n",
    ];
    for source in sources {
        let first = hdl_of(source);
        let second = hdl_of(&phdl_of(&first));
        assert_eq!(
            first.matches("CHIP ").count(),
            second.matches("CHIP ").count(),
            "{second}"
        );
        assert_eq!(second, hdl_of(&phdl_of(&second)));
        assert_equivalent((Lang::Phdl, source), (Lang::Hdl, &second), 16);
    }
}

#[test]
fn unwired_parts_survive_the_round_trip_with_their_names() {
    let calls = [
        "and_(_, _)",
        "or_(a, _)",
        "xor(_, _)",
        "nand(a, _)",
        "nor(_, _)",
        "xnor(_, a)",
        "not_(_)",
        "Inner(_)",
    ];
    for call in calls {
        let source = format!(
            "chip Main(a) -> out:\n    part1 = {call}\n    out = _\n\nchip Inner(in1) -> out1:\n    out1 = _\n"
        );
        let hdl = hdl_of(&source);
        let phdl = phdl_of(&hdl);
        assert!(phdl.contains("    part1 = "), "{call}\n{hdl}\n{phdl}");
        assert!(phdl.contains('_'), "{phdl}");
        assert!(phdl.contains("    out = _\n"), "{phdl}");
        assert_eq!(hdl, hdl_of(&phdl), "{call}");
        assert_equivalent((Lang::Phdl, &source), (Lang::Hdl, &hdl), 8);
    }
}

#[test]
fn wide_unwired_parts_survive_the_round_trip() {
    let source = "chip Main(a[8]) -> out[8]:\n    part1 = and_(a, _)\n    out = part1\n    part2 = or_(a, _)\n";
    let hdl = hdl_of(source);
    let phdl = phdl_of(&hdl);
    assert!(phdl.contains("part2 = or_(a, _)"), "{hdl}\n{phdl}");
    assert_eq!(hdl, hdl_of(&phdl));
}

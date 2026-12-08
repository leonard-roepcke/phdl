#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Pair,
    Sized,
    Ctrl,
}

#[derive(Clone, Copy, Debug)]
pub enum Form {
    Inline {
        template: &'static str,
        narrow: bool,
    },
    Library {
        phdl: &'static str,
        deps: &'static [&'static str],
    },
}

#[derive(Clone, Copy, Debug)]
pub struct Builtin {
    pub name: &'static str,
    pub inputs: &'static [(&'static str, usize, Role)],
    pub outputs: &'static [(&'static str, usize)],
    pub form: Form,
}

const P: Role = Role::Pair;
const S: Role = Role::Sized;
const C: Role = Role::Ctrl;

const fn inline(
    name: &'static str,
    inputs: &'static [(&'static str, usize, Role)],
    out: usize,
    template: &'static str,
    narrow: bool,
) -> Builtin {
    Builtin {
        name,
        inputs,
        outputs: if out == 1 { &[("out", 1)] } else { &[("out", 16)] },
        form: Form::Inline { template, narrow },
    }
}

const fn library(
    name: &'static str,
    inputs: &'static [(&'static str, usize, Role)],
    outputs: &'static [(&'static str, usize)],
    phdl: &'static str,
    deps: &'static [&'static str],
) -> Builtin {
    Builtin {
        name,
        inputs,
        outputs,
        form: Form::Library { phdl, deps },
    }
}

const RAM: &str = "ram({address}, {in}, {load})";

pub const BUILTINS: &[Builtin] = &[
    inline("Nand", &[("a", 1, P), ("b", 1, P)], 1, "nand({a}, {b})", false),
    inline("Not", &[("in", 1, S)], 1, "~{in}", false),
    inline("And", &[("a", 1, P), ("b", 1, P)], 1, "{a} & {b}", false),
    inline("Or", &[("a", 1, P), ("b", 1, P)], 1, "{a} | {b}", false),
    inline("Xor", &[("a", 1, P), ("b", 1, P)], 1, "{a} ^ {b}", false),
    inline(
        "Mux",
        &[("a", 1, P), ("b", 1, P), ("sel", 1, C)],
        1,
        "{b} if {sel} else {a}",
        false,
    ),
    inline("Not16", &[("in", 16, S)], 16, "~{in}", true),
    inline("And16", &[("a", 16, P), ("b", 16, P)], 16, "{a} & {b}", true),
    inline("Or16", &[("a", 16, P), ("b", 16, P)], 16, "{a} | {b}", true),
    inline(
        "Mux16",
        &[("a", 16, P), ("b", 16, P), ("sel", 1, C)],
        16,
        "{b} if {sel} else {a}",
        true,
    ),
    inline("Or8Way", &[("in", 8, S)], 1, "reduce_or({in})", false),
    inline("Add16", &[("a", 16, P), ("b", 16, P)], 16, "{a} + {b}", true),
    inline("Inc16", &[("in", 16, S)], 16, "{in} + 1", true),
    inline("DFF", &[("in", 1, S)], 1, "reg({in})", false),
    inline("Bit", &[("in", 1, S), ("load", 1, C)], 1, "reg({in}, en={load})", false),
    inline(
        "Register",
        &[("in", 16, S), ("load", 1, C)],
        16,
        "reg({in}, en={load})",
        true,
    ),
    inline(
        "ARegister",
        &[("in", 16, S), ("load", 1, C)],
        16,
        "reg({in}, en={load})",
        true,
    ),
    inline(
        "DRegister",
        &[("in", 16, S), ("load", 1, C)],
        16,
        "reg({in}, en={load})",
        true,
    ),
    inline(
        "RAM8",
        &[("in", 16, S), ("load", 1, C), ("address", 3, S)],
        16,
        RAM,
        false,
    ),
    inline(
        "RAM64",
        &[("in", 16, S), ("load", 1, C), ("address", 6, S)],
        16,
        RAM,
        false,
    ),
    inline(
        "RAM512",
        &[("in", 16, S), ("load", 1, C), ("address", 9, S)],
        16,
        RAM,
        false,
    ),
    inline(
        "RAM4K",
        &[("in", 16, S), ("load", 1, C), ("address", 12, S)],
        16,
        RAM,
        false,
    ),
    inline(
        "RAM16K",
        &[("in", 16, S), ("load", 1, C), ("address", 14, S)],
        16,
        RAM,
        false,
    ),
    library(
        "HalfAdder",
        &[("a", 1, C), ("b", 1, C)],
        &[("sum", 1), ("carry", 1)],
        HALF_ADDER,
        &[],
    ),
    library(
        "FullAdder",
        &[("a", 1, C), ("b", 1, C), ("c", 1, C)],
        &[("sum", 1), ("carry", 1)],
        FULL_ADDER,
        &[],
    ),
    library("DMux", &[("in", 1, C), ("sel", 1, C)], &[("a", 1), ("b", 1)], DMUX, &[]),
    library(
        "DMux4Way",
        &[("in", 1, C), ("sel", 2, C)],
        &[("a", 1), ("b", 1), ("c", 1), ("d", 1)],
        DMUX4,
        &[],
    ),
    library(
        "DMux8Way",
        &[("in", 1, C), ("sel", 3, C)],
        &[
            ("a", 1),
            ("b", 1),
            ("c", 1),
            ("d", 1),
            ("e", 1),
            ("f", 1),
            ("g", 1),
            ("h", 1),
        ],
        DMUX8,
        &[],
    ),
    library(
        "Mux4Way16",
        &[("a", 16, C), ("b", 16, C), ("c", 16, C), ("d", 16, C), ("sel", 2, C)],
        &[("out", 16)],
        MUX4,
        &[],
    ),
    library(
        "Mux8Way16",
        &[
            ("a", 16, C),
            ("b", 16, C),
            ("c", 16, C),
            ("d", 16, C),
            ("e", 16, C),
            ("f", 16, C),
            ("g", 16, C),
            ("h", 16, C),
            ("sel", 3, C),
        ],
        &[("out", 16)],
        MUX8,
        &["Mux4Way16"],
    ),
    library(
        "ALU",
        &[
            ("x", 16, C),
            ("y", 16, C),
            ("zx", 1, C),
            ("nx", 1, C),
            ("zy", 1, C),
            ("ny", 1, C),
            ("f", 1, C),
            ("no", 1, C),
        ],
        &[("out", 16), ("zr", 1), ("ng", 1)],
        ALU,
        &[],
    ),
    library(
        "PC",
        &[("in", 16, C), ("load", 1, C), ("inc", 1, C), ("reset", 1, C)],
        &[("out", 16)],
        PC,
        &[],
    ),
];

pub const OTHER_N2T_CHIPS: &[&str] = &["CPU", "Memory", "Screen", "Keyboard", "ROM32K", "Computer"];

pub fn builtin(name: &str) -> Option<&'static Builtin> {
    BUILTINS.iter().find(|builtin| builtin.name == name)
}

pub fn is_n2t_chip(name: &str) -> bool {
    builtin(name).is_some() || OTHER_N2T_CHIPS.contains(&name)
}

const PHDL_RESERVED: &[&str] = &[
    "chip",
    "for",
    "in",
    "if",
    "elif",
    "else",
    "and",
    "or",
    "not",
    "return",
    "pass",
    "assert",
    "nand",
    "nor",
    "and_",
    "or_",
    "xor",
    "xnor",
    "not_",
    "buf",
    "reg",
    "ram",
    "rom",
    "cat",
    "rep",
    "len",
    "zext",
    "sext",
    "reduce_and",
    "reduce_or",
    "reduce_xor",
    "range",
    "min",
    "max",
    "abs",
    "clog2",
    "Wire",
];

pub fn phdl_ident(name: &str) -> String {
    if PHDL_RESERVED.contains(&name) {
        format!("{name}_")
    } else {
        name.to_string()
    }
}

pub fn hdl_ident(name: &str) -> String {
    match name.strip_suffix('_') {
        Some(base) if PHDL_RESERVED.contains(&base) => base.to_string(),
        _ => name.to_string(),
    }
}

const HALF_ADDER: &str = "\
chip HalfAdder(a, b) -> (sum, carry):
    sum = a ^ b
    carry = a & b";

const FULL_ADDER: &str = "\
chip FullAdder(a, b, c) -> (sum, carry):
    sum = a ^ b ^ c
    carry = (a & b) | (c & (a ^ b))";

const DMUX: &str = "\
chip DMux(in_, sel) -> (a, b):
    a = in_ & ~sel
    b = in_ & sel";

const DMUX4: &str = "\
chip DMux4Way(in_, sel[2]) -> (a, b, c, d):
    a = in_ & (sel == 0)
    b = in_ & (sel == 1)
    c = in_ & (sel == 2)
    d = in_ & (sel == 3)";

const DMUX8: &str = "\
chip DMux8Way(in_, sel[3]) -> (a, b, c, d, e, f, g, h):
    a = in_ & (sel == 0)
    b = in_ & (sel == 1)
    c = in_ & (sel == 2)
    d = in_ & (sel == 3)
    e = in_ & (sel == 4)
    f = in_ & (sel == 5)
    g = in_ & (sel == 6)
    h = in_ & (sel == 7)";

const MUX4: &str = "\
chip Mux4Way16(a[16], b[16], c[16], d[16], sel[2]) -> out[16]:
    low = b if sel[0] else a
    high = d if sel[0] else c
    out = high if sel[1] else low";

const MUX8: &str = "\
chip Mux8Way16(a[16], b[16], c[16], d[16], e[16], f[16], g[16], h[16], sel[3]) -> out[16]:
    low = Mux4Way16(a, b, c, d, sel[0:2])
    high = Mux4Way16(e, f, g, h, sel[0:2])
    out = high if sel[2] else low";

const ALU: &str = "\
chip ALU(x[16], y[16], zx, nx, zy, ny, f, no) -> (out[16], zr, ng):
    x_zeroed = 0 if zx else x
    x_final = ~x_zeroed if nx else x_zeroed
    y_zeroed = 0 if zy else y
    y_final = ~y_zeroed if ny else y_zeroed
    result = x_final + y_final if f else x_final & y_final
    out = ~result if no else result
    zr = out == 0
    ng = out[15]";

const PC: &str = "\
chip PC(in_[16], load, inc, reset) -> out[16]:
    incremented = out + 1 if inc else out
    loaded = in_ if load else incremented
    out = reg(0 if reset else loaded)";

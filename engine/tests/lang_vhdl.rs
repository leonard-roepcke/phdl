mod common;

use common::{assert_equivalent, example};
use phdl_engine::lang::{Lang, from_phdl, to_phdl};

const EXAMPLES: &[(&str, usize)] = &[
    ("01_gates_from_nand.phdl", 40),
    ("02_full_adder.phdl", 40),
    ("03_ripple_adder_generic.phdl", 100),
    ("04_mux_and_decoder.phdl", 100),
    ("05_sr_latch.phdl", 60),
    ("06_d_latch_and_flipflop.phdl", 60),
    ("07_jk_flipflop.phdl", 60),
    ("08_counter.phdl", 200),
    ("09_alu.phdl", 100),
    ("10_cpu8.phdl", 60),
];

#[test]
fn examples_translate_to_equivalent_vhdl() {
    for (name, steps) in EXAMPLES
        .iter()
        .filter(|(name, _)| !common::TIMED_EXAMPLES.contains(name))
    {
        let src = example(name);
        let vhdl = from_phdl(Lang::Vhdl, &src).unwrap_or_else(|err| panic!("{name}: {err:?}"));
        assert_equivalent((Lang::Phdl, &src), (Lang::Vhdl, &vhdl), *steps);
    }
}

#[test]
fn examples_round_trip_through_vhdl() {
    for (name, _) in EXAMPLES {
        let vhdl = from_phdl(Lang::Vhdl, &example(name)).expect("vhdl");
        let phdl = to_phdl(Lang::Vhdl, &vhdl).unwrap_or_else(|err| panic!("{name}: {err:?}"));
        let again = from_phdl(Lang::Vhdl, &phdl.text).unwrap_or_else(|err| panic!("{name}: {err:?}\n{}", phdl.text));
        common::compiled_lang(Lang::Vhdl, &again);
    }
}

const HEADER: &str = "library ieee;\nuse ieee.std_logic_1164.all;\nuse ieee.numeric_std.all;\n\n";

fn vhdl(body: &str) -> String {
    format!("{HEADER}{body}")
}

fn translated(src: &str) -> String {
    to_phdl(Lang::Vhdl, src)
        .unwrap_or_else(|err| panic!("{err:?}\n{src}"))
        .text
}

#[test]
fn and_gate() {
    let src = vhdl(
        "entity AndGate is\n  port (a, b : in std_logic; y : out std_logic);\nend AndGate;\n\n\
         architecture rtl of AndGate is\nbegin\n  y <= a and b;\nend rtl;\n",
    );
    assert_equivalent(
        (Lang::Phdl, "chip AndGate(a, b) -> y:\n    y = a & b\n"),
        (Lang::Vhdl, &src),
        20,
    );
}

#[test]
fn full_adder_with_signals_comments_and_mixed_case() {
    let src = vhdl(
        "entity FullAdder is\n  port (a, b, cin : in std_logic; sum, cout : out std_logic);\nend entity;\n\n\
         architecture dataflow of FullAdder is\n  signal p : std_logic;\nbegin\n  -- propagate\n  P <= a xor b;\n\
         SUM <= p xor cin;\n  cout <= (a and b) or (cin and p);\nend architecture;\n",
    );
    let text = translated(&src);
    assert!(text.contains("# propagate"), "{text}");
    assert!(text.contains("p = a ^ b"), "{text}");
    let reference =
        "chip FullAdder(a, b, cin) -> (sum, cout):\n    sum = a ^ b ^ cin\n    cout = (a & b) | (cin & (a ^ b))\n";
    assert_equivalent((Lang::Phdl, reference), (Lang::Vhdl, &src), 40);
}

#[test]
fn mux_with_when_else_and_with_select() {
    let src = vhdl(
        "entity Mux4 is\n  port (\n    sel : in std_logic_vector(1 downto 0);\n    d0, d1, d2, d3 : in std_logic_vector(3 downto 0);\n\
         y, z : out std_logic_vector(3 downto 0);\n    bit0 : out std_logic\n  );\nend entity;\n\n\
         architecture rtl of Mux4 is\nbegin\n  y <= d0 when sel = \"00\" else d1 when sel = \"01\" else d2 when sel = \"10\" else d3;\n\
         with sel select\n    z <= d0 when \"00\",\n         d1 when \"01\",\n         d2 when \"10\",\n         d3 when others;\n\
         bit0 <= '1' when sel(0) = '1' and sel(1) = '0' else '0';\nend architecture;\n",
    );
    let reference = "chip Mux4(sel[2], d0[4], d1[4], d2[4], d3[4]) -> (y[4], z[4], bit0):\n    \
                     y = d0 if sel == 0 else d1 if sel == 1 else d2 if sel == 2 else d3\n    z = y\n    bit0 = sel == 1\n";
    assert_equivalent((Lang::Phdl, reference), (Lang::Vhdl, &src), 100);
}

#[test]
fn adder_with_numeric_std() {
    let src = vhdl(
        "entity Add8 is\n  port (a, b : in std_logic_vector(7 downto 0);\n        sum : out std_logic_vector(7 downto 0); cout : out std_logic);\nend;\n\n\
         architecture rtl of Add8 is\n  signal wide : unsigned(8 downto 0);\nbegin\n\
         wide <= resize(unsigned(a), 9) + resize(unsigned(b), 9);\n  sum <= std_logic_vector(wide(7 downto 0));\n  cout <= wide(8);\nend;\n",
    );
    let reference = "chip Add8(a[8], b[8]) -> (sum[8], cout):\n    wide = zext(a, 9) + zext(b, 9)\n    sum = wide[0:8]\n    cout = wide[8]\n";
    assert_equivalent((Lang::Phdl, reference), (Lang::Vhdl, &src), 100);
}

#[test]
fn counter_with_clocked_process_enable_reset_and_init() {
    let src = vhdl(
        "entity Counter is\n  port (clk, en, rst : in std_logic; count : out std_logic_vector(3 downto 0));\nend;\n\n\
         architecture rtl of Counter is\n  signal value : unsigned(3 downto 0) := \"0101\";\nbegin\n\
         process (clk)\n  begin\n    if clk'event and clk = '1' then\n      if rst = '1' then\n        value <= (others => '0');\n\
         elsif en = '1' then\n        value <= value + 1;\n      end if;\n    end if;\n  end process;\n\
         count <= std_logic_vector(value);\nend;\n",
    );
    let text = translated(&src);
    assert!(text.contains("chip Counter(en, rst) -> count[4]:"), "{text}");
    assert!(text.contains("init=0x5"), "{text}");
    let reference =
        "chip Counter(en, rst) -> count[4]:\n    count = reg(0 if rst else count + 1, en=rst | en, init=5)\n";
    assert_equivalent((Lang::Phdl, reference), (Lang::Vhdl, &src), 200);
}

#[test]
fn combinational_process_with_case() {
    let src = vhdl(
        "entity Decode is\n  port (op : in std_logic_vector(1 downto 0); y : out std_logic_vector(3 downto 0));\nend;\n\n\
         architecture rtl of Decode is\nbegin\n  process (op)\n  begin\n    y <= \"0000\";\n    case op is\n\
         when \"00\" => y <= \"0001\";\n      when \"01\" | \"10\" => y <= \"0110\";\n      when others => null;\n    end case;\n\
         end process;\nend;\n",
    );
    let reference = "chip Decode(op[2]) -> y[4]:\n    y = zext(1, 4) if op == 0 else zext(6, 4) if (op == 1) | (op == 2) else zext(0, 4)\n";
    assert_equivalent((Lang::Phdl, reference), (Lang::Vhdl, &src), 40);
}

const RIPPLE: &str = "entity FullAdder is\n  port (a, b, cin : in std_logic; s, cout : out std_logic);\nend;\n\n\
    architecture rtl of FullAdder is\nbegin\n  s <= a xor b xor cin;\n  cout <= (a and b) or (cin and (a xor b));\nend;\n\n\
    entity Ripple is\n  generic (N : integer := 4);\n  port (\n    a, b : in std_logic_vector(N-1 downto 0);\n    cin : in std_logic;\n\
    s : out std_logic_vector(N-1 downto 0);\n    cout : out std_logic\n  );\nend;\n\n\
    architecture rtl of Ripple is\n  signal c : std_logic_vector(N downto 0);\nbegin\n  c(0) <= cin;\n\
    gen: for i in 0 to N-1 generate\n    fa: entity work.FullAdder port map (a(i), b(i), c(i), s(i), c(i+1));\n  end generate;\n\
    big: if N > 4 generate\n    cout <= c(N);\n  else generate\n    cout <= not c(N);\n  end generate;\nend;\n\n";

const ADD_REFERENCE: &str = "chip Top(x[8], y[8]) -> (total[8], carry):\n    wide = zext(x, 9) + zext(y, 9)\n    total = wide[0:8]\n    carry = wide[8]\n";

#[test]
fn generic_for_generate_ripple_adder_with_named_map() {
    let top = "entity Top is\n  port (x, y : in std_logic_vector(7 downto 0);\n        total : out std_logic_vector(7 downto 0); carry : out std_logic);\nend;\n\n\
        architecture rtl of Top is\nbegin\n  u1: entity work.Ripple generic map (N => 8)\n    port map (a => x, b => y, cin => '0', s => total, cout => carry);\nend;\n";
    let src = vhdl(&format!("{RIPPLE}{top}"));
    let text = translated(&src);
    assert!(
        text.contains("chip Ripple[N=4](a[N], b[N], cin) -> (s[N], cout):"),
        "{text}"
    );
    assert!(text.contains("for i in range(N):"), "{text}");
    assert_equivalent((Lang::Phdl, ADD_REFERENCE), (Lang::Vhdl, &src), 100);
}

#[test]
fn component_instantiation_with_positional_map() {
    let top = "entity Top is\n  port (x, y : in std_logic_vector(7 downto 0);\n        total : out std_logic_vector(7 downto 0); carry : out std_logic);\nend;\n\n\
        architecture rtl of Top is\n  component Ripple is\n    generic (N : integer := 4);\n    port (a, b : in std_logic_vector(N-1 downto 0); cin : in std_logic;\n\
        s : out std_logic_vector(N-1 downto 0); cout : out std_logic);\n  end component;\nbegin\n\
        u1: Ripple generic map (8) port map (x, y, '0', total, carry);\nend;\n";
    let src = vhdl(&format!("{RIPPLE}{top}"));
    assert_equivalent((Lang::Phdl, ADD_REFERENCE), (Lang::Vhdl, &src), 100);
}

#[test]
fn ram_write_process_and_async_read() {
    let src = vhdl(
        "entity Mem is\n  port (clk, we : in std_logic; addr : in std_logic_vector(3 downto 0);\n\
         din : in std_logic_vector(7 downto 0); dout : out std_logic_vector(7 downto 0));\nend;\n\n\
         architecture rtl of Mem is\n  type mem_t is array (0 to 15) of std_logic_vector(7 downto 0);\n  signal mem : mem_t;\nbegin\n\
         process (clk)\n  begin\n    if rising_edge(clk) then\n      if we = '1' then\n\
         mem(to_integer(unsigned(addr))) <= din;\n      end if;\n    end if;\n  end process;\n\
         dout <= mem(to_integer(unsigned(addr)));\nend;\n",
    );
    let reference = "chip Mem(we, addr[4], din[8]) -> dout[8]:\n    dout = ram(addr, din, we)\n";
    assert_equivalent((Lang::Phdl, reference), (Lang::Vhdl, &src), 200);
}

#[test]
fn rom_constant_is_read_asynchronously() {
    let src = vhdl(
        "entity Table is\n  port (addr : in std_logic_vector(1 downto 0); data : out std_logic_vector(7 downto 0));\nend;\n\n\
         architecture rtl of Table is\n  type rom_t is array (0 to 3) of std_logic_vector(7 downto 0);\n\
         constant table : rom_t := (x\"11\", x\"22\", 2 => x\"33\", others => x\"00\");\nbegin\n\
         data <= table(to_integer(unsigned(addr)));\nend;\n",
    );
    let reference = "chip Table(addr[2]) -> data[8]:\n    data = rom(addr, [0x11, 0x22, 0x33], width=8)\n";
    assert_equivalent((Lang::Phdl, reference), (Lang::Vhdl, &src), 20);
}

#[test]
fn extended_identifiers_are_stripped() {
    let src = vhdl(
        "entity \\And\\ is\n  port (a, b : in std_logic; \\out\\ : out std_logic);\nend entity;\n\n\
         architecture rtl of \\And\\ is\nbegin\n  \\out\\ <= a and b;\nend architecture;\n",
    );
    let text = translated(&src);
    assert!(text.contains("chip And(a, b) -> out:"), "{text}");
    assert_equivalent(
        (Lang::Phdl, "chip And(a, b) -> out:\n    out = a & b\n"),
        (Lang::Vhdl, &src),
        20,
    );
}

#[test]
fn clock_used_in_logic_stays_a_port() {
    let src = vhdl(
        "entity Gated is\n  port (clk, d : in std_logic; q, mirror : out std_logic);\nend;\n\n\
         architecture rtl of Gated is\nbegin\n  process (clk)\n  begin\n    if rising_edge(clk) then\n      q <= d;\n\
         end if;\n  end process;\n  mirror <= clk;\nend;\n",
    );
    let text = translated(&src);
    assert!(text.contains("chip Gated(clk, d) -> (q, mirror):"), "{text}");
}

fn error_line(src: &str) -> u64 {
    let mut engine = phdl_engine::Engine::new();
    let (ok, json) = engine.compile_lang(Lang::Vhdl, src, None);
    assert!(!ok, "expected an error: {json}");
    let parsed: serde_json::Value = serde_json::from_str(&json).expect("json");
    parsed["errors"][0]["line"].as_u64().expect("line")
}

#[test]
fn parse_errors_point_at_the_vhdl_line() {
    let src = "entity X is\n  port (a : in std_logic; y : out std_logic);\nend;\n\narchitecture rtl of X is\nbegin\n  y <= a and ;\nend;\n";
    let err = to_phdl(Lang::Vhdl, src).expect_err("parse error");
    assert_eq!((err.span.line, err.span.col), (7, 14));
    assert_eq!(error_line(src), 7);
}

#[test]
fn elaboration_errors_point_at_the_vhdl_line() {
    let src = "entity X is\n  port (a : in std_logic;\n        b : in std_logic_vector(3 downto 0);\n        y : out std_logic);\nend;\n\n\
               architecture rtl of X is\nbegin\n  y <= a;\n\n  y <= a and b;\nend;\n";
    assert_eq!(error_line(src), 11);
}

#[test]
fn assorted_expressions() {
    let src = vhdl(
        "entity Misc is\n  port (\n    a : in std_logic_vector(7 downto 0);\n    b : in bit_vector(0 to 3);\n    s : in std_logic;\n\
         shl, ones, picked : out std_logic_vector(7 downto 0);\n    msb_first : out std_logic_vector(3 downto 0);\n\
         all_set, any_set, odd, n : out std_logic;\n    sum : out std_logic_vector(3 downto 0)\n  );\nend;\n\n\
         architecture rtl of Misc is\nbegin\n  shl <= std_logic_vector(shift_left(unsigned(a), 2));\n\
         ones <= (others => '1') when s = '1' else (others => '0');\n  picked <= (others => s);\n\
         msb_first <= std_logic_vector(b);\n  all_set <= and a;\n  any_set <= or a;\n  odd <= xor a;\n\
         n <= a(a'high) nand a(a'low);\n\
         sum <= std_logic_vector(unsigned(a(3 downto 0)) + to_unsigned(16#3#, 4));\nend;\n",
    );
    let reference = "chip Misc(a[8], b[4], s) -> (shl[8], ones[8], picked[8], msb_first[4], all_set, any_set, odd, n, sum[4]):\n    \
                     shl = a << 2\n    ones = zext(255, 8) if s else zext(0, 8)\n    picked = rep(s, 8)\n    msb_first = b\n    \
                     all_set = reduce_and(a)\n    any_set = reduce_or(a)\n    odd = reduce_xor(a)\n    n = nand(a[7], a[0])\n    \
                     sum = a[0:4] + 3\n";
    assert_equivalent((Lang::Phdl, reference), (Lang::Vhdl, &src), 60);
}

#[test]
fn to_range_bits_map_leftmost_to_msb() {
    let src = vhdl(
        "entity Swap is\n  port (b : in bit_vector(0 to 3); first, last : out bit; mid : out bit_vector(0 to 1));\nend;\n\n\
         architecture rtl of Swap is\nbegin\n  first <= b(0);\n  last <= b(3);\n  mid <= b(1 to 2);\nend;\n",
    );
    let reference = "chip Swap(b[4]) -> (first, last, mid[2]):\n    first = b[3]\n    last = b[0]\n    mid = b[1:3]\n";
    assert_equivalent((Lang::Phdl, reference), (Lang::Vhdl, &src), 20);
}

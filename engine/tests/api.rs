mod common;

use common::{compiled, example};
use phdl_engine::{Engine, api};
use serde_json::Value;

fn json(text: &str) -> Value {
    serde_json::from_str(text).expect("valid json")
}

#[test]
fn compile_result_shape() {
    let mut engine = Engine::new();
    let (ok, text) = engine.compile(&example("08_counter.phdl"));
    assert!(ok);
    let result = json(&text);
    assert_eq!(result["ok"], true);
    assert_eq!(result["top"], "CounterDemo");
    let chip = result["chips"]
        .as_array()
        .unwrap()
        .iter()
        .find(|chip| chip["name"] == "ModCounter")
        .unwrap();
    assert_eq!(chip["params"][0]["name"], "N");
    assert_eq!(chip["params"][0]["default"], 8);
    assert_eq!(chip["inputs"][2]["width"], 8);
    assert!(chip["line"].as_u64().unwrap() > 1);
    assert_eq!(result["inputs"][2], serde_json::json!({"name": "value", "width": 8}));
    assert_eq!(result["outputs"][0], serde_json::json!({"name": "fast", "width": 4}));
    let signals = result["signals"].as_array().unwrap();
    assert!(
        signals
            .iter()
            .any(|signal| signal["name"] == "decade" && signal["kind"] == "output")
    );
    for key in ["gates", "regs", "mem_bits", "nets", "depth", "instances", "cyclic_sccs"] {
        assert!(result["stats"][key].is_u64(), "stats.{key}");
    }
    assert_eq!(result["stats"]["regs"], 17);
}

#[test]
fn signal_kinds_and_clock() {
    let src = "
chip Top(a[4], clk) -> y[4]:
    w: Wire[4]
    w = a
    doubled = a + a
    r = reg(doubled)
    y = r ^ w
";
    let mut engine = Engine::new();
    let (ok, text) = engine.compile(src);
    assert!(ok, "{text}");
    let result = json(&text);
    assert_eq!(result["clock"], "clk");
    assert_eq!(
        result["inputs"].as_array().unwrap().len(),
        1,
        "clock is not a user input"
    );
    let kinds: Vec<(String, String)> = result["signals"]
        .as_array()
        .unwrap()
        .iter()
        .map(|signal| {
            (
                signal["name"].as_str().unwrap().into(),
                signal["kind"].as_str().unwrap().into(),
            )
        })
        .collect();
    let expected = [
        ("a", "input"),
        ("clk", "input"),
        ("y", "output"),
        ("w", "wire"),
        ("doubled", "local"),
        ("r", "reg"),
    ];
    let expected: Vec<(String, String)> = expected
        .iter()
        .map(|(name, kind)| (name.to_string(), kind.to_string()))
        .collect();
    assert_eq!(kinds, expected);
}

#[test]
fn state_and_inputs() {
    let mut engine = compiled("chip Top(a[8], wide[72]) -> (y[8], w[72]):\n    y = a + 1\n    w = ~wide\n");
    let (ok, _) = engine.set_input("a", 0x0f);
    assert!(ok);
    let state = json(&engine.state());
    assert_eq!(state["cycle"], 0);
    assert_eq!(state["oscillating"], false);
    assert_eq!(state["values"]["a"], "0x0f");
    assert_eq!(state["values"]["y"], "0x10");
    assert!(state["settle_iters"].is_u64());
    let (ok, _) = engine.set_input_hex("wide", "0x80_0000_0000_0000_0001");
    assert!(ok);
    let state = json(&engine.state());
    assert_eq!(state["values"]["w"], "0x7ffffffffffffffffe");
    let (ok, text) = engine.set_input("nope", 1);
    assert!(!ok);
    assert!(json(&text)["error"].as_str().unwrap().contains("unknown input"));
    let (ok, _) = engine.set_input_hex("a", "zz");
    assert!(!ok);
    engine.set_input("a", 0x1ff);
    assert_eq!(
        engine.value("a").unwrap(),
        "0xff",
        "values are masked to the port width"
    );
}

#[test]
fn history_records_cycles_and_inputs() {
    let mut engine = compiled("chip Counter(en) -> count[4]:\n    count = reg(count + 1, en=en)\n");
    engine.set_input("en", 1);
    engine.cycle(3);
    let history = json(&engine.history(0));
    assert_eq!(history["from"], 0);
    assert_eq!(history["to"], 5);
    assert_eq!(history["signals"], serde_json::json!(["en", "count"]));
    assert_eq!(history["widths"], serde_json::json!([1, 4]));
    let samples = history["samples"].as_array().unwrap();
    assert_eq!(samples.len(), 5);
    assert_eq!(samples[1]["v"], serde_json::json!(["0x1", "0x0"]));
    assert_eq!(samples[4]["cycle"], 3);
    assert_eq!(samples[4]["v"], serde_json::json!(["0x1", "0x3"]));
    let tail = json(&engine.history(3));
    assert_eq!(tail["samples"].as_array().unwrap().len(), 2);
    engine.cycle(20_000);
    let ring = json(&engine.history(0));
    assert_eq!(ring["to"], 20_005);
    assert_eq!(ring["from"], 10_005);
    assert_eq!(ring["samples"].as_array().unwrap().len(), 10_000);
    assert_eq!(ring["samples"][9_999]["cycle"], 20_003);
    engine.reset();
    let cleared = json(&engine.history(0));
    assert_eq!(cleared["to"], 1);
}

#[test]
fn view_shapes_and_values() {
    let src = "
chip Half(a, b) -> (s, c):
    s = a ^ b
    c = a & b

chip Top(x[2]) -> (s, c, k):
    h = Half(x[0], x[1])
    s = h.s
    c = h.c
    k = nand(x[0], 1)
";
    let mut engine = compiled(src);
    engine.set_input("x", 0b11);
    let view = json(&engine.view("").1);
    assert_eq!(view["path"], "");
    assert_eq!(view["chip"], "Top");
    assert_eq!(
        view["ports"][0],
        serde_json::json!({"name": "x", "dir": "in", "width": 2, "value": "0x3"})
    );
    let nodes = view["nodes"].as_array().unwrap();
    let chip = nodes.iter().find(|node| node["kind"] == "chip").unwrap();
    assert_eq!(chip["label"], "h");
    assert_eq!(chip["chip"], "Half");
    assert_eq!(chip["path"], "h");
    assert_eq!(chip["inputs"][1], serde_json::json!({"name": "b", "width": 1}));
    let gate = nodes.iter().find(|node| node["kind"] == "gate").unwrap();
    assert_eq!(gate["op"], "nand");
    let edges = view["edges"].as_array().unwrap();
    let into_chip = edges
        .iter()
        .find(|edge| edge["to"]["node"] == chip["id"] && edge["to"]["port"] == "b")
        .unwrap();
    assert_eq!(into_chip["from"], serde_json::json!({"node": "in", "port": "x"}));
    assert_eq!(into_chip["label"], "[1]");
    assert_eq!(into_chip["value"], "0x1");
    let to_out = edges
        .iter()
        .find(|edge| edge["to"] == serde_json::json!({"node": "out", "port": "c"}))
        .unwrap();
    assert_eq!(to_out["from"], serde_json::json!({"node": chip["id"], "port": "c"}));
    assert_eq!(to_out["value"], "0x1");
    let inner = json(&engine.view("h").1);
    let kinds: Vec<&str> = inner["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|node| node["kind"].as_str().unwrap())
        .collect();
    assert_eq!(kinds, ["xor", "and"]);
    assert_eq!(inner["nodes"][0]["name"], "s");
    let (ok, text) = engine.view("nope");
    assert!(!ok);
    assert!(text.contains("unknown hierarchy path"));
}

#[test]
fn bench_counts_gate_evaluations() {
    let mut engine = compiled(&example("09_alu.phdl"));
    let result = json(&engine.bench(10));
    assert_eq!(result["cycles"], 10);
    assert!(result["gate_evals"].is_u64());
    let mut engine = compiled("chip Counter() -> count[8]:\n    count = reg(count + 1)\n");
    let result = json(&engine.bench(10));
    assert!(result["gate_evals"].as_u64().unwrap() > 0);
}

#[test]
fn failed_compile_keeps_previous_design() {
    let mut engine = compiled("chip Top(a) -> y:\n    y = ~a\n");
    let (ok, text) = engine.compile("chip Top(a) -> y:\n    y = ~b\n");
    assert!(!ok);
    let result = json(&text);
    assert_eq!(result["ok"], false);
    assert_eq!(result["errors"][0]["line"], 2);
    assert_eq!(engine.value("y").unwrap(), "0x1");
}

fn call_with_str<T>(text: &str, action: impl FnOnce(usize, u32) -> T) -> T {
    let len = text.len() as u32;
    let ptr = api::alloc(len);
    unsafe { std::ptr::copy_nonoverlapping(text.as_ptr(), ptr, text.len()) };
    let result = action(ptr as usize, len);
    api::dealloc(ptr as usize, len);
    result
}

fn out() -> String {
    let bytes = unsafe { std::slice::from_raw_parts(api::out_ptr(), api::out_len() as usize) };
    String::from_utf8(bytes.to_vec()).unwrap()
}

#[test]
fn raw_exports_work_natively() {
    let src = "chip Counter(en) -> count[4]:\n    count = reg(count + 1, en=en)\n";
    assert_eq!(call_with_str(src, |ptr, len| api::compile(ptr, len)), 1);
    assert_eq!(json(&out())["top"], "Counter");
    assert_eq!(call_with_str("en", |ptr, len| api::set_input(ptr, len, 1, 0)), 1);
    assert_eq!(api::cycle(5), 1);
    assert_eq!(api::state(), 1);
    assert_eq!(json(&out())["values"]["count"], "0x5");
    assert_eq!(
        call_with_str("en", |ptr, len| call_with_str("0", |hex_ptr, hex_len| {
            api::set_input_bits(ptr, len, hex_ptr, hex_len)
        })),
        1
    );
    api::cycle(5);
    api::state();
    assert_eq!(json(&out())["values"]["count"], "0x5");
    assert_eq!(call_with_str("", |ptr, len| api::view(ptr, len)), 1);
    assert_eq!(json(&out())["chip"], "Counter");
    assert_eq!(api::history(0), 1);
    assert_eq!(json(&out())["to"], 13);
    assert_eq!(api::bench(100), 1);
    assert_eq!(json(&out())["cycles"], 100);
    api::reset();
    api::state();
    assert_eq!(json(&out())["cycle"], 0);
    assert_eq!(call_with_str("chip (", |ptr, len| api::compile(ptr, len)), 0);
    assert_eq!(json(&out())["ok"], false);
    assert_eq!(call_with_str("missing", |ptr, len| api::set_input(ptr, len, 1, 0)), 0);
}

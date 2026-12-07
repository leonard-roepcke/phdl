mod common;

use common::{compiled, example, get, state};

fn run_and_collect(engine: &mut phdl_engine::Engine, cycles: usize) -> Vec<u128> {
    let mut outputs = vec![get(engine, "out")];
    for _ in 0..cycles {
        engine.cycle(1);
        let pc = get(engine, "pc");
        let value = get(engine, "out");
        if pc == 6 {
            outputs.push(value);
        }
        if get(engine, "halted") == 1 {
            break;
        }
    }
    outputs
}

#[test]
fn cpu_computes_fibonacci_and_halts() {
    let mut engine = compiled(&example("10_cpu8.phdl"));
    let outputs = run_and_collect(&mut engine, 1000);
    assert_eq!(&outputs[1..], &[0, 1, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144]);
    assert_eq!(get(&engine, "halted"), 1);
    assert_eq!(get(&engine, "carry"), 1);
    assert_eq!(get(&engine, "acc"), (144 + 233) % 256);
    assert_eq!(get(&engine, "pc"), 14);
    let cycles_used = state(&mut engine)["cycle"].as_u64().unwrap();
    engine.cycle(50);
    assert_eq!(get(&engine, "pc"), 14, "halted cpu stays put");
    assert_eq!(get(&engine, "out"), 144);
    assert!(cycles_used < 200);
    engine.reset();
    assert_eq!(get(&engine, "pc"), 0);
    assert_eq!(get(&engine, "halted"), 0);
    let again = run_and_collect(&mut engine, 1000);
    assert_eq!(again, outputs, "reset restarts the program");
}

#[test]
fn cpu_view_shows_datapath() {
    let mut engine = compiled(&example("10_cpu8.phdl"));
    engine.cycle(10);
    let (ok, json) = engine.view("");
    assert!(ok);
    let view: serde_json::Value = serde_json::from_str(&json).unwrap();
    let kinds: Vec<&str> = view["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|node| node["kind"].as_str().unwrap())
        .collect();
    for kind in ["rom", "ram", "reg", "mux", "chip", "add", "eq"] {
        assert!(kinds.contains(&kind), "missing node kind {kind} in {kinds:?}");
    }
    let alu = view["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|node| node["label"] == "alu")
        .unwrap();
    assert_eq!(alu["path"], "alu");
    let (ok, json) = engine.view("alu/Adder_0");
    assert!(ok, "{json}");
    assert!(json.contains("FullAdder_7"));
}

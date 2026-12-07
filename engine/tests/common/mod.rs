#![allow(dead_code)]

use phdl_engine::Engine;
use serde_json::Value;

pub fn example(name: &str) -> String {
    let path = format!("{}/../examples/{name}", env!("CARGO_MANIFEST_DIR"));
    std::fs::read_to_string(&path).unwrap_or_else(|err| panic!("cannot read {path}: {err}"))
}

pub fn compiled(src: &str) -> Engine {
    let mut engine = Engine::new();
    let (ok, json) = engine.compile(src);
    assert!(ok, "compile failed: {json}");
    engine
}

pub fn compile_error(src: &str) -> Value {
    let mut engine = Engine::new();
    let (ok, json) = engine.compile(src);
    assert!(!ok, "expected a compile error, got: {json}");
    let parsed: Value = serde_json::from_str(&json).expect("valid json");
    parsed["errors"][0].clone()
}

pub fn get(engine: &Engine, name: &str) -> u128 {
    let hex = engine
        .value(name)
        .unwrap_or_else(|| panic!("no traced signal '{name}'"));
    u128::from_str_radix(hex.trim_start_matches("0x"), 16).expect("hex value")
}

pub fn set(engine: &mut Engine, name: &str, value: u64) {
    let (ok, json) = engine.set_input(name, value);
    assert!(ok, "set_input({name}) failed: {json}");
}

pub fn state(engine: &mut Engine) -> Value {
    serde_json::from_str(&engine.state()).expect("valid json")
}

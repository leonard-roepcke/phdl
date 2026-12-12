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

pub fn compiled_lang(lang: phdl_engine::lang::Lang, src: &str) -> Engine {
    let mut engine = Engine::new();
    let (ok, json) = engine.compile_lang(lang, src, None);
    assert!(ok, "compile failed: {json}\n--- source ---\n{src}");
    engine
}

fn ports(engine: &mut Engine, src: &str, lang: phdl_engine::lang::Lang) -> Value {
    let (_, json) = engine.compile_lang(lang, src, None);
    serde_json::from_str(&json).expect("valid json")
}

fn next_random(seed: &mut u64) -> u64 {
    *seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
    *seed >> 33
}

pub fn assert_equivalent(left: (phdl_engine::lang::Lang, &str), right: (phdl_engine::lang::Lang, &str), steps: usize) {
    let mut first = Engine::new();
    let mut second = Engine::new();
    let info = ports(&mut first, left.1, left.0);
    assert_eq!(info["ok"], true, "left does not compile: {info}\n{}", left.1);
    let other = ports(&mut second, right.1, right.0);
    assert_eq!(other["ok"], true, "right does not compile: {other}\n{}", right.1);
    let inputs: Vec<(String, u64)> = info["inputs"]
        .as_array()
        .unwrap()
        .iter()
        .map(|port| {
            (
                port["name"].as_str().unwrap().to_string(),
                port["width"].as_u64().unwrap(),
            )
        })
        .collect();
    let outputs: Vec<String> = info["outputs"]
        .as_array()
        .unwrap()
        .iter()
        .map(|port| port["name"].as_str().unwrap().to_string())
        .collect();
    let mut seed = 7u64;
    for step in 0..steps {
        for (name, width) in &inputs {
            let mask = if *width >= 64 { u64::MAX } else { (1u64 << width) - 1 };
            let value = next_random(&mut seed) & mask;
            first.set_input(name, value);
            second.set_input(name, value);
        }
        if step % 2 == 1 {
            first.cycle(1);
            second.cycle(1);
        }
        for name in &outputs {
            assert_eq!(
                first.value(name),
                second.value(name),
                "output '{name}' differs at step {step}\n--- left ---\n{}\n--- right ---\n{}",
                left.1,
                right.1
            );
        }
    }
}

pub const TIMED_EXAMPLES: &[&str] = &[
    "05_sr_latch.phdl",
    "06_d_latch_and_flipflop.phdl",
    "07_jk_flipflop.phdl",
];

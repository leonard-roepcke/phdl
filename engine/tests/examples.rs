mod common;

use common::example;
use phdl_engine::Engine;

const EXAMPLES: [(&str, &str); 10] = [
    ("01_gates_from_nand.phdl", "Gates"),
    ("02_full_adder.phdl", "Adders"),
    ("03_ripple_adder_generic.phdl", "Calculator"),
    ("04_mux_and_decoder.phdl", "MuxDemo"),
    ("05_sr_latch.phdl", "SRDemo"),
    ("06_d_latch_and_flipflop.phdl", "FlipFlopDemo"),
    ("07_jk_flipflop.phdl", "JKDemo"),
    ("08_counter.phdl", "CounterDemo"),
    ("09_alu.phdl", "Alu8"),
    ("10_cpu8.phdl", "Cpu8"),
];

#[test]
fn all_examples_compile_cleanly_and_simulate() {
    let dir = format!("{}/../examples", env!("CARGO_MANIFEST_DIR"));
    let count = std::fs::read_dir(dir).unwrap().count();
    assert_eq!(count, EXAMPLES.len(), "every example file is listed here");
    for (file, top) in EXAMPLES {
        let mut engine = Engine::new();
        let (ok, json) = engine.compile(&example(file));
        assert!(ok, "{file}: {json}");
        let result: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(result["top"], top, "{file}");
        assert_eq!(result["warnings"].as_array().unwrap().len(), 0, "{file}: {json}");
        assert!(engine.cycle(20), "{file} oscillates");
        let (ok, _) = engine.view("");
        assert!(ok);
    }
}

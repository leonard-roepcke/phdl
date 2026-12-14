mod common;

use phdl_engine::lang::graph::{Bit, Owner, PartKind, design_graph};

#[test]
fn full_adder_graph_names_parts_and_sources() {
    let graph = design_graph(&common::example("02_full_adder.phdl")).expect("graph");
    assert_eq!(graph.top, "Adders");
    let names: Vec<&str> = graph.chips.iter().map(|chip| chip.name.as_str()).collect();
    assert_eq!(names.last(), Some(&"Adders"));
    let half = graph
        .chips
        .iter()
        .find(|chip| chip.name == "HalfAdder")
        .expect("half adder");
    assert_eq!(half.parts.len(), 2);
    let source_names = half.source_names(|_| false);
    assert_eq!(&source_names[..2], &["a".to_string(), "b".to_string()]);
    let sum = &half.outputs[0];
    let Bit::From { source, .. } = sum.bits[0] else {
        panic!("sum is driven")
    };
    assert!(matches!(half.sources[source].owner, Owner::Part { part: 0, .. }));
    let adders = graph.chips.last().unwrap();
    assert!(
        adders
            .parts
            .iter()
            .any(|part| matches!(&part.kind, PartKind::Chip { chip, .. } if chip == "FullAdder"))
    );
}

#[test]
fn generic_chips_get_one_graph_per_width() {
    let src = "chip Pass[N=2](a[N]) -> out[N]:\n    out = ~a\n\nchip Top(x[4], y) -> (p[4], q):\n    p = Pass(x)\n    q = Pass(y)\n";
    let graph = design_graph(src).expect("graph");
    let mut names: Vec<String> = graph.chips.iter().map(|chip| chip.name.clone()).collect();
    names.sort();
    assert_eq!(names, ["Pass_1", "Pass_4", "Top"]);
}

#[test]
fn registers_mark_chips_clocked() {
    let graph = design_graph(&common::example("08_counter.phdl")).expect("graph");
    assert!(graph.chips.iter().any(|chip| chip.clocked));
}

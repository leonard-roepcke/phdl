use super::Translation;
use super::graph::DesignGraph;
use crate::error::{Res, Span, fail};

pub fn to_phdl(src: &str) -> Res<Translation> {
    let _ = src;
    fail(Span::new(1, 1, 2), "vhdl is not supported yet")
}

pub fn from_graph(graph: &DesignGraph) -> Res<String> {
    let _ = graph;
    fail(Span::new(1, 1, 2), "vhdl is not supported yet")
}

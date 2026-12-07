use std::collections::HashMap;

use serde_json::{Value as Json, json};

use crate::design::{Design, GraphItem, Instance, NO_NET, NamedNets};
use crate::hex::hex_from_bits;

#[derive(Clone, Copy)]
struct Origin {
    source: usize,
    bit: usize,
}

struct SourcePort {
    node: String,
    port: String,
    width: usize,
}

pub struct ViewContext<'a> {
    pub design: &'a Design,
    pub raw_to_sim: &'a [u32],
    pub values: &'a [u8],
}

struct Builder<'a> {
    ctx: &'a ViewContext<'a>,
    sources: Vec<SourcePort>,
    origins: HashMap<u32, Origin>,
    edges: Vec<Json>,
}

fn port_list(ports: &[NamedNets]) -> Vec<Json> {
    ports
        .iter()
        .map(|port| json!({"name": port.name, "width": port.nets.len()}))
        .collect()
}

fn bit_label(bits: &[usize], source_width: usize) -> Option<String> {
    let whole = bits.len() == source_width && bits.iter().enumerate().all(|(i, &bit)| i == bit);
    if whole {
        return None;
    }
    let contiguous = bits.windows(2).all(|pair| pair[1] == pair[0] + 1);
    match bits {
        [single] => Some(format!("[{single}]")),
        [first, .., last] if contiguous => Some(format!("[{}:{}]", first, last + 1)),
        _ => Some("[...]".to_string()),
    }
}

impl<'a> ViewContext<'a> {
    pub fn hex(&self, nets: &[u32]) -> String {
        let bits: Vec<u8> = nets
            .iter()
            .map(|&net| self.values[self.raw_to_sim[net as usize] as usize])
            .collect();
        hex_from_bits(&bits)
    }

    pub fn view(&self, index: usize) -> Json {
        let instance = &self.design.instances[index];
        let mut builder = Builder {
            ctx: self,
            sources: Vec::new(),
            origins: HashMap::new(),
            edges: Vec::new(),
        };
        builder.collect_sources(instance);
        let nodes: Vec<Json> = instance
            .items
            .iter()
            .enumerate()
            .map(|(i, item)| self.node_json(i, item))
            .collect();
        builder.collect_edges(instance);
        let mut ports: Vec<Json> = Vec::new();
        for (dir, list) in [("in", &instance.inputs), ("out", &instance.outputs)] {
            ports.extend(list.iter().map(
                |port| json!({"name": port.name, "dir": dir, "width": port.nets.len(), "value": self.hex(&port.nets)}),
            ));
        }
        json!({"path": instance.path, "chip": instance.chip, "ports": ports, "nodes": nodes, "edges": builder.edges})
    }

    fn node_json(&self, index: usize, item: &GraphItem) -> Json {
        let id = format!("n{index}");
        match item {
            GraphItem::Op(node) => {
                let outputs: Vec<Json> = node
                    .outputs
                    .iter()
                    .map(|port| json!({"name": port.name, "width": port.nets.len(), "value": self.hex(&port.nets)}))
                    .collect();
                json!({"id": id, "kind": node.kind, "op": node.op, "label": node.label, "name": node.name,
                       "inputs": port_list(&node.inputs), "outputs": outputs})
            }
            GraphItem::Child(child) => {
                let child = &self.design.instances[*child];
                let outputs: Vec<Json> = child
                    .outputs
                    .iter()
                    .map(|port| json!({"name": port.name, "width": port.nets.len(), "value": self.hex(&port.nets)}))
                    .collect();
                json!({"id": id, "kind": "chip", "label": child.label, "chip": child.chip, "path": child.path,
                       "inputs": port_list(&child.inputs), "outputs": outputs})
            }
        }
    }
}

impl Builder<'_> {
    fn add_source(&mut self, node: &str, port: &NamedNets) {
        let source = self.sources.len();
        self.sources.push(SourcePort {
            node: node.to_string(),
            port: port.name.clone(),
            width: port.nets.len(),
        });
        for (bit, &net) in port.nets.iter().enumerate() {
            self.origins.entry(net).or_insert(Origin { source, bit });
        }
    }

    fn collect_sources(&mut self, instance: &Instance) {
        for port in &instance.inputs {
            self.add_source("in", port);
        }
        for (index, item) in instance.items.iter().enumerate() {
            let id = format!("n{index}");
            let outputs = match item {
                GraphItem::Op(node) => &node.outputs,
                GraphItem::Child(child) => &self.ctx.design.instances[*child].outputs,
            };
            for port in outputs {
                self.add_source(&id, port);
            }
        }
    }

    fn origin_of(&self, net: u32) -> Option<Origin> {
        let mut current = net;
        for _ in 0..1_000_000 {
            if let Some(origin) = self.origins.get(&current) {
                return Some(*origin);
            }
            current = self.ctx.design.alias[current as usize];
            if current == NO_NET {
                return None;
            }
        }
        None
    }

    fn collect_edges(&mut self, instance: &Instance) {
        for (index, item) in instance.items.iter().enumerate() {
            let id = format!("n{index}");
            let inputs = match item {
                GraphItem::Op(node) => &node.inputs,
                GraphItem::Child(child) => &self.ctx.design.instances[*child].inputs,
            };
            for port in inputs {
                self.add_edges(&id, port);
            }
        }
        for port in &instance.outputs {
            self.add_edges("out", port);
        }
    }

    fn add_edges(&mut self, node: &str, port: &NamedNets) {
        let mut groups: Vec<(usize, Vec<u32>, Vec<usize>)> = Vec::new();
        for &net in &port.nets {
            let Some(origin) = self.origin_of(net) else { continue };
            match groups.iter_mut().find(|(source, _, _)| *source == origin.source) {
                Some((_, nets, bits)) => {
                    nets.push(net);
                    bits.push(origin.bit);
                }
                None => groups.push((origin.source, vec![net], vec![origin.bit])),
            }
        }
        for (source, nets, bits) in groups {
            let from = &self.sources[source];
            let mut edge = json!({
                "from": {"node": from.node, "port": from.port},
                "to": {"node": node, "port": port.name},
                "width": nets.len(),
                "value": self.ctx.hex(&nets),
            });
            if let Some(label) = bit_label(&bits, from.width) {
                edge["label"] = Json::String(label);
            }
            self.edges.push(edge);
        }
    }
}

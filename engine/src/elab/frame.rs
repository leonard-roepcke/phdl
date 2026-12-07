use std::collections::{HashMap, HashSet};

use super::value::Value;
use crate::error::Span;

pub struct Wire {
    pub nets: Vec<u32>,
    pub driven: Vec<Option<Span>>,
    pub output: bool,
    pub span: Span,
}

pub struct Frame {
    pub path: String,
    pub instance: usize,
    pub scope: HashMap<String, Value>,
    pub order: Vec<String>,
    pub wires: HashMap<String, Wire>,
    pub wire_order: Vec<String>,
    pub inputs: HashSet<String>,
    pub params: HashSet<String>,
    pub outputs: Vec<String>,
    pub child_counts: HashMap<String, usize>,
    pub child_names: HashSet<String>,
    pub returned: bool,
}

impl Frame {
    pub fn new(path: String, instance: usize) -> Frame {
        Frame {
            path,
            instance,
            scope: HashMap::new(),
            order: Vec::new(),
            wires: HashMap::new(),
            wire_order: Vec::new(),
            inputs: HashSet::new(),
            params: HashSet::new(),
            outputs: Vec::new(),
            child_counts: HashMap::new(),
            child_names: HashSet::new(),
            returned: false,
        }
    }

    pub fn bind(&mut self, name: &str, value: Value) {
        if !self.scope.contains_key(name) {
            self.order.push(name.to_string());
        }
        self.scope.insert(name.to_string(), value);
    }

    pub fn add_wire(&mut self, name: &str, wire: Wire) {
        self.bind(name, Value::Bus(wire.nets.clone()));
        self.wire_order.push(name.to_string());
        self.wires.insert(name.to_string(), wire);
    }

    pub fn child_label(&mut self, chip: &str, bind_name: Option<&str>) -> String {
        if let Some(name) = bind_name
            && self.child_names.insert(name.to_string())
        {
            return name.to_string();
        }
        loop {
            let counter = self.child_counts.entry(chip.to_string()).or_insert(0);
            let label = format!("{chip}_{counter}");
            *counter += 1;
            if self.child_names.insert(label.clone()) {
                return label;
            }
        }
    }
}

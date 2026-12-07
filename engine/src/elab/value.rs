use crate::error::Span;

#[derive(Clone, Debug)]
pub enum Value {
    Int(i128),
    Bus(Vec<u32>),
    Str(String),
    Tuple(Vec<(String, Value)>),
    List(Vec<Value>),
    Chip(ChipRef),
    Open,
}

#[derive(Clone, Debug)]
pub struct ChipRef {
    pub name: String,
    pub params: Vec<ParamArg>,
}

#[derive(Clone, Debug)]
pub struct ParamArg {
    pub name: Option<String>,
    pub value: i128,
    pub span: Span,
}

#[derive(Clone, Debug)]
pub struct ArgValue {
    pub name: Option<String>,
    pub value: Value,
    pub span: Span,
}

impl Value {
    pub fn describe(&self) -> String {
        match self {
            Value::Int(value) => format!("integer {value}"),
            Value::Open => "an open input '_'".to_string(),
            Value::Bus(nets) if nets.len() == 1 => "1-bit signal".to_string(),
            Value::Bus(nets) => format!("{}-bit bus", nets.len()),
            Value::Str(_) => "a string".to_string(),
            Value::Tuple(items) => format!("a tuple of {} values", items.len()),
            Value::List(items) => format!("a list of {} values", items.len()),
            Value::Chip(chip) => format!("chip '{}'", chip.name),
        }
    }

    pub fn bus_width(&self) -> Option<usize> {
        match self {
            Value::Bus(nets) => Some(nets.len()),
            _ => None,
        }
    }
}

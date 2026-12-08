use std::collections::{HashMap, HashSet};

use super::ast::{Architecture, Entity, Ident, Range};

pub const PHDL_RESERVED: &[&str] = &[
    "chip",
    "for",
    "in",
    "if",
    "elif",
    "else",
    "and",
    "or",
    "not",
    "return",
    "pass",
    "assert",
    "nand",
    "nor",
    "and_",
    "or_",
    "xor",
    "xnor",
    "not_",
    "buf",
    "reg",
    "ram",
    "rom",
    "cat",
    "rep",
    "len",
    "zext",
    "sext",
    "reduce_and",
    "reduce_or",
    "reduce_xor",
    "range",
    "min",
    "max",
    "abs",
    "clog2",
    "Wire",
    "_",
    "True",
    "False",
    "None",
];

pub fn phdl_name(ident: &Ident) -> String {
    let text: String = ident
        .text
        .chars()
        .map(|letter| {
            if letter.is_ascii_alphanumeric() || letter == '_' {
                letter
            } else {
                '_'
            }
        })
        .collect();
    let text = if text.starts_with(|first: char| first.is_ascii_digit()) {
        format!("_{text}")
    } else {
        text
    };
    if PHDL_RESERVED.contains(&text.as_str()) {
        return format!("{text}_");
    }
    text
}

#[derive(Clone, Debug, PartialEq)]
pub struct Memory {
    pub depth: Range,
    pub element: Option<Range>,
    pub rom: Option<Vec<i128>>,
    pub write_addr: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Kind {
    Signal {
        range: Option<Range>,
        input: bool,
        init: Option<Box<super::ast::Expr>>,
    },
    Int,
    Memory(Box<Memory>),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub phdl: String,
    pub kind: Kind,
}

pub struct Unit<'a> {
    pub entity: &'a Entity,
    pub arch: &'a Architecture,
    pub name: String,
}

pub struct Design<'a> {
    pub units: Vec<Unit<'a>>,
    pub by_key: HashMap<String, usize>,
    pub clocks: Vec<HashSet<String>>,
}

impl Design<'_> {
    pub fn unit(&self, ident: &Ident) -> Option<(usize, &Unit<'_>)> {
        let index = *self.by_key.get(&ident.key())?;
        Some((index, &self.units[index]))
    }
}

#[derive(Clone, Default)]
pub struct Scope {
    pub entries: HashMap<String, Entry>,
    pub types: HashMap<String, super::ast::TypeDef>,
}

impl Scope {
    pub fn get(&self, ident: &Ident) -> Option<&Entry> {
        self.entries.get(&ident.key())
    }

    pub fn with(&self, ident: &Ident, entry: Entry) -> Scope {
        let mut scope = self.clone();
        scope.entries.insert(ident.key(), entry);
        scope
    }
}

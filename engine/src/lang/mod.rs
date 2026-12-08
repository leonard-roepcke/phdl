pub mod graph;
pub mod hdl;
pub mod vhdl;

use crate::error::{Diag, Res, Span};

pub const LIBRARY_BEGIN: &str = "# --- Nand2Tetris built-in chips ---";
pub const LIBRARY_END: &str = "# --- end of built-in chips ---";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Lang {
    Phdl,
    Hdl,
    Vhdl,
}

impl Lang {
    pub fn from_code(code: u32) -> Option<Lang> {
        match code {
            0 => Some(Lang::Phdl),
            1 => Some(Lang::Hdl),
            2 => Some(Lang::Vhdl),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Translation {
    pub text: String,
    pub lines: Vec<u32>,
}

impl Translation {
    pub fn source_line(&self, line: u32) -> u32 {
        let index = (line.max(1) - 1) as usize;
        self.lines
            .get(index)
            .or(self.lines.last())
            .copied()
            .unwrap_or(1)
    }
}

#[derive(Default)]
pub struct Writer {
    lines: Vec<String>,
    map: Vec<u32>,
}

impl Writer {
    pub fn new() -> Writer {
        Writer::default()
    }

    pub fn push(&mut self, line: impl Into<String>, source_line: u32) {
        let text: String = line.into();
        for part in text.split('\n') {
            self.lines.push(part.to_string());
            self.map.push(source_line.max(1));
        }
    }

    pub fn blank(&mut self) {
        let source_line = self.map.last().copied().unwrap_or(1);
        self.push("", source_line);
    }

    pub fn finish(self) -> Translation {
        let mut text = self.lines.join("\n");
        text.push('\n');
        Translation {
            text,
            lines: self.map,
        }
    }
}

pub fn to_phdl(lang: Lang, src: &str) -> Res<Translation> {
    match lang {
        Lang::Phdl => Ok(Translation {
            text: src.to_string(),
            lines: (1..=src.lines().count().max(1) as u32).collect(),
        }),
        Lang::Hdl => hdl::to_phdl(src),
        Lang::Vhdl => vhdl::to_phdl(src),
    }
}

pub fn from_phdl(lang: Lang, phdl: &str) -> Res<String> {
    match lang {
        Lang::Phdl => Ok(phdl.to_string()),
        Lang::Hdl => hdl::from_graph(&graph::design_graph(phdl)?),
        Lang::Vhdl => vhdl::from_graph(&graph::design_graph(phdl)?),
    }
}

pub fn translate(src: &str, from: Lang, to: Lang) -> Res<String> {
    if from == to {
        return Ok(src.to_string());
    }
    if from == Lang::Phdl {
        return from_phdl(to, src);
    }
    let phdl = to_phdl(from, src)?;
    from_phdl(to, &phdl.text).map_err(|diag| remap(diag, &phdl))
}

pub fn remap(mut diag: Diag, translation: &Translation) -> Diag {
    diag.span = Span::new(translation.source_line(diag.span.line), 1, 2);
    diag
}

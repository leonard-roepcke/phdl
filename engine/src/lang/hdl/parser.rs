use super::lexer::{Comment, Tok, Token, lex};
use crate::error::{Res, Span, fail};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Sub {
    pub lo: usize,
    pub hi: usize,
}

impl Sub {
    pub fn width(self) -> usize {
        self.hi - self.lo + 1
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Pin {
    pub name: String,
    pub width: usize,
    pub span: Span,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Name { name: String, sub: Option<Sub> },
    Const(bool),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Conn {
    pub pin: String,
    pub sub: Option<Sub>,
    pub value: Value,
    pub pin_span: Span,
    pub value_span: Span,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PartAst {
    pub chip: String,
    pub span: Span,
    pub conns: Vec<Conn>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ChipAst {
    pub name: String,
    pub span: Span,
    pub inputs: Vec<Pin>,
    pub outputs: Vec<Pin>,
    pub parts: Vec<PartAst>,
    pub builtin: bool,
    pub parts_line: u32,
    pub end_line: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct FileAst {
    pub chips: Vec<ChipAst>,
    pub comments: Vec<Comment>,
}

struct Parser {
    tokens: Vec<Token>,
    pos: usize,
}

const SECTIONS: &[&str] = &["IN", "OUT", "PARTS", "BUILTIN", "CLOCKED"];

pub fn parse(src: &str) -> Res<FileAst> {
    let lexed = lex(src)?;
    let mut parser = Parser {
        tokens: lexed.tokens,
        pos: 0,
    };
    let mut chips = Vec::new();
    while parser.peek().tok != Tok::End {
        chips.push(parser.chip()?);
    }
    Ok(FileAst {
        chips,
        comments: lexed.comments,
    })
}

fn describe(tok: &Tok) -> String {
    match tok {
        Tok::Ident(name) => format!("'{name}'"),
        Tok::Number(number) => format!("number {number}"),
        Tok::Sym(symbol) => format!("'{symbol}'"),
        Tok::DotDot => "'..'".to_string(),
        Tok::End => "the end of the file".to_string(),
    }
}

impl Parser {
    fn peek(&self) -> &Token {
        &self.tokens[self.pos.min(self.tokens.len() - 1)]
    }

    fn bump(&mut self) -> Token {
        let token = self.peek().clone();
        if token.tok != Tok::End {
            self.pos += 1;
        }
        token
    }

    fn unexpected<T>(&self, what: &str) -> Res<T> {
        let token = self.peek();
        fail(token.span, format!("expected {what}, found {}", describe(&token.tok)))
    }

    fn is_sym(&self, symbol: char) -> bool {
        self.peek().tok == Tok::Sym(symbol)
    }

    fn is_word(&self, word: &str) -> bool {
        matches!(&self.peek().tok, Tok::Ident(name) if name == word)
    }

    fn expect_sym(&mut self, symbol: char) -> Res<Span> {
        if self.is_sym(symbol) {
            return Ok(self.bump().span);
        }
        self.unexpected(&format!("'{symbol}'"))
    }

    fn expect_ident(&mut self, what: &str) -> Res<(String, Span)> {
        if let Tok::Ident(name) = &self.peek().tok {
            let name = name.clone();
            return Ok((name, self.bump().span));
        }
        self.unexpected(what)
    }

    fn expect_number(&mut self, what: &str) -> Res<(usize, Span)> {
        if let Tok::Number(number) = self.peek().tok {
            return Ok((number, self.bump().span));
        }
        self.unexpected(what)
    }

    fn chip(&mut self) -> Res<ChipAst> {
        if !self.is_word("CHIP") {
            return self.unexpected("'CHIP'");
        }
        self.bump();
        let (name, span) = self.expect_ident("a chip name")?;
        self.expect_sym('{')?;
        let mut chip = ChipAst {
            name,
            span,
            inputs: Vec::new(),
            outputs: Vec::new(),
            parts: Vec::new(),
            builtin: false,
            parts_line: span.line,
            end_line: span.line,
        };
        while !self.is_sym('}') {
            self.section_inplace(&mut chip)?;
        }
        chip.end_line = self.bump().span.line;
        Ok(chip)
    }

    fn section_inplace(&mut self, chip: &mut ChipAst) -> Res<()> {
        let (word, span) = match &self.peek().tok {
            Tok::Ident(word) if SECTIONS.contains(&word.as_str()) => (word.clone(), self.bump().span),
            _ => return self.unexpected("IN, OUT, PARTS:, BUILTIN or '}'"),
        };
        match word.as_str() {
            "IN" => chip.inputs.extend(self.pin_list()?),
            "OUT" => chip.outputs.extend(self.pin_list()?),
            "PARTS" => {
                self.expect_sym(':')?;
                chip.parts_line = span.line;
                while !self.is_sym('}') && !SECTIONS.iter().any(|word| self.is_word(word)) {
                    chip.parts.push(self.part()?);
                }
            }
            "BUILTIN" => {
                self.expect_ident("the built-in chip name")?;
                self.expect_sym(';')?;
                chip.builtin = true;
            }
            _ => self.name_list()?,
        }
        Ok(())
    }

    fn name_list(&mut self) -> Res<()> {
        loop {
            self.expect_ident("a pin name")?;
            if !self.is_sym(',') {
                self.expect_sym(';')?;
                return Ok(());
            }
            self.bump();
        }
    }

    fn pin_list(&mut self) -> Res<Vec<Pin>> {
        let mut pins = Vec::new();
        if self.is_sym(';') {
            self.bump();
            return Ok(pins);
        }
        loop {
            pins.push(self.pin()?);
            if !self.is_sym(',') {
                self.expect_sym(';')?;
                return Ok(pins);
            }
            self.bump();
        }
    }

    fn pin(&mut self) -> Res<Pin> {
        let (name, span) = self.expect_ident("a pin name")?;
        if !self.is_sym('[') {
            return Ok(Pin { name, width: 1, span });
        }
        self.bump();
        let (width, width_span) = self.expect_number("the bus width")?;
        if width == 0 {
            return fail(width_span, "a bus must be at least 1 bit wide");
        }
        let end = self.expect_sym(']')?;
        Ok(Pin {
            name,
            width,
            span: span.to(end),
        })
    }

    fn part(&mut self) -> Res<PartAst> {
        let (chip, span) = self.expect_ident("a part (chip name) or '}'")?;
        self.expect_sym('(')?;
        let mut conns = Vec::new();
        if self.is_sym(')') {
            self.bump();
        } else {
            loop {
                conns.push(self.conn()?);
                if !self.is_sym(',') {
                    self.expect_sym(')')?;
                    break;
                }
                self.bump();
            }
        }
        self.expect_sym(';')?;
        Ok(PartAst { chip, span, conns })
    }

    fn conn(&mut self) -> Res<Conn> {
        let (pin, pin_start) = self.expect_ident("a pin name")?;
        let (sub, pin_end) = self.sub(pin_start)?;
        self.expect_sym('=')?;
        let (name, value_start) = self.expect_ident("a pin name, true or false")?;
        let (value, value_span) = match name.as_str() {
            "true" => (Value::Const(true), value_start),
            "false" => (Value::Const(false), value_start),
            _ => {
                let (sub, end) = self.sub(value_start)?;
                (Value::Name { name, sub }, value_start.to(end))
            }
        };
        Ok(Conn {
            pin,
            sub,
            value,
            pin_span: pin_start.to(pin_end),
            value_span,
        })
    }

    fn sub(&mut self, start: Span) -> Res<(Option<Sub>, Span)> {
        if !self.is_sym('[') {
            return Ok((None, start));
        }
        self.bump();
        let (lo, lo_span) = self.expect_number("a bit index")?;
        let hi = if self.peek().tok == Tok::DotDot {
            self.bump();
            self.expect_number("the last bit index")?.0
        } else {
            lo
        };
        if hi < lo {
            return fail(lo_span, format!("bit range {lo}..{hi} is reversed; write {hi}..{lo}"));
        }
        let end = self.expect_sym(']')?;
        Ok((Some(Sub { lo, hi }), start.to(end)))
    }
}

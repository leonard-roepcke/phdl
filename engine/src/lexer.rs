use crate::error::{Diag, Res, Span, fail};

#[derive(Clone, Debug, PartialEq)]
pub enum Tok {
    Int(i128),
    Name(String),
    Str(String),
    Keyword(&'static str),
    Op(&'static str),
    Newline,
    Indent,
    Dedent,
    Eof,
}

#[derive(Clone, Debug)]
pub struct Token {
    pub tok: Tok,
    pub span: Span,
}

const KEYWORDS: &[&str] = &[
    "chip", "for", "in", "if", "elif", "else", "and", "or", "not", "return", "pass", "assert",
];

const OPERATORS: &[&str] = &[
    "**", "//", "<<", ">>", "<=", ">=", "==", "!=", "->", "&", "|", "^", "~", "+", "-", "*", "%", "<", ">", "=", ":",
    ",", ".", "(", ")", "[", "]",
];

pub fn describe(tok: &Tok) -> String {
    match tok {
        Tok::Int(value) => format!("number {value}"),
        Tok::Name(name) => format!("name '{name}'"),
        Tok::Str(_) => "a string".to_string(),
        Tok::Keyword(word) => format!("keyword '{word}'"),
        Tok::Op(op) => format!("'{op}'"),
        Tok::Newline => "end of line".to_string(),
        Tok::Indent => "an indented block".to_string(),
        Tok::Dedent => "end of block".to_string(),
        Tok::Eof => "end of file".to_string(),
    }
}

pub fn tokenize(src: &str) -> Res<Vec<Token>> {
    let mut lexer = Lexer {
        chars: src.chars().collect(),
        pos: 0,
        line: 1,
        col: 1,
        tokens: Vec::new(),
        indents: vec![0],
        brackets: Vec::new(),
        joined: false,
    };
    while lexer.pos < lexer.chars.len() {
        lexer.lex_line()?;
    }
    lexer.finish()?;
    Ok(lexer.tokens)
}

struct Lexer {
    chars: Vec<char>,
    pos: usize,
    line: u32,
    col: u32,
    tokens: Vec<Token>,
    indents: Vec<u32>,
    brackets: Vec<(char, Span)>,
    joined: bool,
}

impl Lexer {
    fn peek(&self) -> Option<char> {
        self.chars.get(self.pos).copied()
    }

    fn peek_at(&self, offset: usize) -> Option<char> {
        self.chars.get(self.pos + offset).copied()
    }

    fn bump(&mut self) -> Option<char> {
        let ch = self.peek()?;
        self.pos += 1;
        if ch == '\n' {
            self.line += 1;
            self.col = 1;
        } else {
            self.col += 1;
        }
        Some(ch)
    }

    fn here(&self) -> Span {
        Span::new(self.line, self.col, self.col + 1)
    }

    fn push_here(&mut self, tok: Tok) {
        let span = self.here();
        self.tokens.push(Token { tok, span });
    }

    fn last_is_newline(&self) -> bool {
        matches!(self.tokens.last().map(|token| &token.tok), None | Some(Tok::Newline))
    }

    fn lex_line(&mut self) -> Res<()> {
        let width = self.skip_indentation();
        if self.at_blank_line() {
            self.skip_rest_of_line();
            return Ok(());
        }
        if self.brackets.is_empty() && !self.joined {
            self.apply_indent(width)?;
        }
        self.joined = false;
        self.lex_rest_of_line()
    }

    fn skip_indentation(&mut self) -> u32 {
        let mut width = 0;
        while let Some(ch) = self.peek() {
            match ch {
                ' ' => width += 1,
                '\t' => width = (width / 4 + 1) * 4,
                '\x0c' => {}
                _ => break,
            }
            self.bump();
        }
        width
    }

    fn at_blank_line(&self) -> bool {
        match self.peek() {
            None | Some('\n') | Some('#') => true,
            Some('\r') => matches!(self.peek_at(1), None | Some('\n')),
            _ => false,
        }
    }

    fn skip_rest_of_line(&mut self) {
        while let Some(ch) = self.bump() {
            if ch == '\n' {
                break;
            }
        }
    }

    fn apply_indent(&mut self, width: u32) -> Res<()> {
        let current = self.indents.last().copied().unwrap_or(0);
        if width > current {
            self.indents.push(width);
            self.push_here(Tok::Indent);
            return Ok(());
        }
        while width < self.indents.last().copied().unwrap_or(0) {
            self.indents.pop();
            self.push_here(Tok::Dedent);
        }
        if width != self.indents.last().copied().unwrap_or(0) {
            return fail(self.here(), "unindent does not match any outer indentation level");
        }
        Ok(())
    }

    fn lex_rest_of_line(&mut self) -> Res<()> {
        loop {
            match self.peek() {
                None => return Ok(()),
                Some(' ' | '\t' | '\r' | '\x0c') => {
                    self.bump();
                }
                Some('#') => self.skip_comment(),
                Some('\n') => {
                    self.end_line();
                    return Ok(());
                }
                Some('\\') if self.continues_line() => {
                    self.skip_rest_of_line();
                    self.joined = true;
                    return Ok(());
                }
                Some(_) => self.lex_token()?,
            }
        }
    }

    fn continues_line(&self) -> bool {
        match self.peek_at(1) {
            None | Some('\n') => true,
            Some('\r') => matches!(self.peek_at(2), None | Some('\n')),
            _ => false,
        }
    }

    fn skip_comment(&mut self) {
        while self.peek().is_some_and(|ch| ch != '\n') {
            self.bump();
        }
    }

    fn end_line(&mut self) {
        let span = self.here();
        self.bump();
        if self.brackets.is_empty() && !self.last_is_newline() {
            self.tokens.push(Token {
                tok: Tok::Newline,
                span,
            });
        }
    }

    fn lex_token(&mut self) -> Res<()> {
        let (line, col) = (self.line, self.col);
        let ch = self.peek().unwrap_or(' ');
        let tok = if ch.is_ascii_digit() {
            self.lex_number()?
        } else if ch.is_ascii_alphabetic() || ch == '_' {
            self.lex_word()
        } else if ch == '"' || ch == '\'' {
            self.lex_string()?
        } else {
            self.lex_operator()?
        };
        self.tokens.push(Token {
            tok,
            span: Span::new(line, col, self.col),
        });
        Ok(())
    }

    fn lex_number(&mut self) -> Res<Tok> {
        let start = self.here();
        let radix = self.number_radix();
        let mut value: i128 = 0;
        let mut digits = 0;
        while let Some(ch) = self.peek() {
            if ch == '_' {
                self.bump();
                continue;
            }
            let Some(digit) = ch.to_digit(radix) else { break };
            value = value
                .checked_mul(radix as i128)
                .and_then(|scaled| scaled.checked_add(digit as i128))
                .ok_or_else(|| Diag::new(start, "integer literal is too large"))?;
            digits += 1;
            self.bump();
        }
        if digits == 0 || self.peek().is_some_and(|ch| ch.is_ascii_alphanumeric()) {
            return fail(Span::new(start.line, start.col, self.col + 1), "invalid number literal");
        }
        Ok(Tok::Int(value))
    }

    fn number_radix(&mut self) -> u32 {
        if self.peek() != Some('0') {
            return 10;
        }
        let radix = match self.peek_at(1) {
            Some('b' | 'B') => 2,
            Some('x' | 'X') => 16,
            Some('o' | 'O') => 8,
            _ => return 10,
        };
        self.bump();
        self.bump();
        radix
    }

    fn lex_word(&mut self) -> Tok {
        let mut word = String::new();
        while let Some(ch) = self.peek().filter(|ch| ch.is_ascii_alphanumeric() || *ch == '_') {
            word.push(ch);
            self.bump();
        }
        match KEYWORDS.iter().find(|keyword| **keyword == word) {
            Some(keyword) => Tok::Keyword(keyword),
            None => Tok::Name(word),
        }
    }

    fn lex_string(&mut self) -> Res<Tok> {
        let start = self.here();
        let quote = self.bump().unwrap_or('"');
        let mut text = String::new();
        loop {
            match self.bump() {
                None | Some('\n') => return fail(start, "unterminated string"),
                Some(ch) if ch == quote => return Ok(Tok::Str(text)),
                Some('\\') => text.push(self.lex_escape()),
                Some(ch) => text.push(ch),
            }
        }
    }

    fn lex_escape(&mut self) -> char {
        match self.peek() {
            Some('n') => {
                self.bump();
                '\n'
            }
            Some('t') => {
                self.bump();
                '\t'
            }
            Some('\n') | None => '\\',
            Some(other) => {
                self.bump();
                other
            }
        }
    }

    fn lex_operator(&mut self) -> Res<Tok> {
        let start = self.here();
        let Some(op) = OPERATORS.iter().find(|op| self.matches(op)).copied() else {
            let ch = self.peek().unwrap_or(' ');
            return fail(start, format!("unexpected character '{ch}'"));
        };
        for _ in 0..op.len() {
            self.bump();
        }
        self.track_bracket(op, Span::new(start.line, start.col, self.col))?;
        Ok(Tok::Op(op))
    }

    fn matches(&self, op: &str) -> bool {
        op.chars().enumerate().all(|(i, ch)| self.peek_at(i) == Some(ch))
    }

    fn track_bracket(&mut self, op: &str, span: Span) -> Res<()> {
        match op {
            "(" => self.brackets.push(('(', span)),
            "[" => self.brackets.push(('[', span)),
            ")" | "]" => {
                let expected = if op == ")" { '(' } else { '[' };
                match self.brackets.pop() {
                    Some((open, _)) if open == expected => {}
                    Some((open, _)) => return fail(span, format!("'{op}' does not match '{open}'")),
                    None => return fail(span, format!("unmatched '{op}'")),
                }
            }
            _ => {}
        }
        Ok(())
    }

    fn finish(&mut self) -> Res<()> {
        if let Some((open, span)) = self.brackets.last() {
            return fail(*span, format!("'{open}' was never closed"));
        }
        if !self.last_is_newline() {
            self.push_here(Tok::Newline);
        }
        while self.indents.len() > 1 {
            self.indents.pop();
            self.push_here(Tok::Dedent);
        }
        self.push_here(Tok::Eof);
        Ok(())
    }
}

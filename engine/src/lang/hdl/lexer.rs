use crate::error::{Res, Span, fail};

#[derive(Clone, Debug, PartialEq)]
pub enum Tok {
    Ident(String),
    Number(usize),
    Sym(char),
    DotDot,
    End,
}

#[derive(Clone, Debug)]
pub struct Token {
    pub tok: Tok,
    pub span: Span,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Comment {
    pub line: u32,
    pub col: u32,
    pub lines: Vec<String>,
}

pub struct Lexed {
    pub tokens: Vec<Token>,
    pub comments: Vec<Comment>,
}

struct Cursor {
    chars: Vec<char>,
    pos: usize,
    line: u32,
    col: u32,
}

impl Cursor {
    fn peek(&self, ahead: usize) -> Option<char> {
        self.chars.get(self.pos + ahead).copied()
    }

    fn bump(&mut self) -> Option<char> {
        let current = self.peek(0)?;
        self.pos += 1;
        if current == '\n' {
            self.line += 1;
            self.col = 1;
        } else {
            self.col += 1;
        }
        Some(current)
    }

    fn take_while(&mut self, keep: impl Fn(char) -> bool) -> String {
        let mut text = String::new();
        while let Some(current) = self.peek(0).filter(|&current| keep(current)) {
            text.push(current);
            self.bump();
        }
        text
    }

    fn here(&self) -> Span {
        Span::new(self.line, self.col, self.col + 1)
    }
}

pub fn lex(src: &str) -> Res<Lexed> {
    let mut cursor = Cursor {
        chars: src.chars().collect(),
        pos: 0,
        line: 1,
        col: 1,
    };
    let mut tokens = Vec::new();
    let mut comments = Vec::new();
    while let Some(current) = cursor.peek(0) {
        let start = cursor.here();
        if current.is_whitespace() {
            cursor.bump();
        } else if current == '/' && cursor.peek(1) == Some('/') {
            let text = cursor.take_while(|next| next != '\n');
            comments.push(line_comment(start, &text));
        } else if current == '/' && cursor.peek(1) == Some('*') {
            comments.push(block_comment(&mut cursor, start)?);
        } else {
            tokens.push(token(&mut cursor, current, start)?);
        }
    }
    tokens.push(Token {
        tok: Tok::End,
        span: cursor.here(),
    });
    Ok(Lexed {
        tokens,
        comments: comments
            .into_iter()
            .filter(|comment| !comment.lines.is_empty())
            .collect(),
    })
}

fn token(cursor: &mut Cursor, current: char, start: Span) -> Res<Token> {
    let tok = if current.is_ascii_alphabetic() || current == '_' {
        Tok::Ident(cursor.take_while(|next| next.is_ascii_alphanumeric() || next == '_'))
    } else if current.is_ascii_digit() {
        let digits = cursor.take_while(|next| next.is_ascii_digit());
        match digits.parse::<usize>() {
            Ok(number) if number <= 1 << 20 => Tok::Number(number),
            _ => return fail(start, format!("number {digits} is too large")),
        }
    } else if current == '.' && cursor.peek(1) == Some('.') {
        cursor.bump();
        cursor.bump();
        Tok::DotDot
    } else if "{}()[];,=:".contains(current) {
        cursor.bump();
        Tok::Sym(current)
    } else {
        return fail(start, format!("unexpected character '{current}'"));
    };
    let span = Span::new(
        start.line,
        start.col,
        if cursor.line == start.line {
            cursor.col
        } else {
            start.col + 1
        },
    );
    Ok(Token { tok, span })
}

fn line_comment(start: Span, text: &str) -> Comment {
    let body = text.trim_start_matches('/').trim();
    Comment {
        line: start.line,
        col: start.col,
        lines: if body.is_empty() {
            Vec::new()
        } else {
            vec![body.to_string()]
        },
    }
}

fn block_comment(cursor: &mut Cursor, start: Span) -> Res<Comment> {
    cursor.bump();
    cursor.bump();
    let mut text = String::new();
    loop {
        match cursor.peek(0) {
            None => return fail(start, "comment is never closed (missing '*/')"),
            Some('*') if cursor.peek(1) == Some('/') => break,
            Some(current) => {
                text.push(current);
                cursor.bump();
            }
        }
    }
    cursor.bump();
    cursor.bump();
    Ok(Comment {
        line: start.line,
        col: start.col,
        lines: block_lines(&text),
    })
}

fn block_lines(text: &str) -> Vec<String> {
    let lines: Vec<String> = text
        .lines()
        .map(|line| {
            let trimmed = line.trim();
            let body = trimmed.strip_prefix('*').unwrap_or(trimmed);
            body.trim().to_string()
        })
        .collect();
    let first = lines.iter().position(|line| !line.is_empty());
    let last = lines.iter().rposition(|line| !line.is_empty());
    match (first, last) {
        (Some(from), Some(to)) => lines[from..=to].to_vec(),
        _ => Vec::new(),
    }
}

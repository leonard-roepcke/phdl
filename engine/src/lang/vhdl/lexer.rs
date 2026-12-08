use super::names::is_keyword;
use crate::error::{Res, Span, fail};

#[derive(Clone, Debug, PartialEq)]
pub enum Tok {
    Ident(String),
    Extended(String),
    Int(i128),
    Char(char),
    Bits(String),
    Sym(&'static str),
    Eof,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Token {
    pub tok: Tok,
    pub span: Span,
}

pub struct Lexed {
    pub tokens: Vec<Token>,
    pub comments: Vec<(u32, String)>,
}

const SYMBOLS: &[&str] = &[
    "<=", "=>", ":=", "/=", ">=", "**", "??", "(", ")", ";", ":", ",", ".", "=", "<", ">", "+", "-", "*", "/", "&",
    "|", "'", "[", "]",
];

struct Cursor<'a> {
    chars: &'a [char],
    pos: usize,
    line: u32,
    line_start: usize,
}

impl Cursor<'_> {
    fn peek(&self, offset: usize) -> char {
        self.chars.get(self.pos + offset).copied().unwrap_or('\0')
    }

    fn col(&self) -> u32 {
        (self.pos - self.line_start) as u32 + 1
    }

    fn span_from(&self, start: usize) -> Span {
        Span::new(self.line, (start - self.line_start) as u32 + 1, self.col())
    }
}

pub fn lex(src: &str) -> Res<Lexed> {
    let chars: Vec<char> = src.chars().collect();
    let mut cursor = Cursor {
        chars: &chars,
        pos: 0,
        line: 1,
        line_start: 0,
    };
    let mut tokens: Vec<Token> = Vec::new();
    let mut comments = Vec::new();
    while cursor.pos < chars.len() {
        let current = cursor.peek(0);
        if current == '\n' {
            cursor.pos += 1;
            cursor.line += 1;
            cursor.line_start = cursor.pos;
        } else if current.is_whitespace() {
            cursor.pos += 1;
        } else if current == '-' && cursor.peek(1) == '-' {
            let start = cursor.pos + 2;
            while cursor.pos < chars.len() && cursor.peek(0) != '\n' {
                cursor.pos += 1;
            }
            let text: String = chars[start..cursor.pos].iter().collect();
            comments.push((cursor.line, text.trim_end().to_string()));
        } else {
            let after_name = match tokens.last().map(|token| &token.tok) {
                Some(Tok::Ident(text)) => !is_keyword(text),
                Some(Tok::Extended(_) | Tok::Sym(")")) => true,
                _ => false,
            };
            tokens.push(next_token(&mut cursor, after_name)?);
        }
    }
    let span = Span::new(cursor.line, cursor.col(), cursor.col() + 1);
    tokens.push(Token { tok: Tok::Eof, span });
    Ok(Lexed { tokens, comments })
}

fn next_token(cursor: &mut Cursor, after_name: bool) -> Res<Token> {
    let start = cursor.pos;
    let current = cursor.peek(0);
    let tok = if current == '\\' {
        extended(cursor)?
    } else if current == '\'' && cursor.peek(2) == '\'' && !after_name {
        cursor.pos += 3;
        Tok::Char(cursor.chars[start + 1])
    } else if current.is_ascii_digit() {
        number(cursor)?
    } else if current == '"' {
        cursor.pos += 1;
        Tok::Bits(plain_string(cursor, start)?)
    } else if current.is_ascii_alphabetic() {
        word(cursor)?
    } else if let Some(symbol) = SYMBOLS.iter().find(|symbol| {
        symbol
            .chars()
            .enumerate()
            .all(|(i, expected)| cursor.peek(i) == expected)
    }) {
        cursor.pos += symbol.len();
        Tok::Sym(symbol)
    } else {
        return fail(cursor.span_from(start), format!("unexpected character '{current}'"));
    };
    Ok(Token {
        tok,
        span: cursor.span_from(start),
    })
}

fn extended(cursor: &mut Cursor) -> Res<Tok> {
    let start = cursor.pos;
    cursor.pos += 1;
    let mut text = String::new();
    loop {
        let current = cursor.peek(0);
        if current == '\n' || current == '\0' {
            return fail(cursor.span_from(start), "unterminated extended identifier");
        }
        cursor.pos += 1;
        if current != '\\' {
            text.push(current);
        } else if cursor.peek(0) == '\\' {
            text.push('\\');
            cursor.pos += 1;
        } else {
            return Ok(Tok::Extended(text));
        }
    }
}

fn word(cursor: &mut Cursor) -> Res<Tok> {
    let start = cursor.pos;
    while cursor.peek(0).is_ascii_alphanumeric() || cursor.peek(0) == '_' {
        cursor.pos += 1;
    }
    let text: String = cursor.chars[start..cursor.pos].iter().collect();
    let bits_per_digit = match text.to_ascii_lowercase().as_str() {
        "b" => 1,
        "o" => 3,
        "x" => 4,
        _ => 0,
    };
    if bits_per_digit > 0 && cursor.peek(0) == '"' {
        cursor.pos += 1;
        return bit_string(cursor, bits_per_digit, start).map(Tok::Bits);
    }
    Ok(Tok::Ident(text))
}

fn bit_string(cursor: &mut Cursor, bits_per_digit: u32, start: usize) -> Res<String> {
    let mut bits = String::new();
    loop {
        let current = cursor.peek(0);
        cursor.pos += 1;
        if current == '"' {
            return Ok(bits);
        }
        if current == '_' {
            continue;
        }
        let Some(value) = current
            .to_digit(1 << bits_per_digit)
            .filter(|_| current != '\0' && current != '\n')
        else {
            return fail(
                cursor.span_from(start),
                format!("invalid digit '{current}' in bit string"),
            );
        };
        for i in (0..bits_per_digit).rev() {
            bits.push(if (value >> i) & 1 == 1 { '1' } else { '0' });
        }
    }
}

fn plain_string(cursor: &mut Cursor, start: usize) -> Res<String> {
    let mut text = String::new();
    loop {
        let current = cursor.peek(0);
        if current == '\n' || current == '\0' {
            return fail(cursor.span_from(start), "unterminated string");
        }
        cursor.pos += 1;
        if current == '"' {
            return Ok(text);
        }
        if current != '_' {
            text.push(current);
        }
    }
}

fn digits(cursor: &mut Cursor, radix: u32) -> String {
    let mut text = String::new();
    while cursor.peek(0).is_digit(radix) || cursor.peek(0) == '_' {
        if cursor.peek(0) != '_' {
            text.push(cursor.peek(0));
        }
        cursor.pos += 1;
    }
    text
}

fn number(cursor: &mut Cursor) -> Res<Tok> {
    let start = cursor.pos;
    let text = digits(cursor, 10);
    let value = text.parse::<i128>().ok();
    let based = cursor.peek(0) == '#';
    if !based {
        return value
            .map(Tok::Int)
            .ok_or_else(|| crate::error::Diag::new(cursor.span_from(start), "number is too large"));
    }
    let radix = value.filter(|radix| (2..=16).contains(radix)).unwrap_or(0) as u32;
    if radix == 0 {
        return fail(cursor.span_from(start), "base must be between 2 and 16");
    }
    cursor.pos += 1;
    let body = digits(cursor, radix);
    if cursor.peek(0) != '#' {
        return fail(cursor.span_from(start), "expected '#' after based literal");
    }
    cursor.pos += 1;
    i128::from_str_radix(&body, radix)
        .map(Tok::Int)
        .or_else(|_| fail(cursor.span_from(start), "invalid based literal"))
}

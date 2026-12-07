#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Span {
    pub line: u32,
    pub col: u32,
    pub end_col: u32,
}

impl Span {
    pub fn new(line: u32, col: u32, end_col: u32) -> Span {
        Span {
            line,
            col,
            end_col: end_col.max(col + 1),
        }
    }

    pub fn to(self, other: Span) -> Span {
        if other.line != self.line {
            return self;
        }
        Span {
            end_col: other.end_col.max(self.end_col),
            ..self
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Diag {
    pub span: Span,
    pub msg: String,
    pub located: bool,
}

impl Diag {
    pub fn new(span: Span, msg: impl Into<String>) -> Diag {
        Diag {
            span,
            msg: msg.into(),
            located: false,
        }
    }
}

pub type Res<T> = Result<T, Diag>;

pub fn fail<T>(span: Span, msg: impl Into<String>) -> Res<T> {
    Err(Diag::new(span, msg))
}

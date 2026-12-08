use crate::error::Span;

#[derive(Clone, Debug, PartialEq)]
pub struct Ident {
    pub text: String,
    pub extended: bool,
    pub span: Span,
}

impl Ident {
    pub fn key(&self) -> String {
        if self.extended {
            format!("\\{}", self.text)
        } else {
            self.text.to_ascii_lowercase()
        }
    }

    pub fn is(&self, word: &str) -> bool {
        !self.extended && self.text.eq_ignore_ascii_case(word)
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Range {
    pub left: Expr,
    pub right: Expr,
    pub downto: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct TypeRef {
    pub name: Ident,
    pub range: Option<Range>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Dir {
    In,
    Out,
    Inout,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Port {
    pub name: Ident,
    pub dir: Dir,
    pub ty: TypeRef,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Generic {
    pub name: Ident,
    pub default: Option<Expr>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Entity {
    pub name: Ident,
    pub generics: Vec<Generic>,
    pub ports: Vec<Port>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Architecture {
    pub entity: Ident,
    pub decls: Vec<DeclAt>,
    pub stmts: Vec<Stmt>,
    pub end_line: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Unit {
    Entity(Entity),
    Architecture(Architecture),
}

#[derive(Clone, Debug, PartialEq)]
pub enum TypeDef {
    Array { range: Range, element: TypeRef },
    Alias(TypeRef),
}

#[derive(Clone, Debug, PartialEq)]
pub enum Decl {
    Signal {
        names: Vec<Ident>,
        ty: TypeRef,
        init: Option<Expr>,
    },
    Constant {
        name: Ident,
        ty: TypeRef,
        value: Expr,
    },
    Type {
        name: Ident,
        def: TypeDef,
    },
}

#[derive(Clone, Debug, PartialEq)]
pub enum Choice {
    Others,
    Value(Expr),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Element {
    pub choice: Option<Choice>,
    pub value: Expr,
}

#[derive(Clone, Debug, PartialEq)]
pub enum ExprKind {
    Name(Ident),
    Int(i128),
    Char(char),
    Bits(String),
    Call(Box<Expr>, Vec<Expr>),
    Slice(Box<Expr>, Box<Range>),
    Attr(Box<Expr>, Ident),
    Unary(String, Box<Expr>),
    Binary(String, Box<Expr>, Box<Expr>),
    Aggregate(Vec<Element>),
    Paren(Box<Expr>),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Expr {
    pub kind: ExprKind,
    pub span: Span,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Alternative {
    pub value: Expr,
    pub cond: Option<Expr>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Assoc {
    pub formal: Option<Ident>,
    pub actual: Option<Expr>,
    pub span: Span,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Instance {
    pub label: Ident,
    pub unit: Ident,
    pub generics: Vec<Assoc>,
    pub ports: Vec<Assoc>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Body {
    pub decls: Vec<DeclAt>,
    pub stmts: Vec<Stmt>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct CaseArm {
    pub choices: Vec<Choice>,
    pub body: Vec<Seq>,
    pub line: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub enum SeqKind {
    Assign {
        target: Expr,
        alternatives: Vec<Alternative>,
    },
    If {
        branches: Vec<(Expr, Vec<Seq>)>,
        otherwise: Vec<Seq>,
    },
    Case {
        selector: Expr,
        arms: Vec<CaseArm>,
    },
    Null,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Seq {
    pub kind: SeqKind,
    pub line: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct SelectArm {
    pub value: Expr,
    pub choices: Vec<Choice>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum StmtKind {
    Assign {
        target: Expr,
        alternatives: Vec<Alternative>,
    },
    Select {
        selector: Expr,
        target: Expr,
        arms: Vec<SelectArm>,
    },
    Instance(Instance),
    Process {
        body: Vec<Seq>,
    },
    For {
        var: Ident,
        range: Range,
        body: Body,
    },
    If {
        branches: Vec<(Expr, Body)>,
        otherwise: Option<Body>,
    },
}

#[derive(Clone, Debug, PartialEq)]
pub struct Stmt {
    pub kind: StmtKind,
    pub span: Span,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DeclAt {
    pub decl: Decl,
    pub line: u32,
}

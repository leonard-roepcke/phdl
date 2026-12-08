use super::ast::{Architecture, Decl, DeclAt, Dir, Entity, Generic, Ident, Port, Range, TypeDef, TypeRef, Unit};
use super::lexer::{Tok, Token};
use super::names::is_keyword;
use crate::error::{Res, Span, fail};

pub struct Parser {
    tokens: Vec<Token>,
    pos: usize,
}

fn describe(tok: &Tok) -> String {
    match tok {
        Tok::Ident(text) => format!("'{text}'"),
        Tok::Extended(text) => format!("'\\{text}\\'"),
        Tok::Int(value) => format!("'{value}'"),
        Tok::Char(value) => format!("'{value}'"),
        Tok::Bits(text) => format!("\"{text}\""),
        Tok::Sym(symbol) => format!("'{symbol}'"),
        Tok::Eof => "end of file".to_string(),
    }
}

pub fn parse_design(tokens: Vec<Token>) -> Res<Vec<Unit>> {
    let mut parser = Parser { tokens, pos: 0 };
    let mut units = Vec::new();
    while parser.peek().tok != Tok::Eof {
        if parser.is_kw("library") || parser.is_kw("use") || parser.is_kw("context") {
            parser.skip_past_semicolon();
        } else if parser.eat_kw("entity") {
            units.push(Unit::Entity(parser.entity()?));
        } else if parser.eat_kw("architecture") {
            units.push(Unit::Architecture(parser.architecture()?));
        } else if parser.is_kw("package") || parser.is_kw("configuration") {
            return parser.error_here("packages and configurations are not supported");
        } else {
            return parser.expected("'entity' or 'architecture'");
        }
    }
    Ok(units)
}

impl Parser {
    pub fn peek(&self) -> &Token {
        self.peek_at(0)
    }

    pub fn peek_at(&self, offset: usize) -> &Token {
        let index = (self.pos + offset).min(self.tokens.len() - 1);
        &self.tokens[index]
    }

    pub fn span(&self) -> Span {
        self.peek().span
    }

    pub fn advance(&mut self) -> Token {
        let token = self.peek().clone();
        if self.pos < self.tokens.len() - 1 {
            self.pos += 1;
        }
        token
    }

    pub fn is_kw_at(&self, offset: usize, word: &str) -> bool {
        matches!(&self.peek_at(offset).tok, Tok::Ident(text) if text.eq_ignore_ascii_case(word))
    }

    pub fn is_kw(&self, word: &str) -> bool {
        self.is_kw_at(0, word)
    }

    pub fn eat_kw(&mut self, word: &str) -> bool {
        let found = self.is_kw(word);
        if found {
            self.advance();
        }
        found
    }

    pub fn expect_kw(&mut self, word: &str) -> Res<Span> {
        if self.is_kw(word) {
            return Ok(self.advance().span);
        }
        self.expected(&format!("'{word}'"))
    }

    pub fn is_sym_at(&self, offset: usize, symbol: &str) -> bool {
        matches!(&self.peek_at(offset).tok, Tok::Sym(found) if *found == symbol)
    }

    pub fn is_sym(&self, symbol: &str) -> bool {
        self.is_sym_at(0, symbol)
    }

    pub fn eat_sym(&mut self, symbol: &str) -> bool {
        let found = self.is_sym(symbol);
        if found {
            self.advance();
        }
        found
    }

    pub fn expect_sym(&mut self, symbol: &str) -> Res<Span> {
        if self.is_sym(symbol) {
            return Ok(self.advance().span);
        }
        self.expected(&format!("'{symbol}'"))
    }

    pub fn is_ident_at(&self, offset: usize) -> bool {
        match &self.peek_at(offset).tok {
            Tok::Ident(text) => !is_keyword(text),
            Tok::Extended(_) => true,
            _ => false,
        }
    }

    pub fn ident(&mut self) -> Res<Ident> {
        if !self.is_ident_at(0) {
            return self.expected("a name");
        }
        let token = self.advance();
        let (text, extended) = match token.tok {
            Tok::Ident(text) => (text, false),
            Tok::Extended(text) => (text, true),
            _ => unreachable!(),
        };
        Ok(Ident {
            text,
            extended,
            span: token.span,
        })
    }

    pub fn expected<T>(&self, what: &str) -> Res<T> {
        let found = describe(&self.peek().tok);
        fail(self.span(), format!("expected {what}, found {found}"))
    }

    pub fn error_here<T>(&self, msg: &str) -> Res<T> {
        fail(self.span(), msg)
    }

    pub fn skip_past_semicolon(&mut self) {
        while self.peek().tok != Tok::Eof && !self.eat_sym(";") {
            self.advance();
        }
    }

    pub fn end_unit(&mut self, kind: &str) -> Res<()> {
        self.expect_kw("end")?;
        self.eat_kw(kind);
        if self.is_ident_at(0) {
            self.advance();
        }
        self.expect_sym(";")?;
        Ok(())
    }

    fn entity(&mut self) -> Res<Entity> {
        let name = self.ident()?;
        self.expect_kw("is")?;
        let mut generics = Vec::new();
        let mut ports = Vec::new();
        if self.eat_kw("generic") {
            generics = self.generics()?;
        }
        if self.eat_kw("port") {
            ports = self.ports()?;
        }
        if self.is_kw("begin") {
            return self.error_here("entity statements are not supported");
        }
        self.end_unit("entity")?;
        Ok(Entity { name, generics, ports })
    }

    fn generics(&mut self) -> Res<Vec<Generic>> {
        self.expect_sym("(")?;
        let mut generics = Vec::new();
        loop {
            self.eat_kw("constant");
            let names = self.ident_list()?;
            self.expect_sym(":")?;
            self.type_ref()?;
            let default = if self.eat_sym(":=") { Some(self.expr()?) } else { None };
            generics.extend(names.into_iter().map(|name| Generic {
                name,
                default: default.clone(),
            }));
            if !self.eat_sym(";") {
                break;
            }
        }
        self.expect_sym(")")?;
        self.expect_sym(";")?;
        Ok(generics)
    }

    fn ports(&mut self) -> Res<Vec<Port>> {
        self.expect_sym("(")?;
        let mut ports = Vec::new();
        loop {
            self.eat_kw("signal");
            let names = self.ident_list()?;
            self.expect_sym(":")?;
            let dir = self.direction()?;
            let ty = self.type_ref()?;
            if self.eat_sym(":=") {
                self.expr()?;
            }
            ports.extend(names.into_iter().map(|name| Port {
                name,
                dir,
                ty: ty.clone(),
            }));
            if !self.eat_sym(";") {
                break;
            }
        }
        self.expect_sym(")")?;
        self.expect_sym(";")?;
        Ok(ports)
    }

    fn direction(&mut self) -> Res<Dir> {
        if self.eat_kw("in") {
            Ok(Dir::In)
        } else if self.eat_kw("out") || self.eat_kw("buffer") {
            Ok(Dir::Out)
        } else if self.eat_kw("inout") {
            Ok(Dir::Inout)
        } else {
            Ok(Dir::In)
        }
    }

    pub fn ident_list(&mut self) -> Res<Vec<Ident>> {
        let mut names = vec![self.ident()?];
        while self.eat_sym(",") {
            names.push(self.ident()?);
        }
        Ok(names)
    }

    pub fn range(&mut self) -> Res<Range> {
        let left = self.expr()?;
        let downto = if self.eat_kw("downto") {
            true
        } else {
            self.expect_kw("to")?;
            false
        };
        let right = self.expr()?;
        Ok(Range { left, right, downto })
    }

    pub fn type_ref(&mut self) -> Res<TypeRef> {
        let mut name = self.ident()?;
        while self.eat_sym(".") {
            name = self.ident()?;
        }
        let range = if self.eat_sym("(") {
            let range = self.range()?;
            self.expect_sym(")")?;
            Some(range)
        } else {
            if self.eat_kw("range") {
                self.range()?;
            }
            None
        };
        Ok(TypeRef { name, range })
    }

    fn architecture(&mut self) -> Res<Architecture> {
        self.ident()?;
        self.expect_kw("of")?;
        let entity = self.ident()?;
        self.expect_kw("is")?;
        let decls = self.decls()?;
        self.expect_kw("begin")?;
        let stmts = self.stmts()?;
        let end_line = self.span().line;
        self.end_unit("architecture")?;
        Ok(Architecture {
            entity,
            decls,
            stmts,
            end_line,
        })
    }

    pub fn is_decl_start(&self) -> bool {
        [
            "signal",
            "constant",
            "type",
            "subtype",
            "component",
            "attribute",
            "variable",
            "shared",
            "function",
        ]
        .iter()
        .any(|word| self.is_kw(word))
    }

    pub fn decls(&mut self) -> Res<Vec<DeclAt>> {
        let mut decls = Vec::new();
        while !self.is_kw("begin") {
            let line = self.span().line;
            if let Some(decl) = self.decl()? {
                decls.push(DeclAt { decl, line });
            }
        }
        Ok(decls)
    }

    fn decl(&mut self) -> Res<Option<Decl>> {
        if self.eat_kw("signal") {
            let names = self.ident_list()?;
            self.expect_sym(":")?;
            let ty = self.type_ref()?;
            let init = if self.eat_sym(":=") { Some(self.expr()?) } else { None };
            self.expect_sym(";")?;
            return Ok(Some(Decl::Signal { names, ty, init }));
        }
        if self.eat_kw("constant") {
            let name = self.ident()?;
            self.expect_sym(":")?;
            let ty = self.type_ref()?;
            self.expect_sym(":=")?;
            let value = self.expr()?;
            self.expect_sym(";")?;
            return Ok(Some(Decl::Constant { name, ty, value }));
        }
        if self.eat_kw("type") || self.eat_kw("subtype") {
            return self.type_decl().map(Some);
        }
        if self.eat_kw("component") {
            self.skip_component()?;
            return Ok(None);
        }
        if self.eat_kw("attribute") {
            self.skip_past_semicolon();
            return Ok(None);
        }
        if self.is_kw("variable") || self.is_kw("shared") {
            return self.error_here("variables are not supported; use signals");
        }
        if self.is_kw("function") || self.is_kw("procedure") {
            return self.error_here("functions and procedures are not supported");
        }
        self.expected("a declaration or 'begin'")
    }

    fn type_decl(&mut self) -> Res<Decl> {
        let name = self.ident()?;
        self.expect_kw("is")?;
        if self.is_sym("(") {
            return self.error_here("enumeration types are not supported");
        }
        let def = if self.eat_kw("array") {
            self.expect_sym("(")?;
            let range = self.range()?;
            self.expect_sym(")")?;
            self.expect_kw("of")?;
            TypeDef::Array {
                range,
                element: self.type_ref()?,
            }
        } else {
            TypeDef::Alias(self.type_ref()?)
        };
        self.expect_sym(";")?;
        Ok(Decl::Type { name, def })
    }

    fn skip_component(&mut self) -> Res<()> {
        while !(self.is_kw("end") && self.is_kw_at(1, "component")) {
            if self.peek().tok == Tok::Eof {
                return self.expected("'end component'");
            }
            self.advance();
        }
        self.end_unit("component")
    }
}

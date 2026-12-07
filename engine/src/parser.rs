use crate::ast::*;
use crate::error::{Res, Span, fail};
use crate::lexer::{Tok, Token, describe, tokenize};

const MAX_NESTING: u32 = 100;
const CMP_LEVEL: usize = 2;

type Level = &'static [(&'static str, BinOp)];

const LEVELS: &[Level] = &[
    &[("or", BinOp::Or)],
    &[("and", BinOp::And)],
    &[
        ("==", BinOp::Eq),
        ("!=", BinOp::Ne),
        ("<", BinOp::Lt),
        ("<=", BinOp::Le),
        (">", BinOp::Gt),
        (">=", BinOp::Ge),
    ],
    &[("|", BinOp::BitOr)],
    &[("^", BinOp::BitXor)],
    &[("&", BinOp::BitAnd)],
    &[("<<", BinOp::Shl), (">>", BinOp::Shr)],
    &[("+", BinOp::Add), ("-", BinOp::Sub)],
    &[("*", BinOp::Mul), ("//", BinOp::FloorDiv), ("%", BinOp::Mod)],
];

pub fn parse(src: &str) -> Res<Program> {
    let tokens = tokenize(src)?;
    let mut parser = Parser {
        tokens,
        pos: 0,
        depth: 0,
    };
    parser.program()
}

struct Parser {
    tokens: Vec<Token>,
    pos: usize,
    depth: u32,
}

fn is_target(expr: &Expr) -> bool {
    match &expr.kind {
        ExprKind::Name(_) => true,
        ExprKind::Index { base, .. } => matches!(base.kind, ExprKind::Name(_)),
        ExprKind::Tuple(items) => items.iter().all(is_target),
        _ => false,
    }
}

impl Parser {
    fn peek(&self) -> &Tok {
        &self.tokens[self.pos].tok
    }

    fn peek_at(&self, offset: usize) -> &Tok {
        let index = (self.pos + offset).min(self.tokens.len() - 1);
        &self.tokens[index].tok
    }

    fn span(&self) -> Span {
        self.tokens[self.pos].span
    }

    fn prev_span(&self) -> Span {
        self.tokens[self.pos.saturating_sub(1)].span
    }

    fn advance(&mut self) -> Token {
        let token = self.tokens[self.pos].clone();
        if self.pos + 1 < self.tokens.len() {
            self.pos += 1;
        }
        token
    }

    fn is_op(&self, op: &str) -> bool {
        matches!(self.peek(), Tok::Op(found) if *found == op)
    }

    fn is_kw(&self, keyword: &str) -> bool {
        matches!(self.peek(), Tok::Keyword(found) if *found == keyword)
    }

    fn eat_op(&mut self, op: &str) -> bool {
        let found = self.is_op(op);
        if found {
            self.advance();
        }
        found
    }

    fn eat_kw(&mut self, keyword: &str) -> bool {
        let found = self.is_kw(keyword);
        if found {
            self.advance();
        }
        found
    }

    fn found(&self) -> String {
        describe(self.peek())
    }

    fn expect_op(&mut self, op: &str, context: &str) -> Res<Span> {
        if self.is_op(op) {
            return Ok(self.advance().span);
        }
        fail(
            self.span(),
            format!("expected '{op}' {context}, found {}", self.found()),
        )
    }

    fn expect_name(&mut self, what: &str) -> Res<(String, Span)> {
        if let Tok::Name(name) = self.peek() {
            let name = name.clone();
            return Ok((name, self.advance().span));
        }
        fail(self.span(), format!("expected {what}, found {}", self.found()))
    }

    fn enter(&mut self) -> Res<()> {
        self.depth += 1;
        if self.depth > MAX_NESTING {
            return fail(self.span(), "code is nested too deeply");
        }
        Ok(())
    }

    fn leave(&mut self) {
        self.depth -= 1;
    }

    fn program(&mut self) -> Res<Program> {
        let mut program = Program::default();
        loop {
            match self.peek() {
                Tok::Eof => return Ok(program),
                Tok::Newline => {
                    self.advance();
                }
                Tok::Keyword("chip") => program.chips.push(self.chip_def()?),
                Tok::Name(_) if *self.peek_at(1) == Tok::Op("=") => program.consts.push(self.const_def()?),
                Tok::Indent => return fail(self.span(), "unexpected indentation"),
                _ => {
                    let msg = format!(
                        "expected a chip definition like 'chip Name(a, b) -> out:', found {}",
                        self.found()
                    );
                    return fail(self.span(), msg);
                }
            }
        }
    }

    fn const_def(&mut self) -> Res<ConstDef> {
        let (name, span) = self.expect_name("a constant name")?;
        self.advance();
        let value = self.expr()?;
        self.end_of_statement()?;
        Ok(ConstDef { name, value, span })
    }

    fn chip_def(&mut self) -> Res<ChipDef> {
        self.advance();
        let (name, span) = self.expect_name("a chip name after 'chip'")?;
        let params = if self.eat_op("[") { self.params()? } else { Vec::new() };
        self.expect_op("(", "to start the input port list")?;
        let inputs = self.ports(")")?;
        self.expect_op("->", "followed by the output ports")?;
        let outputs = self.outputs()?;
        self.expect_op(":", "at the end of the chip header")?;
        let body = self.block()?;
        Ok(ChipDef {
            name,
            span,
            params,
            inputs,
            outputs,
            body,
        })
    }

    fn params(&mut self) -> Res<Vec<Param>> {
        let mut params = Vec::new();
        while !self.eat_op("]") {
            let (name, span) = self.expect_name("a parameter name")?;
            let default = if self.eat_op("=") { Some(self.expr()?) } else { None };
            params.push(Param { name, default, span });
            if !self.eat_op(",") {
                self.expect_op("]", "to close the parameter list")?;
                break;
            }
        }
        Ok(params)
    }

    fn ports(&mut self, close: &str) -> Res<Vec<Port>> {
        let mut ports = Vec::new();
        while !self.eat_op(close) {
            ports.push(self.port()?);
            if !self.eat_op(",") {
                self.expect_op(close, "after the port list")?;
                break;
            }
        }
        Ok(ports)
    }

    fn port(&mut self) -> Res<Port> {
        let (name, span) = self.expect_name("a port name")?;
        if !self.eat_op("[") {
            return Ok(Port {
                name,
                width: None,
                span,
            });
        }
        let width = self.expr()?;
        self.expect_op("]", "after the port width")?;
        Ok(Port {
            name,
            width: Some(width),
            span,
        })
    }

    fn outputs(&mut self) -> Res<Vec<Port>> {
        if !self.is_op("(") {
            return Ok(vec![self.port()?]);
        }
        let open = self.advance().span;
        let ports = self.ports(")")?;
        if ports.is_empty() {
            return fail(open, "a chip needs at least one output");
        }
        Ok(ports)
    }

    fn block(&mut self) -> Res<Vec<Stmt>> {
        if !matches!(self.peek(), Tok::Newline) {
            return Ok(vec![self.simple_stmt()?]);
        }
        self.advance();
        if !matches!(self.peek(), Tok::Indent) {
            return fail(
                self.span(),
                format!("expected an indented block, found {}", self.found()),
            );
        }
        self.advance();
        self.enter()?;
        let mut stmts = Vec::new();
        while !matches!(self.peek(), Tok::Dedent | Tok::Eof) {
            stmts.push(self.stmt()?);
        }
        self.advance();
        self.leave();
        Ok(stmts)
    }

    fn stmt(&mut self) -> Res<Stmt> {
        match self.peek() {
            Tok::Keyword("for") => self.for_stmt(),
            Tok::Keyword("if") => self.if_stmt(),
            Tok::Keyword("chip") => fail(
                self.span(),
                "chips cannot be nested; define every chip at the top level",
            ),
            Tok::Keyword("elif" | "else") => fail(self.span(), format!("{} without a matching 'if'", self.found())),
            Tok::Indent => fail(self.span(), "unexpected indentation"),
            _ => self.simple_stmt(),
        }
    }

    fn for_stmt(&mut self) -> Res<Stmt> {
        let span = self.advance().span;
        let (var, _) = self.expect_name("a loop variable after 'for'")?;
        if !self.eat_kw("in") {
            return fail(
                self.span(),
                format!("expected 'in' in for loop, found {}", self.found()),
            );
        }
        let iter = self.expr()?;
        self.expect_op(":", "at the end of the for header")?;
        let body = self.block()?;
        Ok(Stmt {
            kind: StmtKind::For { var, iter, body },
            span,
        })
    }

    fn if_stmt(&mut self) -> Res<Stmt> {
        let span = self.advance().span;
        let mut branches = vec![self.branch()?];
        while self.eat_kw("elif") {
            branches.push(self.branch()?);
        }
        let mut otherwise = Vec::new();
        if self.eat_kw("else") {
            self.expect_op(":", "after 'else'")?;
            otherwise = self.block()?;
        }
        Ok(Stmt {
            kind: StmtKind::If { branches, otherwise },
            span,
        })
    }

    fn branch(&mut self) -> Res<(Expr, Vec<Stmt>)> {
        let cond = self.expr()?;
        self.expect_op(":", "after the condition")?;
        Ok((cond, self.block()?))
    }

    fn simple_stmt(&mut self) -> Res<Stmt> {
        let span = self.span();
        let kind = self.simple_kind()?;
        self.end_of_statement()?;
        Ok(Stmt { kind, span })
    }

    fn end_of_statement(&mut self) -> Res<()> {
        match self.peek() {
            Tok::Newline => {
                self.advance();
                Ok(())
            }
            Tok::Eof | Tok::Dedent => Ok(()),
            _ => fail(self.span(), format!("expected end of line, found {}", self.found())),
        }
    }

    fn simple_kind(&mut self) -> Res<StmtKind> {
        match self.peek() {
            Tok::Keyword("pass") => {
                self.advance();
                Ok(StmtKind::Pass)
            }
            Tok::Keyword("return") => {
                self.advance();
                Ok(StmtKind::Return(self.expr_list()?))
            }
            Tok::Keyword("assert") => self.assert_stmt(),
            Tok::Name(_) if *self.peek_at(1) == Tok::Op(":") => self.declaration(),
            _ => self.assignment_or_expr(),
        }
    }

    fn assert_stmt(&mut self) -> Res<StmtKind> {
        self.advance();
        let cond = self.expr()?;
        let msg = if self.eat_op(",") { Some(self.expr()?) } else { None };
        Ok(StmtKind::Assert { cond, msg })
    }

    fn declaration(&mut self) -> Res<StmtKind> {
        let (name, _) = self.expect_name("a wire name")?;
        self.advance();
        let (kind, kind_span) = self.expect_name("'Wire' after ':'")?;
        if kind != "Wire" {
            return fail(
                kind_span,
                format!("unknown annotation '{kind}'; only 'Wire' and 'Wire[W]' are supported"),
            );
        }
        let width = if self.eat_op("[") {
            let width = self.expr()?;
            self.expect_op("]", "after the wire width")?;
            Some(width)
        } else {
            None
        };
        let value = if self.eat_op("=") {
            Some(self.expr_list()?)
        } else {
            None
        };
        Ok(StmtKind::Declare { name, width, value })
    }

    fn assignment_or_expr(&mut self) -> Res<StmtKind> {
        let first = self.expr_list()?;
        if !self.is_op("=") {
            return Ok(StmtKind::Expr(first));
        }
        let equals = self.advance().span;
        if !is_target(&first) {
            return fail(
                first.span.to(equals),
                "cannot assign to this expression; targets must be names, wire bits like x[i] or slices like x[0:4]",
            );
        }
        let value = self.expr_list()?;
        if self.is_op("=") {
            return fail(self.span(), "chained assignment (a = b = c) is not supported");
        }
        Ok(StmtKind::Assign { target: first, value })
    }

    fn at_list_end(&self) -> bool {
        matches!(self.peek(), Tok::Newline | Tok::Eof | Tok::Dedent)
            || [")", "]", "=", ":"].iter().any(|op| self.is_op(op))
    }

    fn expr_list(&mut self) -> Res<Expr> {
        let first = self.expr()?;
        if !self.is_op(",") {
            return Ok(first);
        }
        let mut span = first.span;
        let mut items = vec![first];
        while self.eat_op(",") {
            if self.at_list_end() {
                break;
            }
            let item = self.expr()?;
            span = span.to(item.span);
            items.push(item);
        }
        Ok(Expr {
            kind: ExprKind::Tuple(items),
            span,
        })
    }

    fn expr(&mut self) -> Res<Expr> {
        self.enter()?;
        let result = self.ternary();
        self.leave();
        result
    }

    fn ternary(&mut self) -> Res<Expr> {
        let then = self.binary(0)?;
        if !self.eat_kw("if") {
            return Ok(then);
        }
        let cond = self.binary(0)?;
        if !self.eat_kw("else") {
            return fail(
                self.span(),
                format!("expected 'else' in 'a if sel else b', found {}", self.found()),
            );
        }
        let otherwise = self.expr()?;
        let span = then.span.to(otherwise.span);
        let kind = ExprKind::Ternary {
            then: Box::new(then),
            cond: Box::new(cond),
            otherwise: Box::new(otherwise),
        };
        Ok(Expr { kind, span })
    }

    fn match_level(&self, level: usize) -> Option<BinOp> {
        LEVELS[level]
            .iter()
            .find(|(text, _)| match self.peek() {
                Tok::Op(op) => op == text,
                Tok::Keyword(word) => word == text,
                _ => false,
            })
            .map(|(_, op)| *op)
    }

    fn binary(&mut self, level: usize) -> Res<Expr> {
        if level == LEVELS.len() {
            return self.unary();
        }
        if level == CMP_LEVEL && self.is_kw("not") {
            return self.not_expr(level);
        }
        let mut lhs = self.binary(level + 1)?;
        while let Some(op) = self.match_level(level) {
            self.advance();
            let rhs = self.binary(level + 1)?;
            let span = lhs.span.to(rhs.span);
            lhs = Expr {
                kind: ExprKind::Binary(op, Box::new(lhs), Box::new(rhs)),
                span,
            };
            if level == CMP_LEVEL && self.match_level(level).is_some() {
                return fail(self.span(), "chained comparisons like a < b < c are not supported");
            }
        }
        Ok(lhs)
    }

    fn not_expr(&mut self, level: usize) -> Res<Expr> {
        let span = self.advance().span;
        self.enter()?;
        let inner = self.binary(level)?;
        self.leave();
        Ok(Expr {
            span: span.to(inner.span),
            kind: ExprKind::Unary(UnOp::Not, Box::new(inner)),
        })
    }

    fn unary(&mut self) -> Res<Expr> {
        let op = match self.peek() {
            Tok::Op("-") => UnOp::Neg,
            Tok::Op("+") => UnOp::Pos,
            Tok::Op("~") => UnOp::Invert,
            _ => return self.power(),
        };
        let span = self.advance().span;
        self.enter()?;
        let inner = self.unary()?;
        self.leave();
        Ok(Expr {
            span: span.to(inner.span),
            kind: ExprKind::Unary(op, Box::new(inner)),
        })
    }

    fn power(&mut self) -> Res<Expr> {
        let base = self.postfix()?;
        if !self.eat_op("**") {
            return Ok(base);
        }
        self.enter()?;
        let exponent = self.unary()?;
        self.leave();
        let span = base.span.to(exponent.span);
        Ok(Expr {
            kind: ExprKind::Binary(BinOp::Pow, Box::new(base), Box::new(exponent)),
            span,
        })
    }

    fn postfix(&mut self) -> Res<Expr> {
        let mut expr = self.atom()?;
        loop {
            if self.is_op("(") {
                expr = self.call(expr)?;
            } else if self.is_op("[") {
                expr = self.subscript(expr)?;
            } else if self.eat_op(".") {
                let (name, span) = self.expect_name("an attribute name after '.'")?;
                let span = expr.span.to(span);
                expr = Expr {
                    kind: ExprKind::Attr {
                        base: Box::new(expr),
                        name,
                    },
                    span,
                };
            } else {
                return Ok(expr);
            }
        }
    }

    fn call(&mut self, callee: Expr) -> Res<Expr> {
        self.advance();
        let mut args = Vec::new();
        while !self.eat_op(")") {
            args.push(self.arg()?);
            if !self.eat_op(",") {
                self.expect_op(")", "to close the argument list")?;
                break;
            }
        }
        let span = callee.span.to(self.prev_span());
        Ok(Expr {
            kind: ExprKind::Call {
                callee: Box::new(callee),
                args,
            },
            span,
        })
    }

    fn keyword_name(&self) -> Option<String> {
        match (self.peek(), self.peek_at(1)) {
            (Tok::Name(name), Tok::Op("=")) => Some(name.clone()),
            _ => None,
        }
    }

    fn arg(&mut self) -> Res<Arg> {
        let name = self.keyword_name();
        if name.is_some() {
            self.advance();
            self.advance();
        }
        Ok(Arg {
            name,
            value: self.expr()?,
        })
    }

    fn subscript(&mut self, base: Expr) -> Res<Expr> {
        let open = self.advance().span;
        let mut items = Vec::new();
        while !self.eat_op("]") {
            items.push(self.subscript_item()?);
            if !self.eat_op(",") {
                self.expect_op("]", "to close the subscript")?;
                break;
            }
        }
        if items.is_empty() {
            return fail(open, "empty subscript []");
        }
        let span = base.span.to(self.prev_span());
        Ok(Expr {
            kind: ExprKind::Index {
                base: Box::new(base),
                items,
            },
            span,
        })
    }

    fn subscript_item(&mut self) -> Res<Subscript> {
        if let Some(name) = self.keyword_name() {
            self.advance();
            self.advance();
            return Ok(Subscript::Keyword(name, self.expr()?));
        }
        if self.eat_op(":") {
            return Ok(Subscript::Slice(None, self.slice_end()?));
        }
        let lo = self.expr()?;
        if !self.eat_op(":") {
            return Ok(Subscript::Single(lo));
        }
        Ok(Subscript::Slice(Some(lo), self.slice_end()?))
    }

    fn slice_end(&mut self) -> Res<Option<Expr>> {
        if self.is_op("]") || self.is_op(",") {
            return Ok(None);
        }
        Ok(Some(self.expr()?))
    }

    fn atom(&mut self) -> Res<Expr> {
        let token = self.advance();
        let kind = match token.tok {
            Tok::Int(value) => ExprKind::Int(value),
            Tok::Str(text) => ExprKind::Str(text),
            Tok::Name(name) => ExprKind::Name(name),
            Tok::Op("(") => return self.paren(token.span),
            Tok::Op("[") => return self.list(token.span),
            other => {
                return fail(
                    token.span,
                    format!("expected an expression, found {}", describe(&other)),
                );
            }
        };
        Ok(Expr { kind, span: token.span })
    }

    fn paren(&mut self, open: Span) -> Res<Expr> {
        if self.eat_op(")") {
            return Ok(Expr {
                kind: ExprKind::Tuple(Vec::new()),
                span: open.to(self.prev_span()),
            });
        }
        self.enter()?;
        let inner = self.expr_list()?;
        self.leave();
        self.expect_op(")", "to close '('")?;
        Ok(inner)
    }

    fn list(&mut self, open: Span) -> Res<Expr> {
        let mut items = Vec::new();
        while !self.eat_op("]") {
            items.push(self.expr()?);
            if !self.eat_op(",") {
                self.expect_op("]", "to close the list")?;
                break;
            }
        }
        Ok(Expr {
            kind: ExprKind::List(items),
            span: open.to(self.prev_span()),
        })
    }
}

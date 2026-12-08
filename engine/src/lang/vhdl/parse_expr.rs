use super::ast::{Choice, Element, Expr, ExprKind, Range};
use super::lexer::Tok;
use super::parser::Parser;
use crate::error::Res;

const LOGICAL: &[&str] = &["and", "or", "xor", "nand", "nor", "xnor"];
const RELATIONAL: &[&str] = &["=", "/=", "<", "<=", ">", ">="];
const SHIFTS: &[&str] = &["sll", "srl", "sla", "sra", "rol", "ror"];

fn binary(op: &str, left: Expr, right: Expr) -> Expr {
    let span = left.span.to(right.span);
    Expr {
        kind: ExprKind::Binary(op.to_string(), Box::new(left), Box::new(right)),
        span,
    }
}

impl Parser {
    fn keyword_in(&self, words: &[&str]) -> Option<String> {
        words.iter().find(|word| self.is_kw(word)).map(|word| word.to_string())
    }

    fn symbol_in(&self, symbols: &[&str]) -> Option<String> {
        symbols
            .iter()
            .find(|symbol| self.is_sym(symbol))
            .map(|symbol| symbol.to_string())
    }

    pub fn expr(&mut self) -> Res<Expr> {
        let mut left = self.relation()?;
        while let Some(op) = self.keyword_in(LOGICAL) {
            self.advance();
            let right = self.relation()?;
            left = binary(&op, left, right);
        }
        Ok(left)
    }

    fn relation(&mut self) -> Res<Expr> {
        let left = self.shift_expr()?;
        let Some(op) = self.symbol_in(RELATIONAL) else {
            return Ok(left);
        };
        self.advance();
        let right = self.shift_expr()?;
        Ok(binary(&op, left, right))
    }

    fn shift_expr(&mut self) -> Res<Expr> {
        let left = self.simple()?;
        let Some(op) = self.keyword_in(SHIFTS) else {
            return Ok(left);
        };
        self.advance();
        let right = self.simple()?;
        Ok(binary(&op, left, right))
    }

    fn simple(&mut self) -> Res<Expr> {
        let mut left = match self.symbol_in(&["+", "-"]) {
            Some(sign) => {
                let span = self.advance().span;
                let operand = self.term()?;
                let full = span.to(operand.span);
                Expr {
                    kind: ExprKind::Unary(sign, Box::new(operand)),
                    span: full,
                }
            }
            None => self.term()?,
        };
        while let Some(op) = self.symbol_in(&["+", "-", "&"]) {
            self.advance();
            let right = self.term()?;
            left = binary(&op, left, right);
        }
        Ok(left)
    }

    fn term(&mut self) -> Res<Expr> {
        let mut left = self.factor()?;
        loop {
            let op = self.symbol_in(&["*", "/"]).or_else(|| self.keyword_in(&["mod", "rem"]));
            let Some(op) = op else {
                return Ok(left);
            };
            self.advance();
            let right = self.factor()?;
            left = binary(&op, left, right);
        }
    }

    fn factor(&mut self) -> Res<Expr> {
        let unary = self
            .keyword_in(&["not", "abs", "and", "or", "xor", "nand", "nor", "xnor"])
            .or_else(|| self.symbol_in(&["??"]));
        if let Some(op) = unary {
            let span = self.advance().span;
            let operand = self.primary()?;
            let full = span.to(operand.span);
            return Ok(Expr {
                kind: ExprKind::Unary(op, Box::new(operand)),
                span: full,
            });
        }
        let base = self.primary()?;
        if !self.eat_sym("**") {
            return Ok(base);
        }
        let exponent = self.primary()?;
        Ok(binary("**", base, exponent))
    }

    fn primary(&mut self) -> Res<Expr> {
        let span = self.span();
        let kind = match self.peek().tok.clone() {
            Tok::Int(value) => ExprKind::Int(value),
            Tok::Char(value) => ExprKind::Char(value),
            Tok::Bits(text) => ExprKind::Bits(text),
            Tok::Sym("(") => return self.aggregate(),
            Tok::Ident(_) | Tok::Extended(_) if self.is_ident_at(0) => return self.name(),
            _ => return self.expected("an expression"),
        };
        self.advance();
        Ok(Expr { kind, span })
    }

    pub fn name(&mut self) -> Res<Expr> {
        let ident = self.ident()?;
        let mut expr = Expr {
            span: ident.span,
            kind: ExprKind::Name(ident),
        };
        loop {
            if self.is_sym("(") {
                expr = self.call_or_slice(expr)?;
            } else if self.is_sym("'") && self.is_sym_at(1, "(") {
                self.advance();
                let arg = self.aggregate()?;
                let span = expr.span.to(arg.span);
                expr = Expr {
                    kind: ExprKind::Call(Box::new(expr), vec![arg]),
                    span,
                };
            } else if self.eat_sym("'") {
                let attr = self.attribute_name()?;
                let span = expr.span.to(attr.span);
                expr = Expr {
                    kind: ExprKind::Attr(Box::new(expr), attr),
                    span,
                };
            } else if self.is_sym(".") && self.is_ident_at(1) {
                self.advance();
                let ident = self.ident()?;
                expr = Expr {
                    span: ident.span,
                    kind: ExprKind::Name(ident),
                };
            } else {
                return Ok(expr);
            }
        }
    }

    fn attribute_name(&mut self) -> Res<super::ast::Ident> {
        if self.is_kw("range") {
            let token = self.advance();
            return Ok(super::ast::Ident {
                text: "range".to_string(),
                extended: false,
                span: token.span,
            });
        }
        self.ident()
    }

    fn call_or_slice(&mut self, base: Expr) -> Res<Expr> {
        self.expect_sym("(")?;
        let first = self.expr()?;
        if self.is_kw("downto") || self.is_kw("to") {
            let downto = self.is_kw("downto");
            self.advance();
            let right = self.expr()?;
            let end = self.expect_sym(")")?;
            let range = Range {
                left: first,
                right,
                downto,
            };
            return Ok(Expr {
                span: base.span.to(end),
                kind: ExprKind::Slice(Box::new(base), Box::new(range)),
            });
        }
        let mut args = vec![first];
        while self.eat_sym(",") {
            args.push(self.expr()?);
        }
        let end = self.expect_sym(")")?;
        Ok(Expr {
            span: base.span.to(end),
            kind: ExprKind::Call(Box::new(base), args),
        })
    }

    fn aggregate(&mut self) -> Res<Expr> {
        let start = self.expect_sym("(")?;
        let mut elements = Vec::new();
        loop {
            elements.push(self.element()?);
            if !self.eat_sym(",") {
                break;
            }
        }
        let end = self.expect_sym(")")?;
        let span = start.to(end);
        if let [Element { choice: None, value }] = elements.as_slice() {
            return Ok(Expr {
                kind: ExprKind::Paren(Box::new(value.clone())),
                span,
            });
        }
        Ok(Expr {
            kind: ExprKind::Aggregate(elements),
            span,
        })
    }

    fn element(&mut self) -> Res<Element> {
        if self.eat_kw("others") {
            self.expect_sym("=>")?;
            return Ok(Element {
                choice: Some(Choice::Others),
                value: self.expr()?,
            });
        }
        let first = self.expr()?;
        if !self.eat_sym("=>") {
            return Ok(Element {
                choice: None,
                value: first,
            });
        }
        Ok(Element {
            choice: Some(Choice::Value(first)),
            value: self.expr()?,
        })
    }

    pub fn choices(&mut self) -> Res<Vec<Choice>> {
        let mut choices = Vec::new();
        loop {
            if self.eat_kw("others") {
                choices.push(Choice::Others);
            } else {
                choices.push(Choice::Value(self.simple()?));
            }
            if !self.eat_sym("|") {
                return Ok(choices);
            }
        }
    }
}

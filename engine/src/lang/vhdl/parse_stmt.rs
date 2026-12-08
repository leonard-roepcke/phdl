use super::ast::{Alternative, Assoc, Body, CaseArm, Ident, Instance, SelectArm, Seq, SeqKind, Stmt, StmtKind};
use super::lexer::Tok;
use super::parser::Parser;
use crate::error::{Res, Span};

impl Parser {
    pub fn stmts(&mut self) -> Res<Vec<Stmt>> {
        let mut stmts = Vec::new();
        while !(self.is_kw("end") || self.is_kw("elsif") || self.is_kw("else") || self.peek().tok == Tok::Eof) {
            if let Some(stmt) = self.stmt()? {
                stmts.push(stmt);
            }
        }
        Ok(stmts)
    }

    fn label(&mut self) -> Res<Option<Ident>> {
        if self.is_ident_at(0) && self.is_sym_at(1, ":") {
            let label = self.ident()?;
            self.advance();
            return Ok(Some(label));
        }
        Ok(None)
    }

    fn stmt(&mut self) -> Res<Option<Stmt>> {
        let span = self.span();
        let label = self.label()?;
        let kind = if self.eat_kw("process") {
            self.process()?
        } else if self.eat_kw("postponed") {
            return self.error_here("postponed processes are not supported");
        } else if self.eat_kw("for") {
            self.for_generate()?
        } else if self.eat_kw("if") {
            self.if_generate()?
        } else if self.eat_kw("with") {
            self.selected()?
        } else if self.eat_kw("assert") {
            self.skip_past_semicolon();
            return Ok(None);
        } else if self.is_kw("block") {
            return self.error_here("blocks are not supported");
        } else if self.eat_kw("entity") || self.eat_kw("component") {
            StmtKind::Instance(self.instance(label.clone(), span, true)?)
        } else if label.is_some() && (self.is_kw_at(1, "port") || self.is_kw_at(1, "generic")) {
            StmtKind::Instance(self.instance(label.clone(), span, false)?)
        } else {
            self.assignment()?
        };
        Ok(Some(Stmt { kind, span }))
    }

    fn assignment(&mut self) -> Res<StmtKind> {
        let target = self.name()?;
        if self.is_sym(":=") {
            return self.error_here("variables are not supported; use signals");
        }
        self.expect_sym("<=")?;
        let alternatives = self.alternatives()?;
        Ok(StmtKind::Assign { target, alternatives })
    }

    fn skip_delay(&mut self) -> Res<()> {
        if self.eat_kw("after") {
            self.expr()?;
        }
        Ok(())
    }

    pub fn alternatives(&mut self) -> Res<Vec<Alternative>> {
        self.eat_kw("guarded");
        self.eat_kw("transport");
        let mut alternatives = Vec::new();
        loop {
            if self.is_kw("unaffected") {
                return self.error_here("'unaffected' is not supported");
            }
            let value = self.expr()?;
            self.skip_delay()?;
            let cond = if self.eat_kw("when") { Some(self.expr()?) } else { None };
            let more = cond.is_some() && self.eat_kw("else");
            alternatives.push(Alternative { value, cond });
            if !more {
                break;
            }
        }
        self.expect_sym(";")?;
        Ok(alternatives)
    }

    fn selected(&mut self) -> Res<StmtKind> {
        let selector = self.expr()?;
        self.expect_kw("select")?;
        self.eat_sym("?");
        let target = self.name()?;
        self.expect_sym("<=")?;
        let mut arms = Vec::new();
        loop {
            let value = self.expr()?;
            self.skip_delay()?;
            self.expect_kw("when")?;
            let choices = self.choices()?;
            arms.push(SelectArm { value, choices });
            if !self.eat_sym(",") {
                break;
            }
        }
        self.expect_sym(";")?;
        Ok(StmtKind::Select { selector, target, arms })
    }

    fn instance(&mut self, label: Option<Ident>, span: Span, keyword: bool) -> Res<Instance> {
        let Some(label) = label else {
            return Err(crate::error::Diag::new(
                span,
                "an instance needs a label, e.g. 'u1: entity work.Chip ...'",
            ));
        };
        let mut unit = self.ident()?;
        if keyword {
            while self.eat_sym(".") {
                unit = self.ident()?;
            }
            if self.eat_sym("(") {
                self.ident()?;
                self.expect_sym(")")?;
            }
        }
        let mut generics = Vec::new();
        let mut ports = Vec::new();
        if self.eat_kw("generic") {
            self.expect_kw("map")?;
            generics = self.assocs()?;
        }
        if self.eat_kw("port") {
            self.expect_kw("map")?;
            ports = self.assocs()?;
        }
        self.expect_sym(";")?;
        Ok(Instance {
            label,
            unit,
            generics,
            ports,
        })
    }

    fn assocs(&mut self) -> Res<Vec<Assoc>> {
        self.expect_sym("(")?;
        let mut assocs = Vec::new();
        loop {
            let span = self.span();
            if self.is_ident_at(0) && self.is_sym_at(1, "(") && !self.is_sym_at(1, "=>") {
                let mut probe = 2;
                let mut depth = 1;
                while depth > 0 && self.peek_at(probe).tok != Tok::Eof {
                    depth += i32::from(self.is_sym_at(probe, "(")) - i32::from(self.is_sym_at(probe, ")"));
                    probe += 1;
                }
                if self.is_sym_at(probe, "=>") {
                    return self.error_here("partial port associations like 'a(0) => x' are not supported");
                }
            }
            let formal = if self.is_ident_at(0) && self.is_sym_at(1, "=>") {
                let formal = self.ident()?;
                self.advance();
                Some(formal)
            } else {
                None
            };
            let actual = if self.eat_kw("open") { None } else { Some(self.expr()?) };
            assocs.push(Assoc { formal, actual, span });
            if !self.eat_sym(",") {
                break;
            }
        }
        self.expect_sym(")")?;
        Ok(assocs)
    }

    fn process(&mut self) -> Res<StmtKind> {
        if self.eat_sym("(") {
            while !self.eat_sym(")") {
                if self.peek().tok == Tok::Eof {
                    return self.expected("')'");
                }
                self.advance();
            }
        }
        self.eat_kw("is");
        if !self.is_kw("begin") {
            return self.error_here("declarations in processes are not supported");
        }
        self.advance();
        let body = self.seqs()?;
        self.expect_kw("end")?;
        self.expect_kw("process")?;
        if self.is_ident_at(0) {
            self.advance();
        }
        self.expect_sym(";")?;
        Ok(StmtKind::Process { body })
    }

    fn generate_body(&mut self) -> Res<Body> {
        let decls = if self.is_decl_start() {
            self.decls()?
        } else {
            Vec::new()
        };
        self.eat_kw("begin");
        let stmts = self.stmts()?;
        if self.is_kw("end") && !self.is_kw_at(1, "generate") {
            self.advance();
            if self.is_ident_at(0) {
                self.advance();
            }
            self.expect_sym(";")?;
        }
        Ok(Body { decls, stmts })
    }

    fn end_generate(&mut self) -> Res<()> {
        self.expect_kw("end")?;
        self.expect_kw("generate")?;
        if self.is_ident_at(0) {
            self.advance();
        }
        self.expect_sym(";")?;
        Ok(())
    }

    fn for_generate(&mut self) -> Res<StmtKind> {
        let var = self.ident()?;
        self.expect_kw("in")?;
        let range = self.range()?;
        self.expect_kw("generate")?;
        let body = self.generate_body()?;
        self.end_generate()?;
        Ok(StmtKind::For { var, range, body })
    }

    fn if_generate(&mut self) -> Res<StmtKind> {
        let mut branches = Vec::new();
        let mut otherwise = None;
        loop {
            let cond = self.expr()?;
            self.expect_kw("generate")?;
            branches.push((cond, self.generate_body()?));
            if self.eat_kw("elsif") {
                continue;
            }
            if self.eat_kw("else") {
                self.expect_kw("generate")?;
                otherwise = Some(self.generate_body()?);
            }
            break;
        }
        self.end_generate()?;
        Ok(StmtKind::If { branches, otherwise })
    }

    fn seqs(&mut self) -> Res<Vec<Seq>> {
        let mut seqs = Vec::new();
        while !["end", "elsif", "else", "when"].iter().any(|word| self.is_kw(word)) {
            if self.peek().tok == Tok::Eof {
                return self.expected("'end'");
            }
            if let Some(seq) = self.seq()? {
                seqs.push(seq);
            }
        }
        Ok(seqs)
    }

    fn seq(&mut self) -> Res<Option<Seq>> {
        let line = self.span().line;
        self.label()?;
        let kind = if self.eat_kw("if") {
            self.seq_if()?
        } else if self.eat_kw("case") {
            self.seq_case()?
        } else if self.eat_kw("null") {
            self.expect_sym(";")?;
            SeqKind::Null
        } else if self.eat_kw("assert") || self.eat_kw("report") {
            self.skip_past_semicolon();
            return Ok(None);
        } else if ["wait", "for", "while", "loop"].iter().any(|word| self.is_kw(word)) {
            return self.error_here("loops and wait statements are not supported in processes");
        } else {
            let target = self.name()?;
            if self.is_sym(":=") {
                return self.error_here("variables are not supported; use signals");
            }
            self.expect_sym("<=")?;
            let alternatives = self.alternatives()?;
            SeqKind::Assign { target, alternatives }
        };
        Ok(Some(Seq { kind, line }))
    }

    fn seq_if(&mut self) -> Res<SeqKind> {
        let mut branches = Vec::new();
        let mut otherwise = Vec::new();
        loop {
            let cond = self.expr()?;
            self.expect_kw("then")?;
            branches.push((cond, self.seqs()?));
            if self.eat_kw("elsif") {
                continue;
            }
            if self.eat_kw("else") {
                otherwise = self.seqs()?;
            }
            break;
        }
        self.expect_kw("end")?;
        self.expect_kw("if")?;
        if self.is_ident_at(0) {
            self.advance();
        }
        self.expect_sym(";")?;
        Ok(SeqKind::If { branches, otherwise })
    }

    fn seq_case(&mut self) -> Res<SeqKind> {
        let selector = self.expr()?;
        self.expect_kw("is")?;
        let mut arms = Vec::new();
        while self.is_kw("when") {
            let line = self.advance().span.line;
            let choices = self.choices()?;
            self.expect_sym("=>")?;
            let body = self.seqs()?;
            arms.push(CaseArm { choices, body, line });
        }
        self.expect_kw("end")?;
        self.expect_kw("case")?;
        if self.is_ident_at(0) {
            self.advance();
        }
        self.expect_sym(";")?;
        Ok(SeqKind::Case { selector, arms })
    }
}

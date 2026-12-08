use std::collections::HashMap;

use super::ast::{
    Architecture, Decl, DeclAt, Dir, Entity, Expr, Range, Stmt, StmtKind, TypeDef, TypeRef, Unit as AstUnit,
};
use super::clocks::implicit_clocks;
use super::lexer::lex;
use super::lower_expr::{address, lower, width};
use super::lower_stmt::{Line, line, lower_stmts};
use super::parser::parse_design;
use super::rom::rom_data;
use super::scope::{Design, Entry, Kind, Memory, Scope, Unit, phdl_name};
use crate::error::{Res, fail};
use crate::lang::{Translation, Writer};

pub fn to_phdl(src: &str) -> Res<Translation> {
    let lexed = lex(src)?;
    let ast = parse_design(lexed.tokens)?;
    let design = build_design(&ast)?;
    let chips = (0..design.units.len())
        .map(|index| {
            let lines = chip_lines(&design, index)?;
            Ok((lines, design.units[index].arch.end_line))
        })
        .collect::<Res<Vec<_>>>()?;
    Ok(emit(&chips, &lexed.comments))
}

fn build_design(ast: &[AstUnit]) -> Res<Design<'_>> {
    let mut archs: HashMap<String, &Architecture> = HashMap::new();
    for unit in ast {
        if let AstUnit::Architecture(arch) = unit {
            archs.insert(arch.entity.key(), arch);
        }
    }
    let entities: Vec<&Entity> = ast
        .iter()
        .filter_map(|unit| match unit {
            AstUnit::Entity(entity) => Some(entity),
            AstUnit::Architecture(_) => None,
        })
        .collect();
    if let Some(arch) = archs
        .values()
        .find(|arch| !entities.iter().any(|entity| entity.name.key() == arch.entity.key()))
    {
        return fail(
            arch.entity.span,
            format!("architecture of unknown entity '{}'", arch.entity.text),
        );
    }
    if entities.is_empty() {
        return fail(crate::error::Span::new(1, 1, 2), "no entity found");
    }
    let mut units = Vec::new();
    for entity in entities {
        let Some(arch) = archs.get(&entity.name.key()) else {
            return fail(
                entity.name.span,
                format!("entity '{}' has no architecture", entity.name.text),
            );
        };
        units.push(Unit {
            entity,
            arch,
            name: phdl_name(&entity.name),
        });
    }
    let by_key: HashMap<String, usize> = units
        .iter()
        .enumerate()
        .map(|(i, unit)| (unit.entity.name.key(), i))
        .collect();
    let clocks = implicit_clocks(&units, &by_key);
    Ok(Design { units, by_key, clocks })
}

enum Resolved {
    Bit,
    Vector(Range),
    Int,
    Array { depth: Range, element: Option<Range> },
}

fn resolve_type(scope: &Scope, ty: &TypeRef) -> Res<Resolved> {
    if let Some(def) = scope.types.get(&ty.name.key()) {
        return match def {
            TypeDef::Array { range, element } => match resolve_type(scope, element)? {
                Resolved::Bit => Ok(Resolved::Array {
                    depth: range.clone(),
                    element: None,
                }),
                Resolved::Vector(element) => Ok(Resolved::Array {
                    depth: range.clone(),
                    element: Some(element),
                }),
                _ => fail(
                    element.name.span,
                    "array elements must be std_logic or std_logic_vector",
                ),
            },
            TypeDef::Alias(_) if ty.range.is_some() => {
                Ok(Resolved::Vector(ty.range.clone().unwrap_or_else(|| unreachable!())))
            }
            TypeDef::Alias(inner) => resolve_type(scope, inner),
        };
    }
    let name = ty.name.text.to_ascii_lowercase();
    match (name.as_str(), &ty.range) {
        ("std_logic" | "std_ulogic" | "bit" | "boolean", _) => Ok(Resolved::Bit),
        ("std_logic_vector" | "std_ulogic_vector" | "bit_vector" | "unsigned" | "signed", Some(range)) => {
            Ok(Resolved::Vector(range.clone()))
        }
        ("std_logic_vector" | "std_ulogic_vector" | "bit_vector" | "unsigned" | "signed", None) => fail(
            ty.name.span,
            format!("'{}' needs a range like (7 downto 0)", ty.name.text),
        ),
        ("integer" | "natural" | "positive", _) => Ok(Resolved::Int),
        _ => fail(ty.name.span, format!("unknown type '{}'", ty.name.text)),
    }
}

fn base_scope(entity: &Entity) -> Res<Scope> {
    let mut scope = Scope::default();
    for generic in &entity.generics {
        let entry = Entry {
            phdl: phdl_name(&generic.name),
            kind: Kind::Int,
        };
        scope = scope.with(&generic.name, entry);
    }
    for port in &entity.ports {
        let range = match resolve_type(&scope, &port.ty)? {
            Resolved::Bit => None,
            Resolved::Vector(range) => Some(range),
            _ => return fail(port.ty.name.span, "ports must be std_logic or std_logic_vector"),
        };
        let kind = Kind::Signal {
            range,
            input: port.dir == Dir::In,
            init: None,
        };
        let entry = Entry {
            phdl: phdl_name(&port.name),
            kind,
        };
        scope = scope.with(&port.name, entry);
    }
    Ok(scope)
}

pub fn scope_with_decls(scope: &Scope, decls: &[DeclAt]) -> Res<Scope> {
    let mut scope = scope.clone();
    for decl in decls {
        scope = match &decl.decl {
            Decl::Type { name, def } => {
                let mut next = scope;
                next.types.insert(name.key(), def.clone());
                next
            }
            Decl::Signal { names, ty, init } => names.iter().try_fold(scope, |scope, name| {
                let kind = object_kind(&scope, ty, init.as_ref(), false)?;
                Ok(scope.with(
                    name,
                    Entry {
                        phdl: phdl_name(name),
                        kind,
                    },
                ))
            })?,
            Decl::Constant { name, ty, value } => {
                let kind = object_kind(&scope, ty, Some(value), true)?;
                scope.with(
                    name,
                    Entry {
                        phdl: phdl_name(name),
                        kind,
                    },
                )
            }
        };
    }
    Ok(scope)
}

fn object_kind(scope: &Scope, ty: &TypeRef, init: Option<&Expr>, constant: bool) -> Res<Kind> {
    let init_box = init.map(|expr| Box::new(expr.clone()));
    Ok(match resolve_type(scope, ty)? {
        Resolved::Bit => Kind::Signal {
            range: None,
            input: constant,
            init: init_box,
        },
        Resolved::Vector(range) => Kind::Signal {
            range: Some(range),
            input: constant,
            init: init_box,
        },
        Resolved::Int if constant => Kind::Int,
        Resolved::Int => {
            return fail(
                ty.name.span,
                "integer signals are not supported; use unsigned(N-1 downto 0)",
            );
        }
        Resolved::Array { depth, element } => {
            let rom = match init {
                Some(expr) => Some(rom_data(scope, expr, &depth)?),
                None => None,
            };
            Kind::Memory(Box::new(Memory {
                depth,
                element,
                rom,
                write_addr: None,
            }))
        }
    })
}

fn with_memory_writes(scope: Scope, stmts: &[Stmt]) -> Res<Scope> {
    let mut scope = scope;
    for stmt in stmts {
        let StmtKind::Process { body } = &stmt.kind else {
            continue;
        };
        for (ident, index) in super::rom::memory_writes(body) {
            let Some(Entry {
                phdl,
                kind: Kind::Memory(memory),
            }) = scope.get(&ident).cloned()
            else {
                continue;
            };
            let addr = address(&scope, &index)?.text;
            if memory.write_addr.as_ref().is_some_and(|written| *written != addr) {
                return fail(
                    index.span,
                    format!("'{}' is written at two different addresses", ident.text),
                );
            }
            let memory = Memory {
                write_addr: Some(addr),
                rom: None,
                ..*memory
            };
            scope = scope.with(
                &ident,
                Entry {
                    phdl,
                    kind: Kind::Memory(Box::new(memory)),
                },
            );
        }
    }
    Ok(scope)
}

fn port_text(scope: &Scope, port: &super::ast::Port) -> Res<String> {
    let name = phdl_name(&port.name);
    match &port.ty.range {
        Some(range) => Ok(format!("{name}[{}]", width(scope, range)?.render())),
        None => Ok(name),
    }
}

fn header(design: &Design, index: usize, scope: &Scope) -> Res<String> {
    let unit = &design.units[index];
    let entity = unit.entity;
    let mut params = Vec::new();
    for generic in &entity.generics {
        let name = phdl_name(&generic.name);
        params.push(match &generic.default {
            Some(default) => format!("{name}={}", lower(scope, default, None)?.text),
            None => name,
        });
    }
    let mut inputs = Vec::new();
    let mut outputs = Vec::new();
    for port in &entity.ports {
        match port.dir {
            Dir::In if design.clocks[index].contains(&port.name.key()) => {}
            Dir::In => inputs.push(port_text(scope, port)?),
            Dir::Out => outputs.push(port_text(scope, port)?),
            Dir::Inout => return fail(port.name.span, "inout ports are not supported"),
        }
    }
    let params = if params.is_empty() {
        String::new()
    } else {
        format!("[{}]", params.join(", "))
    };
    let outputs = match outputs.as_slice() {
        [] => {
            return fail(
                entity.name.span,
                format!("entity '{}' has no outputs", entity.name.text),
            );
        }
        [single] => single.clone(),
        _ => format!("({})", outputs.join(", ")),
    };
    Ok(format!(
        "chip {}{params}({}) -> {outputs}:",
        unit.name,
        inputs.join(", ")
    ))
}

fn chip_lines(design: &Design, index: usize) -> Res<Vec<Line>> {
    let unit = &design.units[index];
    let scope = base_scope(unit.entity)?;
    let scope = scope_with_decls(&scope, &unit.arch.decls)?;
    let scope = with_memory_writes(scope, &unit.arch.stmts)?;
    let mut lines = vec![line(0, header(design, index, &scope)?, unit.entity.name.span.line)];
    lines.extend(super::rom::decl_lines(&scope, &unit.arch.decls)?);
    lines.extend(lower_stmts(design, &scope, &unit.arch.stmts, 1)?);
    if lines.len() == 1 {
        lines.push(line(1, "pass", unit.arch.end_line));
    }
    Ok(lines)
}

struct Comments<'a> {
    items: &'a [(u32, String)],
    next: usize,
}

impl Comments<'_> {
    fn flush_inplace(&mut self, writer: &mut Writer, indent: usize, upto: u32) {
        while let Some((line, text)) = self.items.get(self.next).filter(|(line, _)| *line <= upto) {
            writer.push(format!("{}#{text}", "    ".repeat(indent)), *line);
            self.next += 1;
        }
    }
}

fn emit(chips: &[(Vec<Line>, u32)], comments: &[(u32, String)]) -> Translation {
    let mut writer = Writer::new();
    let mut cursor = Comments {
        items: comments,
        next: 0,
    };
    for (index, (lines, end_line)) in chips.iter().enumerate() {
        if index > 0 {
            writer.blank();
        }
        for line in lines {
            cursor.flush_inplace(&mut writer, line.indent, line.source);
            writer.push(format!("{}{}", "    ".repeat(line.indent), line.text), line.source);
        }
        cursor.flush_inplace(&mut writer, 1, *end_line);
    }
    cursor.flush_inplace(&mut writer, 0, u32::MAX);
    writer.finish()
}

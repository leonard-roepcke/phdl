use super::ast::{Alternative, Choice, Expr, ExprKind, Ident, Seq, SeqKind};
use super::lower_expr::{Low, address, infix, lower, not, ternary};
use super::lower_target::{Target, target};
use super::scope::Scope;
use crate::error::{Res, Span, fail};

#[derive(Clone, Debug, PartialEq)]
pub enum Tree {
    Hold,
    Value {
        value: Low,
        addr: Option<String>,
    },
    If {
        cond: Low,
        then: Box<Tree>,
        otherwise: Box<Tree>,
    },
}

#[derive(Clone, Debug, PartialEq)]
pub struct Slot {
    pub target: Target,
    pub tree: Tree,
}

pub type State = Vec<Slot>;

pub fn edge_clock(cond: &Expr) -> Res<Option<Ident>> {
    match &cond.kind {
        ExprKind::Paren(inner) => edge_clock(inner),
        ExprKind::Call(base, args) if args.len() == 1 => {
            let (ExprKind::Name(func), ExprKind::Name(clock)) = (&base.kind, &args[0].kind) else {
                return Ok(None);
            };
            if func.is("falling_edge") {
                return fail(
                    func.span,
                    "falling edges are not supported: phdl registers use the rising edge",
                );
            }
            Ok(func.is("rising_edge").then(|| clock.clone()))
        }
        ExprKind::Binary(op, left, right) if op == "and" => {
            Ok(event_clock(left, right).or_else(|| event_clock(right, left)))
        }
        _ => Ok(None),
    }
}

fn event_clock(event: &Expr, level: &Expr) -> Option<Ident> {
    let ExprKind::Attr(base, attr) = &event.kind else {
        return None;
    };
    let ExprKind::Name(clock) = &base.kind else {
        return None;
    };
    let ExprKind::Binary(op, name, value) = &level.kind else {
        return None;
    };
    let same = matches!(&name.kind, ExprKind::Name(other) if other.key() == clock.key());
    let high = matches!(value.kind, ExprKind::Char('1'));
    (attr.is("event") && op == "=" && same && high).then(|| clock.clone())
}

pub fn clock_split(body: &[Seq]) -> Res<Option<(Ident, &[Seq])>> {
    let [
        Seq {
            kind: SeqKind::If { branches, otherwise },
            ..
        },
    ] = body
    else {
        return Ok(None);
    };
    for (index, (cond, _)) in branches.iter().enumerate() {
        if edge_clock(cond)?.is_some() && (index > 0 || branches.len() > 1 || !otherwise.is_empty()) {
            return fail(
                cond.span,
                "asynchronous resets are not supported; reset inside 'if rising_edge(clk)'",
            );
        }
    }
    match edge_clock(&branches[0].0)? {
        Some(clock) => Ok(Some((clock, &branches[0].1))),
        None => Ok(None),
    }
}

fn get(state: &State, key: &str) -> Tree {
    state
        .iter()
        .find(|slot| slot.target.text == key)
        .map_or(Tree::Hold, |slot| slot.tree.clone())
}

fn set(state: State, target: Target, tree: Tree) -> State {
    let mut state = state;
    match state.iter_mut().find(|slot| slot.target.text == target.text) {
        Some(slot) => slot.tree = tree,
        None => state.push(Slot { target, tree }),
    }
    state
}

pub fn exec(scope: &Scope, seqs: &[Seq], state: State) -> Res<State> {
    seqs.iter().try_fold(state, |state, seq| exec_one(scope, seq, state))
}

fn exec_one(scope: &Scope, seq: &Seq, state: State) -> Res<State> {
    match &seq.kind {
        SeqKind::Null => Ok(state),
        SeqKind::Assign { target, alternatives } => assign(scope, target, alternatives, state, seq.line),
        SeqKind::If { branches, otherwise } => {
            let conds: Vec<Low> = branches
                .iter()
                .map(|(cond, _)| lower(scope, cond, Some("1")))
                .collect::<Res<_>>()?;
            let bodies: Vec<&[Seq]> = branches.iter().map(|(_, body)| body.as_slice()).collect();
            exec_if(scope, &conds, &bodies, otherwise, state)
        }
        SeqKind::Case { selector, arms } => {
            let others = arms.iter().position(|arm| arm.choices.contains(&Choice::Others));
            let mut conds = Vec::new();
            let mut bodies = Vec::new();
            for (index, arm) in arms.iter().enumerate().filter(|(index, _)| Some(*index) != others) {
                conds.push(choices_cond(scope, selector, &arm.choices)?);
                bodies.push(arms[index].body.as_slice());
            }
            let otherwise = others.map_or(&[][..], |index| arms[index].body.as_slice());
            exec_if(scope, &conds, &bodies, otherwise, state)
        }
    }
}

pub fn choices_cond(scope: &Scope, selector: &Expr, choices: &[Choice]) -> Res<Low> {
    let mut result: Option<Low> = None;
    for choice in choices {
        let Choice::Value(value) = choice else { continue };
        let span = selector.span.to(value.span);
        let compare = Expr {
            kind: ExprKind::Binary("=".to_string(), Box::new(selector.clone()), Box::new(value.clone())),
            span,
        };
        let low = lower(scope, &compare, None)?;
        result = Some(match result {
            Some(previous) => infix(&previous, "|", &low, 6),
            None => low,
        });
    }
    Ok(result.unwrap_or_else(|| Low::atom("1")))
}

fn exec_if(scope: &Scope, conds: &[Low], bodies: &[&[Seq]], otherwise: &[Seq], state: State) -> Res<State> {
    let mut result = exec(scope, otherwise, state.clone())?;
    for (cond, body) in conds.iter().zip(bodies).rev() {
        let then = exec(scope, body, state.clone())?;
        result = merge(cond, then, result);
    }
    Ok(result)
}

fn merge(cond: &Low, then: State, otherwise: State) -> State {
    let mut targets: Vec<Target> = then.iter().map(|slot| slot.target.clone()).collect();
    for slot in &otherwise {
        if !targets.iter().any(|target| target.text == slot.target.text) {
            targets.push(slot.target.clone());
        }
    }
    targets
        .into_iter()
        .map(|target| {
            let (yes, no) = (get(&then, &target.text), get(&otherwise, &target.text));
            let tree = if yes == no {
                yes
            } else {
                Tree::If {
                    cond: cond.clone(),
                    then: Box::new(yes),
                    otherwise: Box::new(no),
                }
            };
            Slot { target, tree }
        })
        .collect()
}

fn assign(scope: &Scope, target_expr: &Expr, alternatives: &[Alternative], state: State, line: u32) -> Res<State> {
    let target = target(scope, target_expr, line)?;
    let addr = match &target.memory_index {
        Some(index) => Some(address(scope, index)?.text),
        None => None,
    };
    let width = target.width.clone();
    let leaf = |alternative: &Alternative| -> Res<Tree> {
        Ok(Tree::Value {
            value: lower(scope, &alternative.value, Some(&width))?,
            addr: addr.clone(),
        })
    };
    let mut tree = get(&state, &target.text);
    for alternative in alternatives.iter().rev() {
        tree = match &alternative.cond {
            None => leaf(alternative)?,
            Some(cond) => Tree::If {
                cond: lower(scope, cond, Some("1"))?,
                then: Box::new(leaf(alternative)?),
                otherwise: Box::new(tree),
            },
        };
    }
    Ok(set(state, target, tree))
}

#[derive(Clone, Debug, PartialEq)]
pub enum Enable {
    Always,
    Never,
    When(Low),
}

pub fn enable(tree: &Tree) -> Enable {
    match tree {
        Tree::Hold => Enable::Never,
        Tree::Value { .. } => Enable::Always,
        Tree::If { cond, then, otherwise } => combine(cond, enable(then), enable(otherwise)),
    }
}

fn combine(cond: &Low, then: Enable, otherwise: Enable) -> Enable {
    let inverted = not(cond);
    match (then, otherwise) {
        (Enable::Always, Enable::Always) => Enable::Always,
        (Enable::Never, Enable::Never) => Enable::Never,
        (Enable::Always, Enable::Never) => Enable::When(cond.clone()),
        (Enable::Never, Enable::Always) => Enable::When(inverted),
        (Enable::Always, Enable::When(other)) => Enable::When(infix(cond, "|", &other, 6)),
        (Enable::Never, Enable::When(other)) => Enable::When(infix(&inverted, "&", &other, 8)),
        (Enable::When(other), Enable::Always) => Enable::When(infix(&inverted, "|", &other, 6)),
        (Enable::When(other), Enable::Never) => Enable::When(infix(cond, "&", &other, 8)),
        (Enable::When(yes), Enable::When(no)) => Enable::When(ternary(&yes, cond, &no)),
    }
}

pub fn data(tree: &Tree) -> Option<Low> {
    match tree {
        Tree::Hold => None,
        Tree::Value { value, .. } => Some(value.clone()),
        Tree::If { cond, then, otherwise } => match (data(then), data(otherwise)) {
            (Some(yes), Some(no)) if yes == no => Some(yes),
            (Some(yes), Some(no)) => Some(ternary(&yes, cond, &no)),
            (yes, no) => yes.or(no),
        },
    }
}

pub fn addresses(tree: &Tree) -> Vec<String> {
    match tree {
        Tree::Hold => Vec::new(),
        Tree::Value { addr, .. } => addr.iter().cloned().collect(),
        Tree::If { then, otherwise, .. } => {
            let mut all = addresses(then);
            all.extend(addresses(otherwise));
            all
        }
    }
}

pub fn single_address(tree: &Tree, span: Span) -> Res<String> {
    let all = addresses(tree);
    match all.first() {
        Some(first) if all.iter().all(|addr| addr == first) => Ok(first.clone()),
        Some(_) => fail(span, "a memory may only be written at one address expression"),
        None => fail(span, "memory write without address"),
    }
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Affine {
    pub terms: Vec<(String, i128)>,
    pub constant: i128,
}

impl Affine {
    pub fn int(value: i128) -> Affine {
        Affine {
            terms: Vec::new(),
            constant: value,
        }
    }

    pub fn atom(text: &str) -> Affine {
        Affine {
            terms: vec![(text.to_string(), 1)],
            constant: 0,
        }
    }

    pub fn as_int(&self) -> Option<i128> {
        self.terms.is_empty().then_some(self.constant)
    }

    pub fn add(&self, other: &Affine) -> Affine {
        let mut terms = self.terms.clone();
        for (name, coefficient) in &other.terms {
            match terms.iter_mut().find(|(existing, _)| existing == name) {
                Some(entry) => entry.1 += coefficient,
                None => terms.push((name.clone(), *coefficient)),
            }
        }
        terms.retain(|(_, coefficient)| *coefficient != 0);
        Affine {
            terms,
            constant: self.constant + other.constant,
        }
    }

    pub fn scale(&self, factor: i128) -> Affine {
        let terms = self
            .terms
            .iter()
            .filter(|_| factor != 0)
            .map(|(name, coefficient)| (name.clone(), coefficient * factor))
            .collect();
        Affine {
            terms,
            constant: self.constant * factor,
        }
    }

    pub fn sub(&self, other: &Affine) -> Affine {
        self.add(&other.scale(-1))
    }

    pub fn plus(&self, value: i128) -> Affine {
        self.add(&Affine::int(value))
    }

    pub fn render(&self) -> String {
        let mut text = String::new();
        for (name, coefficient) in &self.terms {
            let atom = if name.contains(' ') {
                format!("({name})")
            } else {
                name.clone()
            };
            let magnitude = coefficient.abs();
            let body = if magnitude == 1 {
                atom
            } else {
                format!("{magnitude} * {atom}")
            };
            text = match (text.is_empty(), *coefficient < 0) {
                (true, false) => body,
                (true, true) => format!("-{body}"),
                (false, false) => format!("{text} + {body}"),
                (false, true) => format!("{text} - {body}"),
            };
        }
        match (text.is_empty(), self.constant) {
            (true, value) => value.to_string(),
            (false, 0) => text,
            (false, value) if value > 0 => format!("{text} + {value}"),
            (false, value) => format!("{text} - {}", -value),
        }
    }

    pub fn is_compound(&self) -> bool {
        self.terms.len() + usize::from(self.constant != 0) > 1
            || self.terms.iter().any(|(_, coefficient)| *coefficient != 1)
    }
}

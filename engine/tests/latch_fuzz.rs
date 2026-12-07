mod common;
use common::{compiled, get, set};
const SRC: &str = "
chip SR_Latch(s, r) -> (q , nq):
    q = not (r or nq)
    nq = not (s or q)

chip JK_Latch(j, k, c) -> (q, nq):
    q_in = j and c and nq
    nq_in = k and c and q
    q, nq = SR_Latch(q_in, nq_in)

chip Flank(inp) -> (out):
    out = not inp and inp

chip JK_Flip_Flop(j, k, c) -> (q, nq):
    q, nq = JK_Latch(j, k, Flank(c))
";
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
}
fn top(name: &str) -> String {
    let start = SRC.find(&format!("chip {name}")).unwrap();
    let end = SRC[start..].find("\n\n").map_or(SRC.len(), |offset| start + offset);
    SRC.replace(&SRC[start..end], "").to_owned() + &SRC[start..end]
}
#[test]
fn latches_settle_after_random_input_sequences() {
    let mut failures = 0;
    for chip in ["SR_Latch", "JK_Latch", "JK_Flip_Flop"] {
        let inputs: &[&str] = match chip {
            "SR_Latch" => &["s", "r"],
            _ => &["j", "k", "c"],
        };
        for seed in 1..400u64 {
            let mut rng = Rng(seed * 2654435761);
            let mut engine = compiled(&top(chip));
            engine.set_gate_delay(true);
            let mut log = Vec::new();
            for _ in 0..(rng.next() % 12 + 1) {
                let input = inputs[(rng.next() % inputs.len() as u64) as usize];
                let bit = rng.next() % 2;
                let ticks = (rng.next() % 12) as u32;
                set(&mut engine, input, bit);
                engine.cycle(ticks);
                log.push(format!("{input}={bit}+{ticks}"));
            }
            engine.cycle(100);
            let snapshot = (get(&engine, "q"), get(&engine, "nq"));
            let mut moved = false;
            for _ in 0..60 {
                engine.cycle(1);
                moved |= (get(&engine, "q"), get(&engine, "nq")) != snapshot;
            }
            let racing = chip == "JK_Latch" && ["j", "k", "c"].iter().all(|name| get(&engine, name) == 1);
            if moved && !racing {
                failures += 1;
                if failures < 6 {
                    println!("{chip} seed {seed} keeps oscillating: {}", log.join(" "));
                }
            }
        }
    }
    assert_eq!(failures, 0, "latches kept oscillating");
}

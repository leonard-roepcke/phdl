mod common;

use std::time::Instant;

use common::{compiled, example};

#[test]
#[ignore = "benchmark: run with cargo test --release -- --ignored --nocapture"]
fn benchmark_cpu_example() {
    let src = example("10_cpu8.phdl").replace("(HLT << 8),          # 14 done", "(JMP << 8) | 0,      # 14 restart");
    let started = Instant::now();
    let mut engine = compiled(&src);
    let compile_ms = started.elapsed().as_secs_f64() * 1e3;
    let cycles = 2_000_000u32;
    let started = Instant::now();
    let result: serde_json::Value = serde_json::from_str(&engine.bench(cycles)).unwrap();
    let seconds = started.elapsed().as_secs_f64();
    let evals = result["gate_evals"].as_u64().unwrap() as f64;
    assert!(engine.value("halted").unwrap() == "0x0");
    println!("compile: {compile_ms:.2} ms");
    println!("cycles/s: {:.0}", cycles as f64 / seconds);
    println!("gate evals/s: {:.0}", evals / seconds);
    println!("gate evals/cycle: {:.0}", evals / cycles as f64);
}

#[test]
#[ignore = "benchmark: run with cargo test --release -- --ignored --nocapture"]
fn benchmark_wide_combinational() {
    let src = "
chip FullAdder(a, b, cin) -> (sum, cout):
    sum = a ^ b ^ cin
    cout = (a & b) | (cin & (a ^ b))

chip Add[N](a[N], b[N], cin) -> (sum[N], cout):
    carry = cin
    for i in range(N):
        sum[i], carry = FullAdder(a[i], b[i], carry)
    cout = carry

chip Top() -> acc[256]:
    total, _ = Add(acc, cat(rep(acc[255], 128), acc[0:128]) ^ 0x9e3779b97f4a7c15, 1)
    acc = reg(total)
";
    let mut engine = compiled(src);
    let cycles = 50_000u32;
    let started = Instant::now();
    let result: serde_json::Value = serde_json::from_str(&engine.bench(cycles)).unwrap();
    let seconds = started.elapsed().as_secs_f64();
    let evals = result["gate_evals"].as_u64().unwrap() as f64;
    println!(
        "wide: cycles/s: {:.0}  gate evals/s: {:.0}",
        cycles as f64 / seconds,
        evals / seconds
    );
}

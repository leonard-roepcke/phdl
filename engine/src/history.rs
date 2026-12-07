use crate::hex::{hex_from_bits, json_string};

pub const HISTORY_CAPACITY: usize = 10_000;

pub struct History {
    names: Vec<String>,
    widths: Vec<usize>,
    nets: Vec<u32>,
    stride: usize,
    words: Vec<u64>,
    cycles: Vec<u64>,
    total: u64,
}

impl History {
    pub fn new(signals: Vec<(String, Vec<u32>)>) -> History {
        let widths = signals.iter().map(|(_, nets)| nets.len()).collect();
        let nets: Vec<u32> = signals.iter().flat_map(|(_, nets)| nets.iter().copied()).collect();
        let stride = nets.len().div_ceil(64).max(1);
        let names = signals.into_iter().map(|(name, _)| name).collect();
        History {
            names,
            widths,
            nets,
            stride,
            words: Vec::new(),
            cycles: Vec::new(),
            total: 0,
        }
    }

    pub fn clear(&mut self) {
        self.words.clear();
        self.cycles.clear();
        self.total = 0;
    }

    pub fn record(&mut self, values: &[u8], cycle: u64) {
        let slot = (self.total % HISTORY_CAPACITY as u64) as usize;
        if slot == self.cycles.len() {
            self.cycles.push(cycle);
            self.words.resize(self.words.len() + self.stride, 0);
        }
        self.cycles[slot] = cycle;
        let words = &mut self.words[slot * self.stride..(slot + 1) * self.stride];
        words.fill(0);
        for (i, &net) in self.nets.iter().enumerate() {
            words[i / 64] |= (values[net as usize] as u64) << (i % 64);
        }
        self.total += 1;
    }

    pub fn to_json(&self, from: u64) -> String {
        let oldest = self.total.saturating_sub(self.cycles.len() as u64);
        let start = from.clamp(oldest, self.total);
        let names: Vec<String> = self.names.iter().map(|name| json_string(name)).collect();
        let widths: Vec<String> = self.widths.iter().map(usize::to_string).collect();
        let mut out = format!(
            "{{\"from\":{start},\"to\":{},\"signals\":[{}],\"widths\":[{}],\"samples\":[",
            self.total,
            names.join(","),
            widths.join(",")
        );
        let mut bits = Vec::new();
        for (count, sample) in (start..self.total).enumerate() {
            if count > 0 {
                out.push(',');
            }
            self.write_sample(&mut out, &mut bits, sample);
        }
        out.push_str("]}");
        out
    }

    fn write_sample(&self, out: &mut String, bits: &mut Vec<u8>, sample: u64) {
        let slot = (sample % HISTORY_CAPACITY as u64) as usize;
        let words = &self.words[slot * self.stride..(slot + 1) * self.stride];
        out.push_str(&format!("{{\"cycle\":{},\"v\":[", self.cycles[slot]));
        let mut offset = 0;
        for (index, &width) in self.widths.iter().enumerate() {
            bits.clear();
            bits.extend((offset..offset + width).map(|bit| ((words[bit / 64] >> (bit % 64)) & 1) as u8));
            offset += width;
            if index > 0 {
                out.push(',');
            }
            out.push('"');
            out.push_str(&hex_from_bits(bits));
            out.push('"');
        }
        out.push_str("]}");
    }
}

pub fn hex_from_bits(bits: &[u8]) -> String {
    let digits = bits.len().div_ceil(4).max(1);
    let mut text = String::with_capacity(digits + 2);
    text.push_str("0x");
    for digit in (0..digits).rev() {
        let nibble = (0..4).fold(0u32, |acc, offset| {
            let bit = bits.get(digit * 4 + offset).copied().unwrap_or(0) as u32;
            acc | (bit << offset)
        });
        text.push(char::from_digit(nibble, 16).unwrap_or('0'));
    }
    text
}

pub fn bits_from_hex(text: &str, width: usize) -> Option<Vec<u8>> {
    let trimmed = text.trim();
    let digits = trimmed
        .strip_prefix("0x")
        .or_else(|| trimmed.strip_prefix("0X"))
        .unwrap_or(trimmed);
    let mut bits = vec![0u8; width];
    let mut position = 0;
    for ch in digits.chars().rev().filter(|ch| *ch != '_') {
        let nibble = ch.to_digit(16)?;
        for offset in 0..4 {
            if let Some(bit) = bits.get_mut(position + offset) {
                *bit = ((nibble >> offset) & 1) as u8;
            }
        }
        position += 4;
    }
    Some(bits)
}

pub fn bits_from_u64(value: u64, width: usize) -> Vec<u8> {
    (0..width)
        .map(|i| if i < 64 { ((value >> i) & 1) as u8 } else { 0 })
        .collect()
}

pub fn json_string(text: &str) -> String {
    serde_json::Value::String(text.to_string()).to_string()
}

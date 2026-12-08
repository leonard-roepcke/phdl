use std::cell::RefCell;

use crate::engine::{Engine, translate_json};
use crate::lang::Lang;

thread_local! {
    static ENGINE: RefCell<Engine> = RefCell::new(Engine::new());
    static OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

fn set_out(text: String) {
    OUT.with(|out| *out.borrow_mut() = text.into_bytes());
}

fn read_str(ptr: usize, len: u32) -> String {
    if ptr == 0 || len == 0 {
        return String::new();
    }
    let bytes = unsafe { std::slice::from_raw_parts(ptr as *const u8, len as usize) };
    String::from_utf8_lossy(bytes).into_owned()
}

fn with_engine<T>(action: impl FnOnce(&mut Engine) -> T) -> T {
    ENGINE.with(|engine| action(&mut engine.borrow_mut()))
}

fn respond(result: (bool, String)) -> u32 {
    set_out(result.1);
    u32::from(result.0)
}

#[unsafe(no_mangle)]
pub extern "C" fn alloc(len: u32) -> *mut u8 {
    let mut buffer = Vec::<u8>::with_capacity(len.max(1) as usize);
    let ptr = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    ptr
}

#[unsafe(no_mangle)]
pub extern "C" fn dealloc(ptr: usize, len: u32) {
    if ptr == 0 {
        return;
    }
    unsafe { drop(Vec::from_raw_parts(ptr as *mut u8, 0, len.max(1) as usize)) }
}

#[unsafe(no_mangle)]
pub extern "C" fn compile(src_ptr: usize, src_len: u32) -> u32 {
    let src = read_str(src_ptr, src_len);
    respond(with_engine(|engine| engine.compile(&src)))
}

#[unsafe(no_mangle)]
pub extern "C" fn compile_lang(lang: u32, src_ptr: usize, src_len: u32, top_ptr: usize, top_len: u32) -> u32 {
    let src = read_str(src_ptr, src_len);
    let top = read_str(top_ptr, top_len);
    let Some(lang) = Lang::from_code(lang) else {
        set_out(r#"{"ok":false,"errors":[{"line":1,"col":1,"end_col":2,"msg":"unknown language"}],"warnings":[]}"#.to_string());
        return 0;
    };
    respond(with_engine(|engine| engine.compile_lang(lang, &src, Some(top.as_str()))))
}

#[unsafe(no_mangle)]
pub extern "C" fn translate(from: u32, to: u32, src_ptr: usize, src_len: u32) -> u32 {
    let src = read_str(src_ptr, src_len);
    match (Lang::from_code(from), Lang::from_code(to)) {
        (Some(from), Some(to)) => respond(translate_json(&src, from, to)),
        _ => {
            set_out(r#"{"ok":false,"errors":[{"line":1,"col":1,"end_col":2,"msg":"unknown language"}],"warnings":[]}"#.to_string());
            0
        }
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn set_input(name_ptr: usize, name_len: u32, value_lo: u32, value_hi: u32) -> u32 {
    let name = read_str(name_ptr, name_len);
    let value = ((value_hi as u64) << 32) | value_lo as u64;
    respond(with_engine(|engine| engine.set_input(&name, value)))
}

#[unsafe(no_mangle)]
pub extern "C" fn set_input_bits(name_ptr: usize, name_len: u32, hex_ptr: usize, hex_len: u32) -> u32 {
    let name = read_str(name_ptr, name_len);
    let hex = read_str(hex_ptr, hex_len);
    respond(with_engine(|engine| engine.set_input_hex(&name, &hex)))
}

#[unsafe(no_mangle)]
pub extern "C" fn cycle(count: u32) -> u32 {
    u32::from(with_engine(|engine| engine.cycle(count)))
}

#[unsafe(no_mangle)]
pub extern "C" fn set_gate_delay(on: u32) {
    with_engine(|engine| engine.set_gate_delay(on != 0));
}

#[unsafe(no_mangle)]
pub extern "C" fn reset() {
    with_engine(|engine| engine.reset());
}

#[unsafe(no_mangle)]
pub extern "C" fn state() -> u32 {
    set_out(with_engine(|engine| engine.state()));
    1
}

#[unsafe(no_mangle)]
pub extern "C" fn view(path_ptr: usize, path_len: u32) -> u32 {
    let path = read_str(path_ptr, path_len);
    respond(with_engine(|engine| engine.view(&path)))
}

#[unsafe(no_mangle)]
pub extern "C" fn history(from: u32) -> u32 {
    set_out(with_engine(|engine| engine.history(from)));
    1
}

#[unsafe(no_mangle)]
pub extern "C" fn bench(cycles: u32) -> u32 {
    set_out(with_engine(|engine| engine.bench(cycles)));
    1
}

#[unsafe(no_mangle)]
pub extern "C" fn out_ptr() -> *const u8 {
    OUT.with(|out| out.borrow().as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn out_len() -> u32 {
    OUT.with(|out| out.borrow().len() as u32)
}

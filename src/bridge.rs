//! The bridge to the host page, as OurTaikoView_Web speaks it (its WebPlayerBridge.cs and page
//! template): the parent posts `{channel: 'ourtaiko-view', type, requestId, payload}` and gets
//! the same shape back. Commands wait in a queue the player empties each frame.
//!
//! Taken: hello, load (chartText, audioBytes, audioType, course, practice, autoPlay, replay, replayData), unload,
//! start, resume, pause, restart, getState, setDrumVolume, and replay (replayData; `finished`
//! then carries `replay` with the record judged again). Not yet: the background movie (movieBytes is ignored), and software decoding
//! (audioDecode 'software' is refused, as an unknown value is).

use std::cell::RefCell;
use std::collections::VecDeque;

use js_sys::{ArrayBuffer, Object, Reflect};
use wasm_bindgen::prelude::*;
use web_sys::MessageEvent;

const CHANNEL: &str = "ourtaiko-view";

pub enum Command {
    Load {
        chart_text: String,
        audio: ArrayBuffer,
        course: String,
        auto: bool,
        /// The recorded play to show (the game's Online.PlayRecord as JSON text), in replay mode.
        replay: Option<String>,
    },
    Unload,
    /// start and resume; each of these carries the request it answers an error to.
    Play(Option<String>),
    Pause(Option<String>),
    Restart(Option<String>),
    GetState(Option<String>),
    /// 0–100.
    SetDrumVolume(f32),
    /// The page lost the user's attention: a play under way pauses.
    Blur,
}

thread_local! {
    static QUEUE: RefCell<VecDeque<Command>> = const { RefCell::new(VecDeque::new()) };
    /// The request the events without one of their own belong to: the latest load.
    static REQUEST: RefCell<String> = const { RefCell::new(String::new()) };
}

/// Whether the page is inside another: without a parent there is nobody to speak to.
pub fn embedded() -> bool {
    let Some(window) = web_sys::window() else { return false };
    window.parent().ok().flatten().is_some_and(|parent| !Object::is(&parent, &window))
}

/// The only origin spoken to: the page's `parentOrigin`, or its own.
fn parent_origin() -> String {
    let Some(window) = web_sys::window() else { return String::new() };
    let query = window.location().search().unwrap_or_default();
    let named = query
        .trim_start_matches('?')
        .split('&')
        .find_map(|pair| pair.strip_prefix("parentOrigin="))
        .map(|value| js_sys::decode_uri_component(value).ok().and_then(|decoded| decoded.as_string()).unwrap_or_else(|| value.to_string()));
    named.or_else(|| window.location().origin().ok()).unwrap_or_default()
}

pub fn take() -> Vec<Command> {
    QUEUE.with_borrow_mut(|queue| queue.drain(..).collect())
}

fn push(command: Command) {
    QUEUE.with_borrow_mut(|queue| queue.push_back(command));
}

/// Posts an event to the parent; `request` defaults to the latest load's.
pub fn emit(kind: &str, payload: &[(&str, JsValue)], request: Option<&str>) {
    let Some(window) = web_sys::window() else { return };
    let Some(parent) = window.parent().ok().flatten().filter(|parent| !Object::is(parent, &window)) else { return };
    let set = |object: &Object, key: &str, value: &JsValue| {
        let _ = Reflect::set(object, &key.into(), value);
    };
    let fields = Object::new();
    for (key, value) in payload {
        set(&fields, key, value);
    }
    let message = Object::new();
    set(&message, "channel", &CHANNEL.into());
    set(&message, "type", &kind.into());
    let request = request.map(str::to_string).unwrap_or_else(|| REQUEST.with_borrow(Clone::clone));
    set(&message, "requestId", &request.into());
    set(&message, "payload", &fields);
    let _ = parent.post_message(&message, &parent_origin());
}

pub fn fail(code: &str, detail: &str) {
    emit("error", &[("code", code.into()), ("detail", detail.into())], None);
}

fn field(object: &JsValue, key: &str) -> JsValue {
    Reflect::get(object, &key.into()).unwrap_or(JsValue::UNDEFINED)
}

fn receive(event: MessageEvent) {
    let Some(window) = web_sys::window() else { return };
    let from_parent = window.parent().ok().flatten().zip(event.source()).is_some_and(|(parent, source)| Object::is(&parent, &source));
    if !from_parent || event.origin() != parent_origin() {
        return;
    }
    let data = event.data();
    let Some(kind) = field(&data, "type").as_string().filter(|_| field(&data, "channel").as_string().as_deref() == Some(CHANNEL)) else { return };
    let request = field(&data, "requestId").as_string().filter(|id| !id.is_empty());
    let payload = field(&data, "payload");
    let refuse = |code: &str| emit("error", &[("code", code.into())], Some(request.as_deref().unwrap_or("")));
    match kind.as_str() {
        "hello" => emit("ready", &[], None),
        "setDrumVolume" => match field(&payload, "volume").as_f64().filter(|volume| (0.0..=100.0).contains(volume)) {
            Some(volume) => push(Command::SetDrumVolume(volume as f32)),
            None => refuse("INVALID_VOLUME"),
        },
        "load" => {
            let flag = |key: &str, default: bool| field(&payload, key).as_bool().unwrap_or(default);
            let (practice, auto, replay) = (flag("practice", true), flag("autoPlay", false), flag("replay", false));
            let audio = field(&payload, "audioBytes").dyn_into::<ArrayBuffer>().ok().filter(|bytes| (1..=100 * 1024 * 1024).contains(&bytes.byte_length()));
            let chart_text = field(&payload, "chartText").as_string().filter(|text| !text.trim().is_empty());
            let decode = field(&payload, "audioDecode");
            let (Some(audio), Some(request)) = (audio, request.clone()) else { return refuse("INVALID_AUDIO_TRANSFER") };
            if payload.is_undefined() || payload.is_null() || (!practice && !auto) || (replay && (!practice || auto)) {
                return refuse("INVALID_MODE");
            }
            // A replay needs its record; whether it can be read is found when the chart is.
            let replay = if replay {
                match field(&payload, "replayData").as_string().filter(|data| data.len() <= 8 * 1024 * 1024) {
                    Some(data) => Some(data),
                    None => return refuse("INVALID_REPLAY"),
                }
            } else {
                None
            };
            let Some(chart_text) = chart_text else { return refuse("INVALID_RESOURCE") };
            if chart_text.len() > 4 * 1024 * 1024 {
                return refuse("CHART_TOO_LARGE");
            }
            if !(decode.is_undefined() || decode.is_null() || decode.as_string().as_deref() == Some("native")) {
                return refuse("INVALID_AUDIO_DECODE");
            }
            REQUEST.with_borrow_mut(|current| *current = request);
            let course = field(&payload, "course").as_string().unwrap_or_else(|| "Oni".into());
            push(Command::Load { chart_text, audio, course, auto, replay });
        }
        "unload" => push(Command::Unload),
        "start" | "resume" => push(Command::Play(request)),
        "pause" => push(Command::Pause(request)),
        "restart" => push(Command::Restart(request)),
        "getState" => push(Command::GetState(request)),
        _ => refuse("UNKNOWN_COMMAND"),
    }
}

/// Starts listening to the parent, pauses when the page loses the user (as the game's page
/// does), and says the player is ready.
pub fn start() {
    let Some(window) = web_sys::window() else { return };
    let on_message = Closure::<dyn Fn(MessageEvent)>::new(receive);
    let _ = window.add_event_listener_with_callback("message", on_message.as_ref().unchecked_ref());
    on_message.forget();
    let on_blur = Closure::<dyn Fn()>::new(|| push(Command::Blur));
    let _ = window.add_event_listener_with_callback("blur", on_blur.as_ref().unchecked_ref());
    on_blur.forget();
    emit("ready", &[], None);
}

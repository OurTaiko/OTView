//! Fingers on a page. gpui tells a tap from a pan when the finger leaves, so it would report a
//! drum hit late, and only the first of two fingers at all. The page's own pointer events are
//! taken here before gpui sees them: each finger is a press the moment it lands.

use gpui::{AsyncApp, WeakEntity};
use wasm_bindgen::prelude::*;
use web_sys::{AddEventListenerOptions, PointerEvent};

use crate::player::Player;

pub fn listen(player: WeakEntity<Player>, cx: AsyncApp) {
    let Some(window) = web_sys::window() else { return };
    let options = AddEventListenerOptions::new();
    options.set_capture(true);
    options.set_passive(false);

    let (target, context) = (player.clone(), cx.clone());
    let down = Closure::<dyn Fn(PointerEvent)>::new(move |event: PointerEvent| {
        if event.pointer_type() != "touch" {
            return;
        }
        event.prevent_default();
        event.stop_immediate_propagation();
        // The canvas fills the page: the page's coordinates are the window's.
        let (x, y) = (event.client_x() as f32, event.client_y() as f32);
        let _ = target.update(&mut context.clone(), |player, cx| player.press_at(x, y, cx));
    });
    // A browser lets sound start when the finger leaves, not when it lands.
    let up = Closure::<dyn Fn(PointerEvent)>::new(move |_: PointerEvent| {
        let _ = player.update(&mut cx.clone(), |player, _| player.wake_audio());
    });
    let _ = window.add_event_listener_with_callback_and_add_event_listener_options("pointerdown", down.as_ref().unchecked_ref(), &options);
    let _ = window.add_event_listener_with_callback_and_add_event_listener_options("pointerup", up.as_ref().unchecked_ref(), &options);
    down.forget();
    up.forget();
}

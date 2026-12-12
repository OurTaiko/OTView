//! Sound in a browser, through Web Audio (gpui has none): one AudioContext, the song and the
//! two drum sounds decoded by the browser into buffers, a source node per play. The song's
//! position is read from the context's clock, which the chart clock then follows.

use std::cell::RefCell;
use std::rc::Rc;

use anyhow::{Result, anyhow};
use js_sys::{ArrayBuffer, Uint8Array};
use wasm_bindgen_futures::{JsFuture, spawn_local};
use web_sys::{AudioBuffer, AudioBufferSourceNode, AudioContext, AudioContextState, GainNode};

use crate::skin;

type Slot = Rc<RefCell<Option<Result<AudioBuffer, String>>>>;

pub struct Audio {
    context: AudioContext,
    song_gain: GainNode,
    drum_gain: GainNode,
    song: Slot,
    /// Whether the song's decoding has been reported (song_loaded).
    reported: bool,
    /// In the order of skin::SOUNDS.
    effects: Vec<Slot>,
    /// The song as it plays: its node, when it starts on the context's clock, and from where.
    playing: Option<(AudioBufferSourceNode, f64, f64)>,
    /// The song's playback rate; its pitch goes with it.
    rate: f64,
}

fn js_error(value: wasm_bindgen::JsValue) -> anyhow::Error {
    anyhow!("{value:?}")
}

/// The drum sounds of the checked-out skin, built into the page for now (see skin.rs).
macro_rules! skin_sound {
    ($name:literal) => {
        include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/../OurTaikoPlay/Assets/OurTaiko/DefaultSkin/Sounds/", $name)).as_slice()
    };
}

/// skin::SOUNDS, in its order.
const EFFECTS: [&[u8]; skin::SOUNDS.len()] = [
    skin_sound!("don.ogg"),
    skin_sound!("ka.ogg"),
    skin_sound!("balloon_pop.ogg"),
    skin_sound!("kusudama_pop.ogg"),
    skin_sound!("combo/50_1p.ogg"),
    skin_sound!("combo/100_1p.ogg"),
    skin_sound!("combo/200_1p.ogg"),
    skin_sound!("combo/300_1p.ogg"),
    skin_sound!("combo/400_1p.ogg"),
    skin_sound!("combo/500_1p.ogg"),
    skin_sound!("combo/600_1p.ogg"),
    skin_sound!("combo/700_1p.ogg"),
    skin_sound!("combo/800_1p.ogg"),
    skin_sound!("combo/900_1p.ogg"),
    skin_sound!("combo/1000_1p.ogg"),
];

impl Audio {
    /// `volume` scales everything: 0 (the page's `?mute`) keeps the whole path running silently.
    pub fn open(volume: f32, rate: f64) -> Result<Audio> {
        let context = AudioContext::new().map_err(js_error)?;
        let gain = |value: f32| -> Result<GainNode> {
            let node = context.create_gain().map_err(js_error)?;
            node.gain().set_value(value);
            node.connect_with_audio_node(&context.destination()).map_err(js_error)?;
            Ok(node)
        };
        let audio = Audio {
            song_gain: gain(volume)?,
            drum_gain: gain(volume)?,
            context,
            song: Slot::default(),
            reported: false,
            effects: EFFECTS.iter().map(|_| Slot::default()).collect(),
            playing: None,
            rate,
        };
        for (bytes, slot) in EFFECTS.iter().zip(&audio.effects) {
            audio.decode(Uint8Array::from(*bytes).buffer(), slot.clone());
        }
        Ok(audio)
    }

    /// The browser decodes the bytes on its own time; the result lands in `slot`.
    fn decode(&self, bytes: ArrayBuffer, slot: Slot) {
        *slot.borrow_mut() = None;
        let promise = self.context.decode_audio_data(&bytes);
        spawn_local(async move {
            let result = match promise {
                Ok(promise) => JsFuture::from(promise).await,
                Err(error) => Err(error),
            };
            *slot.borrow_mut() = Some(result.map(AudioBuffer::from).map_err(|error| format!("{error:?}")));
        });
    }

    /// Takes the song the host page handed over (its ArrayBuffer is used up by the decoding).
    pub fn load_song(&mut self, bytes: ArrayBuffer) {
        self.unload_song();
        self.decode(bytes, self.song.clone());
        self.reported = false;
    }

    pub fn unload_song(&mut self) {
        self.stop();
        // A new slot: a decoding still under way keeps the old one and is forgotten.
        self.song = Slot::default();
        self.reported = true;
    }

    /// Once, when the song has been decoded: its length in seconds, or why it could not be.
    pub fn song_loaded(&mut self) -> Option<Result<f64, String>> {
        if self.reported {
            return None;
        }
        let result = self.song.borrow().as_ref().map(|decoded| decoded.as_ref().map(AudioBuffer::duration).map_err(Clone::clone))?;
        self.reported = true;
        Some(result)
    }

    fn running(&self) -> bool {
        self.context.state() == AudioContextState::Running
    }

    /// Keeps the song in step with the chart clock: while the clock runs the song is scheduled
    /// on the context's clock (ahead of time during the lead-in), otherwise it is silent.
    pub fn sync(&mut self, time: f64, running: bool) {
        if !running || !self.running() {
            // A context still waiting for a key or a click cannot keep time: nothing is scheduled.
            if self.playing.is_some() {
                self.stop();
            }
            return;
        }
        if self.playing.is_some() {
            return;
        }
        let Some(Ok(buffer)) = self.song.borrow().clone() else { return };
        if time >= buffer.duration() {
            return;
        }
        let Ok(node) = self.context.create_buffer_source() else { return };
        node.set_buffer(Some(&buffer));
        node.playback_rate().set_value(self.rate as f32);
        if node.connect_with_audio_node(&self.song_gain).is_err() {
            return;
        }
        let now = self.context.current_time();
        // Before the song starts, the chart time left takes 1/rate as long on the context's clock.
        let (when, offset) = if time < 0.0 { (now - time / self.rate, 0.0) } else { (now, time) };
        if node.start_with_when_and_grain_offset(when, offset).is_ok() {
            self.playing = Some((node, when, offset));
        }
    }

    /// Another playback rate, from the next time the song is put in step.
    pub fn set_rate(&mut self, rate: f64) {
        self.stop();
        self.rate = rate;
    }

    pub fn stop(&mut self) {
        if let Some((node, ..)) = self.playing.take() {
            #[allow(deprecated)]
            let _ = node.stop();
            let _ = node.disconnect();
        }
    }

    /// The song's position in seconds once it has started sounding, on the context's clock.
    pub fn position(&self) -> Option<f64> {
        let (_, when, offset) = self.playing.as_ref()?;
        let now = self.context.current_time();
        (self.running() && now >= *when).then(|| offset + (now - when) * self.rate)
    }

    /// Plays one of skin::SOUNDS.
    pub fn play(&self, sound: usize) {
        let Some(Ok(buffer)) = self.effects[sound].borrow().clone() else { return };
        if !self.running() {
            return;
        }
        if let Ok(node) = self.context.create_buffer_source() {
            node.set_buffer(Some(&buffer));
            if node.connect_with_audio_node(&self.drum_gain).is_ok() {
                let _ = node.start();
            }
        }
    }

    /// The hit sounds' volume, 0–1, on top of the page's own.
    pub fn set_drum_volume(&self, volume: f32) {
        let master = self.song_gain.gain().value();
        self.drum_gain.gain().set_value(master * volume);
    }

    /// Whether the browser still holds the context.
    pub fn waiting(&self) -> bool {
        !self.running()
    }

    /// A browser holds the context until a key or a click: asked for at each one.
    pub fn wake(&self) {
        if !self.running() {
            let _ = self.context.resume();
        }
    }
}

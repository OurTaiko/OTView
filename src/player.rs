//! The player's view: the chart being played (a `Stage`), the chart clock, what is drawn each
//! frame, and the frame times. The desktop starts it with a chart from the command line; in a
//! browser the host page loads one through the bridge.

use std::cell::RefCell;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Duration;

use gpui::{
    App, Bounds, Context, Corners, FocusHandle, Hsla, KeyDownEvent, Pixels, RenderImage, SharedString, TextAlign, TextRun, Window, canvas, div, fill, point,
    prelude::*, px, rgb, rgba, size,
    Rgba,
};
use ourtaiko_play::{Face, Judgment, Loaded, PlaySession};
use ourtaiko_tja::TjaError;
use ourtaiko_tja::scoring::ShinuchiScoring;
use ourtaiko_tja::scroll::{self, MEASURE_WIDTH, ScrollClockTimeline};
use ourtaiko_tja::{BranchRoute, NoteKind, TaikoChart};
// std's Instant is not there in a browser; web-time's is std's own on every other target.
use web_time::Instant;

use crate::Options;
use crate::audio::Audio;
use crate::backdrop::{Backdrop, Follow, Painted};
#[cfg(target_family = "wasm")]
use crate::bridge;
use crate::effects::{ARC_SECONDS, Effects, arc, ball, cells, curve, stretch};
use crate::skin::{self, Picture, Rect, Skin};

/// The 1920×1080 design the game is laid out in; the window shows it scaled, letterboxed.
const DESIGN_W: f32 = 1920.0;
const DESIGN_H: f32 = 1080.0;
/// The lane as the game lays it out (its NoteLane and LaneHud prefabs, NoteLaneRenderer): the
/// lane's strip, the part of it notes and bar lines run in, and the judge's home in it.
const JUDGE_X: f32 = 618.0;
const LANE_TOP: f32 = 276.0;
const LANE_HEIGHT: f32 = 264.0;
const JUDGE_Y: f32 = LANE_TOP + 110.0;
const LANE_LEFT: f32 = 498.0;
const NOTE_SIZE: f32 = 192.0;
/// A note's text is centred this far under the note (moji y 209 against the notes' 14).
const MOJI_DROP: f32 = 209.0 - 14.0 + 24.0 - NOTE_SIZE / 2.0;
/// The soul gauge: 50 cells of 21 px from x 738.
const GAUGE_CELLS: i32 = 50;
const GAUGE_CELL: f32 = 21.0;
const GAUGE_LEFT: f32 = 738.0;
/// How long a struck drum half stays lit.
const DRUM_FLASH: Duration = Duration::from_millis(120);
const NOTES: &str = "notes/notes_atlas.png";
/// The on-screen drum for touch and mouse (the game's DrumPad): half a drum at the bottom edge.
/// Inside its ellipse is don and everywhere else ka, left and right of the middle.
const PAD_RADII: (f32, f32) = (0.262 * DESIGN_W, 0.242 * DESIGN_W);
const PAD: &str = "../global/overlay/touch_drum.png";
/// Starts and pauses the play, where the game has it: a phone has no space bar. A host page has
/// controls of its own. A finger may miss the picture by a little.
const BUTTON: Rect = Rect { x: 24.0, y: 0.0, w: 72.0, h: 72.0 };
const BUTTON_REACH: f32 = 24.0;
/// Seconds of chart time before the audio starts.
pub const LEAD_IN: f64 = 2.0;
/// The play is over this long after the last note (the game's SongEnd).
const END_AFTER: f64 = 2.0;
/// Past this, the audio is put back on the chart clock instead of the clock following it.
const RESYNC: f64 = 0.1;

/// One thing to draw, in design units.
enum Draw {
    Fill { rect: Rect, color: Hsla },
    Sprite { image: Arc<RenderImage>, image_size: (f32, f32), source: Rect, rect: Rect, alpha: f32 },
    /// One line, its box `y` to `y` + 1.2 × `size`; outlined, it is read on any background.
    Text { text: SharedString, x: f32, y: f32, size: f32, color: Hsla, outlined: bool },
    /// The song's name and what is under it: to the left of `right`, in the game's title font,
    /// no wider than `width`.
    Title { text: SharedString, right: f32, middle: f32, size: f32, width: f32 },
}

impl From<Painted> for Draw {
    fn from(Painted { image, image_size, source, rect, alpha }: Painted) -> Draw {
        Draw::Sprite { image, image_size, source, rect, alpha }
    }
}

impl Draw {
    /// The same picture drawn this opaque, in place of as it is.
    fn faded(mut self, opacity: f32) -> Draw {
        if let Draw::Sprite { alpha, .. } = &mut self {
            *alpha = opacity;
        }
        self
    }

    /// gpui gives a picture no opacity of its own, only an element's: what is drawn this opaque
    /// goes into an element for it (in steps, so that few are needed).
    fn layer(&self) -> u8 {
        if let Draw::Sprite { alpha, .. } = self { (alpha * 32.0).round().clamp(0.0, 32.0) as u8 } else { 32 }
    }
}

#[derive(Default)]
pub struct Series(Vec<f32>);

impl Series {
    fn push(&mut self, duration: Duration) {
        self.0.push(duration.as_secs_f32() * 1000.0);
    }

    /// Mean, median, 95th and 99th percentile and maximum, in milliseconds.
    fn summary(&self) -> Option<[f32; 5]> {
        if self.0.is_empty() {
            return None;
        }
        let mut sorted = self.0.clone();
        sorted.sort_by(f32::total_cmp);
        let at = |q: f32| sorted[((sorted.len() - 1) as f32 * q).round() as usize];
        Some([sorted.iter().sum::<f32>() / sorted.len() as f32, at(0.5), at(0.95), at(0.99), at(1.0)])
    }

    fn line(&self) -> String {
        match self.summary() {
            None => "no samples".into(),
            Some([mean, p50, p95, p99, max]) => format!("mean {mean:.3}  p50 {p50:.3}  p95 {p95:.3}  p99 {p99:.3}  max {max:.3}"),
        }
    }

    fn recent(&self) -> f32 {
        let tail = &self.0[self.0.len().saturating_sub(120)..];
        if tail.is_empty() { 0.0 } else { tail.iter().sum::<f32>() / tail.len() as f32 }
    }
}

/// What a frame costs, as far as the app can see it: the time between frames, the time this
/// view takes to update the play and list what to draw, and the time gpui's paint calls take.
/// The GPU's own time and the presentation are not visible from here.
#[derive(Default)]
struct FrameStats {
    last: Option<Instant>,
    interval: Series,
    /// The same intervals, apart by whether the window was the active one when the frame came.
    interval_active: Series,
    interval_inactive: Series,
    update: Series,
    paint: Rc<RefCell<Series>>,
    draws: usize,
}

/// The chart clock: seconds from the audio's start. It runs on the system's clock and is
/// nudged toward the song's position while the song plays.
struct Clock {
    base: f64,
    /// When `base` was read; None while paused.
    anchor: Option<Instant>,
    /// Chart seconds a second of real time (the playback speed).
    rate: f64,
}

impl Clock {
    fn time(&self) -> f64 {
        self.base + self.anchor.map_or(0.0, |anchor| anchor.elapsed().as_secs_f64() * self.rate)
    }

    fn running(&self) -> bool {
        self.anchor.is_some()
    }

    fn set(&mut self, time: f64, running: bool) {
        self.base = time;
        self.anchor = running.then(Instant::now);
    }

    fn nudge(&mut self, seconds: f64) {
        self.base += seconds;
    }
}

/// A chart loaded and being played.
struct Stage {
    chart: TaikoChart,
    scoring: ShinuchiScoring,
    session: PlaySession,
    clocks: ScrollClockTimeline,
    title: SharedString,
    subtitle: SharedString,
    /// The chart's content hash, as TJAParser gives it.
    hash: String,
    /// The route every branch is played on; None judges the chart's conditions.
    route: Option<BranchRoute>,
    /// What the play is opened from again when it starts over.
    parsed: Loaded,
    auto: bool,
    /// A recorded play is being shown: its presses strike the drum, the keys do not.
    replay: bool,
    rate: f64,
    /// Where the attempt starts from, in chart seconds: the chart's beginning, or the measure practice chose.
    start: Option<f64>,
    /// The first note that may still be drawn.
    draw_from: usize,
    judged: Option<(Judgment, Instant)>,
    /// How early or late the last judged press was, in real milliseconds, and when it was shown.
    timing: Option<(f64, Instant)>,
    /// When each half of the drum was last struck: don left, don right, ka left, ka right.
    struck: [Option<Instant>; 4],
    /// The hand autoplay strikes with next.
    right_hand: bool,
    effects: Effects,
    /// Whether the rim was struck last: a roll's flying notes take its colour.
    last_ka: bool,
}

impl Stage {
    fn new(parsed: Loaded, route: Option<BranchRoute>, auto: bool, rate: f64) -> Result<Stage, TjaError> {
        let chart = parsed.chart.clone();
        // A recorded play follows the chart's own branch conditions, as it was played.
        let replay = parsed.record.is_some();
        let route = if replay { None } else { route };
        let mut session = parsed.play(route, rate)?;
        // Nothing is judged this early; the play answers with what the lane shows before it starts.
        session.advance(-LEAD_IN, false);
        Ok(Stage {
            effects: Effects::at_rest(&session),
            last_ka: false,
            clocks: ScrollClockTimeline::new(&chart),
            title: chart.title.clone().into(),
            subtitle: chart.subtitle.trim_start_matches("--").trim_start_matches("++").to_string().into(),
            session,
            scoring: parsed.scoring.clone(),
            hash: parsed.hash.clone(),
            chart,
            route,
            parsed,
            auto: auto && !replay,
            replay,
            rate,
            start: None,
            draw_from: 0,
            judged: None,
            timing: None,
            struck: [None; 4],
            right_hand: false,
        })
    }

    /// The same chart from its start, with nothing judged.
    fn rewind(&mut self, paused_at_start: bool) {
        let session = match self.start {
            Some(start) => self.parsed.practice(start, self.route, self.rate),
            None => self.parsed.play(self.route, self.rate),
        };
        match session {
            Ok(session) => self.session = session,
            Err(error) => say!("the play could not start over: {error}"),
        }
        // Up to where the lead-in starts, or to the measure itself while it is only being looked
        // at: nothing for a play from the beginning; a recorded play shown from a measure is
        // judged up to there, without sounds or effects.
        let lead_in = if paused_at_start { 0.0 } else { LEAD_IN * self.rate };
        self.session.advance(self.start.map_or(-LEAD_IN, |start| start - lead_in), false);
        self.session.presses.clear();
        self.draw_from = 0;
        self.judged = None;
        self.timing = None;
        self.struck = [None; 4];
        self.effects = Effects::at_rest(&self.session);
    }

    /// The times of the bar lines on the route played: the places practice can start from.
    fn measures(&self) -> Vec<f64> {
        let mut times: Vec<f64> = self.chart.bars.iter().filter(|bar| self.session.is_shown(bar)).map(|bar| bar.time).collect();
        times.sort_by(f64::total_cmp);
        times.dedup();
        times
    }

    /// What a step judged, for the judgment's text, the long notes' counters and the effects.
    fn show(&mut self, judged: &[ourtaiko_play::Judged], time: f64) {
        for event in judged {
            self.effects.judge(event, &self.chart, &self.session, time, self.last_ka);
            if event.judgment == Judgment::Roll {
                // (Counted by the effects.)
            } else if !event.missed {
                // (A note nobody hit says nothing.)
                self.judged = Some((event.judgment, Instant::now()));
            }
            // Chart milliseconds over the rate are the milliseconds the player was off by.
            if let Some(offset) = event.offset_ms {
                self.timing = Some((offset / self.rate, Instant::now()));
            }
        }
        self.effects.follow(&self.session, time);
    }

    /// The play ends END_AFTER seconds after the last note, whatever #END or the audio says.
    fn end_time(&self) -> f64 {
        self.chart.notes.iter().map(|n| n.end_time.max(n.time)).fold(0.0, f64::max) + END_AFTER
    }
}

pub struct Player {
    options: Options,
    skin: Skin,
    pub backdrop: Backdrop,
    /// Whether the numbers about frames and the play are on screen (the I key, `--info`).
    info: bool,
    /// Whether every picture has been sent to the GPU.
    pub warmed: bool,
    /// Whether the title's font is there: a page fetches it.
    pub title_font: bool,
    audio: Option<Audio>,
    stage: Option<Stage>,
    clock: Clock,
    pub focus: FocusHandle,
    stats: FrameStats,
    opened: Instant,
    refresh: Option<Duration>,
    /// The song's position less the chart clock, in seconds, as last read.
    drift: Option<f64>,
    reported: bool,
    /// Where the design was last painted in the window (left, top, scale), for placing a pointer.
    layout: Rc<std::cell::Cell<(f32, f32, f32)>>,
    /// While paused: the measure the arrow keys moved to, which the play then starts from.
    browsing: bool,
    /// The hit sounds' volume, 0–100, as the bridge's setDrumVolume sets it.
    #[cfg(target_family = "wasm")]
    drum_volume: f32,
    /// A chart the bridge handed over whose audio is still being decoded.
    #[cfg(target_family = "wasm")]
    loading: Option<(Loaded, bool)>,
}

impl Player {
    pub fn new(options: Options, skin: Skin, audio: Option<Audio>, cx: &mut Context<Player>) -> Player {
        // A measured run ends by the clock, not by a frame: a window that is covered gets none.
        if let Some(seconds) = options.bench {
            cx.spawn(async move |player, cx| {
                cx.background_executor().timer(Duration::from_secs_f64(seconds)).await;
                let _ = player.update(cx, |player, cx| {
                    player.report();
                    cx.quit();
                });
            })
            .detach();
        }
        let speed = options.speed;
        Player {
            info: options.info,
            options,
            skin,
            backdrop: Backdrop::default(),
            warmed: false,
            title_font: cfg!(not(target_family = "wasm")),
            audio,
            stage: None,
            clock: Clock { base: -LEAD_IN, anchor: None, rate: speed },
            focus: cx.focus_handle(),
            stats: FrameStats::default(),
            opened: Instant::now(),
            refresh: None,
            drift: None,
            reported: false,
            layout: Rc::default(),
            browsing: false,
            #[cfg(target_family = "wasm")]
            drum_volume: 100.0,
            #[cfg(target_family = "wasm")]
            loading: None,
        }
    }

    /// Puts a chart on, at the start of its lead-in.
    pub fn open(&mut self, chart: Loaded, auto: bool, running: bool) -> Result<(), TjaError> {
        if chart.chart.notes.iter().any(|note| note.kind == NoteKind::Kusudama)
        {
            self.warmed = false;
            if let Err(error) = self.skin.load_ball() {
                say!("{error:#}");
            }
        }
        self.stage = Some(Stage::new(chart, self.options.route, auto, self.options.speed)?);
        self.rewind(running);
        Ok(())
    }

    /// The attempt from its start again: the chart's beginning, or the measure practice chose,
    /// with at least LEAD_IN seconds of real time before it whatever the speed.
    fn rewind(&mut self, running: bool) {
        let mut from = -LEAD_IN;
        if let Some(stage) = &mut self.stage {
            stage.rewind(false);
            if let Some(start) = stage.start {
                from = start - LEAD_IN * stage.rate;
            }
        }
        if let Some(audio) = &mut self.audio {
            audio.stop();
        }
        self.clock.set(from, running);
        self.backdrop.restart();
        self.drift = None;
        self.browsing = false;
    }

    /// Practice, while paused: the lane shows another measure, which the play will start from.
    fn browse(&mut self, step: isize) {
        let Some(stage) = &mut self.stage else { return };
        let measures = stage.measures();
        if measures.is_empty() {
            return;
        }
        let here = if self.browsing { stage.start.unwrap_or(0.0) } else { self.clock.time() };
        // The measure being shown: the last one at or before the time on screen.
        let current = measures.iter().rposition(|time| *time <= here + 1e-6).unwrap_or(0) as isize;
        // The first press back from the middle of a measure goes to that measure's own start.
        let stay = !self.browsing && step < 0 && here > measures[current as usize] + 1e-3;
        let next = (current + if stay { 0 } else { step }).clamp(0, measures.len() as isize - 1) as usize;
        stage.start = Some(measures[next]);
        stage.rewind(true);
        if let Some(audio) = &mut self.audio {
            audio.stop();
        }
        self.clock.set(measures[next], false);
        self.drift = None;
        self.browsing = true;
    }

    /// Practice, while paused: another speed (0.1–3) or another fixed route for the next start.
    fn retune(&mut self, speed: f64, route: Option<BranchRoute>) {
        let Some(stage) = &mut self.stage else { return };
        let speed = ((stage.rate + speed) * 10.0).round().clamp(1.0, 30.0) / 10.0;
        stage.rate = speed;
        self.options.speed = speed;
        self.clock.rate = speed;
        if let Some(route) = route.filter(|_| !stage.replay) {
            stage.route = Some(route);
            self.options.route = Some(route);
        }
        if let Some(audio) = &mut self.audio {
            audio.set_rate(speed);
        }
        // The lane is drawn anew where it stands, as the start of the next attempt.
        if self.browsing {
            if let Some(stage) = &mut self.stage {
                stage.rewind(true);
            }
        } else {
            self.browse(0);
        }
    }

    fn set_running(&mut self, running: bool) {
        if self.stage.is_none() || self.clock.running() == running {
            return;
        }
        self.clock.set(self.clock.time(), running);
        if !running && let Some(audio) = &mut self.audio {
            audio.stop();
        }
    }

    fn key_down(&mut self, event: &KeyDownEvent, _window: &mut Window, cx: &mut Context<Self>) {
        if let Some(audio) = &self.audio {
            audio.wake();
        }
        let (ka, right) = match event.keystroke.key.as_str() {
            "escape" => {
                // The desktop leaves; a page pauses, as the game's embedded player does.
                if cfg!(target_family = "wasm") {
                    self.set_running(false);
                } else {
                    self.report();
                    cx.quit();
                }
                return;
            }
            // (Not Enter: in a browser one press of it started the play and paused it at once, as if it came twice.)
            "space" if !event.is_held => {
                self.toggle();
                return;
            }
            // Practice, while paused: the measure, the speed and the route of the next attempt.
            key @ ("left" | "right" | "up" | "down" | "1" | "2" | "3") => {
                if self.options.bench.is_none() && !self.clock.running() {
                    match key {
                        "left" => self.browse(-1),
                        "right" => self.browse(1),
                        "up" => self.retune(0.1, None),
                        "down" => self.retune(-0.1, None),
                        "1" => self.retune(0.0, Some(BranchRoute::Normal)),
                        "2" => self.retune(0.0, Some(BranchRoute::Expert)),
                        _ => self.retune(0.0, Some(BranchRoute::Master)),
                    }
                    cx.notify();
                }
                return;
            }
            "i" if !event.is_held => {
                self.info = !self.info;
                cx.notify();
                return;
            }
            "r" if !event.is_held => {
                self.rewind(true);
                return;
            }
            "f" => (false, false),
            "j" => (false, true),
            "d" => (true, false),
            "k" => (true, true),
            _ => return,
        };
        if event.is_held {
            return;
        }
        self.strike(ka, right);
        cx.notify();
    }

    /// A press of the drum, from a key or a pad: judged at the time it reaches the view (gpui
    /// gives events no time of their own).
    fn strike(&mut self, ka: bool, right: bool) {
        let Some(stage) = &mut self.stage else { return };
        if stage.auto || stage.replay || !self.clock.running() {
            return;
        }
        let time = self.clock.time();
        let (_, judged) = stage.session.hit(ka, time);
        stage.last_ka = ka;
        stage.struck[usize::from(ka) * 2 + usize::from(right)] = Some(Instant::now());
        stage.show(&judged, time);
        if stage.effects.take_rolled() > 0 {
            self.backdrop.throw();
        }
        self.sound_strike(ka, &judged);
    }

    /// The drum's sound, and what else a step makes heard: a balloon or the kusudama bursting,
    /// the combo called out.
    fn sound_strike(&mut self, ka: bool, judged: &[ourtaiko_play::Judged]) {
        if let Some(audio) = &self.audio {
            audio.play(if ka { skin::KA } else { skin::DON });
        }
        self.sound_results(judged);
    }

    fn sound_results(&mut self, judged: &[ourtaiko_play::Judged]) {
        let (Some(audio), Some(stage)) = (&self.audio, &mut self.stage) else { return };
        for event in judged.iter().filter(|event| event.judgment == Judgment::Roll) {
            let note = &stage.chart.notes[event.note];
            if note.is_balloon() && stage.session.long_hits[event.note] == note.balloon_hits {
                audio.play(if note.kind == NoteKind::Kusudama { skin::KUSUDAMA_POP } else { skin::BALLOON_POP });
            }
        }
        if let Some(voice) = stage.effects.unheard.take().and_then(skin::combo_voice) {
            audio.play(voice);
        }
    }

    fn pointer_down(&mut self, event: &gpui::MouseDownEvent, cx: &mut Context<Self>) {
        self.press_at(event.position.x.into(), event.position.y.into(), cx);
    }

    pub fn wake_audio(&self) {
        if let Some(audio) = &self.audio {
            audio.wake();
        }
    }

    /// Whether the page shows its own start and pause button.
    fn has_button(&self) -> bool {
        #[cfg(target_family = "wasm")]
        return !bridge::embedded();
        #[cfg(not(target_family = "wasm"))]
        self.options.bench.is_none()
    }

    /// A click or a finger at a place in the window: the button, or a press of the drum.
    pub fn press_at(&mut self, x: f32, y: f32, cx: &mut Context<Self>) {
        self.wake_audio();
        let (left, top, scale) = self.layout.get();
        if scale <= 0.0 {
            return;
        }
        let (x, y) = ((x - left) / scale, (y - top) / scale);
        let on = |from: f32, length: f32, at: f32| (from - BUTTON_REACH..from + length + BUTTON_REACH).contains(&at);
        if self.has_button() && on(BUTTON.x, BUTTON.w, x) && on(BUTTON.y, BUTTON.h, y) {
            self.toggle();
        } else {
            let (dx, dy) = ((x - DESIGN_W / 2.0) / PAD_RADII.0, (DESIGN_H - y) / PAD_RADII.1);
            self.strike(dx * dx + dy * dy > 1.0, dx >= 0.0);
        }
        cx.notify();
    }

    /// Pauses, or plays on; after the arrow keys chose a measure, the play starts from it, with its lead-in.
    fn toggle(&mut self) {
        if self.browsing { self.rewind(true) } else { self.set_running(!self.clock.running()) }
    }

    /// One frame of the play: the song kept in step, the notes judged, the end noticed.
    fn update(&mut self) -> f64 {
        let time = self.clock.time();
        let running = self.clock.running();
        let Some(stage) = &mut self.stage else { return time };
        if let Some(audio) = &mut self.audio {
            audio.sync(time, running);
            if running && let Some(position) = audio.position() {
                let drift = position - time;
                self.drift = Some(drift);
                // The clock follows the song a little each frame; far apart (the song was held
                // up, or sought), the song is started again where the clock is.
                if drift.abs() > RESYNC { audio.stop() } else { self.clock.nudge(drift * 0.02) }
            }
        }
        if !running {
            return time;
        }
        let judged = stage.session.advance(time, stage.auto);
        // A recorded play's presses, as they are judged.
        for (ka, right) in std::mem::take(&mut stage.session.presses) {
            stage.last_ka = ka;
            stage.struck[usize::from(ka) * 2 + usize::from(right)] = Some(Instant::now());
            if let Some(audio) = &self.audio {
                audio.play(if ka { skin::KA } else { skin::DON });
            }
        }
        stage.show(&judged, time);
        for event in &judged {
            if stage.auto && !event.missed {
                // Autoplay strikes with alternate hands.
                let ka = stage.chart.notes[event.note].is_ka();
                stage.struck[usize::from(ka) * 2 + usize::from(stage.right_hand)] = Some(Instant::now());
                stage.right_hand = !stage.right_hand;
                if let Some(audio) = &self.audio {
                    audio.play(if ka { skin::KA } else { skin::DON });
                }
            }
        }
        let over = time > stage.end_time();
        for _ in 0..stage.effects.take_rolled().min(1) {
            self.backdrop.throw();
        }
        self.sound_results(&judged);
        if over {
            self.finish();
        }
        time
    }

    /// The play reached its end: back to the start, paused, as the game's embedded player does.
    fn finish(&mut self) {
        #[cfg(target_family = "wasm")]
        if let Some(stage) = self.stage.as_ref().filter(|stage| stage.replay) {
            // A replay played to its end: the record judged again, for the page to set beside the stored score.
            let (s, timing) = (&stage.session, stage.session.summary());
            let summary = js_sys::Object::new();
            let number = |value: Option<f64>| value.map_or(wasm_bindgen::JsValue::NULL, Into::into);
            let fields: [(&str, wasm_bindgen::JsValue); 10] = [
                ("score", (s.score as f64).into()),
                ("good", s.good.into()),
                ("ok", s.ok.into()),
                ("bad", s.bad.into()),
                ("drumroll", s.rolls.into()),
                ("maxCombo", s.max_combo.into()),
                ("hits", timing.hits.into()),
                ("early", timing.early.into()),
                ("late", timing.late.into()),
                ("meanMs", number(timing.mean_ms)),
            ];
            for (key, value) in fields {
                let _ = js_sys::Reflect::set(&summary, &key.into(), &value);
            }
            let _ = js_sys::Reflect::set(&summary, &"deviationMs".into(), &number(timing.deviation_ms));
            bridge::emit("finished", &[("replay", summary.into())], None);
        } else if let Some(stage) = &self.stage {
            let s = &stage.session;
            bridge::emit(
                "finished",
                &[
                    ("good", s.good.into()),
                    ("ok", s.ok.into()),
                    ("bad", s.bad.into()),
                    ("drumroll", s.rolls.into()),
                    ("maxCombo", s.max_combo.into()),
                    ("gauge", s.gauge.into()),
                    ("clear", s.is_clear.into()),
                    ("score", (s.score as f64).into()),
                ],
                None,
            );
        }
        // A measured run stays where it ended, so its counts are the ones reported.
        if self.options.bench.is_some() {
            self.set_running(false);
            return;
        }
        // Back to the chart's first measure, whatever measure practice started from.
        if let Some(stage) = &mut self.stage {
            stage.start = None;
        }
        self.rewind(false);
    }

    /// A named sprite of a sheet at its own size.
    fn sprite(sheet: &Picture, name: &str, x: f32, y: f32) -> Option<Draw> {
        let source = sheet.sprite(name)?;
        Some(Self::part(sheet, source, Rect { x, y, w: source.w, h: source.h }))
    }

    fn part(picture: &Picture, source: Rect, rect: Rect) -> Draw {
        Draw::Sprite { image: picture.image.clone(), image_size: (picture.width, picture.height), source, rect, alpha: 1.0 }
    }

    fn picture(picture: &Picture, rect: Rect) -> Draw {
        Self::part(picture, picture.whole(), rect)
    }

    /// A picture of the skin at its own size.
    fn whole(&self, name: &str, x: f32, y: f32) -> Draw {
        let picture = self.skin.picture(name);
        Self::picture(picture, Rect { x, y, w: picture.width, h: picture.height })
    }

    /// A number in the digits of a sheet of ten: digit `i` of `n` has its left edge at `left(i, n)`.
    fn number(&self, sheet: &str, value: i64, left: impl Fn(f32, f32) -> f32, top: f32, size: (f32, f32), alpha: f32, out: &mut Vec<Draw>) {
        let sheet = self.skin.picture(sheet);
        let text = value.max(0).to_string();
        for (i, digit) in text.bytes().enumerate() {
            let rect = Rect { x: left(i as f32, text.len() as f32), y: top, w: size.0, h: size.1 };
            out.push(Self::part(sheet, sheet.cell((digit - b'0') as usize, 10, 10), rect).faded(alpha));
        }
    }

    /// Where a note is drawn: the judge plus its distance.
    fn place(judge: (f32, f32), distance: (f64, f64)) -> (f32, f32) {
        (judge.0 + distance.0 as f32, judge.1 + distance.1 as f32)
    }

    /// A note's sprites into `out`, and its text (the strip under the lane) into `moji`.
    #[allow(clippy::too_many_arguments)]
    fn note_draws(&self, stage: &Stage, index: usize, time: f64, judge: (f32, f32), face: Face, out: &mut Vec<Draw>, moji: &mut Vec<Draw>) {
        let note = &stage.chart.notes[index];
        let atlas = self.skin.picture(NOTES);
        let clocks = &stage.clocks;
        // Small notes rest with their mouths closed and big ones with them open; a note with no
        // angry face opens its mouth instead.
        let head = |name: &str, big: bool| {
            let other = match face {
                Face::Rest => None,
                Face::Closed => big.then_some("Alternate"),
                _ if big => None,
                Face::Angry => Some("Angry"),
                Face::Open => Some("Alternate"),
            };
            other.map(|other| format!("{name}{other}")).filter(|name| atlas.sprites.contains_key(name)).unwrap_or_else(|| match other {
                Some("Angry") if atlas.sprites.contains_key(&format!("{name}Alternate")) => format!("{name}Alternate"),
                _ => name.to_string(),
            })
        };
        let (x, y) = Self::place(judge, scroll::distance(note, time, clocks, MEASURE_WIDTH));
        let half = NOTE_SIZE / 2.0;
        let mut text = |x: f32| {
            let sheet = self.skin.picture("notes/moji.png");
            if note.moji >= 0
                && let Some(source) = sheet.sprite(&format!("Moji{}", note.moji))
            {
                moji.push(Self::part(sheet, source, Rect { x: x - source.w / 2.0, y: y + MOJI_DROP - source.h / 2.0, w: source.w, h: source.h }));
            }
        };
        if !note.is_long() {
            if !(-NOTE_SIZE..=DESIGN_W + NOTE_SIZE).contains(&x) {
                return;
            }
            let name = match note.kind {
                NoteKind::Don => "Note1",
                NoteKind::Ka => "Note2",
                NoteKind::BigDon => "Note3",
                NoteKind::BigKa => "Note4",
                NoteKind::Mine => "Note12",
                NoteKind::Kadon => "Note16",
                _ => return,
            };
            let big = matches!(note.kind, NoteKind::BigDon | NoteKind::BigKa | NoteKind::Kadon);
            out.extend(Self::sprite(atlas, &head(name, big), x - half, y - half));
            text(x);
            return;
        }
        let (tail_x, tail_y) = Self::place(judge, scroll::tail_distance(note, time, clocks, MEASURE_WIDTH));
        if x.min(tail_x) > DESIGN_W + NOTE_SIZE || x.max(tail_x) < -NOTE_SIZE * 2.0 {
            return;
        }
        if note.is_balloon() {
            // A balloon waits at the judge while it is being hit; its counter up, it has lost its
            // tail and its text. The kusudama's ball takes the place of its note.
            let x = if time >= note.time { judge.0 } else { x };
            let counted = [stage.effects.balloon, stage.effects.ball].iter().flatten().any(|long| long.note == index);
            if note.kind == NoteKind::Kusudama {
                if !counted {
                    out.extend(Self::sprite(atlas, "Note9", x - half, y - half));
                    text(x);
                }
                return;
            }
            // Its face is an eighth of its width left of the middle of both.
            let shift = NOTE_SIZE * 12.0 / 128.0;
            if !counted {
                out.extend(Self::sprite(atlas, "BalloonTail", x + half - shift, y - half));
                text(x);
            }
            out.extend(Self::sprite(atlas, &head("Note7", false), x - half - shift, y - half));
            return;
        }
        let big = note.kind == NoteKind::BigRoll;
        // The body between head and tail; a roll with a vertical SCROLL is drawn level here.
        if let Some(source) = atlas.sprite(if big { "RollBodyBig" } else { "RollBodySmall" })
            && tail_x > x
        {
            out.push(Self::part(atlas, source, Rect { x, y: y - half, w: tail_x - x, h: NOTE_SIZE }));
        }
        out.extend(Self::sprite(atlas, if big { "RollTailBig" } else { "RollTailSmall" }, tail_x, tail_y - half));
        out.extend(Self::sprite(atlas, &head(if big { "Note6" } else { "Note5" }, big), x - half, y - half));
        text(x);
    }

    /// The soul gauge over the lane, as the game's SoulGaugeView lays it out: the empty cells (a
    /// narrow picture whose three flat runs are stretched), red cells up to the clear cell, gold
    /// ones from it, the クリア mark and 魂.
    fn gauge_draws(&self, session: &PlaySession, effects: &Effects, time: f64, out: &mut Vec<Draw>) {
        let top = |up: f32| LANE_TOP - up;
        let clear_cell = (session.clear_threshold * GAUGE_CELLS as f64).round() as i32;
        let shift = (clear_cell - 30) as f32 * GAUGE_CELL;
        // Sprite columns from..to, and how wide they are drawn; the runs keep 8 columns each, of
        // which the middle ones are read so that the neighbours do not bleed in.
        let empty = self.skin.picture("gauge/1p_unfilled.png");
        let pieces = [(0.0, 18.0, 18.0), (20.0, 24.0, 597.0 + shift), (26.0, 55.0, 29.0), (57.0, 61.0, 418.0 - shift), (63.0, 65.0, 2.0), (67.0, 71.0, 136.0)];
        let mut x = 720.0;
        for (from, to, width) in pieces {
            out.push(Self::part(empty, Rect { x: from, y: 0.0, w: to - from, h: empty.height }, Rect { x, y: top(72.0), w: width, h: empty.height }));
            x += width;
        }
        let filled = cells(session);
        let cell_x = |cell: i32| GAUGE_LEFT + cell as f32 * GAUGE_CELL;
        // A cell just lit fades in over the empty one.
        let lighting = effects.cell.filter(|(cell, at)| *cell == filled && (0.0..0.45).contains(&(time - at)));
        let solid = if lighting.is_some() { filled - 1 } else { filled };
        for cell in 0..solid.min(clear_cell - 1) {
            out.push(self.whole("gauge/1p_bar.png", cell_x(cell), top(27.0)));
        }
        if session.is_clear && !(lighting.is_some() && filled == clear_cell) {
            out.push(self.whole("gauge/bar_clear_transition.png", cell_x(clear_cell - 1), top(63.0)));
        }
        for cell in clear_cell..solid {
            out.push(self.whole("gauge/bar_clear_top.png", cell_x(cell), top(60.0)));
            out.push(self.whole("gauge/bar_clear_bottom.png", cell_x(cell), top(26.0)));
        }
        // A full gauge is a rainbow: eight pictures of 75 ms, each fading into the next.
        if let Some(full) = effects.full_since {
            let t = (time - full).max(0.0);
            let sheet = self.skin.picture(match session.clear_threshold {
                line if line < 0.7 => "gauge/rainbow_easy.png",
                line if line < 0.8 => "gauge/rainbow_normal.png",
                _ => "gauge/rainbow_hard.png",
            });
            let shown = (t / 0.45).min(1.0) as f32;
            let (step, next) = ((t / 0.075) as u64, (t / 0.075).fract() as f32);
            let rect = Rect { x: 731.0, y: top(67.0), w: sheet.width, h: sheet.height / 8.0 };
            out.push(Self::part(sheet, sheet.cell((step % 8) as usize, 1, 8), rect).faded(shown));
            out.push(Self::part(sheet, sheet.cell(((step + 1) % 8) as usize, 1, 8), rect).faded(shown * next));
        }
        if let Some((cell, at)) = lighting {
            let (name, y) = match cell.cmp(&clear_cell) {
                std::cmp::Ordering::Less => ("gauge/1p_bar_fade.png", 27.0),
                std::cmp::Ordering::Equal => ("gauge/bar_clear_transition_fade.png", 60.0),
                std::cmp::Ordering::Greater => ("gauge/bar_clear_fade.png", 60.0),
            };
            out.push(self.whole(name, cell_x(cell - 1), top(y)).faded(((time - at) / 0.45) as f32));
        }
        // The cell dividers: full height from the clear cell on, only their lower part before it.
        let tick = self.skin.picture("gauge/tick.png");
        for cell in 0..=GAUGE_CELLS {
            let cut = if cell >= clear_cell { 0.0 } else { 33.0 };
            let source = Rect { x: 0.0, y: cut, w: tick.width, h: tick.height - cut };
            out.push(
                Self::part(tick, source, Rect { x: 732.0 + cell as f32 * GAUGE_CELL, y: top(60.0) + cut, w: tick.width, h: tick.height - cut }).faded(0.68),
            );
        }
        out.push(self.whole(if session.is_clear { "gauge/clear_ja.png" } else { "gauge/clear_dark_ja.png" }, 1350.0 + shift, top(74.0)));
        if session.is_gauge_full {
            let fire = self.skin.picture(&format!("gauge/tamashii_fire/{}.png", (time / 0.05).rem_euclid(8.0) as usize));
            let side = fire.width * 0.75;
            out.push(Self::picture(fire, Rect { x: 1877.0 - side / 2.0, y: top(73.0) - side / 2.0, w: side, h: side }));
        }
        out.push(self.whole(if session.is_clear { "gauge/tamashii.png" } else { "gauge/tamashii_dark.png" }, 1790.0, top(74.0)));
        if session.is_gauge_full && time.rem_euclid(0.2) < 0.1 {
            out.push(self.whole("gauge/tamashii_overlay.png", 1790.0, top(74.0)).faded(0.5));
        }
    }

    /// What is drawn over the lane's left end and above it: the cover with the difficulty, the
    /// drum, the combo and the score; the judgment; a long note's counter; the gauge.
    fn hud_draws(&self, stage: &Stage, time: f64, judge: (f32, f32), out: &mut Vec<Draw>) {
        let s = &stage.session;
        out.push(self.whole("lane/1p_lane_cover.png", 0.0, LANE_TOP));
        let icons = self.skin.picture("lane/lane_difficulty.png");
        if let Some(difficulty) = ourtaiko_tja::song_info::difficulty_of(&stage.chart.course) {
            out.extend(Self::sprite(icons, &format!("LaneDifficulty{difficulty}"), 29.0, LANE_TOP + 70.0));
        }
        out.push(self.whole("lane/drum.png", 262.0, LANE_TOP - 18.0));
        let halves = ["lane/drum_don.png", "lane/drum_don.png#mirrored", "lane/drum_kat.png", "lane/drum_kat.png#mirrored"];
        for (half, struck) in halves.iter().zip(stage.struck) {
            if struck.is_some_and(|at| at.elapsed() < DRUM_FLASH) {
                out.push(self.whole(half, 262.0, LANE_TOP - 18.0));
            }
        }
        // The combo on the drum, from 10: white, then another sheet from 50 and from 100.
        if s.combo >= 10 {
            let (sheet, caption) = match s.combo {
                100.. => ("combo/counter_gold.png", "combo/combo_100_ja.png"),
                50.. => ("combo/counter_100.png", "combo/combo_ja.png"),
                _ => ("combo/counter.png", "combo/combo_ja.png"),
            };
            // A changed number's digits grow upwards and settle.
            let grown = since(stage.effects.combo_changed).map_or(0.0, stretch);
            self.number(sheet, s.combo.into(), |i, n| 401.0 - n * 26.0 + i * 52.0 - 6.0, LANE_TOP + 58.0 - grown, (64.0, 80.0 + grown), 1.0, out);
            out.push(self.whole(caption, 320.0, LANE_TOP + 136.0));
            if s.combo >= 100 {
                // Three rows of gleams rise and fade over the digits, one after another (ComboGlimmer.anim).
                let gleam = self.skin.picture("combo/gleam.png");
                for (row, (x, y)) in [(17.5, 0.0), (-20.0, 30.0), (55.0, 30.0)].into_iter().enumerate() {
                    let t = (time - row as f64 / 6.0).rem_euclid(0.5) as f32;
                    let alpha = curve(&[(0.086, 1.0), (0.25, 0.0)], t);
                    for across in [0.0, 52.0, 104.0] {
                        let rect = Rect { x: 320.0 + x + across, y: LANE_TOP + 39.0 + y - t * 60.0, w: gleam.width, h: gleam.height };
                        out.push(Self::picture(gleam, rect).faded(alpha));
                    }
                }
            }
        }
        out.push(self.whole("lane/lane_score_cover.png", 0.0, LANE_TOP + 12.0));
        let grown = since(stage.effects.score_changed).map_or(0.0, stretch);
        let digit = |i: f32, n: f32| 255.0 - n * 30.0 + i * 30.0;
        self.number("lane/score_number.png", s.score, digit, LANE_TOP + 5.5 - grown, (56.0, 64.0 + grown), 1.0, out);
        // The points just added, over the score: in from the right, then up and out (ScoreAddition.anim).
        for (points, at) in &stage.effects.additions {
            let t = at.elapsed().as_secs_f32();
            let alpha = curve(&[(0.0, 0.0), (0.05, 1.0), (0.3667, 1.0), (0.4467, 0.0)], t);
            let across = curve(&[(0.0, 30.0), (0.08, 0.0)], t);
            let up = curve(&[(0.2794, -58.5), (0.3454, -61.5), (0.3667, -61.5), (0.4467, -76.5)], t);
            self.number("lane/score_number.png#added", *points, |i, n| digit(i, n) + across, LANE_TOP + 5.5 + up, (56.0, 64.0), alpha, out);
        }

        if let Some((judgment, at)) = stage.judged
            && at.elapsed() < Duration::from_millis(250)
        {
            let picture = self.skin.picture(match judgment {
                Judgment::Good => "hit_effect/judge_good.png",
                Judgment::Ok => "hit_effect/judge_ok.png",
                _ => "hit_effect/judge_bad.png",
            });
            // Standing on the judge's frame, it stretches upwards as the numbers do (a 40th of
            // the stretch on an 80 px picture) and fades (JudgmentFade.anim).
            let t = at.elapsed().as_secs_f32();
            let height = picture.height * (1.0 + stretch(t) / 80.0);
            let rect = Rect { x: judge.0 - picture.width / 2.0, y: judge.1 - 90.0 - height, w: picture.width, h: height };
            out.push(Self::picture(picture, rect).faded(1.0 - t / 0.25));
        }

        // A drumroll's hits so far, in a fan over the drum; it goes a while after the last one.
        if let Some(roll) = stage.effects.roll
            && (0.0..2.698).contains(&(time - roll.last))
        {
            let t = (time - roll.last) as f32;
            let (grown, alpha) = (stretch(t), curve(&[(2.532, 1.0), (2.698, 0.0)], t));
            let hits = s.long_hits[roll.note].into();
            out.push(self.whole("drumroll_counter/bubble.png", 296.0, LANE_TOP - 271.0).faded(alpha));
            let left = |i: f32, n: f32| 520.0 - n * 40.0 + i * 80.0;
            self.number("drumroll_counter/counter.png", hits, left, LANE_TOP - 215.0 - grown, (96.0, 112.0 + grown), alpha, out);
        }
        // The hits a balloon still needs over its body, which swells with each sixth of them and bursts.
        if let Some(balloon) = stage.effects.balloon {
            let (note, t) = (&stage.chart.notes[balloon.note], (time - balloon.last) as f32);
            let shown = if balloon.popped.is_some() { t < 0.166 } else { time <= note.end_time };
            if shown && t >= 0.0 {
                let (dx, dy) = (judge.0 - JUDGE_X, judge.1 - JUDGE_Y);
                let hits = s.long_hits[balloon.note];
                let body = self.skin.picture("balloon/pop.png");
                let (frame, alpha) = match balloon.popped {
                    Some(_) => (7, 1.0 - t / 0.166),
                    None => ([0, 2, 3, 4, 5, 6][(hits * 6 / note.balloon_hits.max(1)).clamp(0, 5) as usize], 1.0),
                };
                let rect = Rect { x: 645.0 + dx, y: LANE_TOP - 81.0 + dy, w: 384.0, h: 360.0 };
                out.push(Self::part(body, body.cell(frame, 3, 9), rect).faded(alpha));
                out.push(self.whole("balloon/bubble.png", 589.0 + dx, LANE_TOP - 253.0 + dy).faded(alpha));
                let grown = stretch(t);
                let left = |i: f32, n: f32| 723.0 + dx - n * 32.0 + i * 64.0;
                let top = LANE_TOP - 180.0 + dy - grown;
                self.number("drumroll_counter/counter.png", (note.balloon_hits - hits).into(), left, top, (77.0, 90.0 + grown), alpha, out);
            }
        }
        // The combo called out on a scroll, at 50 and at each hundred (ComboAnnounceView).
        if let Some((combo, at)) = stage.effects.called
            && (0.0..1.7667).contains(&(time - at))
        {
            let alpha = curve(&[(0.0, 0.0), (0.1, 1.0), (1.6667, 1.0), (1.7667, 0.0)], (time - at) as f32);
            out.push(self.whole("combo/announce_bg_1p.png", 642.0 - 280.0, LANE_TOP - 144.0 - 120.0).faded(alpha));
            let count = combo.to_string();
            let n = count.len() as f32;
            let (scale, pitch, first, text_x) = match count.len() {
                0..=3 => (1.0, 64.0, 204.0 - 32.0 * (n - 1.0), 392.0),
                4 => (0.85, 54.0, 134.0, 398.0),
                _ => (0.85 * 4.0 / n, 54.0 * 4.0 / n, 296.0 - 54.0 * 4.0 / n * (n - 1.0), 398.0),
            };
            let (x, y) = (362.0, LANE_TOP - 196.0);
            let digits = self.skin.picture("combo/announce_digit_1p.png");
            for (i, digit) in count.bytes().enumerate() {
                let rect = Rect { x: x + first + pitch * i as f32 - 52.0 * scale, y, w: 104.0 * scale, h: 104.0 };
                out.push(Self::part(digits, digits.cell((digit - b'0') as usize, 1, 10), rect).faded(alpha));
            }
            let caption = self.skin.picture("combo/announce_text.png");
            let rect = Rect { x: x + text_x - 84.0 * scale, y: y + 59.0, w: caption.width * scale, h: caption.height };
            out.push(Self::picture(caption, rect).faded(alpha));
        }
        // How early or late the last press was, over the drum (the game's TimingFeedback); autoplay is never off.
        if let Some((offset, at)) = stage.timing.filter(|_| !stage.auto)
            && at.elapsed() < Duration::from_millis(450)
        {
            let color: Hsla = if offset < 0.0 { rgb(0x379bff).into() } else { rgb(0xff4b41).into() };
            let text = format!("{}{:.0}ms", if offset < 0.0 { "-" } else { "+" }, offset.abs());
            out.push(Draw::Text { text: text.into(), x: 356.0, y: LANE_TOP - 59.0, size: 38.0, color, outlined: true });
        }
        // Over the drum, whether a branch went to a better route or a worse one.
        if let Some((before, at)) = stage.effects.branch_changed
            && (0.0..1.392).contains(&(time - at))
        {
            let t = (time - at) as f32;
            let badge = self.skin.picture(if s.current_branch as u8 > before as u8 { "branch/level_up.png" } else { "branch/level_down.png" });
            let scale = curve(&[(0.0, 1.0), (0.116, 1.2), (0.232, 1.0)], t);
            let alpha = curve(&[(0.0, 0.0), (0.116, 1.0), (1.276, 1.0), (1.392, 0.0)], t);
            let (w, h) = (264.0 * scale, 84.0 * scale);
            out.push(Self::picture(badge, Rect { x: 376.5 - w / 2.0, y: LANE_TOP - 42.0 - h / 2.0, w, h }).faded(alpha));
        }
        // The on-screen drum, where the keyboard would play: pressed, it gives a little (DrumSqueeze.anim).
        if !stage.auto && !stage.replay {
            let pressed = stage.struck.iter().flatten().map(|at| at.elapsed().as_secs_f32()).fold(1.0, f32::min);
            let scale = curve(&[(0.0, 1.0), (0.07, 0.95), (0.14, 1.0)], pressed);
            let (w, h) = (DESIGN_W * scale, DESIGN_H * scale);
            out.push(Self::picture(self.skin.picture(PAD), Rect { x: (DESIGN_W - w) / 2.0, y: DESIGN_H - h, w, h }).faded(0.5));
        }
        self.gauge_draws(s, &stage.effects, time, out);
        // Hit notes on their way to the soul, later ones on top, and the burst where one landed
        // (GaugeHitEffect.anim: yellow, orange, red while it grows and fades).
        let atlas = self.skin.picture(NOTES);
        let half = NOTE_SIZE / 2.0;
        for note in &stage.effects.flying {
            let (x, y) = arc(((time - note.start) / ARC_SECONDS).clamp(0.0, 1.0), note.shift);
            out.extend(Self::sprite(atlas, note.sprite, x - half, LANE_TOP + y - half));
        }
        if let Some((sprite, at)) = stage.effects.landed
            && (0.0..0.383).contains(&(time - at))
        {
            let t = (time - at) as f32;
            let alpha = curve(&[(0.3, 1.0), (0.383, 0.0)], t);
            let sheet = self.skin.picture(match t {
                t if t < 0.1167 => "gauge/hit_effect.png#yellow",
                t if t < 0.1547 => "gauge/hit_effect.png#orange",
                _ => "gauge/hit_effect.png#red",
            });
            let side = curve(&[(0.1167, 185.6), (0.3827, 348.0)], t);
            let (x, y) = (1834.0, LANE_TOP - 30.0);
            out.push(
                Self::part(sheet, sheet.cell(((t / 0.0333) as usize).min(2), 3, 3), Rect { x: x - side / 2.0, y: y - side / 2.0, w: side, h: side })
                    .faded(alpha),
            );
            out.extend(Self::sprite(atlas, sprite, x - half, y - half).map(|draw| draw.faded(alpha)));
        }
    }

    /// A picture a few columns wide, all alike, over the lane's whole length. Only the middle ones are
    /// stretched, as the outer ones would blend with the picture next to it in the GPU's atlas.
    fn stretched(&self, name: &str, over: Rect) -> Draw {
        let picture = self.skin.picture(name);
        Self::part(picture, Rect { x: 3.0, y: 0.0, w: picture.width - 6.0, h: picture.height }, over)
    }

    /// The kusudama's ball over everything, from its first hit until it has opened and faded, or
    /// until its time is over (KusudamaView).
    fn ball_draws(&self, stage: &Stage, time: f64, out: &mut Vec<Draw>) {
        let Some(long) = stage.effects.ball else { return };
        let note = &stage.chart.notes[long.note];
        let (shown, hit) = ((time - long.first) as f32, (time - long.last) as f32);
        let popped = long.popped.map(|at| (time - at) as f32);
        if shown < 0.0 || popped.map_or(time > note.end_time, |t| t >= ball::GONE) {
            return;
        }
        let picture = self.skin.picture(&format!("kusudama/kusudama/{}.png", ball::open(popped)));
        let size = ball::size(hit);
        let (w, h) = (2040.0 * size, 1872.0 * size);
        let rect = Rect { x: 960.0 - w / 2.0, y: -1527.0 + 936.0 - h / 2.0 + ball::drop(shown), w, h };
        out.push(Self::picture(picture, rect).faded(ball::alpha(popped)));
        out.push(self.whole("kusudama/renda.png", 780.0, 420.0 + ball::caption(shown)).faded(ball::caption_alpha(shown, popped)));
        let left = note.balloon_hits - stage.session.long_hits[long.note];
        if shown >= ball::DROP && popped.is_none() && left > 0 {
            let grown = stretch(hit);
            self.number("kusudama/counter.png", left.into(), |i, n| 960.0 - n * 120.0 + i * 240.0, 219.0 - grown, (240.0, 312.0 + grown), 1.0, out);
        }
    }

    /// Everything on screen at a chart time, back to front.
    fn draws(&mut self, time: f64) -> Vec<Draw> {
        let mut out = Vec::with_capacity(256 + self.options.stress);
        // The stage's pictures are all painted once, under the rest, so that none is first sent to
        // the GPU in the middle of the play.
        if !self.warmed {
            self.warmed = true;
            out.extend(self.backdrop.pictures().map(Draw::from));
            out.extend(self.skin.all().map(|picture| Self::part(picture, picture.whole(), Rect { x: 0.0, y: 0.0, w: 1.0, h: 1.0 })));
        }
        out.push(Draw::Fill { rect: Rect { x: 0.0, y: 0.0, w: DESIGN_W, h: DESIGN_H }, color: Rgba { r: 0.647, g: 0.173, b: 0.141, a: 1.0 }.into() });
        let follow = match &self.stage {
            Some(stage) => {
                let s = &stage.session;
                let gauge = s.gauge / s.clear_threshold;
                Follow { time, bpm: s.bpm_at(time), clear: s.is_clear, full: s.is_gauge_full, dark: stage.effects.dark(), gauge }
            }
            None => Follow { time, bpm: 120.0, clear: false, full: false, dark: false, gauge: 0.0 },
        };
        let mut painted = Vec::new();
        let shade = self.backdrop.draw(self.opened.elapsed().as_secs_f64(), &follow, &mut painted);
        out.extend(painted.into_iter().map(Draw::from));
        if shade < 1.0 {
            out.push(Draw::Fill { rect: Rect { x: 0.0, y: 0.0, w: DESIGN_W, h: LANE_TOP }, color: Hsla { a: 1.0 - shade, ..gpui::black() } });
        }
        let lane = Rect { x: LANE_LEFT, y: LANE_TOP, w: DESIGN_W - LANE_LEFT, h: LANE_HEIGHT };
        // The strip behind the cover is dark however much of the lane #LANE_ALPHA takes away.
        out.push(Draw::Fill { rect: Rect { x: 0.0, y: LANE_TOP, w: LANE_LEFT, h: LANE_HEIGHT }, color: rgb(0x171717).into() });

        if let Some(mut stage) = self.stage.take() {
            let session = &stage.session;
            for (line, middle, size) in [(&stage.title, 63.0, 57.0), (&stage.subtitle, 126.0, 33.0)] {
                if !line.is_empty() {
                    out.push(Draw::Title { text: line.clone(), right: 1878.0, middle, size, width: 1113.0 });
                }
            }
            // #LANE_ALPHA thins the lane's background; the stage shows through.
            out.push(self.stretched("lane/lane_background.png", lane).faded(session.lane_alpha.clamp(0.0, 1.0) as f32));
            // A chart with branches shows the route played: its lane colour (none on the normal
            // route) and its label at the lane's right end.
            if !stage.chart.branches.is_empty() {
                let label = |route| match route {
                    BranchRoute::Normal => "branch/normal.png",
                    BranchRoute::Expert => "branch/expert.png",
                    BranchRoute::Master => "branch/master.png",
                };
                let colour = match session.current_branch {
                    BranchRoute::Normal => None,
                    BranchRoute::Expert => Some("branch/expert_bg.png"),
                    BranchRoute::Master => Some("branch/master_bg.png"),
                };
                let home = Rect { x: 1606.5, y: LANE_TOP + 64.5, w: 264.0, h: 84.0 };
                // A change of route (BranchChange.anim): a nudge, then the old label slides out as
                // the new one comes in, down for a better route and up for a worse one.
                let change = stage.effects.branch_changed.filter(|(_, at)| (0.0..1.392).contains(&(time - at)));
                let t = change.map_or(f32::MAX, |(_, at)| (time - at) as f32);
                if let Some(colour) = colour {
                    let alpha = curve(&[(0.1, 0.0), (0.1665, 0.5)], t);
                    out.push(
                        self.stretched(colour, Rect { x: LANE_LEFT, y: LANE_TOP + 7.0, w: DESIGN_W - LANE_LEFT, h: 200.0 }).faded(alpha),
                    );
                }
                let arriving = curve(&[(0.1, 0.0), (0.233, 1.0)], t);
                let mut towards = 1.0;
                if let Some((before, _)) = change {
                    towards = if session.current_branch as u8 > before as u8 { 1.0 } else { -1.0 };
                    let offset = curve(&[(0.0, 0.0), (0.1, 30.0), (0.233, -75.0)], t) * towards;
                    out.push(Self::picture(self.skin.picture(label(before)), Rect { y: home.y + offset, ..home }).faded(1.0 - arriving));
                }
                let offset = curve(&[(0.1, 105.0), (0.233, 0.0)], t) * towards;
                out.push(Self::picture(self.skin.picture(label(session.current_branch)), Rect { y: home.y + offset, ..home }).faded(arriving));
            }
            // #JPOSSCROLL moves the judge, and with it everything placed from it.
            let judge = (JUDGE_X + session.judge_shift.0 as f32, JUDGE_Y + session.judge_shift.1 as f32);
            if session.gogo {
                let tint = self.skin.picture("gogo_time/lane_effect.png");
                // It opens from its middle line (GogoEntry.anim).
                let height = 195.0 * curve(&[(0.0, 0.0), (0.1334, 1.0)], (time - session.gogo_started) as f32);
                out.push(Self::picture(tint, Rect { x: 496.0, y: LANE_TOP + 109.5 - height / 2.0, w: 1424.0, h: height }).faded(0.5));
            }
            let circle = self.skin.picture("lane/lane_hit_circle.png");
            out.push(Self::picture(circle, Rect { x: judge.0 - circle.width / 2.0, y: judge.1 - circle.height / 2.0, w: circle.width, h: circle.height }));
            if session.gogo {
                // Eight cels of 33.34 ms, four to a row.
                let fire = self.skin.picture("gogo_time/fire.png");
                let cel = ((time - session.gogo_started).max(0.0) / 0.03334) as usize % 8;
                // It flares up large and settles at 1.351 of its size (GogoEntry.anim, GogoFire.anim).
                let side = 440.0 * curve(&[(0.0667, 3.474), (0.3334, 1.351)], (time - session.gogo_started) as f32);
                let rect = Rect { x: judge.0 + 8.0 - side / 2.0, y: judge.1 + 1.0 - side / 2.0, w: side, h: side };
                out.push(Self::part(fire, fire.cell(cel, 4, 8), rect).faded(0.699));
            }
            // The fireworks under the lane when GOGO starts; they finish even if it does not last.
            let cel = (time - session.gogo_started) / 0.01667;
            if (0.0..30.0).contains(&cel) {
                let burst = self.skin.picture(&format!("gogo_time/explosion/explosion_{}.png", cel as usize));
                for (x, y) in [(150.0, 717.0), (472.0, 714.0), (795.0, 714.0), (1117.0, 714.0), (1440.0, 714.0), (1762.0, 717.0)] {
                    out.push(Self::picture(burst, Rect { x: x - 196.0, y: y - 381.0, w: 392.0, h: 762.0 }));
                }
            }
            // The face of the last hit, under the notes (HitFace.anim).
            let hit = stage.effects.hit.as_ref().map(|hit| (hit, (time - hit.start) as f32)).filter(|(_, t)| (0.0..0.35).contains(t));
            if let Some((hit, t)) = hit {
                let flash = self.skin.picture(match (hit.good, hit.big) {
                    (true, false) => "hit_effect/hit_effect_good.png",
                    (true, true) => "hit_effect/hit_effect_good_big.png",
                    (false, false) => "hit_effect/hit_effect_ok.png",
                    (false, true) => "hit_effect/hit_effect_ok_big.png",
                });
                let alpha = curve(&[(0.0, 0.5), (0.0667, 1.0), (0.2833, 1.0), (0.35, 0.5)], t);
                out.push(
                    Self::picture(flash, Rect { x: judge.0 - flash.width / 2.0, y: judge.1 - flash.height / 2.0, w: flash.width, h: flash.height })
                        .faded(alpha),
                );
            }

            for bar in &stage.chart.bars {
                if !bar.display || !session.is_shown(bar) {
                    continue;
                }
                let (x, _) = Self::place(judge, scroll::distance(bar, time, &stage.clocks, MEASURE_WIDTH));
                if (LANE_LEFT..=DESIGN_W).contains(&x) {
                    let (w, color) = if bar.is_branch_start { (6.0, rgba(0xffcc33cc)) } else { (3.0, rgba(0xffffff59)) };
                    out.push(Draw::Fill { rect: Rect { x: x - w / 2.0, y: judge.1 - 96.0, w, h: 200.0 }, color: color.into() });
                }
            }

            // Notes that are over (hit, or scrolled out) leave the front of the list for good.
            let notes = &stage.chart.notes;
            let mut draw_from = stage.draw_from;
            while draw_from < notes.len() {
                let (i, note) = (draw_from, &notes[draw_from]);
                let over = if session.is_shown(note) { time > note.end_time.max(note.time) + 2.0 || session.gone[i] } else { time > note.end_time };
                if !over {
                    break;
                }
                draw_from += 1;
            }
            // The earliest note is on top, so they are listed from the last one back.
            let mut moji = Vec::new();
            let face = session.face_at(time);
            for (i, note) in notes.iter().enumerate().skip(draw_from).rev() {
                if session.gone[i] || !session.is_shown(note) || note.is_adlib() || !scroll::appeared(note, time) || (note.is_long() && time > note.end_time) {
                    continue;
                }
                self.note_draws(&stage, i, time, judge, face, &mut out, &mut moji);
            }
            out.append(&mut moji);
            if let Some((hit, t)) = hit.filter(|(_, t)| *t < 0.2) {
                // The ring over the notes, four cels (HitRing*.anim; the game adds its light, here it covers).
                let sheet = self.skin.picture(match (hit.good, hit.big) {
                    (true, false) => "hit_effect/outer_good.png",
                    (true, true) => "hit_effect/outer_good_big.png",
                    (false, false) => "hit_effect/outer_ok.png",
                    (false, true) => "hit_effect/outer_ok_big.png",
                });
                let cel = [0.0545, 0.0727, 0.0909].iter().filter(|at| t >= **at).count();
                let source = sheet.cell(cel, 4, 4);
                let rect = Rect { x: judge.0 - source.w / 2.0, y: judge.1 - source.h / 2.0, w: source.w, h: source.h };
                out.push(Self::part(sheet, source, rect).faded(curve(&[(0.1667, 1.0), (0.2, 0.0)], t)));
            }
            stage.draw_from = draw_from;

            self.hud_draws(&stage, time, judge, &mut out);

            self.ball_draws(&stage, time, &mut out);
            self.stage = Some(stage);
        } else {
            let circle = self.skin.picture("lane/lane_hit_circle.png");
            out.push(self.stretched("lane/lane_background.png", lane));
            out.push(Self::picture(circle, Rect { x: JUDGE_X - circle.width / 2.0, y: JUDGE_Y - circle.height / 2.0, w: circle.width, h: circle.height }));
            out.push(self.whole("lane/1p_lane_cover.png", 0.0, LANE_TOP));
            out.push(Draw::Title { text: "Waiting for a chart".into(), right: 1878.0, middle: 63.0, size: 57.0, width: 1113.0 });
        }

        // The stress test: a field of notes that all move every frame.
        let atlas = self.skin.picture(NOTES);
        if self.options.stress > 0
            && let Some(source) = atlas.sprite("Note1")
        {
            let columns = 64;
            let seconds = self.opened.elapsed().as_secs_f64();
            for i in 0..self.options.stress {
                let phase = (seconds * 120.0 + i as f64 * 7.0).rem_euclid(DESIGN_W as f64 + 64.0) as f32 - 64.0;
                out.push(Self::part(atlas, source, Rect { x: phase, y: 580.0 + ((i / columns) % 24) as f32 * 18.0, w: 64.0, h: 64.0 }));
            }
        }

        self.panel_draws(time, &mut out);
        out
    }

    /// What the player says about itself, in the corner the stage leaves free: the button and the
    /// frame rate where the game has them; paused, how to go on; with `info`, the numbers.
    fn panel_draws(&self, time: f64, out: &mut Vec<Draw>) {
        let (white, pale, warm, green) = (gpui::white(), rgb(0xd8d8d8).into(), rgb(0xffd45b).into(), rgb(0x9cf09c).into());
        let interval = self.stats.interval.recent();
        if self.has_button() && self.stage.is_some() {
            out.push(Self::picture(self.skin.picture("../ui/material_symbols/pause_circle.png"), BUTTON));
        }
        if interval > 0.0 {
            out.push(Draw::Fill { rect: Rect { x: 100.0, y: 2.0, w: 222.0, h: 45.0 }, color: Rgba { r: 0.11, g: 0.114, b: 0.125, a: 0.882 }.into() });
            let fps = format!("{:.0} FPS", 1000.0 / interval);
            out.push(Draw::Text { text: fps.into(), x: 116.0, y: 8.0, size: 27.0, color: white, outlined: false });
        }
        let mut y = 74.0;
        let mut line = |text: String, color: Hsla| {
            out.push(Draw::Text { text: text.into(), x: 24.0, y, size: 24.0, color, outlined: true });
            y += 31.0;
        };
        // A browser holds the sound until the user does something on the page.
        if self.clock.running() && self.audio.as_ref().is_some_and(Audio::waiting) {
            line("Tap or press a key for sound".into(), warm);
        }
        let Some(stage) = &self.stage else { return };
        let (s, paused) = (&stage.session, !self.clock.running());
        if paused {
            line("PAUSED - space plays on".into(), warm);
        }
        if paused || self.info {
            let mode = match (stage.replay, stage.auto) {
                (true, _) => "REPLAY",
                (_, true) => "AUTO",
                _ => "F J don   D K ka",
            };
            let mut about = format!("{} Lv.{}   {mode}   x{}", stage.chart.course, stage.chart.level, stage.rate);
            if let Some(start) = stage.start {
                let measures = stage.measures();
                let at = measures.iter().rposition(|time| *time <= start + 1e-6).map_or(1, |i| i + 1);
                about += &format!("   from measure {at}/{}", measures.len());
            }
            line(about, white);
        }
        if paused {
            line("left right: measure   up down: speed".into(), pale);
            line("1 2 3: route   R: restart   I: numbers".into(), pale);
        }
        if self.info {
            line(format!("good {}  ok {}  bad {}  rolls {}  max combo {}  gauge {}%", s.good, s.ok, s.bad, s.rolls, s.max_combo, s.gauge_percent), white);
            let drift = self.drift.map(|drift| format!("   audio {:+.1} ms", drift * 1000.0)).unwrap_or_default();
            line(format!("t {time:.3} s{drift}"), pale);
            let (update, paint) = (self.stats.update.recent(), self.stats.paint.borrow().recent());
            line(format!("{interval:.2} ms a frame   update {update:.3}   paint {paint:.3}   {} draws", self.stats.draws), green);
        }
    }

    fn report(&mut self) {
        if std::mem::replace(&mut self.reported, true) {
            return;
        }
        let stats = &self.stats;
        if let Some(stage) = &self.stage {
            let s = &stage.session;
            say!(
                "chart: {} [{} ★{}]  notes {}  duration {:.1} s",
                stage.title,
                stage.chart.course,
                stage.chart.level,
                stage.chart.notes.len(),
                stage.chart.duration
            );
            let mode = if stage.replay {
                "replay"
            } else if stage.auto {
                "auto"
            } else {
                "keyboard"
            };
            say!(
                "play: score {} good {} ok {} bad {} rolls {} max combo {} gauge {}%{}  ({mode})",
                s.score,
                s.good,
                s.ok,
                s.bad,
                s.rolls,
                s.max_combo,
                s.gauge_percent,
                if s.is_clear { " clear" } else { "" }
            );
            let points = &stage.scoring;
            say!("chart hash: {}   points: good {} ok {} kiwami {}", stage.hash, points.good_points, points.ok_points, points.kiwami_threshold);
        }
        let refresh = self.refresh.map_or("unknown".into(), |d| format!("{:.2} ms ({:.0} Hz)", d.as_secs_f64() * 1000.0, 1.0 / d.as_secs_f64()));
        say!("display refresh: {refresh}");
        say!(
            "frames measured: {} (the first second is left out)   draws per frame: {}   stress sprites: {}",
            stats.interval.0.len(),
            stats.draws,
            self.options.stress
        );
        say!("frame interval ms:  {}", stats.interval.line());
        say!("  while the window was active ({} frames):  {}", stats.interval_active.0.len(), stats.interval_active.line());
        say!("  while it was not ({} frames):  {}", stats.interval_inactive.0.len(), stats.interval_inactive.line());
        if let Some([_, median, ..]) = stats.interval.summary() {
            let late = stats.interval.0.iter().filter(|ms| **ms > median * 1.5).count();
            say!("late frames (over 1.5× the median interval): {late}");
        }
        if let Some(drift) = self.drift {
            say!("audio position − chart clock at the end: {:+.1} ms (the clock follows the song)", drift * 1000.0);
        }
        say!("update ms (advance the play, list the draws):  {}", stats.update.line());
        say!("paint ms (gpui paint calls for the list):  {}", stats.paint.borrow().line());
    }
}

/// What the host page asked for since the last frame.
#[cfg(target_family = "wasm")]
impl Player {
    /// A chart fetched from the page's address, started like the built-in one.
    pub fn open_text(&mut self, text: &str) {
        let (auto, course) = (self.options.auto, self.options.course.clone());
        if let Err(error) = ourtaiko_play::load(text, &course).and_then(|chart| self.open(chart, auto, true)) {
            say!("chart: {error}");
        }
    }

    fn commands(&mut self) {
        for command in bridge::take() {
            match command {
                bridge::Command::Load { chart_text, audio, course, auto, replay } => {
                    self.stage = None;
                    self.loading = None;
                    self.clock.set(-LEAD_IN, false);
                    bridge::emit("loading", &[("stage", "chart".into())], None);
                    // The chart by itself first, so that a record that cannot be read is told apart.
                    let chart = ourtaiko_play::load(&chart_text, &course);
                    let chart = match (chart, replay) {
                        (Ok(_), Some(replay)) => match ourtaiko_play::load_replay(&chart_text, &course, &replay) {
                            Ok(chart) => Ok(chart),
                            Err(_) => {
                                bridge::fail("INVALID_REPLAY", "");
                                continue;
                            }
                        },
                        (chart, _) => chart,
                    };
                    match (chart, &mut self.audio) {
                        (Err(error), _) => bridge::fail("INVALID_CHART", &error.to_string()),
                        (Ok(_), None) => bridge::fail("AUDIO_UNAVAILABLE", ""),
                        (Ok(chart), Some(player)) => {
                            bridge::emit("loading", &[("stage", "audio".into()), ("audioDecode", "native".into())], None);
                            player.load_song(audio);
                            self.loading = Some((chart, auto));
                        }
                    }
                }
                bridge::Command::Unload => {
                    self.stage = None;
                    self.loading = None;
                    if let Some(audio) = &mut self.audio {
                        audio.unload_song();
                    }
                    bridge::emit("exit", &[], None);
                }
                bridge::Command::SetDrumVolume(volume) => {
                    self.drum_volume = volume;
                    if let Some(audio) = &self.audio {
                        audio.set_drum_volume(volume / 100.0);
                    }
                }
                bridge::Command::Play(request) | bridge::Command::Pause(request) | bridge::Command::Restart(request) | bridge::Command::GetState(request)
                    if self.stage.is_none() =>
                {
                    bridge::emit("error", &[("code", "NOT_LOADED".into())], request.as_deref());
                }
                bridge::Command::Blur => self.set_running(false),
                bridge::Command::Play(_) => self.set_running(true),
                bridge::Command::Pause(_) => self.set_running(false),
                bridge::Command::Restart(_) => self.rewind(true),
                bridge::Command::GetState(request) => self.emit_state(request.as_deref()),
            }
        }
        // The song the page handed over: on once it is decoded, paused at the start.
        if self.loading.is_some()
            && let Some(result) = self.audio.as_mut().and_then(Audio::song_loaded)
        {
            let (chart, auto) = self.loading.take().expect("checked above");
            match result {
                Ok(duration) => match self.open(chart, auto, false) {
                    Ok(()) => bridge::emit("loaded", &[("duration", duration.into())], None),
                    Err(error) => bridge::fail("INVALID_CHART", &error.to_string()),
                },
                Err(detail) => bridge::fail("AUDIO_DECODE_FAILED", &detail),
            }
        }
    }

    fn emit_state(&self, request: Option<&str>) {
        let Some(stage) = &self.stage else { return };
        let s = &stage.session;
        let route = format!("{:?}", s.current_branch);
        let forced = stage.route.map_or(wasm_bindgen::JsValue::NULL, |route| format!("{route:?}").into());
        bridge::emit(
            "state",
            &[
                ("paused", (!self.clock.running()).into()),
                ("autoPlay", stage.auto.into()),
                ("replay", stage.replay.into()),
                ("time", self.clock.time().into()),
                ("branch", route.as_str().into()),
                ("forcedBranch", forced),
                ("menu", false.into()),
                ("good", s.good.into()),
                ("ok", s.ok.into()),
                ("bad", s.bad.into()),
                ("combo", s.combo.into()),
                ("gauge", s.gauge.into()),
                ("score", (s.score as f64).into()),
                // The measure (from 0) practice starts from. `first` is not ported.
                ("position", stage.start.map_or(0, |start| stage.measures().iter().rposition(|time| *time <= start + 1e-6).unwrap_or(0) as u32).into()),
                ("first", 0.into()),
                ("speed", stage.rate.into()),
                ("drumVolume", self.drum_volume.round().into()),
                ("movie", false.into()),
                ("moviePosition", (-1).into()),
                ("audioDrift", self.drift.map_or(wasm_bindgen::JsValue::NULL, Into::into)),
            ],
            request,
        );
    }
}

impl Render for Player {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let now = Instant::now();
        // The first second has the window opening and the shaders compiling in it.
        let measuring = self.opened.elapsed() > Duration::from_secs(1);
        if measuring && let Some(last) = self.stats.last {
            self.stats.interval.push(now - last);
            if window.is_window_active() { self.stats.interval_active.push(now - last) } else { self.stats.interval_inactive.push(now - last) }
        }
        self.stats.last = Some(now);
        self.refresh = self.refresh.or_else(|| window.refresh_interval(cx));

        #[cfg(target_family = "wasm")]
        self.commands();
        let time = self.update();
        let draws = self.draws(time);
        self.stats.draws = draws.len();
        if measuring {
            self.stats.update.push(now.elapsed());
        }

        window.request_animation_frame();

        // Neighbours drawn equally opaque share an element.
        let mut layers: Vec<(f32, Vec<Draw>)> = Vec::new();
        let mut current = None;
        for draw in draws {
            let layer = draw.layer();
            if layer == 0 {
                continue;
            }
            if current.replace(layer) != Some(layer) {
                layers.push((f32::from(layer) / 32.0, Vec::new()));
            }
            layers.last_mut().expect("pushed above").1.push(draw);
        }
        let last = layers.len().saturating_sub(1);
        let spent = Rc::new(std::cell::Cell::new(Duration::ZERO));

        let paint_times = self.stats.paint.clone();
        let title_font = self.title_font;
        let wake = cx.listener(|this: &mut Self, event: &gpui::MouseDownEvent, _, cx| this.pointer_down(event, cx));
        let layout = self.layout.clone();
        div()
            .size_full()
            .bg(gpui::black())
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::key_down))
            .on_mouse_down(gpui::MouseButton::Left, wake)
            .children(layers.into_iter().enumerate().map(|(i, (opacity, draws))| {
                let (layout, paint_times, spent) = (layout.clone(), paint_times.clone(), spent.clone());
                let layer = canvas(
                    |_, _, _| (),
                    move |bounds, _, window, cx| {
                        let start = Instant::now();
                        layout.set(paint(bounds, draws, title_font, window, cx));
                        spent.set(spent.get() + start.elapsed());
                        if measuring && i == last {
                            paint_times.borrow_mut().push(spent.get());
                        }
                    },
                );
                div().absolute().size_full().opacity(opacity).child(layer.size_full())
            }))
    }
}

/// Seconds since something happened, if it has.
fn since(at: Option<Instant>) -> Option<f32> {
    at.map(|at| at.elapsed().as_secs_f32())
}

/// A line of text, over itself in black all around when it has an outline.
#[allow(clippy::too_many_arguments)]
fn write(
    text: &SharedString,
    run: &dyn Fn(Hsla) -> TextRun,
    size: Pixels,
    height: f32,
    at: impl Fn(f32, f32) -> gpui::Point<Pixels>,
    outline: f32,
    color: Hsla,
    window: &mut Window,
    cx: &mut App,
) {
    let mut line = |color: Hsla, dx: f32, dy: f32| {
        let line = window.text_system().shape_line(text.clone(), size, &[run(color)], None);
        if let Err(error) = line.paint(at(dx, dy), px(height), TextAlign::Left, None, window, cx) {
            say!("text: {error:#}");
        }
    };
    if outline > 0.0 {
        for step in 0..8 {
            let (sin, cos) = (step as f32 * std::f32::consts::FRAC_PI_4).sin_cos();
            line(gpui::black(), cos * outline, sin * outline);
        }
    }
    line(color, 0.0, 0.0);
}

/// Paints the list into the element's bounds: the design scaled to fit, centred.
/// Returns where the design's corner is in the window and its scale, for placing a pointer.
fn paint(bounds: Bounds<Pixels>, draws: Vec<Draw>, title_font: bool, window: &mut Window, cx: &mut App) -> (f32, f32, f32) {
    let (width, height) = (f32::from(bounds.size.width), f32::from(bounds.size.height));
    let scale = (width / DESIGN_W).min(height / DESIGN_H);
    let (left, top) = (f32::from(bounds.origin.x) + (width - DESIGN_W * scale) / 2.0, f32::from(bounds.origin.y) + (height - DESIGN_H * scale) / 2.0);
    let to_bounds = |r: Rect| Bounds::new(point(px(left + r.x * scale), px(top + r.y * scale)), size(px(r.w * scale), px(r.h * scale)));
    #[cfg(not(target_family = "wasm"))]
    let font = window.text_style().font();
    // The one font the page brings (skin::WEB_FONT): a browser has no system font for gpui.
    #[cfg(target_family = "wasm")]
    let font = gpui::Font { weight: gpui::FontWeight::BOLD, ..gpui::font("Dom Casual LT Pro") };
    // The game's own title font (skin::title_font), which a page has once it is fetched.
    let title = if title_font { gpui::font(skin::TITLE_FONT) } else { font.clone() };
    for draw in draws {
        match draw {
            Draw::Fill { rect, color } => window.paint_quad(fill(to_bounds(rect), color)),
            Draw::Sprite { image, image_size, source, rect, .. } => {
                // paint_image draws the part of the image inside `bounds`: the whole picture is
                // placed so that the sprite's rectangle falls on the target.
                let (sx, sy) = (rect.w / source.w, rect.h / source.h);
                let whole = Rect { x: rect.x - source.x * sx, y: rect.y - source.y * sy, w: image_size.0 * sx, h: image_size.1 * sy };
                if let Err(error) = window.paint_image(to_bounds(rect), to_bounds(whole), Corners::default(), image, 0, false) {
                    say!("paint_image: {error:#}");
                }
            }
            Draw::Text { text, x, y, size, color, outlined } => {
                let run = |color| TextRun { len: text.len(), font: font.clone(), color, background_color: None, underline: None, strikethrough: None };
                let at = |dx: f32, dy: f32| point(px(left + (x + dx) * scale), px(top + (y + dy) * scale));
                write(&text, &run, px(size * scale), size * 1.2 * scale, at, if outlined { size / 12.0 } else { 0.0 }, color, window, cx);
            }
            Draw::Title { text, right, middle, size, width } => {
                let run = |color| TextRun { len: text.len(), font: title.clone(), color, background_color: None, underline: None, strikethrough: None };
                let full = f32::from(window.text_system().shape_line(text.clone(), px(size * scale), &[run(gpui::white())], None).width) / scale;
                let size = size * (width / full.max(1.0)).min(1.0);
                let (x, y) = (right - full.min(width), middle - size * 0.6);
                let at = |dx: f32, dy: f32| point(px(left + (x + dx) * scale), px(top + (y + dy) * scale));
                write(&text, &run, px(size * scale), size * 1.2 * scale, at, size / 14.0, gpui::white(), window, cx);
            }
        }
    }
    (left, top, scale)
}

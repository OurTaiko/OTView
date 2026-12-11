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
};
use ourtaiko_tja::scroll::{self, MEASURE_WIDTH, ScrollClockTimeline};
use ourtaiko_tja::{BranchRoute, ChartNote, NoteKind, TaikoChart};
use tjaparser::{Judgment, Parsed, PlaySession, Scoring, TjaError};
// std's Instant is not there in a browser; web-time's is std's own on every other target.
use web_time::Instant;

use crate::Options;
use crate::audio::Audio;
#[cfg(target_family = "wasm")]
use crate::bridge;
use crate::skin::{self, Rect, Skin};

/// The 1920×1080 design the game is laid out in; the window shows it scaled, letterboxed.
const DESIGN_W: f32 = 1920.0;
const DESIGN_H: f32 = 1080.0;
/// Nijiiro's judge circle; the lane's place and the rest of the layout are this prototype's own.
const JUDGE_X: f32 = 618.0;
const LANE_TOP: f32 = 276.0;
const LANE_HEIGHT: f32 = 264.0;
const LANE_LEFT: f32 = 498.0;
const NOTE_SIZE: f32 = 192.0;
/// Seconds of chart time before the audio starts.
pub const LEAD_IN: f64 = 2.0;
/// The play is over this long after the last note (the game's SongEnd).
const END_AFTER: f64 = 2.0;
/// Past this, the audio is put back on the chart clock instead of the clock following it.
const RESYNC: f64 = 0.1;

/// One thing to draw, in design units.
enum Draw {
    Fill { rect: Rect, color: Hsla },
    Sprite { image: Arc<RenderImage>, image_size: (f32, f32), source: Rect, rect: Rect },
    Text { text: SharedString, x: f32, y: f32, size: f32, color: Hsla },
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
}

impl Clock {
    fn time(&self) -> f64 {
        self.base + self.anchor.map_or(0.0, |anchor| anchor.elapsed().as_secs_f64())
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
    scoring: Scoring,
    session: PlaySession,
    clocks: ScrollClockTimeline,
    title: SharedString,
    /// The chart's content hash, as TJAParser gives it.
    hash: String,
    /// The route every branch is played on; None judges the chart's conditions.
    route: Option<BranchRoute>,
    /// What the play is opened from again when it starts over.
    parsed: Parsed,
    auto: bool,
    /// The first note that may still be drawn.
    draw_from: usize,
    judged: Option<(Judgment, Instant)>,
}

impl Stage {
    fn new(parsed: Parsed, route: Option<BranchRoute>, auto: bool) -> Result<Stage, TjaError> {
        let chart = parsed.chart.clone();
        Ok(Stage {
            clocks: ScrollClockTimeline::new(&chart),
            title: chart.title.clone().into(),
            session: parsed.play(route, 1.0)?,
            scoring: parsed.scoring.clone(),
            hash: parsed.hash.clone(),
            chart,
            route,
            parsed,
            auto,
            draw_from: 0,
            judged: None,
        })
    }

    /// The same chart from its start, with nothing judged.
    fn rewind(&mut self) {
        match self.parsed.play(self.route, 1.0) {
            Ok(session) => self.session = session,
            Err(error) => say!("the play could not start over: {error}"),
        }
        self.draw_from = 0;
        self.judged = None;
    }

    /// The play ends END_AFTER seconds after the last note, whatever #END or the audio says.
    fn end_time(&self) -> f64 {
        self.chart.notes.iter().map(|n| n.end_time.max(n.time)).fold(0.0, f64::max) + END_AFTER
    }
}

pub struct Player {
    options: Options,
    skin: Skin,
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
    /// The hit sounds' volume, 0–100, as the bridge's setDrumVolume sets it.
    #[cfg(target_family = "wasm")]
    drum_volume: f32,
    /// A chart the bridge handed over whose audio is still being decoded.
    #[cfg(target_family = "wasm")]
    loading: Option<(Parsed, bool)>,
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
        Player {
            options,
            skin,
            audio,
            stage: None,
            clock: Clock { base: -LEAD_IN, anchor: None },
            focus: cx.focus_handle(),
            stats: FrameStats::default(),
            opened: Instant::now(),
            refresh: None,
            drift: None,
            reported: false,
            #[cfg(target_family = "wasm")]
            drum_volume: 100.0,
            #[cfg(target_family = "wasm")]
            loading: None,
        }
    }

    /// Puts a chart on, at the start of its lead-in.
    pub fn open(&mut self, chart: Parsed, auto: bool, running: bool) -> Result<(), TjaError> {
        self.stage = Some(Stage::new(chart, self.options.route, auto)?);
        self.rewind(running);
        Ok(())
    }

    fn rewind(&mut self, running: bool) {
        if let Some(stage) = &mut self.stage {
            stage.rewind();
        }
        if let Some(audio) = &mut self.audio {
            audio.stop();
        }
        self.clock.set(-LEAD_IN, running);
        self.drift = None;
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
        let ka = match event.keystroke.key.as_str() {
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
            "space" if !event.is_held => {
                self.set_running(!self.clock.running());
                return;
            }
            "r" if !event.is_held => {
                self.rewind(true);
                return;
            }
            "f" | "j" => false,
            "d" | "k" => true,
            _ => return,
        };
        let Some(stage) = &mut self.stage else { return };
        if event.is_held || stage.auto || !self.clock.running() {
            return;
        }
        // The press is judged at the time its event reaches the view; gpui gives no time of its own.
        stage.session.hit(ka, self.clock.time());
        if let Some(audio) = &self.audio {
            audio.hit(ka);
        }
        cx.notify();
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
        for event in stage.session.advance(time, stage.auto) {
            if event.judgment != Judgment::Roll {
                stage.judged = Some((event.judgment, Instant::now()));
            }
            if stage.auto
                && !event.missed
                && let Some(audio) = &self.audio
            {
                audio.hit(stage.chart.notes[event.note].is_ka());
            }
        }
        if time > stage.end_time() {
            self.finish();
        }
        time
    }

    /// The play reached its end: back to the start, paused, as the game's embedded player does.
    fn finish(&mut self) {
        #[cfg(target_family = "wasm")]
        if let Some(stage) = &self.stage {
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
        if self.options.bench.is_none() { self.rewind(false) } else { self.set_running(false) }
    }

    fn sprite(&self, name: &str, x: f32, y: f32) -> Option<Draw> {
        let source = self.skin.notes.sprite(name)?;
        Some(self.atlas(source, Rect { x, y, w: source.w, h: source.h }))
    }

    fn atlas(&self, source: Rect, rect: Rect) -> Draw {
        Draw::Sprite { image: self.skin.notes.image.clone(), image_size: (self.skin.notes.width, self.skin.notes.height), source, rect }
    }

    fn picture(picture: &skin::Picture, rect: Rect) -> Draw {
        Draw::Sprite { image: picture.image.clone(), image_size: (picture.width, picture.height), source: picture.whole(), rect }
    }

    /// Where a note is drawn: the judge plus its distance, on the lane's middle line.
    fn place(distance: (f64, f64)) -> (f32, f32) {
        (JUDGE_X + distance.0 as f32, LANE_TOP + LANE_HEIGHT / 2.0 + distance.1 as f32)
    }

    fn note_draws(&self, clocks: &ScrollClockTimeline, note: &ChartNote, time: f64, out: &mut Vec<Draw>) {
        let (x, y) = Self::place(scroll::distance(note, time, clocks, MEASURE_WIDTH));
        let half = NOTE_SIZE / 2.0;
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
            out.extend(self.sprite(name, x - half, y - half));
            return;
        }
        let (tail_x, tail_y) = Self::place(scroll::tail_distance(note, time, clocks, MEASURE_WIDTH));
        if x.min(tail_x) > DESIGN_W + NOTE_SIZE || x.max(tail_x) < -NOTE_SIZE * 2.0 {
            return;
        }
        if note.is_balloon() {
            // A balloon waits at the judge while it is being hit.
            let x = if time >= note.time { JUDGE_X } else { x };
            out.extend(self.sprite("BalloonTail", x + half * 0.75, y - half));
            out.extend(self.sprite(if note.kind == NoteKind::Kusudama { "Note9" } else { "Note7" }, x - half, y - half));
            return;
        }
        let big = note.kind == NoteKind::BigRoll;
        // The body between head and tail; a roll with a vertical SCROLL is drawn level here.
        if let Some(source) = self.skin.notes.sprite(if big { "RollBodyBig" } else { "RollBodySmall" })
            && tail_x > x
        {
            out.push(self.atlas(source, Rect { x, y: y - half, w: tail_x - x, h: NOTE_SIZE }));
        }
        out.extend(self.sprite(if big { "RollTailBig" } else { "RollTailSmall" }, tail_x, tail_y - half));
        out.extend(self.sprite(if big { "Note6" } else { "Note5" }, x - half, y - half));
    }

    /// Everything on screen at a chart time, back to front.
    fn draws(&mut self, time: f64) -> Vec<Draw> {
        let mut out = Vec::with_capacity(96 + self.options.stress);
        let white: Hsla = gpui::white();
        let grey: Hsla = rgb(0xbbbbbb).into();
        let lane_middle = LANE_TOP + LANE_HEIGHT / 2.0;
        let text = |text: String, x: f32, y: f32, size: f32, color: Hsla| Draw::Text { text: text.into(), x, y, size, color };
        out.push(Draw::Fill { rect: Rect { x: 0.0, y: 0.0, w: DESIGN_W, h: DESIGN_H }, color: rgb(0x171717).into() });
        out.push(Self::picture(&self.skin.lane, Rect { x: LANE_LEFT, y: LANE_TOP, w: DESIGN_W - LANE_LEFT, h: LANE_HEIGHT }));
        out.push(Draw::Fill { rect: Rect { x: 0.0, y: LANE_TOP, w: LANE_LEFT, h: LANE_HEIGHT }, color: rgb(0xe8452e).into() });
        let circle = &self.skin.hit_circle;
        out.push(Self::picture(circle, Rect { x: JUDGE_X - circle.width / 2.0, y: lane_middle - circle.height / 2.0, w: circle.width, h: circle.height }));

        if let Some(mut stage) = self.stage.take() {
            for bar in &stage.chart.bars {
                if !bar.display || !stage.session.is_shown(bar, &stage.chart) {
                    continue;
                }
                let (x, _) = Self::place(scroll::distance(bar, time, &stage.clocks, MEASURE_WIDTH));
                if (LANE_LEFT..=DESIGN_W).contains(&x) {
                    out.push(Draw::Fill { rect: Rect { x: x - 1.5, y: LANE_TOP, w: 3.0, h: LANE_HEIGHT }, color: rgba(0xffffffcc).into() });
                }
            }

            // Notes that are over (hit, or scrolled out) leave the front of the list for good.
            let session = &stage.session;
            let notes = &stage.chart.notes;
            while stage.draw_from < notes.len() {
                let (i, note) = (stage.draw_from, &notes[stage.draw_from]);
                let over =
                    if session.is_shown(note, &stage.chart) { time > note.end_time.max(note.time) + 2.0 || session.gone[i] } else { time > note.end_time };
                if !over {
                    break;
                }
                stage.draw_from += 1;
            }
            // The earliest note is on top, so they are listed from the last one back.
            for (i, note) in notes.iter().enumerate().skip(stage.draw_from).rev() {
                if session.gone[i]
                    || !session.is_shown(note, &stage.chart)
                    || note.is_adlib()
                    || !scroll::appeared(note, time)
                    || (note.is_long() && time > note.end_time)
                {
                    continue;
                }
                self.note_draws(&stage.clocks, note, time, &mut out);
            }

            if let Some((judgment, at)) = stage.judged
                && at.elapsed() < Duration::from_millis(400)
            {
                let picture = &self.skin.judge[match judgment {
                    Judgment::Good => 0,
                    Judgment::Ok => 1,
                    _ => 2,
                }];
                let rise = (at.elapsed().as_secs_f32() / 0.4).min(1.0) * 12.0;
                let rect = Rect { x: JUDGE_X - picture.width / 2.0, y: LANE_TOP - picture.height - rise, w: picture.width, h: picture.height };
                out.push(Self::picture(picture, rect));
            }

            let s = &stage.session;
            out.push(Draw::Text { text: stage.title.clone(), x: 40.0, y: 40.0, size: 56.0, color: white });
            let mode = if stage.auto { "AUTO" } else { "F J = don   D K = ka" };
            let state = if self.clock.running() { "" } else { "   PAUSED (space)" };
            out.push(text(format!("{} ★{}   {mode}{state}", stage.chart.course, stage.chart.level), 40.0, 116.0, 36.0, grey));
            if s.combo > 0 {
                out.push(text(s.combo.to_string(), 180.0, lane_middle - 60.0, 96.0, white));
            }
            let counts = format!(
                "{}     良 {}   可 {}   不可 {}   連打 {}   最大コンボ {}     魂 {}%",
                s.score, s.good, s.ok, s.bad, s.rolls, s.max_combo, s.gauge_percent
            );
            out.push(text(counts, 40.0, LANE_TOP + LANE_HEIGHT + 24.0, 40.0, white));
            self.stage = Some(stage);
        } else {
            out.push(text("Waiting for a chart".into(), 40.0, 40.0, 56.0, white));
        }

        // The stress test: a field of notes that all move every frame.
        if self.options.stress > 0
            && let Some(source) = self.skin.notes.sprite("Note1")
        {
            let columns = 64;
            let seconds = self.opened.elapsed().as_secs_f64();
            for i in 0..self.options.stress {
                let phase = (seconds * 120.0 + i as f64 * 7.0).rem_euclid(DESIGN_W as f64 + 64.0) as f32 - 64.0;
                out.push(self.atlas(source, Rect { x: phase, y: 580.0 + ((i / columns) % 24) as f32 * 18.0, w: 64.0, h: 64.0 }));
            }
        }

        let drift = self.drift.map(|drift| format!("   audio − clock {:+.1} ms", drift * 1000.0)).unwrap_or_default();
        out.push(text(format!("t {time:8.3} s{drift}"), 40.0, DESIGN_H - 150.0, 32.0, rgb(0x9a9a9a).into()));
        let interval = self.stats.interval.recent();
        out.push(text(
            format!(
                "frame {:.2} ms ({:.0} fps)   update {:.3} ms   paint {:.3} ms   {} draws",
                interval,
                if interval > 0.0 { 1000.0 / interval } else { 0.0 },
                self.stats.update.recent(),
                self.stats.paint.borrow().recent(),
                self.stats.draws
            ),
            40.0,
            DESIGN_H - 100.0,
            32.0,
            rgb(0x7ddc7d).into(),
        ));
        out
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
            let mode = if stage.auto { "auto" } else { "keyboard" };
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
    fn commands(&mut self) {
        for command in bridge::take() {
            match command {
                bridge::Command::Load { chart_text, audio, course, auto } => {
                    self.stage = None;
                    self.loading = None;
                    self.clock.set(-LEAD_IN, false);
                    bridge::emit("loading", &[("stage", "chart".into())], None);
                    let chart = tjaparser::parse_played(&chart_text, &course);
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
                ("replay", false.into()),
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
                // Not ported yet: practice's measure position and speed.
                ("position", 0.into()),
                ("first", 0.into()),
                ("speed", 1.into()),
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

        let paint_times = self.stats.paint.clone();
        let wake = cx.listener(|this: &mut Self, _: &gpui::MouseDownEvent, _, _| {
            if let Some(audio) = &this.audio {
                audio.wake();
            }
        });
        div()
            .size_full()
            .bg(gpui::black())
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::key_down))
            .on_mouse_down(gpui::MouseButton::Left, wake)
            .child(
                canvas(
                    |_, _, _| (),
                    move |bounds, _, window, cx| {
                        let start = Instant::now();
                        paint(bounds, draws, window, cx);
                        if measuring {
                            paint_times.borrow_mut().push(start.elapsed());
                        }
                    },
                )
                .size_full(),
            )
    }
}

/// Paints the list into the element's bounds: the design scaled to fit, centred.
fn paint(bounds: Bounds<Pixels>, draws: Vec<Draw>, window: &mut Window, cx: &mut App) {
    let (width, height) = (f32::from(bounds.size.width), f32::from(bounds.size.height));
    let scale = (width / DESIGN_W).min(height / DESIGN_H);
    let (left, top) = (f32::from(bounds.origin.x) + (width - DESIGN_W * scale) / 2.0, f32::from(bounds.origin.y) + (height - DESIGN_H * scale) / 2.0);
    let to_bounds = |r: Rect| Bounds::new(point(px(left + r.x * scale), px(top + r.y * scale)), size(px(r.w * scale), px(r.h * scale)));
    #[cfg(not(target_family = "wasm"))]
    let font = window.text_style().font();
    // The one font the page brings (skin::WEB_FONT): a browser has no system font for gpui.
    #[cfg(target_family = "wasm")]
    let font = gpui::Font { weight: gpui::FontWeight::BOLD, ..gpui::font("Dom Casual LT Pro") };
    for draw in draws {
        match draw {
            Draw::Fill { rect, color } => window.paint_quad(fill(to_bounds(rect), color)),
            Draw::Sprite { image, image_size, source, rect } => {
                // paint_image draws the part of the image inside `bounds`: the whole picture is
                // placed so that the sprite's rectangle falls on the target.
                let (sx, sy) = (rect.w / source.w, rect.h / source.h);
                let whole = Rect { x: rect.x - source.x * sx, y: rect.y - source.y * sy, w: image_size.0 * sx, h: image_size.1 * sy };
                if let Err(error) = window.paint_image(to_bounds(rect), to_bounds(whole), Corners::default(), image, 0, false) {
                    say!("paint_image: {error:#}");
                }
            }
            Draw::Text { text, x, y, size, color } => {
                let run = TextRun { len: text.len(), font: font.clone(), color, background_color: None, underline: None, strikethrough: None };
                let font_size = px(size * scale);
                let line = window.text_system().shape_line(text, font_size, &[run], None);
                if let Err(error) = line.paint(point(px(left + x * scale), px(top + y * scale)), font_size * 1.2, TextAlign::Left, None, window, cx) {
                    say!("text: {error:#}");
                }
            }
        }
    }
}

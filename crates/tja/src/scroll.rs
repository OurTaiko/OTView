//! Where notes are on the lane: ports of TJAParser `Runtime/NoteScroll.cs` and
//! `Runtime/ScrollClockTimeline.cs`. The clock is read in whole milliseconds and distances are
//! cut to whole pixels, as OpenTaiko does.

use crate::chart::*;
use crate::number::time;

/// Nijiiro's native 1920-wide field: judge X=618 and 192-pixel notes.
pub const DEFAULT_TRAVEL_DISTANCE: f64 = 1302.0;
pub const NOTE_HALF_WIDTH: f64 = 96.0;
/// How far a note moves in one measure (four beats) at SCROLL 1, in canvas units of the 1920 design.
pub const MEASURE_WIDTH: f64 = 0.75 * 1920.0;

/// The beat clock BM/HB-scroll notes are placed by, one per route.
pub struct ScrollClockTimeline {
    routes: [Vec<ChartClockPoint>; 3],
    offset_ms: f64,
}

impl ScrollClockTimeline {
    pub fn new(chart: &TaikoChart) -> Self {
        let offset_ms = time::millis(chart.offset);
        let fallback = [ChartClockPoint { time: 0.0, raw_ms: offset_ms, clock: 0.0, bpm: chart.bpm, branch_id: -1, route: BranchRoute::Normal }];
        let points: &[ChartClockPoint] = if chart.scroll_clocks.is_empty() { &fallback } else { &chart.scroll_clocks };
        let routes = [0, 1, 2].map(|r| points.iter().filter(|p| p.branch_id < 0 || p.route as usize == r).cloned().collect());
        ScrollClockTimeline { routes, offset_ms }
    }

    /// OpenTaiko plays only the Normal copy of a common note, so it reads the Normal clock.
    pub fn route_of(note: &ChartNote) -> BranchRoute {
        if note.branch_id < 0 { BranchRoute::Normal } else { note.route }
    }

    /// In sixteenth notes, at the time's whole millisecond.
    pub fn at16(&self, route: BranchRoute, at: f64) -> f64 {
        let points = &self.routes[route as usize];
        let now = time::ms(at);
        let low = points.partition_point(|p| time::ms(p.time) <= now);
        let point = &points[low.saturating_sub(1)];
        point.clock * 16.0 + (now as f64 + self.offset_ms - point.raw_ms) * point.bpm / 15000.0
    }
}

fn cut(pixels: f64) -> f64 {
    if pixels.is_finite() { pixels.trunc() } else { pixels }
}

/// The SCROLL a note moves by: BM-scroll ignores the chart's.
pub fn scroll_x(note: &ChartNote) -> f64 {
    if note.scroll_mode == ScrollMode::BMScroll { 1.0 } else { note.scroll_x }
}

pub fn scroll_y(note: &ChartNote) -> f64 {
    if note.scroll_mode == ScrollMode::BMScroll { 0.0 } else { note.scroll_y }
}

fn standing(note: &ChartNote, now: f64) -> bool {
    note.sudden_move != f64::INFINITY && (time::ms(now) as f64) < time::millis(note.time) - time::ms(note.sudden_move) as f64
}

fn place(note: &ChartNote, now: f64, clocks: &ScrollClockTimeline, travel: f64, at: f64, clock: f64, standing: bool) -> (f64, f64) {
    let now_ms = time::ms(now) as f64;
    let (head, at) = (time::millis(note.time), time::millis(at));
    if note.scroll_mode == ScrollMode::Normal {
        let ms = at - now_ms;
        let ms_move = if standing { time::ms(note.sudden_move) as f64 + (at - head) } else { ms };
        return (
            cut(note.scroll_x * ms_move * note.bpm / 240000.0 * travel),
            if note.scroll_y == 0.0 { 0.0 } else { cut(note.scroll_y * ms * note.bpm / 240000.0 * travel) },
        );
    }
    let route = ScrollClockTimeline::route_of(note);
    let sixteenths = clock * 16.0 - clocks.at16(route, now);
    let sixteenths_move = if standing {
        clocks.at16(route, note.time) - clocks.at16(route, note.time - note.sudden_move) + (clock - note.scroll_clock) * 16.0
    } else {
        sixteenths
    };
    let y = scroll_y(note);
    (cut(scroll_x(note) * sixteenths_move / 16.0 * travel), if y == 0.0 { 0.0 } else { cut(y * sixteenths / 16.0 * travel) })
}

/// A note's distance from the judge on both axes, as OpenTaiko places it for its scroll mode.
pub fn distance(note: &ChartNote, now: f64, clocks: &ScrollClockTimeline, travel: f64) -> (f64, f64) {
    place(note, now, clocks, travel, note.time, note.scroll_clock, standing(note, now))
}

/// A long note's tail, placed on its own by the head's BPM, SCROLL and mode.
pub fn tail_distance(note: &ChartNote, now: f64, clocks: &ScrollClockTimeline, travel: f64) -> (f64, f64) {
    place(note, now, clocks, travel, note.end_time, note.end_scroll_clock, standing(note, now))
}

/// A note is drawn once its #SUDDEN appearance time has come.
pub fn appeared(note: &ChartNote, now: f64) -> bool {
    !(note.sudden_hides_roll() && note.is_long()) && now >= note.time - note.sudden_show
}

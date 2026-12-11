//! The canonical text of a parsed chart and its content hash: ports of TJAParser
//! `Runtime/ChartCanonical.cs` and `Runtime/ChartHash.cs`. Two files that play the same give the
//! same text; the hash is `v2:` + SHA-256 (hex) of it.

use sha2::{Digest, Sha256};

use crate::chart::*;
use crate::lines::{self, TjaLine};
use crate::number::{format_r, round_digits};
use crate::parser::{self, TjaError};
use crate::song_info::{self, COURSE_NAMES};

pub const VERSION: i32 = 2;

struct Writer {
    out: String,
}

impl Writer {
    fn tag(&mut self, tag: &str) -> &mut Self {
        self.out.push_str(tag);
        self
    }
    fn end(&mut self) {
        self.out.push('\n');
    }
    fn section(&mut self, name: &str, count: usize) {
        self.tag(name).i(count as i64).end();
    }
    fn s(&mut self, field: &str) -> &mut Self {
        self.out.push(' ');
        self.out.push_str(field);
        self
    }
    fn b(&mut self, value: bool) -> &mut Self {
        self.out.push_str(if value { " 1" } else { " 0" });
        self
    }
    fn i(&mut self, value: i64) -> &mut Self {
        self.out.push(' ');
        self.out.push_str(&value.to_string());
        self
    }
    fn word(&mut self, target: NoteRef, tail: bool) -> &mut Self {
        let (letter, index) = match target {
            NoteRef::Bar(index) => ("b", index),
            NoteRef::Note(index) => (if tail { "t" } else { "n" }, index),
        };
        self.out.push(' ');
        self.out.push_str(letter);
        self.out.push_str(&index.to_string());
        self
    }
    fn n(&mut self, value: f64) -> &mut Self {
        self.out.push(' ');
        self.out.push_str(&number(value));
        self
    }
}

/// A number as the shortest decimal that reads back to the same double; negative zero as 0,
/// infinities as inf / -inf.
pub fn number(value: f64) -> String {
    if value.is_nan() {
        "nan".into()
    } else if value == f64::INFINITY {
        "inf".into()
    } else if value == f64::NEG_INFINITY {
        "-inf".into()
    } else if value == 0.0 {
        "0".into()
    } else {
        format_r(value)
    }
}

/// BPM × SCROLL, rounded so that 120 × 1 and 240 × 0.5 read the same.
fn speed(bpm: f64, scroll: f64) -> f64 {
    round_digits(bpm * scroll, 9)
}

/// A beat clock, in measures, to twelve decimals.
fn clock(measures: f64) -> f64 {
    round_digits(measures, 12)
}

fn note(w: &mut Writer, tag: &str, n: &ChartNote) {
    w.tag(tag).i(n.kind as i64).n(n.time).n(n.end_time);
    match n.scroll_mode {
        ScrollMode::Normal => {
            w.s("nm").n(speed(n.bpm, n.scroll_x)).n(speed(n.bpm, n.scroll_y));
        }
        ScrollMode::BMScroll => {
            w.s("bm").n(clock(n.scroll_clock)).n(clock(n.end_scroll_clock)).n(1.0).n(0.0);
        }
        ScrollMode::HBScroll => {
            w.s("hb").n(clock(n.scroll_clock)).n(clock(n.end_scroll_clock)).n(n.scroll_x).n(n.scroll_y);
        }
    }
    w.n(n.sudden_show).n(n.sudden_move).i(n.balloon_hits as i64).i(n.branch_id as i64).i(n.route as i64).b(n.display).b(n.is_branch_start).end();
}

/// Points at one time on one route collapse to the last; a point that keeps the BPM of the
/// previous one on its route changes nothing and goes.
fn timeline(points: &[ChartClockPoint]) -> Vec<&ChartClockPoint> {
    let mut kept: Vec<&ChartClockPoint> = Vec::with_capacity(points.len());
    for point in points {
        let same_route = kept.last().is_some_and(|last| last.branch_id == point.branch_id && last.route == point.route);
        if same_route && kept.last().unwrap().time == point.time {
            *kept.last_mut().unwrap() = point;
        } else if same_route && kept.last().unwrap().bpm == point.bpm {
            continue;
        } else {
            kept.push(point);
        }
    }
    kept
}

pub fn write(chart: &TaikoChart) -> String {
    let mut w = Writer { out: String::new() };
    w.out.push_str(&format!("tjaparser-canonical {VERSION}\n"));
    w.tag("chart").n(chart.duration).end();

    w.section("notes", chart.notes.len());
    for n in &chart.notes {
        note(&mut w, "n", n);
    }
    w.section("bars", chart.bars.len());
    for bar in &chart.bars {
        note(&mut w, "b", bar);
    }

    w.section("branches", chart.branches.len());
    for br in &chart.branches {
        w.tag("br")
            .i(br.id as i64)
            .n(br.time)
            .n(br.end_time)
            .n(br.decision_time)
            .i(br.condition as i64)
            .n(br.thresholds[0][0])
            .n(br.thresholds[0][1])
            .b(br.big_only)
            .b(br.less)
            .b(br.hold_routes[0])
            .b(br.hold_routes[1])
            .b(br.hold_routes[2])
            .i(br.routes[0] as i64)
            .i(br.routes[1] as i64)
            .i(br.routes[2] as i64);
        for first in br.first_entries {
            match first {
                None => w.s("-"),
                Some(target) => w.word(target, false),
            };
        }
        if !br.same_from_every_route() {
            w.s("from").n(br.thresholds[1][0]).n(br.thresholds[1][1]).n(br.thresholds[2][0]).n(br.thresholds[2][1]);
        }
        w.end();
    }

    w.section("sections", chart.sections.len());
    for s in &chart.sections {
        w.tag("s").n(s.time).i(s.branch_id as i64).i(s.route as i64).end();
    }
    w.section("judgemoves", chart.judge_moves.len());
    for j in &chart.judge_moves {
        w.tag("j").n(j.time).n(j.duration).n(j.move_x).n(j.move_y).n(j.from_x).n(j.from_y).end();
    }
    w.section("levelholds", chart.level_holds.len());
    for t in &chart.level_holds {
        w.tag("l").n(*t).end();
    }
    w.section("gogos", chart.gogos.len());
    for g in &chart.gogos {
        w.tag("g").n(g.time).b(g.on).i(g.branch_id as i64).i(g.route as i64).end();
    }

    // The beat clock's BPM timeline matters only where something scrolls by the beat clock.
    let by_clock = chart.notes.iter().chain(&chart.bars).any(|n| n.scroll_mode != ScrollMode::Normal);
    let clocks = if by_clock { timeline(&chart.scroll_clocks) } else { Vec::new() };
    w.section("clocks", clocks.len());
    for c in clocks {
        w.tag("c").n(c.time).n(clock(c.clock)).n(c.bpm).i(c.branch_id as i64).i(c.route as i64).end();
    }

    w.section("notelists", chart.note_lists.len());
    for list in &chart.note_lists {
        w.tag("list").i(list.len() as i64);
        for entry in list {
            w.word(entry.target, entry.is_tail);
        }
        w.end();
    }
    w.out
}

pub fn hash_of_canonical(canonical: &str) -> String {
    let sum = Sha256::digest(canonical.as_bytes());
    let mut hex = format!("v{VERSION}:");
    for byte in sum {
        hex.push_str(&format!("{byte:02x}"));
    }
    hex
}

pub fn hash(chart: &TaikoChart) -> String {
    hash_of_canonical(&write(chart))
}

/// One block of a file with its content hash, or the parser's message.
#[derive(Clone, Debug)]
pub struct BlockHash {
    pub course: &'static str,
    pub side: &'static str,
    pub level: i32,
    pub is_branching: bool,
    pub result: Result<String, String>,
}

/// Every block the game can list, each parsed as the game plays it (C# `ChartHash.OfFile`).
pub fn hash_file(text: &str) -> Result<Vec<BlockHash>, TjaError> {
    if text.trim().is_empty() {
        return Err(TjaError::Format("The TJA chart is empty.".into()));
    }
    let lines: Vec<TjaLine> = lines::read(text);
    let info = song_info::read(&lines)?;
    Ok(info
        .blocks
        .iter()
        .map(|block| BlockHash {
            course: COURSE_NAMES[block.difficulty],
            side: block.side,
            level: block.level,
            is_branching: block.is_branching,
            result: parser::parse_lines(text, &lines, &block.course, block.side).map(|chart| hash(&chart)).map_err(|e| e.to_string()),
        })
        .collect())
}

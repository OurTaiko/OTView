//! The parser: a port of TJAParser `Runtime/TjaParser.cs` as it parses for play
//! (`TjaParser.Parse`), statement by statement, so that the chart and its canonical text come
//! out the same. Not ported: the editor's analysis (diagnostics with spans, source map,
//! position capture), the exact scoring clock (`TjaFraction`, `ChartNote.ScoreDuration`), and
//! `NoteMoji`. Warning texts are this port's own; errors stop the read as they do in C#.

use std::collections::HashSet;

use crate::chart::*;
use crate::lines::{self, LineKind, TjaLine};
use crate::number::{parse_double, parse_int, time, tja_number};
use crate::song_info;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TjaError {
    /// C# `FormatException`: the block cannot be played as written.
    Format(String),
    /// C# `NotSupportedException`: a note the parser does not know.
    NotSupported(String),
    /// C# `ArgumentException`: an unknown side.
    Argument(String),
}

impl std::fmt::Display for TjaError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            TjaError::Format(m) | TjaError::NotSupported(m) | TjaError::Argument(m) => f.write_str(m),
        }
    }
}

impl std::error::Error for TjaError {}

type Result<T> = std::result::Result<T, TjaError>;

fn format_error<T>(message: impl Into<String>) -> Result<T> {
    Err(TjaError::Format(message.into()))
}

pub const SIDES: [&str; 3] = ["single", "p1", "p2"];

/// The side of a block whose `#START` names this player.
pub fn side_of_start(player: &str) -> &'static str {
    match player {
        "P1" => "p1",
        "P2" => "p2",
        _ => "single",
    }
}

/// A numeric COURSE (0–4) by its name; any other value as written.
fn course_name(value: &str) -> String {
    match parse_int(value) {
        Some(n) if (0..song_info::COURSE_NAMES.len() as i32).contains(&n) => song_info::COURSE_NAMES[n as usize].to_string(),
        _ => value.to_string(),
    }
}

fn same_course(course: &str, requested: &str) -> bool {
    let difficulty = song_info::difficulty_of(course);
    let wanted = song_info::difficulty_of(requested);
    if difficulty.is_some() || wanted.is_some() {
        return difficulty == wanted;
    }
    course_name(course).to_lowercase() == course_name(requested).to_lowercase()
}

/// Parses the block of the requested course on the requested side (`single`, `p1` or `p2`).
pub fn parse(text: &str, requested_course: &str, requested_side: &str) -> Result<TaikoChart> {
    parse_lines(text, &lines::read(text), requested_course, requested_side)
}

/// The same from the file's lines already read.
pub fn parse_lines(text: &str, lines: &[TjaLine], requested_course: &str, requested_side: &str) -> Result<TaikoChart> {
    ChartParser::default().run(text, lines, requested_course, requested_side)
}

/// `inf` or `infinity` in any case, spelled `Infinity` (C# `Infinity.Replace`).
fn spell_infinity(value: &str) -> String {
    let lower = value.to_ascii_lowercase();
    let mut out = String::with_capacity(value.len());
    let mut i = 0;
    while i < value.len() {
        if lower[i..].starts_with("inf") {
            out.push_str("Infinity");
            i += if lower[i..].starts_with("infinity") { 8 } else { 3 };
        } else {
            let c = value[i..].chars().next().unwrap();
            out.push(c);
            i += c.len_utf8();
        }
    }
    out
}

fn not_e_or_space(c: char) -> bool {
    !c.is_whitespace() && c != 'e' && c != 'E'
}

/// C# `ComplexParts.Split`: `(?<=[^e\s])\s*(?=[+-])|(?<=[^e\s])\s+(?=[^e\s])`, ignoring case.
fn split_complex(value: &str) -> Vec<String> {
    let chars: Vec<char> = value.chars().collect();
    let mut parts = Vec::new();
    let (mut start, mut pos) = (0usize, 0usize);
    while pos <= chars.len() {
        let mut matched = None;
        if pos > 0 && not_e_or_space(chars[pos - 1]) {
            let mut end = pos;
            while end < chars.len() && chars[end].is_whitespace() {
                end += 1;
            }
            if end < chars.len() && (chars[end] == '+' || chars[end] == '-' || (end > pos && not_e_or_space(chars[end]))) {
                matched = Some(end);
            }
        }
        match matched {
            Some(end) => {
                parts.push(chars[start..pos].iter().collect());
                start = end;
                pos = if end == pos { pos + 1 } else { end };
            }
            None => pos += 1,
        }
    }
    parts.push(chars[start.min(chars.len())..].iter().collect());
    parts
}

/// OpenTaiko `#SCROLL`: a real number, or with an `i` a complex one whose imaginary part is the
/// vertical speed.
pub(crate) fn scroll(value: &str) -> Option<(f64, f64)> {
    if !value.contains('i') {
        return tja_number(&spell_infinity(value)).map(|x| (x, 0.0));
    }
    let parts = split_complex(value);
    let mut ri = [0.0f64; 2];
    let first = if parts[0].ends_with('i') { 1 } else { 0 };
    for k in 0..(2 - first).min(parts.len()) {
        let mut part = spell_infinity(&parts[k]).replace(' ', "");
        if first + k == 1 && part.ends_with('i') {
            part = part.trim_end_matches('i').to_string();
            if part.is_empty() || part.ends_with('+') || part.ends_with('-') {
                part.push('1');
            }
        }
        ri[first + k] = parse_double(&part)?;
    }
    Some((ri[0], ri[1]))
}

/// A command's name, upper case: what stands before its first space or tab.
fn command_key(command: &str) -> String {
    command.split([' ', '\t']).next().unwrap_or("").to_uppercase()
}

fn scroll_mode_of(command: &str) -> Option<ScrollMode> {
    match command_key(command).as_str() {
        "#NMSCROLL" => Some(ScrollMode::Normal),
        "#BMSCROLL" => Some(ScrollMode::BMScroll),
        "#HBSCROLL" => Some(ScrollMode::HBScroll),
        _ => None,
    }
}

const UNUSED: i32 = 14;

/// A note character's value: its NoteKind number, with A and B read as 3 and 4 and `partner`
/// set; -1 for lower case and symbols.
pub(crate) fn note_value(c: char) -> (i32, bool) {
    let value = match c {
        '0'..='9' => c as i32 - '0' as i32,
        'A'..='Z' => c as i32 - 'A' as i32 + 10,
        _ => -1,
    };
    if value == 10 || value == 11 { (value - 10 + 3, true) } else { (value, false) }
}

/// Whether a note line has a character that makes a note (`SongInfo`'s HasNotes).
pub(crate) fn has_note(line: &str) -> bool {
    let chars: Vec<char> = line.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '[' {
            match chars[i..].iter().position(|c| *c == ']') {
                None => break,
                Some(close) => {
                    i += close + 1;
                    continue;
                }
            }
        }
        let (value, _) = note_value(chars[i]);
        if value > 0 && value != 8 && value != UNUSED && NoteKind::from_value(value).is_some() {
            return true;
        }
        i += 1;
    }
    false
}

/// OpenTaiko ParseBalloon: comma-separated whole numbers, read up to the first empty item.
fn balloons(value: &str) -> Option<Vec<i32>> {
    let mut hits = Vec::new();
    for item in value.split(',') {
        if item.is_empty() {
            break;
        }
        hits.push(parse_int(item)?);
    }
    Some(hits)
}

/// C# `TimingState` without the scoring clock: where the cursor is, with every place its run's
/// start plus the run's share of the measure, and the starts summed with what each sum loses.
#[derive(Clone)]
struct TimingState {
    raw_ms: f64,
    beat: f64,
    bpm: f64,
    measure: f64,
    scroll_x: f64,
    scroll_y: f64,
    clock16: f64,
    sudden_show: f64,
    sudden_move: f64,
    barline: bool,
    gogo: bool,
    mode: ScrollMode,
    start: [f64; 3],
    lost: [f64; 3],
    run_whole: [f64; 3],
    run_bpm: f64,
    run_measure: f64,
    run_slots: i32,
    run_count: i32,
}

impl TimingState {
    fn new(bpm: f64, mode: ScrollMode) -> Self {
        TimingState {
            raw_ms: 0.0,
            beat: 0.0,
            bpm,
            measure: 1.0,
            scroll_x: 1.0,
            scroll_y: 0.0,
            clock16: 0.0,
            sudden_show: f64::INFINITY,
            sudden_move: f64::INFINITY,
            barline: true,
            gogo: false,
            mode,
            start: [0.0; 3],
            lost: [0.0; 3],
            run_whole: [0.0; 3],
            run_bpm: 0.0,
            run_measure: 0.0,
            run_slots: 0,
            run_count: 0,
        }
    }

    /// The cursor moves one slot of a measure divided in `slots`.
    fn step(&mut self, slots: i32) {
        if self.run_count == 0 || slots != self.run_slots || self.bpm != self.run_bpm || self.measure != self.run_measure {
            self.end();
            self.run_slots = slots;
            self.run_bpm = self.bpm;
            self.run_measure = self.measure;
            self.run_whole = [15000.0 / self.bpm * self.measure * 16.0, 4.0 * self.measure, self.measure * 16.0];
        }
        self.run_count += 1;
        self.raw_ms = self.sum(0, self.part(0)).0;
        self.beat = self.sum(1, self.part(1)).0;
        self.clock16 = self.sum(2, self.part(2)).0;
    }

    /// The cursor moves by a length of its own: an empty measure, a #DELAY.
    fn move_by(&mut self, ms: f64, beats: f64, sixteenths: f64) {
        self.end();
        for (i, x) in [ms, beats, sixteenths].into_iter().enumerate() {
            let (total, loses) = self.sum(i, x);
            self.start[i] = total;
            self.lost[i] = loses;
        }
        self.raw_ms = self.start[0];
        self.beat = self.start[1];
        self.clock16 = self.start[2];
    }

    fn move_measure(&mut self) {
        self.move_by(15000.0 / self.bpm * self.measure * 16.0, 4.0 * self.measure, self.measure * 16.0);
    }

    /// The run ends where the cursor is.
    fn end(&mut self) {
        if self.run_count == 0 {
            return;
        }
        for i in 0..3 {
            let (total, loses) = self.sum(i, self.part(i));
            self.start[i] = total;
            self.lost[i] = loses;
        }
        self.run_count = 0;
    }

    /// The run's share of the measure.
    fn part(&self, i: usize) -> f64 {
        if self.run_count == self.run_slots { self.run_whole[i] } else { self.run_whole[i] * self.run_count as f64 / self.run_slots as f64 }
    }

    /// start[i] + x with what the sums before it lost, and what this one loses (Knuth's two-sum).
    fn sum(&self, i: usize, x: f64) -> (f64, f64) {
        let s = self.start[i];
        let y = x + self.lost[i];
        let t = s + y;
        let b = t - s;
        let a = t - b;
        (t, (s - a) + (y - b))
    }
}

#[derive(Clone)]
enum Token {
    /// A command line whole.
    Command(String),
    /// One note character, with an inline balloon count (`[10]`) if it has one.
    Note(char, Option<String>),
}

/// A note or bar while the block is read: by its index in the order created.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
struct Made {
    bar: bool,
    index: usize,
}

struct MadeEntry {
    target: Made,
    is_tail: bool,
}

fn max_option(values: &[Option<f64>; 3]) -> Option<f64> {
    values.iter().flatten().copied().fold(None, |max: Option<f64>, v| Some(max.map_or(v, |m| if v > m { v } else { m })))
}

#[derive(Default)]
struct ChartParser {
    chart: TaikoChart,
    notes: Vec<ChartNote>,
    bars: Vec<ChartNote>,
    lists: Vec<Vec<MadeEntry>>,
    first_entries: Vec<[Option<Made>; 3]>,
    tokens: Vec<Token>,
    token_lines: Vec<u32>,
    line: u32,
    offset_ms: f64,
    balloons: [Vec<i32>; 3],
    balloon_index: [usize; 3],
    pending: Vec<usize>,
    pending_notes: i32,
    state: Option<TimingState>,
    branch_start: Option<TimingState>,
    /// The branch being read: its index in `chart.branches`.
    branch: Option<usize>,
    routes_seen: [bool; 3],
    route: BranchRoute,
    has_route: bool,
    branch_bar: bool,
    last_bar: [Option<f64>; 3],
    roll_end_after_bar: [Option<f64>; 3],
    open_roll: [Option<usize>; 3],
    closed_rolls: HashSet<usize>,
    /// The first of the current branch's three lists in `lists`.
    route_lists: usize,
    warned: HashSet<String>,
    warned_common_in_branch: bool,
}

impl ChartParser {
    fn state(&mut self) -> &mut TimingState {
        self.state.as_mut().expect("timing state")
    }

    fn now(&self) -> f64 {
        time::on_grid(self.state.as_ref().expect("timing state").raw_ms - self.offset_ms)
    }

    fn in_route(&self) -> bool {
        self.branch.is_some() && self.has_route
    }

    fn branch_id(&self) -> i32 {
        if self.in_route() { self.branch.unwrap() as i32 } else { -1 }
    }

    fn entries(&self) -> usize {
        if self.in_route() { self.route_lists + self.route as usize } else { 0 }
    }

    fn first_route(&self) -> usize {
        if self.in_route() { self.route as usize } else { 0 }
    }

    fn last_route(&self) -> usize {
        if self.in_route() { self.route as usize } else { 2 }
    }

    fn warn(&mut self, message: impl Into<String>) {
        let message = message.into();
        if self.warned.insert(message.clone()) {
            self.chart.warnings.push(if self.line > 0 { format!("{message} (line {})", self.line) } else { message });
        }
    }

    fn error<T>(&self, message: impl Into<String>) -> Result<T> {
        let message = message.into();
        format_error(if self.line > 0 { format!("{message} (line {})", self.line) } else { message })
    }

    /// A number the block needs; one that does not read is an error.
    fn read_number(&self, value: &str) -> Result<f64> {
        match tja_number(value) {
            Some(n) => Ok(n),
            None => self.error(format!("The number '{value}' is unreadable.")),
        }
    }

    fn run(mut self, text: &str, lines: &[TjaLine], requested_course: &str, requested_side: &str) -> Result<TaikoChart> {
        if text.trim().is_empty() {
            return format_error("The TJA chart is empty.");
        }
        if !SIDES.contains(&requested_side) {
            return Err(TjaError::Argument(format!("Unknown side '{requested_side}'.")));
        }
        let mut end_line = 0;
        let mut global_balloons: [Vec<i32>; 3] = Default::default();
        let mut seen_course = false;
        let mut course = "Oni".to_string();
        // BPM, OFFSET and LEVEL as written, with their lines; only the values in force for the
        // block played are read.
        let (mut bpm, mut offset, mut level): (Option<(String, u32)>, Option<(String, u32)>, Option<(String, u32)>) = (None, None, None);
        let (mut reading, mut found, mut ended) = (false, false, false);
        let mut start_mode = ScrollMode::Normal;
        for line in lines {
            self.line = line.line;
            match line.kind {
                LineKind::Start => {
                    reading = same_course(&course, requested_course) && side_of_start(&line.value) == requested_side;
                    if reading {
                        found = true;
                        self.chart.course = course_name(&course).split('_').next().unwrap_or("").to_string();
                        self.chart.level = match &level {
                            Some((value, at)) => {
                                self.line = *at;
                                self.read_number(value)? as i32
                            }
                            None => 0,
                        };
                    }
                }
                LineKind::End => {
                    if !reading {
                        continue;
                    }
                    if line.implicit {
                        self.warn("#END is missing");
                    }
                    end_line = line.line;
                    ended = true;
                    break;
                }
                LineKind::Body => {
                    if !reading {
                        continue;
                    }
                    if line.text.starts_with('#') {
                        self.tokens.push(Token::Command(line.text.clone()));
                        self.token_lines.push(line.line);
                    } else {
                        self.note_tokens(line)?;
                    }
                }
                LineKind::Other => {
                    if seen_course && let Some(mode) = scroll_mode_of(&line.text) {
                        start_mode = mode;
                    }
                }
                LineKind::Header => {
                    let value = &line.value;
                    match line.key.as_str() {
                        "TITLE" => self.chart.title = value.clone(),
                        "SUBTITLE" => self.chart.subtitle = value.trim_start_matches(['-', '+']).to_string(),
                        "BPM" => bpm = Some((value.clone(), line.line)),
                        "OFFSET" => offset = Some((value.clone(), line.line)),
                        "COURSE" => {
                            course = value.clone();
                            level = None;
                            seen_course = true;
                            start_mode = ScrollMode::Normal;
                            self.balloons = global_balloons.clone();
                        }
                        "LEVEL" => level = Some((value.clone(), line.line)),
                        // OpenTaiko: BALLOON is the Normal route's list; each header replaces its route's list.
                        "BALLOON" | "BALLOONNOR" | "BALLOONEXP" | "BALLOONMAS" => {
                            let route = match line.key.as_str() {
                                "BALLOONEXP" => 1,
                                "BALLOONMAS" => 2,
                                _ => 0,
                            };
                            match balloons(value) {
                                None => self.warn(format!("Unreadable balloon header '{}'", line.text)),
                                Some(hits) => {
                                    if !seen_course {
                                        global_balloons[route] = hits.clone();
                                    }
                                    self.balloons[route] = hits;
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
        }
        if !found || !ended {
            return format_error(format!("Course '{requested_course}' ({requested_side}) was not found."));
        }
        if let Some((value, at)) = &bpm {
            self.line = *at;
            self.chart.bpm = self.read_number(value)?;
        }
        // OFFSET to the grid of chart times.
        if let Some((value, at)) = &offset {
            self.line = *at;
            self.chart.offset = time::on_grid(self.read_number(value)? * 1000.0);
        }
        if !(self.chart.bpm > 0.0) || self.chart.bpm.is_infinite() {
            self.line = bpm.as_ref().map_or(0, |(_, at)| *at);
            return self.error("BPM must be positive and finite.");
        }

        self.offset_ms = time::millis(self.chart.offset);
        self.state = Some(TimingState::new(self.chart.bpm, start_mode));
        self.lists.push(Vec::new());
        self.add_clock_point();
        self.read(end_line)?;
        Ok(self.finish())
    }

    /// A note line's tokens: one per character, spaces skipped. `[…]` stays on the note before
    /// it, as in `7[10]`, and must close on the same line.
    fn note_tokens(&mut self, line: &TjaLine) -> Result<()> {
        let chars: Vec<char> = line.text.chars().collect();
        let mut i = 0;
        while i < chars.len() {
            let c = chars[i];
            if c.is_whitespace() {
                i += 1;
                continue;
            }
            if c != '[' {
                self.tokens.push(Token::Note(c, None));
                self.token_lines.push(line.line);
                i += 1;
                continue;
            }
            self.line = line.line;
            let Some(close) = chars[i..].iter().position(|c| *c == ']').map(|p| i + p) else {
                return self.error(format!("Unclosed [ in '{}'.", line.text));
            };
            let count: String = chars[i..=close].iter().filter(|c| !c.is_whitespace()).collect();
            match self.tokens.last_mut() {
                Some(Token::Note(note, inline @ None)) if i > 0 && *note != ',' => *inline = Some(count),
                _ => return self.error(format!("[ ] must follow a note in '{}'.", line.text)),
            }
            i = close + 1;
        }
        Ok(())
    }

    /// A BPM point of the beat clock where the cursor is, on the current route or, outside a
    /// route, on all of them.
    fn add_clock_point(&mut self) {
        let state = self.state.as_ref().expect("timing state");
        let point = ChartClockPoint {
            time: self.now(),
            raw_ms: state.raw_ms,
            clock: state.clock16 / 16.0,
            bpm: state.bpm,
            branch_id: self.branch_id(),
            route: self.route,
        };
        self.chart.scroll_clocks.push(point);
    }

    fn read(&mut self, end_line: u32) -> Result<()> {
        for t in 0..self.tokens.len() {
            self.line = self.token_lines[t];
            match &self.tokens[t] {
                Token::Note(',', _) => self.flush(true)?,
                Token::Command(command) if is_branch_command(&command_key(command)) => {
                    let command = command.clone();
                    self.flush_commands()?;
                    self.line = self.token_lines[t];
                    self.command(&command)?;
                }
                token => {
                    if matches!(token, Token::Note(..)) {
                        self.pending_notes += 1;
                    }
                    self.pending.push(t);
                }
            }
        }
        // OpenTaiko reads notes after the last comma as a measure of their own.
        if self.pending_notes > 0 {
            self.warn("The last measure has no comma");
            self.flush(false)?;
        } else {
            self.flush_commands()?;
        }
        self.line = end_line;
        // #BRANCHEND is optional before #END.
        if self.branch.is_some() {
            self.end_branch();
        }
        // OpenTaiko (TaikoJiro compatibility): #END ends unended rolls.
        for head in self.open_rolls() {
            self.warn("A roll was ended by #END");
            self.close_roll(head)?;
        }
        self.chart.duration = self.chart.duration.max(self.now());
        Ok(())
    }

    /// The lists in their final order: notes and bars by time as C# `List.Sort` leaves them,
    /// the events by time keeping source order, and every reference moved to the new places.
    fn finish(mut self) -> TaikoChart {
        let note_order = dotnet_sort(&self.notes);
        let bar_order = dotnet_sort(&self.bars);
        let place = |order: &[usize]| {
            let mut places = vec![0usize; order.len()];
            for (to, from) in order.iter().enumerate() {
                places[*from] = to;
            }
            places
        };
        let (note_place, bar_place) = (place(&note_order), place(&bar_order));
        let resolve = |made: Made| if made.bar { NoteRef::Bar(bar_place[made.index]) } else { NoteRef::Note(note_place[made.index]) };
        let mut chart = self.chart;
        chart.notes = note_order.iter().map(|i| self.notes[*i].clone()).collect();
        chart.bars = bar_order.iter().map(|i| self.bars[*i].clone()).collect();
        chart.note_lists =
            self.lists.drain(..).map(|list| list.into_iter().map(|e| ChartEntry { target: resolve(e.target), is_tail: e.is_tail }).collect()).collect();
        for (branch, firsts) in chart.branches.iter_mut().zip(&self.first_entries) {
            for r in 0..3 {
                branch.first_entries[r] = firsts[r].map(resolve);
            }
        }
        sort_stable(&mut chart.gogos, |g| g.time);
        sort_stable(&mut chart.tempos, |t| t.time);
        sort_stable(&mut chart.scroll_clocks, |c| c.time);
        sort_stable(&mut chart.lane_alphas, |a| a.start_time);
        sort_stable(&mut chart.judge_moves, |m| m.time);
        link_judge_moves(&mut chart.judge_moves);
        chart
    }

    fn flush_commands(&mut self) -> Result<()> {
        if self.pending_notes > 0 {
            return self.error("A comma is missing before the branch command.");
        }
        let pending = std::mem::take(&mut self.pending);
        for t in pending {
            self.line = self.token_lines[t];
            if let Token::Command(command) = self.tokens[t].clone() {
                self.command(&command)?;
            }
        }
        Ok(())
    }

    /// The distinct heads still open on the routes being written, in route order.
    fn open_rolls(&self) -> Vec<usize> {
        let mut heads = Vec::new();
        for r in self.first_route()..=self.last_route() {
            if let Some(head) = self.open_roll[r]
                && !heads.contains(&head)
            {
                heads.push(head);
            }
        }
        heads
    }

    /// Ends a long note here on the routes being written.
    fn close_roll(&mut self, note: usize) -> Result<()> {
        if self.in_route() && self.notes[note].branch_id < 0 {
            return self.error("A roll opened before the branch ends inside a route.");
        }
        let now = self.now();
        if self.closed_rolls.insert(note) {
            let state = self.state.as_ref().expect("timing state");
            let (bpm, clock) = (state.bpm, state.clock16 / 16.0);
            let head = &mut self.notes[note];
            head.end_time = now;
            head.tail_bpm = bpm;
            head.end_scroll_clock = clock;
        }
        for r in self.first_route()..=self.last_route() {
            if self.open_roll[r] == Some(note) {
                self.open_roll[r] = None;
                self.roll_end_after_bar[r] = Some(self.roll_end_after_bar[r].unwrap_or(now).max(now));
            }
        }
        let entries = self.entries();
        self.lists[entries].push(MadeEntry { target: Made { bar: false, index: note }, is_tail: true });
        Ok(())
    }

    fn end_branch(&mut self) {
        let id = self.branch.expect("a branch");
        // OpenTaiko: a branch without #N plays an empty normal route.
        if !self.routes_seen[0] {
            self.warn(format!("Branch {id} has no #N"));
        }
        let now = self.now();
        let branch = &mut self.chart.branches[id];
        // Match Fanmade's image renderer: omitted E uses N; omitted M uses E.
        if !self.routes_seen[1] {
            branch.routes[1] = BranchRoute::Normal;
        }
        if !self.routes_seen[2] {
            branch.routes[2] = branch.routes[1];
        }
        branch.end_time = now;
        self.branch = None;
        self.has_route = false;
        self.branch_bar = false;
        // OpenTaiko GotoBranchEnd: every route's beat clock continues from here.
        self.add_clock_point();
    }

    fn start_branch(&mut self, arg: &str) {
        if self.branch.is_some() {
            self.end_branch();
        }
        self.add_clock_point();
        self.branch_start = self.state.clone();
        let mut branch = ChartBranch {
            id: self.chart.branches.len() as i32,
            time: self.now(),
            end_time: 0.0,
            decision_time: 0.0,
            condition: BranchCondition::None,
            thresholds: [[0.0; 2]; 3],
            big_only: false,
            less: false,
            hold_routes: [false; 3],
            first_entries: [None; 3],
            routes: BranchRoute::ALL,
        };
        self.read_condition(&mut branch, arg);
        branch.decision_time = self.judge_time(matches!(branch.condition, BranchCondition::Drumroll | BranchCondition::BalloonHits));
        self.branch = Some(self.chart.branches.len());
        self.chart.branches.push(branch);
        self.first_entries.push([None; 3]);
        self.route_lists = self.lists.len();
        for _ in 0..3 {
            self.lists.push(Vec::new());
        }
        self.routes_seen = [false; 3];
        self.has_route = false;
        self.warned_common_in_branch = false;
    }

    /// OpenTaiko judges a branch at the latest bar line before it, or four beats before the
    /// chart if there is none; for drumroll and balloon conditions it waits for a roll ending
    /// in that last measure. Never after the branch itself.
    fn judge_time(&self, wait_for_rolls: bool) -> f64 {
        let mut judge = max_option(&self.last_bar).unwrap_or_else(|| time::on_grid(-240000.0 / self.chart.bpm - self.offset_ms));
        if wait_for_rolls
            && let Some(roll_end) = max_option(&self.roll_end_after_bar)
            && roll_end > judge
        {
            judge = roll_end.min(self.now());
        }
        judge
    }

    /// OpenTaiko `#BRANCHSTART`: `type, expert, master[, l|m]`; a missing comma after the type is
    /// tolerated. An empty or unreadable condition keeps the current route.
    fn read_condition(&mut self, target: &mut ChartBranch, arg: &str) {
        target.condition = BranchCondition::None;
        // C#: Regex.Replace(arg, @"(?<=^\s*[a-zA-Z]+)\s*(?=\d)", ",")
        let lead = arg.len() - arg.trim_start().len();
        let letters = arg[lead..].bytes().take_while(|b| b.is_ascii_alphabetic()).count();
        let after = &arg[lead + letters..];
        let arg = if letters > 0 && after.trim_start().starts_with(|c: char| c.is_ascii_digit()) {
            format!("{},{}", &arg[..lead + letters], after.trim_start())
        } else {
            arg.to_string()
        };
        if arg.trim().is_empty() {
            return;
        }
        let parts: Vec<&str> = arg.split(',').map(str::trim).collect();
        let thresholds = if parts.len() < 3 || parts[0].is_empty() { None } else { tja_number(parts[1]).zip(tja_number(parts[2])) };
        let Some((expert, master)) = thresholds else {
            self.warn(format!("Unreadable branch condition '{arg}'"));
            return;
        };
        let upper = parts[0].chars().next().is_some_and(char::is_uppercase);
        let name = parts[0].to_lowercase();
        let condition = match name.as_str() {
            "p" => Some(BranchCondition::Accuracy),
            "pp" => Some(BranchCondition::PercentPerfect),
            "jp" | "d" => Some(BranchCondition::JudgePerfect),
            "jg" => Some(BranchCondition::JudgeGood),
            "jb" => Some(BranchCondition::JudgeBad),
            "r" => Some(BranchCondition::Drumroll),
            "rb" => Some(BranchCondition::BalloonHits),
            "s" => Some(BranchCondition::Score),
            _ => None,
        };
        let range = parts.get(3).copied().unwrap_or("");
        let Some(condition) = condition.filter(|_| matches!(range, "" | "l" | "m")) else {
            self.warn(format!("Unreadable branch condition '{arg}'"));
            return;
        };
        target.condition = condition;
        // s is never big-only; d always is.
        target.big_only = name == "d" || (upper && condition != BranchCondition::Score);
        target.less = range == "l";
        target.thresholds = [[expert, master]; 3];
    }

    fn select_route(&mut self, selected: BranchRoute) -> Result<()> {
        if self.branch.is_none() {
            return self.error("A route marker stands outside a branch.");
        }
        if self.routes_seen[selected as usize] {
            return self.error("A route is written twice in one branch.");
        }
        self.routes_seen[selected as usize] = true;
        self.state = self.branch_start.clone();
        self.route = selected;
        self.has_route = true;
        self.branch_bar = true;
        Ok(())
    }

    fn new_note(&self, kind: NoteKind) -> ChartNote {
        let state = self.state.as_ref().expect("timing state");
        let now = self.now();
        ChartNote {
            kind,
            time: now,
            end_time: now,
            beat: state.beat,
            bpm: state.bpm,
            scroll_x: state.scroll_x,
            scroll_y: state.scroll_y,
            tail_bpm: 0.0,
            raw_ms: state.raw_ms,
            scroll_mode: state.mode,
            scroll_clock: state.clock16 / 16.0,
            end_scroll_clock: state.clock16 / 16.0,
            sudden_show: state.sudden_show,
            sudden_move: state.sudden_move,
            balloon_hits: 0,
            branch_id: self.branch_id(),
            route: self.route,
            display: true,
            is_branch_start: false,
            partner: false,
        }
    }

    /// A route without a list, or past its end, gives 5 hits.
    fn next_balloon(&mut self, r: usize) -> i32 {
        let i = self.balloon_index[r];
        self.balloon_index[r] += 1;
        self.balloons[r].get(i).copied().unwrap_or(5)
    }

    fn set_gogo(&mut self, on: bool) {
        self.state().gogo = on;
        let gogo = ChartGogo { time: self.now(), on, branch_id: self.branch_id(), route: self.route };
        self.chart.gogos.push(gogo);
    }

    /// Marks the current route, or every route outside a branch.
    fn track(per_route: &mut [Option<f64>; 3], in_route: bool, route: BranchRoute, value: Option<f64>) {
        for r in 0..3 {
            if !in_route || r == route as usize {
                per_route[r] = value;
            }
        }
    }

    fn add_bar(&mut self) {
        if self.branch.is_some() && !self.has_route && !self.warned_common_in_branch {
            // OpenTaiko: these measures are common, and each route then starts over them.
            self.warn("Notes in a branch before its first route are common");
            self.warned_common_in_branch = true;
        }
        let mut bar = self.new_note(NoteKind::Bar);
        bar.display = self.state().barline;
        bar.is_branch_start = self.branch_bar;
        bar.sudden_show = f64::INFINITY;
        bar.sudden_move = f64::INFINITY;
        let made = Made { bar: true, index: self.bars.len() };
        self.bars.push(bar);
        let entries = self.entries();
        self.lists[entries].push(MadeEntry { target: made, is_tail: false });
        if self.in_route() {
            let first = &mut self.first_entries[self.branch.unwrap()][self.route as usize];
            if first.is_none() {
                *first = Some(made);
            }
        }
        self.branch_bar = false;
        let (in_route, route, now) = (self.in_route(), self.route, self.now());
        Self::track(&mut self.last_bar, in_route, route, Some(now));
        Self::track(&mut self.roll_end_after_bar, in_route, route, None);
    }

    /// One command. Those that set a number the chart cannot be read without or that break the
    /// branch structure fail the block; the others, when they do not read, are dropped with a
    /// warning (as OpenTaiko drops them).
    fn command(&mut self, command: &str) -> Result<()> {
        let key = command_key(command);
        let arg = command.find([' ', '\t']).map_or("", |space| command[space + 1..].trim());
        let read = match key.as_str() {
            "#BPMCHANGE" => {
                let bpm = self.read_number(arg)?;
                if !(bpm > 0.0) || bpm.is_infinite() {
                    return self.error("#BPMCHANGE must be positive and finite.");
                }
                self.state().bpm = bpm;
                let now = self.now();
                let tempo = ChartTempo { time: now, resume_time: now, beat: self.state().beat, bpm, branch_id: self.branch_id(), route: self.route };
                self.chart.tempos.push(tempo);
                self.add_clock_point();
                true
            }
            "#MEASURE" => {
                // OpenTaiko keeps the two numbers as floats and divides them as floats.
                let Some((beats, unit)) = arg.split_once('/') else {
                    return self.error(format!("'{command}' has no slash."));
                };
                // C# reads parts[1] of Split('/'): what stands before a second slash.
                let unit = unit.split('/').next().unwrap_or("");
                let length = (self.read_number(beats)? as f32 / self.read_number(unit)? as f32) as f64;
                if !(length > 0.0) || length.is_infinite() {
                    return self.error("#MEASURE must be positive and finite.");
                }
                self.state().measure = length;
                true
            }
            "#SCROLL" => match scroll(arg) {
                Some((x, y)) => {
                    self.state().scroll_x = x;
                    self.state().scroll_y = y;
                    true
                }
                None => false,
            },
            "#DELAY" => match tja_number(arg).filter(|delay| delay.is_finite()) {
                Some(delay) => {
                    let start = self.now();
                    let bpm = self.state().bpm;
                    // The beat clock keeps running through a delay.
                    self.state().move_by(delay * 1000.0, 0.0, delay * 1000.0 * bpm / 15000.0);
                    let tempo =
                        ChartTempo { time: start, resume_time: self.now(), beat: self.state().beat, bpm, branch_id: self.branch_id(), route: self.route };
                    self.chart.tempos.push(tempo);
                    true
                }
                None => false,
            },
            "#GOGOSTART" => {
                self.set_gogo(true);
                true
            }
            "#GOGOEND" => {
                self.set_gogo(false);
                true
            }
            "#BARLINEOFF" => {
                self.state().barline = false;
                true
            }
            "#BARLINEON" => {
                self.state().barline = true;
                true
            }
            "#BRANCHSTART" => {
                self.start_branch(arg);
                true
            }
            "#BRANCHEND" => {
                if self.branch.is_none() {
                    return self.error("#BRANCHEND without #BRANCHSTART.");
                }
                self.end_branch();
                true
            }
            "#N" => {
                self.select_route(BranchRoute::Normal)?;
                true
            }
            "#E" => {
                self.select_route(BranchRoute::Expert)?;
                true
            }
            "#M" => {
                self.select_route(BranchRoute::Master)?;
                true
            }
            "#SECTION" => {
                let section = ChartSection { time: self.now(), branch_id: self.branch_id(), route: self.route };
                self.chart.sections.push(section);
                true
            }
            "#LEVELHOLD" => {
                if self.in_route() {
                    self.chart.branches[self.branch.unwrap()].hold_routes[self.route as usize] = true;
                } else {
                    let now = self.now();
                    self.chart.level_holds.push(now);
                }
                true
            }
            "#NMSCROLL" => {
                self.state().mode = ScrollMode::Normal;
                true
            }
            "#BMSCROLL" => {
                self.state().mode = ScrollMode::BMScroll;
                true
            }
            "#HBSCROLL" => {
                self.state().mode = ScrollMode::HBScroll;
                true
            }
            "#JPOSSCROLL" => self.jpos_scroll(arg),
            "#SUDDEN" => self.sudden(arg),
            "#LANE_ALPHA" => self.lane_alpha(arg),
            _ => {
                self.warn(format!("Unknown command {key}"));
                true
            }
        };
        if !read {
            self.warn(format!("Dropped '{command}'"));
        }
        Ok(())
    }

    /// OpenTaiko: `#JPOSSCROLL seconds move [direction]`; direction 0 (the default) turns the
    /// move around, as notes move.
    fn jpos_scroll(&mut self, arg: &str) -> bool {
        let jpos: Vec<&str> = arg.split([' ', '\t']).filter(|s| !s.is_empty()).collect();
        if jpos.len() < 2 {
            return false;
        }
        let Some(seconds) = tja_number(&spell_infinity(jpos[0])) else { return false };
        let Some((mut x, mut y)) = scroll(jpos[1]) else { return false };
        let direction = if jpos.len() >= 3 {
            match parse_int(jpos[2]) {
                Some(direction) => direction,
                None => return false,
            }
        } else {
            0
        };
        if direction == 0 {
            x = -x;
            y = -y;
        }
        // C# Math.Max(0, x): NaN stays NaN.
        let duration = 1000.0 * seconds;
        let duration = if duration < 0.0 { 0.0 } else { duration };
        let judge_move = ChartJudgeMove { time: self.now(), duration, move_x: x, move_y: y, from_x: 0.0, from_y: 0.0 };
        self.chart.judge_moves.push(judge_move);
        true
    }

    /// OpenTaiko: `#SUDDEN show move` in seconds, both required. Less than a millisecond means
    /// unset; the move time is cut to whole milliseconds.
    fn sudden(&mut self, arg: &str) -> bool {
        let times: Vec<&str> = arg.split([' ', '\t']).filter(|s| !s.is_empty()).collect();
        if times.len() < 2 {
            return false;
        }
        let (Some(show), Some(moving)) = (tja_number(times[0]), tja_number(times[1])) else { return false };
        let state = self.state();
        state.sudden_show = if (show * 1000.0).trunc().abs() >= 1.0 { show } else { f64::INFINITY };
        state.sudden_move = if (moving * 1000.0).trunc().abs() >= 1.0 { (moving * 1000.0).trunc() / 1000.0 } else { f64::INFINITY };
        true
    }

    /// OurTaiko: `#LANE_ALPHA target[%] [ms]`.
    fn lane_alpha(&mut self, arg: &str) -> bool {
        let args: Vec<&str> = arg.split([' ', '\t']).filter(|s| !s.is_empty()).collect();
        if args.is_empty() || args.len() > 2 {
            return false;
        }
        let Some(percent) = tja_number(args[0].strip_suffix('%').unwrap_or(args[0])) else { return false };
        if !(0.0..=100.0).contains(&percent) {
            return false;
        }
        let ms = if args.len() == 2 {
            match tja_number(args[1]).filter(|ms| ms.is_finite()) {
                Some(ms) => ms,
                None => return false,
            }
        } else {
            0.0
        };
        let fade = ms.trunc() / 1000.0;
        let now = self.now();
        let alpha = ChartLaneAlpha {
            time: now,
            start_time: now.min(now + fade),
            end_time: now.max(now + fade),
            alpha: percent / 100.0,
            branch_id: self.branch_id(),
            route: self.route,
        };
        if self.in_route() && alpha.start_time < self.chart.branches[self.branch.unwrap()].decision_time {
            self.warn("A #LANE_ALPHA fade starts before its branch is decided");
        }
        self.chart.lane_alphas.push(alpha);
        true
    }

    /// The measure waiting: its commands and notes, at the comma (or, without one, where it ends).
    fn flush(&mut self, _at_comma: bool) -> Result<()> {
        let slots = self.pending_notes;
        let comma_line = self.line;
        let mut index = 0;
        let mut added_bar = false;
        let pending = std::mem::take(&mut self.pending);
        for t in pending {
            self.line = self.token_lines[t];
            let (c, inline) = match self.tokens[t].clone() {
                Token::Command(command) => {
                    self.command(&command)?;
                    continue;
                }
                Token::Note(c, inline) => (c, inline),
            };
            if !added_bar {
                self.add_bar();
                added_bar = true;
            }
            let (value, partner) = note_value(c);
            let kind = NoteKind::from_value(value);
            if value != 0 && value != 8 && value != UNUSED && kind.is_none() {
                return Err(TjaError::NotSupported(format!("Unsupported note '{c}' (line {}).", self.line)));
            }
            let mut inline_hits = None;
            if let Some(count) = &inline {
                if value != 7 && value != 9 {
                    return self.error(format!("A count stands on a note that is not a balloon: '{c}{count}'."));
                }
                // An inline balloon count: a whole number above zero.
                let digits = &count[1..count.len() - 1];
                inline_hits =
                    if !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()) { digits.parse::<i32>().ok().filter(|hits| *hits > 0) } else { None };
                if inline_hits.is_none() {
                    return self.error(format!("Invalid balloon count '{c}{count}'."));
                }
            }
            // OpenTaiko's roll rules: an 8 ends the open roll of the routes being written and is a
            // blank where none is open; a roll head while a roll is open is a blank; any other
            // note ends the open roll where it stands and is then placed itself.
            if value == 8 {
                let open = self.open_rolls();
                if open.is_empty() {
                    self.warn("A roll end (8) without a roll");
                }
                for head in open {
                    self.close_roll(head)?;
                }
            } else if value != 0 {
                let mut blank = false;
                for head in self.open_rolls() {
                    if (5..=9).contains(&value) {
                        self.warn("A roll head inside a roll is a blank");
                        blank = true;
                    } else {
                        self.warn("A roll was ended by a note");
                        self.close_roll(head)?;
                    }
                }
                // OpenTaiko's unknown symbol: it ends an open roll as a note would, then is a blank.
                if value == UNUSED {
                    self.warn("E is unused");
                    blank = true;
                }
                if !blank {
                    let mut note = self.new_note(kind.expect("a note kind"));
                    note.partner = partner;
                    if note.is_balloon() {
                        // The list the count comes from: the route's, or outside a route the Normal one.
                        let list = if self.in_route() { self.route as usize } else { 0 };
                        let listed = self.balloon_index[list] < self.balloons[list].len();
                        if self.in_route() {
                            note.balloon_hits = self.next_balloon(list);
                        } else {
                            note.balloon_hits = self.next_balloon(0);
                            self.next_balloon(1);
                            self.next_balloon(2);
                        }
                        // An inline count still takes its place in the lists.
                        if let Some(hits) = inline_hits {
                            note.balloon_hits = hits;
                        } else if !listed {
                            self.warn("A balloon has no count");
                        }
                    }
                    let is_long = note.is_long();
                    let made = self.notes.len();
                    self.notes.push(note);
                    let entries = self.entries();
                    self.lists[entries].push(MadeEntry { target: Made { bar: false, index: made }, is_tail: false });
                    if is_long {
                        for r in self.first_route()..=self.last_route() {
                            self.open_roll[r] = Some(made);
                        }
                    }
                }
            }
            self.state().step(slots);
            index += 1;
        }
        // The comma: the measure's slots are all read.
        if index == 0 {
            self.line = comma_line;
            self.add_bar();
            self.state().move_measure();
        }
        self.state().end();
        self.chart.duration = self.chart.duration.max(self.now());
        self.pending_notes = 0;
        Ok(())
    }
}

fn is_branch_command(key: &str) -> bool {
    matches!(key, "#BRANCHSTART" | "#BRANCHEND" | "#N" | "#E" | "#M")
}

/// C# `JudgeShift.Link`: in time order each move starts from the last one's end; a move still
/// running when the next starts ends then, keeping its whole distance.
fn link_judge_moves(moves: &mut [ChartJudgeMove]) {
    for i in 1..moves.len() {
        let (before, after) = moves.split_at_mut(i);
        let (last, current) = (&mut before[i - 1], &mut after[0]);
        // C# Math.Max(0, long) on whole milliseconds.
        let reached = (time::ms(current.time) - time::ms(last.time)).max(0) as f64;
        if reached < last.duration {
            last.duration = reached;
        }
        current.from_x = last.from_x + last.move_x;
        current.from_y = last.from_y + last.move_y;
    }
}

/// C# `SortStable`: by time, keeping source order at one time.
fn sort_stable<T>(list: &mut [T], time: impl Fn(&T) -> f64) {
    list.sort_by(|a, b| compare(time(a), time(b)));
}

/// C# `double.CompareTo`: NaN is below everything and equal to itself.
fn compare(a: f64, b: f64) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    match a.partial_cmp(&b) {
        Some(order) => order,
        None if a.is_nan() && b.is_nan() => Ordering::Equal,
        None if a.is_nan() => Ordering::Less,
        None => Ordering::Greater,
    }
}

/// The order C# `List<ChartNote>.Sort((a, b) => a.Time.CompareTo(b.Time))` leaves: .NET's
/// introspective sort, which is not stable, so notes at one time (the routes of a branch) end
/// up in the places its partitioning gives them. The canonical text numbers notes by those
/// places, so the same algorithm runs here. Returns the indices in sorted order.
fn dotnet_sort(notes: &[ChartNote]) -> Vec<usize> {
    let mut keys: Vec<usize> = (0..notes.len()).collect();
    let less = |a: usize, b: usize| compare(notes[a].time, notes[b].time) == std::cmp::Ordering::Less;
    if keys.len() > 1 {
        let depth = 2 * (usize::BITS - 1 - keys.len().leading_zeros()) as i32 + 2;
        intro_sort(&mut keys, depth, &less);
    }
    keys
}

fn swap_if_greater(keys: &mut [usize], less: &impl Fn(usize, usize) -> bool, i: usize, j: usize) {
    if less(keys[j], keys[i]) {
        keys.swap(i, j);
    }
}

fn intro_sort(keys: &mut [usize], mut depth: i32, less: &impl Fn(usize, usize) -> bool) {
    let mut size = keys.len();
    while size > 1 {
        if size <= 16 {
            match size {
                2 => swap_if_greater(keys, less, 0, 1),
                3 => {
                    swap_if_greater(keys, less, 0, 1);
                    swap_if_greater(keys, less, 0, 2);
                    swap_if_greater(keys, less, 1, 2);
                }
                _ => insertion_sort(&mut keys[..size], less),
            }
            return;
        }
        if depth == 0 {
            heap_sort(&mut keys[..size], less);
            return;
        }
        depth -= 1;
        let p = pick_pivot_and_partition(&mut keys[..size], less);
        intro_sort(&mut keys[p + 1..size], depth, less);
        size = p;
    }
}

fn pick_pivot_and_partition(keys: &mut [usize], less: &impl Fn(usize, usize) -> bool) -> usize {
    let hi = keys.len() - 1;
    let middle = hi >> 1;
    swap_if_greater(keys, less, 0, middle);
    swap_if_greater(keys, less, 0, hi);
    swap_if_greater(keys, less, middle, hi);
    let pivot = keys[middle];
    keys.swap(middle, hi - 1);
    let (mut left, mut right) = (0usize, hi - 1);
    while left < right {
        loop {
            left += 1;
            if !less(keys[left], pivot) {
                break;
            }
        }
        loop {
            right -= 1;
            if !less(pivot, keys[right]) {
                break;
            }
        }
        if left >= right {
            break;
        }
        keys.swap(left, right);
    }
    if left != hi - 1 {
        keys.swap(left, hi - 1);
    }
    left
}

fn insertion_sort(keys: &mut [usize], less: &impl Fn(usize, usize) -> bool) {
    for i in 0..keys.len() - 1 {
        let t = keys[i + 1];
        let mut j = i as isize;
        while j >= 0 && less(t, keys[j as usize]) {
            keys[j as usize + 1] = keys[j as usize];
            j -= 1;
        }
        keys[(j + 1) as usize] = t;
    }
}

fn heap_sort(keys: &mut [usize], less: &impl Fn(usize, usize) -> bool) {
    let n = keys.len();
    for i in (1..=n >> 1).rev() {
        down_heap(keys, i, n, less);
    }
    for i in (2..=n).rev() {
        keys.swap(0, i - 1);
        down_heap(keys, 1, i - 1, less);
    }
}

fn down_heap(keys: &mut [usize], mut i: usize, n: usize, less: &impl Fn(usize, usize) -> bool) {
    let d = keys[i - 1];
    while i <= n >> 1 {
        let mut child = 2 * i;
        if child < n && less(keys[child - 1], keys[child]) {
            child += 1;
        }
        if !less(d, keys[child - 1]) {
            break;
        }
        keys[i - 1] = keys[child - 1];
        i = child;
    }
    keys[i - 1] = d;
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The order .NET 10 gives `List.Sort` by `a[i] = (i * 7) % 5` over 40 items.
    #[test]
    fn sorts_like_dotnet() {
        let mut state = TimingState::new(120.0, ScrollMode::Normal);
        state.raw_ms = 0.0;
        let parser = ChartParser { state: Some(state), ..Default::default() };
        let notes: Vec<ChartNote> = (0..40)
            .map(|i| {
                let mut note = parser.new_note(NoteKind::Don);
                note.time = ((i * 7) % 5) as f64;
                note
            })
            .collect();
        let expected = [
            0, 20, 15, 30, 10, 25, 35, 5, 23, 8, 33, 28, 13, 3, 38, 18, 6, 21, 1, 36, 16, 26, 11, 31, 34, 29, 19, 14, 9, 4, 24, 39, 27, 22, 17, 12, 32, 7, 2,
            37,
        ];
        assert_eq!(dotnet_sort(&notes), expected);
    }

    #[test]
    fn reads_scroll() {
        assert_eq!(scroll("1.5"), Some((1.5, 0.0)));
        assert_eq!(scroll("1+2i"), Some((1.0, 2.0)));
        assert_eq!(scroll("1 2i"), Some((1.0, 2.0)));
        assert_eq!(scroll("-i"), Some((0.0, -1.0)));
        assert_eq!(scroll("1e-1 -2.5i"), Some((0.1, -2.5)));
        // As the C# regex splits it: "-" alone does not read.
        assert_eq!(scroll("1e-1 - 2.5i"), None);
        assert_eq!(scroll("x"), None);
    }
}

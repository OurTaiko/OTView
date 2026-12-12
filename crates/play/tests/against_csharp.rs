//! The Rust play against the game's own `PlaySession` (C#, through crates/tjaparser): generated
//! charts with every kind of note and branch, played by autoplay, by generated presses, from a
//! practice start and as a recorded play, at several rates. After every step the two must agree
//! on everything a play keeps and on everything the step judged.

use ourtaiko_tja::BranchRoute;

/// xorshift64*: the charts and presses are the same on every run.
struct Random(u64);

impl Random {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545F4914F6CDD1D)
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
    fn chance(&mut self, percent: u64) -> bool {
        self.below(100) < percent
    }
    fn unit(&mut self) -> f64 {
        (self.next() >> 11) as f64 / (1u64 << 53) as f64
    }
    fn pick<'a>(&mut self, items: &[&'a str]) -> &'a str {
        items[self.below(items.len() as u64) as usize]
    }
}

/// One measure of notes: mostly single notes and rests, now and then a long note with its end.
fn measure(random: &mut Random, dense: bool) -> String {
    let slots = [4, 8, 8, 16, 12][random.below(5) as usize];
    let mut text = String::new();
    let mut open = false;
    for _ in 0..slots {
        let roll = random.below(100);
        let note = if open {
            if random.chance(35) {
                open = false;
                "8"
            } else {
                "0"
            }
        } else if roll < if dense { 55 } else { 35 } {
            random.pick(&["1", "1", "1", "2", "2", "3", "4", "G", "F", "C", "A", "B"])
        } else if roll < if dense { 62 } else { 42 } {
            open = true;
            random.pick(&["5", "6", "7", "9", "7"])
        } else {
            "0"
        };
        text.push_str(note);
    }
    if open {
        text.push('8');
    }
    text.push_str(",\n");
    text
}

fn chart(seed: u64) -> String {
    let mut random = Random(seed.wrapping_mul(0x9E3779B97F4A7C15) | 1);
    let course = random.pick(&["Easy", "Normal", "Hard", "Oni", "Oni", "Edit"]);
    let level = random.below(11);
    let balloons: Vec<String> = (0..40).map(|_| (random.below(12)).to_string()).collect();
    let mut text = format!(
        "TITLE:generated {seed}\nBPM:{}\nOFFSET:{}\nCOURSE:{course}\nLEVEL:{level}\nBALLOON:{}\n#START\n",
        60 + random.below(180),
        -(random.below(30) as f64) / 10.0,
        balloons.join(",")
    );
    let dense = random.chance(50);
    let complete = random.chance(70);
    for _ in 0..6 + random.below(10) {
        match random.below(100) {
            0..=5 => text.push_str(if random.chance(50) { "#GOGOSTART\n" } else { "#GOGOEND\n" }),
            6..=9 => text.push_str(&format!("#BPMCHANGE {}\n", 80 + random.below(160))),
            10..=11 => text.push_str(&format!("#DELAY {}\n", random.below(40) as f64 / 100.0)),
            12..=13 => text.push_str(&format!("#JPOSSCROLL {} {} {}\n", 0.5 + random.unit(), 50 + random.below(200), random.below(2))),
            14..=15 => text.push_str(&format!("#LANE_ALPHA {} {}\n", random.below(101), random.below(900))),
            16..=18 => text.push_str("#SECTION\n"),
            19 => text.push_str("#LEVELHOLD\n"),
            20..=21 => text.push_str(&format!("#MEASURE {}/4\n", 2 + random.below(4))),
            22..=40 => {
                let kind = random.pick(&["p", "p", "r", "s", "pp", "jp", "jg", "jb", "rb", "P", "R"]);
                let (expert, master) = match kind {
                    "p" | "pp" | "P" => (random.below(90), random.below(101)),
                    "s" => (random.below(40) * 1000, random.below(80) * 1000),
                    _ => (random.below(6), random.below(12)),
                };
                text.push_str(&format!("#BRANCHSTART {kind},{expert},{master}\n"));
                let lengths = 1 + random.below(3);
                for route in ["#N", "#E", "#M"] {
                    // An incomplete branch leaves out #M, or #E and #M.
                    if !complete && route != "#N" && random.chance(40) {
                        break;
                    }
                    text.push_str(route);
                    text.push('\n');
                    for _ in 0..lengths {
                        if random.chance(8) {
                            text.push_str("#SECTION\n");
                        }
                        if random.chance(4) {
                            text.push_str("#LEVELHOLD\n");
                        }
                        text.push_str(&measure(&mut random, dense));
                    }
                }
                if random.chance(70) {
                    text.push_str("#BRANCHEND\n");
                }
            }
            _ => {}
        }
        text.push_str(&measure(&mut random, dense));
    }
    text.push_str("#END\n");
    text
}

/// Everything a play keeps, as one comparable text.
macro_rules! state {
    ($s:expr) => {
        format!(
            "score {} combo {}/{} 良{} 可{} 不可{} 連打{} adlib {}/{} mines {} gauge {:?} {}% clear {} branch {:?} gogo {} {:?} alpha {:?} judge {:?} line {:?} gone {:?} hits {:?}",
            $s.score,
            $s.combo,
            $s.max_combo,
            $s.good,
            $s.ok,
            $s.bad,
            $s.rolls,
            $s.adlib_good,
            $s.adlib_ok,
            $s.mines_hit,
            $s.gauge,
            $s.gauge_percent,
            $s.is_clear,
            $s.current_branch,
            $s.gogo,
            $s.gogo_started,
            $s.lane_alpha,
            $s.judge_shift,
            $s.clear_threshold,
            $s.gone,
            $s.long_hits
        )
    };
}

macro_rules! judged {
    ($list:expr) => {
        $list
            .iter()
            .map(|j| format!("{}:{:?}{}{}", j.note, j.judgment, if j.missed { " missed" } else { "" }, if j.exploded { " exploded" } else { "" }))
            .collect::<Vec<_>>()
    };
}

/// The two plays after a step: what they keep, what the step judged, and which notes they show.
fn compare(
    routes: bool,
    time: f64,
    what: &str,
    text: &str,
    sharp: &tjaparser::PlaySession,
    sharp_chart: &ourtaiko_tja::TaikoChart,
    rust: &ourtaiko_play::PlaySession,
    a: Vec<String>,
    b: Vec<String>,
) {
    // The C# wrapper learns the routes from the branch events of its steps, and a practice start
    // decides the earlier branches without any: there (`routes` false) its own is_shown is not
    // the game's, and is left out.
    let shown = |f: &dyn Fn(usize) -> bool| (0..sharp_chart.notes.len()).map(|i| if routes && f(i) { '1' } else { '0' }).collect::<String>();
    let (tempo, face) = (rust.bpm_at(time), rust.face_at(time) as u8);
    assert!(sharp.bpm == tempo && sharp.face == face, "{what}: the tempo is {} and the face {} in C#, {tempo} and {face} in Rust\n{text}", sharp.bpm, sharp.face);
    let (sharp_shown, rust_shown) = (shown(&|i| sharp.is_shown(&sharp_chart.notes[i], sharp_chart)), shown(&|i| rust.is_shown(&rust.chart().notes[i])));
    if state!(sharp) != state!(rust) || a != b || sharp_shown != rust_shown {
        panic!("{what}\n--- chart\n{text}\n--- C#\n{}\n{a:?}\nshown {sharp_shown}\n--- Rust\n{}\n{b:?}\nshown {rust_shown}", state!(sharp), state!(rust));
    }
}

/// Presses for a chart: around its notes in every window and in either colour, and some into the void.
fn presses(random: &mut Random, chart: &ourtaiko_tja::TaikoChart, rate: f64) -> Vec<(f64, bool, bool)> {
    let mut presses = Vec::new();
    for note in &chart.notes {
        if note.is_long() {
            let mut at = note.time - 0.05;
            while at < note.end_time + 0.05 {
                if random.chance(60) {
                    presses.push((at, random.chance(15), random.chance(50)));
                }
                at += 0.02 + random.unit() * 0.2;
            }
            continue;
        }
        if random.chance(12) {
            continue;
        }
        // Mostly inside 良, then 可, 不可, and past every window.
        let reach = [0.02, 0.02, 0.02, 0.06, 0.06, 0.1, 0.16][random.below(7) as usize] * rate;
        let at = note.time + (random.unit() * 2.0 - 1.0) * reach;
        let ka = if random.chance(12) { !note.is_ka() } else { note.is_ka() };
        presses.push((at, ka, random.chance(50)));
        // The other colour right after: a Kadon's second hit, or a stray press.
        if note.is_kadon() || random.chance(6) {
            presses.push((at + random.unit() * 0.07 * rate, !ka, random.chance(50)));
        }
    }
    for _ in 0..chart.notes.len() / 6 {
        presses.push((random.unit() * (chart.duration + 2.0) - 1.0, random.chance(50), random.chance(50)));
    }
    presses.sort_by(|a, b| a.0.total_cmp(&b.0));
    presses
}

#[test]
fn every_step_matches_the_games_play_session() {
    let (mut charts, mut plays, mut steps, mut refused) = (0, 0, 0u64, 0);
    // What the plays ran into, so that an agreement over nothing does not pass: mines hit, Ad-Libs hit,
    // Kadons completed, balloons popped, plays ending on Expert and on Master, level holds, 可s, misses.
    let mut seen = [0u64; 9];
    let mut faces = [0u64; 4];
    for seed in 0..400u64 {
        let text = chart(seed);
        let course = text.lines().find_map(|line| line.strip_prefix("COURSE:")).unwrap();
        let (Ok(sharp), Ok(rust)) = (tjaparser::parse_played(&text, course), ourtaiko_play::load(&text, course)) else {
            assert!(tjaparser::parse_played(&text, course).is_err() && ourtaiko_play::load(&text, course).is_err(), "only one side reads\n{text}");
            refused += 1;
            continue;
        };
        assert_eq!(sharp.hash, rust.hash, "{text}");
        charts += 1;
        let mut random = Random(seed.wrapping_mul(0xD1B54A32D192ED03) | 1);
        let end = rust.chart.duration + 3.0;
        for (round, rate) in [1.0, 1.0, 0.5, 1.7].into_iter().enumerate() {
            let forced = [None, Some(BranchRoute::Normal), Some(BranchRoute::Expert), Some(BranchRoute::Master)][random.below(4) as usize];
            let auto = round == 0;
            let practice = random.chance(30).then(|| random.unit() * rust.chart.duration);
            let what = format!("seed {seed} round {round} rate {rate} forced {forced:?} auto {auto} practice {practice:?}");
            let opened = match practice {
                Some(start) => (sharp.practice(start, forced, rate), rust.practice(start, forced, rate)),
                None => (sharp.play(forced, rate), rust.play(forced, rate)),
            };
            let (mut a, mut b) = match opened {
                (Ok(a), Ok(b)) => (a, b),
                (Err(_), Err(_)) => continue,
                (a, b) => panic!("{what}: C# opened {}, Rust {}\n{text}", a.is_ok(), b.is_ok()),
            };
            plays += 1;
            let routes = practice.is_none() || forced.is_some();
            let hits = if auto { Vec::new() } else { presses(&mut random, &rust.chart, rate) };
            let mut next = 0;
            let mut time = practice.map_or(-1.0, |start| start - 1.0);
            while time < end {
                // Frames of a few to some tens of milliseconds, now and then a long one.
                time += if random.chance(3) { 0.3 + random.unit() * 2.0 } else { 0.004 + random.unit() * 0.03 };
                while next < hits.len() && hits[next].0 <= time {
                    let (at, ka, _) = hits[next];
                    next += 1;
                    let (ra, ja) = a.hit(ka, at);
                    let (rb, jb) = b.hit(ka, at);
                    assert_eq!(format!("{ra:?}"), format!("{rb:?}"), "{what}: the press at {at} ka {ka}\n{text}");
                    compare(routes, at, &format!("{what}: after the press at {at} ka {ka}"), &text, &a, &sharp.chart, &b, judged!(ja), judged!(jb));
                    steps += 1;
                }
                let (ja, jb) = (a.advance(time, auto), b.advance(time, auto));
                compare(routes, time, &format!("{what}: advanced to {time}"), &text, &a, &sharp.chart, &b, judged!(ja), judged!(jb));
                faces[b.face_at(time) as usize] += 1;
                steps += 1;
            }
            let notes = &rust.chart.notes;
            let done = |kind: fn(&ourtaiko_tja::ChartNote) -> bool| (0..notes.len()).filter(|i| kind(&notes[*i]) && b.gone[*i]).count() as u64;
            let ends = [
                b.mines_hit as u64,
                (b.adlib_good + b.adlib_ok) as u64,
                done(|note| note.is_kadon()),
                done(|note| note.is_balloon()),
                (b.current_branch == BranchRoute::Expert) as u64,
                (b.current_branch == BranchRoute::Master) as u64,
                b.is_level_held as u64,
                b.ok as u64,
                b.bad as u64,
            ];
            seen.iter_mut().zip(ends).for_each(|(sum, value)| *sum += value);
        }
        // The same presses as a recorded play, judged again by both.
        let hits = presses(&mut random, &rust.chart, 1.0);
        let inputs: Vec<String> = hits
            .iter()
            .map(|(at, ka, right)| {
                format!(
                    "[{},{}]",
                    at * 1000.0,
                    match (ka, right) {
                        (true, false) => 0,
                        (false, false) => 1,
                        (false, true) => 2,
                        (true, true) => 3,
                    }
                )
            })
            .collect();
        let version2 = random.chance(50);
        let options = format!(
            r#","options":{{"speed":{},"inverse":{},"display":{},"random":0,"flipped":[{}]}}"#,
            1 + random.below(40),
            random.chance(30),
            random.chance(30),
            (0..rust.chart.notes.len()).filter(|_| random.chance(10)).map(|i| i.to_string()).collect::<Vec<_>>().join(",")
        );
        let record = format!(
            r#"{{"version":{},"audio_offset_ms":0,"visual_offset_ms":0,"inputs":[{}]{}}}"#,
            if version2 { 2 } else { 1 },
            inputs.join(","),
            if version2 { options.as_str() } else { "" }
        );
        let (sharp, rust) = (tjaparser::parse_replay(&text, course, &record).unwrap(), ourtaiko_play::load_replay(&text, course, &record).unwrap());
        let kinds =
            |chart: &ourtaiko_tja::TaikoChart| chart.notes.iter().map(|n| format!("{:?}{}{}{}", n.kind, n.moji, n.display, n.scroll_x)).collect::<String>();
        assert_eq!(kinds(&sharp.chart), kinds(&rust.chart), "the record's chart\n{record}\n{text}");
        if let (Ok(mut a), Ok(mut b)) = (sharp.play(None, 1.0), rust.play(None, 1.0)) {
            plays += 1;
            let mut time = -1.0;
            while time < end {
                time += if random.chance(3) { 0.3 + random.unit() * 2.0 } else { 0.004 + random.unit() * 0.03 };
                let (ja, jb) = (a.advance(time, false), b.advance(time, false));
                assert_eq!(a.presses, b.presses, "seed {seed} replay at {time}");
                a.presses.clear();
                b.presses.clear();
                compare(true, time, &format!("seed {seed} replay: advanced to {time}\n{record}"), &text, &a, &sharp.chart, &b, judged!(ja), judged!(jb));
                steps += 1;
            }
            let (sa, sb) = (a.summary(), b.summary());
            assert_eq!(format!("{sa:?}"), format!("{sb:?}"), "seed {seed}: the replay's summary");
        }
    }
    println!("{charts} charts ({refused} refused by both), {plays} plays, {steps} steps equal");
    println!(
        "mines hit {}, Ad-Libs hit {}, Kadons {}, balloons popped {}, ended on Expert {} and Master {}, level held {}, 可 {}, 不可 {}",
        seen[0], seen[1], seen[2], seen[3], seen[4], seen[5], seen[6], seen[7], seen[8]
    );
    assert!(faces.iter().all(|count| *count > 100), "a face was hardly shown: {faces:?}");
    assert!(seen.iter().all(|count| *count > 20), "something was hardly played: {seen:?}");
    assert!(charts > 200 && plays > 800, "too few charts were read: {charts} charts, {plays} plays");
}

#[test]
fn records_the_game_refuses_are_refused() {
    let read = |json: &str| ourtaiko_play::Record::read(json).is_some();
    assert!(read(r#"{"version":1,"audio_offset_ms":0,"visual_offset_ms":0,"inputs":[[5,1],[470.5,3]]}"#));
    assert!(!read(r#"{"version":1,"inputs":[]}"#));
    assert!(!read(r#"{"version":1,"audio_offset_ms":0,"visual_offset_ms":0,"inputs":[[5,4]]}"#));
    assert!(!read(r#"{"version":1.0,"audio_offset_ms":0,"visual_offset_ms":0,"inputs":[]}"#));
    assert!(!read(r#"{"version":2,"audio_offset_ms":0,"visual_offset_ms":0,"inputs":[]}"#));
    assert!(!read(
        r#"{"version":2,"audio_offset_ms":0,"visual_offset_ms":0,"inputs":[],"options":{"speed":10,"inverse":false,"display":false,"random":0,"flipped":[3,3]}}"#
    ));
    assert!(read(
        r#"{"version":2,"audio_offset_ms":0,"visual_offset_ms":0,"inputs":[],"options":{"speed":10,"inverse":false,"display":false,"random":0,"flipped":[3,7]}}"#
    ));
}

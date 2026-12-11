//! The wrapper against the C# tool's own answers: every block of the reference corpus
//! (tools/compare.sh writes it into target/reference-corpus) must come back with the hash the
//! C# library printed, and the chart read from the wire must hash to the same value when the
//! Rust side writes its canonical text, which checks that nothing was lost on the way.

use std::path::Path;

#[test]
fn corpus_blocks_match() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/reference-corpus");
    let Ok(expected) = std::fs::read_to_string(dir.join("expected.tsv")) else {
        eprintln!("no reference corpus: run tools/compare.sh first");
        return;
    };
    let (mut hashes, mut errors) = (0, 0);
    for line in expected.lines() {
        let fields: Vec<&str> = line.split('\t').collect();
        let [file, course, side, want] = fields[..] else { panic!("unexpected line {line:?}") };
        if want == "refused" {
            continue;
        }
        let text = String::from_utf8_lossy(&std::fs::read(dir.join(file)).unwrap()).into_owned();
        match tjaparser::parse(&text, course, side) {
            Ok(parsed) => {
                assert_eq!(parsed.hash, want, "{file} {course} {side}");
                assert_eq!(ourtaiko_tja::canonical::hash(&parsed.chart), want, "{file} {course} {side}: the chart read from the wire");
                hashes += 1;
            }
            Err(_) => {
                assert_eq!(want, "error", "{file} {course} {side}");
                errors += 1;
            }
        }
    }
    eprintln!("{hashes} hashes and {errors} errors match");
    assert!(hashes > 0);
}

#[test]
fn info_and_scoring() {
    let text = "TITLE:t\nBPM:120\nWAVE:a.ogg\nCOURSE:Oni\nLEVEL:8\nBALLOON:5\n#START\n1122,\n7008,\n#END\nCOURSE:Easy\n#START P1\n1,\n#END\n";
    let info = tjaparser::info(text).unwrap();
    assert_eq!((info.title.as_str(), info.wave.as_str(), info.blocks.len()), ("t", "a.ogg", 2));
    assert_eq!((info.blocks[1].side.as_str(), info.blocks[1].difficulty), ("p1", 0));
    let parsed = tjaparser::parse(text, "Oni", "single").unwrap();
    assert_eq!(parsed.chart.notes.len(), 5);
    assert_eq!(parsed.scoring.judgeable_notes, 4);
    // 1000000 less the balloon's five hits, over four notes, in tens rounded up.
    assert_eq!((parsed.scoring.good_points, parsed.scoring.ok_points, parsed.scoring.long_hit_points), (249880, 124940, 100));
    assert!(parsed.chart.notes.iter().all(|note| note.moji >= 0));
    assert!(tjaparser::parse(text, "Hard", "single").is_err());
    // TJAParser-Rust, the crate the chart's types come from, reads the same block the same way:
    // a different hash or scoring here means its version and the C# checkout's have parted.
    let rust = ourtaiko_tja::parse(text, "Oni", "single").unwrap();
    let scoring = ourtaiko_tja::scoring::ShinuchiScoring::of(&rust).unwrap();
    assert_eq!(ourtaiko_tja::canonical::hash(&rust), parsed.hash);
    assert_eq!(
        (scoring.good_points, scoring.ok_points, scoring.kiwami_threshold),
        (parsed.scoring.good_points, parsed.scoring.ok_points, parsed.scoring.kiwami_threshold)
    );
}

fn session(body: &str, forced: Option<ourtaiko_tja::BranchRoute>) -> (tjaparser::Parsed, tjaparser::PlaySession) {
    let text = format!("BPM:120\nCOURSE:Oni\nLEVEL:8\nBALLOON:4\n#START\n{body}\n#END\n");
    let parsed = tjaparser::parse(&text, "Oni", "single").unwrap();
    let play = tjaparser::PlaySession::open(&text, "Oni", "single", &parsed.chart, forced, 1.0, None, "").unwrap();
    (parsed, play)
}

#[test]
fn autoplay_hits_everything_good() {
    use ourtaiko_tja::BranchRoute;
    let (parsed, mut s) = session("1212,\n5008,\n7008,", Some(BranchRoute::Normal));
    let judged = s.advance(100.0, true);
    assert_eq!((s.good, s.ok, s.bad, s.max_combo), (4, 0, 0, 4));
    // A drumroll of 1.5 s at 30 a second, the first hit on its start; then the balloon's 4.
    assert_eq!((s.long_hits[4], s.long_hits[5], s.rolls), (46, 4, 50));
    assert_eq!(s.score, 4 * parsed.scoring.good_points as i64 + 5000);
    assert_eq!(judged.len(), 54);
    // The four notes and the popped balloon left the lane; the drumroll just ended.
    assert_eq!(s.gone, [true, true, true, true, false, true]);
    assert!(s.gauge > 0.0);
}

#[test]
fn practice_starts_from_a_time() {
    use ourtaiko_tja::BranchRoute;
    // Notes at 0, 0.5, 1.0, 1.5 s, then a drumroll from 2.0 to 3.5 s.
    let text = "BPM:120\nCOURSE:Oni\nLEVEL:8\n#START\n1212,\n5008,\n#END\n";
    let parsed = tjaparser::parse(text, "Oni", "single").unwrap();
    // From 1.0 s the first two notes are not judged, and autoplay hits the rest.
    let mut s = parsed.practice(1.0, Some(BranchRoute::Normal), 1.0).unwrap();
    s.advance(100.0, true);
    assert_eq!((s.good, s.bad, s.max_combo, s.long_hits[4]), (2, 0, 2, 46));
    // From the middle of the drumroll, only what is left of it counts.
    let mut s = parsed.practice(2.75, Some(BranchRoute::Normal), 1.0).unwrap();
    s.advance(100.0, true);
    assert_eq!((s.good, s.bad), (0, 0));
    assert!((20..=24).contains(&s.rolls), "{}", s.rolls);
}

#[test]
fn a_recorded_play_is_judged_again() {
    // Notes at 0, 0.5, 1.0, 1.5 s: don, ka, don, ka. The record: 5 ms late, 30 ms early (可),
    // the wrong colour, nothing for the last.
    let text = "BPM:120\nCOURSE:Oni\nLEVEL:8\n#START\n1212,\n#END\n";
    let record = r#"{"version":1,"audio_offset_ms":0,"visual_offset_ms":0,"inputs":[[5,1],[470,3],[1000,0]]}"#;
    let parsed = tjaparser::parse_replay(text, "Oni", record).unwrap();
    let mut s = parsed.play(None, 1.0).unwrap();
    s.advance(0.4, true);
    assert_eq!((s.good, s.ok, s.presses.as_slice()), (1, 0, [(false, false)].as_slice()));
    s.advance(100.0, true);
    assert_eq!((s.good, s.ok, s.bad, s.presses.len()), (1, 1, 2, 3));
    let timing = s.summary();
    assert_eq!((timing.hits, timing.early, timing.late, timing.mean_ms), (2, 1, 1, Some(-12.5)));
    // Version 2 with あべこべ: the colours are swapped, so the same presses miss the first two.
    let inverse = r#"{"version":2,"audio_offset_ms":0,"visual_offset_ms":0,"inputs":[[5,1],[470,3]],
        "options":{"speed":20,"inverse":true,"display":false,"random":0,"flipped":[]}}"#;
    let parsed = tjaparser::parse_replay(text, "Oni", inverse).unwrap();
    assert_eq!(parsed.chart.notes[0].kind, ourtaiko_tja::NoteKind::Ka);
    assert_eq!(parsed.chart.notes[0].scroll_x, 2.0);
    let mut s = parsed.play(None, 1.0).unwrap();
    s.advance(100.0, false);
    assert_eq!((s.good, s.ok, s.bad), (0, 0, 4));
    // What the game refuses is refused: a missing field, a type out of range.
    assert!(tjaparser::parse_replay(text, "Oni", r#"{"version":1,"inputs":[]}"#).is_err());
    assert!(tjaparser::parse_replay(text, "Oni", r#"{"version":1,"audio_offset_ms":0,"visual_offset_ms":0,"inputs":[[5,4]]}"#).is_err());
}

#[test]
fn presses_are_judged_by_window_and_colour() {
    use tjaparser::Judgment;
    // Notes at 0, 0.5, 1.0 and 1.5 s: don, ka, don, ka.
    let (_, mut s) = session("1212,", None);
    assert_eq!(s.hit(false, 0.02).0, Some(Judgment::Good));
    // The wrong colour near the ka is an empty hit; the right one, 60 ms late, is 可.
    assert_eq!(s.hit(false, 0.5).0, None);
    assert_eq!(s.hit(true, 0.56).0, Some(Judgment::Ok));
    // 100 ms early is 不可 and breaks the combo.
    assert_eq!(s.hit(false, 0.9).0, Some(Judgment::Bad));
    assert_eq!(s.combo, 0);
    // Nobody hits the last one: it is missed once its window has passed, and scrolls on.
    let judged = s.advance(2.0, false);
    assert_eq!((s.good, s.ok, s.bad), (1, 1, 2));
    assert!(judged.last().unwrap().missed && !s.gone[3]);
}

#[test]
fn branches_follow_the_chart_or_a_fixed_route() {
    use ourtaiko_tja::BranchRoute;
    // Two measures all 良 by autoplay reach the Master route of `p,50,80`; a fixed route ignores it.
    let body = "1111,\n1111,\n#BRANCHSTART p,50,80\n#N\n1,\n#E\n2,\n#M\n3,\n#BRANCHEND\n1,";
    let (parsed, mut judged) = session(body, None);
    judged.advance(100.0, true);
    let shown: Vec<_> = parsed.chart.notes.iter().filter(|n| n.branch_id >= 0 && judged.is_shown(n, &parsed.chart)).map(|n| n.route).collect();
    assert_eq!(shown, [BranchRoute::Master]);
    assert_eq!(judged.good, 10);
    let (parsed, mut fixed) = session(body, Some(BranchRoute::Expert));
    fixed.advance(100.0, true);
    let shown: Vec<_> = parsed.chart.notes.iter().filter(|n| n.branch_id >= 0 && fixed.is_shown(n, &parsed.chart)).map(|n| n.route).collect();
    assert_eq!(shown, [BranchRoute::Expert]);
}

#[test]
fn kadon_adlib_and_mine_are_the_games() {
    use tjaparser::Judgment;
    // At 0, 0.5, 1.0 s: a Kadon (G), an Ad-Lib (F), a mine (C); then a don at 1.5 s.
    let (_, mut s) = session("GFC1,", None);
    // The Kadon needs both colours: the first waits, the other within 50 ms completes it.
    assert_eq!(s.hit(false, 0.0).0, None);
    assert_eq!(s.hit(true, 0.02).0, Some(Judgment::Good));
    // An Ad-Lib hit is a bonus, counted apart; a mine hit shows 不可 but is not one.
    assert_eq!(s.hit(false, 0.5).0, Some(Judgment::Good));
    assert_eq!(s.hit(false, 1.0).0, Some(Judgment::Bad));
    assert_eq!((s.good, s.adlib_good, s.mines_hit, s.bad, s.combo), (1, 1, 1, 0, 0));
}

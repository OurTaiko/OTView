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
        let [file, course, side, want] = fields[..] else { panic!("unexpected line {line}") };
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
}

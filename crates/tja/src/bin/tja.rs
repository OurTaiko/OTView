//! `tja hash <file>` and `tja canonical <file> [course] [side]`: the two outputs of the C#
//! `tjaparser` tool that the port is compared by; `tja check <dir>` compares every file of a
//! reference corpus (tools/reference) with the hashes the C# library gave.

use std::process::ExitCode;

use ourtaiko_tja::{canonical, parser};

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (Some(command), Some(path)) = (args.first(), args.get(1)) else {
        eprintln!("usage: tja hash <file> | tja canonical <file> [course] [side] | tja check <dir>");
        return ExitCode::from(2);
    };
    if command == "check" {
        return check(path);
    }
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) => {
            eprintln!("{path}: {error}");
            return ExitCode::from(3);
        }
    };
    let text = String::from_utf8_lossy(&bytes);
    match command.as_str() {
        "hash" => match canonical::hash_file(&text) {
            Ok(blocks) => {
                for block in blocks {
                    match block.result {
                        Ok(hash) => println!("{}\t{}\t{}", block.course, block.side, hash),
                        Err(error) => println!("{}\t{}\terror: {}", block.course, block.side, error),
                    }
                }
                ExitCode::SUCCESS
            }
            Err(error) => {
                eprintln!("{error}");
                ExitCode::from(4)
            }
        },
        "canonical" => {
            let course = args.get(2).map_or("Oni", String::as_str);
            let side = args.get(3).map_or("single", String::as_str);
            match parser::parse(&text, course, side) {
                Ok(chart) => {
                    print!("{}", canonical::write(&chart));
                    ExitCode::SUCCESS
                }
                Err(error) => {
                    eprintln!("{error}");
                    ExitCode::from(4)
                }
            }
        }
        _ => ExitCode::from(2),
    }
}

/// Every block of every file named in `<dir>/expected.tsv` (file, course, side, hash | error |
/// refused), hashed here and compared.
fn check(dir: &str) -> ExitCode {
    let expected = match std::fs::read_to_string(format!("{dir}/expected.tsv")) {
        Ok(text) => text,
        Err(error) => {
            eprintln!("{dir}/expected.tsv: {error}");
            return ExitCode::from(3);
        }
    };
    let mut by_file: Vec<(&str, Vec<String>)> = Vec::new();
    for line in expected.lines() {
        let (file, rest) = line.split_once('\t').expect("file and block");
        match by_file.last_mut() {
            Some((name, blocks)) if *name == file => blocks.push(rest.to_string()),
            _ => by_file.push((file, vec![rest.to_string()])),
        }
    }
    let (mut blocks, mut wrong) = (0, 0);
    for (file, want) in &by_file {
        let bytes = std::fs::read(format!("{dir}/{file}")).expect("corpus file");
        let got: Vec<String> = match canonical::hash_file(&String::from_utf8_lossy(&bytes)) {
            Ok(list) => list.into_iter().map(|b| format!("{}\t{}\t{}", b.course, b.side, b.result.unwrap_or_else(|_| "error".into()))).collect(),
            Err(_) => vec!["-\t-\trefused".to_string()],
        };
        blocks += want.len();
        if got != *want {
            wrong += 1;
            println!("MISMATCH {file}");
            for (w, g) in want.iter().zip(&got).filter(|(w, g)| w != g) {
                println!("  C#   {w}\n  Rust {g}");
            }
            if want.len() != got.len() {
                println!("  C# lists {} blocks, Rust {}", want.len(), got.len());
            }
        }
    }
    println!("{} files, {blocks} blocks: {wrong} files differ", by_file.len());
    if wrong == 0 { ExitCode::SUCCESS } else { ExitCode::from(1) }
}

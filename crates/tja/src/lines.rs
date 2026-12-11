//! The line reader: a port of TJAParser `Runtime/TjaLines.cs` without the source positions an
//! editor needs. Comments, case and block boundaries are decided here, for the parser and the
//! block list alike.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LineKind {
    /// `KEY:VALUE` outside a chart block.
    Header,
    /// `#START`, with its player (`P1`, `P2`) as `value`.
    Start,
    /// `#END`, or where a block without one ends (`implicit`).
    End,
    /// A note line or command inside `#START` … `#END`.
    Body,
    /// Anything else outside a block.
    Other,
}

#[derive(Clone, Debug)]
pub struct TjaLine {
    pub kind: LineKind,
    pub text: String,
    /// A header's upper-case key.
    pub key: String,
    /// A header's trimmed value; `#START`'s player.
    pub value: String,
    pub implicit: bool,
    /// 1-based line of the file.
    pub line: u32,
}

fn is_start(line: &str) -> bool {
    let bytes = line.as_bytes();
    bytes.len() >= 6 && bytes[..6].eq_ignore_ascii_case(b"#START") && (bytes.len() == 6 || !bytes[6].is_ascii_alphabetic())
}

/// `^COURSE\s*:` in any case.
fn is_course_line(line: &str) -> bool {
    let bytes = line.as_bytes();
    if bytes.len() < 7 || !bytes[..6].eq_ignore_ascii_case(b"COURSE") {
        return false;
    }
    line[6..].trim_start().starts_with(':')
}

/// The file's meaningful lines: without the BOM, `//` and `/* */` comments or surrounding
/// spaces; empty lines are skipped. Every Start gets an End.
pub fn read(text: &str) -> Vec<TjaLine> {
    let mut lines = Vec::new();
    let mut in_block = false;
    let mut in_comment = false;
    let mut number = 0u32;
    let mut rest = text.trim_start_matches('\u{FEFF}');
    let mut done = false;
    while !done {
        let (raw, next) = match rest.find(['\r', '\n']) {
            None => {
                done = true;
                (rest, "")
            }
            Some(end) => {
                let crlf = rest.as_bytes()[end] == b'\r' && rest.as_bytes().get(end + 1) == Some(&b'\n');
                (&rest[..end], &rest[end + if crlf { 2 } else { 1 }..])
            }
        };
        rest = next;
        number += 1;
        let line = uncomment(raw, &mut in_comment);
        if line.is_empty() {
            continue;
        }
        let start = is_start(&line);
        if in_block && (start || is_course_line(&line)) {
            in_block = false;
            lines.push(TjaLine { kind: LineKind::End, text: "#END".into(), key: String::new(), value: String::new(), implicit: true, line: number });
        }
        if start {
            in_block = true;
            let value = line[6..].trim().to_uppercase();
            lines.push(TjaLine { kind: LineKind::Start, text: line, key: String::new(), value, implicit: false, line: number });
        } else if line.eq_ignore_ascii_case("#END") {
            in_block = false;
            lines.push(TjaLine { kind: LineKind::End, text: line, key: String::new(), value: String::new(), implicit: false, line: number });
        } else if in_block {
            lines.push(TjaLine { kind: LineKind::Body, text: line, key: String::new(), value: String::new(), implicit: false, line: number });
        } else if let Some(colon) = line.find(':') {
            let key = line[..colon].trim().to_uppercase();
            let value = line[colon + 1..].trim().to_string();
            lines.push(TjaLine { kind: LineKind::Header, text: line, key, value, implicit: false, line: number });
        } else {
            lines.push(TjaLine { kind: LineKind::Other, text: line, key: String::new(), value: String::new(), implicit: false, line: number });
        }
    }
    if in_block {
        lines.push(TjaLine { kind: LineKind::End, text: "#END".into(), key: String::new(), value: String::new(), implicit: true, line: number });
    }
    lines
}

/// One line without its comments, trimmed. `//` runs to the end of the line; `/* … */` may span
/// lines and leaves a space within a line.
fn uncomment(line: &str, in_comment: &mut bool) -> String {
    if !*in_comment && !line.contains('/') {
        return line.trim().to_string();
    }
    let mut kept = String::new();
    let mut i = 0;
    while i < line.len() {
        if *in_comment {
            match line[i..].find("*/") {
                None => break,
                Some(close) => {
                    *in_comment = false;
                    kept.push(' ');
                    i += close + 2;
                    continue;
                }
            }
        }
        let slash = line[i..].find("//");
        let block = line[i..].find("/*");
        match block {
            Some(block) if slash.is_none_or(|slash| slash > block) => {
                kept.push_str(&line[i..i + block]);
                *in_comment = true;
                i += block + 2;
            }
            _ => {
                kept.push_str(&line[i..slash.map_or(line.len(), |slash| i + slash)]);
                break;
            }
        }
    }
    kept.trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn comments_and_blocks() {
        let lines = read("\u{FEFF}TITLE:a // b\r\nCOURSE:Oni\r#START P1\n1, /* x */ 2,\n/* open\nstill */ #end\nCOURSE:Easy\n#start\n1,");
        let kinds: Vec<_> = lines.iter().map(|l| l.kind).collect();
        assert_eq!(
            kinds,
            [
                LineKind::Header,
                LineKind::Header,
                LineKind::Start,
                LineKind::Body,
                LineKind::End,
                LineKind::Header,
                LineKind::Start,
                LineKind::Body,
                LineKind::End
            ]
        );
        assert_eq!(lines[0].value, "a");
        assert_eq!(lines[2].value, "P1");
        assert_eq!(lines[3].text, "1,   2,");
        assert!(!lines[4].implicit);
        assert!(lines[8].implicit);
    }
}

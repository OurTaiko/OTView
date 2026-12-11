//! The reader of dotnet/Shared/ChartWire.cs: the bytes TJAParser hands over, back into a chart.
//! The two change together (VERSION).

use ourtaiko_tja::*;

const VERSION: i32 = 1;

/// The 真打 points of a chart (TJAParser `ShinuchiScoring`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Scoring {
    pub good_points: i32,
    pub ok_points: i32,
    pub long_hit_points: i32,
    pub kiwami_threshold: i32,
    /// Notes judged 良/可/不可 on the Master route.
    pub judgeable_notes: i32,
    /// Judgeable notes on each whole route (Normal, Expert, Master).
    pub route_notes: [i32; 3],
}

/// One block as TJAParser parsed it.
#[derive(Clone, Debug)]
pub struct Parsed {
    pub chart: TaikoChart,
    pub scoring: Scoring,
    /// The content hash (`v2:` + SHA-256 of the canonical text).
    pub hash: String,
    /// The course and side the block was asked for by, to open a play of it.
    pub course: String,
    pub side: String,
    /// The file's text, which a play is opened from.
    pub source: String,
    /// The recorded play (its JSON) the chart was read for and a play of it shows; empty without one.
    pub replay: String,
}

/// One `#START` block of a file.
#[derive(Clone, Debug)]
pub struct Block {
    pub line: i32,
    /// COURSE as written, to pass back to `parse`.
    pub course: String,
    /// 0 Easy … 4 Ura/Edit.
    pub difficulty: i32,
    pub side: String,
    pub level: i32,
    pub is_branching: bool,
    pub has_notes: bool,
}

/// A file's header and blocks (TJAParser `SongInfo`).
#[derive(Clone, Debug)]
pub struct Info {
    pub title: String,
    pub subtitle: String,
    pub maker: String,
    pub wave: String,
    pub movie: String,
    pub movie_offset: f64,
    pub bpm: f64,
    pub offset: f64,
    pub demo_start: f64,
    pub blocks: Vec<Block>,
}

struct Reader<'a> {
    bytes: &'a [u8],
}

type Read<T> = Result<T, TjaError>;

fn broken<T>() -> Read<T> {
    Err(TjaError::Format("TJAParser's answer could not be read (the wire format differs).".into()))
}

impl Reader<'_> {
    fn take<const N: usize>(&mut self) -> Read<[u8; N]> {
        let Some((head, rest)) = self.bytes.split_first_chunk::<N>() else { return broken() };
        self.bytes = rest;
        Ok(*head)
    }
    fn u8(&mut self) -> Read<u8> {
        Ok(self.take::<1>()?[0])
    }
    fn flag(&mut self) -> Read<bool> {
        Ok(self.u8()? != 0)
    }
    fn i32(&mut self) -> Read<i32> {
        Ok(i32::from_le_bytes(self.take()?))
    }
    fn f64(&mut self) -> Read<f64> {
        Ok(f64::from_le_bytes(self.take()?))
    }
    fn count(&mut self) -> Read<usize> {
        usize::try_from(self.i32()?).or_else(|_| broken())
    }
    fn text(&mut self) -> Read<String> {
        let length = self.count()?;
        if length > self.bytes.len() {
            return broken();
        }
        let (text, rest) = self.bytes.split_at(length);
        self.bytes = rest;
        String::from_utf8(text.to_vec()).or_else(|_| broken())
    }
    fn list<T>(&mut self, mut item: impl FnMut(&mut Self) -> Read<T>) -> Read<Vec<T>> {
        let count = self.count()?;
        let mut items = Vec::with_capacity(count.min(1 << 20));
        for _ in 0..count {
            items.push(item(self)?);
        }
        Ok(items)
    }
    fn route(&mut self) -> Read<BranchRoute> {
        match self.u8()? {
            index @ 0..=2 => Ok(BranchRoute::from_index(index as usize)),
            _ => broken(),
        }
    }

    /// The first byte: 0, or the kind of error with its message. Then the version.
    fn status(&mut self) -> Read<()> {
        let status = self.u8()?;
        if status != 0 {
            let message = self.text()?;
            return Err(match status {
                2 => TjaError::NotSupported(message),
                // 5: a recorded play that cannot be read.
                3 | 5 => TjaError::Argument(message),
                _ => TjaError::Format(message),
            });
        }
        if self.i32()? != VERSION {
            return broken();
        }
        Ok(())
    }

    fn note(&mut self) -> Read<ChartNote> {
        let kind = self.i32()?;
        let Some(kind) = (if kind == 0 { Some(NoteKind::Bar) } else { NoteKind::from_value(kind) }) else { return broken() };
        Ok(ChartNote {
            kind,
            time: self.f64()?,
            end_time: self.f64()?,
            beat: self.f64()?,
            bpm: self.f64()?,
            scroll_x: self.f64()?,
            scroll_y: self.f64()?,
            tail_bpm: self.f64()?,
            raw_ms: self.f64()?,
            scroll_mode: match self.u8()? {
                0 => ScrollMode::Normal,
                1 => ScrollMode::BMScroll,
                2 => ScrollMode::HBScroll,
                _ => return broken(),
            },
            scroll_clock: self.f64()?,
            end_scroll_clock: self.f64()?,
            sudden_show: self.f64()?,
            sudden_move: self.f64()?,
            balloon_hits: self.i32()?,
            // The exact scoring clock stays in C#: the scoring comes over worked out (Scoring).
            score_duration: Default::default(),
            moji: self.i32()?,
            branch_id: self.i32()?,
            route: self.route()?,
            display: self.flag()?,
            is_branch_start: self.flag()?,
            partner: self.flag()?,
        })
    }

    fn branch(&mut self) -> Read<ChartBranch> {
        let (id, time, end_time, decision_time) = (self.i32()?, self.f64()?, self.f64()?, self.f64()?);
        let condition = match self.u8()? {
            0 => BranchCondition::Accuracy,
            1 => BranchCondition::Drumroll,
            2 => BranchCondition::Score,
            3 => BranchCondition::PercentPerfect,
            4 => BranchCondition::JudgePerfect,
            5 => BranchCondition::JudgeGood,
            6 => BranchCondition::JudgeBad,
            7 => BranchCondition::BalloonHits,
            8 => BranchCondition::None,
            _ => return broken(),
        };
        let mut thresholds = [[0.0; 2]; 3];
        for pair in &mut thresholds {
            *pair = [self.f64()?, self.f64()?];
        }
        let (big_only, less) = (self.flag()?, self.flag()?);
        let hold_routes = [self.flag()?, self.flag()?, self.flag()?];
        let mut first_entries = [None; 3];
        for first in &mut first_entries {
            let (tag, index) = (self.u8()?, self.count()?);
            *first = match tag {
                0 => None,
                1 => Some(NoteRef::Note(index)),
                2 => Some(NoteRef::Bar(index)),
                _ => return broken(),
            };
        }
        let routes = [self.route()?, self.route()?, self.route()?];
        Ok(ChartBranch { id, time, end_time, decision_time, condition, thresholds, big_only, less, hold_routes, first_entries, routes })
    }

    fn chart(&mut self) -> Read<Parsed> {
        let mut chart = TaikoChart { title: self.text()?, subtitle: self.text()?, course: self.text()?, ..Default::default() };
        chart.level = self.i32()?;
        chart.bpm = self.f64()?;
        chart.offset = self.f64()?;
        chart.duration = self.f64()?;
        chart.notes = self.list(Self::note)?;
        chart.bars = self.list(Self::note)?;
        chart.branches = self.list(Self::branch)?;
        chart.sections = self.list(|r| Ok(ChartSection { time: r.f64()?, branch_id: r.i32()?, route: r.route()? }))?;
        chart.scroll_clocks =
            self.list(|r| Ok(ChartClockPoint { time: r.f64()?, raw_ms: r.f64()?, clock: r.f64()?, bpm: r.f64()?, branch_id: r.i32()?, route: r.route()? }))?;
        chart.judge_moves =
            self.list(|r| Ok(ChartJudgeMove { time: r.f64()?, duration: r.f64()?, move_x: r.f64()?, move_y: r.f64()?, from_x: r.f64()?, from_y: r.f64()? }))?;
        chart.level_holds = self.list(Self::f64)?;
        chart.gogos = self.list(|r| Ok(ChartGogo { time: r.f64()?, on: r.flag()?, branch_id: r.i32()?, route: r.route()? }))?;
        chart.tempos =
            self.list(|r| Ok(ChartTempo { time: r.f64()?, bpm: r.f64()?, beat: r.f64()?, resume_time: r.f64()?, branch_id: r.i32()?, route: r.route()? }))?;
        chart.lane_alphas = self.list(|r| {
            Ok(ChartLaneAlpha { time: r.f64()?, start_time: r.f64()?, end_time: r.f64()?, alpha: r.f64()?, branch_id: r.i32()?, route: r.route()? })
        })?;
        let (notes, bars) = (chart.notes.len(), chart.bars.len());
        chart.note_lists = self.list(|r| {
            r.list(|r| {
                let (tag, index) = (r.u8()?, r.count()?);
                let target = if tag == 2 { NoteRef::Bar(index) } else { NoteRef::Note(index) };
                if tag > 2 || index >= if tag == 2 { bars } else { notes } {
                    return broken();
                }
                Ok(ChartEntry { target, is_tail: tag == 1 })
            })
        })?;
        chart.warnings = self.list(Self::text)?;
        let scoring = Scoring {
            good_points: self.i32()?,
            ok_points: self.i32()?,
            long_hit_points: self.i32()?,
            kiwami_threshold: self.i32()?,
            judgeable_notes: self.i32()?,
            route_notes: [self.i32()?, self.i32()?, self.i32()?],
        };
        Ok(Parsed { chart, scoring, hash: self.text()?, course: String::new(), side: String::new(), source: String::new(), replay: String::new() })
    }

    fn info(&mut self) -> Read<Info> {
        Ok(Info {
            title: self.text()?,
            subtitle: self.text()?,
            maker: self.text()?,
            wave: self.text()?,
            movie: self.text()?,
            movie_offset: self.f64()?,
            bpm: self.f64()?,
            offset: self.f64()?,
            demo_start: self.f64()?,
            blocks: self.list(|r| {
                Ok(Block {
                    line: r.i32()?,
                    course: r.text()?,
                    difficulty: r.i32()?,
                    side: r.text()?,
                    level: r.i32()?,
                    is_branching: r.flag()?,
                    has_notes: r.flag()?,
                })
            })?,
        })
    }
}

pub fn read_chart(bytes: &[u8]) -> Read<Parsed> {
    let mut reader = Reader { bytes };
    reader.status()?;
    reader.chart()
}

pub fn read_info(bytes: &[u8]) -> Read<Info> {
    let mut reader = Reader { bytes };
    reader.status()?;
    reader.info()
}

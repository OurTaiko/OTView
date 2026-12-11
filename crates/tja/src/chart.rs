//! The chart model: a port of TJAParser `Runtime/TaikoChart.cs` (the fields the play path and
//! the canonical text read). Notes and bars live in `TaikoChart::notes` / `bars`, sorted by
//! time as the C# lists are; everything that refers to one does so by `NoteRef`.

/// Numbered by their TJA character, as in C# `NoteKind`; 0 is a bar line.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[repr(u8)]
pub enum NoteKind {
    Bar = 0,
    Don = 1,
    Ka = 2,
    BigDon = 3,
    BigKa = 4,
    Roll = 5,
    BigRoll = 6,
    Balloon = 7,
    Kusudama = 9,
    Mine = 12,
    AdLib = 15,
    Kadon = 16,
}

impl NoteKind {
    pub fn from_value(value: i32) -> Option<NoteKind> {
        Some(match value {
            1 => NoteKind::Don,
            2 => NoteKind::Ka,
            3 => NoteKind::BigDon,
            4 => NoteKind::BigKa,
            5 => NoteKind::Roll,
            6 => NoteKind::BigRoll,
            7 => NoteKind::Balloon,
            9 => NoteKind::Kusudama,
            12 => NoteKind::Mine,
            15 => NoteKind::AdLib,
            16 => NoteKind::Kadon,
            _ => return None,
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Default)]
#[repr(u8)]
pub enum BranchRoute {
    #[default]
    Normal = 0,
    Expert = 1,
    Master = 2,
}

impl BranchRoute {
    pub const ALL: [BranchRoute; 3] = [BranchRoute::Normal, BranchRoute::Expert, BranchRoute::Master];
    pub fn from_index(index: usize) -> BranchRoute {
        Self::ALL[index]
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
#[repr(u8)]
pub enum ScrollMode {
    #[default]
    Normal = 0,
    BMScroll = 1,
    HBScroll = 2,
}

/// `#BRANCHSTART` conditions, numbered as C# `BranchCondition` (the number is in the canonical text).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum BranchCondition {
    Accuracy = 0,
    Drumroll = 1,
    Score = 2,
    PercentPerfect = 3,
    JudgePerfect = 4,
    JudgeGood = 5,
    JudgeBad = 6,
    BalloonHits = 7,
    None = 8,
}

#[derive(Clone, Debug)]
pub struct ChartNote {
    pub kind: NoteKind,
    /// Seconds from the audio's start, on the grid of chart times (`time::on_grid`).
    pub time: f64,
    pub end_time: f64,
    pub beat: f64,
    pub bpm: f64,
    pub scroll_x: f64,
    pub scroll_y: f64,
    pub tail_bpm: f64,
    pub raw_ms: f64,
    pub scroll_mode: ScrollMode,
    pub scroll_clock: f64,
    pub end_scroll_clock: f64,
    pub sudden_show: f64,
    pub sudden_move: f64,
    pub balloon_hits: i32,
    /// Frame of the text drawn under the note (TJAParser `NoteMoji`); -1 for none.
    pub moji: i32,
    pub branch_id: i32,
    pub route: BranchRoute,
    pub display: bool,
    pub is_branch_start: bool,
    pub partner: bool,
}

impl ChartNote {
    pub fn is_balloon(&self) -> bool {
        matches!(self.kind, NoteKind::Balloon | NoteKind::Kusudama)
    }
    pub fn is_drumroll(&self) -> bool {
        matches!(self.kind, NoteKind::Roll | NoteKind::BigRoll)
    }
    pub fn is_long(&self) -> bool {
        self.is_drumroll() || self.is_balloon()
    }
    pub fn is_ka(&self) -> bool {
        matches!(self.kind, NoteKind::Ka | NoteKind::BigKa)
    }
    pub fn is_big(&self) -> bool {
        matches!(self.kind, NoteKind::BigDon | NoteKind::BigKa | NoteKind::BigRoll)
    }
    pub fn is_kadon(&self) -> bool {
        self.kind == NoteKind::Kadon
    }
    pub fn is_adlib(&self) -> bool {
        self.kind == NoteKind::AdLib
    }
    pub fn is_mine(&self) -> bool {
        self.kind == NoteKind::Mine
    }
    /// TJAP3's quirk: SUDDEN with an appearance but no move time hides rolls and balloons.
    pub fn sudden_hides_roll(&self) -> bool {
        !self.sudden_show.is_infinite() && self.sudden_move == f64::INFINITY
    }
}

/// A note (index into `TaikoChart::notes`) or a bar (index into `bars`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NoteRef {
    Note(usize),
    Bar(usize),
}

/// One object of an authored note list in source order; a long note appears twice (head, tail).
#[derive(Clone, Copy, Debug)]
pub struct ChartEntry {
    pub target: NoteRef,
    pub is_tail: bool,
}

#[derive(Clone, Debug)]
pub struct ChartBranch {
    pub id: i32,
    pub time: f64,
    pub end_time: f64,
    pub decision_time: f64,
    pub condition: BranchCondition,
    /// `thresholds[from][0]` reaches Expert, `[from][1]` Master.
    pub thresholds: [[f64; 2]; 3],
    pub big_only: bool,
    pub less: bool,
    pub hold_routes: [bool; 3],
    pub first_entries: [Option<NoteRef>; 3],
    pub routes: [BranchRoute; 3],
}

impl ChartBranch {
    pub fn resolve_route(&self, requested: BranchRoute) -> BranchRoute {
        self.routes[requested as usize]
    }
    pub fn has_all_routes(&self) -> bool {
        self.routes[1] == BranchRoute::Expert && self.routes[2] == BranchRoute::Master
    }
    pub fn same_from_every_route(&self) -> bool {
        // C# compares with double.Equals: NaN equals NaN.
        let same = |a: f64, b: f64| a == b || (a.is_nan() && b.is_nan());
        (1..3).all(|r| same(self.thresholds[r][0], self.thresholds[0][0]) && same(self.thresholds[r][1], self.thresholds[0][1]))
    }
    /// The route the condition picks for `value` when `from` is being played (Master first).
    pub fn choose(&self, value: f64, from: BranchRoute) -> BranchRoute {
        let [expert, master] = self.thresholds[from as usize];
        if self.less {
            if value < master {
                BranchRoute::Master
            } else if value < expert {
                BranchRoute::Expert
            } else {
                BranchRoute::Normal
            }
        } else if value >= master {
            BranchRoute::Master
        } else if value >= expert {
            BranchRoute::Expert
        } else {
            BranchRoute::Normal
        }
    }
}

#[derive(Clone, Debug)]
pub struct ChartClockPoint {
    pub time: f64,
    pub raw_ms: f64,
    pub clock: f64,
    pub bpm: f64,
    pub branch_id: i32,
    pub route: BranchRoute,
}

#[derive(Clone, Debug)]
pub struct ChartSection {
    pub time: f64,
    pub branch_id: i32,
    pub route: BranchRoute,
}

#[derive(Clone, Debug)]
pub struct ChartGogo {
    pub time: f64,
    pub on: bool,
    pub branch_id: i32,
    pub route: BranchRoute,
}

#[derive(Clone, Debug)]
pub struct ChartTempo {
    pub time: f64,
    pub bpm: f64,
    pub beat: f64,
    pub resume_time: f64,
    pub branch_id: i32,
    pub route: BranchRoute,
}

/// One `#JPOSSCROLL`, in OpenTaiko's 1280-wide pixels, down positive.
#[derive(Clone, Debug)]
pub struct ChartJudgeMove {
    pub time: f64,
    pub duration: f64,
    pub move_x: f64,
    pub move_y: f64,
    pub from_x: f64,
    pub from_y: f64,
}

/// One `#LANE_ALPHA` fade of the lane background (appearance only; not in the canonical text).
#[derive(Clone, Debug)]
pub struct ChartLaneAlpha {
    pub time: f64,
    pub start_time: f64,
    pub end_time: f64,
    pub alpha: f64,
    pub branch_id: i32,
    pub route: BranchRoute,
}

#[derive(Clone, Debug)]
pub struct TaikoChart {
    pub title: String,
    pub subtitle: String,
    pub course: String,
    pub level: i32,
    pub bpm: f64,
    pub offset: f64,
    pub duration: f64,
    pub notes: Vec<ChartNote>,
    pub bars: Vec<ChartNote>,
    pub branches: Vec<ChartBranch>,
    pub sections: Vec<ChartSection>,
    pub scroll_clocks: Vec<ChartClockPoint>,
    pub judge_moves: Vec<ChartJudgeMove>,
    pub level_holds: Vec<f64>,
    pub gogos: Vec<ChartGogo>,
    pub tempos: Vec<ChartTempo>,
    pub lane_alphas: Vec<ChartLaneAlpha>,
    /// The common part, then one list per route of each branch.
    pub note_lists: Vec<Vec<ChartEntry>>,
    pub warnings: Vec<String>,
}

impl Default for TaikoChart {
    fn default() -> Self {
        TaikoChart {
            title: "Untitled".into(),
            subtitle: String::new(),
            course: "Oni".into(),
            level: 0,
            bpm: 120.0,
            offset: 0.0,
            duration: 0.0,
            notes: Vec::new(),
            bars: Vec::new(),
            branches: Vec::new(),
            sections: Vec::new(),
            scroll_clocks: Vec::new(),
            judge_moves: Vec::new(),
            level_holds: Vec::new(),
            gogos: Vec::new(),
            tempos: Vec::new(),
            lane_alphas: Vec::new(),
            note_lists: Vec::new(),
            warnings: Vec::new(),
        }
    }
}

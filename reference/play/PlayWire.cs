// A play of a chart, judged by the game's own PlaySession (OurTaikoPlay Runtime/Core). A play
// is a handle; each step answers with numbers: the play as it stands, then what happened in the
// step. The reader is tests/play.test.ts: the two change together.
using OurTaiko;

namespace OTView;

public static class PlayWire
{
    // The numbers before the events, and the numbers of one event.
    public const int Header = 28, EventSize = 6;
    // Why a play did not open: the kind of exception, or a recorded play that cannot be read.
    public const int Format = 1, NotSupported = 2, Argument = 3, Other = 4, Replay = 5;

    public sealed class Seat
    {
        public PlaySession Session;
        // kind (0 a note judged or a long note hit, 1 a branch decided, 2 a recorded press with its type), then five numbers.
        public readonly List<double> Events = new List<double>();
        // A recorded play being shown: its presses, and the next one to judge.
        public ReplayRecord Record;
        public int Next;
    }

    static readonly Dictionary<int, Seat> seats = new Dictionary<int, Seat>();
    static int next = 1;

    public static int StatusOf(Exception e) => e is FormatException ? Format : e is NotSupportedException ? NotSupported : e is ArgumentException ? Argument : Other;

    // Opens a play of a block. `route` 0–2 plays every branch on that route, as practice does;
    // -1 judges the chart's own conditions. `rate` is the playback rate. `start` is the chart
    // time a practice attempt starts from (PlaySession.PracticeAt: nothing before it is judged);
    // NaN is a play from the beginning. `replay` is empty, or a recorded play's JSON: the chart
    // is then as that play had it, the branches follow the chart's conditions whatever `route`
    // says, and Advance judges the record's presses as it reaches them (the game's ReplayFeed),
    // from the play's beginning whatever `start` says. The answer is the handle, or 0 with why
    // not in `status` and `message`.
    public static int Open(string text, string course, string side, int route, double rate, double start, string replay, out int status, out string message)
    {
        status = 0; message = "";
        try
        {
            // As the game comes to a chart: by its song list, which refuses a whole file SongInfo cannot read.
            SongInfo.Read(text);
            var chart = TjaParser.Parse(text, course, side);
            var forced = route < 0 ? (BranchRoute?)null : (BranchRoute)route;
            ReplayRecord record = null;
            if (replay.Length > 0)
            {
                record = ReplayRecord.Read(replay);
                if (record == null) { status = Replay; message = "The recorded play cannot be read."; return 0; }
                record.Apply(chart);
            }
            var session = record != null ? new PlaySession(chart, 0, null, rate)
                : double.IsNaN(start) ? new PlaySession(chart, 0, forced, rate) : PlaySession.PracticeAt(chart, start, null, forced, rate);
            var seat = new Seat { Session = session, Record = record };
            session.Judged += (index, judgment) =>
            {
                seat.Events.Add(0); seat.Events.Add(index); seat.Events.Add((int)judgment);
                seat.Events.Add((session.Missed[index] ? 1 : 0) | (session.Exploded[index] ? 2 : 0) | (session.Resolved[index] ? 4 : 0));
                seat.Events.Add(session.LongHits[index]);
                // How late the press that judged it was, in chart ms; 0 for an autoplay strike, NaN for a note not hit.
                seat.Events.Add(session.TimingOffsetMs(index) ?? double.NaN);
            };
            session.BranchSelected += (branch, chosen) =>
            {
                seat.Events.Add(1); seat.Events.Add(branch.Id); seat.Events.Add((int)chosen); seat.Events.Add(0); seat.Events.Add(session.LastBranchValue); seat.Events.Add(0);
            };
            int handle = next++;
            seats[handle] = seat;
            return handle;
        }
        catch (Exception e)
        {
            status = StatusOf(e); message = e.Message;
            return 0;
        }
    }

    public static Seat Of(int handle) => seats[handle];

    // The play as it opened, before any step: what the lane shows before everything.
    public static double[] Opened(int handle) => Answer(seats[handle], -1, double.NegativeInfinity);

    // Brings the play up to a chart time (PlaySession.Advance).
    public static double[] Advance(int handle, double time, bool auto)
    {
        var seat = seats[handle];
        // A recorded play's presses due by now, each judged at its own time, in the record's order.
        while (seat.Record != null && seat.Next < seat.Record.Inputs.Count && seat.Record.Inputs[seat.Next].Ms / 1000 <= time) PressNext(seat);
        seat.Session.Advance(time, auto && seat.Record == null);
        return Answer(seat, -1, time);
    }

    // Judges a recorded play's next press at its own time.
    public static void PressNext(Seat seat)
    {
        var (ms, type) = seat.Record.Inputs[seat.Next++];
        seat.Session.Hit(ReplayRecord.IsKa(type), ms / 1000);
        seat.Events.Add(2); seat.Events.Add(type); seat.Events.Add(0); seat.Events.Add(0); seat.Events.Add(0); seat.Events.Add(0);
    }

    // A press of don or ka at a chart time (PlaySession.Hit).
    public static double[] Hit(int handle, bool ka, double time)
    {
        var seat = seats[handle];
        return Answer(seat, (int)seat.Session.Hit(ka, time), time);
    }

    public static void Close(int handle) => seats.Remove(handle);

    // How early or late the play's judged presses were (ms; negative is early), as OurTaikoView_Web
    // reports a finished replay: presses, early ones, late ones, the mean and the standard
    // deviation (NaN without a press, and for the deviation below two).
    public static double[] Summary(int handle)
    {
        var seat = seats[handle];
        int early = 0, late = 0, count = 0;
        double mean = 0, m2 = 0;
        foreach (var hit in seat.Session.HitTimings)
        {
            if (hit.OffsetMs < 0) early++; else if (hit.OffsetMs > 0) late++;
            double delta = hit.OffsetMs - mean;
            mean += delta / ++count;
            m2 += delta * (hit.OffsetMs - mean);
        }
        return new[] { count, early, late, count > 0 ? Math.Round(mean, 2) : double.NaN, count > 1 ? Math.Round(Math.Sqrt(Math.Max(0, m2 / count)), 2) : double.NaN };
    }

    public static double[] Answer(Seat seat, int hit, double time)
    {
        var s = seat.Session;
        var answer = new double[Header + seat.Events.Count];
        answer[0] = s.Score; answer[1] = s.Combo; answer[2] = s.MaxCombo;
        answer[3] = s.Good; answer[4] = s.Ok; answer[5] = s.Bad; answer[6] = s.Rolls;
        answer[7] = s.AdLibGood; answer[8] = s.AdLibOk; answer[9] = s.MinesHit;
        answer[10] = s.Gauge; answer[11] = s.GaugePercent; answer[12] = s.IsClear ? 1 : 0; answer[13] = s.IsGaugeFull ? 1 : 0;
        answer[14] = (int)s.CurrentBranch; answer[15] = s.IsLevelHeld ? 1 : 0;
        // The press's judgment (Judgment: 0 none, 1 良, 2 可, 3 不可, 4 a long-note hit); -1 for a step without one.
        answer[16] = hit;
        answer[17] = seat.Events.Count / EventSize;
        // What the lane shows at this time: GOGO and when it last started, #LANE_ALPHA, the
        // judge's #JPOSSCROLL shift in design pixels, and the gauge's clear line (0–1).
        var gogo = s.GogoStateAt(time);
        var shift = JudgeShift.At(s.Chart.JudgeMoves, time);
        answer[18] = gogo.Active ? 1 : 0; answer[19] = gogo.StartedAt; answer[20] = s.LaneAlphaAt(time);
        answer[21] = shift.X; answer[22] = shift.Y; answer[23] = s.ClearThreshold;
        // The tempo, and the face the notes show (NoteExpression: rest, open, angry, closed).
        answer[24] = s.BpmAt(time); answer[25] = s.NoteExpressionFrame(time);
        // What the last branch judgement measured.
        answer[26] = s.LastBranchValue;
        // The route the lane's label shows.
        answer[27] = (int)s.DisplayBranchAt(time);
        seat.Events.CopyTo(answer, Header);
        seat.Events.Clear();
        return answer;
    }
}

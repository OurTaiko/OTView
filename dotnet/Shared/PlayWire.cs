// A play of a chart, judged by the game's own PlaySession (OurTaikoPlay Runtime/Core), for the
// Rust player. A play is a handle; each step answers with numbers: the play as it stands, then
// what happened in the step. The reader is crates/tjaparser/src/play.rs: the two change together.
using System.Text;
using OurTaiko;

namespace OurTaikoView;

public static class PlayWire
{
    // The numbers before the events, and the numbers of one event.
    public const int Header = 24, EventSize = 5;

    sealed class Seat
    {
        public PlaySession Session;
        // kind (0 a note judged or a long note hit, 1 a branch decided), then four numbers.
        public readonly List<double> Events = new List<double>();
    }

    static readonly Dictionary<int, Seat> seats = new Dictionary<int, Seat>();
    static int next = 1;

    // Opens a play of a block. `route` 0–2 plays every branch on that route, as practice does;
    // -1 judges the chart's own conditions. `rate` is the playback rate. `start` is the chart
    // time a practice attempt starts from (PlaySession.PracticeAt: nothing before it is judged);
    // NaN is a play from the beginning. The answer is a status
    // byte as ChartWire's, then the handle (i32), or the error's message.
    public static byte[] Open(string text, string course, string side, int route, double rate, double start)
    {
        var stream = new MemoryStream();
        var w = new BinaryWriter(stream, Encoding.UTF8);
        try
        {
            var chart = TjaParser.Parse(text, course, side);
            var forced = route < 0 ? (BranchRoute?)null : (BranchRoute)route;
            var session = double.IsNaN(start) ? new PlaySession(chart, 0, forced, rate) : PlaySession.PracticeAt(chart, start, null, forced, rate);
            var seat = new Seat { Session = session };
            session.Judged += (index, judgment) =>
            {
                seat.Events.Add(0); seat.Events.Add(index); seat.Events.Add((int)judgment);
                seat.Events.Add((session.Missed[index] ? 1 : 0) | (session.Exploded[index] ? 2 : 0) | (session.Resolved[index] ? 4 : 0));
                seat.Events.Add(session.LongHits[index]);
            };
            session.BranchSelected += (branch, chosen) =>
            {
                seat.Events.Add(1); seat.Events.Add(branch.Id); seat.Events.Add((int)chosen); seat.Events.Add(0); seat.Events.Add(session.LastBranchValue);
            };
            int handle = next++;
            seats[handle] = seat;
            w.Write((byte)0); w.Write(ChartWire.Version); w.Write(handle);
        }
        catch (Exception e)
        {
            stream.SetLength(0);
            w.Write((byte)(e is FormatException ? 1 : e is NotSupportedException ? 2 : e is ArgumentException ? 3 : 4));
            var message = Encoding.UTF8.GetBytes(e.Message);
            w.Write(message.Length); w.Write(message);
        }
        w.Flush();
        return stream.ToArray();
    }

    // Brings the play up to a chart time (PlaySession.Advance).
    public static double[] Advance(int handle, double time, bool auto)
    {
        if (!seats.TryGetValue(handle, out var seat)) return Array.Empty<double>();
        seat.Session.Advance(time, auto);
        return Answer(seat, -1, time);
    }

    // A press of don or ka at a chart time (PlaySession.Hit).
    public static double[] Hit(int handle, bool ka, double time)
    {
        if (!seats.TryGetValue(handle, out var seat)) return Array.Empty<double>();
        return Answer(seat, (int)seat.Session.Hit(ka, time), time);
    }

    public static void Close(int handle) => seats.Remove(handle);

    static double[] Answer(Seat seat, int hit, double time)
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
        seat.Events.CopyTo(answer, Header);
        seat.Events.Clear();
        return answer;
    }
}

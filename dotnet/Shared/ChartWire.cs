// What crosses from TJAParser (C#) to the Rust player: one block parsed, as bytes.
// Little-endian; a string is its UTF-8 length (i32) and bytes; a list is its count (i32) and
// items. The reader is crates/tjaparser/src/wire.rs: the two change together.
using System.Text;
using OurTaiko;

namespace OurTaikoView;

public static class ChartWire
{
    // Bumped whenever the layout below changes; the reader refuses another.
    public const int Version = 1;

    // The first byte: 0 and the chart, or the kind of error and its message.
    const byte Ok = 0, Format = 1, NotSupported = 2, Argument = 3, Other = 4;
    // A recorded play that cannot be read.
    public const byte Replay = 5;

    // `replay` is empty, or a recorded play's JSON: the chart then comes as that play had it
    // (its options applied, ReplayRecord.Apply).
    public static byte[] Parse(string text, string course, string side, string replay)
    {
        var stream = new MemoryStream();
        var w = new BinaryWriter(stream, Encoding.UTF8);
        try
        {
            var chart = TjaParser.Parse(text, course, side);
            if (replay.Length > 0)
            {
                var record = ReplayRecord.Read(replay);
                if (record == null) { w.Write(Replay); Text(w, "The recorded play cannot be read."); w.Flush(); return stream.ToArray(); }
                record.Apply(chart);
            }
            w.Write(Ok);
            w.Write(Version);
            Chart(w, chart);
        }
        catch (Exception e)
        {
            stream.SetLength(0);
            w.Write(e is FormatException ? Format : e is NotSupportedException ? NotSupported : e is ArgumentException ? Argument : Other);
            Text(w, e.Message);
        }
        w.Flush();
        return stream.ToArray();
    }

    // The file's header and its blocks, as SongInfo reads them.
    public static byte[] Info(string text)
    {
        var stream = new MemoryStream();
        var w = new BinaryWriter(stream, Encoding.UTF8);
        try
        {
            var info = SongInfo.Read(text);
            w.Write(Ok);
            w.Write(Version);
            Text(w, info.Title); Text(w, info.Subtitle); Text(w, info.Maker); Text(w, info.Wave); Text(w, info.Movie);
            w.Write(info.MovieOffset); w.Write(info.Bpm); w.Write(info.Offset); w.Write(info.DemoStart);
            w.Write(info.Blocks.Count);
            foreach (var b in info.Blocks)
            {
                w.Write(b.Line); Text(w, b.Course); w.Write((int)b.Difficulty); Text(w, b.Side);
                w.Write(b.Level); w.Write(b.IsBranching); w.Write(b.HasNotes);
            }
        }
        catch (Exception e)
        {
            stream.SetLength(0);
            w.Write(e is FormatException ? Format : Other);
            Text(w, e.Message);
        }
        w.Flush();
        return stream.ToArray();
    }

    static void Text(BinaryWriter w, string value)
    {
        var bytes = Encoding.UTF8.GetBytes(value ?? "");
        w.Write(bytes.Length);
        w.Write(bytes);
    }

    static void Chart(BinaryWriter w, TaikoChart chart)
    {
        var notes = new Dictionary<ChartNote, int>();
        var bars = new Dictionary<ChartNote, int>();
        for (int i = 0; i < chart.Notes.Count; i++) notes[chart.Notes[i]] = i;
        for (int i = 0; i < chart.Bars.Count; i++) bars[chart.Bars[i]] = i;

        Text(w, chart.Title); Text(w, chart.Subtitle); Text(w, chart.Course);
        w.Write(chart.Level); w.Write(chart.Bpm); w.Write(chart.Offset); w.Write(chart.Duration);

        w.Write(chart.Notes.Count);
        foreach (var n in chart.Notes) Note(w, n);
        w.Write(chart.Bars.Count);
        foreach (var n in chart.Bars) Note(w, n);

        w.Write(chart.Branches.Count);
        foreach (var b in chart.Branches)
        {
            w.Write(b.Id); w.Write(b.Time); w.Write(b.EndTime); w.Write(b.DecisionTime); w.Write((byte)b.Condition);
            for (int r = 0; r < 3; r++) { w.Write(b.Thresholds[r, 0]); w.Write(b.Thresholds[r, 1]); }
            w.Write(b.BigOnly); w.Write(b.Less);
            for (int r = 0; r < 3; r++) w.Write(b.HoldRoutes[r]);
            for (int r = 0; r < 3; r++)
            {
                // 0 none, 1 a note, 2 a bar; then its index.
                var first = b.FirstEntries[r];
                if (first == null) { w.Write((byte)0); w.Write(0); }
                else if (notes.TryGetValue(first, out int n)) { w.Write((byte)1); w.Write(n); }
                else { w.Write((byte)2); w.Write(bars[first]); }
            }
            for (int r = 0; r < 3; r++) w.Write((byte)b.Routes[r]);
        }

        w.Write(chart.Sections.Count);
        foreach (var s in chart.Sections) { w.Write(s.Time); w.Write(s.BranchId); w.Write((byte)s.Route); }
        w.Write(chart.ScrollClocks.Count);
        foreach (var c in chart.ScrollClocks) { w.Write(c.Time); w.Write(c.RawMs); w.Write(c.Clock); w.Write(c.Bpm); w.Write(c.BranchId); w.Write((byte)c.Route); }
        w.Write(chart.JudgeMoves.Count);
        foreach (var j in chart.JudgeMoves) { w.Write(j.Time); w.Write(j.Duration); w.Write(j.MoveX); w.Write(j.MoveY); w.Write(j.FromX); w.Write(j.FromY); }
        w.Write(chart.LevelHolds.Count);
        foreach (double t in chart.LevelHolds) w.Write(t);
        w.Write(chart.Gogos.Count);
        foreach (var g in chart.Gogos) { w.Write(g.Time); w.Write(g.On); w.Write(g.BranchId); w.Write((byte)g.Route); }
        w.Write(chart.Tempos.Count);
        foreach (var t in chart.Tempos) { w.Write(t.Time); w.Write(t.Bpm); w.Write(t.Beat); w.Write(t.ResumeTime); w.Write(t.BranchId); w.Write((byte)t.Route); }
        w.Write(chart.LaneAlphas.Count);
        foreach (var a in chart.LaneAlphas) { w.Write(a.Time); w.Write(a.StartTime); w.Write(a.EndTime); w.Write(a.Alpha); w.Write(a.BranchId); w.Write((byte)a.Route); }

        w.Write(chart.NoteLists.Count);
        foreach (var list in chart.NoteLists)
        {
            w.Write(list.Count);
            foreach (var entry in list)
            {
                // 0 a note's head, 1 its tail, 2 a bar; then its index.
                w.Write((byte)(entry.IsBar ? 2 : entry.IsTail ? 1 : 0));
                w.Write(entry.IsBar ? bars[entry.Note] : notes[entry.Note]);
            }
        }

        w.Write(chart.Warnings.Count);
        foreach (string warning in chart.Warnings) Text(w, warning);

        // What the chart alone decides beyond its notes: the 真打 points and the content hash.
        var scoring = ShinuchiScoring.Of(chart);
        w.Write(scoring.GoodPoints); w.Write(scoring.OkPoints); w.Write(ShinuchiScoring.LongHitPoints); w.Write(scoring.KiwamiThreshold);
        w.Write(scoring.JudgeableNotes);
        for (int r = 0; r < 3; r++) w.Write(scoring.RouteNotes[r]);
        Text(w, ChartHash.Of(chart));
    }

    static void Note(BinaryWriter w, ChartNote n)
    {
        w.Write((int)n.Kind);
        w.Write(n.Time); w.Write(n.EndTime); w.Write(n.Beat); w.Write(n.Bpm); w.Write(n.ScrollX); w.Write(n.ScrollY); w.Write(n.TailBpm); w.Write(n.RawMs);
        w.Write((byte)n.ScrollMode);
        w.Write(n.ScrollClock); w.Write(n.EndScrollClock); w.Write(n.SuddenShow); w.Write(n.SuddenMove);
        w.Write(n.BalloonHits); w.Write(n.Moji); w.Write(n.BranchId); w.Write((byte)n.Route);
        w.Write(n.Display); w.Write(n.IsBranchStart); w.Write(n.Partner);
    }
}

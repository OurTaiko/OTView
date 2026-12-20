// play_reference <jobs> <answers>: does every job of the first file, one JSON object a line,
// with the game's own code, and writes the answers to the second, in the jobs' order. The
// reader and the writer of both is tests/play.test.ts.
//
// The answers are one run of little-endian doubles. A text is its length in UTF-8 bytes, then
// the bytes, filled with zeros to a whole number of doubles.
//
//   {"kind":"play","text":…,"course":…,"side":…,"route":-1|0|1|2,"rate":…,"start":null|…,"replay":"",
//    "steps":[kind,time,flag, …]}    a step is 0, time, auto (PlaySession.Advance) or 1, time, ka (Hit)
//     -> 0, the notes' count, the bars' count, the play as it opened, the play after each step,
//        the summary's five numbers; or why it did not open (PlayWire's 1–5) and the message.
//        "The play" is: which of PlayWire's header numbers changed since the step before, as
//        bits (the first time all of them), those numbers, the step's events (the header's
//        number 17 counts them), then 1 if the notes and bars shown (PlaySession.IsShown)
//        changed + 2 if the notes resolved did + 4 if the notes and bars played (IsActive) did,
//        and each changed set in that order as 32 notes a number, the lowest bit first; bars
//        come after the notes.
//   {"kind":"chart","text":…,"course":…,"side":…,"replay":""}
//     -> 0 and the chart (see Chart below), as the recorded play had it when there is one; or
//        why not and the message.
//   {"kind":"record","json":…}
//     -> 1 and the record as read (see Record below), or 0 for one that is refused.
//   {"kind":"gauge","course":…,"level":…,"notes":[[normal,expert,master], …]}
//     -> for each three routes' notes: 0, the clear points and SoulGauge's nine increments
//        (良, 可, 不可 of each route); or why there is no such gauge.
using System.Text;
using System.Text.Json;
using OurTaiko;
using OuRustTaiko;

if (args.Length != 2)
{
    Console.Error.WriteLine("play_reference <jobs> <answers>");
    return 2;
}

using var reader = new StreamReader(args[0], new UTF8Encoding(false));
using var stream = new BufferedStream(File.Create(args[1]), 1 << 20);
using var w = new BinaryWriter(stream);
int jobs = 0;
for (string line; (line = reader.ReadLine()) != null;)
{
    if (line.Length == 0) continue;
    using var job = JsonDocument.Parse(line);
    var o = job.RootElement;
    switch (o.GetProperty("kind").GetString())
    {
        case "play": Play(o); break;
        case "chart": Chart(o); break;
        case "record": Record(o.GetProperty("json").GetString()); break;
        case "gauge": Gauge(o); break;
        default: throw new FormatException("An unknown kind of job.");
    }
    jobs++;
}
w.Flush();
Console.WriteLine($"{jobs} jobs");
return 0;

void Num(double value) => w.Write(value);

void Text(string value)
{
    var bytes = Encoding.UTF8.GetBytes(value ?? "");
    Num(bytes.Length);
    w.Write(bytes);
    for (int i = bytes.Length; i % 8 != 0; i++) w.Write((byte)0);
}

void Play(JsonElement o)
{
    var start = o.GetProperty("start");
    int handle = PlayWire.Open(o.GetProperty("text").GetString(), o.GetProperty("course").GetString(), o.GetProperty("side").GetString(),
        o.GetProperty("route").GetInt32(), o.GetProperty("rate").GetDouble(), start.ValueKind == JsonValueKind.Null ? double.NaN : start.GetDouble(),
        o.GetProperty("replay").GetString(), out int status, out string message);
    Num(status);
    if (handle == 0) { Text(message); return; }
    var session = PlayWire.Of(handle).Session;
    var chart = session.Chart;
    Num(chart.Notes.Count); Num(chart.Bars.Count);
    var last = new long[PlayWire.Header];
    bool first = true;
    uint[] shown = null, resolved = null, active = null;

    void Answer(double[] answer)
    {
        double mask = 0;
        for (int i = 0; i < PlayWire.Header; i++)
            if (first || BitConverter.DoubleToInt64Bits(answer[i]) != last[i]) mask += Math.Pow(2, i);
        Num(mask);
        for (int i = 0; i < PlayWire.Header; i++)
        {
            long bits = BitConverter.DoubleToInt64Bits(answer[i]);
            if (first || bits != last[i]) Num(answer[i]);
            last[i] = bits;
        }
        for (int i = PlayWire.Header; i < answer.Length; i++) Num(answer[i]);

        // Notes, then bars.
        int all = chart.Notes.Count + chart.Bars.Count;
        var nowShown = new uint[(all + 31) / 32];
        var nowActive = new uint[(all + 31) / 32];
        var nowResolved = new uint[(chart.Notes.Count + 31) / 32];
        for (int i = 0; i < all; i++)
        {
            var note = i < chart.Notes.Count ? chart.Notes[i] : chart.Bars[i - chart.Notes.Count];
            if (session.IsShown(note)) nowShown[i / 32] |= 1u << (i % 32);
            if (session.IsActive(note)) nowActive[i / 32] |= 1u << (i % 32);
            if (i < chart.Notes.Count && session.Resolved[i]) nowResolved[i / 32] |= 1u << (i % 32);
        }
        bool shownChanged = first || !nowShown.AsSpan().SequenceEqual(shown), resolvedChanged = first || !nowResolved.AsSpan().SequenceEqual(resolved),
            activeChanged = first || !nowActive.AsSpan().SequenceEqual(active);
        Num((shownChanged ? 1 : 0) + (resolvedChanged ? 2 : 0) + (activeChanged ? 4 : 0));
        if (shownChanged) foreach (uint word in nowShown) Num(word);
        if (resolvedChanged) foreach (uint word in nowResolved) Num(word);
        if (activeChanged) foreach (uint word in nowActive) Num(word);
        shown = nowShown; resolved = nowResolved; active = nowActive;
        first = false;
    }

    Answer(PlayWire.Opened(handle));
    var steps = o.GetProperty("steps");
    int count = steps.GetArrayLength();
    var numbers = new double[count];
    int n = 0;
    foreach (var number in steps.EnumerateArray()) numbers[n++] = number.GetDouble();
    for (int i = 0; i + 2 < count; i += 3)
        Answer(numbers[i] == 0 ? PlayWire.Advance(handle, numbers[i + 1], numbers[i + 2] != 0) : PlayWire.Hit(handle, numbers[i + 2] != 0, numbers[i + 1]));
    foreach (double number in PlayWire.Summary(handle)) Num(number);
    PlayWire.Close(handle);
}

// How many numbers follow, then the chart's numbers in the model's order, each list after its
// count, and its 真打 points; then its title, subtitle and course, and its content hash. Not its
// warnings, whose texts each parser words itself.
void Chart(JsonElement o)
{
    TaikoChart chart;
    ShinuchiScoring scoring;
    try
    {
        // As the game comes to a chart: by its song list, which refuses a whole file SongInfo cannot read.
        SongInfo.Read(o.GetProperty("text").GetString());
        chart = TjaParser.Parse(o.GetProperty("text").GetString(), o.GetProperty("course").GetString(), o.GetProperty("side").GetString());
        string replay = o.GetProperty("replay").GetString();
        if (replay.Length > 0)
        {
            var record = ReplayRecord.Read(replay);
            if (record == null) { Num(PlayWire.Replay); Text("The recorded play cannot be read."); return; }
            record.Apply(chart);
        }
        // A course that names no difficulty has no points, and is not played.
        scoring = ShinuchiScoring.Of(chart);
    }
    catch (Exception e)
    {
        Num(PlayWire.StatusOf(e)); Text(e.Message);
        return;
    }
    Num(0);
    // The numbers are kept back so that their count can come first.
    var numbers = new List<double>();
    void Put(double value) => numbers.Add(value);
    var notes = new Dictionary<ChartNote, int>();
    var bars = new Dictionary<ChartNote, int>();
    for (int i = 0; i < chart.Notes.Count; i++) notes[chart.Notes[i]] = i;
    for (int i = 0; i < chart.Bars.Count; i++) bars[chart.Bars[i]] = i;

    Put(chart.Level); Put(chart.Bpm); Put(chart.Offset); Put(chart.Duration);
    Put(chart.Notes.Count);
    foreach (var n in chart.Notes) Note(n, numbers);
    Put(chart.Bars.Count);
    foreach (var n in chart.Bars) Note(n, numbers);

    Put(chart.Branches.Count);
    foreach (var b in chart.Branches)
    {
        Put(b.Id); Put(b.Time); Put(b.EndTime); Put(b.DecisionTime); Put((int)b.Condition);
        for (int r = 0; r < 3; r++) { Put(b.Thresholds[r, 0]); Put(b.Thresholds[r, 1]); }
        Put(b.BigOnly ? 1 : 0); Put(b.Less ? 1 : 0);
        for (int r = 0; r < 3; r++) Put(b.HoldRoutes[r] ? 1 : 0);
        for (int r = 0; r < 3; r++)
        {
            // 0 none, 1 a note, 2 a bar; then its index.
            var first = b.FirstEntries[r];
            if (first == null) { Put(0); Put(0); }
            else if (notes.TryGetValue(first, out int n)) { Put(1); Put(n); }
            else { Put(2); Put(bars[first]); }
        }
        for (int r = 0; r < 3; r++) Put((int)b.Routes[r]);
    }

    Put(chart.Sections.Count);
    foreach (var s in chart.Sections) { Put(s.Time); Put(s.BranchId); Put((int)s.Route); }
    Put(chart.ScrollClocks.Count);
    foreach (var c in chart.ScrollClocks) { Put(c.Time); Put(c.RawMs); Put(c.Clock); Put(c.Bpm); Put(c.BranchId); Put((int)c.Route); }
    Put(chart.JudgeMoves.Count);
    foreach (var j in chart.JudgeMoves) { Put(j.Time); Put(j.Duration); Put(j.MoveX); Put(j.MoveY); Put(j.FromX); Put(j.FromY); }
    Put(chart.LevelHolds.Count);
    foreach (double t in chart.LevelHolds) Put(t);
    Put(chart.Gogos.Count);
    foreach (var g in chart.Gogos) { Put(g.Time); Put(g.On ? 1 : 0); Put(g.BranchId); Put((int)g.Route); }
    Put(chart.Tempos.Count);
    foreach (var t in chart.Tempos) { Put(t.Time); Put(t.Bpm); Put(t.Beat); Put(t.ResumeTime); Put(t.BranchId); Put((int)t.Route); }
    Put(chart.LaneAlphas.Count);
    foreach (var a in chart.LaneAlphas) { Put(a.Time); Put(a.StartTime); Put(a.EndTime); Put(a.Alpha); Put(a.BranchId); Put((int)a.Route); }

    Put(chart.NoteLists.Count);
    foreach (var list in chart.NoteLists)
    {
        Put(list.Count);
        foreach (var entry in list)
        {
            // 0 a note's head, 1 its tail, 2 a bar; then its index.
            Put(entry.IsBar ? 2 : entry.IsTail ? 1 : 0);
            Put(entry.IsBar ? bars[entry.Note] : notes[entry.Note]);
        }
    }

    Put(scoring.GoodPoints); Put(scoring.OkPoints); Put(scoring.KiwamiThreshold); Put(scoring.JudgeableNotes);
    for (int r = 0; r < 3; r++) Put(scoring.RouteNotes[r]);
    Put(scoring.BalloonHits);
    Num(numbers.Count);
    foreach (double number in numbers) Num(number);
    Text(chart.Title); Text(chart.Subtitle); Text(chart.Course); Text(ChartHash.Of(chart));
}

void Note(ChartNote n, List<double> numbers)
{
    numbers.Add((int)n.Kind);
    numbers.Add(n.Time); numbers.Add(n.EndTime); numbers.Add(n.Beat); numbers.Add(n.Bpm); numbers.Add(n.ScrollX); numbers.Add(n.ScrollY); numbers.Add(n.TailBpm); numbers.Add(n.RawMs);
    numbers.Add((int)n.ScrollMode);
    numbers.Add(n.ScrollClock); numbers.Add(n.EndScrollClock); numbers.Add(n.SuddenShow); numbers.Add(n.SuddenMove);
    numbers.Add(n.BalloonHits); numbers.Add(n.Moji); numbers.Add(n.BranchId); numbers.Add((int)n.Route);
    numbers.Add(n.Display ? 1 : 0); numbers.Add(n.IsBranchStart ? 1 : 0); numbers.Add(n.Partner ? 1 : 0);
}

// The presses' count and each as its time and type, the speed, あべこべ, ドロン, then the flipped
// notes' count and indexes.
void Record(string json)
{
    var record = ReplayRecord.Read(json);
    if (record == null) { Num(0); return; }
    Num(1);
    Num(record.Inputs.Count);
    foreach (var (ms, type) in record.Inputs) { Num(ms); Num(type); }
    Num(record.Speed); Num(record.Inverse ? 1 : 0); Num(record.Display ? 1 : 0);
    Num(record.Flipped.Count);
    foreach (int index in record.Flipped) Num(index);
}

void Gauge(JsonElement o)
{
    string course = o.GetProperty("course").GetString();
    int level = o.GetProperty("level").GetInt32();
    foreach (var routes in o.GetProperty("notes").EnumerateArray())
    {
        var routeNotes = new[] { routes[0].GetInt32(), routes[1].GetInt32(), routes[2].GetInt32() };
        SoulGauge gauge;
        try
        {
            gauge = new SoulGauge(routeNotes, course, level);
        }
        catch (Exception e)
        {
            Num(PlayWire.StatusOf(e));
            continue;
        }
        Num(0);
        Num(gauge.ClearPoints);
        for (int route = 0; route < 3; route++)
        {
            Num(gauge.Increment(Judgment.Good, (BranchRoute)route));
            Num(gauge.Increment(Judgment.Ok, (BranchRoute)route));
            Num(gauge.Increment(Judgment.Bad, (BranchRoute)route));
        }
    }
}

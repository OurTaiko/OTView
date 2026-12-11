// A recorded play (the game's Online.PlayRecord, version 1 or 2), read from its JSON and put
// back on a chart. The game's own PlayRecord and ChartModifiers are not compiled here: they sit
// with Unity types (PlayOptions) and Newtonsoft. This reads the same fields with the same
// limits (Runtime/Core/PlayRecord.cs FromJson) and changes the chart as ChartModifiers.Apply
// (chart, record) does; the two follow the game's when the record's format changes.
using System.Text.Json;
using OurTaiko;

namespace OurTaikoView;

public sealed class ReplayRecord
{
    const int MaxInputs = 100000, MaxFlipped = 100000, MinSpeed = 1, MaxSpeed = 40, DefaultSpeed = 10;
    const double MaxTimeMs = 86400000;

    // Judged chart time in ms and the type: 0 left ka, 1 left don, 2 right don, 3 right ka.
    public readonly List<(double Ms, int Type)> Inputs = new List<(double, int)>();
    public int Speed = DefaultSpeed;
    public bool Inverse, Display;
    public readonly List<int> Flipped = new List<int>();

    public static bool IsKa(int type) => type == 0 || type == 3;
    public static bool IsRight(int type) => type >= 2;

    // The record, or null for anything the game would refuse.
    public static ReplayRecord Read(string json)
    {
        if (string.IsNullOrWhiteSpace(json) || json.Length > 8 * 1024 * 1024) return null;
        try
        {
            using var document = JsonDocument.Parse(json);
            var o = document.RootElement;
            if (o.ValueKind != JsonValueKind.Object || !Int(o, "version", 1, 2, out int version)
                || !Int(o, "audio_offset_ms", int.MinValue, int.MaxValue, out _) || !Int(o, "visual_offset_ms", int.MinValue, int.MaxValue, out _)
                || !o.TryGetProperty("inputs", out var inputs) || inputs.ValueKind != JsonValueKind.Array || inputs.GetArrayLength() > MaxInputs) return null;
            var record = new ReplayRecord();
            foreach (var pair in inputs.EnumerateArray())
            {
                if (pair.ValueKind != JsonValueKind.Array || pair.GetArrayLength() != 2 || pair[0].ValueKind != JsonValueKind.Number
                    || !Int(pair[1], 0, 3, out int type)) return null;
                double ms = pair[0].GetDouble();
                if (double.IsNaN(ms) || double.IsInfinity(ms) || Math.Abs(ms) > MaxTimeMs) return null;
                record.Inputs.Add((ms, type));
            }
            if (version == 1) return record;
            if (!o.TryGetProperty("options", out var options) || options.ValueKind != JsonValueKind.Object
                || !Int(options, "speed", MinSpeed, MaxSpeed, out record.Speed) || !Int(options, "random", 0, 2, out _)
                || !Bool(options, "inverse", out record.Inverse) || !Bool(options, "display", out record.Display)
                || !options.TryGetProperty("flipped", out var flipped) || flipped.ValueKind != JsonValueKind.Array
                || flipped.GetArrayLength() > MaxFlipped) return null;
            int last = -1;
            foreach (var item in flipped.EnumerateArray())
            {
                if (!Int(item, last + 1, int.MaxValue, out int index)) return null;
                record.Flipped.Add(last = index);
            }
            return record;
        }
        catch (JsonException) { return null; }
    }

    // The chart as it was played: ドロン, あべこべ, ランダム's flips as they fell, the scroll speed.
    public void Apply(TaikoChart chart)
    {
        var flipped = new HashSet<int>(Flipped);
        double speed = Speed / (double)DefaultSpeed;
        for (int i = 0; i < chart.Notes.Count; i++)
        {
            var note = chart.Notes[i];
            if (Display) note.Display = false;
            if (Inverse) note.Kind = Swap(note.Kind);
            if (flipped.Contains(i)) note.Kind = Swap(note.Kind);
            note.ScrollX *= speed;
        }
        foreach (var bar in chart.Bars) bar.ScrollX *= speed;
        NoteMoji.Assign(chart);
    }

    static NoteKind Swap(NoteKind kind) => kind switch
    {
        NoteKind.Don => NoteKind.Ka,
        NoteKind.Ka => NoteKind.Don,
        NoteKind.BigDon => NoteKind.BigKa,
        NoteKind.BigKa => NoteKind.BigDon,
        _ => kind,
    };

    static bool Int(JsonElement parent, string name, int minimum, int maximum, out int value)
    {
        value = 0;
        return parent.TryGetProperty(name, out var element) && Int(element, minimum, maximum, out value);
    }

    // A whole number written as one (1, not 1.0), within the limits.
    static bool Int(JsonElement element, int minimum, int maximum, out int value)
    {
        value = 0;
        if (element.ValueKind != JsonValueKind.Number || !element.TryGetInt64(out long number) || number < minimum || number > maximum) return false;
        value = (int)number;
        return true;
    }

    static bool Bool(JsonElement parent, string name, out bool value)
    {
        value = false;
        if (!parent.TryGetProperty(name, out var element) || (element.ValueKind != JsonValueKind.True && element.ValueKind != JsonValueKind.False)) return false;
        value = element.GetBoolean();
        return true;
    }
}

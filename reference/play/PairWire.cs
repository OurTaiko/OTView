// Two plays of one song at once, 1P's and 2P's: each the game's own PlaySession, with their
// kusudama shared (Kusudama.Share) and their partner notes linked (PartnerNotes.Link) as
// PlayScene does once it has opened both; or, of a remote match, with nothing shared, each as it
// is alone. A step is of one seat, as a frame of the game brings on 1P and then 2P; or of both,
// each by its record or by autoplay, in the order things happen.
using OurTaiko;

namespace OTView;

public sealed class PairWire
{
    public readonly PlayWire.Seat[] Seats;
    // The balls of either seat's notes, 1P's first, in note order.
    public readonly List<Kusudama> Balls = new List<Kusudama>();
    // The chart time each seat was last brought to.
    readonly double[] at = { double.NegativeInfinity, double.NegativeInfinity };
    // Every time at which one seat's play may matter to the other's beside the presses: each strike
    // autoplay may make on a kusudama (as though it never broke), and each checkpoint.
    readonly List<double> cuts = new List<double>();
    int nextCut;

    public PairWire(PlayWire.Seat first, PlayWire.Seat second, bool remote)
    {
        Seats = new[] { first, second };
        if (!remote)
        {
            Kusudama.Share(first.Session, second.Session);
            PartnerNotes.Link(first.Session, second.Session);
        }
        foreach (var seat in Seats)
        {
            var chart = seat.Session.Chart;
            for (int i = 0; i < chart.Notes.Count; i++)
            {
                var ball = seat.Session.KusudamaOf(i);
                if (ball == null) continue;
                if (!Balls.Contains(ball)) Balls.Add(ball);
                if (seat.Record != null) continue;
                var note = chart.Notes[i];
                double rate = PlaySession.AutoLongRate(note, note.Time);
                int strikes = PlaySession.AutoLongHits(note, note.EndTime, double.NegativeInfinity);
                for (int n = 0; n < strikes; n++) cuts.Add(Math.Max(note.Time, Math.Min(note.EndTime, note.Time + n / rate)));
            }
            foreach (var branch in chart.Branches) cuts.Add(branch.DecisionTime);
            foreach (var section in chart.Sections) cuts.Add(section.Time);
            cuts.AddRange(chart.LevelHolds);
        }
        cuts.Sort();
    }

    public int BallOf(int seat, int note) => Balls.IndexOf(Seats[seat].Session.KusudamaOf(note));

    public void Advance(int seat, double time, bool auto) { Seats[seat].Session.Advance(time, auto); at[seat] = time; }

    // The press's judgment.
    public int Hit(int seat, bool ka, double time) { at[seat] = time; return (int)Seats[seat].Session.Hit(ka, time); }

    // Both up to a time. The recorded presses are judged in the order of their times, 1P's first at
    // one time, each seat's in its record's order, with the other seat brought up to each first.
    public void AdvanceBoth(double time)
    {
        while (true)
        {
            int press = -1;
            double pressAt = double.PositiveInfinity;
            for (int seat = 0; seat < 2; seat++)
            {
                var record = Seats[seat].Record;
                if (record == null || Seats[seat].Next >= record.Inputs.Count) continue;
                double due = record.Inputs[Seats[seat].Next].Ms / 1000;
                if (due < pressAt) { press = seat; pressAt = due; }
            }
            if (nextCut < cuts.Count && cuts[nextCut] <= time && cuts[nextCut] < pressAt) Run(cuts[nextCut++]);
            else if (press >= 0 && pressAt <= time)
            {
                Run(pressAt);
                PlayWire.PressNext(Seats[press]);
            }
            else break;
        }
        Run(time);
    }

    void Run(double time)
    {
        for (int seat = 0; seat < 2; seat++) Advance(seat, time, Seats[seat].Record == null);
    }

    public double[] Answer(int seat, int hit) => PlayWire.Answer(Seats[seat], hit, at[seat]);

    // A ball as it stands: its hits, how many break it, when it was first and last hit and broken
    // (NaN until then), the seat that broke it (-1), and whether each seat rolls on it now.
    public double[] Ball(int index)
    {
        var ball = Balls[index];
        return new[]
        {
            ball.Hits, ball.Required, ball.FirstHitAt, ball.LastHitAt, ball.BrokenAt,
            ball.BrokenBy == null ? -1 : ball.BrokenBy == Seats[0].Session ? 0 : 1,
            ball.IsRolling(Seats[0].Session, at[0]) ? 1 : 0, ball.IsRolling(Seats[1].Session, at[1]) ? 1 : 0,
        };
    }
}

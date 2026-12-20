// A stand-in for the game's PlayOptions (Runtime/Core/PlayOptions.cs), which is not compiled
// here: it sits with Unity types and the online records. The game's PlaySettings, which is
// compiled here for its judge windows, keeps a device's default 演奏オプション in one; nothing
// the comparison judges reads them, so this one holds nothing.
namespace OurTaiko;

public sealed class PlayOptions
{
    public PlayOptions Normalized() => this;
}

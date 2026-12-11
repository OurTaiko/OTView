// What the page calls: the same two answers as the native library's, as byte arrays.
using System.Runtime.InteropServices.JavaScript;

namespace OurTaikoView;

public static partial class Interop
{
    public static void Main() { }

    [JSExport]
    public static byte[] Parse(string text, string course, string side) => ChartWire.Parse(text, course, side);

    [JSExport]
    public static byte[] Info(string text) => ChartWire.Info(text);

    [JSExport]
    public static byte[] PlayOpen(string text, string course, string side, int route, double rate, double start) => PlayWire.Open(text, course, side, route, rate, start);

    [JSExport]
    public static double[] PlayAdvance(int handle, double time, bool auto) => PlayWire.Advance(handle, time, auto);

    [JSExport]
    public static double[] PlayHit(int handle, bool ka, double time) => PlayWire.Hit(handle, ka, time);

    [JSExport]
    public static void PlayClose(int handle) => PlayWire.Close(handle);
}

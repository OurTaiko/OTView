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
}

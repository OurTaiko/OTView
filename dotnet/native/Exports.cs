// The C entry points of the native library. Every result is a buffer the caller gives back
// with ot_tja_free.
using System.Runtime.InteropServices;
using System.Text;

namespace OurTaikoView;

public static unsafe class Exports
{
    static string Utf8(byte* bytes, int length) => Encoding.UTF8.GetString(bytes, length);

    static byte* Give(byte[] bytes, int* length)
    {
        var buffer = (byte*)NativeMemory.Alloc((nuint)Math.Max(1, bytes.Length));
        bytes.CopyTo(new Span<byte>(buffer, bytes.Length));
        *length = bytes.Length;
        return buffer;
    }

    [UnmanagedCallersOnly(EntryPoint = "ot_tja_parse")]
    public static byte* Parse(byte* text, int textLength, byte* course, int courseLength, byte* side, int sideLength, int* length)
        => Give(ChartWire.Parse(Utf8(text, textLength), Utf8(course, courseLength), Utf8(side, sideLength)), length);

    [UnmanagedCallersOnly(EntryPoint = "ot_tja_info")]
    public static byte* Info(byte* text, int textLength, int* length) => Give(ChartWire.Info(Utf8(text, textLength)), length);

    [UnmanagedCallersOnly(EntryPoint = "ot_tja_free")]
    public static void Free(byte* buffer) => NativeMemory.Free(buffer);
}

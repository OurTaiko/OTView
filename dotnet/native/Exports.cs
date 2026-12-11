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
    public static byte* Parse(byte* text, int textLength, byte* course, int courseLength, byte* side, int sideLength, byte* replay, int replayLength, int* length)
        => Give(ChartWire.Parse(Utf8(text, textLength), Utf8(course, courseLength), Utf8(side, sideLength), Utf8(replay, replayLength)), length);

    [UnmanagedCallersOnly(EntryPoint = "ot_tja_info")]
    public static byte* Info(byte* text, int textLength, int* length) => Give(ChartWire.Info(Utf8(text, textLength)), length);

    [UnmanagedCallersOnly(EntryPoint = "ot_tja_free")]
    public static void Free(byte* buffer) => NativeMemory.Free(buffer);

    static double* Give(double[] numbers, int* length)
    {
        var buffer = (double*)NativeMemory.Alloc((nuint)Math.Max(1, numbers.Length) * sizeof(double));
        numbers.CopyTo(new Span<double>(buffer, numbers.Length));
        *length = numbers.Length;
        return buffer;
    }

    [UnmanagedCallersOnly(EntryPoint = "ot_play_open")]
    public static byte* PlayOpen(byte* text, int textLength, byte* course, int courseLength, byte* side, int sideLength, int route, double rate, double start,
        byte* replay, int replayLength, int* length)
        => Give(PlayWire.Open(Utf8(text, textLength), Utf8(course, courseLength), Utf8(side, sideLength), route, rate, start, Utf8(replay, replayLength)), length);

    [UnmanagedCallersOnly(EntryPoint = "ot_play_advance")]
    public static double* PlayAdvance(int handle, double time, int auto, int* length) => Give(PlayWire.Advance(handle, time, auto != 0), length);

    [UnmanagedCallersOnly(EntryPoint = "ot_play_hit")]
    public static double* PlayHit(int handle, int ka, double time, int* length) => Give(PlayWire.Hit(handle, ka != 0, time), length);

    [UnmanagedCallersOnly(EntryPoint = "ot_play_summary")]
    public static double* PlaySummary(int handle, int* length) => Give(PlayWire.Summary(handle), length);

    [UnmanagedCallersOnly(EntryPoint = "ot_play_close")]
    public static void PlayClose(int handle) => PlayWire.Close(handle);

    [UnmanagedCallersOnly(EntryPoint = "ot_numbers_free")]
    public static void FreeNumbers(double* buffer) => NativeMemory.Free(buffer);
}

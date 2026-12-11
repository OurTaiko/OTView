// reference <out-dir> [extra.tja …]: writes the corpus files into <out-dir> and
// <out-dir>/expected.tsv with one line per block: file, course, side, hash or "error".
// A file the library refuses whole has one line: file, "-", "-", "refused".
using System.Text;
using OurTaiko;
using OurTaiko.Corpus;

string dir = args[0];
Directory.CreateDirectory(dir);
var files = new List<(string Name, string Text)>();
for (int seed = 0; seed < 120; seed++) files.Add(($"clean-{seed}.tja", ChartCorpus.Generate(seed, 12 + seed % 20, messy: false)));
for (int seed = 0; seed < 120; seed++) files.Add(($"messy-{seed}.tja", ChartCorpus.Generate(1000 + seed, 12 + seed % 20, messy: true)));
for (int seed = 0; seed < 400; seed++)
    files.Add(($"mutated-{seed}.tja", ChartCorpus.Mutate(ChartCorpus.Generate(2000 + seed % 80, 10, messy: seed % 2 == 1), seed)));
for (int i = 1; i < args.Length; i++) files.Add(($"extra-{i}.tja", File.ReadAllText(args[i], new UTF8Encoding(false))));

var expected = new StringBuilder();
foreach (var (name, text) in files)
{
    File.WriteAllText(Path.Combine(dir, name), text, new UTF8Encoding(false));
    try
    {
        foreach (var block in ChartHash.OfFile(text))
            expected.Append(name).Append('\t').Append(block.Course).Append('\t').Append(block.Side).Append('\t').Append(block.Hash ?? "error").Append('\n');
    }
    catch (FormatException) { expected.Append(name).Append("\t-\t-\trefused\n"); }
}
File.WriteAllText(Path.Combine(dir, "expected.tsv"), expected.ToString());
Console.WriteLine($"{files.Count} files, algorithm {ChartHash.Prefix}");

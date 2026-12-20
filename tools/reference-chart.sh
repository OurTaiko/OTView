#!/bin/sh
# Writes what src/chart is compared with: the C# TJAParser, which is the reference, writes its
# generated corpus and what it reads from every block (dotnet~/OurTaiko.TjaParser.Reference
# there) into reference/out/chart; tests/chart.test.ts then reads the same files with the
# TypeScript parser and must write the same lines. Compared too, as extra-1.tja, extra-2.tja …:
# the .tja files given as arguments, tests/chart-cases (the corners where JavaScript and .NET
# would part), and the game's test songs.
#
# The C# checkout is $TJAPARSER_CSHARP, or the sibling folder TJAParser (TJAParser-CSharp, the
# repository's name, is looked for as well); the game's is $OURTAIKO_GAME or ../OurTaikoPlay.
# Needs the .NET SDK. Nothing is written in either checkout: the build goes to
# reference/out/build.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
csharp=${TJAPARSER_CSHARP:-}
for candidate in "$here/../TJAParser" "$here/../TJAParser-CSharp"; do
  [ -n "$csharp" ] || { [ -d "$candidate/dotnet~/OurTaiko.TjaParser.Reference" ] && csharp=$candidate; } || true
done
[ -n "$csharp" ] || { echo "no C# checkout: set TJAPARSER_CSHARP" >&2; exit 2; }
out="$here/reference/out/chart"
rm -rf "$out"
mkdir -p "$out"
echo "reference: $(git -C "$csharp" describe --tags --always --dirty 2>/dev/null || echo unknown) at $csharp"
# The caller's files, then the cases, then the game's test songs.
songs="${OURTAIKO_GAME:-$here/../OurTaikoPlay}/Assets/OurTaiko/Tests/Shared/Songs~"
for extra in "$here"/tests/chart-cases/*.tja "$songs"/*.tja; do
  if [ -f "$extra" ]; then set -- "$@" "$extra"; fi
done
dotnet run --project "$csharp/dotnet~/OurTaiko.TjaParser.Reference" --configuration Release \
  --artifacts-path "$here/reference/out/build/chart" -- "$out" "$@"
echo "$# extra files; reference in $out"

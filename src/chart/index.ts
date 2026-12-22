// OurTaiko's TJAParser in TypeScript: the line reader, the parser, the chart model, the
// canonical text with its content hash, the 真打 scoring, the notes' text and where notes are
// on the lane. The C# library (TJAParser, `Runtime/`) is the reference; `tools/reference-chart.sh`
// and `tests/chart.test.ts` hold this to it.

export * from './chart'
export * as canonical from './canonical'
export * as fraction from './fraction'
export * as judgeShift from './judgeShift'
export * as laneAlpha from './laneAlpha'
export * as lines from './lines'
export * as moji from './moji'
export * as number from './number'
export * as parser from './parser'
export * as reference from './reference'
export * as scoring from './scoring'
export * as scroll from './scroll'
export * as songInfo from './songInfo'
export * as text from './text'
export { LineKind } from './lines'
export { TjaError, parse } from './parser'
export type { SongInfo, TjaBlock } from './songInfo'

// Multi-angle edit of Miishi Kakure's replay, from the per-view exports.
//   node edit-multicam.mjs           run ffmpeg
//   node edit-multicam.mjs --dry     build and check the timeline and filtergraph only
import { spawnSync } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = process.cwd()
const outDir = resolve(root, 'reference/out')
const views = [
  'player', 'shoulder', 'side', 'cabinet', 'front', 'wide', 'high', 'right', 'closeup', 'play',
  'face', 'faceClose', 'faceSlightLeft', 'faceSlightRight', 'faceLow', 'faceHigh', 'faceWide',
  'handsFront', 'handsLeft', 'handsRight', 'handsHigh', 'handsLow',
]
const zh = {
  player: '第一人称', shoulder: '肩后', side: '侧面', cabinet: '机台全景', front: '正面', wide: '厅内全景',
  high: '高机位', right: '右侧', closeup: '手部特写', play: '机台近景', face: '人物正面', faceClose: '脸部特写',
  faceSlightLeft: '微侧左', faceSlightRight: '微侧右', faceLow: '仰拍人物', faceHigh: '俯拍人物', faceWide: '人物中景',
  handsFront: '手部正面', handsLeft: '手部左前', handsRight: '手部右前', handsHigh: '手部俯拍', handsLow: '手部仰拍',
}
const b = [3.656, 5.395, 7.134, 8.873, 10.613, 12.39, 15.287, 18.183, 21.08, 23.977, 26.873, 29.77, 32.666, 35.563, 38.459, 41.356, 44.252, 47.149, 48.804, 50.459, 52.114, 53.77, 55.425, 57.08, 58.735, 60.39, 62.045, 63.701, 65.356, 67.011, 68.666, 70.321, 71.977, 73.632, 75.287, 76.942, 78.597, 80.252, 81.908, 83.563, 85.218, 86.873, 90.183, 93.494, 96.804, 98.459, 101.356, 104.252, 107.149, 110.045, 112.942, 115.839, 118.735, 121.632, 124.528, 127.425]
const chartEnd = 129.3903
const end = 134.833333
const seg = (a, c, view) => ({ start: a, end: c, type: 'normal', view })
const timeline = [
  seg(0, b[0], 'wide'),
  seg(b[0], b[2], 'cabinet'), seg(b[2], b[4], 'front'), seg(b[4], b[5], 'face'), seg(b[5], b[6], 'play'),
  seg(b[6], b[7], 'handsFront'), seg(b[7], b[8], 'side'), seg(b[8], b[9], 'faceClose'),
  seg(b[9], b[10], 'shoulder'), seg(b[10], b[11], 'handsLeft'), seg(b[11], b[12], 'high'),
  seg(b[12], b[13], 'faceSlightLeft'), seg(b[13], b[14], 'right'), seg(b[14], b[15], 'handsRight'),
  seg(b[15], b[16], 'faceSlightRight'), seg(b[16], b[17], 'player'), seg(b[17], b[19], 'faceLow'),
  seg(b[19], b[21], 'handsHigh'), seg(b[21], b[23], 'faceHigh'), seg(b[23], b[25], 'closeup'),
  seg(b[25], b[27], 'faceWide'), seg(b[27], b[29], 'handsLow'),
  seg(b[29], b[30], 'faceClose'), seg(b[30], b[31], 'handsFront'), seg(b[31], b[32], 'play'),
  seg(b[32], b[33], 'shoulder'), seg(b[33], b[34], 'faceSlightLeft'), seg(b[34], b[35], 'handsHigh'),
  seg(b[35], b[36], 'faceSlightRight'), seg(b[36], b[37], 'handsLow'), seg(b[37], b[38], 'face'),
  seg(b[38], b[39], 'handsRight'), seg(b[39], b[40], 'closeup'), seg(b[40], b[41], 'cabinet'),
  seg(b[41], b[42], 'wide'), seg(b[42], b[43], 'faceWide'), seg(b[43], b[44], 'handsLeft'),
  seg(b[44], b[45], 'front'), seg(b[45], b[46], 'play'), seg(b[46], b[47], 'handsFront'),
  seg(b[47], b[48], 'faceSlightLeft'),
  { start: b[48], end: b[49], type: 'grid', views: ['wide', 'faceClose', 'handsHigh', 'play'], label: 'SPLIT SCREEN · 四机位分屏' },
  seg(b[49], b[50], 'handsRight'), seg(b[50], b[51], 'faceLow'), seg(b[51], b[52], 'high'),
  { start: b[52], end: b[53], type: 'pip', main: 'faceWide', inset: 'handsFront', label: 'PIP · 画中画' },
  seg(b[53], b[54], 'faceClose'), seg(b[54], b[55], 'handsLow'), seg(b[55], chartEnd, 'cabinet'),
  seg(chartEnd, end, 'wide'),
]
// Validate coverage and usage.
let cursor = 0
for (const [i, item] of timeline.entries()) {
  if (Math.abs(item.start - cursor) > 1e-4) throw new Error(`timeline gap/overlap at ${i}: ${cursor} -> ${item.start}`)
  cursor = item.end
}
if (Math.abs(cursor - end) > 1e-3) throw new Error(`timeline ends at ${cursor}, wanted ${end}`)
const used = new Set()
for (const item of timeline) for (const v of item.type === 'normal' ? [item.view] : item.type === 'grid' ? item.views : [item.main, item.inset]) used.add(v)
console.log(`timeline ${timeline.length} cuts, ${(end).toFixed(3)}s, ${used.size} views used, all=${views.every(v => used.has(v))}`)
for (const v of views) if (!used.has(v)) throw new Error(`view not used: ${v}`)

// Subtitle file: title card, first-use camera labels, split/PIP labels, end card.
const tc = (t) => {
  const cs = Math.max(0, Math.round(t * 100))
  const h = Math.floor(cs / 360000), m = Math.floor(cs / 6000) % 60, s = Math.floor(cs / 100) % 60, c = cs % 100
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`
}
const events = []
events.push(`Dialogue: 0,${tc(0.25)},${tc(3.45)},Title,,0,0,0,,{\\an5\\pos(640,112)\\fad(250,300)}Miishi Kakure`)
events.push(`Dialogue: 0,${tc(0.45)},${tc(3.45)},Sub,,0,0,0,,{\\an5\\pos(640,172)\\fad(250,300)}東方Project × NAMCO SOUNDS`)
events.push(`Dialogue: 0,${tc(0.65)},${tc(3.45)},Small,,0,0,0,,{\\an5\\pos(640,212)\\fad(250,300)}22-CAM MULTI-ANGLE EDIT · TOHO STAGE`)
const seen = new Set()
for (const item of timeline) {
  if (item.type === 'normal') {
    if (!seen.has(item.view) && item.start > 1) {
      seen.add(item.view)
      events.push(`Dialogue: 0,${tc(item.start + 0.12)},${tc(Math.min(item.end - 0.08, item.start + 2.5))},Label,,0,0,0,,{\\an1\\pos(34,686)\\fad(160,160)}${item.view.toUpperCase()} · ${zh[item.view]}`)
    }
  } else if (item.type === 'grid' || item.type === 'pip') {
    events.push(`Dialogue: 0,${tc(item.start + 0.12)},${tc(item.end - 0.1)},Label,,0,0,0,,{\\an1\\pos(34,686)\\fad(160,160)}${item.label}`)
  }
}
events.push(`Dialogue: 0,${tc(130.0)},${tc(134.1)},EndTitle,,0,0,0,,{\\an5\\pos(640,676)\\fad(350,500)}TOHO STAGE · Miishi Kakure`)
const ass = `[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Title,Microsoft YaHei,64,&H00FFFFFF,&H000000FF,&H00101010,&H80000000,1,0,0,0,100,100,1,0,1,3,1,5,40,40,40,1
Style: Sub,Microsoft YaHei,28,&H00E8F7FF,&H000000FF,&H00101010,&H80000000,0,0,0,0,100,100,1,0,1,2,1,5,40,40,40,1
Style: Small,Microsoft YaHei,20,&H00E8E8E8,&H000000FF,&H00101010,&H80000000,0,0,0,0,100,100,1,0,1,1,1,5,40,40,40,1
Style: Label,Microsoft YaHei,22,&H00E8E8E8,&H000000FF,&H00101010,&H80000000,0,0,0,0,100,100,1,0,1,2,1,1,32,32,24,1
Style: EndTitle,Microsoft YaHei,24,&H00FFFFFF,&H000000FF,&H00101010,&H80000000,0,0,0,0,100,100,1,0,1,2,1,5,40,40,40,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join('\n')}
`
const assPath = resolve(outDir, 'miishi-titles.ass')
writeFileSync(assPath, ass)

// Filtergraph inputs: one per view; each used clip gets its own split branch.
const inputIndex = new Map(views.map((v, i) => [v, i]))
const counts = Object.fromEntries(views.map(v => [v, 0]))
for (const item of timeline) for (const v of item.type === 'normal' ? [item.view] : item.type === 'grid' ? item.views : [item.main, item.inset]) counts[v]++
const sources = new Map(); let splitId = 0
const filters = []
for (const v of views) {
  const n = counts[v]
  if (n === 0) continue
  if (n === 1) sources.set(v, [`${inputIndex.get(v)}:v`])
  else {
    const outs = Array.from({ length: n }, () => `sp${splitId++}`)
    filters.push(`[${inputIndex.get(v)}:v]split=${n}${outs.map(o => `[${o}]`).join('')}`)
    sources.set(v, outs)
  }
}
const take = (v) => { const a = sources.get(v); if (!a?.length) throw new Error(`no stream left for ${v}`); return a.shift() }
let clipId = 0, auxId = 0
const clipLabels = []
const fr = (n) => n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')
const trim = (v, start, stop) => {
  const src = take(v); const label = `c${clipId++}`
  filters.push(`[${src}]trim=start=${fr(start)}:end=${fr(stop)},setpts=PTS-STARTPTS[${label}]`)
  return label
}
for (const item of timeline) {
  if (item.type === 'normal') {
    clipLabels.push(`[${trim(item.view, item.start, item.end)}]`)
  } else if (item.type === 'grid') {
    const panels = item.views.map(v => trim(v, item.start, item.end))
    const scaled = panels.map(p => { const l = `s${auxId++}`; filters.push(`[${p}]scale=640:360,setsar=1[${l}]`); return `[${l}]` })
    const out = `g${clipId++}`
    filters.push(`${scaled.join('')}xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0[${out}]`)
    clipLabels.push(`[${out}]`)
  } else {
    const main = trim(item.main, item.start, item.end)
    const inset0 = trim(item.inset, item.start, item.end)
    const inset = `ins${auxId++}`
    filters.push(`[${inset0}]scale=426:240,setsar=1[${inset}]`)
    const overlayed = `ov${auxId++}`
    filters.push(`[${main}][${inset}]overlay=x=W-w-24:y=H-h-24:format=auto[${overlayed}]`)
    const out = `p${clipId++}`
    filters.push(`[${overlayed}]drawbox=x=${1280 - 426 - 24}:y=${720 - 240 - 24}:w=426:h=240:color=white@0.85:t=3[${out}]`)
    clipLabels.push(`[${out}]`)
  }
}
filters.push(`${clipLabels.join('')}concat=n=${clipLabels.length}:v=1:a=0[vcat]`)
filters.push(`[vcat]ass=reference/out/miishi-titles.ass,fade=t=out:st=133.95:d=0.85[vout]`)
const graph = filters.join(';')
console.log('filtergraph chars', graph.length, 'clips', clipLabels.length, 'splits', splitId)
writeFileSync(resolve(outDir, 'miishi-edit-filter.txt'), graph)

if (process.argv.includes('--dry')) process.exit(0)
for (const v of views) {
  const file = resolve(outDir, 'views', `${v}.mp4`)
  if (!existsSync(file)) throw new Error(`missing view export: ${file}`)
}
const args = ['-y', '-hide_banner', '-loglevel', 'error']
for (const v of views) args.push('-i', `reference/out/views/${v}.mp4`)
args.push('-filter_complex', graph, '-map', '[vout]', '-map', '0:a:0',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '192k', '-af', 'afade=t=out:st=133.95:d=0.85',
  '-t', String(end), '-movflags', '+faststart', 'reference/out/miishi-multicam.mp4')
const result = spawnSync('ffmpeg', args, { cwd: root, stdio: 'inherit' })
if (result.status !== 0) process.exit(result.status ?? 1)
console.log('wrote reference/out/miishi-multicam.mp4')


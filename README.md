# OuRustTaiko

太鼓谱面的**网页播放器**：像视频播放器那样，给它谱面和音频的地址就播，有回放记录就播那次游玩；自带进度条、倍速和设置，
背景、舞台、3D 咚和小伙伴都有。不接入游玩（不能敲），也不走 Unity 播放器（`OurTaikoView_Web`）那套 `ourtaiko-view` 协议——
嵌入方只要一个 `<iframe allow="autoplay; fullscreen">`。

整个仓库是 TypeScript：画面用 PixiJS，读谱和判定也是 TypeScript（照 C# 的 TJAParser 和游戏的 `PlaySession` 写，逐项对照过）。
2026-12-20 之前这里是 Rust（gpui 播放器，后来是编成 wasm 的读谱和判定），都已删掉，要看从 Git 历史里取；仓库名里的 Rust 只是名字了。

```
?chart=<.tja 的地址>           谱面
&audio=<地址>                  音频；不给就取谱面里 WAVE 写的、与谱面同目录的文件
&course=Oni                    难度；不给就取文件里最难的
&replay=<游玩记录的地址>       播放这次游玩，而不是谱面自己演奏
&t=<秒>                        从哪里开始
&autoplay &mute &lang=zh|en|ja &stage=0 &don=0 &puchi=<小伙伴 id>
```

不带 `chart` 打开时页面会让你选或拖入本地文件（`.tja`、音频、回放 `.json`），文件不离开浏览器。

## 目录

| 部分 | 在哪里 | 做什么 |
|---|---|---|
| 读谱 | `src/chart/` | C# TJAParser（`Runtime/`）的 TypeScript 版：读行、解析、谱面模型、规范文本与内容哈希、真打配点、音符下的文字、轨道位置。只有播放用得到的部分，没有编辑器那一侧 |
| 判定 | `src/play/` | 游戏 `PlaySession` 的 TypeScript 版：判定窗口、长音符、Kadon、Ad-Lib、地雷、分歧条件、真打计分、魂槽、练习起点、回放记录。回放要和游戏判得一样，所以整套都在 |
| 引擎 | `src/engine/` | 不知道页面长什么样。`core.ts` 把一张谱和它的一次游玩带到任意时间；`player.ts` 把各样拼起来；`transport.ts` 是唯一的时钟（Web Audio）；`lane.ts`、`effects.ts` 画轨道和特效；`backdrop.ts`、`otanim.ts` 画背景与舞台（游戏的 `.otanim`）；`don.ts`、`don/` 是 3D 咚和小伙伴 |
| 页面 | `src/ui/`、`src/main.ts` | 控制条、设置、快捷键、手势、三种语言；全是盖在画布上的普通 HTML |
| 对照 | `tests/`、`reference/play/`、`tools/reference-chart.sh` | 和 C# 比（见下） |

几条要点：

- **时间是唯一的输入。** 一次游玩不是时间的函数（分数、魂槽、分歧都要按顺序判出来），所以跳转是
  「重开一局，静默判到那个时间」，远不到一帧；暂停后继续、拖进度条、换倍速是同一个动作。
- **声音不由画面触发。** 自动演奏和回放都是开谱时就知道全部击打，所以咚、咔、气球、连击语音都提前
  排到音频时钟上；画面问的是「现在扬声器里放到哪了」。
- **3D 咚**用的是 OurTaikoNet 网站里现成的 three.js 渲染（`web/src/kit/don3d`，按别名 `@don3d` 从旁边的
  检出里引用，不复制），画到一块不在页面里的画布上，再作为贴图放进 Pixi 的场景，这样它能夹在舞台和轨道
  之间。动作规则照游戏的 `DonLaneDriver.cs`。模型和目录从 `net.ourtaiko.org` 的公开接口取。
- 倍速会连音高一起变（Web Audio 的缓冲播放就是这样）。
- 回放记录里的游玩选项（流速、镜像等）按记录应用；页面的倍速只是观看速度，不改判定。

## 开发

需要 Node 和 pnpm。美术、声音、字体都不进本仓库，从旁边的检出里读：游戏 `../OurTaikoPlay`（`OURTAIKO_GAME` 可改）、
网站 `../OurTaikoNet`（`OURTAIKO_DON3D` 可改 don3d 的目录）。

```bash
pnpm install
```

```bash
pnpm dev
```

开发服务器在 `http://localhost:8770`，把游戏的皮肤、舞台、字体和测试歌曲挂在 `/assets/` 下，例如：

```
http://localhost:8770/?mute&chart=/assets/sample/1%20TestPulse.tja
```

试运行请带 `?mute`（不建音频，时钟用页面自己的）；要走真实的音频时钟又不出声，把设置里的音量静音即可。
浏览器控制台里有 `window.player`。

```bash
pnpm build
```

产物在 `dist/`：页面、脚本，以及拷到 `dist/assets/` 的皮肤、舞台和字体（一百多 MB，其中大半播放器用不到）。
正式部署时更该把素材放在别处，用环境变量 `VITE_ASSETS` 指过去（以 `/` 结尾）。

## 与 C# 对照

读谱和判定都以 C# 为准。对照需要 .NET SDK 10，以及旁边的 `../TJAParser`（`TJAPARSER_CSHARP`／`TJAPARSER` 可改）和 `../OurTaikoPlay`
（`OURTAIKOPLAY` 可改）检出；只读它们的源码，构建产物都落在本仓库的 `reference/`（不进仓库）。

```bash
pnpm reference
```

```bash
pnpm test
```

- **读谱**（`tests/chart.test.ts`）：`pnpm reference` 让 C# TJAParser 自带的参考程序写出它的合成谱库（640 个文件）和每个谱块读出来的东西
  （内容哈希——盖住整份规范文本——、配点、每个音符的文字、每个长音符的精确计分时长），再加上 `tests/chart-cases/` 里 JavaScript 和 .NET
  容易分岔的角落、游戏的测试歌曲；TypeScript 读同样的文件，必须写出同样的行。没跑过 `pnpm reference` 时这一项跳过。
- **判定**（`tests/play.test.ts`）：生成 400 张谱面（各种音符、分歧、`#SECTION`、`#LEVELHOLD`、GOGO、`#JPOSSCROLL`、`#LANE_ALPHA`）加几十张手写的，
  用自动演奏、生成的击打、练习起点、几种倍速和回放记录，同时喂给 `src/play` 和游戏的 C# `PlaySession`（`reference/play/` 是个小 C# 程序，
  直接编译游戏 `Runtime/Core` 和 TJAParser 的源码，一次跑完全部），每一步比较全部状态和判出来的东西；另外逐项比较读出来的谱面、
  回放记录的读取和魂槽。不一致时把那张谱留在 `reference/out/play/`。

**游戏的 `Runtime/Core` 或 TJAParser 改了判定或读谱结果时，这里要跟着改，并重跑这两项。**

## 还没有的

- 嵌入方控制播放器的接口（比如评论里点时间跳转）：现在只有地址参数。
- 歌词、背景视频（`BGMOVIE`）、双人谱面的 2P 一侧。

## 许可

GPL-3.0-or-later（与 TJAParser 和游戏相同）。

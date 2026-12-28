# OTView

太鼓谱面的**网页播放器**：像视频播放器那样，给它谱面和音频的地址就播，有回放记录就播那次游玩；自带进度条、倍速和设置，
背景、舞台、3D 咚和小伙伴都有，回放还能看虚拟手元（一个 3D 的人在机台前按记录打鼓），也能把整局导出成视频文件。不接入游玩（不能敲）。放进谱面编辑器的页面时还可以改着谱面播、放歌词和背景视频、
显示编辑器自己判的一局（见「给编辑器用」）。不走 Unity 播放器（`OurTaikoView_Web`）那套 `ourtaiko-view` 协议。

两种用法：

- **作为包**（`otview`）放进网站自己的页面里：网站给它一个元素、素材的地址，和网站自己的咚（见「作为包使用」）。
- **本仓库自带的页面**：给地址参数就播，是包的一个使用者，本地试用和开发用它。

整个仓库是 TypeScript：画面用 PixiJS，读谱和判定也是 TypeScript（照 C# 的 TJAParser 和游戏的 `PlaySession` 写，逐项对照过）。
2026-12-20 之前这里是 Rust（gpui 播放器，后来是编成 wasm 的读谱和判定），都已删掉，要看从 Git 历史里取。仓库原名 OurTaikoView_Rust，2026-12-12 改名 OuRustTaiko，2026-12-20 没有 Rust 之后改名 OTView。

```
?chart=<.tja 的地址>           谱面
&audio=<地址>                  音频；不给就取谱面里 WAVE 写的、与谱面同目录的文件
&course=Oni                    难度；不给就取文件里最难的
&replay=<游玩记录的地址>       播放这次游玩，而不是谱面自己演奏
&course2=Hard &replay2=<地址>  2P 在下面第二条轨道上一起打：给一个就行（没给难度就和 1P 同一个，没给记录就由谱面自己演奏）
&side=p1|p2|single &side2=     双人谱面里，两个座位各用哪一侧
&remote                        记录是远程双人打的：彩球都画成普通气球；放一个人或两个人的都要写
&t=<秒>                        从哪里开始
&autoplay &mute &lang=zh|en|ja &stage=0 &don=0 &puchi=<小伙伴 id>
&distributionRoot=<分发根，例如 https://distrib.ourtaiko.org/；不给就读游戏检出里的>
```

不带 `chart` 打开时页面会让你选或拖入本地文件（`.tja`、音频、回放 `.json`；两份回放按文件名先后是 1P 和 2P），文件不离开浏览器。

## 目录

| 部分 | 在哪里 | 做什么 |
|---|---|---|
| 读谱 | `external/TJAParser-TypeScript`（子模块） | [TJAParser-TypeScript](https://github.com/OurTaiko/TJAParser-TypeScript)：C# TJAParser 的 TypeScript 版，代码里叫 `tjaparser`。直接编译它的源码，发布的包里已经带上，使用方不用另装 |
| 判定 | `src/play/` | 游戏 `PlaySession` 的 TypeScript 版：判定窗口、长音符、Kadon、Ad-Lib、地雷、分歧条件、真打计分、魂槽、练习起点、回放记录。回放要和游戏判得一样，所以整套都在 |
| 引擎 | `src/engine/` | 不知道页面长什么样。`core.ts` 把一张谱和它的一次游玩带到任意时间；`player.ts` 把各样拼起来；`transport.ts` 是唯一的时钟（Web Audio）；`seat-view.ts` 是一个座位的画面：`lane.ts`、`effects.ts` 画它的轨道和特效，2P 与 1P 不同的位置和图全在 `layout.ts` 一张表里；`kusudama.ts`、`titles.ts` 是两人共用的彩球和歌名；`backdrop.ts`、`otanim.ts` 画背景与舞台（游戏的 `.otanim`）；`lyrics/` 读歌词文件并画歌词，`movie.ts` 和 `picture.ts` 是谱面自己的背景视频和图片；`don.ts`、`don/` 决定咚做什么动作、站在哪，并把它的画布放进场景；咚本身不在这里，是页面传进来的（见下） |
| 虚拟手元 | `src/hands/`、`src/engine/hands.ts` | 回放里每次击打由一个 3D 的人打出来（three.js）。`motion.ts` 由记录算出每只手的动作（单独的击打用手臂，连续交互时逐渐改用手腕；同一只手极快的两下认作滚奏、kd 或 dk，画成一次挥棒打两下，界线在 `ROLLS`），`drum.ts` 是鼓面和棒的位置，`person.ts` 是人（手臂、身体），`cloth.ts` 是人身上会摆动的长袖和飘带（模型自己指明，见 [hands/README.md](hands/README.md)），`face.ts` 是眼睛的朝向和眨眼，`hair.ts` 是头发的轻摆，`grip.ts` 是握棒，`cabinet.ts` 是机台，`art.ts` 是印在上面的图案，`shapes.ts` 是它用到的外形（看板沿着图案的边缘裁出来），`room.ts` 是机台站的场景，`camera.ts` 是镜头（各视角的位置、自由视角、看不看得见机台屏幕）；`engine/hands.ts` 把它的画布放进画面。包的另一个入口 `otview/hands` |
| 控制条 | `src/ui/` | 控制条、设置、快捷键、手势、三种语言；全是盖在画布上的普通 HTML |
| 包的入口 | `src/index.ts` | 包对外给的东西：`Player`、`Controls`、`wordsFor`、`Don` 等 |
| 本仓库的页面 | `src/main.ts`、`src/page/`、`index.html` | 读地址参数、取谱面和音频、做一只咚传给播放器。不进包 |
| 对照 | `tests/`、`reference/play/` | 判定和 C# 比（见下） |

几条要点：

- **时间是唯一的输入。** 一次游玩不是时间的函数（分数、魂槽、分歧都要按顺序判出来），所以跳转是
  「重开一局，静默判到那个时间」，远不到一帧；暂停后继续、拖进度条、换倍速是同一个动作。
- **声音不由画面触发。** 自动演奏和回放都是开谱时就知道全部击打，所以咚、咔、气球、连击语音都提前
  排到音频时钟上；画面问的是「现在扬声器里放到哪了」。每种声音只有一个声道，和游戏一样（`AudioBus.OneShot`
  是把同一个声音倒回开头重放，不另开一个）：下一下咚会当场切掉上一下咚，密集连打时不会层层叠加、超出满幅。两个人一起打时咚、咔、气球和彩球的声音也共用一个声道，后响的切掉先响的，同时打只响一下；
  连击语音两边是不同的录音，结束音效两边各放各的，不互相切。
  切的时候两边都不淡入淡出，也和游戏一样：游戏用的 BASSmix 只在声音开头够响时才淡入，皮肤里的声音开头
  都很轻，一个也不淡入。
- **播放器没有自己的咚，咚是页面传进来的。** 全站只有一份咚的代码，在 OurTaikoNet 网站的
  `web/src/kit/don3d`；网站的页面用它做一只咚（`externalClock: true`），交给播放器（`Player.create` 的
  `don`，或之后 `setDon`）。播放器要的只是 `src/engine/don/types.ts` 里 `Don` 那几样：一块画布、按名字做动作、
  在给定的时间画一次。穿什么由做它的页面定；播放器不销毁它。
- **两个座位是一局。** `Chart.second` 给了 2P，就照游戏的双人场景画两条轨道（`Play.Double`）：各有分数、连击、魂槽、段位徽章、结束动画、咚和名牌；
  歌名、歌词、彩球只有一份，两人合打。两边由 `core.ts` 按同一个时间一起推进、一起判，跳转、倍速、声音、导出都是同一套，结束时间取较晚的一边。
  背景只有 1P 上方和 2P 下方两条头图和连打特效，没有舞者、场景和观众；谱面自己的视频、图片仍在最下面。每条轨道都按 1P 的坐标画，再整层移到自己的位置。
  2P 专用的图和语音只在有 2P 时才下。
- **远程双人的记录要说明。** 远程双人（两人各在一台机器上打）里谱面的彩球（`9`）显示和打法都是普通气球，各打各的，也不牵手。放这样的
  记录时，不论只放一个人还是两个人一起放，都给 `Chart.remote: true`。内部它仍是彩球：音符的 `kind`、分歧里只算大音符的条件和谱面哈希都
  不变，每个座位的判定、分数和路线与它单独放时完全一样。不同的只是这一局里没有球（`PlaySession.kusudamaOf` 是 undefined，按自己的次数
  打满就破），core 看到没有球就把它报成气球（`ChartInfo.notes`），所以画面、读音、破裂声和咚的动作都跟气球走。
- **咚没有自己的时钟。** 播放器每帧给它谱面时间和拍子、让它画一次，所以暂停就停，跳转就到位，两倍速时
  跟着拍子快一倍。什么时候做什么动作照游戏的 `DonLaneDriver.cs`（在本仓库的 `don/driver.ts`）；动作怎么
  推进照游戏的 `Chara3D.Update`／`SetBeat`（在网站那份代码里）。它画到一块不在页面里的画布上，再作为贴图放进
  Pixi 的场景，这样能夹在舞台和轨道之间。咚没有的动作（比如网站现在的动作文件里没有彩球的）播放器不会去要。
- **名牌也是页面传进来的，和咚一样是一块画布。** 画名牌（称号的底条、特效、角标，段位，名字）的代码和素材都在
  网站那边；页面把名牌画进一块不在页面里的画布，交给播放器（`Player.create` 的 `nameplate`，或之后
  `setNameplate`）。播放器要的是 `src/engine/plate.ts` 里 `Nameplate` 那几样：画布、它画的是游戏 408×96 名牌画布的
  哪一块（`bounds`，可以伸出名牌，比如图标和闪光）、按播放器给的大小改画布、在给定的时间画一次。播放器把它当贴图
  放在游戏放名牌的地方：轨道左下、鼓的左边（`nameplateFrame`，照游戏的 `NoteLane.prefab`），在轨道上面、拿气球的咚
  下面（游戏的排序）。名牌上会动的东西（称号的特效）跟谱面时间走。不给就没有名牌。
- **导出视频是逐帧画出来的，不是录屏。** `player.exportVideo()`（控制条的设置里「导出视频」）把整局从头到尾按视频的
  时间一帧帧画（默认 1920×1080、60 帧，导出对话框里可选 720p／1080p／1440p／4K 和 30／60／120 帧，倍速按当前的；虚拟手元的 3D 按它在视频里占的大小画），咚和名牌也按那一帧的时间画；声音用 `OfflineAudioContext`
  按当前的音量和谱面偏移离线混出来。由浏览器的 WebCodecs 编码、mediabunny 封装（只在导出时才下载）：优先 MP4
  （H.264＋AAC），不行就 WebM（VP9／VP8＋Opus）。所以不掉帧、音画不会错开，花的时间看机器（本机 Chromium 里
  2 分 24 秒的谱面约 35 秒）。导出时画布临时变成视频的大小，页面上能看到正在画的帧，播放器不能操作；完了回到原处。
  没有 WebCodecs 的浏览器没有这个入口。
- **分数段位和结束动画照游戏的动画数据放。** 分数每到一档（白粋到極，按谱面的极线算，照 `ScoreRankUtil`），
  咚上方的徽章升起、停一会、淡出（`PlayScoreRank` 动画，跟播放器自己的时钟走）。最后一个音符两秒后游玩结束，
  按整局的结果放对应的结束动画（失败、合格、全连、全良，照 `EndingView` 和 `ResultCrown`），同时放结束音效和
  全连语音、歌曲在动画期间线性淡出；动画放完才算播完，所以进度条比以前长 3～5.4 秒，导出的视频也包括它。
  这些动画是游戏 `Generated/Clips/*.anim` 里逐帧的阶梯曲线，`pnpm sync:skin` 把它们烘成 `skin/Clips/*.json`
  （`src/engine/clip.ts` 读），按当前时间取帧，所以和屏幕刷新率、导出帧率无关。结束动画的图在打开谱面时
  就在后台下载，只下这一局用到的那套（失败、合格各约 0.3 MB，全连约 1.2 MB，全良约 1.5 MB）。
- **虚拟手元只演回放，击打全部来自记录。** 记录里每次输入有时间和键位（左咔、左咚、右咚、右咔），所以哪只手、什么时候、
  打鼓面还是鼓边都是真的；两次击打之间手怎么抬、抬多高是按间隔编的，记录里没有。动作是时间的纯函数（先由整份记录排好每只手的
  击打，再按当前时间取姿势），所以会提前抬棒，跳转、暂停、倍速和导出都一致；只有模型自带的会摆动的布料要从前面一步步算过来（固定步长，跳转时先算前 1.5 秒）。同一侧 12 毫秒内的两次输入算一下。谱面自己演奏时
  没有左右手的数据，所以没有手元。
  握棒按模型的皮肤算：棒斜穿掌心，拇指和食指捏住作支点，其余三指包住，抬起时松开一点；载入时算一次。三档：画面右下角的小窗、全画面（谱面放在机台的屏幕上）、关；八个视角：第一人称、肩后、侧面、机台全景、身后、人物正面、人物侧面、手部正面。
  模型有眼睛、眨眼和头发的数据时，眼睛会看着机台屏幕上自己的那条轨道（1P 上、2P 下），隔几秒眨一次眼，头发轻摆。机台站的场景可以由页面给（`room`），默认是一块空地。都见 [hands/README.md](hands/README.md)。
  两个人的回放有两个人，各打各的鼓，镜头跟着其中一人（`setHandsSeat`）；小窗缩小放在 2P 魂槽下面靠右，不盖住第二条轨道。
  全画面时一帧画两次谱面场景：先画一次给机台屏幕当贴图，再画最终画面。1P 站在左边的鼓前，2P 在右边。
  设置里可以开“自由视角”（要鼠标，触屏的手势不变）：WASD 移动，E／Q 升降，Shift 快、C 慢，左键拖动旋转，右键拖动调 FOV，R 恢复方向和 FOV（位置不变），连按两次连位置一起恢复。
  打开后关掉设置面板时，画面上方显示一次这些按键；操作指南里也有。
  单击播放、滚轮跳转等照旧，只有拖动和长按让给镜头。关掉它、换视角或换显示方式，镜头就回到该视角原来的位置。加减速不用 Ctrl：Ctrl+W 会关掉网页。
- **画布的像素有上限，窗口再大也不更慢。** 小窗口按屏幕的像素画（每个 CSS 像素最多 2 个），到 2560×1440 为止；手元占满画面时到 1920×1080 为止，
  和 3D 的画布一样大（`src/engine/resolution.ts`）。再大就由页面的样式拉伸。导出的视频不受这个上限影响。
- **控制条按播放器自己的大小排，不按窗口。** 窄于 480 像素时音量收进设置、重播按钮不出现；宽不到 480 或高不到 360 时，
  倍速、设置、指南、导出不再挤在画面里，从页面底部弹出（`<dialog>`），这时也不自动弹操作指南。
  手指和鼠标的手势不同：点一下显示或收起按钮（还没开始播时是播放），双击两侧退、进 5 秒，双击中间播放、暂停，左右滑动调进度，长按 2 倍速；
  上下滑动留给页面滚动。播放和导出时不让屏幕熄灭。
- **全屏**：浏览器给就用真的全屏，手机上再请它转成横屏；不给（iPhone 的 Safari）就铺满窗口，竖着拿的手机上画面转 90 度。
- **Ogg 解不了的浏览器有备用解码器。** Safari 的 `decodeAudioData` 不一定读得了 Ogg Vorbis，皮肤的声音和多数歌都是这个格式；失败时才去取
  WebAssembly 的 libvorbis（`src/engine/decode.ts`，约 70 KB），解出来和别的浏览器自带的逐采样一致，歌曲在 Worker 里解。
- **换谱面不等于重新打开。** `player.replace()` 用改过的文字（或同一首的另一难度）接替正在放的谱面：时间、播放与否、歌曲、舞台、
  咚、倍速、固定的分歧都不动，新的一局静默判到现在这个时间再画下一帧，音频时钟不停，所以边放边改不跳也不闪。
  读不了的谱面抛出读谱器的话，画面留着原来的。连着 `open()`、`replace()` 几次时只显示最后一次读得了的，被取代的以 `AbortError` 拒绝。
  1200 个音符的谱面在本机 Chromium 里约 15 毫秒。
- **这里只播放，不接入游玩。** 播放器不收按键，也没有开始、重来之类的流程。页面要自己判一局（OurTaikoEdit 的试玩）时，用
  `otview/play` 的 `PlaySession` 判，再交给 `player.showPlay()` 显示：时钟、画面、声音和结束动画与自动演奏、回放相同，
  判定从哪来播放器不知道。`player.timeAt(event.timeStamp)` 是「那一刻耳朵里听到哪了」，和这一帧什么时候画无关。
- **所有时间都是同一个时间。** `player.time`、`seek`、`showPlay` 用的秒和读出来的音符的 `time` 一样，从歌曲开头算，没有另外的偏移。
  时钟每帧只走一次（`Transport.tick`，同游戏的 `SongClock.Update`），这一帧的判定和画面都用它，播放中不会倒退；`player.time` 就是这一帧的时间，
  帧与帧之间某一刻的时间用 `player.timeAt`。
  `setLead` 是谱面比歌晚多少，不改这个时间的含义。声音传到耳朵的延迟按浏览器报告的自动扣掉，画面和判定都等它。
- **歌词和谱面自己的背景是画面的一部分**，所以导出的视频里也有。歌词读 LRC（含逐字）、SRT、VTT 和 ASS／SSA（位置、对齐、颜色、
  逐字、淡入淡出，不管字体、粗体、旋转、裁切、变形动画和矢量图），几个文件可以一起显示。谱面自己的背景在舞台下面的一层，
  和游戏一样只取一个：有视频（`BGMOVIE`）就是视频，代替整个舞台；没有或放不了就是图片（`BGIMAGE`，PNG、JPEG、WebP），等比铺满画面，
  只代替舞台的头部和场景，舞者、底栏、观众画在它上面；都没有就是舞台。视频由浏览器自己解码（一个静音的 `<video>`），
  播放时微调它的速度跟着音频时钟，偏得多才跳转；导出时逐帧取准确的那一帧。有背景视频时轨道的底色透出 60%。用不了的文件
  由 `setBackdrop` 返回。
- **下载都由播放器做，一起下，一条进度。** 皮肤、音效、舞台、虚拟手元，和谱面自己的歌曲、视频、图片、歌词（`open` 的 `files`：
  页面只给地址）都走 `src/engine/downloads.ts`：同时开始；一个文件可以给几个地址，前一个失败、30 秒没有动静或内容不对
  （大小、SHA-256）就换下一个；换谱面或销毁播放器时，没下完的停掉。进度（`player.progress`，字节数）由控制条画成顶上一条线，
  没开始播时还写出多少 MB。谱面画得出来就先显示，歌和视频到了再接上；视频优先级低，不和别的抢。谱面自己带视频就不下舞台，视频用不了再下。
  首屏只等轨道必需的图（约 2.8 MB），GOGO 的烟花（3.7 MB）和彩球只给用得到的谱面下，也不挡首屏。拿不到的文件列在 `state.missing`。
  本地文件（编辑器）不经过下载，照旧用 `setMusic`、`setBackdrop`、`setLyrics` 直接交。
- **字体可以由看的人选。** 播放设置里的「字体」管曲名、副标题、歌词和回放的毫秒数（分数、连击、判定是皮肤的图，名牌是页面画的，都不受影响）：
  默认是页面给的字体；也可以用系统里装的（浏览器能列出时才有这一项，目前是桌面版 Chromium，点了会先问许可），或选一个字体文件
  （`.ttf`、`.otf`、`.woff`、`.woff2`，不含 `.ttc`）。文件只在本机读，最后选的那个存在浏览器的 IndexedDB 里，选择本身和其他设置一起存在 `localStorage`。
  字体里没有的字用普通的无衬线字体补。
- 倍速会连音高一起变（Web Audio 的缓冲播放就是这样）。
- 回放记录里的游玩选项（流速、镜像等）按记录应用；页面的倍速只是观看速度，不改判定。

## 开发

需要 Node 和 pnpm。

播放器画的那部分皮肤在本仓库的 `skin/`（约 14 MB，354 个文件：轨道、音符、判定、连击、魂量表、彩球的图和打击音、50 到 5000 的连击语音，
分数段位的图标，四种结束动画的图、音效和语音，以及烘好的动画数据），随包一起发。它是从游戏的默认皮肤拷来的，不手改：用到哪些文件列在
`src/engine/skin-files.ts`（动画用到的图由烘好的动画数据决定），改了这份清单、皮肤或游戏的动画后跑 `pnpm sync:skin` 重新拷（多出来的会删掉）。
游戏存的结束动画和段位图标是不压缩的 PNG（原来 60 MB 上下），拷的时候用 zlib 重新压缩，像素不变，只剩 2 MB 左右。
`skin/SOURCE` 记着拷自皮肤仓库的哪个提交，以及动画拷自游戏仓库的哪个提交（皮肤是游戏的子模块，两边的提交不一样）。

其余的不进本仓库：舞台、自带页面用的字体和测试歌曲从旁边游戏的检出 `../OurTaikoPlay` 里读（`OURTAIKO_GAME` 可改）。播放器本身不带
字体，页面给什么用什么（`fonts`）；舞台可以读分发根上已发布的（`distributionRoot`）。

每次 `player.open()` 按游戏单人模式分别随机抽取七个舞台部件，舞者按组抽取；有 2P 时按双人模式，只抽头图和连打特效（2P 的头图是同名加 `_2p` 的文件，没有或读不了就用 1P 的）。暂停、跳转和重播沿用当前组合。
发布布局从 `stage/bundle/2/catalog.json` 读随机池，以 `stage/otanim/index.json` 核对可用文件。
散装布局读 `stage/catalog.json`，游戏自带的目录只有一套普通舞台。缺少目录时沿用 `common_0`。
谱面指定了背景（`Chart.scene`，谱面里的 `SCENEPRESET`）而目录里有这个名字时用它的那一套，没有就照旧随机。
打开谱面时舞台是隐藏的，就等到要显示时才下载。
本仓库的页面（`pnpm dev`、`pnpm build`、`pnpm check`）还要旁边 OurTaikoNet 的检出：页面的咚读的是
`../OurTaikoNet/web/src/kit/don3d`（`OURTAIKO_DON3D` 可改），并且要是带 `externalClock` 的版本。包（`pnpm build:lib`）
不需要它。

```bash
git submodule update --init
```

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

游戏用的机台模型、打鼓的常数和对照数据由 `pnpm export:cabinet` 从 `src/hands/` 导出，见 [hands/README.md](hands/README.md#导出给游戏)。

```bash
pnpm build
```

产物在 `dist/`：页面、脚本，以及拷到 `dist/assets/` 的皮肤、舞台和字体（约 47 MB，大半是舞台）。
正式部署时更该把素材放在别处，用环境变量 `VITE_ASSETS` 指过去（以 `/` 结尾）。

## 作为包使用

```bash
pnpm build:lib
```

产物在 `lib/`（不进 Git）：`index.js`、`style.css` 和类型。里面没有页面、没有咚；three.js 只有 `lib/hands.js` 引用，也不打进去；`pixi.js`、
`mediabunny`（导出视频用，只在导出时动态加载）和 `@wasm-audio-decoders/ogg-vorbis`（浏览器解不了 Ogg 时才动态加载）留给使用方打包。
页面设了 CSP 的话，备用解码器要 `wasm-unsafe-eval` 和 `blob:`／`data:` 的 Worker。
包里除了 `lib/` 还有 `skin/` 和虚拟手元的 `hands/`：使用方把这两个文件夹原样放到自己能访问的地址下（`<assets>skin/`、`<assets>hands/`，不用手元的可以不放后一个），把 `assets` 告诉播放器。
舞台和字体不在包里。网站那边大致这样用：

```ts
import { Controls, Player, donFrame, wordsFor } from 'otview'
import 'otview/style.css'
import { createDonRenderer } from '@sitekit/don3d/renderer' // 网站自己的咚

const don = createDonRenderer(document.createElement('canvas'), {
  catalog,
  root,
  frame: donFrame,
  externalClock: true, // 不自己跑，播放器让它画才画
  preserveDrawingBuffer: true, // 播放器要把它的画布当贴图读
})
void don.setLook(look) // 穿什么是网站的事，比如回放里那位玩家的装扮

// host：一个有大小的元素。keys: 'player'：快捷键只在播放器有焦点或全屏时生效，不抢页面的按键
const controls = new Controls(host, wordsFor('ja'), { keys: 'player' })
// assets：包里的 skin/ 放在哪（它下面要有 skin/），以 / 结尾。distributionRoot：分发根，
// 可以给几个（镜像在前、源在后）；不给就从 assets 下的 stage/ 读散装文件。
// fonts：曲名和数字用页面的哪个字体（CSS 的 font-family 值，页面自己声明或系统里有的）；不给就是普通的无衬线字体
const player = await Player.create(host, { assets, distributionRoot, fonts: { title: '"My Title Font"' }, don })
controls.attach(player)
// side：双人谱面放哪一侧，不给就是 1P 那侧。files：谱面自己的文件在哪，播放器去下（没有就给 {}）；
// movie 从谱面的 MOVIEOFFSET 开始放，有它就不用 picture；size、sha256 可以不给，给了才核对，进度也才一开始就准
const files = {
  music: { urls: [mirror + path, origin + path], size, sha256 },
  movie, picture, lyrics: [{ name: 'song.lrc', urls: [lyricsUrl] }],
}
await player.open({ text, course: 'Oni', side: 'p2', replay, scene: 'miku', files })
player.seek(42) // 评论里点时间跳转之类，直接调
// 换字体，立刻生效；null 换回 create 时给的。用了 Controls 的页面不用调：看的人在设置里选，选了就由控制条换
player.setFonts({ title: '"Another Font"', numbers: '"Another Font"', lyrics: '"Another Font"' })
// 名牌：页面画好的一块画布（见 Nameplate）；播放器把它放到轨道上游戏放名牌的位置
player.setNameplate(plate)
// 导出视频（控制条里也有）：逐帧画出来，返回文件
const video = await player.exportVideo({ width: 1920, height: 1080, fps: 60, onProgress: (done) => {}, signal }) // { blob, type, extension, duration }
```

`exportVideo` 还可以给 `sounds`（视频里要不要鼓声等音效）。

### 两个人一起打

`open`、`replace` 的谱面里加上 `second`，就在下面多画一条 2P 的轨道；不给就和单人完全一样，2P 的皮肤、语音、人物也不会下载：

```ts
await player.open({
  text, course: 'Oni', side: 'p1', replay: first, files,
  second: { course: 'Hard', side: 'p2', replay: other }, // 难度、哪一侧、记录各是各的；replay 不给就由谱面自己演奏
})
player.setDon(don2, 2) // 末尾的座位不写就是 1P；2P 的可以在 open 之前就给
player.setNameplate(plate2, 2)
player.setPerson({ urls }, 2) // 2P 的人物模型
player.setHandsSeat(2) // 手元看谁；设置里也有这一项。单人时没有作用
player.state.second // null，或 2P 的 { info, result }；state.info、state.result 总是 1P 的
nameplateFrames[2] // 2P 名牌在画面里的位置（nameplateFrame 是 1P 的）
```

2P 的咚由页面做成 2P 的颜色（网站那份目录里的 `defaultColors.p2`）。2P 的咚、名牌和人物在换回单人后留着，只是不画，再有 2P 时接着用。
放远程双人的记录时加上 `remote: true`（和 `text`、`second` 同一层；只放其中一个人、没有 `second` 时也一样要加），不加就是单人或同一台机器前的双人：

```ts
await player.open({ text, course: 'Oni', replay: first, remote: true, second: { course: 'Hard', replay: other } })
```

`showPlay`（页面自己判的一局）只有一个座位，两个座位时返回 `false`。

### 给编辑器用

都是可选的，不调就和原来一样；控制条不会用到它们。OurTaikoEdit 的轨道预览、试玩和导出是这样用的：

```ts
player.setFraming('lane') // 只显示轨道那一条；'whole' 是整个画面。导出的视频总是整个画面
player.setBackground(0x151110) // 没有舞台的地方的颜色，null 是游戏的红色

// 改了文字就换；抛错时画面不变。页面已经读过这个谱块的话把它放在 read 里，就不再读一遍文字
await player.replace({ text, course: 'Oni', scene: 'miku', read })

await player.setMusic(song) // 歌曲文件的字节，或页面已经解好的 AudioBuffer
await player.setHitSounds({ don, ka }) // 换掉皮肤的咚和咔（文件的字节），null 换回来；读不了时返回 false

const refused = player.setLyrics([{ name: 'song.lrc', text }]) // 返回用不了的文件名；null 是不要歌词
// 谱面自己的背景：视频从谱面的 1.5 秒开始，没有视频时用图片；null 是只有舞台。返回用不了的（'movie'、'picture'）
const unusable = await player.setBackdrop({ movie: { file, offset: 1.5, laneOpacity: 0.4 }, picture })

player.showPlay(play, 42) // 显示页面自己判的一局（OutsidePlay），停在 42 秒；null 是换回谱面自己演奏
player.showPress({ ka: false, right: false }, judged) // 那一局里打了一下、判出了什么
player.amendPlay(() => {}) // 改这一局接下来怎么走（比如交给谱面自己打），后面的声音跟着重排
```

显示页面自己的一局时，暂停和继续还是 `pause()`、`start()`；`player.play` 是当前的分数、连击和判定，
最后一个音符结束后 `player.state.result` 是整局的结果。能读的歌词格式在 `lyricExtensions`。
页面自己要解 Ogg（比如画波形）时可以用播放器的备用解码器：`isOgg(bytes)`、`decodeOgg(bytes)`。
页面设了 CSP 的话，背景视频要 `media-src blob:`。

回放的虚拟手元是另一个入口 `otview/hands`，要 three.js（可选的 peer 依赖，0.186 起），第一次要显示时才去取：

```ts
const player = await Player.create(host, {
  assets, // 包里的 hands/ 也要放在它下面：<assets>hands/（约 1.1 MB）
  hands: async (download, person) => (await import('otview/hands')).createHands({ assets, download, person }),
})
player.setHands('corner', 'player') // 'off' | 'corner' | 'full'；视角见 handsViews
```

打鼓的人可以换：`player.setPerson({ urls, size, sha256 })` 给另一个人物模型的地址，`null` 换回包里自带的人；模型的要求见 [hands/README.md](hands/README.md)。
和咚、名牌一样由页面单独设，换谱、换回放都不变；换了人，手元会重新做一次。`createHands` 收到的 `person` 是一个人，两个人一起打时是 `[1P, 2P]`。

给了 `hands`，打开回放时控制条上就有它的按钮，设置里有显示方式和视角（默认小窗、第一人称），`Controls` 会自己调 `setHands`。
不给就没有，其余不变。做出来的手元归播放器，`player.destroy()` 会一起销毁。
自由视角在播放器这边是 `setFreeCamera(on)`、`moveCamera({ forward, right, up, yaw, pitch, zoom })`、`aimCamera()`、`resetCamera()`，也由 `Controls` 调；自己做 `Hands` 的话 `moveCamera`、`aimCamera` 可以不给，镜头就只有这些视角的固定位置。

离开页面时 `controls.destroy()`、`player.destroy()`，再 `don.dispose()`（咚和名牌是网站的，播放器不销毁它们）。

OurTaikoNet 的谱面预览和成绩回放就是这样用的（它的 `web/src/kit/chart-player.tsx`）。

`lib/` 不进 Git，也没有发布到包仓库：每个版本的包（`pnpm pack` 打出的 `otview-<版本>.tgz`）挂在 GitHub 上
[OurTaiko/OTView 的 release](https://github.com/OurTaiko/OTView/releases) 里，使用方按那个文件的地址引用，例如：

```
"otview": "https://github.com/OurTaiko/OTView/releases/download/v0.18.0/otview-0.18.0.tgz"
```

发新版本：改 `package.json` 的版本号，提交并推送，`pnpm build:lib`，`pnpm pack`，打 tag `v<版本>`，把打出的文件放到这个 tag 的
release 上。同一个版本号不要重发：使用方的锁文件记着文件的校验和。

## 与 C# 对照

读谱和判定都以 C# 为准。读谱的对照在 TJAParser-TypeScript 自己的仓库里（`compare.sh`），这里只对照判定。需要 .NET SDK 10，以及旁边的 `../TJAParser`（`TJAPARSER` 可改）和 `../OurTaikoPlay`
（`OURTAIKOPLAY` 可改）检出；只读它们的源码，构建产物都落在本仓库的 `reference/`（不进仓库）。

```bash
pnpm test
```

- **判定**（`tests/play.test.ts`）：生成 400 张谱面（各种音符、分歧、`#SECTION`、`#LEVELHOLD`、GOGO、`#JPOSSCROLL`、`#LANE_ALPHA`）加几十张手写的，
  用自动演奏、生成的击打、练习起点、几种倍速和回放记录，同时喂给 `src/play` 和游戏的 C# `PlaySession`（`reference/play/` 是个小 C# 程序，
  直接编译游戏 `Runtime/Core` 和 TJAParser 的源码，一次跑完全部），每一步比较全部状态和判出来的东西；另外逐项比较读出来的谱面、
  回放记录的读取和魂槽。不一致时把那张谱留在 `reference/out/play/`。
  两个座位也一样比：150 张双人谱面（两边难度、分歧和彩球各不相同），照游戏那样一帧一帧先 1P 后 2P 地走，或两边一起走（记录和自动演奏的各种组合），
  比较共享的彩球、降为气球的彩球和牵手音符。同一批谱面和击打再按远程双人（什么都不共用）比一遍：游戏那边是两局各自单独的判定，彩球各有自己的球。
- **双座位的核心**（`tests/double.test.ts`）：`tests/double/` 是从游戏的双人场景（`Play.Double`）里导出的三局，两边的记录顺着放和直接跳过去，都要和游戏当时的分数、连击、魂槽、
  分支和彩球相同；另测怎样推进结果都一样、只差一击、同时打、一边先结束，以及远程双人的每个座位都等于它单独放、彩球照常的那次回放。

**游戏的 `Runtime/Core` 改了判定时，这里要跟着改并重跑这一项；TJAParser 改了读谱结果时，先改 TJAParser-TypeScript，再把这里的子模块移过去，同样重跑。**

## 还没有的

- 咚的动作只有网站动作文件里的 52 个；游戏后来加的（彩球等）和动作自带的表情，要等网站那边换上新的动作文件并读表情轨。
- 谱面里写的 `BGMOVIE`、`BGIMAGE`、`LYRICS` 播放器不会自己去取文件，由页面取来交给它；网站还没有接。

## 许可

GPL-3.0-or-later（与 TJAParser 和游戏相同）。本仓库里没有 OurTaikoNet 的代码；本仓库的页面在构建时读它的咚
（AGPL-3.0-or-later），所以构建出来的页面（`dist/`）里有那部分，包（`lib/`）里没有。

`hands/player.glb` 由 MakeHuman 的 CC0 素材生成，出处见 [hands/README.md](hands/README.md)。机台是照照片和真机说明书的尺寸自己建的（形状在 `cabinet.ts`，图案在 `art.ts` 里现画；细节参考过一个现成模型，仓库里没有它的网格和贴图），也没有官方的角色、商标或图案。

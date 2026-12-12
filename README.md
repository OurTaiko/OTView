# OuRustTaiko

OurTaikoView（内嵌谱面播放器，现行版本是 Unity WebGL 的 `OurTaikoView_Web`）的 Rust 版本，界面用 [gpui](https://github.com/zed-industries/gpui)。读一张 TJA 和它的音频，按游戏 OurTaikoPlay 的画面和判定演奏（自动、键盘、触屏或回放），并统计帧时间。原名 OurTaikoView_Rust。交接说明、功能清单和测量记录在 `OurTaikoLogs/OuRustTaiko/AGENTS.md`。

## 目录

```
crates/play/         判定：游戏 PlaySession 的 Rust 重写（判定窗口、咚咔分轨、长音符、Kadon、Ad-Lib、地雷、
                     分歧条件、真打计分、魂槽、练习起点、回放记录）。播放器用的就是它
（依赖）              读谱用 TJAParser-Rust（https://github.com/OurTaiko/TJAParser-Rust，按 tag 引用，
                     构建时要能访问 GitHub）：解析、谱面模型、轨道位置、规范文本与哈希、配点
crates/tjaparser/    只给测试用：C# 的 TJAParser（../TJAParser）和游戏的 PlaySession（../OurTaikoPlay 的
                     Runtime/Core）经 NativeAOT 原生库包装成 Rust 接口，crates/play 的测试拿它逐步对照
dotnet/Shared/       上面那个包装的 C# 一侧：ChartWire（对 wire.rs）、PlayWire（对 play.rs）、ReplayWire
dotnet/native/       原生库工程（crates/tjaparser/build.rs 构建）
src/                 播放器：main.rs（入口与选项）、player.rs（谱面、时钟、绘制、帧时间）、
                     backdrop.rs（舞台：读游戏的 .otanim，背景、舞者、飞过的东西）、
                     effects.rs（命中后的动画、气球与彩球）、skin.rs（皮肤图片与字体）、
                     audio.rs（桌面音频，rodio）、audio_web.rs（网页音频，Web Audio）、
                     touch.rs（网页触屏）、bridge.rs（网页上与宿主页面的协议）
tools/reference/     C# 小程序：用 TJAParser 的源码生成它自己的合成谱库和每块的哈希
tools/compare.sh     包装与 C# 逐块对照哈希
tools/build-web.sh   构建网页版到 target/web
web/index.html       网页版的页面；web/host.html 是测试用的宿主页
```

## 运行

需要 Rust 1.100（`rust-toolchain.toml` 已指定）。**播放器本身不需要 dotnet**，桌面和网页都是纯 Rust。跑测试（`cargo test`）才需要 dotnet 10 和相邻目录里的 `../TJAParser`、`../OurTaikoPlay` 检出：对照测试会只读地编译它们的源码（换别处的检出用环境变量 `TJAPARSER`、`OURTAIKOPLAY`）。皮肤不在本仓库里：默认读相邻的 `../OurTaikoPlay/Assets/OurTaiko/DefaultSkin`，也可以用环境变量 `OURTAIKO_SKIN` 指到皮肤仓库（`OTPlayNijiiroSkin`）的检出目录。舞台读游戏检出里的 `Resources/Stage`（或环境变量 `OURTAIKO_STAGE`），曲名字体读 `Fonts/大江户勘亭流.otf`，都不拷进本仓库；缺了也能跑，只是没有背景、换系统字体。

```bash
cargo run --release -- "../OurTaikoView_Web/Assets/OurTaiko/Tests/Shared/Songs~/1 TestPulse.tja" --auto --mute
```

选项：`--course Oni`、`--route n|e|m|auto`（分歧谱固定路线，默认 n；`auto` 按谱面的分歧条件）、`--auto`（自动演奏）、`--replay 记录.json`（放一份游戏的演奏记录）、`--mute`（音量 0；环境变量 `OURTAIKO_TEST_MUTE=1` 相同）、`--speed 0.1..3`（倍速，歌曲跟着变速变调，判定窗口按现实毫秒）、`--bench 秒数`（到时退出并打印帧时间）、`--stress N`（每帧多画 N 个音符，看帧时间怎么涨）、`--stage common|practice|dojo|tutorial|none`（舞台，默认 common）、`--info`（左上角显示各项数字，I 键切换）、`--background`（开窗口但不抢焦点；被别的窗口挡住时系统不给帧，画面会停住）。键盘：F、J 咚，D、K 咔，空格暂停／继续，R 重来（从练习选的小节，没选就从头），暂停时 ← → 选小节、↑ ↓ 调速度（每次 0.1）、1 2 3 选分歧路线，再按空格从所选小节开始（前面留 2 秒），Esc 退出并打印帧时间（网页上 Esc 是暂停）。

构建用了 gpui 的 `runtime_shaders`（Metal 着色器在启动时编译），因此不需要 Xcode 的 Metal Toolchain 组件；装了它（`xcodebuild -downloadComponent MetalToolchain`）之后可以把 `Cargo.toml` 里的这个 feature 去掉。

## 网页版

```bash
./tools/build-web.sh
```

需要 `rustup target add wasm32-unknown-unknown`；`wasm-bindgen` 命令行按 `Cargo.lock` 的版本装进 `target/tools`。产物在 `target/web`：页面先加载一个 wasm（约 24 MB，gzip 后 12 MB，没过 `wasm-opt`），播放器起来后再取舞台（`stage/`，common 一套约 28 MB，practice 约 190 KB）和曲名字体（`fonts/title.otf`，8.6 MB），不等它们就能开始，用任意静态服务器打开，例如 `python3 -m http.server --directory target/web`。单线程构建：稳定版工具链，页面不需要跨源隔离。

页面有两种用法：

- **触屏与鼠标**（手动模式）：和游戏的触屏鼓一样，画面底部半个鼓，鼓内是咚，鼓外任何地方都是咔，以画面中线分左右。手指一落下就判，可以两指同时按。单独打开页面时右上角有 PLAY／PAUSE 按钮。
- **嵌在宿主页面里**（iframe）：等宿主页面按 OurTaikoView_Web 的 postMessage 协议发 `load`（谱面文本加音频字节），支持 `start`、`resume`、`pause`、`restart`、`getState`、`setDrumVolume`、`unload`，以及回放（`load` 带 `replay: true` 和 `replayData`）。`target/web/host.html` 是一个测试用的宿主页：可以选本机的 TJA 和音频，也可以点「load sample」用内置谱面和合成的节拍音轨；`host.html?mute&selftest` 会静音地自己载入并播完。
- **单独打开** `index.html`：自动演奏构建时嵌入的测试谱，没有音乐。

地址里的选项：`?mute`（音量 0）、`bench=10`、`stress=5000`、`speed=1.5`、`route=n|e|m|auto`、`webgl`（藏起 WebGPU，试 WebGL2 那条路）、`stage=practice`、`info`；`host.html` 会把后五个传给播放器。单独打开时还有 `course=Oni`、`manual`、`chart=谱面地址`。测量结果打在浏览器控制台。

皮肤图片、音效和一个只有拉丁字母的字体是构建时从相邻检出目录嵌入 wasm 的（不进本仓库）；曲名用后取的字体，取到之前中日文显示成方框。背景视频、软件解码、小咚和名牌还没有。

## 与 C# 对照

读谱和判定都以 C# 为准，各有一套对照：

- **判定**（本仓库）：`cargo test -p ourtaiko-play`。生成 400 张谱面（各种音符、分歧、`#SECTION`、`#LEVELHOLD`、GOGO、`#JPOSSCROLL`、`#LANE_ALPHA`），用自动演奏、生成的击打序列、练习起点、三种倍速和回放记录，同时喂给 `crates/play` 和游戏的 C# `PlaySession`，每一步之后比较分数、连击、各判定数、魂槽、分歧路线、每个音符的去留和这一步判了什么。游戏的 `Runtime/Core` 更新后重跑；有差异就照 C# 的提交改 `crates/play`。
- **读谱**：在 TJAParser-Rust 仓库里（它的 `compare.sh`）。本仓库的 `./tools/compare.sh` 只检查 C# 包装把谱面完整地传了过来。

## 许可

GPL-3.0-or-later（与 TJAParser 和游戏相同）。

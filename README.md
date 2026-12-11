# OurTaikoView_Rust

OurTaikoView（内嵌谱面播放器，现行版本是 Unity WebGL 的 `OurTaikoView_Web`）的 Rust 版本，界面用 [gpui](https://github.com/zed-industries/gpui)。目前是原型：读一张 TJA 和它的音频，音符按谱面时间在轨道上滚动，自动演奏或键盘敲击能判定，并统计帧时间。交接说明、功能清单和测量记录在 `OurTaikoLogs/OurTaikoView_Rust/AGENTS.md`。

## 目录

```
crates/tjaparser/    C# 代码的 Rust 包装：TJAParser（../TJAParser）和游戏的判定核心 PlaySession
                     （../OurTaikoPlay 的 Runtime/Core）。桌面调 NativeAOT 编出的原生库，网页调页面里的
                     .NET wasm 模块；解析、分数表、哈希、判定、分歧、魂槽都是 C# 自己算的
（依赖）              谱面模型、轨道位置、规范文本与哈希来自 TJAParser-Rust（https://github.com/OurTaiko/TJAParser-Rust，按 tag 引用，构建时要能访问 GitHub）
dotnet/Shared/       C# 一侧：ChartWire 把解析结果写成字节（对 wire.rs），PlayWire 是一局判定（对 play.rs）
dotnet/native/       原生库工程（crates/tjaparser/build.rs 构建）
dotnet/wasm/         .NET wasm 工程（tools/build-web.sh 构建）
src/                 播放器：main.rs（入口与选项）、player.rs（谱面、时钟、绘制、帧时间）、
                     skin.rs（皮肤图片）、audio.rs（桌面音频，rodio）、
                     audio_web.rs（网页音频，Web Audio）、bridge.rs（网页上与宿主页面的协议）
tools/reference/     C# 小程序：用 TJAParser 的源码生成它自己的合成谱库和每块的哈希
tools/compare.sh     包装与 C# 逐块对照哈希
tools/build-web.sh   构建网页版到 target/web
web/index.html       网页版的页面；web/host.html 是测试用的宿主页
```

## 运行

需要 Rust 1.100（`rust-toolchain.toml` 已指定）、dotnet 10，以及相邻目录里的 `../TJAParser` 和 `../OurTaikoPlay` 检出（构建时只读地编译它们的源码；换别处的检出用环境变量 `TJAPARSER`、`OURTAIKOPLAY`）。皮肤不在本仓库里：默认读相邻的 `../OurTaikoPlay/Assets/OurTaiko/DefaultSkin`，也可以用环境变量 `OURTAIKO_SKIN` 指到皮肤仓库（`OTPlayNijiiroSkin`）的检出目录。

```bash
cargo run --release -- "../OurTaikoView_Web/Assets/OurTaiko/Tests/Shared/Songs~/1 TestPulse.tja" --auto --mute
```

选项：`--course Oni`、`--route n|e|m|auto`（分歧谱固定路线，默认 n；`auto` 按谱面的分歧条件）、`--auto`（自动演奏）、`--replay 记录.json`（放一份游戏的演奏记录）、`--mute`（音量 0；环境变量 `OURTAIKO_TEST_MUTE=1` 相同）、`--speed 0.1..3`（倍速，歌曲跟着变速变调，判定窗口按现实毫秒）、`--bench 秒数`（到时退出并打印帧时间）、`--stress N`（每帧多画 N 个音符，看帧时间怎么涨）、`--background`（开窗口但不抢焦点）。键盘：F、J 咚，D、K 咔，空格暂停／继续，R 重来（从练习选的小节，没选就从头），暂停时 ← → 选小节、↑ ↓ 调速度（每次 0.1）、1 2 3 选分歧路线，再按空格从所选小节开始（前面留 2 秒），Esc 退出并打印帧时间（网页上 Esc 是暂停）。

构建用了 gpui 的 `runtime_shaders`（Metal 着色器在启动时编译），因此不需要 Xcode 的 Metal Toolchain 组件；装了它（`xcodebuild -downloadComponent MetalToolchain`）之后可以把 `Cargo.toml` 里的这个 feature 去掉。

## 网页版

```bash
./tools/build-web.sh
```

需要 `rustup target add wasm32-unknown-unknown` 和 dotnet 的 `wasm-tools` workload；`wasm-bindgen` 命令行按 `Cargo.lock` 的版本装进 `target/tools`。产物在 `target/web`（播放器 wasm 约 15.7 MB，gzip 后 4.8 MB；TJAParser 的 .NET 模块在 `_framework/`，约 3.6 MB，gzip 后 1.4 MB），用任意静态服务器打开，例如 `python3 -m http.server --directory target/web`。单线程构建：稳定版工具链，页面不需要跨源隔离。

页面有两种用法：

- **嵌在宿主页面里**（iframe）：等宿主页面按 OurTaikoView_Web 的 postMessage 协议发 `load`（谱面文本加音频字节），支持 `start`、`resume`、`pause`、`restart`、`getState`、`setDrumVolume`、`unload`，以及回放（`load` 带 `replay: true` 和 `replayData`）。`target/web/host.html` 是一个测试用的宿主页：可以选本机的 TJA 和音频，也可以点「load sample」用内置谱面和合成的节拍音轨；`host.html?mute&selftest` 会静音地自己载入并播完。
- **单独打开** `index.html`：自动演奏构建时嵌入的测试谱，没有音乐。

地址里的选项：`?mute`（音量 0）、`bench=10`、`stress=5000`、`speed=1.5`、`route=n|e|m|auto`（`host.html` 会把后两个传给播放器），单独打开时还有 `course=Oni`、`manual`。测量结果打在浏览器控制台。

还是原型：皮肤图片、鼓声和一个只有拉丁字母的字体是构建时从相邻检出目录嵌入的（不进本仓库），中日文显示成方框；背景视频、软件解码还没有。

## 与 C# 解析器对照

```bash
./tools/compare.sh ../OurTaikoView_Web/Assets/OurTaiko/Tests/Shared/Songs~/*.tja
```

C# 端（`tools/reference`）写出 TJAParser 自带的 640 个合成谱面和参数里给的文件，以及每块的哈希；然后包装的测试经原生库逐块解析，比较 C# 给的哈希，再用 Rust 这边的规范文本对传过来的谱面重算一次哈希，确认过界时没有丢东西。TJAParser 更新后重新构建即可，不需要改 Rust 代码；只有 `TaikoChart` 加了字段时才要同时改 `dotnet/Shared/ChartWire.cs` 和 `crates/tjaparser/src/wire.rs`。

## 许可

GPL-3.0-or-later（与编进来的 TJAParser 相同）。

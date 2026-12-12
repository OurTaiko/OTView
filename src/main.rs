#![cfg_attr(target_family = "wasm", no_main)]
//! OuRustTaiko: the game's play, as OurTaikoView_Web embeds it, in Rust on gpui. It reads a TJA chart and its audio, scrolls the
//! notes on the lane by chart time, judges autoplay or the keyboard, and measures frame times.
//! On the desktop the chart comes from the command line; in a browser, from the host page
//! through the bridge OurTaikoView_Web speaks.

/// A line for whoever runs the player: the terminal, or the browser's console.
fn say_line(line: &str) {
    #[cfg(not(target_family = "wasm"))]
    println!("{line}");
    #[cfg(target_family = "wasm")]
    web_sys::console::log_1(&line.into());
}

macro_rules! say {
    ($($arg:tt)*) => { crate::say_line(&format!($($arg)*)) };
}

#[cfg(not(target_family = "wasm"))]
mod audio;
#[cfg(target_family = "wasm")]
#[path = "audio_web.rs"]
mod audio;
#[cfg(target_family = "wasm")]
mod bridge;
mod backdrop;
mod effects;
mod player;
mod skin;
#[cfg(target_family = "wasm")]
mod touch;

use std::path::PathBuf;

use anyhow::Result;
#[cfg(not(target_family = "wasm"))]
use anyhow::{Context as _, bail};
use gpui::{App, Bounds, TitlebarOptions, WindowBounds, WindowOptions, prelude::*, px, size};
use ourtaiko_tja::BranchRoute;

use audio::Audio;
use player::Player;
use skin::Skin;

pub struct Options {
    /// The TJA file; a page's `chart=` is an address beside it (inside a host page the chart comes from there).
    chart: PathBuf,
    /// A recorded play to show (the game's play record as JSON), the desktop's `--replay`.
    #[cfg_attr(target_family = "wasm", allow(dead_code))]
    replay: Option<PathBuf>,
    course: String,
    /// The route every branch is played on, as practice does; None judges the chart's conditions.
    route: Option<BranchRoute>,
    auto: bool,
    volume: f32,
    /// The playback rate, 0.1–3: the chart and the song run this much faster, the judge windows stay as long.
    speed: f64,
    /// Quit after this many seconds and print the frame times.
    bench: Option<f64>,
    /// Open the window without making the app the active one.
    background: bool,
    /// The numbers about frames and the play on screen from the start (the I key).
    info: bool,
    /// The play's backdrop: common (the game's own), practice, dojo, tutorial, or none.
    stage: String,
    /// Extra sprites drawn every frame, to see how the frame time grows with them.
    stress: usize,
}

#[cfg(not(target_family = "wasm"))]
fn options() -> Result<Options> {
    let mut options = Options {
        chart: PathBuf::new(),
        replay: None,
        course: "Oni".into(),
        route: Some(BranchRoute::Normal),
        auto: false,
        volume: if std::env::var_os("OURTAIKO_TEST_MUTE").is_some_and(|v| v == "1") { 0.0 } else { 1.0 },
        bench: None,
        speed: 1.0,
        background: false,
        info: false,
        stage: "common".into(),
        stress: 0,
    };
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        let mut value = |name: &str| args.next().with_context(|| format!("{name} needs a value"));
        match arg.as_str() {
            "--course" => options.course = value("--course")?,
            "--route" => {
                options.route = match value("--route")?.to_lowercase().as_str() {
                    "n" | "normal" => Some(BranchRoute::Normal),
                    "e" | "expert" => Some(BranchRoute::Expert),
                    "m" | "master" => Some(BranchRoute::Master),
                    "auto" => None,
                    other => bail!("unknown route '{other}'"),
                }
            }
            "--auto" => options.auto = true,
            "--replay" => options.replay = Some(value("--replay")?.into()),
            "--mute" => options.volume = 0.0,
            "--info" => options.info = true,
            "--stage" => options.stage = value("--stage")?,
            "--background" => options.background = true,
            "--bench" => options.bench = Some(value("--bench")?.parse().context("--bench takes seconds")?),
            "--speed" => options.speed = value("--speed")?.parse::<f64>().ok().filter(|s| (0.1..=3.0).contains(s)).context("--speed takes 0.1 to 3")?,
            "--stress" => options.stress = value("--stress")?.parse().context("--stress takes a count")?,
            _ if arg.starts_with("--") => bail!("unknown option {arg}"),
            _ => options.chart = PathBuf::from(arg),
        }
    }
    if options.chart.as_os_str().is_empty() {
        bail!(
            "usage: ourusttaiko <chart.tja> [--course Oni] [--route n|e|m|auto] [--auto] [--replay record.json] [--mute] [--speed 0.1..3] [--bench SECONDS] [--stress N] [--stage common|practice|dojo|tutorial|none] [--info] [--background]"
        );
    }
    Ok(options)
}

/// In a browser the options are the page's query: `?mute&bench=10&stress=5000&speed=1.5&route=auto`
/// (route n, e, m, or auto for the chart's own conditions), and for the
/// page opened on its own (no host page): `course=Oni` and `manual`.
#[cfg(target_family = "wasm")]
fn options() -> Result<Options> {
    let mut options = Options {
        chart: PathBuf::new(),
        replay: None,
        course: "Oni".into(),
        route: Some(BranchRoute::Normal),
        auto: true,
        volume: 1.0,
        bench: None,
        speed: 1.0,
        background: false,
        info: false,
        stage: "common".into(),
        stress: 0,
    };
    let query = web_sys::window().and_then(|window| window.location().search().ok()).unwrap_or_default();
    for pair in query.trim_start_matches('?').split('&') {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        match key {
            "course" => options.course = value.to_string(),
            "chart" => options.chart = value.into(),
            "manual" => options.auto = false,
            "mute" => options.volume = 0.0,
            "info" => options.info = true,
            "stage" => options.stage = value.to_string(),
            "bench" => options.bench = value.parse().ok(),
            "speed" => options.speed = value.parse::<f64>().ok().filter(|s| (0.1..=3.0).contains(s)).unwrap_or(1.0),
            "stress" => options.stress = value.parse().unwrap_or(0),
            "route" => {
                options.route = match value {
                    "e" => Some(BranchRoute::Expert),
                    "m" => Some(BranchRoute::Master),
                    "auto" => None,
                    _ => Some(BranchRoute::Normal),
                }
            }
            _ => {}
        }
    }
    Ok(options)
}

/// The desktop's player: the chart named on the command line with the song beside it, started.
#[cfg(not(target_family = "wasm"))]
fn open(options: Options, cx: &mut Context<Player>) -> Result<Player> {
    let bytes = std::fs::read(&options.chart).with_context(|| format!("reading {}", options.chart.display()))?;
    let text = String::from_utf8_lossy(&bytes);
    let wave = ourtaiko_play::header(&text)?.wave;
    let chart = match &options.replay {
        None => ourtaiko_play::load(&text, &options.course)?,
        Some(path) => {
            let record = std::fs::read_to_string(path).with_context(|| format!("reading {}", path.display()))?;
            ourtaiko_play::load_replay(&text, &options.course, &record)?
        }
    };
    for warning in &chart.chart.warnings {
        say!("chart: {warning}");
    }
    let song = options.chart.parent().map(|dir| dir.join(&wave)).filter(|path| !wave.is_empty() && path.is_file());
    if song.is_none() {
        say!("no audio: WAVE '{wave}' is not beside the chart; the clock runs without it");
    }
    let skin = Skin::load()?;
    let audio = Audio::open(song.as_deref(), &skin.sounds, options.volume, options.speed).map_err(|e| say!("no sound: {e:#}")).ok();
    let auto = options.auto;
    let backdrop = backdrop::Backdrop::load(&options.stage);
    let mut player = Player::new(options, skin, audio, cx);
    player.backdrop = backdrop;
    player.open(chart, auto, true)?;
    Ok(player)
}

/// What the page leaves beside it to be fetched once the player is up: the backdrop's files, what
/// is seen first coming first, and the game's title font. The play does not wait for them.
#[cfg(target_family = "wasm")]
fn fetch_rest(player: gpui::WeakEntity<Player>, stage: String, chart: PathBuf, cx: &mut App) {
    async fn fetch(path: &str) -> Result<Vec<u8>, wasm_bindgen::JsValue> {
        use wasm_bindgen::JsCast;
        use wasm_bindgen_futures::JsFuture;
        let window = web_sys::window().ok_or("no window")?;
        let response: web_sys::Response = JsFuture::from(window.fetch_with_str(path)).await?.dyn_into()?;
        if !response.ok() {
            return Err(format!("status {}", response.status()).into());
        }
        Ok(js_sys::Uint8Array::new(&JsFuture::from(response.array_buffer()?).await?).to_vec())
    }
    cx.spawn(async move |cx| {
        // A chart the address names, in place of the one built in (a page opened on its own).
        if let Some(path) = chart.to_str().filter(|path| !path.is_empty() && !bridge::embedded()) {
            match fetch(path).await {
                Ok(text) => {
                    let _ = player.update(cx, |player, _| player.open_text(&String::from_utf8_lossy(&text)));
                }
                Err(error) => say!("chart {path}: {error:?}"),
            }
        }
        for (slot, name) in backdrop::files(&stage) {
            let read = match fetch(&format!("stage/{name}.otanim")).await {
                Ok(bytes) => backdrop::Animation::read(&bytes),
                Err(error) => Err(anyhow::anyhow!("{error:?}")),
            };
            match read {
                Ok(file) => {
                    let _ = player.update(cx, |player, _| {
                        player.backdrop.put(slot, file);
                        player.warmed = false;
                    });
                }
                Err(error) => say!("backdrop {name}: {error:#}"),
            }
        }
        match fetch("fonts/title.otf").await {
            Ok(font) => {
                let _ = cx.update(|cx| cx.text_system().add_fonts(vec![font.into()]).map_err(|error| say!("title font: {error:#}")));
                let _ = player.update(cx, |player, _| player.title_font = true);
            }
            Err(error) => say!("title font: {error:?}"),
        }
    })
    .detach();
}

/// A page's player. Inside a host page it waits for the bridge's `load`. Opened on its own it
/// plays the test chart built into the page (read from the sibling OurTaikoView_Web checkout
/// when building), without a song.
#[cfg(target_family = "wasm")]
fn open(options: Options, cx: &mut Context<Player>) -> Result<Player> {
    let skin = Skin::load()?;
    let audio = Audio::open(options.volume, options.speed).map_err(|e| say!("no sound: {e:#}")).ok();
    let (auto, course) = (options.auto, options.course.clone());
    let mut player = Player::new(options, skin, audio, cx);
    if bridge::embedded() {
        bridge::start();
    } else {
        let text = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../OurTaikoView_Web/Assets/OurTaiko/Tests/Shared/Songs~/1 TestPulse.tja"));
        player.open(ourtaiko_play::load(text, &course)?, auto, true)?;
    }
    Ok(player)
}

fn run(app: gpui::Application, options: Options) {
    let activate = !options.background;
    app.run(move |cx: &mut App| {
        // A browser gives gpui no fonts of its own.
        #[cfg(target_family = "wasm")]
        if let Err(error) = cx.text_system().add_fonts(vec![std::borrow::Cow::Borrowed(skin::WEB_FONT)]) {
            say!("fonts: {error:#}");
        }
        #[cfg(not(target_family = "wasm"))]
        if let Some(font) = skin::title_font()
            && let Err(error) = cx.text_system().add_fonts(vec![font.into()])
        {
            say!("fonts: {error:#}");
        }
        let bounds = Bounds::centered(None, size(px(1280.0), px(720.0)), cx);
        let window = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(bounds)),
            titlebar: Some(TitlebarOptions { title: Some("OuRustTaiko".into()), ..Default::default() }),
            // gpui holds a window that is not the active one to about 30 fps by default; a player
            // keeps its rate. The Low Power Mode (30 fps) and thermal (60 fps) limits stay as they are.
            inactive_frame_interval: None,
            ..Default::default()
        };
        #[cfg(target_family = "wasm")]
        let (stage, chart) = (options.stage.clone(), options.chart.clone());
        cx.open_window(window, |window, cx| {
            let player = cx.new(|cx| {
                let player = open(options, cx).unwrap_or_else(|error| {
                    say!("{error:#}");
                    std::process::exit(1);
                });
                window.focus(&player.focus, cx);
                player
            });
            #[cfg(target_family = "wasm")]
            {
                touch::listen(player.downgrade(), cx.to_async());
                fetch_rest(player.downgrade(), stage, chart, cx);
            }
            player
        })
        .detach_and_log_err(cx);
        if activate {
            cx.activate(true);
        }
    });
}

#[cfg(not(target_family = "wasm"))]
fn main() -> Result<()> {
    run(gpui_platform::application(), options()?);
    Ok(())
}

/// The page's entry: one thread, so the page needs no cross-origin isolation and stable Rust builds it.
#[cfg(target_family = "wasm")]
#[wasm_bindgen::prelude::wasm_bindgen(start)]
pub fn start() {
    gpui_platform::web_init();
    match options() {
        Ok(options) => run(gpui_platform::single_threaded_web(), options),
        Err(error) => say!("{error:#}"),
    }
}

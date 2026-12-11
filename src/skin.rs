//! The skin's pictures, read where the skin repository is checked out (never copied here):
//! `OURTAIKO_SKIN`, or the game's `Assets/OurTaiko/DefaultSkin` next to this repository.
//! Sprite rectangles come from the Unity `.meta` beside each picture.

use std::collections::HashMap;
#[cfg(not(target_family = "wasm"))]
use std::path::Path;
use std::path::PathBuf;
use std::sync::Arc;

use anyhow::{Context, Result};
use gpui::RenderImage;
use image::Frame;
use smallvec::smallvec;

#[cfg(not(target_family = "wasm"))]
pub fn skin_dir() -> PathBuf {
    match std::env::var_os("OURTAIKO_SKIN") {
        Some(dir) => PathBuf::from(dir),
        None => Path::new(env!("CARGO_MANIFEST_DIR")).join("../OurTaikoPlay/Assets/OurTaiko/DefaultSkin"),
    }
}

/// A rectangle of a picture in its own pixels, from the top left.
#[derive(Clone, Copy, Debug)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

pub struct Picture {
    pub image: Arc<RenderImage>,
    pub width: f32,
    pub height: f32,
    /// The sprites cut from it, by name; empty for a picture used whole.
    pub sprites: HashMap<String, Rect>,
}

impl Picture {
    /// From the PNG's bytes and, for a sprite sheet, the text of the Unity `.meta` beside it.
    pub fn decode(png: &[u8], meta: Option<&str>) -> Result<Picture> {
        let mut data = image::load_from_memory_with_format(png, image::ImageFormat::Png)?.into_rgba8();
        // gpui keeps images as BGRA.
        for pixel in data.chunks_exact_mut(4) {
            pixel.swap(0, 2);
        }
        let (width, height) = (data.width() as f32, data.height() as f32);
        let sprites = meta.map(|text| sprites(text, height)).unwrap_or_default();
        Ok(Picture { image: Arc::new(RenderImage::new(smallvec![Frame::new(data)])), width, height, sprites })
    }

    pub fn whole(&self) -> Rect {
        Rect { x: 0.0, y: 0.0, w: self.width, h: self.height }
    }

    pub fn sprite(&self, name: &str) -> Option<Rect> {
        self.sprites.get(name).copied()
    }
}

/// The sprite sheet of a Unity texture `.meta`: each sprite's `name:` and the `x`, `y`, `width`
/// and `height` of its `rect:`, which counts y from the bottom.
fn sprites(meta: &str, picture_height: f32) -> HashMap<String, Rect> {
    let mut found = HashMap::new();
    let mut name: Option<&str> = None;
    let mut rect = [None::<f32>; 3];
    for line in meta.lines() {
        let line = line.trim();
        if let Some(value) = line.strip_prefix("name: ") {
            name = Some(value);
            rect = [None; 3];
        } else if name.is_some() {
            let field = |key: &str| line.strip_prefix(key).and_then(|v| v.trim().parse::<f32>().ok());
            if let Some(x) = field("x: ") {
                rect[0] = Some(x);
            } else if let Some(y) = field("y: ") {
                rect[1] = Some(y);
            } else if let Some(w) = field("width: ") {
                rect[2] = Some(w);
            } else if let (Some(h), [Some(x), Some(y), Some(w)]) = (field("height: "), rect) {
                found.insert(name.take().unwrap().to_string(), Rect { x, y: picture_height - y - h, w, h });
            }
        }
    }
    found
}

pub struct Skin {
    pub notes: Picture,
    pub lane: Picture,
    pub hit_circle: Picture,
    pub judge: [Picture; 3],
    /// Where the drum sounds are (the desktop's; a page has them built in).
    #[cfg_attr(target_family = "wasm", allow(dead_code))]
    pub sounds: PathBuf,
}

/// The pictures the player draws, relative to the skin's `Graphics/game`.
const PICTURES: [&str; 6] = [
    "notes/notes_atlas.png",
    "lane/lane_background.png",
    "lane/lane_hit_circle.png",
    "hit_effect/judge_good.png",
    "hit_effect/judge_ok.png",
    "hit_effect/judge_bad.png",
];

/// A file of the checked-out skin, built into the page: a stand-in until the browser build
/// fetches the skin by URL. Nothing is copied into this repository.
#[cfg(target_family = "wasm")]
macro_rules! skin_file {
    ($path:literal) => {
        include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/../OurTaikoPlay/Assets/OurTaiko/DefaultSkin/Graphics/game/", $path)).as_slice()
    };
}

/// The font the browser build draws its text with (Latin only), from the game's checkout.
#[cfg(target_family = "wasm")]
pub const WEB_FONT: &[u8] = include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/../OurTaikoPlay/Assets/OurTaiko/Fonts/DomCasualLTPro-Bold.ttf"));

impl Skin {
    #[cfg(not(target_family = "wasm"))]
    pub fn load() -> Result<Skin> {
        let dir = skin_dir();
        let mut files = Vec::new();
        for name in PICTURES {
            let path = dir.join("Graphics/game").join(name);
            let png = std::fs::read(&path).with_context(|| format!("reading {}", path.display()))?;
            let mut meta = path.into_os_string();
            meta.push(".meta");
            files.push((png, std::fs::read_to_string(meta).ok()));
        }
        Self::decode(files.iter().map(|(png, meta)| (png.as_slice(), meta.as_deref())).collect(), dir.join("Sounds"))
    }

    #[cfg(target_family = "wasm")]
    pub fn load() -> Result<Skin> {
        let atlas_meta = std::str::from_utf8(skin_file!("notes/notes_atlas.png.meta")).ok();
        Self::decode(
            vec![
                (skin_file!("notes/notes_atlas.png"), atlas_meta),
                (skin_file!("lane/lane_background.png"), None),
                (skin_file!("lane/lane_hit_circle.png"), None),
                (skin_file!("hit_effect/judge_good.png"), None),
                (skin_file!("hit_effect/judge_ok.png"), None),
                (skin_file!("hit_effect/judge_bad.png"), None),
            ],
            PathBuf::new(),
        )
    }

    /// The pictures in the order of PICTURES.
    fn decode(files: Vec<(&[u8], Option<&str>)>, sounds: PathBuf) -> Result<Skin> {
        let mut pictures = Vec::new();
        for ((png, meta), name) in files.into_iter().zip(PICTURES) {
            pictures.push(Picture::decode(png, meta).with_context(|| format!("decoding {name}"))?);
        }
        let mut pictures = pictures.into_iter();
        let mut next = || pictures.next().expect("one picture per name");
        Ok(Skin { notes: next(), lane: next(), hit_circle: next(), judge: [next(), next(), next()], sounds })
    }
}

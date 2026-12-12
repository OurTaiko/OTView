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
    pub fn decode(png: &[u8], meta: Option<&str>, mirrored: bool, tint: Option<[u32; 3]>) -> Result<Picture> {
        let mut data = image::load_from_memory_with_format(png, image::ImageFormat::Png)?.into_rgba8();
        if mirrored {
            image::imageops::flip_horizontal_in_place(&mut data);
        }
        // gpui keeps images as BGRA.
        for pixel in data.chunks_exact_mut(4) {
            if let Some(tint) = tint {
                for (value, tint) in pixel.iter_mut().zip(tint) {
                    *value = (u32::from(*value) * tint / 255) as u8;
                }
            }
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

    /// One of the `count` equal cells of a sheet laid out `columns` to a row (a digit sheet is one row of ten).
    pub fn cell(&self, index: usize, columns: usize, count: usize) -> Rect {
        let rows = count.div_ceil(columns);
        let (w, h) = (self.width / columns as f32, self.height / rows as f32);
        Rect { x: (index % columns) as f32 * w, y: (index / columns) as f32 * h, w, h }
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

/// A file of the checked-out skin, built into the page: a stand-in until the browser build
/// fetches the skin by URL. Nothing is copied into this repository.
#[cfg(target_family = "wasm")]
macro_rules! skin_file {
    ($include:ident, $($path:expr),+) => {
        $include!(concat!(env!("CARGO_MANIFEST_DIR"), "/../OurTaikoPlay/Assets/OurTaiko/DefaultSkin/Graphics/game/", $($path),+))
    };
}

/// The pictures the player draws, relative to the skin's `Graphics/game`.
macro_rules! pictures {
    ($names:ident, $bytes:ident: $($path:literal),* $(,)?) => {
        const $names: &[&str] = &[$($path),*];
        #[cfg(target_family = "wasm")]
        const $bytes: &[&[u8]] = &[$(skin_file!(include_bytes, $path).as_slice()),*];
    };
}

pictures![PICTURES, EMBEDDED:
    "notes/notes_atlas.png",
    "notes/moji.png",
    "lane/lane_background.png",
    "lane/lane_hit_circle.png",
    "lane/1p_lane_cover.png",
    "lane/lane_score_cover.png",
    "lane/score_number.png",
    "lane/lane_difficulty.png",
    "lane/drum.png",
    "lane/drum_don.png",
    "lane/drum_kat.png",
    "hit_effect/judge_good.png",
    "hit_effect/judge_ok.png",
    "hit_effect/judge_bad.png",
    "hit_effect/hit_effect_good.png",
    "hit_effect/hit_effect_ok.png",
    "combo/counter.png",
    "combo/counter_100.png",
    "combo/counter_gold.png",
    "combo/combo_ja.png",
    "combo/combo_100_ja.png",
    "drumroll_counter/bubble.png",
    "drumroll_counter/counter.png",
    "balloon/bubble.png",
    "gauge/1p_unfilled.png",
    "gauge/1p_bar.png",
    "gauge/bar_clear_transition.png",
    "gauge/bar_clear_top.png",
    "gauge/bar_clear_bottom.png",
    "gauge/clear_ja.png",
    "gauge/clear_dark_ja.png",
    "gauge/tamashii.png",
    "gauge/tamashii_dark.png",
    "gogo_time/lane_effect.png",
    "gogo_time/fire.png",
    "gauge/tick.png",
    "branch/normal.png",
    "branch/expert.png",
    "branch/master.png",
    "branch/expert_bg.png",
    "branch/master_bg.png",
    "branch/level_up.png",
    "branch/level_down.png",
    "hit_effect/hit_effect_good_big.png",
    "hit_effect/hit_effect_ok_big.png",
    "hit_effect/outer_good.png",
    "hit_effect/outer_good_big.png",
    "hit_effect/outer_ok.png",
    "hit_effect/outer_ok_big.png",
    "gauge/hit_effect.png",
    "../global/overlay/touch_drum.png",
    "combo/gleam.png",
    "combo/announce_bg_1p.png",
    "combo/announce_digit_1p.png",
    "combo/announce_text.png",
    "balloon/pop.png",
    "gauge/1p_bar_fade.png",
    "gauge/bar_clear_transition_fade.png",
    "gauge/bar_clear_fade.png",
    "gauge/rainbow_easy.png",
    "gauge/rainbow_normal.png",
    "gauge/rainbow_hard.png",
    "gauge/tamashii_overlay.png",
    "gauge/tamashii_fire/0.png",
    "gauge/tamashii_fire/1.png",
    "gauge/tamashii_fire/2.png",
    "gauge/tamashii_fire/3.png",
    "gauge/tamashii_fire/4.png",
    "gauge/tamashii_fire/5.png",
    "gauge/tamashii_fire/6.png",
    "gauge/tamashii_fire/7.png",
    "gogo_time/explosion/explosion_0.png",
    "gogo_time/explosion/explosion_1.png",
    "gogo_time/explosion/explosion_2.png",
    "gogo_time/explosion/explosion_3.png",
    "gogo_time/explosion/explosion_4.png",
    "gogo_time/explosion/explosion_5.png",
    "gogo_time/explosion/explosion_6.png",
    "gogo_time/explosion/explosion_7.png",
    "gogo_time/explosion/explosion_8.png",
    "gogo_time/explosion/explosion_9.png",
    "gogo_time/explosion/explosion_10.png",
    "gogo_time/explosion/explosion_11.png",
    "gogo_time/explosion/explosion_12.png",
    "gogo_time/explosion/explosion_13.png",
    "gogo_time/explosion/explosion_14.png",
    "gogo_time/explosion/explosion_15.png",
    "gogo_time/explosion/explosion_16.png",
    "gogo_time/explosion/explosion_17.png",
    "gogo_time/explosion/explosion_18.png",
    "gogo_time/explosion/explosion_19.png",
    "gogo_time/explosion/explosion_20.png",
    "gogo_time/explosion/explosion_21.png",
    "gogo_time/explosion/explosion_22.png",
    "gogo_time/explosion/explosion_23.png",
    "gogo_time/explosion/explosion_24.png",
    "gogo_time/explosion/explosion_25.png",
    "gogo_time/explosion/explosion_26.png",
    "gogo_time/explosion/explosion_27.png",
    "gogo_time/explosion/explosion_28.png",
    "gogo_time/explosion/explosion_29.png",
    "kusudama/renda.png",
    "kusudama/counter.png",
    "../ui/material_symbols/pause_circle.png",
];

// The kusudama's ball, whole and opening: 15 MB each on the GPU, so only read for a chart with one.
pictures![BALL, EMBEDDED_BALL:
    "kusudama/kusudama/0.png",
    "kusudama/kusudama/1.png",
    "kusudama/kusudama/2.png",
    "kusudama/kusudama/3.png",
    "kusudama/kusudama/4.png",
];

/// The sounds, under the skin's `Sounds`: the drum, what pops, and the count called at 50 and at each hundred combo.
pub const SOUNDS: [&str; 15] = [
    "don.ogg",
    "ka.ogg",
    "balloon_pop.ogg",
    "kusudama_pop.ogg",
    "combo/50_1p.ogg",
    "combo/100_1p.ogg",
    "combo/200_1p.ogg",
    "combo/300_1p.ogg",
    "combo/400_1p.ogg",
    "combo/500_1p.ogg",
    "combo/600_1p.ogg",
    "combo/700_1p.ogg",
    "combo/800_1p.ogg",
    "combo/900_1p.ogg",
    "combo/1000_1p.ogg",
];
pub const DON: usize = 0;
pub const KA: usize = 1;
pub const BALLOON_POP: usize = 2;
pub const KUSUDAMA_POP: usize = 3;

/// The voice that calls a combo, for those that are called (the skin has more, past a thousand).
pub fn combo_voice(combo: u32) -> Option<usize> {
    match combo {
        50 => Some(4),
        100..=1000 if combo % 100 == 0 => Some(4 + combo as usize / 100),
        _ => None,
    }
}

/// The pictures that are sprite sheets cut by the Unity `.meta` beside them.
const SHEETS: [&str; 3] = ["notes/notes_atlas.png", "notes/moji.png", "lane/lane_difficulty.png"];
/// The pictures also kept mirrored, under their name with MIRRORED after it (the drum's right half).
const BOTH_WAYS: [&str; 2] = ["lane/drum_don.png", "lane/drum_kat.png"];
pub const MIRRORED: &str = "#mirrored";
/// The burst on the soul is a white picture the game tints: gpui cannot, so it is kept in each colour.
/// The points added to the score are its digits in orange.
const TINTS: [(&str, &str, [u32; 3]); 4] = [
    ("gauge/hit_effect.png", "#yellow", [253, 249, 0]),
    ("gauge/hit_effect.png", "#orange", [255, 161, 0]),
    ("gauge/hit_effect.png", "#red", [230, 41, 55]),
    ("lane/score_number.png", "#added", [254, 102, 0]),
];

/// The game's title font, in its checkout: the desktop reads it there, a page fetches it.
#[cfg(not(target_family = "wasm"))]
pub const TITLE_FONT_FILE: &str = "大江户勘亭流.otf";
pub const TITLE_FONT: &str = "FOT-OedKtr Std";

#[cfg(not(target_family = "wasm"))]
pub fn title_font() -> Option<Vec<u8>> {
    std::fs::read(skin_dir().join("../Fonts").join(TITLE_FONT_FILE)).ok()
}

/// The font the browser build draws its text with (Latin only), from the game's checkout.
#[cfg(target_family = "wasm")]
pub const WEB_FONT: &[u8] = include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/../OurTaikoPlay/Assets/OurTaiko/Fonts/DomCasualLTPro-Bold.ttf"));

pub struct Skin {
    pictures: HashMap<String, Picture>,
    /// Where the drum sounds are (the desktop's; a page has them built in).
    #[cfg_attr(target_family = "wasm", allow(dead_code))]
    pub sounds: PathBuf,
}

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
            files.push((png, if SHEETS.contains(name) { std::fs::read_to_string(meta).ok() } else { None }));
        }
        Self::decode(files.iter().map(|(png, meta)| (png.as_slice(), meta.as_deref())).collect(), dir.join("Sounds"))
    }

    #[cfg(target_family = "wasm")]
    pub fn load() -> Result<Skin> {
        let metas = [
            skin_file!(include_str, "notes/notes_atlas.png.meta"),
            skin_file!(include_str, "notes/moji.png.meta"),
            skin_file!(include_str, "lane/lane_difficulty.png.meta"),
        ];
        let meta = |name: &str| SHEETS.iter().position(|sheet| *sheet == name).map(|i| metas[i]);
        Self::decode(PICTURES.iter().zip(EMBEDDED).map(|(name, png)| (*png, meta(name))).collect(), PathBuf::new())
    }

    /// The pictures in the order of PICTURES.
    fn decode(files: Vec<(&[u8], Option<&str>)>, sounds: PathBuf) -> Result<Skin> {
        let mut pictures = HashMap::new();
        for ((png, meta), name) in files.into_iter().zip(PICTURES) {
            pictures.insert(name.to_string(), Picture::decode(png, meta, false, None).with_context(|| format!("decoding {name}"))?);
            if BOTH_WAYS.contains(name) {
                pictures.insert(format!("{name}{MIRRORED}"), Picture::decode(png, None, true, None)?);
            }
            for (_, suffix, tint) in TINTS.iter().filter(|(tinted, ..)| tinted == name) {
                pictures.insert(format!("{name}{suffix}"), Picture::decode(png, None, false, Some(*tint))?);
            }
        }
        Ok(Skin { pictures, sounds })
    }

    pub fn all(&self) -> impl Iterator<Item = &Picture> {
        self.pictures.values()
    }

    /// Reads the kusudama's pictures, for a chart that has one.
    pub fn load_ball(&mut self) -> Result<()> {
        if self.pictures.contains_key(BALL[0]) {
            return Ok(());
        }
        #[cfg(target_family = "wasm")]
        let files = EMBEDDED_BALL.iter().map(|png| png.to_vec());
        #[cfg(not(target_family = "wasm"))]
        let files = BALL.iter().map(|name| std::fs::read(skin_dir().join("Graphics/game").join(name)).unwrap_or_default());
        for (png, name) in files.zip(BALL) {
            self.pictures.insert(name.to_string(), Picture::decode(&png, None, false, None).with_context(|| format!("decoding {name}"))?);
        }
        Ok(())
    }

    /// A picture by its path under `Graphics/game`; every one in PICTURES is there once the skin is loaded.
    pub fn picture(&self, name: &str) -> &Picture {
        &self.pictures[name]
    }
}

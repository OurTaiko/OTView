//! The game's play backdrop: the band over the lane, the scene under it, the dancers, the stand,
//! the crowd of a full gauge and what a drumroll throws. Each is an `.otanim` of the game's
//! `Resources/Stage` (the format is the otanim repository's SPEC.md), read from the game's
//! checkout; how they follow the play is the game's StageView, StageBandView, DancerTroupe and
//! StageRendaView.

use std::collections::HashMap;
use std::io::Read;
use std::sync::Arc;

use anyhow::{Context, Result, bail};
use gpui::RenderImage;
use image::{Frame, Rgba, RgbaImage};
use smallvec::smallvec;

use crate::skin::Rect;

/// The folder of the files, for a checkout elsewhere than beside this repository.
#[cfg(not(target_family = "wasm"))]
fn dir() -> std::path::PathBuf {
    match std::env::var_os("OURTAIKO_STAGE") {
        Some(dir) => dir.into(),
        None => std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../OurTaikoPlay/Assets/OurTaiko/Resources/Stage"),
    }
}

/// A picture to draw: the part `source` of an image, at `rect` of the 1920×1080 design.
pub struct Painted {
    pub image: Arc<RenderImage>,
    pub image_size: (f32, f32),
    pub source: Rect,
    pub rect: Rect,
    pub alpha: f32,
}

struct Part {
    /// The corners' places on the texture, in its pixels.
    uv: [(f32, f32); 4],
    /// The same as a rectangle.
    source: Rect,
}

/// One part drawn in one frame.
#[derive(Clone, Copy)]
struct Drawn {
    part: u16,
    alpha: u8,
    /// The corners, in the file's steps, y up.
    at: [i16; 8],
}

struct Clip {
    name: String,
    fps: f32,
    loops: bool,
    loop_from: usize,
    /// Where each frame's drawings start in `drawn`, and the end.
    frames: Vec<u32>,
    drawn: Vec<Drawn>,
}

impl Clip {
    fn len(&self) -> usize {
        self.frames.len() - 1
    }

    fn frame(&self, index: usize) -> &[Drawn] {
        &self.drawn[self.frames[index] as usize..self.frames[index + 1] as usize]
    }

    /// The frame at `seconds`, the one after it, and how far towards that one it is.
    fn at(&self, seconds: f64) -> (usize, usize, f32) {
        let (count, at) = (self.len(), (seconds * f64::from(self.fps)).max(0.0));
        if !self.loops {
            let frame = (at as usize).min(count - 1);
            return (frame, (frame + 1).min(count - 1), if frame + 1 < count { at.fract() as f32 } else { 0.0 });
        }
        let at = if at >= count as f64 { self.loop_from as f64 + (at - self.loop_from as f64) % (count - self.loop_from) as f64 } else { at };
        let frame = (at as usize).min(count - 1);
        (frame, if frame + 1 < count { frame + 1 } else { self.loop_from }, at.fract() as f32)
    }
}

/// A picture cut out and turned when the file was read: gpui only draws upright rectangles.
struct Turned {
    image: Arc<RenderImage>,
    size: (f32, f32),
}

/// The part of the texture and, coarsely, the shape it is drawn in.
type TurnKey = (u16, u16, u16, u16, [i16; 4]);

pub struct Animation {
    image: Arc<RenderImage>,
    size: (f32, f32),
    view: (f32, f32, f32, f32),
    unit: f32,
    parts: Vec<Part>,
    clips: Vec<Clip>,
    turned: HashMap<TurnKey, Turned>,
}

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn take(&mut self, count: usize) -> Result<&'a [u8]> {
        let (taken, rest) = self.0.split_at_checked(count).context("the file ends early")?;
        self.0 = rest;
        Ok(taken)
    }
    fn u8(&mut self) -> Result<u8> {
        Ok(self.take(1)?[0])
    }
    fn u16(&mut self) -> Result<u16> {
        Ok(u16::from_le_bytes(self.take(2)?.try_into()?))
    }
    fn u32(&mut self) -> Result<u32> {
        Ok(u32::from_le_bytes(self.take(4)?.try_into()?))
    }
    fn f32(&mut self) -> Result<f32> {
        Ok(f32::from_bits(self.u32()?))
    }
    fn string(&mut self) -> Result<String> {
        let count = self.u16()? as usize;
        Ok(String::from_utf8_lossy(self.take(count)?).into_owned())
    }
}

fn inflate(data: &[u8]) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    flate2::read::DeflateDecoder::new(data).read_to_end(&mut out)?;
    Ok(out)
}

fn image_of(picture: RgbaImage) -> Arc<RenderImage> {
    Arc::new(RenderImage::new(smallvec![Frame::new(picture)]))
}

/// Whether the corners are an upright rectangle the picture is not mirrored in.
fn upright(at: &[i16; 8], uv: &[(f32, f32); 4]) -> bool {
    (0..4).all(|a| {
        (0..4).all(|b| {
            let (dx, dy) = (at[2 * a] - at[2 * b], at[2 * a + 1] - at[2 * b + 1]);
            let (du, dv) = (uv[a].0 - uv[b].0, uv[a].1 - uv[b].1);
            // The picture's v runs down and the corners' y up.
            (dx == 0) == (du.abs() < 0.01) && (dy == 0) == (dv.abs() < 0.01) && f32::from(dx) * du >= 0.0 && f32::from(dy) * dv <= 0.0
        })
    })
}

impl Animation {
    pub fn read(bytes: &[u8]) -> Result<Animation> {
        let mut file = Reader(bytes);
        if file.take(4)? != b"OTAN" || file.u16()? != 1 {
            bail!("not an otanim of version 1");
        }
        let premultiplied = file.u16()? & 1 != 0;
        let (mut view, mut unit, mut picture) = ((0.0, 0.0, 1.0, 1.0), 1.0, None::<RgbaImage>);
        let (mut parts, mut clips, mut additive) = (Vec::new(), Vec::new(), Vec::new());
        while !file.0.is_empty() {
            let (tag, count) = (file.take(4)?, file.u32()? as usize);
            let chunk = file.take(count)?;
            match tag {
                b"INFO" => {
                    let mut chunk = Reader(chunk);
                    view = (chunk.f32()?, chunk.f32()?, chunk.f32()?, chunk.f32()?);
                    unit = chunk.f32()?;
                }
                b"TEXR" => picture = Some(image::load_from_memory_with_format(chunk, image::ImageFormat::Png)?.into_rgba8()),
                b"PART" => {
                    let data = inflate(chunk)?;
                    let mut data = Reader(&data);
                    let (width, height) = picture.as_ref().map(|p| (p.width() as f32, p.height() as f32)).context("a part before the picture")?;
                    while !data.0.is_empty() {
                        let name = data.string()?;
                        let blend = data.u8()?;
                        let (corners, indices) = (data.u16()?, data.u16()?);
                        if corners != 4 {
                            bail!("{name} has {corners} corners; only rectangles are drawn");
                        }
                        let mut uv = [(0.0, 0.0); 4];
                        for corner in &mut uv {
                            *corner = (f32::from(data.u16()?) / 65535.0 * width, f32::from(data.u16()?) / 65535.0 * height);
                        }
                        data.take(2 * indices as usize)?;
                        let (left, right) = uv.iter().fold((f32::MAX, f32::MIN), |(a, b), p| (a.min(p.0), b.max(p.0)));
                        let (top, bottom) = uv.iter().fold((f32::MAX, f32::MIN), |(a, b), p| (a.min(p.1), b.max(p.1)));
                        let source = Rect { x: left, y: top, w: right - left, h: bottom - top };
                        if blend == 1 {
                            additive.push(source);
                        }
                        parts.push(Part { uv, source });
                    }
                }
                b"CLIP" => clips.push(Self::clip(&inflate(chunk)?, parts.len())?),
                _ => {}
            }
        }
        let mut picture = picture.context("no picture")?;
        if premultiplied {
            for Rgba([r, g, b, a]) in picture.pixels_mut().filter(|p| p.0[3] > 0) {
                for value in [r, g, b] {
                    *value = (u32::from(*value) * 255 / u32::from(*a)).min(255) as u8;
                }
            }
        }
        // Light added to what is behind it, which gpui cannot do: laid over it instead, see-through
        // where the light is dim.
        for Rect { x, y, w, h } in additive {
            for y in y as u32..((y + h) as u32).min(picture.height()) {
                for x in x as u32..((x + w) as u32).min(picture.width()) {
                    let Rgba([r, g, b, a]) = picture.get_pixel_mut(x, y);
                    let light = (*r).max(*g).max(*b);
                    *a = (u32::from(*a) * u32::from(light) / 255 / 2) as u8;
                }
            }
        }
        // gpui keeps images as BGRA.
        for pixel in picture.chunks_exact_mut(4) {
            pixel.swap(0, 2);
        }
        let mut turned = HashMap::new();
        for drawn in clips.iter().flat_map(|clip| &clip.drawn) {
            let part = &parts[drawn.part as usize];
            if !upright(&drawn.at, &part.uv) {
                let (key, shape) = Self::turn_key(part, &drawn.at);
                turned.entry(key).or_insert_with(|| Self::turn(&picture, part, shape, unit));
            }
        }
        let size = (picture.width() as f32, picture.height() as f32);
        Ok(Animation { image: image_of(picture), size, view, unit, parts, clips, turned })
    }

    fn clip(data: &[u8], parts: usize) -> Result<Clip> {
        let mut data = Reader(data);
        let name = data.string()?;
        let (fps, loops, count, loop_from) = (data.f32()?, data.u8()? & 1 != 0, data.u32()? as usize, data.u32()? as usize);
        if count == 0 || loop_from >= count {
            bail!("the clip {name} has {count} frames and loops from {loop_from}");
        }
        let (mut frames, mut drawn) = (vec![0u32], Vec::<Drawn>::new());
        let mut before = 0;
        for _ in 0..count {
            let start = drawn.len();
            for _ in 0..data.u16()? {
                let part = data.u16()?;
                if part as usize >= parts {
                    bail!("the clip {name} draws a part that is not there");
                }
                let difference = data.u8()? & 1 != 0;
                // (None of these files colours a part; only how opaque it is is kept.)
                data.take(3)?;
                let alpha = data.u8()?;
                let mut at = [0i16; 8];
                for value in &mut at {
                    *value = data.u16()? as i16;
                }
                if difference {
                    let last = drawn[before..start].iter().find(|d| d.part == part).context("a difference from a part not drawn before")?;
                    for (value, last) in at.iter_mut().zip(last.at) {
                        *value = value.wrapping_add(last);
                    }
                }
                drawn.push(Drawn { part, alpha, at });
            }
            before = start;
            frames.push(drawn.len() as u32);
        }
        Ok(Clip { name, fps, loops, loop_from, frames, drawn })
    }

    /// The three edges from the first corner, with the key of the picture that will do for them:
    /// the part, its size to a few pixels and its turn to a degree.
    fn turn_key(part: &Part, at: &[i16; 8]) -> (TurnKey, [i16; 6]) {
        let shape = std::array::from_fn(|i| at[i + 2].wrapping_sub(at[i % 2]));
        let [ax, ay, _, _, bx, by] = shape.map(f32::from);
        let (first, second) = (ay.atan2(ax).to_degrees(), by.atan2(bx).to_degrees());
        let length = |x: f32, y: f32| (x.hypot(y) / 16.0).round() as i16;
        let Rect { x, y, w, h } = part.source;
        ((x as u16, y as u16, w as u16, h as u16, [first.round() as i16, ((second - first).rem_euclid(360.0) / 45.0).round() as i16, length(ax, ay), length(bx, by)]), shape)
    }

    /// The part drawn in that shape, in a picture of its own.
    fn turn(texture: &RgbaImage, part: &Part, shape: [i16; 6], unit: f32) -> Turned {
        let mut corners = [(0.0f32, 0.0f32); 4];
        for i in 0..3 {
            corners[i + 1] = (f32::from(shape[2 * i]) * unit, -f32::from(shape[2 * i + 1]) * unit);
        }
        let (left, right) = corners.iter().fold((0.0f32, 0.0f32), |(a, b), p| (a.min(p.0), b.max(p.0)));
        let (top, bottom) = corners.iter().fold((0.0f32, 0.0f32), |(a, b), p| (a.min(p.1), b.max(p.1)));
        let (width, height) = ((right - left).ceil().max(1.0), (bottom - top).ceil().max(1.0));
        // From a place in the picture back to the texture, by the corners next to the first (the
        // second and the fourth: they go around).
        let (a, b) = (corners[1], corners[3]);
        let determinant = a.0 * b.1 - a.1 * b.0;
        let (uv, to_a, to_b) = (part.uv[0], (part.uv[1].0 - part.uv[0].0, part.uv[1].1 - part.uv[0].1), (part.uv[3].0 - part.uv[0].0, part.uv[3].1 - part.uv[0].1));
        let mut out = RgbaImage::new(width as u32, height as u32);
        if determinant.abs() > 1e-3 {
            for (x, y, pixel) in out.enumerate_pixels_mut() {
                let (px, py) = (x as f32 + 0.5 + left, y as f32 + 0.5 + top);
                let s = (px * b.1 - py * b.0) / determinant;
                let t = (a.0 * py - a.1 * px) / determinant;
                if (0.0..=1.0).contains(&s) && (0.0..=1.0).contains(&t) {
                    let (u, v) = (uv.0 + to_a.0 * s + to_b.0 * t - 0.5, uv.1 + to_a.1 * s + to_b.1 * t - 0.5);
                    *pixel = blended(texture, u, v);
                }
            }
        }
        Turned { image: image_of(out), size: (width, height) }
    }

    fn named<'a>(&'a self, name: &'a str) -> impl Iterator<Item = usize> + 'a {
        let begins = move |clip: &Clip| clip.name.strip_prefix(name).is_some_and(|rest| rest.is_empty() || rest.starts_with('_'));
        self.clips.iter().enumerate().filter(move |(_, clip)| begins(clip)).map(|(i, _)| i)
    }

    /// Draws a clip at `seconds` with the file's view laid on `area`.
    fn draw(&self, clip: usize, seconds: f64, area: Rect, alpha: f32, out: &mut Vec<Painted>) {
        let clip = &self.clips[clip];
        let (frame, next, towards) = clip.at(seconds);
        self.draw_frames(clip, frame, next, towards, area, alpha, out);
    }

    #[allow(clippy::too_many_arguments)]
    fn draw_frames(&self, clip: &Clip, frame: usize, next: usize, towards: f32, area: Rect, alpha: f32, out: &mut Vec<Painted>) {
        if alpha <= 0.0 {
            return;
        }
        let (now, after) = (clip.frame(frame), clip.frame(next));
        let scale = (area.w / (self.view.2 - self.view.0), area.h / (self.view.3 - self.view.1));
        for (i, drawn) in now.iter().enumerate() {
            // The same part a frame later, nearly always in the same place of the list.
            let later = after.get(i).filter(|d| d.part == drawn.part).or_else(|| after.iter().find(|d| d.part == drawn.part));
            let ease = |from: f32, to: f32| from + (to - from) * towards;
            let mut corners = [(0.0f32, 0.0f32); 4];
            for (k, corner) in corners.iter_mut().enumerate() {
                let at = |axis: usize| {
                    let from = f32::from(drawn.at[2 * k + axis]);
                    later.map_or(from, |later| ease(from, f32::from(later.at[2 * k + axis]))) * self.unit
                };
                *corner = (area.x + (at(0) - self.view.0) * scale.0, area.y + (self.view.3 - at(1)) * scale.1);
            }
            let opacity = later.map_or(f32::from(drawn.alpha), |later| ease(f32::from(drawn.alpha), f32::from(later.alpha))) / 255.0 * alpha;
            let (left, right) = corners.iter().fold((f32::MAX, f32::MIN), |(a, b), p| (a.min(p.0), b.max(p.0)));
            let (top, bottom) = corners.iter().fold((f32::MAX, f32::MIN), |(a, b), p| (a.min(p.1), b.max(p.1)));
            let rect = Rect { x: left, y: top, w: right - left, h: bottom - top };
            // What is off the band is under the lane or off the screen.
            if opacity <= 0.0 || rect.w <= 0.0 || rect.h <= 0.0 || right <= area.x || left >= area.x + area.w || bottom <= area.y || top >= area.y + area.h {
                continue;
            }
            let part = &self.parts[drawn.part as usize];
            if upright(&drawn.at, &part.uv) {
                out.push(Painted { image: self.image.clone(), image_size: self.size, source: part.source, rect, alpha: opacity });
            } else if let Some(turned) = self.turned.get(&Self::turn_key(part, &drawn.at).0) {
                let source = Rect { x: 0.0, y: 0.0, w: turned.size.0, h: turned.size.1 };
                let (w, h) = (turned.size.0 * scale.0, turned.size.1 * scale.1);
                let rect = Rect { x: (left + right - w) / 2.0, y: (top + bottom - h) / 2.0, w, h };
                out.push(Painted { image: turned.image.clone(), image_size: turned.size, source, rect, alpha: opacity });
            }
        }
    }
}

/// The texture between its pixels, its colours weighed by how opaque they are.
fn blended(texture: &RgbaImage, u: f32, v: f32) -> Rgba<u8> {
    let (x, y) = (u.floor(), v.floor());
    let mut sum = [0.0f32; 4];
    for (dx, dy) in [(0.0, 0.0), (1.0, 0.0), (0.0, 1.0), (1.0, 1.0)] {
        let weight = (1.0 - (u - x - dx).abs()) * (1.0 - (v - y - dy).abs());
        let at = |value: f32, limit: u32| (value.max(0.0) as u32).min(limit - 1);
        let pixel = texture.get_pixel(at(x + dx, texture.width()), at(y + dy, texture.height())).0;
        let alpha = f32::from(pixel[3]) * weight;
        for (sum, value) in sum.iter_mut().zip(pixel) {
            *sum += f32::from(value) * alpha;
        }
        sum[3] += alpha - f32::from(pixel[3]) * alpha;
    }
    if sum[3] <= 0.0 { Rgba([0; 4]) } else { Rgba([sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3], sum[3]].map(|value| value.round() as u8)) }
}

/// What the backdrop follows of the play.
#[derive(Clone, Copy)]
pub struct Follow {
    pub time: f64,
    pub bpm: f64,
    pub clear: bool,
    pub full: bool,
    /// Six notes or more missed in a row.
    pub dark: bool,
    /// The gauge against its clear line.
    pub gauge: f64,
}

/// The parts of a backdrop, in the order their files are read: what is seen first comes first.
const HEADER: usize = 0;
const SCENE: usize = 1;
const FOOTER: usize = 2;
const DANCERS: usize = 3;
const CLEAR: usize = 8;
const CROWD: usize = 9;
const THROWN: usize = 10;
const FILES: usize = 11;

const UPPER: Rect = Rect { x: 0.0, y: 0.0, w: 1920.0, h: 276.0 };
const LOWER: Rect = Rect { x: 0.0, y: 540.0, w: 1920.0, h: 540.0 };
const SCREEN: Rect = Rect { x: 0.0, y: 0.0, w: 1920.0, h: 1080.0 };
/// A band's change of state takes this long; a player missing notes plays under a darker one.
const FADE: f32 = 0.25;
const DARK: f32 = 0.55;

#[derive(Default)]
pub struct Backdrop {
    files: [Option<Animation>; FILES],
    troupe: Troupe,
    /// The bands' own clock, which a pause does not hold, and when it last moved.
    seconds: f64,
    shown: Option<f64>,
    clear_alpha: f32,
    clear_from: f64,
    shade: Option<f32>,
    crowd: Crowd,
    /// What drumroll hits have out: the clip, its start on the bands' clock, how far from its place.
    thrown: Vec<(usize, f64, (f32, f32))>,
    picks: u32,
}

#[derive(Default)]
struct Crowd {
    full: bool,
    beats: f64,
    out: bool,
}

/// The files of a set of the game's catalog, in their slots; empty for no backdrop.
pub fn files(set: &str) -> Vec<(usize, String)> {
    match set {
        "none" => Vec::new(),
        "practice" | "dojo" | "tutorial" => vec![(HEADER, format!("header/{set}")), (SCENE, format!("scene/{set}"))],
        _ => {
            let mut files = vec![(HEADER, "header/common_0".to_string()), (SCENE, "scene/common_0".into()), (FOOTER, "footer/common_0".into())];
            files.extend((0..5).map(|i| (DANCERS + i, format!("dancers/common_0_{i}"))));
            files.extend([(CLEAR, "clear/common_0".into()), (CROWD, "crowd/common_0".into()), (THROWN, "renda/common_0".into())]);
            files
        }
    }
}

impl Backdrop {
    /// The desktop's: every file read before the play starts. One that cannot be read is left out.
    #[cfg(not(target_family = "wasm"))]
    pub fn load(set: &str) -> Backdrop {
        let mut backdrop = Backdrop::default();
        let read = std::thread::scope(|scope| {
            let threads: Vec<_> = files(set)
                .into_iter()
                .map(|(slot, name)| {
                    scope.spawn(move || {
                        let path = dir().join(format!("{name}.otanim"));
                        let read = std::fs::read(&path).with_context(|| format!("reading {}", path.display())).and_then(|bytes| Animation::read(&bytes));
                        (slot, name, read)
                    })
                })
                .collect();
            threads.into_iter().filter_map(|thread| thread.join().ok()).collect::<Vec<_>>()
        });
        for (slot, name, read) in read {
            match read {
                Ok(file) => backdrop.put(slot, file),
                Err(error) => say!("backdrop {name}: {error:#}"),
            }
        }
        backdrop
    }

    pub fn put(&mut self, slot: usize, file: Animation) {
        self.files[slot] = Some(file);
    }

    /// A play starts over: the dancers hop in again and the bands are as they were.
    pub fn restart(&mut self) {
        self.troupe = Troupe::default();
        self.thrown.clear();
    }

    /// A drumroll's hit throws one of the file's clips (StageRendaView: anywhere 375 to the sides and 15 up or down).
    pub fn throw(&mut self) {
        let Some(file) = &self.files[THROWN] else { return };
        // Any scatter does: xorshift from a fixed seed.
        let mut pick = || {
            let mut value = self.picks.max(1).wrapping_mul(0x9e37_79b9) | 1;
            value ^= value << 13;
            value ^= value >> 17;
            value ^= value << 5;
            self.picks = self.picks.wrapping_add(1);
            value >> 8
        };
        let clip = pick() as usize % file.clips.len();
        let mut spread = |by: f32| (pick() % 2001) as f32 / 1000.0 * by - by;
        self.thrown.push((clip, self.seconds, (spread(375.0), spread(15.0))));
    }

    /// Moves everything on to real time `now` and lists what stands behind the lane, back to front.
    pub fn draw(&mut self, now: f64, follow: &Follow, out: &mut Vec<Painted>) -> f32 {
        let step = (now - self.shown.replace(now).unwrap_or(now)).clamp(0.0, 1.0);
        self.seconds += step;
        let change = step as f32 / FADE;
        let shade = self.shade.get_or_insert(1.0);
        let wanted = if follow.dark { DARK } else { 1.0 };
        *shade += (wanted - *shade).clamp(-change * (1.0 - DARK), change * (1.0 - DARK));
        let shade = *shade;
        if follow.clear && self.clear_alpha <= 0.0 {
            self.clear_from = self.seconds;
        }
        self.clear_alpha = (self.clear_alpha + if follow.clear { change } else { -change }).clamp(0.0, 1.0);
        let seconds = self.seconds;

        if let Some(file) = &self.files[HEADER] {
            let has_clear = file.named("clear").next().is_some();
            // A header's clear clip runs in step with its normal one, which it covers when it is all there.
            if !has_clear || self.clear_alpha < 1.0 {
                file.named("normal").for_each(|clip| file.draw(clip, seconds, UPPER, 1.0, out));
            }
            file.named("clear").for_each(|clip| file.draw(clip, seconds, UPPER, self.clear_alpha, out));
        }
        let clear = self.files[CLEAR].as_ref();
        if let Some(file) = &self.files[SCENE]
            && (clear.is_none() || self.clear_alpha < 1.0)
        {
            file.named("normal").for_each(|clip| file.draw(clip, seconds, LOWER, 1.0, out));
        }
        if let Some(file) = clear {
            file.named("clear").for_each(|clip| file.draw(clip, seconds - self.clear_from, LOWER, self.clear_alpha, out));
        }
        if let Some(file) = &self.files[THROWN] {
            self.thrown.retain(|(clip, at, _)| seconds - at <= file.clips[*clip].len() as f64 / f64::from(file.clips[*clip].fps));
            for (clip, at, (x, y)) in &self.thrown {
                file.draw(*clip, seconds - at, Rect { x: *x, y: *y, ..SCREEN }, 1.0, out);
            }
        }
        self.troupe.follow(follow);
        // The rig's frames are pictures of their own: none is eased into the next.
        for slot in 0..5 {
            if let (Some(file), Some(frame)) = (&self.files[DANCERS + slot], self.troupe.frame_of(slot))
                && let Some(clip) = file.clips.iter().find(|clip| clip.name == "rig")
            {
                let frame = frame.min(clip.len() - 1);
                file.draw_frames(clip, frame, frame, 0.0, SCREEN, 1.0, out);
            }
        }
        if let Some(file) = &self.files[FOOTER] {
            file.named("normal").for_each(|clip| file.draw(clip, seconds, LOWER, 1.0, out));
        }
        if let Some(file) = &self.files[CROWD] {
            // Its clips count beats: up while the gauge is full, and down again once when it no longer is.
            let crowd = &mut self.crowd;
            if follow.full != crowd.full {
                (crowd.full, crowd.beats, crowd.out) = (follow.full, 0.0, true);
            } else {
                crowd.beats += step * follow.bpm / 60.0;
            }
            if let Some(clip) = file.named(if crowd.full { "full" } else { "release" }).next().filter(|_| crowd.out) {
                crowd.out = crowd.full || crowd.beats <= (file.clips[clip].len() - 1) as f64 / f64::from(file.clips[clip].fps);
                if crowd.out {
                    file.draw(clip, crowd.beats, LOWER, 1.0, out);
                }
            }
        }
        shade
    }

    /// The pictures not drawn from the start: painted once under everything, they are on the
    /// GPU before the play needs them.
    pub fn pictures(&self) -> impl Iterator<Item = Painted> {
        let dot = Rect { x: 0.0, y: 0.0, w: 1.0, h: 1.0 };
        let of = move |image: &Arc<RenderImage>, size| Painted { image: image.clone(), image_size: size, source: dot, rect: dot, alpha: 1.0 };
        self.files.iter().flatten().flat_map(move |file| {
            std::iter::once(of(&file.image, file.size)).chain(file.turned.values().map(move |turned| of(&turned.image, turned.size)))
        })
    }
}

/// The dancers (DancerTroupe.cs): one playhead of 40 frames a beat for all of them; they hop in to
/// land on a phrase and leave on one. Three open the play, a fourth comes at half the clear line
/// and the fifth with the clear.
#[derive(Default)]
struct Troupe {
    dancers: [Dancer; 5],
    active: usize,
    now: Option<f64>,
    clock: f64,
    frame: f64,
    rate: f64,
}

#[derive(Clone, Copy, Default)]
enum Dancer {
    #[default]
    Away,
    /// Lands on the playhead's frame `join`, its hop starting at `start` on the troupe's clock.
    Coming {
        start: f64,
        join: f64,
    },
    Dancing,
    /// Leaves on the playhead's frame `exit`; `start` is the clock's time then, once it has come.
    Going {
        start: Option<f64>,
        exit: f64,
    },
}

impl Troupe {
    const BEAT: f64 = 40.0;
    const PHRASE: f64 = 80.0;
    const DANCE: f64 = 80.0;
    const LEAVE: f64 = 720.0;
    const FRAMES: f64 = 800.0;
    const MOVE: f64 = 0.5;

    fn follow(&mut self, follow: &Follow) {
        let bpm = if follow.bpm.abs() > 0.0 { follow.bpm.abs() } else { 120.0 };
        self.rate = bpm / 60.0 * Self::BEAT;
        let opening = self.now.is_none();
        let elapsed = (follow.time - self.now.replace(follow.time).unwrap_or(follow.time)).max(0.0);
        if opening {
            self.frame = Self::DANCE - Self::MOVE * self.rate;
        }
        self.clock += elapsed;
        self.frame += elapsed * self.rate;
        for dancer in &mut self.dancers {
            match dancer {
                Dancer::Coming { join, .. } if self.frame >= *join => *dancer = Dancer::Dancing,
                Dancer::Going { start, exit } if self.frame >= *exit => {
                    let start = *start.get_or_insert(self.clock - (self.frame - *exit) / self.rate);
                    if self.clock - start >= Self::MOVE {
                        *dancer = Dancer::Away;
                    }
                }
                _ => {}
            }
        }
        let count = if follow.clear { 5 } else { ((2.0 * follow.gauge + 3.0) as usize).clamp(3, 5) };
        let phrase = |frame: f64| Self::DANCE + ((frame - Self::DANCE) / Self::PHRASE).ceil() * Self::PHRASE;
        while self.active < count {
            let join = phrase(self.frame + Self::MOVE * self.rate - 1e-6);
            self.dancers[self.active] = Dancer::Coming { start: self.clock + (join - self.frame) / self.rate - Self::MOVE, join };
            self.active += 1;
        }
        while self.active > count {
            self.active -= 1;
            let dancer = &mut self.dancers[self.active];
            *dancer = match *dancer {
                // Earned and lost again before it landed: it never arrives.
                Dancer::Coming { .. } => Dancer::Away,
                Dancer::Dancing => Dancer::Going { start: None, exit: phrase(self.frame) },
                other => other,
            };
        }
    }

    /// The frame of its file a dancer shows; None off the stage.
    fn frame_of(&self, slot: usize) -> Option<usize> {
        let progress = |frames: f64, start: f64| (frames * (self.clock - start) / Self::MOVE).floor();
        let frame = match self.dancers[slot] {
            Dancer::Away => return None,
            Dancer::Coming { start, .. } if self.clock < start => return None,
            Dancer::Coming { start, .. } => progress(Self::DANCE, start).min(Self::DANCE - 1.0),
            Dancer::Going { start: Some(start), .. } => Self::LEAVE + progress(Self::FRAMES - Self::LEAVE, start),
            _ => Self::DANCE + (self.frame - Self::DANCE).rem_euclid(Self::LEAVE - Self::DANCE).floor(),
        };
        (frame < Self::FRAMES).then_some(frame as usize)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn play(troupe: &mut Troupe, time: f64, gauge: f64, clear: bool) -> Vec<Option<usize>> {
        troupe.follow(&Follow { time, bpm: 120.0, clear, full: false, dark: false, gauge });
        (0..5).map(|slot| troupe.frame_of(slot)).collect()
    }

    #[test]
    fn dancers_hop_in_on_a_phrase_and_leave_on_one() {
        let mut troupe = Troupe::default();
        // Half a second's hop at 80 frames a second, landing on the dance.
        assert_eq!(play(&mut troupe, -2.0, 0.0, false), [Some(0), Some(0), Some(0), None, None]);
        assert_eq!(play(&mut troupe, -1.75, 0.0, false)[0], Some(40));
        assert_eq!(play(&mut troupe, -1.5, 0.0, false)[0], Some(80));
        // The fourth is earned now: it lands on the next phrase (a second on), hopping for the last half second of it.
        assert_eq!(play(&mut troupe, -1.4, 0.5, false)[3], None);
        assert_eq!(play(&mut troupe, -0.75, 0.5, false)[3], Some(40));
        let dancing = play(&mut troupe, 0.0, 0.5, true);
        assert!(dancing[3].is_some() && dancing[3] == dancing[0], "{dancing:?}");
        // Off again: to the phrase's end it dances on, then it goes out in half a second.
        play(&mut troupe, 0.1, 0.1, false);
        assert!(play(&mut troupe, 0.75, 0.1, false)[3].is_some_and(|frame| frame >= 720));
        assert_eq!(play(&mut troupe, 1.2, 0.1, false), [Some(296), Some(296), Some(296), None, None]);
    }

    #[test]
    fn every_stage_file_of_the_checkout_is_read() {
        for set in ["common", "practice", "dojo", "tutorial"] {
            for (_, name) in files(set) {
                let bytes = std::fs::read(dir().join(format!("{name}.otanim"))).expect(&name);
                let file = Animation::read(&bytes).unwrap_or_else(|error| panic!("{name}: {error:#}"));
                assert!(file.turned.len() < 160, "{name} needs {} turned pictures", file.turned.len());
                let mut out = Vec::new();
                file.draw(0, 0.5, SCREEN, 1.0, &mut out);
                assert!(!out.is_empty() || name.starts_with("renda") || name.starts_with("crowd"), "{name} draws nothing");
                println!("{name}: {} turned", file.turned.len());
            }
        }
    }
}

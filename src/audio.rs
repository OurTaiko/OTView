//! Sound on the desktop, through rodio: the song on a sink that is sought to the chart clock
//! and played, and the drum's and the other sounds decoded once and mixed in. `volume` 0 (--mute)
//! keeps the whole path running without a sound.

use std::fs::File;
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::time::Duration;

use anyhow::{Context, Result};
use rodio::source::Buffered;
use rodio::{Decoder, OutputStream, OutputStreamBuilder, Sink, Source};

type Effect = Buffered<Decoder<BufReader<File>>>;

pub struct Audio {
    stream: OutputStream,
    song: Option<(PathBuf, Sink)>,
    /// In the order of skin::SOUNDS.
    effects: Vec<Option<Effect>>,
    volume: f32,
    /// The song's playback rate; its pitch goes with it.
    rate: f64,
    playing: bool,
}

fn decode(path: &Path) -> Result<Decoder<BufReader<File>>> {
    let file = File::open(path).with_context(|| format!("opening {}", path.display()))?;
    Decoder::try_from(file).with_context(|| format!("decoding {}", path.display()))
}

impl Audio {
    pub fn open(song: Option<&Path>, sounds: &Path, volume: f32, rate: f64) -> Result<Audio> {
        let mut stream = OutputStreamBuilder::open_default_stream().context("opening the audio output")?;
        stream.log_on_drop(false);
        let song = match song {
            None => None,
            Some(path) => {
                let sink = Sink::connect_new(stream.mixer());
                sink.pause();
                sink.set_volume(volume);
                sink.set_speed(rate as f32);
                sink.append(decode(path)?);
                Some((path.to_path_buf(), sink))
            }
        };
        let effect = |name: &str| decode(&sounds.join(name)).map(Source::buffered).map_err(|e| eprintln!("{e:#}")).ok();
        Ok(Audio { effects: crate::skin::SOUNDS.iter().map(|name| effect(name)).collect(), stream, song, volume, rate, playing: false })
    }

    /// Keeps the song in step with the chart clock: playing from `time` while the clock runs
    /// and the audio has started (time 0), silent otherwise.
    pub fn sync(&mut self, time: f64, running: bool) {
        let Some((path, sink)) = &self.song else { return };
        if !running || time < 0.0 {
            if self.playing {
                self.stop();
            }
            return;
        }
        if self.playing {
            return;
        }
        // A song played to its end has left the sink: it is put on again.
        if sink.empty() {
            match decode(path) {
                Ok(source) => sink.append(source),
                Err(error) => eprintln!("{error:#}"),
            }
        }
        if let Err(error) = sink.try_seek(Duration::from_secs_f64(time)) {
            eprintln!("seeking the song: {error}");
        }
        sink.play();
        self.playing = true;
    }

    /// Another playback rate, from the next time the song is put in step.
    pub fn set_rate(&mut self, rate: f64) {
        self.stop();
        self.rate = rate;
        if let Some((_, sink)) = &self.song {
            sink.set_speed(rate as f32);
        }
    }

    pub fn stop(&mut self) {
        if let Some((_, sink)) = &self.song {
            sink.pause();
        }
        self.playing = false;
    }

    /// The song's own position in seconds while it plays. The sink counts the time it has played
    /// for, in which the song has gone `rate` times as far.
    pub fn position(&self) -> Option<f64> {
        self.song.as_ref().filter(|(_, sink)| self.playing && !sink.empty()).map(|(_, sink)| sink.get_pos().as_secs_f64() * self.rate)
    }

    /// Plays one of skin::SOUNDS.
    pub fn play(&self, sound: usize) {
        if let Some(effect) = &self.effects[sound] {
            self.stream.mixer().add(effect.clone().amplify(self.volume));
        }
    }

    /// A browser's audio waits for a key or a click; the desktop's does not.
    pub fn wake(&self) {}

    pub fn waiting(&self) -> bool {
        false
    }
}

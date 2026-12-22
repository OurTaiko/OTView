// Ogg Vorbis for a browser whose decodeAudioData does not read it: Safari's, on the iPhone and the
// iPad above all, where the skin's sounds and most songs would otherwise be silent. (Its WebCodecs
// say they decode Vorbis and then fail.) The decoder is libvorbis as WebAssembly, only fetched when
// a file needs it; what it gives is sample for sample what the other browsers' own decoders do.

/** From this many bytes on (a song, not a drum's sound) a file is decoded in a worker. */
const LARGE = 256 * 1024

/** Whether the bytes begin as an Ogg file does. */
export function isOgg(bytes: ArrayBuffer): boolean {
  return bytes.byteLength > 4 && new DataView(bytes).getUint32(0) === 0x4f676753
}

/** The sound of an Ogg Vorbis file, at its own sample rate; null if it is not one. */
export async function decodeOgg(bytes: ArrayBuffer): Promise<AudioBuffer | null> {
  const { OggVorbisDecoder, OggVorbisDecoderWebWorker } = await import('@wasm-audio-decoders/ogg-vorbis')
  const decoder = bytes.byteLength >= LARGE ? new OggVorbisDecoderWebWorker() : new OggVorbisDecoder()
  try {
    await decoder.ready
    const { channelData, samplesDecoded: length, sampleRate } = await decoder.decodeFile(new Uint8Array(bytes))
    if (!length || !channelData.length) return null
    const whole = new AudioBuffer({ length, numberOfChannels: channelData.length, sampleRate })
    channelData.forEach((samples, channel) => whole.copyToChannel(samples as Float32Array<ArrayBuffer>, channel))
    return whole
  } finally {
    void decoder.free()
  }
}

export function availableAudio(track) {
  return Boolean(track?.is_streamable && !track.is_stream_gated && !track.stream_conditions &&
    track.access?.stream !== false && /^[a-zA-Z0-9]{1,32}$/.test(track.id ?? ''));
}

import { describe, expect, it } from 'vitest';
import {
  getSharedEarbumpAudio,
  labelSharedEarbumpAudio,
  stopSharedEarbumpAudio,
} from './earbumpSharedAudio';

/** What GO's background player reads off the Home music (go_media_watch.js). */
describe('labelSharedEarbumpAudio', () => {
  const labels = (audio: HTMLAudioElement) => [
    audio.getAttribute('data-media-title'),
    audio.getAttribute('data-media-artist'),
  ];

  it('names the song and its artist', () => {
    const audio = getSharedEarbumpAudio()!;
    labelSharedEarbumpAudio(audio, {
      artist: 'Corvus Corax',
      id: 'earbump_song_sverker_pe5NF5sr',
      title: 'Sverker',
    });
    expect(labels(audio)).toEqual(['Sverker', 'Corvus Corax']);
  });

  it('leaves out an identifier that stands in for a missing title', () => {
    const audio = getSharedEarbumpAudio()!;
    labelSharedEarbumpAudio(audio, {
      artist: 'Someone',
      id: 'earbump_song_x',
      title: 'earbump_song_x',
    });
    expect(labels(audio)).toEqual([null, 'Someone']);
  });

  it('takes the names away when the music stops', () => {
    const audio = getSharedEarbumpAudio()!;
    audio.pause = () => {};
    audio.load = () => {};
    labelSharedEarbumpAudio(audio, { artist: 'A', id: 'x', title: 'T' });
    stopSharedEarbumpAudio(audio);
    expect(labels(audio)).toEqual([null, null]);
  });
});

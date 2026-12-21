package com.github.Qortal.qortalMobile;

import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;

import com.otaliastudios.transcoder.Transcoder;
import com.otaliastudios.transcoder.TranscoderListener;
import com.otaliastudios.transcoder.source.FilePathDataSource;
import com.otaliastudios.transcoder.strategy.DefaultAudioStrategy;
import com.otaliastudios.transcoder.strategy.RemoveTrackStrategy;

import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/**
 * A video's sound as an M4A file, for "Save the sound" in GO's long-press
 * menu. AAC sound (most videos on QDN) is copied as it is, in its original
 * quality and in a moment; other sound (Opus, Vorbis, MP3 in a WebM or MKV)
 * is turned into AAC by Android's own encoder. No ffmpeg on the phone.
 *
 * <p>Runs on a worker thread: both ways take as long as the video does to read.
 */
final class QappSoundSaver {

    /** The video has no sound to save. */
    static final class NoSound extends IOException {
        NoSound() {
            super("no-sound");
        }
    }

    interface Progress {
        /** 0 to 1. */
        void at(double fraction);
    }

    private static final String AAC = MediaFormat.MIMETYPE_AUDIO_AAC;
    private static final int BUFFER_BYTES = 1024 * 1024;
    /** A converted sound's bit rate when the video doesn't say its own. */
    private static final long CONVERTED_BIT_RATE = 160_000L;
    /** The longest a conversion may take. */
    private static final long CONVERT_TIMEOUT_MINUTES = 30;

    private QappSoundSaver() {}

    /** Writes {@code video}'s sound to {@code out} as M4A. */
    static void save(File video, File out, Progress progress) throws IOException {
        MediaExtractor extractor = new MediaExtractor();
        try {
            extractor.setDataSource(video.getAbsolutePath());
            int track = audioTrack(extractor);
            if (track < 0) throw new NoSound();
            MediaFormat format = extractor.getTrackFormat(track);
            if (AAC.equals(format.getString(MediaFormat.KEY_MIME))) {
                copyAac(extractor, track, format, out, progress);
                return;
            }
        } finally {
            extractor.release();
        }
        convert(video, out, progress);
    }

    private static int audioTrack(MediaExtractor extractor) {
        for (int i = 0; i < extractor.getTrackCount(); i++) {
            String mime = extractor.getTrackFormat(i).getString(MediaFormat.KEY_MIME);
            if (mime != null && mime.startsWith("audio/")) return i;
        }
        return -1;
    }

    /** AAC goes into an M4A as it is. */
    private static void copyAac(MediaExtractor extractor, int track, MediaFormat format, File out,
                                Progress progress) throws IOException {
        long duration = format.containsKey(MediaFormat.KEY_DURATION)
            ? format.getLong(MediaFormat.KEY_DURATION) : 0L;
        int size = format.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)
            ? Math.max(format.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE), 64 * 1024) : BUFFER_BYTES;
        extractor.selectTrack(track);
        MediaMuxer muxer = new MediaMuxer(out.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
        boolean started = false;
        try {
            int outTrack = muxer.addTrack(format);
            muxer.start();
            started = true;
            ByteBuffer buffer = ByteBuffer.allocate(size);
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            long reportedAt = 0L;
            while (true) {
                buffer.clear();
                int read = extractor.readSampleData(buffer, 0);
                if (read < 0) break;
                long time = extractor.getSampleTime();
                info.set(0, read, Math.max(0L, time), toCodecFlags(extractor.getSampleFlags()));
                muxer.writeSampleData(outTrack, buffer, info);
                if (duration > 0 && time - reportedAt > duration / 50) {
                    reportedAt = time;
                    progress.at(Math.min(1.0, (double) time / duration));
                }
                if (!extractor.advance()) break;
            }
        } catch (IllegalStateException | IllegalArgumentException e) {
            throw new IOException("copy", e);
        } finally {
            try {
                if (started) muxer.stop();
            } catch (IllegalStateException e) {
                // No sample was written: there is no file to keep.
                //noinspection ResultOfMethodCallIgnored
                out.delete();
                throw new NoSound();
            } finally {
                muxer.release();
            }
        }
        progress.at(1.0);
    }

    private static int toCodecFlags(int sampleFlags) {
        return (sampleFlags & MediaExtractor.SAMPLE_FLAG_SYNC) != 0 ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0;
    }

    /** Other sound is encoded to AAC, the video left out. */
    private static void convert(File video, File out, Progress progress) throws IOException {
        CountDownLatch done = new CountDownLatch(1);
        AtomicBoolean ok = new AtomicBoolean(false);
        AtomicReference<Throwable> error = new AtomicReference<>();
        Future<Void> future = Transcoder.into(out.getAbsolutePath())
            // Without the video's GPS location (MediaMuxer would write it).
            .addDataSource(new LocationFreeDataSource(new FilePathDataSource(video.getAbsolutePath())))
            .setVideoTrackStrategy(new RemoveTrackStrategy())
            .setAudioTrackStrategy(DefaultAudioStrategy.builder()
                .mimeType(AAC)
                .channels(DefaultAudioStrategy.CHANNELS_AS_INPUT)
                .sampleRate(DefaultAudioStrategy.SAMPLE_RATE_AS_INPUT)
                .bitRate(CONVERTED_BIT_RATE)
                .build())
            .setListener(new TranscoderListener() {
                @Override
                public void onTranscodeProgress(double fraction) {
                    progress.at(fraction);
                }

                @Override
                public void onTranscodeCompleted(int successCode) {
                    ok.set(true);
                    done.countDown();
                }

                @Override
                public void onTranscodeCanceled() {
                    done.countDown();
                }

                @Override
                public void onTranscodeFailed(Throwable exception) {
                    error.set(exception);
                    done.countDown();
                }
            })
            .transcode();
        try {
            if (!done.await(CONVERT_TIMEOUT_MINUTES, TimeUnit.MINUTES)) {
                future.cancel(true);
                throw new IOException("timeout");
            }
        } catch (InterruptedException e) {
            future.cancel(true);
            Thread.currentThread().interrupt();
            throw new IOException("cancelled", e);
        }
        if (!ok.get() || !out.isFile() || out.length() == 0) {
            //noinspection ResultOfMethodCallIgnored
            out.delete();
            Throwable cause = error.get();
            throw new IOException("convert", cause);
        }
        progress.at(1.0);
    }
}

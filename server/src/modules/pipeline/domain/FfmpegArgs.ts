import { V4L2_PIXEL_FORMAT, type Settings, type StreamProfile } from '@mobile-webcam/shared';
import type { DesktopLookSettings } from '@mobile-webcam/licensing';

export interface FfmpegTargets {
  videoDevice: string;
  platform?: 'linux' | 'darwin' | 'win32';
  /** Windows and macOS: raw NV12 on stdout, for the FrameFeed. */
  rawOutput?: boolean;
}

export interface FfmpegBuildInput {
  profile: StreamProfile;
  baseUrl: string;
  token: string;
  settings: Settings;
  targets: FfmpegTargets;
  /**
   * The size to scale to — the V4L2 device's ACTUAL format, which is not
   * always the requested resolution. Falls back to settings.resolution.
   */
  outputSize?: { width: number; height: number };
  /** Flip horizontally here (phones that cannot mirror in hardware). */
  mirror?: boolean;
  /** Colour and light applied to the output. */
  look?: DesktopLookSettings;
}

/**
 * Pure argument construction. No side effects, no I/O.
 *
 * Deliberately omits -reconnect / -reconnect_streamed: reconnection belongs to
 * the pipeline module, not ffmpeg. If both react to the same EOF they race, and
 * on a restart-requiring change ffmpeg would splice a fresh init segment with
 * different codec parameters into one continuous output — exactly the corruption
 * the reconfiguration protocol exists to prevent. docs/04 §5.1.
 */
export function buildFfmpegArgs(input: FfmpegBuildInput): string[] {
  const { profile, baseUrl, token, settings, targets } = input;
  const out = input.outputSize ?? settings.resolution;
  const args: string[] = ['-hide_banner', '-loglevel', 'warning', '-stats'];

  if (profile === 'mjpeg') {
    // ffmpeg's HTTP client waits forever on a silent socket; give up after 5 s
    // so a frozen phone becomes an exit the pipeline can recover from.
    args.push('-rw_timeout', '5000000', '-f', 'mjpeg');
  } else {
    args.push(
      '-fflags', '+genpts+nobuffer',
      '-use_wallclock_as_timestamps', '1',
      '-thread_queue_size', '1',
      '-probesize', '131072',
      '-analyzeduration', '100000',
    );
  }

  if (token) {
    args.push('-headers', `Authorization: Bearer ${token}\r\n`);
  }

  // Decoder options. They MUST come before -i: after it they apply to the
  // output and the decoder silently falls back to frame threading, which
  // holds back one frame per thread (12 on a 12-core laptop): ~400 ms of
  // delay at 30 fps, measured. Slice threading adds none.
  args.push('-threads', '4', '-thread_type', 'slice', '-flags:v', 'low_delay');

  const path = profile === 'mjpeg' ? '/stream.mjpeg' : '/stream.mp4';
  args.push('-i', `${baseUrl}${path}`);

  // --- video (camera-only, no audio) ---
  args.push('-map', '0:v:0', '-an');
  // ALWAYS scale to the configured size, for every profile.
  //
  // The V4L2 device's caps are pinned to settings.resolution. If ffmpeg emits a
  // different size, each row lands at the wrong offset and the picture shears
  // diagonally into green and magenta — it does NOT error. Scaling here makes
  // the writer match the pinned device by construction, whatever the phone
  // actually sends (a rotated frame, a mode the hardware silently substituted,
  // or a stale stream from before a resolution change).
  const filters: string[] = [];
  if (input.mirror) filters.push('hflip');
  if (settings.rotation === 90) {
    filters.push('transpose=1');
  } else if (settings.rotation === 180) {
    filters.push('vflip', 'hflip');
  } else if (settings.rotation === 270) {
    filters.push('transpose=2');
  }
  filters.push(
    `scale=${out.width}:${out.height}:force_original_aspect_ratio=decrease:flags=fast_bilinear`,
    `pad=${out.width}:${out.height}:(ow-iw)/2:(oh-ih)/2:black`,
  );
  if (input.look) filters.push(...lookFilters(input.look));
  filters.push(`format=${targets.rawOutput ? 'nv12' : V4L2_PIXEL_FORMAT.ffmpeg}`);
  // The format filter is required: V4L2 consumers reject the encoder's native
  // pixel format, and the failure shows as a black frame rather than an error.
  // It must agree with the pinned device caps or the image shears.
  args.push('-vf', filters.join(','));

  // This one is for the OUTPUT (after -i). ffmpeg gives the raw video "encoder"
  // one thread per core, and a threaded encoder only hands a frame over when the
  // next one arrives: a whole frame of delay for a plain memory copy. Measured:
  // 43 -> 5.5 ms at 30 fps, 22 -> 5.6 ms at 60 fps.
  args.push('-threads', '1');

  // Output timestamps count in 1/fps by default. Two frames that arrive close
  // together (USB, a busy phone) then get the same number and one is thrown away.
  args.push('-enc_time_base', '1:1000000');

  const platform = targets.platform ?? (process.platform as 'linux' | 'darwin' | 'win32');
  if (targets.rawOutput) {
    // One write per chunk of a frame, at once; the daemon cuts them into frames.
    args.push('-flush_packets', '1', '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1');
  } else if (platform === 'linux' || (!targets.platform && targets.videoDevice.startsWith('/dev/video'))) {
    args.push('-flush_packets', '1', '-fps_mode', 'passthrough', '-f', 'v4l2', targets.videoDevice);
  } else {
    args.push('-flush_packets', '1', '-fps_mode', 'passthrough', '-f', 'null', '-');
  }

  return args;
}

/** Contrast, saturation and colour shift (red, blue) that make up each LUT. */
const LUT_RECIPES: Record<DesktopLookSettings['lut'], { contrast: number; saturation: number; red: number; blue: number }> = {
  neutral: { contrast: 1, saturation: 1, red: 0, blue: 0 },
  kodak: { contrast: 1.1, saturation: 1.12, red: 0.08, blue: -0.06 },
  teal: { contrast: 1.08, saturation: 0.94, red: -0.06, blue: 0.08 },
  studio: { contrast: 1.12, saturation: 1.05, red: 0, blue: 0 },
  mono: { contrast: 1.12, saturation: 0, red: 0, blue: 0 },
  warm: { contrast: 1.04, saturation: 1.06, red: 0.1, blue: -0.08 },
};

/** The look as ffmpeg filters; empty when nothing differs from neutral. */
function lookFilters(look: DesktopLookSettings): string[] {
  const lut = LUT_RECIPES[look.lut] ?? LUT_RECIPES.neutral;
  const filters: string[] = [];

  const contrast = lut.contrast * (1 + look.contrast / 100);
  const saturation = Math.max(0, lut.saturation * (1 + look.saturation / 100));
  const brightness = look.studioLight ? look.keyLight / 500 : 0;
  const warmth = look.lut === 'mono' ? 0 : ((look.wbKelvin - 5200) / 1800) * 0.12;
  const red = look.lut === 'mono' ? 0 : lut.red + warmth;
  const blue = look.lut === 'mono' ? 0 : lut.blue - warmth;

  // One table per plane does it all in about 1 ms per 1080p frame. Not `eq`: it
  // needs a GPL build of ffmpeg, and the one we ship is LGPL. Not colorbalance:
  // it goes through RGB at 45 ms per frame, which cut 60 fps to 20.
  const tone = Math.abs(contrast - 1) > 0.001 || brightness > 0;
  const colour = Math.abs(saturation - 1) > 0.001 || Math.abs(red) > 0.005 || Math.abs(blue) > 0.005;
  if (tone || colour) {
    const luma = 0.2126 * red + 0.0722 * blue; // BT.709
    const u = Math.round(((blue - luma) / 1.8556) * 224);
    const v = Math.round(((red - luma) / 1.5748) * 224);
    const line = (scale: number, offset: number, low: number, high: number) =>
      `clip(val*${scale.toFixed(3)}${offset < 0 ? '-' : '+'}${Math.abs(offset).toFixed(2)}\\,${low}\\,${high})`;
    const chroma = (shift: number) => line(saturation, 128 * (1 - saturation) + shift, 16, 240);
    filters.push(`lutyuv=y=${line(contrast, 127.5 * (1 - contrast) + 255 * brightness, 0, 255)}:u=${chroma(u)}:v=${chroma(v)}`);
  }
  if (look.studioLight && look.vignette > 0) {
    filters.push(`vignette=angle=${(0.2 + (look.vignette / 100) * 0.55).toFixed(2)}`);
  }
  return filters;
}

/** Colour bars + "Reconnecting" while the phone is away, so consumers keep the device open. */
export function buildPlaceholderArgs(opts: {
  videoDevice: string;
  width: number;
  height: number;
  fps: number;
  text?: string;
  platform?: 'linux' | 'darwin' | 'win32';
}): string[] {
  const { videoDevice, width, height, fps } = opts;
  const platform = opts.platform ?? (process.platform as 'linux' | 'darwin' | 'win32');
  const text = (opts.text ?? 'Reconnecting...').replace(/[:\\']/g, '');
  const outFormat = (platform === 'linux' || videoDevice.startsWith('/dev/video'))
    ? ['-f', 'v4l2', videoDevice]
    : ['-f', 'null', '-'];
  return [
    '-hide_banner', '-loglevel', 'error',
    '-re',
    '-f', 'lavfi',
    '-i', `smptebars=size=${width}x${height}:rate=${fps}`,
    '-vf', `drawtext=text='${text}':fontcolor=white:fontsize=${Math.round(height / 12)}:` +
           `box=1:boxcolor=black@0.6:boxborderw=12:x=(w-text_w)/2:y=(h-text_h)/2,format=${V4L2_PIXEL_FORMAT.ffmpeg}`,
    ...outFormat,
  ];
}

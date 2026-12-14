import { V4L2_PIXEL_FORMAT, type Settings, type StreamProfile } from '@mobile-webcam/shared';
import type { DesktopLookSettings } from '@mobile-webcam/licensing';

export interface FfmpegTargets {
  videoDevice: string;
  platform?: 'linux' | 'darwin' | 'win32';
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
  /** Optional FPS ceiling enforced by tier gating (Free caps at 30 fps). */
  maxFps?: number;
  /** Optional Pro desktop look filter settings (LUTs, color grading, studio light). */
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
  if (input.maxFps && settings.fps > input.maxFps) {
    filters.push(`fps=${input.maxFps}`);
  }
  if (input.look) {
    const { contrast, saturation, studioLight, keyLight, vignette, lut, wbKelvin } = input.look;
    const eqParts: string[] = [];
    if (contrast !== 0) eqParts.push(`contrast=${(1 + contrast / 100).toFixed(2)}`);
    if (saturation !== 0) eqParts.push(`saturation=${Math.max(0, 1 + saturation / 100).toFixed(2)}`);
    if (studioLight && keyLight > 0) eqParts.push(`brightness=${(keyLight / 500).toFixed(3)}`);
    if (lut === 'mono') eqParts.push('saturation=0');
    if (eqParts.length > 0) filters.push(`eq=${eqParts.join(':')}`);

    const kelvinShift = (wbKelvin - 5200) / 1800;
    if (Math.abs(kelvinShift) > 0.08 || (lut !== 'neutral' && lut !== 'mono')) {
      let rs = kelvinShift * 0.12;
      let bs = -kelvinShift * 0.12;
      if (lut === 'kodak') { rs += 0.08; bs -= 0.06; }
      else if (lut === 'teal') { rs -= 0.06; bs += 0.08; }
      else if (lut === 'warm') { rs += 0.10; bs -= 0.08; }
      filters.push(`colorbalance=rs=${rs.toFixed(2)}:bs=${bs.toFixed(2)}`);
    }
    if (studioLight && vignette > 0) {
      const angle = (0.2 + (vignette / 100) * 0.55).toFixed(2);
      filters.push(`vignette=angle=${angle}`);
    }
  }
  filters.push(`format=${V4L2_PIXEL_FORMAT.ffmpeg}`);
  // The format filter is required: V4L2 consumers reject the encoder's native
  // pixel format, and the failure shows as a black frame rather than an error.
  // It must agree with the pinned device caps or the image shears.
  args.push('-vf', filters.join(','));

  const platform = targets.platform ?? (process.platform as 'linux' | 'darwin' | 'win32');
  if (platform === 'linux' || (!targets.platform && targets.videoDevice.startsWith('/dev/video'))) {
    args.push('-flush_packets', '1', '-fps_mode', 'passthrough', '-f', 'v4l2', targets.videoDevice);
  } else {
    args.push('-flush_packets', '1', '-fps_mode', 'passthrough', '-f', 'null', '-');
  }

  return args;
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

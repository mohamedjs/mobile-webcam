/* global I18N */
'use strict';
const $ = (id) => document.getElementById(id);
const $$ = (sel) => [...document.querySelectorAll(sel)];

let caps = null, settings = null, status = null, config = null, license = null, telemetry = null;
let look = null;
let savedPresets = [];
/** Requests in flight: while one runs, old server state must not repaint the controls. */
let pending = 0;
/** The slider under the user's finger is never moved by a refresh. */
let dragging = null;

// ── Language and theme ───────────────────────────────────────────────────
const store = {
  get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
let lang = store.get('lang', 'en') === 'ar' ? 'ar' : 'en';
const t = (key, vars = {}) =>
  (I18N[lang][key] ?? I18N.en[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');

function applyLang(next) {
  lang = next;
  store.set('lang', lang);
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  $('btn-lang').textContent = lang === 'ar' ? 'EN' : 'AR';
  for (const el of $$('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of $$('[data-i18n-ph]')) el.placeholder = t(el.dataset.i18nPh);
  for (const el of $$('[data-i18n-title]')) { el.title = t(el.dataset.i18nTitle); el.setAttribute('aria-label', el.title); }
  paintAll();
}
function applyTheme(theme) {
  const dark = theme === 'dark';
  document.documentElement.classList.toggle('dark', dark);
  $('icon-theme-sun').classList.toggle('hidden', !dark);
  $('icon-theme-moon').classList.toggle('hidden', dark);
  store.set('theme', theme);
}

// ── Small helpers ────────────────────────────────────────────────────────
function log(line) {
  const entry = `${new Date().toLocaleTimeString([], { hour12: false })}  ${line}`;
  $('events').textContent = `${entry}\n${$('events').textContent}`.slice(0, 20_000);
  $('events-latest').textContent = entry;
}

let toastTimer = null;
function toast(message, kind = 'warn') {
  const el = $('toast');
  el.textContent = message;
  el.className = `toast ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 6000);
  log(message);
}

/** Returns the JSON body. Throws with the server's message; 402 opens the lock view. */
async function api(method, path, body) {
  let res;
  try {
    res = await fetch(path, {
      method,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error(t('daemonDown'));
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 402) void refresh();
  if (!res.ok) throw Object.assign(new Error(data.message || res.statusText), { status: res.status });
  return data;
}

const resLabel = (h) => (h >= 2160 ? '4K' : `${h}p`);
const sameSize = (a, b) => Boolean(a && b) && a.width === b.width && a.height === b.height;
const modeFor = (size) => caps?.resolutions.find((r) => sameSize(r, size));

function chip(label, { active = false, disabled = false, title = '', onClick } = {}) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `chip${active ? ' active' : ''}`;
  b.textContent = label;
  b.disabled = disabled;
  b.setAttribute('aria-pressed', String(active));
  if (title) b.title = title;
  if (onClick) b.onclick = () => onClick(b);
  return b;
}

/** Rebuild a chip group only when it changed, so keyboard focus and clicks survive refreshes. */
function paintChips(id, items) {
  const el = $(id);
  const key = JSON.stringify([lang, items.map((i) => [i.label, i.active, i.disabled, i.title])]);
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.replaceChildren(...items.map((i) => chip(i.label, i)));
}

function paintRange(id, value, text) {
  const el = $(id);
  if (dragging !== el) el.value = String(value);
  $(`v-${id.slice(2)}`).textContent = text(Number(el.value));
  const min = Number(el.min), max = Number(el.max);
  const pct = max === min ? 0 : ((Number(el.value) - min) / (max - min)) * 100;
  const dir = lang === 'ar' ? 'to left' : 'to right';
  el.style.background = `linear-gradient(${dir}, var(--accent) ${pct}%, var(--glass-input) ${pct}%)`;
}

/** Mark a control the connected phone cannot do: visible, disabled, with the reason. */
function markSupport(id, supported, reason = 'unsupported') {
  const row = $(id);
  row.classList.toggle('unsupported', !supported);
  for (const input of row.querySelectorAll('input, button')) input.disabled = !supported;
  let note = row.querySelector('.unsupported-note');
  if (supported) { note?.remove(); return; }
  if (!note) { note = document.createElement('span'); note.className = 'unsupported-note'; row.append(note); }
  note.textContent = t(reason);
}

// ── Changing settings ────────────────────────────────────────────────────
function describe(applied) {
  if (!applied || applied.ok) return null;
  const m = applied.measured, o = applied.output;
  switch (applied.reason) {
    case 'size': return t('failSize', { w: m.width, h: m.height });
    case 'fps': return t('failFps', { fps: Math.round(m.fps) });
    case 'output_held': return t('outputHeld', { w: o.width, h: o.height });
    default: return t('failStream');
  }
}

/**
 * Send a change and show what really happened. The virtual camera keeps its
 * size while anyone has it open, our own preview included, so the preview lets
 * go of it before a change of picture format.
 */
async function patch(body, trigger) {
  if (!settings) return;
  const reformats = ['resolution', 'fps', 'lens'].some((k) => k in body);
  pending += 1;
  trigger?.classList.add('busy');
  $('picture').classList.toggle('applying', reformats || 'stabilization' in body || 'bitrate' in body);
  paintMeasured();
  const reopen = reformats && preview.release();
  try {
    if (reopen) await new Promise((r) => setTimeout(r, 250));
    const { applied, ...next } = await api('PATCH', '/api/settings', body);
    settings = next;
    if ('lens' in body) caps = await api('GET', '/api/capabilities');
    if ('bitrate' in body && config) config.autoBitrate = false;
    const problem = describe(applied);
    if (problem) toast(problem);
    else if (applied?.measured) log(t('receiving', { w: applied.measured.width, h: applied.measured.height, fps: applied.measured.fps }));
  } catch (e) {
    toast(t('changeRefused', { why: e.message }), 'error');
    settings = await api('GET', '/api/settings').catch(() => settings);
  } finally {
    pending -= 1;
    if (pending === 0) $('picture').classList.remove('applying');
    trigger?.classList.remove('busy');
    paintAll();
    if (reopen) void preview.open();
  }
}

let lookTimer = null;
/** The look is drawn by the desktop into the real output; the preview shows it from there. */
function patchLook(change) {
  look = { ...look, ...change };
  paintLook();
  clearTimeout(lookTimer);
  lookTimer = setTimeout(async () => {
    lookTimer = null;
    try { look = await api('PATCH', '/api/look', look); } catch (e) { toast(e.message, 'error'); }
    paintLook();
  }, 200);
}

// ── Painting ─────────────────────────────────────────────────────────────
const KNOWN_LENSES = [['back-ultrawide', 'lensUltra'], ['back-wide', 'lensWide'], ['back-tele', 'lensTele'], ['front', 'lensFront']];
const STABILIZATION = [['off', 'stabOff'], ['standard', 'stabStandard'], ['cinematic', 'stabCinematic']];
const LUTS = [['neutral', 'lutNeutral'], ['kodak', 'lutKodak'], ['teal', 'lutTeal'], ['studio', 'lutStudio'], ['mono', 'lutMono'], ['warm', 'lutWarm']];
const FRAME_RATES = [24, 30, 60, 120];

function paintControls() {
  const ready = Boolean(settings && caps);
  $('connect-first').classList.toggle('hidden', ready);
  for (const el of $$('[data-needs-phone]')) el.classList.toggle('hidden', !ready);
  if (!ready || pending > 0) return;
  const s = settings;

  const lensName = (l) => { const k = KNOWN_LENSES.find(([id]) => id === l.id); return k ? t(k[1]) : l.label; };
  paintChips('lens', [
    ...caps.lenses.map((l) => ({ label: lensName(l), active: l.id === s.lens, onClick: (b) => patch({ lens: l.id }, b) })),
    ...KNOWN_LENSES.filter(([id]) => !caps.lenses.some((l) => l.id === id))
      .map(([, key]) => ({ label: t(key), disabled: true, title: t('unsupported') })),
  ]);
  $('lens-note').classList.toggle('hidden', KNOWN_LENSES.every(([id]) => caps.lenses.some((l) => l.id === id)));
  $('stabilization-note').classList.toggle('hidden', STABILIZATION.every(([id]) => caps.stabilization.includes(id)));
  paintChips('resolution', caps.resolutions.map((r) => ({
    label: resLabel(r.height), active: sameSize(r, s.resolution), title: `${r.width}×${r.height}`,
    onClick: (b) => patch({ resolution: { width: r.width, height: r.height } }, b),
  })));
  const maxFps = modeFor(s.resolution)?.maxFps ?? 30;
  paintChips('fps', FRAME_RATES.filter((f) => f <= maxFps).map((f) => ({
    label: String(f), active: f === s.fps, onClick: (b) => patch({ fps: f }, b),
  })));
  paintChips('stabilization', STABILIZATION.map(([id, key]) => {
    const ok = caps.stabilization.includes(id);
    return { label: t(key), active: id === s.stabilization, disabled: !ok, title: ok ? '' : t('unsupported'), onClick: (b) => patch({ stabilization: id }, b) };
  }));
  paintRange('c-bitrate', s.bitrate, (v) => `${(v / 1e6).toFixed(0)} Mbps`);
  $('btn-auto-bitrate').classList.toggle('active', config?.autoBitrate !== false);

  const lens = caps.lenses.find((l) => l.id === s.lens);
  $('c-zoom').min = lens?.minZoom ?? 1;
  $('c-zoom').max = lens?.maxZoom ?? 8;
  paintRange('c-zoom', s.zoom, (v) => `${v.toFixed(1)}×`);
  paintChips('rotation', [0, 90, 180, 270].map((r) => ({ label: `${r}°`, active: (s.rotation ?? 0) === r, onClick: (b) => patch({ rotation: r }, b) })));
  $('c-mirror').checked = s.mirror;

  paintRange('c-ev', s.exposure.bias, (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`);
  paintChips('locks', [['focus', 'lockFocus'], ['exposure', 'lockExposure'], ['whiteBalance', 'lockWb']].map(([k, key]) => ({
    label: t(key), active: s[k].locked, onClick: (b) => patch({ [k]: { locked: !s[k].locked } }, b),
  })));
  $('c-torch').checked = s.torch;
  markSupport('row-torch', lens?.position !== 'front', 'unsupportedLens');

  $('c-blur').checked = s.blurFallback.enabled;
  paintRange('c-blur-amount', s.blurFallback.intensity, (v) => `${Math.round(v * 100)}%`);
  $('blur-detail').classList.toggle('hidden', !s.blurFallback.enabled);
  // The Android app accepts the setting but has no blur renderer.
  markSupport('row-blur', status?.device?.platform !== 'android');
}

function paintLook() {
  if (!look) return;
  paintChips('luts', LUTS.map(([id, key]) => ({ label: t(key), active: look.lut === id, onClick: () => patchLook({ lut: id }) })));
  $('c-studio').checked = look.studioLight;
  $('studio-detail').classList.toggle('hidden', !look.studioLight);
  paintRange('c-key-light', look.keyLight, (v) => `${v}%`);
  paintRange('c-vignette', look.vignette, (v) => `${v}%`);
  const signed = (v) => `${v > 0 ? '+' : ''}${v}`;
  paintRange('c-contrast', look.contrast, signed);
  paintRange('c-saturation', look.saturation, signed);
  paintRange('c-warmth', look.wbKelvin, (v) => signed(Math.round((v - 5200) / 18)));
}

const PRESETS = [
  ['presetNeutral', { lut: 'neutral', contrast: 0, saturation: 0, wbKelvin: 5200, studioLight: false }, 1080, 30],
  ['presetStudio', { lut: 'studio', contrast: 4, saturation: 5, wbKelvin: 5400, studioLight: true, keyLight: 30, vignette: 25 }, 1080, 60],
  ['presetLowLight', { lut: 'warm', contrast: 0, saturation: 5, wbKelvin: 5200, studioLight: true, keyLight: 60, vignette: 0 }, 1080, 30],
  ['presetCinema', { lut: 'kodak', contrast: 8, saturation: 5, wbKelvin: 5400, studioLight: true, keyLight: 15, vignette: 45 }, 2160, 24],
];

/** Apply a preset as far as this phone can: the nearest size and rate it has. */
async function applyPreset(presetLook, height, fps, button) {
  patchLook(presetLook);
  if (!caps) return;
  const fits = caps.resolutions.filter((r) => r.height <= height).sort((a, b) => b.height - a.height)[0] ?? caps.resolutions[0];
  const rate = FRAME_RATES.filter((f) => f <= Math.min(fps, fits.maxFps)).at(-1) ?? 30;
  if (!sameSize(fits, settings.resolution) || rate !== settings.fps) {
    await patch({ resolution: { width: fits.width, height: fits.height }, fps: rate }, button);
  }
}

function paintPresets() {
  paintChips('presets', PRESETS.map(([key, l, h, f]) => ({ label: t(key), onClick: (b) => applyPreset(l, h, f, b) })));
  const list = $('saved-presets');
  list.replaceChildren(...savedPresets.map((p) => {
    const row = document.createElement('div');
    row.className = 'saved-preset';
    const del = chip('×', { title: t('delete'), onClick: async () => {
      await api('DELETE', `/api/presets/${encodeURIComponent(p.id)}`).catch((e) => toast(e.message, 'error'));
      await loadPresets();
    } });
    row.append(chip(p.name, { onClick: (b) => applyPreset(p.look, Number(p.resolution.split('x')[1]), p.fps, b) }), del);
    return row;
  }));
}
async function loadPresets() {
  savedPresets = await api('GET', '/api/presets').catch(() => []);
  paintPresets();
}

/** What is really arriving, next to the buttons that asked for it. */
function paintMeasured() {
  const line = $('measured');
  const live = status?.state === 'STREAMING';
  const m = telemetry;
  const fresh = live && m?.input && Date.now() - m.at < 5000;
  line.textContent = pending > 0 ? t('applying')
    : fresh ? t('receiving', { w: m.input.width, h: m.input.height, fps: m.fps.toFixed(1) })
      : live ? t('waiting') : '';
  line.classList.toggle('ok', Boolean(fresh) && pending === 0);

  $('m-fps').textContent = fresh ? m.fps.toFixed(1) : '—';
  $('m-res').textContent = fresh ? `${m.input.width}×${m.input.height}` : '—';
  $('m-output').textContent = live && m?.output ? `${m.output.width}×${m.output.height}` : '—';
  $('m-bitrate').textContent = fresh ? `${(m.bitrate / 1e6).toFixed(1)} Mbps` : '—';
  $('m-thermal').textContent = live && m ? t(`heat${m.thermalState[0].toUpperCase()}${m.thermalState.slice(1)}`) : '—';
  $('m-battery').textContent = live && m?.battery != null ? `${Math.round(m.battery * 100)}%` : '—';
  $('hud-format').textContent = fresh ? `${resLabel(m.input.height)} · ${Math.round(m.fps)}` : '—';
}

const STATES = { NO_DEVICE: ['stateNoDevice', 'offline'], TUNNELING: ['stateTunneling', 'ready'], READY: ['stateReady', 'ready'], STREAMING: ['stateStreaming', 'streaming'], RECONFIGURING: ['stateReconfiguring', 'ready'] };
function paintStatus() {
  if (!status) return;
  const [key, cls] = STATES[status.state] ?? STATES.NO_DEVICE;
  $('pill-state').className = `state-pill ${cls}`;
  $('pill-state').textContent = t(key);
  $('pill-degraded').classList.toggle('hidden', !status.degraded);
  const live = status.state === 'STREAMING';
  $('device-dot').className = `status-dot ${live ? 'ok' : status.state === 'NO_DEVICE' ? 'danger' : 'warn'}`;
  $('hud-live-dot').className = `status-dot ${live ? 'live' : ''}`;
  $('hud-live-text').textContent = t(key);
  $('btn-start').disabled = live || status.state === 'NO_DEVICE';
  $('btn-stop').disabled = !live;

  const d = status.device;
  const os = d ? (d.platform === 'android' ? d.ios : `iOS ${d.ios}`) : '';
  $('device-name').textContent = d ? `${d.name} · ${os}` : t('noDevice');
  $('set-device').textContent = d ? `${d.name} · ${os}` : t('noDevice');
  const cam = status.video?.exists ? (status.video.label || status.video.path) : t('missing');
  for (const id of ['v-video', 'set-camera']) $(id).textContent = cam;
  $('set-camera-dot').className = `status-dot ${status.video?.exists ? 'ok' : 'danger'}`;
  $('set-link').textContent = status.tunnel?.open ? status.tunnel.baseUrl : t('linkWaiting');
  $('set-link-dot').className = `status-dot ${status.tunnel?.open ? 'ok' : 'warn'}`;
  $('v-url').textContent = status.streamUrl;
  preview.paint();
}

function paintAll() {
  paintStatus();
  paintControls();
  paintLook();
  paintPresets();
  paintMeasured();
  paintLicense();
}

// ── Trial, license and the lock view ─────────────────────────────────────
let licenseOpen = false;
function paintLicense() {
  if (!license) return;
  const locked = !license.unlocked;
  const days = license.trial.daysLeft;
  const trial = license.tier === 'trial';
  $('btn-trial').classList.toggle('hidden', !trial);
  $('btn-trial').textContent = days > 1 ? t('trialChip', { n: days }) : t(days === 1 ? 'trialChipOne' : 'trialChipToday');

  const view = $('license-view');
  view.classList.toggle('hidden', !(locked || (licenseOpen && trial)));
  view.classList.toggle('locked', locked);
  $('btn-license-close').classList.toggle('hidden', locked);
  $('license-title').textContent = t(locked ? 'lockedTitle' : 'trialTitle');
  $('license-sub').textContent = t(locked ? 'lockedSub' : 'trialSub');
  $('license-call').classList.toggle('hidden', !(locked && status?.state === 'STREAMING'));
  // inert: the controls behind the lock are out of reach of the keyboard too.
  $('workspace').inert = locked;
  $('topbar-actions').classList.toggle('hidden', locked);
  if (locked) { $('modal-settings').classList.add('hidden'); preview.release(); }

  const active = license.license;
  $('set-license').textContent = active ? t('licensed', { key: active.keyMasked || active.licenseId }) : $('btn-trial').textContent;
  $('btn-deactivate').classList.toggle('hidden', !active);
}

function licenseMessage(text, kind = '') {
  $('license-msg').textContent = text;
  $('license-msg').className = `license-msg ${kind}`;
}

$('license-form').onsubmit = async (e) => {
  e.preventDefault();
  const key = $('license-key').value.trim();
  if (!key) return licenseMessage(t('keyEmpty'), 'error');
  $('btn-activate').disabled = true;
  licenseMessage(t('activating'));
  try {
    license = await api('POST', '/api/license/activate', { key });
    licenseOpen = false;
    $('license-key').value = '';
    licenseMessage('');
    toast(t('activated'), 'ok');
    await refresh();
  } catch (err) {
    licenseMessage(err.message || t('keyFailed'), 'error');
  } finally {
    $('btn-activate').disabled = false;
  }
};
$('btn-buy').onclick = () => {
  window.open(license?.buyUrl, '_blank', 'noopener,noreferrer');
  licenseMessage(t('buyOpened'));
};
$('btn-trial').onclick = () => { licenseOpen = true; paintLicense(); };
$('btn-license-close').onclick = () => { licenseOpen = false; paintLicense(); };
$('btn-deactivate').onclick = async () => {
  try {
    license = await api('POST', '/api/license/deactivate', {});
    toast(t('deactivated'), 'ok');
    paintLicense();
  } catch (e) { toast(e.message, 'error'); }
};

// Windows and macOS: the frames come from the app itself. Opening the camera here
// would keep the call out (Windows gives it to one program at a time).
function feedStream() {
  return new Promise((resolve) => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const ws = new WebSocket(`ws://${location.host}/api/preview`);
    ws.binaryType = 'arraybuffer';
    let stream = null;
    ws.onmessage = ({ data }) => {
      const [width, height] = new Uint32Array(data, 0, 2);
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
      const frame = new VideoFrame(new Uint8Array(data, 16), {
        format: 'NV12', codedWidth: width, codedHeight: height, timestamp: performance.now() * 1000,
        colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false },
      });
      ctx.drawImage(frame, 0, 0);
      frame.close();
      if (stream) return;
      stream = canvas.captureStream();
      const track = stream.getVideoTracks()[0];
      const stop = track.stop.bind(track);
      track.stop = () => { ws.close(); stop(); };
      resolve(stream);
    };
    ws.onclose = () => {
      stream?.getVideoTracks()[0].onended?.();
      resolve(null);
    };
  });
}

// ── Preview: reads the virtual camera, so it shows what a call gets ──────
const preview = {
  stream: null,
  opening: false,
  missing: false,
  wanted: () => store.get('webcamo.preview', 'on') !== 'off',

  async find() {
    if (!navigator.mediaDevices?.getUserMedia) return null;
    const wanted = (status?.video?.label || 'Mobile Webcam').toLowerCase();
    const isOurs = (d) => d.kind === 'videoinput' && (d.label.toLowerCase().includes(wanted) || /webcamo|mobile webcam|fake_device/i.test(d.label));
    let devices = await navigator.mediaDevices.enumerateDevices();
    if (!devices.some((d) => d.label)) {
      const probe = await navigator.mediaDevices.getUserMedia({ video: true }).catch(() => null);
      probe?.getTracks().forEach((x) => x.stop());
      devices = await navigator.mediaDevices.enumerateDevices();
    }
    return devices.find(isOurs) ?? null;
  },

  async open() {
    if (this.stream || this.opening || !this.wanted() || status?.state !== 'STREAMING' || !license?.unlocked) return;
    this.opening = true;
    try {
      const { feed } = status.video;
      const device = feed ? null : await this.find();
      this.missing = !feed && !device;
      if (this.missing) return;
      const size = telemetry?.output ?? settings?.resolution;
      const stream = feed ? await feedStream() : await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: device.deviceId }, width: { ideal: size?.width }, height: { ideal: size?.height }, frameRate: { ideal: settings?.fps } },
      }).catch(() => null);
      // A change of format may have started while the camera was opening.
      if (!stream || pending > 0) { stream?.getTracks().forEach((x) => x.stop()); return; }
      this.stream = stream;
      stream.getVideoTracks()[0].onended = () => this.release();
      $('preview-vid').srcObject = stream;
    } finally {
      this.opening = false;
      this.paint();
    }
  },

  /** Let go of the camera. Returns whether it was open. */
  release() {
    if (!this.stream) return false;
    this.stream.getTracks().forEach((x) => x.stop());
    this.stream = null;
    $('preview-vid').srcObject = null;
    this.paint();
    return true;
  },

  paint() {
    const on = Boolean(this.stream);
    const connected = status && status.state !== 'NO_DEVICE';
    $('preview-vid').classList.toggle('hidden', !on);
    $('btn-preview-off').classList.toggle('hidden', !on);
    $('preview-off').classList.toggle('hidden', on);
    $('btn-preview').classList.toggle('hidden', !connected || (this.wanted() && !this.missing));
    const todo = I18N[lang].macCamera[status?.video?.hostState];
    $('mac-camera').textContent = todo ?? '';
    $('mac-camera').classList.toggle('hidden', !todo);
    $('apple-missing').classList.toggle('hidden', connected || !status?.appleServiceMissing);
    $('preview-title').textContent = !connected ? t('previewNoPhone') : this.missing ? t('virtualCamera') : this.wanted() ? t('waiting') : t('previewPaused');
    $('preview-note').textContent = !connected ? t('previewNoPhoneDesc') : this.missing ? t('previewNoCamera') : t('previewDesc');
  },
};
$('btn-preview').onclick = () => { store.set('webcamo.preview', 'on'); preview.paint(); void preview.open(); };
$('btn-preview-off').onclick = () => { store.set('webcamo.preview', 'off'); preview.release(); };
$('btn-grid').onclick = () => $('btn-grid').classList.toggle('active', $('thirds-grid').classList.toggle('show'));

/** Click on the picture to focus there, undoing the letterbox, rotation and mirror. */
$('viewport').addEventListener('click', (e) => {
  const vid = $('preview-vid');
  if (!settings || !preview.stream || !vid.videoWidth || e.target.closest('button, .hud-pill')) return;
  const box = $('viewport').getBoundingClientRect();
  const scale = Math.min(box.width / vid.videoWidth, box.height / vid.videoHeight);
  const px = (e.clientX - box.left - (box.width - vid.videoWidth * scale) / 2) / (vid.videoWidth * scale);
  const py = (e.clientY - box.top - (box.height - vid.videoHeight * scale) / 2) / (vid.videoHeight * scale);
  if (px < 0 || px > 1 || py < 0 || py > 1) return;
  let [x, y] = { 90: [py, 1 - px], 180: [1 - px, 1 - py], 270: [1 - py, px] }[settings.rotation] ?? [px, py];
  if (settings.mirror) x = 1 - x;
  const ret = $('focus-reticle');
  ret.style.left = `${e.clientX - box.left}px`;
  ret.style.top = `${e.clientY - box.top}px`;
  ret.classList.add('active');
  setTimeout(() => ret.classList.remove('active'), 1600);
  api('POST', '/api/actions/focus', { x, y }).catch((err) => log(err.message));
});

// ── Control bindings ─────────────────────────────────────────────────────
for (const el of $$('input[type="range"]')) {
  el.addEventListener('pointerdown', () => { dragging = el; });
  el.addEventListener('change', () => { dragging = null; });
}
addEventListener('pointerup', () => setTimeout(() => { dragging = null; }, 0));

/** Phone sliders: the number follows the finger, the phone gets the final value. */
function phoneRange(id, toPatch) {
  $(id).addEventListener('input', () => { dragging = $(id); paintControls(); });
  $(id).addEventListener('change', (e) => patch(toPatch(Number(e.target.value))));
}
phoneRange('c-bitrate', (bitrate) => ({ bitrate }));
phoneRange('c-zoom', (zoom) => ({ zoom }));
phoneRange('c-ev', (bias) => ({ exposure: { bias } }));
phoneRange('c-blur-amount', (intensity) => ({ blurFallback: { intensity } }));
for (const [id, key] of [['c-mirror', 'mirror'], ['c-torch', 'torch']]) $(id).onchange = (e) => patch({ [key]: e.target.checked });
$('c-blur').onchange = (e) => patch({ blurFallback: { enabled: e.target.checked } });
$('btn-auto-bitrate').onclick = () => patchConfig({ autoBitrate: true });

$('c-studio').onchange = (e) => patchLook({ studioLight: e.target.checked });
for (const [id, key] of [['c-key-light', 'keyLight'], ['c-vignette', 'vignette'], ['c-contrast', 'contrast'], ['c-saturation', 'saturation'], ['c-warmth', 'wbKelvin']]) {
  $(id).addEventListener('input', (e) => { look[key] = Number(e.target.value); paintLook(); });
  $(id).addEventListener('change', (e) => patchLook({ [key]: Number(e.target.value) }));
}
$('btn-reset-look').onclick = () => patchLook(PRESETS[0][1]);
$('preset-form').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('preset-name').value.trim();
  if (!name || !settings) return;
  try {
    await api('POST', '/api/presets', { name, look, resolution: `${settings.resolution.width}x${settings.resolution.height}`, fps: settings.fps });
    $('preset-name').value = '';
    await loadPresets();
  } catch (err) { toast(err.message, 'error'); }
};

for (const [id, path] of [['btn-start', '/api/stream/start'], ['btn-stop', '/api/stream/stop']]) {
  $(id).onclick = async () => {
    if (id === 'btn-stop') preview.release();
    await api('POST', path).catch((e) => toast(e.message, 'error'));
    await refresh();
  };
}
$('btn-copy-url').onclick = async () => {
  await navigator.clipboard.writeText($('v-url').textContent).catch(() => {});
  $('btn-copy-url').textContent = t('copied');
  setTimeout(() => { $('btn-copy-url').textContent = t('copy'); }, 1200);
};

// Sections remember whether they are open.
for (const d of $$('details[data-section]')) {
  const key = `webcamo.section.${d.dataset.section}`;
  const saved = store.get(key, null);
  if (saved !== null) d.open = saved === '1';
  d.addEventListener('toggle', () => store.set(key, d.open ? '1' : '0'));
}

// ── Settings sheet ───────────────────────────────────────────────────────
async function loadConfig() {
  config = await api('GET', '/api/config').catch(() => config);
  if (!config) return;
  $('cfg-token').value = config.token ?? '';
  $('cfg-autostart').checked = config.autoStart;
  $('cfg-direct').checked = config.directMode;
  $('cfg-loglevel').value = config.logLevel;
}
async function patchConfig(body) {
  pending += 1;
  try { config = await api('PATCH', '/api/config', body); } catch (e) { toast(e.message, 'error'); } finally { pending -= 1; }
  await refresh();
}
const openSettings = () => { void loadConfig(); $('modal-settings').classList.remove('hidden'); };
const closeSettings = () => $('modal-settings').classList.add('hidden');
$('btn-settings').onclick = openSettings;
$('btn-devices').onclick = openSettings;
$('btn-close-settings').onclick = closeSettings;
$('btn-save-token').onclick = () => patchConfig({ token: $('cfg-token').value.trim() });
$('cfg-autostart').onchange = (e) => patchConfig({ autoStart: e.target.checked });
$('cfg-direct').onchange = (e) => patchConfig({ directMode: e.target.checked });
$('cfg-loglevel').onchange = (e) => patchConfig({ logLevel: e.target.value });
$('modal-settings').addEventListener('click', (e) => { if (e.target.id === 'modal-settings') closeSettings(); });
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  closeSettings();
  licenseOpen = false;
  paintLicense();
});
$('events-toggle').onclick = () => {
  const hidden = $('events').classList.toggle('hidden');
  $('events-caret').textContent = t(hidden ? 'expand' : 'collapse');
};
$('btn-lang').onclick = () => applyLang(lang === 'ar' ? 'en' : 'ar');
$('btn-theme').onclick = () => applyTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark');

// ── Keeping up with the daemon ───────────────────────────────────────────
async function refresh() {
  try {
    status = await api('GET', '/api/status');
  } catch { return; }
  license = status.license;
  if (status.state === 'NO_DEVICE' || status.state === 'TUNNELING') {
    // The next phone may be a different one: never keep the old one's options.
    caps = null;
    settings = null;
    telemetry = null;
    preview.release();
  } else if (pending === 0) {
    const [c, s, m] = await Promise.all([
      caps ?? api('GET', '/api/capabilities').catch(() => null),
      api('GET', '/api/settings').catch(() => null),
      api('GET', '/api/telemetry').catch(() => null),
    ]);
    if (pending === 0) { caps = c; settings = s; }
    telemetry = m?.latest ?? null;
  }
  if (!lookTimer && dragging === null) look = await api('GET', '/api/look').catch(() => look);
  paintStatus();
  paintControls();
  paintLook();
  paintMeasured();
  paintLicense();
  if (status.state === 'STREAMING' && pending === 0) void preview.open();
}

function connectEvents() {
  const ws = new WebSocket(`ws://${location.host}/api/ws`);
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === 'telemetry') { telemetry = m.sample; paintMeasured(); return; }
    if (m.type === 'error') toast(m.message, 'error');
    else if (m.type === 'degraded') toast(`${t('degraded')}: ${m.action}`);
    if (m.type === 'settings') caps = pending > 0 ? caps : null; // the lens may have changed on the phone
    void refresh();
  };
  ws.onclose = () => setTimeout(connectEvents, 1500);
}

applyTheme(store.get('theme', 'dark'));
applyLang(lang);
void loadConfig();
void loadPresets();
void refresh();
connectEvents();
setInterval(refresh, 1000);

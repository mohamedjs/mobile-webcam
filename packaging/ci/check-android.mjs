// Drives the dashboard API against a connected Android phone and compares what
// arrives with what was asked for. Also works by hand with a real phone.
import assert from 'node:assert/strict';

const base = 'http://127.0.0.1:47800';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (p) => (await fetch(base + p)).json();
const patch = async (body) => {
  const r = await fetch(`${base}/api/settings`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, ...(await r.json()) };
};

let status = {};
for (let i = 0; i < 90 && status.state !== 'STREAMING'; i++) {
  await sleep(1000);
  status = await get('/api/status').catch(() => ({}));
}
assert.equal(status.state, 'STREAMING', JSON.stringify(status));
console.log('phone:', status.device);
const caps = await get('/api/capabilities');
console.log('capabilities:', JSON.stringify(caps));
assert.ok(caps.lenses.length > 0 && caps.resolutions.length > 0);

const failures = [];
const { width, height, maxFps } = caps.resolutions[0];
const other = caps.resolutions[1];
const changes = [
  { resolution: { width, height }, fps: Math.min(30, maxFps) },
  ...(maxFps >= 24 ? [{ fps: 24 }] : []),
  ...(maxFps >= 60 ? [{ fps: 60 }] : []),
  ...(other ? [{ resolution: { width: other.width, height: other.height }, fps: Math.min(30, other.maxFps) }] : []),
  ...caps.lenses.map((l) => ({ lens: l.id })),
];
for (const change of changes) {
  const r = await patch(change);
  const { applied } = r;
  console.log(JSON.stringify(change), '->', r.status, JSON.stringify(applied ?? r));
  if (r.status !== 200) failures.push([change, r]);
  else if (applied && applied.reason && applied.reason !== 'output_held') {
    // A software encoder on a busy machine may miss the rate, never the size.
    if (applied.reason !== 'fps' || process.env.STRICT_FPS) failures.push([change, applied]);
  }
}
for (const live of [{ zoom: 1.5 }, { exposure: { bias: 1 } }, { focus: { locked: true } }, { exposure: { locked: true } }, { focus: { locked: false }, exposure: { locked: false, bias: 0 }, zoom: 1 }]) {
  const r = await patch(live);
  console.log(JSON.stringify(live), '->', r.status);
  if (r.status !== 200) failures.push([live, r]);
}
await sleep(3000);
const t = (await get('/api/telemetry')).latest;
console.log('telemetry:', JSON.stringify(t));
assert.ok(t.fps > 5 && Date.now() - t.at < 3000, 'still streaming after all changes');
assert.deepEqual(failures, []);

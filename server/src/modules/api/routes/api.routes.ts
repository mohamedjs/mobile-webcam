import type { FastifyInstance } from 'fastify';
import { SettingsPatchSchema } from '@mobile-webcam/shared';
import type { DesktopLookSettings } from '@mobile-webcam/licensing';
import { AppError } from '../../../kernel/errors/AppError.js';
import type { ApiDeps } from '../index.js';

export async function registerApiRoutes(app: FastifyInstance, deps: ApiDeps): Promise<void> {
  const { config, control, pipeline, telemetry, discovery, video, licensing, tunnel } = deps;

  app.get('/api/status', async () => ({
    state: pipeline.state,
    degraded: pipeline.degraded,
    profile: pipeline.profile,
    directMode: config.current.directMode,
    device: discovery.device,
    tunnel: { open: tunnel.isOpen, baseUrl: tunnel.baseUrl },
    video: { path: video.path, label: await video.label(), exists: await video.exists() },
    streamUrl: `${tunnel.baseUrl}/stream.mp4`,
    license: licensing.getStatus(),
  }));

  app.get('/api/capabilities', async (_req, reply) => {
    const caps = control.capabilities;
    if (!caps) return reply.code(503).send({ error: 'device_not_found', message: 'Phone not ready' });
    return caps;
  });

  app.get('/api/settings', async (_req, reply) => {
    const s = control.settings;
    if (!s) return reply.code(503).send({ error: 'device_not_found', message: 'Phone not ready' });
    return s;
  });

  app.patch('/api/settings', async (req, reply) => {
    const parsed = SettingsPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return reply.code(400).send({
        error: 'invalid_setting',
        message: issue?.message ?? 'Invalid settings patch',
        field: issue?.path.join('.') ?? undefined,
      });
    }
    try {
      await pipeline.applySettings(parsed.data);
      return control.settings;
    } catch (e) {
      if (AppError.is(e)) {
        const status = e.code === 'pro_required' ? 402 : 400;
        return reply.code(status).send(e.toWire());
      }
      throw e;
    }
  });

  app.post('/api/stream/start', async (_req, reply) => {
    try {
      await pipeline.start();
      return { state: pipeline.state };
    } catch (e) {
      if (AppError.is(e)) return reply.code(409).send(e.toWire());
      throw e;
    }
  });

  app.post('/api/stream/stop', async () => {
    await pipeline.stop();
    return { state: pipeline.state };
  });

  app.post<{ Body: { x: number; y: number } }>('/api/actions/focus', async (req, reply) => {
    const { x, y } = req.body ?? {};
    if (typeof x !== 'number' || typeof y !== 'number') {
      return reply.code(400).send({ error: 'invalid_setting', message: 'x and y are required' });
    }
    await control.client.focusAt(x, y);
    return reply.code(204).send();
  });

  app.get('/api/telemetry', async () => ({
    latest: telemetry.latest,
    samples: telemetry.samples,
  }));

  app.patch<{ Body: Record<string, unknown> }>('/api/config', async (req) => {
    const allowed = ['autoStart', 'forceMjpeg', 'directMode', 'logLevel', 'token'] as const;
    const patch: Record<string, unknown> = {};
    for (const k of allowed) if (k in (req.body ?? {})) patch[k] = req.body[k];
    return config.update(patch);
  });

  app.get('/api/config', async () => config.current);

  // ── Licensing, 7-day Pro Trial, 10s Preview & Presets ──────────────────

  app.get('/api/license', async () => licensing.getStatus());

  app.post<{ Body: { key?: string } }>('/api/license/activate', async (req, reply) => {
    try {
      const status = await licensing.activate(String(req.body?.key ?? ''));
      return status;
    } catch (e) {
      if (AppError.is(e)) {
        const code = e.code === 'unauthorized' ? 403 : 400;
        return reply.code(code).send(e.toWire());
      }
      throw e;
    }
  });

  app.post<{ Body: { forceLocal?: boolean } }>('/api/license/deactivate', async (req, reply) => {
    try {
      return await licensing.deactivate({ forceLocal: Boolean(req.body?.forceLocal) });
    } catch (e) {
      if (AppError.is(e)) return reply.code(400).send(e.toWire());
      throw e;
    }
  });

  app.post<{ Body: { feature?: string } }>('/api/license/preview/start', async (req) => {
    return licensing.startPreview(String(req.body?.feature ?? 'Pro Controls'));
  });

  app.post('/api/license/preview/end', async () => licensing.endPreview());

  app.post('/api/license/trial-prompt-dismiss', async () => licensing.markExpiryPromptShown());

  app.get('/api/look', async () => licensing.look);

  app.patch<{ Body: Partial<DesktopLookSettings> }>('/api/look', async (req, reply) => {
    try {
      return licensing.updateLook(req.body ?? {});
    } catch (e) {
      if (AppError.is(e)) return reply.code(e.code === 'pro_required' ? 402 : 400).send(e.toWire());
      throw e;
    }
  });

  app.get('/api/presets', async () => licensing.listPresets());

  app.post<{ Body: { name?: string; look?: DesktopLookSettings; resolution?: string; fps?: number } }>(
    '/api/presets',
    async (req, reply) => {
      try {
        const body = req.body ?? {};
        return licensing.savePreset({
          name: String(body.name ?? 'Custom Preset'),
          look: body.look ?? licensing.look,
          resolution: String(body.resolution ?? '1920x1080'),
          fps: Number(body.fps ?? 30),
        });
      } catch (e) {
        if (AppError.is(e)) return reply.code(e.code === 'pro_required' ? 402 : 400).send(e.toWire());
        throw e;
      }
    },
  );

  app.delete<{ Params: { id: string } }>('/api/presets/:id', async (req) => ({
    deleted: licensing.deletePreset(req.params.id),
  }));
}

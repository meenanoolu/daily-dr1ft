import { Hono } from 'hono';
import { telemetry } from '@devvit/analytics/server/reddit';

export const telemetryRoutes = new Hono();

telemetryRoutes.post('/journey/start', async (c) => {
  try {
    const response = await telemetry.startJourney();
    return c.json(response);
  } catch {
    return c.json({ journeyId: '' });
  }
});

telemetryRoutes.post('/journey/progress', async (c) => {
  try {
    const body = (await c.req.json()) as {
      journeyId?: string;
      progress?: number;
      action?: string;
      actionDetails?: string;
    };
    const response = await telemetry.journeyProgress({
      journeyId: body.journeyId ?? '',
      progress: Number(body.progress) || 0,
      ...(body.action !== undefined ? { action: body.action } : {}),
      ...(body.actionDetails !== undefined ? { actionDetails: body.actionDetails } : {}),
    });
    return c.json(response);
  } catch {
    return c.json({ ok: false });
  }
});

telemetryRoutes.post('/journey/interaction', async (c) => {
  try {
    const body = (await c.req.json()) as {
      journeyId?: string;
      action?: string;
      actionDetails?: string;
    };
    const response = await telemetry.journeyInteraction({
      journeyId: body.journeyId ?? '',
      action: body.action ?? '',
      actionDetails: body.actionDetails ?? '',
    });
    return c.json(response);
  } catch {
    return c.json({ ok: false });
  }
});

telemetryRoutes.post('/journey/end', async (c) => {
  try {
    const body = (await c.req.json()) as {
      journeyId?: string;
      complete?: boolean;
      game?: { win?: boolean; score?: number };
    };
    const response = await telemetry.endJourney({
      journeyId: body.journeyId ?? '',
      complete: Boolean(body.complete),
      ...(body.game !== undefined
        ? {
            game: {
              win: Boolean(body.game.win),
              score: Number(body.game.score) || 0,
            },
          }
        : {}),
    });
    return c.json(response);
  } catch {
    return c.json({ ok: false });
  }
});

telemetryRoutes.post('/journey/app-ready', async (c) => {
  try {
    const response = await telemetry.appReady();
    return c.json(response);
  } catch {
    return c.json({ ok: false });
  }
});
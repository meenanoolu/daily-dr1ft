import { Hono } from 'hono';
import { redis } from '@devvit/web/server';
import { createPost } from '../core/post';
import type { HazardType } from '../../shared/types/game';

export const triggers = new Hono();

const COMMAND_MAP: Record<string, { hazard: HazardType; label: string }> = {
  '!trucks': { hazard: 'trucks', label: 'Semi-Truck Convoy' },
  '!fog': { hazard: 'fog', label: 'Midnight Fog' },
  '!fast': { hazard: 'fast', label: 'Speed Trap' },
  '!cones': { hazard: 'cones', label: 'Roadwork Chicane' },
  '!ice': { hazard: 'ice', label: 'Black Ice Drift' },
};

triggers.post('/on-app-install', async (c) => {
  try {
    const post = await createPost();
    return c.json({ status: 'ok', postId: post.id });
  } catch (error) {
    console.error('on-app-install error:', error);
    return c.json({ status: 'error' }, 500);
  }
});

triggers.post('/on-comment-create', async (c) => {
  try {
    const payload = await c.req.json();
    const commentId: string | undefined = payload?.comment?.id;
    const postId: string | undefined = payload?.post?.id;
    const body: string = (payload?.comment?.body ?? '').toLowerCase();
    const author: string = payload?.author?.name ?? 'redditor';

    if (!commentId || !postId || author === 'daily-dr1ft') {
      return c.json({ status: 'ignored' });
    }

    // Idempotency guard (onCommentCreate can fire more than once)
    const dedupeKey = `processed:comment:${commentId}`;
    const alreadyProcessed = await redis.get(dedupeKey);
    if (alreadyProcessed) {
      return c.json({ status: 'duplicate' });
    }
    await redis.set(dedupeKey, '1');

    // Find the first matching !command in the comment
    const matchedKey = Object.keys(COMMAND_MAP).find((cmd) => body.includes(cmd));
    if (!matchedKey) {
      return c.json({ status: 'no-command' });
    }

    const mutation = {
      ...COMMAND_MAP[matchedKey],
      addedBy: author,
      commentId,
      createdAt: Date.now(),
    };

    // Store up to the latest 3 community mutations for sectors 2, 3, and 4
    const listKey = `post:${postId}:mutations`;
    const existingRaw = await redis.get(listKey);
    const existing = existingRaw ? JSON.parse(existingRaw) : [];
    const updated = [mutation, ...existing].slice(0, 3);

    await redis.set(listKey, JSON.stringify(updated));
    return c.json({ status: 'applied', mutation });
  } catch (error) {
    console.error('on-comment-create error:', error);
    return c.json({ status: 'error' }, 500);
  }
});
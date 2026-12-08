import { Hono } from 'hono';
import { reddit, redis } from '@devvit/web/server';
import { createPost } from '../core/post';
import {
  COMMAND_HAZARD,
  HAZARD_ICON,
  HAZARD_LABEL,
} from '../../shared/hazards';
import type { HazardType } from '../../shared/types/game';

export const triggers = new Hono();

const APP_USERNAME = 'daily-dr1ft';
const MAX_MUTATIONS = 3;
/** Command at the start of the comment or after whitespace, ended by whitespace, punctuation, or the end. */
const COMMAND_PATTERN =
  /(?:^|\s)(!trucks|!fog|!fast|!cones|!ice)(?=$|[\s.,!?;:])/;

type StoredMutation = {
  hazard: HazardType;
  label: string;
  addedBy: string;
  commentId: string;
  createdAt: number;
};

function utcDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Reply under the commenter's comment. Failures never block the mutation. */
async function replyTo(commentId: string, text: string): Promise<void> {
  try {
    await reddit.submitComment({ id: commentId as `t1_${string}`, text });
  } catch (error) {
    console.error('reply error:', error);
  }
}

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

    if (!commentId || !postId || author === APP_USERNAME) {
      return c.json({ status: 'ignored' });
    }

    // Never react to the stored pinned score thread comment (it lists every command).
    const pinnedCommentId = await redis.get(`post:${postId}:pinnedCommentId`);
    if (pinnedCommentId && pinnedCommentId === commentId) {
      return c.json({ status: 'ignored' });
    }

    // Idempotency guard (onCommentCreate can fire more than once)
    const dedupeKey = `processed:comment:${commentId}`;
    const alreadyProcessed = await redis.get(dedupeKey);
    if (alreadyProcessed) {
      return c.json({ status: 'duplicate' });
    }
    await redis.set(dedupeKey, '1');

    const match = COMMAND_PATTERN.exec(body);
    if (!match) {
      return c.json({ status: 'no-command' });
    }

    // Only Daily Dr1ft posts from today's road can be mutated.
    const postDateKey = await redis.get(`post:${postId}:dateKey`);
    if (!postDateKey) {
      return c.json({ status: 'not-a-daily-post' });
    }
    if (postDateKey !== utcDateKey()) {
      return c.json({ status: 'stale-post' });
    }

    const hazard = COMMAND_HAZARD[match[1]!]!;
    const label = HAZARD_LABEL[hazard];
    const icon = HAZARD_ICON[hazard];

    // Skip if this hazard is already live so the road cannot fill with three of the same type.
    const listKey = `post:${postId}:mutations`;
    const existingRaw = await redis.get(listKey);
    let existing: StoredMutation[] = [];
    if (existingRaw) {
      try {
        const parsed: unknown = JSON.parse(existingRaw);
        if (Array.isArray(parsed)) existing = parsed as StoredMutation[];
      } catch {
        existing = [];
      }
    }
    if (existing.some((item) => item.hazard === hazard)) {
      await replyTo(
        commentId,
        `⚠️ ${label} is already active on today's road.`
      );
      return c.json({ status: 'already_active', hazard });
    }

    const mutation: StoredMutation = {
      hazard,
      label,
      addedBy: author,
      commentId,
      createdAt: Date.now(),
    };

    // Newest mutation lands in Sector 3; older ones shift toward Sector 5.
    const updated = [mutation, ...existing].slice(0, MAX_MUTATIONS);
    await redis.set(listKey, JSON.stringify(updated));

    await replyTo(commentId, `${icon} u/${author} added ${label} to Sector 3!`);
    return c.json({ status: 'applied', mutation });
  } catch (error) {
    console.error('on-comment-create error:', error);
    return c.json({ status: 'error' }, 500);
  }
});

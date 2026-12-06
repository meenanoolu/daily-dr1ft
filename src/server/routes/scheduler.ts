import { Hono } from 'hono';
import { createPost } from '../core/post';

export const schedulerRoutes = new Hono();

schedulerRoutes.post('/daily-post', async (c) => {
  try {
    const post = await createPost();
    return c.json({ status: 'ok', postId: post.id });
  } catch (error) {
    console.error('Scheduler daily-post error:', error);
    return c.json({ status: 'error', message: 'Failed to create daily post' }, 500);
  }
});
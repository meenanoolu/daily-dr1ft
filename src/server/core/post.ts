import { reddit, redis } from '@devvit/web/server';
import { getDailyRule } from '../../shared/dailyRule';
import { recordArchive } from './profile';

export function getUtcDateKey(): string {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
}

export const createPost = async () => {
  const dateKey = getUtcDateKey();

  const post = await reddit.submitCustomPost({
    title: `Daily Dr1ft • ${dateKey}`,
  });

  // Store the day first so comment triggers can recognise this as a daily post.
  await redis.set(`post:${post.id}:dateKey`, dateKey);

  // Create one pinned comment so all player score shares post as child replies
  const pinned = await reddit.submitComment({
    id: post.id,
    text:
      `**🏁 Daily Dr1ft (${dateKey}) — Score Thread & Road Mutators**\n\n` +
      `• Share your run from the end screen to post your score card here.\n` +
      `• **Mutate today's road:** Comment \`!trucks\`, \`!fog\`, \`!fast\`, \`!cones\`, or \`!ice\` anywhere on this post to inject a live hazard sector with your username!`,
  });

  await pinned.distinguish(true);

  await redis.set(`post:${post.id}:pinnedCommentId`, pinned.id);

  // Index the post for the in-game Archive. Never block post creation on it.
  try {
    await recordArchive({
      dateKey,
      postId: post.id,
      url: `https://www.reddit.com${post.permalink}`,
      title: post.title,
      modifier: getDailyRule(dateKey).name,
    });
  } catch (error) {
    console.error('archive record error:', error);
  }

  return post;
};

/** A Reddit post fullname such as `t3_abc123`. */
export type PostId = `t3_${string}`;

export function isPostId(value: string): value is PostId {
  return value.startsWith('t3_') && value.length > 3;
}

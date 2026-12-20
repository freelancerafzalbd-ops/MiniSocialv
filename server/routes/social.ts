import { Router } from 'express';
import { db, runInTransaction } from '../db.ts';
import { optionalAuth, requireAuth } from '../middleware/auth.ts';
import { createUploader, getClientIp, nowIso, rateLimit, sanitizeText } from '../security.ts';
import { evaluateSocialEngagementReward } from '../services/ledger.ts';

const router = Router();
const postUpload = createUploader('posts', 25, true);
const storyUpload = createUploader('stories', 25, true);
const avatarUpload = createUploader('avatars', 5, false);

// Upload / update avatar
router.post('/profile/avatar', requireAuth, avatarUpload.single('avatar'), (req, res) => {
  if (!req.file) {
    res.status(400).json({ success: false, message: 'Please upload a valid image file.' });
    return;
  }
  const url = `/uploads/avatars/${req.file.filename}`;
  db.prepare(`
    INSERT INTO user_profiles (user_id, avatar_url, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET avatar_url = excluded.avatar_url, updated_at = excluded.updated_at
  `).run(req.authUser!.id, url, nowIso());
  res.json({ success: true, data: { avatar_url: url } });
});

// Active 24-hour stories
router.get('/social/stories', optionalAuth, (req, res) => {
  const viewerId = req.authUser?.id || 0;
  const rows = db.prepare(`
    SELECT s.id, s.user_id, s.media_type, s.media_url, s.caption, s.views_count, s.reactions_count,
           s.expires_at, s.created_at, u.name as author_name, u.username as author_username,
           p.avatar_url as author_avatar, COALESCE(p.is_verified, 0) as author_verified,
           CASE WHEN sv.id IS NOT NULL THEN 1 ELSE 0 END as viewed_by_me,
           sv.reaction as my_reaction
    FROM stories s
    JOIN users u ON u.id = s.user_id
    LEFT JOIN user_profiles p ON p.user_id = u.id
    LEFT JOIN story_views sv ON sv.story_id = s.id AND sv.user_id = ?
    WHERE s.status = 'active' AND s.expires_at > ?
    ORDER BY s.created_at DESC
    LIMIT 40
  `).all(viewerId, nowIso());
  res.json({ success: true, data: rows });
});

// Create story (real uploaded image/video, expires in 24h)
router.post('/social/stories', requireAuth, rateLimit('story_create', 15, 10 * 60 * 1000), storyUpload.single('media'), (req, res) => {
  if (!req.file) {
    res.status(400).json({ success: false, message: 'Image or video file is required.' });
    return;
  }
  const caption = sanitizeText(req.body?.caption, 200);
  const mediaType = req.file.mimetype.startsWith('video/') ? 'video' : 'image';
  const url = `/uploads/stories/${req.file.filename}`;
  const ts = nowIso();
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  const ins = db.prepare(`
    INSERT INTO stories (user_id, media_type, media_url, caption, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(req.authUser!.id, mediaType, url, caption, expiresAt, ts);

  res.status(201).json({
    success: true,
    message: 'Story published for 24 hours.',
    data: { id: Number(ins.lastInsertRowid), media_type: mediaType, media_url: url, caption, expires_at: expiresAt },
  });
});

// Track story view / optional reaction
router.post('/social/stories/:id/view', requireAuth, (req, res) => {
  const storyId = Number(req.params.id);
  const reaction = sanitizeText(req.body?.reaction, 16);
  const validReactions = ['heart', 'fire', 'clap', 'smile', ''];
  const safeReaction = validReactions.includes(reaction) && reaction ? reaction : null;

  const story = db.prepare(`SELECT id FROM stories WHERE id = ? AND status = 'active'`).get(storyId);
  if (!story) {
    res.status(404).json({ success: false, message: 'Story not found.' });
    return;
  }

  runInTransaction(() => {
    const existing = db.prepare(`SELECT id, reaction FROM story_views WHERE story_id = ? AND user_id = ?`).get(storyId, req.authUser!.id) as
      | { id: number; reaction: string | null }
      | undefined;
    if (!existing) {
      db.prepare(`INSERT INTO story_views (story_id, user_id, reaction, viewed_at) VALUES (?, ?, ?, ?)`).run(
        storyId,
        req.authUser!.id,
        safeReaction,
        nowIso()
      );
      db.prepare(`UPDATE stories SET views_count = views_count + 1, reactions_count = reactions_count + ? WHERE id = ?`).run(
        safeReaction ? 1 : 0,
        storyId
      );
    } else if (safeReaction && !existing.reaction) {
      db.prepare(`UPDATE story_views SET reaction = ? WHERE id = ?`).run(safeReaction, existing.id);
      db.prepare(`UPDATE stories SET reactions_count = reactions_count + 1 WHERE id = ?`).run(storyId);
    } else if (safeReaction && existing.reaction !== safeReaction) {
      db.prepare(`UPDATE story_views SET reaction = ? WHERE id = ?`).run(safeReaction, existing.id);
    }
  });

  res.json({ success: true });
});

// Social feed posts
router.get('/social/posts', optionalAuth, (req, res) => {
  const viewerId = req.authUser?.id || 0;
  const scope = sanitizeText(req.query.scope, 20);
  const authorUsername = sanitizeText(req.query.username, 32).toLowerCase();
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
  const offset = Math.max(0, Number(req.query.offset) || 0);

  let where = `p.status = 'active'`;
  const args: Array<string | number> = [viewerId, viewerId];

  if (authorUsername) {
    where += ` AND LOWER(u.username) = ?`;
    args.push(authorUsername);
  } else if (scope === 'following' && viewerId > 0) {
    where += ` AND (p.user_id = ? OR p.user_id IN (SELECT following_id FROM follows WHERE follower_id = ?))`;
    args.push(viewerId, viewerId);
  }

  args.push(limit, offset);

  const posts = db.prepare(`
    SELECT p.id, p.user_id, p.content, p.post_type, p.visibility, p.likes_count, p.comments_count, p.shares_count, p.created_at,
           u.name as author_name, u.username as author_username, u.level as author_level,
           pr.avatar_url as author_avatar, COALESCE(pr.is_verified, 0) as author_verified,
           CASE WHEN l.id IS NOT NULL THEN 1 ELSE 0 END as liked_by_me,
           CASE WHEN sh.id IS NOT NULL THEN 1 ELSE 0 END as shared_by_me
    FROM posts p
    JOIN users u ON u.id = p.user_id
    LEFT JOIN user_profiles pr ON pr.user_id = u.id
    LEFT JOIN likes l ON l.post_id = p.id AND l.user_id = ?
    LEFT JOIN shares sh ON sh.post_id = p.id AND sh.user_id = ?
    WHERE ${where}
    ORDER BY p.created_at DESC
    LIMIT ? OFFSET ?
  `).all(...args) as Array<Record<string, unknown> & { id: number }>;

  const mediaStmt = db.prepare(`SELECT id, media_type, url, mime_type, size_bytes, sort_order FROM post_media WHERE post_id = ? ORDER BY sort_order ASC`);
  const enriched = posts.map((post) => ({
    ...post,
    media: mediaStmt.all(post.id),
  }));

  res.json({ success: true, data: enriched });
});

// Create post (text + optional multiple images/videos)
router.post('/social/posts', requireAuth, rateLimit('post_create', 20, 10 * 60 * 1000), postUpload.array('media', 6), (req, res) => {
  const content = sanitizeText(req.body?.content, 3000);
  const visibility = req.body?.visibility === 'followers' ? 'followers' : 'public';
  const files = (req.files as Express.Multer.File[]) || [];

  if (!content && files.length === 0) {
    res.status(400).json({ success: false, message: 'Post text or at least one media file is required.' });
    return;
  }

  let postType: 'text' | 'image' | 'video' | 'mixed' = 'text';
  const hasImg = files.some((f) => f.mimetype.startsWith('image/'));
  const hasVid = files.some((f) => f.mimetype.startsWith('video/'));
  if (hasImg && hasVid) postType = 'mixed';
  else if (hasVid) postType = 'video';
  else if (hasImg) postType = 'image';

  const ts = nowIso();
  const postId = runInTransaction(() => {
    const ins = db.prepare(`
      INSERT INTO posts (user_id, content, post_type, visibility, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'active', ?, ?)
    `).run(req.authUser!.id, content, postType, visibility, ts, ts);
    const pid = Number(ins.lastInsertRowid);

    const mediaIns = db.prepare(`
      INSERT INTO post_media (post_id, media_type, url, mime_type, size_bytes, sort_order)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    files.forEach((file, idx) => {
      const mType = file.mimetype.startsWith('video/') ? 'video' : 'image';
      mediaIns.run(pid, mType, `/uploads/posts/${file.filename}`, file.mimetype, file.size, idx);
    });
    return pid;
  });

  const media = db.prepare(`SELECT id, media_type, url, mime_type, size_bytes, sort_order FROM post_media WHERE post_id = ? ORDER BY sort_order ASC`).all(postId);
  res.status(201).json({
    success: true,
    message: 'Post published.',
    data: {
      id: postId,
      user_id: req.authUser!.id,
      content,
      post_type: postType,
      visibility,
      likes_count: 0,
      comments_count: 0,
      shares_count: 0,
      created_at: ts,
      author_name: req.authUser!.name,
      author_username: req.authUser!.username,
      author_level: req.authUser!.level,
      author_avatar: req.authUser!.avatar_url,
      author_verified: req.authUser!.is_verified,
      liked_by_me: 0,
      shared_by_me: 0,
      media,
    },
  });
});

// Delete own post
router.delete('/social/posts/:id', requireAuth, (req, res) => {
  const postId = Number(req.params.id);
  const post = db.prepare(`SELECT id, user_id FROM posts WHERE id = ?`).get(postId) as { id: number; user_id: number } | undefined;
  if (!post) {
    res.status(404).json({ success: false, message: 'Post not found.' });
    return;
  }
  if (post.user_id !== req.authUser!.id && req.authUser!.role_slug !== 'super_admin' && req.authUser!.role_slug !== 'admin') {
    res.status(403).json({ success: false, message: 'You can only delete your own posts.' });
    return;
  }
  db.prepare(`UPDATE posts SET status = 'deleted', updated_at = ? WHERE id = ?`).run(nowIso(), postId);
  res.json({ success: true, message: 'Post deleted.' });
});

// Like / unlike post (triggers anti-fraud social earning engine on eligible first-time like)
router.post('/social/posts/:id/like', requireAuth, rateLimit('social_like', 40, 60 * 1000), (req, res) => {
  const postId = Number(req.params.id);
  const post = db.prepare(`SELECT id, likes_count, status FROM posts WHERE id = ?`).get(postId) as
    | { id: number; likes_count: number; status: string }
    | undefined;
  if (!post || post.status !== 'active') {
    res.status(404).json({ success: false, message: 'Post not found.' });
    return;
  }

  const likedNow = runInTransaction(() => {
    const existing = db.prepare(`SELECT id FROM likes WHERE post_id = ? AND user_id = ?`).get(postId, req.authUser!.id);
    if (existing) {
      db.prepare(`DELETE FROM likes WHERE post_id = ? AND user_id = ?`).run(postId, req.authUser!.id);
      db.prepare(`UPDATE posts SET likes_count = MAX(0, likes_count - 1) WHERE id = ?`).run(postId);
      return false;
    }
    db.prepare(`INSERT INTO likes (post_id, user_id, created_at) VALUES (?, ?, ?)`).run(postId, req.authUser!.id, nowIso());
    db.prepare(`UPDATE posts SET likes_count = likes_count + 1 WHERE id = ?`).run(postId);
    return true;
  });

  let reward: { rewarded: boolean; pending?: boolean; amount: number; reason?: string } = { rewarded: false, amount: 0 };
  if (likedNow) {
    reward = evaluateSocialEngagementReward({
      userId: req.authUser!.id,
      actionType: 'like',
      postId,
      ip: getClientIp(req),
    });
  }

  const updated = db.prepare(`SELECT likes_count FROM posts WHERE id = ?`).get(postId) as { likes_count: number };
  res.json({ success: true, data: { liked: likedNow, likes_count: updated.likes_count, reward } });
});

// Share post (unique share per user + earning trigger)
router.post('/social/posts/:id/share', requireAuth, rateLimit('social_share', 20, 60 * 1000), (req, res) => {
  const postId = Number(req.params.id);
  const note = sanitizeText(req.body?.note, 280);
  const post = db.prepare(`SELECT id, status FROM posts WHERE id = ?`).get(postId) as { id: number; status: string } | undefined;
  if (!post || post.status !== 'active') {
    res.status(404).json({ success: false, message: 'Post not found.' });
    return;
  }

  const inserted = runInTransaction(() => {
    const existing = db.prepare(`SELECT id FROM shares WHERE post_id = ? AND user_id = ?`).get(postId, req.authUser!.id);
    if (existing) return false;
    db.prepare(`INSERT INTO shares (post_id, user_id, note, created_at) VALUES (?, ?, ?, ?)`).run(postId, req.authUser!.id, note, nowIso());
    db.prepare(`UPDATE posts SET shares_count = shares_count + 1 WHERE id = ?`).run(postId);
    return true;
  });

  let reward: { rewarded: boolean; pending?: boolean; amount: number; reason?: string } = { rewarded: false, amount: 0, reason: 'Already shared' };
  if (inserted) {
    reward = evaluateSocialEngagementReward({
      userId: req.authUser!.id,
      actionType: 'share',
      postId,
      ip: getClientIp(req),
    });
  }

  const updated = db.prepare(`SELECT shares_count FROM posts WHERE id = ?`).get(postId) as { shares_count: number };
  res.json({ success: true, data: { shared: true, shares_count: updated.shares_count, reward } });
});

// Comments list (with replies and liked state)
router.get('/social/posts/:id/comments', optionalAuth, (req, res) => {
  const postId = Number(req.params.id);
  const viewerId = req.authUser?.id || 0;
  const rows = db.prepare(`
    SELECT c.id, c.post_id, c.user_id, c.parent_id, c.body, c.likes_count, c.created_at,
           u.name as author_name, u.username as author_username, pr.avatar_url as author_avatar,
           COALESCE(pr.is_verified, 0) as author_verified,
           CASE WHEN cl.id IS NOT NULL THEN 1 ELSE 0 END as liked_by_me
    FROM comments c
    JOIN users u ON u.id = c.user_id
    LEFT JOIN user_profiles pr ON pr.user_id = u.id
    LEFT JOIN comment_likes cl ON cl.comment_id = c.id AND cl.user_id = ?
    WHERE c.post_id = ? AND c.status = 'active'
    ORDER BY c.created_at ASC
  `).all(viewerId, postId);
  res.json({ success: true, data: rows });
});

// Add comment / reply
router.post('/social/posts/:id/comments', requireAuth, rateLimit('social_comment', 25, 60 * 1000), (req, res) => {
  const postId = Number(req.params.id);
  const body = sanitizeText(req.body?.body, 1000);
  const parentId = req.body?.parent_id ? Number(req.body.parent_id) : null;
  if (body.length < 1) {
    res.status(400).json({ success: false, message: 'Comment text cannot be empty.' });
    return;
  }

  const post = db.prepare(`SELECT id, status FROM posts WHERE id = ?`).get(postId) as { id: number; status: string } | undefined;
  if (!post || post.status !== 'active') {
    res.status(404).json({ success: false, message: 'Post not found.' });
    return;
  }

  const ts = nowIso();
  const commentId = runInTransaction(() => {
    const ins = db.prepare(`INSERT INTO comments (post_id, user_id, parent_id, body, status, created_at) VALUES (?, ?, ?, ?, 'active', ?)`).run(
      postId,
      req.authUser!.id,
      parentId,
      body,
      ts
    );
    db.prepare(`UPDATE posts SET comments_count = comments_count + 1 WHERE id = ?`).run(postId);
    return Number(ins.lastInsertRowid);
  });

  const reward = evaluateSocialEngagementReward({
    userId: req.authUser!.id,
    actionType: 'comment',
    postId,
    ip: getClientIp(req),
    commentLength: body.length,
  });

  res.status(201).json({
    success: true,
    data: {
      comment: {
        id: commentId,
        post_id: postId,
        user_id: req.authUser!.id,
        parent_id: parentId,
        body,
        likes_count: 0,
        created_at: ts,
        author_name: req.authUser!.name,
        author_username: req.authUser!.username,
        author_avatar: req.authUser!.avatar_url,
        author_verified: req.authUser!.is_verified,
        liked_by_me: 0,
      },
      reward,
    },
  });
});

// Delete own comment
router.delete('/social/comments/:id', requireAuth, (req, res) => {
  const commentId = Number(req.params.id);
  const row = db.prepare(`SELECT id, user_id, post_id FROM comments WHERE id = ?`).get(commentId) as
    | { id: number; user_id: number; post_id: number }
    | undefined;
  if (!row) {
    res.status(404).json({ success: false, message: 'Comment not found.' });
    return;
  }
  if (row.user_id !== req.authUser!.id && req.authUser!.role_slug !== 'super_admin' && req.authUser!.role_slug !== 'admin') {
    res.status(403).json({ success: false, message: 'Not allowed to delete this comment.' });
    return;
  }
  runInTransaction(() => {
    db.prepare(`UPDATE comments SET status = 'deleted' WHERE id = ?`).run(commentId);
    db.prepare(`UPDATE posts SET comments_count = MAX(0, comments_count - 1) WHERE id = ?`).run(row.post_id);
  });
  res.json({ success: true, message: 'Comment deleted.' });
});

// Like comment
router.post('/social/comments/:id/like', requireAuth, (req, res) => {
  const commentId = Number(req.params.id);
  const liked = runInTransaction(() => {
    const existing = db.prepare(`SELECT id FROM comment_likes WHERE comment_id = ? AND user_id = ?`).get(commentId, req.authUser!.id);
    if (existing) {
      db.prepare(`DELETE FROM comment_likes WHERE comment_id = ? AND user_id = ?`).run(commentId, req.authUser!.id);
      db.prepare(`UPDATE comments SET likes_count = MAX(0, likes_count - 1) WHERE id = ?`).run(commentId);
      return false;
    }
    db.prepare(`INSERT INTO comment_likes (comment_id, user_id, created_at) VALUES (?, ?, ?)`).run(commentId, req.authUser!.id, nowIso());
    db.prepare(`UPDATE comments SET likes_count = likes_count + 1 WHERE id = ?`).run(commentId);
    return true;
  });
  const row = db.prepare(`SELECT likes_count FROM comments WHERE id = ?`).get(commentId) as { likes_count: number } | undefined;
  res.json({ success: true, data: { liked, likes_count: row?.likes_count || 0 } });
});

// Members search & suggested users
router.get('/social/members', optionalAuth, (req, res) => {
  const q = sanitizeText(req.query.q, 64).toLowerCase();
  const viewerId = req.authUser?.id || 0;
  let where = `u.status = 'active'`;
  const args: Array<string | number> = [viewerId];
  if (q) {
    where += ` AND (LOWER(u.name) LIKE ? OR LOWER(u.username) LIKE ?)`;
    args.push(`%${q}%`, `%${q}%`);
  }
  const rows = db.prepare(`
    SELECT u.id, u.name, u.username, u.level, u.created_at,
           COALESCE(p.bio, '') as bio, p.avatar_url, COALESCE(p.is_verified, 0) as is_verified,
           (SELECT COUNT(*) FROM follows WHERE following_id = u.id) as followers_count,
           (SELECT COUNT(*) FROM posts WHERE user_id = u.id AND status = 'active') as posts_count,
           CASE WHEN f.follower_id IS NOT NULL THEN 1 ELSE 0 END as is_following
    FROM users u
    LEFT JOIN user_profiles p ON p.user_id = u.id
    LEFT JOIN follows f ON f.following_id = u.id AND f.follower_id = ?
    WHERE ${where}
    ORDER BY followers_count DESC, u.created_at DESC
    LIMIT 30
  `).all(...args);
  res.json({ success: true, data: rows });
});

// Public profile
router.get('/social/members/:username', optionalAuth, (req, res) => {
  const username = sanitizeText(req.params.username, 32).toLowerCase();
  const viewerId = req.authUser?.id || 0;
  const user = db.prepare(`
    SELECT u.id, u.name, u.username, u.level, u.created_at,
           COALESCE(p.bio, '') as bio, p.avatar_url, COALESCE(p.country, '') as country,
           COALESCE(p.website, '') as website, COALESCE(p.is_verified, 0) as is_verified,
           (SELECT COUNT(*) FROM follows WHERE following_id = u.id) as followers_count,
           (SELECT COUNT(*) FROM follows WHERE follower_id = u.id) as following_count,
           (SELECT COUNT(*) FROM posts WHERE user_id = u.id AND status = 'active') as posts_count,
           CASE WHEN f.follower_id IS NOT NULL THEN 1 ELSE 0 END as is_following
    FROM users u
    LEFT JOIN user_profiles p ON p.user_id = u.id
    LEFT JOIN follows f ON f.following_id = u.id AND f.follower_id = ?
    WHERE LOWER(u.username) = ? AND u.status = 'active'
  `).get(viewerId, username);
  if (!user) {
    res.status(404).json({ success: false, message: 'Member not found.' });
    return;
  }
  res.json({ success: true, data: user });
});

// Follow / unfollow
router.post('/social/members/:id/follow', requireAuth, (req, res) => {
  const targetId = Number(req.params.id);
  if (targetId === req.authUser!.id) {
    res.status(400).json({ success: false, message: 'You cannot follow yourself.' });
    return;
  }
  const existing = db.prepare(`SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?`).get(req.authUser!.id, targetId);
  if (existing) {
    db.prepare(`DELETE FROM follows WHERE follower_id = ? AND following_id = ?`).run(req.authUser!.id, targetId);
    res.json({ success: true, data: { is_following: false } });
    return;
  }
  db.prepare(`INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)`).run(req.authUser!.id, targetId, nowIso());
  res.json({ success: true, data: { is_following: true } });
});

// Friend requests
router.get('/social/friend-requests', requireAuth, (req, res) => {
  const incoming = db.prepare(`
    SELECT fr.id, fr.sender_id, fr.status, fr.created_at, u.name, u.username, p.avatar_url
    FROM friend_requests fr
    JOIN users u ON u.id = fr.sender_id
    LEFT JOIN user_profiles p ON p.user_id = u.id
    WHERE fr.receiver_id = ? AND fr.status = 'pending'
    ORDER BY fr.created_at DESC
  `).all(req.authUser!.id);
  res.json({ success: true, data: incoming });
});

router.post('/social/friend-requests', requireAuth, (req, res) => {
  const receiverId = Number(req.body?.receiver_id);
  if (!receiverId || receiverId === req.authUser!.id) {
    res.status(400).json({ success: false, message: 'Invalid recipient.' });
    return;
  }
  const ts = nowIso();
  db.prepare(`
    INSERT OR IGNORE INTO friend_requests (sender_id, receiver_id, status, created_at, updated_at)
    VALUES (?, ?, 'pending', ?, ?)
  `).run(req.authUser!.id, receiverId, ts, ts);
  res.json({ success: true, message: 'Friend request sent.' });
});

router.post('/social/friend-requests/:id/respond', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const action = req.body?.action === 'accept' ? 'accepted' : 'declined';
  const row = db.prepare(`SELECT id, receiver_id FROM friend_requests WHERE id = ?`).get(id) as { id: number; receiver_id: number } | undefined;
  if (!row || row.receiver_id !== req.authUser!.id) {
    res.status(404).json({ success: false, message: 'Friend request not found.' });
    return;
  }
  db.prepare(`UPDATE friend_requests SET status = ?, updated_at = ? WHERE id = ?`).run(action, nowIso(), id);
  res.json({ success: true, message: `Friend request ${action}.` });
});

// Active public social reward rules summary (read-only for UI transparency)
router.get('/social/reward-rules', (_req, res) => {
  const rows = db.prepare(`
    SELECT action_type, is_enabled, reward_amount, daily_limit, min_account_age_days, min_level, approval_mode, campaign_budget, budget_spent, expires_at
    FROM social_reward_rules
  `).all();
  res.json({ success: true, data: rows });
});

export default router;

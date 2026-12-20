<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Services\LedgerService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;

class SocialController extends Controller
{
    public function __construct(private readonly LedgerService $ledger)
    {
    }

    public function uploadAvatar(Request $request): JsonResponse
    {
        $request->validate([
            'avatar' => ['required', 'file', 'mimes:jpg,jpeg,png,webp', 'max:5120'],
        ]);

        $path = $request->file('avatar')->store('avatars', 'public');
        $url = Storage::url($path);

        DB::table('user_profiles')->updateOrInsert(
            ['user_id' => $request->user()->id],
            ['avatar_url' => $url, 'updated_at' => now()]
        );

        return response()->json(['success' => true, 'data' => ['avatar_url' => $url]]);
    }

    public function stories(Request $request): JsonResponse
    {
        $viewerId = $request->user('sanctum')?->id ?? 0;

        $rows = DB::table('stories as s')
            ->join('users as u', 'u.id', '=', 's.user_id')
            ->leftJoin('user_profiles as p', 'p.user_id', '=', 'u.id')
            ->leftJoin('story_views as sv', function ($join) use ($viewerId) {
                $join->on('sv.story_id', '=', 's.id')->where('sv.user_id', '=', $viewerId);
            })
            ->where('s.status', 'active')
            ->where('s.expires_at', '>', now())
            ->orderByDesc('s.created_at')
            ->limit(40)
            ->select([
                's.id', 's.user_id', 's.media_type', 's.media_url', 's.caption',
                's.views_count', 's.reactions_count', 's.expires_at', 's.created_at',
                'u.name as author_name', 'u.username as author_username',
                'p.avatar_url as author_avatar',
                DB::raw('COALESCE(p.is_verified, 0) as author_verified'),
                DB::raw('CASE WHEN sv.id IS NOT NULL THEN 1 ELSE 0 END as viewed_by_me'),
                'sv.reaction as my_reaction',
            ])
            ->get();

        return response()->json(['success' => true, 'data' => $rows]);
    }

    public function storeStory(Request $request): JsonResponse
    {
        $request->validate([
            'media' => ['required', 'file', 'mimes:jpg,jpeg,png,webp,gif,mp4,webm,mov', 'max:25600'],
            'caption' => ['nullable', 'string', 'max:200'],
        ]);

        $file = $request->file('media');
        $mime = (string) $file->getMimeType();
        $mediaType = str_starts_with($mime, 'video/') ? 'video' : 'image';
        $path = $file->store('stories', 'public');
        $url = Storage::url($path);
        $caption = trim((string) $request->input('caption', ''));
        $expiresAt = now()->addHours(24);

        $id = DB::table('stories')->insertGetId([
            'user_id' => $request->user()->id,
            'media_type' => $mediaType,
            'media_url' => $url,
            'caption' => $caption,
            'expires_at' => $expiresAt,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return response()->json([
            'success' => true,
            'message' => 'Story published for 24 hours.',
            'data' => [
                'id' => $id,
                'media_type' => $mediaType,
                'media_url' => $url,
                'caption' => $caption,
                'expires_at' => $expiresAt->toIso8601String(),
            ],
        ], 201);
    }

    public function viewStory(Request $request, int $id): JsonResponse
    {
        $reaction = trim((string) $request->input('reaction', ''));
        $safeReaction = in_array($reaction, ['heart', 'fire', 'clap', 'smile'], true) ? $reaction : null;

        if (! DB::table('stories')->where('id', $id)->where('status', 'active')->exists()) {
            return response()->json(['success' => false, 'message' => 'Story not found.'], 404);
        }

        $userId = $request->user()->id;
        DB::transaction(function () use ($id, $userId, $safeReaction) {
            $existing = DB::table('story_views')->where('story_id', $id)->where('user_id', $userId)->first();
            if (! $existing) {
                DB::table('story_views')->insert([
                    'story_id' => $id,
                    'user_id' => $userId,
                    'reaction' => $safeReaction,
                    'viewed_at' => now(),
                ]);
                DB::table('stories')->where('id', $id)->increment('views_count');
                if ($safeReaction) {
                    DB::table('stories')->where('id', $id)->increment('reactions_count');
                }
            } elseif ($safeReaction && ! $existing->reaction) {
                DB::table('story_views')->where('id', $existing->id)->update(['reaction' => $safeReaction]);
                DB::table('stories')->where('id', $id)->increment('reactions_count');
            } elseif ($safeReaction && $existing->reaction !== $safeReaction) {
                DB::table('story_views')->where('id', $existing->id)->update(['reaction' => $safeReaction]);
            }
        });

        return response()->json(['success' => true]);
    }

    public function posts(Request $request): JsonResponse
    {
        $viewerId = $request->user('sanctum')?->id ?? 0;
        $scope = trim((string) $request->query('scope', ''));
        $authorUsername = strtolower(trim((string) $request->query('username', '')));
        $limit = min(50, max(1, (int) $request->query('limit', 20)));
        $offset = max(0, (int) $request->query('offset', 0));

        $query = DB::table('posts as p')
            ->join('users as u', 'u.id', '=', 'p.user_id')
            ->leftJoin('user_profiles as pr', 'pr.user_id', '=', 'u.id')
            ->leftJoin('likes as l', function ($join) use ($viewerId) {
                $join->on('l.post_id', '=', 'p.id')->where('l.user_id', '=', $viewerId);
            })
            ->leftJoin('shares as sh', function ($join) use ($viewerId) {
                $join->on('sh.post_id', '=', 'p.id')->where('sh.user_id', '=', $viewerId);
            })
            ->where('p.status', 'active');

        if ($authorUsername !== '') {
            $query->whereRaw('LOWER(u.username) = ?', [$authorUsername]);
        } elseif ($scope === 'following' && $viewerId > 0) {
            $query->where(function ($sub) use ($viewerId) {
                $sub->where('p.user_id', $viewerId)
                    ->orWhereIn('p.user_id', DB::table('follows')->where('follower_id', $viewerId)->select('following_id'));
            });
        }

        $posts = $query->orderByDesc('p.created_at')
            ->offset($offset)
            ->limit($limit)
            ->select([
                'p.id', 'p.user_id', 'p.content', 'p.post_type', 'p.visibility',
                'p.likes_count', 'p.comments_count', 'p.shares_count', 'p.created_at',
                'u.name as author_name', 'u.username as author_username', 'u.level as author_level',
                'pr.avatar_url as author_avatar',
                DB::raw('COALESCE(pr.is_verified, 0) as author_verified'),
                DB::raw('CASE WHEN l.id IS NOT NULL THEN 1 ELSE 0 END as liked_by_me'),
                DB::raw('CASE WHEN sh.id IS NOT NULL THEN 1 ELSE 0 END as shared_by_me'),
            ])
            ->get();

        $postIds = $posts->pluck('id')->all();
        $mediaByPost = empty($postIds)
            ? collect()
            : DB::table('post_media')
                ->whereIn('post_id', $postIds)
                ->orderBy('sort_order')
                ->get(['id', 'post_id', 'media_type', 'url', 'mime_type', 'size_bytes', 'sort_order'])
                ->groupBy('post_id');

        $enriched = $posts->map(function ($post) use ($mediaByPost) {
            $post->media = $mediaByPost->get($post->id, collect())->values();
            return $post;
        });

        return response()->json(['success' => true, 'data' => $enriched]);
    }

    public function storePost(Request $request): JsonResponse
    {
        $request->validate([
            'content' => ['nullable', 'string', 'max:3000'],
            'visibility' => ['nullable', 'in:public,followers'],
            'media' => ['nullable', 'array', 'max:6'],
            'media.*' => ['file', 'mimes:jpg,jpeg,png,webp,gif,mp4,webm,mov', 'max:25600'],
        ]);

        $content = trim((string) $request->input('content', ''));
        $files = $request->file('media', []);
        if (! is_array($files)) {
            $files = [$files];
        }

        if ($content === '' && count($files) === 0) {
            return response()->json(['success' => false, 'message' => 'Post text or at least one media file is required.'], 400);
        }

        $hasImg = false;
        $hasVid = false;
        foreach ($files as $file) {
            if (str_starts_with((string) $file->getMimeType(), 'video/')) {
                $hasVid = true;
            } else {
                $hasImg = true;
            }
        }
        $postType = ($hasImg && $hasVid) ? 'mixed' : ($hasVid ? 'video' : ($hasImg ? 'image' : 'text'));
        $visibility = $request->input('visibility') === 'followers' ? 'followers' : 'public';
        $user = $request->user();

        $postId = DB::transaction(function () use ($user, $content, $postType, $visibility, $files) {
            $pid = DB::table('posts')->insertGetId([
                'user_id' => $user->id,
                'content' => $content,
                'post_type' => $postType,
                'visibility' => $visibility,
                'status' => 'active',
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            foreach ($files as $idx => $file) {
                $mime = (string) $file->getMimeType();
                $path = $file->store('posts', 'public');
                DB::table('post_media')->insert([
                    'post_id' => $pid,
                    'media_type' => str_starts_with($mime, 'video/') ? 'video' : 'image',
                    'url' => Storage::url($path),
                    'mime_type' => substr($mime, 0, 64),
                    'size_bytes' => (int) $file->getSize(),
                    'sort_order' => $idx,
                ]);
            }

            return $pid;
        });

        $media = DB::table('post_media')->where('post_id', $postId)->orderBy('sort_order')->get();
        $profile = DB::table('user_profiles')->where('user_id', $user->id)->first(['avatar_url', 'is_verified']);

        return response()->json([
            'success' => true,
            'message' => 'Post published.',
            'data' => [
                'id' => $postId,
                'user_id' => $user->id,
                'content' => $content,
                'post_type' => $postType,
                'visibility' => $visibility,
                'likes_count' => 0,
                'comments_count' => 0,
                'shares_count' => 0,
                'created_at' => now()->toIso8601String(),
                'author_name' => $user->name,
                'author_username' => $user->username,
                'author_level' => $user->level,
                'author_avatar' => $profile?->avatar_url,
                'author_verified' => (int) ($profile?->is_verified ?? 0),
                'liked_by_me' => 0,
                'shared_by_me' => 0,
                'media' => $media,
            ],
        ], 201);
    }

    public function deletePost(Request $request, int $id): JsonResponse
    {
        $post = DB::table('posts')->where('id', $id)->first(['id', 'user_id']);
        if (! $post) {
            return response()->json(['success' => false, 'message' => 'Post not found.'], 404);
        }

        $user = $request->user();
        if ((int) $post->user_id !== $user->id && ! $user->isSuperAdmin()) {
            return response()->json(['success' => false, 'message' => 'You can only delete your own posts.'], 403);
        }

        DB::table('posts')->where('id', $id)->update(['status' => 'deleted', 'updated_at' => now()]);
        return response()->json(['success' => true, 'message' => 'Post deleted.']);
    }

    public function toggleLike(Request $request, int $id): JsonResponse
    {
        $post = DB::table('posts')->where('id', $id)->where('status', 'active')->first(['id']);
        if (! $post) {
            return response()->json(['success' => false, 'message' => 'Post not found.'], 404);
        }

        $userId = $request->user()->id;
        $likedNow = DB::transaction(function () use ($id, $userId) {
            $exists = DB::table('likes')->where('post_id', $id)->where('user_id', $userId)->exists();
            if ($exists) {
                DB::table('likes')->where('post_id', $id)->where('user_id', $userId)->delete();
                DB::table('posts')->where('id', $id)->where('likes_count', '>', 0)->decrement('likes_count');
                return false;
            }
            DB::table('likes')->insert(['post_id' => $id, 'user_id' => $userId, 'created_at' => now()]);
            DB::table('posts')->where('id', $id)->increment('likes_count');
            return true;
        });

        $reward = $likedNow
            ? $this->ledger->evaluateSocialReward($userId, 'like', $id, (string) $request->ip())
            : ['rewarded' => false, 'amount' => 0];

        $count = (int) DB::table('posts')->where('id', $id)->value('likes_count');

        return response()->json(['success' => true, 'data' => ['liked' => $likedNow, 'likes_count' => $count, 'reward' => $reward]]);
    }

    public function sharePost(Request $request, int $id): JsonResponse
    {
        $post = DB::table('posts')->where('id', $id)->where('status', 'active')->first(['id']);
        if (! $post) {
            return response()->json(['success' => false, 'message' => 'Post not found.'], 404);
        }

        $userId = $request->user()->id;
        $note = substr(trim((string) $request->input('note', '')), 0, 280);

        $inserted = DB::transaction(function () use ($id, $userId, $note) {
            if (DB::table('shares')->where('post_id', $id)->where('user_id', $userId)->exists()) {
                return false;
            }
            DB::table('shares')->insert(['post_id' => $id, 'user_id' => $userId, 'note' => $note, 'created_at' => now()]);
            DB::table('posts')->where('id', $id)->increment('shares_count');
            return true;
        });

        $reward = $inserted
            ? $this->ledger->evaluateSocialReward($userId, 'share', $id, (string) $request->ip())
            : ['rewarded' => false, 'amount' => 0, 'reason' => 'Already shared'];

        $count = (int) DB::table('posts')->where('id', $id)->value('shares_count');

        return response()->json(['success' => true, 'data' => ['shared' => true, 'shares_count' => $count, 'reward' => $reward]]);
    }

    public function comments(Request $request, int $id): JsonResponse
    {
        $viewerId = $request->user('sanctum')?->id ?? 0;

        $rows = DB::table('comments as c')
            ->join('users as u', 'u.id', '=', 'c.user_id')
            ->leftJoin('user_profiles as pr', 'pr.user_id', '=', 'u.id')
            ->leftJoin('comment_likes as cl', function ($join) use ($viewerId) {
                $join->on('cl.comment_id', '=', 'c.id')->where('cl.user_id', '=', $viewerId);
            })
            ->where('c.post_id', $id)
            ->where('c.status', 'active')
            ->orderBy('c.created_at')
            ->select([
                'c.id', 'c.post_id', 'c.user_id', 'c.parent_id', 'c.body', 'c.likes_count', 'c.created_at',
                'u.name as author_name', 'u.username as author_username',
                'pr.avatar_url as author_avatar',
                DB::raw('COALESCE(pr.is_verified, 0) as author_verified'),
                DB::raw('CASE WHEN cl.id IS NOT NULL THEN 1 ELSE 0 END as liked_by_me'),
            ])
            ->get();

        return response()->json(['success' => true, 'data' => $rows]);
    }

    public function storeComment(Request $request, int $id): JsonResponse
    {
        $validated = $request->validate([
            'body' => ['required', 'string', 'min:1', 'max:1000'],
            'parent_id' => ['nullable', 'integer', 'exists:comments,id'],
        ]);

        if (! DB::table('posts')->where('id', $id)->where('status', 'active')->exists()) {
            return response()->json(['success' => false, 'message' => 'Post not found.'], 404);
        }

        $user = $request->user();
        $body = trim($validated['body']);
        $parentId = $validated['parent_id'] ?? null;

        $commentId = DB::transaction(function () use ($id, $user, $parentId, $body) {
            $cid = DB::table('comments')->insertGetId([
                'post_id' => $id,
                'user_id' => $user->id,
                'parent_id' => $parentId,
                'body' => $body,
                'status' => 'active',
                'created_at' => now(),
            ]);
            DB::table('posts')->where('id', $id)->increment('comments_count');
            return $cid;
        });

        $reward = $this->ledger->evaluateSocialReward($user->id, 'comment', $id, (string) $request->ip(), mb_strlen($body));
        $profile = DB::table('user_profiles')->where('user_id', $user->id)->first(['avatar_url', 'is_verified']);

        return response()->json([
            'success' => true,
            'data' => [
                'comment' => [
                    'id' => $commentId,
                    'post_id' => $id,
                    'user_id' => $user->id,
                    'parent_id' => $parentId,
                    'body' => $body,
                    'likes_count' => 0,
                    'created_at' => now()->toIso8601String(),
                    'author_name' => $user->name,
                    'author_username' => $user->username,
                    'author_avatar' => $profile?->avatar_url,
                    'author_verified' => (int) ($profile?->is_verified ?? 0),
                    'liked_by_me' => 0,
                ],
                'reward' => $reward,
            ],
        ], 201);
    }

    public function deleteComment(Request $request, int $id): JsonResponse
    {
        $row = DB::table('comments')->where('id', $id)->first(['id', 'user_id', 'post_id']);
        if (! $row) {
            return response()->json(['success' => false, 'message' => 'Comment not found.'], 404);
        }

        $user = $request->user();
        if ((int) $row->user_id !== $user->id && ! $user->isSuperAdmin()) {
            return response()->json(['success' => false, 'message' => 'Not allowed to delete this comment.'], 403);
        }

        DB::transaction(function () use ($id, $row) {
            DB::table('comments')->where('id', $id)->update(['status' => 'deleted']);
            DB::table('posts')->where('id', $row->post_id)->where('comments_count', '>', 0)->decrement('comments_count');
        });

        return response()->json(['success' => true, 'message' => 'Comment deleted.']);
    }

    public function toggleCommentLike(Request $request, int $id): JsonResponse
    {
        $userId = $request->user()->id;
        $liked = DB::transaction(function () use ($id, $userId) {
            if (DB::table('comment_likes')->where('comment_id', $id)->where('user_id', $userId)->exists()) {
                DB::table('comment_likes')->where('comment_id', $id)->where('user_id', $userId)->delete();
                DB::table('comments')->where('id', $id)->where('likes_count', '>', 0)->decrement('likes_count');
                return false;
            }
            DB::table('comment_likes')->insert(['comment_id' => $id, 'user_id' => $userId, 'created_at' => now()]);
            DB::table('comments')->where('id', $id)->increment('likes_count');
            return true;
        });

        $count = (int) (DB::table('comments')->where('id', $id)->value('likes_count') ?? 0);

        return response()->json(['success' => true, 'data' => ['liked' => $liked, 'likes_count' => $count]]);
    }

    public function members(Request $request): JsonResponse
    {
        $q = strtolower(trim((string) $request->query('q', '')));
        $viewerId = $request->user('sanctum')?->id ?? 0;

        $query = DB::table('users as u')
            ->leftJoin('user_profiles as p', 'p.user_id', '=', 'u.id')
            ->leftJoin('follows as f', function ($join) use ($viewerId) {
                $join->on('f.following_id', '=', 'u.id')->where('f.follower_id', '=', $viewerId);
            })
            ->where('u.status', 'active');

        if ($q !== '') {
            $like = "%{$q}%";
            $query->where(function ($sub) use ($like) {
                $sub->whereRaw('LOWER(u.name) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(u.username) LIKE ?', [$like]);
            });
        }

        $rows = $query->select([
            'u.id', 'u.name', 'u.username', 'u.level', 'u.created_at',
            DB::raw("COALESCE(p.bio, '') as bio"),
            'p.avatar_url',
            DB::raw('COALESCE(p.is_verified, 0) as is_verified'),
            DB::raw('(SELECT COUNT(*) FROM follows WHERE following_id = u.id) as followers_count'),
            DB::raw("(SELECT COUNT(*) FROM posts WHERE user_id = u.id AND status = 'active') as posts_count"),
            DB::raw('CASE WHEN f.follower_id IS NOT NULL THEN 1 ELSE 0 END as is_following'),
        ])
            ->orderByDesc('followers_count')
            ->orderByDesc('u.created_at')
            ->limit(30)
            ->get();

        return response()->json(['success' => true, 'data' => $rows]);
    }

    public function profile(Request $request, string $username): JsonResponse
    {
        $viewerId = $request->user('sanctum')?->id ?? 0;
        $user = DB::table('users as u')
            ->leftJoin('user_profiles as p', 'p.user_id', '=', 'u.id')
            ->leftJoin('follows as f', function ($join) use ($viewerId) {
                $join->on('f.following_id', '=', 'u.id')->where('f.follower_id', '=', $viewerId);
            })
            ->whereRaw('LOWER(u.username) = ?', [strtolower(trim($username))])
            ->where('u.status', 'active')
            ->select([
                'u.id', 'u.name', 'u.username', 'u.level', 'u.created_at',
                DB::raw("COALESCE(p.bio, '') as bio"),
                'p.avatar_url',
                DB::raw("COALESCE(p.country, '') as country"),
                DB::raw("COALESCE(p.website, '') as website"),
                DB::raw('COALESCE(p.is_verified, 0) as is_verified'),
                DB::raw('(SELECT COUNT(*) FROM follows WHERE following_id = u.id) as followers_count'),
                DB::raw('(SELECT COUNT(*) FROM follows WHERE follower_id = u.id) as following_count'),
                DB::raw("(SELECT COUNT(*) FROM posts WHERE user_id = u.id AND status = 'active') as posts_count"),
                DB::raw('CASE WHEN f.follower_id IS NOT NULL THEN 1 ELSE 0 END as is_following'),
            ])
            ->first();

        if (! $user) {
            return response()->json(['success' => false, 'message' => 'Member not found.'], 404);
        }

        return response()->json(['success' => true, 'data' => $user]);
    }

    public function toggleFollow(Request $request, int $id): JsonResponse
    {
        $userId = $request->user()->id;
        if ($id === $userId) {
            return response()->json(['success' => false, 'message' => 'You cannot follow yourself.'], 400);
        }

        $exists = DB::table('follows')->where('follower_id', $userId)->where('following_id', $id)->exists();
        if ($exists) {
            DB::table('follows')->where('follower_id', $userId)->where('following_id', $id)->delete();
            return response()->json(['success' => true, 'data' => ['is_following' => false]]);
        }

        DB::table('follows')->insert(['follower_id' => $userId, 'following_id' => $id, 'created_at' => now()]);
        return response()->json(['success' => true, 'data' => ['is_following' => true]]);
    }

    public function friendRequests(Request $request): JsonResponse
    {
        $incoming = DB::table('friend_requests as fr')
            ->join('users as u', 'u.id', '=', 'fr.sender_id')
            ->leftJoin('user_profiles as p', 'p.user_id', '=', 'u.id')
            ->where('fr.receiver_id', $request->user()->id)
            ->where('fr.status', 'pending')
            ->orderByDesc('fr.created_at')
            ->get(['fr.id', 'fr.sender_id', 'fr.status', 'fr.created_at', 'u.name', 'u.username', 'p.avatar_url']);

        return response()->json(['success' => true, 'data' => $incoming]);
    }

    public function sendFriendRequest(Request $request): JsonResponse
    {
        $receiverId = (int) $request->input('receiver_id');
        if ($receiverId <= 0 || $receiverId === $request->user()->id) {
            return response()->json(['success' => false, 'message' => 'Invalid recipient.'], 400);
        }

        DB::table('friend_requests')->insertOrIgnore([
            'sender_id' => $request->user()->id,
            'receiver_id' => $receiverId,
            'status' => 'pending',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return response()->json(['success' => true, 'message' => 'Friend request sent.']);
    }

    public function respondFriendRequest(Request $request, int $id): JsonResponse
    {
        $action = $request->input('action') === 'accept' ? 'accepted' : 'declined';
        $row = DB::table('friend_requests')->where('id', $id)->first(['id', 'receiver_id']);
        if (! $row || (int) $row->receiver_id !== $request->user()->id) {
            return response()->json(['success' => false, 'message' => 'Friend request not found.'], 404);
        }

        DB::table('friend_requests')->where('id', $id)->update(['status' => $action, 'updated_at' => now()]);
        return response()->json(['success' => true, 'message' => "Friend request {$action}."]);
    }

    public function rewardRules(): JsonResponse
    {
        $rows = DB::table('social_reward_rules')->get([
            'action_type', 'is_enabled', 'reward_amount', 'daily_limit',
            'min_account_age_days', 'min_level', 'approval_mode',
            'campaign_budget', 'budget_spent', 'expires_at',
        ]);

        return response()->json(['success' => true, 'data' => $rows]);
    }
}

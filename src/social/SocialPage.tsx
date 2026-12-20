import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Heart,
  MessageCircle,
  Share2,
  Image as ImageIcon,
  Video,
  X,
  Plus,
  Trash2,
  Search,
  UserPlus,
  UserCheck,
  Send,
  Eye,
  BadgeCheck,
} from 'lucide-react';
import { api, extractErrorMessage, formatMoney, timeAgo } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { SafeImage, UserAvatar } from '../components/SafeImage';
import { SkeletonBlock } from '../components/Skeleton';
import type { CommentItem, Post, Story } from '../types';

interface Member {
  id: number;
  name: string;
  username: string;
  level: number;
  bio: string;
  avatar_url: string | null;
  is_verified: number;
  followers_count: number;
  posts_count: number;
  is_following: number;
}

interface FriendRequest {
  id: number;
  sender_id: number;
  name: string;
  username: string;
  avatar_url: string | null;
  created_at: string;
}

interface RewardRule {
  action_type: string;
  is_enabled: number;
  reward_amount: number;
  daily_limit: number;
  min_level: number;
  campaign_budget: number;
  budget_spent: number;
}

export const SocialPage: React.FC = () => {
  const { user, refreshUser } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'all' | 'following' | 'members'>('all');
  const [stories, setStories] = useState<Story[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [friendRequests, setFriendRequests] = useState<FriendRequest[]>([]);
  const [rules, setRules] = useState<RewardRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [memberSearch, setMemberSearch] = useState('');

  // Composer state
  const [content, setContent] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<Array<{ url: string; type: 'image' | 'video'; name: string }>>([]);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [posting, setPosting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Story upload & viewer state
  const storyInputRef = useRef<HTMLInputElement>(null);
  const [activeStory, setActiveStory] = useState<Story | null>(null);
  const [uploadingStory, setUploadingStory] = useState(false);

  // Comments state
  const [openCommentsPostId, setOpenCommentsPostId] = useState<number | null>(null);
  const [commentsByPost, setCommentsByPost] = useState<Record<number, CommentItem[]>>({});
  const [commentDraft, setCommentDraft] = useState('');
  const [replyTo, setReplyTo] = useState<CommentItem | null>(null);

  const loadFeed = useCallback(async () => {
    setLoading(true);
    try {
      const [storiesRes, postsRes, rulesRes] = await Promise.all([
        api.get('/social/stories'),
        api.get(`/social/posts?scope=${tab === 'following' ? 'following' : 'all'}`),
        api.get('/social/reward-rules'),
      ]);
      setStories(storiesRes.data.data || []);
      setPosts(postsRes.data.data || []);
      setRules(rulesRes.data.data || []);
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [tab, showToast]);

  const loadMembers = useCallback(async (q = '') => {
    try {
      const [mRes, frRes] = await Promise.all([
        api.get(`/social/members?q=${encodeURIComponent(q)}`),
        api.get('/social/friend-requests'),
      ]);
      setMembers(mRes.data.data || []);
      setFriendRequests(frRes.data.data || []);
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  }, [showToast]);

  useEffect(() => {
    if (tab === 'members') {
      void loadMembers(memberSearch);
    } else {
      void loadFeed();
    }
  }, [tab, loadFeed, loadMembers, memberSearch]);

  const handleSelectFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []).slice(0, 6);
    if (!picked.length) return;
    const nextFiles = [...files, ...picked].slice(0, 6);
    setFiles(nextFiles);
    setPreviews(
      nextFiles.map((f) => ({
        url: URL.createObjectURL(f),
        type: f.type.startsWith('video/') ? 'video' : 'image',
        name: f.name,
      }))
    );
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const removeMediaAt = (idx: number) => {
    const next = files.filter((_, i) => i !== idx);
    setFiles(next);
    setPreviews(
      next.map((f) => ({
        url: URL.createObjectURL(f),
        type: f.type.startsWith('video/') ? 'video' : 'image',
        name: f.name,
      }))
    );
  };

  const handlePublishPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim() && files.length === 0) return;
    setPosting(true);
    setUploadProgress(0);
    try {
      const fd = new FormData();
      fd.append('content', content);
      files.forEach((f) => fd.append('media', f));

      const res = await api.post('/social/posts', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (ev) => {
          if (ev.total) setUploadProgress(Math.round((ev.loaded * 100) / ev.total));
        },
      });
      setPosts((prev) => [res.data.data, ...prev]);
      setContent('');
      setFiles([]);
      setPreviews([]);
      showToast('Post published.', 'success');
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    } finally {
      setPosting(false);
      setUploadProgress(0);
    }
  };

  const handleUploadStory = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingStory(true);
    try {
      const fd = new FormData();
      fd.append('media', file);
      fd.append('caption', 'Shared on MiniSocial');
      await api.post('/social/stories', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      showToast('Story published for 24 hours.', 'success');
      await loadFeed();
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    } finally {
      setUploadingStory(false);
      if (storyInputRef.current) storyInputRef.current.value = '';
    }
  };

  const openStoryViewer = async (story: Story) => {
    setActiveStory(story);
    try {
      await api.post(`/social/stories/${story.id}/view`, {});
      setStories((prev) => prev.map((s) => (s.id === story.id ? { ...s, viewed_by_me: 1 } : s)));
    } catch {
      // Non-blocking
    }
  };

  const reactToStory = async (storyId: number, reaction: string) => {
    try {
      await api.post(`/social/stories/${storyId}/view`, { reaction });
      setStories((prev) => prev.map((s) => (s.id === storyId ? { ...s, my_reaction: reaction } : s)));
      showToast('Reaction sent.', 'success');
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const handleLike = async (post: Post) => {
    try {
      const res = await api.post(`/social/posts/${post.id}/like`);
      const { liked, likes_count, reward } = res.data.data;
      setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, liked_by_me: liked ? 1 : 0, likes_count } : p)));
      if (reward?.rewarded) {
        showToast(`+${formatMoney(reward.amount, 4)} earned for liking!`, 'success');
        void refreshUser();
      }
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const handleShare = async (post: Post) => {
    try {
      const res = await api.post(`/social/posts/${post.id}/share`, {});
      const { shares_count, reward } = res.data.data;
      setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, shared_by_me: 1, shares_count } : p)));
      if (reward?.rewarded) {
        showToast(`+${formatMoney(reward.amount, 4)} earned for sharing!`, 'success');
        void refreshUser();
      } else {
        showToast('Post shared to your profile.', 'info');
      }
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const handleDeletePost = async (postId: number) => {
    try {
      await api.delete(`/social/posts/${postId}`);
      setPosts((prev) => prev.filter((p) => p.id !== postId));
      showToast('Post deleted.', 'success');
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const toggleComments = async (postId: number) => {
    if (openCommentsPostId === postId) {
      setOpenCommentsPostId(null);
      return;
    }
    setOpenCommentsPostId(postId);
    setReplyTo(null);
    try {
      const res = await api.get(`/social/posts/${postId}/comments`);
      setCommentsByPost((prev) => ({ ...prev, [postId]: res.data.data || [] }));
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const handleSubmitComment = async (postId: number) => {
    if (!commentDraft.trim()) return;
    try {
      const res = await api.post(`/social/posts/${postId}/comments`, {
        body: commentDraft,
        parent_id: replyTo?.id || null,
      });
      const { comment, reward } = res.data.data;
      setCommentsByPost((prev) => ({ ...prev, [postId]: [...(prev[postId] || []), comment] }));
      setPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, comments_count: p.comments_count + 1 } : p)));
      setCommentDraft('');
      setReplyTo(null);
      if (reward?.rewarded) {
        showToast(`+${formatMoney(reward.amount, 4)} earned for commenting!`, 'success');
        void refreshUser();
      }
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const handleDeleteComment = async (postId: number, commentId: number) => {
    try {
      await api.delete(`/social/comments/${commentId}`);
      setCommentsByPost((prev) => ({ ...prev, [postId]: (prev[postId] || []).filter((c) => c.id !== commentId) }));
      setPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, comments_count: Math.max(0, p.comments_count - 1) } : p)));
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const handleLikeComment = async (postId: number, commentId: number) => {
    try {
      const res = await api.post(`/social/comments/${commentId}/like`);
      const { liked, likes_count } = res.data.data;
      setCommentsByPost((prev) => ({
        ...prev,
        [postId]: (prev[postId] || []).map((c) => (c.id === commentId ? { ...c, liked_by_me: liked ? 1 : 0, likes_count } : c)),
      }));
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const handleFollow = async (memberId: number) => {
    try {
      const res = await api.post(`/social/members/${memberId}/follow`);
      setMembers((prev) =>
        prev.map((m) =>
          m.id === memberId
            ? { ...m, is_following: res.data.data.is_following ? 1 : 0, followers_count: m.followers_count + (res.data.data.is_following ? 1 : -1) }
            : m
        )
      );
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const handleSendFriendRequest = async (receiverId: number) => {
    try {
      await api.post('/social/friend-requests', { receiver_id: receiverId });
      showToast('Friend request sent.', 'success');
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const handleRespondFriendRequest = async (id: number, action: 'accept' | 'decline') => {
    try {
      await api.post(`/social/friend-requests/${id}/respond`, { action });
      setFriendRequests((prev) => prev.filter((r) => r.id !== id));
      showToast(`Friend request ${action}ed.`, 'success');
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  return (
    <div className="grid lg:grid-cols-3 gap-6 items-start">
      {/* Main Feed Column */}
      <div className="lg:col-span-2 space-y-5">
        {/* Tabs */}
        <div className="flex items-center justify-between gap-4 border-b border-[#2A2E39] pb-3">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#1B1D23] border border-[#2A2E39]">
            {(['all', 'following', 'members'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  tab === t ? 'bg-[#FF334F] text-white' : 'text-[#A0A4AE] hover:text-white'
                }`}
              >
                {t === 'all' ? 'News Feed' : t === 'following' ? 'Following' : 'Members'}
              </button>
            ))}
          </div>
          <span className="text-xs text-[#A0A4AE] hidden sm:inline">24h stories · real uploads</span>
        </div>

        {tab === 'members' ? (
          <div className="space-y-4">
            <div className="relative">
              <Search className="h-4 w-4 text-[#A0A4AE] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="Search members by name or username..."
                className="w-full rounded-xl bg-[#1B1D23] border border-[#2A2E39] pl-10 pr-4 py-2.5 text-sm text-white placeholder-[#717684] focus:outline-none focus:border-[#FF334F]"
              />
            </div>

            {friendRequests.length > 0 && (
              <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-4 space-y-3">
                <h3 className="text-sm font-semibold text-white">Pending Friend Requests</h3>
                {friendRequests.map((fr) => (
                  <div key={fr.id} className="flex items-center justify-between gap-3 pt-2 border-t border-[#2A2E39] first:border-0 first:pt-0">
                    <div className="flex items-center gap-3 min-w-0">
                      <UserAvatar src={fr.avatar_url} name={fr.name} size="sm" />
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-white truncate">{fr.name}</div>
                        <div className="text-xs text-[#A0A4AE]">@{fr.username}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleRespondFriendRequest(fr.id, 'accept')}
                        className="px-3 py-1.5 rounded-lg bg-[#FF334F] text-xs font-medium text-white hover:bg-[#E62944]"
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRespondFriendRequest(fr.id, 'decline')}
                        className="px-3 py-1.5 rounded-lg bg-[#23262F] text-xs font-medium text-[#A0A4AE] hover:text-white"
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] divide-y divide-[#2A2E39]">
              {members.map((m) => (
                <div key={m.id} className="p-4 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <UserAvatar src={m.avatar_url} name={m.name} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-semibold text-white">
                        <span className="truncate">{m.name}</span>
                        {m.is_verified === 1 && <BadgeCheck className="h-4 w-4 text-[#FF334F] shrink-0" />}
                      </div>
                      <div className="text-xs text-[#A0A4AE] flex items-center gap-1.5">
                        <span>@{m.username}</span>
                        <span aria-hidden="true">·</span>
                        <span>{m.followers_count} followers</span>
                      </div>
                      {m.bio && <p className="text-xs text-[#A0A4AE] mt-1 line-clamp-1">{m.bio}</p>}
                    </div>
                  </div>
                  {m.id !== user?.id && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleFollow(m.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors min-h-[38px] ${
                          m.is_following ? 'bg-[#23262F] text-white' : 'bg-[#FF334F] text-white hover:bg-[#E62944]'
                        }`}
                      >
                        {m.is_following ? <UserCheck className="h-3.5 w-3.5" /> : <UserPlus className="h-3.5 w-3.5" />}
                        <span>{m.is_following ? 'Following' : 'Follow'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSendFriendRequest(m.id)}
                        className="px-3 py-2 rounded-xl bg-[#101114] border border-[#2A2E39] text-xs text-[#A0A4AE] hover:text-white min-h-[38px]"
                      >
                        Add Friend
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <>
            {/* Stories Strip */}
            <div className="flex gap-3 overflow-x-auto pb-2">
              <button
                type="button"
                disabled={uploadingStory}
                onClick={() => storyInputRef.current?.click()}
                className="shrink-0 w-24 h-36 rounded-2xl bg-[#1B1D23] border border-[#2A2E39] hover:border-[#FF334F] transition-colors flex flex-col items-center justify-center gap-2 p-2 text-center"
              >
                <div className="h-9 w-9 rounded-full bg-[#FF334F] flex items-center justify-center">
                  <Plus className="h-5 w-5 text-white" />
                </div>
                <span className="text-xs font-medium text-white">{uploadingStory ? 'Uploading...' : 'Add Story'}</span>
                <input
                  ref={storyInputRef}
                  type="file"
                  accept="image/*,video/*"
                  className="hidden"
                  onChange={(e) => void handleUploadStory(e)}
                />
              </button>

              {stories.map((story) => (
                <button
                  key={story.id}
                  type="button"
                  onClick={() => void openStoryViewer(story)}
                  className={`relative shrink-0 w-24 h-36 rounded-2xl overflow-hidden border-2 transition-transform hover:scale-[1.02] ${
                    story.viewed_by_me ? 'border-[#2A2E39]' : 'border-[#FF334F]'
                  }`}
                >
                  {story.media_type === 'video' ? (
                    <video src={story.media_url} className="w-full h-full object-cover" muted />
                  ) : (
                    <SafeImage src={story.media_url} alt={story.caption || story.author_name} className="w-full h-full object-cover" />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />
                  <span className="absolute bottom-2 left-2 right-2 text-[11px] font-medium text-white truncate text-left">
                    {story.author_name}
                  </span>
                </button>
              ))}
            </div>

            {/* Post Composer */}
            <form onSubmit={(e) => void handlePublishPost(e)} className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-4 space-y-3">
              <div className="flex items-start gap-3">
                <UserAvatar src={user?.avatar_url} name={user?.name || 'You'} />
                <textarea
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Share an update, photo, or short video with the community..."
                  rows={3}
                  className="flex-1 bg-transparent text-sm text-white placeholder-[#717684] focus:outline-none resize-none leading-relaxed"
                />
              </div>

              {previews.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-2">
                  {previews.map((p, idx) => (
                    <div key={p.url} className="relative rounded-xl overflow-hidden bg-[#101114] aspect-[4/3]">
                      {p.type === 'video' ? (
                        <video src={p.url} controls className="w-full h-full object-cover" />
                      ) : (
                        <img src={p.url} alt={p.name} className="w-full h-full object-cover" />
                      )}
                      <button
                        type="button"
                        onClick={() => removeMediaAt(idx)}
                        className="absolute top-1.5 right-1.5 h-7 w-7 rounded-full bg-black/75 text-white flex items-center justify-center hover:bg-[#FF334F]"
                        aria-label="Remove media"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {posting && uploadProgress > 0 && (
                <div className="w-full h-1.5 rounded-full bg-[#101114] overflow-hidden">
                  <div className="h-full bg-[#FF334F] transition-all" style={{ width: `${uploadProgress}%` }} />
                </div>
              )}

              <div className="flex items-center justify-between pt-2 border-t border-[#2A2E39]">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-[#A0A4AE] hover:text-white hover:bg-[#23262F] transition-colors"
                  >
                    <ImageIcon className="h-4 w-4" />
                    <span>Photo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-[#A0A4AE] hover:text-white hover:bg-[#23262F] transition-colors"
                  >
                    <Video className="h-4 w-4" />
                    <span>Video</span>
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept="image/*,video/*"
                    className="hidden"
                    onChange={handleSelectFiles}
                  />
                </div>
                <button
                  type="submit"
                  disabled={posting || (!content.trim() && files.length === 0)}
                  className="px-4 py-2 rounded-xl bg-[#FF334F] text-xs font-semibold text-white hover:bg-[#E62944] disabled:opacity-50 transition-colors min-h-[38px]"
                >
                  {posting ? `Uploading ${uploadProgress}%` : 'Publish'}
                </button>
              </div>
            </form>

            {/* Posts Stream */}
            {loading ? (
              <div className="space-y-4">
                <SkeletonBlock className="h-72 rounded-2xl" />
                <SkeletonBlock className="h-72 rounded-2xl" />
              </div>
            ) : posts.length === 0 ? (
              <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-10 text-center text-sm text-[#A0A4AE]">
                No posts yet in this view. Publish your first update above.
              </div>
            ) : (
              <div className="space-y-4">
                {posts.map((post) => {
                  const comments = commentsByPost[post.id] || [];
                  return (
                    <article key={post.id} className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] overflow-hidden">
                      <div className="p-4 flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <UserAvatar src={post.author_avatar} name={post.author_name} />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-sm font-semibold text-white">
                              <span className="truncate">{post.author_name}</span>
                              {post.author_verified === 1 && <BadgeCheck className="h-4 w-4 text-[#FF334F] shrink-0" />}
                            </div>
                            <div className="text-xs text-[#A0A4AE] flex items-center gap-1.5">
                              <span>@{post.author_username}</span>
                              <span aria-hidden="true">·</span>
                              <span>{timeAgo(post.created_at)}</span>
                            </div>
                          </div>
                        </div>
                        {post.user_id === user?.id && (
                          <button
                            type="button"
                            onClick={() => void handleDeletePost(post.id)}
                            className="p-2 text-[#A0A4AE] hover:text-[#FF334F] transition-colors"
                            aria-label="Delete post"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>

                      {post.content && (
                        <p className="px-4 pb-3 text-[15px] text-white/95 leading-relaxed whitespace-pre-wrap">
                          {post.content}
                        </p>
                      )}

                      {post.media.length > 0 && (
                        <div className={`grid gap-1 ${post.media.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                          {post.media.map((m) =>
                            m.media_type === 'video' ? (
                              <video key={m.id} src={m.url} controls className="w-full max-h-[480px] bg-black object-cover" />
                            ) : (
                              <SafeImage key={m.id} src={m.url} alt={`Post by ${post.author_name}`} className="w-full max-h-[480px] object-cover" />
                            )
                          )}
                        </div>
                      )}

                      <div className="px-4 py-2.5 flex items-center justify-between border-t border-[#2A2E39] text-xs text-[#A0A4AE]">
                        <span>{post.likes_count} likes · {post.comments_count} comments · {post.shares_count} shares</span>
                      </div>

                      <div className="px-2 py-1.5 grid grid-cols-3 border-t border-[#2A2E39]">
                        <button
                          type="button"
                          onClick={() => void handleLike(post)}
                          className={`flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-medium transition-colors min-h-[44px] ${
                            post.liked_by_me ? 'text-[#FF334F]' : 'text-[#A0A4AE] hover:text-white hover:bg-[#23262F]'
                          }`}
                        >
                          <Heart className={`h-4 w-4 ${post.liked_by_me ? 'fill-[#FF334F]' : ''}`} />
                          <span>Like</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void toggleComments(post.id)}
                          className="flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-medium text-[#A0A4AE] hover:text-white hover:bg-[#23262F] transition-colors min-h-[44px]"
                        >
                          <MessageCircle className="h-4 w-4" />
                          <span>Comment</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleShare(post)}
                          className={`flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-medium transition-colors min-h-[44px] ${
                            post.shared_by_me ? 'text-emerald-400' : 'text-[#A0A4AE] hover:text-white hover:bg-[#23262F]'
                          }`}
                        >
                          <Share2 className="h-4 w-4" />
                          <span>Share</span>
                        </button>
                      </div>

                      {openCommentsPostId === post.id && (
                        <div className="px-4 py-4 border-t border-[#2A2E39] bg-[#14161B] space-y-3">
                          {comments.map((c) => (
                            <div key={c.id} className={`flex items-start gap-2.5 ${c.parent_id ? 'ml-8' : ''}`}>
                              <UserAvatar src={c.author_avatar} name={c.author_name} size="sm" />
                              <div className="flex-1 min-w-0">
                                <div className="text-xs font-semibold text-white">
                                  {c.author_name}{' '}
                                  <span className="font-normal text-[#717684]">{timeAgo(c.created_at)}</span>
                                </div>
                                <p className="text-sm text-[#E5E7EB] mt-0.5">{c.body}</p>
                                <div className="mt-1 flex items-center gap-4 text-xs text-[#A0A4AE]">
                                  <button type="button" onClick={() => void handleLikeComment(post.id, c.id)} className={c.liked_by_me ? 'text-[#FF334F]' : 'hover:text-white'}>
                                    Like ({c.likes_count})
                                  </button>
                                  <button type="button" onClick={() => setReplyTo(c)} className="hover:text-white">
                                    Reply
                                  </button>
                                  {c.user_id === user?.id && (
                                    <button type="button" onClick={() => void handleDeleteComment(post.id, c.id)} className="hover:text-[#FF334F]">
                                      Delete
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          ))}

                          {replyTo && (
                            <div className="text-xs text-[#A0A4AE] flex items-center justify-between">
                              <span>Replying to @{replyTo.author_username}</span>
                              <button type="button" onClick={() => setReplyTo(null)} className="text-[#FF334F]">Cancel</button>
                            </div>
                          )}

                          <div className="flex items-center gap-2 pt-1">
                            <input
                              value={commentDraft}
                              onChange={(e) => setCommentDraft(e.target.value)}
                              placeholder="Write a thoughtful comment..."
                              className="flex-1 rounded-xl bg-[#101114] border border-[#2A2E39] px-3.5 py-2 text-sm text-white placeholder-[#717684] focus:outline-none focus:border-[#FF334F]"
                            />
                            <button
                              type="button"
                              onClick={() => void handleSubmitComment(post.id)}
                              className="p-2.5 rounded-xl bg-[#FF334F] text-white hover:bg-[#E62944]"
                              aria-label="Send comment"
                            >
                              <Send className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      {/* Right Sidebar: Transparent Social Reward Rules */}
      <aside className="space-y-4">
        <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-white">Social Engagement Rewards</h2>
            <p className="text-xs text-[#A0A4AE] mt-1 leading-relaxed">
              Earn once per unique eligible action on other members’ posts. Self-engagement is never rewarded.
            </p>
          </div>
          <div className="divide-y divide-[#2A2E39]">
            {rules.map((r) => (
              <div key={r.action_type} className="py-3 flex items-center justify-between text-sm">
                <div>
                  <div className="font-medium text-white capitalize">{r.action_type}</div>
                  <div className="text-xs text-[#A0A4AE]">
                    {r.is_enabled ? `${r.daily_limit}/day · Level ${r.min_level}+` : 'Paused'}
                  </div>
                </div>
                <span className="font-mono tabular-nums text-xs text-white">
                  {r.is_enabled ? `+${formatMoney(r.reward_amount, 3)}` : '—'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </aside>

      {/* Story Viewer Modal */}
      {activeStory && (
        <div className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="relative w-full max-w-sm rounded-3xl overflow-hidden bg-[#1B1D23] border border-[#2A2E39]">
            <button
              type="button"
              onClick={() => setActiveStory(null)}
              className="absolute top-3 right-3 z-10 h-9 w-9 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-[#FF334F]"
              aria-label="Close story"
            >
              <X className="h-5 w-5" />
            </button>
            <div className="aspect-[9/14] bg-black relative">
              {activeStory.media_type === 'video' ? (
                <video src={activeStory.media_url} controls autoPlay className="w-full h-full object-cover" />
              ) : (
                <SafeImage src={activeStory.media_url} alt={activeStory.caption} className="w-full h-full object-cover" />
              )}
              <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent p-4 space-y-3">
                <div className="flex items-center justify-between text-xs text-white/90">
                  <span className="font-semibold">{activeStory.author_name}</span>
                  <span className="inline-flex items-center gap-1"><Eye className="h-3.5 w-3.5" /> {activeStory.views_count}</span>
                </div>
                {activeStory.caption && <p className="text-sm text-white">{activeStory.caption}</p>}
                <div className="flex items-center gap-2">
                  {[
                    { k: 'heart', label: 'Heart' },
                    { k: 'fire', label: 'Fire' },
                    { k: 'clap', label: 'Clap' },
                  ].map((rx) => (
                    <button
                      key={rx.k}
                      type="button"
                      onClick={() => void reactToStory(activeStory.id, rx.k)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors ${
                        activeStory.my_reaction === rx.k ? 'bg-[#FF334F] text-white' : 'bg-white/15 text-white hover:bg-white/25'
                      }`}
                    >
                      {rx.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

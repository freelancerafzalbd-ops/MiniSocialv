import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { CalendarCheck2, ExternalLink, Upload, CheckCircle2, Clock } from 'lucide-react';
import { api, extractErrorMessage, formatMoney, timeAgo } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { SkeletonBlock } from '../components/Skeleton';
import type { EarningChannel } from '../types';

type EarnTab = 'channels' | 'jobs' | 'ptc' | 'links' | 'surveys' | 'social-tasks' | 'checkin';

interface MicroJob {
  id: number;
  title: string;
  category: string;
  description: string;
  instructions: string;
  proof_hint: string;
  reward_amount: number;
  total_slots: number;
  used_slots: number;
  min_level: number;
  target_url: string | null;
  my_today_submissions: number;
  daily_limit_per_user: number;
}

interface PtcAd {
  id: number;
  title: string;
  description: string;
  target_url: string;
  reward_amount: number;
  duration_seconds: number;
  daily_limit_per_user: number;
  my_today_views: number;
  impressions_count: number;
  clicks_count: number;
}

interface ShortLink {
  id: number;
  title: string;
  provider_name: string;
  target_url: string;
  reward_amount: number;
  daily_limit_per_user: number;
  min_wait_seconds: number;
  my_today_done: number;
}

interface SurveyItem {
  id: number;
  title: string;
  description: string;
  reward_amount: number;
  estimated_minutes: number;
  my_today_done: number;
  daily_limit_per_user: number;
  questions: Array<{ id: string; prompt: string; type: 'choice' | 'text'; options?: string[] }>;
}

interface SocialTaskItem {
  id: number;
  platform: string;
  title: string;
  instructions: string;
  target_url: string;
  reward_amount: number;
  my_today_done: number;
  daily_limit_per_user: number;
}

export const EarnPage: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const initialTab = (params.get('tab') as EarnTab) || 'channels';
  const [tab, setTab] = useState<EarnTab>(initialTab);
  const { refreshUser } = useAuth();
  const { showToast } = useToast();
  const isOnline = useOnlineStatus();

  const [channels, setChannels] = useState<EarningChannel[]>([]);
  const [jobs, setJobs] = useState<MicroJob[]>([]);
  const [jobSubs, setJobSubs] = useState<Array<Record<string, unknown>>>([]);
  const [ptcAds, setPtcAds] = useState<PtcAd[]>([]);
  const [shortLinks, setShortLinks] = useState<ShortLink[]>([]);
  const [surveys, setSurveys] = useState<SurveyItem[]>([]);
  const [socialTasks, setSocialTasks] = useState<SocialTaskItem[]>([]);
  const [checkin, setCheckin] = useState<{
    config: Array<{ day_number: number; reward_amount: number; label: string }>;
    claimed_today: boolean;
    current_streak: number;
    next_day: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  // Micro job modal
  const [selectedJob, setSelectedJob] = useState<MicroJob | null>(null);
  const [proofText, setProofText] = useState('');
  const [proofFile, setProofFile] = useState<File | null>(null);

  // PTC active timer session
  const [activePtc, setActivePtc] = useState<{ ad: PtcAd; token: string; remaining: number } | null>(null);

  // Short link active verification session
  const [activeLink, setActiveLink] = useState<{ link: ShortLink; token: string; remaining: number } | null>(null);

  // Survey active modal
  const [activeSurvey, setActiveSurvey] = useState<SurveyItem | null>(null);
  const [surveyAnswers, setSurveyAnswers] = useState<Record<string, string>>({});

  // Social task modal
  const [activeSocialTask, setActiveSocialTask] = useState<SocialTaskItem | null>(null);
  const [socialHandle, setSocialHandle] = useState('');
  const [socialProofUrl, setSocialProofUrl] = useState('');
  const [socialFile, setSocialFile] = useState<File | null>(null);

  // Advertiser campaign form
  const [showCampaignForm, setShowCampaignForm] = useState(false);
  const [campTitle, setCampTitle] = useState('');
  const [campUrl, setCampUrl] = useState('');
  const [campDesc, setCampDesc] = useState('');

  const switchTab = (next: EarnTab) => {
    setTab(next);
    setParams({ tab: next });
  };

  const loadTabData = useCallback(async () => {
    setLoading(true);
    try {
      if (tab === 'channels') {
        const res = await api.get('/earn/channels');
        setChannels(res.data.data || []);
      } else if (tab === 'jobs') {
        const res = await api.get('/earn/jobs');
        setJobs(res.data.data.jobs || []);
        setJobSubs(res.data.data.submissions || []);
      } else if (tab === 'ptc') {
        const res = await api.get('/earn/ptc');
        setPtcAds(res.data.data.ads || []);
      } else if (tab === 'links') {
        const res = await api.get('/earn/short-links');
        setShortLinks(res.data.data || []);
      } else if (tab === 'surveys') {
        const res = await api.get('/earn/surveys');
        setSurveys(res.data.data.surveys || []);
      } else if (tab === 'social-tasks') {
        const res = await api.get('/earn/social-tasks');
        setSocialTasks(res.data.data.tasks || []);
      } else if (tab === 'checkin') {
        const res = await api.get('/earn/daily-checkin');
        setCheckin(res.data.data);
      }
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [tab, showToast]);

  useEffect(() => {
    void loadTabData();
  }, [loadTabData]);

  // Countdown tick for PTC
  useEffect(() => {
    if (!activePtc || activePtc.remaining <= 0) return;
    const t = window.setTimeout(() => {
      setActivePtc((prev) => (prev ? { ...prev, remaining: Math.max(0, prev.remaining - 1) } : null));
    }, 1000);
    return () => window.clearTimeout(t);
  }, [activePtc]);

  // Countdown tick for Short Link
  useEffect(() => {
    if (!activeLink || activeLink.remaining <= 0) return;
    const t = window.setTimeout(() => {
      setActiveLink((prev) => (prev ? { ...prev, remaining: Math.max(0, prev.remaining - 1) } : null));
    }, 1000);
    return () => window.clearTimeout(t);
  }, [activeLink]);

  const handleClaimCheckin = async () => {
    if (!isOnline) {
      showToast('Connect to the internet to claim rewards.', 'error');
      return;
    }
    try {
      const res = await api.post('/earn/daily-checkin/claim');
      showToast(res.data.message, 'success');
      await Promise.all([loadTabData(), refreshUser()]);
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const handleSubmitJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedJob) return;
    try {
      const fd = new FormData();
      fd.append('proof_text', proofText);
      if (proofFile) fd.append('screenshot', proofFile);
      const res = await api.post(`/earn/jobs/${selectedJob.id}/submit`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      showToast(res.data.message, 'success');
      setSelectedJob(null);
      setProofText('');
      setProofFile(null);
      await Promise.all([loadTabData(), refreshUser()]);
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const handleStartPtc = async (ad: PtcAd) => {
    if (!isOnline) {
      showToast('PTC verification requires an active connection.', 'error');
      return;
    }
    try {
      const res = await api.post(`/earn/ptc/${ad.id}/start`);
      setActivePtc({ ad, token: res.data.data.session_token, remaining: res.data.data.duration_seconds });
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const handleCompletePtc = async () => {
    if (!activePtc) return;
    try {
      const res = await api.post(`/earn/ptc/${activePtc.ad.id}/complete`, { session_token: activePtc.token });
      showToast(res.data.message, 'success');
      setActivePtc(null);
      await Promise.all([loadTabData(), refreshUser()]);
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const handleStartLink = async (link: ShortLink) => {
    try {
      const res = await api.post(`/earn/short-links/${link.id}/start`);
      setActiveLink({ link, token: res.data.data.verification_token, remaining: res.data.data.min_wait_seconds });
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const handleVerifyLink = async () => {
    if (!activeLink) return;
    try {
      const res = await api.post(`/earn/short-links/${activeLink.link.id}/verify`, { verification_token: activeLink.token });
      showToast(res.data.message, 'success');
      setActiveLink(null);
      await Promise.all([loadTabData(), refreshUser()]);
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const handleSubmitSurvey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSurvey) return;
    try {
      const res = await api.post(`/earn/surveys/${activeSurvey.id}/submit`, { answers: surveyAnswers });
      showToast(res.data.message, 'success');
      setActiveSurvey(null);
      setSurveyAnswers({});
      await Promise.all([loadTabData(), refreshUser()]);
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const handleSubmitSocialTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSocialTask) return;
    try {
      const fd = new FormData();
      fd.append('account_handle', socialHandle);
      if (socialProofUrl) fd.append('proof_url', socialProofUrl);
      if (socialFile) fd.append('screenshot', socialFile);
      const res = await api.post(`/earn/social-tasks/${activeSocialTask.id}/submit`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      showToast(res.data.message, 'success');
      setActiveSocialTask(null);
      setSocialHandle('');
      setSocialProofUrl('');
      setSocialFile(null);
      await Promise.all([loadTabData(), refreshUser()]);
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const handleCreatePtcCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.post('/earn/ptc/campaigns', {
        title: campTitle,
        target_url: campUrl,
        description: campDesc,
        total_views: 500,
        duration_seconds: 10,
        reward_amount: 0.015,
      });
      showToast(res.data.message, 'success');
      setShowCampaignForm(false);
      setCampTitle('');
      setCampUrl('');
      setCampDesc('');
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  const TABS: Array<{ key: EarnTab; label: string }> = [
    { key: 'channels', label: '15 Channels' },
    { key: 'jobs', label: 'Micro Jobs' },
    { key: 'ptc', label: 'PTC Ads' },
    { key: 'links', label: 'Short Links' },
    { key: 'surveys', label: 'Surveys' },
    { key: 'social-tasks', label: 'Social Tasks' },
    { key: 'checkin', label: 'Check-In' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-white">Earn Center</h1>
        <p className="text-sm text-[#A0A4AE] mt-1">All channel rewards, limits, and approvals are loaded dynamically from the server.</p>
      </div>

      {/* Horizontal Tab Bar */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => switchTab(t.key)}
            className={`px-3.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors min-h-[40px] ${
              tab === t.key ? 'bg-[#FF334F] text-white' : 'bg-[#1B1D23] border border-[#2A2E39] text-[#A0A4AE] hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <SkeletonBlock className="h-36 rounded-2xl" />
          <SkeletonBlock className="h-36 rounded-2xl" />
          <SkeletonBlock className="h-36 rounded-2xl" />
        </div>
      ) : tab === 'channels' ? (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {channels.map((ch) => (
            <div key={ch.id} className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-base font-semibold text-white">{ch.title}</h3>
                  <span className="font-mono tabular-nums text-sm font-medium text-[#FF334F] shrink-0">
                    {formatMoney(ch.reward_amount, 3)}
                  </span>
                </div>
                <div className="mt-1 text-xs text-[#A0A4AE]">
                  {ch.category} · {ch.approval_mode} review · Level {ch.min_level}+
                </div>
                <p className="mt-3 text-xs text-[#A0A4AE] leading-relaxed">{ch.description}</p>
              </div>
              <div className="pt-3 border-t border-[#2A2E39] flex items-center justify-between text-xs">
                <span className="text-[#A0A4AE] font-mono tabular-nums">
                  {ch.done_today}/{ch.daily_limit} today
                </span>
                {ch.route_key === 'social' ? (
                  <Link to="/social" className="text-white font-medium hover:text-[#FF334F]">Open Feed</Link>
                ) : ch.route_key === 'referrals' ? (
                  <Link to="/more" className="text-white font-medium hover:text-[#FF334F]">Invite</Link>
                ) : (
                  <button
                    type="button"
                    disabled={!ch.is_enabled}
                    onClick={() => switchTab((ch.route_key as EarnTab) || 'jobs')}
                    className="text-white font-medium hover:text-[#FF334F] disabled:opacity-40"
                  >
                    {ch.is_enabled ? 'Start' : 'Paused'}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : tab === 'jobs' ? (
        <div className="space-y-6">
          <div className="grid sm:grid-cols-2 gap-4">
            {jobs.map((job) => (
              <div key={job.id} className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="text-base font-semibold text-white">{job.title}</h3>
                    <span className="font-mono tabular-nums text-sm font-semibold text-emerald-400 shrink-0">
                      +{formatMoney(job.reward_amount, 2)}
                    </span>
                  </div>
                  <div className="text-xs text-[#A0A4AE] mt-1">
                    {job.category} · {job.total_slots - job.used_slots} slots left · Level {job.min_level}+
                  </div>
                  <p className="text-xs text-[#A0A4AE] mt-3 leading-relaxed">{job.description}</p>
                </div>
                <button
                  type="button"
                  disabled={job.my_today_submissions >= job.daily_limit_per_user}
                  onClick={() => setSelectedJob(job)}
                  className="w-full rounded-xl bg-[#FF334F] py-2.5 text-xs font-semibold text-white hover:bg-[#E62944] disabled:bg-[#23262F] disabled:text-[#A0A4AE] min-h-[42px]"
                >
                  {job.my_today_submissions >= job.daily_limit_per_user ? 'Daily Limit Completed' : 'View Instructions & Submit'}
                </button>
              </div>
            ))}
          </div>

          {jobSubs.length > 0 && (
            <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5">
              <h3 className="text-sm font-semibold text-white mb-3">Submission History</h3>
              <div className="divide-y divide-[#2A2E39]">
                {jobSubs.map((s) => (
                  <div key={String(s.id)} className="py-3 flex items-center justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <div className="text-white truncate">{String(s.job_title)}</div>
                      <div className="text-xs text-[#A0A4AE]">{String(s.status)} · {timeAgo(String(s.created_at))}</div>
                    </div>
                    <span className="font-mono tabular-nums text-xs text-white shrink-0">{formatMoney(Number(s.reward_amount), 2)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : tab === 'ptc' ? (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowCampaignForm(!showCampaignForm)}
              className="px-4 py-2 rounded-xl bg-[#1B1D23] border border-[#2A2E39] text-xs font-medium text-white hover:border-[#FF334F]"
            >
              {showCampaignForm ? 'Cancel' : 'Submit Advertiser Campaign'}
            </button>
          </div>

          {showCampaignForm && (
            <form onSubmit={(e) => void handleCreatePtcCampaign(e)} className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 space-y-3">
              <h3 className="text-sm font-semibold text-white">New PTC Campaign (Requires Admin Approval)</h3>
              <div className="grid sm:grid-cols-2 gap-3">
                <input value={campTitle} onChange={(e) => setCampTitle(e.target.value)} placeholder="Campaign title" required className="rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-sm text-white" />
                <input value={campUrl} onChange={(e) => setCampUrl(e.target.value)} placeholder="https://yourdomain.com" required className="rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-sm text-white" />
              </div>
              <input value={campDesc} onChange={(e) => setCampDesc(e.target.value)} placeholder="Short campaign description" className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-sm text-white" />
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#FF334F] text-xs font-semibold text-white hover:bg-[#E62944]">Submit for Approval</button>
            </form>
          )}

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {ptcAds.map((ad) => (
              <div key={ad.id} className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">{ad.title}</h3>
                    <span className="font-mono tabular-nums text-xs text-emerald-400 shrink-0">+{formatMoney(ad.reward_amount, 3)}</span>
                  </div>
                  <p className="text-xs text-[#A0A4AE] mt-2">{ad.description}</p>
                  <div className="text-xs text-[#717684] mt-3">{ad.duration_seconds}s verified timer · {ad.clicks_count} views</div>
                </div>
                <button
                  type="button"
                  disabled={ad.my_today_views >= ad.daily_limit_per_user}
                  onClick={() => void handleStartPtc(ad)}
                  className="w-full rounded-xl bg-[#FF334F] py-2.5 text-xs font-semibold text-white hover:bg-[#E62944] disabled:bg-[#23262F] disabled:text-[#A0A4AE] min-h-[42px]"
                >
                  {ad.my_today_views >= ad.daily_limit_per_user ? 'Completed Today' : 'Start Verified View'}
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : tab === 'links' ? (
        <div className="grid sm:grid-cols-2 gap-4">
          {shortLinks.map((link) => (
            <div key={link.id} className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-base font-semibold text-white">{link.title}</h3>
                  <span className="font-mono tabular-nums text-sm text-emerald-400 shrink-0">+{formatMoney(link.reward_amount, 3)}</span>
                </div>
                <div className="text-xs text-[#A0A4AE] mt-1">{link.provider_name} · {link.my_today_done}/{link.daily_limit_per_user} today</div>
              </div>
              <button
                type="button"
                disabled={link.my_today_done >= link.daily_limit_per_user}
                onClick={() => void handleStartLink(link)}
                className="w-full rounded-xl bg-[#FF334F] py-2.5 text-xs font-semibold text-white hover:bg-[#E62944] disabled:bg-[#23262F] disabled:text-[#A0A4AE] min-h-[42px]"
              >
                {link.my_today_done >= link.daily_limit_per_user ? 'Daily Limit Reached' : 'Start Signed Verification'}
              </button>
            </div>
          ))}
        </div>
      ) : tab === 'surveys' ? (
        <div className="grid sm:grid-cols-2 gap-4">
          {surveys.map((s) => (
            <div key={s.id} className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-base font-semibold text-white">{s.title}</h3>
                  <span className="font-mono tabular-nums text-sm text-emerald-400 shrink-0">+{formatMoney(s.reward_amount, 2)}</span>
                </div>
                <div className="text-xs text-[#A0A4AE] mt-1">{s.estimated_minutes} min · {s.questions.length} questions</div>
                <p className="text-xs text-[#A0A4AE] mt-3">{s.description}</p>
              </div>
              <button
                type="button"
                disabled={s.my_today_done >= s.daily_limit_per_user}
                onClick={() => { setActiveSurvey(s); setSurveyAnswers({}); }}
                className="w-full rounded-xl bg-[#FF334F] py-2.5 text-xs font-semibold text-white hover:bg-[#E62944] disabled:bg-[#23262F] disabled:text-[#A0A4AE] min-h-[42px]"
              >
                {s.my_today_done >= s.daily_limit_per_user ? 'Submitted Today' : 'Take Survey'}
              </button>
            </div>
          ))}
        </div>
      ) : tab === 'social-tasks' ? (
        <div className="grid sm:grid-cols-2 gap-4">
          {socialTasks.map((st) => (
            <div key={st.id} className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-base font-semibold text-white">{st.title}</h3>
                  <span className="font-mono tabular-nums text-sm text-emerald-400 shrink-0">+{formatMoney(st.reward_amount, 2)}</span>
                </div>
                <div className="text-xs text-[#A0A4AE] mt-1 capitalize">{st.platform} · manual evidence review</div>
                <p className="text-xs text-[#A0A4AE] mt-3 leading-relaxed">{st.instructions}</p>
              </div>
              <button
                type="button"
                disabled={st.my_today_done >= st.daily_limit_per_user}
                onClick={() => setActiveSocialTask(st)}
                className="w-full rounded-xl bg-[#FF334F] py-2.5 text-xs font-semibold text-white hover:bg-[#E62944] disabled:bg-[#23262F] disabled:text-[#A0A4AE] min-h-[42px]"
              >
                {st.my_today_done >= st.daily_limit_per_user ? 'Evidence Submitted' : 'Submit Evidence'}
              </button>
            </div>
          ))}
        </div>
      ) : (
        /* Daily Check-In */
        <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                <CalendarCheck2 className="h-5 w-5 text-[#FF334F]" />
                <span>7-Day Check-In Streak</span>
              </h2>
              <p className="text-xs text-[#A0A4AE] mt-1">Current streak: {checkin?.current_streak ?? 0} consecutive day(s)</p>
            </div>
            <button
              type="button"
              disabled={checkin?.claimed_today}
              onClick={() => void handleClaimCheckin()}
              className="px-5 py-2.5 rounded-xl bg-[#FF334F] text-sm font-semibold text-white hover:bg-[#E62944] disabled:bg-[#23262F] disabled:text-[#A0A4AE] min-h-[44px]"
            >
              {checkin?.claimed_today ? 'Claimed Today' : `Claim Day ${checkin?.next_day ?? 1}`}
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            {(checkin?.config || []).map((day) => {
              const completed = checkin ? (checkin.claimed_today ? day.day_number <= checkin.current_streak : day.day_number <= checkin.current_streak) : false;
              const isNext = checkin && !checkin.claimed_today && day.day_number === checkin.next_day;
              return (
                <div
                  key={day.day_number}
                  className={`rounded-xl p-4 text-center border ${
                    completed
                      ? 'bg-emerald-500/10 border-emerald-500/40'
                      : isNext
                      ? 'bg-[#FF334F]/15 border-[#FF334F]'
                      : 'bg-[#101114] border-[#2A2E39]'
                  }`}
                >
                  <div className="text-xs text-[#A0A4AE]">{day.label}</div>
                  <div className="mt-2 font-mono tabular-nums text-base font-bold text-white">+{formatMoney(day.reward_amount, 2)}</div>
                  {completed && <CheckCircle2 className="h-4 w-4 text-emerald-400 mx-auto mt-2" />}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Micro Job Submit Modal */}
      {selectedJob && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 backdrop-blur-sm">
          <form onSubmit={(e) => void handleSubmitJob(e)} className="w-full max-w-lg rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-6 space-y-4">
            <h3 className="text-lg font-bold text-white">{selectedJob.title}</h3>
            <p className="text-xs text-[#A0A4AE] whitespace-pre-line leading-relaxed">{selectedJob.instructions}</p>
            {selectedJob.target_url && (
              <a href={selectedJob.target_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs text-[#FF334F] hover:underline">
                <span>Open Task Target</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            <div>
              <label className="block text-xs text-[#A0A4AE] mb-1.5">{selectedJob.proof_hint}</label>
              <textarea
                value={proofText}
                onChange={(e) => setProofText(e.target.value)}
                rows={3}
                required
                placeholder="Paste proof details here..."
                className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="inline-flex items-center gap-2 text-xs text-[#A0A4AE] cursor-pointer hover:text-white">
                <Upload className="h-4 w-4" />
                <span>{proofFile ? proofFile.name : 'Upload screenshot proof (optional)'}</span>
                <input type="file" accept="image/*" className="hidden" onChange={(e) => setProofFile(e.target.files?.[0] || null)} />
              </label>
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button type="button" onClick={() => setSelectedJob(null)} className="px-4 py-2 rounded-xl bg-[#23262F] text-xs text-white">Cancel</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#FF334F] text-xs font-semibold text-white">Submit Proof</button>
            </div>
          </form>
        </div>
      )}

      {/* Active PTC Timer Modal */}
      {activePtc && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-6 text-center space-y-4">
            <Clock className="h-8 w-8 text-[#FF334F] mx-auto" />
            <h3 className="text-lg font-bold text-white">{activePtc.ad.title}</h3>
            <p className="text-xs text-[#A0A4AE]">{activePtc.ad.description}</p>
            <a href={activePtc.ad.target_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs text-[#FF334F] hover:underline">
              <span>Visit Sponsor Page</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <div className="font-mono tabular-nums text-3xl font-bold text-white">
              {activePtc.remaining > 0 ? `${activePtc.remaining}s` : 'Ready'}
            </div>
            <p className="text-[11px] text-[#717684]">Completion timestamp is signed and validated on the server before crediting.</p>
            <div className="flex gap-3">
              <button type="button" onClick={() => setActivePtc(null)} className="flex-1 py-2.5 rounded-xl bg-[#23262F] text-xs text-white">Cancel</button>
              <button
                type="button"
                disabled={activePtc.remaining > 0}
                onClick={() => void handleCompletePtc()}
                className="flex-1 py-2.5 rounded-xl bg-[#FF334F] text-xs font-semibold text-white disabled:opacity-40"
              >
                Verify & Claim
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Active Short Link Modal */}
      {activeLink && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-6 text-center space-y-4">
            <h3 className="text-lg font-bold text-white">{activeLink.link.title}</h3>
            <a href={activeLink.link.target_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs text-[#FF334F] hover:underline">
              <span>Open Destination Link</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <div className="font-mono tabular-nums text-2xl font-bold text-white">
              {activeLink.remaining > 0 ? `${activeLink.remaining}s` : 'Token Ready'}
            </div>
            <div className="flex gap-3">
              <button type="button" onClick={() => setActiveLink(null)} className="flex-1 py-2.5 rounded-xl bg-[#23262F] text-xs text-white">Cancel</button>
              <button
                type="button"
                disabled={activeLink.remaining > 0}
                onClick={() => void handleVerifyLink()}
                className="flex-1 py-2.5 rounded-xl bg-[#FF334F] text-xs font-semibold text-white disabled:opacity-40"
              >
                Verify Signature
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Survey Modal */}
      {activeSurvey && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 backdrop-blur-sm">
          <form onSubmit={(e) => void handleSubmitSurvey(e)} className="w-full max-w-lg rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-6 space-y-4 max-h-[85vh] overflow-y-auto">
            <h3 className="text-lg font-bold text-white">{activeSurvey.title}</h3>
            {activeSurvey.questions.map((q) => (
              <div key={q.id} className="space-y-2">
                <label className="block text-sm text-white">{q.prompt}</label>
                {q.type === 'choice' && q.options ? (
                  <div className="grid sm:grid-cols-2 gap-2">
                    {q.options.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setSurveyAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                        className={`px-3 py-2 rounded-xl text-xs text-left border ${
                          surveyAnswers[q.id] === opt ? 'border-[#FF334F] bg-[#FF334F]/15 text-white' : 'border-[#2A2E39] bg-[#101114] text-[#A0A4AE]'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                ) : (
                  <input
                    value={surveyAnswers[q.id] || ''}
                    onChange={(e) => setSurveyAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                    required
                    className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-sm text-white"
                  />
                )}
              </div>
            ))}
            <div className="flex justify-end gap-3 pt-2">
              <button type="button" onClick={() => setActiveSurvey(null)} className="px-4 py-2 rounded-xl bg-[#23262F] text-xs text-white">Cancel</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#FF334F] text-xs font-semibold text-white">Submit Survey</button>
            </div>
          </form>
        </div>
      )}

      {/* Social Task Evidence Modal */}
      {activeSocialTask && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 backdrop-blur-sm">
          <form onSubmit={(e) => void handleSubmitSocialTask(e)} className="w-full max-w-md rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-6 space-y-4">
            <h3 className="text-lg font-bold text-white">{activeSocialTask.title}</h3>
            <p className="text-xs text-[#A0A4AE]">{activeSocialTask.instructions}</p>
            <a href={activeSocialTask.target_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs text-[#FF334F] hover:underline">
              <span className="capitalize">Open {activeSocialTask.platform}</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <input
              value={socialHandle}
              onChange={(e) => setSocialHandle(e.target.value)}
              placeholder={`Your ${activeSocialTask.platform} handle/username`}
              required
              className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-sm text-white"
            />
            <input
              value={socialProofUrl}
              onChange={(e) => setSocialProofUrl(e.target.value)}
              placeholder="Proof URL (optional)"
              className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3 py-2 text-sm text-white"
            />
            <label className="inline-flex items-center gap-2 text-xs text-[#A0A4AE] cursor-pointer hover:text-white">
              <Upload className="h-4 w-4" />
              <span>{socialFile ? socialFile.name : 'Upload screenshot evidence'}</span>
              <input type="file" accept="image/*" className="hidden" onChange={(e) => setSocialFile(e.target.files?.[0] || null)} />
            </label>
            <div className="flex justify-end gap-3 pt-2">
              <button type="button" onClick={() => setActiveSocialTask(null)} className="px-4 py-2 rounded-xl bg-[#23262F] text-xs text-white">Cancel</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#FF334F] text-xs font-semibold text-white">Submit for Review</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

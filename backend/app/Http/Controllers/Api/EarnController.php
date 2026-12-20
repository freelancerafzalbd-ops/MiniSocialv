<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Services\LedgerService;
use App\Services\SignedTokenService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

class EarnController extends Controller
{
    public function __construct(
        private readonly LedgerService $ledger,
        private readonly SignedTokenService $signer
    ) {
    }

    private function recordApprovedInTx(int $userId, string $channelSlug, string $sourceType, int $sourceId, float $amount, string $note, string $ip, string $idempotencyKey): void
    {
        $this->ledger->creditInTx($userId, $amount, 'earning', $note, $sourceType, $sourceId, $idempotencyKey, true, false);
        DB::table('earning_transactions')->insert([
            'user_id' => $userId,
            'channel_slug' => $channelSlug,
            'source_type' => $sourceType,
            'source_id' => $sourceId,
            'amount' => round($amount, 4),
            'status' => 'approved',
            'note' => $note,
            'ip_address' => substr($ip, 0, 64),
            'created_at' => now(),
            'reviewed_at' => now(),
        ]);
    }

    private function safeHttpUrl(?string $url): ?string
    {
        $url = trim((string) $url);
        if ($url === '') {
            return null;
        }
        return preg_match('#^https?://#i', $url) && filter_var($url, FILTER_VALIDATE_URL) ? $url : null;
    }

    public function channels(Request $request): JsonResponse
    {
        $user = $request->user('sanctum');
        $userId = $user?->id ?? 0;
        $userLevel = $user?->level ?? 1;
        $now = now();

        $rows = DB::table('earning_channels')->orderBy('sort_order')->get();
        $enriched = $rows->map(function ($ch) use ($userId, $userLevel, $now) {
            $doneToday = $userId > 0
                ? DB::table('earning_transactions')
                    ->where('user_id', $userId)
                    ->where('channel_slug', $ch->slug)
                    ->whereDate('created_at', today())
                    ->whereIn('status', ['approved', 'pending'])
                    ->count()
                : 0;
            $totalCompleted = $userId > 0
                ? DB::table('earning_transactions')
                    ->where('user_id', $userId)
                    ->where('channel_slug', $ch->slug)
                    ->where('status', 'approved')
                    ->count()
                : 0;
            $totalEarned = $userId > 0
                ? (float) DB::table('earning_transactions')
                    ->where('user_id', $userId)
                    ->where('channel_slug', $ch->slug)
                    ->where('status', 'approved')
                    ->sum('amount')
                : 0.0;

            $dateOk = (! $ch->starts_at || $ch->starts_at <= $now) && (! $ch->ends_at || $ch->ends_at >= $now);
            $eligible = (bool) $ch->is_enabled && $dateOk && $userLevel >= (int) $ch->min_level && $doneToday < (int) $ch->daily_limit;

            return array_merge((array) $ch, [
                'done_today' => $doneToday,
                'total_completed' => $totalCompleted,
                'total_earned' => round($totalEarned, 4),
                'eligible' => $eligible,
            ]);
        });

        return response()->json(['success' => true, 'data' => $enriched]);
    }

    public function history(Request $request): JsonResponse
    {
        $rows = DB::table('earning_transactions')
            ->where('user_id', $request->user()->id)
            ->orderByDesc('created_at')
            ->limit(100)
            ->get(['id', 'channel_slug', 'source_type', 'source_id', 'amount', 'status', 'note', 'created_at', 'reviewed_at']);

        return response()->json(['success' => true, 'data' => $rows]);
    }

    public function dailyCheckin(Request $request): JsonResponse
    {
        $userId = $request->user()->id;
        $config = DB::table('daily_checkin_config')->orderBy('day_number')->get();
        $history = DB::table('daily_checkins')
            ->where('user_id', $userId)
            ->orderByDesc('checkin_date')
            ->limit(30)
            ->get(['checkin_date', 'streak_day', 'reward_amount', 'created_at']);

        $today = now()->toDateString();
        $yesterday = now()->subDay()->toDateString();
        $claimedToday = $history->contains(fn ($h) => $h->checkin_date === $today);
        $latest = $history->first();

        $currentStreak = 0;
        if ($claimedToday && $latest) {
            $currentStreak = (int) $latest->streak_day;
        } elseif ($latest && $latest->checkin_date === $yesterday) {
            $currentStreak = (int) $latest->streak_day;
        }
        $nextDay = $currentStreak >= 7 ? 1 : $currentStreak + 1;

        return response()->json([
            'success' => true,
            'data' => [
                'config' => $config,
                'history' => $history,
                'claimed_today' => $claimedToday,
                'current_streak' => $currentStreak,
                'next_day' => $nextDay,
            ],
        ]);
    }

    public function claimDailyCheckin(Request $request): JsonResponse
    {
        $enabled = DB::table('earning_channels')->where('slug', 'daily_checkin')->value('is_enabled');
        if (! $enabled) {
            return response()->json(['success' => false, 'message' => 'Daily check-in is currently paused by the administrator.'], 403);
        }

        $userId = $request->user()->id;
        $today = now()->toDateString();
        $yesterday = now()->subDay()->toDateString();
        $ip = (string) $request->ip();

        try {
            $result = DB::transaction(function () use ($userId, $today, $yesterday, $ip) {
                if (DB::table('daily_checkins')->where('user_id', $userId)->where('checkin_date', $today)->lockForUpdate()->exists()) {
                    throw new \RuntimeException('ALREADY_CLAIMED');
                }

                $last = DB::table('daily_checkins')->where('user_id', $userId)->orderByDesc('checkin_date')->first(['checkin_date', 'streak_day']);
                $streakDay = ($last && $last->checkin_date === $yesterday)
                    ? ((int) $last->streak_day >= 7 ? 1 : (int) $last->streak_day + 1)
                    : 1;

                $reward = (float) (DB::table('daily_checkin_config')->where('day_number', $streakDay)->value('reward_amount') ?? 0.02);
                $cid = DB::table('daily_checkins')->insertGetId([
                    'user_id' => $userId,
                    'checkin_date' => $today,
                    'streak_day' => $streakDay,
                    'reward_amount' => $reward,
                    'created_at' => now(),
                ]);

                $this->recordApprovedInTx($userId, 'daily_checkin', 'daily_checkin', $cid, $reward, "Daily check-in Day {$streakDay} reward", $ip, "checkin:{$userId}:{$today}");

                return ['streak_day' => $streakDay, 'reward_amount' => $reward];
            });

            return response()->json([
                'success' => true,
                'message' => "Day {$result['streak_day']} reward claimed (+\$" . number_format($result['reward_amount'], 2) . ')!',
                'data' => $result,
            ]);
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'ALREADY_CLAIMED') {
                return response()->json(['success' => false, 'message' => 'You have already claimed today’s check-in reward.'], 409);
            }
            return response()->json(['success' => false, 'message' => 'Could not claim check-in reward.'], 500);
        }
    }

    public function jobs(Request $request): JsonResponse
    {
        $userId = $request->user()->id;
        $jobs = DB::table('micro_jobs as j')
            ->where('j.status', 'active')
            ->whereColumn('j.used_slots', '<', 'j.total_slots')
            ->orderByDesc('j.reward_amount')
            ->orderByDesc('j.created_at')
            ->get()
            ->map(function ($job) use ($userId) {
                $job->my_today_submissions = DB::table('job_submissions')
                    ->where('job_id', $job->id)
                    ->where('user_id', $userId)
                    ->whereDate('created_at', today())
                    ->count();
                return $job;
            });

        $submissions = DB::table('job_submissions as s')
            ->join('micro_jobs as j', 'j.id', '=', 's.job_id')
            ->where('s.user_id', $userId)
            ->orderByDesc('s.created_at')
            ->limit(50)
            ->get(['s.id', 's.job_id', 's.proof_text', 's.screenshot_url', 's.reward_amount', 's.status', 's.admin_note', 's.created_at', 's.reviewed_at', 'j.title as job_title']);

        return response()->json(['success' => true, 'data' => ['jobs' => $jobs, 'submissions' => $submissions]]);
    }

    public function submitJob(Request $request, int $id): JsonResponse
    {
        $validated = $request->validate([
            'proof_text' => ['required', 'string', 'min:5', 'max:2000'],
            'screenshot' => ['nullable', 'file', 'mimes:jpg,jpeg,png,webp', 'max:10240'],
        ]);

        $user = $request->user();
        $ip = (string) $request->ip();
        $screenshotUrl = null;
        if ($request->hasFile('screenshot')) {
            $path = $request->file('screenshot')->store('proofs', 'public');
            $screenshotUrl = Storage::url($path);
        }

        try {
            $subId = DB::transaction(function () use ($id, $user, $validated, $screenshotUrl, $ip) {
                $job = DB::table('micro_jobs')->where('id', $id)->where('status', 'active')->lockForUpdate()->first();
                if (! $job) {
                    throw new \RuntimeException('NOT_FOUND');
                }
                if ((int) $job->used_slots >= (int) $job->total_slots) {
                    throw new \RuntimeException('FULL');
                }
                if ((int) $user->level < (int) $job->min_level) {
                    throw new \RuntimeException('LEVEL');
                }

                $countToday = DB::table('job_submissions')
                    ->where('job_id', $id)
                    ->where('user_id', $user->id)
                    ->whereDate('created_at', today())
                    ->count();
                if ($countToday >= (int) $job->daily_limit_per_user) {
                    throw new \RuntimeException('LIMIT');
                }

                $sid = DB::table('job_submissions')->insertGetId([
                    'job_id' => $id,
                    'user_id' => $user->id,
                    'proof_text' => trim($validated['proof_text']),
                    'screenshot_url' => $screenshotUrl,
                    'reward_amount' => $job->reward_amount,
                    'status' => 'pending',
                    'ip_address' => substr($ip, 0, 64),
                    'created_at' => now(),
                ]);

                DB::table('micro_jobs')->where('id', $id)->increment('used_slots');
                $this->ledger->addPendingEarningInTx($user->id, 'micro_jobs', 'micro_job', $sid, (float) $job->reward_amount, "Micro job submission: {$job->title}", $ip);

                return $sid;
            });

            return response()->json([
                'success' => true,
                'message' => 'Submission uploaded and added to pending review queue.',
                'data' => ['id' => $subId, 'screenshot_url' => $screenshotUrl],
            ], 201);
        } catch (\RuntimeException $e) {
            return match ($e->getMessage()) {
                'NOT_FOUND' => response()->json(['success' => false, 'message' => 'Micro job not found or paused.'], 404),
                'FULL' => response()->json(['success' => false, 'message' => 'All slots for this micro job have been claimed.'], 409),
                'LEVEL' => response()->json(['success' => false, 'message' => 'Your account level does not meet the requirement for this job.'], 403),
                'LIMIT' => response()->json(['success' => false, 'message' => 'Daily submission limit reached for this job.'], 429),
                default => response()->json(['success' => false, 'message' => 'Could not submit micro job proof.'], 500),
            };
        }
    }

    public function ptc(Request $request): JsonResponse
    {
        $userId = $request->user()->id;
        $ads = DB::table('ptc_ads as a')
            ->where('a.status', 'active')
            ->whereColumn('a.clicks_count', '<', 'a.total_views_bought')
            ->orderByDesc('a.reward_amount')
            ->get()
            ->map(function ($ad) use ($userId) {
                $ad->my_today_views = DB::table('ptc_views')
                    ->where('ad_id', $ad->id)
                    ->where('user_id', $userId)
                    ->where('status', 'completed')
                    ->whereDate('completed_at', today())
                    ->count();
                return $ad;
            });

        $myCampaigns = DB::table('ptc_ads')->where('advertiser_id', $userId)->orderByDesc('created_at')->get();

        return response()->json(['success' => true, 'data' => ['ads' => $ads, 'my_campaigns' => $myCampaigns]]);
    }

    public function startPtc(Request $request, int $id): JsonResponse
    {
        $userId = $request->user()->id;
        $ad = DB::table('ptc_ads')->where('id', $id)->where('status', 'active')->first();
        if (! $ad) {
            return response()->json(['success' => false, 'message' => 'Ad not found or paused.'], 404);
        }

        $doneToday = DB::table('ptc_views')
            ->where('ad_id', $id)
            ->where('user_id', $userId)
            ->where('status', 'completed')
            ->whereDate('completed_at', today())
            ->count();
        if ($doneToday >= (int) $ad->daily_limit_per_user) {
            return response()->json(['success' => false, 'message' => 'Daily limit reached for this advertisement.'], 429);
        }

        $startedAtMs = (int) round(microtime(true) * 1000);
        $token = $this->signer->sign([
            'uid' => $userId,
            'adId' => $id,
            'nonce' => Str::random(24),
            'startedAtMs' => $startedAtMs,
            'dur' => (int) $ad->duration_seconds,
        ]);

        DB::table('ptc_ads')->where('id', $id)->increment('impressions_count');
        DB::table('ptc_views')->insert([
            'ad_id' => $id,
            'user_id' => $userId,
            'session_token_hash' => hash('sha256', $token),
            'started_at' => now(),
            'duration_required' => (int) $ad->duration_seconds,
            'status' => 'started',
            'reward_amount' => $ad->reward_amount,
            'ip_address' => substr((string) $request->ip(), 0, 64),
        ]);

        return response()->json([
            'success' => true,
            'data' => [
                'session_token' => $token,
                'duration_seconds' => (int) $ad->duration_seconds,
                'target_url' => $ad->target_url,
                'started_at' => now()->toIso8601String(),
            ],
        ]);
    }

    public function completePtc(Request $request, int $id): JsonResponse
    {
        $token = trim((string) $request->input('session_token', ''));
        $payload = $this->signer->verify($token);
        $userId = $request->user()->id;

        if (! $payload || (int) ($payload['uid'] ?? 0) !== $userId || (int) ($payload['adId'] ?? 0) !== $id) {
            return response()->json(['success' => false, 'message' => 'Invalid PTC session token.'], 400);
        }

        $elapsedSeconds = (round(microtime(true) * 1000) - (int) $payload['startedAtMs']) / 1000;
        $required = (int) ($payload['dur'] ?? 10);
        if ($elapsedSeconds < $required) {
            return response()->json([
                'success' => false,
                'message' => 'Server timer check failed. Please wait ' . ceil($required - $elapsedSeconds) . ' more second(s).',
            ], 400);
        }

        $tokenHash = hash('sha256', $token);
        $ip = (string) $request->ip();

        try {
            $earned = DB::transaction(function () use ($tokenHash, $userId, $id, $ip) {
                $view = DB::table('ptc_views')
                    ->where('session_token_hash', $tokenHash)
                    ->where('user_id', $userId)
                    ->lockForUpdate()
                    ->first();
                if (! $view) {
                    throw new \RuntimeException('MISSING_VIEW');
                }
                if ($view->status !== 'started') {
                    throw new \RuntimeException('ALREADY_USED');
                }

                DB::table('ptc_views')->where('id', $view->id)->update(['status' => 'completed', 'completed_at' => now()]);
                DB::table('ptc_ads')->where('id', $id)->increment('clicks_count');

                $this->recordApprovedInTx($userId, 'ptc_ads', 'ptc_view', (int) $view->id, (float) $view->reward_amount, "Verified PTC ad view #{$id}", $ip, "ptc:{$view->id}");

                return (float) $view->reward_amount;
            });

            return response()->json([
                'success' => true,
                'message' => 'Verified! +$' . number_format($earned, 4) . ' credited.',
                'data' => ['amount' => $earned],
            ]);
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'ALREADY_USED') {
                return response()->json(['success' => false, 'message' => 'This PTC view was already claimed.'], 409);
            }
            return response()->json(['success' => false, 'message' => 'Could not verify PTC completion.'], 400);
        }
    }

    public function createPtcCampaign(Request $request): JsonResponse
    {
        $title = trim((string) $request->input('title', ''));
        $description = trim((string) $request->input('description', ''));
        $targetUrl = $this->safeHttpUrl($request->input('target_url'));
        if (strlen($title) < 3 || ! $targetUrl) {
            return response()->json(['success' => false, 'message' => 'Valid campaign title and http(s) URL are required.'], 400);
        }

        $totalViews = min(50000, max(50, (int) ($request->input('total_views') ?? 100)));
        $duration = min(60, max(5, (int) ($request->input('duration_seconds') ?? 10)));
        $reward = max(0.005, min(1, (float) ($request->input('reward_amount') ?? 0.015)));

        $id = DB::table('ptc_ads')->insertGetId([
            'advertiser_id' => $request->user()->id,
            'title' => substr($title, 0, 120),
            'description' => substr($description, 0, 300),
            'target_url' => $targetUrl,
            'reward_amount' => $reward,
            'duration_seconds' => $duration,
            'daily_limit_per_user' => 1,
            'total_views_bought' => $totalViews,
            'status' => 'pending',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return response()->json(['success' => true, 'message' => 'Campaign submitted for admin approval.', 'data' => ['id' => $id]], 201);
    }

    public function shortLinks(Request $request): JsonResponse
    {
        $userId = $request->user()->id;
        $links = DB::table('short_links as l')
            ->where('l.status', 'active')
            ->orderByDesc('l.reward_amount')
            ->get()
            ->map(function ($l) use ($userId) {
                $l->my_today_done = DB::table('short_link_completions')
                    ->where('link_id', $l->id)
                    ->where('user_id', $userId)
                    ->where('status', 'completed')
                    ->whereDate('completed_at', today())
                    ->count();
                return $l;
            });

        return response()->json(['success' => true, 'data' => $links]);
    }

    public function startShortLink(Request $request, int $id): JsonResponse
    {
        $userId = $request->user()->id;
        $link = DB::table('short_links')->where('id', $id)->where('status', 'active')->first();
        if (! $link) {
            return response()->json(['success' => false, 'message' => 'Short link not found.'], 404);
        }

        $doneToday = DB::table('short_link_completions')
            ->where('link_id', $id)
            ->where('user_id', $userId)
            ->where('status', 'completed')
            ->whereDate('completed_at', today())
            ->count();
        if ($doneToday >= (int) $link->daily_limit_per_user) {
            return response()->json(['success' => false, 'message' => 'Daily limit reached for this short link.'], 429);
        }

        $nonce = Str::random(32);
        $startedAtMs = (int) round(microtime(true) * 1000);
        $token = $this->signer->sign([
            'uid' => $userId,
            'linkId' => $id,
            'nonce' => $nonce,
            'startedAtMs' => $startedAtMs,
            'wait' => (int) $link->min_wait_seconds,
        ]);

        DB::table('short_link_completions')->insert([
            'link_id' => $id,
            'user_id' => $userId,
            'verification_nonce' => hash('sha256', $nonce),
            'started_at' => now(),
            'reward_amount' => $link->reward_amount,
            'status' => 'started',
            'ip_address' => substr((string) $request->ip(), 0, 64),
        ]);

        return response()->json([
            'success' => true,
            'data' => [
                'verification_token' => $token,
                'target_url' => $link->target_url,
                'min_wait_seconds' => (int) $link->min_wait_seconds,
            ],
        ]);
    }

    public function verifyShortLink(Request $request, int $id): JsonResponse
    {
        $token = trim((string) $request->input('verification_token', ''));
        $payload = $this->signer->verify($token);
        $userId = $request->user()->id;

        if (! $payload || (int) ($payload['uid'] ?? 0) !== $userId || (int) ($payload['linkId'] ?? 0) !== $id) {
            return response()->json(['success' => false, 'message' => 'Invalid verification signature.'], 400);
        }

        $elapsed = (round(microtime(true) * 1000) - (int) $payload['startedAtMs']) / 1000;
        $wait = (int) ($payload['wait'] ?? 8);
        if ($elapsed < $wait) {
            return response()->json(['success' => false, 'message' => 'Please wait ' . ceil($wait - $elapsed) . 's before verifying.'], 400);
        }

        $nonceHash = hash('sha256', (string) ($payload['nonce'] ?? ''));
        $ip = (string) $request->ip();

        try {
            $amount = DB::transaction(function () use ($nonceHash, $userId, $id, $ip) {
                $row = DB::table('short_link_completions')
                    ->where('verification_nonce', $nonceHash)
                    ->where('user_id', $userId)
                    ->lockForUpdate()
                    ->first();
                if (! $row || $row->status !== 'started') {
                    throw new \RuntimeException('USED');
                }

                DB::table('short_link_completions')->where('id', $row->id)->update(['status' => 'completed', 'completed_at' => now()]);
                DB::table('short_links')->where('id', $id)->increment('total_completions');

                $this->recordApprovedInTx($userId, 'short_links', 'short_link', (int) $row->id, (float) $row->reward_amount, "Verified short link #{$id}", $ip, "shortlink:{$row->id}");

                return (float) $row->reward_amount;
            });

            return response()->json([
                'success' => true,
                'message' => 'Short link verified! +$' . number_format($amount, 4) . ' credited.',
                'data' => ['amount' => $amount],
            ]);
        } catch (\RuntimeException) {
            return response()->json(['success' => false, 'message' => 'This short link token has already been used.'], 409);
        }
    }

    public function surveys(Request $request): JsonResponse
    {
        $userId = $request->user()->id;
        $surveys = DB::table('surveys as s')
            ->where('s.status', 'active')
            ->orderByDesc('s.reward_amount')
            ->get()
            ->map(function ($r) use ($userId) {
                $r->my_today_done = DB::table('survey_submissions')
                    ->where('survey_id', $r->id)
                    ->where('user_id', $userId)
                    ->whereDate('created_at', today())
                    ->count();
                $decoded = json_decode((string) $r->questions_json, true);
                $r->questions = is_array($decoded) ? $decoded : [];
                return $r;
            });

        $submissions = DB::table('survey_submissions as ss')
            ->join('surveys as s', 's.id', '=', 'ss.survey_id')
            ->where('ss.user_id', $userId)
            ->orderByDesc('ss.created_at')
            ->limit(30)
            ->get(['ss.id', 'ss.survey_id', 'ss.reward_amount', 'ss.status', 'ss.admin_note', 'ss.created_at', 's.title as survey_title']);

        return response()->json(['success' => true, 'data' => ['surveys' => $surveys, 'submissions' => $submissions]]);
    }

    public function submitSurvey(Request $request, int $id): JsonResponse
    {
        $answers = $request->input('answers');
        if (! is_array($answers) || empty($answers)) {
            return response()->json(['success' => false, 'message' => 'Please complete all survey answers.'], 400);
        }

        $user = $request->user();
        $ip = (string) $request->ip();

        try {
            $result = DB::transaction(function () use ($id, $user, $answers, $ip) {
                $survey = DB::table('surveys')->where('id', $id)->where('status', 'active')->lockForUpdate()->first();
                if (! $survey) {
                    throw new \RuntimeException('NOT_FOUND');
                }
                if ((int) $user->level < (int) $survey->min_level) {
                    throw new \RuntimeException('LEVEL');
                }

                $countToday = DB::table('survey_submissions')
                    ->where('survey_id', $id)
                    ->where('user_id', $user->id)
                    ->whereDate('created_at', today())
                    ->count();
                if ($countToday >= (int) $survey->daily_limit_per_user) {
                    throw new \RuntimeException('LIMIT');
                }

                $status = $survey->approval_mode === 'auto' ? 'approved' : 'pending';
                $sid = DB::table('survey_submissions')->insertGetId([
                    'survey_id' => $id,
                    'user_id' => $user->id,
                    'answers_json' => json_encode($answers),
                    'reward_amount' => $survey->reward_amount,
                    'status' => $status,
                    'created_at' => now(),
                    'reviewed_at' => $status === 'approved' ? now() : null,
                ]);

                if ($status === 'approved') {
                    $this->recordApprovedInTx($user->id, 'surveys', 'survey', $sid, (float) $survey->reward_amount, "Survey completed: {$survey->title}", $ip, "survey:{$sid}");
                } else {
                    $this->ledger->addPendingEarningInTx($user->id, 'surveys', 'survey', $sid, (float) $survey->reward_amount, "Survey review: {$survey->title}", $ip);
                }

                return ['id' => $sid, 'status' => $status, 'reward_amount' => (float) $survey->reward_amount];
            });

            return response()->json([
                'success' => true,
                'message' => $result['status'] === 'approved'
                    ? 'Survey rewarded (+$' . number_format($result['reward_amount'], 2) . ')!'
                    : 'Survey submitted for review.',
                'data' => $result,
            ], 201);
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'LIMIT') {
                return response()->json(['success' => false, 'message' => 'You have already submitted this survey today.'], 429);
            }
            return response()->json(['success' => false, 'message' => 'Could not submit survey.'], 400);
        }
    }

    public function socialTasks(Request $request): JsonResponse
    {
        $userId = $request->user()->id;
        $tasks = DB::table('social_tasks as t')
            ->where('t.status', 'active')
            ->orderBy('t.platform')
            ->orderByDesc('t.reward_amount')
            ->get()
            ->map(function ($t) use ($userId) {
                $t->my_today_done = DB::table('social_task_submissions')
                    ->where('task_id', $t->id)
                    ->where('user_id', $userId)
                    ->whereDate('created_at', today())
                    ->count();
                return $t;
            });

        $submissions = DB::table('social_task_submissions as s')
            ->join('social_tasks as t', 't.id', '=', 's.task_id')
            ->where('s.user_id', $userId)
            ->orderByDesc('s.created_at')
            ->limit(40)
            ->get(['s.*', 't.title as task_title', 't.platform']);

        return response()->json(['success' => true, 'data' => ['tasks' => $tasks, 'submissions' => $submissions]]);
    }

    public function submitSocialTask(Request $request, int $id): JsonResponse
    {
        $validated = $request->validate([
            'account_handle' => ['required', 'string', 'min:2', 'max:120'],
            'proof_url' => ['nullable', 'string', 'max:500'],
            'screenshot' => ['nullable', 'file', 'mimes:jpg,jpeg,png,webp', 'max:10240'],
        ]);

        $userId = $request->user()->id;
        $ip = (string) $request->ip();
        $proofUrl = $this->safeHttpUrl($validated['proof_url'] ?? null);
        $screenshotUrl = null;
        if ($request->hasFile('screenshot')) {
            $path = $request->file('screenshot')->store('proofs', 'public');
            $screenshotUrl = Storage::url($path);
        }

        try {
            $sid = DB::transaction(function () use ($id, $userId, $validated, $proofUrl, $screenshotUrl, $ip) {
                $task = DB::table('social_tasks')->where('id', $id)->where('status', 'active')->lockForUpdate()->first();
                if (! $task) {
                    throw new \RuntimeException('NOT_FOUND');
                }

                $countToday = DB::table('social_task_submissions')
                    ->where('task_id', $id)
                    ->where('user_id', $userId)
                    ->whereDate('created_at', today())
                    ->count();
                if ($countToday >= (int) $task->daily_limit_per_user) {
                    throw new \RuntimeException('LIMIT');
                }

                $subId = DB::table('social_task_submissions')->insertGetId([
                    'task_id' => $id,
                    'user_id' => $userId,
                    'account_handle' => trim($validated['account_handle']),
                    'proof_url' => $proofUrl,
                    'screenshot_url' => $screenshotUrl,
                    'reward_amount' => $task->reward_amount,
                    'status' => 'pending',
                    'created_at' => now(),
                ]);

                $this->ledger->addPendingEarningInTx($userId, "{$task->platform}_tasks", 'social_task', $subId, (float) $task->reward_amount, "{$task->platform} task: {$task->title}", $ip);

                return $subId;
            });

            return response()->json(['success' => true, 'message' => 'Evidence submitted for manual verification.', 'data' => ['id' => $sid]], 201);
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'LIMIT') {
                return response()->json(['success' => false, 'message' => 'Daily limit reached for this task.'], 429);
            }
            return response()->json(['success' => false, 'message' => 'Could not submit social task evidence.'], 400);
        }
    }
}

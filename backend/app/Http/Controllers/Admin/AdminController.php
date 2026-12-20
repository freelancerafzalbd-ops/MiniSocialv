<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Services\LedgerService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\StreamedResponse;

class AdminController extends Controller
{
    public function __construct(private readonly LedgerService $ledger)
    {
    }

    private function requireSuperAdmin(Request $request): ?JsonResponse
    {
        if (! $request->user()?->isSuperAdmin()) {
            return response()->json(['success' => false, 'message' => 'Super Administrator permission required.'], 403);
        }
        return null;
    }

    private function safeHttpUrl(?string $url): ?string
    {
        $url = trim((string) $url);
        if ($url === '') {
            return null;
        }
        return preg_match('#^https?://#i', $url) && filter_var($url, FILTER_VALIDATE_URL) ? $url : null;
    }

    public function overview(): JsonResponse
    {
        $metrics = [
            'total_users' => DB::table('users')->count(),
            'active_users' => DB::table('users')->where('status', 'active')->count(),
            'total_deposits' => (float) DB::table('deposits')->where('status', 'approved')->sum('amount'),
            'total_withdrawals' => (float) DB::table('withdrawals')->where('status', 'approved')->sum('gross_amount'),
            'total_earnings' => (float) DB::table('earning_transactions')->where('status', 'approved')->sum('amount'),
            'pending_submissions' => DB::table('job_submissions')->where('status', 'pending')->count()
                + DB::table('survey_submissions')->where('status', 'pending')->count()
                + DB::table('social_task_submissions')->where('status', 'pending')->count(),
            'pending_payments' => DB::table('deposits')->where('status', 'pending')->count()
                + DB::table('withdrawals')->where('status', 'pending')->count(),
            'flagged_social_claims' => DB::table('social_reward_claims')->where('status', 'flagged')->count(),
            'open_tickets' => DB::table('support_tickets')->whereIn('status', ['open', 'in_progress'])->count(),
        ];

        $analytics = [];
        for ($i = 6; $i >= 0; $i--) {
            $day = now()->subDays($i)->toDateString();
            $analytics[] = [
                'date' => substr($day, 5),
                'deposits' => round((float) DB::table('deposits')->where('status', 'approved')->whereDate('created_at', $day)->sum('amount'), 2),
                'withdrawals' => round((float) DB::table('withdrawals')->where('status', 'approved')->whereDate('created_at', $day)->sum('gross_amount'), 2),
                'earnings' => round((float) DB::table('earning_transactions')->where('status', 'approved')->whereDate('created_at', $day)->sum('amount'), 2),
            ];
        }

        return response()->json(['success' => true, 'data' => ['metrics' => $metrics, 'analytics' => $analytics]]);
    }

    public function users(Request $request): JsonResponse
    {
        $q = strtolower(trim((string) $request->query('q', '')));
        $query = DB::table('users as u')
            ->join('roles as r', 'r.id', '=', 'u.role_id')
            ->leftJoin('wallets as w', 'w.user_id', '=', 'u.id');

        if ($q !== '') {
            $like = "%{$q}%";
            $query->where(function ($sub) use ($like) {
                $sub->whereRaw('LOWER(u.name) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(u.username) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(u.email) LIKE ?', [$like]);
            });
        }

        $rows = $query->select([
            'u.id', 'u.name', 'u.username', 'u.email', 'u.level', 'u.status',
            'u.referral_code', 'u.created_at', 'u.last_login_at',
            'r.slug as role_slug', 'r.name as role_name',
            DB::raw('COALESCE(w.available_balance, 0) as available_balance'),
            DB::raw('COALESCE(w.pending_balance, 0) as pending_balance'),
            DB::raw('COALESCE(w.total_earned, 0) as total_earned'),
        ])
            ->orderByDesc('u.created_at')
            ->limit(100)
            ->get();

        return response()->json(['success' => true, 'data' => $rows]);
    }

    public function updateUser(Request $request, int $id): JsonResponse
    {
        if ($deny = $this->requireSuperAdmin($request)) {
            return $deny;
        }

        $target = DB::table('users')->where('id', $id)->first(['id', 'status', 'level', 'role_id']);
        if (! $target) {
            return response()->json(['success' => false, 'message' => 'User not found.'], 404);
        }

        $status = (string) $request->input('status', $target->status);
        $nextStatus = in_array($status, ['active', 'suspended', 'banned', 'pending'], true) ? $status : $target->status;
        $nextLevel = $request->has('level') ? min(50, max(1, (int) $request->input('level', 1))) : (int) $target->level;
        $nextRoleId = $target->role_id;

        $roleSlug = trim((string) $request->input('role_slug', ''));
        if ($roleSlug !== '') {
            $rid = DB::table('roles')->where('slug', $roleSlug)->value('id');
            if ($rid) {
                $nextRoleId = $rid;
            }
        }

        DB::table('users')->where('id', $id)->update([
            'status' => $nextStatus,
            'level' => $nextLevel,
            'role_id' => $nextRoleId,
            'updated_at' => now(),
        ]);

        $this->ledger->audit($request->user()->id, 'admin.user_updated', 'user', $id, ['status' => $nextStatus, 'level' => $nextLevel, 'role_slug' => $roleSlug], (string) $request->ip());

        return response()->json(['success' => true, 'message' => 'User updated.']);
    }

    public function roles(): JsonResponse
    {
        $roles = DB::table('roles')->orderBy('id')->get();
        $perms = DB::table('permissions')->orderBy('module')->orderBy('slug')->get();
        $links = DB::table('role_permissions')->get();

        $enriched = $roles->map(function ($r) use ($links) {
            $r->permission_ids = $links->where('role_id', $r->id)->pluck('permission_id')->values();
            return $r;
        });

        return response()->json(['success' => true, 'data' => ['roles' => $enriched, 'permissions' => $perms]]);
    }

    public function channels(): JsonResponse
    {
        return response()->json(['success' => true, 'data' => DB::table('earning_channels')->orderBy('sort_order')->get()]);
    }

    public function updateChannel(Request $request, int $id): JsonResponse
    {
        if ($deny = $this->requireSuperAdmin($request)) {
            return $deny;
        }

        $rewardAmount = max(0, (float) $request->input('reward_amount', 0));
        $dailyLimit = max(1, (int) $request->input('daily_limit', 1));
        $minLevel = max(1, (int) $request->input('min_level', 1));
        $approvalMode = $request->input('approval_mode') === 'manual' ? 'manual' : 'auto';
        $isEnabled = $request->boolean('is_enabled');

        DB::table('earning_channels')->where('id', $id)->update([
            'title' => substr(trim((string) $request->input('title', '')), 0, 100),
            'description' => substr(trim((string) $request->input('description', '')), 0, 300),
            'reward_amount' => $rewardAmount,
            'daily_limit' => $dailyLimit,
            'min_level' => $minLevel,
            'approval_mode' => $approvalMode,
            'is_enabled' => $isEnabled,
            'starts_at' => $request->input('starts_at') ?: null,
            'ends_at' => $request->input('ends_at') ?: null,
            'updated_at' => now(),
        ]);

        $this->ledger->audit($request->user()->id, 'admin.channel_updated', 'earning_channel', $id, compact('rewardAmount', 'dailyLimit', 'isEnabled'), (string) $request->ip());

        return response()->json(['success' => true, 'message' => 'Earning channel saved.']);
    }

    public function dailyCheckinConfig(): JsonResponse
    {
        return response()->json(['success' => true, 'data' => DB::table('daily_checkin_config')->orderBy('day_number')->get()]);
    }

    public function updateDailyCheckinConfig(Request $request): JsonResponse
    {
        if ($deny = $this->requireSuperAdmin($request)) {
            return $deny;
        }

        foreach ((array) $request->input('days', []) as $day) {
            $dayNum = (int) ($day['day_number'] ?? 0);
            if ($dayNum >= 1 && $dayNum <= 7) {
                DB::table('daily_checkin_config')->where('day_number', $dayNum)->update([
                    'reward_amount' => max(0, (float) ($day['reward_amount'] ?? 0)),
                    'label' => substr(trim((string) ($day['label'] ?? "Day {$dayNum}")), 0, 40) ?: "Day {$dayNum}",
                ]);
            }
        }

        $this->ledger->audit($request->user()->id, 'admin.checkin_updated', 'daily_checkin_config', null, [], (string) $request->ip());

        return response()->json(['success' => true, 'message' => 'Daily check-in schedule updated.']);
    }

    public function microJobs(): JsonResponse
    {
        $jobs = DB::table('micro_jobs')->where('status', '!=', 'deleted')->orderByDesc('created_at')->get();
        $submissions = DB::table('job_submissions as s')
            ->join('micro_jobs as j', 'j.id', '=', 's.job_id')
            ->join('users as u', 'u.id', '=', 's.user_id')
            ->orderByRaw("CASE WHEN s.status = 'pending' THEN 0 ELSE 1 END")
            ->orderByDesc('s.created_at')
            ->limit(100)
            ->get(['s.*', 'j.title as job_title', 'u.username', 'u.name as user_name']);

        return response()->json(['success' => true, 'data' => ['jobs' => $jobs, 'submissions' => $submissions]]);
    }

    public function createMicroJob(Request $request): JsonResponse
    {
        if ($deny = $this->requireSuperAdmin($request)) {
            return $deny;
        }

        $validated = $request->validate([
            'title' => ['required', 'string', 'min:3', 'max:140'],
            'instructions' => ['required', 'string', 'min:5', 'max:2000'],
            'category' => ['nullable', 'string', 'max:60'],
            'description' => ['nullable', 'string', 'max:1000'],
            'proof_hint' => ['nullable', 'string', 'max:255'],
            'reward_amount' => ['nullable', 'numeric', 'min:0.01'],
            'daily_limit_per_user' => ['nullable', 'integer', 'min:1'],
            'total_slots' => ['nullable', 'integer', 'min:1'],
            'min_level' => ['nullable', 'integer', 'min:1'],
            'target_url' => ['nullable', 'string', 'max:500'],
        ]);

        $id = DB::table('micro_jobs')->insertGetId([
            'creator_id' => $request->user()->id,
            'title' => trim($validated['title']),
            'category' => trim((string) ($validated['category'] ?? 'General')) ?: 'General',
            'description' => trim((string) ($validated['description'] ?? '')),
            'instructions' => trim($validated['instructions']),
            'proof_hint' => trim((string) ($validated['proof_hint'] ?? 'Screenshot or short note')),
            'reward_amount' => max(0.01, (float) ($validated['reward_amount'] ?? 0.1)),
            'daily_limit_per_user' => max(1, (int) ($validated['daily_limit_per_user'] ?? 1)),
            'total_slots' => max(1, (int) ($validated['total_slots'] ?? 100)),
            'min_level' => max(1, (int) ($validated['min_level'] ?? 1)),
            'target_url' => $this->safeHttpUrl($validated['target_url'] ?? null),
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->ledger->audit($request->user()->id, 'admin.micro_job_created', 'micro_job', $id, ['title' => $validated['title']], (string) $request->ip());

        return response()->json(['success' => true, 'message' => 'Micro job created.', 'data' => ['id' => $id]], 201);
    }

    public function updateMicroJob(Request $request, int $id): JsonResponse
    {
        if ($deny = $this->requireSuperAdmin($request)) {
            return $deny;
        }
        $status = in_array($request->input('status'), ['active', 'paused', 'completed', 'deleted'], true) ? $request->input('status') : 'active';
        DB::table('micro_jobs')->where('id', $id)->update(['status' => $status, 'updated_at' => now()]);
        return response()->json(['success' => true, 'message' => "Micro job marked {$status}."]);
    }

    public function reviewJobSubmission(Request $request, int $id): JsonResponse
    {
        $approve = $request->input('action') === 'approve';
        $note = substr(trim((string) $request->input('admin_note', '')), 0, 255);

        try {
            DB::transaction(function () use ($id, $approve, $note, $request) {
                $sub = DB::table('job_submissions as s')
                    ->join('micro_jobs as j', 'j.id', '=', 's.job_id')
                    ->where('s.id', $id)
                    ->lockForUpdate()
                    ->first(['s.id', 's.user_id', 's.reward_amount', 's.status', 'j.title as job_title']);
                if (! $sub || $sub->status !== 'pending') {
                    throw new \RuntimeException('NOT_PENDING');
                }
                DB::table('job_submissions')->where('id', $id)->update([
                    'status' => $approve ? 'approved' : 'rejected',
                    'admin_note' => $note ?: null,
                    'reviewed_at' => now(),
                    'reviewed_by' => $request->user()->id,
                ]);
                $this->ledger->settlePendingInTx((int) $sub->user_id, 'micro_job', $id, (float) $sub->reward_amount, $approve, $request->user()->id, "Micro job: {$sub->job_title}");
            });
            $this->ledger->audit($request->user()->id, $approve ? 'admin.job_approved' : 'admin.job_rejected', 'job_submission', $id, ['note' => $note], (string) $request->ip());
            return response()->json(['success' => true, 'message' => $approve ? 'Submission approved and wallet credited.' : 'Submission rejected.']);
        } catch (\RuntimeException) {
            return response()->json(['success' => false, 'message' => 'Submission is no longer pending.'], 409);
        }
    }

    public function ptcAds(): JsonResponse
    {
        return response()->json(['success' => true, 'data' => DB::table('ptc_ads')->orderByDesc('created_at')->get()]);
    }

    public function createPtcAd(Request $request): JsonResponse
    {
        if ($deny = $this->requireSuperAdmin($request)) {
            return $deny;
        }
        $title = substr(trim((string) $request->input('title', '')), 0, 120);
        $targetUrl = $this->safeHttpUrl($request->input('target_url'));
        if ($title === '' || ! $targetUrl) {
            return response()->json(['success' => false, 'message' => 'Title and valid URL are required.'], 400);
        }

        DB::table('ptc_ads')->insert([
            'advertiser_id' => $request->user()->id,
            'title' => $title,
            'description' => substr(trim((string) $request->input('description', '')), 0, 300),
            'target_url' => $targetUrl,
            'reward_amount' => max(0.001, (float) $request->input('reward_amount', 0.02)),
            'duration_seconds' => max(5, min(120, (int) $request->input('duration_seconds', 10))),
            'daily_limit_per_user' => 1,
            'total_views_bought' => max(10, (int) $request->input('total_views_bought', 500)),
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return response()->json(['success' => true, 'message' => 'PTC ad created.'], 201);
    }

    public function updatePtcAd(Request $request, int $id): JsonResponse
    {
        if ($deny = $this->requireSuperAdmin($request)) {
            return $deny;
        }
        $status = in_array($request->input('status'), ['pending', 'active', 'paused', 'completed', 'rejected'], true) ? $request->input('status') : 'active';
        DB::table('ptc_ads')->where('id', $id)->update(['status' => $status, 'updated_at' => now()]);
        return response()->json(['success' => true, 'message' => 'PTC campaign status updated.']);
    }

    public function shortLinks(): JsonResponse
    {
        return response()->json(['success' => true, 'data' => DB::table('short_links')->orderByDesc('created_at')->get()]);
    }

    public function createShortLink(Request $request): JsonResponse
    {
        if ($deny = $this->requireSuperAdmin($request)) {
            return $deny;
        }
        $title = substr(trim((string) $request->input('title', '')), 0, 120);
        $targetUrl = $this->safeHttpUrl($request->input('target_url'));
        if ($title === '' || ! $targetUrl) {
            return response()->json(['success' => false, 'message' => 'Title and valid URL are required.'], 400);
        }

        DB::table('short_links')->insert([
            'title' => $title,
            'provider_name' => substr(trim((string) $request->input('provider_name', 'MiniSocial Direct')), 0, 80) ?: 'MiniSocial Direct',
            'target_url' => $targetUrl,
            'reward_amount' => max(0.001, (float) $request->input('reward_amount', 0.03)),
            'daily_limit_per_user' => max(1, (int) $request->input('daily_limit_per_user', 2)),
            'min_wait_seconds' => max(5, (int) $request->input('min_wait_seconds', 6)),
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return response()->json(['success' => true, 'message' => 'Short link added.'], 201);
    }

    public function updateShortLink(Request $request, int $id): JsonResponse
    {
        if ($deny = $this->requireSuperAdmin($request)) {
            return $deny;
        }
        $status = $request->input('status') === 'paused' ? 'paused' : 'active';
        DB::table('short_links')->where('id', $id)->update(['status' => $status, 'updated_at' => now()]);
        return response()->json(['success' => true, 'message' => 'Short link updated.']);
    }

    public function surveys(): JsonResponse
    {
        $surveys = DB::table('surveys')->orderByDesc('created_at')->get();
        $submissions = DB::table('survey_submissions as ss')
            ->join('surveys as s', 's.id', '=', 'ss.survey_id')
            ->join('users as u', 'u.id', '=', 'ss.user_id')
            ->orderByRaw("CASE WHEN ss.status = 'pending' THEN 0 ELSE 1 END")
            ->orderByDesc('ss.created_at')
            ->limit(100)
            ->get(['ss.*', 's.title as survey_title', 'u.username']);

        return response()->json(['success' => true, 'data' => ['surveys' => $surveys, 'submissions' => $submissions]]);
    }

    public function reviewSurveySubmission(Request $request, int $id): JsonResponse
    {
        $approve = $request->input('action') === 'approve';
        $note = substr(trim((string) $request->input('admin_note', '')), 0, 255);

        try {
            DB::transaction(function () use ($id, $approve, $note, $request) {
                $sub = DB::table('survey_submissions as ss')
                    ->join('surveys as s', 's.id', '=', 'ss.survey_id')
                    ->where('ss.id', $id)
                    ->lockForUpdate()
                    ->first(['ss.id', 'ss.user_id', 'ss.reward_amount', 'ss.status', 's.title as survey_title']);
                if (! $sub || $sub->status !== 'pending') {
                    throw new \RuntimeException('NOT_PENDING');
                }
                DB::table('survey_submissions')->where('id', $id)->update([
                    'status' => $approve ? 'approved' : 'rejected',
                    'admin_note' => $note ?: null,
                    'reviewed_at' => now(),
                    'reviewed_by' => $request->user()->id,
                ]);
                $this->ledger->settlePendingInTx((int) $sub->user_id, 'survey', $id, (float) $sub->reward_amount, $approve, $request->user()->id, "Survey: {$sub->survey_title}");
            });
            return response()->json(['success' => true, 'message' => $approve ? 'Survey approved.' : 'Survey rejected.']);
        } catch (\RuntimeException) {
            return response()->json(['success' => false, 'message' => 'Submission is no longer pending.'], 409);
        }
    }

    public function socialTasks(): JsonResponse
    {
        $tasks = DB::table('social_tasks')->orderByDesc('created_at')->get();
        $submissions = DB::table('social_task_submissions as s')
            ->join('social_tasks as t', 't.id', '=', 's.task_id')
            ->join('users as u', 'u.id', '=', 's.user_id')
            ->orderByRaw("CASE WHEN s.status = 'pending' THEN 0 ELSE 1 END")
            ->orderByDesc('s.created_at')
            ->limit(100)
            ->get(['s.*', 't.title as task_title', 't.platform', 'u.username']);

        return response()->json(['success' => true, 'data' => ['tasks' => $tasks, 'submissions' => $submissions]]);
    }

    public function createSocialTask(Request $request): JsonResponse
    {
        if ($deny = $this->requireSuperAdmin($request)) {
            return $deny;
        }
        $platform = in_array($request->input('platform'), ['facebook', 'youtube', 'instagram', 'tiktok', 'x', 'telegram', 'other'], true) ? $request->input('platform') : 'facebook';
        $title = substr(trim((string) $request->input('title', '')), 0, 120);
        $targetUrl = $this->safeHttpUrl($request->input('target_url'));
        if ($title === '' || ! $targetUrl) {
            return response()->json(['success' => false, 'message' => 'Title and valid URL are required.'], 400);
        }

        DB::table('social_tasks')->insert([
            'platform' => $platform,
            'title' => $title,
            'instructions' => substr(trim((string) $request->input('instructions', '')), 0, 1000),
            'target_url' => $targetUrl,
            'reward_amount' => max(0.01, (float) $request->input('reward_amount', 0.1)),
            'daily_limit_per_user' => 1,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return response()->json(['success' => true, 'message' => 'Social task created.'], 201);
    }

    public function reviewSocialTaskSubmission(Request $request, int $id): JsonResponse
    {
        $approve = $request->input('action') === 'approve';
        $note = substr(trim((string) $request->input('admin_note', '')), 0, 255);

        try {
            DB::transaction(function () use ($id, $approve, $note, $request) {
                $sub = DB::table('social_task_submissions as s')
                    ->join('social_tasks as t', 't.id', '=', 's.task_id')
                    ->where('s.id', $id)
                    ->lockForUpdate()
                    ->first(['s.id', 's.user_id', 's.reward_amount', 's.status', 't.title as task_title', 't.platform']);
                if (! $sub || $sub->status !== 'pending') {
                    throw new \RuntimeException('NOT_PENDING');
                }
                DB::table('social_task_submissions')->where('id', $id)->update([
                    'status' => $approve ? 'approved' : 'rejected',
                    'admin_note' => $note ?: null,
                    'reviewed_at' => now(),
                    'reviewed_by' => $request->user()->id,
                ]);
                $this->ledger->settlePendingInTx((int) $sub->user_id, 'social_task', $id, (float) $sub->reward_amount, $approve, $request->user()->id, "{$sub->platform} task: {$sub->task_title}");
            });
            return response()->json(['success' => true, 'message' => $approve ? 'Social task approved.' : 'Social task rejected.']);
        } catch (\RuntimeException) {
            return response()->json(['success' => false, 'message' => 'Submission is no longer pending.'], 409);
        }
    }

    public function socialRewards(): JsonResponse
    {
        $rules = DB::table('social_reward_rules')->get();
        $claims = DB::table('social_reward_claims as c')
            ->join('users as u', 'u.id', '=', 'c.user_id')
            ->orderByRaw("CASE WHEN c.status IN ('flagged','pending') THEN 0 ELSE 1 END")
            ->orderByDesc('c.created_at')
            ->limit(100)
            ->get(['c.*', 'u.username']);

        return response()->json(['success' => true, 'data' => ['rules' => $rules, 'claims' => $claims]]);
    }

    public function updateSocialReward(Request $request, string $actionType): JsonResponse
    {
        if ($deny = $this->requireSuperAdmin($request)) {
            return $deny;
        }
        if (! in_array($actionType, ['like', 'comment', 'share'], true)) {
            return response()->json(['success' => false, 'message' => 'Invalid action type.'], 400);
        }

        DB::table('social_reward_rules')->where('action_type', $actionType)->update([
            'is_enabled' => $request->boolean('is_enabled'),
            'reward_amount' => max(0, (float) $request->input('reward_amount', 0)),
            'daily_limit' => max(1, (int) $request->input('daily_limit', 1)),
            'min_account_age_days' => max(0, (int) $request->input('min_account_age_days', 0)),
            'min_level' => max(1, (int) $request->input('min_level', 1)),
            'eligible_post_types' => in_array($request->input('eligible_post_types'), ['all', 'text', 'image', 'video'], true) ? $request->input('eligible_post_types') : 'all',
            'approval_mode' => $request->input('approval_mode') === 'manual' ? 'manual' : 'auto',
            'campaign_budget' => max(0, (float) $request->input('campaign_budget', 0)),
            'expires_at' => $request->input('expires_at') ?: null,
            'updated_at' => now(),
        ]);

        $this->ledger->audit($request->user()->id, 'admin.social_reward_updated', 'social_reward_rule', $actionType, $request->all(), (string) $request->ip());

        return response()->json(['success' => true, 'message' => "Social {$actionType} reward rule saved."]);
    }

    public function moderation(): JsonResponse
    {
        $posts = DB::table('posts as p')->join('users as u', 'u.id', '=', 'p.user_id')
            ->orderByDesc('p.created_at')->limit(60)
            ->get(['p.id', 'p.content', 'p.post_type', 'p.status', 'p.likes_count', 'p.comments_count', 'p.created_at', 'u.username']);
        $stories = DB::table('stories as s')->join('users as u', 'u.id', '=', 's.user_id')
            ->orderByDesc('s.created_at')->limit(40)
            ->get(['s.id', 's.caption', 's.media_type', 's.media_url', 's.status', 's.expires_at', 's.created_at', 'u.username']);
        $comments = DB::table('comments as c')->join('users as u', 'u.id', '=', 'c.user_id')
            ->orderByDesc('c.created_at')->limit(60)
            ->get(['c.id', 'c.post_id', 'c.body', 'c.status', 'c.created_at', 'u.username']);

        return response()->json(['success' => true, 'data' => ['posts' => $posts, 'stories' => $stories, 'comments' => $comments]]);
    }

    public function moderateContent(Request $request, string $type, int $id): JsonResponse
    {
        $tableMap = ['post' => 'posts', 'story' => 'stories', 'comment' => 'comments'];
        if (! isset($tableMap[$type])) {
            return response()->json(['success' => false, 'message' => 'Invalid content type.'], 400);
        }
        $status = in_array($request->input('status'), ['active', 'hidden', 'deleted'], true) ? $request->input('status') : 'hidden';
        DB::table($tableMap[$type])->where('id', $id)->update(['status' => $status]);
        $this->ledger->audit($request->user()->id, "admin.{$type}_{$status}", $type, $id, [], (string) $request->ip());

        return response()->json(['success' => true, 'message' => "{$type} marked as {$status}."]);
    }

    public function adjustWallet(Request $request, int $userId): JsonResponse
    {
        if ($deny = $this->requireSuperAdmin($request)) {
            return $deny;
        }
        $amount = round((float) $request->input('amount', 0), 4);
        $direction = $request->input('direction') === 'debit' ? 'debit' : 'credit';
        $reason = substr(trim((string) $request->input('reason', '')), 0, 200);

        if ($amount <= 0 || strlen($reason) < 3) {
            return response()->json(['success' => false, 'message' => 'Positive amount and reason are required.'], 400);
        }

        try {
            DB::transaction(function () use ($userId, $amount, $direction, $reason, $request) {
                if ($direction === 'credit') {
                    $this->ledger->creditInTx($userId, $amount, 'admin_credit', "Admin adjustment: {$reason}", 'admin', $request->user()->id);
                } else {
                    $this->ledger->ensureWallet($userId);
                    $w = DB::table('wallets')->where('user_id', $userId)->lockForUpdate()->first();
                    if ((float) $w->available_balance < $amount) {
                        throw new \RuntimeException('INSUFFICIENT');
                    }
                    $nextAvail = round((float) $w->available_balance - $amount, 4);
                    DB::table('wallets')->where('user_id', $userId)->update(['available_balance' => $nextAvail, 'updated_at' => now()]);
                    DB::table('wallet_transactions')->insert([
                        'user_id' => $userId,
                        'tx_type' => 'admin_debit',
                        'direction' => 'debit',
                        'amount' => $amount,
                        'balance_after' => $nextAvail,
                        'pending_after' => (float) $w->pending_balance,
                        'status' => 'completed',
                        'reference_type' => 'admin',
                        'reference_id' => $request->user()->id,
                        'description' => "Admin adjustment: {$reason}",
                        'created_at' => now(),
                    ]);
                }
            });
            $this->ledger->audit($request->user()->id, 'admin.wallet_adjusted', 'user', $userId, compact('amount', 'direction', 'reason'), (string) $request->ip());
            return response()->json(['success' => true, 'message' => 'Wallet adjusted and recorded in ledger.']);
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'INSUFFICIENT') {
                return response()->json(['success' => false, 'message' => 'User balance is lower than debit amount.'], 400);
            }
            return response()->json(['success' => false, 'message' => 'Adjustment failed.'], 500);
        }
    }

    public function finance(): JsonResponse
    {
        $deposits = DB::table('deposits as d')
            ->join('users as u', 'u.id', '=', 'd.user_id')
            ->leftJoin('payment_methods as m', 'm.slug', '=', 'd.method_slug')
            ->orderByRaw("CASE WHEN d.status = 'pending' THEN 0 ELSE 1 END")
            ->orderByDesc('d.created_at')
            ->limit(100)
            ->get(['d.*', 'u.username', 'u.name as user_name', 'm.name as method_name']);

        $withdrawals = DB::table('withdrawals as w')
            ->join('users as u', 'u.id', '=', 'w.user_id')
            ->leftJoin('payment_methods as m', 'm.slug', '=', 'w.method_slug')
            ->orderByRaw("CASE WHEN w.status = 'pending' THEN 0 ELSE 1 END")
            ->orderByDesc('w.created_at')
            ->limit(100)
            ->get(['w.*', 'u.username', 'u.name as user_name', 'm.name as method_name']);

        $methods = DB::table('payment_methods')->orderBy('id')->get();

        return response()->json(['success' => true, 'data' => ['deposits' => $deposits, 'withdrawals' => $withdrawals, 'methods' => $methods]]);
    }

    public function reviewDeposit(Request $request, int $id): JsonResponse
    {
        if ($deny = $this->requireSuperAdmin($request)) {
            return $deny;
        }
        $approve = $request->input('action') === 'approve';
        $note = substr(trim((string) $request->input('admin_note', '')), 0, 255);

        try {
            DB::transaction(function () use ($id, $approve, $note, $request) {
                $dep = DB::table('deposits')->where('id', $id)->lockForUpdate()->first();
                if (! $dep || $dep->status !== 'pending') {
                    throw new \RuntimeException('NOT_PENDING');
                }
                DB::table('deposits')->where('id', $id)->update([
                    'status' => $approve ? 'approved' : 'rejected',
                    'admin_note' => $note ?: null,
                    'reviewed_at' => now(),
                    'reviewed_by' => $request->user()->id,
                ]);
                if ($approve) {
                    $this->ledger->creditInTx((int) $dep->user_id, (float) $dep->amount, 'deposit', "Approved {$dep->method_slug} deposit #{$dep->id}", 'deposit', $dep->id, "dep_approve:{$dep->id}", false, true);
                    $this->ledger->notify((int) $dep->user_id, 'Deposit approved', '+$' . number_format((float) $dep->amount, 2) . ' has been credited to your wallet.', 'wallet');
                } else {
                    $this->ledger->notify((int) $dep->user_id, 'Deposit rejected', $note ?: "Deposit #{$dep->id} could not be verified.", 'wallet');
                }
            });
            $this->ledger->audit($request->user()->id, $approve ? 'admin.deposit_approved' : 'admin.deposit_rejected', 'deposit', $id, ['note' => $note], (string) $request->ip());
            return response()->json(['success' => true, 'message' => $approve ? 'Deposit verified and credited.' : 'Deposit rejected.']);
        } catch (\RuntimeException) {
            return response()->json(['success' => false, 'message' => 'Deposit is no longer pending.'], 409);
        }
    }

    public function reviewWithdrawal(Request $request, int $id): JsonResponse
    {
        if ($deny = $this->requireSuperAdmin($request)) {
            return $deny;
        }
        $approve = $request->input('action') === 'approve';
        $note = substr(trim((string) $request->input('admin_note', '')), 0, 255);
        $txHash = substr(trim((string) $request->input('tx_hash', '')), 0, 180);

        try {
            DB::transaction(function () use ($id, $approve, $note, $txHash, $request) {
                $wdr = DB::table('withdrawals')->where('id', $id)->lockForUpdate()->first();
                if (! $wdr || $wdr->status !== 'pending') {
                    throw new \RuntimeException('NOT_PENDING');
                }
                DB::table('withdrawals')->where('id', $id)->update([
                    'status' => $approve ? 'approved' : 'rejected',
                    'tx_hash' => $txHash ?: null,
                    'admin_note' => $note ?: null,
                    'reviewed_at' => now(),
                    'reviewed_by' => $request->user()->id,
                ]);
                if ($approve) {
                    $this->ledger->ensureWallet((int) $wdr->user_id);
                    DB::table('wallets')->where('user_id', $wdr->user_id)->increment('total_withdrawn', (float) $wdr->gross_amount);
                    DB::table('wallet_transactions')->where('reference_type', 'withdrawal')->where('reference_id', $wdr->id)->update(['status' => 'completed']);
                    $this->ledger->notify((int) $wdr->user_id, 'Withdrawal sent', 'Your $' . number_format((float) $wdr->net_amount, 2) . " {$wdr->method_slug} payout has been completed.", 'wallet');
                } else {
                    $this->ledger->creditInTx((int) $wdr->user_id, (float) $wdr->gross_amount, 'withdrawal_refund', "Refund for rejected withdrawal #{$wdr->id}", 'withdrawal_refund', $wdr->id, "wdr_refund:{$wdr->id}");
                    DB::table('wallet_transactions')->where('reference_type', 'withdrawal')->where('reference_id', $wdr->id)->update(['status' => 'rejected']);
                    $this->ledger->notify((int) $wdr->user_id, 'Withdrawal refunded', '$' . number_format((float) $wdr->gross_amount, 2) . ' returned to your available balance.', 'wallet');
                }
            });
            $this->ledger->audit($request->user()->id, $approve ? 'admin.withdrawal_approved' : 'admin.withdrawal_rejected', 'withdrawal', $id, compact('note', 'txHash'), (string) $request->ip());
            return response()->json(['success' => true, 'message' => $approve ? 'Withdrawal marked paid.' : 'Withdrawal rejected and refunded.']);
        } catch (\RuntimeException) {
            return response()->json(['success' => false, 'message' => 'Withdrawal is no longer pending.'], 409);
        }
    }

    public function updatePaymentMethod(Request $request, int $id): JsonResponse
    {
        if ($deny = $this->requireSuperAdmin($request)) {
            return $deny;
        }
        DB::table('payment_methods')->where('id', $id)->update([
            'account_details' => substr(trim((string) $request->input('account_details', '')), 0, 255),
            'instructions' => substr(trim((string) $request->input('instructions', '')), 0, 500),
            'min_deposit' => max(0.5, (float) $request->input('min_deposit', 5)),
            'max_deposit' => max(1, (float) $request->input('max_deposit', 1000)),
            'min_withdraw' => max(0.5, (float) $request->input('min_withdraw', 2)),
            'max_withdraw' => max(1, (float) $request->input('max_withdraw', 1000)),
            'withdraw_fee_percent' => max(0, min(25, (float) $request->input('withdraw_fee_percent', 0))),
            'withdraw_fee_fixed' => max(0, (float) $request->input('withdraw_fee_fixed', 0)),
            'is_enabled' => $request->boolean('is_enabled'),
            'updated_at' => now(),
        ]);
        $this->ledger->audit($request->user()->id, 'admin.payment_method_updated', 'payment_method', $id, [], (string) $request->ip());

        return response()->json(['success' => true, 'message' => 'Payment method updated.']);
    }

    public function settings(Request $request): JsonResponse
    {
        if ($deny = $this->requireSuperAdmin($request)) {
            return $deny;
        }
        $rows = DB::table('admin_settings')->orderBy('group_name')->orderBy('key')->get(['key', 'value', 'group_name', 'updated_at']);
        return response()->json(['success' => true, 'data' => $rows]);
    }

    public function updateSettings(Request $request): JsonResponse
    {
        if ($deny = $this->requireSuperAdmin($request)) {
            return $deny;
        }
        $entries = $request->input('settings');
        if (! is_array($entries)) {
            return response()->json(['success' => false, 'message' => 'Settings object is required.'], 400);
        }

        $allowed = [
            'site_name', 'site_tagline', 'currency_symbol', 'maintenance_mode',
            'referral_commission_percent', 'referral_signup_bonus', 'referral_enabled',
            'google_oauth_enabled', 'google_client_id',
            'pwa_name', 'pwa_short_name', 'pwa_theme_color', 'pwa_background_color',
            'min_comment_length_for_reward', 'fraud_max_actions_per_minute',
        ];

        foreach ($entries as $key => $val) {
            if (in_array($key, $allowed, true)) {
                $group = str_starts_with($key, 'pwa_') ? 'pwa'
                    : (str_starts_with($key, 'google_') ? 'oauth'
                    : (str_starts_with($key, 'referral_') ? 'referral' : 'general'));
                DB::table('admin_settings')->updateOrInsert(
                    ['key' => $key],
                    ['value' => substr(trim((string) ($val ?? '')), 0, 400), 'group_name' => $group, 'updated_at' => now()]
                );
            }
        }
        $this->ledger->audit($request->user()->id, 'admin.settings_updated', 'admin_settings', null, ['keys' => array_keys($entries)], (string) $request->ip());

        return response()->json(['success' => true, 'message' => 'Platform settings saved.']);
    }

    public function createAnnouncement(Request $request): JsonResponse
    {
        if ($deny = $this->requireSuperAdmin($request)) {
            return $deny;
        }
        $validated = $request->validate([
            'title' => ['required', 'string', 'min:3', 'max:140'],
            'body' => ['required', 'string', 'min:5', 'max:600'],
        ]);

        DB::table('announcements')->insert([
            'title' => trim($validated['title']),
            'body' => trim($validated['body']),
            'is_active' => true,
            'created_at' => now(),
        ]);

        if ($request->boolean('notify_all')) {
            DB::table('users')->where('status', 'active')->orderBy('id')->chunk(200, function ($users) use ($validated) {
                foreach ($users as $u) {
                    $this->ledger->notify((int) $u->id, trim($validated['title']), trim($validated['body']), 'announcement');
                }
            });
        }

        return response()->json(['success' => true, 'message' => 'Announcement published.'], 201);
    }

    public function tickets(): JsonResponse
    {
        $rows = DB::table('support_tickets as t')
            ->join('users as u', 'u.id', '=', 't.user_id')
            ->orderByRaw("CASE WHEN t.status IN ('open','in_progress') THEN 0 ELSE 1 END")
            ->orderByDesc('t.created_at')
            ->get(['t.*', 'u.username', 'u.email']);

        return response()->json(['success' => true, 'data' => $rows]);
    }

    public function updateTicket(Request $request, int $id): JsonResponse
    {
        $status = in_array($request->input('status'), ['open', 'in_progress', 'resolved', 'closed'], true) ? $request->input('status') : 'resolved';
        $reply = substr(trim((string) $request->input('admin_reply', '')), 0, 2000);
        DB::table('support_tickets')->where('id', $id)->update(['status' => $status, 'admin_reply' => $reply ?: null, 'updated_at' => now()]);

        $ticket = DB::table('support_tickets')->where('id', $id)->first(['user_id', 'subject']);
        if ($ticket) {
            $this->ledger->notify((int) $ticket->user_id, "Ticket update: {$ticket->subject}", $reply ?: "Your ticket status is now {$status}.", 'support');
        }

        return response()->json(['success' => true, 'message' => 'Support ticket updated.']);
    }

    public function exportCsv(Request $request, string $type): StreamedResponse|JsonResponse
    {
        if ($deny = $this->requireSuperAdmin($request)) {
            return $deny;
        }

        $query = match ($type) {
            'earnings' => DB::table('earning_transactions')->select(['id', 'user_id', 'channel_slug', 'source_type', 'amount', 'status', 'created_at'])->orderByDesc('created_at')->limit(1000),
            'deposits' => DB::table('deposits')->select(['id', 'user_id', 'method_slug', 'amount', 'tx_reference', 'status', 'created_at'])->orderByDesc('created_at')->limit(1000),
            'withdrawals' => DB::table('withdrawals')->select(['id', 'user_id', 'method_slug', 'gross_amount', 'fee_amount', 'net_amount', 'destination_account', 'status', 'created_at'])->orderByDesc('created_at')->limit(1000),
            default => null,
        };

        if (! $query) {
            return response()->json(['success' => false, 'message' => 'Unsupported report type.'], 400);
        }

        $rows = $query->get();

        return response()->streamDownload(function () use ($rows) {
            $handle = fopen('php://output', 'w');
            if ($rows->isEmpty()) {
                fputcsv($handle, ['empty']);
                fclose($handle);
                return;
            }
            $headers = array_keys((array) $rows->first());
            fputcsv($handle, $headers);
            foreach ($rows as $row) {
                $safe = [];
                foreach ((array) $row as $val) {
                    $str = (string) ($val ?? '');
                    if ($str !== '' && in_array($str[0], ['=', '+', '-', '@'], true)) {
                        $str = "'" . $str;
                    }
                    $safe[] = $str;
                }
                fputcsv($handle, $safe);
            }
            fclose($handle);
        }, "minisocial_{$type}_report.csv", ['Content-Type' => 'text/csv; charset=utf-8']);
    }

    public function auditLogs(): JsonResponse
    {
        $rows = DB::table('audit_logs as a')
            ->leftJoin('users as u', 'u.id', '=', 'a.actor_user_id')
            ->orderByDesc('a.created_at')
            ->limit(150)
            ->get(['a.*', 'u.username as actor_username']);

        return response()->json(['success' => true, 'data' => $rows]);
    }
}

<?php

namespace App\Services;

use App\Models\Wallet;
use Illuminate\Support\Facades\DB;

class LedgerService
{
    public function setting(string $key, string $fallback = ''): string
    {
        $row = DB::table('admin_settings')->where('key', $key)->value('value');
        return $row !== null ? (string) $row : $fallback;
    }

    public function ensureWallet(int $userId): Wallet
    {
        return Wallet::firstOrCreate(
            ['user_id' => $userId],
            ['available_balance' => 0, 'pending_balance' => 0, 'total_earned' => 0, 'total_deposited' => 0, 'total_withdrawn' => 0]
        );
    }

    public function audit(?int $actorId, string $action, ?string $targetType, int|string|null $targetId, array $details, string $ip): void
    {
        DB::table('audit_logs')->insert([
            'actor_user_id' => $actorId,
            'action' => $action,
            'target_type' => $targetType,
            'target_id' => $targetId !== null ? (string) $targetId : null,
            'details_json' => json_encode($details),
            'ip_address' => substr($ip, 0, 64),
            'created_at' => now(),
        ]);
    }

    public function notify(int $userId, string $title, string $body, string $category = 'system'): void
    {
        DB::table('notifications')->insert([
            'user_id' => $userId,
            'title' => $title,
            'body' => $body,
            'category' => $category,
            'is_read' => false,
            'created_at' => now(),
        ]);
    }

    public function creditInTx(
        int $userId,
        float $amount,
        string $txType,
        string $description,
        ?string $refType = null,
        ?int $refId = null,
        ?string $idempotencyKey = null,
        bool $countAsEarned = false,
        bool $countAsDeposit = false
    ): array {
        $amount = round($amount, 4);
        if ($idempotencyKey) {
            $dup = DB::table('wallet_transactions')->where('idempotency_key', $idempotencyKey)->first();
            if ($dup) {
                return ['duplicate' => true, 'balance_after' => (float) $dup->balance_after];
            }
        }

        $this->ensureWallet($userId);
        $wallet = DB::table('wallets')->where('user_id', $userId)->lockForUpdate()->first();
        $newAvail = round((float) $wallet->available_balance + $amount, 4);
        $newEarned = $countAsEarned ? round((float) $wallet->total_earned + $amount, 4) : (float) $wallet->total_earned;
        $newDep = $countAsDeposit ? round((float) $wallet->total_deposited + $amount, 4) : (float) $wallet->total_deposited;

        DB::table('wallets')->where('user_id', $userId)->update([
            'available_balance' => $newAvail,
            'total_earned' => $newEarned,
            'total_deposited' => $newDep,
            'updated_at' => now(),
        ]);

        DB::table('wallet_transactions')->insert([
            'user_id' => $userId,
            'tx_type' => $txType,
            'direction' => 'credit',
            'amount' => $amount,
            'balance_after' => $newAvail,
            'pending_after' => (float) $wallet->pending_balance,
            'status' => 'completed',
            'reference_type' => $refType,
            'reference_id' => $refId,
            'idempotency_key' => $idempotencyKey,
            'description' => $description,
            'created_at' => now(),
        ]);

        // Automatic referral commission on earning credits
        if ($txType === 'earning' && $this->setting('referral_enabled', 'true') === 'true') {
            $user = DB::table('users')->select('referred_by')->where('id', $userId)->first();
            $pct = (float) $this->setting('referral_commission_percent', '10');
            if ($user && $user->referred_by && (int) $user->referred_by !== $userId && $pct > 0 && $pct <= 50) {
                $commission = round(($amount * $pct) / 100, 4);
                if ($commission >= 0.0001) {
                    $refKey = "refcomm:{$refType}:{$refId}:{$userId}";
                    if (! DB::table('wallet_transactions')->where('idempotency_key', $refKey)->exists()) {
                        $this->creditInTx(
                            (int) $user->referred_by,
                            $commission,
                            'referral_commission',
                            "Referral commission ({$pct}%) from member activity",
                            'referral',
                            $userId,
                            $refKey,
                            true,
                            false
                        );
                        DB::table('referrals')
                            ->where('referrer_id', $user->referred_by)
                            ->where('referred_user_id', $userId)
                            ->increment('commission_earned', $commission);
                    }
                }
            }
        }

        return ['duplicate' => false, 'balance_after' => $newAvail];
    }

    public function addPendingEarningInTx(int $userId, string $channelSlug, string $sourceType, int $sourceId, float $amount, string $note, string $ip): void
    {
        $amount = round($amount, 4);
        $this->ensureWallet($userId);
        $wallet = DB::table('wallets')->where('user_id', $userId)->lockForUpdate()->first();
        $newPending = round((float) $wallet->pending_balance + $amount, 4);

        DB::table('wallets')->where('user_id', $userId)->update(['pending_balance' => $newPending, 'updated_at' => now()]);
        DB::table('earning_transactions')->insert([
            'user_id' => $userId,
            'channel_slug' => $channelSlug,
            'source_type' => $sourceType,
            'source_id' => $sourceId,
            'amount' => $amount,
            'status' => 'pending',
            'note' => $note,
            'ip_address' => $ip,
            'created_at' => now(),
        ]);
        DB::table('wallet_transactions')->insert([
            'user_id' => $userId,
            'tx_type' => 'earning',
            'direction' => 'credit',
            'amount' => $amount,
            'balance_after' => (float) $wallet->available_balance,
            'pending_after' => $newPending,
            'status' => 'pending',
            'reference_type' => $sourceType,
            'reference_id' => $sourceId,
            'description' => "{$note} (pending review)",
            'created_at' => now(),
        ]);
    }

    public function settlePendingInTx(int $userId, string $sourceType, int $sourceId, float $amount, bool $approve, int $reviewerId, string $description): void
    {
        $amount = round($amount, 4);
        $wallet = DB::table('wallets')->where('user_id', $userId)->lockForUpdate()->first();
        $newPending = max(0, round((float) $wallet->pending_balance - $amount, 4));
        DB::table('wallets')->where('user_id', $userId)->update(['pending_balance' => $newPending, 'updated_at' => now()]);
        DB::table('earning_transactions')
            ->where('user_id', $userId)->where('source_type', $sourceType)->where('source_id', $sourceId)->where('status', 'pending')
            ->update(['status' => $approve ? 'approved' : 'rejected', 'reviewed_at' => now(), 'reviewed_by' => $reviewerId]);

        if ($approve) {
            $this->creditInTx($userId, $amount, 'earning', $description, $sourceType, $sourceId, "approve:{$sourceType}:{$sourceId}", true, false);
            $this->notify($userId, 'Reward approved', "+$" . number_format($amount, 4) . " credited: {$description}", 'earning');
        } else {
            $this->notify($userId, 'Submission rejected', "Rejected: {$description}", 'earning');
        }
    }

    public function evaluateSocialReward(int $userId, string $actionType, int $postId, string $ip, int $commentLength = 0): array
    {
        return DB::transaction(function () use ($userId, $actionType, $postId, $ip, $commentLength) {
            $rule = DB::table('social_reward_rules')->where('action_type', $actionType)->lockForUpdate()->first();
            if (! $rule || ! $rule->is_enabled || (float) $rule->reward_amount <= 0) {
                return ['rewarded' => false, 'amount' => 0, 'reason' => 'Rule disabled'];
            }
            if ($rule->expires_at && $rule->expires_at < now()) {
                return ['rewarded' => false, 'amount' => 0, 'reason' => 'Expired'];
            }
            if ((float) $rule->budget_spent + (float) $rule->reward_amount > (float) $rule->campaign_budget) {
                return ['rewarded' => false, 'amount' => 0, 'reason' => 'Budget exhausted'];
            }

            $post = DB::table('posts')->where('id', $postId)->first();
            if (! $post || $post->status !== 'active') {
                return ['rewarded' => false, 'amount' => 0, 'reason' => 'Post unavailable'];
            }
            if ((int) $post->user_id === $userId) {
                return ['rewarded' => false, 'amount' => 0, 'reason' => 'Self-engagement is not rewarded'];
            }
            if ($actionType === 'comment' && $commentLength < (int) $this->setting('min_comment_length_for_reward', '8')) {
                return ['rewarded' => false, 'amount' => 0, 'reason' => 'Comment too short'];
            }

            $exists = DB::table('social_reward_claims')
                ->where('user_id', $userId)->where('action_type', $actionType)->where('post_id', $postId)->exists();
            if ($exists) {
                return ['rewarded' => false, 'amount' => 0, 'reason' => 'Already rewarded'];
            }

            $todayCount = DB::table('social_reward_claims')
                ->where('user_id', $userId)->where('action_type', $actionType)
                ->whereDate('created_at', today())->whereIn('status', ['approved', 'pending'])->count();
            if ($todayCount >= (int) $rule->daily_limit) {
                return ['rewarded' => false, 'amount' => 0, 'reason' => 'Daily limit reached'];
            }

            $recentCount = DB::table('social_reward_claims')
                ->where('user_id', $userId)->where('created_at', '>=', now()->subMinute())->count();
            $flagged = $recentCount >= (int) $this->setting('fraud_max_actions_per_minute', '15');
            $status = $flagged ? 'flagged' : ($rule->approval_mode === 'manual' ? 'pending' : 'approved');
            $amount = round((float) $rule->reward_amount, 4);

            $claimId = DB::table('social_reward_claims')->insertGetId([
                'user_id' => $userId,
                'action_type' => $actionType,
                'post_id' => $postId,
                'amount' => $amount,
                'status' => $status,
                'flag_reason' => $flagged ? 'High engagement velocity' : null,
                'ip_address' => $ip,
                'created_at' => now(),
            ]);

            if ($status === 'approved') {
                DB::table('social_reward_rules')->where('action_type', $actionType)->increment('budget_spent', $amount);
                $this->creditInTx($userId, $amount, 'earning', "Social {$actionType} reward on post #{$postId}", 'social_reward', $claimId, "social:{$userId}:{$actionType}:{$postId}", true, false);
                DB::table('earning_transactions')->insert([
                    'user_id' => $userId,
                    'channel_slug' => "social_{$actionType}s",
                    'source_type' => 'social_reward',
                    'source_id' => $claimId,
                    'amount' => $amount,
                    'status' => 'approved',
                    'note' => "Social {$actionType} reward on post #{$postId}",
                    'ip_address' => $ip,
                    'created_at' => now(),
                    'reviewed_at' => now(),
                ]);
                return ['rewarded' => true, 'amount' => $amount];
            }

            if ($status === 'pending') {
                $this->addPendingEarningInTx($userId, "social_{$actionType}s", 'social_reward', $claimId, $amount, "Social {$actionType} reward on post #{$postId}", $ip);
                return ['rewarded' => false, 'pending' => true, 'amount' => $amount, 'reason' => 'Queued for review'];
            }

            return ['rewarded' => false, 'amount' => 0, 'reason' => 'Flagged for fraud review'];
        });
    }
}

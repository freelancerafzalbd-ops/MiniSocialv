<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Services\LedgerService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

class WalletController extends Controller
{
    public function __construct(private readonly LedgerService $ledger)
    {
    }

    public function publicSettings(): JsonResponse
    {
        $announcements = DB::table('announcements')
            ->where('is_active', true)
            ->orderByDesc('created_at')
            ->limit(5)
            ->get(['id', 'title', 'body', 'created_at']);

        $googleEnabled = $this->ledger->setting('google_oauth_enabled', 'false') === 'true';
        $googleClientId = trim((string) (env('GOOGLE_CLIENT_ID') ?: $this->ledger->setting('google_client_id')));

        return response()->json([
            'success' => true,
            'data' => [
                'site_name' => $this->ledger->setting('site_name', 'MiniSocial'),
                'site_tagline' => $this->ledger->setting('site_tagline', 'Connect, create, and earn transparently.'),
                'currency_symbol' => $this->ledger->setting('currency_symbol', '$'),
                'referral_enabled' => $this->ledger->setting('referral_enabled', 'true') === 'true',
                'referral_commission_percent' => (float) $this->ledger->setting('referral_commission_percent', '10'),
                'referral_signup_bonus' => (float) $this->ledger->setting('referral_signup_bonus', '0.25'),
                'google_oauth_enabled' => $googleEnabled && $googleClientId !== '',
                'google_client_id' => $googleEnabled ? $googleClientId : '',
                'pwa_name' => $this->ledger->setting('pwa_name', 'MiniSocial'),
                'pwa_short_name' => $this->ledger->setting('pwa_short_name', 'MiniSocial'),
                'pwa_theme_color' => $this->ledger->setting('pwa_theme_color', '#101114'),
                'announcements' => $announcements,
            ],
        ]);
    }

    public function dashboard(Request $request): JsonResponse
    {
        $userId = $request->user()->id;
        $wallet = $this->ledger->ensureWallet($userId);

        $todayEarnings = (float) DB::table('earning_transactions')
            ->where('user_id', $userId)
            ->where('status', 'approved')
            ->whereDate('created_at', today())
            ->sum('amount');

        $referralStats = DB::table('referrals')
            ->where('referrer_id', $userId)
            ->selectRaw('COUNT(*) as total_referrals, COALESCE(SUM(commission_earned), 0) as total_commission')
            ->first();

        $recentTransactions = DB::table('wallet_transactions')
            ->where('user_id', $userId)
            ->orderByDesc('created_at')
            ->limit(6)
            ->get(['id', 'tx_type', 'direction', 'amount', 'status', 'description', 'created_at']);

        $announcements = DB::table('announcements')
            ->where('is_active', true)
            ->orderByDesc('created_at')
            ->limit(3)
            ->get(['id', 'title', 'body', 'created_at']);

        $quickChannels = DB::table('earning_channels')
            ->where('is_enabled', true)
            ->orderBy('sort_order')
            ->limit(6)
            ->get(['slug', 'title', 'route_key', 'reward_amount', 'category']);

        $checkinToday = DB::table('daily_checkins')
            ->where('user_id', $userId)
            ->whereDate('checkin_date', today())
            ->exists();

        $series = [];
        for ($i = 6; $i >= 0; $i--) {
            $day = now()->subDays($i)->toDateString();
            $sum = (float) DB::table('earning_transactions')
                ->where('user_id', $userId)
                ->where('status', 'approved')
                ->whereDate('created_at', $day)
                ->sum('amount');
            $series[] = ['date' => substr($day, 5), 'amount' => round($sum, 4)];
        }

        $unreadNotifications = DB::table('notifications')
            ->where('user_id', $userId)
            ->where('is_read', false)
            ->count();

        return response()->json([
            'success' => true,
            'data' => [
                'wallet' => [
                    'available_balance' => (float) $wallet->available_balance,
                    'pending_balance' => (float) $wallet->pending_balance,
                    'total_earned' => (float) $wallet->total_earned,
                    'total_deposited' => (float) $wallet->total_deposited,
                    'total_withdrawn' => (float) $wallet->total_withdrawn,
                    'today_earnings' => round($todayEarnings, 4),
                ],
                'referrals' => [
                    'total_referrals' => (int) ($referralStats->total_referrals ?? 0),
                    'total_commission' => (float) ($referralStats->total_commission ?? 0),
                ],
                'checkin_today' => $checkinToday,
                'recent_transactions' => $recentTransactions,
                'announcements' => $announcements,
                'quick_channels' => $quickChannels,
                'earning_chart' => $series,
                'unread_notifications' => $unreadNotifications,
            ],
        ]);
    }

    public function wallet(Request $request): JsonResponse
    {
        $userId = $request->user()->id;
        $wallet = $this->ledger->ensureWallet($userId);

        $transactions = DB::table('wallet_transactions')
            ->where('user_id', $userId)
            ->orderByDesc('created_at')
            ->limit(100)
            ->get(['id', 'tx_type', 'direction', 'amount', 'balance_after', 'pending_after', 'status', 'description', 'created_at']);

        $deposits = DB::table('deposits')->where('user_id', $userId)->orderByDesc('created_at')->limit(30)->get();
        $withdrawals = DB::table('withdrawals')->where('user_id', $userId)->orderByDesc('created_at')->limit(30)->get();
        $methods = DB::table('payment_methods')->where('is_enabled', true)->orderBy('id')->get();

        return response()->json([
            'success' => true,
            'data' => [
                'wallet' => $wallet,
                'methods' => $methods,
                'transactions' => $transactions,
                'deposits' => $deposits,
                'withdrawals' => $withdrawals,
            ],
        ]);
    }

    public function createDeposit(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'method_slug' => ['required', 'string', 'max:32'],
            'amount' => ['required', 'numeric', 'min:0.01'],
            'sender_account' => ['required', 'string', 'min:4', 'max:160'],
            'tx_reference' => ['required', 'string', 'min:4', 'max:160'],
            'idempotency_key' => ['nullable', 'string', 'max:128'],
            'proof' => ['nullable', 'file', 'mimes:jpg,jpeg,png,webp', 'max:10240'],
        ]);

        $method = DB::table('payment_methods')
            ->where('slug', $validated['method_slug'])
            ->where('is_enabled', true)
            ->where('supports_deposit', true)
            ->first();

        if (! $method) {
            return response()->json(['success' => false, 'message' => 'Selected payment method is not available for deposits.'], 400);
        }

        $amount = round((float) $validated['amount'], 2);
        if ($amount < (float) $method->min_deposit || $amount > (float) $method->max_deposit) {
            return response()->json([
                'success' => false,
                'message' => "Deposit amount must be between \${$method->min_deposit} and \${$method->max_deposit}.",
            ], 400);
        }

        $userId = $request->user()->id;
        $idempotencyKey = trim((string) ($validated['idempotency_key'] ?? '')) ?: "dep:{$userId}:" . Str::random(24);

        $existing = DB::table('deposits')->where('idempotency_key', $idempotencyKey)->first(['id', 'status']);
        if ($existing) {
            return response()->json(['success' => true, 'message' => 'Duplicate request ignored.', 'data' => $existing]);
        }

        $proofUrl = null;
        if ($request->hasFile('proof')) {
            $path = $request->file('proof')->store('proofs', 'public');
            $proofUrl = Storage::url($path);
        }

        $depositId = DB::table('deposits')->insertGetId([
            'user_id' => $userId,
            'method_slug' => $method->slug,
            'amount' => $amount,
            'sender_account' => trim($validated['sender_account']),
            'tx_reference' => trim($validated['tx_reference']),
            'proof_url' => $proofUrl,
            'idempotency_key' => $idempotencyKey,
            'status' => 'pending',
            'created_at' => now(),
        ]);

        $this->ledger->notify($userId, 'Deposit submitted', 'Your $' . number_format($amount, 2) . " {$method->name} deposit is pending verification.", 'wallet');

        return response()->json([
            'success' => true,
            'message' => 'Deposit request submitted. Funds are credited only after authorized verification.',
            'data' => ['id' => $depositId, 'status' => 'pending'],
        ], 201);
    }

    public function createWithdrawal(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'method_slug' => ['required', 'string', 'max:32'],
            'amount' => ['required', 'numeric', 'min:0.01'],
            'destination_account' => ['required', 'string', 'min:5', 'max:180'],
            'idempotency_key' => ['nullable', 'string', 'max:128'],
        ]);

        $method = DB::table('payment_methods')
            ->where('slug', $validated['method_slug'])
            ->where('is_enabled', true)
            ->where('supports_withdraw', true)
            ->first();

        if (! $method) {
            return response()->json(['success' => false, 'message' => 'Selected withdrawal method is unavailable.'], 400);
        }

        $grossAmount = round((float) $validated['amount'], 2);
        if ($grossAmount < (float) $method->min_withdraw || $grossAmount > (float) $method->max_withdraw) {
            return response()->json([
                'success' => false,
                'message' => "Withdrawal amount must be between \${$method->min_withdraw} and \${$method->max_withdraw}.",
            ], 400);
        }

        $fee = round(($grossAmount * (float) $method->withdraw_fee_percent) / 100 + (float) $method->withdraw_fee_fixed, 4);
        $netAmount = round($grossAmount - $fee, 4);
        if ($netAmount <= 0) {
            return response()->json(['success' => false, 'message' => 'Withdrawal amount must exceed processing fees.'], 400);
        }

        $userId = $request->user()->id;
        $idempotencyKey = trim((string) ($validated['idempotency_key'] ?? '')) ?: "wdr:{$userId}:" . Str::random(24);

        try {
            $result = DB::transaction(function () use ($userId, $method, $grossAmount, $fee, $netAmount, $validated, $idempotencyKey) {
                $existing = DB::table('withdrawals')->where('idempotency_key', $idempotencyKey)->first(['id', 'status']);
                if ($existing) {
                    return ['duplicate' => true, 'existing' => $existing];
                }

                $this->ledger->ensureWallet($userId);
                $wallet = DB::table('wallets')->where('user_id', $userId)->lockForUpdate()->first();
                if ((float) $wallet->available_balance < $grossAmount) {
                    throw new \RuntimeException('INSUFFICIENT');
                }

                $newAvail = round((float) $wallet->available_balance - $grossAmount, 4);
                DB::table('wallets')->where('user_id', $userId)->update([
                    'available_balance' => $newAvail,
                    'updated_at' => now(),
                ]);

                $wid = DB::table('withdrawals')->insertGetId([
                    'user_id' => $userId,
                    'method_slug' => $method->slug,
                    'gross_amount' => $grossAmount,
                    'fee_amount' => $fee,
                    'net_amount' => $netAmount,
                    'destination_account' => trim($validated['destination_account']),
                    'idempotency_key' => $idempotencyKey,
                    'status' => 'pending',
                    'created_at' => now(),
                ]);

                DB::table('wallet_transactions')->insert([
                    'user_id' => $userId,
                    'tx_type' => 'withdrawal',
                    'direction' => 'debit',
                    'amount' => $grossAmount,
                    'balance_after' => $newAvail,
                    'pending_after' => (float) $wallet->pending_balance,
                    'status' => 'pending',
                    'reference_type' => 'withdrawal',
                    'reference_id' => $wid,
                    'idempotency_key' => "wtx:{$idempotencyKey}",
                    'description' => "Withdrawal request via {$method->name} (net \$" . number_format($netAmount, 2) . ')',
                    'created_at' => now(),
                ]);

                $this->ledger->notify($userId, 'Withdrawal requested', '$' . number_format($grossAmount, 2) . " held for {$method->name} payout review.", 'wallet');

                return ['duplicate' => false, 'id' => $wid, 'fee_amount' => $fee, 'net_amount' => $netAmount];
            });

            return response()->json([
                'success' => true,
                'message' => $result['duplicate']
                    ? 'Duplicate withdrawal request ignored.'
                    : 'Withdrawal request submitted and funds locked for payout review.',
                'data' => $result,
            ], $result['duplicate'] ? 200 : 201);
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'INSUFFICIENT') {
                return response()->json(['success' => false, 'message' => 'Insufficient available balance.'], 400);
            }
            return response()->json(['success' => false, 'message' => 'Could not process withdrawal request.'], 500);
        }
    }

    public function referrals(Request $request): JsonResponse
    {
        $user = $request->user();
        $stats = DB::table('referrals')
            ->where('referrer_id', $user->id)
            ->selectRaw('COUNT(*) as total_referred, COALESCE(SUM(commission_earned), 0) as total_commission')
            ->first();

        $list = DB::table('referrals as r')
            ->join('users as u', 'u.id', '=', 'r.referred_user_id')
            ->leftJoin('user_profiles as p', 'p.user_id', '=', 'u.id')
            ->where('r.referrer_id', $user->id)
            ->orderByDesc('r.created_at')
            ->get(['r.id', 'r.commission_earned', 'r.signup_bonus_paid', 'r.created_at', 'u.name', 'u.username', 'u.level', 'u.status', 'p.avatar_url']);

        return response()->json([
            'success' => true,
            'data' => [
                'referral_code' => $user->referral_code,
                'commission_percent' => (float) $this->ledger->setting('referral_commission_percent', '10'),
                'signup_bonus' => (float) $this->ledger->setting('referral_signup_bonus', '0.25'),
                'stats' => $stats,
                'referred_users' => $list,
            ],
        ]);
    }

    public function notifications(Request $request): JsonResponse
    {
        $rows = DB::table('notifications')
            ->where('user_id', $request->user()->id)
            ->orderByDesc('created_at')
            ->limit(50)
            ->get();

        return response()->json(['success' => true, 'data' => $rows]);
    }

    public function markNotificationsRead(Request $request): JsonResponse
    {
        DB::table('notifications')->where('user_id', $request->user()->id)->update(['is_read' => true]);
        return response()->json(['success' => true]);
    }

    public function tickets(Request $request): JsonResponse
    {
        $rows = DB::table('support_tickets')
            ->where('user_id', $request->user()->id)
            ->orderByDesc('created_at')
            ->get();

        return response()->json(['success' => true, 'data' => $rows]);
    }

    public function createTicket(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'subject' => ['required', 'string', 'min:3', 'max:140'],
            'category' => ['nullable', 'string', 'max:40'],
            'message' => ['required', 'string', 'min:10', 'max:2500'],
        ]);

        $id = DB::table('support_tickets')->insertGetId([
            'user_id' => $request->user()->id,
            'subject' => trim($validated['subject']),
            'category' => trim((string) ($validated['category'] ?? 'general')) ?: 'general',
            'message' => trim($validated['message']),
            'status' => 'open',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return response()->json(['success' => true, 'message' => 'Support ticket submitted.', 'data' => ['id' => $id]], 201);
    }
}

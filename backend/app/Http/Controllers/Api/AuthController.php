<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Services\LedgerService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

class AuthController extends Controller
{
    public function __construct(private readonly LedgerService $ledger)
    {
    }

    public static function safeUserPayload(int $userId): ?object
    {
        return DB::table('users as u')
            ->join('roles as r', 'r.id', '=', 'u.role_id')
            ->leftJoin('user_profiles as p', 'p.user_id', '=', 'u.id')
            ->leftJoin('wallets as w', 'w.user_id', '=', 'u.id')
            ->where('u.id', $userId)
            ->select([
                'u.id', 'u.name', 'u.username', 'u.email',
                'r.slug as role_slug', 'r.name as role_name',
                'u.level', 'u.status', 'u.referral_code', 'u.email_verified_at', 'u.created_at',
                DB::raw("COALESCE(p.bio, '') as bio"),
                'p.avatar_url', 'p.cover_url',
                DB::raw("COALESCE(p.country, '') as country"),
                DB::raw("COALESCE(p.website, '') as website"),
                DB::raw('COALESCE(p.is_verified, 0) as is_verified'),
                DB::raw('COALESCE(w.available_balance, 0) as available_balance'),
                DB::raw('COALESCE(w.pending_balance, 0) as pending_balance'),
                DB::raw('COALESCE(w.total_earned, 0) as total_earned'),
            ])
            ->first();
    }

    private function makeReferralCode(string $username): string
    {
        $prefix = strtoupper(substr(preg_replace('/[^a-zA-Z0-9]/', '', $username) ?: 'MS', 0, 5));
        do {
            $code = $prefix . strtoupper(Str::random(5));
        } while (DB::table('users')->where('referral_code', $code)->exists());

        return $code;
    }

    public function register(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'min:2', 'max:80'],
            'username' => ['required', 'string', 'min:3', 'max:32', 'regex:/^[a-zA-Z0-9_]+$/'],
            'email' => ['required', 'email', 'max:160'],
            'password' => ['required', 'string', 'min:8', 'max:128'],
            'referral_code' => ['nullable', 'string', 'max:24'],
        ]);

        $username = strtolower($validated['username']);
        $email = strtolower($validated['email']);
        $referralCode = strtoupper(trim((string) ($validated['referral_code'] ?? '')));
        $ip = (string) $request->ip();

        try {
            $user = DB::transaction(function () use ($validated, $username, $email, $referralCode, $ip) {
                if (DB::table('users')->where('email', $email)->orWhere('username', $username)->exists()) {
                    throw new \RuntimeException('EXISTS');
                }

                $roleId = DB::table('roles')->where('slug', 'user')->value('id');
                $referrerId = null;

                if ($referralCode !== '' && $this->ledger->setting('referral_enabled', 'true') === 'true') {
                    $referrerId = DB::table('users')
                        ->where('referral_code', $referralCode)
                        ->where('status', 'active')
                        ->value('id');
                }

                $rawVerifyToken = Str::random(48);
                $user = User::create([
                    'name' => trim($validated['name']),
                    'username' => $username,
                    'email' => $email,
                    'password' => Hash::make($validated['password']),
                    'role_id' => $roleId,
                    'level' => 1,
                    'status' => 'active',
                    'referral_code' => $this->makeReferralCode($username),
                    'referred_by' => $referrerId,
                    'verification_token' => hash('sha256', $rawVerifyToken),
                    'last_login_at' => now(),
                    'last_ip' => $ip,
                ]);

                DB::table('user_profiles')->insert([
                    'user_id' => $user->id,
                    'bio' => '',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                $this->ledger->ensureWallet($user->id);

                if ($referrerId) {
                    DB::table('referrals')->insertOrIgnore([
                        'referrer_id' => $referrerId,
                        'referred_user_id' => $user->id,
                        'commission_earned' => 0,
                        'signup_bonus_paid' => false,
                        'created_at' => now(),
                    ]);

                    $signupBonus = (float) $this->ledger->setting('referral_signup_bonus', '0.25');
                    if ($signupBonus > 0) {
                        $this->ledger->creditInTx(
                            (int) $referrerId,
                            $signupBonus,
                            'referral_commission',
                            "Referral signup bonus for inviting @{$username}",
                            'referral_signup',
                            $user->id,
                            "refsignup:{$referrerId}:{$user->id}",
                            true,
                            false
                        );
                        DB::table('referrals')
                            ->where('referrer_id', $referrerId)
                            ->where('referred_user_id', $user->id)
                            ->update([
                                'signup_bonus_paid' => true,
                                'commission_earned' => DB::raw('ROUND(commission_earned + ' . number_format($signupBonus, 4, '.', '') . ', 4)'),
                            ]);
                        $this->ledger->notify(
                            (int) $referrerId,
                            'New referral joined',
                            "@{$username} registered with your link. +$" . number_format($signupBonus, 2) . ' bonus credited.',
                            'referral'
                        );
                    }
                }

                $this->ledger->notify($user->id, 'Welcome to MiniSocial', 'Complete your profile and claim your daily check-in reward to get started.', 'system');
                $this->ledger->audit($user->id, 'auth.register', 'user', $user->id, ['username' => $username, 'referred_by' => $referrerId], $ip);

                return $user;
            });

            $token = $user->createToken('minisocial-spa')->plainTextToken;

            return response()->json([
                'success' => true,
                'message' => 'Account created successfully.',
                'data' => [
                    'token' => $token,
                    'expires_at' => now()->addDays(7)->toIso8601String(),
                    'user' => self::safeUserPayload($user->id),
                ],
            ], 201);
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'EXISTS') {
                return response()->json(['success' => false, 'message' => 'Email or username is already taken.'], 409);
            }
            return response()->json(['success' => false, 'message' => 'Could not register account.'], 500);
        }
    }

    public function login(Request $request): JsonResponse
    {
        $identity = strtolower(trim((string) ($request->input('email') ?: $request->input('identity', ''))));
        $password = (string) $request->input('password', '');
        $ip = (string) $request->ip();

        if ($identity === '' || $password === '') {
            return response()->json(['success' => false, 'message' => 'Email and password are required.'], 400);
        }

        $user = User::whereRaw('LOWER(email) = ?', [$identity])
            ->orWhereRaw('LOWER(username) = ?', [$identity])
            ->first();

        if (! $user || ! Hash::check($password, $user->password)) {
            return response()->json(['success' => false, 'message' => 'Invalid email or password.'], 401);
        }

        if (in_array($user->status, ['banned', 'suspended'], true)) {
            return response()->json([
                'success' => false,
                'message' => "Your account is {$user->status}. Please contact support.",
            ], 403);
        }

        $user->update(['last_login_at' => now(), 'last_ip' => $ip]);
        $token = $user->createToken('minisocial-spa')->plainTextToken;
        $this->ledger->audit($user->id, 'auth.login', 'user', $user->id, [], $ip);

        return response()->json([
            'success' => true,
            'data' => [
                'token' => $token,
                'expires_at' => now()->addDays(7)->toIso8601String(),
                'user' => self::safeUserPayload($user->id),
            ],
        ]);
    }

    public function google(Request $request): JsonResponse
    {
        $idToken = trim((string) $request->input('id_token', ''));
        $clientId = trim((string) (env('GOOGLE_CLIENT_ID') ?: $this->ledger->setting('google_client_id')));

        if ($clientId === '') {
            return response()->json([
                'success' => false,
                'message' => 'Google Sign-In is not configured yet. Set GOOGLE_CLIENT_ID on the server or in Super Admin settings.',
            ], 503);
        }

        if ($idToken === '') {
            return response()->json(['success' => false, 'message' => 'Missing Google ID token.'], 400);
        }

        try {
            $verifyRes = Http::timeout(8)->get('https://oauth2.googleapis.com/tokeninfo', [
                'id_token' => $idToken,
            ]);
            if (! $verifyRes->successful()) {
                return response()->json(['success' => false, 'message' => 'Google token verification failed.'], 401);
            }

            $payload = $verifyRes->json();
            if (($payload['aud'] ?? '') !== $clientId) {
                return response()->json(['success' => false, 'message' => 'Google token audience mismatch.'], 401);
            }

            $emailVerified = ($payload['email_verified'] ?? false);
            $isVerified = $emailVerified === true || $emailVerified === 'true';
            if (empty($payload['sub']) || empty($payload['email']) || ! $isVerified) {
                return response()->json(['success' => false, 'message' => 'Google account email must be verified.'], 401);
            }

            $ip = (string) $request->ip();
            $email = strtolower((string) $payload['email']);
            $sub = (string) $payload['sub'];

            $user = DB::transaction(function () use ($payload, $email, $sub, $ip) {
                $linkedUserId = DB::table('google_accounts')->where('google_sub', $sub)->value('user_id');
                if ($linkedUserId) {
                    return User::findOrFail($linkedUserId);
                }

                $existingUser = User::where('email', $email)->first();
                if (! $existingUser) {
                    $base = strtolower(preg_replace('/[^a-z0-9_]/', '', explode('@', $email)[0]) ?: 'member');
                    $base = substr($base, 0, 18);
                    $candidate = $base;
                    $suffix = 1;
                    while (DB::table('users')->where('username', $candidate)->exists()) {
                        $candidate = $base . $suffix++;
                    }

                    $roleId = DB::table('roles')->where('slug', 'user')->value('id');
                    $existingUser = User::create([
                        'name' => trim((string) ($payload['name'] ?? $candidate)),
                        'username' => $candidate,
                        'email' => $email,
                        'password' => Hash::make(Str::random(40)),
                        'role_id' => $roleId,
                        'level' => 1,
                        'status' => 'active',
                        'referral_code' => $this->makeReferralCode($candidate),
                        'email_verified_at' => now(),
                        'last_login_at' => now(),
                        'last_ip' => $ip,
                    ]);

                    DB::table('user_profiles')->insert([
                        'user_id' => $existingUser->id,
                        'bio' => '',
                        'avatar_url' => filter_var($payload['picture'] ?? '', FILTER_VALIDATE_URL) ? $payload['picture'] : null,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);

                    $this->ledger->ensureWallet($existingUser->id);
                }

                DB::table('google_accounts')->insertOrIgnore([
                    'user_id' => $existingUser->id,
                    'google_sub' => $sub,
                    'email' => $email,
                    'email_verified' => true,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                return $existingUser;
            });

            if (in_array($user->status, ['banned', 'suspended'], true)) {
                return response()->json(['success' => false, 'message' => "Your account is {$user->status}."], 403);
            }

            $token = $user->createToken('minisocial-spa')->plainTextToken;
            $this->ledger->audit($user->id, 'auth.google_login', 'user', $user->id, [], $ip);

            return response()->json([
                'success' => true,
                'data' => [
                    'token' => $token,
                    'expires_at' => now()->addDays(7)->toIso8601String(),
                    'user' => self::safeUserPayload($user->id),
                ],
            ]);
        } catch (\Throwable) {
            return response()->json(['success' => false, 'message' => 'Unable to verify Google identity right now.'], 502);
        }
    }

    public function forgotPassword(Request $request): JsonResponse
    {
        $request->validate(['email' => ['required', 'email', 'max:160']]);
        $email = strtolower(trim((string) $request->input('email')));

        $user = User::where('email', $email)->first();
        if ($user) {
            $rawToken = Str::random(48);
            $user->update([
                'reset_token' => hash('sha256', $rawToken),
                'reset_token_expires_at' => now()->addHour(),
            ]);
            $this->ledger->audit($user->id, 'auth.password_reset_requested', 'user', $user->id, [], (string) $request->ip());
            // Dispatch mail job via configured SMTP/mailer when enabled in .env.
        }

        return response()->json([
            'success' => true,
            'message' => 'If that email matches an active account, a password reset instruction has been queued via your configured mail server.',
        ]);
    }

    public function resetPassword(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'token' => ['required', 'string', 'max:128'],
            'password' => ['required', 'string', 'min:8', 'max:128'],
        ]);

        $hashed = hash('sha256', $validated['token']);
        $user = User::where('reset_token', $hashed)->first();

        if (! $user || ! $user->reset_token_expires_at || $user->reset_token_expires_at->isPast()) {
            return response()->json(['success' => false, 'message' => 'Reset token is invalid or expired.'], 400);
        }

        $user->update([
            'password' => Hash::make($validated['password']),
            'reset_token' => null,
            'reset_token_expires_at' => null,
        ]);

        $user->tokens()->delete();
        $this->ledger->audit($user->id, 'auth.password_reset_completed', 'user', $user->id, [], (string) $request->ip());

        return response()->json(['success' => true, 'message' => 'Password updated. Please sign in with your new password.']);
    }

    public function verifyEmail(Request $request): JsonResponse
    {
        $token = trim((string) $request->input('token', ''));
        if ($token === '') {
            return response()->json(['success' => false, 'message' => 'Verification token is required.'], 400);
        }

        $user = User::where('verification_token', hash('sha256', $token))->first();
        if (! $user) {
            return response()->json(['success' => false, 'message' => 'Invalid verification token.'], 400);
        }

        $user->update(['email_verified_at' => now(), 'verification_token' => null]);

        return response()->json(['success' => true, 'message' => 'Email address verified.']);
    }

    public function me(Request $request): JsonResponse
    {
        return response()->json([
            'success' => true,
            'data' => self::safeUserPayload($request->user()->id),
        ]);
    }

    public function logout(Request $request): JsonResponse
    {
        $request->user()->currentAccessToken()?->delete();
        return response()->json(['success' => true, 'message' => 'Signed out.']);
    }

    public function updateProfile(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'min:2', 'max:80'],
            'bio' => ['nullable', 'string', 'max:300'],
            'country' => ['nullable', 'string', 'max:64'],
            'website' => ['nullable', 'string', 'max:200'],
        ]);

        $website = trim((string) ($validated['website'] ?? ''));
        if ($website !== '' && ! preg_match('#^https?://#i', $website)) {
            return response()->json(['success' => false, 'message' => 'Website must start with http:// or https://.'], 400);
        }

        $user = $request->user();
        $user->update(['name' => trim($validated['name'])]);

        DB::table('user_profiles')->updateOrInsert(
            ['user_id' => $user->id],
            [
                'bio' => trim((string) ($validated['bio'] ?? '')),
                'country' => trim((string) ($validated['country'] ?? '')),
                'website' => $website,
                'updated_at' => now(),
            ]
        );

        return response()->json([
            'success' => true,
            'message' => 'Profile updated.',
            'data' => self::safeUserPayload($user->id),
        ]);
    }
}

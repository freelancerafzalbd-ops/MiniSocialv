<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Services\LedgerService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class InstallController extends Controller
{
    public function __construct(private readonly LedgerService $ledger)
    {
    }

    private function lockPath(): string
    {
        return storage_path('install.lock');
    }

    private function isLocked(): bool
    {
        if (file_exists($this->lockPath())) {
            return true;
        }
        try {
            if (Schema::hasTable('install_state')) {
                $installed = DB::table('install_state')->where('id', 1)->value('installed');
                if ($installed) {
                    return true;
                }
            }
            if (Schema::hasTable('users') && Schema::hasTable('roles')) {
                return DB::table('users')
                    ->join('roles', 'roles.id', '=', 'users.role_id')
                    ->where('roles.slug', 'super_admin')
                    ->exists();
            }
        } catch (\Throwable) {
            return false;
        }

        return false;
    }

    private function checkExtensions(): array
    {
        $required = ['pdo', 'pdo_mysql', 'mbstring', 'openssl', 'tokenizer', 'json', 'fileinfo', 'ctype'];
        $status = [];
        foreach ($required as $ext) {
            $status[$ext] = extension_loaded($ext);
        }
        return $status;
    }

    public function status(): JsonResponse
    {
        $installed = $this->isLocked();
        $installedAt = null;
        $tablesCount = 0;
        $googleConfigured = false;

        try {
            if (Schema::hasTable('install_state')) {
                $installedAt = DB::table('install_state')->where('id', 1)->value('installed_at');
            }
            $dbName = DB::getDatabaseName();
            if ($dbName) {
                $tablesCount = count(Schema::getTables());
            }
            $googleConfigured = (bool) (env('GOOGLE_CLIENT_ID') ?: (Schema::hasTable('admin_settings') ? $this->ledger->setting('google_client_id') : ''));
        } catch (\Throwable) {
            // Database may not be migrated yet during initial install check.
        }

        return response()->json([
            'success' => true,
            'data' => [
                'installed' => $installed,
                'installed_at' => $installedAt,
                'app_version' => '1.0.0',
                'requires_passcode' => (bool) trim((string) env('ADMIN_SETUP_PASSCODE', '')),
                'environment' => [
                    'runtime' => 'PHP ' . PHP_VERSION,
                    'database' => config('database.default', 'mysql'),
                    'tables_count' => $tablesCount,
                    'uploads_writable' => is_writable(storage_path('app/public')) || is_writable(storage_path()),
                    'google_oauth_configured' => $googleConfigured,
                    'extensions' => $this->checkExtensions(),
                ],
            ],
        ]);
    }

    public function run(Request $request): JsonResponse
    {
        if ($this->isLocked()) {
            return response()->json([
                'success' => false,
                'message' => 'Installer is locked. MiniSocial is already installed.',
            ], 409);
        }

        $envPasscode = trim((string) env('ADMIN_SETUP_PASSCODE', ''));
        $provided = trim((string) $request->input('setup_passcode', ''));
        if ($envPasscode !== '' && ! hash_equals($envPasscode, $provided)) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid setup passcode.',
            ], 403);
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'min:2', 'max:80'],
            'username' => ['required', 'string', 'min:3', 'max:32', 'regex:/^[a-zA-Z0-9_]+$/'],
            'email' => ['required', 'email', 'max:160'],
            'password' => ['required', 'string', 'min:8', 'max:128'],
            'site_name' => ['nullable', 'string', 'max:60'],
        ]);

        $username = strtolower($validated['username']);
        $email = strtolower($validated['email']);
        $siteName = trim((string) ($validated['site_name'] ?? 'MiniSocial')) ?: 'MiniSocial';
        $ip = (string) $request->ip();

        try {
            // Run schema migrations and default idempotent seeders
            Artisan::call('migrate', ['--force' => true]);
            Artisan::call('db:seed', ['--force' => true]);

            $admin = DB::transaction(function () use ($validated, $username, $email, $siteName, $ip) {
                $superRoleId = DB::table('roles')->where('slug', 'super_admin')->value('id');
                if (! $superRoleId) {
                    throw new \RuntimeException('SUPER_ADMIN_ROLE_MISSING');
                }

                $alreadyHasAdmin = DB::table('users')
                    ->where('role_id', $superRoleId)
                    ->exists();
                if ($alreadyHasAdmin) {
                    throw new \RuntimeException('ALREADY_INSTALLED');
                }

                if (DB::table('users')->where('email', $email)->orWhere('username', $username)->exists()) {
                    throw new \RuntimeException('DUPLICATE_USER');
                }

                $refCode = strtoupper(substr(preg_replace('/[^a-zA-Z0-9]/', '', $username) ?: 'MS', 0, 5) . Str::random(5));

                $user = User::create([
                    'name' => $validated['name'],
                    'username' => $username,
                    'email' => $email,
                    'password' => Hash::make($validated['password']),
                    'role_id' => $superRoleId,
                    'level' => 10,
                    'status' => 'active',
                    'referral_code' => $refCode,
                    'email_verified_at' => now(),
                    'last_login_at' => now(),
                    'last_ip' => $ip,
                ]);

                DB::table('user_profiles')->insert([
                    'user_id' => $user->id,
                    'bio' => 'Super Administrator',
                    'is_verified' => true,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                $this->ledger->ensureWallet($user->id);

                $settings = [
                    ['key' => 'site_name', 'value' => $siteName, 'group_name' => 'general'],
                    ['key' => 'pwa_name', 'value' => $siteName, 'group_name' => 'pwa'],
                    ['key' => 'pwa_short_name', 'value' => substr($siteName, 0, 12), 'group_name' => 'pwa'],
                ];
                foreach ($settings as $item) {
                    DB::table('admin_settings')->updateOrInsert(
                        ['key' => $item['key']],
                        ['value' => $item['value'], 'group_name' => $item['group_name'], 'updated_at' => now()]
                    );
                }

                DB::table('install_state')->updateOrInsert(
                    ['id' => 1],
                    [
                        'installed' => true,
                        'installed_at' => now(),
                        'app_version' => '1.0.0',
                        'admin_user_id' => $user->id,
                    ]
                );

                $this->ledger->audit($user->id, 'system.installed', 'install_state', 1, ['site_name' => $siteName, 'email' => $email], $ip);
                $this->ledger->notify($user->id, 'MiniSocial installed', 'Super Admin account claimed and installer locked.', 'system');

                return $user;
            });

            @file_put_contents($this->lockPath(), json_encode([
                'installed_at' => now()->toIso8601String(),
                'version' => '1.0.0',
            ]));

            $token = $admin->createToken('minisocial-spa')->plainTextToken;

            return response()->json([
                'success' => true,
                'message' => 'MiniSocial installed successfully. Installer is now locked.',
                'data' => [
                    'token' => $token,
                    'expires_at' => now()->addDays(7)->toIso8601String(),
                    'user' => AuthController::safeUserPayload($admin->id),
                ],
            ], 201);
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'ALREADY_INSTALLED') {
                return response()->json(['success' => false, 'message' => 'Installer is already locked.'], 409);
            }
            if ($e->getMessage() === 'DUPLICATE_USER') {
                return response()->json(['success' => false, 'message' => 'Email or username is already registered.'], 409);
            }
            return response()->json(['success' => false, 'message' => 'Installation failed.'], 500);
        } catch (\Throwable $e) {
            report($e);
            return response()->json([
                'success' => false,
                'message' => 'Database migration or installation failed. Verify DB credentials in .env.',
            ], 500);
        }
    }
}

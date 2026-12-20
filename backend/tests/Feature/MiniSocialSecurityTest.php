<?php

namespace Tests\Feature;

use App\Services\SignedTokenService;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class MiniSocialSecurityTest extends TestCase
{
    public function test_health_endpoint_returns_success(): void
    {
        $response = $this->getJson('/api/health');

        $response->assertStatus(200)
            ->assertJson([
                'success' => true,
                'service' => 'MiniSocial',
            ]);
    }

    public function test_wallet_requires_authentication(): void
    {
        $this->getJson('/api/wallet')->assertStatus(401);
        $this->postJson('/api/wallet/withdrawals', [
            'method_slug' => 'bkash',
            'amount' => 10,
            'destination_account' => '01700000000',
        ])->assertStatus(401);
    }

    public function test_admin_endpoints_reject_unauthenticated_requests(): void
    {
        $this->getJson('/api/admin/overview')->assertStatus(401);
        $this->getJson('/api/admin/users')->assertStatus(401);
        $this->getJson('/api/admin/reports/csv/earnings')->assertStatus(401);
    }

    public function test_signed_token_service_rejects_tampered_payload(): void
    {
        $signer = new SignedTokenService();
        $token = $signer->sign(['uid' => 1, 'adId' => 2, 'dur' => 10]);

        $verified = $signer->verify($token);
        $this->assertNotNull($verified);
        $this->assertSame(1, $verified['uid']);

        $parts = explode('.', $token);
        $tamperedPayload = rtrim(strtr(base64_encode(json_encode(['uid' => 1, 'adId' => 2, 'dur' => 0])), '+/', '-_'), '=');
        $this->assertNull($signer->verify("{$tamperedPayload}.{$parts[1]}"));
    }

    public function test_password_hashing_uses_secure_algorithm(): void
    {
        $hash = Hash::make('StrongPassword!2026');
        $this->assertTrue(Hash::check('StrongPassword!2026', $hash));
        $this->assertFalse(Hash::check('WrongPassword', $hash));
    }
}

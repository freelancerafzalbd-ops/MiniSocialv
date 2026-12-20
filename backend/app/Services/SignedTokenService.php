<?php

namespace App\Services;

class SignedTokenService
{
    private function secret(): string
    {
        return (string) (env('APP_SIGNING_SECRET') ?: config('app.key'));
    }

    public function sign(array $payload): string
    {
        $encoded = rtrim(strtr(base64_encode(json_encode($payload)), '+/', '-_'), '=');
        $sig = rtrim(strtr(base64_encode(hash_hmac('sha256', $encoded, $this->secret(), true)), '+/', '-_'), '=');
        return "{$encoded}.{$sig}";
    }

    public function verify(string $token): ?array
    {
        if (! str_contains($token, '.')) {
            return null;
        }
        [$encoded, $sig] = explode('.', $token, 2);
        $expected = rtrim(strtr(base64_encode(hash_hmac('sha256', $encoded, $this->secret(), true)), '+/', '-_'), '=');
        if (! hash_equals($expected, $sig)) {
            return null;
        }
        $decoded = json_decode(base64_decode(strtr($encoded, '-_', '+/')), true);
        return is_array($decoded) ? $decoded : null;
    }
}

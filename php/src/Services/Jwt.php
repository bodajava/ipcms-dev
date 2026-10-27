<?php
declare(strict_types=1);

namespace Ipcms\Services;

use Ipcms\Support\Env;

/** HS256 access tokens, compatible with the ones the NestJS API issued. */
final class Jwt
{
    private function secret(): string
    {
        $s = Env::get('JWT_ACCESS_SECRET');
        if (!$s) throw new \RuntimeException('JWT_ACCESS_SECRET is not set');
        return $s;
    }

    private static function b64(string $s): string
    {
        return rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
    }

    private static function unb64(string $s): string|false
    {
        return base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true);
    }

    /** @param array<string,mixed> $payload */
    public function sign(array $payload, int $ttlSeconds): string
    {
        $now = time();
        $payload += ['iat' => $now, 'exp' => $now + $ttlSeconds];
        $head = self::b64(json_encode(['alg' => 'HS256', 'typ' => 'JWT']));
        $body = self::b64(json_encode($payload));
        $sig = self::b64(hash_hmac('sha256', "$head.$body", $this->secret(), true));
        return "$head.$body.$sig";
    }

    /** @return array<string,mixed>|null null when the signature is wrong or the token expired */
    public function verify(string $token): ?array
    {
        $parts = explode('.', $token);
        if (count($parts) !== 3) return null;
        [$head, $body, $sig] = $parts;
        $h = json_decode((string)self::unb64($head), true);
        if (!is_array($h) || ($h['alg'] ?? '') !== 'HS256') return null;
        $expected = self::b64(hash_hmac('sha256', "$head.$body", $this->secret(), true));
        if (!hash_equals($expected, $sig)) return null;
        $payload = json_decode((string)self::unb64($body), true);
        if (!is_array($payload)) return null;
        if (isset($payload['exp']) && $payload['exp'] < time()) return null;
        return $payload;
    }
}

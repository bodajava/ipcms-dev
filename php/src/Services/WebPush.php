<?php
declare(strict_types=1);

namespace Ipcms\Services;

use Ipcms\App;
use Ipcms\Support\Env;

/**
 * Web Push without libraries: RFC 8291 (aes128gcm payload encryption) and
 * RFC 8292 (VAPID, ES256). Subscriptions live in the Kv table, one key per user
 * (a JSON list, newest last, capped); the VAPID key pair is generated on first
 * use into storage/vapid.json, which git ignores.
 */
final class WebPush
{
    public const MAX_PER_USER = 10;
    private const RECORD_SIZE = 4096;
    private const FOREVER = 315360000; // Kv needs a TTL; ten years

    // --- encoding helpers -----------------------------------------------------

    public static function b64u(string $raw): string
    {
        return rtrim(strtr(base64_encode($raw), '+/', '-_'), '=');
    }

    public static function unb64u(string $s): string
    {
        $r = base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true);
        return $r === false ? '' : $r;
    }

    // --- VAPID keys -------------------------------------------------------------

    private static function keyFile(): string
    {
        return dirname(__DIR__, 2) . '/storage/vapid.json';
    }

    /** @return array{private:string,public:string} PEM private key and base64url uncompressed public point */
    public static function vapidKeys(): array
    {
        $file = self::keyFile();
        $read = static function () use ($file): ?array {
            $j = is_file($file) ? json_decode((string)file_get_contents($file), true) : null;
            return is_array($j) && !empty($j['private']) && !empty($j['public']) ? $j : null;
        };
        if ($k = $read()) return $k;
        $key = openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]);
        if (!$key || !openssl_pkey_export($key, $pem)) throw new \RuntimeException('Cannot generate the VAPID key pair');
        $data = json_encode(['private' => $pem, 'public' => self::b64u(self::publicPoint($key)), 'createdAt' => gmdate('c')]);
        // 'x' so two first requests cannot overwrite each other's pair.
        $fh = @fopen($file, 'x');
        if ($fh) {
            fwrite($fh, $data);
            fclose($fh);
            @chmod($file, 0600);
        }
        return $read() ?? throw new \RuntimeException('Cannot store the VAPID key pair');
    }

    public static function publicKey(): string
    {
        return self::vapidKeys()['public'];
    }

    private static function publicPoint(\OpenSSLAsymmetricKey $key): string
    {
        $ec = openssl_pkey_get_details($key)['ec'];
        return "\x04" . str_pad($ec['x'], 32, "\0", STR_PAD_LEFT) . str_pad($ec['y'], 32, "\0", STR_PAD_LEFT);
    }

    /** A public key object from a raw uncompressed P-256 point. */
    private static function keyFromPoint(string $point): \OpenSSLAsymmetricKey
    {
        if (strlen($point) !== 65 || $point[0] !== "\x04") throw new \InvalidArgumentException('Bad P-256 point');
        $der = hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . $point;
        $pem = "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($der), 64, "\n") . "-----END PUBLIC KEY-----\n";
        return openssl_pkey_get_public($pem) ?: throw new \InvalidArgumentException('Bad P-256 point');
    }

    // --- RFC 8292 ---------------------------------------------------------------

    /** The Authorization header value for a push service endpoint. */
    public static function vapidHeader(string $endpoint, ?int $now = null): string
    {
        $keys = self::vapidKeys();
        $p = parse_url($endpoint);
        $aud = $p['scheme'] . '://' . $p['host'] . (isset($p['port']) ? ':' . $p['port'] : '');
        $subject = trim((string)Env::get('VAPID_SUBJECT'));
        if ($subject === '') {
            $from = (string)Env::get('MAIL_FROM');
            $subject = preg_match('/[\w.+-]+@[\w.-]+\.\w+/', $from, $m) ? 'mailto:' . $m[0] : (string)Env::get('APP_URL', 'https://localhost');
        }
        $jwt = self::b64u(json_encode(['typ' => 'JWT', 'alg' => 'ES256']))
            . '.' . self::b64u(json_encode(['aud' => $aud, 'exp' => ($now ?? time()) + 12 * 3600, 'sub' => $subject], JSON_UNESCAPED_SLASHES));
        if (!openssl_sign($jwt, $der, openssl_pkey_get_private($keys['private']), OPENSSL_ALGO_SHA256)) throw new \RuntimeException('VAPID signing failed');
        return 'vapid t=' . $jwt . '.' . self::b64u(self::derToRaw($der)) . ', k=' . $keys['public'];
    }

    /** ECDSA DER SEQUENCE{r,s} to the fixed 64-byte r||s of JWS. */
    public static function derToRaw(string $der): string
    {
        $o = 2 + ((ord($der[1]) & 0x80) ? (ord($der[1]) & 0x7f) : 0);
        $parts = [];
        for ($i = 0; $i < 2; $i++) {
            $len = ord($der[$o + 1]);
            $int = substr($der, $o + 2, $len);
            $parts[] = str_pad(substr(ltrim($int, "\0"), -32), 32, "\0", STR_PAD_LEFT);
            $o += 2 + $len;
        }
        return $parts[0] . $parts[1];
    }

    // --- RFC 8291 ---------------------------------------------------------------

    /**
     * The aes128gcm request body for one subscription.
     * $asKey/$salt are only for tests (the RFC's appendix A vector).
     */
    public static function encrypt(string $payload, string $p256dh, string $auth, ?\OpenSSLAsymmetricKey $asKey = null, ?string $salt = null): string
    {
        $uaPub = self::unb64u($p256dh);
        $authSecret = self::unb64u($auth);
        if (strlen($authSecret) !== 16) throw new \InvalidArgumentException('Bad auth secret');
        $asKey ??= openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]);
        $asPub = self::publicPoint($asKey);
        $secret = openssl_pkey_derive(self::keyFromPoint($uaPub), $asKey, 32);
        if ($secret === false) throw new \RuntimeException('ECDH failed');
        $salt ??= random_bytes(16);

        $ikm = hash_hkdf('sha256', $secret, 32, "WebPush: info\0" . $uaPub . $asPub, $authSecret);
        $cek = hash_hkdf('sha256', $ikm, 16, "Content-Encoding: aes128gcm\0", $salt);
        $nonce = hash_hkdf('sha256', $ikm, 12, "Content-Encoding: nonce\0", $salt);

        $max = self::RECORD_SIZE - 17 - 1; // tag + delimiter
        if (strlen($payload) > $max) throw new \InvalidArgumentException('Payload too large');
        $plain = $payload . "\x02"; // last-record delimiter, then zero padding to a 64-byte multiple
        $plain .= str_repeat("\0", min(($max + 1) - strlen($plain), (64 - strlen($plain) % 64) % 64));
        $cipher = openssl_encrypt($plain, 'aes-128-gcm', $cek, OPENSSL_RAW_DATA, $nonce, $tag, '', 16);
        if ($cipher === false) throw new \RuntimeException('Encryption failed');

        return $salt . pack('N', self::RECORD_SIZE) . chr(65) . $asPub . $cipher . $tag;
    }

    // --- sending ------------------------------------------------------------------

    /**
     * Delivers one payload. Returns the HTTP status (0 when the request could not be made).
     * @param array<string,mixed> $message
     */
    public static function send(array $sub, array $message): int
    {
        $body = self::encrypt(json_encode($message, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $sub['p256dh'], $sub['auth']);
        $ch = curl_init($sub['endpoint']);
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_TIMEOUT => 10,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
            CURLOPT_HTTPHEADER => [
                'Content-Type: application/octet-stream',
                'Content-Encoding: aes128gcm',
                'Content-Length: ' . strlen($body),
                'TTL: 86400',
                'Urgency: normal',
                'Authorization: ' . self::vapidHeader($sub['endpoint']),
            ],
        ]);
        curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        return $status;
    }

    /** Pushes to every device of the users; dead subscriptions (404/410) are dropped. Never throws. */
    public static function pushToUsers(array $userIds, callable $messageFor): void
    {
        foreach ($userIds as $userId) {
            try {
                foreach (self::subscriptions($userId) as $sub) {
                    try {
                        $status = self::send($sub, $messageFor($sub['locale'] ?? 'ar'));
                        if ($status === 404 || $status === 410) self::remove($userId, $sub['endpoint']);
                    } catch (\Throwable $e) {
                        \Ipcms\Kernel::log($e);
                    }
                }
            } catch (\Throwable $e) {
                \Ipcms\Kernel::log($e);
            }
        }
    }

    // --- subscriptions --------------------------------------------------------------

    private static function key(string $userId): string
    {
        return 'push:subs:' . $userId;
    }

    /** @return list<array{endpoint:string,p256dh:string,auth:string,locale?:string,createdAt:string}> */
    public static function subscriptions(string $userId): array
    {
        $j = json_decode((string)App::kv()->get(self::key($userId)), true);
        return is_array($j) ? array_values($j) : [];
    }

    public static function add(string $userId, string $endpoint, string $p256dh, string $auth, string $locale = 'ar'): void
    {
        $subs = array_values(array_filter(self::subscriptions($userId), fn ($s) => $s['endpoint'] !== $endpoint));
        $subs[] = ['endpoint' => $endpoint, 'p256dh' => $p256dh, 'auth' => $auth, 'locale' => $locale, 'createdAt' => gmdate('c')];
        self::store($userId, array_slice($subs, -self::MAX_PER_USER));
    }

    public static function remove(string $userId, string $endpoint): void
    {
        $subs = self::subscriptions($userId);
        $left = array_values(array_filter($subs, fn ($s) => $s['endpoint'] !== $endpoint));
        if (count($left) !== count($subs)) self::store($userId, $left);
    }

    private static function store(string $userId, array $subs): void
    {
        if (!$subs) App::kv()->del(self::key($userId));
        else App::kv()->set(self::key($userId), json_encode($subs), self::FOREVER);
    }

    /** Only https push-service URLs on a public host are accepted (the server will POST to it). */
    public static function validEndpoint(string $url): bool
    {
        $p = parse_url($url);
        if (!$p || ($p['scheme'] ?? '') !== 'https' || empty($p['host']) || strlen($url) > 1000) return false;
        $h = strtolower($p['host']);
        return str_contains($h, '.') && $h !== 'localhost' && !filter_var($h, FILTER_VALIDATE_IP) && !str_ends_with($h, '.local') && !str_ends_with($h, '.internal');
    }
}

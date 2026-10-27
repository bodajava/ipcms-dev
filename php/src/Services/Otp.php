<?php
declare(strict_types=1);

namespace Ipcms\Services;

use Ipcms\Http\HttpException;
use Ipcms\Kernel;
use Ipcms\Support\Env;

/** One-time codes for password reset: hashed in the KV store, 10 minutes, 5 guesses. */
final class Otp
{
    private const TTL = 600;
    private const MAX_ATTEMPTS = 5;

    public function __construct(private readonly Kv $kv, private readonly Mail $mail)
    {
    }

    public function generate(string $purpose, string $identifier, string $locale = 'en'): void
    {
        $code = str_pad((string)random_int(0, 999999), 6, '0', STR_PAD_LEFT);
        $key = $this->key($purpose, $identifier);
        $this->kv->set($key, hash('sha256', $code), self::TTL);
        $this->kv->del($this->attemptsKey($purpose, $identifier));

        if (!$this->mail->isConfigured()) {
            // The code is real and verifiable but nothing was delivered: say so loudly.
            Kernel::log(new \RuntimeException("[NO SMTP CONFIGURED] OTP for $purpose/$identifier: $code — set MAIL_HOST to deliver these for real."));
            return;
        }
        try {
            $this->mail->sendOtp($identifier, $code, $locale, intdiv(self::TTL, 60));
        } catch (\Throwable $e) {
            $this->kv->del($key);
            Kernel::log($e);
            throw new HttpException(503, 'Could not send the verification code right now. Please try again shortly.');
        }
    }

    public function verify(string $purpose, string $identifier, string $code): bool
    {
        $key = $this->key($purpose, $identifier);
        $attemptsKey = $this->attemptsKey($purpose, $identifier);
        $stored = $this->kv->get($key);
        if (!$stored) return false;
        $attempts = $this->kv->incr($attemptsKey);
        if ($attempts === 1) $this->kv->expire($attemptsKey, self::TTL);
        if ($attempts > self::MAX_ATTEMPTS) {
            $this->kv->del($key, $attemptsKey);
            return false;
        }
        if (!hash_equals($stored, hash('sha256', $code))) return false;
        $this->kv->del($key, $attemptsKey);
        return true;
    }

    private function key(string $purpose, string $identifier): string
    {
        return "otp:$purpose:" . strtolower($identifier);
    }

    private function attemptsKey(string $purpose, string $identifier): string
    {
        return "otp-attempts:$purpose:" . strtolower($identifier);
    }
}

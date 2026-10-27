<?php
declare(strict_types=1);

namespace Ipcms\Services;

use Ipcms\Support\Env;
use Ipcms\Support\Log;

/**
 * SMTP delivery without a library, configured from MAIL_* exactly like the
 * Node API (MAIL_HOST, MAIL_PORT, MAIL_USER, MAIL_PASSWORD, MAIL_FROM,
 * MAIL_SECURE) plus MAIL_TLS_VERIFY.
 *
 *  - port 465 (or MAIL_SECURE=true) connects over implicit TLS;
 *  - any other port starts in the clear and upgrades with STARTTLS when the
 *    relay offers it (587, and 25 on relays that support it);
 *  - MAIL_USER turns on authentication: AUTH LOGIN, or AUTH PLAIN for a relay
 *    that only offers that. Credentials are never sent over an unencrypted
 *    link to anything but this machine.
 *
 * Unconfigured (MAIL_HOST empty) the service does not pretend to send and does
 * not throw into the request: send() writes what it would have sent to the log
 * and returns false. A real SMTP failure throws, so a caller that must not
 * report a code as sent (the password-reset OTP) can tell the user.
 *
 * The bodies are the Node mail module's, byte for byte.
 */
final class Mail
{
    private const DEFAULT_FROM = 'Pest Control Ops <no-reply@ipcms.local>';
    private const TIMEOUT = 15;

    public function isConfigured(): bool
    {
        return trim((string)Env::get('MAIL_HOST')) !== '';
    }

    /** Escapes like the Node module's escapeHtml (&#39; for the apostrophe, not &apos;). */
    public static function esc(string $v): string
    {
        return strtr($v, ['&' => '&amp;', '<' => '&lt;', '>' => '&gt;', '"' => '&quot;', "'" => '&#39;']);
    }

    // --- the messages -------------------------------------------------------

    /** @return bool true when the relay accepted it, false when SMTP is not configured (logged instead) */
    public function sendOtp(string $to, string $code, string $locale, int $ttlMinutes): bool
    {
        $ar = $locale === 'ar';
        $subject = $ar ? 'رمز إعادة تعيين كلمة المرور' : 'Your password reset code';
        $text = $ar
            ? "رمز إعادة تعيين كلمة المرور هو: $code\n\nصالح لمدة $ttlMinutes دقيقة. إذا لم تطلب ذلك، تجاهل هذه الرسالة."
            : "Your password reset code is: $code\n\nIt expires in $ttlMinutes minutes. If you did not request it, ignore this email.";
        $dir = $ar ? 'rtl' : 'ltr';
        $heading = $ar ? 'رمز إعادة تعيين كلمة المرور' : 'Password reset code';
        $expiry = $ar ? "الرمز صالح لمدة $ttlMinutes دقيقة." : "This code expires in $ttlMinutes minutes.";
        $ignore = $ar ? 'إذا لم تطلب إعادة تعيين كلمة المرور، تجاهل هذه الرسالة.' : 'If you did not request a password reset, you can ignore this email.';
        $html = <<<HTML
<!doctype html>
<html dir="$dir">
  <body style="margin:0;padding:24px;background:#f7f6f3;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;color:#1c1917">
    <div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #e2dfda;border-radius:8px;padding:24px">
      <h1 style="margin:0 0 8px;font-size:18px">$heading</h1>
      <p style="margin:0 0 20px;color:#6b6560;font-size:14px">$expiry</p>
      <p style="margin:0 0 20px;font-size:32px;font-weight:700;letter-spacing:6px;color:#b45309">$code</p>
      <p style="margin:0;color:#6b6560;font-size:13px">$ignore</p>
    </div>
  </body>
</html>
HTML;
        return $this->send($to, $subject, $text, $html);
    }

    /**
     * The daily stock digest (§11): bilingual, the Arabic section first, one
     * group per alert kind.
     *
     * @param list<array{titleAr:string,titleEn:string,lines:list<string>}> $groups
     * @return bool true when the relay accepted it, false when SMTP is not configured (logged instead)
     */
    public function sendStockDigest(string $to, array $groups, ?string $appUrl): bool
    {
        $count = array_sum(array_map(fn ($g) => count($g['lines']), $groups));
        $link = $appUrl ? rtrim($appUrl, '/') . '/ar/stock-alerts' : null;
        $text = ["ملخص تنبيهات المخزون — $count تنبيه"];
        foreach ($groups as $g) {
            $text[] = '';
            $text[] = $g['titleAr'];
            foreach ($g['lines'] as $l) $text[] = "- $l";
        }
        $text[] = '';
        $text[] = "Stock alert digest — $count alert(s)";
        foreach ($groups as $g) {
            $text[] = '';
            $text[] = $g['titleEn'];
            foreach ($g['lines'] as $l) $text[] = "- $l";
        }
        if ($link) {
            $text[] = '';
            $text[] = $link;
        }
        $section = function (string $dir, string $title, string $key) use ($groups): string {
            $h = '';
            foreach ($groups as $g) {
                $items = '';
                foreach ($g['lines'] as $l) $items .= '<li style="margin:2px 0" dir="auto">' . self::esc($l) . '</li>';
                $h .= '<h2 style="margin:12px 0 4px;font-size:14px;color:#b45309">' . self::esc($g[$key]) . ' (' . count($g['lines']) . ")</h2>\n"
                    . '        <ul style="margin:0;padding-inline-start:20px;font-size:13px;color:#1c1917">' . $items . '</ul>';
            }
            return "<div dir=\"$dir\" style=\"margin:0 0 20px\">\n"
                . '        <h1 style="margin:0 0 12px;font-size:18px">' . self::esc($title) . "</h1>\n"
                . '        ' . $h . "\n"
                . '      </div>';
        };
        $linkHtml = $link
            ? '<p style="margin:16px 0 0;font-size:13px"><a href="' . self::esc($link) . '" style="color:#b45309">' . self::esc($link) . '</a></p>'
            : '';
        $html = "<!doctype html>\n<html>\n"
            . "  <body style=\"margin:0;padding:24px;background:#f7f6f3;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;color:#1c1917\">\n"
            . "    <div style=\"max-width:560px;margin:0 auto;background:#fff;border:1px solid #e2dfda;border-radius:8px;padding:24px\">\n"
            . '      ' . $section('rtl', "ملخص تنبيهات المخزون — $count", 'titleAr') . "\n"
            . "      <hr style=\"border:0;border-top:1px solid #e2dfda;margin:20px 0\" />\n"
            . '      ' . $section('ltr', "Stock alert digest — $count", 'titleEn') . "\n"
            . '      ' . $linkHtml . "\n"
            . "    </div>\n  </body>\n</html>";
        return $this->send($to, "تنبيهات المخزون / Stock alerts ($count)", implode("\n", $text), $html);
    }

    // --- delivery -----------------------------------------------------------

    /**
     * Sends one multipart/alternative message.
     *
     * @return bool true when the relay accepted it; false when MAIL_HOST is unset (nothing left the server, the message is logged)
     * @throws \RuntimeException on a connection, TLS, authentication or delivery failure
     */
    public function send(string $to, string $subject, string $text, string $html): bool
    {
        $to = self::oneLine($to);
        if (!$this->isConfigured()) {
            Log::write('mail', "NOT SENT (MAIL_HOST is not set) to=$to subject=\"" . self::oneLine($subject) . "\"\n" . self::excerpt($text));
            return false;
        }
        if (!filter_var($to, FILTER_VALIDATE_EMAIL)) throw new \RuntimeException("Not a valid recipient address: $to");

        $host = trim((string)Env::get('MAIL_HOST'));
        $port = (int)(Env::get('MAIL_PORT') ?: 587);
        $implicit = Env::bool('MAIL_SECURE') || $port === 465;
        $from = self::oneLine((string)(Env::get('MAIL_FROM') ?: self::DEFAULT_FROM));
        $fromAddr = preg_match('/<([^>]+)>/', $from, $m) ? trim($m[1]) : $from;
        if (!filter_var($fromAddr, FILTER_VALIDATE_EMAIL)) throw new \RuntimeException('MAIL_FROM is not a valid sender address');

        $this->deliver($host, $port, $implicit, $fromAddr, $to, $this->message($from, $fromAddr, $to, $subject, $text, $html));
        return true;
    }

    private function message(string $from, string $fromAddr, string $to, string $subject, string $text, string $html): string
    {
        $boundary = '=_' . bin2hex(random_bytes(12));
        $domain = substr($fromAddr, (int)strrpos($fromAddr, '@') + 1);
        // A display name with non-ASCII letters has to be an encoded word, like the subject; an ASCII one is sent as configured.
        $fromHeader = preg_match('/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/', $from, $m) && $m[1] !== '' && !preg_match('/^[\x20-\x7E]*$/', $m[1])
            ? self::encodeHeader($m[1]) . " <{$m[2]}>"
            : $from;
        $msg = "From: $fromHeader\r\nTo: $to\r\nSubject: " . self::encodeHeader(self::oneLine($subject)) . "\r\n"
            . 'Date: ' . gmdate('r') . "\r\nMessage-ID: <" . bin2hex(random_bytes(12)) . "@$domain>\r\n"
            . "MIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=\"$boundary\"\r\n\r\n"
            . "--$boundary\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" . chunk_split(base64_encode($text)) . "\r\n"
            . "--$boundary\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" . chunk_split(base64_encode($html)) . "\r\n"
            . "--$boundary--\r\n";
        // Dot-stuffing (RFC 5321 4.5.2): base64 never starts a line with ".", but headers are free text.
        return preg_replace('/^\./m', '..', $msg) ?? $msg;
    }

    /** Header values are single lines: a CR or LF in a recipient or subject would inject headers. */
    private static function oneLine(string $v): string
    {
        return trim(preg_replace('/[\r\n]+/', ' ', $v) ?? '');
    }

    /** RFC 2047 encoded words, each within the 75-character limit and split on character boundaries. */
    private static function encodeHeader(string $v): string
    {
        if (preg_match('/^[\x20-\x7E]*$/', $v)) return $v;
        $chars = preg_split('//u', $v, -1, PREG_SPLIT_NO_EMPTY);
        if ($chars === false) return '=?UTF-8?B?' . base64_encode($v) . '?=';
        $words = [];
        $chunk = '';
        foreach ($chars as $ch) {
            if (strlen($chunk) + strlen($ch) > 45) {
                $words[] = $chunk;
                $chunk = '';
            }
            $chunk .= $ch;
        }
        if ($chunk !== '') $words[] = $chunk;
        return implode("\r\n ", array_map(fn ($w) => '=?UTF-8?B?' . base64_encode($w) . '?=', $words));
    }

    private static function excerpt(string $text): string
    {
        $text = trim($text);
        return mb_strlen($text) > 1500 ? mb_substr($text, 0, 1500) . "\n[...]" : $text;
    }

    private static function isLoopback(string $host): bool
    {
        return in_array(strtolower($host), ['localhost', '127.0.0.1', '::1', '[::1]'], true);
    }

    // --- SMTP ---------------------------------------------------------------

    private function deliver(string $host, int $port, bool $implicit, string $fromAddr, string $to, string $data): void
    {
        $verify = Env::bool('MAIL_TLS_VERIFY', true);
        $ctx = stream_context_create(['ssl' => [
            'verify_peer' => $verify, 'verify_peer_name' => $verify, 'allow_self_signed' => !$verify,
            'peer_name' => $host, 'SNI_enabled' => true,
        ]]);
        $fp = @stream_socket_client(($implicit ? 'ssl://' : 'tcp://') . "$host:$port", $errno, $errstr, self::TIMEOUT, STREAM_CLIENT_CONNECT, $ctx);
        if (!$fp) throw new \RuntimeException("SMTP connection to $host:$port failed: " . ($errstr !== '' ? $errstr : "error $errno"));
        stream_set_timeout($fp, self::TIMEOUT);
        try {
            $this->expect($fp, [220]);
            $caps = $this->ehlo($fp);
            $encrypted = $implicit;
            if (!$implicit && in_array('STARTTLS', $caps, true)) {
                $this->command($fp, 'STARTTLS', [220]);
                if (@stream_socket_enable_crypto($fp, true, STREAM_CRYPTO_METHOD_TLS_CLIENT) !== true) {
                    throw new \RuntimeException('STARTTLS handshake with ' . $host . ' failed (set MAIL_TLS_VERIFY=false only for a relay with a self-signed certificate)');
                }
                $encrypted = true;
                $caps = $this->ehlo($fp);
            }
            $user = (string)Env::get('MAIL_USER', '');
            if ($user !== '') {
                if (!$encrypted && !self::isLoopback($host)) {
                    throw new \RuntimeException("$host does not offer STARTTLS: refusing to send the SMTP password in clear text (use port 587 or 465)");
                }
                $this->authenticate($fp, $caps, $user, (string)Env::get('MAIL_PASSWORD', ''));
            }
            $this->command($fp, "MAIL FROM:<$fromAddr>", [250]);
            $this->command($fp, "RCPT TO:<$to>", [250, 251]);
            $this->command($fp, 'DATA', [354]);
            $this->put($fp, $data . "\r\n.\r\n");
            $this->expect($fp, [250]);
            try {
                $this->command($fp, 'QUIT', [221]);
            } catch (\Throwable) {
            }
        } finally {
            fclose($fp);
        }
    }

    /** @return list<string> the relay's advertised capabilities, upper-cased */
    private function ehlo($fp): array
    {
        $name = preg_replace('/[^A-Za-z0-9.\-]/', '', (string)gethostname()) ?: 'localhost';
        $lines = $this->command($fp, "EHLO $name", [250]);
        array_shift($lines); // the greeting line
        return array_map('strtoupper', $lines);
    }

    /** @param list<string> $caps */
    private function authenticate($fp, array $caps, string $user, string $pass): void
    {
        $mechs = [];
        foreach ($caps as $c) {
            if (preg_match('/^AUTH[ =](.+)$/', $c, $m)) array_push($mechs, ...preg_split('/\s+/', trim($m[1])));
        }
        if ($mechs && !in_array('LOGIN', $mechs, true) && in_array('PLAIN', $mechs, true)) {
            $this->command($fp, 'AUTH PLAIN ' . base64_encode("\0$user\0$pass"), [235]);
            return;
        }
        $this->command($fp, 'AUTH LOGIN', [334]);
        $this->command($fp, base64_encode($user), [334]);
        $this->command($fp, base64_encode($pass), [235]);
    }

    private function put($fp, string $data): void
    {
        $len = strlen($data);
        for ($off = 0; $off < $len;) {
            $n = @fwrite($fp, substr($data, $off));
            if ($n === false || $n === 0) throw new \RuntimeException('SMTP connection lost while sending');
            $off += $n;
        }
    }

    /** @return array{0:int,1:list<string>} the status code and the text of each reply line */
    private function reply($fp): array
    {
        $lines = [];
        $code = 0;
        while (true) {
            $line = fgets($fp, 2048);
            if ($line === false) {
                throw new \RuntimeException(stream_get_meta_data($fp)['timed_out'] ? 'SMTP server timed out' : 'SMTP connection closed unexpectedly');
            }
            $line = rtrim($line, "\r\n");
            $code = (int)substr($line, 0, 3);
            $lines[] = (string)substr($line, 4);
            if (strlen($line) < 4 || $line[3] !== '-') break;
        }
        return [$code, $lines];
    }

    /**
     * @param list<int> $ok
     * @return list<string> the reply's text lines
     */
    private function expect($fp, array $ok): array
    {
        [$code, $lines] = $this->reply($fp);
        if (!in_array($code, $ok, true)) throw new \RuntimeException("SMTP error $code: " . implode(' ', $lines));
        return $lines;
    }

    /**
     * @param list<int> $ok
     * @return list<string>
     */
    private function command($fp, string $line, array $ok): array
    {
        $this->put($fp, $line . "\r\n");
        return $this->expect($fp, $ok);
    }
}

<?php
declare(strict_types=1);

namespace Ipcms\Http;

use Ipcms\Support\Env;

final class Request
{
    /** @var array<string,string> route parameters */
    public array $params = [];
    /** The signed-in user's token payload: ['sub' => id, 'role' => RoleName], or null. */
    public ?array $user = null;
    /** @var array<string,true>|null effective permission keys once checked */
    public ?array $permissions = null;
    /** Files from a multipart upload ($_FILES shape), else empty. */
    public array $files = [];

    /**
     * @param array<string,mixed> $query
     * @param array<string,mixed> $body
     * @param array<string,string> $headers lower-cased names
     * @param array<string,string> $cookies
     */
    public function __construct(
        public string $method,
        public string $path,
        public array $query,
        public array $body,
        public array $headers,
        public array $cookies,
        public string $ip,
        public string $rawBody = '',
    ) {
    }

    public static function capture(string $prefix = '/api/backend'): self
    {
        $uri = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
        $uri = rawurldecode($uri);
        if (str_starts_with($uri, $prefix)) $uri = substr($uri, strlen($prefix));
        $uri = '/' . trim($uri, '/');

        $headers = [];
        foreach ($_SERVER as $k => $v) {
            if (str_starts_with($k, 'HTTP_')) $headers[strtolower(str_replace('_', '-', substr($k, 5)))] = (string)$v;
        }
        if (isset($_SERVER['CONTENT_TYPE'])) $headers['content-type'] = $_SERVER['CONTENT_TYPE'];
        // Apache may hide Authorization from PHP; .htaccess forwards it as REDIRECT_HTTP_AUTHORIZATION.
        if (!isset($headers['authorization']) && isset($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) {
            $headers['authorization'] = $_SERVER['REDIRECT_HTTP_AUTHORIZATION'];
        }

        $raw = (string)file_get_contents('php://input');
        $body = [];
        $type = strtolower($headers['content-type'] ?? '');
        if (str_contains($type, 'application/json')) {
            $decoded = $raw === '' ? [] : json_decode($raw, true);
            if ($raw !== '' && $decoded === null && json_last_error() !== JSON_ERROR_NONE) {
                throw HttpException::badRequest('Unexpected token in JSON body');
            }
            $body = is_array($decoded) ? $decoded : [];
        } elseif ($_POST) {
            $body = $_POST;
        }

        $ip = $_SERVER['REMOTE_ADDR'] ?? '';
        if (Env::bool('TRUST_PROXY') && !empty($headers['x-forwarded-for'])) {
            $ip = trim(explode(',', $headers['x-forwarded-for'])[0]);
        }

        $req = new self($_SERVER['REQUEST_METHOD'] ?? 'GET', $uri, $_GET, $body, $headers, $_COOKIE, $ip, $raw);
        $req->files = $_FILES;
        return $req;
    }

    public function header(string $name): ?string
    {
        return $this->headers[strtolower($name)] ?? null;
    }

    public function bearer(): ?string
    {
        $h = $this->header('authorization');
        return ($h !== null && str_starts_with($h, 'Bearer ')) ? substr($h, 7) : null;
    }

    public function cookie(string $name): ?string
    {
        return $this->cookies[$name] ?? null;
    }

    public function userAgent(): ?string
    {
        return $this->header('user-agent');
    }

    public function param(string $name): string
    {
        return $this->params[$name] ?? '';
    }

    public function can(string $key): bool
    {
        return isset($this->permissions[$key]);
    }
}

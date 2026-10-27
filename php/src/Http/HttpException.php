<?php
declare(strict_types=1);

namespace Ipcms\Http;

/**
 * An error that becomes an HTTP response. The JSON body has Nest's shape
 * ({"message", "error", "statusCode"}), which the frontend already reads.
 */
class HttpException extends \RuntimeException
{
    private const NAMES = [
        400 => 'Bad Request', 401 => 'Unauthorized', 403 => 'Forbidden', 404 => 'Not Found',
        405 => 'Method Not Allowed', 409 => 'Conflict', 413 => 'Payload Too Large', 415 => 'Unsupported Media Type',
        422 => 'Unprocessable Entity', 429 => 'Too Many Requests', 500 => 'Internal Server Error', 501 => 'Not Implemented',
        503 => 'Service Unavailable',
    ];

    /** @param string|list<string>|array<string,mixed> $payload a message, or a full body */
    public function __construct(public readonly int $status, public readonly string|array $payload = '')
    {
        parent::__construct(is_string($payload) ? $payload : (is_string($payload['message'] ?? null) ? $payload['message'] : 'HTTP ' . $status));
    }

    /** @return array<string,mixed> */
    public function body(): array
    {
        if (is_array($this->payload) && !array_is_list($this->payload)) return $this->payload; // a full custom body
        return [
            'message' => $this->payload === '' ? (self::NAMES[$this->status] ?? 'Error') : $this->payload,
            'error' => self::NAMES[$this->status] ?? 'Error',
            'statusCode' => $this->status,
        ];
    }

    public static function badRequest(string|array $m = ''): self { return new self(400, $m); }
    public static function unauthorized(string|array $m = ''): self { return new self(401, $m); }
    public static function forbidden(string|array $m = ''): self { return new self(403, $m); }
    public static function notFound(string|array $m = ''): self { return new self(404, $m); }
    public static function conflict(string|array $m = ''): self { return new self(409, $m); }
    public static function tooMany(string|array $m = ''): self { return new self(429, $m); }
}

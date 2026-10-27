<?php
declare(strict_types=1);

namespace Ipcms\Http;

use Ipcms\Support\Json;

final class Response
{
    /** @var array<string,string> */
    public array $headers = [];
    /** @var list<array{0:string,1:string,2:array<string,mixed>}> */
    public array $cookies = [];

    public function __construct(public int $status = 200, public ?string $body = null, ?string $contentType = null)
    {
        if ($contentType !== null) $this->headers['Content-Type'] = $contentType;
    }

    public static function json(mixed $data, int $status = 200): self
    {
        return new self($status, self::encode($data), 'application/json; charset=utf-8');
    }

    public static function bytes(string $bytes, string $contentType, int $status = 200): self
    {
        return new self($status, $bytes, $contentType);
    }

    public static function empty(int $status = 200): self
    {
        return new self($status);
    }

    public function header(string $name, string $value): self
    {
        $this->headers[$name] = $value;
        return $this;
    }

    /** @param array<string,mixed> $options expires|path|secure|httponly|samesite */
    public function cookie(string $name, string $value, array $options): self
    {
        $this->cookies[] = [$name, $value, $options];
        return $this;
    }

    public function send(): void
    {
        http_response_code($this->status);
        foreach ($this->headers as $k => $v) header("$k: $v");
        foreach ($this->cookies as [$name, $value, $opts]) setcookie($name, $value, $opts);
        if ($this->body !== null) {
            header('Content-Length: ' . strlen($this->body));
            echo $this->body;
        }
    }

    public static function encode(mixed $data): string
    {
        return Json::encode($data);
    }
}

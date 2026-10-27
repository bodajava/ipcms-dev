<?php
declare(strict_types=1);

namespace Ipcms;

use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Response;
use Ipcms\Http\Router;
use Ipcms\Http\Validator;
use Ipcms\Orm\PrismaError;
use Ipcms\Support\Env;
use Ipcms\Support\Hooks;

/**
 * The request pipeline: rate limit -> sign-in -> permission -> validation ->
 * handler -> audit, with errors rendered in Nest's JSON shape.
 */
final class Kernel
{
    private const MUTATING = ['POST', 'PUT', 'PATCH', 'DELETE'];
    private const REDACT = [
        'password', 'newPassword', 'currentPassword', 'passwordHash', 'accessToken', 'refreshToken', 'otp', 'code', 'token',
        'nationalId', 'bankAccount', 'socialInsuranceNo', 'customerSignature', 'imageDataUrl',
    ];

    /** @var list<callable> work to run once the response is on its way */
    private array $deferred = [];

    public function __construct(private readonly Router $router)
    {
    }

    public function run(Request $req): void
    {
        Hooks::$afterResponse = true;
        $response = $this->handle($req);
        $response->send();
        // Hand the response to the client before the audit write and poll hooks run (PHP-FPM, or LiteSpeed's LSAPI on most shared hosts).
        if (function_exists('fastcgi_finish_request')) fastcgi_finish_request();
        elseif (function_exists('litespeed_finish_request')) litespeed_finish_request();
        foreach ($this->deferred as $job) {
            try {
                $job();
            } catch (\Throwable) {
            }
        }
        // The hourly stock sweep (and its digest mail) can outlast a normal request's time limit.
        ignore_user_abort(true);
        @set_time_limit(300);
        Hooks::runQueued();
    }

    public function handle(Request $req): Response
    {
        $matched = null;
        try {
            if ($req->method === 'OPTIONS') return Response::empty(204);
            $matched = $this->router->match($req->method, $req->path);
            if ($matched === null) {
                throw HttpException::notFound("Cannot {$req->method} {$req->path}");
            }
            $opts = $matched['opts'];
            $req->params = $matched['params'];

            $this->rateLimit($req, $opts);
            $this->authenticate($req, $opts);
            $this->authorize($req, $opts);
            if (isset($opts['query'])) $req->query = Validator::validate($req->query, $opts['query']);
            if (isset($opts['body'])) $req->body = Validator::validate($req->body, $opts['body']);

            $result = ($matched['handler'])($req);
            $response = $this->toResponse($result, $req, $opts);
            $this->audit($req, $opts, 'success', null);
            return $response;
        } catch (HttpException $e) {
            if ($matched !== null) $this->audit($req, $matched['opts'], 'error', $e->getMessage());
            return Response::json($e->body(), $e->status);
        } catch (PrismaError $e) {
            // A database rule the form could not know about is the user's to fix, not a server fault.
            [$status, $message] = match ($e->prismaCode) {
                'P2002' => [409, preg_match('/_([A-Za-z0-9]+)_key/', $e->getMessage(), $m) ? "A record with the same {$m[1]} already exists" : 'A record with the same unique value already exists'],
                'P2003' => [400, 'This record is linked to others and cannot be changed this way'],
                'P2025' => [404, 'Record not found'],
                default => [500, 'Internal server error'],
            };
            if ($matched !== null) $this->audit($req, $matched['opts'], 'error', $message);
            if ($status === 500) self::log($e);
            $error = [409 => 'Conflict', 400 => 'Bad Request', 404 => 'Not Found', 500 => 'Internal Server Error'][$status];
            return Response::json(['message' => $message, 'error' => $error, 'statusCode' => $status], $status);
        } catch (\Throwable $e) {
            if ($matched !== null) $this->audit($req, $matched['opts'], 'error', $e->getMessage());
            self::log($e);
            $body = ['statusCode' => 500, 'message' => 'Internal server error'];
            if (!Env::isProduction()) $body['debug'] = $e::class . ': ' . $e->getMessage() . ' @ ' . basename($e->getFile()) . ':' . $e->getLine();
            return Response::json($body, 500);
        }
    }

    private function rateLimit(Request $req, array $opts): void
    {
        $perRoute = $opts['rate'] ?? null;
        [$limit, $window] = $perRoute ?? [(int)Env::get('RATE_LIMIT_DEFAULT', '600'), 60];
        $key = $perRoute
            ? "ratelimit:{$req->method}:{$req->path}:{$req->ip}"
            : "ratelimit:global:{$req->ip}";
        $count = App::kv()->incr($key, $window);
        if ($count > $limit) throw HttpException::tooMany('Too many requests — try again later');
    }

    private function authenticate(Request $req, array $opts): void
    {
        $token = $req->bearer();
        $public = !empty($opts['public']);
        if ($public) {
            if ($token) $req->user = App::jwt()->verify($token);
            return;
        }
        if (!$token) throw HttpException::unauthorized('Missing access token');
        $payload = App::jwt()->verify($token);
        if (!$payload) throw HttpException::unauthorized('Invalid or expired access token');
        $req->user = $payload;
    }

    private function authorize(Request $req, array $opts): void
    {
        $required = $opts['perm'] ?? [];
        if (!$required) return;
        if (!$req->user) throw HttpException::forbidden('Missing permission');
        $granted = App::permissions()->forUser($req->user);
        $req->permissions = $granted;
        $missing = array_values(array_filter($required, fn ($k) => !isset($granted[$k])));
        if ($missing) {
            throw HttpException::forbidden(['statusCode' => 403, 'message' => 'Missing permission', 'required' => $missing]);
        }
    }

    private function toResponse(mixed $result, Request $req, array $opts): Response
    {
        if ($result instanceof Response) return $result;
        $status = $opts['status'] ?? ($req->method === 'POST' ? 201 : 200);
        if ($result === null) return Response::empty($status);
        return Response::json($result, $status);
    }

    private function audit(Request $req, array $opts, string $outcome, ?string $error): void
    {
        if (!in_array($req->method, self::MUTATING, true)) return;
        $segments = array_values(array_filter(explode('/', $req->path)));
        $entity = $segments[0] ?? null;
        if ($entity === 'notifications') return;
        $body = isset($opts['audit']) ? ($opts['audit'])($req->body) : self::redact($req->body);
        $meta = ['body' => $body, 'outcome' => $outcome] + ($error !== null ? ['error' => $error] : []);
        $user = $req->user['sub'] ?? null;
        $this->deferred[] = function () use ($req, $entity, $meta, $user) {
            App::orm()->auditLog->create(['data' => [
                'userId' => $user,
                'action' => $req->method . ' ' . $req->path,
                'entity' => $entity,
                'metadata' => $meta,
                'ip' => $req->ip !== '' ? substr($req->ip, 0, 191) : null,
                'userAgent' => $req->userAgent() !== null ? substr($req->userAgent(), 0, 191) : null,
            ]]);
        };
    }

    private static function redact(mixed $body): mixed
    {
        if (!is_array($body)) return $body;
        $out = [];
        foreach ($body as $k => $v) $out[$k] = in_array($k, self::REDACT, true) ? '[redacted]' : $v;
        return $out;
    }

    public static function log(\Throwable $e): void
    {
        $dir = dirname(__DIR__) . '/storage/logs';
        if (!is_dir($dir)) @mkdir($dir, 0775, true);
        $line = sprintf("[%s] %s: %s in %s:%d\n%s\n", gmdate('c'), $e::class, $e->getMessage(), $e->getFile(), $e->getLine(), $e->getTraceAsString());
        @file_put_contents($dir . '/app.log', $line, FILE_APPEND);
    }
}

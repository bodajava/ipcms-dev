<?php
declare(strict_types=1);

namespace Ipcms\Http;

/**
 * Routes in registration order, like Express: a static path registered before
 * a parameterised one wins, so declare `/quotes/stats` before `/quotes/:id`.
 *
 * Route options:
 *   public  bool     no sign-in required (a token, if sent, is still read)
 *   perm    string[] permission keys the caller must all hold
 *   rate    [limit, windowSeconds]  per-route ceiling instead of the global one
 *   status  int      success status (POST defaults to 201, like Nest)
 *   query   array    rules for the query string  (Validator syntax)
 *   body    array    rules for the JSON body     (Validator syntax)
 *   audit   callable summarises the body kept in the audit log
 *   multipart bool   body arrives as multipart/form-data
 */
final class Router
{
    /** @var list<array{method:string,regex:string,keys:list<string>,handler:callable,opts:array}> */
    private array $routes = [];

    public function add(string $method, string $path, callable $handler, array $opts = []): void
    {
        $keys = [];
        $regex = preg_replace_callback('#:([A-Za-z_][A-Za-z0-9_]*)#', function ($m) use (&$keys) {
            $keys[] = $m[1];
            return '([^/]+)';
        }, $path);
        $this->routes[] = [
            'method' => strtoupper($method),
            'regex' => '#^' . $regex . '/?$#',
            'keys' => $keys,
            'handler' => $handler,
            'opts' => $opts,
        ];
    }

    public function get(string $p, callable $h, array $o = []): void { $this->add('GET', $p, $h, $o); }
    public function post(string $p, callable $h, array $o = []): void { $this->add('POST', $p, $h, $o); }
    public function put(string $p, callable $h, array $o = []): void { $this->add('PUT', $p, $h, $o); }
    public function patch(string $p, callable $h, array $o = []): void { $this->add('PATCH', $p, $h, $o); }
    public function delete(string $p, callable $h, array $o = []): void { $this->add('DELETE', $p, $h, $o); }

    /** @return array{handler:callable,opts:array,params:array<string,string>}|null */
    public function match(string $method, string $path): ?array
    {
        foreach ($this->routes as $r) {
            if ($r['method'] !== $method) continue;
            if (!preg_match($r['regex'], $path, $m)) continue;
            $params = [];
            foreach ($r['keys'] as $i => $k) $params[$k] = rawurldecode($m[$i + 1]);
            return ['handler' => $r['handler'], 'opts' => $r['opts'], 'params' => $params];
        }
        return null;
    }

    /** @return list<array{0:string,1:string,2:array}> method, regex, opts — for coverage checks */
    public function describe(): array
    {
        return array_map(fn ($r) => [$r['method'], $r['regex'], $r['opts']], $this->routes);
    }
}

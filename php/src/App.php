<?php
declare(strict_types=1);

namespace Ipcms;

use Ipcms\Orm\Db;
use Ipcms\Orm\Orm;
use Ipcms\Services\Jwt;
use Ipcms\Services\Kv;
use Ipcms\Services\Mail;
use Ipcms\Services\Permissions;
use Ipcms\Services\Reference;
use Ipcms\Services\Signatures;
use Ipcms\Services\Storage;
use Ipcms\Support\Env;

/** The request-scoped service locator: one ORM, and the services built on it. */
final class App
{
    private static ?Orm $orm = null;
    /** @var array<string,object> */
    private static array $services = [];

    public static function boot(string $root): void
    {
        require_once $root . '/src/autoload.php';
        Env::load($root . '/.env');
        date_default_timezone_set('UTC');
    }

    public static function orm(): Orm
    {
        return self::$orm ??= new Orm(Db::fromEnv(), require __DIR__ . '/Generated/schema.php');
    }

    public static function kv(): Kv { return self::$services[Kv::class] ??= new Kv(self::orm()); }
    public static function jwt(): Jwt { return self::$services[Jwt::class] ??= new Jwt(); }
    public static function permissions(): Permissions { return self::$services[Permissions::class] ??= new Permissions(self::orm(), self::kv()); }
    public static function reference(): Reference { return self::$services[Reference::class] ??= new Reference(self::orm()); }
    public static function storage(): Storage { return self::$services[Storage::class] ??= new Storage(); }
    public static function mail(): Mail { return self::$services[Mail::class] ??= new Mail(); }
    public static function signatures(): Signatures { return self::$services[Signatures::class] ??= new Signatures(self::orm(), self::permissions(), self::storage()); }

    /** Lazily builds and caches any service class that takes the ORM. */
    public static function service(string $class): object
    {
        return self::$services[$class] ??= new $class(self::orm());
    }
}

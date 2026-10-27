<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Orm\Orm;

/** First-run wizard: company profile + the first administrator. */
final class SetupModule
{
    public static function isConfigured(): bool
    {
        return App::orm()->companySettings->findUnique(['where' => ['id' => 'singleton']]) !== null;
    }

    public static function register(Router $r): void
    {
        $r->get('/setup/status', fn () => ['configured' => self::isConfigured()], ['public' => true]);

        $r->post('/setup/complete', function (Request $req) {
            $dto = $req->body;
            $orm = App::orm();
            if (self::isConfigured()) {
                throw HttpException::conflict('Setup has already run. Use the settings screens to make changes.');
            }
            foreach (App::permissions()->roleNames() as $name) {
                $orm->role->upsert(['where' => ['name' => $name], 'update' => [], 'create' => ['name' => $name]]);
            }
            // Writes the catalogue and every role's default grants now, so the
            // first administrator's Roles & permissions screen is populated.
            App::permissions()->ensureSynced();

            $adminRole = $orm->role->findUnique(['where' => ['name' => 'SENIOR_MANAGEMENT']]);
            if (!$adminRole) throw new HttpException(500, 'Failed to provision roles');

            $hash = password_hash($dto['admin']['password'], PASSWORD_BCRYPT, ['cost' => 12]);
            $orm->transaction(function (Orm $tx) use ($dto, $adminRole, $hash) {
                $tx->companySettings->create(['data' => ['id' => 'singleton'] + $dto['company']]);
                $tx->user->create(['data' => [
                    'email' => $dto['admin']['email'],
                    'fullName' => $dto['admin']['fullName'],
                    'passwordHash' => $hash,
                    'roleId' => $adminRole['id'],
                ]]);
            });
            return ['success' => true];
        }, [
            'public' => true,
            'rate' => [5, 60],
            'body' => [
                'company' => ['req|obj', 'fields' => [
                    'nameAr' => 'req|string|min:1', 'nameEn' => 'req|string|min:1',
                    'taxNumber' => 'opt|string', 'phone' => 'opt|string', 'email' => 'opt|email',
                    'address' => 'opt|string', 'city' => 'opt|string', 'currency' => 'opt|string', 'timezone' => 'opt|string',
                ]],
                'admin' => ['req|obj', 'fields' => [
                    'fullName' => 'req|string|min:1', 'email' => 'req|email', 'password' => 'req|string|min:8',
                ]],
            ],
        ]);
    }
}

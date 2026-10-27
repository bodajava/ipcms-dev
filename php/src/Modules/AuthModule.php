<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Response;
use Ipcms\Http\Router;
use Ipcms\Orm\Orm;
use Ipcms\Services\Mail;
use Ipcms\Services\Otp;
use Ipcms\Support\Env;

/** Sign-in, session rotation, password reset and user administration. */
final class AuthModule
{
    private const COOKIE = 'refresh_token';
    private const REFRESH_TTL = 7 * 86400;
    private const ACCESS_TTL = 900;
    private const MIN_PASSWORD = 8;

    // --- session ----------------------------------------------------------

    /** @return list<string> */
    private static function permissionsFor(array $user): array
    {
        return array_keys(App::permissions()->forUser(['sub' => $user['id'], 'role' => $user['role']['name']]));
    }

    private static function hashToken(string $raw): string
    {
        return hash('sha256', $raw);
    }

    /** @return array{accessToken:string,refreshToken:string,refreshTokenId:string,user:array} */
    private static function issueSession(array $user): array
    {
        $access = App::jwt()->sign(['sub' => $user['id'], 'role' => $user['role']['name']], self::ACCESS_TTL);
        $raw = bin2hex(random_bytes(48));
        $created = App::orm()->refreshToken->create(['data' => [
            'userId' => $user['id'],
            'tokenHash' => self::hashToken($raw),
            'expiresAt' => new \DateTimeImmutable('+' . self::REFRESH_TTL . ' seconds', Orm::utc()),
        ]]);
        return [
            'accessToken' => $access,
            'refreshToken' => $raw,
            'refreshTokenId' => $created['id'],
            'user' => [
                'id' => $user['id'],
                'email' => $user['email'],
                'fullName' => $user['fullName'],
                'role' => $user['role']['name'],
                'branch' => $user['branch'] ?? null,
                'permissions' => self::permissionsFor($user),
            ],
        ];
    }

    private static function revokeAllForUser(string $userId): void
    {
        App::orm()->refreshToken->updateMany(['where' => ['userId' => $userId, 'revokedAt' => null], 'data' => ['revokedAt' => Orm::now()]]);
    }

    private static function crossSite(): bool
    {
        return Env::isProduction();
    }

    private static function cookieOptions(int $expires): array
    {
        return [
            'expires' => $expires,
            'path' => '/',
            'secure' => self::crossSite(),
            'httponly' => true,
            'samesite' => self::crossSite() ? 'None' : 'Lax',
        ];
    }

    private static function sessionResponse(array $session): Response
    {
        $res = Response::json(['accessToken' => $session['accessToken'], 'user' => $session['user']], 201);
        return $res->cookie(self::COOKIE, $session['refreshToken'], self::cookieOptions(time() + self::REFRESH_TTL));
    }

    private static function login(string $email, string $password): array
    {
        $user = App::orm()->user->findUnique(['where' => ['email' => $email], 'include' => ['role' => true, 'branch' => true]]);
        if (!$user || !$user['isActive']) throw HttpException::unauthorized('Invalid email or password');
        if (!password_verify($password, $user['passwordHash'])) throw HttpException::unauthorized('Invalid email or password');
        return self::issueSession($user);
    }

    private static function refresh(?string $raw): array
    {
        if (!$raw) throw HttpException::unauthorized('Missing refresh token');
        $record = App::orm()->refreshToken->findUnique([
            'where' => ['tokenHash' => self::hashToken($raw)],
            'include' => ['user' => ['include' => ['role' => true, 'branch' => true]]],
        ]);
        if (!$record) throw HttpException::unauthorized('Invalid refresh token');
        if ($record['revokedAt']) {
            // A revoked token presented again was stolen: end every session.
            self::revokeAllForUser($record['userId']);
            throw HttpException::unauthorized('Refresh token reuse detected — all sessions revoked');
        }
        if ($record['expiresAt'] < Orm::now()) throw HttpException::unauthorized('Refresh token expired');
        if (!$record['user']['isActive']) throw HttpException::unauthorized('Account is inactive');

        $session = self::issueSession($record['user']);
        App::orm()->refreshToken->update(['where' => ['id' => $record['id']], 'data' => ['revokedAt' => Orm::now(), 'replacedBy' => $session['refreshTokenId']]]);
        return $session;
    }

    private static function setPassword(string $userId, string $newPassword): void
    {
        App::orm()->user->update(['where' => ['id' => $userId], 'data' => ['passwordHash' => password_hash($newPassword, PASSWORD_BCRYPT, ['cost' => 12])]]);
        self::revokeAllForUser($userId);
    }

    private static function assertMayAssignRole(string $actorRole, string $role): void
    {
        if ($role === 'SENIOR_MANAGEMENT' && $actorRole !== 'SENIOR_MANAGEMENT') {
            throw HttpException::forbidden('Only senior management can grant the senior management role');
        }
    }

    private static function userView(array $u): array
    {
        return [
            'id' => $u['id'], 'email' => $u['email'], 'fullName' => $u['fullName'],
            'role' => $u['role']['name'], 'isActive' => $u['isActive'], 'branch' => $u['branch'],
        ];
    }

    // --- routes -----------------------------------------------------------

    public static function register(Router $r): void
    {
        $r->post('/auth/login', function (Request $req) {
            return self::sessionResponse(self::login($req->body['email'], $req->body['password']));
        }, ['public' => true, 'rate' => [10, 60], 'body' => ['email' => 'req|email', 'password' => 'req|string|min:8']]);

        $r->post('/auth/refresh', function (Request $req) {
            return self::sessionResponse(self::refresh($req->cookie(self::COOKIE)));
        }, ['public' => true]);

        $r->post('/auth/logout', function (Request $req) {
            $raw = $req->cookie(self::COOKIE);
            if ($raw) {
                App::orm()->refreshToken->updateMany(['where' => ['tokenHash' => self::hashToken($raw), 'revokedAt' => null], 'data' => ['revokedAt' => Orm::now()]]);
            }
            // The attributes must match the ones the cookie was set with, or the
            // browser treats it as a different cookie and keeps the original.
            return Response::json(['success' => true], 201)->cookie(self::COOKIE, '', self::cookieOptions(1));
        }, ['public' => true]);

        $r->post('/auth/password-reset/request', function (Request $req) {
            $user = App::orm()->user->findUnique(['where' => ['email' => $req->body['email']]]);
            if ($user && $user['isActive']) {
                $locale = str_starts_with($req->header('accept-language') ?? '', 'ar') ? 'ar' : 'en';
                (new Otp(App::kv(), new Mail()))->generate('password-reset', $req->body['email'], $locale);
            }
            return ['success' => true];
        }, ['public' => true, 'rate' => [3, 900], 'body' => ['email' => 'req|email']]);

        $r->post('/auth/password-reset/confirm', function (Request $req) {
            $b = $req->body;
            $user = App::orm()->user->findUnique(['where' => ['email' => $b['email']]]);
            if (!$user) throw HttpException::unauthorized('Invalid code');
            if (!(new Otp(App::kv(), new Mail()))->verify('password-reset', $b['email'], $b['code'])) {
                throw HttpException::unauthorized('Invalid or expired code');
            }
            self::setPassword($user['id'], $b['newPassword']);
            return ['success' => true];
        }, ['public' => true, 'rate' => [10, 900], 'body' => ['email' => 'req|email', 'code' => 'req|string|len:6,6', 'newPassword' => 'req|string|min:8']]);

        $r->get('/auth/me', function (Request $req) {
            $record = App::orm()->user->findUnique(['where' => ['id' => $req->user['sub']], 'include' => ['role' => true, 'branch' => true]]);
            if (!$record) return null;
            return [
                'id' => $record['id'], 'email' => $record['email'], 'fullName' => $record['fullName'],
                'role' => $record['role']['name'], 'branch' => $record['branch'], 'permissions' => self::permissionsFor($record),
            ];
        });

        $r->get('/auth/users', function () {
            $users = App::orm()->user->findMany(['include' => ['role' => true, 'branch' => true], 'orderBy' => ['createdAt' => 'asc']]);
            return array_map([self::class, 'userView'], $users);
        }, ['perm' => ['users.read']]);

        $r->post('/auth/users', function (Request $req) {
            $dto = $req->body;
            self::assertMayAssignRole($req->user['role'], $dto['role']);
            $orm = App::orm();
            if ($orm->user->findUnique(['where' => ['email' => $dto['email']]])) {
                throw HttpException::badRequest('An account with that email already exists');
            }
            $role = $orm->role->findUnique(['where' => ['name' => $dto['role']]]);
            if (!$role) throw HttpException::badRequest('No such role');
            $user = $orm->user->create([
                'data' => array_filter([
                    'email' => $dto['email'], 'fullName' => $dto['fullName'], 'roleId' => $role['id'],
                    'branchId' => $dto['branchId'] ?? null,
                    'passwordHash' => password_hash($dto['password'], PASSWORD_BCRYPT, ['cost' => 12]),
                ], fn ($v) => $v !== null),
                'include' => ['role' => true, 'branch' => true],
            ]);
            return self::userView($user);
        }, ['perm' => ['users.manage'], 'body' => [
            'email' => 'req|email', 'fullName' => 'req|string|min:2', 'role' => 'req|enum:RoleName',
            'password' => 'req|string|min:' . self::MIN_PASSWORD, 'branchId' => 'opt|uuid',
        ]]);

        $r->patch('/auth/users/:id', function (Request $req) {
            return self::updateUser($req->user['sub'], $req->param('id'), $req->body, $req->user['role']);
        }, ['perm' => ['users.manage'], 'body' => [
            'role' => 'opt|enum:RoleName', 'isActive' => 'opt|bool', 'fullName' => 'opt|string|min:2', 'branchId' => 'opt|uuid',
        ]]);

        $r->post('/auth/change-password', function (Request $req) {
            $b = $req->body;
            $user = App::orm()->user->findUnique(['where' => ['id' => $req->user['sub']]]);
            if (!$user) throw HttpException::unauthorized('Account not found');
            if (!password_verify($b['currentPassword'], $user['passwordHash'])) throw HttpException::unauthorized('Current password is wrong');
            if ($b['currentPassword'] === $b['newPassword']) throw HttpException::badRequest('The new password is the same as the current one');
            self::setPassword($user['id'], $b['newPassword']);
            return ['success' => true];
        }, ['body' => ['currentPassword' => 'req|string', 'newPassword' => 'req|string|min:' . self::MIN_PASSWORD]]);
    }

    /**
     * Two locks: nobody demotes or deactivates themselves, and the last active
     * senior manager cannot be removed either way; and only a senior manager may
     * touch a senior manager's account.
     */
    public static function updateUser(string $actorId, string $userId, array $dto, string $actorRole): array
    {
        $orm = App::orm();
        $user = $orm->user->findUnique(['where' => ['id' => $userId], 'include' => ['role' => true]]);
        if (!$user) throw HttpException::notFound('User not found');
        if (array_key_exists('role', $dto)) self::assertMayAssignRole($actorRole, $dto['role']);
        if ($user['role']['name'] === 'SENIOR_MANAGEMENT' && $actorRole !== 'SENIOR_MANAGEMENT') {
            throw HttpException::forbidden('Only senior management can change a senior manager account');
        }
        $losingAdmin = $user['role']['name'] === 'SENIOR_MANAGEMENT'
            && ((isset($dto['role']) && $dto['role'] !== 'SENIOR_MANAGEMENT') || (array_key_exists('isActive', $dto) && $dto['isActive'] === false));
        if ($losingAdmin) {
            if ($userId === $actorId) throw HttpException::badRequest('You cannot remove your own administrator access');
            $remaining = $orm->user->count(['where' => ['isActive' => true, 'role' => ['name' => 'SENIOR_MANAGEMENT'], 'id' => ['not' => $userId]]]);
            if ($remaining === 0) throw HttpException::badRequest('This is the last active senior manager — promote someone else first');
        }
        $role = isset($dto['role']) ? $orm->role->findUnique(['where' => ['name' => $dto['role']]]) : null;
        if (isset($dto['role']) && !$role) throw HttpException::badRequest('No such role');

        $data = [];
        if (!empty($dto['fullName'])) $data['fullName'] = $dto['fullName'];
        if ($role) $data['roleId'] = $role['id'];
        if (array_key_exists('isActive', $dto)) $data['isActive'] = $dto['isActive'];
        if (array_key_exists('branchId', $dto)) $data['branchId'] = $dto['branchId'] ?: null;
        $updated = $orm->user->update(['where' => ['id' => $userId], 'data' => $data, 'include' => ['role' => true, 'branch' => true]]);
        // A deactivated account keeps a live refresh token otherwise.
        if (array_key_exists('isActive', $dto) && $dto['isActive'] === false) self::revokeAllForUser($userId);
        return self::userView($updated);
    }
}

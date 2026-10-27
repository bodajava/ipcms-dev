<?php
declare(strict_types=1);

namespace Ipcms\Services;

use Ipcms\Http\HttpException;
use Ipcms\Orm\Orm;

/**
 * Who may do what: (role grants ∪ unexpired ALLOW exceptions) − unexpired DENY
 * exceptions, with senior management holding everything. The catalogue lives in
 * code (Generated/permissions.php) and is mirrored into the Permission table so
 * grants have foreign keys and upgrades can hand new keys to existing roles.
 */
final class Permissions
{
    /** @var list<array{key:string,module:string,action:string,adminOnly:bool,defaultRoles:list<string>}> */
    private array $catalogue;
    private string $superuser;
    /** @var array<string,true> */
    private array $known = [];
    /** @var array<string,true> */
    private array $adminOnly = [];
    /** @var array<string,array<string,true>> per-request cache by user id */
    private array $cache = [];
    private bool $synced = false;

    public function __construct(private readonly Orm $orm, private readonly Kv $kv)
    {
        $data = require dirname(__DIR__) . '/Generated/permissions.php';
        $this->catalogue = $data['catalogue'];
        $this->superuser = $data['superuser'];
        foreach ($this->catalogue as $e) $this->known[$e['key']] = true;
        foreach ($data['adminOnly'] as $k) $this->adminOnly[$k] = true;
    }

    /** @return list<string> */
    public function roleNames(): array
    {
        return (require dirname(__DIR__) . '/Generated/schema.php')['enums']['RoleName'];
    }

    public function isKey(string $key): bool
    {
        return isset($this->known[$key]);
    }

    /** @return list<string> */
    public function allKeys(): array
    {
        return array_column($this->catalogue, 'key');
    }

    /** @return list<string> */
    public function defaultsFor(string $role): array
    {
        if ($role === $this->superuser) return $this->allKeys();
        $out = [];
        foreach ($this->catalogue as $e) if (in_array($role, $e['defaultRoles'], true)) $out[] = $e['key'];
        return $out;
    }

    // --- evaluation -------------------------------------------------------

    /**
     * The caller's effective permission keys.
     *
     * @param array{sub:string,role:string} $user
     * @return array<string,true>
     */
    public function forUser(array $user): array
    {
        if ($user['role'] === $this->superuser) return $this->known;
        if (isset($this->cache[$user['sub']])) return $this->cache[$user['sub']];
        $this->ensureSynced();

        $grants = [];
        foreach ($this->orm->raw(
            'SELECT rp.permissionKey FROM RolePermission rp JOIN Role r ON r.id = rp.roleId WHERE r.name = ?',
            [$user['role']],
        ) as $row) {
            if (isset($this->known[$row['permissionKey']])) $grants[$row['permissionKey']] = true;
        }
        $overrides = [];
        foreach ($this->orm->raw(
            'SELECT permissionKey, effect, expiresAt FROM UserPermissionOverride WHERE userId = ? AND (expiresAt IS NULL OR expiresAt > NOW(3))',
            [$user['sub']],
        ) as $o) {
            if (isset($this->known[$o['permissionKey']])) $overrides[] = ['key' => $o['permissionKey'], 'effect' => $o['effect'], 'expiresAt' => null];
        }
        return $this->cache[$user['sub']] = self::compute($grants, $overrides, Orm::now());
    }

    public function has(array $user, string $key): bool
    {
        return isset($this->forUser($user)[$key]);
    }

    /**
     * @param array<string,true> $roleGrants
     * @param list<array{key:string,effect:string,expiresAt:?\DateTimeInterface}> $overrides
     * @return array<string,true>
     */
    public static function compute(array $roleGrants, array $overrides, \DateTimeInterface $now): array
    {
        $result = $roleGrants;
        $live = array_filter($overrides, fn ($o) => $o['expiresAt'] === null || $o['expiresAt'] > $now);
        foreach ($live as $o) if ($o['effect'] === 'ALLOW') $result[$o['key']] = true;
        foreach ($live as $o) if ($o['effect'] === 'DENY') unset($result[$o['key']]);
        return $result;
    }

    public function invalidate(): void
    {
        $this->cache = [];
    }

    // --- sync with the code catalogue ------------------------------------

    /** Once per catalogue version (remembered in KV), and once per request at most. */
    public function ensureSynced(): void
    {
        if ($this->synced) return;
        $this->synced = true;
        $signature = 'permissions:synced:' . md5(implode(',', $this->allKeys()) . '|' . implode(',', $this->roleNames()));
        try {
            if ($this->kv->get($signature) !== null) return;
        } catch (\Throwable) {
        }
        $this->sync();
        $this->kv->set($signature, '1', 30 * 86400);
    }

    private function sync(): void
    {
        foreach ($this->roleNames() as $name) {
            $this->orm->role->upsert(['where' => ['name' => $name], 'update' => [], 'create' => ['name' => $name]]);
        }
        $existing = $this->orm->permission->findMany(['select' => ['key' => true, 'deprecatedAt' => true]]);
        $existingKeys = array_column($existing, 'key');
        $added = array_values(array_filter($this->catalogue, fn ($e) => !in_array($e['key'], $existingKeys, true)));
        if ($added) {
            $this->orm->permission->createMany([
                'data' => array_map(fn ($e) => ['key' => $e['key'], 'module' => $e['module'], 'action' => $e['action']], $added),
                'skipDuplicates' => true,
            ]);
        }
        $gone = [];
        $revived = [];
        foreach ($existing as $p) {
            $isKey = isset($this->known[$p['key']]);
            if (!$isKey && !$p['deprecatedAt']) $gone[] = $p['key'];
            if ($isKey && $p['deprecatedAt']) $revived[] = $p['key'];
        }
        if ($gone) $this->orm->permission->updateMany(['where' => ['key' => ['in' => $gone]], 'data' => ['deprecatedAt' => Orm::now()]]);
        if ($revived) $this->orm->permission->updateMany(['where' => ['key' => ['in' => $revived]], 'data' => ['deprecatedAt' => null]]);

        $addedKeys = array_column($added, 'key');
        foreach ($this->orm->role->findMany(['select' => ['id' => true, 'name' => true, 'permissionsSeededAt' => true]]) as $role) {
            $keys = $role['name'] === $this->superuser
                ? []
                : array_values(array_filter($this->defaultsFor($role['name']), fn ($k) => !$role['permissionsSeededAt'] || in_array($k, $addedKeys, true)));
            if ($keys) {
                $this->orm->rolePermission->createMany([
                    'data' => array_map(fn ($k) => ['roleId' => $role['id'], 'permissionKey' => $k], $keys),
                    'skipDuplicates' => true,
                ]);
            }
            if (!$role['permissionsSeededAt']) {
                $this->orm->role->update(['where' => ['id' => $role['id']], 'data' => ['permissionsSeededAt' => Orm::now()]]);
            }
        }
    }

    // --- administration ---------------------------------------------------

    public function catalogue(): array
    {
        return array_map(fn ($e) => [
            'key' => $e['key'], 'module' => $e['module'], 'action' => $e['action'],
            'adminOnly' => $e['adminOnly'], 'defaultRoles' => $e['defaultRoles'],
        ], $this->catalogue);
    }

    public function listRoles(): array
    {
        $this->ensureSynced();
        $rows = $this->orm->role->findMany(['select' => ['name' => true, 'permissions' => ['select' => ['permissionKey' => true]]]]);
        $byName = [];
        foreach ($rows as $r) $byName[$r['name']] = $r;
        $out = [];
        foreach ($this->roleNames() as $role) {
            $locked = $role === $this->superuser;
            $perms = $locked
                ? $this->allKeys()
                : array_values(array_filter(array_map(fn ($p) => $p['permissionKey'], $byName[$role]['permissions'] ?? []), fn ($k) => isset($this->known[$k])));
            if (!$locked) sort($perms, SORT_STRING | SORT_FLAG_CASE); // the case-insensitive index order MySQL gave the Node API
            $out[] = ['role' => $role, 'locked' => $locked, 'permissions' => $perms, 'defaults' => $this->defaultsFor($role)];
        }
        return $out;
    }

    public function setRolePermissions(array $actor, string $role, array $keys): array
    {
        return $this->writeRole($actor, $role, $keys, 'PERMISSIONS_ROLE_UPDATED');
    }

    public function resetRole(array $actor, string $role): array
    {
        return $this->writeRole($actor, $role, $this->defaultsFor($role), 'PERMISSIONS_ROLE_RESET');
    }

    private function writeRole(array $actor, string $role, array $keys, string $action): array
    {
        if ($role === $this->superuser) {
            throw HttpException::badRequest('Senior management holds every permission and cannot be edited');
        }
        $wanted = $this->assertGrantable($keys);
        $this->ensureSynced();
        $roleRow = $this->orm->role->findUnique([
            'where' => ['name' => $role],
            'select' => ['id' => true, 'permissionsSeededAt' => true, 'permissions' => ['select' => ['permissionKey' => true]]],
        ]);
        if (!$roleRow) throw HttpException::notFound('Role not found');

        $current = [];
        foreach ($roleRow['permissions'] as $p) if (isset($this->known[$p['permissionKey']])) $current[$p['permissionKey']] = true;
        $added = array_values(array_filter(array_keys($wanted), fn ($k) => !isset($current[$k])));
        $removed = array_values(array_filter(array_keys($current), fn ($k) => !isset($wanted[$k])));

        if ($added || $removed) {
            $this->orm->transaction(function (Orm $tx) use ($roleRow, $added, $removed, $actor, $action, $role) {
                if ($removed) $tx->rolePermission->deleteMany(['where' => ['roleId' => $roleRow['id'], 'permissionKey' => ['in' => $removed]]]);
                if ($added) {
                    $tx->rolePermission->createMany([
                        'data' => array_map(fn ($k) => ['roleId' => $roleRow['id'], 'permissionKey' => $k, 'grantedById' => $actor['sub']], $added),
                        'skipDuplicates' => true,
                    ]);
                }
                if (!$roleRow['permissionsSeededAt']) $tx->role->update(['where' => ['id' => $roleRow['id']], 'data' => ['permissionsSeededAt' => Orm::now()]]);
                $tx->auditLog->create(['data' => [
                    'userId' => $actor['sub'], 'action' => $action, 'entity' => 'permissions', 'entityId' => $role,
                    'metadata' => ['added' => $added, 'removed' => $removed],
                ]]);
            });
            $this->invalidate();
        }
        return [
            'role' => $role, 'locked' => false,
            'permissions' => array_values(array_filter($this->allKeys(), fn ($k) => isset($wanted[$k]))),
            'defaults' => $this->defaultsFor($role),
        ];
    }

    public function getUserPermissions(string $userId): array
    {
        $user = $this->orm->user->findUnique([
            'where' => ['id' => $userId],
            'select' => [
                'id' => true, 'fullName' => true,
                'role' => ['select' => ['name' => true, 'permissions' => ['select' => ['permissionKey' => true]]]],
                'permissionOverrides' => [
                    'select' => [
                        'permissionKey' => true, 'effect' => true, 'reason' => true, 'expiresAt' => true,
                        'grantedBy' => ['select' => ['id' => true, 'fullName' => true]], 'updatedAt' => true,
                    ],
                    'orderBy' => ['permissionKey' => 'asc'],
                ],
            ],
        ]);
        if (!$user) throw HttpException::notFound('User not found');

        $locked = $user['role']['name'] === $this->superuser;
        $rolePermissions = $locked
            ? $this->allKeys()
            : array_values(array_filter(array_map(fn ($p) => $p['permissionKey'], $user['role']['permissions']), fn ($k) => isset($this->known[$k])));
        if (!$locked) sort($rolePermissions, SORT_STRING | SORT_FLAG_CASE);
        $overrides = array_values(array_filter($user['permissionOverrides'], fn ($o) => isset($this->known[$o['permissionKey']])));
        $now = Orm::now();
        $effective = $locked ? $this->known : self::compute(
            array_fill_keys($rolePermissions, true),
            array_map(fn ($o) => ['key' => $o['permissionKey'], 'effect' => $o['effect'], 'expiresAt' => $o['expiresAt']], $overrides),
            $now,
        );
        return [
            'userId' => $user['id'],
            'fullName' => $user['fullName'],
            'role' => $user['role']['name'],
            'locked' => $locked,
            'rolePermissions' => $rolePermissions,
            'overrides' => array_map(fn ($o) => [
                'permission' => $o['permissionKey'], 'effect' => $o['effect'], 'reason' => $o['reason'],
                'expiresAt' => $o['expiresAt'], 'expired' => $o['expiresAt'] !== null && $o['expiresAt'] <= $now,
                'grantedBy' => $o['grantedBy'], 'updatedAt' => $o['updatedAt'],
            ], $overrides),
            'effective' => array_values(array_filter($this->allKeys(), fn ($k) => isset($effective[$k]))),
        ];
    }

    /** Replaces a user's exceptions wholesale. @param list<array<string,mixed>> $overrides */
    public function setUserOverrides(array $actor, string $userId, array $overrides): array
    {
        if ($userId === $actor['sub']) throw HttpException::badRequest('You cannot change your own permissions');
        $user = $this->orm->user->findUnique([
            'where' => ['id' => $userId],
            'select' => ['id' => true, 'role' => ['select' => ['name' => true]], 'permissionOverrides' => ['select' => ['permissionKey' => true, 'effect' => true, 'expiresAt' => true]]],
        ]);
        if (!$user) throw HttpException::notFound('User not found');
        if ($user['role']['name'] === $this->superuser) {
            throw HttpException::badRequest('Senior management holds every permission; exceptions do not apply');
        }
        $keys = array_map(fn ($o) => $o['permission'], $overrides);
        if (count(array_unique($keys)) !== count($keys)) throw HttpException::badRequest('Each permission may appear only once');
        $this->assertGrantable($keys);
        $now = Orm::now();
        $rows = array_map(function ($o) use ($userId, $actor, $now) {
            $expiresAt = null;
            if (!empty($o['expiresAt'])) {
                try {
                    $expiresAt = new \DateTimeImmutable($o['expiresAt'], Orm::utc());
                } catch (\Throwable) {
                    $expiresAt = false;
                }
                if ($expiresAt === false || $expiresAt <= $now) {
                    throw HttpException::badRequest("The exception for {$o['permission']} must expire in the future");
                }
            }
            return [
                'userId' => $userId, 'permissionKey' => $o['permission'], 'effect' => $o['effect'],
                'reason' => isset($o['reason']) && trim((string)$o['reason']) !== '' ? trim((string)$o['reason']) : null,
                'expiresAt' => $expiresAt, 'grantedById' => $actor['sub'],
            ];
        }, $overrides);

        $this->ensureSynced();
        $this->orm->transaction(function (Orm $tx) use ($userId, $rows, $actor, $user) {
            $tx->userPermissionOverride->deleteMany(['where' => ['userId' => $userId]]);
            if ($rows) $tx->userPermissionOverride->createMany(['data' => $rows]);
            $tx->auditLog->create(['data' => [
                'userId' => $actor['sub'], 'action' => 'PERMISSIONS_USER_OVERRIDES_UPDATED', 'entity' => 'permissions', 'entityId' => $userId,
                'metadata' => [
                    'before' => array_map(fn ($o) => ['permission' => $o['permissionKey'], 'effect' => $o['effect'], 'expiresAt' => $o['expiresAt']], $user['permissionOverrides']),
                    'after' => array_map(fn ($r) => ['permission' => $r['permissionKey'], 'effect' => $r['effect'], 'expiresAt' => $r['expiresAt']], $rows),
                ],
            ]]);
        });
        $this->invalidate();
        return $this->getUserPermissions($userId);
    }

    /** @param list<string> $keys @return array<string,true> */
    private function assertGrantable(array $keys): array
    {
        $unknown = array_values(array_filter($keys, fn ($k) => !isset($this->known[$k])));
        if ($unknown) throw HttpException::badRequest('Unknown permissions: ' . implode(', ', $unknown));
        $pinned = array_values(array_filter($keys, fn ($k) => isset($this->adminOnly[$k])));
        if ($pinned) throw HttpException::badRequest('Reserved for senior management: ' . implode(', ', $pinned));
        return array_fill_keys($keys, true);
    }
}

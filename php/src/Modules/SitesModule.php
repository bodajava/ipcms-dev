<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Support\Page;

final class SitesModule
{
    private const SITE = [
        'customerId' => 'req|uuid', 'branchId' => 'opt|uuid', 'name' => 'req|string|min:2', 'address' => 'req|string', 'city' => 'req|string',
        'areaSqm' => 'opt|num', 'accessNotes' => 'opt|string', 'riskNotes' => 'opt|string', 'facilityType' => 'opt|enum:FacilityType',
        'activityNotes' => 'opt|string',
        // Map centre and navigation target (§12 device map), sent as a pair.
        'latitude' => 'opt|num|min:-90|max:90', 'longitude' => 'opt|num|min:-180|max:180',
    ];
    private const AREA = ['kind' => 'req|enum:SiteAreaKind', 'name' => 'req|string|min:1', 'parentId' => 'opt|uuid', 'areaSqm' => 'opt|num'];

    private static function optional(array $rules): array
    {
        return array_map(fn ($s) => is_array($s) ? $s : str_replace('req|', 'opt|', $s), $rules);
    }

    /** device-rules.coordinatePairProblem */
    public static function assertCoordinatePair(mixed $lat, mixed $lng): void
    {
        if (($lat !== null) !== ($lng !== null)) throw HttpException::badRequest('Latitude and longitude must be given together');
    }

    private static function findOne(string $id): array
    {
        $site = App::orm()->site->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'customer' => true, 'branch' => true,
                'areas' => ['orderBy' => ['name' => 'asc']],
                'contracts' => ['where' => ['status' => 'ACTIVE']],
                'visits' => ['orderBy' => ['scheduledAt' => 'desc'], 'take' => 10],
                'inspections' => ['orderBy' => ['scheduledAt' => 'desc'], 'take' => 10],
            ],
        ]);
        return $site ?? throw HttpException::notFound('Site not found');
    }

    private static function assertParentBelongsToSite(string $siteId, string $parentId): array
    {
        $parent = App::orm()->siteArea->findUnique(['where' => ['id' => $parentId]]);
        if (!$parent || $parent['siteId'] !== $siteId) throw HttpException::badRequest('The selected parent belongs to another site');
        return $parent;
    }

    /** @return array<string,true> */
    private static function descendantIds(string $rootId): array
    {
        $seen = [];
        $frontier = [$rootId];
        while ($frontier) {
            $children = App::orm()->siteArea->findMany(['where' => ['parentId' => ['in' => $frontier]], 'select' => ['id' => true]]);
            $frontier = array_values(array_filter(array_column($children, 'id'), fn ($id) => !isset($seen[$id])));
            foreach ($frontier as $id) $seen[$id] = true;
        }
        return $seen;
    }

    public static function register(Router $r): void
    {
        $r->get('/sites', function (Request $req) {
            $p = Page::from($req->query);
            $where = (!empty($req->query['customerId']) ? ['customerId' => $req->query['customerId']] : []) + ($p->q ? ['name' => ['contains' => $p->q]] : []);
            $orm = App::orm();
            $items = $orm->site->findMany([
                'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => ['createdAt' => 'desc'],
                'include' => [
                    'customer' => ['select' => ['id' => true, 'name' => true, 'code' => true]],
                    'branch' => ['select' => ['id' => true, 'code' => true, 'nameAr' => true, 'nameEn' => true]],
                    '_count' => ['select' => ['areas' => true, 'visits' => true, 'devices' => ['where' => ['isActive' => true]]]],
                ],
            ]);
            return $p->envelope($items, $orm->site->count(['where' => $where]));
        }, ['perm' => ['sites.read'], 'query' => Page::RULES + ['customerId' => 'opt|string']]);

        $r->get('/sites/:id', fn (Request $req) => self::findOne($req->param('id')), ['perm' => ['sites.read']]);

        $r->post('/sites', function (Request $req) {
            self::assertCoordinatePair($req->body['latitude'] ?? null, $req->body['longitude'] ?? null);
            return App::orm()->site->create(['data' => $req->body]);
        }, ['perm' => ['sites.write'], 'body' => self::SITE]);

        $r->patch('/sites/:id', function (Request $req) {
            $site = self::findOne($req->param('id'));
            $d = $req->body;
            self::assertCoordinatePair(array_key_exists('latitude', $d) ? $d['latitude'] : $site['latitude'], array_key_exists('longitude', $d) ? $d['longitude'] : $site['longitude']);
            return App::orm()->site->update(['where' => ['id' => $req->param('id')], 'data' => $d]);
        }, ['perm' => ['sites.write'], 'body' => self::optional(self::SITE)]);

        $r->post('/sites/:id/areas', function (Request $req) {
            $siteId = $req->param('id');
            self::findOne($siteId);
            if (!empty($req->body['parentId'])) self::assertParentBelongsToSite($siteId, $req->body['parentId']);
            return App::orm()->siteArea->create(['data' => $req->body + ['siteId' => $siteId]]);
        }, ['perm' => ['sites.write'], 'body' => self::AREA]);

        $r->patch('/sites/:siteId/areas/:areaId', function (Request $req) {
            $siteId = $req->param('siteId');
            $areaId = $req->param('areaId');
            $dto = $req->body;
            self::findOne($siteId);
            $area = App::orm()->siteArea->findUnique(['where' => ['id' => $areaId]]);
            if (!$area || $area['siteId'] !== $siteId) throw HttpException::notFound('Site area not found');
            if (($dto['parentId'] ?? null) === $areaId) throw HttpException::badRequest('An area cannot be its own parent');
            if (!empty($dto['parentId'])) {
                self::assertParentBelongsToSite($siteId, $dto['parentId']);
                if (isset(self::descendantIds($areaId)[$dto['parentId']])) throw HttpException::badRequest('An area cannot be moved below one of its children');
            }
            return App::orm()->siteArea->update(['where' => ['id' => $areaId], 'data' => $dto]);
        }, ['perm' => ['sites.write'], 'body' => self::optional(self::AREA)]);

        $r->delete('/sites/:siteId/areas/:areaId', function (Request $req) {
            $siteId = $req->param('siteId');
            $areaId = $req->param('areaId');
            self::findOne($siteId);
            $area = App::orm()->siteArea->findUnique(['where' => ['id' => $areaId], 'include' => ['_count' => ['select' => ['children' => true, 'findings' => true, 'devices' => true]]]]);
            if (!$area || $area['siteId'] !== $siteId) throw HttpException::notFound('Site area not found');
            if ($area['_count']['children'] || $area['_count']['findings'] || $area['_count']['devices']) {
                throw HttpException::badRequest('Move child areas, inspection findings and devices before deleting this area');
            }
            return App::orm()->siteArea->delete(['where' => ['id' => $areaId]]);
        }, ['perm' => ['sites.write']]);
    }
}

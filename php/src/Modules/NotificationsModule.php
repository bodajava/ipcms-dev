<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Orm\Orm;
use Ipcms\Support\Hooks;
use Ipcms\Services\WebPush;
use Ipcms\Support\Page;
use Ipcms\Support\PushText;

/** The in-app inbox behind the header bell. */
final class NotificationsModule
{
    private const READ_RETENTION_DAYS = 90;

    /**
     * Notifies a set of users; the text is rendered in the browser from the kind
     * and params. (The Node API also pushed a realtime hint; here the bell polls.)
     *
     * @param list<string> $userIds
     * @param array{kind:string,params?:mixed,href?:?string,stockAlertId?:?string} $input
     */
    public static function notify(array $userIds, array $input): int
    {
        $ids = array_values(array_unique($userIds));
        if (!$ids) return 0;
        $createdAt = Orm::now();
        App::orm()->notification->createMany(['data' => array_map(fn ($userId) => [
            'userId' => $userId,
            'kind' => $input['kind'],
            'params' => $input['params'] ?? null,
            'href' => $input['href'] ?? null,
            'stockAlertId' => $input['stockAlertId'] ?? null,
            'createdAt' => $createdAt,
        ], $ids)]);
        // Web Push to the users' devices once the response is out; a failure here never reaches the caller.
        Hooks::defer(fn () => WebPush::pushToUsers($ids, fn (string $locale) => PushText::payload($input, $locale)));
        return count($ids);
    }

    public static function purgeOld(?\DateTimeImmutable $now = null): int
    {
        $before = ($now ?? Orm::now())->modify('-' . self::READ_RETENTION_DAYS . ' days');
        return App::orm()->notification->deleteMany(['where' => ['readAt' => ['not' => null, 'lt' => $before]]])['count'];
    }

    public static function register(Router $r): void
    {
        $r->get('/notifications', function (Request $req) {
            $p = Page::from($req->query);
            $where = ['userId' => $req->user['sub']] + (!empty($req->query['unread']) ? ['readAt' => null] : []);
            $orm = App::orm();
            $items = $orm->notification->findMany(['where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => [['createdAt' => 'desc'], ['id' => 'asc']]]);
            return $p->envelope($items, $orm->notification->count(['where' => $where]));
        }, ['query' => Page::RULES + ['unread' => 'opt|bool']]);

        $r->get('/notifications/unread-count', function (Request $req) {
            Hooks::runPoll();
            return ['count' => App::orm()->notification->count(['where' => ['userId' => $req->user['sub'], 'readAt' => null]])];
        });

        $r->get('/notifications/push/key', fn () => ['publicKey' => WebPush::publicKey()]);

        $r->post('/notifications/push/subscribe', function (Request $req) {
            $b = $req->body;
            if (!WebPush::validEndpoint($b['endpoint'])) throw HttpException::badRequest(['endpoint must be an https push-service URL']);
            WebPush::add($req->user['sub'], $b['endpoint'], $b['keys']['p256dh'], $b['keys']['auth'], $b['locale'] ?? 'ar');
            return ['subscribed' => true];
        }, ['body' => [
            'endpoint' => 'req|string|max:1000',
            'keys' => ['req|obj', 'fields' => ['p256dh' => 'req|string|max:200', 'auth' => 'req|string|max:100']],
            'locale' => 'opt|in:ar,en',
        ]]);

        $r->post('/notifications/push/unsubscribe', function (Request $req) {
            WebPush::remove($req->user['sub'], $req->body['endpoint']);
            return ['subscribed' => false];
        }, ['body' => ['endpoint' => 'req|string|max:1000']]);

        $r->get('/notifications/preferences', function (Request $req) {
            $u = App::orm()->user->findUnique(['where' => ['id' => $req->user['sub']], 'select' => ['emailDigest' => true]]);
            return ['emailDigest' => $u['emailDigest'] ?? false];
        });

        $r->patch('/notifications/preferences', function (Request $req) {
            $data = array_key_exists('emailDigest', $req->body) ? ['emailDigest' => $req->body['emailDigest']] : [];
            $u = App::orm()->user->update(['where' => ['id' => $req->user['sub']], 'data' => $data, 'select' => ['emailDigest' => true]]);
            return ['emailDigest' => $u['emailDigest']];
        }, ['body' => ['emailDigest' => 'opt|bool']]);

        // Declared before :id/read so "read-all" is not taken for an id.
        $r->patch('/notifications/read-all', function (Request $req) {
            $res = App::orm()->notification->updateMany(['where' => ['userId' => $req->user['sub'], 'readAt' => null], 'data' => ['readAt' => Orm::now()]]);
            return ['updated' => $res['count']];
        });

        $r->patch('/notifications/:id/read', function (Request $req) {
            $res = App::orm()->notification->updateMany(['where' => ['id' => $req->param('id'), 'userId' => $req->user['sub'], 'readAt' => null], 'data' => ['readAt' => Orm::now()]]);
            return ['updated' => $res['count']];
        });
    }
}

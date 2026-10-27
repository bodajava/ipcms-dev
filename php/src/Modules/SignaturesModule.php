<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Services\Signatures;

final class SignaturesModule
{
    public static function register(Router $r): void
    {
        // Access depends on the document signed, so the service checks it per request.
        $r->post('/signatures', function (Request $req) {
            $dto = $req->body;
            if (($dto['consent'] ?? null) !== true) throw HttpException::badRequest(['consent must be equal to true']);
            if (!preg_match('#^data:image/png;base64,[A-Za-z0-9+/=]+$#', $dto['imageDataUrl'])) throw HttpException::badRequest(['imageDataUrl must match /^data:image\\/png;base64,[A-Za-z0-9+/=]+$/ regular expression']);
            return App::signatures()->create($dto, $req->user, ['ip' => $req->ip, 'userAgent' => $req->userAgent()]);
        }, ['rate' => [30, 60], 'body' => [
            'subject' => 'req|enum:SignatureSubject', 'subjectId' => 'req|uuid', 'party' => 'req|enum:SignatureParty',
            'imageDataUrl' => 'req|string|max:' . Signatures::MAX_DATA_URL, 'signerName' => 'opt|string|len:2,120', 'signerTitle' => 'opt|string|max:120',
            'method' => 'opt|enum:SignatureMethod', 'consent' => 'req|bool',
        ]]);

        $r->get('/signatures', fn (Request $req) => App::signatures()->list($req->query, $req->user), [
            'query' => ['subject' => 'req|enum:SignatureSubject', 'subjectId' => 'req|uuid', 'includeVoided' => 'opt|bool'],
        ]);

        $r->post('/signatures/:id/void', fn (Request $req) => App::signatures()->void($req->param('id'), $req->body['reason'], $req->user), [
            'body' => ['reason' => 'req|string|len:3,180'],
        ]);
    }
}

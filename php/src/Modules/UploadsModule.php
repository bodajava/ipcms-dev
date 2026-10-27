<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Services\Storage;

/** Photo uploads: one multipart `file` field, answered with its key and URL. */
final class UploadsModule
{
    private static function upload(Request $req, string $prefix): array
    {
        $file = $req->files['file'] ?? null;
        if (!$file || ($file['error'] ?? UPLOAD_ERR_NO_FILE) === UPLOAD_ERR_NO_FILE) throw HttpException::badRequest('File is required');
        if (in_array($file['error'], [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)) {
            throw HttpException::badRequest('File is larger than ' . round(Storage::maxUploadBytes() / 1048576) . 'MB');
        }
        if ($file['error'] !== UPLOAD_ERR_OK) throw HttpException::badRequest('The upload failed');
        return App::storage()->save($file, $prefix);
    }

    public static function register(Router $r): void
    {
        $r->post('/uploads/work-order-photo', fn (Request $req) => self::upload($req, 'work-orders'), ['perm' => ['uploads.photos']]);
        $r->post('/uploads/inspection-photo', fn (Request $req) => self::upload($req, 'inspections'), ['perm' => ['uploads.photos']]);
        // A photo of the till receipt behind an expense claim.
        $r->post('/uploads/expense-receipt', fn (Request $req) => self::upload($req, 'expenses'), ['perm' => ['expenses.submit']]);
        // Audit photos and CAPA evidence: taken by whoever did the work.
        $r->post('/uploads/quality-evidence', fn (Request $req) => self::upload($req, 'quality'), ['perm' => ['quality.ownActions']]);
        // A scan or photo of a supplier's paper invoice.
        $r->post('/uploads/supplier-bill', fn (Request $req) => self::upload($req, 'bills'), ['perm' => ['finance.manageBills']]);
    }
}

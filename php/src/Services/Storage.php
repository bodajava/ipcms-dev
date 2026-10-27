<?php
declare(strict_types=1);

namespace Ipcms\Services;

use Ipcms\Http\HttpException;
use Ipcms\Kernel;
use Ipcms\Support\Env;
use Ipcms\Support\Uuid;

/**
 * File storage behind one interface. The local driver writes under
 * STORAGE_LOCAL_DIR (default public/uploads, which the web server serves at
 * /uploads); signature images are never served as files, only inline after a
 * permission check. The S3 driver of the Node API is not implemented here.
 */
final class Storage
{
    private const PNG_MAGIC = "\x89PNG\r\n\x1a\n";
    private const ALLOWED_MIME = [
        'image/jpeg' => '.jpg', 'image/png' => '.png', 'image/webp' => '.webp', 'image/heic' => '.heic',
    ];

    private string $localDir;

    public function __construct()
    {
        if (Env::get('STORAGE_DRIVER') === 's3') {
            throw new \RuntimeException('STORAGE_DRIVER=s3 is not supported by the PHP API; use the local driver.');
        }
        $this->localDir = rtrim(Env::get('STORAGE_LOCAL_DIR', dirname(__DIR__, 2) . '/public/uploads'), '/\\');
    }

    public static function maxUploadBytes(): int
    {
        return (int)Env::get('MAX_UPLOAD_MB', '10') * 1024 * 1024;
    }

    /** @return array{width:int,height:int}|null from the IHDR chunk, null when not a PNG */
    public static function pngDimensions(string $bytes): ?array
    {
        if (strlen($bytes) < 24 || substr($bytes, 0, 8) !== self::PNG_MAGIC || substr($bytes, 12, 4) !== 'IHDR') return null;
        $dims = unpack('Nw/Nh', substr($bytes, 16, 8));
        return ['width' => $dims['w'], 'height' => $dims['h']];
    }

    /** @param array{tmp_name:string,type:string,size:int,name:string,error?:int} $file */
    public function save(array $file, string $prefix = 'work-orders'): array
    {
        $mime = $file['type'] ?? '';
        if (!isset(self::ALLOWED_MIME[$mime])) {
            throw HttpException::badRequest("Unsupported file type $mime. Allowed: " . implode(', ', array_keys(self::ALLOWED_MIME)));
        }
        if (($file['size'] ?? 0) > self::maxUploadBytes()) {
            throw HttpException::badRequest('File is larger than ' . round(self::maxUploadBytes() / 1048576) . 'MB');
        }
        // The stored name never derives from the client's file name.
        $key = $this->newKey($prefix, self::ALLOWED_MIME[$mime]);
        $bytes = file_get_contents($file['tmp_name']);
        if ($bytes === false) throw new \RuntimeException('Could not read the uploaded file');
        $this->put($key, $bytes);
        return ['key' => $key, 'url' => $this->resolveUrl($key)];
    }

    /**
     * Stores a drawn PNG sent as a data URL. The bytes must be a real PNG within
     * the size and dimension bounds.
     *
     * @param array{maxBytes:int,minSize?:array{0:int,1:int},maxSize?:array{0:int,1:int}} $opts
     * @return array{key:string,sha256:string,bytes:int,width:int,height:int}
     */
    public function saveDataUrl(string $dataUrl, string $prefix, array $opts): array
    {
        if (!preg_match('#^data:image/png;base64,([A-Za-z0-9+/=]+)$#', $dataUrl, $m)) throw HttpException::badRequest('Image must be a PNG data URL');
        $bytes = base64_decode($m[1], true);
        if ($bytes === false) throw HttpException::badRequest('Image must be a PNG data URL');
        if (strlen($bytes) > $opts['maxBytes']) throw HttpException::badRequest('Image is too large');
        $dims = self::pngDimensions($bytes);
        if (!$dims) throw HttpException::badRequest('Image is not a valid PNG');
        [$minW, $minH] = $opts['minSize'] ?? [1, 1];
        [$maxW, $maxH] = $opts['maxSize'] ?? [4000, 4000];
        if ($dims['width'] < $minW || $dims['height'] < $minH || $dims['width'] > $maxW || $dims['height'] > $maxH) {
            throw HttpException::badRequest('Image dimensions are out of range');
        }
        $key = $this->newKey($prefix, '.png');
        $this->put($key, $bytes);
        return ['key' => $key, 'sha256' => hash('sha256', $bytes), 'bytes' => strlen($bytes)] + $dims;
    }

    public function read(string $key): string
    {
        $bytes = @file_get_contents($this->localPath($key));
        if ($bytes === false) throw new \RuntimeException("Missing object $key");
        return $bytes;
    }

    private function newKey(string $prefix, string $ext): string
    {
        return $prefix . '/' . date('Y') . '/' . Uuid::v4() . $ext;
    }

    /** A path under the storage directory; a key that would escape it is refused. */
    private function localPath(string $key): string
    {
        if (str_contains($key, '..') || str_starts_with($key, '/') || str_contains($key, '\\')) throw HttpException::badRequest('Invalid storage key');
        return $this->localDir . '/' . $key;
    }

    private function put(string $key, string $bytes): void
    {
        $target = $this->localPath($key);
        $dir = dirname($target);
        if (!is_dir($dir) && !@mkdir($dir, 0775, true) && !is_dir($dir)) throw new \RuntimeException("Cannot create $dir");
        if (file_put_contents($target, $bytes) === false) throw new \RuntimeException("Cannot write $target");
    }

    /**
     * A key becomes a URL for an <img>. Rows written before the switch hold a
     * full URL rather than a key; those pass through untouched.
     */
    public function resolveUrl(string $keyOrUrl): string
    {
        if (preg_match('#^https?://#i', $keyOrUrl)) return $keyOrUrl;
        return rtrim((string)Env::get('STORAGE_PUBLIC_URL', ''), '/') . '/uploads/' . $keyOrUrl;
    }

    /** @param list<string> $keys @return list<string> */
    public function resolveUrls(array $keys): array
    {
        return array_map([$this, 'resolveUrl'], $keys);
    }

    public function remove(string $key): void
    {
        try {
            $path = $this->localPath($key);
            if (is_file($path)) @unlink($path);
        } catch (\Throwable $e) {
            Kernel::log($e);
        }
    }
}

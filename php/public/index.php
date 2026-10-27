<?php
declare(strict_types=1);

/**
 * Front controller for the API: every /api/backend/* request lands here (see
 * .htaccess), and the static frontend files are served by the web server itself.
 */

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Response;
use Ipcms\Http\Router;
use Ipcms\Kernel;

$root = dirname(__DIR__);
require $root . '/src/autoload.php';
App::boot($root);

try {
    $router = new Router();
    (require $root . '/src/routes.php')($router);
    (new Kernel($router))->run(Request::capture());
} catch (HttpException $e) {
    // A malformed request body, before the kernel could take over.
    Response::json($e->body(), $e->status)->send();
} catch (Throwable $e) {
    Kernel::log($e);
    Response::json(['statusCode' => 500, 'message' => 'Internal server error'], 500)->send();
}

<?php
require_once __DIR__ . '/lib/bootstrap.php';
require_once __DIR__ . '/src/Http/Controller.php';

use App\Http\Controller;

$c = new Controller();
$c->store();
helper_log('done');

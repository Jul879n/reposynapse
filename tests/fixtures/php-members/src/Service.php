<?php
namespace App\Svc;

use App\Data\Repo;
use App\Other\Repo as OtherRepo;

class Base {}

class Service extends Base {
    public function run(Repo $r, OtherRepo $o) {
        $r->find(1);
        $o->find(2);
        Repo::make();
        return helper();
    }
}

function helper() { return 1; }

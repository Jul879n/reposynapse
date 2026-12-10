<?php
namespace App\Svc;

use App\Data\Repo;
use Vendor\Lib\Missing;

class Ext extends Missing implements \Countable {
    public function count(): int { return Repo::make() ? 1 : 0; }
}

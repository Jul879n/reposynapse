<?php
namespace App\Data;

class Repo {
    public function find($id) { return $id; }
    public static function make() { return new Repo(); }
}

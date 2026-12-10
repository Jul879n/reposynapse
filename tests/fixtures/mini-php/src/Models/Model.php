<?php
namespace App\Models;

abstract class Model
{
    protected $attrs = [];

    public function fill(array $a)
    {
        $this->attrs = $a;
        return $this;
    }

    abstract public function table();
}

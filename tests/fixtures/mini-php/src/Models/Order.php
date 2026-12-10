<?php
namespace App\Models;

class Order extends Model implements Auditable
{
    public function table()
    {
        return 'orders';
    }

    public function audit()
    {
        return $this->table() . ':' . count($this->attrs);
    }
}

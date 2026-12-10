<?php
namespace App\Models;

class Customer extends Model
{
    public function table()
    {
        return 'customers';
    }

    public function name()
    {
        return $this->attrs['name'] ?? '';
    }
}

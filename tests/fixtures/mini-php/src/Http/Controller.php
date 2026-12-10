<?php
namespace App\Http;

use App\Services\OrderService;
use App\Models\Customer;

class Controller
{
    public function store()
    {
        $svc = new OrderService();
        return $svc->place((new Customer())->fill(['name' => 'a']), []);
    }
}

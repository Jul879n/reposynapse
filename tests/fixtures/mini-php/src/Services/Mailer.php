<?php
namespace App\Services;

use App\Models\Customer;

class Mailer
{
    public function send(Customer $c, $body)
    {
        return mail($c->name(), 'Hi', $body);
    }
}

<?php
namespace App\Services;

use App\Models\Order;
use App\Models\Customer;
use App\Services\Mailer;

class OrderService
{
    private $mailer;

    public function __construct()
    {
        $this->mailer = new Mailer();
    }

    public function place(Customer $c, array $data)
    {
        $o = (new Order())->fill($data);
        $this->notify($c);
        return $o;
    }

    private function notify(Customer $c)
    {
        $this->mailer->send($c, 'placed');
    }
}

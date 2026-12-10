<?php
namespace App\Services;

use App\Models\Order;

class ReportService extends OrderService
{
    public function summary(Order $o)
    {
        return helper_fmt($o->audit());
    }
}

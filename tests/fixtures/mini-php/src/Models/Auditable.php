<?php
namespace App\Models;

interface Auditable
{
    public function audit();
}

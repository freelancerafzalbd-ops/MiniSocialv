<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Wallet extends Model
{
    protected $primaryKey = 'user_id';
    public $incrementing = false;
    protected $fillable = ['user_id', 'available_balance', 'pending_balance', 'total_earned', 'total_deposited', 'total_withdrawn'];
}

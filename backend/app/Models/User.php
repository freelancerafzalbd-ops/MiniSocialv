<?php

namespace App\Models;

use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Laravel\Sanctum\HasApiTokens;

class User extends Authenticatable
{
    use HasApiTokens, Notifiable;

    protected $fillable = [
        'name', 'username', 'email', 'password', 'role_id', 'level', 'status',
        'referral_code', 'referred_by', 'email_verified_at', 'verification_token',
        'reset_token', 'reset_token_expires_at', 'last_login_at', 'last_ip',
    ];

    protected $hidden = [
        'password', 'verification_token', 'reset_token',
    ];

    protected $casts = [
        'email_verified_at' => 'datetime',
        'reset_token_expires_at' => 'datetime',
        'last_login_at' => 'datetime',
    ];

    public function role()
    {
        return $this->belongsTo(Role::class);
    }

    public function profile()
    {
        return $this->hasOne(UserProfile::class);
    }

    public function wallet()
    {
        return $this->hasOne(Wallet::class);
    }

    public function posts()
    {
        return $this->hasMany(Post::class);
    }

    public function isAdmin(): bool
    {
        return in_array($this->role?->slug, ['super_admin', 'admin', 'moderator'], true);
    }

    public function isSuperAdmin(): bool
    {
        return in_array($this->role?->slug, ['super_admin', 'admin'], true);
    }
}

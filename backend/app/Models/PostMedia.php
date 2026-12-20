<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class PostMedia extends Model
{
    public $timestamps = false;
    protected $fillable = ['post_id', 'media_type', 'url', 'mime_type', 'size_bytes', 'sort_order'];
}

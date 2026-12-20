<?php

use Illuminate\Support\Facades\Route;
use Illuminate\Support\Facades\File;

Route::get('/{any}', function () {
    $spaIndex = public_path('app/index.html');
    if (File::exists($spaIndex)) {
        return response()->file($spaIndex);
    }
    return response()->json([
        'service' => 'MiniSocial API',
        'status' => 'ok',
        'installer' => url('/install'),
    ]);
})->where('any', '^(?!api|storage|up).*$');

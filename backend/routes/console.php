<?php

use Illuminate\Support\Facades\Schedule;

// Shared-hosting compatible scheduler fallback:
// Add cron: * * * * * cd /path/to/backend && php artisan schedule:run >> /dev/null 2>&1
Schedule::command('queue:work --stop-when-empty --max-time=50')->everyMinute()->withoutOverlapping();

<?php

use App\Http\Controllers\Admin\AdminController;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\EarnController;
use App\Http\Controllers\Api\InstallController;
use App\Http\Controllers\Api\SocialController;
use App\Http\Controllers\Api\WalletController;
use Illuminate\Support\Facades\Route;

// Public health & settings
Route::get('/health', fn () => response()->json(['success' => true, 'service' => 'MiniSocial', 'timestamp' => now()->toIso8601String()]));
Route::get('/public/settings', [WalletController::class, 'publicSettings']);

// One-time browser installer
Route::get('/install/status', [InstallController::class, 'status']);
Route::post('/install/run', [InstallController::class, 'run'])->middleware('throttle:10,15');

// Authentication
Route::prefix('auth')->group(function () {
    Route::post('/register', [AuthController::class, 'register'])->middleware('throttle:20,10');
    Route::post('/login', [AuthController::class, 'login'])->middleware('throttle:25,10');
    Route::post('/google', [AuthController::class, 'google'])->middleware('throttle:20,10');
    Route::post('/forgot-password', [AuthController::class, 'forgotPassword'])->middleware('throttle:10,15');
    Route::post('/reset-password', [AuthController::class, 'resetPassword'])->middleware('throttle:10,15');
    Route::post('/verify-email', [AuthController::class, 'verifyEmail']);
});

// Publicly browsable read routes
Route::get('/earn/channels', [EarnController::class, 'channels']);
Route::get('/social/stories', [SocialController::class, 'stories']);
Route::get('/social/posts', [SocialController::class, 'posts']);
Route::get('/social/posts/{id}/comments', [SocialController::class, 'comments']);
Route::get('/social/reward-rules', [SocialController::class, 'rewardRules']);
Route::get('/social/members', [SocialController::class, 'members']);
Route::get('/social/members/{username}', [SocialController::class, 'profile']);

// Authenticated member routes (Sanctum)
Route::middleware('auth:sanctum')->group(function () {
    // Auth & Profile
    Route::get('/auth/me', [AuthController::class, 'me']);
    Route::post('/auth/logout', [AuthController::class, 'logout']);
    Route::put('/auth/profile', [AuthController::class, 'updateProfile']);
    Route::post('/profile/avatar', [SocialController::class, 'uploadAvatar']);

    // Dashboard & Wallet
    Route::get('/dashboard', [WalletController::class, 'dashboard']);
    Route::get('/wallet', [WalletController::class, 'wallet']);
    Route::post('/wallet/deposits', [WalletController::class, 'createDeposit'])->middleware('throttle:15,10');
    Route::post('/wallet/withdrawals', [WalletController::class, 'createWithdrawal'])->middleware('throttle:10,10');
    Route::get('/referrals', [WalletController::class, 'referrals']);
    Route::get('/notifications', [WalletController::class, 'notifications']);
    Route::post('/notifications/read-all', [WalletController::class, 'markNotificationsRead']);
    Route::get('/support/tickets', [WalletController::class, 'tickets']);
    Route::post('/support/tickets', [WalletController::class, 'createTicket']);

    // Social Feed & Media
    Route::post('/social/stories', [SocialController::class, 'storeStory'])->middleware('throttle:15,10');
    Route::post('/social/stories/{id}/view', [SocialController::class, 'viewStory']);
    Route::post('/social/posts', [SocialController::class, 'storePost'])->middleware('throttle:20,10');
    Route::delete('/social/posts/{id}', [SocialController::class, 'deletePost']);
    Route::post('/social/posts/{id}/like', [SocialController::class, 'toggleLike'])->middleware('throttle:40,1');
    Route::post('/social/posts/{id}/share', [SocialController::class, 'sharePost'])->middleware('throttle:20,1');
    Route::post('/social/posts/{id}/comments', [SocialController::class, 'storeComment'])->middleware('throttle:25,1');
    Route::delete('/social/comments/{id}', [SocialController::class, 'deleteComment']);
    Route::post('/social/comments/{id}/like', [SocialController::class, 'toggleCommentLike']);
    Route::post('/social/members/{id}/follow', [SocialController::class, 'toggleFollow']);
    Route::get('/social/friend-requests', [SocialController::class, 'friendRequests']);
    Route::post('/social/friend-requests', [SocialController::class, 'sendFriendRequest']);
    Route::post('/social/friend-requests/{id}/respond', [SocialController::class, 'respondFriendRequest']);

    // Earning System
    Route::get('/earn/history', [EarnController::class, 'history']);
    Route::get('/earn/daily-checkin', [EarnController::class, 'dailyCheckin']);
    Route::post('/earn/daily-checkin/claim', [EarnController::class, 'claimDailyCheckin']);
    Route::get('/earn/jobs', [EarnController::class, 'jobs']);
    Route::post('/earn/jobs/{id}/submit', [EarnController::class, 'submitJob']);
    Route::get('/earn/ptc', [EarnController::class, 'ptc']);
    Route::post('/earn/ptc/{id}/start', [EarnController::class, 'startPtc']);
    Route::post('/earn/ptc/{id}/complete', [EarnController::class, 'completePtc']);
    Route::post('/earn/ptc/campaigns', [EarnController::class, 'createPtcCampaign']);
    Route::get('/earn/short-links', [EarnController::class, 'shortLinks']);
    Route::post('/earn/short-links/{id}/start', [EarnController::class, 'startShortLink']);
    Route::post('/earn/short-links/{id}/verify', [EarnController::class, 'verifyShortLink']);
    Route::get('/earn/surveys', [EarnController::class, 'surveys']);
    Route::post('/earn/surveys/{id}/submit', [EarnController::class, 'submitSurvey']);
    Route::get('/earn/social-tasks', [EarnController::class, 'socialTasks']);
    Route::post('/earn/social-tasks/{id}/submit', [EarnController::class, 'submitSocialTask']);

    // Protected Super Admin Panel
    Route::prefix('admin')->middleware('admin.role')->group(function () {
        Route::get('/overview', [AdminController::class, 'overview']);
        Route::get('/users', [AdminController::class, 'users']);
        Route::put('/users/{id}', [AdminController::class, 'updateUser']);
        Route::get('/roles', [AdminController::class, 'roles']);
        Route::get('/channels', [AdminController::class, 'channels']);
        Route::put('/channels/{id}', [AdminController::class, 'updateChannel']);
        Route::get('/daily-checkin-config', [AdminController::class, 'dailyCheckinConfig']);
        Route::put('/daily-checkin-config', [AdminController::class, 'updateDailyCheckinConfig']);
        Route::get('/micro-jobs', [AdminController::class, 'microJobs']);
        Route::post('/micro-jobs', [AdminController::class, 'createMicroJob']);
        Route::put('/micro-jobs/{id}', [AdminController::class, 'updateMicroJob']);
        Route::post('/micro-jobs/submissions/{id}/review', [AdminController::class, 'reviewJobSubmission']);
        Route::get('/ptc-ads', [AdminController::class, 'ptcAds']);
        Route::post('/ptc-ads', [AdminController::class, 'createPtcAd']);
        Route::put('/ptc-ads/{id}', [AdminController::class, 'updatePtcAd']);
        Route::get('/short-links', [AdminController::class, 'shortLinks']);
        Route::post('/short-links', [AdminController::class, 'createShortLink']);
        Route::put('/short-links/{id}', [AdminController::class, 'updateShortLink']);
        Route::get('/surveys', [AdminController::class, 'surveys']);
        Route::post('/surveys/submissions/{id}/review', [AdminController::class, 'reviewSurveySubmission']);
        Route::get('/social-tasks', [AdminController::class, 'socialTasks']);
        Route::post('/social-tasks', [AdminController::class, 'createSocialTask']);
        Route::post('/social-tasks/submissions/{id}/review', [AdminController::class, 'reviewSocialTaskSubmission']);
        Route::get('/social-rewards', [AdminController::class, 'socialRewards']);
        Route::put('/social-rewards/{actionType}', [AdminController::class, 'updateSocialReward']);
        Route::get('/moderation', [AdminController::class, 'moderation']);
        Route::put('/moderation/{type}/{id}', [AdminController::class, 'moderateContent']);
        Route::post('/wallets/{userId}/adjust', [AdminController::class, 'adjustWallet']);
        Route::get('/finance', [AdminController::class, 'finance']);
        Route::post('/deposits/{id}/review', [AdminController::class, 'reviewDeposit']);
        Route::post('/withdrawals/{id}/review', [AdminController::class, 'reviewWithdrawal']);
        Route::put('/payment-methods/{id}', [AdminController::class, 'updatePaymentMethod']);
        Route::get('/settings', [AdminController::class, 'settings']);
        Route::put('/settings', [AdminController::class, 'updateSettings']);
        Route::post('/announcements', [AdminController::class, 'createAnnouncement']);
        Route::get('/tickets', [AdminController::class, 'tickets']);
        Route::put('/tickets/{id}', [AdminController::class, 'updateTicket']);
        Route::get('/reports/csv/{type}', [AdminController::class, 'exportCsv']);
        Route::get('/audit-logs', [AdminController::class, 'auditLogs']);
    });
});

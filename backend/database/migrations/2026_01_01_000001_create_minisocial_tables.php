<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('install_state')) {
            Schema::create('install_state', function (Blueprint $table) {
                $table->unsignedTinyInteger('id')->primary();
                $table->boolean('installed')->default(false);
                $table->timestamp('installed_at')->nullable();
                $table->string('app_version', 20)->default('1.0.0');
                $table->unsignedBigInteger('admin_user_id')->nullable();
            });
        }

        if (! Schema::hasTable('roles')) {
            Schema::create('roles', function (Blueprint $table) {
                $table->id();
                $table->string('slug', 32)->unique();
                $table->string('name', 64);
                $table->string('description', 255)->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('permissions')) {
            Schema::create('permissions', function (Blueprint $table) {
                $table->id();
                $table->string('slug', 64)->unique();
                $table->string('name', 120);
                $table->string('module', 40);
            });
        }

        if (! Schema::hasTable('role_permissions')) {
            Schema::create('role_permissions', function (Blueprint $table) {
                $table->foreignId('role_id')->constrained('roles')->cascadeOnDelete();
                $table->foreignId('permission_id')->constrained('permissions')->cascadeOnDelete();
                $table->primary(['role_id', 'permission_id']);
            });
        }

        if (! Schema::hasTable('users')) {
            Schema::create('users', function (Blueprint $table) {
                $table->id();
                $table->string('name', 100);
                $table->string('username', 40)->unique();
                $table->string('email', 160)->unique();
                $table->string('password');
                $table->foreignId('role_id')->constrained('roles');
                $table->unsignedInteger('level')->default(1);
                $table->enum('status', ['active', 'suspended', 'banned', 'pending'])->default('active');
                $table->string('referral_code', 24)->unique();
                $table->foreignId('referred_by')->nullable()->constrained('users')->nullOnDelete();
                $table->timestamp('email_verified_at')->nullable();
                $table->string('verification_token', 128)->nullable();
                $table->string('reset_token', 128)->nullable();
                $table->timestamp('reset_token_expires_at')->nullable();
                $table->timestamp('last_login_at')->nullable();
                $table->string('last_ip', 64)->nullable();
                $table->timestamps();
                $table->index('status', 'idx_users_status');
            });
        }

        if (! Schema::hasTable('personal_access_tokens')) {
            Schema::create('personal_access_tokens', function (Blueprint $table) {
                $table->id();
                $table->morphs('tokenable');
                $table->string('name');
                $table->string('token', 64)->unique();
                $table->text('abilities')->nullable();
                $table->timestamp('last_used_at')->nullable();
                $table->timestamp('expires_at')->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('user_profiles')) {
            Schema::create('user_profiles', function (Blueprint $table) {
                $table->foreignId('user_id')->primary()->constrained('users')->cascadeOnDelete();
                $table->text('bio')->nullable();
                $table->string('avatar_url', 255)->nullable();
                $table->string('cover_url', 255)->nullable();
                $table->string('country', 80)->nullable();
                $table->string('website', 200)->nullable();
                $table->boolean('is_verified')->default(false);
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('google_accounts')) {
            Schema::create('google_accounts', function (Blueprint $table) {
                $table->id();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->string('google_sub', 128)->unique();
                $table->string('email', 160);
                $table->boolean('email_verified')->default(false);
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('wallets')) {
            Schema::create('wallets', function (Blueprint $table) {
                $table->foreignId('user_id')->primary()->constrained('users')->cascadeOnDelete();
                $table->decimal('available_balance', 14, 4)->default(0);
                $table->decimal('pending_balance', 14, 4)->default(0);
                $table->decimal('total_earned', 14, 4)->default(0);
                $table->decimal('total_deposited', 14, 4)->default(0);
                $table->decimal('total_withdrawn', 14, 4)->default(0);
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('wallet_transactions')) {
            Schema::create('wallet_transactions', function (Blueprint $table) {
                $table->id();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->string('tx_type', 32);
                $table->enum('direction', ['credit', 'debit']);
                $table->decimal('amount', 14, 4);
                $table->decimal('balance_after', 14, 4);
                $table->decimal('pending_after', 14, 4);
                $table->enum('status', ['pending', 'completed', 'rejected', 'reversed'])->default('completed');
                $table->string('reference_type', 40)->nullable();
                $table->unsignedBigInteger('reference_id')->nullable();
                $table->string('idempotency_key', 128)->nullable()->unique();
                $table->string('description', 255);
                $table->timestamp('created_at')->useCurrent();
                $table->index(['user_id', 'created_at'], 'idx_wtx_user_time');
            });
        }

        if (! Schema::hasTable('earning_channels')) {
            Schema::create('earning_channels', function (Blueprint $table) {
                $table->id();
                $table->string('slug', 48)->unique();
                $table->string('title', 100);
                $table->text('description');
                $table->string('category', 48);
                $table->string('route_key', 48);
                $table->decimal('reward_amount', 12, 4)->default(0);
                $table->unsignedInteger('daily_limit')->default(10);
                $table->unsignedInteger('min_level')->default(1);
                $table->enum('approval_mode', ['auto', 'manual'])->default('auto');
                $table->boolean('is_enabled')->default(true);
                $table->timestamp('starts_at')->nullable();
                $table->timestamp('ends_at')->nullable();
                $table->unsignedInteger('sort_order')->default(1);
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('earning_transactions')) {
            Schema::create('earning_transactions', function (Blueprint $table) {
                $table->id();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->string('channel_slug', 48);
                $table->string('source_type', 40);
                $table->unsignedBigInteger('source_id');
                $table->decimal('amount', 12, 4);
                $table->enum('status', ['pending', 'approved', 'rejected'])->default('pending');
                $table->string('note', 255)->nullable();
                $table->string('ip_address', 64)->nullable();
                $table->timestamp('created_at')->useCurrent();
                $table->timestamp('reviewed_at')->nullable();
                $table->unsignedBigInteger('reviewed_by')->nullable();
                $table->index(['user_id', 'channel_slug', 'created_at'], 'idx_etx_user_day');
            });
        }

        if (! Schema::hasTable('social_reward_rules')) {
            Schema::create('social_reward_rules', function (Blueprint $table) {
                $table->enum('action_type', ['like', 'comment', 'share'])->primary();
                $table->boolean('is_enabled')->default(true);
                $table->decimal('reward_amount', 12, 4)->default(0.01);
                $table->unsignedInteger('daily_limit')->default(25);
                $table->unsignedInteger('min_account_age_days')->default(0);
                $table->unsignedInteger('min_level')->default(1);
                $table->string('eligible_post_types', 24)->default('all');
                $table->enum('approval_mode', ['auto', 'manual'])->default('auto');
                $table->decimal('campaign_budget', 14, 4)->default(500);
                $table->decimal('budget_spent', 14, 4)->default(0);
                $table->timestamp('expires_at')->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('social_reward_claims')) {
            Schema::create('social_reward_claims', function (Blueprint $table) {
                $table->id();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->enum('action_type', ['like', 'comment', 'share']);
                $table->unsignedBigInteger('post_id');
                $table->decimal('amount', 12, 4);
                $table->enum('status', ['pending', 'approved', 'rejected', 'flagged']);
                $table->string('flag_reason', 160)->nullable();
                $table->string('ip_address', 64)->nullable();
                $table->timestamp('created_at')->useCurrent();
                $table->unique(['user_id', 'action_type', 'post_id'], 'uq_sr_user_act_post');
            });
        }

        if (! Schema::hasTable('micro_jobs')) {
            Schema::create('micro_jobs', function (Blueprint $table) {
                $table->id();
                $table->foreignId('creator_id')->nullable()->constrained('users')->nullOnDelete();
                $table->string('title', 140);
                $table->string('category', 60)->default('General');
                $table->text('description');
                $table->text('instructions');
                $table->string('proof_hint', 255);
                $table->decimal('reward_amount', 12, 4);
                $table->unsignedInteger('daily_limit_per_user')->default(1);
                $table->unsignedInteger('total_slots')->default(100);
                $table->unsignedInteger('used_slots')->default(0);
                $table->unsignedInteger('min_level')->default(1);
                $table->string('target_url', 500)->nullable();
                $table->enum('status', ['active', 'paused', 'completed', 'deleted'])->default('active');
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('job_submissions')) {
            Schema::create('job_submissions', function (Blueprint $table) {
                $table->id();
                $table->foreignId('job_id')->constrained('micro_jobs')->cascadeOnDelete();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->text('proof_text');
                $table->string('screenshot_url', 255)->nullable();
                $table->decimal('reward_amount', 12, 4);
                $table->enum('status', ['pending', 'approved', 'rejected'])->default('pending');
                $table->string('admin_note', 255)->nullable();
                $table->string('ip_address', 64)->nullable();
                $table->timestamp('created_at')->useCurrent();
                $table->timestamp('reviewed_at')->nullable();
                $table->unsignedBigInteger('reviewed_by')->nullable();
            });
        }

        if (! Schema::hasTable('ptc_ads')) {
            Schema::create('ptc_ads', function (Blueprint $table) {
                $table->id();
                $table->foreignId('advertiser_id')->nullable()->constrained('users')->nullOnDelete();
                $table->string('title', 120);
                $table->string('description', 300)->default('');
                $table->string('target_url', 500);
                $table->decimal('reward_amount', 12, 4);
                $table->unsignedInteger('duration_seconds')->default(10);
                $table->unsignedInteger('daily_limit_per_user')->default(1);
                $table->unsignedInteger('total_views_bought')->default(500);
                $table->unsignedInteger('impressions_count')->default(0);
                $table->unsignedInteger('clicks_count')->default(0);
                $table->enum('status', ['pending', 'active', 'paused', 'completed', 'rejected'])->default('active');
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('ptc_views')) {
            Schema::create('ptc_views', function (Blueprint $table) {
                $table->id();
                $table->foreignId('ad_id')->constrained('ptc_ads')->cascadeOnDelete();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->string('session_token_hash', 64)->unique();
                $table->timestamp('started_at');
                $table->timestamp('completed_at')->nullable();
                $table->unsignedInteger('duration_required');
                $table->enum('status', ['started', 'completed', 'expired', 'rejected'])->default('started');
                $table->decimal('reward_amount', 12, 4)->default(0);
                $table->string('ip_address', 64)->nullable();
            });
        }

        if (! Schema::hasTable('short_links')) {
            Schema::create('short_links', function (Blueprint $table) {
                $table->id();
                $table->string('title', 120);
                $table->string('provider_name', 80);
                $table->string('target_url', 500);
                $table->decimal('reward_amount', 12, 4);
                $table->unsignedInteger('daily_limit_per_user')->default(2);
                $table->unsignedInteger('min_wait_seconds')->default(8);
                $table->enum('status', ['active', 'paused'])->default('active');
                $table->unsignedInteger('total_completions')->default(0);
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('short_link_completions')) {
            Schema::create('short_link_completions', function (Blueprint $table) {
                $table->id();
                $table->foreignId('link_id')->constrained('short_links')->cascadeOnDelete();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->string('verification_nonce', 64)->unique();
                $table->timestamp('started_at');
                $table->timestamp('completed_at')->nullable();
                $table->decimal('reward_amount', 12, 4);
                $table->enum('status', ['started', 'completed', 'rejected'])->default('started');
                $table->string('ip_address', 64)->nullable();
            });
        }

        if (! Schema::hasTable('surveys')) {
            Schema::create('surveys', function (Blueprint $table) {
                $table->id();
                $table->string('title', 140);
                $table->text('description');
                $table->json('questions_json');
                $table->decimal('reward_amount', 12, 4);
                $table->unsignedInteger('min_level')->default(1);
                $table->unsignedInteger('estimated_minutes')->default(3);
                $table->unsignedInteger('daily_limit_per_user')->default(1);
                $table->enum('approval_mode', ['auto', 'manual'])->default('manual');
                $table->enum('status', ['active', 'paused'])->default('active');
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('survey_submissions')) {
            Schema::create('survey_submissions', function (Blueprint $table) {
                $table->id();
                $table->foreignId('survey_id')->constrained('surveys')->cascadeOnDelete();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->json('answers_json');
                $table->decimal('reward_amount', 12, 4);
                $table->enum('status', ['pending', 'approved', 'rejected'])->default('pending');
                $table->string('admin_note', 255)->nullable();
                $table->timestamp('created_at')->useCurrent();
                $table->timestamp('reviewed_at')->nullable();
                $table->unsignedBigInteger('reviewed_by')->nullable();
            });
        }

        if (! Schema::hasTable('daily_checkin_config')) {
            Schema::create('daily_checkin_config', function (Blueprint $table) {
                $table->unsignedTinyInteger('day_number')->primary();
                $table->decimal('reward_amount', 12, 4);
                $table->string('label', 40);
            });
        }

        if (! Schema::hasTable('daily_checkins')) {
            Schema::create('daily_checkins', function (Blueprint $table) {
                $table->id();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->date('checkin_date');
                $table->unsignedTinyInteger('streak_day');
                $table->decimal('reward_amount', 12, 4);
                $table->timestamp('created_at')->useCurrent();
                $table->unique(['user_id', 'checkin_date'], 'uq_checkin_user_date');
            });
        }

        if (! Schema::hasTable('social_tasks')) {
            Schema::create('social_tasks', function (Blueprint $table) {
                $table->id();
                $table->enum('platform', ['facebook', 'youtube', 'instagram', 'tiktok', 'x', 'telegram', 'other']);
                $table->string('title', 120);
                $table->text('instructions');
                $table->string('target_url', 500);
                $table->decimal('reward_amount', 12, 4);
                $table->unsignedInteger('daily_limit_per_user')->default(1);
                $table->enum('status', ['active', 'paused'])->default('active');
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('social_task_submissions')) {
            Schema::create('social_task_submissions', function (Blueprint $table) {
                $table->id();
                $table->foreignId('task_id')->constrained('social_tasks')->cascadeOnDelete();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->string('account_handle', 120);
                $table->string('proof_url', 500)->nullable();
                $table->string('screenshot_url', 255)->nullable();
                $table->decimal('reward_amount', 12, 4);
                $table->enum('status', ['pending', 'approved', 'rejected'])->default('pending');
                $table->string('admin_note', 255)->nullable();
                $table->timestamp('created_at')->useCurrent();
                $table->timestamp('reviewed_at')->nullable();
                $table->unsignedBigInteger('reviewed_by')->nullable();
            });
        }

        if (! Schema::hasTable('posts')) {
            Schema::create('posts', function (Blueprint $table) {
                $table->id();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->text('content');
                $table->enum('post_type', ['text', 'image', 'video', 'mixed'])->default('text');
                $table->enum('visibility', ['public', 'followers'])->default('public');
                $table->enum('status', ['active', 'hidden', 'deleted'])->default('active');
                $table->unsignedInteger('likes_count')->default(0);
                $table->unsignedInteger('comments_count')->default(0);
                $table->unsignedInteger('shares_count')->default(0);
                $table->timestamps();
                $table->index(['status', 'created_at'], 'idx_posts_status_time');
            });
        }

        if (! Schema::hasTable('post_media')) {
            Schema::create('post_media', function (Blueprint $table) {
                $table->id();
                $table->foreignId('post_id')->constrained('posts')->cascadeOnDelete();
                $table->enum('media_type', ['image', 'video']);
                $table->string('url', 255);
                $table->string('mime_type', 64);
                $table->unsignedInteger('size_bytes')->default(0);
                $table->unsignedInteger('sort_order')->default(0);
            });
        }

        if (! Schema::hasTable('stories')) {
            Schema::create('stories', function (Blueprint $table) {
                $table->id();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->enum('media_type', ['image', 'video']);
                $table->string('media_url', 255);
                $table->string('caption', 200)->default('');
                $table->unsignedInteger('views_count')->default(0);
                $table->unsignedInteger('reactions_count')->default(0);
                $table->enum('status', ['active', 'hidden', 'deleted'])->default('active');
                $table->timestamp('expires_at');
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('story_views')) {
            Schema::create('story_views', function (Blueprint $table) {
                $table->id();
                $table->foreignId('story_id')->constrained('stories')->cascadeOnDelete();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->string('reaction', 16)->nullable();
                $table->timestamp('viewed_at')->useCurrent();
                $table->unique(['story_id', 'user_id'], 'uq_sv_story_user');
            });
        }

        if (! Schema::hasTable('likes')) {
            Schema::create('likes', function (Blueprint $table) {
                $table->id();
                $table->foreignId('post_id')->constrained('posts')->cascadeOnDelete();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->timestamp('created_at')->useCurrent();
                $table->unique(['post_id', 'user_id'], 'uq_like_post_user');
            });
        }

        if (! Schema::hasTable('comments')) {
            Schema::create('comments', function (Blueprint $table) {
                $table->id();
                $table->foreignId('post_id')->constrained('posts')->cascadeOnDelete();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->foreignId('parent_id')->nullable()->constrained('comments')->cascadeOnDelete();
                $table->text('body');
                $table->unsignedInteger('likes_count')->default(0);
                $table->enum('status', ['active', 'hidden', 'deleted'])->default('active');
                $table->timestamp('created_at')->useCurrent();
            });
        }

        if (! Schema::hasTable('comment_likes')) {
            Schema::create('comment_likes', function (Blueprint $table) {
                $table->id();
                $table->foreignId('comment_id')->constrained('comments')->cascadeOnDelete();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->timestamp('created_at')->useCurrent();
                $table->unique(['comment_id', 'user_id'], 'uq_cl_comment_user');
            });
        }

        if (! Schema::hasTable('shares')) {
            Schema::create('shares', function (Blueprint $table) {
                $table->id();
                $table->foreignId('post_id')->constrained('posts')->cascadeOnDelete();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->string('note', 280)->default('');
                $table->timestamp('created_at')->useCurrent();
                $table->unique(['post_id', 'user_id'], 'uq_share_post_user');
            });
        }

        if (! Schema::hasTable('follows')) {
            Schema::create('follows', function (Blueprint $table) {
                $table->foreignId('follower_id')->constrained('users')->cascadeOnDelete();
                $table->foreignId('following_id')->constrained('users')->cascadeOnDelete();
                $table->timestamp('created_at')->useCurrent();
                $table->primary(['follower_id', 'following_id']);
            });
        }

        if (! Schema::hasTable('friend_requests')) {
            Schema::create('friend_requests', function (Blueprint $table) {
                $table->id();
                $table->foreignId('sender_id')->constrained('users')->cascadeOnDelete();
                $table->foreignId('receiver_id')->constrained('users')->cascadeOnDelete();
                $table->enum('status', ['pending', 'accepted', 'declined'])->default('pending');
                $table->timestamps();
                $table->unique(['sender_id', 'receiver_id'], 'uq_fr_pair');
            });
        }

        if (! Schema::hasTable('payment_methods')) {
            Schema::create('payment_methods', function (Blueprint $table) {
                $table->id();
                $table->string('slug', 32)->unique();
                $table->string('name', 64);
                $table->string('currency', 12)->default('USD');
                $table->string('account_label', 120);
                $table->string('account_details', 255);
                $table->text('instructions');
                $table->decimal('min_deposit', 12, 2)->default(5);
                $table->decimal('max_deposit', 12, 2)->default(5000);
                $table->decimal('min_withdraw', 12, 2)->default(2);
                $table->decimal('max_withdraw', 12, 2)->default(2000);
                $table->decimal('withdraw_fee_percent', 6, 2)->default(2);
                $table->decimal('withdraw_fee_fixed', 10, 2)->default(0);
                $table->boolean('supports_deposit')->default(true);
                $table->boolean('supports_withdraw')->default(true);
                $table->boolean('is_enabled')->default(true);
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('deposits')) {
            Schema::create('deposits', function (Blueprint $table) {
                $table->id();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->string('method_slug', 32);
                $table->decimal('amount', 14, 4);
                $table->string('sender_account', 160);
                $table->string('tx_reference', 160);
                $table->string('proof_url', 255)->nullable();
                $table->string('idempotency_key', 128)->unique();
                $table->enum('status', ['pending', 'approved', 'rejected'])->default('pending');
                $table->string('admin_note', 255)->nullable();
                $table->timestamp('created_at')->useCurrent();
                $table->timestamp('reviewed_at')->nullable();
                $table->unsignedBigInteger('reviewed_by')->nullable();
            });
        }

        if (! Schema::hasTable('withdrawals')) {
            Schema::create('withdrawals', function (Blueprint $table) {
                $table->id();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->string('method_slug', 32);
                $table->decimal('gross_amount', 14, 4);
                $table->decimal('fee_amount', 14, 4);
                $table->decimal('net_amount', 14, 4);
                $table->string('destination_account', 180);
                $table->string('idempotency_key', 128)->unique();
                $table->enum('status', ['pending', 'approved', 'rejected'])->default('pending');
                $table->string('tx_hash', 180)->nullable();
                $table->string('admin_note', 255)->nullable();
                $table->timestamp('created_at')->useCurrent();
                $table->timestamp('reviewed_at')->nullable();
                $table->unsignedBigInteger('reviewed_by')->nullable();
            });
        }

        if (! Schema::hasTable('referrals')) {
            Schema::create('referrals', function (Blueprint $table) {
                $table->id();
                $table->foreignId('referrer_id')->constrained('users')->cascadeOnDelete();
                $table->foreignId('referred_user_id')->unique()->constrained('users')->cascadeOnDelete();
                $table->decimal('commission_earned', 14, 4)->default(0);
                $table->boolean('signup_bonus_paid')->default(false);
                $table->timestamp('created_at')->useCurrent();
            });
        }

        if (! Schema::hasTable('notifications')) {
            Schema::create('notifications', function (Blueprint $table) {
                $table->id();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->string('title', 140);
                $table->text('body');
                $table->string('category', 32)->default('system');
                $table->boolean('is_read')->default(false);
                $table->timestamp('created_at')->useCurrent();
            });
        }

        if (! Schema::hasTable('announcements')) {
            Schema::create('announcements', function (Blueprint $table) {
                $table->id();
                $table->string('title', 140);
                $table->text('body');
                $table->boolean('is_active')->default(true);
                $table->timestamp('created_at')->useCurrent();
            });
        }

        if (! Schema::hasTable('support_tickets')) {
            Schema::create('support_tickets', function (Blueprint $table) {
                $table->id();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->string('subject', 140);
                $table->string('category', 40)->default('general');
                $table->text('message');
                $table->text('admin_reply')->nullable();
                $table->enum('status', ['open', 'in_progress', 'resolved', 'closed'])->default('open');
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('admin_settings')) {
            Schema::create('admin_settings', function (Blueprint $table) {
                $table->string('key', 64)->primary();
                $table->text('value');
                $table->string('group_name', 32)->default('general');
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('audit_logs')) {
            Schema::create('audit_logs', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('actor_user_id')->nullable();
                $table->string('action', 80);
                $table->string('target_type', 40)->nullable();
                $table->string('target_id', 64)->nullable();
                $table->json('details_json')->nullable();
                $table->string('ip_address', 64)->nullable();
                $table->timestamp('created_at')->useCurrent();
            });
        }
    }

    public function down(): void
    {
        // Intentionally non-destructive for production upgrades.
    }
};

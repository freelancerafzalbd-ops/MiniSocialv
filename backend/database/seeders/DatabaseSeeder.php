<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        $now = now();

        DB::table('install_state')->insertOrIgnore([
            'id' => 1,
            'installed' => false,
            'app_version' => '1.0.0',
        ]);

        $roles = [
            ['slug' => 'super_admin', 'name' => 'Super Admin', 'description' => 'Full platform control across all modules and financial approvals.'],
            ['slug' => 'admin', 'name' => 'Administrator', 'description' => 'Manages users, content moderation, and earning channels.'],
            ['slug' => 'moderator', 'name' => 'Moderator', 'description' => 'Reviews posts, stories, comments, and submissions.'],
            ['slug' => 'advertiser', 'name' => 'Advertiser', 'description' => 'Creates and tracks PTC and micro job campaigns.'],
            ['slug' => 'user', 'name' => 'Member', 'description' => 'Standard member earning and social feed access.'],
        ];
        foreach ($roles as $r) {
            DB::table('roles')->insertOrIgnore(array_merge($r, ['created_at' => $now, 'updated_at' => $now]));
        }

        $permissions = [
            ['users.manage', 'Manage Users', 'users'],
            ['roles.manage', 'Manage Roles & Permissions', 'roles'],
            ['channels.manage', 'Configure Earning Channels', 'earning'],
            ['jobs.review', 'Approve/Reject Micro Jobs', 'earning'],
            ['ptc.manage', 'Manage PTC Campaigns', 'earning'],
            ['links.manage', 'Manage Short Links', 'earning'],
            ['surveys.manage', 'Manage Surveys', 'earning'],
            ['social_tasks.manage', 'Manage Social Tasks', 'earning'],
            ['social_rewards.manage', 'Configure Social Reward Rules', 'earning'],
            ['moderation.manage', 'Moderate Posts, Stories & Comments', 'social'],
            ['finance.manage', 'Approve Deposits & Withdrawals', 'wallet'],
            ['settings.manage', 'Configure Site, OAuth & PWA Settings', 'system'],
            ['audit.view', 'View Security Audit Logs', 'security'],
        ];
        foreach ($permissions as [$slug, $name, $module]) {
            DB::table('permissions')->insertOrIgnore(compact('slug', 'name', 'module'));
        }

        // 15 Configurable Earning Channels
        $channels = [
            ['micro_jobs', 'Micro Jobs', 'Complete verified digital tasks and submit screenshot proof.', 'Tasks', 'jobs', 0.25, 10, 1, 'manual', 1],
            ['ptc_ads', 'PTC Advertisements', 'View sponsor sites with server-verified active countdowns.', 'Sponsored', 'ptc', 0.02, 20, 1, 'auto', 2],
            ['short_links', 'Short Links', 'Navigate sponsor short links with signed completion verification.', 'Sponsored', 'links', 0.03, 15, 1, 'auto', 3],
            ['surveys', 'Paid Surveys', 'Share structured product and market feedback for rewards.', 'Research', 'surveys', 0.40, 5, 1, 'manual', 4],
            ['daily_checkin', 'Daily Check-In', 'Claim consecutive daily login rewards and 7-day streak bonuses.', 'Bonus', 'checkin', 0.05, 1, 1, 'auto', 5],
            ['social_likes', 'Post Likes Reward', 'Earn once per eligible community post you genuinely like.', 'Social', 'social', 0.005, 25, 1, 'auto', 6],
            ['social_comments', 'Post Comments Reward', 'Earn for thoughtful comments on eligible public posts.', 'Social', 'social', 0.015, 15, 1, 'auto', 7],
            ['social_shares', 'Post Shares Reward', 'Share community posts to earn per unique eligible share.', 'Social', 'social', 0.02, 10, 1, 'auto', 8],
            ['facebook_tasks', 'Facebook Tasks', 'Complete community page engagement with manual proof review.', 'Social Tasks', 'social-tasks', 0.12, 8, 1, 'manual', 9],
            ['youtube_tasks', 'YouTube Tasks', 'Watch, subscribe, or engage on campaigns with proof verification.', 'Social Tasks', 'social-tasks', 0.15, 8, 1, 'manual', 10],
            ['instagram_tasks', 'Instagram Tasks', 'Support creator accounts and upload verification evidence.', 'Social Tasks', 'social-tasks', 0.10, 8, 1, 'manual', 11],
            ['tiktok_tasks', 'TikTok Tasks', 'Complete short-video promotional tasks with screenshot proof.', 'Social Tasks', 'social-tasks', 0.12, 8, 1, 'manual', 12],
            ['referrals', 'Referral Commissions', 'Invite real members and earn lifetime commission percentages.', 'Growth', 'referrals', 0.50, 50, 1, 'auto', 13],
            ['creator_content', 'Creator Bonus Pool', 'Weekly bonuses for original high-engagement community posts.', 'Social', 'social', 1.00, 3, 2, 'manual', 14],
            ['quiz_challenges', 'Community Polls & Quizzes', 'Participate in verified weekly knowledge polls and challenges.', 'Research', 'surveys', 0.20, 5, 1, 'manual', 15],
        ];
        foreach ($channels as [$slug, $title, $desc, $cat, $route, $reward, $limit, $minLvl, $mode, $sort]) {
            DB::table('earning_channels')->insertOrIgnore([
                'slug' => $slug,
                'title' => $title,
                'description' => $desc,
                'category' => $cat,
                'route_key' => $route,
                'reward_amount' => $reward,
                'daily_limit' => $limit,
                'min_level' => $minLvl,
                'approval_mode' => $mode,
                'is_enabled' => true,
                'sort_order' => $sort,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }

        // Social engagement rules
        foreach ([
            ['like', 0.005, 25, 500],
            ['comment', 0.015, 15, 750],
            ['share', 0.02, 10, 500],
        ] as [$type, $amount, $limit, $budget]) {
            DB::table('social_reward_rules')->insertOrIgnore([
                'action_type' => $type,
                'is_enabled' => true,
                'reward_amount' => $amount,
                'daily_limit' => $limit,
                'min_account_age_days' => 0,
                'min_level' => 1,
                'eligible_post_types' => 'all',
                'approval_mode' => 'auto',
                'campaign_budget' => $budget,
                'budget_spent' => 0,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }

        // Daily check-in 7-day config
        foreach ([
            [1, 0.02, 'Day 1'],
            [2, 0.03, 'Day 2'],
            [3, 0.05, 'Day 3'],
            [4, 0.07, 'Day 4'],
            [5, 0.10, 'Day 5'],
            [6, 0.15, 'Day 6'],
            [7, 0.35, 'Day 7 Streak Bonus'],
        ] as [$day, $reward, $label]) {
            DB::table('daily_checkin_config')->insertOrIgnore([
                'day_number' => $day,
                'reward_amount' => $reward,
                'label' => $label,
            ]);
        }

        // Payment Methods (bKash, Nagad, PayPal, USDT BEP20)
        $methods = [
            ['bkash', 'bKash', 'USD', 'bKash Personal / Merchant Number', 'Set in Admin Panel', 'Send payment and enter TrxID with screenshot proof.', 5, 1000, 2, 500, 2, 0],
            ['nagad', 'Nagad', 'USD', 'Nagad Wallet Number', 'Set in Admin Panel', 'Send payment via Nagad and submit TrxID for manual review.', 5, 1000, 2, 500, 1.5, 0],
            ['paypal', 'PayPal', 'USD', 'PayPal Receiving Email', 'Set in Admin Panel', 'Send via PayPal and attach sender email & transaction ID.', 10, 2500, 5, 1500, 3, 0.30],
            ['usdt_bep20', 'USDT (BEP20)', 'USDT', 'BSC BEP20 Deposit Address', 'Set in Admin Panel', 'Transfer USDT on BSC BEP20 only. Verified by admin before credit.', 10, 10000, 10, 5000, 1, 0.50],
        ];
        foreach ($methods as [$slug, $name, $cur, $lbl, $details, $inst, $minD, $maxD, $minW, $maxW, $feePct, $feeFix]) {
            DB::table('payment_methods')->insertOrIgnore([
                'slug' => $slug,
                'name' => $name,
                'currency' => $cur,
                'account_label' => $lbl,
                'account_details' => $details,
                'instructions' => $inst,
                'min_deposit' => $minD,
                'max_deposit' => $maxD,
                'min_withdraw' => $minW,
                'max_withdraw' => $maxW,
                'withdraw_fee_percent' => $feePct,
                'withdraw_fee_fixed' => $feeFix,
                'supports_deposit' => true,
                'supports_withdraw' => true,
                'is_enabled' => true,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }

        // Default settings
        $settings = [
            ['site_name', 'MiniSocial', 'general'],
            ['site_tagline', 'Connect, create, and earn transparently.', 'general'],
            ['currency_symbol', '$', 'general'],
            ['referral_enabled', 'true', 'referral'],
            ['referral_commission_percent', '10', 'referral'],
            ['referral_signup_bonus', '0.25', 'referral'],
            ['google_oauth_enabled', 'false', 'oauth'],
            ['google_client_id', '', 'oauth'],
            ['pwa_name', 'MiniSocial', 'pwa'],
            ['pwa_short_name', 'MiniSocial', 'pwa'],
            ['pwa_theme_color', '#101114', 'pwa'],
            ['min_comment_length_for_reward', '8', 'social_rewards'],
            ['fraud_max_actions_per_minute', '15', 'security'],
        ];
        foreach ($settings as [$key, $value, $group]) {
            DB::table('admin_settings')->insertOrIgnore([
                'key' => $key,
                'value' => $value,
                'group_name' => $group,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }

        if (DB::table('announcements')->count() === 0) {
            DB::table('announcements')->insert([
                'title' => 'Welcome to MiniSocial',
                'body' => 'Explore 15 dynamic earning channels, genuine social feed rewards, and verified wallet payouts.',
                'is_active' => true,
                'created_at' => $now,
            ]);
        }
    }
}

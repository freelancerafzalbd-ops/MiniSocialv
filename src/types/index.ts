export interface User {
  id: number;
  name: string;
  username: string;
  email: string;
  role_slug: 'super_admin' | 'admin' | 'moderator' | 'advertiser' | 'user';
  role_name: string;
  level: number;
  status: string;
  referral_code: string;
  email_verified_at: string | null;
  created_at: string;
  bio: string;
  avatar_url: string | null;
  cover_url: string | null;
  country: string;
  website: string;
  is_verified: number;
  available_balance: number;
  pending_balance: number;
  total_earned: number;
}

export interface PublicSettings {
  site_name: string;
  site_tagline: string;
  currency_symbol: string;
  referral_enabled: boolean;
  referral_commission_percent: number;
  referral_signup_bonus: number;
  google_oauth_enabled: boolean;
  google_client_id: string;
  pwa_name: string;
  pwa_short_name: string;
  pwa_theme_color: string;
  announcements: Array<{ id: number; title: string; body: string; created_at: string }>;
}

export interface InstallStatus {
  installed: boolean;
  installed_at: string | null;
  app_version: string;
  requires_passcode: boolean;
  environment: {
    runtime: string;
    database: string;
    tables_count: number;
    uploads_writable: boolean;
    google_oauth_configured: boolean;
  };
}

export interface EarningChannel {
  id: number;
  slug: string;
  title: string;
  description: string;
  category: string;
  route_key: string;
  reward_amount: number;
  daily_limit: number;
  min_level: number;
  approval_mode: 'auto' | 'manual';
  is_enabled: number;
  starts_at: string | null;
  ends_at: string | null;
  done_today: number;
  total_completed: number;
  total_earned: number;
  eligible: boolean;
}

export interface PostMedia {
  id: number;
  media_type: 'image' | 'video';
  url: string;
  mime_type: string;
  size_bytes: number;
  sort_order: number;
}

export interface Post {
  id: number;
  user_id: number;
  content: string;
  post_type: string;
  visibility: string;
  likes_count: number;
  comments_count: number;
  shares_count: number;
  created_at: string;
  author_name: string;
  author_username: string;
  author_level: number;
  author_avatar: string | null;
  author_verified: number;
  liked_by_me: number;
  shared_by_me: number;
  media: PostMedia[];
}

export interface Story {
  id: number;
  user_id: number;
  media_type: 'image' | 'video';
  media_url: string;
  caption: string;
  views_count: number;
  reactions_count: number;
  expires_at: string;
  created_at: string;
  author_name: string;
  author_username: string;
  author_avatar: string | null;
  author_verified: number;
  viewed_by_me: number;
  my_reaction: string | null;
}

export interface CommentItem {
  id: number;
  post_id: number;
  user_id: number;
  parent_id: number | null;
  body: string;
  likes_count: number;
  created_at: string;
  author_name: string;
  author_username: string;
  author_avatar: string | null;
  author_verified: number;
  liked_by_me: number;
}

export interface PaymentMethod {
  id: number;
  slug: string;
  name: string;
  currency: string;
  account_label: string;
  account_details: string;
  instructions: string;
  min_deposit: number;
  max_deposit: number;
  min_withdraw: number;
  max_withdraw: number;
  withdraw_fee_percent: number;
  withdraw_fee_fixed: number;
  supports_deposit: number;
  supports_withdraw: number;
  is_enabled: number;
}

export interface WalletTransaction {
  id: number;
  tx_type: string;
  direction: 'credit' | 'debit';
  amount: number;
  balance_after: number;
  pending_after: number;
  status: string;
  description: string;
  created_at: string;
}

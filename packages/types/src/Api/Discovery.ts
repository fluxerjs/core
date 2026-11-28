import type { Snowflake } from '../Common/Snowflake.js';
import type { GuildNSFWLevel } from './Guild.js';

/** Response from GET /guilds/{id}/discovery (discovery eligibility and current application). */
export interface APIDiscoveryStatus {
  /** Current discovery application (if applied). */
  application?: APIDiscoveryApplication | null;
  /** Whether the guild is eligible for discovery. */
  eligible: boolean;
  /** Minimum member count required for discovery. */
  min_member_count: number;
}

/** Discovery application payload (GET status / POST apply / PATCH edit). */
export interface APIDiscoveryApplication {
  /** Guild ID. */
  guild_id: Snowflake;
  /** Guild NSFW level. */
  guild_nsfw_level?: GuildNSFWLevel | null;
  /** Application status (pending, approved, rejected, etc.). */
  status: string;
  /** Guild description for discovery. */
  description: string;
  /** Discovery category ID from the discovery categories list. */
  category_type: number;
  /** Primary language code. */
  primary_language?: string | null;
  /** Custom tags for search. */
  custom_tags?: string[];
  /** ISO-8601 timestamp when applied. */
  applied_at?: string;
  /** ISO-8601 timestamp when reviewed. */
  reviewed_at?: string | null;
}

/** Request body for POST /guilds/{id}/discovery (apply for discovery). */
export interface RESTPostAPIGuildDiscoveryJSONBody {
  /** Guild description. */
  description: string;
  /** Discovery category ID. */
  category_type: number;
  /** Primary language code. */
  primary_language?: string;
  /** Custom tags. */
  custom_tags?: string[];
}

/** Request body for PATCH /guilds/{id}/discovery (update discovery application). */
export interface RESTPatchAPIGuildDiscoveryJSONBody {
  /** Guild description. */
  description?: string;
  /** Discovery category ID. */
  category_type?: number;
  /** Primary language code. */
  primary_language?: string;
  /** Custom tags. */
  custom_tags?: string[];
}

/** One discovery category from GET /discovery/categories. */
export interface APIDiscoveryCategory {
  id: number;
  name: string;
}

/** One guild in GET /discovery/guilds results. */
export interface APIDiscoveryGuild {
  id: Snowflake;
  name: string;
  icon?: string | null;
  banner?: string | null;
  description?: string | null;
  category_type: number;
  custom_tags: string[];
  member_count: number;
  online_count: number;
  features: string[];
  badge_ids: string[];
  verification_level: number;
  primary_language?: string | null;
  visits_enabled?: boolean;
}

/** Response from GET /discovery/guilds. */
export interface APIDiscoveryGuildList {
  guilds: APIDiscoveryGuild[];
  total: number;
  category_counts: Array<{ category_type: number; count: number }>;
}

/** Options for GET /discovery/guilds. */
export interface APIDiscoveryGuildSearchOptions {
  query?: string;
  category?: string | number;
  language?: string;
  tag?: string;
  sort_by?: string;
  limit?: number;
  offset?: number;
}

/** Source guild for a crossposted message or a guild expression. */
export interface APIExpressionSourceGuild {
  id: Snowflake;
  name: string;
  icon: string | null;
  features: string[];
}

/** Response from GET /channels/{id}/messages/{id}/crosspost-source. */
export interface APICrosspostSource {
  guild: {
    id: Snowflake;
    name: string;
    icon?: string | null;
    banner?: string | null;
    description: string | null;
    features: string[];
    badge_ids: string[];
    approximate_member_count: number | null;
    approximate_presence_count: number | null;
    discoverable: boolean;
  };
}

/** Response from GET /experiments. Assignments are experiment-specific. */
export interface APIExperimentAssignments {
  poll_interval_seconds: number;
  poll_jitter_percent: number;
  assignments: Record<string, unknown>;
}

/** Response from GET /instance/badges. */
export interface APIInstanceBadges {
  version: string;
  badges: Array<import('./Instance.js').APIInstanceGuildBadge>;
  next: string | null;
}

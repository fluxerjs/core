/**
 * Response from `GET /.well-known/fluxer` (unauthenticated instance discovery).
 * Aligns with OpenAPI `WellKnownFluxerResponse`.
 */

/** Endpoint URLs for a Fluxer instance. */
export interface APIInstanceEndpoints {
  /**
   * First-party authenticated API (same configured endpoint as {@link api_client}).
   * Third-party clients MUST use {@link api_public} for REST, not this field.
   */
  api: string;
  /** First-party client API. Same configured endpoint as {@link api}. */
  api_client: string;
  /** Public API for bots, libraries, and other third-party clients. */
  api_public: string;
  /** Base URL official desktop clients send API requests to instead of `api_client`. */
  api_transport?: string;
  /** WebSocket URL for the gateway. */
  gateway: string;
  /** Base URL for the media proxy (avatars, icons, emojis, etc.). */
  media: string;
  /** Base URL for proxied attachment and preview uploads. */
  upload_relay?: string;
  /** Base URL for static assets (default avatars). */
  static_cdn: string;
  /** Base URL for the marketing website. */
  marketing: string;
  /** Base URL for the documentation website. */
  docs?: string;
  /** Base URL for the admin panel. */
  admin: string;
  /** Base URL for invite links. */
  invite: string;
  /** Base URL for gift links. */
  gift: string;
  /** Base URL for the web application. */
  webapp: string;
}

/** Captcha configuration from instance discovery. */
export interface APIInstanceCaptcha {
  provider: string;
  hcaptcha_site_key?: string | null;
  turnstile_site_key?: string | null;
}

/** Feature flags from instance discovery. */
export interface APIInstanceFeatures {
  voice_enabled: boolean;
  stripe_enabled: boolean;
  self_hosted: boolean;
  presigned_attachment_uploads: boolean;
  emails_enabled: boolean;
  premium_enabled?: boolean;
  stripe_serviceable?: boolean;
  proxy_attachments_through_api?: boolean;
  phone_verification_enabled?: boolean;
  discovery_enabled?: boolean;
  desktop_modules_enabled?: boolean;
  account_deletion_grace_period_hours?: number;
  account_identity?: string;
  tag_style?: string;
  identifier_first?: boolean;
  instant_accounts?: boolean;
  email_codes?: boolean;
  date_of_birth_step?: boolean;
  instant_account_availability?: string;
  interaction_tier?: string;
  guild_join_gate?: string;
  email_delivery_state?: string;
  verification_basis?: string;
}

/** GIF provider configuration. */
export interface APIInstanceGif {
  provider: string;
  display_name: string;
  attribution_required: boolean;
}

/** SSO configuration. */
export interface APIInstanceSso {
  enabled: boolean;
  enforced: boolean;
  display_name: string | null;
  redirect_uri: string;
  username_from_provider?: boolean;
  button_label?: string | null;
  provider_trait?: string;
  available?: boolean;
}

/** Registration policy. */
export interface APIInstanceRegistration {
  mode: 'open' | 'approval' | 'closed';
  admin_registration_urls_enabled: boolean;
}

/** Community topology. */
export interface APIInstanceCommunity {
  single_community: boolean;
  single_community_guild_id: string | null;
  direct_messages_disabled: boolean;
  friends_disabled?: boolean;
  personal_notes_enabled?: boolean;
  guild_create_access?: boolean;
}

/** Third-party connection provider advertised by an instance. */
export interface APIInstanceConnectionProvider {
  id: string;
  name: string;
  icon_url: string | null;
}

/** Optional third-party service toggles. */
export interface APIInstanceServices {
  gif_enabled: boolean;
  youtube_enabled: boolean;
  bluesky_enabled: boolean;
  connection_providers?: APIInstanceConnectionProvider[];
}

/** Limit rule from instance discovery. */
export interface APIInstanceLimitRule {
  id: string;
  filters?: {
    traits?: string[];
    guildFeatures?: string[];
  };
  overrides: Record<string, number>;
}

/** Limit configuration. */
export interface APIInstanceLimits {
  version: 2;
  traitDefinitions: string[];
  rules: APIInstanceLimitRule[];
  defaultsHash: string;
}

/** Push notification configuration. */
export interface APIInstancePush {
  public_vapid_key: string | null;
}

/** Public branding / legal / setup metadata. */
export interface APIInstanceAppPublic {
  branding?: {
    product_name?: string;
    icon_url?: string | null;
    symbol_url?: string | null;
    logo_url?: string | null;
    wordmark_url?: string | null;
    favicon_url?: string | null;
    favicon_dark_url?: string | null;
    theme_color?: string | null;
    status_page_url?: string | null;
    status_page_instatus?: boolean;
    status_page_incident_history_url?: string | null;
    premium_product_name?: string;
    premium_info_url?: string | null;
    sign_in_backdrop_url?: string | null;
    premium_page_color?: string | null;
    premium_showcase_expressions_url?: string | null;
    premium_showcase_profile_url?: string | null;
    premium_showcase_stream_url?: string | null;
    premium_showcase_upload_url?: string | null;
    custom_css?: string | null;
    upload_limit_message?: string | null;
    trusted_domains?: string[];
  };
  setup?: {
    configured?: boolean;
    admin_url?: string | null;
  };
  legal?: {
    terms_url?: string | null;
    privacy_url?: string | null;
    guidelines_url?: string | null;
  };
  registration?: {
    collect_date_of_birth?: boolean;
  };
}

/** Instance-wide notice banner from discovery. */
export interface APIInstanceNotice {
  id: string;
  message: string;
  url: string | null;
  starts_at: string | null;
  ends_at: string | null;
}

/** Custom guild badge advertised by an instance. */
export interface APIInstanceGuildBadge {
  id: string;
  name: string;
  description: string | null;
  asset_url: string;
  href: string | null;
  /** Display position as a numeric string; badges sort ascending by this value. */
  position?: string;
}

/** Built-in guild badge image overrides. */
export interface APIInstanceBuiltInGuildBadgeImages {
  verified: string | null;
  partnered: string | null;
  discoverable: string | null;
}

/**
 * Full instance discovery document (`WellKnownFluxerResponse`).
 * Nested sections are required on the wire; discovery helpers may fill defaults when absent.
 */
export interface APIInstance {
  api_code_version: number;
  endpoints: APIInstanceEndpoints;
  captcha: APIInstanceCaptcha;
  features: APIInstanceFeatures;
  gif: APIInstanceGif;
  sso: APIInstanceSso;
  registration: APIInstanceRegistration;
  community: APIInstanceCommunity;
  services: APIInstanceServices;
  limits: APIInstanceLimits;
  push: APIInstancePush;
  app_public: APIInstanceAppPublic;
  /** Protocol generation spoken by this instance. */
  codename?: string;
  /** Release version of the server, such as `2026.1201.31153`, or `dev` for a local build. */
  version?: string;
  /** Regional age policy. */
  age_policy: APIInstanceAgePolicy;
  /** Instance-wide notice, or null when none is active. */
  notice?: APIInstanceNotice | null;
  /** Web domain migration switch. Official instance clients act on this. */
  domain_migration?: APIInstanceDomainMigration;
  /** Custom guild badges available on this instance. */
  guild_badges?: APIInstanceGuildBadge[];
  /** Whether {@link guild_badges} is a partial list. */
  guild_badges_partial?: boolean;
  /** Version stamp for the custom badge set. */
  custom_badges_version?: string;
  /** Built-in guild badge image overrides. */
  built_in_guild_badge_images?: APIInstanceBuiltInGuildBadgeImages;
  /** Built-in guild badges hidden on this instance. */
  hidden_built_in_guild_badges?: string[];
  /** Allowed voice media origins (e.g. `wss://*.fluxer.media`). */
  voice_origins?: string[];
}

/** One region in {@link APIInstanceAgePolicy}. */
export interface APIInstanceAgePolicyGeo {
  /** ISO 3166-1 alpha-2 country code. */
  country_code: string;
  /** ISO 3166-2 subdivision code, or null for the whole country. */
  region_code: string | null;
  /** Whether the region restricts or blocks access. */
  action: string;
  /** Whether card age verification is available in the region. */
  card_verification_available?: boolean;
}

/** Regional age policy from instance discovery. */
export interface APIInstanceAgePolicy {
  /** Regions with an age policy. */
  geos: APIInstanceAgePolicyGeo[];
}

/** Anonymous rollout of a web domain migration. */
export interface APIInstanceDomainMigration {
  /** Whether the domain migration is switched on. */
  enabled: boolean;
  /** Share of logged-out devices, in basis points, that move to the new domain. */
  anonymous_rollout_basis_points: number;
  /** Salt used to bucket devices and users. */
  rollout_salt: string;
  /** Whether installed desktop web apps forward to the new domain after moving their session. */
  standalone_forwarding: boolean;
}

/** @deprecated Use {@link APIInstance} — alias kept for clarity with OpenAPI naming. */
export type APIWellKnownFluxer = APIInstance;

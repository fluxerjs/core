import { Collection } from '@fluxerjs/collection';
import type {
  APIApplicationMe,
  APIBulkMessageFetchResponse,
  APIEmoji,
  APIEmojiMetadata,
  APIGatewayBotResponse,
  APIInstance,
  APIMessageSearchResponse,
  APIOAuthApplication,
  APIPreloadMessagesResponse,
  APIStickerMetadata,
  APIUserTagCheck,
} from '@fluxerjs/types';
import { Routes } from '@fluxerjs/types';
import { formatEmoji, getUnicodeFromShortcode, parseEmoji } from '@fluxerjs/util';
import { Message } from '../Domain/Message/index.js';
import { parseInstanceDiscovery } from '../Helpers/Instance.js';
import { ErrorCodes } from '../LibErrors/ErrorCodes.js';
import { FluxerError } from '../LibErrors/FluxerError.js';
import type { Client } from './Client.js';
import {
  type BulkFetchMessagesOptions,
  type BulkFetchMessagesResult,
  validateBulkMessageFetchRequests,
} from './MessageManager.js';
import {
  type BulkFetchMessagesRequest,
  type MessageSearchOptions,
  type MessageSearchResponse,
  toBulkFetchWire,
  toMessageSearchBody,
  toMessageSearchResponse,
} from './SdkOptions/index.js';

/**
 * Resolve an emoji argument to the API format (unicode or "name:id").
 * Supports: <:name:id>, :name:, name:id, { name, id }, unicode.
 * When id is missing (e.g. :name:), fetches guild emojis if guildId provided.
 */
export async function resolveClientEmoji(
  client: Client,
  emoji: string | { name: string; id?: string; animated?: boolean },
  guildId?: string | null,
): Promise<string> {
  if (typeof emoji === 'object' && emoji.id) {
    return formatEmoji({ name: emoji.name, id: emoji.id, animated: emoji.animated });
  }
  const parsed = parseEmoji(
    typeof emoji === 'string' ? emoji : emoji.id ? `:${emoji.name}:` : emoji.name,
  );
  if (!parsed) {
    throw new FluxerError('Invalid emoji', { code: ErrorCodes.InvalidEmoji });
  }
  if (parsed.id) {
    return formatEmoji(parsed);
  }
  if (!/^\w+$/.test(parsed.name)) return parsed.name;
  const unicodeFromShortcode = getUnicodeFromShortcode(parsed.name);
  if (unicodeFromShortcode) return unicodeFromShortcode;
  if (guildId) {
    const emojis = await client.rest.get<APIEmoji[]>(Routes.guildEmojis(guildId));
    const found = emojis.find((e) => e.name && e.name.toLowerCase() === parsed.name.toLowerCase());
    if (found) return formatEmoji({ ...parsed, id: found.id, animated: found.animated });
    throw new FluxerError(
      `Custom emoji ":${parsed.name}:" not found in guild. Use name:id or <:name:id> format.`,
      { code: ErrorCodes.EmojiNotFound },
    );
  }
  if (/^\w+$/.test(parsed.name)) {
    throw new FluxerError(
      `Custom emoji ":${parsed.name}:" requires guild context. Use message.react() in a guild channel, or pass guildId to client.resolveEmoji().`,
      { code: ErrorCodes.EmojiRequiresGuild },
    );
  }
  return parsed.name;
}

// --- Client REST helpers (co-located under T-SLIM-CLIENT write set) ---

export async function fetchInstance(client: Client): Promise<APIInstance> {
  const raw: unknown = await client.rest.get(Routes.instanceDiscovery(), {
    auth: false,
    unversioned: true,
  });
  return parseInstanceDiscovery(raw);
}

export function fetchGatewayInfo(client: Client): Promise<APIGatewayBotResponse> {
  return client.rest.get<APIGatewayBotResponse>(Routes.gatewayBot());
}

export function fetchEmojiMetadata(client: Client, emojiId: string): Promise<APIEmojiMetadata> {
  return client.rest.get<APIEmojiMetadata>(Routes.emojiMetadata(emojiId), { auth: true });
}

export function fetchStickerMetadata(
  client: Client,
  stickerId: string,
): Promise<APIStickerMetadata> {
  return client.rest.get<APIStickerMetadata>(Routes.stickerMetadata(stickerId), { auth: true });
}

export function fetchApplication(client: Client): Promise<APIApplicationMe> {
  return client.rest.get<APIApplicationMe>(Routes.applicationsMe(), { auth: true });
}

export async function fetchOAuthApplications(client: Client): Promise<APIOAuthApplication[]> {
  const data = await client.rest.get<
    APIOAuthApplication[] | APIOAuthApplication | { applications?: APIOAuthApplication[] }
  >(Routes.oauth2ApplicationsMe(), { auth: true });
  if (Array.isArray(data)) return data;
  if (
    data &&
    typeof data === 'object' &&
    'applications' in data &&
    Array.isArray(data.applications)
  ) {
    return data.applications;
  }
  if (data && typeof data === 'object' && 'id' in data && typeof data.id === 'string') {
    return [data];
  }
  return [];
}

export function checkUsernameTag(
  client: Client,
  username: string,
  discriminator: string,
): Promise<APIUserTagCheck> {
  const params = new URLSearchParams({ username, discriminator });
  return client.rest.get<APIUserTagCheck>(`${Routes.checkUsernameTag()}?${params}`, { auth: true });
}

function assertChannelIdBatch(name: string, channelIds: string[]): void {
  if (channelIds.length < 1 || channelIds.length > 100) {
    throw new FluxerError(`${name} requires between 1 and 100 channel IDs`, {
      code: ErrorCodes.InvalidFetchLimit,
    });
  }
}

export function preloadMessages(
  client: Client,
  channelIds: string[],
): Promise<APIPreloadMessagesResponse> {
  assertChannelIdBatch('preloadMessages', channelIds);
  return client.rest.post<APIPreloadMessagesResponse>(Routes.preloadMessages(), {
    body: { channels: channelIds },
    auth: true,
  });
}

export function preloadMessagesAlt(
  client: Client,
  channelIds: string[],
): Promise<APIPreloadMessagesResponse> {
  assertChannelIdBatch('preloadMessagesAlt', channelIds);
  return client.rest.post<APIPreloadMessagesResponse>(Routes.preloadMessagesAlt(), {
    body: { channels: channelIds },
    auth: true,
  });
}

export async function bulkFetchMessages(
  client: Client,
  requests: BulkFetchMessagesRequest[],
  options: BulkFetchMessagesOptions = {},
): Promise<BulkFetchMessagesResult | APIBulkMessageFetchResponse> {
  validateBulkMessageFetchRequests(requests);
  const wire = toBulkFetchWire(requests);
  const data = await client.rest.post<APIBulkMessageFetchResponse>(Routes.channelsMessagesBulk(), {
    body: { requests: wire },
    auth: true,
  });
  if (options.hydrate === false) return data;
  return {
    channels: data.channels.map((entry) => {
      const collection = new Collection<string, Message>();
      for (const msg of entry.messages) {
        client._addMessageToCache(entry.channel_id, msg);
        collection.set(msg.id, new Message(client, msg));
      }
      return { channelId: entry.channel_id, messages: collection };
    }),
  };
}

/**
 * POST /search/messages with `scope: current` (the only bot-legal scope).
 */
export async function searchMessages(
  client: Client,
  options: MessageSearchOptions = {},
): Promise<MessageSearchResponse> {
  const data = await client.rest.post<APIMessageSearchResponse>(Routes.searchMessages(), {
    body: toMessageSearchBody(options),
    auth: true,
  });
  return toMessageSearchResponse(data);
}

export function fetchEmojiSource(
  client: Client,
  emojiId: string,
): Promise<import('@fluxerjs/types').APIExpressionSourceGuild> {
  return client.rest.get<import('@fluxerjs/types').APIExpressionSourceGuild>(
    Routes.emojiSource(emojiId),
    { auth: true },
  );
}

export function fetchStickerSource(
  client: Client,
  stickerId: string,
): Promise<import('@fluxerjs/types').APIExpressionSourceGuild> {
  return client.rest.get<import('@fluxerjs/types').APIExpressionSourceGuild>(
    Routes.stickerSource(stickerId),
    { auth: true },
  );
}

export function fetchDiscoveryCategories(
  client: Client,
): Promise<import('@fluxerjs/types').APIDiscoveryCategory[]> {
  return client.rest.get<import('@fluxerjs/types').APIDiscoveryCategory[]>(
    Routes.discoveryCategories(),
    { auth: true },
  );
}

export function searchDiscoveryGuilds(
  client: Client,
  options: import('@fluxerjs/types').APIDiscoveryGuildSearchOptions = {},
): Promise<import('@fluxerjs/types').APIDiscoveryGuildList> {
  const params = new URLSearchParams();
  if (options.query !== undefined) params.set('query', options.query);
  if (options.category !== undefined) params.set('category', String(options.category));
  if (options.language !== undefined) params.set('language', options.language);
  if (options.tag !== undefined) params.set('tag', options.tag);
  if (options.sort_by !== undefined) params.set('sort_by', options.sort_by);
  if (options.limit !== undefined) params.set('limit', String(options.limit));
  if (options.offset !== undefined) params.set('offset', String(options.offset));
  const qs = params.toString();
  return client.rest.get<import('@fluxerjs/types').APIDiscoveryGuildList>(
    qs ? `${Routes.discoveryGuilds()}?${qs}` : Routes.discoveryGuilds(),
    { auth: true },
  );
}

export function fetchExperiments(
  client: Client,
): Promise<import('@fluxerjs/types').APIExperimentAssignments> {
  return client.rest.get<import('@fluxerjs/types').APIExperimentAssignments>(Routes.experiments(), {
    auth: true,
  });
}

export function refreshAttachmentUrls(
  client: Client,
  attachmentUrls: string[],
): Promise<import('@fluxerjs/types').APIRefreshAttachmentUrlsResponse> {
  return client.rest.post<import('@fluxerjs/types').APIRefreshAttachmentUrlsResponse>(
    Routes.attachmentsRefreshUrls(),
    { body: { attachment_urls: attachmentUrls }, auth: true },
  );
}

export function fetchInstanceBadges(
  client: Client,
  options: { ids?: string; after?: string; limit?: number; version?: string } = {},
): Promise<import('@fluxerjs/types').APIInstanceBadges> {
  const params = new URLSearchParams();
  if (options.ids !== undefined) params.set('ids', options.ids);
  if (options.after !== undefined) params.set('after', options.after);
  if (options.limit !== undefined) params.set('limit', String(options.limit));
  if (options.version !== undefined) params.set('version', options.version);
  const qs = params.toString();
  return client.rest.get<import('@fluxerjs/types').APIInstanceBadges>(
    qs ? `${Routes.instanceBadges()}?${qs}` : Routes.instanceBadges(),
    { auth: false },
  );
}

export function fetchChannelPostData(
  client: Client,
  channelId: string,
  threadIds: string[],
): Promise<import('@fluxerjs/types').APIThreadPostDataResponse> {
  return client.rest.post<import('@fluxerjs/types').APIThreadPostDataResponse>(
    Routes.channelPostData(channelId),
    { body: { thread_ids: threadIds }, auth: true },
  );
}

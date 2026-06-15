import {
  Agent,
  type AgentOptions,
  type SDKAgent,
} from '@cursor/sdk';
import type { OpenBotState, Storage } from '@meetopenbot/plugin-sdk';
import {
  buildModelSelection,
  type CursorPluginConfig,
} from './config.js';
import { formatCursorError } from './format.js';
import { persistCursorState, readPersistedState } from './state.js';

export class StaleAgentSessionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StaleAgentSessionError';
  }
}

export interface CursorSessionHandle {
  agent: SDKAgent;
  sessionKey: string;
  wasResumed: boolean;
}

const sessionCache = new Map<string, CursorSessionHandle>();

const buildSessionKey = (state: OpenBotState): string =>
  state.threadId ? `${state.channelId}:${state.threadId}` : state.channelId;

const buildAgentOptions = (config: CursorPluginConfig): AgentOptions => {
  const options: AgentOptions = {
    apiKey: config.apiKey!,
    model: buildModelSelection(config),
    ...(config.mode ? { mode: config.mode } : {}),
  };

  if (config.runtime === 'cloud') {
    options.cloud = {
      ...(config.repoUrl
        ? {
            repos: [
              {
                url: config.repoUrl,
                ...(config.startingRef ? { startingRef: config.startingRef } : {}),
              },
            ],
          }
        : {}),
      autoCreatePR: config.autoCreatePR,
      workOnCurrentBranch: config.workOnCurrentBranch,
    };
  } else {
    options.local = {
      cwd: config.cwd || process.cwd(),
      ...(config.settingSources ? { settingSources: config.settingSources } : {}),
      ...(config.sandbox ? { sandboxOptions: { enabled: true } } : {}),
      ...(config.autoReview ? { autoReview: true } : {}),
    };
  }

  return options;
};

const resumeOptions = (config: CursorPluginConfig): Partial<AgentOptions> => ({
  apiKey: config.apiKey!,
  model: buildModelSelection(config),
  ...(config.mode ? { mode: config.mode } : {}),
});

const createAgent = async (config: CursorPluginConfig): Promise<SDKAgent> =>
  Agent.create(buildAgentOptions(config));

const resumeAgent = async (
  cursorAgentId: string,
  config: CursorPluginConfig,
): Promise<SDKAgent> => Agent.resume(cursorAgentId, resumeOptions(config));

export const getOrCreateCursorAgent = async (args: {
  config: CursorPluginConfig;
  state: OpenBotState;
  storage: Storage;
  forceNew?: boolean;
}): Promise<CursorSessionHandle> => {
  const { config, state, storage, forceNew } = args;
  const sessionKey = buildSessionKey(state);

  if (forceNew) {
    const cached = sessionCache.get(sessionKey);
    if (cached) {
      try {
        await cached.agent[Symbol.asyncDispose]();
      } catch (e) {
        console.warn(`[cursor-plugin] Failed to dispose cached agent:`, e);
      }
      sessionCache.delete(sessionKey);
    }
    await persistCursorState(state, storage, { cursorAgentId: undefined });
  } else {
    const cached = sessionCache.get(sessionKey);
    if (cached) return cached;
  }

  const persisted = forceNew ? {} : readPersistedState(state);
  let agent: SDKAgent | undefined;
  let wasResumed = false;

  if (persisted.cursorAgentId) {
    try {
      agent = await resumeAgent(persisted.cursorAgentId, config);
      wasResumed = true;
    } catch (error) {
      console.warn(
        `[cursor-plugin] Failed to resume ${persisted.cursorAgentId}: ${formatCursorError(error)}`,
      );
    }
  }

  if (!agent) {
    agent = await createAgent(config);
    wasResumed = false;
    if (agent.agentId !== persisted.cursorAgentId) {
      await persistCursorState(state, storage, { cursorAgentId: agent.agentId });
    }
  }

  const handle: CursorSessionHandle = { agent, sessionKey, wasResumed };
  sessionCache.set(sessionKey, handle);
  return handle;
};

export const disposeCursorAgent = async (sessionKey: string): Promise<void> => {
  const cached = sessionCache.get(sessionKey);
  if (!cached) return;
  await cached.agent[Symbol.asyncDispose]();
  sessionCache.delete(sessionKey);
};

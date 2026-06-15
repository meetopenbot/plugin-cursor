import type { OpenBotState, Storage } from '@meetopenbot/plugin-sdk';

export interface PersistedCursorState {
  cursorAgentId?: string;
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export const readPersistedState = (state: OpenBotState): PersistedCursorState => {
  const source = state.threadId ? state.threadDetails?.state : state.channelDetails?.state;
  const record = asRecord(source);
  return typeof record.cursorAgentId === 'string'
    ? { cursorAgentId: record.cursorAgentId }
    : {};
};

export const persistCursorState = async (
  state: OpenBotState,
  storage: Storage,
  patch: PersistedCursorState,
): Promise<void> => {
  if (state.threadId) {
    await storage.patchThreadState({
      channelId: state.channelId,
      threadId: state.threadId,
      state: patch,
    });
    return;
  }
  await storage.patchChannelState({ channelId: state.channelId, state: patch });
};

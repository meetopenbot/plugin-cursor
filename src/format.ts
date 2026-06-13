import { CursorSdkError } from '@cursor/sdk';
import type { SDKMessage } from '@cursor/sdk';
import type { CursorPluginConfig } from './config.js';

export interface CursorStreamState {
  assistantText: string;
}

export const createStreamState = (): CursorStreamState => ({
  assistantText: '',
});

const truncate = (text: string, max = 80): string =>
  text.length > max ? `${text.slice(0, max - 3)}…` : text;

const quoteDetail = (detail: string): string =>
  detail.includes('`') ? `"${detail}"` : `\`${detail}\``;

const strArg = (args: unknown, ...keys: string[]): string | undefined => {
  if (!args || typeof args !== 'object') return undefined;
  const record = args as Record<string, unknown>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return undefined;
};

const formatToolDetail = (toolName: string, args: unknown): string | undefined => {
  switch (toolName) {
    case 'Shell':
    case 'shell': {
      const command = strArg(args, 'command');
      return command ? truncate(command.replace(/\s+/g, ' ')) : undefined;
    }
    case 'Read':
    case 'read': {
      const path = strArg(args, 'path', 'target_file', 'file_path');
      return path ? truncate(path, 120) : undefined;
    }
    case 'Write':
    case 'write':
    case 'Edit':
    case 'edit':
    case 'StrReplace':
    case 'strReplace': {
      const path = strArg(args, 'path', 'target_file', 'file_path');
      return path ? truncate(path, 120) : undefined;
    }
    case 'Grep':
    case 'grep': {
      const pattern = strArg(args, 'pattern');
      const path = strArg(args, 'path') ?? '.';
      if (!pattern) return undefined;
      return `${truncate(pattern)} in ${truncate(path, 60)}`;
    }
    case 'Glob':
    case 'glob':
    case 'GlobFileSearch':
    case 'globFileSearch': {
      const pattern = strArg(args, 'glob_pattern', 'pattern');
      return pattern ? truncate(pattern) : undefined;
    }
    case 'LS':
    case 'ls':
    case 'ListDir':
    case 'listDir': {
      const path = strArg(args, 'path', 'target_directory') ?? '.';
      return truncate(path, 120);
    }
    default:
      return undefined;
  }
};

const formatToolStart = (toolName: string, args: unknown): string => {
  const detail = formatToolDetail(toolName, args);
  if (detail) return `Running **${toolName}** (${quoteDetail(detail)})…`;
  return `Running **${toolName}**…`;
};

const formatCloudStatus = (
  status: string,
  message?: string,
  config?: CursorPluginConfig,
): string | undefined => {
  const isCloud = config?.runtime === 'cloud';
  switch (status) {
    case 'CREATING':
      return isCloud ? 'Starting cloud agent…' : 'Starting local agent…';
    case 'RUNNING':
      return message ? truncate(message) : undefined;
    case 'ERROR':
      return message
        ? `**Cursor error:** ${message}`
        : isCloud
          ? '**Cursor error:** Cloud run failed.'
          : '**Cursor error:** Local run failed.';
    case 'CANCELLED':
      return isCloud ? 'Cloud run cancelled.' : 'Local run cancelled.';
    case 'EXPIRED':
      return isCloud ? 'Cloud run expired.' : 'Local run expired.';
    case 'FINISHED':
      return undefined;
    default:
      return message ? truncate(message) : undefined;
  }
};

/** Map Cursor SDK stream events to user-visible output chunks. */
export const formatCursorEvent = (
  event: SDKMessage,
  state: CursorStreamState,
  config?: CursorPluginConfig,
): string | undefined => {
  switch (event.type) {
    case 'assistant': {
      const text = event.message.content
        .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
        .map((block) => block.text)
        .join('');
      if (text) state.assistantText += text;
      return undefined;
    }

    case 'tool_call': {
      if (event.status === 'running') {
        return formatToolStart(event.name, event.args);
      }
      if (event.status === 'error') {
        const details = JSON.stringify(event);
        return `Tool **${event.name}** failed. Details: \`${details}\``;
      }
      return undefined;
    }

    case 'status': {
      if (event.status === 'ERROR') {
        const details = JSON.stringify(event);
        const isCloud = config?.runtime === 'cloud';
        const prefix = isCloud ? 'Cloud run failed' : 'Local run failed';
        return `**Cursor error:** ${prefix}. Event details: \`${details}\``;
      }
      return formatCloudStatus(event.status, event.message, config);
    }

    case 'task': {
      if (!event.text?.trim()) return undefined;
      return truncate(event.text);
    }

    default:
      return undefined;
  }
};

export const formatCursorError = (error: unknown): string => {
  if (error instanceof CursorSdkError) {
    const parts = [error.message];
    if (error.requestId) parts.push(`(requestId: ${error.requestId})`);
    const helpUrl = (error as CursorSdkError & { helpUrl?: string }).helpUrl;
    if (helpUrl) parts.push(`See ${helpUrl}`);
    return parts.join(' ');
  }
  if (error instanceof Error) {
    const extra = { ...error } as Record<string, any>;
    if (Object.keys(extra).length > 0) {
      return `${error.message} (details: ${JSON.stringify(extra)})`;
    }
    return error.message;
  }
  try {
    return typeof error === 'object' && error !== null
      ? JSON.stringify(error)
      : String(error);
  } catch {
    return String(error);
  }
};

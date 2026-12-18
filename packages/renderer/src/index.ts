import { PROTOCOL_VERSION } from '@gitprint/protocol';

export const SUPPORTED_THEMES = ['github', 'swiss', 'terminal'] as const;

export type ThemeName = (typeof SUPPORTED_THEMES)[number];

export const RENDERER_PROTOCOL_VERSION = PROTOCOL_VERSION;

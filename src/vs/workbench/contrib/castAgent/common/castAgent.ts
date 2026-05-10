/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Event } from '../../../../base/common/event.js';
import { createDecorator } from '../../../../platform/instantiation/common/instantiation.js';

export const ICastAgentService = createDecorator<ICastAgentService>('castAgentService');

export type CastAgentState = 'idle' | 'running' | 'working' | 'done' | 'awaiting-input' | 'error';

export interface ICastAgentEvent {
	v: number;
	agent: string;
	event: string;
	session_id?: string;
	cwd?: string;
	project?: string;
	query?: string;
	response?: string;
	transcript_path?: string;
	tool_name?: string;
	summary?: string;
	[key: string]: unknown;
}

export type CastAgentKind =
	| 'claude-code'
	| 'aider'
	| 'cursor-agent'
	| 'codex'
	| 'gemini'
	| 'openinterpreter'
	| 'swe-agent'
	| 'openhands'
	| 'devin'
	| 'continue'
	| 'goose'
	| 'custom';

export interface ICastAgentDefinition {
	readonly kind: CastAgentKind;
	readonly label: string;
	readonly emoji: string;
	readonly color: string;
	readonly cliPattern: RegExp;
	/**
	 * Optional brand mark — when present, the sidebar renders this vector
	 * in place of the emoji and keeps it through user emoji overrides
	 * (the emoji becomes the toast/notification prefix only).
	 * Defaults to a `0 0 16 16` viewBox; override per-brand for non-square
	 * stocks (most simple-icons brand marks are `0 0 24 24`).
	 */
	readonly svgPath?: string;
	readonly svgViewBox?: string;
}

export interface ICastAgent {
	terminalInstanceId: number;
	kind: CastAgentKind;
	label: string;
	emoji: string;
	color: string;
	name: string;
	state: CastAgentState;
	command: string;
	startedAt: number;
	finishedAt: number | undefined;
	durationMs: number;
	exitCode: number | undefined;
	totalRunMs: number;
	notifyOnDone: boolean;
	turnStartedAt: number | undefined;
	lastQuery: string | undefined;
	lastResponse: string | undefined;
	currentTool: string | undefined;
	turns: number;
	svgPath: string | undefined;
	svgViewBox: string | undefined;
	/**
	 * Most recent session_id observed in events.jsonl for this terminal.
	 * When it changes (the user re-ran `claude` in the same terminal) we
	 * evict the stale routing anchor so concurrent-session checks stay
	 * accurate.
	 */
	currentSessionId: string | undefined;
}

export interface ICastAgentChangeEvent {
	readonly agent: ICastAgent;
	readonly reason: 'created' | 'state' | 'updated' | 'removed';
}

export interface ICastAgentCharacterUpdate {
	readonly name?: string;
	readonly color?: string;
	readonly emoji?: string;
}

export interface ICastAgentService {
	readonly _serviceBrand: undefined;

	readonly onDidChangeAgents: Event<ICastAgentChangeEvent>;
	readonly onDidChangeActiveAgent: Event<number | undefined>;

	readonly activeAgentTerminalId: number | undefined;

	getAgents(): ReadonlyArray<ICastAgent>;
	getAgentForTerminal(terminalInstanceId: number): ICastAgent | undefined;
	renameAgent(terminalInstanceId: number, name: string): void;
	setColor(terminalInstanceId: number, color: string): void;
	setEmoji(terminalInstanceId: number, emoji: string): void;
	setCharacter(terminalInstanceId: number, update: ICastAgentCharacterUpdate): void;
	markTerminalAsAgent(terminalInstanceId: number, kind?: CastAgentKind): void;
	unmarkTerminal(terminalInstanceId: number): void;
	handleAgentEvent(terminalInstanceId: number, event: ICastAgentEvent): void;
}

/**
 * Fallback palette used when multiple agents of the same kind are detected.
 * The first agent of a kind keeps the kind's default color/emoji; subsequent
 * agents rotate through this palette so every session is visually distinct.
 */
export const CHARACTER_ROTATION: ReadonlyArray<{ color: string; emoji: string }> = [
	// allow-any-unicode-next-line
	{ color: '#7c3aed', emoji: '🟣' },
	// allow-any-unicode-next-line
	{ color: '#3a82f7', emoji: '🔵' },
	// allow-any-unicode-next-line
	{ color: '#3fb950', emoji: '🟢' },
	// allow-any-unicode-next-line
	{ color: '#d29922', emoji: '🟡' },
	// allow-any-unicode-next-line
	{ color: '#ec4899', emoji: '🩷' },
	// allow-any-unicode-next-line
	{ color: '#06b6d4', emoji: '🩵' },
	// allow-any-unicode-next-line
	{ color: '#f97316', emoji: '🟠' },
	// allow-any-unicode-next-line
	{ color: '#a855f7', emoji: '🟪' },
];

/** Parses an OSC 777 ;notify;<title>;<body> payload into our agent event shape. */
export function parseOsc777Notify(data: string): { title: string; body: string } | undefined {
	const idx = data.indexOf(';');
	if (idx < 0) {
		return undefined;
	}
	const kind = data.slice(0, idx);
	if (kind !== 'notify') {
		return undefined;
	}
	const rest = data.slice(idx + 1);
	const sepIdx = rest.indexOf(';');
	if (sepIdx < 0) {
		return { title: rest, body: '' };
	}
	return { title: rest.slice(0, sepIdx), body: rest.slice(sepIdx + 1) };
}

export const CAST_AGENT_VIEW_ID = 'workbench.view.castAgent.agents';
export const CAST_AGENT_VIEW_CONTAINER_ID = 'workbench.view.castAgent';

/** Claude brand mark (Bootstrap Icons, MIT licensed) — 16x16 viewBox path. */
const CLAUDE_SVG_PATH = 'm3.127 10.604 3.135-1.76.053-.153-.053-.085H6.11l-.525-.032-1.791-.048-1.554-.065-1.505-.08-.38-.081L0 7.832l.036-.234.32-.214.455.04 1.009.069 1.513.105 1.097.064 1.626.17h.259l.036-.105-.089-.065-.068-.064-1.566-1.062-1.695-1.121-.887-.646-.48-.327-.243-.306-.104-.67.435-.48.585.04.15.04.593.456 1.267.981 1.654 1.218.242.202.097-.068.012-.049-.109-.181-.9-1.626-.96-1.655-.428-.686-.113-.411a2 2 0 0 1-.068-.484l.496-.674L4.446 0l.662.089.279.242.411.94.666 1.48 1.033 2.014.302.597.162.553.06.17h.105v-.097l.085-1.134.157-1.392.154-1.792.052-.504.25-.605.497-.327.387.186.319.456-.045.294-.19 1.23-.37 1.93-.243 1.29h.142l.161-.16.654-.868 1.097-1.372.484-.545.565-.601.363-.287h.686l.505.751-.226.775-.707.895-.585.759-.839 1.13-.524.904.048.072.125-.012 1.897-.403 1.024-.186 1.223-.21.553.258.06.263-.218.536-1.307.323-1.533.307-2.284.54-.028.02.032.04 1.029.098.44.024h1.077l2.005.15.525.346.315.424-.053.323-.807.411-3.631-.863-.872-.218h-.12v.073l.726.71 1.331 1.202 1.667 1.55.084.383-.214.302-.226-.032-1.464-1.101-.565-.497-1.28-1.077h-.084v.113l.295.432 1.557 2.34.08.718-.112.234-.404.141-.444-.08-.911-1.28-.94-1.44-.759-1.291-.093.053-.448 4.821-.21.246-.484.186-.403-.307-.214-.496.214-.98.258-1.28.21-1.016.19-1.263.112-.42-.008-.028-.092.012-.953 1.307-1.448 1.957-1.146 1.227-.274.109-.477-.247.045-.44.266-.39 1.586-2.018.956-1.25.617-.723-.004-.105h-.036l-4.212 2.736-.75.096-.324-.302.04-.496.154-.162 1.267-.871z';

// Brand marks below are sourced from Simple Icons (CC0). Each company's logo
// remains a trademark of its owner; the marks are used here purely to
// identify the third-party agent CLI running in a terminal.
const SIMPLE_ICONS_VIEWBOX = '0 0 24 24';

const OPENAI_SVG_PATH = 'M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z';

const CURSOR_SVG_PATH = 'M11.503.131 1.891 5.678a.84.84 0 0 0-.42.726v11.188c0 .3.162.575.42.724l9.609 5.55a1 1 0 0 0 .998 0l9.61-5.55a.84.84 0 0 0 .42-.724V6.404a.84.84 0 0 0-.42-.726L12.497.131a1.01 1.01 0 0 0-.996 0M2.657 6.338h18.55c.263 0 .43.287.297.515L12.23 22.918c-.062.107-.229.064-.229-.06V12.335a.59.59 0 0 0-.295-.51l-9.11-5.257c-.109-.063-.064-.23.061-.23';

const GEMINI_SVG_PATH = 'M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81';

export const AGENT_DEFINITIONS: ReadonlyArray<ICastAgentDefinition> = [
	// allow-any-unicode-next-line
	{ kind: 'claude-code', label: 'Claude', emoji: '🟠', color: '#cc7755', cliPattern: /^(claude|claude-code)\b/, svgPath: CLAUDE_SVG_PATH },
	// allow-any-unicode-next-line
	{ kind: 'cursor-agent', label: 'Cursor', emoji: '🔷', color: '#3a82f7', cliPattern: /^cursor-agent\b/, svgPath: CURSOR_SVG_PATH, svgViewBox: SIMPLE_ICONS_VIEWBOX },
	// allow-any-unicode-next-line
	{ kind: 'aider', label: 'aider', emoji: '🤖', color: '#888888', cliPattern: /^(aider|python\s+-m\s+aider)\b/ },
	// allow-any-unicode-next-line
	{ kind: 'codex', label: 'Codex', emoji: '⚫', color: '#222222', cliPattern: /^codex\b/, svgPath: OPENAI_SVG_PATH, svgViewBox: SIMPLE_ICONS_VIEWBOX },
	// allow-any-unicode-next-line
	{ kind: 'gemini', label: 'Gemini', emoji: '🔶', color: '#ff9900', cliPattern: /^gemini\b/, svgPath: GEMINI_SVG_PATH, svgViewBox: SIMPLE_ICONS_VIEWBOX },
	// allow-any-unicode-next-line
	{ kind: 'openinterpreter', label: 'Interpreter', emoji: '🟢', color: '#3ddc97', cliPattern: /^interpreter\b/ },
	// allow-any-unicode-next-line
	{ kind: 'swe-agent', label: 'SWE', emoji: '🛠', color: '#e0a458', cliPattern: /^(swe-agent|python\s+-m\s+sweagent)\b/ },
	// allow-any-unicode-next-line
	{ kind: 'openhands', label: 'OpenHands', emoji: '🤲', color: '#8a4fff', cliPattern: /^openhands\b/ },
	// allow-any-unicode-next-line
	{ kind: 'devin', label: 'Devin', emoji: '💼', color: '#5b6dd2', cliPattern: /^devin\b/ },
	// allow-any-unicode-next-line
	{ kind: 'continue', label: 'Continue', emoji: '↪️', color: '#4a90e2', cliPattern: /^continue\b/ },
	// allow-any-unicode-next-line
	{ kind: 'goose', label: 'Goose', emoji: '🦢', color: '#c0c0c0', cliPattern: /^goose\b/ },
];

export function detectAgentKind(command: string): ICastAgentDefinition | undefined {
	const trimmed = command.trim();
	if (!trimmed) {
		return undefined;
	}
	for (const def of AGENT_DEFINITIONS) {
		if (def.cliPattern.test(trimmed)) {
			return def;
		}
	}
	return undefined;
}

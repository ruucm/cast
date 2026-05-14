/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as dom from '../../../../base/browser/dom.js';
import { VSBuffer } from '../../../../base/common/buffer.js';
import { Emitter, Event } from '../../../../base/common/event.js';
import { mainWindow } from '../../../../base/browser/window.js';
import { Disposable, DisposableMap, IDisposable, MutableDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { URI } from '../../../../base/common/uri.js';
import { IFileService } from '../../../../platform/files/common/files.js';
import { FocusMode } from '../../../../platform/native/common/native.js';
import { INotificationService, Severity } from '../../../../platform/notification/common/notification.js';
import { ICommandDetectionCapability, ITerminalCommand, TerminalCapability } from '../../../../platform/terminal/common/capabilities/capabilities.js';
import { ITerminalLogService } from '../../../../platform/terminal/common/terminal.js';
import { IHostService } from '../../../services/host/browser/host.js';
import { IPathService } from '../../../services/path/common/pathService.js';
import { ITerminalInstance, ITerminalService } from '../../terminal/browser/terminal.js';
import {
	AGENT_DEFINITIONS,
	CHARACTER_ROTATION,
	CastAgentKind,
	ICastAgent,
	ICastAgentChangeEvent,
	ICastAgentCharacterUpdate,
	ICastAgentEvent,
	ICastAgentService,
	detectAgentKind,
} from '../common/castAgent.js';

export class CastAgentService extends Disposable implements ICastAgentService {
	declare readonly _serviceBrand: undefined;

	private readonly _agents = new Map<number, ICastAgent>();
	private readonly _terminalSubscriptions = this._register(new DisposableMap<number>());

	/**
	 * Stable anchor for hook events from `~/.cast/events.jsonl`. Once a
	 * session_id has been routed to a terminal we keep using that terminal
	 * even if the hook reports a different cwd later (e.g. the user `cd`s
	 * mid-session). Cleared when the terminal is disposed.
	 */
	private readonly _sessionToTerminal = new Map<string, number>();

	private readonly _onDidChangeAgents = this._register(new Emitter<ICastAgentChangeEvent>());
	readonly onDidChangeAgents: Event<ICastAgentChangeEvent> = this._onDidChangeAgents.event;

	private readonly _onDidChangeActiveAgent = this._register(new Emitter<number | undefined>());
	readonly onDidChangeActiveAgent: Event<number | undefined> = this._onDidChangeActiveAgent.event;

	private _activeAgentTerminalId: number | undefined;

	private _eventsLineCount = 0;
	private _heartbeatTimer: number | undefined;

	constructor(
		@ITerminalService private readonly _terminalService: ITerminalService,
		@INotificationService private readonly _notificationService: INotificationService,
		@ITerminalLogService private readonly _logService: ITerminalLogService,
		@IFileService private readonly _fileService: IFileService,
		@IPathService private readonly _pathService: IPathService,
		@IHostService private readonly _hostService: IHostService,
	) {
		super();

		for (const instance of this._terminalService.instances) {
			this._attachToInstance(instance);
		}
		this._register(this._terminalService.onDidCreateInstance(instance => this._attachToInstance(instance)));
		this._register(this._terminalService.onDidDisposeInstance(instance => this._detachFromInstance(instance)));

		this._activeAgentTerminalId = this._terminalService.activeInstance?.instanceId;
		this._register(this._terminalService.onDidChangeActiveInstance(instance => this._setActive(instance?.instanceId)));
		this._register(this._terminalService.onDidFocusInstance(instance => this._setActive(instance.instanceId)));

		void this._startEventsFileWatcher();
	}

	get activeAgentTerminalId(): number | undefined {
		return this._activeAgentTerminalId;
	}

	private _setActive(terminalInstanceId: number | undefined): void {
		if (this._activeAgentTerminalId === terminalInstanceId) {
			return;
		}
		this._activeAgentTerminalId = terminalInstanceId;
		this._onDidChangeActiveAgent.fire(terminalInstanceId);
	}

	private async _startEventsFileWatcher(): Promise<void> {
		try {
			const userHome = await this._pathService.userHome();
			const castDirUri = URI.joinPath(userHome, '.cast');
			const eventsUri = URI.joinPath(castDirUri, 'events.jsonl');
			const heartbeatUri = URI.joinPath(castDirUri, '.active');
			this._logService.info(`[CastAgent] file watcher starting castDir=${castDirUri.fsPath}`);

			// Ensure directory + events file exist.
			try {
				await this._fileService.createFolder(castDirUri).catch(() => { });
				const stat = await this._fileService.stat(eventsUri).catch(() => undefined);
				if (!stat) {
					await this._fileService.createFile(eventsUri, VSBuffer.fromString(''), { overwrite: false }).catch(() => { });
				}
			} catch (e) {
				this._logService.warn(`[CastAgent] failed to ensure events file: ${e}`);
			}

			// Baseline: skip lines that existed before Cast started.
			await this._readEventsFile(eventsUri, true);
			this._logService.info(`[CastAgent] baseline lineCount=${this._eventsLineCount}`);

			// Watch the directory (file-level watch is unreliable across file-system providers).
			this._register(this._fileService.watch(castDirUri, { recursive: false, excludes: [] }));
			this._register(this._fileService.onDidFilesChange(e => {
				if (e.contains(eventsUri)) {
					void this._readEventsFile(eventsUri, false);
				}
			}));

			// Heartbeat for hook-side osascript suppression.
			const writeHeartbeat = () => {
				void this._fileService.writeFile(heartbeatUri, VSBuffer.fromString(String(Date.now()))).catch(() => { });
			};
			writeHeartbeat();
			this._heartbeatTimer = mainWindow.setInterval(writeHeartbeat, 10_000);
			this._register(toDisposable(() => {
				if (this._heartbeatTimer !== undefined) {
					mainWindow.clearInterval(this._heartbeatTimer);
					this._heartbeatTimer = undefined;
				}
			}));
		} catch (err) {
			this._logService.error(`[CastAgent] _startEventsFileWatcher failed: ${err}`);
		}
	}

	private async _readEventsFile(uri: URI, baselineOnly: boolean): Promise<void> {
		try {
			const content = await this._fileService.readFile(uri);
			let lines = content.value.toString().split('\n');
			// Drop the trailing empty entry produced by a final \n so lineCount
			// matches the number of real data lines, not split positions.
			if (lines.length > 0 && lines[lines.length - 1] === '') {
				lines = lines.slice(0, -1);
			}
			if (baselineOnly) {
				this._eventsLineCount = lines.length;
				return;
			}
			for (let i = this._eventsLineCount; i < lines.length; i++) {
				const trimmed = lines[i].trim();
				if (!trimmed) {
					continue;
				}
				let payload: ICastAgentEvent;
				try {
					payload = JSON.parse(trimmed) as ICastAgentEvent;
				} catch {
					continue;
				}
				if (!payload || typeof payload.event !== 'string') {
					continue;
				}
				this._handleEventFromFile(payload);
			}
			this._eventsLineCount = lines.length;
		} catch (err) {
			this._logService.warn(`[CastAgent] readEventsFile failed: ${err}`);
		}
	}

	private _handleEventFromFile(payload: ICastAgentEvent): void {
		const instance = this._findInstanceForEvent(payload);
		if (!instance) {
			this._logService.info(`[CastAgent] events.jsonl event=${payload.event} cwd=${payload.cwd ?? '?'} no matching terminal — dropping`);
			return;
		}
		if (payload.session_id) {
			this._anchorSession(payload.session_id, instance.instanceId);
		}
		this.handleAgentEvent(instance.instanceId, payload);
	}

	/**
	 * Bind a session_id to a terminal. If that terminal was already anchored
	 * to a *different* session (e.g. the user re-ran `claude` after Ctrl+C
	 * in the same pane), drop the stale entry so the concurrent-session
	 * filter in `_isAnchoredToOtherSession` doesn't keep it alive forever.
	 */
	private _anchorSession(sessionId: string, terminalId: number): void {
		const agent = this._agents.get(terminalId);
		if (agent && agent.currentSessionId && agent.currentSessionId !== sessionId) {
			this._sessionToTerminal.delete(agent.currentSessionId);
		}
		this._sessionToTerminal.set(sessionId, terminalId);
		if (agent) {
			agent.currentSessionId = sessionId;
		}
	}

	/**
	 * Resolve a hook event to a terminal instance. Priority:
	 *   1. session_id anchor — once a session has been routed somewhere, keep
	 *      it there so a mid-session `cd` doesn't bounce the agent row.
	 *   2. cwd match, *excluding* terminals already owned by a different
	 *      live session. Tie-break on agent host + active focus so two
	 *      concurrent Claude sessions in the same cwd don't collapse onto
	 *      the same row.
	 *   3. No match → drop. The hook is from a `claude` session running
	 *      outside this Cast window (a separate Cast instance, plain
	 *      Terminal.app, etc.) and there is no safe row to route it to.
	 *      Falling back to the active or first agent would mis-attribute
	 *      another window's notifications to one of our rows.
	 */
	private _findInstanceForEvent(payload: ICastAgentEvent): ITerminalInstance | undefined {
		// 1) session_id anchor
		if (payload.session_id) {
			const prevId = this._sessionToTerminal.get(payload.session_id);
			if (prevId !== undefined) {
				const prev = this._terminalService.instances.find(i => i.instanceId === prevId);
				if (prev) {
					return prev;
				}
				this._sessionToTerminal.delete(payload.session_id);
			}
		}

		// 2) cwd match — exclude terminals owned by a different live session
		const targetCwd = this._normalizePath(payload.cwd);
		if (targetCwd) {
			const matches = this._terminalService.instances.filter(i =>
				this._terminalCwdMatches(i, targetCwd)
				&& !this._isAnchoredToOtherSession(i.instanceId, payload.session_id),
			);
			if (matches.length > 0) {
				return this._pickBestMatch(matches);
			}
		}

		// 3) external session — drop
		return undefined;
	}

	private _terminalCwdMatches(instance: ITerminalInstance, targetCwd: string): boolean {
		const cap = instance.capabilities.get(TerminalCapability.CommandDetection);
		if (this._normalizePath(cap?.cwd) === targetCwd) {
			return true;
		}
		const naive = instance.capabilities.get(TerminalCapability.NaiveCwdDetection);
		return this._normalizePath((naive as { cwd?: string } | undefined)?.cwd) === targetCwd;
	}

	/**
	 * `terminalId` is anchored to some session other than `ownSessionId`.
	 * Stale anchors (the agent has since moved on, or the agent was
	 * unmarked) are evicted opportunistically so they stop blocking new
	 * sessions in the same terminal.
	 */
	private _isAnchoredToOtherSession(terminalId: number, ownSessionId: string | undefined): boolean {
		let anchored = false;
		for (const [sid, tid] of this._sessionToTerminal) {
			if (tid !== terminalId || sid === ownSessionId) {
				continue;
			}
			const agent = this._agents.get(terminalId);
			const stale = !agent || (agent.currentSessionId !== undefined && agent.currentSessionId !== sid);
			if (stale) {
				this._sessionToTerminal.delete(sid);
				continue;
			}
			anchored = true;
		}
		return anchored;
	}

	/**
	 * Among cwd-matched terminals (already filtered for session conflicts),
	 * prefer agent hosts and break ties with the active terminal so the
	 * pane the user is actually looking at wins.
	 */
	private _pickBestMatch(matches: ReadonlyArray<ITerminalInstance>): ITerminalInstance {
		const activeId = this._terminalService.activeInstance?.instanceId;
		const agentMatches = matches.filter(m => this._agents.has(m.instanceId));
		if (agentMatches.length > 0) {
			if (activeId !== undefined) {
				const activeAgent = agentMatches.find(m => m.instanceId === activeId);
				if (activeAgent) {
					return activeAgent;
				}
			}
			return agentMatches[0];
		}
		if (activeId !== undefined) {
			const activeMatch = matches.find(m => m.instanceId === activeId);
			if (activeMatch) {
				return activeMatch;
			}
		}
		return matches[0];
	}

	private _normalizePath(value: string | undefined): string | undefined {
		if (!value) {
			return undefined;
		}
		return value.replace(/\/+$/, '');
	}

	getAgents(): ReadonlyArray<ICastAgent> {
		return Array.from(this._agents.values());
	}

	getAgentForTerminal(terminalInstanceId: number): ICastAgent | undefined {
		return this._agents.get(terminalInstanceId);
	}

	renameAgent(terminalInstanceId: number, name: string): void {
		const agent = this._agents.get(terminalInstanceId);
		if (!agent) {
			return;
		}
		agent.name = name;
		this._applyAgentTitle(agent);
		this._fireChange(agent, 'updated');
	}

	setColor(terminalInstanceId: number, color: string): void {
		const agent = this._agents.get(terminalInstanceId);
		if (!agent) {
			return;
		}
		agent.color = color;
		this._fireChange(agent, 'updated');
	}

	setEmoji(terminalInstanceId: number, emoji: string): void {
		const agent = this._agents.get(terminalInstanceId);
		if (!agent) {
			return;
		}
		// Brand SVG (Claude / Codex / Cursor / Gemini / …) stays as the
		// sidebar mark; the user-picked emoji becomes the toast prefix only.
		agent.emoji = emoji;
		this._applyAgentTitle(agent);
		this._fireChange(agent, 'updated');
	}

	setCharacter(terminalInstanceId: number, update: ICastAgentCharacterUpdate): void {
		const agent = this._agents.get(terminalInstanceId);
		if (!agent) {
			return;
		}
		if (update.name !== undefined) {
			agent.name = update.name;
		}
		if (update.color !== undefined) {
			agent.color = update.color;
		}
		if (update.emoji !== undefined) {
			agent.emoji = update.emoji;
		}
		this._applyAgentTitle(agent);
		this._fireChange(agent, 'updated');
	}

	markTerminalAsAgent(terminalInstanceId: number, kind: CastAgentKind = 'custom'): void {
		const instance = this._terminalService.instances.find(i => i.instanceId === terminalInstanceId);
		if (!instance) {
			return;
		}
		const definition = AGENT_DEFINITIONS.find(d => d.kind === kind);
		const label = definition?.label ?? 'Custom Agent';
		this._upsertAgent(instance, {
			kind,
			label,
			// allow-any-unicode-next-line
			emoji: definition?.emoji ?? '🎭',
			color: definition?.color ?? '#888888',
			command: '',
			source: 'manual',
			svgPath: definition?.svgPath,
			svgViewBox: definition?.svgViewBox,
		});
	}

	unmarkTerminal(terminalInstanceId: number): void {
		const agent = this._agents.get(terminalInstanceId);
		if (!agent) {
			return;
		}
		this._resetAgentTitle(terminalInstanceId);
		this._agents.delete(terminalInstanceId);
		this._onDidChangeAgents.fire({ agent, reason: 'removed' });
	}

	private _attachToInstance(instance: ITerminalInstance): void {
		const store = new MutableDisposable<IDisposable>();
		const subscribe = (cap: ICommandDetectionCapability) => {
			const disposables: IDisposable[] = [];
			disposables.push(cap.onCommandStarted(cmd => this._onCommandStarted(instance, cmd, cap)));
			disposables.push(cap.onCommandExecuted(cmd => this._onCommandStarted(instance, cmd, cap)));
			disposables.push(cap.onCommandFinished(cmd => this._onCommandFinished(instance, cmd)));
			store.value = { dispose: () => disposables.forEach(d => d.dispose()) };
			this._retroactiveDetect(instance, cap);
		};

		const existing = instance.capabilities.get(TerminalCapability.CommandDetection);
		if (existing) {
			subscribe(existing);
		}

		const onAdd = instance.capabilities.onDidAddCommandDetectionCapability(cap => subscribe(cap));
		this._terminalSubscriptions.set(instance.instanceId, {
			dispose: () => {
				onAdd.dispose();
				store.dispose();
			},
		});
	}

	private _retroactiveDetect(instance: ITerminalInstance, cap: ICommandDetectionCapability): void {
		const candidates: string[] = [];
		if (cap.executingCommand) {
			candidates.push(cap.executingCommand);
		}
		if (cap.executingCommandObject?.command) {
			candidates.push(cap.executingCommandObject.command);
		}
		const lastCommands = cap.commands.slice(-3).reverse();
		for (const cmd of lastCommands) {
			if (cmd.command) {
				candidates.push(cmd.command);
			}
		}
		this._logService.info(`[CastAgent] retroactive scan terminal=${instance.instanceId} candidates=${JSON.stringify(candidates)}`);
		for (const candidate of candidates) {
			const detection = detectAgentKind(candidate.trim());
			if (detection) {
				this._upsertAgent(instance, {
					kind: detection.kind,
					label: detection.label,
					emoji: detection.emoji,
					color: detection.color,
					command: candidate.trim(),
					source: 'auto',
					svgPath: detection.svgPath,
					svgViewBox: detection.svgViewBox,
				});
				return;
			}
		}
	}

	private _detachFromInstance(instance: ITerminalInstance): void {
		this._terminalSubscriptions.deleteAndDispose(instance.instanceId);
		const agent = this._agents.get(instance.instanceId);
		if (agent) {
			this._agents.delete(instance.instanceId);
			this._onDidChangeAgents.fire({ agent, reason: 'removed' });
		}
		for (const [sessionId, terminalId] of this._sessionToTerminal) {
			if (terminalId === instance.instanceId) {
				this._sessionToTerminal.delete(sessionId);
			}
		}
	}

	private _onCommandStarted(instance: ITerminalInstance, cmd: ITerminalCommand, cap?: ICommandDetectionCapability): void {
		const commandLine = (cmd.command || cap?.executingCommand || cap?.executingCommandObject?.command || '').trim();
		this._logService.info(`[CastAgent] command event terminal=${instance.instanceId} commandLine="${commandLine}"`);
		if (!commandLine) {
			return;
		}
		const detection = detectAgentKind(commandLine);
		const existingAgent = this._agents.get(instance.instanceId);

		if (detection) {
			this._upsertAgent(instance, {
				kind: detection.kind,
				label: detection.label,
				emoji: detection.emoji,
				color: detection.color,
				command: commandLine,
				source: 'auto',
				svgPath: detection.svgPath,
				svgViewBox: detection.svgViewBox,
			});
		} else if (existingAgent) {
			existingAgent.state = 'running';
			existingAgent.command = commandLine;
			existingAgent.startedAt = Date.now();
			existingAgent.finishedAt = undefined;
			existingAgent.exitCode = undefined;
			this._fireChange(existingAgent, 'state');
		}
	}

	private _onCommandFinished(instance: ITerminalInstance, cmd: ITerminalCommand): void {
		const agent = this._agents.get(instance.instanceId);
		if (!agent) {
			return;
		}
		const exitCode = cmd.exitCode ?? 0;
		const duration = cmd.duration ?? (Date.now() - agent.startedAt);
		agent.state = exitCode === 0 ? 'done' : 'error';
		agent.exitCode = exitCode;
		agent.finishedAt = Date.now();
		agent.durationMs = duration;
		agent.totalRunMs += duration;
		this._fireChange(agent, 'state');
		this._maybeNotify(instance, agent);
	}

	private _upsertAgent(
		instance: ITerminalInstance,
		input: {
			kind: CastAgentKind;
			label: string;
			emoji: string;
			color: string;
			command: string;
			source: 'auto' | 'manual';
			svgPath?: string;
			svgViewBox?: string;
		}
	): void {
		const existing = this._agents.get(instance.instanceId);
		const now = Date.now();
		if (existing) {
			// Same kind re-detected (e.g. user re-runs `claude` in the same terminal).
			// Preserve the user's character — name/color/emoji/svg shouldn't reset.
			if (existing.kind === input.kind) {
				existing.command = input.command || existing.command;
				existing.state = 'running';
				existing.startedAt = now;
				existing.finishedAt = undefined;
				existing.exitCode = undefined;
				this._fireChange(existing, 'updated');
				return;
			}
			// Different kind in the same terminal — refresh defaults but rotate
			// against any siblings to stay visually distinct.
			const rotated = this._pickRotatedCharacter(input.kind, input.color, input.emoji, instance.instanceId);
			existing.kind = input.kind;
			existing.label = input.label;
			existing.emoji = rotated.emoji;
			existing.color = rotated.color;
			existing.name = rotated.name ?? input.label;
			existing.svgPath = rotated.useSvg ? input.svgPath : undefined;
			existing.svgViewBox = rotated.useSvg ? input.svgViewBox : undefined;
			existing.command = input.command || existing.command;
			existing.state = 'running';
			existing.startedAt = now;
			existing.finishedAt = undefined;
			existing.exitCode = undefined;
			this._applyAgentTitle(existing);
			this._fireChange(existing, 'updated');
			return;
		}
		const rotated = this._pickRotatedCharacter(input.kind, input.color, input.emoji, instance.instanceId);
		const agent: ICastAgent = {
			terminalInstanceId: instance.instanceId,
			kind: input.kind,
			label: input.label,
			emoji: rotated.emoji,
			color: rotated.color,
			name: rotated.name ?? input.label,
			state: 'running',
			command: input.command,
			startedAt: now,
			finishedAt: undefined,
			durationMs: 0,
			exitCode: undefined,
			totalRunMs: 0,
			notifyOnDone: true,
			turnStartedAt: undefined,
			lastQuery: undefined,
			lastResponse: undefined,
			currentTool: undefined,
			turns: 0,
			svgPath: rotated.useSvg ? input.svgPath : undefined,
			svgViewBox: rotated.useSvg ? input.svgViewBox : undefined,
			currentSessionId: undefined,
		};
		this._agents.set(instance.instanceId, agent);
		this._applyAgentTitle(agent);
		this._onDidChangeAgents.fire({ agent, reason: 'created' });
		this._logService.info(`[CastAgent] Detected ${input.kind} (${input.source}) in terminal ${instance.instanceId}: ${input.command}`);
	}

	/**
	 * First agent of a kind keeps the kind defaults; siblings rotate through
	 * CHARACTER_ROTATION so each session is visually distinct. The kind's SVG
	 * mark is kept (tinted via the rotated color through currentColor) so
	 * Claude sessions still read as "Claude" at a glance.
	 */
	private _pickRotatedCharacter(
		kind: CastAgentKind,
		defaultColor: string,
		defaultEmoji: string,
		excludeInstanceId: number,
	): { color: string; emoji: string; name?: string; useSvg: boolean } {
		const siblings = Array.from(this._agents.values())
			.filter(a => a.kind === kind && a.terminalInstanceId !== excludeInstanceId);
		if (siblings.length === 0) {
			return { color: defaultColor, emoji: defaultEmoji, useSvg: true };
		}
		const def = AGENT_DEFINITIONS.find(d => d.kind === kind);
		const baseLabel = def?.label ?? kind;
		const slot = CHARACTER_ROTATION[(siblings.length - 1) % CHARACTER_ROTATION.length];
		return {
			color: slot.color,
			emoji: slot.emoji,
			name: `${baseLabel} ${siblings.length + 1}`,
			useSvg: true,
		};
	}

	private _maybeNotify(instance: ITerminalInstance, agent: ICastAgent): void {
		if (!agent.notifyOnDone) {
			return;
		}
		const windowFocused = dom.getActiveWindow().document.hasFocus();
		const terminalVisible = instance.isVisible;
		if (windowFocused && terminalVisible) {
			return;
		}
		const seconds = Math.round(agent.durationMs / 1000);
		const success = agent.exitCode === 0;
		const body = success
			? `finished in ${seconds}s`
			: `exited with code ${agent.exitCode} (${seconds}s)`;
		const message = `${this._charPrefix(agent)} ${agent.name} ${body}`;
		this._notificationService.notify({
			severity: success ? Severity.Info : Severity.Warning,
			message,
			actions: {
				primary: [
					{
						id: 'castAgent.focusTerminal',
						label: 'Focus terminal',
						tooltip: 'Reveal the terminal',
						class: undefined,
						enabled: true,
						run: async () => {
							instance.focus(true);
						},
					},
				],
			},
		});
		void this._fireOsNotification(agent, body, instance);
	}

	private _charPrefix(agent: ICastAgent): string {
		// Prefer emoji; fall back to a colored bullet when only a kind SVG is set.
		// allow-any-unicode-next-line
		return agent.emoji || '●';
	}

	private _iconDataUri(agent: ICastAgent): string {
		const color = agent.color;
		const emoji = agent.emoji ? this._escapeXml(agent.emoji) : '';
		const parts: string[] = [];
		parts.push(`<circle cx="32" cy="32" r="32" fill="${color}"/>`);
		if (emoji) {
			parts.push(`<text x="32" y="34" font-size="38" text-anchor="middle" dominant-baseline="central" font-family="Apple Color Emoji,Segoe UI Emoji,Noto Color Emoji,sans-serif">${emoji}</text>`);
		}
		if (agent.svgPath) {
			const viewBox = agent.svgViewBox ?? '0 0 16 16';
			parts.push(`<circle cx="50" cy="50" r="13" fill="white"/>`);
			parts.push(`<svg x="38" y="38" width="24" height="24" viewBox="${viewBox}"><path d="${agent.svgPath}" fill="${color}"/></svg>`);
		}
		const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${parts.join('')}</svg>`;
		return `data:image/svg+xml,${encodeURIComponent(svg)}`;
	}

	private _escapeXml(s: string): string {
		return s.replace(/[<>&"']/g, c => {
			switch (c) {
				case '<': return '&lt;';
				case '>': return '&gt;';
				case '&': return '&amp;';
				case '"': return '&quot;';
				case '\'': return '&apos;';
				default: return c;
			}
		});
	}

	private _fireChange(agent: ICastAgent, reason: ICastAgentChangeEvent['reason']): void {
		this._onDidChangeAgents.fire({ agent, reason });
	}

	/**
	 * Mirror the sidebar's `${emoji} ${name}` label onto the terminal tab so
	 * editor tabs and terminal panel tabs match what the user sees in the
	 * Cast view. Wins over the agent CLI's own OSC title sequence (e.g.
	 * "Claude Code") because TerminalLabelComputer honors `staticTitle`
	 * before the configured template.
	 */
	private _applyAgentTitle(agent: ICastAgent): void {
		const instance = this._terminalService.instances.find(i => i.instanceId === agent.terminalInstanceId);
		if (!instance) {
			return;
		}
		void instance.rename(this._formatAgentTitle(agent));
	}

	private _formatAgentTitle(agent: ICastAgent): string {
		const emoji = agent.emoji ? `${agent.emoji} ` : '';
		return `${emoji}${agent.name}`.trim();
	}

	private _resetAgentTitle(terminalInstanceId: number): void {
		const instance = this._terminalService.instances.find(i => i.instanceId === terminalInstanceId);
		if (!instance) {
			return;
		}
		void instance.rename(undefined);
	}

	handleAgentEvent(terminalInstanceId: number, event: ICastAgentEvent): void {
		const instance = this._terminalService.instances.find(i => i.instanceId === terminalInstanceId);
		if (!instance) {
			return;
		}
		this._logService.info(`[CastAgent] osc777 event=${event.event} agent=${event.agent} terminal=${terminalInstanceId}`);

		let agent = this._agents.get(terminalInstanceId);
		if (!agent) {
			const kind = this._mapAgentNameToKind(event.agent);
			const def = AGENT_DEFINITIONS.find(d => d.kind === kind);
			this._upsertAgent(instance, {
				kind,
				label: def?.label ?? event.agent,
				// allow-any-unicode-next-line
				emoji: def?.emoji ?? '🎭',
				color: def?.color ?? '#888888',
				command: '',
				source: 'auto',
				svgPath: def?.svgPath,
				svgViewBox: def?.svgViewBox,
			});
			agent = this._agents.get(terminalInstanceId);
			if (!agent) {
				return;
			}
		}

		switch (event.event) {
			case 'session_start':
				agent.state = 'idle';
				this._fireChange(agent, 'state');
				break;
			case 'prompt_submit':
			case 'user_prompt':
				agent.state = 'working';
				agent.turnStartedAt = Date.now();
				agent.lastQuery = event.query;
				agent.currentTool = undefined;
				this._fireChange(agent, 'state');
				break;
			case 'tool_complete':
			case 'tool_use':
			case 'post_tool_use':
				agent.state = 'working';
				agent.currentTool = event.tool_name;
				if (!agent.turnStartedAt) {
					agent.turnStartedAt = Date.now();
				}
				this._fireChange(agent, 'state');
				break;
			case 'permission_request':
				agent.state = 'awaiting-input';
				agent.currentTool = event.tool_name;
				this._fireChange(agent, 'state');
				this._notifyTurnEvent(instance, agent, 'permission_request', event);
				break;
			case 'idle_prompt':
				agent.state = 'awaiting-input';
				this._fireChange(agent, 'state');
				this._notifyTurnEvent(instance, agent, 'idle_prompt', event);
				break;
			case 'stop':
				agent.state = 'done';
				agent.turns += 1;
				agent.lastQuery = event.query ?? agent.lastQuery;
				agent.lastResponse = event.response;
				agent.currentTool = undefined;
				if (agent.turnStartedAt) {
					agent.durationMs = Date.now() - agent.turnStartedAt;
					agent.totalRunMs += agent.durationMs;
				}
				agent.turnStartedAt = undefined;
				this._fireChange(agent, 'state');
				this._notifyTurnEvent(instance, agent, 'stop', event);
				break;
			default:
				this._logService.info(`[CastAgent] unknown event "${event.event}"`);
		}
	}

	private _mapAgentNameToKind(name: string): CastAgentKind {
		const lower = (name || '').toLowerCase();
		const direct = AGENT_DEFINITIONS.find(d => d.kind === lower);
		if (direct) {
			return direct.kind;
		}
		if (lower === 'claude') {
			return 'claude-code';
		}
		return 'custom';
	}

	private _notifyTurnEvent(
		instance: ITerminalInstance,
		agent: ICastAgent,
		kind: 'stop' | 'idle_prompt' | 'permission_request',
		event: ICastAgentEvent,
	): void {
		if (!agent.notifyOnDone) {
			return;
		}
		// idle_prompt fires on every turn end where the agent is just waiting
		// for the next user message — too noisy to notify on. Only surface
		// stop (completion) and permission_request (action required).
		if (kind === 'idle_prompt') {
			return;
		}
		const windowFocused = dom.getActiveWindow().document.hasFocus();
		const terminalVisible = instance.isVisible;
		if (windowFocused && terminalVisible) {
			return;
		}
		const dur = agent.durationMs > 0 ? ` · ${Math.round(agent.durationMs / 1000)}s` : '';
		let body: string;
		switch (kind) {
			case 'stop':
				body = `finished${dur}`;
				if (event.response) {
					body += ` — ${event.response.slice(0, 80)}`;
				}
				break;
			case 'permission_request':
				body = `needs permission${event.tool_name ? ` for ${event.tool_name}` : ''}`;
				break;
		}
		const message = `${this._charPrefix(agent)} ${agent.name} ${body}`;
		this._notificationService.notify({
			severity: Severity.Info,
			message,
			actions: {
				primary: [
					{
						id: 'castAgent.focusTerminal',
						label: 'Focus terminal',
						tooltip: 'Reveal the terminal',
						class: undefined,
						enabled: true,
						run: async () => {
							instance.focus(true);
						},
					},
				],
			},
		});
		void this._fireOsNotification(agent, body, instance);
	}

	private async _fireOsNotification(agent: ICastAgent, body: string, instance: ITerminalInstance): Promise<void> {
		const win = dom.getActiveWindow() as Window & typeof globalThis;
		const NotifCtor = win.Notification;
		this._logService.info(`[CastAgent] OS notification attempt NotifCtor=${!!NotifCtor} permission=${NotifCtor?.permission}`);
		if (!NotifCtor) {
			this._logService.warn('[CastAgent] Notification API unavailable');
			return;
		}
		try {
			let permission: NotificationPermission = NotifCtor.permission;
			if (permission === 'default') {
				this._logService.info('[CastAgent] requesting OS notification permission...');
				permission = await NotifCtor.requestPermission();
				this._logService.info(`[CastAgent] permission after request: ${permission}`);
			}
			if (permission !== 'granted') {
				this._logService.info(`[CastAgent] OS notification permission=${permission}, dropping`);
				return;
			}
			// Title is text-only; rich identity (emoji + brand mark) lives in the icon.
			const title = agent.name;
			const n = new NotifCtor(title, {
				body,
				silent: false,
				tag: `cast-agent-${agent.terminalInstanceId}`,
				icon: this._iconDataUri(agent),
			});
			n.onclick = async () => {
				// macOS activates the app on notification click and focuses its most-recent
				// window — which may not be the Cast window that owns this terminal. Bring
				// our window forward first, then reveal + focus the terminal pane.
				try {
					const targetWindow = instance.domElement ? dom.getWindow(instance.domElement) : mainWindow;
					await this._hostService.focus(targetWindow, { mode: FocusMode.Force });
				} catch { /* noop */ }
				try {
					this._terminalService.setActiveInstance(instance);
					await this._terminalService.revealTerminal(instance);
					instance.focus(true);
				} catch { /* noop */ }
			};
			this._logService.info('[CastAgent] OS notification fired');
		} catch (err) {
			this._logService.warn(`[CastAgent] OS notification failed: ${err}`);
		}
	}
}

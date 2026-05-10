/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as dom from '../../../../base/browser/dom.js';
import { StandardMouseEvent } from '../../../../base/browser/mouseEvent.js';
import { mainWindow } from '../../../../base/browser/window.js';
import { IAction, Separator, toAction } from '../../../../base/common/actions.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { IDisposable, dispose, toDisposable } from '../../../../base/common/lifecycle.js';
import { ThemeIcon } from '../../../../base/common/themables.js';
import { localize } from '../../../../nls.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IContextKeyService } from '../../../../platform/contextkey/common/contextkey.js';
import { IContextMenuService } from '../../../../platform/contextview/browser/contextView.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { IKeybindingService } from '../../../../platform/keybinding/common/keybinding.js';
import { IOpenerService } from '../../../../platform/opener/common/opener.js';
import { IQuickInputService } from '../../../../platform/quickinput/common/quickInput.js';
import { IThemeService } from '../../../../platform/theme/common/themeService.js';
import { IViewPaneOptions, ViewPane } from '../../../browser/parts/views/viewPane.js';
import { IViewDescriptorService } from '../../../common/views.js';
import { ITerminalGroupService, ITerminalService } from '../../terminal/browser/terminal.js';
import { ICastAgent, ICastAgentService } from '../common/castAgent.js';
import { pickColor, pickEmoji } from './castAgentPickers.js';

interface IRenderedAgentRow {
	agent: ICastAgent;
	root: HTMLElement;
	statusDot: HTMLElement;
	titleEl: HTMLElement;
	subtitleEl: HTMLElement;
	disposables: IDisposable[];
}

export class CastAgentView extends ViewPane {

	static readonly ID = 'workbench.view.castAgent.agents';

	private _emptyEl: HTMLElement | undefined;
	private _listEl: HTMLElement | undefined;
	private readonly _rows = new Map<number, IRenderedAgentRow>();

	constructor(
		options: IViewPaneOptions,
		@IKeybindingService keybindingService: IKeybindingService,
		@IContextMenuService private readonly _contextMenuService: IContextMenuService,
		@IConfigurationService configurationService: IConfigurationService,
		@IContextKeyService contextKeyService: IContextKeyService,
		@IViewDescriptorService viewDescriptorService: IViewDescriptorService,
		@IInstantiationService instantiationService: IInstantiationService,
		@IOpenerService openerService: IOpenerService,
		@IThemeService themeService: IThemeService,
		@IHoverService hoverService: IHoverService,
		@ICastAgentService private readonly _castAgentService: ICastAgentService,
		@ITerminalService private readonly _terminalService: ITerminalService,
		@ITerminalGroupService private readonly _terminalGroupService: ITerminalGroupService,
		@IQuickInputService private readonly _quickInputService: IQuickInputService,
	) {
		super(
			options,
			keybindingService,
			_contextMenuService,
			configurationService,
			contextKeyService,
			viewDescriptorService,
			instantiationService,
			openerService,
			themeService,
			hoverService,
		);
	}

	protected override renderBody(container: HTMLElement): void {
		super.renderBody(container);
		container.classList.add('cast-agent-view');

		this._emptyEl = dom.append(container, dom.$('.cast-agent-empty'));
		this._emptyEl.textContent = localize('castAgent.empty', 'No agents detected. Run an AI agent (claude, aider, cursor-agent, codex, gemini, …) in the integrated terminal.');

		this._listEl = dom.append(container, dom.$('.cast-agent-list'));

		this._renderAll();

		this._register(this._castAgentService.onDidChangeAgents(e => {
			if (e.reason === 'created') {
				this._addRow(e.agent);
			} else if (e.reason === 'removed') {
				this._removeRow(e.agent.terminalInstanceId);
			} else {
				this._updateRow(e.agent);
			}
			this._updateEmptyState();
			this._updateActiveStyles();
		}));

		this._register(this._castAgentService.onDidChangeActiveAgent(() => this._updateActiveStyles()));

		const tickHandle = mainWindow.setInterval(() => this._tickRunning(), 1000);
		this._register(toDisposable(() => mainWindow.clearInterval(tickHandle)));
	}

	private _tickRunning(): void {
		for (const row of this._rows.values()) {
			if (row.agent.state === 'running' || row.agent.state === 'working') {
				row.subtitleEl.textContent = this._formatSubtitle(row.agent);
			}
		}
	}

	protected override layoutBody(height: number, width: number): void {
		super.layoutBody(height, width);
		if (this._listEl) {
			this._listEl.style.height = `${height}px`;
		}
	}

	override dispose(): void {
		for (const row of this._rows.values()) {
			dispose(row.disposables);
		}
		this._rows.clear();
		super.dispose();
	}

	private _renderAll(): void {
		const agents = this._castAgentService.getAgents();
		for (const agent of agents) {
			this._addRow(agent);
		}
		this._updateEmptyState();
		this._updateActiveStyles();
	}

	private _updateActiveStyles(): void {
		const activeId = this._castAgentService.activeAgentTerminalId;
		for (const row of this._rows.values()) {
			const isActive = row.agent.terminalInstanceId === activeId;
			row.root.classList.toggle('cast-agent-active', isActive);
			row.root.classList.toggle('cast-agent-dimmed', !isActive);
		}
	}

	private _addRow(agent: ICastAgent): void {
		if (!this._listEl) {
			return;
		}
		if (this._rows.has(agent.terminalInstanceId)) {
			this._updateRow(agent);
			return;
		}

		const root = dom.append(this._listEl, dom.$('.cast-agent-row'));
		const statusDot = dom.append(root, dom.$('.cast-agent-status-dot'));
		const main = dom.append(root, dom.$('.cast-agent-main'));
		const titleEl = dom.append(main, dom.$('.cast-agent-title'));
		const subtitleEl = dom.append(main, dom.$('.cast-agent-subtitle'));
		const actions = dom.append(root, dom.$('.cast-agent-actions'));
		const focusBtn = dom.append(actions, dom.$('button.cast-agent-action-btn'));
		focusBtn.title = localize('castAgent.focus', 'Reveal in terminal');
		focusBtn.appendChild(dom.$(`span${ThemeIcon.asCSSSelector(Codicon.terminal)}`));

		const disposables: IDisposable[] = [];
		disposables.push(dom.addDisposableListener(root, 'click', e => {
			if (e.target === focusBtn || focusBtn.contains(e.target as Node)) {
				return;
			}
			this._revealTerminal(agent.terminalInstanceId);
		}));
		disposables.push(dom.addDisposableListener(focusBtn, 'click', e => {
			e.stopPropagation();
			this._revealTerminal(agent.terminalInstanceId);
		}));
		disposables.push(dom.addDisposableListener(root, 'contextmenu', e => {
			e.preventDefault();
			e.stopPropagation();
			this._showRowContextMenu(e, agent.terminalInstanceId);
		}));

		const row: IRenderedAgentRow = { agent, root, statusDot, titleEl, subtitleEl, disposables };
		this._rows.set(agent.terminalInstanceId, row);
		this._renderRow(row);
	}

	private _updateRow(agent: ICastAgent): void {
		const row = this._rows.get(agent.terminalInstanceId);
		if (!row) {
			this._addRow(agent);
			return;
		}
		row.agent = agent;
		this._renderRow(row);
	}

	private _removeRow(terminalInstanceId: number): void {
		const row = this._rows.get(terminalInstanceId);
		if (!row) {
			return;
		}
		dispose(row.disposables);
		row.root.remove();
		this._rows.delete(terminalInstanceId);
	}

	private _renderRow(row: IRenderedAgentRow): void {
		const { agent } = row;
		this._renderTitle(row.titleEl, agent);
		row.titleEl.style.color = agent.color;
		row.root.style.setProperty('--cast-agent-color', agent.color);
		row.subtitleEl.textContent = this._formatSubtitle(agent);
		row.statusDot.style.backgroundColor = this._statusColor(agent);
		const pulsing = agent.state === 'working' || agent.state === 'running';
		row.statusDot.classList.toggle('cast-agent-pulse', pulsing);
		row.root.classList.toggle('cast-agent-running', agent.state === 'running');
		row.root.classList.toggle('cast-agent-working', agent.state === 'working');
		row.root.classList.toggle('cast-agent-done', agent.state === 'done');
		row.root.classList.toggle('cast-agent-awaiting', agent.state === 'awaiting-input');
		row.root.classList.toggle('cast-agent-error', agent.state === 'error');
	}

	private _formatSubtitle(agent: ICastAgent): string {
		const turnsBadge = agent.turns > 0 ? ` · ${agent.turns} turn${agent.turns === 1 ? '' : 's'}` : '';
		if (agent.state === 'working') {
			const tool = agent.currentTool ? ` · ${agent.currentTool}` : '';
			const seconds = agent.turnStartedAt ? Math.round((Date.now() - agent.turnStartedAt) / 1000) : 0;
			return localize('castAgent.working', 'working · {0}s{1}', seconds, tool);
		}
		if (agent.state === 'awaiting-input') {
			return localize('castAgent.awaiting', 'waiting for input{0}', turnsBadge);
		}
		if (agent.state === 'done') {
			const seconds = Math.round(agent.durationMs / 1000);
			return localize('castAgent.done', 'done · {0}s{1}', seconds, turnsBadge);
		}
		if (agent.state === 'running') {
			const seconds = Math.round((Date.now() - agent.startedAt) / 1000);
			return localize('castAgent.runningFor', 'running · {0}s', seconds);
		}
		if (agent.state === 'error') {
			return localize('castAgent.exited', 'exit {0}', agent.exitCode ?? '?');
		}
		return localize('castAgent.idle', 'idle{0}', turnsBadge);
	}

	private _renderTitle(el: HTMLElement, agent: ICastAgent): void {
		el.textContent = '';
		// Brand SVG and emoji are independent: the SVG identifies the agent
		// kind (Claude / Codex / Cursor / …) and the emoji is the user's
		// per-session marker. Render both when present so a user-set emoji
		// is visible without erasing the brand mark.
		if (agent.svgPath) {
			const svgNs = 'http://www.w3.org/2000/svg';
			const svg = document.createElementNS(svgNs, 'svg');
			svg.setAttribute('viewBox', agent.svgViewBox ?? '0 0 16 16');
			svg.setAttribute('width', '14');
			svg.setAttribute('height', '14');
			svg.setAttribute('aria-hidden', 'true');
			svg.style.verticalAlign = 'middle';
			// Tighter gap when an emoji follows so the two read as one group.
			svg.style.marginRight = agent.emoji ? '4px' : '8px';
			const path = document.createElementNS(svgNs, 'path');
			path.setAttribute('d', agent.svgPath);
			path.setAttribute('fill', 'currentColor');
			svg.appendChild(path);
			el.appendChild(svg);
		}
		if (agent.emoji) {
			const emojiEl = dom.$('span.cast-agent-emoji');
			emojiEl.textContent = agent.emoji;
			el.appendChild(emojiEl);
		}
		el.appendChild(document.createTextNode(agent.name));
	}

	private _statusColor(agent: ICastAgent): string {
		switch (agent.state) {
			case 'running':
			case 'working': return agent.color;
			case 'done': return '#3fb950';
			case 'awaiting-input': return '#d29922';
			case 'error': return '#f85149';
			default: return '#6e7681';
		}
	}

	private _revealTerminal(terminalInstanceId: number): void {
		const instance = this._terminalService.instances.find(i => i.instanceId === terminalInstanceId);
		if (!instance) {
			return;
		}
		this._terminalService.setActiveInstance(instance);
		this._terminalGroupService.showPanel(true);
		instance.focus(true);
	}

	private _showRowContextMenu(e: MouseEvent, terminalInstanceId: number): void {
		const agent = this._castAgentService.getAgentForTerminal(terminalInstanceId);
		if (!agent) {
			return;
		}
		const actions: IAction[] = [
			toAction({
				id: 'castAgent.row.reveal',
				label: localize('castAgent.row.reveal', 'Reveal in Terminal'),
				run: () => this._revealTerminal(terminalInstanceId),
			}),
			new Separator(),
			toAction({
				id: 'castAgent.row.rename',
				label: localize('castAgent.row.rename', 'Rename…'),
				run: async () => {
					const newName = await this._quickInputService.input({
						value: agent.name,
						prompt: localize('castAgent.renamePrompt', 'New agent name'),
					});
					if (newName) {
						this._castAgentService.renameAgent(terminalInstanceId, newName);
					}
				},
			}),
			toAction({
				id: 'castAgent.row.setColor',
				label: localize('castAgent.row.setColor', 'Set Color…'),
				run: async () => {
					const color = await pickColor(this._quickInputService);
					if (color) {
						this._castAgentService.setColor(terminalInstanceId, color);
					}
				},
			}),
			toAction({
				id: 'castAgent.row.setEmoji',
				label: localize('castAgent.row.setEmoji', 'Set Emoji…'),
				run: async () => {
					const emoji = await pickEmoji(this._quickInputService);
					if (emoji) {
						this._castAgentService.setEmoji(terminalInstanceId, emoji);
					}
				},
			}),
			new Separator(),
			toAction({
				id: 'castAgent.row.unmark',
				label: localize('castAgent.row.unmark', 'Unmark Agent'),
				run: () => this._castAgentService.unmarkTerminal(terminalInstanceId),
			}),
		];
		const event = new StandardMouseEvent(dom.getWindow(e), e);
		this._contextMenuService.showContextMenu({
			getAnchor: () => event,
			getActions: () => actions,
		});
	}

	private _updateEmptyState(): void {
		if (!this._emptyEl) {
			return;
		}
		const hasAgents = this._rows.size > 0;
		this._emptyEl.style.display = hasAgents ? 'none' : '';
	}
}

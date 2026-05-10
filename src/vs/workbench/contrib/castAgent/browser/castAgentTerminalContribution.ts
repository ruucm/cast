/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { Terminal as RawXtermTerminal } from '@xterm/xterm';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { ITerminalLogService } from '../../../../platform/terminal/common/terminal.js';
import type { ITerminalContribution, IXtermTerminal } from '../../terminal/browser/terminal.js';
import { registerTerminalContribution, type ITerminalContributionContext } from '../../terminal/browser/terminalExtensions.js';
import { ICastAgentEvent, ICastAgentService, parseOsc777Notify } from '../common/castAgent.js';

/**
 * Captures OSC 777 ;notify;<title>;<body> sequences emitted by Claude Code's
 * Warp-style hook plugin (https://github.com/warpdotdev/claude-code-warp) and
 * forwards the structured payload to the CastAgentService for state updates
 * and turn-completion notifications.
 *
 * Sequence format:  \033]777;notify;<title>;<body>\007
 * Structured calls use title="warp://cli-agent" and body=<JSON>.
 */
export class CastAgentOscContribution extends Disposable implements ITerminalContribution {
	static readonly ID = 'cast.agentOscNotifications';

	constructor(
		private readonly _ctx: ITerminalContributionContext,
		@ICastAgentService private readonly _castAgentService: ICastAgentService,
		@ITerminalLogService private readonly _logService: ITerminalLogService,
	) {
		super();
	}

	xtermReady(xterm: IXtermTerminal & { raw: RawXtermTerminal }): void {
		this._register(xterm.raw.parser.registerOscHandler(777, data => {
			this._handleOsc777(data);
			return false;
		}));
	}

	private _handleOsc777(data: string): void {
		const parsed = parseOsc777Notify(data);
		if (!parsed) {
			return;
		}
		if (parsed.title !== 'warp://cli-agent') {
			return;
		}
		let payload: ICastAgentEvent;
		try {
			payload = JSON.parse(parsed.body) as ICastAgentEvent;
		} catch (e) {
			this._logService.warn(`[CastAgent] OSC 777 payload not JSON: ${parsed.body.slice(0, 200)}`);
			return;
		}
		if (!payload || typeof payload.event !== 'string') {
			return;
		}
		this._castAgentService.handleAgentEvent(this._ctx.instance.instanceId, payload);
	}
}

registerTerminalContribution(CastAgentOscContribution.ID, CastAgentOscContribution);

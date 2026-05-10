/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import './media/castAgent.css';
import { Codicon } from '../../../../base/common/codicons.js';
import { KeyCode, KeyMod } from '../../../../base/common/keyCodes.js';
import { localize, localize2 } from '../../../../nls.js';
import { Action2, MenuId, registerAction2 } from '../../../../platform/actions/common/actions.js';
import { ContextKeyExpr } from '../../../../platform/contextkey/common/contextkey.js';
import { SyncDescriptor } from '../../../../platform/instantiation/common/descriptors.js';
import { InstantiationType, registerSingleton } from '../../../../platform/instantiation/common/extensions.js';
import { ServicesAccessor } from '../../../../platform/instantiation/common/instantiation.js';
import { IQuickInputService } from '../../../../platform/quickinput/common/quickInput.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../platform/storage/common/storage.js';
import { registerIcon } from '../../../../platform/theme/common/iconRegistry.js';
import { ViewPaneContainer } from '../../../browser/parts/views/viewPaneContainer.js';
import { IWorkbenchContribution, registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import {
	Extensions as ViewContainerExtensions,
	IViewContainersRegistry,
	IViewDescriptor,
	IViewsRegistry,
	ViewContainer,
	ViewContainerLocation,
} from '../../../common/views.js';
import { IPaneCompositePartService } from '../../../services/panecomposite/browser/panecomposite.js';
import { ITerminalService } from '../../terminal/browser/terminal.js';
import {
	AGENT_DEFINITIONS,
	CAST_AGENT_VIEW_CONTAINER_ID,
	CAST_AGENT_VIEW_ID,
	CastAgentKind,
	ICastAgentService,
} from '../common/castAgent.js';
import { CastAgentService } from './castAgentService.js';
import './castAgentTerminalContribution.js';
import { CastAgentView } from './castAgentView.js';
import { pickColor, pickEmoji } from './castAgentPickers.js';

// --- Service registration

registerSingleton(ICastAgentService, CastAgentService, InstantiationType.Eager);

// --- View container & view

const castAgentViewIcon = registerIcon(
	'cast-agent-view-icon',
	Codicon.organization,
	localize('castAgent.viewIcon', 'View icon of the Cast agents view.')
);

const castAgentViewContainer: ViewContainer = Registry.as<IViewContainersRegistry>(
	ViewContainerExtensions.ViewContainersRegistry
).registerViewContainer(
	{
		id: CAST_AGENT_VIEW_CONTAINER_ID,
		title: localize2('castAgent.containerTitle', 'Cast'),
		icon: castAgentViewIcon,
		ctorDescriptor: new SyncDescriptor(ViewPaneContainer, [CAST_AGENT_VIEW_CONTAINER_ID, { mergeViewWithContainerWhenSingleView: true }]),
		storageId: CAST_AGENT_VIEW_CONTAINER_ID,
		hideIfEmpty: false,
		// Negative so we sit above Explorer (order 0) and friends in the
		// activity bar — Cast is the headline feature of this fork.
		order: -1,
	},
	ViewContainerLocation.Sidebar,
	{ doNotRegisterOpenCommand: true }
);

const castAgentViewDescriptor: IViewDescriptor = {
	id: CAST_AGENT_VIEW_ID,
	name: localize2('castAgent.viewTitle', 'Agents'),
	containerIcon: castAgentViewContainer.icon,
	containerTitle: castAgentViewContainer.title.value,
	singleViewPaneContainerTitle: castAgentViewContainer.title.value,
	canToggleVisibility: true,
	canMoveView: true,
	ctorDescriptor: new SyncDescriptor(CastAgentView),
	openCommandActionDescriptor: {
		id: CAST_AGENT_VIEW_CONTAINER_ID,
		title: castAgentViewContainer.title,
		mnemonicTitle: localize({ key: 'miToggleCastAgents', comment: ['&& denotes a mnemonic'] }, '&&Agents'),
		keybindings: {
			primary: KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.KeyA,
		},
		order: 5,
	},
	when: ContextKeyExpr.true(),
};

Registry.as<IViewsRegistry>(ViewContainerExtensions.ViewsRegistry).registerViews(
	[castAgentViewDescriptor],
	castAgentViewContainer
);

// --- Commands

class MarkAgentTerminalAction extends Action2 {
	constructor() {
		super({
			id: 'castAgent.markAsAgent',
			title: localize2('castAgent.mark', 'Cast: Mark Terminal as Agent'),
			f1: true,
			menu: [
				{
					id: MenuId.TerminalInstanceContext,
					group: '7_cast',
					order: 1,
				},
			],
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		const terminalService = accessor.get(ITerminalService);
		const castService = accessor.get(ICastAgentService);
		const quickInputService = accessor.get(IQuickInputService);

		const instance = terminalService.activeInstance;
		if (!instance) {
			return;
		}
		const items = AGENT_DEFINITIONS.map(def => ({
			label: `${def.emoji}  ${def.label}`,
			kind: def.kind,
		}));
		// allow-any-unicode-next-line
		items.push({ label: '🎭  Custom', kind: 'custom' });
		const picked = await quickInputService.pick(items, {
			placeHolder: localize('castAgent.pickKind', 'Pick an agent type for this terminal'),
		});
		if (!picked) {
			return;
		}
		castService.markTerminalAsAgent(instance.instanceId, picked.kind as CastAgentKind);
	}
}

class UnmarkAgentTerminalAction extends Action2 {
	constructor() {
		super({
			id: 'castAgent.unmark',
			title: localize2('castAgent.unmark', 'Cast: Unmark Terminal as Agent'),
			f1: true,
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		const terminalService = accessor.get(ITerminalService);
		const castService = accessor.get(ICastAgentService);
		const instance = terminalService.activeInstance;
		if (!instance) {
			return;
		}
		castService.unmarkTerminal(instance.instanceId);
	}
}

class RenameAgentAction extends Action2 {
	constructor() {
		super({
			id: 'castAgent.rename',
			title: localize2('castAgent.rename', 'Cast: Rename Active Agent'),
			f1: true,
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		const terminalService = accessor.get(ITerminalService);
		const castService = accessor.get(ICastAgentService);
		const quickInputService = accessor.get(IQuickInputService);
		const instance = terminalService.activeInstance;
		if (!instance) {
			return;
		}
		const agent = castService.getAgentForTerminal(instance.instanceId);
		if (!agent) {
			return;
		}
		const newName = await quickInputService.input({
			value: agent.name,
			prompt: localize('castAgent.renamePrompt', 'New agent name'),
		});
		if (newName) {
			castService.renameAgent(instance.instanceId, newName);
		}
	}
}

class SetAgentColorAction extends Action2 {
	constructor() {
		super({
			id: 'castAgent.setColor',
			title: localize2('castAgent.setColor', 'Cast: Set Agent Color'),
			f1: true,
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		const terminalService = accessor.get(ITerminalService);
		const castService = accessor.get(ICastAgentService);
		const quickInputService = accessor.get(IQuickInputService);
		const instance = terminalService.activeInstance;
		if (!instance) {
			return;
		}
		const agent = castService.getAgentForTerminal(instance.instanceId);
		if (!agent) {
			return;
		}
		const color = await pickColor(quickInputService);
		if (color) {
			castService.setColor(instance.instanceId, color);
		}
	}
}

class SetAgentEmojiAction extends Action2 {
	constructor() {
		super({
			id: 'castAgent.setEmoji',
			title: localize2('castAgent.setEmoji', 'Cast: Set Agent Emoji'),
			f1: true,
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		const terminalService = accessor.get(ITerminalService);
		const castService = accessor.get(ICastAgentService);
		const quickInputService = accessor.get(IQuickInputService);
		const instance = terminalService.activeInstance;
		if (!instance) {
			return;
		}
		const agent = castService.getAgentForTerminal(instance.instanceId);
		if (!agent) {
			return;
		}
		const emoji = await pickEmoji(quickInputService);
		if (emoji) {
			castService.setEmoji(instance.instanceId, emoji);
		}
	}
}

class CustomizeAgentAction extends Action2 {
	constructor() {
		super({
			id: 'castAgent.customize',
			title: localize2('castAgent.customize', 'Cast: Customize Agent'),
			f1: true,
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		const terminalService = accessor.get(ITerminalService);
		const castService = accessor.get(ICastAgentService);
		const quickInputService = accessor.get(IQuickInputService);
		const instance = terminalService.activeInstance;
		if (!instance) {
			return;
		}
		const agent = castService.getAgentForTerminal(instance.instanceId);
		if (!agent) {
			return;
		}
		const newName = await quickInputService.input({
			value: agent.name,
			prompt: localize('castAgent.customize.name', 'Agent name'),
		});
		if (newName === undefined) {
			return;
		}
		const emoji = await pickEmoji(quickInputService);
		if (emoji === undefined) {
			return;
		}
		const color = await pickColor(quickInputService);
		if (color === undefined) {
			return;
		}
		castService.setCharacter(instance.instanceId, {
			name: newName || agent.name,
			emoji,
			color,
		});
	}
}

registerAction2(MarkAgentTerminalAction);
registerAction2(UnmarkAgentTerminalAction);
registerAction2(RenameAgentAction);
registerAction2(SetAgentColorAction);
registerAction2(SetAgentEmojiAction);
registerAction2(CustomizeAgentAction);

// --- First-run experience

/**
 * On first run: open the Cast view + pin it to the very top of the
 * activity bar. The two stages are gated by separate flags so existing
 * installs (where `pinnedViewlets2` already has Cast wedged near the
 * bottom from before `order: -1` existed) still get the placement
 * migration even though they've already seen the open-on-first-run.
 *
 * Storage key shapes:
 *   - `workbench.activity.pinnedViewlets2` (PROFILE / USER): JSON array of
 *     `{ id, pinned, order?, visible }`. The activity bar sorts by `order`
 *     and overrides the ViewContainer's compile-time `order` once the id
 *     is present, which is why bumping the contribution's `order: -1` is
 *     not enough on its own.
 */
class CastFirstRunOpenContribution implements IWorkbenchContribution {
	static readonly ID = 'workbench.contrib.castFirstRunOpen';
	private static readonly STORAGE_OPENED = 'cast.firstRunOpened';
	private static readonly STORAGE_PLACED_TOP = 'cast.activityBarPlacedTopV1';
	private static readonly STORAGE_DEBUG_UNPINNED = 'cast.debugViewletUnpinnedV1';
	private static readonly PINNED_VIEWLETS_KEY = 'workbench.activity.pinnedViewlets2';
	private static readonly DEBUG_VIEW_CONTAINER_ID = 'workbench.view.debug';

	constructor(
		@IStorageService storageService: IStorageService,
		@IPaneCompositePartService paneCompositeService: IPaneCompositePartService,
	) {
		// Stage 1 — open the Cast viewlet on a brand-new install.
		const opened = storageService.getBoolean(CastFirstRunOpenContribution.STORAGE_OPENED, StorageScope.APPLICATION, false);
		if (!opened) {
			storageService.store(CastFirstRunOpenContribution.STORAGE_OPENED, true, StorageScope.APPLICATION, StorageTarget.MACHINE);
			void paneCompositeService.openPaneComposite(CAST_AGENT_VIEW_CONTAINER_ID, ViewContainerLocation.Sidebar, true);
		}

		// Stage 2 — one-time activity-bar reorder. Runs even on installs
		// that already saw stage 1 with the old `order: 5`.
		const placedTop = storageService.getBoolean(CastFirstRunOpenContribution.STORAGE_PLACED_TOP, StorageScope.APPLICATION, false);
		if (!placedTop) {
			storageService.store(CastFirstRunOpenContribution.STORAGE_PLACED_TOP, true, StorageScope.APPLICATION, StorageTarget.MACHINE);
			this._reorderCastToTop(storageService);
		}

		// Stage 3 — unpin Run and Debug from the activity bar by default.
		// An earlier attempt set `visible: false` here, but the activity bar
		// flips that flag back to `true` inside `addComposite` whenever the
		// debug view container is registered (debug.contribution.ts registers
		// without `hideIfEmpty`, so `shouldBeHidden` always returns false),
		// and `viewletsWorkspaceState` (WORKSPACE scope) overrides the
		// PROFILE-scoped `visible` flag on top of that. Switching to
		// `pinned: false` is what actually sticks: `addComposite` does not
		// touch the `pinned` flag, the workspace-scoped state does not store
		// it, and the activity bar only auto-pins a container when no cached
		// entry exists yet (paneCompositeBar.ts:339-343). F5 / Cmd+Shift+D /
		// Command Palette / View menu still open the viewlet; while it's the
		// active sidebar pane the icon shows because of the `activeItem`
		// fallback in `updateCompositeSwitcher`.
		const debugUnpinned = storageService.getBoolean(CastFirstRunOpenContribution.STORAGE_DEBUG_UNPINNED, StorageScope.APPLICATION, false);
		if (!debugUnpinned) {
			storageService.store(CastFirstRunOpenContribution.STORAGE_DEBUG_UNPINNED, true, StorageScope.APPLICATION, StorageTarget.MACHINE);
			this._unpinDebugViewlet(storageService);
		}
	}

	private _reorderCastToTop(storageService: IStorageService): void {
		const raw = storageService.get(CastFirstRunOpenContribution.PINNED_VIEWLETS_KEY, StorageScope.PROFILE, '[]');
		let pinned: { id: string; pinned: boolean; order?: number; visible: boolean }[];
		try {
			pinned = JSON.parse(raw);
		} catch {
			return;
		}
		if (!Array.isArray(pinned)) {
			return;
		}
		const castIdx = pinned.findIndex(p => p?.id === CAST_AGENT_VIEW_CONTAINER_ID);
		if (castIdx < 0) {
			// Fresh install — storage was empty so the `order: -1` from the
			// view-container registration is already in effect. Nothing to do.
			return;
		}
		let minOrder = 0;
		for (const entry of pinned) {
			if (entry && typeof entry.order === 'number' && entry.order < minOrder) {
				minOrder = entry.order;
			}
		}
		pinned[castIdx] = { ...pinned[castIdx], order: minOrder - 1, pinned: true, visible: true };
		// Writing through IStorageService notifies the activity bar via
		// onDidChangeValue, which triggers updateCompositeBarItemsFromStorage
		// and re-sorts the bar without a window reload.
		storageService.store(
			CastFirstRunOpenContribution.PINNED_VIEWLETS_KEY,
			JSON.stringify(pinned),
			StorageScope.PROFILE,
			StorageTarget.USER,
		);
	}

	private _unpinDebugViewlet(storageService: IStorageService): void {
		const raw = storageService.get(CastFirstRunOpenContribution.PINNED_VIEWLETS_KEY, StorageScope.PROFILE, '[]');
		let pinned: { id: string; pinned: boolean; order?: number; visible: boolean }[];
		try {
			pinned = JSON.parse(raw);
		} catch {
			pinned = [];
		}
		if (!Array.isArray(pinned)) {
			pinned = [];
		}
		const debugIdx = pinned.findIndex(p => p?.id === CastFirstRunOpenContribution.DEBUG_VIEW_CONTAINER_ID);
		if (debugIdx < 0) {
			// Storage doesn't list debug yet — push an unpinned entry. The
			// activity bar's `onDidRegisterViewContainers` then sees a cached
			// entry and skips its default `compositeBar.pin(...)`.
			pinned.push({ id: CastFirstRunOpenContribution.DEBUG_VIEW_CONTAINER_ID, pinned: false, visible: true });
		} else {
			pinned[debugIdx] = { ...pinned[debugIdx], pinned: false, visible: true };
		}
		storageService.store(
			CastFirstRunOpenContribution.PINNED_VIEWLETS_KEY,
			JSON.stringify(pinned),
			StorageScope.PROFILE,
			StorageTarget.USER,
		);
	}
}

registerWorkbenchContribution2(CastFirstRunOpenContribution.ID, CastFirstRunOpenContribution, WorkbenchPhase.AfterRestored);

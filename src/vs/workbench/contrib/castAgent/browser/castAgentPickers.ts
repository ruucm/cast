/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { localize } from '../../../../nls.js';
import { IQuickInputService, IQuickPickItem, QuickPickInput } from '../../../../platform/quickinput/common/quickInput.js';
import { EMOJI_CATALOG } from './castAgentEmojiCatalog.js';

interface IColorPick extends IQuickPickItem {
	color?: string;
}

interface IEmojiPick extends IQuickPickItem {
	emoji?: string;
}

const COLOR_PALETTE: ReadonlyArray<{ label: string; value: string }> = [
	{ label: 'Coral', value: '#cc7755' },
	{ label: 'Purple', value: '#7c3aed' },
	{ label: 'Blue', value: '#3a82f7' },
	{ label: 'Cyan', value: '#06b6d4' },
	{ label: 'Green', value: '#3fb950' },
	{ label: 'Yellow', value: '#d29922' },
	{ label: 'Orange', value: '#f97316' },
	{ label: 'Red', value: '#f85149' },
	{ label: 'Pink', value: '#ec4899' },
	{ label: 'Slate', value: '#64748b' },
];

// allow-any-unicode-next-line
const SUGGESTED_EMOJIS: ReadonlyArray<string> = ['🟠', '🔴', '🟡', '🟢', '🔵', '🟣', '🩷', '🩵', '🦊', '🐉', '🐢', '🐧', '🦄', '🐙', '🐝', '🦁', '⚡', '🚀', '✨', '🔥', '🎯', '🧙', '🎭', '🤖'];

export async function pickColor(quickInputService: IQuickInputService): Promise<string | undefined> {
	const customLabel = localize('castAgent.color.custom', 'Custom hex…');
	const items: IColorPick[] = [
		...COLOR_PALETTE.map(c => ({ label: c.label, description: c.value, color: c.value })),
		{ label: customLabel },
	];
	const picked = await quickInputService.pick<IColorPick>(items, {
		placeHolder: localize('castAgent.color.pick', 'Pick an agent color'),
	});
	if (!picked) {
		return undefined;
	}
	if (picked.label !== customLabel && picked.color) {
		return picked.color;
	}
	const hex = await quickInputService.input({
		prompt: localize('castAgent.color.hex', 'Hex color (e.g. #7c3aed)'),
		validateInput: async value => {
			if (!/^#[0-9a-fA-F]{6}$/.test(value)) {
				return localize('castAgent.color.invalid', 'Enter a 6-digit hex color like #7c3aed');
			}
			return undefined;
		},
	});
	return hex || undefined;
}

export async function pickEmoji(quickInputService: IQuickInputService): Promise<string | undefined> {
	const customLabel = localize('castAgent.emoji.custom', 'Type emoji…');
	const suggestedSet = new Set(SUGGESTED_EMOJIS);
	const nameByEmoji = new Map<string, string>();
	for (const entry of EMOJI_CATALOG) {
		if (!nameByEmoji.has(entry.emoji)) {
			nameByEmoji.set(entry.emoji, entry.name);
		}
	}
	const suggestedPicks: IEmojiPick[] = SUGGESTED_EMOJIS.map(e => ({
		label: e,
		description: nameByEmoji.get(e),
		emoji: e,
	}));
	const catalogPicks: IEmojiPick[] = EMOJI_CATALOG
		.filter(entry => !suggestedSet.has(entry.emoji))
		.map(entry => ({ label: entry.emoji, description: entry.name, emoji: entry.emoji }));
	const items: QuickPickInput<IEmojiPick>[] = [
		{ type: 'separator', label: localize('castAgent.emoji.suggested', 'Suggested') },
		...suggestedPicks,
		{ type: 'separator', label: localize('castAgent.emoji.all', 'All emojis') },
		...catalogPicks,
		{ type: 'separator' },
		{ label: customLabel },
	];
	const picked = await quickInputService.pick<IEmojiPick>(items, {
		placeHolder: localize('castAgent.emoji.pick', 'Pick an emoji'),
		matchOnDescription: true,
	});
	if (!picked) {
		return undefined;
	}
	if (picked.label !== customLabel && picked.emoji) {
		return picked.emoji;
	}
	const typed = await quickInputService.input({
		prompt: localize('castAgent.emoji.type', 'Type a single emoji'),
		validateInput: async value => {
			if (!value.trim()) {
				return localize('castAgent.emoji.empty', 'Emoji cannot be empty');
			}
			return undefined;
		},
	});
	return typed?.trim() || undefined;
}

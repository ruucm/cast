/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Cast macOS code-signing helper.
// Wraps @electron/osx-sign with VS Code's per-helper entitlements so the
// produced .app passes Apple Notarization (hardened runtime + JIT/dyld
// allowances for Electron + library validation off for native node modules).
//
// Usage:
//   node build/cast-sign.mjs <path-to-Cast.app>

import { sign } from '@electron/osx-sign';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const baseDir = path.join(__dirname, 'azure-pipelines', 'darwin');

const appPath = process.argv[2];
if (!appPath) {
	console.error('usage: node build/cast-sign.mjs <path-to-Cast.app>');
	process.exit(1);
}

const identity = process.env.CODESIGN_IDENTITY
	|| 'Developer ID Application: Yongmin Ji (NAN24D758Z)';

function getEntitlementsForFile(filePath) {
	if (filePath.includes(' Helper (GPU).app')) {
		return path.join(baseDir, 'helper-gpu-entitlements.plist');
	}
	if (filePath.includes(' Helper (Renderer).app')) {
		return path.join(baseDir, 'helper-renderer-entitlements.plist');
	}
	if (filePath.includes(' Helper (Plugin).app')) {
		return path.join(baseDir, 'helper-plugin-entitlements.plist');
	}
	if (filePath.includes(' Helper.app')) {
		return path.join(baseDir, 'helper-entitlements.plist');
	}
	return path.join(baseDir, 'app-entitlements.plist');
}

console.log(`Signing ${appPath}`);
console.log(`  identity: ${identity}`);

await sign({
	app: appPath,
	platform: 'darwin',
	optionsForFile: (filePath) => ({
		entitlements: getEntitlementsForFile(filePath),
		hardenedRuntime: true,
	}),
	preAutoEntitlements: false,
	preEmbedProvisioningProfile: false,
	identity,
});

console.log('Signed.');

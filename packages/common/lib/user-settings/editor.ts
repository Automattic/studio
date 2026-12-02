import { __ } from '@wordpress/i18n';

export const SUPPORTED_EDITORS = [
	'antigravity',
	'cursor',
	'vscode',
	'phpstorm',
	'windsurf',
	'webstorm',
	'sublime',
	'zed',
	'vscode-insiders',
	'vscodium',
	'intellij',
	'kiro',
	'trae',
	'nova',
	'bbedit',
	'textmate',
] as const;
export type SupportedEditor = ( typeof SUPPORTED_EDITORS )[ number ];

export type SupportedEditorConfig = {
	label: () => string;
	url: ( path: string ) => string;
	// Release channels and editions of the same editor, tried in order.
	macOSBundleIds: string[];
	// `*` matches the rest of a folder name, as in versioned JetBrains folders.
	winPaths: string[];
	linuxCommands: string[];
};

export const supportedEditorConfig: Record< SupportedEditor, SupportedEditorConfig > = {
	antigravity: {
		// translators: "Antigravity IDE" is the brand name for an IDE and does not need to be translated
		label: () => __( 'Antigravity IDE' ),
		url: ( path: string ) => `antigravity-ide://file/${ path }?windowId=_blank`,
		macOSBundleIds: [ 'com.google.antigravity-ide' ],
		winPaths: [
			'%LOCALAPPDATA%\\Programs\\Antigravity IDE\\Antigravity IDE.exe',
			'%PROGRAMFILES%\\Google\\Antigravity IDE\\Antigravity IDE.exe',
		],
		linuxCommands: [ 'antigravity-ide' ],
	},
	vscode: {
		// translators: "Visual Studio Code" is the brand name for an IDE and does not need to be translated
		label: () => __( 'Visual Studio Code' ),
		url: ( path: string ) => `vscode://file/${ path }?windowId=_blank`,
		macOSBundleIds: [ 'com.microsoft.VSCode' ],
		winPaths: [
			'%LOCALAPPDATA%\\Programs\\Microsoft VS Code\\code.exe',
			'%PROGRAMFILES%\\Microsoft VS Code\\code.exe',
			'%PROGRAMFILES(X86)%\\Microsoft VS Code\\code.exe',
		],
		linuxCommands: [ 'code' ],
	},
	phpstorm: {
		// translators: "PhpStorm" is the brand name for an IDE and does not need to be translated
		label: () => __( 'PhpStorm' ),
		url: ( path: string ) => `phpstorm://open?file=${ path }`,
		macOSBundleIds: [ 'com.jetbrains.PhpStorm' ],
		winPaths: [
			'%LOCALAPPDATA%\\Programs\\PhpStorm\\bin\\phpstorm64.exe',
			'%PROGRAMFILES%\\JetBrains\\PhpStorm*\\bin\\phpstorm64.exe',
		],
		linuxCommands: [ 'phpstorm' ],
	},
	webstorm: {
		// translators: "WebStorm" is the brand name for an IDE and does not need to be translated
		label: () => __( 'WebStorm' ),
		url: ( path: string ) => `webstorm://open?file=${ path }`,
		macOSBundleIds: [ 'com.jetbrains.WebStorm' ],
		winPaths: [
			'%LOCALAPPDATA%\\Programs\\WebStorm\\bin\\webstorm64.exe',
			'%PROGRAMFILES%\\JetBrains\\WebStorm*\\bin\\webstorm64.exe',
		],
		linuxCommands: [ 'webstorm' ],
	},
	windsurf: {
		// translators: "Windsurf" is the brand name for an IDE and does not need to be translated
		label: () => __( 'Windsurf' ),
		url: ( path: string ) => `windsurf://file/${ path }?windowId=_blank`,
		macOSBundleIds: [ 'com.exafunction.windsurf' ],
		winPaths: [
			'%LOCALAPPDATA%\\Programs\\Windsurf\\Windsurf.exe',
			'%PROGRAMFILES%\\Windsurf\\Windsurf.exe',
		],
		linuxCommands: [ 'windsurf' ],
	},
	cursor: {
		// translators: "Cursor" is the brand name for an IDE and does not need to be translated
		label: () => __( 'Cursor' ),
		url: ( path: string ) => `cursor://file/${ path }?windowId=_blank`,
		macOSBundleIds: [ 'com.todesktop.230313mzl4w4u92' ],
		winPaths: [
			'%LOCALAPPDATA%\\Programs\\cursor\\Cursor.exe',
			'%PROGRAMFILES%\\cursor\\Cursor.exe',
		],
		linuxCommands: [ 'cursor' ],
	},
	sublime: {
		// translators: "Sublime Text" is the brand name for an IDE and does not need to be translated
		label: () => __( 'Sublime Text' ),
		url: ( path: string ) => `subl://open?url=file://${ path }`,
		macOSBundleIds: [ 'com.sublimetext.4', 'com.sublimetext.3' ],
		winPaths: [
			'%PROGRAMFILES%\\Sublime Text\\sublime_text.exe',
			'%PROGRAMFILES%\\Sublime Text 4\\sublime_text.exe',
			'%PROGRAMFILES%\\Sublime Text 3\\sublime_text.exe',
		],
		linuxCommands: [ 'subl' ],
	},
	zed: {
		// translators: "Zed" is the brand name for an IDE and does not need to be translated
		label: () => __( 'Zed' ),
		url: ( path: string ) => `zed://file/${ path }`,
		macOSBundleIds: [ 'dev.zed.Zed', 'dev.zed.Zed-Preview' ],
		winPaths: [ '%LOCALAPPDATA%\\Programs\\Zed\\zed.exe' ],
		linuxCommands: [ 'zed' ],
	},
	'vscode-insiders': {
		// translators: "Visual Studio Code - Insiders" is the brand name for an IDE and does not need to be translated
		label: () => __( 'Visual Studio Code - Insiders' ),
		url: ( path: string ) => `vscode-insiders://file/${ path }?windowId=_blank`,
		macOSBundleIds: [ 'com.microsoft.VSCodeInsiders' ],
		winPaths: [
			'%LOCALAPPDATA%\\Programs\\Microsoft VS Code Insiders\\Code - Insiders.exe',
			'%PROGRAMFILES%\\Microsoft VS Code Insiders\\Code - Insiders.exe',
		],
		linuxCommands: [ 'code-insiders' ],
	},
	vscodium: {
		// translators: "VSCodium" is the brand name for an IDE and does not need to be translated
		label: () => __( 'VSCodium' ),
		url: ( path: string ) => `vscodium://file/${ path }?windowId=_blank`,
		macOSBundleIds: [ 'com.vscodium' ],
		winPaths: [
			'%LOCALAPPDATA%\\Programs\\VSCodium\\VSCodium.exe',
			'%PROGRAMFILES%\\VSCodium\\VSCodium.exe',
		],
		linuxCommands: [ 'codium' ],
	},
	intellij: {
		// translators: "IntelliJ IDEA" is the brand name for an IDE and does not need to be translated
		label: () => __( 'IntelliJ IDEA' ),
		url: ( path: string ) => `idea://open?file=${ path }`,
		macOSBundleIds: [ 'com.jetbrains.intellij', 'com.jetbrains.intellij.ce' ],
		winPaths: [
			'%LOCALAPPDATA%\\Programs\\IntelliJ IDEA Ultimate\\bin\\idea64.exe',
			'%LOCALAPPDATA%\\Programs\\IntelliJ IDEA Community Edition\\bin\\idea64.exe',
			'%PROGRAMFILES%\\JetBrains\\IntelliJ IDEA*\\bin\\idea64.exe',
		],
		linuxCommands: [ 'idea', 'intellij-idea-ultimate', 'intellij-idea-community' ],
	},
	kiro: {
		// translators: "Kiro" is the brand name for an IDE and does not need to be translated
		label: () => __( 'Kiro' ),
		url: ( path: string ) => `kiro://file/${ path }?windowId=_blank`,
		macOSBundleIds: [ 'dev.kiro.desktop' ],
		winPaths: [ '%LOCALAPPDATA%\\Programs\\Kiro\\Kiro.exe' ],
		linuxCommands: [ 'kiro' ],
	},
	trae: {
		// translators: "Trae" is the brand name for an IDE and does not need to be translated
		label: () => __( 'Trae' ),
		url: ( path: string ) => `trae://file/${ path }?windowId=_blank`,
		macOSBundleIds: [ 'com.trae.app' ],
		winPaths: [ '%LOCALAPPDATA%\\Programs\\Trae\\Trae.exe' ],
		linuxCommands: [ 'trae' ],
	},
	nova: {
		// translators: "Nova" is the brand name for a code editor and does not need to be translated
		label: () => __( 'Nova' ),
		url: ( path: string ) => `nova://open?path=${ path }`,
		macOSBundleIds: [ 'com.panic.Nova' ],
		winPaths: [],
		linuxCommands: [],
	},
	bbedit: {
		// translators: "BBEdit" is the brand name for a code editor and does not need to be translated
		label: () => __( 'BBEdit' ),
		url: ( path: string ) => `x-bbedit://open?url=file://${ path }`,
		macOSBundleIds: [ 'com.barebones.bbedit' ],
		winPaths: [],
		linuxCommands: [],
	},
	textmate: {
		// translators: "TextMate" is the brand name for a code editor and does not need to be translated
		label: () => __( 'TextMate' ),
		url: ( path: string ) => `txmt://open?url=file://${ path }`,
		macOSBundleIds: [ 'com.macromates.TextMate' ],
		winPaths: [],
		linuxCommands: [],
	},
};

// What an unset editor preference resolves to, shared so the desktop and the
// `studio ui` server offer the same fallback.
export function getFirstInstalledEditor(
	installedApps: Partial< Record< SupportedEditor, boolean > >
): SupportedEditor | null {
	return SUPPORTED_EDITORS.find( ( editor ) => installedApps[ editor ] ) ?? null;
}

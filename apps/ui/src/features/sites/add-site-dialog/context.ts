import { createContext, useContext } from 'react';
import type { SelectedSiteFolder, SiteDetails } from '@/data/core';
import type { ComposerSendAttachments } from '@/data/use-composer-attachments';
import type { SelectedBlueprint } from '@/features/sites/blueprint-selection';
import type { CreateSiteFormDraft, CreateSiteFormError } from '@/features/sites/create-site-form';
import type { ProviderSites, SitesProviderId } from '@studio/providers';
import type { Dispatch, SetStateAction } from 'react';

export type SiteBackup = File | { path: string; name: string };

export interface SetupBrief {
	prompt: string;
	attachments: ComposerSendAttachments;
}

export type CreatedSite = Pick< SiteDetails, 'id' | 'name' > & { path?: string; running?: boolean };

export interface CreatedSetupSite {
	site: CreatedSite;
	chatId?: string;
	brief: SetupBrief | null;
	error?: CreateSiteFormError;
}

export type SetupSource =
	| { type: 'blank' }
	| { type: 'blueprint'; blueprint?: SelectedBlueprint }
	| { type: 'import'; backup?: SiteBackup }
	| { type: 'folder'; folder: SelectedSiteFolder }
	// A static HTML folder or a website URL, imported with `studio site create --from`.
	| { type: 'static'; source: string; name: string }
	| { type: 'connect'; provider: SitesProviderId; remote: ProviderSites[ SitesProviderId ] };

export interface AddSiteContextValue {
	isDialogOpen: () => boolean;
	finishCreation: (
		site: CreatedSite,
		options?: { sessionId?: string; openSite?: () => Promise< void > }
	) => Promise< void >;
	// Announces long work while this dialog is open.
	setProgress: ( message: string | null ) => void;
	// Shows the progress the CLI publishes for this site in place of the panel's.
	followSite: ( siteId: string | undefined ) => void;
	// The header's action slot, for a panel's primary buttons.
	actions: HTMLElement | null;
	formActions: HTMLElement | null;
	isBlueprintValid: boolean;
	// Places a new site in the sidebar group that opened the dialog.
	placeNewSite: ( siteId: string ) => void;
	// What was typed in the setup form, kept while Back shows the starting points.
	setupDraft?: CreateSiteFormDraft;
	setSetupDraft: ( draft: CreateSiteFormDraft ) => void;
	source: SetupSource;
	// Makes a chosen WordPress folder the source unless another source was picked.
	adoptFolder: ( folder: SelectedSiteFolder ) => void;
	folderResetKey: number;
	clearSetupSource: () => void;
	browseBlueprints: () => void;
	onFile: ( file: File ) => void;
	onFolder: () => Promise< void >;
	createdSite?: CreatedSetupSite;
	setCreatedSite: Dispatch< SetStateAction< CreatedSetupSite | undefined > >;
	briefDraftKey: string;
}

export const AddSiteContext = createContext< AddSiteContextValue | null >( null );

export function useAddSite(): AddSiteContextValue {
	const value = useContext( AddSiteContext );
	if ( ! value ) throw new Error( 'useAddSite must be used inside the Add site dialog' );
	return value;
}

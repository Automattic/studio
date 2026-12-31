import { getAiSkillCommands } from '@studio/agent/protocol/slash-commands';
import {
	getThinkingOptions,
	THINKING_SETTINGS,
	type ThinkingSetting,
} from '@studio/agent/protocol/thinking';
import { changeAiSettings } from '@studio/common/lib/ai-provider-tracks';
import { describeAccount, disconnectProvider } from '@studio/common/lib/ai-settings';
import { isAutomatticianFromToken, readAuthToken } from '@studio/common/lib/auth-token';
import { isMultiplayerEnabled } from '@studio/common/lib/multiplayer';
import { readProviderConfig } from '@studio/common/lib/provider-config';
import {
	clampQuotaFraction,
	fetchStudioAssistantQuota,
	formatQuotaPercentage,
	getAddAiCreditsUrl,
	hasPurchasedAiCredits,
	type StudioAssistantQuota,
} from '@studio/common/lib/studio-assistant-quota';
import {
	fetchStudioAssistantTopUpPricing,
	formatTopUpOptionCreditsLabel,
} from '@studio/common/lib/studio-assistant-top-up-pricing';
import { updateSessionMetadata } from '@studio/common/lib/session-metadata';
import { readAgentAutoMode } from '@studio/common/lib/user-settings/user-preferences';
import {
	AI_PROVIDER_IDS,
	findAiModel,
	getAiModels,
	getProvider,
	normalizeProviderId,
	PROVIDER_IDS,
	type AiModelId,
	type AiProviderId,
	type ProviderId,
	type ThinkingLevel,
} from '@studio/providers';
import { getProviderServices } from '@studio/providers/services';
import { __, sprintf } from '@wordpress/i18n';
import { runCommand as runLoginCommand } from 'cli/commands/auth/login';
import { runCommand as runLogoutCommand } from 'cli/commands/auth/logout';
import { runCommand as runCreatePreviewCommand } from 'cli/commands/preview/create';
import { runCommand as runUpdatePreviewCommand } from 'cli/commands/preview/update';
import { runCommand as runPushCommand } from 'cli/commands/push';
import { openBrowser } from 'cli/lib/browser';
import {
	readTerminalNotificationsSetting,
	saveTerminalNotificationsSetting,
	terminalShowsNotifications,
	type TerminalNotificationsSetting,
} from 'cli/lib/notify';
import { getAppLocale } from 'cli/lib/i18n';
import { isProviderConnected } from 'cli/lib/providers';
import { getSnapshotLink, getSnapshotsFromConfig, isSnapshotExpired } from 'cli/lib/snapshots';
import { fetchSyncableSites } from 'cli/lib/sync-api';
import { recordTracksEvent } from 'cli/lib/tracks';
import { Logger, LoggerError } from 'cli/logger';
import type { AiChatUI } from 'cli/ai/ui';

export interface SlashCommandContext {
	ui: AiChatUI;
	currentModel: AiModelId;
	currentProvider: AiProviderId;
	showCapabilitiesOnConnect: boolean;
	switchProvider( provider: AiProviderId, announce?: boolean ): Promise< void >;
	// Connects the provider in the terminal, unless it is connected and `force` isn't set.
	connect( provider: ProviderId, options?: { force?: boolean } ): Promise< void >;
	maybeAutoSwitchProvider(): Promise< void >;
	persistSessionContext(): Promise< void >;
	getSessionId(): Promise< string >;
	// The thinking level this chat picked for the current model; undefined for the default.
	readThinking(): Promise< ThinkingLevel | undefined >;
	persistThinking( thinking: ThinkingSetting ): Promise< void >;
	clearSession(): Promise< void >;
	branchChat(): Promise< void >;
	replyToMessage( query: string ): Promise< void >;
}

type SlashCommandHandler = (
	prompt: string,
	ctx: SlashCommandContext
) => Promise< 'continue' | 'break' >;

export interface SlashCommandDef {
	name: string;
	description: string;
	// What follows the command, such as `[provider]`; a command without one takes nothing after it.
	argument?: string;
	handler?: SlashCommandHandler;
}

export function getActiveSlashCommands(): SlashCommandDef[] {
	// Alphabetical order is what the autocomplete shows for a bare `/`; once
	// the user types a query, fuzzy-match scoring takes over the ordering.
	// With multiplayer on, each bot's settings say what it runs on.
	const unavailable = isMultiplayerEnabled() ? [ 'model', 'provider', 'thinking' ] : [];
	return AI_CHAT_SLASH_COMMANDS.filter( ( { name } ) => ! unavailable.includes( name ) ).sort(
		( a, b ) => a.name.localeCompare( b.name )
	);
}

function isPromptAbortError( error: unknown ): boolean {
	return (
		error instanceof Error &&
		[ 'AbortPromptError', 'CancelPromptError', 'ExitPromptError' ].includes( error.name )
	);
}

/**
 * Print the account's AI credit balance. Which figure exists depends on the
 * account: the server reports the two credit pools only where AI credits are
 * enabled (their absence — not a zero — means the older monthly-cap design),
 * and reports neither when it can't price the account at all.
 */
function showCreditBalance( ctx: SlashCommandContext, quota: StudioAssistantQuota | null ): void {
	const credits = new Intl.NumberFormat();
	if (
		quota &&
		( quota.allowanceRemaining !== undefined || quota.purchasedRemaining !== undefined )
	) {
		// One showInfo for all the lines: each call pads itself with blank
		// lines, so per-line calls read as separate paragraphs.
		const lines = [];
		if ( ( quota.allowanceRemaining ?? 0 ) > 0 ) {
			lines.push(
				sprintf(
					/* translators: %s: number of free AI credits remaining (e.g. 960,000). */
					__( 'Free credits remaining: %s' ),
					credits.format( quota.allowanceRemaining ?? 0 )
				)
			);
		}
		lines.push(
			sprintf(
				/* translators: %s: number of purchased AI credits remaining (e.g. 150,000). */
				__( 'Purchased credits remaining: %s' ),
				credits.format( quota.purchasedRemaining ?? 0 )
			)
		);
		ctx.ui.showInfo( lines.join( '\n' ) );
		return;
	}
	if ( quota && quota.costCap > 0 ) {
		ctx.ui.showInfo(
			sprintf(
				/* translators: %s: percentage of monthly limit used (e.g. 7.5%). */
				__( '%s of monthly limit used' ),
				formatQuotaPercentage( clampQuotaFraction( quota.costUsage, quota.costCap ) )
			)
		);
		return;
	}
	ctx.ui.showInfo( __( 'Studio Code limits are temporarily unavailable.' ) );
}

function getModelLabel( id: AiModelId ): string {
	return findAiModel( id )?.model.label() ?? id;
}

// The provider named after the command, or the one the user picks among `ids`.
async function pickProvider< Id extends ProviderId >(
	ctx: SlashCommandContext,
	prompt: string,
	ids: readonly Id[],
	question: string
): Promise< Id | undefined > {
	const named = prompt.trim().split( /\s+/ )[ 1 ];
	if ( named ) {
		const provider = normalizeProviderId( named, ids );
		if ( ! provider ) {
			ctx.ui.showError(
				sprintf(
					/* translators: 1: what the user typed, 2: a list of provider ids */
					__( 'Unknown provider %1$s. Choose one of: %2$s.' ),
					named,
					ids.join( ', ' )
				)
			);
		}
		return provider;
	}
	const answer = await ctx.ui.askUser( [
		{
			question,
			options: ids.map( ( id ) => ( { label: getProvider( id ).label, description: id } ) ),
		},
	] );
	const selected = Object.values( answer )[ 0 ];
	return ids.find( ( id ) => getProvider( id ).label === selected );
}

// askUser() returns the chosen label, so each label must be unique.
function getPublishSiteOptions< T extends { id: number; name: string; url: string } >(
	sites: T[]
): Array< { label: string; description: string; site: T } > {
	const countBy = ( values: string[] ) => {
		const counts = new Map< string, number >();
		for ( const value of values ) {
			counts.set( value, ( counts.get( value ) ?? 0 ) + 1 );
		}
		return counts;
	};
	const nameCounts = countBy( sites.map( ( s ) => s.name ) );
	const withUrl = sites.map( ( s ) =>
		( nameCounts.get( s.name ) ?? 0 ) > 1 ? `${ s.name } (${ s.url })` : s.name
	);
	const labelCounts = countBy( withUrl );
	return sites.map( ( s, i ) => ( {
		label:
			( labelCounts.get( withUrl[ i ] ) ?? 0 ) > 1 ? `${ withUrl[ i ] } #${ s.id }` : withUrl[ i ],
		description: s.url,
		site: s,
	} ) );
}

export const AI_CHAT_SLASH_COMMANDS: SlashCommandDef[] = [
	{ name: 'queue', description: __( 'Queue a message or manage queued work' ) },
	{
		name: 'auto',
		description: __( 'Switch between Ask and Auto for actions that delete or replace your work' ),
		handler: async ( _prompt, ctx ) => {
			const sessionId = await ctx.getSessionId();
			const on = ! ( await readAgentAutoMode( sessionId ) );
			await updateSessionMetadata( sessionId, { skipConfirmations: on } );
			ctx.ui.setAutoMode( on );
			ctx.ui.showInfo(
				on
					? __(
							'Auto is on for this chat. Studio Code still asks before exposing secrets or risking serious harm. Run /auto again to switch back to Ask.'
					  )
					: __(
							'Ask is on for this chat. Studio Code asks before it deletes or replaces work you didn’t ask it to.'
					  )
			);
			return 'continue';
		},
	},
	{
		name: 'browser',
		description: __( 'Open the active site in the browser' ),
		handler: async ( _prompt, ctx ) => {
			const opened = await ctx.ui.openActiveSiteInBrowser();
			if ( ! opened ) {
				ctx.ui.showInfo( __( 'No site selected. Use ↓ to select a site first.' ) );
			}
			return 'continue';
		},
	},
	{
		name: 'clear',
		description: __( 'Clear the conversation and start a fresh session' ),
		handler: async ( _prompt, ctx ) => {
			await ctx.clearSession();
			return 'continue';
		},
	},
	{
		name: 'credits',
		description: __( 'Show your AI credit balance and buy more' ),
		handler: async ( _prompt, ctx ) => {
			const token = await readAuthToken();
			if ( ! token?.accessToken ) {
				ctx.ui.showInfo( __( 'WordPress.com login required. Use /login to authenticate.' ) );
				return 'continue';
			}

			ctx.ui.showProgress( __( 'Fetching your AI credits…' ) );
			ctx.ui.setBusy( true );
			// Independent endpoints, and neither is a gate on the other: the
			// balance is worth printing when pricing is down, and the top-ups
			// are worth offering when the balance can't be read.
			const [ quota, pricing ] = await Promise.all( [
				fetchStudioAssistantQuota( token.accessToken ),
				getAppLocale().then( ( locale ) =>
					fetchStudioAssistantTopUpPricing( token.accessToken, locale )
				),
			] );
			ctx.ui.setBusy( false );

			showCreditBalance( ctx, quota );

			// Whatever the store priced for this account, in whatever number.
			// With no pricing at all the fixed top-up still checks out, so it
			// stands in rather than leaving the user with nothing to pick.
			const options = pricing?.options ?? [];
			const choices: { label: string; description: string; credits?: number }[] = options.length
				? options.map( ( option ) => ( {
						label: formatTopUpOptionCreditsLabel( option ),
						description: option.display,
						credits: option.credits,
				  } ) )
				: [
						{
							label: __( 'Add AI credits' ),
							description: __( 'Pricing unavailable — opens WordPress.com checkout' ),
						},
				  ];

			try {
				const answer = await ctx.ui.askUser( [
					{
						question: __( 'Select a top-up to buy' ),
						options: choices.map( ( { label, description } ) => ( { label, description } ) ),
					},
				] );
				const selectedLabel = Object.values( answer )[ 0 ] as string;
				const choice = choices.find( ( candidate ) => candidate.label === selectedLabel );
				if ( ! choice ) {
					ctx.ui.showInfo( __( 'No top-up selected.' ) );
					return 'continue';
				}

				// The terminal has nothing for checkout to return to, so the URL
				// carries no `wp-studio://` return parameters.
				const url = getAddAiCreditsUrl( { returnsToDesktop: false, credits: choice.credits } );
				await openBrowser( url );
				// The terminal can't render a link, so the URL goes on its own
				// line, as-is — it stays copyable and most terminals auto-link it.
				ctx.ui.showInfo(
					__( 'Opening WordPress.com checkout. If your browser didn’t open, use the link below:' ) +
						'\n' +
						url
				);
			} catch ( error ) {
				ctx.ui.setBusy( false );
				if ( isPromptAbortError( error ) ) {
					ctx.ui.showInfo( __( 'Canceled.' ) );
					return 'continue';
				}
				ctx.ui.showError( __( 'Failed to open WordPress.com checkout.' ) );
			}
			return 'continue';
		},
	},
	{
		name: 'connect',
		argument: '[provider]',
		description: __( 'Connect a provider' ),
		handler: async ( prompt, ctx ) => {
			const provider = await pickProvider(
				ctx,
				prompt,
				PROVIDER_IDS.filter( ( id ) => getProvider( id ).account ),
				__( 'Connect a provider' )
			);
			if ( ! provider ) {
				return 'continue';
			}
			try {
				await ctx.connect( provider, { force: true } );
			} catch ( error ) {
				if ( isPromptAbortError( error ) ) {
					ctx.ui.showInfo( __( 'Canceled.' ) );
					return 'continue';
				}
				if ( error instanceof LoggerError ) {
					ctx.ui.showError( error.message );
					return 'continue';
				}
				throw error;
			}
			if ( ! ( await isProviderConnected( provider ) ) ) {
				return 'continue';
			}
			ctx.ui.showSuccess(
				sprintf(
					/* translators: %s: provider name */
					__( 'Connected %s.' ),
					getProvider( provider ).label
				)
			);
			const aiProvider = normalizeProviderId( provider, AI_PROVIDER_IDS );
			if ( aiProvider && ctx.showCapabilitiesOnConnect ) {
				ctx.showCapabilitiesOnConnect = false;
				await ctx.switchProvider( aiProvider );
				ctx.ui.showCapabilities();
			}
			return 'continue';
		},
	},
	{
		name: 'disconnect',
		argument: '[provider]',
		description: __( 'Disconnect a provider' ),
		handler: async ( prompt, ctx ) => {
			const connected: ProviderId[] = [];
			for ( const id of PROVIDER_IDS ) {
				if ( await isProviderConnected( id ) ) {
					connected.push( id );
				}
			}
			if ( ! connected.length ) {
				ctx.ui.showInfo( __( 'No provider is connected.' ) );
				return 'continue';
			}
			const provider = await pickProvider( ctx, prompt, connected, __( 'Disconnect a provider' ) );
			if ( ! provider ) {
				return 'continue';
			}
			// Disconnecting WordPress.com is signing out of Studio.
			if ( getProvider( provider ).account?.methods[ 0 ].kind === 'redirect' ) {
				ctx.ui.stop();
				await runLogoutCommand();
				ctx.ui.start();
			} else {
				await changeAiSettings(
					{ action: 'disconnect', provider, surface: 'terminal' },
					() => disconnectProvider( getProviderServices( provider ) ),
					recordTracksEvent
				);
			}
			ctx.ui.showInfo(
				sprintf(
					/* translators: %s: provider name */
					__( 'Disconnected %s.' ),
					getProvider( provider ).label
				)
			);
			await ctx.maybeAutoSwitchProvider();
			return 'continue';
		},
	},
	{
		name: 'login',
		description: __( 'Log in to WordPress.com' ),
		handler: async ( _prompt, ctx ) => {
			ctx.ui.stop();
			await runLoginCommand();
			ctx.ui.start();
			if ( await isProviderConnected( 'wpcom' ) ) {
				const token = await readAuthToken();
				if ( token ) {
					ctx.ui.showSuccess(
						sprintf(
							/* translators: 1: display name, 2: email */
							__( 'Logged in as %1$s (%2$s)' ),
							token.displayName,
							token.email
						)
					);
					ctx.ui.setStatusMessage(
						sprintf(
							/* translators: %s: display name */
							__( 'Logged in as %s' ),
							token.displayName
						)
					);
					if ( ctx.showCapabilitiesOnConnect ) {
						ctx.showCapabilitiesOnConnect = false;
						await ctx.switchProvider( 'wpcom' );
						ctx.ui.showCapabilities();
					}
				}
			} else {
				ctx.ui.setStatusMessage( __( 'Login failed or canceled' ) );
			}
			return 'continue';
		},
	},
	{
		name: 'logout',
		description: __( 'Log out of WordPress.com' ),
		handler: async ( _prompt, ctx ) => {
			ctx.ui.stop();
			await runLogoutCommand();
			ctx.ui.start();
			ctx.ui.setStatusMessage( __( 'Logged out of WordPress.com' ) );
			await ctx.maybeAutoSwitchProvider();
			return 'continue';
		},
	},
	{
		name: 'branch',
		description: __( 'Branch in new chat' ),
		handler: async ( _prompt, ctx ) => {
			try {
				await ctx.branchChat();
			} catch ( error ) {
				ctx.ui.showError( error instanceof Error ? error.message : String( error ) );
			}
			return 'continue';
		},
	},
	{
		name: 'reply',
		description: __( 'Reply to an earlier message' ),
		argument: '[search text]',
		handler: async ( prompt, ctx ) => {
			await ctx.replyToMessage( prompt.replace( /^\/reply\b/, '' ).trim() );
			return 'continue';
		},
	},

	{
		name: 'model',
		description: __( 'Switch the AI model' ),
		handler: async ( _prompt, ctx ) => {
			const account = describeAccount(
				ctx.currentProvider,
				await readProviderConfig( ctx.currentProvider )
			);
			const availableModels = getAiModels(
				ctx.currentProvider,
				account.connected ? account : undefined
			).map( ( model ) => model.id );
			const requiresPaidCredits = ( id: AiModelId ) =>
				findAiModel( id )?.model.requiresPaidAiCredits ?? false;
			// The paid tiers are only offered once the account has bought credits;
			// Automatticians are exempt. The current model always stays listed,
			// so a session already on a paid tier keeps showing what it runs on.
			let offeredModels = availableModels;
			if ( availableModels.some( requiresPaidCredits ) && ! ( await isAutomatticianFromToken() ) ) {
				const token = await readAuthToken();
				const quota = token ? await fetchStudioAssistantQuota( token.accessToken ) : null;
				if ( ! hasPurchasedAiCredits( quota ) ) {
					offeredModels = availableModels.filter(
						( id ) => id === ctx.currentModel || ! requiresPaidCredits( id )
					);
				}
			}
			if ( offeredModels.length < availableModels.length ) {
				ctx.ui.showInfo(
					__( 'Models that need purchased AI credits are hidden — add credits to unlock them.' )
				);
			}
			// Build options and a reverse lookup at the same time so we never
			// have to recover the model id from the label. A startsWith-based
			// match is buggy when one model's label is a prefix of another's
			// (e.g. "GPT 5.6" prefixes "GPT 5.6 Sol" — picking Sol silently
			// returns the other id), so we keep the label → id mapping
			// explicit here and look up by exact match below.
			const labelToId = new Map< string, AiModelId >();
			const modelOptions = offeredModels.map( ( id ) => {
				const label =
					id === ctx.currentModel
						? sprintf(
								/* translators: %s: model name */
								__( '%s (current)' ),
								getModelLabel( id )
						  )
						: getModelLabel( id );
				labelToId.set( label, id );
				return { label, description: id };
			} );
			const answer = await ctx.ui.askUser( [
				{ question: __( 'Select a model' ), options: modelOptions },
			] );
			const selectedLabel = Object.values( answer )[ 0 ] as string;
			const newModel = labelToId.get( selectedLabel );
			if ( newModel && newModel !== ctx.currentModel ) {
				ctx.currentModel = newModel;
				ctx.ui.currentModel = ctx.currentModel;
				ctx.ui.showInfo(
					sprintf(
						/* translators: %s: model name */
						__( 'Switched to %s' ),
						getModelLabel( ctx.currentModel )
					)
				);
				await ctx.persistSessionContext();
			}
			return 'continue';
		},
	},
	{
		name: 'thinking',
		description: __( 'Set how much the model thinks in this chat' ),
		argument: '[level]',
		handler: async ( prompt, ctx ) => {
			const account = describeAccount(
				ctx.currentProvider,
				await readProviderConfig( ctx.currentProvider )
			);
			const model = getAiModels(
				ctx.currentProvider,
				account.connected ? account : undefined
			).find( ( { id } ) => id === ctx.currentModel );
			if ( model?.thinking === false ) {
				ctx.ui.showInfo(
					sprintf(
						/* translators: %s: model name */
						__( 'Studio Code sets how much %s thinks.' ),
						getModelLabel( ctx.currentModel )
					)
				);
				return 'continue';
			}
			const options = getThinkingOptions( getProvider( ctx.currentProvider ).ai?.local );
			const current = ( await ctx.readThinking() ) ?? 'default';
			const named = prompt.trim().split( /\s+/ )[ 1 ]?.toLowerCase();
			let level = named ? THINKING_SETTINGS.find( ( id ) => id === named ) : undefined;
			if ( named && ! level ) {
				ctx.ui.showError(
					sprintf(
						/* translators: 1: what the user typed, 2: a list of thinking levels */
						__( 'Unknown level %1$s. Choose one of: %2$s.' ),
						named,
						THINKING_SETTINGS.join( ', ' )
					)
				);
				return 'continue';
			}
			if ( ! level ) {
				const labelToLevel = new Map< string, ThinkingSetting >();
				const answer = await ctx.ui.askUser( [
					{
						question: __( 'How much should the model think?' ),
						options: THINKING_SETTINGS.map( ( id ) => {
							const label =
								id === current
									? sprintf(
											/* translators: %s: a thinking level, such as Medium */
											__( '%s (current)' ),
											options[ id ].label
									  )
									: options[ id ].label;
							labelToLevel.set( label, id );
							return { label, description: options[ id ].description };
						} ),
					},
				] );
				level = labelToLevel.get( Object.values( answer )[ 0 ] as string );
			}
			if ( level && level !== current ) {
				await ctx.persistThinking( level );
				ctx.ui.showInfo(
					sprintf(
						/* translators: %s: a thinking level, such as Medium */
						__( 'Thinking: %s' ),
						options[ level ].label
					)
				);
			}
			return 'continue';
		},
	},
	{
		name: 'notifications',
		description: __(
			'Choose when the terminal notifies you that Studio Code is done or needs you'
		),
		argument: '[on|off|auto]',
		handler: async ( prompt, ctx ) => {
			const current = await readTerminalNotificationsSetting();
			const labels: Record< TerminalNotificationsSetting, string > = {
				auto: __( 'Auto' ),
				on: __( 'On' ),
				off: __( 'Off' ),
			};
			const descriptions: Record< TerminalNotificationsSetting, string > = {
				auto: __( 'Notify in terminals known to show notifications' ),
				on: __( 'Always notify' ),
				off: __( 'Never notify' ),
			};
			const settings = Object.keys( labels ) as TerminalNotificationsSetting[];
			const named = prompt.trim().split( /\s+/ )[ 1 ]?.toLowerCase();
			let setting = named ? settings.find( ( id ) => id === named ) : undefined;
			if ( named && ! setting ) {
				ctx.ui.showError(
					sprintf(
						/* translators: 1: what the user typed, 2: a list of choices */
						__( 'Unknown choice %1$s. Choose one of: %2$s.' ),
						named,
						settings.join( ', ' )
					)
				);
				return 'continue';
			}
			if ( ! setting ) {
				const labelToSetting = new Map< string, TerminalNotificationsSetting >();
				const answer = await ctx.ui.askUser( [
					{
						question: __( 'When should the terminal notify you?' ),
						options: settings.map( ( id ) => {
							const label =
								id === current
									? sprintf(
											/* translators: %s: a notification setting, such as Auto */
											__( '%s (current)' ),
											labels[ id ]
									  )
									: labels[ id ];
							labelToSetting.set( label, id );
							return { label, description: descriptions[ id ] };
						} ),
					},
				] );
				setting = labelToSetting.get( Object.values( answer )[ 0 ] as string );
			}
			if ( ! setting ) {
				return 'continue';
			}
			if ( setting !== current ) {
				await saveTerminalNotificationsSetting( setting );
			}
			if ( setting === 'auto' ) {
				ctx.ui.showInfo(
					terminalShowsNotifications()
						? __( 'Notifications: Auto. This terminal shows them, so they are on.' )
						: __( 'Notifications: Auto. This terminal may not show them, so they are off.' )
				);
			} else {
				ctx.ui.showInfo(
					sprintf(
						/* translators: %s: a notification setting, such as On */
						__( 'Notifications: %s' ),
						labels[ setting ]
					)
				);
			}
			return 'continue';
		},
	},
	{
		name: 'provider',
		description: __( 'Switch the AI provider' ),
		handler: async ( _prompt, ctx ) => {
			const providerOptions = AI_PROVIDER_IDS.map( ( id ) => ( {
				label:
					id === ctx.currentProvider
						? sprintf(
								/* translators: %s: provider name */
								__( '%s (current)' ),
								getProvider( id ).label
						  )
						: getProvider( id ).label,
				description: id,
			} ) );
			const answer = await ctx.ui.askUser( [
				{ question: __( 'Select an AI provider' ), options: providerOptions },
			] );
			const selectedLabel = Object.values( answer )[ 0 ] as string;
			const newProvider = AI_PROVIDER_IDS.find( ( id ) =>
				selectedLabel.startsWith( getProvider( id ).label )
			);
			if ( newProvider && newProvider !== ctx.currentProvider ) {
				const previousModel = ctx.currentModel;
				try {
					await ctx.connect( newProvider );
					await ctx.switchProvider( newProvider );
					// The prior turns ran on a model the new provider doesn't serve.
					if ( ctx.currentModel !== previousModel ) {
						await ctx.clearSession();
						ctx.ui.showInfo(
							__(
								"Switching across model families starts a fresh conversation — the prior turns aren't carried over."
							)
						);
					}
				} catch ( error ) {
					if ( isPromptAbortError( error ) ) {
						ctx.ui.showInfo(
							sprintf(
								/* translators: %s: provider name */
								__( 'Provider setup canceled. Kept %s.' ),
								getProvider( ctx.currentProvider ).label
							)
						);
						return 'continue';
					}
					if ( error instanceof LoggerError ) {
						ctx.ui.showError( error.message );
						return 'continue';
					}
					throw error;
				}
			}
			return 'continue';
		},
	},
	{
		name: 'preview',
		description: __( 'Push the active site to WordPress.com as a preview' ),
		handler: async ( _prompt, ctx ) => {
			const site = ctx.ui.activeSite;
			if ( ! site ) {
				ctx.ui.showInfo( __( 'No site selected. Use ↓ to select a site first.' ) );
				return 'continue';
			}

			const token = await readAuthToken();
			if ( ! token ) {
				ctx.ui.showInfo( __( 'WordPress.com login required. Use /login to authenticate.' ) );
				return 'continue';
			}

			try {
				const snapshots = await getSnapshotsFromConfig( token.id, site.path );
				const activeSnapshot = snapshots.find( ( s ) => ! isSnapshotExpired( s ) );

				const isUpdate = Boolean( activeSnapshot );
				ctx.ui.showProgress(
					isUpdate
						? __( 'Updating preview site… this may take a moment.' )
						: __( 'Creating preview site… this may take a moment.' )
				);
				ctx.ui.setBusy( true );

				const logger = new Logger( {
					onProgress: ( message, update ) => ctx.ui.setLoaderMessage( message, update ),
				} );
				const preview = activeSnapshot
					? await runUpdatePreviewCommand( site.path, activeSnapshot.url, false, logger )
					: await runCreatePreviewCommand( site.path, undefined, logger );

				ctx.ui.setBusy( false );
				ctx.ui.showSuccess( __( 'Preview site ready!' ) + '\n\n   ' + getSnapshotLink( preview ) );
			} catch ( error ) {
				ctx.ui.setBusy( false );
				if ( error instanceof LoggerError ) {
					ctx.ui.showError( error.message );
				} else {
					ctx.ui.showError( __( 'Failed to create preview site.' ) );
				}
			}
			return 'continue';
		},
	},
	{
		name: 'publish',
		description: __( 'Publish the active site to WordPress.com' ),
		handler: async ( _prompt, ctx ) => {
			const site = ctx.ui.activeSite;
			if ( ! site ) {
				ctx.ui.showInfo( __( 'No site selected. Use ↓ to select a site first.' ) );
				return 'continue';
			}

			const token = await readAuthToken();
			if ( ! token ) {
				ctx.ui.showInfo( __( 'WordPress.com login required. Use /login to authenticate.' ) );
				return 'continue';
			}

			try {
				ctx.ui.showProgress( __( 'Fetching your WordPress.com sites…' ) );
				ctx.ui.setBusy( true );

				const remoteSites = await fetchSyncableSites( token.accessToken );
				const syncable = remoteSites.filter( ( s ) => s.syncSupport === 'syncable' );

				if ( syncable.length === 0 ) {
					ctx.ui.setBusy( false );
					const checkoutUrl = new URL( 'https://wordpress.com/setup/new-hosted-site' );
					checkoutUrl.searchParams.set( 'ref', 'studio' );
					checkoutUrl.searchParams.set( 'section', 'studio-sync' );
					checkoutUrl.searchParams.set( 'showDomainStep', 'true' );
					checkoutUrl.searchParams.set( 'new', site.name );

					await openBrowser( checkoutUrl.toString() );
					ctx.ui.showInfo(
						__(
							'No WordPress.com sites found. Opening WordPress.com to create one — once your site is ready, run /publish again.'
						)
					);
					return 'continue';
				}

				// Let the user pick which site to publish to.
				const siteOptions = getPublishSiteOptions( syncable );
				ctx.ui.setBusy( false );
				const answer = await ctx.ui.askUser( [
					{
						question: __( 'Select a WordPress.com site to publish to' ),
						options: siteOptions.map( ( { label, description } ) => ( { label, description } ) ),
					},
				] );
				const selectedLabel = Object.values( answer )[ 0 ] as string;
				const remoteSite = siteOptions.find( ( option ) => option.label === selectedLabel )?.site;
				if ( ! remoteSite ) {
					ctx.ui.showInfo( __( 'No site selected.' ) );
					return 'continue';
				}

				const publishLabel = __( 'Publish' );
				const confirmation = await ctx.ui.askUser( [
					{
						question: sprintf(
							__( 'Publish to %s? This replaces the content of that site.' ),
							remoteSite.url
						),
						options: [
							{ label: publishLabel, description: remoteSite.url },
							{ label: __( 'Cancel' ), description: '' },
						],
					},
				] );
				if ( Object.values( confirmation )[ 0 ] !== publishLabel ) {
					ctx.ui.showInfo( __( 'Publish canceled.' ) );
					return 'continue';
				}

				ctx.ui.showProgress(
					sprintf( __( 'Publishing to %s… this may take several minutes.' ), remoteSite.name )
				);
				ctx.ui.setBusy( true );

				const pushed = await runPushCommand(
					site.path,
					[ 'all' ],
					String( remoteSite.id ),
					new Logger( {
						onProgress: ( message, update ) => ctx.ui.setLoaderMessage( message, update ),
					} ),
					{
						confirmOverwriteLiveChanges: async ( message ) => {
							ctx.ui.setBusy( false );
							const overwriteLabel = __( 'Publish anyway' );
							const overwrite = await ctx.ui.askUser( [
								{
									question: message,
									options: [
										{ label: overwriteLabel, description: remoteSite.url },
										{ label: __( 'Cancel' ), description: '' },
									],
								},
							] );
							ctx.ui.setBusy( true );
							return Object.values( overwrite )[ 0 ] === overwriteLabel;
						},
					}
				);

				ctx.ui.setBusy( false );
				if ( ! pushed ) {
					ctx.ui.showInfo( __( 'Publish canceled.' ) );
					return 'continue';
				}
				ctx.ui.showSuccess(
					sprintf( __( 'Published to %s' ), remoteSite.url ) + '\n\n   ' + remoteSite.url
				);
			} catch ( error ) {
				ctx.ui.setBusy( false );
				if ( isPromptAbortError( error ) ) {
					ctx.ui.showInfo( __( 'Publish canceled.' ) );
					return 'continue';
				}
				if ( error instanceof LoggerError ) {
					ctx.ui.showError( error.message );
				} else {
					ctx.ui.showError( __( 'Failed to publish site.' ) );
				}
			}
			return 'continue';
		},
	},
	{
		name: 'swag',
		description: __( 'Treat yourself to some WordPress swag' ),
		handler: async () => {
			await openBrowser( 'https://mercantile.wordpress.org/' );
			return 'continue';
		},
	},
	{
		name: 'exit',
		description: __( 'Exit the chat' ),
		handler: async () => 'break',
	},
	...getAiSkillCommands(),
];

import { formatTopUpOptionCreditsLabel } from '@studio/common/lib/studio-assistant-top-up-pricing';
import {
	DEFAULT_CHECKPOINT_RETENTION,
	type CheckpointRetention,
} from '@studio/common/lib/user-settings/preferences';
import {
	clampQuotaFraction,
	formatCreditPercentage,
	formatQuotaPercentage,
	formatQuotaResetDate,
	getAiCreditPools,
	getAiCreditStatus,
	LOW_CREDIT_FRACTION,
	getStudioCodeAiAccessState,
} from '@studio/common/lib/studio-assistant-quota';
import {
	RadioButton,
	Progress,
	Menu,
	Field,
	FieldContent,
	FieldDescription,
	FieldTitle,
	Button,
	IconButton,
} from '@studio/ds';
import { EllipsisVerticalIcon } from '@studio/ds/icons';
import { __, _n, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';

import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useConnector } from '@/data/core';
import { useAgenticFeatures } from '@/data/queries/use-agentic-features';
import { useStudioAssistantQuota } from '@/data/queries/use-assistant-quota';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { useBilling } from '@/data/queries/use-billing';
import { useCheckpointStorage } from '@/data/queries/use-checkpoints';
import { useSiteLimits } from '@/data/queries/use-site-limits';
import {
	useDeleteAllSnapshots,
	useSnapshotUsage,
	useSnapshots,
} from '@/data/queries/use-snapshots';
import { useStudioAssistantTopUpPricing } from '@/data/queries/use-top-up-pricing';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { useSaveUserPreferences, useUserPreferences } from '@/data/queries/use-user-preferences';
import { ClearAllCheckpointsDialog, formatCheckpointSize } from '@/features/checkpoints';
import {
	AiAccessRequiredNotice,
	AiBlockedNotice,
	useOpenAiCreditsCheckout,
} from '@/features/credits';
import { SettingsHelpLink } from '../settings-help-link';
import { SigninNotice } from '@/features/settings/agentic-signin-banner';
import { OfflineNotice } from '@/features/settings/offline-banner';
import { SettingsGroup, SettingsRow, SettingsSelect, SettingsToggle } from './rows';
import styles from './style.module.css';
import type { PlanPurchase, SiteLimit } from '@/data/core';
import type { ReactNode } from 'react';

const DEFAULT_PREVIEW_SITE_LIMIT = 10;

// Stands in for a figure we can't read: a hatched bar fills the row the real
// meter would occupy, so the section reads as disabled, not empty.
function UnavailableMeter() {
	return <div className={ styles.unavailableBar } role="img" aria-label={ __( 'Unavailable' ) } />;
}

function UsageProgressBar( {
	fraction,
	intent,
}: {
	fraction: number;
	intent?: 'warning' | 'critical' | 'exhausted';
} ) {
	return <Progress variant="meter" value={ fraction * 100 } intent={ intent } aria-hidden="true" />;
}

// A meter row: its figure on the left, a secondary figure on the right, the bar below.
function MeterRow( {
	label,
	detail,
	settingId,
	children,
}: {
	label: ReactNode;
	detail?: ReactNode;
	// Lets search and settings links reveal the row.
	settingId?: string;
	children?: ReactNode;
} ) {
	return (
		<Field
			className={ styles.meterRow }
			data-settings-row={ settingId ? '' : undefined }
			data-setting-id={ settingId }
		>
			<div className={ styles.meterSummary }>
				<FieldTitle className={ styles.meterLabel }>{ label }</FieldTitle>
				{ detail ? <FieldDescription width="full">{ detail }</FieldDescription> : null }
			</div>
			{ children }
		</Field>
	);
}

function CreditPurchaseRow() {
	const locale = useUserLocale();
	const openCheckout = useOpenAiCreditsCheckout();
	const { data: pricing, isLoading } = useStudioAssistantTopUpPricing();
	const options = pricing?.options ?? [];
	const groupId = useId();
	const packTitle = __( 'Top up your credits' );
	const selectedPack = useRef< HTMLInputElement >( null );
	const checkoutButton = useRef< HTMLButtonElement >( null );
	const checkoutDescriptionId = useId();
	const [ credits, setCredits ] = useState( 200_000 );
	const selected = options.find( ( option ) => option.credits === credits ) ?? options[ 0 ];
	useLayoutEffect( () => {
		if ( ! isLoading && document.activeElement === checkoutButton.current ) {
			selectedPack.current?.focus();
		}
	}, [ isLoading ] );

	return (
		<SettingsRow
			stacked
			settingId="add-credits"
			title={ packTitle }
			description={
				<>
					<span id={ groupId }>{ __( 'Purchased credits never expire.' ) }</span>{ ' ' }
					<SettingsHelpLink docsLinksKey="docsAiCredits" />
				</>
			}
		>
			<div className={ styles.creditPurchase }>
				{ options.length > 0 && (
					<div
						role="radiogroup"
						aria-describedby={ groupId }
						aria-label={ packTitle }
						className={ styles.creditPacks }
					>
						{ options.map( ( option ) => (
							<RadioButton
								key={ option.credits }
								ref={ selected.credits === option.credits ? selectedPack : undefined }
								size="xl"
								className={ styles.creditPackCard }
								name={ groupId }
								checked={ selected.credits === option.credits }
								onChange={ () => setCredits( option.credits ) }
								aria-label={ sprintf(
									__( '%1$s credits for %2$s' ),
									new Intl.NumberFormat( locale ).format( option.credits ),
									option.display
								) }
							>
								<span className={ styles.creditPackLabel }>
									<span>{ option.display }</span>
									<span className={ styles.creditPackQuantity }>
										{ formatTopUpOptionCreditsLabel( option, locale ) }
									</span>
								</span>
							</RadioButton>
						) ) }
					</div>
				) }
				<div className={ styles.creditCheckout } data-control-size="lg">
					<Button
						variant="neutral"
						aria-describedby={ checkoutDescriptionId }
						ref={ checkoutButton }
						loading={ isLoading }
						onClick={ () => openCheckout( selected?.credits ) }
					>
						{ __( 'Buy credits' ) }
					</Button>
					<FieldDescription
						id={ checkoutDescriptionId }
						width="full"
						className={ styles.checkoutNote }
					>
						{ __( 'You’ll complete your purchase on WordPress.com.' ) }
					</FieldDescription>
				</div>
			</div>
		</SettingsRow>
	);
}

function CreditBalance( { pool }: { pool: ReturnType< typeof getAiCreditPools >[ number ] } ) {
	const locale = useUserLocale();
	const freeFraction = pool.kind === 'free' ? pool.fraction : null;
	const remaining = sprintf(
		/* translators: %s: exact number of AI credits remaining. */
		_n( '%s credit remaining', '%s credits remaining', pool.remaining ),
		new Intl.NumberFormat( locale ).format( pool.remaining )
	);
	return (
		<Field className={ styles.creditBalance }>
			<FieldContent>
				<FieldTitle>
					{ pool.kind === 'free' ? __( 'Free allowance' ) : __( 'Purchased credits' ) }
				</FieldTitle>
				<div className={ styles.meterSummary }>
					<FieldDescription width="full">{ remaining }</FieldDescription>
					{ freeFraction !== null && (
						<FieldDescription width="full">
							{ sprintf(
								/* translators: %s: percentage remaining. */
								__( '%s left' ),
								formatCreditPercentage( freeFraction, locale )
							) }
						</FieldDescription>
					) }
				</div>
			</FieldContent>
			{ freeFraction !== null && (
				<UsageProgressBar
					fraction={ freeFraction }
					intent={ freeFraction <= LOW_CREDIT_FRACTION ? 'exhausted' : undefined }
				/>
			) }
		</Field>
	);
}

function AiCreditsRows( {
	query,
	accessState,
}: {
	query: ReturnType< typeof useStudioAssistantQuota >;
	accessState: ReturnType< typeof getStudioCodeAiAccessState >;
} ) {
	const { data: quota, isLoading, isError, refetch } = query;
	const locale = useUserLocale();

	if ( isLoading ) {
		return (
			<MeterRow label={ __( 'Loading…' ) }>
				<UsageProgressBar fraction={ 0 } />
			</MeterRow>
		);
	}
	if ( isError ) {
		return (
			<MeterRow label={ __( 'AI usage is currently unavailable.' ) }>
				<div>
					<Button onClick={ () => void refetch() }>{ __( 'Refresh' ) }</Button>
				</div>
			</MeterRow>
		);
	}
	if ( accessState !== 'available' ) {
		return (
			<Field>
				<FieldDescription width="full">
					{ accessState === 'blocked' ? (
						<AiBlockedNotice />
					) : (
						<AiAccessRequiredNotice quota={ quota } />
					) }
				</FieldDescription>
			</Field>
		);
	}
	if ( quota && quota.costCap > 0 ) {
		const fraction = 1 - clampQuotaFraction( quota.costUsage, quota.costCap );
		return (
			<MeterRow
				label={
					quota.costResetDate
						? sprintf(
								/* translators: %1$s: percentage of monthly limit left (e.g. 7.5%). %2$s: date the limit resets (e.g. July 1, 2026). */
								__( '%1$s of monthly limit left (resets on %2$s)' ),
								formatQuotaPercentage( fraction, locale ),
								formatQuotaResetDate( quota.costResetDate, locale )
						  )
						: sprintf(
								/* translators: %s: percentage of monthly limit left (e.g. 7.5%). */
								__( '%s of monthly limit left' ),
								formatQuotaPercentage( fraction, locale )
						  )
				}
			>
				<UsageProgressBar fraction={ fraction } />
			</MeterRow>
		);
	}
	return <MeterRow label={ __( 'Credit balance unavailable.' ) } />;
}

function PreviewSitesRow( { userId }: { userId: number } ) {
	const connector = useConnector();
	const { data: snapshots, isLoading } = useSnapshots( userId );
	const { data: snapshotUsage, isLoading: isLoadingSnapshotUsage } = useSnapshotUsage( userId );
	const deleteAllSnapshots = useDeleteAllSnapshots( userId );
	const siteCount = snapshotUsage?.siteCount ?? snapshots?.length ?? 0;
	const siteLimit = snapshotUsage?.siteLimit ?? DEFAULT_PREVIEW_SITE_LIMIT;
	const snapshotCreationBlocked = snapshotUsage?.siteCreationBlocked ?? false;
	const isLoadingPreviewUsage = isLoading || isLoadingSnapshotUsage || deleteAllSnapshots.isPending;
	const isDisabled = siteCount === 0 || snapshotCreationBlocked || isLoadingPreviewUsage;
	// Empty while loading: a bar still filled from the previous figure would
	// contradict the "Loading…" row next to it.
	const fraction = isLoadingPreviewUsage ? 0 : clampQuotaFraction( siteCount, siteLimit );
	const deletePreviewSitesLabel = deleteAllSnapshots.isPending
		? __( 'Deleting all preview sites…' )
		: __( 'Delete all preview sites' );

	const handleDelete = async () => {
		if ( isDisabled ) {
			return;
		}
		const confirmed = await connector.confirmDeleteAllPreviewSites();
		if ( confirmed ) {
			deleteAllSnapshots.mutate();
		}
	};

	if ( snapshotCreationBlocked ) {
		return (
			<MeterRow
				settingId="preview-site-usage"
				label={ __( 'Preview sites are not available for your account.' ) }
			/>
		);
	}
	return (
		<MeterRow
			settingId="preview-site-usage"
			label={
				isLoadingPreviewUsage
					? __( 'Loading…' )
					: sprintf(
							/* translators: 1: number of active preview sites, 2: maximum allowed */
							_n(
								'%1$d of %2$d active preview site',
								'%1$d of %2$d active preview sites',
								siteCount
							),
							siteCount,
							siteLimit
					  )
			}
			detail={
				<Menu.Root modal={ false }>
					<Menu.Trigger
						render={
							<IconButton
								variant="outline"
								icon={ <EllipsisVerticalIcon /> }
								label={ __( 'Preview site actions' ) }
								disabled={ isDisabled }
							/>
						}
					/>
					<Menu.Popup side="bottom" align="end">
						<Menu.Item destructive disabled={ isDisabled } onClick={ () => void handleDelete() }>
							{ deletePreviewSitesLabel }
						</Menu.Item>
					</Menu.Popup>
				</Menu.Root>
			}
		>
			<UsageProgressBar fraction={ fraction } />
			{ deleteAllSnapshots.error ? (
				<FieldDescription
					width="full"
					error={ __( 'An error occurred while deleting all preview sites. Please try again.' ) }
				/>
			) : null }
		</MeterRow>
	);
}

export function PreviewSitesUsage() {
	const { data: user } = useAuthUser();
	const { reason } = useAgenticFeatures();
	const unavailable = reason !== null || ! user;
	return (
		<div className={ unavailable ? styles.usageDisabled : undefined }>
			<SettingsGroup
				settingId="preview-sites"
				title={ __( 'Preview links' ) }
				description={
					<>
						{ __( 'Preview links expire after about a week without an update.' ) }{ ' ' }
						<SettingsHelpLink url="https://wordpress.studio/docs/preview-sites/" />
					</>
				}
			>
				{ unavailable ? (
					<Field>
						<UnavailableMeter />
					</Field>
				) : (
					<PreviewSitesRow userId={ user.id } />
				) }
			</SettingsGroup>
		</div>
	);
}

function planDescription( plan: PlanPurchase, date: string ): string {
	if ( ! plan.autoRenew ) {
		/* translators: %s: the date the plan ends, e.g. December 19, 2026. */
		return sprintf( __( 'Ends on %s' ), date );
	}
	return plan.period === 'yearly'
		? /* translators: %s: the date the plan renews, e.g. December 19, 2026. */
		  sprintf( __( 'Billed yearly, renews on %s' ), date )
		: /* translators: %s: the date the plan renews, e.g. December 19, 2026. */
		  sprintf( __( 'Billed monthly, renews on %s' ), date );
}

// The plan and its receipts, shown where the connector has them (Studio Cloud).
function PlanUsage() {
	const connector = useConnector();
	const locale = useUserLocale();
	const { data: billing } = useBilling();
	if ( ! billing ) {
		return null;
	}
	const { plan, receipts } = billing;
	const open = ( url: string ) => () => void connector.openExternalUrl( url );
	return (
		<>
			{ plan ? (
				<SettingsGroup title={ __( 'Plan' ) }>
					<SettingsRow
						settingId="plan"
						title={ plan.name }
						description={
							plan.expiresAt
								? planDescription( plan, formatQuotaResetDate( plan.expiresAt, locale ) )
								: undefined
						}
					>
						{ plan.renewUrl && ! plan.autoRenew ? (
							<Button onClick={ open( plan.renewUrl ) }>{ __( 'Renew' ) }</Button>
						) : null }
						<Button onClick={ open( plan.manageUrl ) }>{ __( 'Manage' ) }</Button>
					</SettingsRow>
				</SettingsGroup>
			) : null }
			{ receipts.length ? (
				<SettingsGroup title={ __( 'Receipts' ) }>
					{ receipts.slice( 0, 5 ).map( ( receipt ) => (
						<SettingsRow
							key={ receipt.id }
							title={ formatQuotaResetDate( receipt.date, locale ) }
							description={ `${ receipt.amount } · ${ receipt.items.join( ', ' ) }` }
						>
							<Button onClick={ open( receipt.url ) }>{ __( 'View' ) }</Button>
						</SettingsRow>
					) ) }
				</SettingsGroup>
			) : null }
		</>
	);
}

// The plan's limits on sites, shown where the connector has them (Studio Cloud).
function SiteLimitsUsage() {
	const locale = useUserLocale();
	const { data: limits } = useSiteLimits();
	if ( ! limits || ( ! limits.sites && ! limits.runningSites && ! limits.storage ) ) {
		return null;
	}
	const gigabytes = ( bytes: number ) =>
		new Intl.NumberFormat( locale, { maximumFractionDigits: 1 } ).format( bytes / 1024 ** 3 );
	const meter = ( { used, limit }: SiteLimit ) => (
		<UsageProgressBar
			fraction={ clampQuotaFraction( used, limit ) }
			intent={ used >= limit ? 'warning' : undefined }
		/>
	);
	return (
		<SettingsGroup title={ __( 'Sites' ) }>
			{ limits.sites ? (
				<MeterRow
					settingId="site-limit"
					label={ sprintf(
						/* translators: 1: number of sites, 2: the most the plan allows */
						_n( '%1$d of %2$d site', '%1$d of %2$d sites', limits.sites.limit ),
						limits.sites.used,
						limits.sites.limit
					) }
					detail={
						limits.sites.used >= limits.sites.limit
							? __( 'Delete a site to create a new one.' )
							: undefined
					}
				>
					{ meter( limits.sites ) }
				</MeterRow>
			) : null }
			{ limits.runningSites ? (
				<MeterRow
					settingId="running-site-limit"
					label={ sprintf(
						/* translators: 1: number of running sites, 2: the most the plan allows at once */
						_n(
							'%1$d of %2$d site running at once',
							'%1$d of %2$d sites running at once',
							limits.runningSites.limit
						),
						limits.runningSites.used,
						limits.runningSites.limit
					) }
					detail={
						limits.runningSites.used >= limits.runningSites.limit
							? __( 'Stop a site to start another.' )
							: undefined
					}
				>
					{ meter( limits.runningSites ) }
				</MeterRow>
			) : null }
			{ limits.storage ? (
				<MeterRow
					settingId="storage-limit"
					label={ sprintf(
						/* translators: 1: storage used in GB, e.g. 1.2. 2: storage the plan includes in GB, e.g. 6 */
						__( '%1$s GB of %2$s GB of storage used' ),
						gigabytes( limits.storage.used ),
						gigabytes( limits.storage.limit )
					) }
					detail={
						limits.storage.used >= limits.storage.limit * 0.9
							? __( 'Delete sites you no longer need to free up space.' )
							: undefined
					}
				>
					<UsageProgressBar
						fraction={ clampQuotaFraction( limits.storage.used, limits.storage.limit ) }
						intent={ limits.storage.used >= limits.storage.limit * 0.9 ? 'warning' : undefined }
					/>
				</MeterRow>
			) : null }
		</SettingsGroup>
	);
}

// The app's checkpoint settings, and the space every site's checkpoints use.
function CheckpointsUsage() {
	const locale = useUserLocale();
	const { data: preferences } = useUserPreferences();
	const savePreferences = useSaveUserPreferences();
	const storage = useCheckpointStorage();
	const [ clearing, setClearing ] = useState( false );
	const size = formatCheckpointSize( storage.data ?? 0, locale );
	return (
		<SettingsGroup
			title={ __( 'Checkpoints' ) }
			description={ __(
				'A checkpoint saves a site’s files and database, so you can restore them later.'
			) }
		>
			<SettingsRow
				settingId="checkpoints-enabled"
				title={ __( 'Save checkpoints automatically' ) }
				description={ __(
					'Before each chat message, pull and import. Change it for a site in its settings.'
				) }
			>
				<SettingsToggle
					label={ __( 'Save checkpoints automatically' ) }
					checked={ preferences?.checkpointsEnabled ?? true }
					disabled={ ! preferences }
					onChange={ ( checkpointsEnabled ) => savePreferences.mutate( { checkpointsEnabled } ) }
				/>
			</SettingsRow>
			<SettingsRow
				settingId="checkpoint-retention"
				title={ __( 'Keep checkpoints for' ) }
				description={ __( 'Checkpoints you save yourself are kept until you delete them.' ) }
			>
				<SettingsSelect< CheckpointRetention >
					label={ __( 'Keep checkpoints for' ) }
					value={ preferences?.checkpointRetention ?? DEFAULT_CHECKPOINT_RETENTION }
					disabled={ ! preferences }
					options={ [
						{ value: '7', label: __( '7 days' ) },
						{ value: '30', label: __( '30 days' ) },
						{ value: '90', label: __( '90 days' ) },
						{ value: 'forever', label: __( 'Forever' ) },
					] }
					onChange={ ( checkpointRetention ) => savePreferences.mutate( { checkpointRetention } ) }
				/>
			</SettingsRow>
			<SettingsRow
				settingId="checkpoint-storage"
				title={ __( 'Checkpoint storage' ) }
				description={
					storage.isSuccess
						? sprintf(
								/* translators: %s: disk space, e.g. 1.2 GB */
								__( 'Every site’s checkpoints use %s.' ),
								size
						  )
						: undefined
				}
			>
				<Button disabled={ ! storage.data } onClick={ () => setClearing( true ) }>
					{ __( 'Clear all' ) }
				</Button>
			</SettingsRow>
			<ClearAllCheckpointsDialog
				open={ clearing }
				size={ size }
				onClose={ () => setClearing( false ) }
			/>
		</SettingsGroup>
	);
}

export function UsagePanel() {
	// Same signed-out/offline split the rest of the app banners use. Either way
	// the figures can't be read or refreshed, so the meters go disabled rather
	// than presenting a stale number as current.
	const { reason } = useAgenticFeatures();
	const { capabilities } = useConnector();
	const unavailable = reason !== null;
	// The balance may have changed outside the app (e.g. a credits purchase on
	// WordPress.com), so opening the panel always fetches a fresh figure.
	const query = useStudioAssistantQuota( { enabled: ! unavailable, refetchOnMount: 'always' } );
	const { data: quota, isLoading, isError } = query;
	const accessState = quota ? getStudioCodeAiAccessState( quota ) : 'available';
	// The server includes the per-pool balances only when AI credits are
	// enabled for the account (STU-2235); their absence — not a 0 — means the
	// pre-credits design should render.
	const showsCreditBalances =
		! isLoading &&
		! isError &&
		accessState === 'available' &&
		!! quota &&
		( quota.allowanceRemaining !== undefined || quota.purchasedRemaining !== undefined );
	const creditStatus = quota && getAiCreditStatus( quota );
	const canAddCredits =
		quota &&
		accessState === 'available' &&
		( ( showsCreditBalances && quota.hasPaymentMethod ) || creditStatus?.state === 'empty' );

	return (
		<div className={ styles.preferencesPanel }>
			<div className={ clsx( styles.preferencesPanel, unavailable && styles.usageDisabled ) }>
				{ reason === 'offline' ? <OfflineNotice /> : null }
				{ reason === 'signed-out' ? <SigninNotice source="settings" /> : null }
				{ ( unavailable || ! showsCreditBalances ) && (
					<SettingsGroup settingId="ai-credits" title={ __( 'WordPress.com AI' ) }>
						{ unavailable ? (
							<Field>
								<UnavailableMeter />
							</Field>
						) : (
							<AiCreditsRows query={ query } accessState={ accessState } />
						) }
					</SettingsGroup>
				) }
				{ ! unavailable && showsCreditBalances && (
					<SettingsGroup
						settingId="ai-credits"
						title={ __( 'WordPress.com AI credits' ) }
						description={
							quota.allowanceRemaining !== undefined || ! canAddCredits ? (
								<>
									{ quota.allowanceRemaining !== undefined &&
										__(
											'Your one-time free allowance is used before any credits you buy.'
										) }{ ' ' }
									{ ! canAddCredits && <SettingsHelpLink docsLinksKey="docsAiCredits" /> }
								</>
							) : undefined
						}
					>
						{ getAiCreditPools( quota ).map( ( pool ) => (
							<CreditBalance key={ pool.kind } pool={ pool } />
						) ) }
					</SettingsGroup>
				) }
				{ ! unavailable && canAddCredits ? (
					<SettingsGroup title={ __( 'Buy credits' ) }>
						<CreditPurchaseRow />
					</SettingsGroup>
				) : null }
				<PlanUsage />
				<SiteLimitsUsage />
			</div>
			{ /* Needs no WordPress.com account, so it stays usable when signed out or offline. */ }
			{ capabilities.checkpoints ? <CheckpointsUsage /> : null }
		</div>
	);
}

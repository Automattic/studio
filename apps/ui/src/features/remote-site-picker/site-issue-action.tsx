import { Alert, AlertDescription, AlertTitle, Button, Spinner } from '@studio/ds';
import { ExternalLinkIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useConnector } from '@/data/core';
import { useHostingActivation } from './use-hosting-activation';
import type { ProviderSites, SiteLink, SitesProviderId } from '@studio/providers';

export function SiteIssueAction( {
	provider,
	site,
	issue,
	action,
	className,
	disabled,
	localSiteId,
}: {
	provider: SitesProviderId;
	site: ProviderSites[ SitesProviderId ];
	issue?: string | null;
	action?: SiteLink;
	className?: string;
	disabled?: boolean;
	localSiteId?: string;
} ) {
	const connector = useConnector();
	const hosting = useHostingActivation( { provider, site, action, localSiteId } );
	const { progress, failure, transferred, link, triggerRef } = hosting;

	return (
		<>
			{ issue && ! progress && ! transferred && <p>{ issue }</p> }
			{ progress && (
				<Alert variant="info" role="status">
					<Spinner aria-hidden="true" />
					<AlertTitle>{ progress }</AlertTitle>
					<AlertDescription>{ __( 'This can take a few minutes.' ) }</AlertDescription>
				</Alert>
			) }
			{ failure && (
				<Alert variant={ transferred ? 'info' : 'destructive' }>
					{ failure.map( ( message, index ) => (
						<AlertDescription key={ index }>{ message }</AlertDescription>
					) ) }
				</Alert>
			) }
			{ ! progress && ( hosting.canActivate || hosting.checking || hosting.confirming ) ? (
				<Button
					ref={ triggerRef }
					type="button"
					variant="inline-accent"
					size="inline"
					className={ className }
					disabled={ disabled }
					loading={ hosting.checking }
					onClick={ () => void hosting.start() }
				>
					{ __( 'Activate hosting features' ) }
				</Button>
			) : (
				! progress &&
				link && (
					<Button
						type="button"
						variant="inline-accent"
						size="inline"
						className={ className }
						onClick={ () => void connector.openExternalUrl( link.url ) }
					>
						{ link.title }
						<ExternalLinkIcon data-icon="inline-end" />
					</Button>
				)
			) }
			{ hosting.dialog }
		</>
	);
}

import { useOffline } from '@studio/ds/hooks';
import {
	Alert,
	AlertActions,
	AlertDescription,
	AlertTitle,
	Button,
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from '@studio/ds';
import { useNavigate } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { addLiveSite, useLiveSitesEnabled, useLiveSitesState } from '@/data/live-sites';
import { useAuthUser, useLogin } from '@/data/queries/use-auth-user';
import { useAccountSites } from '@/data/queries/use-remote-sites';
import {
	RemoteSiteCard,
	RemoteSitePicker,
	RemoteSitePickerSkeleton,
} from '@/features/remote-site-picker';
import { LiveSitesHeader } from './live-sites-header';
import styles from './style.module.css';

// Lists the live sites and offers the account's WordPress.com sites to add as one.
export function LiveSitesPage() {
	const enabled = useLiveSitesEnabled();
	const { sites } = useLiveSitesState();
	const navigate = useNavigate();
	const isOffline = useOffline();
	const { data: user } = useAuthUser();
	const login = useLogin( { source: 'unknown' } );
	const accountSites = useAccountSites( 'wpcom', { enabled } );
	const open = ( blogId: number ) =>
		void navigate( { to: '/live-sites/$blogId', params: { blogId: String( blogId ) } } );

	if ( ! enabled ) {
		return (
			<div className={ styles.page }>
				<LiveSitesHeader />
				<Empty>
					<EmptyHeader>
						<EmptyTitle>{ __( 'Live sites are off' ) }</EmptyTitle>
						<EmptyDescription>
							{ __( 'Turn on live sites in Settings to work on WordPress.com sites live.' ) }
						</EmptyDescription>
					</EmptyHeader>
				</Empty>
			</div>
		);
	}

	const added = new Set( sites.map( ( site ) => site.blogId ) );
	const available = ( accountSites.data ?? [] ).filter( ( site ) => ! added.has( site.id ) );

	return (
		<div className={ styles.page }>
			<LiveSitesHeader>
				<h1 className={ styles.headerTitle }>{ __( 'Live sites' ) }</h1>
			</LiveSitesHeader>
			<div className={ styles.pageBody }>
				<p className={ styles.intro }>
					{ __(
						'Work on a WordPress.com site directly, with no local copy. The site’s own agent makes the changes on the live site. This is an experiment, and it works only on sites where the site agent is available to you.'
					) }
				</p>
				{ sites.length > 0 && (
					<section className={ styles.section }>
						<h2 className={ styles.sectionTitle }>{ __( 'Your live sites' ) }</h2>
						<ul className={ styles.siteList }>
							{ sites.map( ( site ) => (
								<RemoteSiteCard
									key={ site.blogId }
									name={ site.name }
									url={ site.url }
									onSelect={ () => open( site.blogId ) }
								/>
							) ) }
						</ul>
					</section>
				) }
				<section className={ styles.section }>
					<h2 className={ styles.sectionTitle }>{ __( 'Add a live site' ) }</h2>
					{ ! user ? (
						<div className={ styles.signIn }>
							<p className={ styles.muted }>
								{ __( 'Log in to WordPress.com to add one of your sites.' ) }
							</p>
							{ login.error ? (
								<p role="alert" className={ styles.error }>
									{ login.error instanceof Error ? login.error.message : String( login.error ) }
								</p>
							) : null }
							<Button loading={ login.isPending } onClick={ () => login.mutate() }>
								{ __( 'Log in' ) }
							</Button>
						</div>
					) : isOffline ? (
						<p className={ styles.muted }>
							{ __( 'Reconnect to load your WordPress.com sites.' ) }
						</p>
					) : accountSites.isPending ? (
						<RemoteSitePickerSkeleton label={ __( 'Loading your sites…' ) } />
					) : accountSites.isError ? (
						<Alert variant="destructive">
							<AlertTitle>{ __( "We couldn't load your sites" ) }</AlertTitle>
							<AlertDescription>{ __( 'Check your connection and try again.' ) }</AlertDescription>
							<AlertActions>
								<Button
									loading={ accountSites.isFetching }
									onClick={ () => void accountSites.refetch() }
								>
									{ __( 'Retry' ) }
								</Button>
							</AlertActions>
						</Alert>
					) : available.length === 0 ? (
						<p className={ styles.muted }>{ __( 'No more WordPress.com sites to add.' ) }</p>
					) : (
						<RemoteSitePicker
							items={ available }
							getKey={ ( site ) => site.id }
							getSearchText={ ( site ) => `${ site.name } ${ site.url }` }
							isAvailable={ () => true }
							renderItem={ ( site ) => (
								<RemoteSiteCard
									name={ site.name }
									url={ site.url }
									onSelect={ () => {
										addLiveSite( { blogId: site.id, url: site.url, name: site.name } );
										open( site.id );
									} }
								/>
							) }
							refreshing={ accountSites.isFetching }
							onRefresh={ () => void accountSites.refetch() }
						/>
					) }
				</section>
			</div>
		</div>
	);
}

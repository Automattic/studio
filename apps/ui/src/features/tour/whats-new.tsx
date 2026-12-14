import { WHATS_NEW_VERSION } from '@studio/common/constants';
import {
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	SidebarMenu,
	SidebarMenuItem,
	SidebarMenuButton,
	SidebarMenuLabel,
	SidebarMenuActions,
	SidebarIconButton,
	useHasOpenDialog,
} from '@studio/ds';
import { GlobeIcon, CloudIcon, SquarePenIcon, EllipsisVerticalIcon } from '@studio/ds/icons';
import { CircleCheck } from 'lucide-react';
import { __ } from '@wordpress/i18n';
import { useConnector } from '@/data/core';
import { useEffect, useState } from 'react';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { useWelcomeOpen } from '@/data/queries/use-onboarding-completed';
import { useTourProgress, useUpdateTourProgress } from '@/data/queries/use-tour-progress';
import type { ComponentType, ReactNode } from 'react';
import styles from './whats-new.module.css';

function LiveSiteIllustration() {
	return (
		<div className={ styles.example } inert>
			<SidebarMenu>
				{ [ 'Blue Note Journal', 'Midnight Trio', 'Swing Sessions' ].map( ( name ) => {
					const live = name === 'Midnight Trio';
					return (
						<SidebarMenuItem key={ name }>
							<SidebarMenuButton render={ <div /> } active={ live }>
								{ live ? <CloudIcon /> : <GlobeIcon /> }
								<SidebarMenuLabel>{ name }</SidebarMenuLabel>
							</SidebarMenuButton>
							{ live && (
								<SidebarMenuActions>
									<SidebarIconButton
										size="compact"
										icon={ <SquarePenIcon /> }
										label={ __( 'New chat' ) }
									/>
									<SidebarIconButton
										size="compact"
										icon={ <EllipsisVerticalIcon /> }
										label={ __( 'Site menu' ) }
									/>
								</SidebarMenuActions>
							) }
						</SidebarMenuItem>
					);
				} ) }
			</SidebarMenu>
		</div>
	);
}

function CheckpointIllustration( { Chat }: { Chat: ChatPreview } ) {
	const locale = useUserLocale();
	return (
		<div className={ styles.chat } inert>
			<Chat prompt={ __( 'How do I save a checkpoint?' ) } />
			<div className={ styles.checkpoints }>
				{ [ __( 'New tour dates' ), __( 'Before import' ) ].map( ( name, i ) => (
					<div key={ name } className={ styles.checkpoint }>
						<div className={ styles.details }>
							<div>{ name }</div>
							<div>
								{ new Date( 2026, 11, 12 - i ).toLocaleDateString( locale, {
									dateStyle: 'medium',
								} ) }
							</div>
						</div>
						<Button>{ __( 'Restore' ) }</Button>
					</div>
				) ) }
			</div>
		</div>
	);
}

function DomainIllustration( { Chat }: { Chat: ChatPreview } ) {
	return (
		<div className={ styles.chat } inert>
			<Chat prompt={ __( 'Find a domain for Midnight Trio' ) } />
			<div className={ styles.example }>
				<SidebarMenu>
					{ [ 'midnighttrio.net', 'midnighttrio.com', 'midnighttrio.live' ].map( ( domain ) => {
						const selected = domain === 'midnighttrio.com';
						return (
							<SidebarMenuItem key={ domain }>
								<SidebarMenuButton render={ <div /> } active={ selected }>
									<GlobeIcon />
									<SidebarMenuLabel>{ domain }</SidebarMenuLabel>
									{ selected && <CircleCheck className={ styles.available } size={ 16 } /> }
								</SidebarMenuButton>
							</SidebarMenuItem>
						);
					} ) }
				</SidebarMenu>
			</div>
		</div>
	);
}

type ChatPreview = ComponentType< { prompt: string } >;

function getHighlights( Chat: ChatPreview ) {
	return [
		{
			title: __( 'Edit your live site in chat' ),
			artwork: <LiveSiteIllustration />,
			description: __(
				'Connect to your WordPress site and make changes directly on the live site.'
			),
		},
		{
			title: __( 'Restore with checkpoints' ),
			artwork: <CheckpointIllustration Chat={ Chat } />,
			description: __( 'Roll back your local WordPress and database to a saved checkpoint.' ),
		},
		{
			title: __( 'Find a domain in chat' ),
			artwork: <DomainIllustration Chat={ Chat } />,
			description: __( 'Ask for available names, then purchase on WordPress.com.' ),
		},
	];
}

export function WhatsNew( { Chat, illustration }: { Chat: ChatPreview; illustration: ReactNode } ) {
	const connector = useConnector();
	const { data: progress } = useTourProgress();
	const { mutate } = useUpdateTourProgress();
	const welcome = useWelcomeOpen();
	const busy = useHasOpenDialog();
	const [ status, setStatus ] = useState< 'waiting' | 'open' | 'dismissed' >( 'waiting' );
	const [ index, setIndex ] = useState( 0 );
	const step = progress?.step;
	const eligible =
		( step === 'completed' || step === 'skipped' || step === 'ineligible' ) &&
		( progress?.whatsNewSeenVersion ?? 0 ) < WHATS_NEW_VERSION;
	useEffect( () => {
		if ( status === 'waiting' && eligible && welcome === false && ! busy ) setStatus( 'open' );
	}, [ status, eligible, welcome, busy ] );

	useEffect(
		() =>
			connector.onShowWhatsNew( () => {
				setIndex( 0 );
				setStatus( 'open' );
			} ),
		[ connector ]
	);

	const highlights = getHighlights( Chat );
	const { title, description, artwork } = highlights[ index ];
	const last = index === highlights.length - 1;
	function dismiss() {
		setStatus( 'dismissed' );
		if ( eligible ) mutate( { whatsNewSeenVersion: WHATS_NEW_VERSION } );
	}
	return (
		<Dialog
			open={ status === 'open' }
			onOpenChange={ ( next ) => {
				if ( ! next ) dismiss();
			} }
		>
			<DialogContent layout="illustrated" className={ styles.dialog }>
				<DialogHeader
					className={ styles.header }
					aria-live="polite"
					illustration={
						<div className={ styles.art } aria-hidden="true">
							{ illustration }
							{ artwork }
						</div>
					}
				>
					<DialogTitle>{ title }</DialogTitle>
					<DialogDescription className={ styles.description }>{ description }</DialogDescription>
				</DialogHeader>
				<DialogFooter className={ styles.footer }>
					{ highlights.length > 1 && (
						<div className={ styles.pages } role="group" aria-label={ __( 'What’s New' ) }>
							{ highlights.map( ( item, i ) => (
								<Button
									variant="unstyled"
									key={ item.title }
									className={ styles.dot }
									aria-label={ item.title }
									aria-current={ i === index ? 'step' : undefined }
									onClick={ () => setIndex( i ) }
								/>
							) ) }
						</div>
					) }
					<Button
						variant="outline"
						size="xl"
						onClick={ () => ( last ? dismiss() : setIndex( index + 1 ) ) }
					>
						{ last ? __( 'Done' ) : __( 'Next' ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

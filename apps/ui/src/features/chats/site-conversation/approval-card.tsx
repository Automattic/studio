import { getErrorMessage } from '@studio/common/lib/error-formatting';
import {
	Button,
	IconButton,
	Menu,
	Questionnaire,
	QuestionnaireDescription,
	QuestionnaireTitle,
} from '@studio/ds';
import { ChevronDownIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { toast } from '@/data/app-messages';
import { useResolveSiteApproval } from '@/data/queries/use-site-approvals';
import confirmationStyles from '@/features/chats/session-view/conversation/confirmation-card/style.module.css';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { SiteApproval } from '@studio/providers';

// Something a bot asks to do on the site, exactly as it would be done.
export function ApprovalCard( { site, approval }: { site: SiteDetails; approval: SiteApproval } ) {
	const { mutate, isPending, variables } = useResolveSiteApproval( site, {
		onError: ( error ) =>
			toast.error( __( 'Couldn’t save the decision' ), { description: getErrorMessage( error ) } ),
	} );
	const { agent, tool } = approval;
	const approveAndSave = ( tool?: string ) =>
		mutate( { approval: approval.id, decision: 'accepted', agent, ...( tool && { tool } ) } );
	const button = ( decision: 'accepted' | 'rejected', label: string ) => (
		<Button
			variant={ decision === 'accepted' ? 'neutral' : 'muted' }
			disabled={ isPending }
			loading={ isPending && variables.decision === decision }
			onClick={ () => mutate( { approval: approval.id, decision } ) }
		>
			{ label }
		</Button>
	);
	return (
		<div data-pending-decision>
			<div className={ confirmationStyles.bubble }>
				<Questionnaire variant="message">
					<QuestionnaireTitle className={ confirmationStyles.title }>
						{ approval.summary }
					</QuestionnaireTitle>
					{ approval.changes.length ? (
						<div
							className={ styles.changes }
							role="group"
							aria-label={ __( 'Changes' ) }
							tabIndex={ 0 }
						>
							{ approval.changes.map( ( { label, before, after }, index ) => (
								<div key={ index }>
									{ label ? <span className={ styles.details }>{ label }</span> : null }
									{ before ? <del>{ before }</del> : null }
									{ before === undefined ? <span>{ after }</span> : <ins>{ after }</ins> }
								</div>
							) ) }
						</div>
					) : null }
					{ approval.canApprove || approval.canDecline ? (
						<div className={ confirmationStyles.footer }>
							{ approval.canDecline ? button( 'rejected', __( 'Decline' ) ) : null }
							{ approval.canApprove && (
								<div className={ styles.approveActions }>
									{ button( 'accepted', __( 'Approve' ) ) }
									{ agent && (
										<Menu.Root>
											<Menu.Trigger
												disabled={ isPending }
												render={
													<IconButton
														icon={ <ChevronDownIcon /> }
														label={ __( 'More ways to approve' ) }
													/>
												}
											/>
											<Menu.Popup align="end">
												{ tool && (
													<Menu.Item
														disabled={ isPending }
														onClick={ () => approveAndSave( tool ) }
													>
														{ __( 'Always approve this kind of change' ) }
													</Menu.Item>
												) }
												<Menu.Item disabled={ isPending } onClick={ () => approveAndSave() }>
													{ __( 'Approve everything for me' ) }
												</Menu.Item>
											</Menu.Popup>
										</Menu.Root>
									) }
								</div>
							) }
						</div>
					) : (
						<QuestionnaireDescription className={ confirmationStyles.description }>
							{ __( 'Waiting for someone who can approve this.' ) }
						</QuestionnaireDescription>
					) }
				</Questionnaire>
			</div>
		</div>
	);
}

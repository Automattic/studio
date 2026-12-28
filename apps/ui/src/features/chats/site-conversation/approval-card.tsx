import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { Button, Questionnaire, QuestionnaireDescription, QuestionnaireTitle } from '@studio/ds';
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
							{ approval.canApprove ? button( 'accepted', __( 'Approve' ) ) : null }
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

import { Badge } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { AgentAvatar } from '@/lib/agent-avatar';
import type { SiteMember } from '@studio/providers';

export function MemberName( {
	member,
	avatarOnly = false,
}: {
	member: Pick< SiteMember, 'type' | 'name' | 'avatar' >;
	avatarOnly?: boolean;
} ) {
	if ( avatarOnly ) {
		return (
			<span role="img" aria-label={ member.name } title={ member.name }>
				<AgentAvatar name={ member.name } icon={ member.avatar } />
			</span>
		);
	}
	return (
		<>
			<AgentAvatar name={ member.name } icon={ member.avatar } />
			{ member.name }
			{ member.type === 'bot' && <Badge size="xs">{ __( 'Bot' ) }</Badge> }
		</>
	);
}

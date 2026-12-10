import { CircleHelpIcon, EarthIcon, LockIcon } from '@studio/ds/icons';
import type { SiteVisibility } from '@studio/providers';

export type AccessValue = SiteVisibility | 'link';

const accessIcons = {
	link: LockIcon,
	private: LockIcon,
	'coming-soon': LockIcon,
	public: EarthIcon,
} satisfies Record< AccessValue, typeof LockIcon >;

export function VisibilityIcon( { value }: { value?: AccessValue } ) {
	const Icon = value ? accessIcons[ value ] : CircleHelpIcon;
	return <Icon />;
}

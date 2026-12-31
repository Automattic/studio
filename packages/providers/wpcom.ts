// WordPress.com is the Studio sign-in, and its sites sync with local ones.
export { getSignInUrl } from './wpcom/descriptor';
export {
	syncOptionSchema,
	syncSiteSchema,
	wpcomSiteDashboard,
	type PullSyncOptions,
	type PushSyncOptions,
	type SyncOption,
	type SyncSite,
} from './wpcom/sites/site';

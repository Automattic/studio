import { IpcMainInvokeEvent } from 'electron';
import {
	addDomainToCart as addToCartViaCli,
	listSiteDomains as listSiteDomainsViaCli,
	searchDomains as searchDomainsViaCli,
} from '@studio/common/sites/domains';
import { executeCliCommand } from 'src/modules/cli/lib/execute-command';

export async function searchDomains(
	_event: IpcMainInvokeEvent,
	query: string,
	remoteSiteId?: number
) {
	return searchDomainsViaCli( executeCliCommand, query, remoteSiteId );
}

export async function listSiteDomains( _event: IpcMainInvokeEvent, remoteSiteId: number ) {
	return listSiteDomainsViaCli( executeCliCommand, remoteSiteId );
}

export async function addDomainToCart(
	_event: IpcMainInvokeEvent,
	domain: string,
	remoteSiteId?: number
) {
	return addToCartViaCli( executeCliCommand, domain, remoteSiteId );
}

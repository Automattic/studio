---
name: domains
description: Find, buy, transfer, or connect a domain on WordPress.com, and point a domain at a site — one WordPress.com hosts, or one on Pressable or any other host — with DNS records or nameservers. Load it for any domain request.
user-invokable: true
---

# Domains

Domains are bought and managed on WordPress.com, as the signed-in user, with `domain_lookup` (reads only) and `domain_change`. Don't use `wpcom_request` for domains. A local site's own address, such as `mysite.local`, is not a domain: it is set in the site's settings.

## Which site the domain is for

When the domain is for a site, settle which WordPress.com or Pressable site first: for the active local site, use `site_connected_remote_sites`; otherwise ask for its address. Pass it as `remoteSite`, so search, check and add show what its plan pays for and use its cart.

A site WordPress.com doesn't host, such as one on Pressable or any other host, gets its domain on its own: `domain_change` reports `onItsOwn`. A domain with no site at all is bought the same way.

## Find and buy

1. Suggest names with `domain_lookup` `search`, or check the ones the user has in mind with `check`. Offer a few, each with its first-year price and the price after it when they differ, and say when the site's plan pays the first year (`free`).
2. Once the user picks one, call `domain_change` `add`. It only fills the cart: give the user `checkoutUrl` and say they complete the purchase there. Never say the domain is bought until `domain_lookup` `list` shows it.
3. For a domain the user already owns elsewhere, `check` says what is possible. A `transfer` moves it to WordPress.com and needs the authorization code from its current registrar: ask the user for it. A `connect` keeps it at its registrar and points it at a site WordPress.com hosts; after checkout, WordPress.com shows the records to set at the registrar.

## Point a domain at its host

Once the user owns the domain on WordPress.com, point it at the site's host in one of two ways:

- **DNS records**: WordPress.com keeps serving the domain's DNS, and you set the records the host gives, usually an `A` record for `@`, a `CNAME` or `A` record for `www`, and sometimes a `TXT` record that proves the domain is the user's. Other records, such as email ones, stay as they are. Prefer this when the domain has records the user relies on.
- **Nameservers**: the host serves all of the domain's DNS. `set_nameservers` with the host's nameservers; WordPress.com's records stop applying, email ones included.

Only the host knows these values: never guess them. Ask the user for them, from the host's dashboard or documentation; a host often shows them only after the domain is added to the site there, so that comes first.

To set records, read them with `domain_lookup` `dns`, then make the whole change in one `update_dns` call: `remove` what the new records replace (an `A` record for `@` without `value` removes all of them, WordPress.com's own included), and `add` the new ones. When the result includes `nameservers`, the domain doesn't use WordPress.com's, so the records have no effect: tell the user, and offer `set_nameservers` with `useWordPressComNameservers`.

To make a domain the address a WordPress.com-hosted site shows under, use `set_primary`. A site on another host sets its primary domain there.

## Before a change

DNS and nameserver changes can take a site or its email offline. Unless the user gave the exact records or nameservers, get the user's approval first, with `confirm_action` when you have it, naming the domain and what is removed and added. After the change, say it can take from a few minutes up to a day or two to reach everyone.

# SSL in WordPress Studio

Give a local site a custom `.local` domain and turn on HTTPS, so it runs over a secure connection like your live site.

WordPress Studio creates its own certificate authority (CA), which is the certificate that signs each HTTPS site’s certificate. Once your computer trusts the WordPress Studio CA, browsers open your HTTPS sites without security warnings. Testing over HTTPS catches problems that only show up on a secure site, such as mixed content or cookies that need a secure connection.

**Applies to:** the WordPress Studio app and WordPress Studio CLI, on macOS, Windows, and Linux. You don’t need a WordPress.com account. HTTPS needs a custom domain, because it doesn’t work with the default `localhost` address.

## Before you start

- The password for an administrator account on your computer. WordPress Studio asks for it to add the domain to your system’s hosts file, and on Windows and Linux to trust the WordPress Studio CA. On Linux, a WordPress Studio CLI installed with the standalone installer also asks for it the first time a custom domain starts, to let WordPress Studio use ports 80 and 443.

## How HTTPS works in WordPress Studio

<span id="overview"></span><span id="how-it-works"></span>WordPress Studio sets up HTTPS for you:

- **Certificate authority:** WordPress Studio creates the WordPress Studio CA the first time you turn on HTTPS, and saves it as `~/.studio/certificates/studio-ca.crt`.
- **Site certificates:** each site with HTTPS on gets its own certificate, signed by the WordPress Studio CA.
- **Trust:** on Windows and Linux, WordPress Studio adds the WordPress Studio CA to your system’s trusted certificates. On macOS, you trust it yourself in Keychain Access.
- **Redirects and local access:** requests to `http://` addresses of an HTTPS site redirect to `https://`. Custom domain proxies listen on loopback addresses (`127.0.0.1` and `::1`) only, and WordPress Studio auto-login works only from this computer.

## Turn on HTTPS for a new site

<span id="enabling-https-for-a-site"></span>To create a site with HTTPS:

1.  Click **Add site** (**+**) next to **Sites** at the top of the sidebar, then click **Blank site**.
2.  Enter a **Site name**.
3.  Click **Advanced**.
4.  Under **Domain name**, enter a domain that ends in `.local`, such as `my-site.local`.
5.  Turn on **HTTPS** next to the domain name.
6.  Click **Create site**.
7.  When your computer asks, enter your password to let WordPress Studio change the hosts file.
8.  [Trust the WordPress Studio CA](https://wordpress.studio/docs/ssl-in-studio/#trust-the-wordpress-studio-ca-on-your-computer) if your computer doesn’t trust it yet.

![The Set up your WordPress form in WordPress Studio with Advanced expanded, showing a .local Domain name and the HTTPS switch turned on.](../../../screenshots/images/create-site-https.webp)

The site opens at `https://` and your domain, such as `https://my-site.local`.

## Turn on HTTPS for an existing site

To add HTTPS to a site you already have:

1.  Choose **Settings** from the site menu. To open the site menu, click the **Site menu** button with the site’s name at the top left of the site’s header, or right-click the site in the sidebar.
2.  Under **Local address**, turn on **Use custom domain**.
3.  In **Domain**, keep the domain WordPress Studio suggests, or enter one that ends in `.local`.
4.  Turn on **Enable HTTPS**.
5.  Click **Save** at the top of the dialog.
6.  When your computer asks, enter your password to let WordPress Studio change the hosts file.
7.  [Trust the WordPress Studio CA](https://wordpress.studio/docs/ssl-in-studio/#trust-the-wordpress-studio-ca-on-your-computer) if your computer doesn’t trust it yet.

To turn on HTTPS from the terminal, run this from the site’s directory:

```bash
studio config set --domain my-site.local --https
```

## Trust the WordPress Studio CA on your computer

<span id="certificate-trust-by-platform"></span>Until your computer trusts the WordPress Studio CA, the **Enable HTTPS** setting shows this message with a button to fix it. WordPress Studio also shows it in an **HTTPS certificate isn’t trusted** notification whenever a site with HTTPS is running:

- macOS: “Browsers will warn about HTTPS sites until you add WordPress Studio's certificate to Keychain Access and trust it.” and **Show certificate**
- Windows and Linux: “Browsers will warn about HTTPS sites until you trust WordPress Studio's certificate.” and **Trust certificate**

You only need to trust the WordPress Studio CA once on each computer. It covers every HTTPS site you create in WordPress Studio.

The notification goes away once the certificate is trusted, which WordPress Studio checks again when you return to its window, or when no HTTPS site is running. If you dismiss it, it comes back the next time you start an HTTPS site while the certificate is still untrusted.

### Windows

WordPress Studio adds the WordPress Studio CA to the Windows certificate store for you. Windows shows a User Account Control (UAC) prompt, because this needs administrator rights. Click **Yes** to allow it.

If browsers still warn about your site, click **Trust certificate** under **Enable HTTPS** in the site’s settings, or in the **HTTPS certificate isn’t trusted** notification.

### macOS

On macOS, you trust the WordPress Studio CA yourself in Keychain Access:

1.  Click **Show certificate** under **Enable HTTPS** in the site’s settings, or in the **HTTPS certificate isn’t trusted** notification. Finder opens the folder with `studio-ca.crt`. You can also run `open ~/.studio/certificates/` in Terminal.
2.  Double-click `studio-ca.crt`. Keychain Access opens and adds the certificate.
3.  In Keychain Access, find **WordPress Studio CA**. Type `studio` in the search field to filter the list.

![A screenshot depicting the Keychain Access application on a Mac and the WordPress Studio CA certificate.](../../../screenshots/images/ssl-keychain.webp)

4.  Double-click the certificate.
5.  Expand **Trust**.
6.  Set **Secure Sockets Layer (SSL)** to **Always Trust**. Leave the other settings as they are.

![A screenshot depicting the Keychain Access application on a Mac and how to set the SSL setting to "Always Trust" on the WordPress Studio CA certificate.](../../../screenshots/images/ssl-certificate-always-trust.webp)

7.  Close the window and enter your password to confirm. Browsers now show your HTTPS sites as secure.

### Linux

When you click **Trust certificate**, WordPress Studio adds the WordPress Studio CA to the system certificate bundle, the certificate databases of Chromium-family browsers, and every existing Firefox profile, including Snap and Flatpak installs of Firefox. Most people don’t need anything else.

If a browser still warns about your site, add the WordPress Studio CA to that browser by hand, as below.

#### Firefox (GUI)

To trust the WordPress Studio CA in Firefox:

1.  Open `about:preferences#privacy`.
2.  Scroll to **Certificates** and click **View Certificates…**.
3.  Select the **Authorities** tab and click **Import…**.
4.  Select `~/.studio/certificates/studio-ca.crt`.
5.  Select **Trust this CA to identify websites** and click **OK**.

![Firefox's Downloading Certificate dialog asking whether to trust "WordPress Studio CA", with "Trust this CA to identify websites" checked.](../../../screenshots/images/firefox-trust-ca.webp)

6.  Quit Firefox completely and open it again.

#### Chromium / Chrome / Brave / Edge (CLI)

To trust the WordPress Studio CA in a Chromium-family browser:

1.  Install `certutil` if you don’t have it:

    ```shell
    sudo apt install libnss3-tools
    ```

2.  Import the WordPress Studio CA into your user certificate database:

    ```shell
    certutil -d sql:$HOME/.pki/nssdb -A -t 'C,,' -n 'WordPress Studio CA' -i ~/.studio/certificates/studio-ca.crt
    ```

    For Chromium installed with Snap, use its own database instead:

    ```shell
    certutil -d sql:$HOME/snap/chromium/current/.pki/nssdb -A -t 'C,,' -n 'WordPress Studio CA' -i ~/.studio/certificates/studio-ca.crt
    ```

3.  Quit the browser completely and open it again.

## Troubleshooting

### Why does my browser say my HTTPS site isn’t secure?

<span id="browser-security-warnings"></span>Your computer or browser doesn’t trust the WordPress Studio CA yet. To fix it:

1.  [Trust the WordPress Studio CA](https://wordpress.studio/docs/ssl-in-studio/#trust-the-wordpress-studio-ca-on-your-computer) for your operating system.
2.  Quit the browser completely and open it again.
3.  If the warning stays, clear the browser’s cache.

### Why did my HTTPS sites stop being secure after I moved to a new computer?

Moving your data to another Mac keeps the WordPress Studio CA in the keychain but not its trust setting, so browsers show every HTTPS site as not secure. WordPress Studio shows the **HTTPS certificate isn’t trusted** notification when you start one of these sites. [Trust the WordPress Studio CA](https://wordpress.studio/docs/ssl-in-studio/#macos) again on the new computer.

### Why can’t I turn on HTTPS?

HTTPS needs a custom domain. Turn on **Use custom domain** in the site’s settings, or enter a **Domain name** under **Advanced** when you create the site. The domain must end in `.local`.

### Why can’t my site with a custom domain start?

Another app, such as a local web server, may be using port 80 or 443, which WordPress Studio needs for custom domains. WordPress Studio names the app and offers **Close and retry**. See [What do I do when another app is using a port my site needs?](https://wordpress.studio/docs/sites/#what-do-i-do-when-another-app-is-using-a-port-my-site-needs)

### Why does my custom domain not answer on Linux?

Custom domains use ports 80 and 443, which Linux reserves for programs with a special permission. The WordPress Studio app’s installer grants it. A WordPress Studio CLI installed with the standalone installer shows “Asking for permission to use ports 80 and 443 for custom domains…” and asks for your password the first time it needs the ports. If you decline, or no password prompt can be shown, for example over SSH, the site doesn’t start, and the error ends with the `sudo setcap` command to run yourself. Run it, then start the site again.

## Related

- [WordPress Studio sites](https://wordpress.studio/docs/sites/#using-a-custom-domain-and-ssl)
- [WordPress Studio CLI](https://wordpress.studio/docs/cli/)
- [Frequently asked questions](https://wordpress.studio/docs/frequently-asked-questions/)

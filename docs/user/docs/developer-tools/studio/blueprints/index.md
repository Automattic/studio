# Blueprints in WordPress Studio

A Blueprint is a JSON file that tells WordPress Studio how to build a site.

A Blueprint sets which WordPress and PHP versions to use, which plugins and themes to install, and what content and settings to apply. Start from a Blueprint in the library built into WordPress Studio, or use a [Blueprint of your own](https://wordpress.studio/docs/blueprints/how-to-create-custom-blueprints/).

**Applies to:** the WordPress Studio app and WordPress Studio CLI. You don’t need a WordPress.com account.

## How Blueprints work in WordPress Studio

When you create a site from a Blueprint, WordPress Studio reads the JSON file and builds the site from its instructions. It installs and configures everything fresh each time instead of copying an existing site, so everyone who uses the same Blueprint gets the same site.

A Blueprint can set:

- **Core versions:** which WordPress and PHP versions the site uses.
- **Plugins and themes:** which ones to install and activate.
- **Site options:** values such as the site title, permalink structure, and other WordPress settings.
- **Content:** demo posts, pages, or other starter content to import.
- **Custom steps:** PHP or SQL to run while the site is created.

WordPress Studio keeps the plugins and themes a Blueprint downloads from WordPress.org in a cache on your computer, so the next site that needs them is created faster. It checks WordPress.org for a newer release once the cached copy is over an hour old, and removes copies that no site has used for 30 days.

WordPress Studio Blueprints use the same format as [WordPress Playground](https://wordpress.org/playground/) Blueprints. A Blueprint you write for WordPress Studio also opens in Playground, and the other way around.

## Create a site from the Blueprints library

<span id="creating-a-wordpress-studio-site-from-a-blueprint"></span>To create a site from a Blueprint in the library:

1.  Click **Add site** (**+**) next to **Sites** at the top of the sidebar. The **Add site** dialog opens on **New**, with **Blank site** and the Blueprints library under **Create a new WordPress**.

![The New tab in WordPress Studio shows Blank site beside the Blueprint cards, with categories in the sidebar.](../../../../screenshots/images/add-site.webp)

2.  Find a Blueprint in the library, or pick one of the categories under **Blueprints** on the left. The categories and screenshots come from the Blueprint Library, so the list changes as the library does. To see every Blueprint again, click **New**.

![The Store category of the Blueprints library in WordPress Studio's Add site dialog, showing the Home + Living, Food + Drink, Digital Goods, and Beauty + Wellness Blueprints.](../../../../screenshots/images/blueprints-library.webp)

3.  Click a Blueprint to see its screenshots. To try it first, click **Preview in browser**. To go back to the library, click **Blueprints** at the top of the dialog.
4.  Click **Add site**. WordPress Studio creates the site with the Blueprint’s settings and opens it. It names the site after the Blueprint, adding a number if you already have a site with that name, and puts it in your **Default site folder**.

![A larger preview of the Home + Living Blueprint in WordPress Studio's Add site dialog, with Preview in browser and Add site buttons at the top.](../../../../screenshots/images/blueprint-details.webp)

Sometimes the **Set up your WordPress** form opens instead, with the Blueprint under **Start from**. This happens when the Blueprint sets a custom domain or a multisite, when the site’s default folder isn’t available, or when creating the site fails. To finish:

1.  Change the **Site name** and **Site folder** if you like. The folder must be empty.
2.  (Optional) Click **Advanced** to review the WordPress and PHP versions, the admin credentials, and the domain name.
3.  Click **Create site**.

## Create a site from your own Blueprint

To use a Blueprint file you have:

1.  Click **Add site** (**+**) next to **Sites** at the top of the sidebar.
2.  Choose **Import**. The **Import a blueprint, backup, or static site** screen opens.
3.  Drop the Blueprint file, a `.json` file or a `.zip` bundle, on **Drop your file here**, or click **Choose file** and select it. You can also drop the file anywhere on the **Add site** dialog. The **Add site** form opens with the Blueprint under **Start from**.
4.  Enter a **Site name**.
5.  Click **Create site**.

![The Import screen in WordPress Studio shows a drop area for files and folders, a list of supported files, and a field to import from a website URL.](../../../../screenshots/images/add-site-import.webp)

You can also start from the form: click **Blank site**, then click **Choose…** under **Start from** and select the Blueprint file. In the desktop app, **File → Open Folder…** opens a Blueprint file, or a folder that contains a `blueprint.json`, the same way.

### Change or remove the Blueprint

On the **Set up your WordPress** form, you can change the Blueprint before you create the site:

- To pick another one, click **Browse Blueprints** next to the Blueprint, choose one, and click **Use Blueprint**. The form keeps what you entered.
- To create a blank site instead, click **Remove Blueprint**.

### Add a domain for a multisite Blueprint

A Blueprint that sets up a WordPress multisite needs a custom domain. When you pick one, the form shows “This Blueprint requires a custom domain.” under **Advanced**. Enter a **Domain name** ending in `.local`, then click **Add site**. See [SSL in WordPress Studio](https://wordpress.studio/docs/ssl-in-studio/).

## Create a site from a Blueprint in the terminal

To create a site from a Blueprint in the library, run `studio blueprint list` to see the slugs, then run:

```bash
studio create --blueprint <blueprint-slug>
```

`studio blueprint list` lists every Blueprint in the Blueprint Library. The **Add site** dialog shows the ones the library marks for WordPress Studio, so the terminal list can be longer.

`--blueprint` also takes a Blueprint URL, a JSON file, a folder, or a zip bundle. See [Create a site from a Blueprint](https://wordpress.studio/docs/cli/#create-a-site-from-a-blueprint).

## Create a site from a Blueprint with an agent

[WordPress Studio Code](https://wordpress.studio/docs/studio-code/) and agent apps connected through [MCP](https://wordpress.studio/docs/mcp-on-studio/) can create a site from a Blueprint too. Give the agent a link to a Blueprint (a JSON file or a `.zip` bundle), a file, folder, or zip on your computer, or the name of a Blueprint in the library, and ask it to create a site from it.

## Featured Blueprints

The Blueprints library in the **Add site** dialog lists eight featured Blueprints first, after **Blank site**.

1.  **Ipsum:** a minimal journal for writers and designers.
2.  **Lather:** a site for a cleaning business, with services and pricing.
3.  **Brute:** an architecture portfolio and journal.
4.  **Quennell:** a portfolio for art directors and designers.
5.  **Substrata:** a personal blog.
6.  **Open Channel:** a home for a podcast.
7.  **Emma & James:** a wedding site with an RSVP form.
8.  **Gaming News:** a gaming magazine.

The rest of the library has Blueprints for blogs, stores, portfolios, organizations, and more. Use the categories under **Blueprints** on the left of the dialog to find one.

## Write your own Blueprint

<span id="building-your-own-blueprints"></span>To set up a site exactly the way you need, write your own Blueprint JSON file. For the steps you can use, the JSON structure, and examples, see [How to create custom WordPress Blueprints](https://wordpress.studio/docs/blueprints/how-to-create-custom-blueprints/).

## Export a site as a Blueprint

To turn a site you built into a Blueprint, export it from the terminal:

```bash
studio export /path/to/my-site.zip --mode blueprint
```

The result is a `.zip` Blueprint that opens in WordPress Studio as a new copy of the site, anywhere WordPress Studio takes a Blueprint. It holds everything a full export does: the database, with users, comments, and settings, the plugins and themes, and the uploads. Because users and their email addresses are included, share it only with people who may see all of that. Whoever opens it signs in with the admin account WordPress Studio gives the new site. You can also ask WordPress Studio Code for a copy of your site as a Blueprint. See [Import and export](https://wordpress.studio/docs/cli/#import-and-export).

## Share a Blueprint as a link

<span id="opening-blueprints-in-wordpress-studio"></span>An Open in WordPress Studio link opens your Blueprint in the **Add site** dialog of anyone who has WordPress Studio, so they can create the site on their computer. Use it to share demos and examples. See [Open in WordPress Studio button](https://wordpress.studio/docs/blueprints/open-in-wordpress-studio-button/).

## Troubleshooting

### Why did the Add site form open instead of creating the site?

The Blueprint sets a custom domain or a multisite, the default folder isn’t available, or creating the site failed. Check the **Site name** and **Site folder**, review **Advanced**, and click **Add site**.

### Why can’t I add a site from this Blueprint?

If the form shows “This Blueprint requires a custom domain.”, the Blueprint sets up a multisite. Enter a **Domain name** under **Advanced**.

## Related

- [How to create custom WordPress Blueprints](https://wordpress.studio/docs/blueprints/how-to-create-custom-blueprints/)
- [Open in WordPress Studio button](https://wordpress.studio/docs/blueprints/open-in-wordpress-studio-button/)
- [WordPress Studio sites](https://wordpress.studio/docs/sites/)
- [WordPress Studio CLI](https://wordpress.studio/docs/cli/#create-a-site-from-a-blueprint)

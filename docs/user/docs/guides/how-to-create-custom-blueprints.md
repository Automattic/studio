# How to create custom WordPress Blueprints

Write a Blueprint, a JSON file that sets up a WordPress site, then use it to create sites in WordPress Studio that start the same way every time.

[Blueprints in WordPress Studio](https://wordpress.studio/docs/blueprints/) use the [WordPress Playground](https://wordpress.org/playground/) format. WordPress Studio runs them with its own Blueprint runner on native PHP, so one Blueprint works in WordPress Studio, in Playground, and anywhere else that reads the format. This guide shows how to write a small Blueprint, test it, and create a site from it.

**Applies to:** the WordPress Studio app and WordPress Studio CLI. You don’t need a WordPress.com account. You need a text editor to write the JSON file.

## What you can do with a Blueprint

Use Blueprints to:

- **Repeat a setup.** Create Blueprints for common site types, such as a blog, portfolio, or store, and start each new project from one.
- **Keep a team aligned.** Add a `blueprint.json` file to your plugin, theme, or site repository on GitHub. Everyone who uses it gets the same environment, and version control keeps changes reviewable.
- **Demo and test.** Start WordPress Studio with the exact theme, plugins, and sample content you need, to reproduce a bug or confirm a fix.

## What is a Blueprint?

<span id="what-are-blueprints"></span>A Blueprint is a JSON file that defines a WordPress site’s setup. It can set your preferred WordPress and PHP versions and list steps to run when the site is created, such as installing and activating plugins and themes, setting site options, importing demo content, and running PHP or SQL. Blueprints follow a public JSON schema, so they work the same way across Playground, WordPress Studio, and other tools.

## Write a Blueprint

This example sets the preferred WordPress and PHP versions, installs and activates the WooCommerce plugin and the Pendant theme, and sets the admin color scheme to Modern. Save it as `blueprint.json`:

```json
{
  "$schema": "https://playground.wordpress.net/blueprint-schema.json",
  "landingPage": "/wp-admin/",
  "login": true,
  "preferredVersions": {
    "php": "8.3",
    "wp": "latest"
  },
  "steps": [
    {
      "step": "installPlugin",
      "pluginData": {
        "resource": "wordpress.org/plugins",
        "slug": "woocommerce"
      },
      "options": {
        "activate": true
      }
    },
    {
      "step": "installTheme",
      "themeData": {
        "resource": "wordpress.org/themes",
        "slug": "pendant"
      },
      "options": {
        "activate": true
      }
    },
    {
      "step": "updateUserMeta",
      "meta": {
        "admin_color": "modern"
      },
      "userId": 1
    }
  ]
}
```

The two main parts:

- `preferredVersions` sets the PHP and WordPress versions.
- `steps` lists the actions to run, in order. Steps can log in, install or activate plugins and themes, import WXR content, set options, run PHP, and more. The [Step Library](https://wordpress.github.io/wordpress-playground/blueprints/steps/) lists each step with examples.

## Test the Blueprint in Playground

Before you use a Blueprint in WordPress Studio, you can try it in the browser with Playground’s [interactive Blueprint builder](https://playground.wordpress.net/builder/builder.html#%7B%22$schema%22:%22https://playground.wordpress.net/blueprint-schema.json%22,%22landingPage%22:%22/wp-admin/%22,%22login%22:true,%22preferredVersions%22:%7B%22php%22:%228.3%22,%22wp%22:%22latest%22%7D,%22steps%22:[%7B%22step%22:%22installPlugin%22,%22pluginData%22:%7B%22resource%22:%22wordpress.org/plugins%22,%22slug%22:%22woocommerce%22%7D,%22options%22:%7B%22activate%22:true%7D%7D,%7B%22step%22:%22updateUserMeta%22,%22meta%22:%7B%22admin_color%22:%22modern%22%7D,%22userId%22:1%7D,%7B%22step%22:%22setSiteLanguage%22,%22language%22:%22es_ES%22%7D]%7D). Paste your JSON, run it, and check the site it builds.

To open the example above in the builder, use this link:

[Preview Blueprint](https://playground.wordpress.net/builder/builder.html#{%22$schema%22:%22https://playground.wordpress.net/blueprint-schema.json%22,%22landingPage%22:%22/wp-admin/%22,%22login%22:true,%22preferredVersions%22:{%22php%22:%228.3%22,%22wp%22:%22latest%22},%22steps%22:[{%22step%22:%22installPlugin%22,%22pluginData%22:{%22resource%22:%22wordpress.org/plugins%22,%22slug%22:%22woocommerce%22},%22options%22:{%22activate%22:true}},{%22step%22:%22installTheme%22,%22themeData%22:{%22resource%22:%22wordpress.org/themes%22,%22slug%22:%22pendant%22},%22options%22:{%22activate%22:true}},{%22step%22:%22updateUserMeta%22,%22meta%22:{%22admin_color%22:%22modern%22},%22userId%22:1}]})

From the builder, you can also download the Blueprint.

## Create a site from the Blueprint

To create a WordPress Studio site from your Blueprint:

1.  Click **Add site** (**+**) next to **Sites** at the top of the sidebar.
2.  Choose **Import**.
3.  Drop your Blueprint file on **Drop your file here**, or click **Choose file** and select it. The **Add site** form opens with the Blueprint under **Start from**.
4.  Enter a **Site name**.
5.  Click **Add site**. WordPress Studio creates the site and runs the Blueprint’s steps.

For every way to use a Blueprint, see [Blueprints in WordPress Studio](https://wordpress.studio/docs/blueprints/). To share a Blueprint as a one-click link, see [Open in WordPress Studio button](https://wordpress.studio/docs/blueprints/open-in-wordpress-studio-button/).

## How WordPress Studio handles Blueprint settings

<span id="blueprint-changes-in-wordpress-studio"></span>Most Blueprint features work in WordPress Studio the same way they do on [playground.wordpress.net](https://playground.wordpress.net). WordPress Studio changes these settings:

| Property | Why it’s changed by WordPress Studio |
| --- | --- |
| features → networking | Networking is always enabled and can’t be turned off, so users can always install plugins and themes. |
| features → intl | WordPress Studio’s PHP always includes the Intl extension, so this setting has no effect. |
| preferredVersions → php | WordPress Studio runs PHP 8.2 to 8.5. Any other version, or `latest`, uses WordPress Studio’s default PHP version (8.4). |

## Get help writing a Blueprint

<span id="additional-resources"></span>[WordPress Studio Code](https://wordpress.studio/docs/studio-code/) can write a Blueprint for you. Ask it, for example:

```text
Can you write a Playground blueprint for me in a JSON file that installs the latest default theme and the WooCommerce plugin?
```

To start from a site you already built, run `studio export --mode blueprint` in its folder. It exports the whole site as a `.zip` Blueprint that opens as a copy of it, users and their email addresses included. See [Export a site as a Blueprint](https://wordpress.studio/docs/blueprints/#export-a-site-as-a-blueprint).

These community projects give you a visual way to build Blueprints:

- [WordPress Playground Step Library](https://akirk.github.io/playground-step-library/)
- [Pootle Playground](https://pootleplayground.com/)
- [Block Based Visual Blueprint Builder](https://github.com/lubusIN/visual-blueprint-builder)

The [Playground documentation](https://wordpress.github.io/wordpress-playground/) covers the Blueprint format in full:

- [Blueprints overview and quick start tutorial](https://wordpress.github.io/wordpress-playground/blueprints/tutorial)
- [Data format and schema](https://wordpress.github.io/wordpress-playground/blueprints/data-format)
- [Steps reference and visual Step Library](https://wordpress.github.io/wordpress-playground/blueprints/steps/)
- [Example Blueprints and the community gallery](https://github.com/WordPress/blueprints/blob/trunk/GALLERY.md)

A new version of Blueprints [is under development](https://github.com/WordPress/wordpress-playground/pull/2394) in the WordPress Playground project. WordPress Studio will add support for Blueprints v2 in a release after it’s stable in Playground, and v1 Blueprints will stay supported.

## Related

- [Blueprints in WordPress Studio](https://wordpress.studio/docs/blueprints/)
- [Open in WordPress Studio button](https://wordpress.studio/docs/blueprints/open-in-wordpress-studio-button/)
- [WordPress Studio CLI](https://wordpress.studio/docs/cli/#create-a-site-from-a-blueprint)

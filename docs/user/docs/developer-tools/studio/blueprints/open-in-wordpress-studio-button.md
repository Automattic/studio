# Open in WordPress Studio button

The Open in WordPress Studio button lets users spin up a new WordPress Studio site from a Blueprint with a single click.

When someone clicks the button or link, WordPress Studio opens on their computer with the **Add site** dialog ready to create a site from your [Blueprint](https://wordpress.studio/docs/blueprints/). If they don’t have WordPress Studio, the link sends them to [the WordPress Studio home page](https://wordpress.studio/) to download it. After they install it, they click the button again to create the site.

**Applies to:** the WordPress Studio desktop app. The people who click the button don’t need a WordPress.com account. You need a Blueprint, as a public URL or as JSON.

Add the button or link anywhere you share your work, such as a GitHub repository, a plugin or theme listing, documentation, or a video description. This example creates a site with a Blueprint for WordPress plugin and theme development:

[Open in WordPress Studio](https://wp.com/open?deep_link=add-site%3Fblueprint%3DewogICJsb2dpbiI6IHRydWUsCiAgInBsdWdpbnMiOiBbCiAgICAiZ3V0ZW5iZXJnIgogIF0sCiAgInByZWZlcnJlZFZlcnNpb25zIjogewogICAgInBocCI6ICI4LjMiLAogICAgIndwIjogImxhdGVzdCIKICB9LAogICJzdGVwcyI6IFsKICAgIHsKICAgICAgInN0ZXAiOiAiZGVmaW5lV3BDb25maWdDb25zdHMiLAogICAgICAiY29uc3RzIjogewogICAgICAgICJXUF9ERUJVRyI6IHRydWUsCiAgICAgICAgIldQX0RFQlVHX0RJU1BMQVkiOiBmYWxzZSwKICAgICAgICAiV1BfREVCVUdfTE9HIjogdHJ1ZSwKICAgICAgICAiV1BfREVWRUxPUE1FTlRfTU9ERSI6IHRydWUKICAgICAgfSwKICAgICAgIm1ldGhvZCI6ICJyZXdyaXRlLXdwLWNvbmZpZyIKICAgIH0sCiAgICB7CiAgICAgICJzdGVwIjogImluc3RhbGxQbHVnaW4iLAogICAgICAicGx1Z2luRGF0YSI6IHsKICAgICAgICAicmVzb3VyY2UiOiAid29yZHByZXNzLm9yZy9wbHVnaW5zIiwKICAgICAgICAic2x1ZyI6ICJjcmVhdGUtYmxvY2stdGhlbWUiCiAgICAgIH0sCiAgICAgICJvcHRpb25zIjogewogICAgICAgICJhY3RpdmF0ZSI6IGZhbHNlCiAgICAgIH0KICAgIH0sCiAgICB7CiAgICAgICJzdGVwIjogImluc3RhbGxQbHVnaW4iLAogICAgICAicGx1Z2luRGF0YSI6IHsKICAgICAgICAicmVzb3VyY2UiOiAid29yZHByZXNzLm9yZy9wbHVnaW5zIiwKICAgICAgICAic2x1ZyI6ICJwbHVnaW4tY2hlY2siCiAgICAgIH0sCiAgICAgICJvcHRpb25zIjogewogICAgICAgICJhY3RpdmF0ZSI6IGZhbHNlCiAgICAgIH0KICAgIH0sCiAgICB7CiAgICAgICJzdGVwIjogImluc3RhbGxQbHVnaW4iLAogICAgICAicGx1Z2luRGF0YSI6IHsKICAgICAgICAicmVzb3VyY2UiOiAid29yZHByZXNzLm9yZy9wbHVnaW5zIiwKICAgICAgICAic2x1ZyI6ICJxdWVyeS1tb25pdG9yIgogICAgICB9LAogICAgICAib3B0aW9ucyI6IHsKICAgICAgICAiYWN0aXZhdGUiOiBmYWxzZQogICAgICB9CiAgICB9LAogICAgewogICAgICAic3RlcCI6ICJpbnN0YWxsUGx1Z2luIiwKICAgICAgInBsdWdpbkRhdGEiOiB7CiAgICAgICAgInJlc291cmNlIjogIndvcmRwcmVzcy5vcmcvcGx1Z2lucyIsCiAgICAgICAgInNsdWciOiAidGhlbWUtY2hlY2siCiAgICAgIH0sCiAgICAgICJvcHRpb25zIjogewogICAgICAgICJhY3RpdmF0ZSI6IGZhbHNlCiAgICAgIH0KICAgIH0sCiAgICB7CiAgICAgICJzdGVwIjogInJ1blBIUCIsCiAgICAgICJjb2RlIjogIjw%252FcGhwIHJlcXVpcmVfb25jZSAnL3dvcmRwcmVzcy93cC1sb2FkLnBocCc7ICR3cF9yZXdyaXRlLT5zZXRfcGVybWFsaW5rX3N0cnVjdHVyZSggJy8lcG9zdG5hbWUlLycgKTsgaW5jbHVkZV9vbmNlKCBBQlNQQVRIIC4gJ3dwLWFkbWluL2luY2x1ZGVzL3BsdWdpbi5waHAnICk7IGRlYWN0aXZhdGVfcGx1Z2lucyggJ2hlbGxvLnBocCcsICdoZWxsby1kb2xseScsICdha2lzbWV0L2FraXNtZXQucGhwJyApOyBpbmNsdWRlX29uY2UoIEFCU1BBVEggLiAnd3AtYWRtaW4vaW5jbHVkZXMvZmlsZS5waHAnICk7IGRlbGV0ZV9wbHVnaW5zKCBbICdoZWxsby5waHAnLCAnaGVsbG8tZG9sbHknLCAnYWtpc21ldC9ha2lzbWV0LnBocCcgXSApOyIKICAgIH0sCiAgICB7CiAgICAgICJzdGVwIjogInVwZGF0ZVVzZXJNZXRhIiwKICAgICAgIm1ldGEiOiB7CiAgICAgICAgImFkbWluX2NvbG9yIjogIm1vZGVybiIsCiAgICAgICAgInNob3dfd2VsY29tZV9wYW5lbCI6IDAKICAgICAgfSwKICAgICAgInVzZXJJZCI6IDEKICAgIH0KICBdCn0%253D)

## Create a button with the generator

<span id="generate-your-own"></span>To create a button or link:

1.  Open the [Open in WordPress Studio button generator](https://wordpress.studio/blueprint-button/).
2.  Paste a public Blueprint URL, Base64-encoded JSON, or raw JSON.
3.  Copy the button or link as Markdown, HTML, or a URL.
4.  Paste it where you want it to appear.

If you haven’t written a Blueprint before, see [How to create custom WordPress Blueprints](https://wordpress.studio/docs/blueprints/how-to-create-custom-blueprints/).

## Build the link yourself

An Open in WordPress Studio link is an `add-site` deep link inside a `wp.com/open` link. To build one:

1.  Start an `add-site` deep link with one of these parameters:
    - `blueprint_url`: the URL of a Blueprint file
    - `blueprint`: the Blueprint JSON, encoded as Base64
2.  URL-encode the deep link.
3.  Add it to `https://wp.com/open?deep_link=`.

For a Blueprint URL, the result looks like this:

```text
https://wp.com/open?deep_link=add-site%3Fblueprint_url%3D<URL-encoded Blueprint URL>
```

## Choose a Blueprint URL or Base64 JSON

Use a Blueprint URL for a setup you keep updating, such as a file in your GitHub repository. The link always opens the file’s latest version.

Use Base64 JSON for a fixed setup with no file to host. To change the setup, create a new link.

## Related

- [Blueprints in WordPress Studio](https://wordpress.studio/docs/blueprints/)
- [How to create custom WordPress Blueprints](https://wordpress.studio/docs/blueprints/how-to-create-custom-blueprints/)

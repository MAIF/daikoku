# Exploring the CMS

Daikoku provides a way to create a website in front of the backoffice. 

:::warning
This feature is only available for public tenants.   
:::

The first step is to set your tenant's visibility to `public`:

1. Navigate to your `tenant administration` form
2. In the `security` section, disable the `private tenant` button
3. Save the configuration

Well done! To create contents on your CMS, we need to use the CLI. 

You can find all information about the installation [here](https://maif.github.io/daikoku/docs/cli/#installation).

## Pages with a reserved path

Once you have created pages using the Daikoku CLI and pushed them, three of them are recognized by their path. There is nothing to select in the tenant administration:

- `/` : the home page, the first page displayed to the client
- `/404` : the page displayed when a CMS page does not exist
- `/login-required` : the page displayed when an unauthenticated user navigates to a page requiring authentication

See [Deploy your site](https://maif.github.io/daikoku/docs/cli/apis-to-business-website/deploy-your-website) for the matching files of a CLI project.

## All CMS and CLI information

You can find the complete documentation for the Daikoku CLI to manage your CMS [here](https://maif.github.io/daikoku/docs/cli)


